import { createHmac, createVerify, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import {
  evaluateQuietSlotDiscounts,
  reconcileOrdersWithCashfree,
  validateRefundRequest,
  type CanteenOrder,
  type CashfreePaymentRecord,
  type UserRole,
} from '../utils/canteenLogic.ts';
import {
  BANK_OPTIONS,
  SAPTIEN_MERCHANT_NAME,
  WALLET_OPTIONS,
  canTransitionSaptienPayStatus,
  inspectUpiVpa,
  isPlaceholderUpiId,
  sanitizeUpiAscii,
  summarizeGatewayLedger,
  validateCardDetails,
  validateUpiId,
  validateUpiUtr,
  type SaptienPayMethod,
  type SaptienPaySessionPublic,
} from '../utils/saptienPayLogic.ts';
import { durableServerStore } from './durableStore.ts';

export type ApiTokenScope = 'health:read' | 'reconcile:run';

export interface ServerSessionPayload {
  uid: string;
  email: string;
  role: UserRole;
  staffId: string;
  iat: number;
  exp: number;
}

export interface StaffCredentialRecord {
  staffId: string;
  email: string;
  fullName: string;
  role: 'kitchen' | 'admin';
  passwordHash: string;
  salt: string;
  claimedAtMs: number;
}

export interface VerifiedCallerContext {
  authenticated: boolean;
  kind: 'anonymous' | 'api_token' | 'server_session' | 'firebase';
  uid: string;
  email: string;
  role: UserRole;
  emailVerified: boolean;
  rawIdToken?: string;
  scopes?: ApiTokenScope[];
  customClaimRole?: UserRole;
}

export interface HandleCanteenApiOptions {
  verifyCaller?: (req: IncomingMessage) => Promise<VerifiedCallerContext | null>;
  readFirestoreDoc?: (
    docPath: string,
    rawIdToken: string | null
  ) => Promise<Record<string, unknown> | null>;
  /**
   * Optional override for authoritative canteen testMode lookup in unit tests.
   * When omitted, the server reads `settings/global` from Firestore REST (or
   * falls back strictly per env rules below).
   */
  resolveCanteenSettings?: (
    caller: VerifiedCallerContext
  ) => Promise<ServerCanteenSettings | null>;
}

export interface ServerCanteenSettings {
  isOpen: boolean;
  testMode: boolean;
  ordersPerSlot: number;
  quietSlotDiscount: number;
  merchantName: string;
  merchantUpiId: string;
  liveUpiEnabled: boolean;
  requireUtrOnLiveUpi: boolean;
}

const ANONYMOUS_CALLER: VerifiedCallerContext = {
  authenticated: false,
  kind: 'anonymous',
  uid: '',
  email: '',
  role: 'customer',
  emailVerified: false,
};

// ---------------------------------------------------------------------------
// Env-configurable secrets, bootstrap emails & email domain allowlist
// ---------------------------------------------------------------------------

const EPHEMERAL_DEV_SIGNING_KEY = randomBytes(32).toString('hex');
let warnedAboutMissingSecret = false;

function isProductionEnv(): boolean {
  return (process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function isLocalDemoModeEnabled(): boolean {
  return (process.env.SAPTIEN_LOCAL_DEMO_MODE || '').trim().toLowerCase() === 'true';
}

function getBootstrappedAdminEmail(): string {
  return (process.env.SAPTIEN_ADMIN_EMAIL || '').trim().toLowerCase();
}

function getBootstrappedKitchenEmail(): string {
  return (process.env.SAPTIEN_KITCHEN_EMAIL || '').trim().toLowerCase();
}

export function getAllowedEmailDomains(): string[] {
  const configured = (process.env.ALLOWED_EMAIL_DOMAINS || 'snpsu.edu.in,.edu,.ac.in')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  return configured.length > 0 ? configured : ['snpsu.edu.in', '.edu', '.ac.in'];
}

export function isAllowedCampusEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const atIdx = normalized.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === normalized.length - 1) return false;
  const domain = normalized.slice(atIdx + 1);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return false;

  const adminBootstrap = getBootstrappedAdminEmail();
  const kitchenBootstrap = getBootstrappedKitchenEmail();
  if (adminBootstrap && normalized === adminBootstrap) return true;
  if (kitchenBootstrap && normalized === kitchenBootstrap) return true;

  const allowlist = getAllowedEmailDomains();
  return allowlist.some((entry) => {
    if (entry.startsWith('.')) {
      const suffix = entry.slice(1);
      return domain === suffix || domain.endsWith(entry);
    }
    return domain === entry || domain.endsWith(`.${entry}`);
  });
}

class HttpRequestError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

/**
 * HMAC key for session tokens and payment receipt signatures.
 * In production, fails closed (HTTP 503) if SAPTIEN_PAYMENT_API_SECRET is missing
 * or shorter than 16 characters.
 */
function getSigningSecret(): string {
  const configured = (process.env.SAPTIEN_PAYMENT_API_SECRET || '').trim();
  if (configured.length >= 16) {
    return configured;
  }
  if (isProductionEnv()) {
    throw new HttpRequestError(
      503,
      'Server misconfiguration: SAPTIEN_PAYMENT_API_SECRET (min 16 chars) is required in production.'
    );
  }
  if (!warnedAboutMissingSecret) {
    warnedAboutMissingSecret = true;
    console.warn(
      '[Saptien Security Warning] SAPTIEN_PAYMENT_API_SECRET is unset or < 16 chars. Using an ephemeral dev key. Set SAPTIEN_PAYMENT_API_SECRET before production deployment.'
    );
  }
  return EPHEMERAL_DEV_SIGNING_KEY;
}

export function hashPasswordScrypt(
  password: string,
  existingSalt?: string
): { hash: string; salt: string } {
  const salt = existingSalt || randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPasswordScrypt(password: string, expectedHash: string, salt: string): boolean {
  try {
    const { hash } = hashPasswordScrypt(password, salt);
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(expectedHash, 'hex');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function issueServerSessionToken(user: {
  uid: string;
  email: string;
  role: UserRole;
  staffId: string;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: ServerSessionPayload = {
    ...user,
    iat: nowSec,
    exp: nowSec + 60 * 60 * 8,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyServerSessionToken(token: string | undefined | null): ServerSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const clean = token.startsWith('Bearer ') ? token.slice(7).trim() : token.trim();
  const parts = clean.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  let secret: string;
  try {
    secret = getSigningSecret();
  } catch {
    return null;
  }

  const expectedSig = createHmac('sha256', secret).update(encodedPayload).digest('base64url');
  const sigBufA = Buffer.from(providedSig);
  const sigBufB = Buffer.from(expectedSig);
  if (sigBufA.length !== sigBufB.length || !timingSafeEqual(sigBufA, sigBufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as ServerSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < nowSec) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Firebase ID Token RS256 Verifier & Firestore REST Helper (Zero IAM needed)
// ---------------------------------------------------------------------------
interface FirebaseRuntimeConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseRuntimeConfig: FirebaseRuntimeConfig | null = null;

function getFirebaseRuntimeConfig(): FirebaseRuntimeConfig {
  if (cachedFirebaseRuntimeConfig) return cachedFirebaseRuntimeConfig;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    cachedFirebaseRuntimeConfig = {
      projectId: String(raw.projectId || '').trim(),
      firestoreDatabaseId: String(raw.firestoreDatabaseId || '(default)').trim(),
    };
  } catch {
    cachedFirebaseRuntimeConfig = {
      projectId: '',
      firestoreDatabaseId: '(default)',
    };
  }
  return cachedFirebaseRuntimeConfig;
}

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;
const cachedUserRoles = new Map<string, { role: UserRole; expiresAtMs: number }>();

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }
  const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Unable to fetch Firebase public certificates (HTTP ${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlSec = maxAgeMatch ? Math.min(3600, Math.max(60, Number(maxAgeMatch[1]))) : 300;
  cachedCerts = {
    certs,
    expiresAtMs: Date.now() + ttlSec * 1000,
  };
  return certs;
}

function decodeFirestoreValue(val: Record<string, unknown> | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('mapValue' in val && val.mapValue && typeof val.mapValue === 'object') {
    const fields = (val.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  if ('arrayValue' in val && val.arrayValue && typeof val.arrayValue === 'object') {
    const values = (val.arrayValue as { values?: Record<string, unknown>[] }).values || [];
    return values.map((entry) => decodeFirestoreValue(entry));
  }
  return undefined;
}

async function fetchFirestoreDocAsCaller(
  docPath: string,
  rawIdToken: string | null,
  options?: HandleCanteenApiOptions
): Promise<Record<string, unknown> | null> {
  if (options?.readFirestoreDoc) {
    return options.readFirestoreDoc(docPath, rawIdToken);
  }
  if (!rawIdToken) return null;

  const { projectId, firestoreDatabaseId } = getFirebaseRuntimeConfig();
  if (!projectId) return null;

  const cleanSegments = docPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join('/');
  if (!cleanSegments) return null;

  try {
    const docUrl =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
      `/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/${cleanSegments}`;
    const resp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${rawIdToken}` },
    });
    if (!resp.ok) return null;
    const raw = (await resp.json().catch(() => ({}))) as {
      fields?: Record<string, Record<string, unknown>>;
    };
    if (!raw.fields || typeof raw.fields !== 'object') return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw.fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  } catch {
    return null;
  }
}

async function resolveServerCanteenSettings(
  caller: VerifiedCallerContext,
  options?: HandleCanteenApiOptions
): Promise<ServerCanteenSettings | null> {
  if (options?.resolveCanteenSettings) {
    return options.resolveCanteenSettings(caller);
  }
  const doc = await fetchFirestoreDocAsCaller('settings/global', caller.rawIdToken || null, options);
  if (!doc) return null;

  return {
    isOpen: doc.isOpen !== false,
    testMode: doc.testMode === true,
    ordersPerSlot: Math.min(100, Math.max(1, Number(doc.ordersPerSlot || 4))),
    quietSlotDiscount: Math.min(500, Math.max(0, Number(doc.quietSlotDiscount ?? 3))),
    merchantName: sanitizeUpiAscii(String(doc.merchantName || SAPTIEN_MERCHANT_NAME), 80),
    merchantUpiId: String(doc.merchantUpiId || '').trim(),
    liveUpiEnabled: doc.liveUpiEnabled === true,
    requireUtrOnLiveUpi: doc.requireUtrOnLiveUpi !== false,
  };
}

async function resolveFirebaseUserRole(
  uid: string,
  email: string,
  emailVerified: boolean,
  rawIdToken: string,
  customClaimRole?: UserRole
): Promise<UserRole> {
  // 1. Prefer verified Firebase custom claims set by a trusted admin backend.
  if (customClaimRole === 'admin' || customClaimRole === 'kitchen') {
    return customClaimRole;
  }

  // 2. Env-configured bootstrap emails (only when email_verified is true).
  const normalizedEmail = email.trim().toLowerCase();
  const adminBootstrap = getBootstrappedAdminEmail();
  const kitchenBootstrap = getBootstrappedKitchenEmail();
  if (adminBootstrap && normalizedEmail === adminBootstrap && emailVerified) {
    return 'admin';
  }
  if (kitchenBootstrap && normalizedEmail === kitchenBootstrap && emailVerified) {
    return 'kitchen';
  }

  // 3. Mirror role from Firestore users/{uid} (admin-owned field).
  const cached = cachedUserRoles.get(uid);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.role;
  }

  const profileDoc = await fetchFirestoreDocAsCaller(`users/${uid}`, rawIdToken);
  const rawRole = profileDoc?.role;
  const role: UserRole =
    rawRole === 'admin' || rawRole === 'kitchen' || rawRole === 'customer' ? rawRole : 'customer';

  cachedUserRoles.set(uid, { role, expiresAtMs: Date.now() + 30_000 });
  if (cachedUserRoles.size > 1000) {
    const oldest = cachedUserRoles.keys().next().value;
    if (oldest) cachedUserRoles.delete(oldest);
  }
  return role;
}

export async function verifyFirebaseIdToken(
  rawToken: string
): Promise<VerifiedCallerContext | null> {
  const { projectId } = getFirebaseRuntimeConfig();
  if (!projectId || !rawToken) return null;

  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    role?: string;
    admin?: boolean;
  };

  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    payload.sub.length > 128 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return null;
  }

  let certs: Record<string, string>;
  try {
    certs = await getGoogleSecureTokenCerts();
  } catch {
    return null;
  }
  const pem = certs[header.kid];
  if (!pem) return null;

  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureValid = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
    if (!signatureValid) return null;
  } catch {
    return null;
  }

  const email = typeof payload.email === 'string' ? payload.email : '';
  const emailVerified = payload.email_verified === true;
  const customClaimRole: UserRole | undefined =
    payload.admin === true || payload.role === 'admin'
      ? 'admin'
      : payload.role === 'kitchen'
        ? 'kitchen'
        : payload.role === 'customer'
          ? 'customer'
          : undefined;

  const role = await resolveFirebaseUserRole(
    payload.sub,
    email,
    emailVerified,
    rawToken,
    customClaimRole
  );

  return {
    authenticated: true,
    kind: 'firebase',
    uid: payload.sub,
    email,
    role,
    emailVerified,
    rawIdToken: rawToken,
    customClaimRole,
  };
}

function timingSafeStringMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function hasApiScope(caller: VerifiedCallerContext, scope: ApiTokenScope): boolean {
  return caller.kind === 'api_token' && Array.isArray(caller.scopes) && caller.scopes.includes(scope);
}

async function resolveCallerAuthContext(
  req: IncomingMessage,
  options?: HandleCanteenApiOptions
): Promise<VerifiedCallerContext> {
  if (options?.verifyCaller) {
    const custom = await options.verifyCaller(req);
    if (custom) return custom;
  }

  const authHeader = String(req.headers.authorization || '').trim();
  if (!authHeader.startsWith('Bearer ')) {
    return ANONYMOUS_CALLER;
  }
  const bearerToken = authHeader.slice(7).trim();
  if (!bearerToken) {
    return ANONYMOUS_CALLER;
  }

  // Scoped server-to-server tokens — NEVER grant full admin role!
  const reconcileToken = (process.env.CANTEEN_RECONCILE_TOKEN || '').trim();
  if (reconcileToken && timingSafeStringMatch(bearerToken, reconcileToken)) {
    return {
      authenticated: true,
      kind: 'api_token',
      uid: 'svc_reconcile',
      email: 'reconcile-svc@saptien.internal',
      role: 'customer',
      emailVerified: true,
      scopes: ['reconcile:run'],
    };
  }

  const healthToken = (process.env.CANTEEN_HEALTH_TOKEN || '').trim();
  if (healthToken && timingSafeStringMatch(bearerToken, healthToken)) {
    return {
      authenticated: true,
      kind: 'api_token',
      uid: 'svc_health',
      email: 'health-svc@saptien.internal',
      role: 'customer',
      emailVerified: true,
      scopes: ['health:read'],
    };
  }

  const expectedApiToken = (process.env.CANTEEN_API_TOKEN || '').trim();
  if (expectedApiToken && timingSafeStringMatch(bearerToken, expectedApiToken)) {
    return {
      authenticated: true,
      kind: 'api_token',
      uid: 'svc_canteen_api',
      email: 'service@saptien.internal',
      role: 'customer',
      emailVerified: true,
      scopes: ['health:read', 'reconcile:run'],
    };
  }

  const serverSess = verifyServerSessionToken(bearerToken);
  if (serverSess) {
    return {
      authenticated: true,
      kind: 'server_session',
      uid: serverSess.uid,
      email: serverSess.email,
      role: serverSess.role,
      emailVerified: true,
    };
  }

  const firebaseUser = await verifyFirebaseIdToken(bearerToken);
  if (firebaseUser) {
    return firebaseUser;
  }

  return ANONYMOUS_CALLER;
}

// ---------------------------------------------------------------------------
// Server-authoritative cart pricing helper
// ---------------------------------------------------------------------------

interface QuoteLineInput {
  itemId: string;
  quantity: number;
}

interface AuthoritativeQuotedItem {
  itemId: string;
  name: string;
  price: number;
  isVeg: boolean;
  prepTimeMinutes: number;
  quantity: number;
}

async function computeServerOrderQuote(params: {
  rawItems: unknown[];
  slotId: string;
  caller: VerifiedCallerContext;
  settings: ServerCanteenSettings;
  options?: HandleCanteenApiOptions;
}): Promise<{
  items: AuthoritativeQuotedItem[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  maxPrepTimeMinutes: number;
}> {
  const { rawItems, slotId, caller, settings, options } = params;
  if (!settings.isOpen) {
    throw new HttpRequestError(409, 'The canteen is currently closed.');
  }
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 10) {
    throw new HttpRequestError(400, 'Order must contain between 1 and 10 line items.');
  }

  const normalizedLines: QuoteLineInput[] = [];
  const seenIds = new Set<string>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') {
      throw new HttpRequestError(400, 'Malformed cart item entry.');
    }
    const obj = raw as Record<string, unknown>;
    const itemId = String(obj.itemId || obj.id || '').trim();
    const quantity = Math.floor(Number(obj.quantity || 0));
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(itemId)) {
      throw new HttpRequestError(400, 'Invalid menu itemId.');
    }
    if (seenIds.has(itemId)) {
      throw new HttpRequestError(400, 'Duplicate menu itemId in order payload.');
    }
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 9) {
      throw new HttpRequestError(400, 'Each line item quantity must be between 1 and 9.');
    }
    seenIds.add(itemId);
    normalizedLines.push({ itemId, quantity });
  }

  const quotedItems: AuthoritativeQuotedItem[] = [];
  let subtotal = 0;
  let maxPrepTimeMinutes = 1;

  for (const line of normalizedLines) {
    const menuDoc = await fetchFirestoreDocAsCaller(
      `menu/${line.itemId}`,
      caller.rawIdToken || null,
      options
    );
    if (!menuDoc) {
      throw new HttpRequestError(404, `Menu item "${line.itemId}" was not found.`);
    }
    if (menuDoc.available !== true) {
      throw new HttpRequestError(
        409,
        `"${String(menuDoc.name || line.itemId)}" is currently unavailable.`
      );
    }
    if (typeof menuDoc.inventoryCount === 'number' && line.quantity > menuDoc.inventoryCount) {
      throw new HttpRequestError(
        409,
        `Insufficient stock for "${String(menuDoc.name || line.itemId)}" (only ${menuDoc.inventoryCount} left).`
      );
    }
    const price = Number(menuDoc.price);
    if (!Number.isFinite(price) || price < 1 || price > 5000) {
      throw new HttpRequestError(500, `Invalid catalog price for "${line.itemId}".`);
    }
    const prepTimeMinutes = Math.min(120, Math.max(1, Math.round(Number(menuDoc.prepTimeMinutes || 8))));
    maxPrepTimeMinutes = Math.max(maxPrepTimeMinutes, prepTimeMinutes);

    quotedItems.push({
      itemId: line.itemId,
      name: String(menuDoc.name || line.itemId).slice(0, 160),
      price,
      isVeg: Boolean(menuDoc.isVeg),
      prepTimeMinutes,
      quantity: line.quantity,
    });
    subtotal += price * line.quantity;
  }

  let discount = 0;
  if (slotId && /^[A-Za-z0-9_:-]{1,64}$/.test(slotId)) {
    const slotDoc = await fetchFirestoreDocAsCaller(
      `slots/${slotId}`,
      caller.rawIdToken || null,
      options
    );
    const bookedCount = slotDoc ? Math.max(0, Number(slotDoc.bookedCount || 0)) : 0;
    const capacity = slotDoc
      ? Math.min(100, Math.max(1, Number(slotDoc.capacity || settings.ordersPerSlot)))
      : settings.ordersPerSlot;
    if (bookedCount >= capacity) {
      throw new HttpRequestError(409, 'Selected pickup slot is already full.');
    }
    const map = evaluateQuietSlotDiscounts(
      [{ slotId, bookedCount, capacity }],
      settings.quietSlotDiscount
    );
    discount = Math.min(500, Math.max(0, Math.round(map[slotId] || 0)));
  }

  subtotal = Math.round(subtotal);
  discount = Math.min(discount, Math.max(0, subtotal - 1));
  const totalAmount = subtotal - discount;

  return {
    items: quotedItems,
    subtotal,
    discount,
    totalAmount,
    maxPrepTimeMinutes,
  };
}

// ---------------------------------------------------------------------------
// Rate limiting, signing, JSON parsing & security headers
// ---------------------------------------------------------------------------

export function resetServerSecurityStateForTests(options?: { deleteFile?: boolean }) {
  durableServerStore.clearAll(options);
  cachedUserRoles.clear();
  warnedAboutMissingSecret = false;
}

function getClientIp(req: IncomingMessage): string {
  const remote = req.socket?.remoteAddress || 'unknown';
  return remote.replace(/^::ffff:/, '');
}

async function checkRateLimit(
  req: IncomingMessage,
  bucket: string,
  maxRequestsPerMinute: number
): Promise<boolean> {
  const now = Date.now();
  const cutoff = now - 60_000;
  const key = `${bucket}:${getClientIp(req)}`;
  const timestamps = (durableServerStore.rateLimitBuckets.get(key) || []).filter(
    (ts) => ts > cutoff
  );
  if (timestamps.length >= maxRequestsPerMinute) {
    durableServerStore.rateLimitBuckets.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  durableServerStore.rateLimitBuckets.set(key, timestamps);
  await durableServerStore.persist();
  return true;
}

function rememberGatewaySession(session: SaptienPaySessionPublic, ownerUid?: string | null) {
  durableServerStore.saptienPaySessions.set(session.sessionId, session);
  if (ownerUid !== undefined) {
    durableServerStore.saptienPaySessionOwners.set(session.sessionId, ownerUid);
  }
}

function signGatewayPayload(payload: string): string {
  return createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
}

function verifyGatewaySignature(payload: string, providedHex: string | undefined | null): boolean {
  if (!providedHex || typeof providedHex !== 'string') return false;
  let expectedHex: string;
  try {
    expectedHex = signGatewayPayload(payload);
  } catch {
    return false;
  }
  const a = Buffer.from(providedHex, 'utf8');
  const b = Buffer.from(expectedHex, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const MAX_JSON_BODY_BYTES = 64 * 1024;
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        settled = true;
        reject(new HttpRequestError(413, 'Request body exceeds the 64KB limit.'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw, (key, value) => {
          if (FORBIDDEN_JSON_KEYS.has(key)) {
            throw new HttpRequestError(400, 'Forbidden object key in JSON payload.');
          }
          return value;
        }) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpRequestError(400, 'JSON payload must be an object.'));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch (err) {
        if (err instanceof HttpRequestError) {
          reject(err);
        } else {
          reject(new HttpRequestError(400, 'Malformed JSON request body.'));
        }
      }
    });
    req.on('error', () => {
      if (!settled) {
        settled = true;
        reject(new HttpRequestError(400, 'Failed to read request body.'));
      }
    });
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

const ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const CF_API_VERSION = '2023-08-01';

function readCashfreeConfig() {
  const appId = (process.env.CASHFREE_APP_ID || '').trim();
  const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
  const enabled =
    Boolean(appId && secretKey) &&
    appId !== 'TEST_CASHFREE_APP_ID' &&
    secretKey !== 'TEST_CASHFREE_SECRET_KEY';
  return {
    appId,
    secretKey,
    enabled,
    baseUrl:
      (process.env.CASHFREE_ENV || 'SANDBOX').toUpperCase() === 'PRODUCTION'
        ? 'https://api.cashfree.com'
        : 'https://sandbox.cashfree.com',
  };
}

function cashfreeHeaders(cfg: ReturnType<typeof readCashfreeConfig>) {
  return {
    'Content-Type': 'application/json',
    'x-api-version': CF_API_VERSION,
    'x-client-id': cfg.appId,
    'x-client-secret': cfg.secretKey,
  };
}

function extractCashfreePaymentId(
  payments: unknown,
  ledgerEntry?: CashfreePaymentRecord
): string | null {
  const list = Array.isArray(payments) ? payments : [];
  const paid = list.find(
    (p) => String((p as { payment_status?: string })?.payment_status || '').toUpperCase() === 'SUCCESS'
  ) as { cf_payment_id?: string | number } | undefined;
  if (paid && paid.cf_payment_id !== undefined && paid.cf_payment_id !== null) {
    return String(paid.cf_payment_id);
  }
  if (ledgerEntry?.cfPaymentId && !ledgerEntry.cfPaymentId.startsWith('cf_pay_')) {
    return ledgerEntry.cfPaymentId;
  }
  return null;
}

async function fetchCashfreeOrderStatus(orderId: string) {
  const cfg = readCashfreeConfig();
  if (!cfg.enabled) {
    const ledgerEntry = durableServerStore.cashfreeLedger.get(orderId);
    return {
      gatewayMode: 'sandbox_test_ledger' as const,
      orderStatus: ledgerEntry?.paymentStatus === 'SUCCESS' ? 'PAID' : 'PENDING',
      paymentId: ledgerEntry?.cfPaymentId || null,
      amount: ledgerEntry?.capturedAmount ?? null,
    };
  }
  const res = await fetch(`${cfg.baseUrl}/pg/orders/${encodeURIComponent(orderId)}/payments`, {
    headers: cashfreeHeaders(cfg),
  });
  if (!res.ok) {
    throw new Error(`Cashfree status check failed (HTTP ${res.status})`);
  }
  const payments = await res.json().catch(() => []);
  const list = Array.isArray(payments) ? payments : [];
  const paid = list.find(
    (p) => String((p as { payment_status?: string })?.payment_status || '').toUpperCase() === 'SUCCESS'
  ) as { cf_payment_id?: string | number; payment_amount?: number } | undefined;
  const paymentId = extractCashfreePaymentId(payments);
  return {
    gatewayMode: 'cashfree_api' as const,
    orderStatus: paymentId ? 'PAID' : 'PENDING',
    paymentId,
    amount: paid?.payment_amount !== undefined ? Number(paid.payment_amount) : null,
  };
}

function getAllowedOrigins(req: IncomingMessage): string[] {
  const host = String(req.headers.host || '').trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const configured = [process.env.APP_URL || '', ...(process.env.ALLOWED_ORIGINS || '').split(',')]
    .map((v) => v.trim().replace(/\/$/, ''))
    .filter(Boolean);

  const hosts = [host, forwardedHost].filter(Boolean);
  for (const h of hosts) {
    configured.push(`https://${h}`, `http://${h}`);
  }
  return configured;
}

function isOriginAllowed(req: IncomingMessage, originHeader: string): boolean {
  try {
    const parsedOrigin = new URL(originHeader).origin;
    return getAllowedOrigins(req).includes(parsedOrigin);
  } catch {
    return false;
  }
}

function isTrustedApiRequest(req: IncomingMessage, caller: VerifiedCallerContext): boolean {
  const origin = req.headers.origin;
  const hasClientHeader =
    String(req.headers['x-requested-with'] || '') === 'SaptienCanteenClient';

  if (origin) {
    if (!isOriginAllowed(req, origin)) {
      return false;
    }
    if (req.method === 'POST' && !hasClientHeader && !caller.authenticated) {
      return false;
    }
    return true;
  }

  return caller.authenticated;
}

function isTrustedRefundRequest(req: IncomingMessage, caller: VerifiedCallerContext): boolean {
  const origin = req.headers.origin;
  if (origin && !isOriginAllowed(req, origin)) {
    return false;
  }
  return caller.authenticated && caller.kind !== 'api_token';
}

function canCallerAccessSession(sessionId: string, caller: VerifiedCallerContext): boolean {
  if (caller.kind === 'api_token') return false;
  const ownerUid = durableServerStore.saptienPaySessionOwners.get(sessionId);
  if (!ownerUid) {
    const sess = durableServerStore.saptienPaySessions.get(sessionId);
    return Boolean(sess && sess.isTestMode !== false);
  }
  if (!caller.authenticated) return false;
  return caller.uid === ownerUid || caller.role === 'admin' || caller.role === 'kitchen';
}

function sanitizeLedgerRowForViewer(
  session: SaptienPaySessionPublic,
  sessionId: string,
  caller: VerifiedCallerContext
): SaptienPaySessionPublic {
  const ownerUid = durableServerStore.saptienPaySessionOwners.get(sessionId);
  const isStaff =
    caller.authenticated &&
    caller.kind !== 'api_token' &&
    (caller.role === 'admin' || caller.role === 'kitchen');
  const isOwner =
    caller.authenticated &&
    caller.kind !== 'api_token' &&
    Boolean(ownerUid && caller.uid === ownerUid);
  if (isStaff || isOwner) {
    return session;
  }
  return {
    ...session,
    customerName: session.isTestMode ? 'Sandbox Presenter' : 'Campus Student',
    customerEmail: 'redacted@snpsu.edu.in',
    upiUtr: undefined,
    signature: 'redacted',
    receiptSignature: undefined,
  };
}

export async function handleCanteenApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options?: HandleCanteenApiOptions
): Promise<boolean> {
  const url = req.url || '';
  if (!url.startsWith('/api/')) {
    return false;
  }

  await durableServerStore.syncIn();

  const [cleanPath, rawQuery = ''] = url.split('?');
  const method = req.method || 'GET';

  const isSensitiveMutation =
    method !== 'GET' && method !== 'HEAD' && cleanPath !== '/api/calculate-discount';
  const allowedByRateLimit = await checkRateLimit(
    req,
    isSensitiveMutation ? 'mutation' : 'read',
    isSensitiveMutation ? 45 : 120
  );
  if (!allowedByRateLimit) {
    res.setHeader('Retry-After', '60');
    sendJson(res, 429, { error: 'Too many requests. Please wait a minute and retry.' });
    return true;
  }

  const caller = await resolveCallerAuthContext(req, options);

  // 0. Readiness probe — minimal info for public callers, details for admin/scoped health token
  if (cleanPath === '/api/health' && (method === 'GET' || method === 'HEAD')) {
    const canViewDetails =
      (caller.authenticated && caller.role === 'admin' && caller.kind !== 'api_token') ||
      hasApiScope(caller, 'health:read');
    if (!canViewDetails) {
      sendJson(res, 200, { ok: true, status: 'ONLINE' });
      return true;
    }
    const cfg = readCashfreeConfig();
    sendJson(res, 200, {
      ok: true,
      saptienPay: {
        configured: true,
        environment: 'BUILT_IN_GATEWAY',
        signatureAlgorithm: 'HMAC-SHA256',
        sessionsCount: durableServerStore.saptienPaySessions.size,
        storeBackend: durableServerStore.getActiveBackend(),
        secretConfigured: (process.env.SAPTIEN_PAYMENT_API_SECRET || '').trim().length >= 16,
      },
      cashfree: {
        configured: cfg.enabled,
        environment: cfg.enabled
          ? (process.env.CASHFREE_ENV || 'SANDBOX').toUpperCase() === 'PRODUCTION'
            ? 'PRODUCTION'
            : 'SANDBOX'
          : 'LOCAL_SANDBOX_LEDGER',
        refundsEnabled: cfg.enabled,
        apiTokenScoped: Boolean((process.env.CANTEEN_API_TOKEN || '').trim()),
      },
      serverTime: new Date().toISOString(),
    });
    return true;
  }

  if (method === 'POST' && !isTrustedApiRequest(req, caller)) {
    sendJson(res, 403, {
      error: 'Forbidden: missing authentication or untrusted origin.',
    });
    return true;
  }

  try {
    // -------------------------------------------------------------------------
    // CAMPUS EMAIL DOMAIN VALIDATION (/api/auth/validate-email)
    // -------------------------------------------------------------------------
    if (cleanPath === '/api/auth/validate-email' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const allowed = isAllowedCampusEmail(email);
      if (!allowed) {
        sendJson(res, 403, {
          allowed: false,
          error: `Only approved campus email domains are allowed (${getAllowedEmailDomains().join(', ')}).`,
        });
        return true;
      }
      sendJson(res, 200, { allowed: true, email });
      return true;
    }

    // -------------------------------------------------------------------------
    // MERCHANT VPA VERIFICATION API (/api/merchant/verify-vpa)
    // -------------------------------------------------------------------------
    if (cleanPath === '/api/merchant/verify-vpa' && method === 'POST') {
      if (!caller.authenticated) {
        sendJson(res, 401, { error: 'Sign in as Admin to verify a merchant UPI ID.' });
        return true;
      }
      if (caller.kind === 'api_token' || caller.role !== 'admin') {
        sendJson(res, 403, { error: 'Forbidden: only Canteen Admins can verify merchant UPI IDs.' });
        return true;
      }

      const body = await readJsonBody(req);
      const rawUpiId = String(body.upiId || '').trim();
      const inspection = inspectUpiVpa(rawUpiId, { allowPlaceholder: false });
      if (!inspection.valid) {
        sendJson(res, 400, {
          verified: false,
          validSyntax: false,
          isPlaceholder: inspection.isPlaceholder,
          normalizedUpiId: inspection.normalized,
          error: inspection.reason || 'Invalid merchant UPI ID.',
        });
        return true;
      }

      const cfg = readCashfreeConfig();
      let verificationSource: 'npci_handle_registry' | 'cashfree_pg_vpa_check' =
        'npci_handle_registry';
      let accountHolderVerifiedName: string | undefined;

      if (cfg.enabled) {
        try {
          const cfRes = await fetch(`${cfg.baseUrl}/pg/vpa/validate`, {
            method: 'POST',
            headers: cashfreeHeaders(cfg),
            body: JSON.stringify({ vpa: inspection.normalized }),
          });
          if (cfRes.ok) {
            const cfData = (await cfRes.json().catch(() => ({}))) as {
              valid?: boolean;
              status?: string;
              name_at_bank?: string;
            };
            if (cfData.valid === false || cfData.status === 'INVALID') {
              sendJson(res, 400, {
                verified: false,
                validSyntax: true,
                handleRecognized: inspection.handleRecognized,
                normalizedUpiId: inspection.normalized,
                error: 'Cashfree PSP lookup reported this UPI ID does not exist.',
              });
              return true;
            }
            if (cfData.valid === true || cfData.name_at_bank) {
              verificationSource = 'cashfree_pg_vpa_check';
              if (typeof cfData.name_at_bank === 'string' && cfData.name_at_bank.trim()) {
                accountHolderVerifiedName = sanitizeUpiAscii(cfData.name_at_bank, 80);
              }
            }
          }
        } catch {
          // Fall back to NPCI handle inspection if Cashfree VPA endpoint is unavailable
        }
      }

      sendJson(res, 200, {
        verified: true,
        validSyntax: true,
        isPlaceholder: false,
        normalizedUpiId: inspection.normalized,
        handle: inspection.handle,
        handleRecognized: inspection.handleRecognized,
        verificationSource,
        ...(accountHolderVerifiedName ? { accountHolderVerifiedName } : {}),
        advisory: inspection.advisory,
      });
      return true;
    }

    // -------------------------------------------------------------------------
    // SERVER-AUTHORITATIVE ORDER QUOTE & PAYMENT VERIFICATION (/api/orders/*)
    // -------------------------------------------------------------------------
    if (cleanPath === '/api/orders/quote' && method === 'POST') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Sign in with your campus account to quote an order.' });
        return true;
      }
      if (caller.email && !isAllowedCampusEmail(caller.email)) {
        sendJson(res, 403, { error: 'Only approved campus email accounts may place orders.' });
        return true;
      }

      const body = await readJsonBody(req);
      const settingsDoc = await resolveServerCanteenSettings(caller, options);
      if (!settingsDoc) {
        sendJson(res, 503, { error: 'Could not verify live canteen settings from Firestore.' });
        return true;
      }
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const slotId = String(body.slotId || '').trim();
      const quote = await computeServerOrderQuote({
        rawItems,
        slotId,
        caller,
        settings: settingsDoc,
        options,
      });

      const quoteToken = signGatewayPayload(
        `quote:${caller.uid}:${slotId}:${quote.subtotal}:${quote.discount}:${quote.totalAmount}`
      );
      sendJson(res, 200, {
        ...quote,
        testMode: settingsDoc.testMode,
        merchantUpiId: settingsDoc.testMode ? '' : settingsDoc.merchantUpiId,
        quoteToken,
      });
      return true;
    }

    if (cleanPath === '/api/orders/verify-payment' && method === 'POST') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Authentication required to verify order payment.' });
        return true;
      }
      const body = await readJsonBody(req);
      const paymentMode = String(body.paymentMode || '').trim();
      const paymentId = String(body.paymentId || '').trim();
      const orderId = String(body.orderId || '').trim();
      const sessionId = String(body.sessionId || '').trim();
      const expectedAmount = Number(body.expectedAmount || 0);

      if (!ORDER_ID_PATTERN.test(orderId) || !Number.isFinite(expectedAmount) || expectedAmount < 1) {
        sendJson(res, 400, { verified: false, error: 'Malformed order verification payload.' });
        return true;
      }

      const settingsDoc = await resolveServerCanteenSettings(caller, options);
      if (!settingsDoc) {
        sendJson(res, 503, {
          verified: false,
          error: 'Could not verify canteen testMode settings.',
        });
        return true;
      }

      if (paymentMode === 'test') {
        if (!settingsDoc.testMode || !paymentId.startsWith('test_')) {
          sendJson(res, 403, {
            verified: false,
            error: 'Test/sandbox payments are forbidden when live collection mode is active.',
          });
          return true;
        }
        sendJson(res, 200, { verified: true, paymentMode: 'test', paymentId, amount: expectedAmount });
        return true;
      }

      if (paymentMode === 'saptienpay') {
        const session =
          durableServerStore.saptienPaySessions.get(sessionId) ||
          Array.from(durableServerStore.saptienPaySessions.values()).find(
            (s) => s.orderId === orderId && s.paymentId === paymentId
          );
        if (!session) {
          sendJson(res, 404, { verified: false, error: 'SaptienPay session not found.' });
          return true;
        }
        const ownerUid = durableServerStore.saptienPaySessionOwners.get(session.sessionId);
        const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
        if (ownerUid !== caller.uid && !isStaff) {
          sendJson(res, 403, { verified: false, error: 'Payment session belongs to another user.' });
          return true;
        }
        if (!settingsDoc.testMode && (session.isTestMode !== false || !String(session.paymentId || '').startsWith('sp_pay_live_'))) {
          sendJson(res, 403, {
            verified: false,
            error: 'Sandbox payment sessions cannot be used for live orders.',
          });
          return true;
        }
        if (session.status !== 'PAID' || session.amount !== Math.round(expectedAmount)) {
          sendJson(res, 409, {
            verified: false,
            error: 'Payment session is not PAID for the expected order total.',
          });
          return true;
        }
        sendJson(res, 200, {
          verified: true,
          paymentMode: 'saptienpay',
          paymentId: session.paymentId,
          amount: session.amount,
          isTestMode: session.isTestMode,
        });
        return true;
      }

      if (paymentMode === 'cashfree') {
        const ownerUid = durableServerStore.cashfreeOrderOwners.get(orderId);
        const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
        if (ownerUid && ownerUid !== caller.uid && !isStaff) {
          sendJson(res, 403, { verified: false, error: 'Order belongs to another user.' });
          return true;
        }
        try {
          const cfStatus = await fetchCashfreeOrderStatus(orderId);
          if (cfStatus.orderStatus !== 'PAID') {
            sendJson(res, 409, { verified: false, error: 'Cashfree payment is not PAID.' });
            return true;
          }
          if (cfStatus.amount !== null && Math.round(cfStatus.amount) !== Math.round(expectedAmount)) {
            sendJson(res, 409, {
              verified: false,
              error: 'Cashfree captured amount does not match order total.',
            });
            return true;
          }
          sendJson(res, 200, {
            verified: true,
            paymentMode: 'cashfree',
            paymentId: cfStatus.paymentId || paymentId,
            amount: expectedAmount,
          });
        } catch {
          sendJson(res, 502, { verified: false, error: 'Cashfree verification failed.' });
        }
        return true;
      }

      sendJson(res, 400, { verified: false, error: 'Unsupported paymentMode.' });
      return true;
    }

    // -------------------------------------------------------------------------
    // SAPTIENPAY STANDALONE PAYMENT GATEWAY APIs (/api/gateway/*)
    // -------------------------------------------------------------------------
    const queryParams = new URLSearchParams(rawQuery);

    if (cleanPath === '/api/gateway/ledger' && method === 'GET') {
      const isStaff =
        caller.authenticated &&
        caller.kind !== 'api_token' &&
        (caller.role === 'admin' || caller.role === 'kitchen');
      const allSessions = Array.from(durableServerStore.saptienPaySessions.values()).sort((a, b) =>
        b.createdAtIso.localeCompare(a.createdAtIso)
      );

      const visibleSessions = allSessions
        .filter((s) => {
          if (isStaff) return true;
          const ownerUid = durableServerStore.saptienPaySessionOwners.get(s.sessionId);
          if (caller.authenticated && caller.kind !== 'api_token' && ownerUid === caller.uid) {
            return true;
          }
          return s.isTestMode !== false;
        })
        .map((s) => sanitizeLedgerRowForViewer(s, s.sessionId, caller));

      const qMerchantName = sanitizeUpiAscii(String(queryParams.get('merchantName') || ''), 80);
      const qMerchantUpi = (queryParams.get('merchantUpiId') || '').trim();
      const validMerchantUpi =
        qMerchantUpi && validateUpiId(qMerchantUpi, { allowPlaceholder: false }).valid
          ? validateUpiId(qMerchantUpi, { allowPlaceholder: false }).normalized
          : 'NOT_CONFIGURED';

      sendJson(res, 200, {
        gateway: {
          name: 'SaptienPay Gateway',
          merchantName: qMerchantName || SAPTIEN_MERCHANT_NAME,
          merchantUpiId: validMerchantUpi,
          signatureAlgorithm: 'HMAC-SHA256',
          status: 'ONLINE',
        },
        summary: summarizeGatewayLedger(visibleSessions),
        sessions: visibleSessions,
      });
      return true;
    }

    if (cleanPath === '/api/gateway/sessions' && method === 'POST') {
      if (caller.kind === 'api_token') {
        sendJson(res, 403, { error: 'API tokens cannot create customer payment sessions.' });
        return true;
      }

      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const slotId = String(body.slotId || '').trim();
      const hasItemsArray = Array.isArray(body.items) && body.items.length > 0;
      let amount = Math.round(Number(body.amount || 0));
      const customerEmail = String(
        caller.authenticated && caller.email
          ? caller.email
          : body.customerEmail || 'student@snpsu.edu.in'
      ).slice(0, 160);
      const customerName = String(body.customerName || 'Saptien Student').slice(0, 120);

      if (!ORDER_ID_PATTERN.test(orderId)) {
        sendJson(res, 400, { error: 'orderId is missing or malformed' });
        return true;
      }

      // SECURITY (C): NEVER default isTestMode from the client body.
      // Resolve authoritative canteen settings from Firestore (or explicit demo mode env).
      const liveSettings = await resolveServerCanteenSettings(caller, options);
      let effectiveTestMode: boolean;

      if (liveSettings !== null) {
        effectiveTestMode = liveSettings.testMode === true;
      } else if (!caller.authenticated && (isLocalDemoModeEnabled() || !isProductionEnv())) {
        // Offline standalone gateway sandbox launcher (no Firebase user / no settings doc)
        effectiveTestMode = true;
      } else if (isLocalDemoModeEnabled()) {
        effectiveTestMode = true;
      } else {
        // Fail closed when authenticated against a live backend whose settings cannot be read
        effectiveTestMode = false;
      }

      // Require sign-in & campus email when canteen is in Live mode
      if (!effectiveTestMode && !caller.authenticated) {
        sendJson(res, 401, {
          error: 'Sign in with your campus account to initiate a Live UPI payment session.',
        });
        return true;
      }
      if (!effectiveTestMode && caller.email && !isAllowedCampusEmail(caller.email)) {
        sendJson(res, 403, {
          error: 'Only approved campus email accounts may initiate Live payment sessions.',
        });
        return true;
      }

      // If cart items are supplied and settings are available, recompute authoritative amount on the server
      if (hasItemsArray && liveSettings) {
        const quote = await computeServerOrderQuote({
          rawItems: body.items as unknown[],
          slotId,
          caller,
          settings: liveSettings,
          options,
        });
        amount = quote.totalAmount;
      }

      if (!Number.isFinite(amount) || amount < 1 || amount > 125000) {
        sendJson(res, 400, { error: 'amount must be between ₹1 and ₹1,25,000' });
        return true;
      }

      const requestedMerchantName = sanitizeUpiAscii(
        String(liveSettings?.merchantName || body.merchantName || ''),
        80
      );
      const requestedMerchantUpi = String(
        liveSettings?.merchantUpiId || (!liveSettings ? body.merchantUpiId || '' : '')
      ).trim();

      let resolvedMerchantUpi = '';
      if (!effectiveTestMode) {
        const liveVpaCheck = validateUpiId(requestedMerchantUpi, { allowPlaceholder: false });
        if (!liveVpaCheck.valid) {
          sendJson(res, 400, {
            error:
              liveVpaCheck.reason ||
              'Merchant must configure and verify a real receiving UPI ID in Admin before accepting Live payments.',
          });
          return true;
        }
        resolvedMerchantUpi = liveVpaCheck.normalized;
      } else if (requestedMerchantUpi) {
        const sandboxVpaCheck = validateUpiId(requestedMerchantUpi, { allowPlaceholder: true });
        if (sandboxVpaCheck.valid && !isPlaceholderUpiId(sandboxVpaCheck.normalized)) {
          resolvedMerchantUpi = sandboxVpaCheck.normalized;
        }
      }

      const resolvedMerchantName = requestedMerchantName || SAPTIEN_MERCHANT_NAME;
      const callerUid = caller.authenticated ? caller.uid : null;

      // Idempotent lookup: reuse open PENDING session owned by same caller & mode
      const existingPending = Array.from(durableServerStore.saptienPaySessions.values()).find(
        (s) =>
          s.orderId === orderId &&
          s.status === 'PENDING' &&
          s.expiresAtMs > Date.now() &&
          s.amount === amount &&
          s.merchantUpiId === resolvedMerchantUpi &&
          Boolean(s.isTestMode) === effectiveTestMode &&
          (durableServerStore.saptienPaySessionOwners.get(s.sessionId) || null) === callerUid
      );
      if (existingPending) {
        sendJson(res, 200, {
          session: existingPending,
          checkoutUrl: `/?portal=gateway&session=${encodeURIComponent(existingPending.sessionId)}`,
        });
        return true;
      }

      const sessionId = `sp_sess_${randomBytes(6).toString('hex')}`;
      const gatewayOrderId = `sp_ord_${randomBytes(5).toString('hex')}`;
      const nowIso = new Date().toISOString();
      const expiresAtMs = Date.now() + 15 * 60 * 1000;
      const signature = signGatewayPayload(
        `${sessionId}:${orderId}:${amount}:INR:${effectiveTestMode ? 'TEST' : 'LIVE'}`
      );

      const session: SaptienPaySessionPublic = {
        sessionId,
        gatewayOrderId,
        orderId,
        merchantName: resolvedMerchantName,
        merchantUpiId: resolvedMerchantUpi,
        amount,
        currency: 'INR',
        customerName,
        customerEmail,
        status: 'PENDING',
        isTestMode: effectiveTestMode,
        signature,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        expiresAtMs,
      };
      rememberGatewaySession(session, callerUid);
      await durableServerStore.persist();

      sendJson(res, 201, {
        session,
        checkoutUrl: `/?portal=gateway&session=${encodeURIComponent(sessionId)}`,
      });
      return true;
    }

    const sessionGetMatch = /^\/api\/gateway\/sessions\/([A-Za-z0-9_-]+)$/.exec(cleanPath);
    if (sessionGetMatch && method === 'GET') {
      const session = durableServerStore.saptienPaySessions.get(sessionGetMatch[1]);
      if (!session) {
        sendJson(res, 404, { error: 'Payment session not found or expired.' });
        return true;
      }
      if (!canCallerAccessSession(session.sessionId, caller)) {
        sendJson(res, caller.authenticated ? 403 : 401, {
          error: 'Unauthorized to access this payment session.',
        });
        return true;
      }
      sendJson(res, 200, { session });
      return true;
    }

    const sessionAuthMatch = /^\/api\/gateway\/sessions\/([A-Za-z0-9_-]+)\/authorize$/.exec(
      cleanPath
    );
    if (sessionAuthMatch && method === 'POST') {
      const session = durableServerStore.saptienPaySessions.get(sessionAuthMatch[1]);
      if (!session) {
        sendJson(res, 404, { error: 'Payment session not found.' });
        return true;
      }
      if (!canCallerAccessSession(session.sessionId, caller)) {
        sendJson(res, caller.authenticated ? 403 : 401, {
          error: 'Unauthorized to authorize this payment session.',
        });
        return true;
      }

      if (Date.now() > session.expiresAtMs && session.status === 'PENDING') {
        const expired: SaptienPaySessionPublic = {
          ...session,
          status: 'FAILED',
          failureReason: 'Payment session timed out (15 min limit).',
          updatedAtIso: new Date().toISOString(),
        };
        rememberGatewaySession(expired);
        await durableServerStore.persist();
        sendJson(res, 410, { error: expired.failureReason, session: expired });
        return true;
      }

      const body = await readJsonBody(req);
      const isLiveMode = session.isTestMode === false;
      const simulateOutcome = body.simulateOutcome === 'decline' ? 'decline' : 'success';
      if (isLiveMode && (simulateOutcome === 'decline' || body.simulateOutcome === 'simulate')) {
        sendJson(res, 400, {
          error: 'Simulated payment outcomes are disabled when Live UPI collection mode is active.',
        });
        return true;
      }
      const targetStatus = simulateOutcome === 'decline' ? 'FAILED' : 'PAID';

      if (!canTransitionSaptienPayStatus(session.status, targetStatus)) {
        sendJson(res, 409, {
          error: `Session is already ${session.status} and cannot transition to ${targetStatus}.`,
          session,
        });
        return true;
      }

      const allowedMethod = String(body.method || 'upi_qr') as SaptienPayMethod;
      if (isLiveMode && allowedMethod !== 'upi_qr' && allowedMethod !== 'upi_id') {
        sendJson(res, 400, {
          error:
            'In Live IRL UPI mode, card/netbanking/wallet simulation is disabled. Complete payment via UPI QR or UPI ID.',
        });
        return true;
      }

      if (isLiveMode) {
        const merchantCheck = validateUpiId(session.merchantUpiId, { allowPlaceholder: false });
        if (!merchantCheck.valid) {
          sendJson(res, 400, {
            error:
              merchantCheck.reason ||
              'Merchant receiving UPI ID is not configured or is a demo placeholder.',
          });
          return true;
        }
      }

      const rawUtr = String(body.upiUtr || '').trim();
      const requireUtr = isLiveMode;
      let validatedUtr: string | undefined;

      if (rawUtr || (requireUtr && simulateOutcome === 'success')) {
        const utrCheck = validateUpiUtr(rawUtr);
        if (!utrCheck.valid) {
          sendJson(res, 400, { error: utrCheck.reason || 'Invalid UPI UTR reference.' });
          return true;
        }
        if (isLiveMode) {
          const priorOrderId = durableServerStore.liveUpiUtrToOrderId.get(utrCheck.normalized);
          if (priorOrderId && priorOrderId !== session.orderId) {
            sendJson(res, 409, {
              error:
                'This UPI UTR reference has already been submitted for another order. Enter the unique 12-digit UTR for this payment.',
            });
            return true;
          }
        }
        validatedUtr = utrCheck.normalized;
      }

      let instrumentLabel = 'UPI QR Scan';

      if (allowedMethod === 'upi_id') {
        const check = validateUpiId(String(body.upiId || ''), {
          allowPlaceholder: !isLiveMode,
        });
        if (!check.valid) {
          sendJson(res, 400, { error: check.reason || 'Invalid UPI ID.' });
          return true;
        }
        instrumentLabel = validatedUtr
          ? `UPI · ${check.normalized} (UTR ${validatedUtr})`
          : `UPI · ${check.normalized}`;
      } else if (allowedMethod === 'upi_qr') {
        const vpaLabel = session.merchantUpiId || 'Sandbox Simulation';
        instrumentLabel = validatedUtr
          ? `UPI QR -> ${vpaLabel} (UTR ${validatedUtr})`
          : `UPI QR -> ${vpaLabel}`;
      } else if (allowedMethod === 'card') {
        const cardCheck = validateCardDetails({
          cardNumber: String(body.cardNumber || ''),
          expiry: String(body.expiry || ''),
          cvv: String(body.cvv || ''),
          holderName: String(body.holderName || ''),
        });
        if (!cardCheck.valid) {
          sendJson(res, 400, { error: cardCheck.reason || 'Invalid card details.' });
          return true;
        }
        instrumentLabel = `${cardCheck.brand} •••• ${cardCheck.last4}`;
      } else if (allowedMethod === 'netbanking') {
        const bank = BANK_OPTIONS.find((b) => b.code === String(body.bankCode || ''));
        if (!bank) {
          sendJson(res, 400, { error: 'Select a supported bank for NetBanking.' });
          return true;
        }
        instrumentLabel = `NetBanking · ${bank.name}`;
      } else if (allowedMethod === 'wallet') {
        const wallet = WALLET_OPTIONS.find((w) => w.code === String(body.walletCode || ''));
        if (!wallet) {
          sendJson(res, 400, { error: 'Select a supported Campus / UPI Wallet.' });
          return true;
        }
        instrumentLabel = `Wallet · ${wallet.name}`;
      } else {
        sendJson(res, 400, { error: 'Unsupported payment method.' });
        return true;
      }

      const nowIso = new Date().toISOString();
      if (simulateOutcome === 'decline') {
        const failedSession: SaptienPaySessionPublic = {
          ...session,
          status: 'FAILED',
          method: allowedMethod,
          instrumentLabel,
          failureReason:
            'Bank / UPI app declined the payment request (simulated failure). Try another method or retry.',
          updatedAtIso: nowIso,
        };
        rememberGatewaySession(failedSession);
        await durableServerStore.persist();
        sendJson(res, 402, {
          ok: false,
          error: failedSession.failureReason,
          session: failedSession,
        });
        return true;
      }

      if (isLiveMode && validatedUtr) {
        durableServerStore.liveUpiUtrToOrderId.set(validatedUtr, session.orderId);
      }

      // Distinct unforgeable prefixes: sp_pay_live_* vs sp_pay_test_*
      const paymentPrefix = isLiveMode ? 'sp_pay_live_' : 'sp_pay_test_';
      const paymentId = `${paymentPrefix}${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
      const receiptSignature = signGatewayPayload(
        `${session.sessionId}:${paymentId}:${session.orderId}:${session.amount}:PAID:${isLiveMode ? 'LIVE' : 'TEST'}`
      );
      const paidSession: SaptienPaySessionPublic = {
        ...session,
        status: 'PAID',
        paymentId,
        method: allowedMethod,
        instrumentLabel,
        ...(validatedUtr ? { upiUtr: validatedUtr } : {}),
        failureReason: undefined,
        receiptSignature,
        updatedAtIso: nowIso,
      };
      rememberGatewaySession(paidSession);

      durableServerStore.cashfreeLedger.set(session.orderId, {
        cfPaymentId: paymentId,
        orderId: session.orderId,
        tokenNumber: 0,
        customerEmail: session.customerEmail,
        capturedAmount: session.amount,
        paymentStatus: 'SUCCESS',
        refundedAmount: 0,
        capturedAt: nowIso,
        notes: `SaptienPay (${instrumentLabel})`,
      });
      if (caller.authenticated) {
        durableServerStore.cashfreeOrderOwners.set(session.orderId, caller.uid);
      }
      await durableServerStore.persist();

      sendJson(res, 200, {
        ok: true,
        session: paidSession,
      });
      return true;
    }

    const sessionCancelMatch = /^\/api\/gateway\/sessions\/([A-Za-z0-9_-]+)\/cancel$/.exec(
      cleanPath
    );
    if (sessionCancelMatch && method === 'POST') {
      const session = durableServerStore.saptienPaySessions.get(sessionCancelMatch[1]);
      if (!session) {
        sendJson(res, 404, { error: 'Payment session not found.' });
        return true;
      }
      if (!canCallerAccessSession(session.sessionId, caller)) {
        sendJson(res, caller.authenticated ? 403 : 401, {
          error: 'Unauthorized to cancel this payment session.',
        });
        return true;
      }
      if (!canTransitionSaptienPayStatus(session.status, 'CANCELLED')) {
        sendJson(res, 409, { error: `Cannot cancel a ${session.status} payment.`, session });
        return true;
      }
      const cancelled: SaptienPaySessionPublic = {
        ...session,
        status: 'CANCELLED',
        failureReason: 'Cancelled by customer at SaptienPay checkout.',
        updatedAtIso: new Date().toISOString(),
      };
      rememberGatewaySession(cancelled);
      await durableServerStore.persist();
      sendJson(res, 200, { ok: true, session: cancelled });
      return true;
    }

    if (cleanPath === '/api/gateway/verify' && method === 'POST') {
      const body = await readJsonBody(req);
      const sessionId = String(body.sessionId || '');
      const orderId = String(body.orderId || '');
      const expectedAmount =
        body.expectedAmount !== undefined ? Number(body.expectedAmount) : undefined;

      const session = durableServerStore.saptienPaySessions.get(sessionId);
      if (!session || session.orderId !== orderId) {
        sendJson(res, 404, { verified: false, error: 'Matching payment session not found.' });
        return true;
      }
      if (!canCallerAccessSession(session.sessionId, caller)) {
        sendJson(res, caller.authenticated ? 403 : 401, {
          verified: false,
          error: 'Unauthorized to verify this payment session.',
        });
        return true;
      }

      // Prevent sandbox payment sessions from verifying against live canteen mode
      const liveSettings = await resolveServerCanteenSettings(caller, options);
      if (liveSettings && !liveSettings.testMode && session.isTestMode !== false) {
        sendJson(res, 403, {
          verified: false,
          error: 'Sandbox payment sessions cannot be used when the canteen is in Live mode.',
        });
        return true;
      }

      if (expectedAmount !== undefined && expectedAmount !== session.amount) {
        sendJson(res, 409, {
          verified: false,
          error: 'Captured payment amount does not match the expected order total.',
        });
        return true;
      }
      if (session.status !== 'PAID' || !session.paymentId || !session.receiptSignature) {
        sendJson(res, 409, {
          verified: false,
          orderStatus: session.status,
          error: session.failureReason || `Payment is ${session.status}, not PAID.`,
        });
        return true;
      }
      const modeTag = session.isTestMode === false ? 'LIVE' : 'TEST';
      const signatureValid = verifyGatewaySignature(
        `${session.sessionId}:${session.paymentId}:${session.orderId}:${session.amount}:PAID:${modeTag}`,
        session.receiptSignature
      );
      if (!signatureValid) {
        sendJson(res, 403, { verified: false, error: 'Gateway HMAC signature check failed.' });
        return true;
      }
      sendJson(res, 200, {
        verified: true,
        gatewayMode: 'saptienpay',
        orderStatus: 'PAID',
        paymentId: session.paymentId,
        method: session.method,
        instrumentLabel: session.instrumentLabel,
        paymentChannelLabel: session.instrumentLabel,
        upiUtr: session.upiUtr,
        merchantUpiId: session.merchantUpiId,
        isTestMode: session.isTestMode,
        receiptSignature: session.receiptSignature,
        amount: session.amount,
      });
      return true;
    }

    // -------------------------------------------------------------------------
    // ORDER DISCOUNT, CASHFREE, REFUND & RECONCILIATION ROUTES
    // -------------------------------------------------------------------------
    if (cleanPath === '/api/calculate-discount' && method === 'POST') {
      const body = await readJsonBody(req);
      const upcomingSlots = Array.isArray(body.upcomingSlots) ? body.upcomingSlots.slice(0, 100) : [];
      const selectedSlotId = typeof body.selectedSlotId === 'string' ? body.selectedSlotId : '';
      const rawDiscount = typeof body.configuredDiscount === 'number' ? body.configuredDiscount : 3;
      const configuredDiscount = Math.max(0, Math.min(20, rawDiscount));

      const discountMap = evaluateQuietSlotDiscounts(
        upcomingSlots.map((s: Record<string, unknown>) => ({
          slotId: String(s?.slotId || ''),
          bookedCount: Number(s?.bookedCount || 0),
          capacity: Number(s?.capacity || 4),
        })),
        configuredDiscount
      );

      const discountAmount = selectedSlotId ? discountMap[selectedSlotId] || 0 : 0;
      sendJson(res, 200, {
        discountAmount,
        qualifiesForQuietDiscount: discountAmount > 0,
        discountMap,
        calculatedBy: 'server',
        evaluatedAt: new Date().toISOString(),
      });
      return true;
    }

    if (cleanPath === '/api/cashfree/create-order' && method === 'POST') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Sign in before starting a payment order.' });
        return true;
      }
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const slotId = String(body.slotId || '').trim();
      let amount = Number(body.amount || 0);
      const customerEmail = String(caller.email || body.customerEmail || '');
      const customerName = String(body.customerName || 'Saptien Student');
      const customerPhone =
        String(body.customerPhone || '9999999999')
          .replace(/[^0-9]/g, '')
          .slice(-10) || '9999999999';
      const returnUrl = String(body.returnUrl || '');

      if (!ORDER_ID_PATTERN.test(orderId)) {
        sendJson(res, 400, { error: 'orderId is missing or malformed' });
        return true;
      }

      if (Array.isArray(body.items) && body.items.length > 0) {
        const liveSettings = await resolveServerCanteenSettings(caller, options);
        if (liveSettings) {
          const quote = await computeServerOrderQuote({
            rawItems: body.items as unknown[],
            slotId,
            caller,
            settings: liveSettings,
            options,
          });
          amount = quote.totalAmount;
        }
      }

      if (!Number.isFinite(amount) || amount <= 0 || amount > 125000) {
        sendJson(res, 400, { error: 'amount must be between ₹1 and ₹1,25,000' });
        return true;
      }

      if (returnUrl) {
        try {
          const parsedReturn = new URL(returnUrl);
          if (parsedReturn.protocol !== 'https:' && parsedReturn.protocol !== 'http:') {
            sendJson(res, 400, { error: 'Invalid returnUrl protocol.' });
            return true;
          }
          const allowedOrigins = getAllowedOrigins(req);
          if (!allowedOrigins.includes(parsedReturn.origin)) {
            sendJson(res, 400, { error: 'returnUrl origin must match this application.' });
            return true;
          }
        } catch {
          sendJson(res, 400, { error: 'Malformed returnUrl.' });
          return true;
        }
      }

      durableServerStore.cashfreeOrderOwners.set(orderId, caller.uid);
      await durableServerStore.persist();

      const cfg = readCashfreeConfig();
      if (!cfg.enabled) {
        sendJson(res, 200, {
          gatewayMode: 'sandbox_test_ledger',
          orderId,
          paymentSessionId: null,
          orderAmount: amount,
          message: 'Cashfree keys not configured — simulated payment.',
        });
        return true;
      }

      const res2 = await fetch(`${cfg.baseUrl}/pg/orders`, {
        method: 'POST',
        headers: cashfreeHeaders(cfg),
        body: JSON.stringify({
          order_id: orderId,
          order_amount: amount,
          order_currency: 'INR',
          customer_details: {
            customer_id: `cust_${orderId.slice(-12)}`,
            customer_email: customerEmail || 'student@snpsu.edu.in',
            customer_phone: customerPhone,
            customer_name: customerName.slice(0, 100),
          },
          order_meta: returnUrl ? { return_url: returnUrl } : undefined,
          order_note: 'Saptien campus canteen pre-order',
        }),
      });
      const data = await res2.json().catch(() => ({}));
      if (!res2.ok || !data.payment_session_id) {
        console.error('Cashfree create-order failed:', res2.status);
        sendJson(res, 502, {
          error: `Cashfree could not create the order (HTTP ${res2.status}). Verify gateway configuration.`,
        });
        return true;
      }
      sendJson(res, 200, {
        gatewayMode: 'cashfree_api',
        orderId,
        paymentSessionId: data.payment_session_id,
        orderAmount: amount,
        environment:
          (process.env.CASHFREE_ENV || 'SANDBOX').toUpperCase() === 'PRODUCTION'
            ? 'production'
            : 'sandbox',
      });
      return true;
    }

    if (cleanPath === '/api/cashfree/order-status' && method === 'POST') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Sign in to check payment status.' });
        return true;
      }
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      if (!ORDER_ID_PATTERN.test(orderId)) {
        sendJson(res, 400, { error: 'orderId is missing or malformed' });
        return true;
      }
      const ownerUid = durableServerStore.cashfreeOrderOwners.get(orderId);
      if (
        ownerUid &&
        ownerUid !== caller.uid &&
        caller.role !== 'admin' &&
        caller.role !== 'kitchen'
      ) {
        sendJson(res, 403, { error: 'Forbidden: you do not own this payment order.' });
        return true;
      }

      try {
        sendJson(res, 200, await fetchCashfreeOrderStatus(orderId));
      } catch {
        sendJson(res, 502, {
          error: 'Could not verify the payment with Cashfree right now.',
        });
      }
      return true;
    }

    if (cleanPath === '/api/cashfree/record-payment' && method === 'POST') {
      if (!caller.authenticated) {
        sendJson(res, 401, { error: 'Authentication required to record ledger captures.' });
        return true;
      }
      if (caller.kind === 'api_token' || (caller.role !== 'admin' && caller.role !== 'kitchen')) {
        sendJson(res, 403, { error: 'Forbidden: only staff can manually record captures.' });
        return true;
      }

      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const cfPaymentId = String(body.paymentId || `cf_pay_${Date.now()}`).slice(0, 128);
      const tokenNumber = Number(body.tokenNumber || 101);
      const customerEmail = String(body.customerEmail || 'student@snpsu.edu.in').slice(0, 160);
      const capturedAmount = Number(body.capturedAmount || 0);

      if (!ORDER_ID_PATTERN.test(orderId)) {
        sendJson(res, 400, { error: 'orderId is missing or malformed' });
        return true;
      }
      if (!Number.isFinite(capturedAmount) || capturedAmount < 0 || capturedAmount > 125000) {
        sendJson(res, 400, { error: 'capturedAmount must be between 0 and 125000' });
        return true;
      }

      durableServerStore.cashfreeLedger.set(orderId, {
        cfPaymentId,
        orderId,
        tokenNumber,
        customerEmail,
        capturedAmount,
        paymentStatus: 'SUCCESS',
        refundedAmount: 0,
        capturedAt: new Date().toISOString(),
      });
      await durableServerStore.persist();

      sendJson(res, 200, {
        recorded: true,
        cfPaymentId,
      });
      return true;
    }

    if (cleanPath === '/api/cashfree/refund' && method === 'POST') {
      if (!isTrustedRefundRequest(req, caller)) {
        sendJson(res, caller.kind === 'api_token' ? 403 : 401, {
          error:
            caller.kind === 'api_token'
              ? 'Forbidden: API token is not permitted to issue refunds.'
              : 'Authentication required to initiate a refund.',
        });
        return true;
      }
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const paymentId = String(body.paymentId || '');
      const paymentMode = String(body.paymentMode || '');
      const requestedAmount = Number(body.refundAmount || 0);
      const reason = String(body.reason || 'Order cancelled / rejected').slice(0, 200);

      if (!ORDER_ID_PATTERN.test(orderId)) {
        sendJson(res, 400, { error: 'orderId is missing or malformed' });
        return true;
      }
      if (!Number.isFinite(requestedAmount) || requestedAmount <= 0 || requestedAmount > 125000) {
        sendJson(res, 400, { error: 'refundAmount must be between 1 and 125000' });
        return true;
      }

      const matchingGatewaySess = Array.from(durableServerStore.saptienPaySessions.values()).find(
        (s) => s.orderId === orderId
      );
      const ownerUid =
        durableServerStore.cashfreeOrderOwners.get(orderId) ||
        (matchingGatewaySess
          ? durableServerStore.saptienPaySessionOwners.get(matchingGatewaySess.sessionId)
          : null);

      const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
      const isOwner = Boolean(ownerUid && caller.uid === ownerUid);
      if (!isStaff && !isOwner) {
        sendJson(res, 403, { error: 'Forbidden: only staff or the order owner may initiate a refund.' });
        return true;
      }

      const ledgerEntry = durableServerStore.cashfreeLedger.get(orderId);
      let refundAmount = Math.round(requestedAmount);
      if (ledgerEntry) {
        const decision = validateRefundRequest({
          order: {
            totalAmount: ledgerEntry.capturedAmount,
            paymentId: ledgerEntry.cfPaymentId || paymentId,
            createdAtMs: Date.parse(ledgerEntry.capturedAt) || Date.now(),
            status: 'placed',
            refundStatus: ledgerEntry.paymentStatus === 'REFUNDED' ? 'processed' : 'none',
          },
          requestedAmount,
          nowMs: Date.now(),
        });
        if (!decision.allowed) {
          sendJson(res, 409, { refundStatus: 'failed', error: decision.reason });
          return true;
        }
        refundAmount = decision.amount;
      }

      const cfg = readCashfreeConfig();
      const hasLiveCredentials = cfg.enabled;
      const isSaptienPayOrder =
        paymentMode === 'saptienpay' || paymentId.startsWith('sp_pay_');
      const isTestModeOrder =
        isSaptienPayOrder ||
        paymentMode === 'test' ||
        paymentId.startsWith('test_') ||
        paymentId.startsWith('local_') ||
        (paymentMode !== 'cashfree' && paymentId.startsWith('cf_pay_'));

      const refundId = isSaptienPayOrder
        ? `sp_rfnd_${orderId.slice(-6)}_${Date.now().toString().slice(-5)}`
        : `cf_rfnd_${orderId.slice(-6)}_${Date.now().toString().slice(-5)}`;
      let usedLiveGateway = false;

      if (hasLiveCredentials && !isTestModeOrder) {
        let gatewayPaymentId = /^\d+$/.test(paymentId) ? paymentId : '';
        if (!gatewayPaymentId) {
          try {
            const paymentsRes = await fetch(
              `${cfg.baseUrl}/pg/orders/${encodeURIComponent(orderId)}/payments`,
              { headers: cashfreeHeaders(cfg) }
            );
            if (paymentsRes.ok) {
              gatewayPaymentId = extractCashfreePaymentId(await paymentsRes.json(), ledgerEntry) || '';
            }
          } catch {
            gatewayPaymentId = '';
          }
        }

        if (gatewayPaymentId) {
          usedLiveGateway = true;
          let cfRes: Response;
          try {
            cfRes = await fetch(
              `${cfg.baseUrl}/pg/payments/${encodeURIComponent(gatewayPaymentId)}/refunds`,
              {
                method: 'POST',
                headers: cashfreeHeaders(cfg),
                body: JSON.stringify({
                  refund_amount: refundAmount,
                  refund_id: refundId,
                  refund_note: reason.slice(0, 100),
                }),
              }
            );
          } catch (err) {
            console.error('Cashfree refund request failed:', err);
            sendJson(res, 502, {
              refundStatus: 'failed',
              refundId,
              error: 'Cashfree gateway is unreachable — the refund was NOT issued. Please retry.',
            });
            return true;
          }
          if (!cfRes.ok) {
            console.error(`Cashfree refund rejected (HTTP ${cfRes.status})`);
            sendJson(res, 502, {
              refundStatus: 'failed',
              refundId,
              error: `Cashfree rejected the refund (HTTP ${cfRes.status}) — the refund was NOT issued.`,
            });
            return true;
          }
        }
      }

      for (const sess of durableServerStore.saptienPaySessions.values()) {
        if (sess.orderId === orderId && canTransitionSaptienPayStatus(sess.status, 'REFUNDED')) {
          rememberGatewaySession({
            ...sess,
            status: 'REFUNDED',
            failureReason: `Refunded: ${reason}`,
            updatedAtIso: new Date().toISOString(),
          });
        }
      }

      const existing = durableServerStore.cashfreeLedger.get(orderId);
      if (existing) {
        existing.paymentStatus = 'REFUNDED';
        existing.refundedAmount = refundAmount;
        durableServerStore.cashfreeLedger.set(orderId, existing);
      } else {
        durableServerStore.cashfreeLedger.set(orderId, {
          cfPaymentId: paymentId || `cf_pay_${orderId.slice(-6)}`,
          orderId,
          tokenNumber: Number(body.tokenNumber || 100),
          customerEmail: String(body.customerEmail || 'student@snpsu.edu.in').slice(0, 160),
          capturedAmount: refundAmount,
          paymentStatus: 'REFUNDED',
          refundedAmount: refundAmount,
          capturedAt: new Date().toISOString(),
          notes: `Refunded: ${reason}`,
        });
      }
      await durableServerStore.persist();

      sendJson(res, 200, {
        refundStatus: 'processed',
        refundId,
        refundAmount,
        reason,
        gatewayMode: usedLiveGateway
          ? 'cashfree_api'
          : isSaptienPayOrder
            ? 'saptienpay'
            : 'sandbox_test_ledger',
        processedAt: new Date().toISOString(),
      });
      return true;
    }

    if (cleanPath === '/api/cashfree/reconcile' && method === 'POST') {
      if (!caller.authenticated) {
        sendJson(res, 401, { error: 'Sign in as Admin to run financial reconciliation.' });
        return true;
      }
      const allowedReconcile =
        (caller.kind !== 'api_token' && caller.role === 'admin') ||
        hasApiScope(caller, 'reconcile:run');
      if (!allowedReconcile) {
        sendJson(res, 403, { error: 'Forbidden: only Canteen Admins or reconcile tokens can run reconciliation.' });
        return true;
      }

      const body = await readJsonBody(req);
      const rawOrders = Array.isArray(body.dbOrders) ? body.dbOrders : [];
      if (rawOrders.length > 500) {
        sendJson(res, 400, { error: 'Reconciliation supports up to 500 orders per batch.' });
        return true;
      }
      const dbOrders = rawOrders as CanteenOrder[];
      const includeSimulatedDiscrepancies = body.includeSimulatedDiscrepancies === true;

      const cfList: CashfreePaymentRecord[] = [];

      dbOrders.forEach((order, index) => {
        const ledgerEntry = durableServerStore.cashfreeLedger.get(order.id);
        if (ledgerEntry) {
          cfList.push(ledgerEntry);
          return;
        }

        if (order.id.includes('mismatch')) {
          cfList.push({
            cfPaymentId: order.paymentId || `cf_pay_${order.tokenNumber}`,
            orderId: order.id,
            tokenNumber: order.tokenNumber,
            customerEmail: order.userEmail,
            capturedAmount: order.totalAmount + 5,
            paymentStatus: 'SUCCESS',
            refundedAmount: 0,
            capturedAt: new Date(order.createdAtMs).toISOString(),
          });
          return;
        }

        if (order.id.includes('missing_cf')) {
          return;
        }

        cfList.push({
          cfPaymentId: order.paymentId || `cf_pay_${order.tokenNumber}_${index}`,
          orderId: order.id,
          tokenNumber: order.tokenNumber,
          customerEmail: order.userEmail,
          capturedAmount: order.totalAmount,
          paymentStatus: order.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
          refundedAmount: order.refundStatus === 'processed' ? order.totalAmount : 0,
          capturedAt: new Date(order.createdAtMs || Date.now()).toISOString(),
        });
      });

      if (includeSimulatedDiscrepancies) {
        cfList.push({
          cfPaymentId: 'cf_pay_994182_orphan',
          orderId: 'cf_orphan_webhook_994',
          tokenNumber: 994,
          customerEmail: 'karthik.v@snpsu.edu.in',
          capturedAmount: 75,
          paymentStatus: 'SUCCESS',
          refundedAmount: 0,
          capturedAt: new Date().toISOString(),
          notes: 'UPI capture webhook timeout — captured in Cashfree, order doc missing in DB',
        });
      }

      const rows = reconcileOrdersWithCashfree(dbOrders, cfList);
      const matchedCount = rows.filter((r) => r.reconciliationStatus === 'MATCHED').length;
      const mismatchCount = rows.length - matchedCount;

      sendJson(res, 200, {
        rows,
        summary: {
          totalChecked: rows.length,
          matchedCount,
          mismatchCount,
          dbTotalRevenue: dbOrders
            .filter((o) => o.refundStatus !== 'processed')
            .reduce((s, o) => s + o.totalAmount, 0),
          cfTotalCaptured: cfList
            .filter((c) => c.paymentStatus !== 'REFUNDED')
            .reduce((s, c) => s + c.capturedAmount, 0),
        },
      });
      return true;
    }

    sendJson(res, 404, { error: 'Unknown API endpoint.' });
    return true;
  } catch (err) {
    if (err instanceof HttpRequestError) {
      sendJson(res, err.statusCode, { error: err.message });
      return true;
    }
    console.error('Saptien API internal error:', err);
    sendJson(res, 500, {
      error: 'Payment server encountered an unexpected error. Please retry.',
    });
    return true;
  }
}

export function canteenServerVitePlugin(): Plugin {
  return {
    name: 'canteen-server-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleCanteenApiRequest(req, res);
        if (handled) {
          return;
        }
        if (req.method === 'GET' && req.url) {
          const [rawPath, rawQuery] = req.url.split('?');
          const clean = rawPath.toLowerCase();
          if (
            clean === '/kitchen' ||
            clean === '/kitchen/' ||
            clean === '/admin' ||
            clean === '/admin/' ||
            clean === '/order' ||
            clean === '/order/' ||
            clean === '/customer' ||
            clean === '/customer/' ||
            clean === '/menu' ||
            clean === '/menu/' ||
            clean === '/orders' ||
            clean === '/orders/' ||
            clean === '/profile' ||
            clean === '/profile/' ||
            clean === '/payments' ||
            clean === '/payments/' ||
            clean === '/payment' ||
            clean === '/payment/' ||
            clean === '/gateway' ||
            clean === '/gateway/' ||
            clean === '/pay' ||
            clean === '/pay/'
          ) {
            req.url = rawQuery ? `/?${rawQuery}` : '/';
          }
        }
        next();
      });
    },
  };
}

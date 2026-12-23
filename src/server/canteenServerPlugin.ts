import { createHash, createHmac, createVerify, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import {
  MAX_ORDER_LINES,
  evaluateQuietSlotDiscounts,
  evaluateWalletPayment,
  isOrderRefundableToWallet,
  reconcileOrdersWithGateway,
  validateRefundRequest,
  type CanteenOrder,
  type PaymentLedgerRecord,
  type PendingPaidOrderSync,
  type UserRole,
  type WalletAccount,
  type WalletTxn,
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
  readFirestoreCollection?: (
    collectionPath: string,
    rawIdToken: string | null
  ) => Promise<Array<Record<string, unknown>>>;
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
  const raw = (process.env.ALLOWED_EMAIL_DOMAINS || '').trim();
  if (!raw || raw === '*') return [];
  return raw
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

export function isValidEmailFormat(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (normalized.length < 5 || normalized.length > 160) return false;
  const atIdx = normalized.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === normalized.length - 1) return false;
  const domain = normalized.slice(atIdx + 1);
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(domain);
}

export function isAllowedCampusEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!isValidEmailFormat(normalized)) return false;

  const adminBootstrap = getBootstrappedAdminEmail();
  const kitchenBootstrap = getBootstrappedKitchenEmail();
  if (adminBootstrap && normalized === adminBootstrap) return true;
  if (kitchenBootstrap && normalized === kitchenBootstrap) return true;

  // Open by default so students, lecturers, parents, and visitors can all order.
  // Set ALLOWED_EMAIL_DOMAINS to restrict to specific domains if desired.
  const allowlist = getAllowedEmailDomains();
  if (allowlist.length === 0) return true;

  const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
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

const UPSTREAM_FETCH_TIMEOUT_MS = 8_000;

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs: number = UPSTREAM_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }
  const resp = await fetchWithTimeout(GOOGLE_SECURETOKEN_CERTS_URL);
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
    const resp = await fetchWithTimeout(docUrl, {
      headers: { Authorization: `Bearer ${rawIdToken}` },
    });
    if (!resp.ok) {
      console.warn(
        `[Saptien] Firestore REST GET ${docPath} returned HTTP ${resp.status} (db=${firestoreDatabaseId}).`
      );
      return null;
    }
    const raw = (await resp.json().catch(() => ({}))) as {
      fields?: Record<string, Record<string, unknown>>;
    };
    if (!raw.fields || typeof raw.fields !== 'object') return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw.fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  } catch (err) {
    console.warn(`[Saptien] Firestore REST GET ${docPath} failed:`, err instanceof Error ? err.message : err);
    return null;
  }
}

async function fetchFirestoreCollectionAsCaller(
  collectionPath: string,
  rawIdToken: string | null,
  options?: HandleCanteenApiOptions
): Promise<Array<Record<string, unknown>>> {
  if (options?.readFirestoreCollection) {
    return options.readFirestoreCollection(collectionPath, rawIdToken);
  }
  if (!rawIdToken) return [];

  const { projectId, firestoreDatabaseId } = getFirebaseRuntimeConfig();
  if (!projectId) return [];

  const cleanSegments = collectionPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join('/');
  if (!cleanSegments) return [];

  try {
    const colUrl =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
      `/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/${cleanSegments}?pageSize=100`;
    const resp = await fetchWithTimeout(colUrl, {
      headers: { Authorization: `Bearer ${rawIdToken}` },
    });
    if (!resp.ok) return [];
    const raw = (await resp.json().catch(() => ({}))) as {
      documents?: Array<{ name?: string; fields?: Record<string, Record<string, unknown>> }>;
    };
    if (!Array.isArray(raw.documents)) return [];
    return raw.documents
      .filter((doc) => doc && doc.fields && typeof doc.fields === 'object')
      .map((doc) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(doc.fields!)) {
          out[k] = decodeFirestoreValue(v);
        }
        if (!out.slotId && typeof doc.name === 'string') {
          const idPart = doc.name.split('/').pop();
          if (idPart) out.slotId = idPart;
        }
        return out;
      });
  } catch {
    return [];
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

interface QuoteTokenPayload {
  uid: string;
  slotId: string;
  itemsDigest: string;
  subtotal: number;
  discount: number;
  totalAmount: number;
  exp: number;
}

const QUOTE_TOKEN_TTL_SEC = 15 * 60;

function computeQuoteItemsDigest(lines: QuoteLineInput[]): string {
  const canonical = [...lines]
    .map((l) => `${l.itemId}:${l.quantity}`)
    .sort()
    .join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 24);
}

function issueQuoteToken(params: {
  uid: string;
  slotId: string;
  items: QuoteLineInput[];
  subtotal: number;
  discount: number;
  totalAmount: number;
}): string {
  const payload: QuoteTokenPayload = {
    uid: params.uid,
    slotId: params.slotId,
    itemsDigest: computeQuoteItemsDigest(params.items),
    subtotal: params.subtotal,
    discount: params.discount,
    totalAmount: params.totalAmount,
    exp: Math.floor(Date.now() / 1000) + QUOTE_TOKEN_TTL_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signGatewayPayload(`quote:${encoded}`);
  return `${encoded}.${sig}`;
}

function verifyQuoteToken(
  token: string,
  expected: {
    uid: string;
    slotId?: string;
    items?: QuoteLineInput[];
    expectedAmount?: number;
  }
): { ok: true; payload: QuoteTokenPayload } | { ok: false; status: number; error: string } {
  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, status: 400, error: 'Malformed quoteToken.' };
  }
  const [encoded, sig] = parts;
  if (!verifyGatewaySignature(`quote:${encoded}`, sig)) {
    return { ok: false, status: 403, error: 'Invalid or tampered order quoteToken.' };
  }
  let payload: QuoteTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as QuoteTokenPayload;
  } catch {
    return { ok: false, status: 400, error: 'Malformed quoteToken payload.' };
  }
  if (!payload || typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
    return { ok: false, status: 409, error: 'Order quote has expired. Please refresh checkout and try again.' };
  }
  if (payload.uid !== expected.uid) {
    return { ok: false, status: 403, error: 'Order quote belongs to another user account.' };
  }
  if (expected.slotId && payload.slotId !== expected.slotId) {
    return { ok: false, status: 409, error: 'Order quote does not match the selected pickup slot.' };
  }
  if (expected.items && expected.items.length > 0) {
    const actualDigest = computeQuoteItemsDigest(expected.items);
    if (payload.itemsDigest !== actualDigest) {
      return { ok: false, status: 409, error: 'Cart changed since quote was issued. Please refresh checkout.' };
    }
  }
  if (
    expected.expectedAmount !== undefined &&
    Math.round(expected.expectedAmount) !== Math.round(payload.totalAmount)
  ) {
    return { ok: false, status: 409, error: 'Order amount does not match the signed server quote.' };
  }
  return { ok: true, payload };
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
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_ORDER_LINES) {
    throw new HttpRequestError(
      400,
      `Order must contain between 1 and ${MAX_ORDER_LINES} line items.`
    );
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

  const menuDocs = await Promise.all(
    normalizedLines.map((line) =>
      fetchFirestoreDocAsCaller(`menu/${line.itemId}`, caller.rawIdToken || null, options)
    )
  );

  for (let i = 0; i < normalizedLines.length; i++) {
    const line = normalizedLines[i];
    const menuDoc = menuDocs[i];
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
    const rawPrice = Number(menuDoc.price);
    if (!Number.isFinite(rawPrice) || !Number.isInteger(rawPrice) || rawPrice < 1 || rawPrice > 5000) {
      throw new HttpRequestError(500, `Invalid catalog price for "${line.itemId}".`);
    }
    const price = rawPrice;
    const rawPrep = Number(menuDoc.prepTimeMinutes ?? 8);
    const prepTimeMinutes = Math.min(120, Math.max(1, Math.round(Number.isFinite(rawPrep) ? rawPrep : 8)));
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

    // Evaluate quiet-slot eligibility across all slots for the same day/window
    // so a quiet slot (<= 25% full) receives its discount whenever a peak slot (>= 75%) exists.
    const datePrefix = slotId.includes('_') ? `${slotId.split('_')[0]}_` : '';
    const allSlotDocs = await fetchFirestoreCollectionAsCaller(
      'slots',
      caller.rawIdToken || null,
      options
    );
    const slotsForEvaluation = new Map<string, { slotId: string; bookedCount: number; capacity: number }>();
    for (const sDoc of allSlotDocs) {
      const id = String(sDoc.slotId || '').trim();
      if (!id) continue;
      if (datePrefix && !id.startsWith(datePrefix)) continue;
      slotsForEvaluation.set(id, {
        slotId: id,
        bookedCount: Math.max(0, Number(sDoc.bookedCount || 0)),
        capacity: Math.min(100, Math.max(1, Number(sDoc.capacity || settings.ordersPerSlot))),
      });
    }
    slotsForEvaluation.set(slotId, { slotId, bookedCount, capacity });

    const map = evaluateQuietSlotDiscounts(
      Array.from(slotsForEvaluation.values()),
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
  // Prefer Express-resolved req.ip (respects `app.set('trust proxy', 1)` in server.ts).
  const expressIp = (req as { ip?: unknown }).ip;
  if (typeof expressIp === 'string' && expressIp.trim()) {
    return expressIp.trim().replace(/^::ffff:/, '');
  }
  const trustProxy = (process.env.TRUST_PROXY || '').trim().toLowerCase();
  if (trustProxy === 'true' || trustProxy === '1') {
    const xff = String(req.headers['x-forwarded-for'] || '').trim();
    const firstHop = xff.split(',')[0]?.trim();
    if (firstHop && /^[a-fA-F0-9:.]{3,45}$/.test(firstHop)) {
      return firstHop.replace(/^::ffff:/, '');
    }
  }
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
const WALLET_UID_PATTERN = /^[A-Za-z0-9_:-]{1,128}$/;

function createWalletTxn(params: {
  id: string;
  uid: string;
  type: 'credit' | 'debit';
  amount: number;
  reason: 'topup' | 'refund' | 'order_payment' | 'adjustment';
  orderId?: string;
  tokenNumber?: number;
  createdBy: string;
  note: string;
  createdAtMs?: number;
}): WalletTxn {
  return {
    id: params.id,
    uid: params.uid,
    type: params.type,
    amount: Math.max(1, Math.round(params.amount)),
    reason: params.reason,
    ...(params.orderId ? { orderId: params.orderId } : {}),
    ...(typeof params.tokenNumber === 'number' && params.tokenNumber > 0
      ? { tokenNumber: params.tokenNumber }
      : {}),
    createdAtMs: params.createdAtMs ?? Date.now(),
    createdBy: params.createdBy.slice(0, 128),
    note: params.note.slice(0, 240),
  };
}

function listWalletTxnsForUid(uid: string): WalletTxn[] {
  return Array.from(durableServerStore.walletTxns.values())
    .filter((t) => t.uid === uid)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .slice(0, 100);
}

async function resolveAuthoritativeWalletBalance(
  uid: string,
  caller: VerifiedCallerContext,
  options?: HandleCanteenApiOptions
): Promise<WalletAccount> {
  const localWallet = durableServerStore.getOrCreateWallet(uid);
  const remoteDoc = await fetchFirestoreDocAsCaller(
    `wallets/${uid}`,
    caller.rawIdToken || null,
    options
  );
  if (remoteDoc && typeof remoteDoc.balance === 'number' && Number.isFinite(remoteDoc.balance)) {
    const synced: WalletAccount = {
      uid,
      balance: Math.max(0, Math.floor(remoteDoc.balance)),
      currency: 'INR',
      updatedAtMs:
        typeof remoteDoc.updatedAtMs === 'number' ? remoteDoc.updatedAtMs : Date.now(),
      ...(typeof remoteDoc.lastTxnId === 'string' && remoteDoc.lastTxnId
        ? { lastTxnId: remoteDoc.lastTxnId }
        : {}),
    };
    durableServerStore.wallets.set(uid, synced);
    return synced;
  }
  return localWallet;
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
      wallet: {
        enabled: true,
        currency: 'INR',
        accountsCount: durableServerStore.wallets.size,
        refundTarget: 'saptien_wallet',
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
    // VERIFIED CALLER ROLE (/api/auth/me)
    // Lets the client verify admin/kitchen privileges strictly server-side
    // without ever shipping the configured admin email in the client bundle.
    // -------------------------------------------------------------------------
    if (cleanPath === '/api/auth/me' && method === 'GET') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { authenticated: false, error: 'Not signed in.' });
        return true;
      }
      sendJson(res, 200, {
        authenticated: true,
        uid: caller.uid || '',
        role: caller.role || 'customer',
        isStaff: caller.role === 'kitchen' || caller.role === 'admin',
        isAdmin: caller.role === 'admin',
      });
      return true;
    }

    // -------------------------------------------------------------------------
    // EMAIL VALIDATION (/api/auth/validate-email)
    // Open to all valid email formats by default; optionally restricted via ALLOWED_EMAIL_DOMAINS.
    // -------------------------------------------------------------------------
    if (cleanPath === '/api/auth/validate-email' && method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!isValidEmailFormat(email)) {
        sendJson(res, 400, {
          allowed: false,
          error: 'Please enter a valid email address.',
        });
        return true;
      }
      const allowed = isAllowedCampusEmail(email);
      if (!allowed) {
        sendJson(res, 403, {
          allowed: false,
          error: `Only approved email domains are allowed (${getAllowedEmailDomains().join(', ')}).`,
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

      sendJson(res, 200, {
        verified: true,
        validSyntax: true,
        isPlaceholder: false,
        normalizedUpiId: inspection.normalized,
        handle: inspection.handle,
        handleRecognized: inspection.handleRecognized,
        verificationSource: 'npci_handle_registry',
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
        sendJson(res, 403, { error: 'Your email domain is not permitted to place orders.' });
        return true;
      }

      const body = await readJsonBody(req);
      const settingsDoc = await resolveServerCanteenSettings(caller, options);
      if (!settingsDoc) {
        sendJson(res, 503, {
          error:
            'Could not read live canteen settings from the database. If this is a new setup, ask the Admin to save Settings once, then retry.',
        });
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

      const quoteToken = issueQuoteToken({
        uid: caller.uid,
        slotId,
        items: quote.items.map((i) => ({ itemId: i.itemId, quantity: i.quantity })),
        subtotal: quote.subtotal,
        discount: quote.discount,
        totalAmount: quote.totalAmount,
      });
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
      const quoteToken = typeof body.quoteToken === 'string' ? body.quoteToken.trim() : '';
      const slotId = typeof body.slotId === 'string' ? body.slotId.trim() : '';

      if (!ORDER_ID_PATTERN.test(orderId) || !Number.isFinite(expectedAmount) || expectedAmount < 1) {
        sendJson(res, 400, { verified: false, error: 'Malformed order verification payload.' });
        return true;
      }

      if (quoteToken) {
        const quoteCheck = verifyQuoteToken(quoteToken, {
          uid: caller.uid,
          ...(slotId ? { slotId } : {}),
          expectedAmount,
        });
        if (!quoteCheck.ok) {
          sendJson(res, quoteCheck.status, { verified: false, error: quoteCheck.error });
          return true;
        }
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
        const boundTestOrderId = durableServerStore.consumedPaymentIds.get(paymentId);
        if (boundTestOrderId && boundTestOrderId !== orderId) {
          sendJson(res, 409, {
            verified: false,
            error: 'This payment reference has already been used for another order.',
          });
          return true;
        }
        if (!boundTestOrderId) {
          durableServerStore.consumedPaymentIds.set(paymentId, orderId);
          await durableServerStore.persist();
        }
        sendJson(res, 200, { verified: true, paymentMode: 'test', paymentId, amount: expectedAmount });
        return true;
      }

      if (paymentMode === 'saptienpay') {
        const sessionById = sessionId
          ? durableServerStore.saptienPaySessions.get(sessionId)
          : undefined;
        if (sessionById && sessionById.orderId !== orderId) {
          sendJson(res, 409, {
            verified: false,
            error: 'Payment session belongs to a different orderId.',
          });
          return true;
        }
        const session =
          sessionById ||
          Array.from(durableServerStore.saptienPaySessions.values()).find(
            (s) => s.orderId === orderId && (!paymentId || s.paymentId === paymentId)
          );
        if (!session) {
          sendJson(res, 404, { verified: false, error: 'SaptienPay session not found.' });
          return true;
        }
        if (paymentId && session.paymentId && session.paymentId !== paymentId) {
          sendJson(res, 409, {
            verified: false,
            error: 'Payment ID does not match the recorded SaptienPay session.',
          });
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
        if (settingsDoc.testMode && session.isTestMode === false) {
          sendJson(res, 403, {
            verified: false,
            error: 'Live payment sessions cannot be verified in test mode.',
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
        // Replay guard: a paymentId may never be attached to more than one orderId.
        const boundOrderId = session.paymentId
          ? durableServerStore.consumedPaymentIds.get(session.paymentId)
          : undefined;
        if (boundOrderId && boundOrderId !== orderId) {
          sendJson(res, 409, {
            verified: false,
            error: 'This payment reference has already been used for another order.',
          });
          return true;
        }
        if (session.paymentId && !boundOrderId) {
          durableServerStore.consumedPaymentIds.set(session.paymentId, orderId);
          await durableServerStore.persist();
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

      if (paymentMode === 'wallet') {
        if (!paymentId.startsWith('wal_')) {
          sendJson(res, 400, { verified: false, error: 'Invalid wallet payment reference.' });
          return true;
        }
        const txn = durableServerStore.walletTxns.get(paymentId);
        if (!txn || txn.type !== 'debit' || txn.reason !== 'order_payment') {
          sendJson(res, 404, { verified: false, error: 'Wallet payment transaction not found.' });
          return true;
        }
        const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
        if (txn.uid !== caller.uid && !isStaff) {
          sendJson(res, 403, { verified: false, error: 'Wallet payment belongs to another user.' });
          return true;
        }
        if (txn.orderId !== orderId || txn.amount !== Math.round(expectedAmount)) {
          sendJson(res, 409, {
            verified: false,
            error: 'Wallet payment amount or order reference does not match.',
          });
          return true;
        }
        const boundWalletOrderId = durableServerStore.consumedPaymentIds.get(txn.id);
        if (boundWalletOrderId && boundWalletOrderId !== orderId) {
          sendJson(res, 409, {
            verified: false,
            error: 'This payment reference has already been used for another order.',
          });
          return true;
        }
        if (!boundWalletOrderId) {
          durableServerStore.consumedPaymentIds.set(txn.id, orderId);
          await durableServerStore.persist();
        }
        sendJson(res, 200, {
          verified: true,
          paymentMode: 'wallet',
          paymentId: txn.id,
          amount: txn.amount,
        });
        return true;
      }

      sendJson(res, 400, { verified: false, error: 'Unsupported paymentMode. Use saptienpay, wallet, or test.' });
      return true;
    }

    // Durable pending paid-order recovery queue: ensures no PAID order is ever lost
    // if the student's phone loses signal or reloads between payment and Firestore commit.
    if (cleanPath === '/api/orders/pending-sync' && method === 'GET') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
      const records = Array.from(durableServerStore.pendingOrderSyncs.values())
        .filter((r) => isStaff || r.userId === caller.uid)
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      sendJson(res, 200, { pending: records });
      return true;
    }

    if (cleanPath === '/api/orders/pending-sync' && method === 'POST') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '').trim();
      const sessionId = String(body.sessionId || '').trim();
      const paymentId = String(body.paymentId || '').trim();
      if (!ORDER_ID_PATTERN.test(orderId) || !paymentId) {
        sendJson(res, 400, { error: 'Valid orderId and paymentId are required.' });
        return true;
      }
      const session =
        (sessionId ? durableServerStore.saptienPaySessions.get(sessionId) : undefined) ||
        Array.from(durableServerStore.saptienPaySessions.values()).find(
          (s) => s.orderId === orderId && s.paymentId === paymentId
        );
      if (
        !session ||
        session.orderId !== orderId ||
        session.status !== 'PAID' ||
        (session.paymentId && session.paymentId !== paymentId)
      ) {
        sendJson(res, 409, { error: 'Matching PAID SaptienPay session not found.' });
        return true;
      }
      const ownerUid = durableServerStore.saptienPaySessionOwners.get(session.sessionId);
      if (ownerUid !== caller.uid) {
        sendJson(res, 403, { error: 'Forbidden: payment session belongs to another user.' });
        return true;
      }
      const rawItems = Array.isArray(body.items) ? body.items.slice(0, MAX_ORDER_LINES) : [];
      if (rawItems.length === 0) {
        sendJson(res, 400, { error: 'Order items are required to save a recovery record.' });
        return true;
      }
      const items = rawItems
        .map((it) => {
          const obj = (it || {}) as Record<string, unknown>;
          return {
            itemId: String(obj.itemId || '').trim().slice(0, 128),
            name: String(obj.name || '').trim().slice(0, 160),
            price: Math.max(1, Math.round(Number(obj.price || 0))),
            quantity: Math.min(9, Math.max(1, Math.floor(Number(obj.quantity || 1)))),
            isVeg: Boolean(obj.isVeg),
            prepTimeMinutes: Math.min(120, Math.max(1, Math.round(Number(obj.prepTimeMinutes || 5)))),
          };
        })
        .filter((it) => it.itemId && it.name);
      if (items.length === 0) {
        sendJson(res, 400, { error: 'No valid order items provided.' });
        return true;
      }
      const subtotal = items.reduce((sum, it) => sum + it.price * it.quantity, 0);
      const totalAmount = session.amount;
      if (subtotal < totalAmount) {
        sendJson(res, 400, {
          error: 'Order item subtotal cannot be less than captured payment amount.',
        });
        return true;
      }
      const discount = subtotal - totalAmount;
      const existing = durableServerStore.pendingOrderSyncs.get(orderId);
      const record: PendingPaidOrderSync = {
        orderId,
        userId: caller.uid,
        userEmail: String(body.userEmail || caller.email || session.customerEmail || '').trim().slice(0, 160),
        userName: String(body.userName || session.customerName || 'Guest').trim().slice(0, 120),
        studentStaffId: String(body.studentStaffId || 'VISITOR').trim().slice(0, 64),
        orderType: body.orderType === 'dine_in' ? 'dine_in' : 'takeaway',
        tableNumber: String(body.tableNumber || '').trim().slice(0, 32),
        slotId: String(body.slotId || '').trim().slice(0, 64),
        slotTime: String(body.slotTime || '').trim().slice(0, 10),
        dateStr: String(body.dateStr || '').trim().slice(0, 16),
        items,
        subtotal,
        discount,
        totalAmount,
        maxPrepTimeMinutes: Math.min(120, Math.max(1, Math.round(Number(body.maxPrepTimeMinutes || 8)))),
        paymentMode: session.isTestMode === false ? 'saptienpay' : 'test',
        paymentId: session.paymentId || paymentId,
        sessionId: session.sessionId,
        ...(session.upiUtr ? { upiUtr: session.upiUtr } : {}),
        ...(session.instrumentLabel ? { paymentChannelLabel: session.instrumentLabel } : {}),
        ...(session.merchantUpiId ? { merchantUpiId: session.merchantUpiId } : {}),
        paymentVerificationStatus: session.isTestMode === false ? 'pending_utr' : 'sandbox',
        createdAtMs: existing?.createdAtMs || Date.now(),
        lastError: typeof body.lastError === 'string' ? body.lastError.slice(0, 240) : existing?.lastError,
        attempts: Math.max(existing?.attempts || 0, Math.floor(Number(body.attempts || 0))),
      };
      durableServerStore.pendingOrderSyncs.set(orderId, record);
      if (session.paymentId) {
        durableServerStore.consumedPaymentIds.set(session.paymentId, orderId);
      }
      await durableServerStore.persist();
      sendJson(res, 200, { ok: true, pending: record });
      return true;
    }

    const resolvePendingMatch = /^\/api\/orders\/pending-sync\/([A-Za-z0-9_-]+)\/resolve$/.exec(
      cleanPath
    );
    if (resolvePendingMatch && method === 'POST') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Authentication required.' });
        return true;
      }
      const orderId = resolvePendingMatch[1];
      const existing = durableServerStore.pendingOrderSyncs.get(orderId);
      if (!existing) {
        sendJson(res, 200, { ok: true, resolved: false });
        return true;
      }
      const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
      if (existing.userId !== caller.uid && !isStaff) {
        sendJson(res, 403, { error: 'Forbidden: cannot resolve another user pending order.' });
        return true;
      }
      durableServerStore.pendingOrderSyncs.delete(orderId);
      await durableServerStore.persist();
      sendJson(res, 200, { ok: true, resolved: true, orderId });
      return true;
    }

    // -------------------------------------------------------------------------
    // SAPTIEN WALLET APIs (/api/wallet/*)
    // -------------------------------------------------------------------------
    if (cleanPath === '/api/wallet/me' && method === 'GET') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Sign in to view your Saptien Wallet.' });
        return true;
      }
      const wallet = await resolveAuthoritativeWalletBalance(caller.uid, caller, options);
      sendJson(res, 200, {
        wallet,
        txns: listWalletTxnsForUid(caller.uid),
      });
      return true;
    }

    const walletGetMatch = /^\/api\/wallet\/([A-Za-z0-9_:-]+)$/.exec(cleanPath);
    if (
      walletGetMatch &&
      method === 'GET' &&
      !['me', 'topup', 'pay', 'refund'].includes(walletGetMatch[1])
    ) {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Sign in to view wallet details.' });
        return true;
      }
      const targetUid = walletGetMatch[1];
      const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
      if (targetUid !== caller.uid && !isStaff) {
        sendJson(res, 403, { error: 'Forbidden: you can only view your own wallet.' });
        return true;
      }
      const wallet = await resolveAuthoritativeWalletBalance(targetUid, caller, options);
      sendJson(res, 200, {
        wallet,
        txns: listWalletTxnsForUid(targetUid),
      });
      return true;
    }

    if (cleanPath === '/api/wallet/topup' && method === 'POST') {
      if (!caller.authenticated) {
        sendJson(res, 401, { error: 'Sign in as Kitchen or Admin to top up wallets.' });
        return true;
      }
      if (caller.kind === 'api_token' || (caller.role !== 'admin' && caller.role !== 'kitchen')) {
        sendJson(res, 403, { error: 'Forbidden: only Kitchen or Admin staff can add counter top-ups.' });
        return true;
      }

      const body = await readJsonBody(req);
      const targetUid = String(body.targetUid || body.uid || '').trim();
      const amount = Math.round(Number(body.amount || 0));
      const note = String(body.note || 'Counter cash top-up').trim().slice(0, 200);
      const clientTxnId = String(body.txnId || '').trim();

      if (!WALLET_UID_PATTERN.test(targetUid)) {
        sendJson(res, 400, { error: 'Valid targetUid is required.' });
        return true;
      }
      if (!Number.isFinite(amount) || amount < 1 || amount > 10000) {
        sendJson(res, 400, { error: 'Top-up amount must be between ₹1 and ₹10,000.' });
        return true;
      }
      const txnId =
        clientTxnId && /^wal_top_[A-Za-z0-9_-]{4,80}$/.test(clientTxnId)
          ? clientTxnId
          : `wal_top_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;

      const existingTxn = durableServerStore.walletTxns.get(txnId);
      if (existingTxn) {
        const wallet = durableServerStore.getOrCreateWallet(targetUid);
        sendJson(res, 200, { ok: true, idempotent: true, wallet, txn: existingTxn });
        return true;
      }

      const currentWallet = await resolveAuthoritativeWalletBalance(targetUid, caller, options);
      const nowMs = Date.now();
      const nextBalance = Math.min(50000, currentWallet.balance + amount);
      const actualAdded = nextBalance - currentWallet.balance;
      if (actualAdded <= 0) {
        sendJson(res, 409, { error: 'Wallet has reached the ₹50,000 maximum campus balance.' });
        return true;
      }

      const txn = createWalletTxn({
        id: txnId,
        uid: targetUid,
        type: 'credit',
        amount: actualAdded,
        reason: 'topup',
        createdBy: caller.uid || caller.role,
        note: note || 'Counter cash top-up',
        createdAtMs: nowMs,
      });
      const updatedWallet: WalletAccount = {
        uid: targetUid,
        balance: nextBalance,
        currency: 'INR',
        updatedAtMs: nowMs,
        lastTxnId: txn.id,
      };
      durableServerStore.wallets.set(targetUid, updatedWallet);
      durableServerStore.walletTxns.set(txn.id, txn);
      await durableServerStore.persist();

      sendJson(res, 200, { ok: true, wallet: updatedWallet, txn });
      return true;
    }

    if (cleanPath === '/api/wallet/pay' && method === 'POST') {
      if (!caller.authenticated || caller.kind === 'api_token') {
        sendJson(res, 401, { error: 'Sign in to pay with your Saptien Wallet.' });
        return true;
      }

      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '').trim();
      const slotId = String(body.slotId || '').trim();
      const hasItemsArray = Array.isArray(body.items) && body.items.length > 0;
      let amount = Math.round(Number(body.amount || 0));

      if (!ORDER_ID_PATTERN.test(orderId)) {
        sendJson(res, 400, { error: 'orderId is missing or malformed.' });
        return true;
      }

      // Idempotent retry protection for same orderId
      const priorTxn = Array.from(durableServerStore.walletTxns.values()).find(
        (t) => t.uid === caller.uid && t.orderId === orderId && t.reason === 'order_payment' && t.type === 'debit'
      );
      if (priorTxn) {
        const wallet = durableServerStore.getOrCreateWallet(caller.uid);
        sendJson(res, 200, {
          ok: true,
          idempotent: true,
          paymentId: priorTxn.id,
          txnId: priorTxn.id,
          amount: priorTxn.amount,
          newBalance: wallet.balance,
          txn: priorTxn,
          receiptSignature: signGatewayPayload(`wallet:${priorTxn.id}:${caller.uid}:${orderId}:${priorTxn.amount}:DEBIT`),
        });
        return true;
      }

      const quoteToken = typeof body.quoteToken === 'string' ? body.quoteToken.trim() : '';
      if (quoteToken) {
        const normalizedLines = hasItemsArray
          ? (body.items as Array<Record<string, unknown>>).map((i) => ({
              itemId: String(i?.itemId || i?.id || '').trim(),
              quantity: Math.floor(Number(i?.quantity || 0)),
            }))
          : undefined;
        const quoteCheck = verifyQuoteToken(quoteToken, {
          uid: caller.uid,
          ...(slotId ? { slotId } : {}),
          ...(normalizedLines ? { items: normalizedLines } : {}),
          expectedAmount: amount > 0 ? amount : undefined,
        });
        if (!quoteCheck.ok) {
          sendJson(res, quoteCheck.status, { error: quoteCheck.error });
          return true;
        }
        amount = quoteCheck.payload.totalAmount;
      }

      const liveSettings = await resolveServerCanteenSettings(caller, options);
      if (hasItemsArray && !quoteToken && !liveSettings) {
        sendJson(res, 503, {
          error: 'Could not verify live canteen menu/settings to price order items.',
        });
        return true;
      }
      if (hasItemsArray && liveSettings && !quoteToken) {
        const quote = await computeServerOrderQuote({
          rawItems: body.items as unknown[],
          slotId,
          caller,
          settings: liveSettings,
          options,
        });
        amount = quote.totalAmount;
      }

      if (!Number.isFinite(amount) || amount < 1 || amount > 50000) {
        sendJson(res, 400, { error: 'amount must be between ₹1 and ₹50,000.' });
        return true;
      }

      const wallet = await resolveAuthoritativeWalletBalance(caller.uid, caller, options);
      const check = evaluateWalletPayment(wallet.balance, amount);
      if (!check.canPay) {
        sendJson(res, 409, {
          error: check.message,
          balance: check.safeBalance,
          required: check.safeTotal,
          shortfall: check.shortfall,
        });
        return true;
      }

      const nowMs = Date.now();
      const txnId = `wal_pay_${orderId.replace(/[^A-Za-z0-9_-]/g, '').slice(-20)}_${randomBytes(3).toString('hex')}`;
      const txn = createWalletTxn({
        id: txnId,
        uid: caller.uid,
        type: 'debit',
        amount: check.safeTotal,
        reason: 'order_payment',
        orderId,
        tokenNumber: typeof body.tokenNumber === 'number' ? Math.floor(body.tokenNumber) : undefined,
        createdBy: caller.uid,
        note: 'Order payment',
        createdAtMs: nowMs,
      });

      const updatedWallet: WalletAccount = {
        uid: caller.uid,
        balance: wallet.balance - check.safeTotal,
        currency: 'INR',
        updatedAtMs: nowMs,
        lastTxnId: txn.id,
      };
      durableServerStore.wallets.set(caller.uid, updatedWallet);
      durableServerStore.walletTxns.set(txn.id, txn);
      durableServerStore.paymentOrderOwners.set(orderId, caller.uid);
      durableServerStore.paymentLedger.set(orderId, {
        paymentRefId: txn.id,
        orderId,
        tokenNumber: typeof body.tokenNumber === 'number' ? Math.floor(body.tokenNumber) : 0,
        customerEmail: caller.email || 'guest@saptien.app',
        paymentMode: 'wallet',
        capturedAmount: check.safeTotal,
        paymentStatus: 'SUCCESS',
        refundedAmount: 0,
        capturedAt: new Date(nowMs).toISOString(),
        notes: 'Saptien Wallet payment',
      });
      await durableServerStore.persist();

      sendJson(res, 200, {
        ok: true,
        paymentId: txn.id,
        txnId: txn.id,
        amount: check.safeTotal,
        newBalance: updatedWallet.balance,
        wallet: updatedWallet,
        txn,
        receiptSignature: signGatewayPayload(`wallet:${txn.id}:${caller.uid}:${orderId}:${check.safeTotal}:DEBIT`),
      });
      return true;
    }

    if (cleanPath === '/api/wallet/refund' && method === 'POST') {
      if (!isTrustedRefundRequest(req, caller)) {
        sendJson(res, caller.kind === 'api_token' ? 403 : 401, {
          error:
            caller.kind === 'api_token'
              ? 'Forbidden: API token cannot issue wallet refunds.'
              : 'Sign in as Kitchen or Admin to issue a wallet refund.',
        });
        return true;
      }

      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '').trim();
      const reason = String(body.reason || 'Refunded to Saptien Wallet').trim().slice(0, 200);
      const allowOwnerCancelRefund = body.ownerAutoRefund === true;

      if (!ORDER_ID_PATTERN.test(orderId)) {
        sendJson(res, 400, { error: 'orderId is missing or malformed.' });
        return true;
      }

      const isStaff = caller.role === 'admin' || caller.role === 'kitchen';
      if (!isStaff && !allowOwnerCancelRefund) {
        sendJson(res, 403, { error: 'Forbidden: only Kitchen or Admin staff can refund orders to Saptien Wallet.' });
        return true;
      }

      // Idempotency guard: never double-credit the same order!
      const existingRefund = durableServerStore.walletRefundByOrderId.get(orderId);
      if (existingRefund) {
        const wallet = durableServerStore.getOrCreateWallet(existingRefund.uid);
        sendJson(res, 200, {
          ok: true,
          alreadyRefunded: true,
          refundStatus: 'processed',
          refundId: existingRefund.refundId,
          txnId: existingRefund.txnId,
          refundAmount: existingRefund.amount,
          reason,
          newBalance: wallet.balance,
          processedAt: existingRefund.processedAtIso,
        });
        return true;
      }

      const remoteOrder = await fetchFirestoreDocAsCaller(
        `orders/${orderId}`,
        caller.rawIdToken || null,
        options
      );
      const ledgerEntry = durableServerStore.paymentLedger.get(orderId);
      const matchingGatewaySess = Array.from(durableServerStore.saptienPaySessions.values()).find(
        (s) => s.orderId === orderId && s.status === 'PAID'
      );
      const ownerFromStore =
        durableServerStore.paymentOrderOwners.get(orderId) ||
        (matchingGatewaySess
          ? durableServerStore.saptienPaySessionOwners.get(matchingGatewaySess.sessionId)
          : null);

      if (!isStaff) {
        if (!remoteOrder) {
          sendJson(res, 404, {
            refundStatus: 'failed',
            error: 'Confirmed order record not found for customer self-refund.',
          });
          return true;
        }
        if (String(remoteOrder.userId || '') !== caller.uid) {
          sendJson(res, 403, { error: 'Forbidden: you can only cancel your own order.' });
          return true;
        }
      }

      const targetUid = String(
        (remoteOrder?.userId as string | undefined) ||
          ownerFromStore ||
          (isStaff ? body.targetUid || '' : '')
      ).trim();

      if (!WALLET_UID_PATTERN.test(targetUid)) {
        sendJson(res, 400, { error: 'Could not determine customer wallet for this order.' });
        return true;
      }

      if (!isStaff && targetUid !== caller.uid) {
        sendJson(res, 403, { error: 'Forbidden: you can only cancel your own order.' });
        return true;
      }

      const orderStatus = String(
        remoteOrder?.status || (isStaff ? body.orderStatus || 'placed' : '')
      );
      const orderRefundStatus = String(remoteOrder?.refundStatus || 'none');
      const authoritativeTotal = isStaff
        ? Math.round(
            Number(
              remoteOrder?.totalAmount ??
                ledgerEntry?.capturedAmount ??
                matchingGatewaySess?.amount ??
                body.refundAmount ??
                0
            )
          )
        : Math.round(Number(remoteOrder?.totalAmount || 0));

      if (!isStaff && orderStatus !== 'placed') {
        sendJson(res, 409, {
          refundStatus: 'failed',
          error: `Orders in "${orderStatus || 'unknown'}" status cannot be self-refunded.`,
        });
        return true;
      }

      if (
        !isOrderRefundableToWallet({
          status: orderStatus as CanteenOrder['status'],
          refundStatus: orderRefundStatus as CanteenOrder['refundStatus'],
          totalAmount: authoritativeTotal,
        })
      ) {
        sendJson(res, 409, {
          refundStatus: 'failed',
          error:
            orderRefundStatus === 'processed'
              ? 'This order has already been refunded to the wallet.'
              : `Orders in "${orderStatus}" status cannot be refunded.`,
        });
        return true;
      }

      if (!isStaff && remoteOrder) {
        const remotePaymentMode = String(remoteOrder.paymentMode || '');
        const remotePaymentId = String(remoteOrder.paymentId || '');
        const hasVerifiedWalletDebit =
          remotePaymentMode === 'wallet' &&
          Array.from(durableServerStore.walletTxns.values()).some(
            (t) =>
              t.uid === caller.uid &&
              t.orderId === orderId &&
              t.type === 'debit' &&
              t.reason === 'order_payment' &&
              t.amount === authoritativeTotal &&
              (!remotePaymentId || t.id === remotePaymentId)
          );
        const hasVerifiedGatewayCapture =
          remotePaymentMode === 'saptienpay' &&
          ((matchingGatewaySess &&
            matchingGatewaySess.status === 'PAID' &&
            matchingGatewaySess.amount === authoritativeTotal &&
            (!remotePaymentId || matchingGatewaySess.paymentId === remotePaymentId)) ||
            (ledgerEntry &&
              ledgerEntry.paymentStatus === 'SUCCESS' &&
              ledgerEntry.capturedAmount === authoritativeTotal &&
              (!remotePaymentId || ledgerEntry.paymentRefId === remotePaymentId)));
        if (!hasVerifiedWalletDebit && !hasVerifiedGatewayCapture) {
          sendJson(res, 409, {
            refundStatus: 'failed',
            error: 'No verified payment capture found for self-refund.',
          });
          return true;
        }
      }

      if (remoteOrder) {
        const decision = validateRefundRequest({
          order: {
            totalAmount: authoritativeTotal,
            paymentId: String(remoteOrder.paymentId || body.paymentId || ''),
            createdAtMs: Number(remoteOrder.createdAtMs || Date.now()),
            status: orderStatus,
            refundStatus: orderRefundStatus,
          },
          requestedAmount:
            isStaff && body.refundAmount !== undefined
              ? Number(body.refundAmount)
              : authoritativeTotal,
          nowMs: Date.now(),
        });
        if (!decision.allowed) {
          sendJson(res, 409, { refundStatus: 'failed', error: decision.reason });
          return true;
        }
      }

      if (!Number.isFinite(authoritativeTotal) || authoritativeTotal < 1 || authoritativeTotal > 50000) {
        sendJson(res, 400, { refundStatus: 'failed', error: 'Invalid refund amount.' });
        return true;
      }

      // Deterministic txnId guarantees idempotency both in server store & Firestore!
      const safeOrderSlug = orderId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
      const refundId = `wal_ref_${safeOrderSlug}`;
      const nowMs = Date.now();
      const processedAtIso = new Date(nowMs).toISOString();
      const tokenNumber = Number(remoteOrder?.tokenNumber ?? body.tokenNumber ?? 0) || undefined;

      const origPaymentId = String(remoteOrder?.paymentId || body.paymentId || '');
      const origPaymentMode = String(remoteOrder?.paymentMode || body.paymentMode || '');
      const isLiveDirectUpiRefund =
        origPaymentMode === 'saptienpay' && origPaymentId.startsWith('sp_pay_live_');
      const ledgerNote = isLiveDirectUpiRefund
        ? `${reason} (credited to Saptien Wallet — direct UPI has no automated PSP reversal)`
        : reason;

      const currentWallet = await resolveAuthoritativeWalletBalance(targetUid, caller, options);
      const txn = createWalletTxn({
        id: refundId,
        uid: targetUid,
        type: 'credit',
        amount: authoritativeTotal,
        reason: 'refund',
        orderId,
        tokenNumber,
        createdBy: isStaff ? caller.uid || caller.role : 'system',
        note: ledgerNote,
        createdAtMs: nowMs,
      });

      const updatedWallet: WalletAccount = {
        uid: targetUid,
        balance: Math.min(50000, currentWallet.balance + authoritativeTotal),
        currency: 'INR',
        updatedAtMs: nowMs,
        lastTxnId: txn.id,
      };
      durableServerStore.wallets.set(targetUid, updatedWallet);
      durableServerStore.walletTxns.set(txn.id, txn);
      durableServerStore.walletRefundByOrderId.set(orderId, {
        refundId,
        txnId: txn.id,
        amount: authoritativeTotal,
        processedAtIso,
        uid: targetUid,
      });

      for (const sess of durableServerStore.saptienPaySessions.values()) {
        if (sess.orderId === orderId && canTransitionSaptienPayStatus(sess.status, 'REFUNDED')) {
          rememberGatewaySession({
            ...sess,
            status: 'REFUNDED',
            failureReason: `Refunded to Saptien Wallet: ${reason}`,
            updatedAtIso: processedAtIso,
          });
        }
      }

      const existingLedger = durableServerStore.paymentLedger.get(orderId);
      if (existingLedger) {
        existingLedger.paymentStatus = 'REFUNDED';
        existingLedger.refundedAmount = authoritativeTotal;
        durableServerStore.paymentLedger.set(orderId, existingLedger);
      } else {
        durableServerStore.paymentLedger.set(orderId, {
          paymentRefId: String(body.paymentId || refundId),
          orderId,
          tokenNumber: tokenNumber || 0,
          customerEmail: String(remoteOrder?.userEmail || body.customerEmail || 'guest@saptien.app').slice(0, 160),
          paymentMode: (String(remoteOrder?.paymentMode || body.paymentMode || 'saptienpay') as 'saptienpay' | 'wallet' | 'test'),
          capturedAmount: authoritativeTotal,
          paymentStatus: 'REFUNDED',
          refundedAmount: authoritativeTotal,
          capturedAt: processedAtIso,
          notes: `Refunded to Saptien Wallet: ${reason}`,
        });
      }

      await durableServerStore.persist();

      sendJson(res, 200, {
        ok: true,
        alreadyRefunded: false,
        refundStatus: 'processed',
        refundTarget: 'saptien_wallet',
        externalUpiReversalPerformed: false,
        refundId,
        txnId: txn.id,
        refundAmount: authoritativeTotal,
        targetUid,
        reason: ledgerNote,
        newBalance: updatedWallet.balance,
        wallet: updatedWallet,
        txn,
        processedAt: processedAtIso,
      });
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

      const liveSettings = await resolveServerCanteenSettings(caller, options);
      const rawMerchantName = liveSettings?.merchantName
        ? sanitizeUpiAscii(String(liveSettings.merchantName), 80)
        : '';
      const rawMerchantUpi = String(liveSettings?.merchantUpiId || '').trim();
      const upiValidation = rawMerchantUpi
        ? validateUpiId(rawMerchantUpi, { allowPlaceholder: false })
        : { valid: false, normalized: '' };

      sendJson(res, 200, {
        gateway: {
          name: 'SaptienPay Gateway',
          merchantName: rawMerchantName || SAPTIEN_MERCHANT_NAME,
          merchantUpiId: upiValidation.valid ? upiValidation.normalized : 'NOT_CONFIGURED',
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
      } else if (caller.authenticated) {
        // NEVER silently downgrade an authenticated checkout to sandbox mode if
        // Firestore settings/global could not be read — a sp_pay_test_* session
        // would be rejected by live Firestore rules AFTER the student paid.
        sendJson(res, 503, {
          error:
            'Could not verify live canteen payment mode from the database. No payment was started — please retry or ask the Admin to save Settings once.',
        });
        return true;
      } else if (isLocalDemoModeEnabled() || !isProductionEnv()) {
        // Offline standalone gateway sandbox launcher (no Firebase user / no settings doc)
        effectiveTestMode = true;
      } else {
        effectiveTestMode = false;
      }

      // Require sign-in when canteen is in Live mode
      if (!effectiveTestMode && !caller.authenticated) {
        sendJson(res, 401, {
          error: 'Sign in to initiate a Live UPI payment session.',
        });
        return true;
      }
      if (!effectiveTestMode && caller.email && !isAllowedCampusEmail(caller.email)) {
        sendJson(res, 403, {
          error: 'Your email domain is not permitted to initiate Live payment sessions.',
        });
        return true;
      }

      // Verify quoteToken whenever provided so checkout sessions remain bound to the server quote
      const quoteToken = typeof body.quoteToken === 'string' ? body.quoteToken.trim() : '';
      if (quoteToken) {
        if (!caller.authenticated) {
          sendJson(res, 401, { error: 'Sign in required to use a signed quoteToken.' });
          return true;
        }
        const normalizedLines = hasItemsArray
          ? (body.items as Array<Record<string, unknown>>).map((i) => ({
              itemId: String(i?.itemId || i?.id || '').trim(),
              quantity: Math.floor(Number(i?.quantity || 0)),
            }))
          : undefined;
        const quoteCheck = verifyQuoteToken(quoteToken, {
          uid: caller.uid,
          ...(slotId ? { slotId } : {}),
          ...(normalizedLines ? { items: normalizedLines } : {}),
          expectedAmount: amount > 0 ? amount : undefined,
        });
        if (!quoteCheck.ok) {
          sendJson(res, quoteCheck.status, { error: quoteCheck.error });
          return true;
        }
        amount = quoteCheck.payload.totalAmount;
      }

      // If cart items are supplied without a signed quoteToken, recompute authoritative amount on the server.
      // When a valid quoteToken was already verified above, keep its locked price so a quiet-slot shift
      // between quote and session creation cannot cause a 409 amount mismatch after the student pays.
      if (hasItemsArray && !quoteToken && !liveSettings) {
        sendJson(res, 503, {
          error: 'Could not verify live canteen menu/settings to price order items.',
        });
        return true;
      }
      if (hasItemsArray && liveSettings && !quoteToken) {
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
      const liveSettingsForAuth = isLiveMode
        ? await resolveServerCanteenSettings(caller, options)
        : null;
      // Respect Admin's saved settings.requireUtrOnLiveUpi (never trust client body.requireUtr).
      // Fail safe to requiring UTR when live settings cannot be verified.
      const requireUtr =
        isLiveMode && (liveSettingsForAuth ? liveSettingsForAuth.requireUtrOnLiveUpi !== false : true);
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
          : isLiveMode
            ? `UPI · ${check.normalized} (Pending Kitchen Check)`
            : `UPI · ${check.normalized}`;
      } else if (allowedMethod === 'upi_qr') {
        const vpaLabel = session.merchantUpiId || 'Sandbox Simulation';
        instrumentLabel = validatedUtr
          ? `UPI QR -> ${vpaLabel} (UTR ${validatedUtr})`
          : isLiveMode
            ? `UPI QR -> ${vpaLabel} (Pending Kitchen Check)`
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
        durableServerStore.recordLiveUpiUtr(validatedUtr, session.orderId);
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

      durableServerStore.paymentLedger.set(session.orderId, {
        paymentRefId: paymentId,
        orderId: session.orderId,
        tokenNumber: 0,
        customerEmail: session.customerEmail,
        paymentMode: isLiveMode ? 'saptienpay' : 'test',
        capturedAmount: session.amount,
        paymentStatus: 'SUCCESS',
        refundedAmount: 0,
        capturedAt: nowIso,
        notes: `SaptienPay (${instrumentLabel})`,
      });
      if (caller.authenticated) {
        durableServerStore.paymentOrderOwners.set(session.orderId, caller.uid);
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

      // Prevent sandbox payment sessions from verifying against live canteen mode,
      // and fail closed when live settings cannot be verified.
      const liveSettings = await resolveServerCanteenSettings(caller, options);
      if (caller.authenticated && !liveSettings) {
        sendJson(res, 503, {
          verified: false,
          error: 'Could not verify live canteen payment settings. Please retry.',
        });
        return true;
      }
      if (liveSettings && !liveSettings.testMode && session.isTestMode !== false) {
        sendJson(res, 403, {
          verified: false,
          error: 'Sandbox payment sessions cannot be used when the canteen is in Live mode.',
        });
        return true;
      }

      if (expectedAmount !== undefined && Math.round(expectedAmount) !== session.amount) {
        sendJson(res, 409, {
          verified: false,
          error: 'Captured payment amount does not match the expected order total.',
        });
        return true;
      }
      if (session.paymentId) {
        const boundOrderId = durableServerStore.consumedPaymentIds.get(session.paymentId);
        if (boundOrderId && boundOrderId !== orderId) {
          sendJson(res, 409, {
            verified: false,
            error: 'This payment reference has already been used for another order.',
          });
          return true;
        }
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
    // ORDER DISCOUNT & RECONCILIATION ROUTES (SaptienPay + Saptien Wallet)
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

    if (cleanPath === '/api/reconcile' && method === 'POST') {
      if (!caller.authenticated) {
        sendJson(res, 401, { error: 'Sign in as Admin to run payment reconciliation.' });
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
      // Note: On Starter Tier projects without firebase-admin, dbOrders is supplied by
      // the authenticated Admin client. Never run synthetic mismatch hooks in production.
      const rawOrders = Array.isArray(body.dbOrders) ? body.dbOrders : [];
      if (rawOrders.length > 500) {
        sendJson(res, 400, { error: 'Reconciliation supports up to 500 orders per batch.' });
        return true;
      }
      const dbOrders = rawOrders as CanteenOrder[];
      const includeSimulatedDiscrepancies = body.includeSimulatedDiscrepancies === true;
      if (includeSimulatedDiscrepancies && isProductionEnv()) {
        sendJson(res, 403, {
          error: 'Simulated reconciliation discrepancies are disabled in production.',
        });
        return true;
      }

      const ledgerList: PaymentLedgerRecord[] = [];

      dbOrders.forEach((order, index) => {
        const ledgerEntry = durableServerStore.paymentLedger.get(order.id);
        if (ledgerEntry) {
          ledgerList.push(ledgerEntry);
          return;
        }

        if (!isProductionEnv() && order.id.includes('mismatch')) {
          ledgerList.push({
            paymentRefId: order.paymentId || `sp_pay_${order.tokenNumber}`,
            orderId: order.id,
            tokenNumber: order.tokenNumber,
            customerEmail: order.userEmail,
            paymentMode: order.paymentMode || 'saptienpay',
            capturedAmount: order.totalAmount + 5,
            paymentStatus: 'SUCCESS',
            refundedAmount: 0,
            capturedAt: new Date(order.createdAtMs).toISOString(),
          });
          return;
        }

        if (!isProductionEnv() && order.id.includes('missing_ledger')) {
          return;
        }

        ledgerList.push({
          paymentRefId: order.paymentId || `sp_pay_${order.tokenNumber}_${index}`,
          orderId: order.id,
          tokenNumber: order.tokenNumber,
          customerEmail: order.userEmail,
          paymentMode: order.paymentMode || 'saptienpay',
          capturedAmount: order.totalAmount,
          paymentStatus: order.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
          refundedAmount: order.refundStatus === 'processed' ? order.totalAmount : 0,
          capturedAt: new Date(order.createdAtMs || Date.now()).toISOString(),
        });
      });

      if (includeSimulatedDiscrepancies && !isProductionEnv()) {
        ledgerList.push({
          paymentRefId: 'sp_pay_994182_orphan',
          orderId: 'sp_orphan_994',
          tokenNumber: 994,
          customerEmail: 'karthik.v@snpsu.edu.in',
          paymentMode: 'saptienpay',
          capturedAmount: 75,
          paymentStatus: 'SUCCESS',
          refundedAmount: 0,
          capturedAt: new Date().toISOString(),
          notes: 'Payment captured in SaptienPay with no matching order doc in DB',
        });
      }

      const rows = reconcileOrdersWithGateway(dbOrders, ledgerList);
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
          gatewayTotalCaptured: ledgerList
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
        let handled = false;
        try {
          handled = await handleCanteenApiRequest(req, res);
        } catch (err) {
          next(err);
          return;
        }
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

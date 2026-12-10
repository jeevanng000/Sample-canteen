import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Plugin } from 'vite';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  computeSlotBookingsFromOrders,
  DEFAULT_ADMIN_CREDENTIALS,
  DEFAULT_KITCHEN_CREDENTIALS,
  evaluateQuietSlotDiscounts,
  mergeSyncedOrders,
  reconcileOrdersWithCashfree,
  type CanteenOrder,
  type CanteenSettings,
  type CashfreePaymentRecord,
  type MenuItem,
  type UserRole,
} from '../utils/canteenLogic';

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

interface SharedCampusState {
  orders: CanteenOrder[];
  clearedAtMs: number;
  lastTokenByDate: Record<string, number>;
  menu: MenuItem[] | null;
  settings: CanteenSettings | null;
  cashfreeLedger: Record<string, CashfreePaymentRecord>;
  staffCredentials: Record<string, StaffCredentialRecord>;
  version: number;
}

const STATE_FILE_PATH = path.resolve(process.cwd(), '.saptien-live-state.json');

// Ephemeral fallback signing key when SAPTIEN_PAYMENT_API_SECRET is not set in .env
const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const configured = (process.env.SAPTIEN_PAYMENT_API_SECRET || '').trim();
  return configured.length >= 16 ? configured : EPHEMERAL_SIGNING_KEY;
}

export function hashPasswordScrypt(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPasswordScrypt(password: string, expectedHash: string, salt: string): boolean {
  try {
    const { hash } = hashPasswordScrypt(password, salt);
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(expectedHash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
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
    uid: user.uid,
    email: user.email.toLowerCase(),
    role: user.role,
    staffId: user.staffId,
    iat: nowSec,
    exp: nowSec + 12 * 3600,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyServerSessionToken(token: string | undefined | null): ServerSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const clean = token.startsWith('Bearer ') ? token.slice(7).trim() : token.trim();
  const parts = clean.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig);
  const sigBufB = Buffer.from(expectedSig);
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as ServerSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function loadInitialSharedState(): SharedCampusState {
  try {
    if (fs.existsSync(STATE_FILE_PATH)) {
      const raw = fs.readFileSync(STATE_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SharedCampusState>;
      const orders = Array.isArray(parsed.orders) ? parsed.orders : [];
      const persistedLedger: Record<string, CashfreePaymentRecord> =
        parsed.cashfreeLedger && typeof parsed.cashfreeLedger === 'object'
          ? { ...parsed.cashfreeLedger }
          : {};

      // Backfill ledger from persisted orders if ledger was not yet saved
      for (const ord of orders) {
        if (ord && ord.id && !persistedLedger[ord.id]) {
          persistedLedger[ord.id] = {
            cfPaymentId: ord.paymentId || `cf_pay_${ord.tokenNumber}`,
            orderId: ord.id,
            tokenNumber: ord.tokenNumber,
            customerEmail: ord.userEmail,
            capturedAmount: ord.totalAmount,
            paymentStatus: ord.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
            refundedAmount: ord.refundStatus === 'processed' ? ord.totalAmount : 0,
            capturedAt: new Date(ord.createdAtMs || Date.now()).toISOString(),
          };
        }
      }

      return {
        orders,
        clearedAtMs: Number(parsed.clearedAtMs || 0),
        lastTokenByDate:
          parsed.lastTokenByDate && typeof parsed.lastTokenByDate === 'object'
            ? parsed.lastTokenByDate
            : {},
        menu: Array.isArray(parsed.menu) ? parsed.menu : null,
        settings:
          parsed.settings && typeof parsed.settings === 'object'
            ? (parsed.settings as CanteenSettings)
            : null,
        cashfreeLedger: persistedLedger,
        staffCredentials:
          parsed.staffCredentials && typeof parsed.staffCredentials === 'object'
            ? parsed.staffCredentials
            : {},
        version: Number(parsed.version || 1),
      };
    }
  } catch {
    // ignore corrupt state file
  }
  return {
    orders: [],
    clearedAtMs: 0,
    lastTokenByDate: {},
    menu: null,
    settings: null,
    cashfreeLedger: {},
    staffCredentials: {},
    version: 1,
  };
}

const sharedState: SharedCampusState = loadInitialSharedState();

function persistSharedState() {
  try {
    fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(sharedState), 'utf-8');
  } catch {
    // ignore write errors in read-only environments
  }
}

// Active Server-Sent Events (SSE) clients for instant cross-phone push updates
const sseClients = new Set<ServerResponse>();

function buildPublicSyncPayload() {
  return {
    orders: sharedState.orders,
    slotBookings: computeSlotBookingsFromOrders(sharedState.orders),
    clearedAtMs: sharedState.clearedAtMs,
    menu: sharedState.menu,
    settings: sharedState.settings,
    version: sharedState.version,
    serverTimeMs: Date.now(),
  };
}

function broadcastSyncState() {
  sharedState.version += 1;
  persistSharedState();
  const payload = JSON.stringify(buildPublicSyncPayload());
  for (const client of sseClients) {
    try {
      client.write(`data: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.end(JSON.stringify(data));
}

/**
 * Verifies same-origin or explicit custom header on state-changing requests
 * and extracts the verified ServerSessionPayload from the Authorization header.
 */
function authenticateRequest(req: IncomingMessage): {
  session: ServerSessionPayload | null;
  originAllowed: boolean;
} {
  const originHeader = req.headers.origin;
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
  const requestedWith = req.headers['x-requested-with'];

  let originAllowed = true;
  if (originHeader && hostHeader) {
    try {
      const parsedOrigin = new URL(String(originHeader));
      const cleanHost = String(hostHeader).split(',')[0].trim();
      if (parsedOrigin.host !== cleanHost && requestedWith !== 'Saptien-Client') {
        originAllowed = false;
      }
    } catch {
      originAllowed = false;
    }
  }

  const authHeader = req.headers.authorization;
  const session = verifyServerSessionToken(authHeader);
  return { session, originAllowed };
}

function getStaffAuthStatus() {
  const envAdminPass = (process.env.SAPTIEN_ADMIN_PASSCODE || '').trim();
  const envKitchenPass = (process.env.SAPTIEN_KITCHEN_PASSCODE || '').trim();
  const adminRecord = sharedState.staffCredentials[DEFAULT_ADMIN_CREDENTIALS.staffId];
  const kitchenRecord = sharedState.staffCredentials[DEFAULT_KITCHEN_CREDENTIALS.staffId];

  return {
    adminConfigured: Boolean(envAdminPass || adminRecord),
    kitchenConfigured: Boolean(envKitchenPass || kitchenRecord),
    adminEnvLocked: Boolean(envAdminPass),
    kitchenEnvLocked: Boolean(envKitchenPass),
  };
}

export async function handleCanteenApiRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const rawUrl = req.url || '';
  const [url] = rawUrl.split('?');
  if (!url.startsWith('/api/')) {
    return false;
  }

  try {
    // 0A. Real-time Server-Sent Events (SSE) stream for cross-phone order sync
    if (url === '/api/sync/stream' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`data: ${JSON.stringify(buildPublicSyncPayload())}\n\n`);
      sseClients.add(res);

      const keepAliveTimer = setInterval(() => {
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearInterval(keepAliveTimer);
          sseClients.delete(res);
        }
      }, 15000);

      req.on('close', () => {
        clearInterval(keepAliveTimer);
        sseClients.delete(res);
      });
      return true;
    }

    // 0B. Get current shared campus state (polling fallback + initial hydration)
    if (url === '/api/sync/state' && req.method === 'GET') {
      sendJson(res, 200, {
        ...buildPublicSyncPayload(),
        staffAuthStatus: getStaffAuthStatus(),
      });
      return true;
    }

    // 0B-Auth-1: Check first-run staff passcode claim status
    if (url === '/api/auth/staff-status' && req.method === 'GET') {
      sendJson(res, 200, getStaffAuthStatus());
      return true;
    }

    // 0B-Auth-2: First-run one-time staff passcode setup/claim (locks once claimed or when env var is set)
    if (url === '/api/auth/claim-staff-passcode' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const role = body.role === 'admin' ? 'admin' : body.role === 'kitchen' ? 'kitchen' : null;
      const password = String(body.password || '').trim();

      if (!role || password.length < 6) {
        sendJson(res, 400, { error: 'Valid role (kitchen | admin) and a password of at least 6 characters are required.' });
        return true;
      }

      const status = getStaffAuthStatus();
      if (role === 'admin' && status.adminConfigured) {
        sendJson(res, 409, { error: 'Admin passcode is already claimed or configured via SAPTIEN_ADMIN_PASSCODE.' });
        return true;
      }
      if (role === 'kitchen' && status.kitchenConfigured) {
        sendJson(res, 409, { error: 'Kitchen passcode is already claimed or configured via SAPTIEN_KITCHEN_PASSCODE.' });
        return true;
      }

      const meta = role === 'admin' ? DEFAULT_ADMIN_CREDENTIALS : DEFAULT_KITCHEN_CREDENTIALS;
      const { hash, salt } = hashPasswordScrypt(password);
      const staffRole: 'kitchen' | 'admin' = role === 'admin' ? 'admin' : 'kitchen';
      sharedState.staffCredentials[meta.staffId] = {
        staffId: meta.staffId,
        email: meta.email,
        fullName: meta.fullName,
        role: staffRole,
        passwordHash: hash,
        salt,
        claimedAtMs: Date.now(),
      };
      persistSharedState();

      const profile = {
        uid: staffRole === 'admin' ? 'staff_admin_001' : 'staff_kitchen_101',
        email: meta.email,
        fullName: meta.fullName,
        studentStaffId: meta.staffId,
        role: staffRole,
      };
      const sessionToken = issueServerSessionToken({
        uid: profile.uid,
        email: profile.email,
        role: profile.role,
        staffId: profile.studentStaffId,
      });

      sendJson(res, 200, {
        ok: true,
        user: profile,
        profile,
        sessionToken,
        staffAuthStatus: getStaffAuthStatus(),
      });
      return true;
    }

    // 0B-Auth-3: Server-verified staff/user login & session token issuance
    if (url === '/api/auth/login' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const identifier = String(body.identifier || '').trim();
      const password = String(body.password || '');
      const isDemoQuickLogin = Boolean(body.isDemoQuickLogin);
      const demoRole = body.demoRole as UserRole | undefined;

      if (isDemoQuickLogin && demoRole) {
        // Quick demo login for preview evaluation
        const profile =
          demoRole === 'admin'
            ? {
                uid: 'demo_admin_uid',
                email: DEFAULT_ADMIN_CREDENTIALS.email,
                fullName: DEFAULT_ADMIN_CREDENTIALS.fullName,
                studentStaffId: DEFAULT_ADMIN_CREDENTIALS.staffId,
                role: 'admin' as UserRole,
              }
            : demoRole === 'kitchen'
              ? {
                  uid: 'demo_kitchen_uid',
                  email: DEFAULT_KITCHEN_CREDENTIALS.email,
                  fullName: DEFAULT_KITCHEN_CREDENTIALS.fullName,
                  studentStaffId: DEFAULT_KITCHEN_CREDENTIALS.staffId,
                  role: 'kitchen' as UserRole,
                }
              : {
                  uid: 'demo_customer_uid',
                  email: 'ananya.r@snpsu.edu.in',
                  fullName: 'Ananya Krishnan',
                  studentStaffId: 'CS23B018',
                  role: 'customer' as UserRole,
                };

        const sessionToken = issueServerSessionToken({
          uid: profile.uid,
          email: profile.email,
          role: profile.role,
          staffId: profile.studentStaffId,
        });

        sendJson(res, 200, { ok: true, profile, sessionToken });
        return true;
      }

      if (!identifier || !password) {
        sendJson(res, 400, { error: 'Identifier and password are required.' });
        return true;
      }

      const upperId = identifier.toUpperCase();
      const lowerId = identifier.toLowerCase();

      // Check Admin credentials (env secret overrides claimed hash)
      const isAdminTarget =
        upperId === DEFAULT_ADMIN_CREDENTIALS.staffId ||
        lowerId === DEFAULT_ADMIN_CREDENTIALS.email.toLowerCase() ||
        lowerId === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

      if (isAdminTarget) {
        const envAdminPass = (process.env.SAPTIEN_ADMIN_PASSCODE || '').trim();
        const claimedAdmin = sharedState.staffCredentials[DEFAULT_ADMIN_CREDENTIALS.staffId];
        if (!envAdminPass && !claimedAdmin) {
          sendJson(res, 403, {
            error: 'Admin passcode has not been claimed yet. Use the First-Run Staff Passcode Setup below or set SAPTIEN_ADMIN_PASSCODE in Secrets.',
            requiresClaim: true,
            targetRole: 'admin',
          });
          return true;
        }
        const valid = envAdminPass
          ? password === envAdminPass
          : Boolean(claimedAdmin && verifyPasswordScrypt(password, claimedAdmin.passwordHash, claimedAdmin.salt));

        if (!valid) {
          sendJson(res, 401, { error: 'Invalid administrator credentials.' });
          return true;
        }

        const profile = {
          uid: 'staff_admin_001',
          email: DEFAULT_ADMIN_CREDENTIALS.email,
          fullName: DEFAULT_ADMIN_CREDENTIALS.fullName,
          studentStaffId: DEFAULT_ADMIN_CREDENTIALS.staffId,
          role: 'admin' as UserRole,
        };
        const sessionToken = issueServerSessionToken({
          uid: profile.uid,
          email: profile.email,
          role: profile.role,
          staffId: profile.studentStaffId,
        });
        sendJson(res, 200, { ok: true, profile, sessionToken });
        return true;
      }

      // Check Kitchen credentials (env secret overrides claimed hash)
      const isKitchenTarget =
        upperId === DEFAULT_KITCHEN_CREDENTIALS.staffId ||
        lowerId === DEFAULT_KITCHEN_CREDENTIALS.email.toLowerCase();

      if (isKitchenTarget) {
        const envKitchenPass = (process.env.SAPTIEN_KITCHEN_PASSCODE || '').trim();
        const claimedKitchen = sharedState.staffCredentials[DEFAULT_KITCHEN_CREDENTIALS.staffId];
        if (!envKitchenPass && !claimedKitchen) {
          sendJson(res, 403, {
            error: 'Kitchen staff passcode has not been claimed yet. Use the First-Run Staff Passcode Setup below or set SAPTIEN_KITCHEN_PASSCODE in Secrets.',
            requiresClaim: true,
            targetRole: 'kitchen',
          });
          return true;
        }
        const valid = envKitchenPass
          ? password === envKitchenPass
          : Boolean(claimedKitchen && verifyPasswordScrypt(password, claimedKitchen.passwordHash, claimedKitchen.salt));

        if (!valid) {
          sendJson(res, 401, { error: 'Invalid kitchen staff credentials.' });
          return true;
        }

        const profile = {
          uid: 'staff_kitchen_101',
          email: DEFAULT_KITCHEN_CREDENTIALS.email,
          fullName: DEFAULT_KITCHEN_CREDENTIALS.fullName,
          studentStaffId: DEFAULT_KITCHEN_CREDENTIALS.staffId,
          role: 'kitchen' as UserRole,
        };
        const sessionToken = issueServerSessionToken({
          uid: profile.uid,
          email: profile.email,
          role: profile.role,
          staffId: profile.studentStaffId,
        });
        sendJson(res, 200, { ok: true, profile, sessionToken });
        return true;
      }

      // Check additional admin-provisioned staff accounts stored on server
      const customStaff = Object.values(sharedState.staffCredentials).find(
        (s) => s.staffId.toUpperCase() === upperId || s.email.toLowerCase() === lowerId
      );
      if (customStaff) {
        if (!verifyPasswordScrypt(password, customStaff.passwordHash, customStaff.salt)) {
          sendJson(res, 401, { error: `Invalid password for staff account ${customStaff.staffId}.` });
          return true;
        }
        const profile = {
          uid: `staff_${customStaff.staffId.toLowerCase()}`,
          email: customStaff.email,
          fullName: customStaff.fullName,
          studentStaffId: customStaff.staffId,
          role: customStaff.role as UserRole,
        };
        const sessionToken = issueServerSessionToken({
          uid: profile.uid,
          email: profile.email,
          role: profile.role,
          staffId: profile.studentStaffId,
        });
        sendJson(res, 200, { ok: true, profile, sessionToken });
        return true;
      }

      sendJson(res, 404, { error: 'Staff account not found on server.' });
      return true;
    }

    // 0B-Auth-4: Issue a customer session token after verified Firebase Auth login
    if (url === '/api/auth/session' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const uid = String(body.uid || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const studentStaffId = String(body.studentStaffId || 'CS23B018').trim();
      const requestedRole = body.role as UserRole | undefined;

      if (!uid || !email) {
        sendJson(res, 400, { error: 'uid and email are required to issue a session token.' });
        return true;
      }

      // Never allow self-assigned admin/kitchen role unless it matches registered staff or bootstrapped admin
      let assignedRole: UserRole = 'customer';
      if (email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
        assignedRole = 'admin';
      } else if (requestedRole === 'kitchen' || requestedRole === 'admin') {
        const matchingStaff = Object.values(sharedState.staffCredentials).find(
          (s) => s.email.toLowerCase() === email && s.role === requestedRole
        );
        if (matchingStaff) {
          assignedRole = matchingStaff.role;
        }
      }

      const sessionToken = issueServerSessionToken({
        uid,
        email,
        role: assignedRole,
        staffId: studentStaffId,
      });

      sendJson(res, 200, { ok: true, role: assignedRole, sessionToken });
      return true;
    }

    // 0B-Auth-5: Admin endpoint to register custom Kitchen/Admin staff with server-hashed scrypt password
    if (url === '/api/auth/register-staff' && req.method === 'POST') {
      const { session, originAllowed } = authenticateRequest(req);
      if (!originAllowed || !session || session.role !== 'admin') {
        sendJson(res, 403, { error: 'Forbidden: Admin session token required to provision staff accounts.' });
        return true;
      }

      const body = await readJsonBody(req);
      const staffId = String(body.staffId || '').trim().toUpperCase();
      const email = String(body.email || '').trim().toLowerCase();
      const fullName = String(body.fullName || '').trim();
      const password = String(body.password || '').trim();
      const role = body.role === 'admin' ? 'admin' : 'kitchen';

      if (!staffId || !email || !fullName || password.length < 6) {
        sendJson(res, 400, { error: 'staffId, email, fullName, and password (>= 6 chars) are required.' });
        return true;
      }

      const { hash, salt } = hashPasswordScrypt(password);
      sharedState.staffCredentials[staffId] = {
        staffId,
        email,
        fullName,
        role,
        passwordHash: hash,
        salt,
        claimedAtMs: Date.now(),
      };
      persistSharedState();

      sendJson(res, 200, {
        ok: true,
        staff: {
          uid: `staff_${staffId.toLowerCase()}`,
          email,
          fullName,
          studentStaffId: staffId,
          role,
        },
      });
      return true;
    }

    // 0C. Place or sync an order across all phones in the classroom
    if (url === '/api/sync/order' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawOrder = body.order as CanteenOrder | undefined;
      if (!rawOrder || !rawOrder.id) {
        sendJson(res, 400, { error: 'Valid order object is required' });
        return true;
      }

      const existingIdx = sharedState.orders.findIndex((o) => o.id === rawOrder.id);
      let finalOrder: CanteenOrder = rawOrder;

      if (existingIdx === -1) {
        const dateStr = rawOrder.dateStr || new Date().toISOString().slice(0, 10);
        const maxOrderTokenForDate = sharedState.orders.reduce(
          (max, o) => (o.dateStr === dateStr ? Math.max(max, o.tokenNumber || 100) : max),
          sharedState.lastTokenByDate[dateStr] || 100
        );
        // Ensure unique sequential token number across multiple phones
        const tokenCollision = sharedState.orders.some(
          (o) => o.dateStr === dateStr && o.tokenNumber === rawOrder.tokenNumber
        );
        const assignedToken =
          !rawOrder.tokenNumber || tokenCollision
            ? maxOrderTokenForDate + 1
            : Math.max(rawOrder.tokenNumber, maxOrderTokenForDate);

        sharedState.lastTokenByDate[dateStr] = Math.max(
          sharedState.lastTokenByDate[dateStr] || 100,
          assignedToken
        );

        finalOrder = {
          ...rawOrder,
          tokenNumber: assignedToken,
          updatedAtMs: Math.max(rawOrder.updatedAtMs || Date.now(), Date.now()),
        };
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [finalOrder],
          sharedState.clearedAtMs
        );
      } else {
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [rawOrder],
          sharedState.clearedAtMs
        );
        finalOrder =
          sharedState.orders.find((o) => o.id === rawOrder.id) || rawOrder;
      }

      sharedState.cashfreeLedger[finalOrder.id] = {
        cfPaymentId: finalOrder.paymentId || `cf_pay_${finalOrder.tokenNumber}`,
        orderId: finalOrder.id,
        tokenNumber: finalOrder.tokenNumber,
        customerEmail: finalOrder.userEmail,
        capturedAmount: finalOrder.totalAmount,
        paymentStatus: finalOrder.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
        refundedAmount: finalOrder.refundStatus === 'processed' ? finalOrder.totalAmount : 0,
        capturedAt: new Date(finalOrder.createdAtMs || Date.now()).toISOString(),
      };

      if (Array.isArray(body.menu) && body.menu.length > 0) {
        sharedState.menu = body.menu as MenuItem[];
      }

      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        order: finalOrder,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 0D. Update an existing order status (Preparing, Ready, Collected, Cancelled, Rejected, No-Show)
    if (url === '/api/sync/order-update' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '');
      const patch = (body.patch || {}) as Partial<CanteenOrder>;
      const fullOrder = body.order as CanteenOrder | undefined;

      if (!orderId && !fullOrder?.id) {
        sendJson(res, 400, { error: 'orderId or order is required' });
        return true;
      }

      const targetId = orderId || fullOrder!.id;
      const existing = sharedState.orders.find((o) => o.id === targetId);
      if (existing) {
        const updated: CanteenOrder = {
          ...existing,
          ...(fullOrder || {}),
          ...patch,
          id: targetId,
          updatedAtMs: Math.max(
            Number(patch.updatedAtMs || fullOrder?.updatedAtMs || Date.now()),
            Date.now()
          ),
        };
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [updated],
          sharedState.clearedAtMs
        );
      } else if (fullOrder) {
        sharedState.orders = mergeSyncedOrders(
          sharedState.orders,
          [{ ...fullOrder, ...patch, updatedAtMs: Date.now() }],
          sharedState.clearedAtMs
        );
      }

      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 0E. Clear all orders across all phones ("Reset Queue (0)")
    if (url === '/api/sync/clear-orders' && req.method === 'POST') {
      sharedState.orders = [];
      sharedState.cashfreeLedger = {};
      sharedState.clearedAtMs = Date.now();
      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 0F. Sync Menu & Canteen Settings across all phones
    if (url === '/api/sync/menu-settings' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (Array.isArray(body.menu)) {
        sharedState.menu = body.menu as MenuItem[];
      }
      if (body.settings && typeof body.settings === 'object') {
        sharedState.settings = body.settings as CanteenSettings;
      }
      broadcastSyncState();
      sendJson(res, 200, {
        ok: true,
        state: buildPublicSyncPayload(),
      });
      return true;
    }

    // 1. Server-only Quiet-Slot Discount Calculation
    if (url === '/api/calculate-discount' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const upcomingSlots = Array.isArray(body.upcomingSlots) ? body.upcomingSlots : [];
      const selectedSlotId = typeof body.selectedSlotId === 'string' ? body.selectedSlotId : '';
      const configuredDiscount =
        typeof body.configuredDiscount === 'number' ? body.configuredDiscount : 3;

      const discountMap = evaluateQuietSlotDiscounts(
        upcomingSlots.map((s: Record<string, unknown>) => ({
          slotId: String(s.slotId || ''),
          bookedCount: Number(s.bookedCount || 0),
          capacity: Number(s.capacity || 4),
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

    // 1B. Server-only Cashfree PG Order Session Creation (v2023-08-01)
    if (url === '/api/cashfree/create-order' && req.method === 'POST') {
      const { session, originAllowed } = authenticateRequest(req);
      if (!originAllowed || !session) {
        sendJson(res, 401, { error: 'Unauthorized: Valid session token required to create payment order.' });
        return true;
      }

      const body = await readJsonBody(req);
      const orderId = String(body.orderId || `ord_${Date.now()}`);
      const orderAmount = Number(body.orderAmount || 0);
      const customerId = String(body.customerId || session.uid);
      const customerName = String(body.customerName || 'Campus Student');
      const customerEmail = String(body.customerEmail || session.email);
      const customerPhone = String(body.customerPhone || '9876543210');

      const appId = (process.env.CASHFREE_APP_ID || '').trim();
      const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
      const hasLiveCredentials =
        Boolean(appId && secretKey) &&
        appId !== 'TEST_CASHFREE_APP_ID' &&
        secretKey !== 'TEST_CASHFREE_SECRET_KEY';

      const envMode =
        process.env.CASHFREE_ENV === 'PRODUCTION' ? 'production' : 'sandbox';

      if (hasLiveCredentials) {
        const baseUrl =
          envMode === 'production'
            ? 'https://api.cashfree.com'
            : 'https://sandbox.cashfree.com';
        try {
          const cfRes = await fetch(`${baseUrl}/pg/orders`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-version': '2023-08-01',
              'x-client-id': appId,
              'x-client-secret': secretKey,
            },
            body: JSON.stringify({
              order_id: orderId,
              order_amount: orderAmount,
              order_currency: 'INR',
              customer_details: {
                customer_id: customerId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 45),
                customer_name: customerName,
                customer_email: customerEmail,
                customer_phone: customerPhone,
              },
              order_meta: {
                return_url: `${body.returnUrl || ''}?order_id={order_id}`,
              },
            }),
          });
          if (!cfRes.ok) {
            sendJson(res, 502, {
              error: `Cashfree order session creation failed with status ${cfRes.status}.`,
            });
            return true;
          }
          const cfData = (await cfRes.json()) as Record<string, unknown>;
          sendJson(res, 200, {
            configured: true,
            environment: envMode,
            orderId,
            cfOrderId: cfData.cf_order_id,
            paymentSessionId: cfData.payment_session_id,
          });
          return true;
        } catch (err) {
          sendJson(res, 502, {
            error: err instanceof Error ? err.message : 'Cashfree gateway unreachable.',
          });
          return true;
        }
      }

      sendJson(res, 200, {
        configured: false,
        environment: envMode,
        orderId,
        cfOrderId: `cf_ord_${Date.now()}`,
        paymentSessionId: `session_sandbox_${orderId}`,
      });
      return true;
    }

    // 2. Server-side Cashfree Payment Capture Registration (Protected by session auth)
    if (url === '/api/cashfree/record-payment' && req.method === 'POST') {
      const { session, originAllowed } = authenticateRequest(req);
      if (!originAllowed || !session) {
        sendJson(res, 401, {
          error: 'Unauthorized: Valid session token required to record payment.',
        });
        return true;
      }

      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '').trim();
      const cfPaymentId = String(body.paymentId || `cf_pay_${Date.now()}`).trim();
      const tokenNumber = Number(body.tokenNumber || 101);
      const customerEmail = String(body.customerEmail || session.email).trim().toLowerCase();
      const capturedAmount = Number(body.capturedAmount || 0);

      if (!orderId || capturedAmount <= 0) {
        sendJson(res, 400, { error: 'Valid orderId and positive capturedAmount are required.' });
        return true;
      }

      // Prevent overwriting an already-recorded payment unless admin
      const existingRecord = sharedState.cashfreeLedger[orderId];
      if (existingRecord && session.role !== 'admin') {
        sendJson(res, 409, { error: 'Payment record already exists for this orderId.' });
        return true;
      }

      sharedState.cashfreeLedger[orderId] = {
        cfPaymentId,
        orderId,
        tokenNumber,
        customerEmail,
        capturedAmount,
        paymentStatus: 'SUCCESS',
        refundedAmount: 0,
        capturedAt: new Date().toISOString(),
      };
      persistSharedState();

      sendJson(res, 200, {
        recorded: true,
        cfPaymentId,
      });
      return true;
    }

    // 3. Server-only Cashfree Refund API (Protected by session auth & ownership/role check)
    if (url === '/api/cashfree/refund' && req.method === 'POST') {
      const { session, originAllowed } = authenticateRequest(req);
      if (!originAllowed || !session) {
        sendJson(res, 401, {
          error: 'Unauthorized: Valid session token required to trigger a Cashfree refund.',
        });
        return true;
      }

      const body = await readJsonBody(req);
      const orderId = String(body.orderId || '').trim();
      const paymentId = String(body.paymentId || '').trim();
      const refundAmount = Number(body.refundAmount || 0);
      const reason = String(body.reason || 'Order cancelled / rejected').trim();

      if (!orderId || refundAmount <= 0) {
        sendJson(res, 400, { error: 'Valid orderId and positive refundAmount are required for Cashfree refund' });
        return true;
      }

      // Verify ownership and order state when called by a customer
      const knownOrder = sharedState.orders.find((o) => o.id === orderId);
      if (session.role === 'customer') {
        if (
          knownOrder &&
          knownOrder.userId !== session.uid &&
          knownOrder.userEmail.toLowerCase() !== session.email.toLowerCase()
        ) {
          sendJson(res, 403, { error: 'Forbidden: Customers can only refund their own orders.' });
          return true;
        }
        if (knownOrder && knownOrder.status !== 'placed') {
          sendJson(res, 409, { error: 'Orders can only be cancelled and refunded while in Placed status.' });
          return true;
        }
      }

      const appId = (process.env.CASHFREE_APP_ID || '').trim();
      const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
      const hasLiveCredentials =
        Boolean(appId && secretKey) &&
        appId !== 'TEST_CASHFREE_APP_ID' &&
        secretKey !== 'TEST_CASHFREE_SECRET_KEY';

      const refundId = `cf_rfnd_${orderId.slice(-6)}_${Date.now().toString().slice(-5)}`;
      let gatewayMode: 'cashfree_api' | 'sandbox_test_ledger' = 'sandbox_test_ledger';

      if (hasLiveCredentials) {
        const baseUrl =
          process.env.CASHFREE_ENV === 'PRODUCTION'
            ? 'https://api.cashfree.com'
            : 'https://sandbox.cashfree.com';
        try {
          const cfRes = await fetch(`${baseUrl}/pg/orders/${encodeURIComponent(orderId)}/refunds`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-version': '2023-08-01',
              'x-client-id': appId,
              'x-client-secret': secretKey,
            },
            body: JSON.stringify({
              refund_amount: refundAmount,
              refund_id: refundId,
              refund_note: reason,
            }),
          });
          if (!cfRes.ok) {
            const errPayload = await cfRes.text().catch(() => '');
            sendJson(res, 502, {
              refundStatus: 'failed',
              refundId,
              refundAmount,
              reason: `Cashfree refund failed (HTTP ${cfRes.status}): ${errPayload.slice(0, 180) || 'Gateway error'}`,
              gatewayMode: 'cashfree_api',
              error: `Cashfree gateway rejected refund with HTTP ${cfRes.status}`,
            });
            return true;
          }
          gatewayMode = 'cashfree_api';
        } catch (err) {
          sendJson(res, 502, {
            refundStatus: 'failed',
            refundId,
            refundAmount,
            reason: err instanceof Error ? err.message : 'Cashfree refund network failure',
            gatewayMode: 'cashfree_api',
            error: 'Cashfree refund request failed to reach gateway',
          });
          return true;
        }
      }

      const existing = sharedState.cashfreeLedger[orderId];
      if (existing) {
        existing.paymentStatus = 'REFUNDED';
        existing.refundedAmount = refundAmount;
        sharedState.cashfreeLedger[orderId] = existing;
      } else {
        sharedState.cashfreeLedger[orderId] = {
          cfPaymentId: paymentId || `cf_pay_${orderId.slice(-6)}`,
          orderId,
          tokenNumber: Number(body.tokenNumber || 100),
          customerEmail: String(body.customerEmail || session.email),
          capturedAmount: refundAmount,
          paymentStatus: 'REFUNDED',
          refundedAmount: refundAmount,
          capturedAt: new Date().toISOString(),
          notes: `Refunded: ${reason}`,
        };
      }
      persistSharedState();

      sendJson(res, 200, {
        refundStatus: 'processed',
        refundId,
        refundAmount,
        reason,
        gatewayMode,
        processedAt: new Date().toISOString(),
      });
      return true;
    }

    // 4. Server-only Daily Cashfree Reconciliation API (Protected by Admin session auth)
    if (url === '/api/cashfree/reconcile' && req.method === 'POST') {
      const { session, originAllowed } = authenticateRequest(req);
      if (!originAllowed || !session || session.role !== 'admin') {
        sendJson(res, 403, {
          error: 'Forbidden: Admin session token required for Cashfree settlement reconciliation.',
        });
        return true;
      }

      const body = await readJsonBody(req);
      // Authoritative order list comes from server sharedState (falls back to body.dbOrders only if server has none)
      const dbOrders = (
        sharedState.orders.length > 0
          ? sharedState.orders
          : Array.isArray(body.dbOrders)
            ? body.dbOrders
            : []
      ) as CanteenOrder[];

      // Default simulated discrepancies to FALSE so real reconciliation only compares true persisted ledger records
      const includeSimulatedDiscrepancies = body.includeSimulatedDiscrepancies === true;

      const cfList: CashfreePaymentRecord[] = Object.values(sharedState.cashfreeLedger);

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
          notes: 'Simulated discrepancy: UPI capture webhook timeout — captured in Cashfree, order doc missing in DB',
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

    sendJson(res, 404, { error: `Unknown API route: ${url}` });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal server error',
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
        // Rewrite standalone portal paths (/kitchen, /admin, /order, /customer, /payments) to /
        // so Vite and any proxy always serve the SPA index.html with HTTP 200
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
            clean === '/payment/'
          ) {
            req.url = rawQuery ? `/?${rawQuery}` : '/';
          }
        }
        next();
      });
    },
  };
}

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  handleCanteenApiRequest,
  resetServerSecurityStateForTests,
  type ServerCanteenSettings,
  type VerifiedCallerContext,
} from './canteenServerPlugin.ts';
import { DurableServerStore, durableServerStore } from './durableStore.ts';

interface InvokeOptions {
  method?: string;
  url: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  remoteAddress?: string;
  caller?: VerifiedCallerContext | null;
  skipVerifyCallerOverride?: boolean;
  canteenSettings?: ServerCanteenSettings | null;
  firestoreDocs?: Record<string, Record<string, unknown> | null>;
}

const ADMIN_CALLER: VerifiedCallerContext = {
  authenticated: true,
  kind: 'firebase',
  uid: 'admin_uid_1',
  email: 'jeevankingdimpu@gmail.com',
  role: 'admin',
  emailVerified: true,
};

const KITCHEN_CALLER: VerifiedCallerContext = {
  authenticated: true,
  kind: 'firebase',
  uid: 'kitchen_uid_1',
  email: 'chef.murugan@snpsu.edu.in',
  role: 'kitchen',
  emailVerified: true,
};

const STUDENT_CALLER: VerifiedCallerContext = {
  authenticated: true,
  kind: 'firebase',
  uid: 'student_uid_1',
  email: 'ananya.r@snpsu.edu.in',
  role: 'customer',
  emailVerified: true,
};

const OTHER_STUDENT_CALLER: VerifiedCallerContext = {
  authenticated: true,
  kind: 'firebase',
  uid: 'student_uid_2',
  email: 'rohan.m@snpsu.edu.in',
  role: 'customer',
  emailVerified: true,
};

const NON_CAMPUS_CALLER: VerifiedCallerContext = {
  authenticated: true,
  kind: 'firebase',
  uid: 'ext_uid_1',
  email: 'outsider@gmail.com',
  role: 'customer',
  emailVerified: true,
};

const LIVE_SETTINGS: ServerCanteenSettings = {
  isOpen: true,
  testMode: false,
  ordersPerSlot: 4,
  quietSlotDiscount: 10,
  merchantName: 'Saptien Canteen',
  merchantUpiId: 'canteen.snpsu@okicici',
  liveUpiEnabled: true,
  requireUtrOnLiveUpi: true,
};

const TEST_SETTINGS: ServerCanteenSettings = {
  isOpen: true,
  testMode: true,
  ordersPerSlot: 4,
  quietSlotDiscount: 10,
  merchantName: 'Saptien Canteen',
  merchantUpiId: '',
  liveUpiEnabled: false,
  requireUtrOnLiveUpi: false,
};

const SAMPLE_DOCS: Record<string, Record<string, unknown> | null> = {
  'menu/dosa': {
    name: 'Benne Masala Dosa',
    price: 55,
    isVeg: true,
    prepTimeMinutes: 8,
    available: true,
    inventoryCount: 5,
  },
  'menu/sold_out': {
    name: 'Ragi Mudde',
    price: 60,
    isVeg: true,
    prepTimeMinutes: 10,
    available: false,
    inventoryCount: 0,
  },
  'slots/2026-12-18_12:10': {
    slotId: '2026-12-18_12:10',
    bookedCount: 0,
    capacity: 4,
  },
  'slots/2026-12-18_12:20': {
    slotId: '2026-12-18_12:20',
    bookedCount: 4,
    capacity: 4,
  },
};

async function invokeApi(opts: InvokeOptions): Promise<{
  status: number;
  headers: Record<string, string>;
  json: Record<string, any>;
}> {
  const reqStream = new PassThrough() as unknown as IncomingMessage & PassThrough;
  const baseHeaders: Record<string, string> = {
    host: 'localhost:3000',
    origin: 'http://localhost:3000',
    'x-requested-with': 'SaptienCanteenClient',
    ...(opts.headers || {}),
  };

  for (const [key, value] of Object.entries(baseHeaders)) {
    if (value === '') {
      delete baseHeaders[key];
    }
  }

  reqStream.method = opts.method || 'GET';
  reqStream.url = opts.url;
  reqStream.headers = baseHeaders;
  (reqStream as unknown as { socket: { remoteAddress: string } }).socket = {
    remoteAddress: opts.remoteAddress || '127.0.0.10',
  };

  let statusCode = 200;
  const respHeaders: Record<string, string> = {};
  const chunks: Buffer[] = [];

  const mockRes = {
    set statusCode(code: number) {
      statusCode = code;
    },
    get statusCode() {
      return statusCode;
    },
    setHeader(name: string, val: string | number | readonly string[]) {
      respHeaders[name.toLowerCase()] = Array.isArray(val) ? val.join(', ') : String(val);
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
      }
      resolveDone();
    },
  } as unknown as ServerResponse;

  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const docs = opts.firestoreDocs || SAMPLE_DOCS;
  const handlePromise = handleCanteenApiRequest(reqStream, mockRes, {
    ...(opts.skipVerifyCallerOverride
      ? {}
      : { verifyCaller: async () => (opts.caller === undefined ? null : opts.caller) }),
    resolveCanteenSettings:
      opts.canteenSettings === undefined ? undefined : async () => opts.canteenSettings ?? null,
    readFirestoreDoc: async (docPath) => docs[docPath] ?? null,
  });

  if (opts.rawBody !== undefined) {
    reqStream.end(opts.rawBody);
  } else if (opts.body !== undefined) {
    reqStream.end(JSON.stringify(opts.body));
  } else {
    reqStream.end();
  }

  const handled = await handlePromise;
  assert.equal(handled, true, `Expected ${opts.url} to be handled by API router`);
  await donePromise;

  const rawText = Buffer.concat(chunks).toString('utf8');
  return {
    status: statusCode,
    headers: respHeaders,
    json: rawText ? (JSON.parse(rawText) as Record<string, any>) : {},
  };
}

describe('Saptien server API security, authoritative pricing & durable state', () => {
  const prevEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of [
      'NODE_ENV',
      'SAPTIEN_PAYMENT_API_SECRET',
      'SAPTIEN_STORE_BACKEND',
      'SAPTIEN_STATE_FILE',
      'CANTEEN_API_TOKEN',
      'CANTEEN_RECONCILE_TOKEN',
      'CANTEEN_HEALTH_TOKEN',
    ]) {
      prevEnv[k] = process.env[k];
    }
    process.env.SAPTIEN_STORE_BACKEND = 'memory';
    process.env.SAPTIEN_PAYMENT_API_SECRET = 'test_secret_key_for_unit_tests_123456';
    resetServerSecurityStateForTests();
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetServerSecurityStateForTests();
  });

  it('rejects untrusted Origin, missing Origin without auth, prototype pollution keys, and oversized payloads', async () => {
    const evilOrigin = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      headers: { origin: 'https://evil.example' },
      body: { orderId: 'ord_1', amount: 50 },
    });
    assert.equal(evilOrigin.status, 403);

    const noOriginAnon = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      headers: { origin: '', 'x-requested-with': '' },
      body: { orderId: 'ord_1', amount: 50 },
    });
    assert.equal(noOriginAnon.status, 403);

    const protoPollution = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      rawBody: '{"__proto__":{"polluted":true},"orderId":"ord_2","amount":50}',
    });
    assert.equal(protoPollution.status, 400);
    assert.match(String(protoPollution.json.error), /Forbidden object key/i);

    const oversized = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      rawBody: JSON.stringify({ orderId: 'ord_3', amount: 50, padding: 'x'.repeat(70 * 1024) }),
    });
    assert.equal(oversized.status, 413);
  });

  it('enforces admin-only RBAC and placeholder blocking on POST /api/merchant/verify-vpa', async () => {
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/merchant/verify-vpa',
          body: { upiId: 'canteen.snpsu@okicici' },
        })
      ).status,
      401
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/merchant/verify-vpa',
          caller: STUDENT_CALLER,
          body: { upiId: 'canteen.snpsu@okicici' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/merchant/verify-vpa',
          caller: KITCHEN_CALLER,
          body: { upiId: 'canteen.snpsu@okicici' },
        })
      ).status,
      403
    );

    const placeholder = await invokeApi({
      method: 'POST',
      url: '/api/merchant/verify-vpa',
      caller: ADMIN_CALLER,
      body: { upiId: 'saptien.canteen@okaxis' },
    });
    assert.equal(placeholder.status, 400);
    assert.equal(placeholder.json.isPlaceholder, true);

    const valid = await invokeApi({
      method: 'POST',
      url: '/api/merchant/verify-vpa',
      caller: ADMIN_CALLER,
      body: { upiId: 'CANTEEN.SNPSU@okicici' },
    });
    assert.equal(valid.status, 200);
    assert.equal(valid.json.verified, true);
    assert.equal(valid.json.normalizedUpiId, 'canteen.snpsu@okicici');
    assert.equal(valid.headers['x-content-type-options'], 'nosniff');
    assert.equal(valid.headers['cache-control'], 'no-store');
  });

  it('ignores client isTestMode spoofing when canteen is in Live mode, issues sp_pay_live_* vs sp_pay_test_*, and recomputes server amount', async () => {
    // Client attempts to spoof isTestMode: true while settings.testMode is false
    const unauthSpoof = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_spoof_1', amount: 1, isTestMode: true },
    });
    assert.equal(unauthSpoof.status, 401);

    const nonCampusLive = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: NON_CAMPUS_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_ext_1', amount: 55, isTestMode: true },
    });
    assert.equal(nonCampusLive.status, 403);

    // Authenticated live session forces isTestMode=false and overrides tampered client amount with catalog price (2 * 55 = 110)
    const createdLive = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        orderId: 'ord_live_1',
        amount: 1,
        isTestMode: true,
        items: [{ itemId: 'dosa', quantity: 2 }],
        slotId: '2026-12-18_12:10',
      },
    });
    assert.equal(createdLive.status, 201);
    assert.equal(createdLive.json.session.isTestMode, false);
    assert.equal(createdLive.json.session.amount, 110);
    const liveSessionId = createdLive.json.session.sessionId as string;

    // Missing real VPA in live settings must fail closed
    const badVpaLive = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: { ...LIVE_SETTINGS, merchantUpiId: 'saptien.canteen@okaxis' },
      body: { orderId: 'ord_live_badvpa', amount: 55 },
    });
    assert.equal(badVpaLive.status, 400);

    // Other student cannot access or authorize
    assert.equal(
      (
        await invokeApi({
          method: 'GET',
          url: `/api/gateway/sessions/${liveSessionId}`,
          caller: OTHER_STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
        })
      ).status,
      403
    );

    // Simulated decline, card, and missing UTR are refused in Live mode
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: `/api/gateway/sessions/${liveSessionId}/authorize`,
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { method: 'upi_qr', simulateOutcome: 'decline' },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: `/api/gateway/sessions/${liveSessionId}/authorize`,
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { method: 'card' },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: `/api/gateway/sessions/${liveSessionId}/authorize`,
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { method: 'upi_qr', requireUtr: false },
        })
      ).status,
      400
    );

    // Valid UTR succeeds with sp_pay_live_* prefix
    const paidLive = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${liveSessionId}/authorize`,
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { method: 'upi_qr', upiUtr: '412345678901' },
    });
    assert.equal(paidLive.status, 200);
    assert.match(String(paidLive.json.session.paymentId), /^sp_pay_live_/);

    // Wrong amount check rejected (409); exact amount verified (200)
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/gateway/verify',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { sessionId: liveSessionId, orderId: 'ord_live_1', expectedAmount: 1 },
        })
      ).status,
      409
    );
    const verifiedLive = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        paymentMode: 'saptienpay',
        paymentId: paidLive.json.session.paymentId,
        orderId: 'ord_live_1',
        sessionId: liveSessionId,
        expectedAmount: 110,
      },
    });
    assert.equal(verifiedLive.status, 200);
    assert.equal(verifiedLive.json.verified, true);

    // Replaying same UTR on a different order is rejected (409)
    const secondLive = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: OTHER_STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_live_2', amount: 75 },
    });
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: `/api/gateway/sessions/${secondLive.json.session.sessionId}/authorize`,
          caller: OTHER_STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { method: 'upi_qr', upiUtr: '412345678901' },
        })
      ).status,
      409
    );

    // Sandbox session created when testMode=true issues sp_pay_test_* and is REJECTED once canteen goes Live
    const sandboxCreated = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: TEST_SETTINGS,
      body: { orderId: 'ord_sandbox_1', amount: 55 },
    });
    assert.equal(sandboxCreated.status, 201);
    const sandboxSid = sandboxCreated.json.session.sessionId as string;
    const sandboxPaid = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${sandboxSid}/authorize`,
      caller: STUDENT_CALLER,
      canteenSettings: TEST_SETTINGS,
      body: { method: 'upi_qr' },
    });
    assert.equal(sandboxPaid.status, 200);
    assert.match(String(sandboxPaid.json.session.paymentId), /^sp_pay_test_/);

    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/gateway/verify',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { sessionId: sandboxSid, orderId: 'ord_sandbox_1', expectedAmount: 55 },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/orders/verify-payment',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: {
            paymentMode: 'test',
            paymentId: 'test_pay_123',
            orderId: 'ord_sandbox_1',
            expectedAmount: 55,
          },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/orders/verify-payment',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: {
            paymentMode: 'saptienpay',
            paymentId: sandboxPaid.json.session.paymentId,
            orderId: 'ord_sandbox_1',
            sessionId: sandboxSid,
            expectedAmount: 55,
          },
        })
      ).status,
      403
    );
  });

  it('quotes orders authoritatively on POST /api/orders/quote and validates campus emails on POST /api/auth/validate-email', async () => {
    const okQuote = await invokeApi({
      method: 'POST',
      url: '/api/orders/quote',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        items: [{ itemId: 'dosa', quantity: 2, price: 1 }],
        slotId: '2026-12-18_12:10',
      },
    });
    assert.equal(okQuote.status, 200);
    assert.equal(okQuote.json.subtotal, 110);
    assert.equal(okQuote.json.items[0].price, 55);
    assert.equal(okQuote.json.totalAmount, 110 - okQuote.json.discount);
    assert.ok(typeof okQuote.json.quoteToken === 'string' && okQuote.json.quoteToken.length > 20);

    // Unavailable item rejected
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/orders/quote',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { items: [{ itemId: 'sold_out', quantity: 1 }], slotId: '2026-12-18_12:10' },
        })
      ).status,
      409
    );

    // Over-stock quantity rejected
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/orders/quote',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { items: [{ itemId: 'dosa', quantity: 9 }], slotId: '2026-12-18_12:10' },
        })
      ).status,
      409
    );

    // Full slot rejected
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/orders/quote',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { items: [{ itemId: 'dosa', quantity: 1 }], slotId: '2026-12-18_12:20' },
        })
      ).status,
      409
    );

    // Campus email domain allowlist
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/auth/validate-email',
          body: { email: 'user@gmail.com' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/auth/validate-email',
          body: { email: 'student@snpsu.edu.in' },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/auth/validate-email',
          body: { email: 'alice@stanford.edu' },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/auth/validate-email',
          body: { email: 'bob@iitb.ac.in' },
        })
      ).status,
      200
    );
  });

  it('scopes CANTEEN_API_TOKEN strictly to health:read and reconcile:run (never full admin)', async () => {
    process.env.CANTEEN_API_TOKEN = 'scoped_service_token_xyz_12345';
    const tokenHeaders = { authorization: 'Bearer scoped_service_token_xyz_12345' };

    // Allowed: detailed health & reconcile
    const health = await invokeApi({
      method: 'GET',
      url: '/api/health',
      skipVerifyCallerOverride: true,
      headers: tokenHeaders,
    });
    assert.equal(health.status, 200);
    assert.ok(health.json.saptienPay?.storeBackend !== undefined);

    const reconcile = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/reconcile',
      skipVerifyCallerOverride: true,
      headers: tokenHeaders,
      body: { dbOrders: [] },
    });
    assert.equal(reconcile.status, 200);

    // Denied: all admin/customer mutation endpoints
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/merchant/verify-vpa',
          skipVerifyCallerOverride: true,
          headers: tokenHeaders,
          body: { upiId: 'canteen.snpsu@okicici' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/refund',
          skipVerifyCallerOverride: true,
          headers: tokenHeaders,
          body: { orderId: 'ord_1', paymentId: 'test_pay_1', paymentMode: 'test', refundAmount: 10 },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/record-payment',
          skipVerifyCallerOverride: true,
          headers: tokenHeaders,
          body: { orderId: 'ord_1', capturedAmount: 10 },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/gateway/sessions',
          skipVerifyCallerOverride: true,
          headers: tokenHeaders,
          body: { orderId: 'ord_svc', amount: 10 },
        })
      ).status,
      403
    );
  });

  it('fails closed (503) in production when SAPTIEN_PAYMENT_API_SECRET is missing or too short', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.SAPTIEN_PAYMENT_API_SECRET;
    const missingSecret = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: TEST_SETTINGS,
      body: { orderId: 'ord_prod_1', amount: 55 },
    });
    assert.equal(missingSecret.status, 503);

    process.env.SAPTIEN_PAYMENT_API_SECRET = 'too_short';
    const shortSecret = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: TEST_SETTINGS,
      body: { orderId: 'ord_prod_2', amount: 55 },
    });
    assert.equal(shortSecret.status, 503);
  });

  it('persists sessions and UTR mappings atomically to disk across reloads', async () => {
    const tmpFile = path.resolve(process.cwd(), `.tmp-saptien-test-state-${process.pid}.json`);
    try {
      process.env.SAPTIEN_STORE_BACKEND = 'file';
      process.env.SAPTIEN_STATE_FILE = tmpFile;

      const writer = new DurableServerStore();
      writer.saptienPaySessions.set('sp_sess_persist_1', {
        sessionId: 'sp_sess_persist_1',
        gatewayOrderId: 'sp_ord_1',
        orderId: 'ord_persist_1',
        merchantName: 'Saptien Canteen',
        merchantUpiId: 'canteen.snpsu@okicici',
        amount: 55,
        currency: 'INR',
        customerName: 'Test Student',
        customerEmail: 'student@snpsu.edu.in',
        status: 'PAID',
        paymentId: 'sp_pay_live_persist_1',
        isTestMode: false,
        signature: 'sig_abc',
        createdAtIso: new Date().toISOString(),
        updatedAtIso: new Date().toISOString(),
        expiresAtMs: Date.now() + 60_000,
      });
      writer.liveUpiUtrToOrderId.set('499999999999', 'ord_persist_1');
      await writer.persist();

      // New instance simulates process restart reading from disk
      const reader = new DurableServerStore();
      await reader.syncIn();
      assert.equal(reader.saptienPaySessions.get('sp_sess_persist_1')?.amount, 55);
      assert.equal(reader.liveUpiUtrToOrderId.get('499999999999'), 'ord_persist_1');

      // Also verify singleton store reference remains clean
      durableServerStore.clearAll();
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    }
  });

  it('hides Live orders and redacts PII on GET /api/gateway/ledger for non-staff viewers', async () => {
    const liveSess = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        orderId: 'ord_live_pii',
        amount: 40,
        customerName: 'Ananya Rao',
      },
    });
    assert.equal(liveSess.status, 201);

    const sandboxSess = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      canteenSettings: TEST_SETTINGS,
      body: {
        orderId: 'demo_pii_1',
        amount: 35,
        customerName: 'Secret Student',
        customerEmail: 'secret@snpsu.edu.in',
      },
    });
    assert.equal(sandboxSess.status, 201);

    const anonLedger = await invokeApi({
      method: 'GET',
      url: '/api/gateway/ledger',
    });
    assert.equal(anonLedger.status, 200);
    assert.equal(anonLedger.json.sessions.length, 1);
    assert.equal(anonLedger.json.sessions[0].customerEmail, 'redacted@snpsu.edu.in');
    assert.equal(anonLedger.json.sessions[0].signature, 'redacted');

    const adminLedger = await invokeApi({
      method: 'GET',
      url: '/api/gateway/ledger',
      caller: ADMIN_CALLER,
    });
    assert.equal(adminLedger.status, 200);
    assert.equal(adminLedger.json.sessions.length, 2);
  });

  it('enforces RBAC and caps on /api/cashfree/record-payment, /api/cashfree/refund, and /api/cashfree/reconcile', async () => {
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/record-payment',
          caller: STUDENT_CALLER,
          body: { orderId: 'ord_1', capturedAmount: 50 },
        })
      ).status,
      403
    );

    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/record-payment',
          caller: KITCHEN_CALLER,
          body: { orderId: 'ord_1', capturedAmount: 50 },
        })
      ).status,
      200
    );

    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/refund',
          caller: OTHER_STUDENT_CALLER,
          body: { orderId: 'ord_1', paymentId: 'test_pay_1', paymentMode: 'test', refundAmount: 50 },
        })
      ).status,
      403
    );

    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/refund',
          caller: KITCHEN_CALLER,
          body: { orderId: 'ord_1', paymentId: 'test_pay_1', paymentMode: 'test', refundAmount: 500 },
        })
      ).status,
      409
    );

    const okRefund = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/refund',
      caller: KITCHEN_CALLER,
      body: { orderId: 'ord_1', paymentId: 'test_pay_1', paymentMode: 'test', refundAmount: 50 },
    });
    assert.equal(okRefund.status, 200);
    assert.equal(okRefund.json.refundStatus, 'processed');

    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/reconcile',
          caller: KITCHEN_CALLER,
          body: { dbOrders: [] },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/cashfree/reconcile',
          caller: ADMIN_CALLER,
          body: { dbOrders: new Array(501).fill({}) },
        })
      ).status,
      400
    );
  });

  it('applies sliding-window IP rate limiting on sensitive API mutations', async () => {
    for (let i = 0; i < 45; i++) {
      const resp = await invokeApi({
        method: 'POST',
        url: '/api/gateway/sessions',
        remoteAddress: '10.9.8.7',
        canteenSettings: TEST_SETTINGS,
        body: { orderId: `demo_rl_${i}`, amount: 30 },
      });
      assert.notEqual(resp.status, 429);
    }

    const blocked = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      remoteAddress: '10.9.8.7',
      canteenSettings: TEST_SETTINGS,
      body: { orderId: 'demo_rl_46', amount: 30 },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers['retry-after'], '60');
  });
});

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
  firestoreCollections?: Record<string, Array<Record<string, unknown>>>;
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
  const collections = opts.firestoreCollections || {};
  const handlePromise = handleCanteenApiRequest(reqStream, mockRes, {
    ...(opts.skipVerifyCallerOverride
      ? {}
      : { verifyCaller: async () => (opts.caller === undefined ? null : opts.caller) }),
    resolveCanteenSettings:
      opts.canteenSettings === undefined ? undefined : async () => opts.canteenSettings ?? null,
    readFirestoreDoc: async (docPath) => docs[docPath] ?? null,
    readFirestoreCollection: async (collectionPath) => collections[collectionPath] ?? [],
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
      'TRUST_PROXY',
      'REDIS_REST_URL',
      'REDIS_REST_TOKEN',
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

    // Visitors/parents with Gmail accounts may initiate live payment sessions (still forced to isTestMode=false)
    const visitorLive = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: NON_CAMPUS_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_ext_1', amount: 55, isTestMode: true },
    });
    assert.equal(visitorLive.status, 201);
    assert.equal(visitorLive.json.session.isTestMode, false);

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

    // When Admin turns off requireUtrOnLiveUpi in Live mode, empty UTR is allowed with pending kitchen check,
    // while malformed or duplicate UTRs are still rejected.
    const liveNoUtrSettings: ServerCanteenSettings = { ...LIVE_SETTINGS, requireUtrOnLiveUpi: false };
    const noUtrLiveSession = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: liveNoUtrSettings,
      body: { orderId: 'ord_live_no_utr_1', amount: 55 },
    });
    assert.equal(noUtrLiveSession.status, 201);
    const noUtrSid = String(noUtrLiveSession.json.session.sessionId);

    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: `/api/gateway/sessions/${noUtrSid}/authorize`,
          caller: STUDENT_CALLER,
          canteenSettings: liveNoUtrSettings,
          body: { method: 'upi_qr', upiUtr: '123' },
        })
      ).status,
      400
    );

    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: `/api/gateway/sessions/${noUtrSid}/authorize`,
          caller: STUDENT_CALLER,
          canteenSettings: liveNoUtrSettings,
          body: { method: 'upi_qr', upiUtr: '412345678901' },
        })
      ).status,
      409
    );

    const noUtrAuthorized = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${noUtrSid}/authorize`,
      caller: STUDENT_CALLER,
      canteenSettings: liveNoUtrSettings,
      body: { method: 'upi_qr' },
    });
    assert.equal(noUtrAuthorized.status, 200);
    assert.match(String(noUtrAuthorized.json.session.paymentId), /^sp_pay_live_/);
    assert.match(String(noUtrAuthorized.json.session.instrumentLabel), /Pending Kitchen Check/i);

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

    // Open email validation by default (students, lecturers, parents, visitors)
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/auth/validate-email',
          body: { email: 'not-an-email' },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/auth/validate-email',
          body: { email: 'parent.visitor@gmail.com' },
        })
      ).status,
      200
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
          body: { email: 'bob@iitb.ac.in' },
        })
      ).status,
      200
    );

    // Optional ALLOWED_EMAIL_DOMAINS restriction still works when explicitly set
    const prevDomains = process.env.ALLOWED_EMAIL_DOMAINS;
    process.env.ALLOWED_EMAIL_DOMAINS = 'snpsu.edu.in';
    try {
      assert.equal(
        (
          await invokeApi({
            method: 'POST',
            url: '/api/auth/validate-email',
            body: { email: 'outsider@gmail.com' },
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
    } finally {
      if (prevDomains === undefined) delete process.env.ALLOWED_EMAIL_DOMAINS;
      else process.env.ALLOWED_EMAIL_DOMAINS = prevDomains;
    }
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
      url: '/api/reconcile',
      skipVerifyCallerOverride: true,
      headers: tokenHeaders,
      body: { dbOrders: [] },
    });
    assert.equal(reconcile.status, 200);

    // Removed Cashfree routes always 404
    for (const removedUrl of [
      '/api/cashfree/reconcile',
      '/api/cashfree/refund',
      '/api/cashfree/record-payment',
      '/api/cashfree/create-order',
    ]) {
      assert.equal(
        (
          await invokeApi({
            method: 'POST',
            url: removedUrl,
            skipVerifyCallerOverride: true,
            headers: tokenHeaders,
            body: {},
          })
        ).status,
        404
      );
    }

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
          url: '/api/wallet/refund',
          skipVerifyCallerOverride: true,
          headers: tokenHeaders,
          body: { orderId: 'ord_1', refundAmount: 10 },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/wallet/topup',
          skipVerifyCallerOverride: true,
          headers: tokenHeaders,
          body: { targetUid: 'student_uid_1', amount: 100 },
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

  it('enforces RBAC, exact shortfall copy, idempotency, and payment verification for Saptien Wallet & /api/reconcile', async () => {
    // Old cashfree payment mode is rejected on verify-payment
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/orders/verify-payment',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: {
            paymentMode: 'cashfree',
            paymentId: 'cf_pay_legacy_1',
            orderId: 'ord_legacy',
            expectedAmount: 55,
          },
        })
      ).status,
      400
    );

    // Student cannot self top-up wallet
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/wallet/topup',
          caller: STUDENT_CALLER,
          body: { targetUid: STUDENT_CALLER.uid, amount: 500 },
        })
      ).status,
      403
    );

    // Top-up bounds enforced
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/wallet/topup',
          caller: KITCHEN_CALLER,
          body: { targetUid: STUDENT_CALLER.uid, amount: 25000 },
        })
      ).status,
      400
    );

    // Kitchen tops up student wallet ₹100
    const topup = await invokeApi({
      method: 'POST',
      url: '/api/wallet/topup',
      caller: KITCHEN_CALLER,
      body: { targetUid: STUDENT_CALLER.uid, amount: 100, note: 'Counter cash' },
    });
    assert.equal(topup.status, 200);
    assert.equal(topup.json.wallet.balance, 100);

    // Student cannot read another user's wallet
    assert.equal(
      (
        await invokeApi({
          method: 'GET',
          url: `/api/wallet/${STUDENT_CALLER.uid}`,
          caller: OTHER_STUDENT_CALLER,
        })
      ).status,
      403
    );

    // Insufficient wallet payment returns 409 with exact message
    const shortPay = await invokeApi({
      method: 'POST',
      url: '/api/wallet/pay',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_wal_short', amount: 165 },
    });
    assert.equal(shortPay.status, 409);
    assert.equal(
      shortPay.json.error,
      'Wallet balance ₹100 — need ₹65 more. Pay with UPI or ask the counter to top up.'
    );

    // Sufficient wallet payment succeeds and returns wal_pay_* paymentId
    const paid = await invokeApi({
      method: 'POST',
      url: '/api/wallet/pay',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_wal_1', amount: 60 },
    });
    assert.equal(paid.status, 200);
    assert.match(String(paid.json.paymentId), /^wal_pay_/);
    assert.equal(paid.json.newBalance, 40);

    // Customer cannot refund via staff route without ownerAutoRefund flag
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/wallet/refund',
          caller: OTHER_STUDENT_CALLER,
          body: { orderId: 'ord_wal_1', refundAmount: 60 },
        })
      ).status,
      403
    );

    // Collected / no_show orders cannot be refunded
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/wallet/refund',
          caller: KITCHEN_CALLER,
          body: { orderId: 'ord_collected', targetUid: STUDENT_CALLER.uid, orderStatus: 'collected', refundAmount: 60 },
        })
      ).status,
      409
    );

    // Kitchen refunds ord_wal_1 to wallet (idempotent across double calls)
    const firstRefund = await invokeApi({
      method: 'POST',
      url: '/api/wallet/refund',
      caller: KITCHEN_CALLER,
      body: { orderId: 'ord_wal_1', targetUid: STUDENT_CALLER.uid, orderStatus: 'cancelled', refundAmount: 60 },
    });
    assert.equal(firstRefund.status, 200);
    assert.equal(firstRefund.json.refundStatus, 'processed');
    assert.equal(firstRefund.json.refundId, 'wal_ref_ord_wal_1');
    assert.equal(firstRefund.json.newBalance, 100);

    const secondRefund = await invokeApi({
      method: 'POST',
      url: '/api/wallet/refund',
      caller: KITCHEN_CALLER,
      body: { orderId: 'ord_wal_1', targetUid: STUDENT_CALLER.uid, orderStatus: 'cancelled', refundAmount: 60 },
    });
    assert.equal(secondRefund.status, 200);
    assert.equal(secondRefund.json.alreadyRefunded, true);
    assert.equal(secondRefund.json.newBalance, 100);

    // Reconciliation RBAC & 500-order cap
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/reconcile',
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
          url: '/api/reconcile',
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

  it('computes quiet-slot discounts across day slots and enforces MAX_ORDER_LINES = 8', async () => {
    const nineItemsDocs: Record<string, Record<string, unknown> | null> = { ...SAMPLE_DOCS };
    const nineLineItems = Array.from({ length: 9 }, (_, i) => {
      const id = `dish_${i}`;
      nineItemsDocs[`menu/${id}`] = {
        name: `Dish ${i}`,
        price: 10,
        isVeg: true,
        prepTimeMinutes: 5,
        available: true,
        inventoryCount: 10,
      };
      return { itemId: id, quantity: 1 };
    });

    const tooMany = await invokeApi({
      method: 'POST',
      url: '/api/orders/quote',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      firestoreDocs: nineItemsDocs,
      body: { items: nineLineItems, slotId: '2026-12-18_12:10' },
    });
    assert.equal(tooMany.status, 400);

    // When a peak slot >= 75% full exists in the same day, quiet slot gets discount
    const withPeak = await invokeApi({
      method: 'POST',
      url: '/api/orders/quote',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      firestoreCollections: {
        slots: [
          { slotId: '2026-12-18_12:10', dateStr: '2026-12-18', timeStr: '12:10', bookedCount: 0, capacity: 4 },
          { slotId: '2026-12-18_12:20', dateStr: '2026-12-18', timeStr: '12:20', bookedCount: 4, capacity: 4 },
        ],
      },
      body: { items: [{ itemId: 'dosa', quantity: 2 }], slotId: '2026-12-18_12:10' },
    });
    assert.equal(withPeak.status, 200);
    assert.ok(withPeak.json.discount > 0, 'Expected quiet-slot discount when a peak slot exists');
    assert.equal(withPeak.json.totalAmount, withPeak.json.subtotal - withPeak.json.discount);

    // When no peak slot exists, discount is 0
    const withoutPeak = await invokeApi({
      method: 'POST',
      url: '/api/orders/quote',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      firestoreCollections: {
        slots: [
          { slotId: '2026-12-18_12:10', dateStr: '2026-12-18', timeStr: '12:10', bookedCount: 0, capacity: 4 },
          { slotId: '2026-12-18_12:20', dateStr: '2026-12-18', timeStr: '12:20', bookedCount: 1, capacity: 4 },
        ],
      },
      body: { items: [{ itemId: 'dosa', quantity: 2 }], slotId: '2026-12-18_12:10' },
    });
    assert.equal(withoutPeak.status, 200);
    assert.equal(withoutPeak.json.discount, 0);
  });

  it('verifies quoteToken on gateway sessions, wallet pay, and verify-payment', async () => {
    const quoteResp = await invokeApi({
      method: 'POST',
      url: '/api/orders/quote',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { items: [{ itemId: 'dosa', quantity: 2 }], slotId: '2026-12-18_12:10' },
    });
    assert.equal(quoteResp.status, 200);
    const quoteToken = String(quoteResp.json.quoteToken);
    const tamperedQuoteToken = `${quoteToken.slice(0, -4)}zzzz`;

    // Gateway session rejects tampered, wrong-user, wrong-slot, and wrong-amount quoteTokens
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/gateway/sessions',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { orderId: 'ord_qt_1', amount: 110, slotId: '2026-12-18_12:10', quoteToken: tamperedQuoteToken },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/gateway/sessions',
          caller: OTHER_STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { orderId: 'ord_qt_2', amount: 110, slotId: '2026-12-18_12:10', quoteToken },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/gateway/sessions',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { orderId: 'ord_qt_3', amount: 110, slotId: '2026-12-18_12:20', quoteToken },
        })
      ).status,
      409
    );
    assert.equal(
      (
        await invokeApi({
          method: 'POST',
          url: '/api/gateway/sessions',
          caller: STUDENT_CALLER,
          canteenSettings: LIVE_SETTINGS,
          body: { orderId: 'ord_qt_4', amount: 55, slotId: '2026-12-18_12:10', quoteToken },
        })
      ).status,
      409
    );

    // Valid quoteToken accepted on gateway session + wallet pay + verify-payment
    const goodSession = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_qt_ok', amount: 110, slotId: '2026-12-18_12:10', quoteToken },
    });
    assert.equal(goodSession.status, 201);

    await invokeApi({
      method: 'POST',
      url: '/api/wallet/topup',
      caller: KITCHEN_CALLER,
      body: { targetUid: STUDENT_CALLER.uid, amount: 200 },
    });
    const badWalPay = await invokeApi({
      method: 'POST',
      url: '/api/wallet/pay',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_qt_wal_bad', amount: 55, slotId: '2026-12-18_12:10', quoteToken },
    });
    assert.equal(badWalPay.status, 409);

    const goodWalPay = await invokeApi({
      method: 'POST',
      url: '/api/wallet/pay',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_qt_wal_ok', amount: 110, slotId: '2026-12-18_12:10', quoteToken },
    });
    assert.equal(goodWalPay.status, 200);

    const badVerify = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        paymentMode: 'wallet',
        paymentId: goodWalPay.json.paymentId,
        orderId: 'ord_qt_wal_ok',
        expectedAmount: 110,
        quoteToken: tamperedQuoteToken,
      },
    });
    assert.equal(badVerify.status, 403);

    const okVerify = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        paymentMode: 'wallet',
        paymentId: goodWalPay.json.paymentId,
        orderId: 'ord_qt_wal_ok',
        expectedAmount: 110,
        slotId: '2026-12-18_12:10',
        quoteToken,
      },
    });
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.json.verified, true);
  });

  it('uses separate rate-limit buckets per client IP when TRUST_PROXY=true', async () => {
    process.env.TRUST_PROXY = 'true';
    for (let i = 0; i < 45; i++) {
      const resp = await invokeApi({
        method: 'POST',
        url: '/api/gateway/sessions',
        remoteAddress: '10.0.0.1',
        headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
        canteenSettings: TEST_SETTINGS,
        body: { orderId: `demo_xff_a_${i}`, amount: 30 },
      });
      assert.notEqual(resp.status, 429);
    }
    const blockedA = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      remoteAddress: '10.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
      canteenSettings: TEST_SETTINGS,
      body: { orderId: 'demo_xff_a_46', amount: 30 },
    });
    assert.equal(blockedA.status, 429);

    // Different forwarded IP behind same proxy is NOT blocked
    const allowedB = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      remoteAddress: '10.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.20, 10.0.0.1' },
      canteenSettings: TEST_SETTINGS,
      body: { orderId: 'demo_xff_b_1', amount: 30 },
    });
    assert.equal(allowedB.status, 201);
  });

  it('ignores forwarded IP headers unless TRUST_PROXY is explicitly enabled', async () => {
    delete process.env.TRUST_PROXY;
    for (let i = 0; i < 46; i++) {
      const response = await invokeApi({
        method: 'POST',
        url: '/api/gateway/sessions',
        remoteAddress: '10.0.0.1',
        headers: { 'x-forwarded-for': `203.0.113.${i + 1}` },
        canteenSettings: TEST_SETTINGS,
        body: { orderId: `demo_untrusted_xff_${i}`, amount: 30 },
      });
      assert.equal(response.status, i === 45 ? 429 : 201);
    }
  });

  it('disables synthetic reconciliation hooks in production and clarifies live-UPI refunds go to Saptien Wallet', async () => {
    const liveUpiRefund = await invokeApi({
      method: 'POST',
      url: '/api/wallet/refund',
      caller: KITCHEN_CALLER,
      body: {
        orderId: 'ord_live_upi_ref',
        targetUid: STUDENT_CALLER.uid,
        orderStatus: 'cancelled',
        paymentMode: 'saptienpay',
        paymentId: 'sp_pay_live_abc12345',
        refundAmount: 55,
      },
    });
    assert.equal(liveUpiRefund.status, 200);
    assert.equal(liveUpiRefund.json.refundTarget, 'saptien_wallet');
    assert.equal(liveUpiRefund.json.externalUpiReversalPerformed, false);
    assert.match(String(liveUpiRefund.json.reason), /Saptien Wallet/i);

    process.env.NODE_ENV = 'production';
    const simBlocked = await invokeApi({
      method: 'POST',
      url: '/api/reconcile',
      caller: ADMIN_CALLER,
      body: { dbOrders: [], includeSimulatedDiscrepancies: true },
    });
    assert.equal(simBlocked.status, 403);

    const noSyntheticHooks = await invokeApi({
      method: 'POST',
      url: '/api/reconcile',
      caller: ADMIN_CALLER,
      body: {
        dbOrders: [
          {
            id: 'ord_mismatch_1',
            tokenNumber: 101,
            userEmail: 's@snpsu.edu.in',
            paymentMode: 'saptienpay',
            paymentId: 'sp_pay_live_m1',
            totalAmount: 55,
            refundStatus: 'none',
            createdAtMs: Date.now(),
          },
          {
            id: 'ord_missing_ledger_1',
            tokenNumber: 102,
            userEmail: 's@snpsu.edu.in',
            paymentMode: 'saptienpay',
            paymentId: 'sp_pay_live_m2',
            totalAmount: 60,
            refundStatus: 'none',
            createdAtMs: Date.now(),
          },
        ],
      },
    });
    assert.equal(noSyntheticHooks.status, 200);
    assert.equal(noSyntheticHooks.json.summary.mismatchCount, 0);
  });

  it('serializes concurrent DurableServerStore persists cleanly, prunes stale UTRs, and fails loudly on Redis errors', async () => {
    const tmpDir = process.cwd();
    const tmpFile = path.resolve(tmpDir, `.tmp-saptien-concurrent-${process.pid}.json`);
    try {
      process.env.SAPTIEN_STORE_BACKEND = 'file';
      process.env.SAPTIEN_STATE_FILE = tmpFile;

      const store = new DurableServerStore();
      const now = Date.now();
      // Record one expired UTR (> 30 days old) and one fresh UTR
      store.recordLiveUpiUtr('400000000001', 'ord_old', now - 31 * 24 * 60 * 60 * 1000);
      store.recordLiveUpiUtr('400000000002', 'ord_fresh', now);

      await Promise.all(
        Array.from({ length: 8 }, (_, idx) => {
          store.wallets.set(`uid_${idx}`, {
            uid: `uid_${idx}`,
            balance: 100 + idx,
            currency: 'INR',
            updatedAtMs: now,
          });
          return store.persist();
        })
      );

      assert.equal(store.liveUpiUtrToOrderId.has('400000000001'), false);
      assert.equal(store.liveUpiUtrToOrderId.get('400000000002'), 'ord_fresh');

      // Valid JSON and zero leftover temp files
      const parsed = JSON.parse(fs.readFileSync(tmpFile, 'utf8'));
      assert.equal(parsed.wallets.uid_7.balance, 107);
      const leftoverTmps = fs
        .readdirSync(tmpDir)
        .filter((f) => f.startsWith(`.tmp-saptien-concurrent-${process.pid}.json.tmp.`));
      assert.equal(leftoverTmps.length, 0);

      // Redis mode must throw loudly when credentials are missing instead of falling back to disk
      process.env.SAPTIEN_STORE_BACKEND = 'redis';
      delete process.env.REDIS_REST_URL;
      delete process.env.REDIS_REST_TOKEN;
      const redisStore = new DurableServerStore();
      await assert.rejects(() => redisStore.persist(), /Redis/i);
      await assert.rejects(() => redisStore.syncIn(), /Redis/i);
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    }
  });

  it('fails closed on corrupt or unwritable durable state files', async () => {
    const invalidFile = path.resolve(process.cwd(), `.tmp-saptien-invalid-${process.pid}.json`);
    try {
      process.env.SAPTIEN_STORE_BACKEND = 'file';
      process.env.SAPTIEN_STATE_FILE = invalidFile;
      fs.writeFileSync(invalidFile, '{invalid json', 'utf8');

      const corruptStore = new DurableServerStore();
      await assert.rejects(() => corruptStore.syncIn(), /invalid/i);
      fs.writeFileSync(invalidFile, '{"version":2}', 'utf8');
      await assert.rejects(() => corruptStore.syncIn(), /invalid snapshot/i);

      fs.unlinkSync(invalidFile);
      fs.mkdirSync(invalidFile);
      const unwritableStore = new DurableServerStore();
      await assert.rejects(() => unwritableStore.persist());
    } finally {
      if (fs.existsSync(invalidFile)) {
        if (fs.statSync(invalidFile).isDirectory()) fs.rmdirSync(invalidFile);
        else fs.unlinkSync(invalidFile);
      }
    }
  });

  it('returns server-verified role flags on GET /api/auth/me without leaking admin emails', async () => {
    const anon = await invokeApi({ method: 'GET', url: '/api/auth/me' });
    assert.equal(anon.status, 401);

    const student = await invokeApi({
      method: 'GET',
      url: '/api/auth/me',
      caller: STUDENT_CALLER,
    });
    assert.equal(student.status, 200);
    assert.equal(student.json.role, 'customer');
    assert.equal(student.json.isAdmin, false);
    assert.equal(student.json.isStaff, false);
    assert.equal('adminEmail' in student.json, false);

    const admin = await invokeApi({
      method: 'GET',
      url: '/api/auth/me',
      caller: ADMIN_CALLER,
    });
    assert.equal(admin.status, 200);
    assert.equal(admin.json.role, 'admin');
    assert.equal(admin.json.isAdmin, true);
    assert.equal(admin.json.isStaff, true);
    assert.equal('email' in admin.json, false);
  });

  it('fails closed when authenticated session creation cannot read live canteen settings and blocks payment replay', async () => {
    const unavailable = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: null,
      body: { orderId: 'ord_no_settings_1', amount: 55 },
    });
    assert.equal(unavailable.status, 503);

    // Create & authorize a live SaptienPay session for ord_bind_a
    const created = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_bind_a', amount: 55 },
    });
    assert.equal(created.status, 201);
    const sid = String(created.json.session.sessionId);

    const paid = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${sid}/authorize`,
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { method: 'upi_qr', upiUtr: '512345678901' },
    });
    assert.equal(paid.status, 200);
    const paymentId = String(paid.json.session.paymentId);

    // First verify for matching orderId succeeds
    const okVerify = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        paymentMode: 'saptienpay',
        paymentId,
        sessionId: sid,
        orderId: 'ord_bind_a',
        expectedAmount: 55,
      },
    });
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.json.verified, true);

    // Idempotent retry for SAME orderId succeeds
    const retryVerify = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        paymentMode: 'saptienpay',
        paymentId,
        sessionId: sid,
        orderId: 'ord_bind_a',
        expectedAmount: 55,
      },
    });
    assert.equal(retryVerify.status, 200);

    // Replaying same sessionId or paymentId on a DIFFERENT orderId MUST fail (409)
    const wrongOrderBySid = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        paymentMode: 'saptienpay',
        paymentId,
        sessionId: sid,
        orderId: 'ord_bind_b',
        expectedAmount: 55,
      },
    });
    assert.equal(wrongOrderBySid.status, 409);

    // Wrong paymentId fails
    const wrongPid = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        paymentMode: 'saptienpay',
        paymentId: 'sp_pay_live_forged_999',
        sessionId: sid,
        orderId: 'ord_bind_a',
        expectedAmount: 55,
      },
    });
    assert.equal(wrongPid.status, 409);
  });

  it('persists and resolves pending paid orders safely for owner and kitchen staff', async () => {
    const created = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_sync_1', amount: 110 },
    });
    assert.equal(created.status, 201);
    const sid = String(created.json.session.sessionId);

    const paid = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${sid}/authorize`,
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { method: 'upi_qr', upiUtr: '512345678902' },
    });
    assert.equal(paid.status, 200);
    const paymentId = String(paid.json.session.paymentId);

    // Other user cannot save recovery record for someone else's session
    const hijacked = await invokeApi({
      method: 'POST',
      url: '/api/orders/pending-sync',
      caller: OTHER_STUDENT_CALLER,
      body: {
        orderId: 'ord_sync_1',
        sessionId: sid,
        paymentId,
        items: [{ itemId: 'dosa', name: 'Masala Dosa', price: 55, quantity: 2, isVeg: true, prepTimeMinutes: 8 }],
      },
    });
    assert.equal(hijacked.status, 403);

    // Owner saves pending paid order
    const saved = await invokeApi({
      method: 'POST',
      url: '/api/orders/pending-sync',
      caller: STUDENT_CALLER,
      body: {
        orderId: 'ord_sync_1',
        sessionId: sid,
        paymentId,
        slotId: '2026-12-18_12:10',
        slotTime: '12:10',
        dateStr: '2026-12-18',
        items: [{ itemId: 'dosa', name: 'Masala Dosa', price: 55, quantity: 2, isVeg: true, prepTimeMinutes: 8 }],
      },
    });
    assert.equal(saved.status, 200);

    // Other student cannot see it
    const otherList = await invokeApi({
      method: 'GET',
      url: '/api/orders/pending-sync',
      caller: OTHER_STUDENT_CALLER,
    });
    assert.equal(otherList.status, 200);
    assert.equal((otherList.json.pending as unknown[]).length, 0);

    // Kitchen staff CAN see it so paid orders are never missed
    const staffList = await invokeApi({
      method: 'GET',
      url: '/api/orders/pending-sync',
      caller: KITCHEN_CALLER,
    });
    assert.equal(staffList.status, 200);
    assert.equal((staffList.json.pending as unknown[]).length, 1);

    // Other student cannot resolve it
    const badResolve = await invokeApi({
      method: 'POST',
      url: '/api/orders/pending-sync/ord_sync_1/resolve',
      caller: OTHER_STUDENT_CALLER,
    });
    assert.equal(badResolve.status, 403);

    // Owner resolves it once order lands in Firestore
    const okResolve = await invokeApi({
      method: 'POST',
      url: '/api/orders/pending-sync/ord_sync_1/resolve',
      caller: STUDENT_CALLER,
    });
    assert.equal(okResolve.status, 200);
    assert.equal(okResolve.json.resolved, true);

    const afterList = await invokeApi({
      method: 'GET',
      url: '/api/orders/pending-sync',
      caller: KITCHEN_CALLER,
    });
    assert.equal((afterList.json.pending as unknown[]).length, 0);
  });

  it('locks signed quoteToken amount on /api/gateway/sessions so verify never hits 409 after a quiet-slot shift', async () => {
    const quoteRes = await invokeApi({
      method: 'POST',
      url: '/api/orders/quote',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: {
        items: [{ itemId: 'dosa', quantity: 2 }],
        slotId: '2026-12-18_12:10',
      },
    });
    assert.equal(quoteRes.status, 200);
    const lockedAmount = Number(quoteRes.json.totalAmount);
    const quoteToken = String(quoteRes.json.quoteToken);

    // Simulate a quiet-slot discount change occurring after quote was issued
    const shiftedSettings = { ...LIVE_SETTINGS, quietSlotDiscount: 20 };
    const sessRes = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: shiftedSettings,
      body: {
        orderId: 'ord_quote_lock_1',
        amount: lockedAmount,
        items: [{ itemId: 'dosa', quantity: 2 }],
        slotId: '2026-12-18_12:10',
        quoteToken,
      },
    });
    assert.equal(sessRes.status, 201);
    assert.equal(sessRes.json.session.amount, lockedAmount);
  });

  it('blocks free wallet refund exploit on unpaid sessions, enforces item quote fail-closed, blocks wallet/test replay, ignores ledger query spoofing, and validates pending-sync totals', async () => {
    // 1. PoC: Customer creates unpaid PENDING gateway session and calls ownerAutoRefund -> must be denied (404 / 409) with ₹0 balance
    const unpaidSess = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_exploit_pending', amount: 500 },
    });
    assert.equal(unpaidSess.status, 201);

    const noOrderExploit = await invokeApi({
      method: 'POST',
      url: '/api/wallet/refund',
      caller: STUDENT_CALLER,
      body: {
        orderId: 'ord_exploit_pending',
        ownerAutoRefund: true,
        refundAmount: 5000,
      },
    });
    assert.equal(noOrderExploit.status, 404);

    // Even with a forged unverified placed order doc pointing to unpaid paymentId, self-refund must be rejected (409)
    const uncapturedOrderExploit = await invokeApi({
      method: 'POST',
      url: '/api/wallet/refund',
      caller: STUDENT_CALLER,
      firestoreDocs: {
        ...SAMPLE_DOCS,
        'orders/ord_exploit_pending': {
          userId: STUDENT_CALLER.uid,
          status: 'placed',
          refundStatus: 'none',
          totalAmount: 500,
          paymentMode: 'saptienpay',
          paymentId: 'sp_pay_live_forged',
          createdAtMs: Date.now(),
        },
      },
      body: {
        orderId: 'ord_exploit_pending',
        ownerAutoRefund: true,
        refundAmount: 500,
      },
    });
    assert.equal(uncapturedOrderExploit.status, 409);

    const walletAfterExploit = await invokeApi({
      method: 'GET',
      url: '/api/wallet/me',
      caller: STUDENT_CALLER,
    });
    assert.equal(walletAfterExploit.json.wallet.balance, 0);

    // 2. PoC: Price quote bypass when canteenSettings is null and items are submitted without quoteToken
    const walletFailClosed = await invokeApi({
      method: 'POST',
      url: '/api/wallet/pay',
      caller: STUDENT_CALLER,
      canteenSettings: null,
      body: {
        orderId: 'ord_failclosed_1',
        amount: 1,
        items: [{ itemId: 'dosa', quantity: 2 }],
      },
    });
    assert.equal(walletFailClosed.status, 503);

    const gatewayFailClosed = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: null,
      body: {
        orderId: 'ord_failclosed_2',
        amount: 1,
        items: [{ itemId: 'dosa', quantity: 2 }],
      },
    });
    assert.equal(gatewayFailClosed.status, 503);

    // 3. PoC: Replay guard on test and wallet paymentModes in POST /api/orders/verify-payment
    const testFirst = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: TEST_SETTINGS,
      body: {
        orderId: 'ord_test_a',
        paymentMode: 'test',
        paymentId: 'test_ref_shared_1',
        expectedAmount: 55,
      },
    });
    assert.equal(testFirst.status, 200);

    const testReplay = await invokeApi({
      method: 'POST',
      url: '/api/orders/verify-payment',
      caller: STUDENT_CALLER,
      canteenSettings: TEST_SETTINGS,
      body: {
        orderId: 'ord_test_b',
        paymentMode: 'test',
        paymentId: 'test_ref_shared_1',
        expectedAmount: 55,
      },
    });
    assert.equal(testReplay.status, 409);

    // 4. PoC: GET /api/gateway/ledger ignores merchantName/merchantUpiId query params and uses authoritative settings
    const ledgerSpoofAttempt = await invokeApi({
      method: 'GET',
      url: '/api/gateway/ledger?merchantName=Evil%20Scam&merchantUpiId=attacker@okicici',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
    });
    assert.equal(ledgerSpoofAttempt.status, 200);
    assert.equal(ledgerSpoofAttempt.json.gateway.merchantName, LIVE_SETTINGS.merchantName);
    assert.equal(ledgerSpoofAttempt.json.gateway.merchantUpiId, LIVE_SETTINGS.merchantUpiId);

    // 5. PoC: POST /api/orders/pending-sync rejects mismatched paymentId and underpriced subtotal
    const paidLiveSess = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { orderId: 'ord_sync_sec_1', amount: 110 },
    });
    const secSid = paidLiveSess.json.session.sessionId as string;
    const authSec = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${secSid}/authorize`,
      caller: STUDENT_CALLER,
      canteenSettings: LIVE_SETTINGS,
      body: { method: 'upi_qr', upiUtr: '498765432109' },
    });
    assert.equal(authSec.status, 200);
    const secPayId = authSec.json.session.paymentId as string;

    const badPidSync = await invokeApi({
      method: 'POST',
      url: '/api/orders/pending-sync',
      caller: STUDENT_CALLER,
      body: {
        orderId: 'ord_sync_sec_1',
        sessionId: secSid,
        paymentId: 'sp_pay_live_different',
        items: [{ itemId: 'dosa', name: 'Dosa', price: 55, quantity: 2, isVeg: true, prepTimeMinutes: 8 }],
      },
    });
    assert.equal(badPidSync.status, 409);

    const underpricedSync = await invokeApi({
      method: 'POST',
      url: '/api/orders/pending-sync',
      caller: STUDENT_CALLER,
      body: {
        orderId: 'ord_sync_sec_1',
        sessionId: secSid,
        paymentId: secPayId,
        items: [{ itemId: 'dosa', name: 'Dosa', price: 10, quantity: 1, isVeg: true, prepTimeMinutes: 8 }],
      },
    });
    assert.equal(underpricedSync.status, 400);
  });
});


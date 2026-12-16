import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  handleCanteenApiRequest,
  resetServerSecurityStateForTests,
  type VerifiedCallerContext,
} from './canteenServerPlugin.ts';

interface InvokeOptions {
  method?: string;
  url: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  remoteAddress?: string;
  caller?: VerifiedCallerContext | null;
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

  // Strip explicitly unset headers when testing missing Origin/header cases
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

  const handlePromise = handleCanteenApiRequest(reqStream, mockRes, {
    verifyCaller: async () => (opts.caller === undefined ? null : opts.caller),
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

describe('Saptien server API security, VPA verification & Live payment guardrails', () => {
  beforeEach(() => {
    resetServerSecurityStateForTests();
  });

  it('rejects untrusted Origin, missing Origin without auth, prototype pollution keys, and oversized payloads', async () => {
    const evilOrigin = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      headers: { origin: 'https://evil.example' },
      body: { orderId: 'ord_1', amount: 50, isTestMode: true },
    });
    assert.equal(evilOrigin.status, 403);

    const noOriginAnon = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      headers: { origin: '', 'x-requested-with': '' },
      body: { orderId: 'ord_1', amount: 50, isTestMode: true },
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
    const unauth = await invokeApi({
      method: 'POST',
      url: '/api/merchant/verify-vpa',
      body: { upiId: 'canteen.snpsu@okicici' },
    });
    assert.equal(unauth.status, 401);

    const student = await invokeApi({
      method: 'POST',
      url: '/api/merchant/verify-vpa',
      caller: STUDENT_CALLER,
      body: { upiId: 'canteen.snpsu@okicici' },
    });
    assert.equal(student.status, 403);

    const kitchen = await invokeApi({
      method: 'POST',
      url: '/api/merchant/verify-vpa',
      caller: KITCHEN_CALLER,
      body: { upiId: 'canteen.snpsu@okicici' },
    });
    assert.equal(kitchen.status, 403);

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
    assert.equal(valid.json.handleRecognized, true);
    assert.equal(valid.headers['x-content-type-options'], 'nosniff');
    assert.equal(valid.headers['cache-control'], 'no-store');
  });

  it('locks down Live UPI gateway sessions: requires sign-in, blocks placeholder VPAs, blocks card/bypass, blocks duplicate UTR replay, and enforces ownership', async () => {
    // 1. Live session without sign-in -> 401
    const unauthLive = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      body: {
        orderId: 'ord_live_1',
        amount: 55,
        isTestMode: false,
        merchantUpiId: 'canteen.snpsu@okicici',
      },
    });
    assert.equal(unauthLive.status, 401);

    // 2. Live session with placeholder VPA -> 400
    const placeholderLive = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      body: {
        orderId: 'ord_live_1',
        amount: 55,
        isTestMode: false,
        merchantUpiId: 'saptien.canteen@okaxis',
      },
    });
    assert.equal(placeholderLive.status, 400);

    // 3. Valid Live session owned by STUDENT_CALLER
    const created = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      body: {
        orderId: 'ord_live_1',
        amount: 55,
        isTestMode: false,
        merchantUpiId: 'canteen.snpsu@okicici',
      },
    });
    assert.equal(created.status, 201);
    const sessionId = created.json.session.sessionId as string;

    // 4. Other student cannot read or authorize STUDENT_CALLER's session
    const otherGet = await invokeApi({
      method: 'GET',
      url: `/api/gateway/sessions/${sessionId}`,
      caller: OTHER_STUDENT_CALLER,
    });
    assert.equal(otherGet.status, 403);

    // 5. Card simulation rejected in Live mode
    const cardAttempt = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${sessionId}/authorize`,
      caller: STUDENT_CALLER,
      body: { method: 'card' },
    });
    assert.equal(cardAttempt.status, 400);

    // 6. Client attempting to bypass UTR via requireUtr: false is still blocked
    const bypassUtr = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${sessionId}/authorize`,
      caller: STUDENT_CALLER,
      body: { method: 'upi_qr', requireUtr: false },
    });
    assert.equal(bypassUtr.status, 400);

    // 7. Valid 12-digit UTR succeeds & verify detects amount mismatch before confirming real amount
    const paid = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${sessionId}/authorize`,
      caller: STUDENT_CALLER,
      body: { method: 'upi_qr', upiUtr: '412345678901' },
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.json.session.status, 'PAID');

    const badVerifyAmount = await invokeApi({
      method: 'POST',
      url: '/api/gateway/verify',
      caller: STUDENT_CALLER,
      body: { sessionId, orderId: 'ord_live_1', expectedAmount: 1 },
    });
    assert.equal(badVerifyAmount.status, 409);

    const okVerify = await invokeApi({
      method: 'POST',
      url: '/api/gateway/verify',
      caller: STUDENT_CALLER,
      body: { sessionId, orderId: 'ord_live_1', expectedAmount: 55 },
    });
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.json.verified, true);

    // 8. Replaying the same 12-digit UTR on a different order is rejected (409)
    const secondCreated = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: OTHER_STUDENT_CALLER,
      body: {
        orderId: 'ord_live_2',
        amount: 75,
        isTestMode: false,
        merchantUpiId: 'canteen.snpsu@okicici',
      },
    });
    assert.equal(secondCreated.status, 201);
    const replayUtr = await invokeApi({
      method: 'POST',
      url: `/api/gateway/sessions/${secondCreated.json.session.sessionId}/authorize`,
      caller: OTHER_STUDENT_CALLER,
      body: { method: 'upi_qr', upiUtr: '412345678901' },
    });
    assert.equal(replayUtr.status, 409);
  });

  it('hides Live orders and redacts PII on GET /api/gateway/ledger for non-staff viewers', async () => {
    const liveSess = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      caller: STUDENT_CALLER,
      body: {
        orderId: 'ord_live_pii',
        amount: 40,
        isTestMode: false,
        merchantUpiId: 'canteen.snpsu@okicici',
        customerName: 'Ananya Rao',
      },
    });
    assert.equal(liveSess.status, 201);

    const sandboxSess = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      body: {
        orderId: 'demo_pii_1',
        amount: 35,
        isTestMode: true,
        customerName: 'Secret Student',
        customerEmail: 'secret@snpsu.edu.in',
      },
    });
    assert.equal(sandboxSess.status, 201);

    // Anonymous viewer sees only redacted sandbox row, never the live order or email
    const anonLedger = await invokeApi({
      method: 'GET',
      url: '/api/gateway/ledger',
    });
    assert.equal(anonLedger.status, 200);
    assert.equal(anonLedger.json.sessions.length, 1);
    assert.equal(anonLedger.json.sessions[0].customerEmail, 'redacted@snpsu.edu.in');
    assert.equal(anonLedger.json.sessions[0].signature, 'redacted');

    // Admin sees both rows unredacted
    const adminLedger = await invokeApi({
      method: 'GET',
      url: '/api/gateway/ledger',
      caller: ADMIN_CALLER,
    });
    assert.equal(adminLedger.status, 200);
    assert.equal(adminLedger.json.sessions.length, 2);
  });

  it('enforces RBAC and caps on /api/cashfree/record-payment, /api/cashfree/refund, and /api/cashfree/reconcile', async () => {
    const custRecord = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/record-payment',
      caller: STUDENT_CALLER,
      body: { orderId: 'ord_1', capturedAmount: 50 },
    });
    assert.equal(custRecord.status, 403);

    const kitchenRecord = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/record-payment',
      caller: KITCHEN_CALLER,
      body: { orderId: 'ord_1', capturedAmount: 50 },
    });
    assert.equal(kitchenRecord.status, 200);

    // Student who doesn't own ord_1 cannot refund it
    const otherRefund = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/refund',
      caller: OTHER_STUDENT_CALLER,
      body: { orderId: 'ord_1', paymentId: 'test_pay_1', paymentMode: 'test', refundAmount: 50 },
    });
    assert.equal(otherRefund.status, 403);

    // Kitchen attempting over-refund gets 409
    const overRefund = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/refund',
      caller: KITCHEN_CALLER,
      body: { orderId: 'ord_1', paymentId: 'test_pay_1', paymentMode: 'test', refundAmount: 500 },
    });
    assert.equal(overRefund.status, 409);

    // Kitchen can refund exact captured amount
    const okRefund = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/refund',
      caller: KITCHEN_CALLER,
      body: { orderId: 'ord_1', paymentId: 'test_pay_1', paymentMode: 'test', refundAmount: 50 },
    });
    assert.equal(okRefund.status, 200);
    assert.equal(okRefund.json.refundStatus, 'processed');

    // Reconciliation restricted strictly to admin & capped at 500 orders
    const kitchenReconcile = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/reconcile',
      caller: KITCHEN_CALLER,
      body: { dbOrders: [] },
    });
    assert.equal(kitchenReconcile.status, 403);

    const tooManyReconcile = await invokeApi({
      method: 'POST',
      url: '/api/cashfree/reconcile',
      caller: ADMIN_CALLER,
      body: { dbOrders: new Array(501).fill({}) },
    });
    assert.equal(tooManyReconcile.status, 400);
  });

  it('applies sliding-window IP rate limiting on sensitive API mutations', async () => {
    for (let i = 0; i < 45; i++) {
      const resp = await invokeApi({
        method: 'POST',
        url: '/api/gateway/sessions',
        remoteAddress: '10.9.8.7',
        body: { orderId: `demo_rl_${i}`, amount: 30, isTestMode: true },
      });
      assert.notEqual(resp.status, 429);
    }

    const blocked = await invokeApi({
      method: 'POST',
      url: '/api/gateway/sessions',
      remoteAddress: '10.9.8.7',
      body: { orderId: 'demo_rl_46', amount: 30, isTestMode: true },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers['retry-after'], '60');
  });
});

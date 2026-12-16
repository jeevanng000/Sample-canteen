import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiDeepLink,
  canTransitionSaptienPayStatus,
  formatCardNumberInput,
  formatExpiryInput,
  passesLuhnCheck,
  summarizeGatewayLedger,
  validateCardDetails,
  validateUpiId,
  type SaptienPaySessionPublic,
} from './saptienPayLogic';

test('UPI deep link encodes merchant VPA, exact INR amount, and order reference', () => {
  const uri = buildUpiDeepLink({ orderId: 'ord_12345', amount: 112 });
  assert.ok(uri.startsWith('upi://pay?'));
  assert.ok(uri.includes('pa=saptien.canteen%40okaxis'));
  assert.ok(uri.includes('am=112.00'));
  assert.ok(uri.includes('tr=ord_12345'));
  assert.ok(uri.includes('cu=INR'));
});

test('validateUpiId accepts standard VPA handles and rejects malformed strings', () => {
  assert.equal(validateUpiId('Ananya.R@okicici').valid, true);
  assert.equal(validateUpiId('Ananya.R@okicici').normalized, 'ananya.r@okicici');
  assert.equal(validateUpiId('not-a-upi-id').valid, false);
  assert.equal(validateUpiId('').valid, false);
});

test('passesLuhnCheck and validateCardDetails validate real test cards and reject expired/invalid cards', () => {
  assert.equal(passesLuhnCheck('4111111111111111'), true);
  assert.equal(passesLuhnCheck('4111111111111112'), false);

  const ok = validateCardDetails({
    cardNumber: '4111 1111 1111 1111',
    expiry: '12/29',
    cvv: '734',
    holderName: 'Ananya Krishnan',
    now: new Date(2026, 11, 16),
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.brand, 'Visa');
  assert.equal(ok.last4, '1111');

  const expired = validateCardDetails({
    cardNumber: '4111 1111 1111 1111',
    expiry: '01/25',
    cvv: '734',
    holderName: 'Ananya Krishnan',
    now: new Date(2026, 11, 16),
  });
  assert.equal(expired.valid, false);
});

test('card input formatters group digits cleanly', () => {
  assert.equal(formatCardNumberInput('4111111111111111'), '4111 1111 1111 1111');
  assert.equal(formatExpiryInput('1228'), '12/28');
});

test('SaptienPay session state machine enforces legal transitions', () => {
  assert.equal(canTransitionSaptienPayStatus('PENDING', 'PAID'), true);
  assert.equal(canTransitionSaptienPayStatus('PENDING', 'FAILED'), true);
  assert.equal(canTransitionSaptienPayStatus('PENDING', 'CANCELLED'), true);
  assert.equal(canTransitionSaptienPayStatus('FAILED', 'PAID'), true);
  assert.equal(canTransitionSaptienPayStatus('PAID', 'REFUNDED'), true);
  assert.equal(canTransitionSaptienPayStatus('CANCELLED', 'PAID'), false);
  assert.equal(canTransitionSaptienPayStatus('REFUNDED', 'PAID'), false);
});

test('summarizeGatewayLedger computes captured, refunded, pending, and failed totals', () => {
  const base: Omit<SaptienPaySessionPublic, 'sessionId' | 'status' | 'amount'> = {
    gatewayOrderId: 'sp_ord_1',
    orderId: 'ord_1',
    merchantName: 'Canteen',
    merchantUpiId: 'saptien.canteen@okaxis',
    currency: 'INR',
    customerName: 'Student',
    customerEmail: 's@snpsu.edu.in',
    signature: 'sig',
    createdAtIso: '2026-12-16T00:00:00Z',
    updatedAtIso: '2026-12-16T00:00:00Z',
    expiresAtMs: 9999999999999,
  };
  const summary = summarizeGatewayLedger([
    { ...base, sessionId: 's1', status: 'PAID', amount: 80 },
    { ...base, sessionId: 's2', status: 'REFUNDED', amount: 40 },
    { ...base, sessionId: 's3', status: 'PENDING', amount: 55 },
    { ...base, sessionId: 's4', status: 'FAILED', amount: 30 },
  ]);
  assert.equal(summary.totalSessions, 4);
  assert.equal(summary.capturedVolume, 80);
  assert.equal(summary.capturedCount, 1);
  assert.equal(summary.refundedVolume, 40);
  assert.equal(summary.refundedCount, 1);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.failedOrCancelledCount, 1);
});

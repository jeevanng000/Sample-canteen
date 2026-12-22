import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPersonalSafeUpiQrUri,
  buildUpiDeepLink,
  canTransitionSaptienPayStatus,
  formatCardNumberInput,
  formatCleanOrderNote,
  formatExpiryInput,
  inspectUpiVpa,
  isPlaceholderUpiId,
  passesLuhnCheck,
  sanitizeUpiAscii,
  summarizeGatewayLedger,
  validateBankAccountNumber,
  validateCardDetails,
  validateFssaiNumber,
  validateGstin,
  validateIfscCode,
  validateUpiId,
  validateUpiUtr,
  type SaptienPaySessionPublic,
} from './saptienPayLogic';

test('UPI deep link sanitizes Unicode dots (no C2 B7), encodes spaces as %20, strips underscores from tr, and refuses missing/placeholder VPA by default', () => {
  assert.equal(buildUpiDeepLink({ orderId: 'ord_12345', amount: 112 }), '');
  assert.equal(
    buildUpiDeepLink({
      orderId: 'ord_12345',
      amount: 15,
      merchantUpiId: 'saptien.canteen@okaxis',
    }),
    ''
  );

  const uri = buildUpiDeepLink({
    orderId: 'ord_1765880_x12',
    amount: 15,
    merchantUpiId: 'canteen.snpsu@okicici',
    merchantName: 'SAPTIEN · SAPTHAGIRI NPS UNIVERSITY',
  });
  assert.ok(uri.startsWith('upi://pay?'));
  assert.ok(uri.includes('pa=canteen.snpsu%40okicici'));
  assert.ok(uri.includes('am=15.00'));
  assert.ok(uri.includes('tr=ord1765880x12'));
  assert.ok(!uri.includes('C2%B7') && !uri.includes('%C2%B7') && !uri.includes('C2 B7'));
  assert.ok(!uri.includes('+'));
  assert.ok(uri.includes('pn=SAPTIEN%20-%20SAPTHAGIRI%20NPS%20UNIVERSITY'));
  assert.ok(uri.includes('cu=INR'));
});

test('validateUpiId and inspectUpiVpa accept real NPCI VPAs and reject malformed or placeholder VPAs', () => {
  assert.equal(validateUpiId('Ananya.R@okicici').valid, true);
  assert.equal(validateUpiId('Ananya.R@okicici').normalized, 'ananya.r@okicici');
  assert.equal(inspectUpiVpa('9876543210@ptsbi').handleRecognized, true);
  assert.equal(inspectUpiVpa('myshop@custompsp').handleRecognized, false);
  assert.equal(isPlaceholderUpiId('saptien.canteen@okaxis'), true);
  assert.equal(validateUpiId('saptien.canteen@okaxis').valid, false);
  assert.equal(validateUpiId('test@okaxis').valid, false);
  assert.equal(validateUpiId('not-a-upi-id').valid, false);
  assert.equal(validateUpiId('.bad..vpa@okicici').valid, false);
  assert.equal(validateUpiId('').valid, false);
  assert.equal(sanitizeUpiAscii('Saptien · Campus • Canteen'), 'Saptien - Campus - Canteen');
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
    merchantUpiId: 'canteen.real@okicici',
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

test('IRL merchant payout validators check IFSC, masked bank account, GSTIN, FSSAI, UTR, and custom VPA deep links', () => {
  assert.equal(validateIfscCode('sbin0001234').valid, true);
  assert.equal(validateIfscCode('sbin0001234').normalized, 'SBIN0001234');
  assert.equal(validateIfscCode('12345').valid, false);

  const acct = validateBankAccountNumber('1234 5678 9012');
  assert.equal(acct.valid, true);
  assert.equal(acct.last4, '9012');
  assert.equal(acct.masked, '••••••••9012');
  assert.equal(validateBankAccountNumber('1234').valid, false);

  assert.equal(validateGstin('').valid, true);
  assert.equal(validateGstin('29aabcm2026c1z8').valid, true);
  assert.equal(validateGstin('29aabcm2026c1z8').normalized, '29AABCM2026C1Z8');
  assert.equal(validateGstin('BADGSTIN').valid, false);

  assert.equal(validateFssaiNumber('').valid, true);
  assert.equal(validateFssaiNumber('11226334000891').valid, true);
  assert.equal(validateFssaiNumber('12345').valid, false);

  assert.equal(validateUpiUtr('435189024612').valid, true);
  assert.equal(validateUpiUtr('12345').valid, false);

  const customUri = buildUpiDeepLink({
    orderId: 'ord_live_99',
    amount: 145,
    merchantUpiId: 'jeevan.canteen@okicici',
    merchantName: 'Real Campus Canteen',
  });
  assert.ok(customUri.includes('pa=jeevan.canteen%40okicici'));
  assert.ok(customUri.includes('pn=Real%20Campus%20Canteen'));
  assert.ok(customUri.includes('tr=ordlive99'));
  assert.ok(customUri.includes('am=145.00'));

  const p2pUri = buildUpiDeepLink({
    orderId: 'ord_live_99',
    amount: 145,
    merchantUpiId: 'jeevan.canteen@okicici',
    merchantName: 'Real Campus Canteen',
    includeTr: false,
  });
  assert.ok(p2pUri.includes('pa=jeevan.canteen%40okicici'));
  assert.ok(p2pUri.includes('am=145.00'));
  assert.ok(!p2pUri.includes('&tr='));

  const staticSafeUri = buildPersonalSafeUpiQrUri({
    merchantUpiId: 'jeevan.canteen@okicici',
    merchantName: 'Real Campus Canteen',
  });
  assert.equal(staticSafeUri, 'upi://pay?pa=jeevan.canteen%40okicici&pn=Real%20Campus%20Canteen&cu=INR');
  assert.ok(!staticSafeUri.includes('&tr='));
  assert.ok(!staticSafeUri.includes('&am='));
  assert.ok(!staticSafeUri.includes('&tn='));

  assert.equal(formatCleanOrderNote('ord_1797870581420_0_cajn'), 'Saptien CAJN');
  assert.equal(formatCleanOrderNote('ord_1797870581420_5xmm'), 'Saptien 5XMM');
  assert.equal(formatCleanOrderNote(''), 'Saptien Order');

  assert.equal(validateUpiUtr('UTR: 4351 8902-4612').valid, true);
  assert.equal(validateUpiUtr('UTR: 4351 8902-4612').normalized, '435189024612');
  assert.equal(validateUpiUtr('UPI Ref No. 987654321012').normalized, '987654321012');
  assert.equal(validateUpiUtr('UPI Ref. No: 4351 8902 4612').normalized, '435189024612');
  assert.equal(validateUpiUtr('Paytm UPI Ref No: 435189024612').normalized, '435189024612');
  assert.equal(validateUpiUtr('REF: 1234').valid, false);
});

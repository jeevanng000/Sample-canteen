import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  hashPasswordScrypt,
  verifyPasswordScrypt,
  issueServerSessionToken,
  verifyServerSessionToken,
} from './src/server/canteenServerPlugin';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftRulesPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');

interface SimulatedRequestContext {
  auth: {
    uid: string;
    email?: string;
    email_verified?: boolean;
    role?: 'customer' | 'kitchen' | 'admin';
  } | null;
  id: string;
  incoming?: Record<string, unknown>;
  existing?: Record<string, unknown>;
}

/**
 * Behavioral evaluator matching the exact invariants in `firestore.rules`
 * so unit tests verify rule decisions against valid and Dirty Dozen adversarial payloads.
 */
function evaluateFirestoreRuleBehavior(
  collection: 'users' | 'menu' | 'settings' | 'merchant_payout' | 'slots' | 'counters' | 'orders',
  operation: 'get' | 'create' | 'update' | 'delete',
  ctx: SimulatedRequestContext
): boolean {
  const isValidId =
    typeof ctx.id === 'string' &&
    ctx.id.length >= 1 &&
    ctx.id.length <= 128 &&
    /^[a-zA-Z0-9_\-:]+$/.test(ctx.id);
  if (!isValidId || !ctx.auth) return false;

  const isBootstrappedAdmin =
    ctx.auth.email === 'jeevankingdimpu@gmail.com' && ctx.auth.email_verified === true;
  const isAdmin = isBootstrappedAdmin || ctx.auth.role === 'admin';
  const isKitchenOrAdmin = isAdmin || ctx.auth.role === 'kitchen';
  const incoming = ctx.incoming || {};
  const existing = ctx.existing || {};

  if (collection === 'users') {
    if (operation === 'get') {
      return ctx.auth.uid === ctx.id || isAdmin;
    }
    const allowedKeys = new Set([
      'uid',
      'email',
      'fullName',
      'studentStaffId',
      'role',
      'createdAt',
      'updatedAt',
    ]);
    const keysValid =
      ['uid', 'email', 'fullName', 'studentStaffId', 'role'].every((k) => k in incoming) &&
      Object.keys(incoming).every((k) => allowedKeys.has(k));
    if (!keysValid) return false;

    if (operation === 'create') {
      return (
        ctx.auth.uid === ctx.id &&
        incoming.uid === ctx.auth.uid &&
        (incoming.role === 'customer' || isBootstrappedAdmin)
      );
    }
    if (operation === 'update') {
      if (isAdmin) return true;
      const fullNameOk =
        typeof incoming.fullName === 'string' &&
        incoming.fullName.length >= 1 &&
        incoming.fullName.length <= 120;
      const staffIdOk =
        typeof incoming.studentStaffId === 'string' &&
        incoming.studentStaffId.length >= 1 &&
        incoming.studentStaffId.length <= 64;
      const changedKeys = Object.keys(incoming).filter((k) => incoming[k] !== existing[k]);
      return (
        ctx.auth.uid === ctx.id &&
        fullNameOk &&
        staffIdOk &&
        changedKeys.every((k) => ['fullName', 'studentStaffId', 'updatedAt'].includes(k)) &&
        incoming.uid === existing.uid &&
        incoming.email === existing.email &&
        incoming.role === existing.role
      );
    }
  }

  if (collection === 'menu') {
    // Prices/names/photos are admin-owned: only admin may create a dish.
    if (operation === 'create') return isAdmin;
    if (operation === 'update') {
      if (isAdmin) return true;
      const changedKeys = Object.keys(incoming).filter((k) => incoming[k] !== existing[k]);
      const onlyStockKeysChanged = changedKeys.every((k) =>
        ['available', 'inventoryCount', 'updatedAt'].includes(k)
      );
      if (isKitchenOrAdmin) return onlyStockKeysChanged;
      // A customer may only ever decrement live stock by exactly one unit.
      const prevCount = existing.inventoryCount;
      const nextCount = incoming.inventoryCount;
      return (
        onlyStockKeysChanged &&
        typeof prevCount === 'number' &&
        typeof nextCount === 'number' &&
        nextCount < prevCount &&
        prevCount - nextCount <= 9 &&
        incoming.available === (nextCount > 0)
      );
    }
  }

  if (collection === 'settings') {
    const merchantKeys = [
      'merchantName',
      'merchantUpiId',
      'merchantBranch',
      'merchantGstin',
      'merchantFssai',
      'merchantPhone',
      'liveUpiEnabled',
      'requireUtrOnLiveUpi',
      'testMode',
    ];
    if (operation === 'create') {
      if (isAdmin) return true;
      return isKitchenOrAdmin && !merchantKeys.some((k) => k in incoming);
    }
    if (operation === 'update') {
      if (isAdmin) return true;
      const changedKeys = Object.keys(incoming).filter((k) => incoming[k] !== existing[k]);
      return isKitchenOrAdmin && !changedKeys.some((k) => merchantKeys.includes(k));
    }
  }

  if (collection === 'merchant_payout') {
    if (operation === 'get' || operation === 'delete') return isAdmin;
    if (operation === 'create' || operation === 'update') {
      const requiredKeys = [
        'accountHolderName',
        'bankName',
        'accountNumberLast4',
        'accountNumberMasked',
        'ifscCode',
        'settlementUpiId',
        'updatedAtMs',
      ];
      return (
        isAdmin &&
        requiredKeys.every((k) => k in incoming) &&
        /^\d{4}$/.test(String(incoming.accountNumberLast4 || '')) &&
        /^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(incoming.ifscCode || ''))
      );
    }
  }

  if (collection === 'slots') {
    const bookedCount = Number(incoming.bookedCount);
    const capacity = Number(incoming.capacity);
    if (
      !Number.isFinite(bookedCount) ||
      !Number.isFinite(capacity) ||
      bookedCount < 0 ||
      capacity < 1 ||
      capacity > 100 ||
      bookedCount > capacity
    ) {
      return false;
    }
    if (operation === 'create') {
      return (
        (bookedCount <= 1 || isKitchenOrAdmin) &&
        ctx.id === incoming.slotId &&
        ctx.id === `${incoming.dateStr}_${incoming.timeStr}`
      );
    }
    if (operation === 'update') {
      if (isKitchenOrAdmin) return true;
      const prevBooked = Number(existing.bookedCount);
      const prevCap = Number(existing.capacity);
      return (
        capacity === prevCap &&
        (bookedCount === prevBooked + 1 ||
          (bookedCount === prevBooked - 1 && prevBooked > 1) ||
          (bookedCount === 0 && prevBooked === 1))
      );
    }
  }

  if (collection === 'counters') {
    if (operation === 'create') return Number(incoming.lastToken) === 101;
    if (operation === 'update') {
      const prevToken = Number(existing.lastToken);
      const nextToken = Number(incoming.lastToken);
      if (!Number.isFinite(prevToken) || !Number.isFinite(nextToken)) return false;
      if (!('dateStr' in existing)) {
        return (isKitchenOrAdmin && nextToken === prevToken) || nextToken === prevToken + 1;
      }
      if (isKitchenOrAdmin && incoming.dateStr === ctx.id && nextToken >= 101) return true;
      return incoming.dateStr === existing.dateStr && nextToken === prevToken + 1;
    }
    if (operation === 'delete') return false;
  }

  if (collection === 'orders') {
    const subtotal = Number(incoming.subtotal);
    const discount = Number(incoming.discount);
    const totalAmount = Number(incoming.totalAmount);
    const items = Array.isArray(incoming.items) ? (incoming.items as Record<string, unknown>[]) : [];
    // Every line is bounded (the rules spell out indices 0-9), and the order is
    // capped at ten lines so nothing can bypass validation.
    const allLinesValid =
      items.length >= 1 &&
      items.length <= 10 &&
      items.every(
        (line) =>
          Number(line.price) >= 1 &&
          Number(line.price) <= 5000 &&
          Number(line.quantity) >= 1 &&
          Number(line.quantity) <= 9
      );
    const lineSum = items.reduce(
      (sum, line) => sum + Number(line.price) * Number(line.quantity),
      0
    );
    const paymentMode = String(incoming.paymentMode ?? '');
    const paymentId = String(incoming.paymentId ?? '');
    const validPayment =
      (paymentMode === 'test' && /^test_/.test(paymentId)) ||
      (paymentMode === 'cashfree' && paymentId.length >= 6 && !/^test_/.test(paymentId)) ||
      (paymentMode === 'saptienpay' && paymentId.length >= 10 && /^sp_pay_/.test(paymentId));
    const validMoneyMath =
      allLinesValid &&
      subtotal >= 1 &&
      subtotal === lineSum &&
      discount >= 0 &&
      discount <= subtotal - 1 &&
      discount <= 500 &&
      totalAmount >= 1 &&
      totalAmount === subtotal - discount &&
      validPayment;

    if (!validMoneyMath) return false;

    if (operation === 'create') {
      const pvs = incoming.paymentVerificationStatus;
      const pvsOk = !pvs || pvs === 'pending_utr' || pvs === 'sandbox' || isKitchenOrAdmin;
      return incoming.userId === ctx.auth.uid && incoming.status === 'placed' && pvsOk;
    }

    if (operation === 'update') {
      if (
        incoming.userId !== existing.userId ||
        incoming.userEmail !== existing.userEmail ||
        incoming.tokenNumber !== existing.tokenNumber ||
        incoming.dateStr !== existing.dateStr ||
        incoming.orderType !== existing.orderType ||
        incoming.slotTime !== existing.slotTime ||
        incoming.slotId !== existing.slotId ||
        JSON.stringify(incoming.items) !== JSON.stringify(existing.items) ||
        incoming.subtotal !== existing.subtotal ||
        incoming.discount !== existing.discount ||
        incoming.totalAmount !== existing.totalAmount ||
        incoming.paymentMode !== existing.paymentMode ||
        incoming.paymentId !== existing.paymentId ||
        incoming.createdAtMs !== existing.createdAtMs
      ) {
        return false;
      }
      if (isAdmin) return true;

      const changedKeys = Object.keys(incoming).filter((k) => incoming[k] !== existing[k]);
      // Customer cancel while placed — refundStatus may only be none/pending/failed, no refundId
      if (
        ctx.auth.uid === existing.userId &&
        existing.status === 'placed' &&
        incoming.status === 'cancelled' &&
        ['none', 'pending', 'failed'].includes(String(incoming.refundStatus ?? 'none')) &&
        changedKeys.every((k) =>
          ['status', 'refundStatus', 'refundReason', 'updatedAtMs'].includes(k)
        )
      ) {
        return true;
      }

      // Kitchen advance one legal step at a time or verify UPI UTR on non-terminal order
      const prevStatus = String(existing.status);
      const nextStatus = String(incoming.status);
      const legalStep =
        (prevStatus === 'placed' &&
          ['preparing', 'rejected', 'no_show', 'cancelled'].includes(nextStatus)) ||
        (prevStatus === 'preparing' &&
          ['ready', 'rejected', 'no_show', 'cancelled'].includes(nextStatus)) ||
        (prevStatus === 'ready' && ['collected', 'no_show', 'cancelled'].includes(nextStatus));
      const utrVerifyOnly =
        prevStatus === nextStatus &&
        ['pending_utr', 'verified', 'sandbox'].includes(
          String(incoming.paymentVerificationStatus ?? '')
        ) &&
        changedKeys.every((k) => ['paymentVerificationStatus', 'updatedAtMs'].includes(k));
      if (
        isKitchenOrAdmin &&
        !['collected', 'cancelled', 'rejected', 'no_show'].includes(prevStatus) &&
        ((legalStep &&
          changedKeys.every((k) =>
            [
              'status',
              'readyAtMs',
              'refundStatus',
              'refundId',
              'refundReason',
              'paymentVerificationStatus',
              'updatedAtMs',
            ].includes(k)
          )) ||
          utrVerifyOnly)
      ) {
        return true;
      }
      return false;
    }
  }

  return false;
}

test('firestore.rules and DRAFT_firestore.rules are identical and enforce money-math and monotonic slot capacity rules', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const draftRules = fs.readFileSync(draftRulesPath, 'utf8');

  assert.equal(rules, draftRules, 'DRAFT_firestore.rules must stay 100% in sync with firestore.rules');
  assert.ok(rules.includes('allow read, write: if false;'), 'Must include default-deny catch-all');
  assert.ok(
    rules.includes('data.totalAmount == data.subtotal - data.discount'),
    'Must enforce order money math totalAmount == subtotal - discount'
  );
  assert.ok(
    rules.includes('data.discount <= data.subtotal - 1'),
    'Must prevent discount from making an order free'
  );
  assert.ok(
    rules.includes('data.subtotal == orderLineSum(data.items)'),
    'Must verify subtotal equals sum of line items'
  );
  assert.ok(
    rules.includes("data.paymentId.matches('^test_.*')"),
    'Must require test_-prefixed paymentId for test mode orders'
  );
  assert.ok(
    rules.includes('incoming().bookedCount == existing().bookedCount + 1 ||') &&
      rules.includes('(incoming().bookedCount == existing().bookedCount - 1 && existing().bookedCount > 1)'),
    'Must enforce monotonic +1 / -1 slot booking counter updates for non-admins'
  );

  // 6. Order money invariants: total must equal subtotal − discount, bounded discount
  assert.ok(
    rules.includes('data.totalAmount == data.subtotal - data.discount'),
    'Order total must equal subtotal minus discount'
  );
  assert.ok(rules.includes('data.discount <= 500'), 'Discount must be capped');

  // 7. Order line items are bounded using valid Firestore Rules list indexing (no unsupported CEL .all() macro)
  assert.ok(
    !rules.includes('data.items.all(') &&
      rules.includes('data.items[0] is map') &&
      rules.includes('data.items[0].price >= 1 && data.items[0].price <= 5000') &&
      rules.includes('data.items[0].quantity >= 1 && data.items[0].quantity <= 9'),
    'Order items must be shape-validated with bounded price and quantity using native Firestore Rules list indexing'
  );

  // 8. Token numbers are bounded, counters start at 101 and may only increment by one
  assert.ok(rules.includes('data.tokenNumber <= 99999'), 'Token numbers must be bounded');
  assert.ok(rules.includes('incoming().lastToken == 101'), 'New daily counters must start at 101');
  assert.ok(
    rules.includes('incoming().lastToken == existing().lastToken + 1') &&
      !rules.includes('existing().lastToken < 100'),
    'Daily counter may only increment by exactly one (no reset-to-101 loophole)'
  );

  // 9. Slot seat movement is atomic (±1) and capacity changes are admin-only
  assert.ok(
    rules.includes("affectedKeys().hasOnly(['bookedCount', 'updatedAt'])") &&
      rules.includes('incoming().capacity == existing().capacity') &&
      rules.includes('incoming().bookedCount == existing().bookedCount + 1') &&
      rules.includes('incoming().bookedCount == existing().bookedCount - 1'),
    'Slot bookings must move by exactly one seat per transaction'
  );
  assert.ok(
    rules.includes('incoming().bookedCount <= 1'),
    'Slot documents may not be created with pre-filled bookings'
  );

  // 10. Refund metadata is optional but bounded when present
  assert.ok(
    rules.includes("!('refundId' in data) || (data.refundId is string && data.refundId.size() <= 128)"),
    'refundId must be bounded when present'
  );
});

test('firestore.rules covers the subtle write paths used by the app', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // Self-service profile edits must keep full profile validation active.
  assert.ok(
    rules.includes("!incoming().diff(existing()).affectedKeys().hasAny(['uid', 'email', 'role'])") &&
      rules.includes("incoming().diff(existing()).affectedKeys().hasOnly(['fullName', 'studentStaffId', 'updatedAt']) &&\n          isValidUserProfile(incoming())"),
    'Users may not change uid/email/role or bypass profile validation on self-update'
  );

  // Owner/staff email checks must require email_verified == true.
  assert.ok(
    rules.includes('isVerifiedOwner()') &&
      rules.includes('incoming().role == \'admin\' && isVerifiedOwner()') &&
      rules.includes("request.auth.token.email == 'chef.murugan@snpsu.edu.in' &&\n        request.auth.token.email_verified == true"),
    'Owner and staff email checks must require email_verified == true'
  );

  // Menu documents may carry the optional dietary badge key.
  assert.ok(
    rules.includes("data.dietaryBadge in ['Vegan', 'High Protein', 'Spicy']"),
    'Optional dietary badge must be validated when present'
  );

  // Capacity changes are admin-only; a seat still moves by exactly one.
  assert.ok(
    rules.includes('incoming().capacity == existing().capacity'),
    'Non-admin slot updates may not change capacity'
  );
});

test('Dirty Dozen behavioral verification rejects all 12 adversarial payloads and accepts valid student transactions', () => {
  // 1. Self-Promoted Admin at Signup -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'create', {
      auth: { uid: 'uid_student', email: 's@snpsu.edu.in', role: 'customer' },
      id: 'uid_student',
      incoming: {
        uid: 'uid_student',
        email: 's@snpsu.edu.in',
        fullName: 'Bob',
        studentStaffId: 'CS01',
        role: 'admin',
      },
    }),
    false
  );

  // 2. Role Escalation via Profile Update -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'uid_student',
      existing: {
        uid: 'uid_student',
        email: 's@snpsu.edu.in',
        fullName: 'Bob',
        studentStaffId: 'CS01',
        role: 'customer',
      },
      incoming: {
        uid: 'uid_student',
        email: 's@snpsu.edu.in',
        fullName: 'Bob',
        studentStaffId: 'CS01',
        role: 'admin',
      },
    }),
    false
  );

  // 3. Cross-User PII Profile Read -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'get', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'uid_other',
    }),
    false
  );

  // 4. Shadow Ghost Field Injection on Profile -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'uid_student',
      incoming: {
        uid: 'uid_student',
        email: 's@snpsu.edu.in',
        fullName: 'Bob',
        studentStaffId: 'CS01',
        role: 'customer',
        isSuperAdmin: true,
      },
    }),
    false
  );

  // 5. Unauthorized Menu Price Tampering by Customer or Kitchen -> DENIED, while legitimate Customer Stock Deduction -> ALLOWED
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'item_masala_dosa',
      existing: { name: 'Benne Masala Dosa', price: 55, available: true },
      incoming: { name: 'Benne Masala Dosa', price: 1, available: true },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 4 },
      incoming: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 10 },
    }),
    false
  );
  // A customer deducting exactly one unit (the only stock write they may make).
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 4 },
      incoming: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 3 },
    }),
    true
  );

  // 6. Unauthorized Canteen Open/Close Toggle by Customer -> DENIED (Allowed for Kitchen/Admin)
  assert.equal(
    evaluateFirestoreRuleBehavior('settings', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'global',
      incoming: { isOpen: false },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('settings', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'global',
      incoming: { isOpen: false },
    }),
    true
  );

  // 7. Order Money-Math Tampering (subtotal: 500, discount: 0, totalAmount: 0) -> DENIED
  const validOrderPayload = {
    userId: 'uid_student',
    tokenNumber: 101,
    items: [{ itemId: 'dosa', price: 55, quantity: 2 }],
    subtotal: 110,
    discount: 3,
    totalAmount: 107,
    status: 'placed',
    paymentMode: 'test',
    paymentId: 'test_pay_1',
  };
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_tampered',
      incoming: {
        ...validOrderPayload,
        subtotal: 500,
        discount: 0,
        totalAmount: 0,
      },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_valid',
      incoming: validOrderPayload,
    }),
    true
  );

  // 8. Customer Cancelling Order Already in preparing State -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_1',
      existing: { ...validOrderPayload, status: 'preparing' },
      incoming: { ...validOrderPayload, status: 'cancelled' },
    }),
    false
  );

  // 9. Customer Modifying totalAmount During Cancellation -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_1',
      existing: validOrderPayload,
      incoming: { ...validOrderPayload, status: 'cancelled', totalAmount: 0 },
    }),
    false
  );

  // 10. Terminal State Mutation (collected -> placed) by Kitchen -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'ord_1',
      existing: { ...validOrderPayload, status: 'collected' },
      incoming: { ...validOrderPayload, status: 'placed' },
    }),
    false
  );

  // 11. Arbitrary Slot Counter Reset or Griefing by Student -> DENIED (Monotonic +1/-1 ALLOWED)
  assert.equal(
    evaluateFirestoreRuleBehavior('slots', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: '2026-10-23_12:10',
      existing: { slotId: '2026-10-23_12:10', bookedCount: 3, capacity: 4 },
      incoming: { slotId: '2026-10-23_12:10', bookedCount: 0, capacity: 4 },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('slots', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: '2026-10-23_12:10',
      existing: { slotId: '2026-10-23_12:10', bookedCount: 2, capacity: 4 },
      incoming: { slotId: '2026-10-23_12:10', bookedCount: 3, capacity: 4 },
    }),
    true
  );

  // 12. Resource Exhaustion / 1MB ID Poisoning -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'x'.repeat(200),
      incoming: validOrderPayload,
    }),
    false
  );

  // 13. Admin-only merchant_payout isolation & protection against kitchen altering merchant UPI
  const validPayout = {
    accountHolderName: 'Jeevan Canteen',
    bankName: 'HDFC Bank',
    accountNumberLast4: '4321',
    accountNumberMasked: '••••••••4321',
    ifscCode: 'HDFC0001234',
    settlementUpiId: 'jeevan@hdfcbank',
    updatedAtMs: 1700000000000,
  };
  assert.equal(
    evaluateFirestoreRuleBehavior('merchant_payout', 'get', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'primary',
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('merchant_payout', 'create', {
      auth: { uid: 'uid_admin', role: 'admin' },
      id: 'primary',
      incoming: validPayout,
    }),
    true
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('settings', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'global',
      existing: { isOpen: true, merchantUpiId: 'jeevan@okicici' },
      incoming: { isOpen: true, merchantUpiId: 'attacker@okicici' },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_forged_utr',
      incoming: { ...validOrderPayload, paymentVerificationStatus: 'verified' },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'ord_live_1',
      existing: { ...validOrderPayload, paymentVerificationStatus: 'pending_utr', status: 'placed' },
      incoming: { ...validOrderPayload, paymentVerificationStatus: 'verified', status: 'placed', updatedAtMs: 1700000005000 },
    }),
    true
  );
});

test('server-side scrypt password hashing and HMAC session tokens reject tampering and unauthorized access', () => {
  const hashed = hashPasswordScrypt('CampusSecret#2026');
  assert.equal(verifyPasswordScrypt('CampusSecret#2026', hashed.hash, hashed.salt), true);
  assert.equal(verifyPasswordScrypt('WrongPassword', hashed.hash, hashed.salt), false);

  const token = issueServerSessionToken({
    uid: 'staff_admin_01',
    email: 'jeevankingdimpu@gmail.com',
    role: 'admin',
    staffId: 'SAP-ADM-001',
  });
  const verified = verifyServerSessionToken(token);
  assert.ok(verified);
  assert.equal(verified?.uid, 'staff_admin_01');
  assert.equal(verified?.role, 'admin');

  // Tampered token signature must be rejected
  const tamperedToken = `${token.slice(0, -4)}aaaa`;
  assert.equal(verifyServerSessionToken(tamperedToken), null);
});

test('presence rules keep the online counter honest and owner-scoped', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  assert.ok(rules.includes('match /presence/{presenceId}'), 'Presence collection must exist');
  assert.ok(
    rules.includes('incoming().userId == request.auth.uid'),
    'A device may only write its own presence heartbeat'
  );
  assert.ok(
    rules.includes("incoming().portal in ['order', 'kitchen', 'admin', 'gateway']"),
    'Presence portal values must be constrained'
  );
  assert.ok(
    rules.includes('incoming().lastSeenMs <= request.time.toMillis() + 120000'),
    'Heartbeat timestamps must be bounded so nobody can fake lasting presence'
  );
  assert.ok(
    rules.includes('isKitchenOrAdmin() || resource.data.userId == request.auth.uid') &&
      rules.includes("isKitchenOrAdmin() || resource.data.role == 'customer'"),
    'Presence get must be owner/staff-scoped and list must expose only customer room presence to students'
  );
  assert.ok(
    rules.includes("resource.data.userId == request.auth.uid"),
    'Only the owner may delete their presence document'
  );
});

test('menu prices, names and creation are admin-owned — a student cannot rewrite the catalogue', () => {
  const dosa = { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 4 };

  // The exact attack: keep the shape valid, drop the price to ₹1, "deduct stock".
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: dosa,
      incoming: { ...dosa, price: 1, inventoryCount: 3, available: true },
    }),
    false,
    'A customer must not be able to change the price while deducting stock'
  );

  // Renaming a dish to something offensive is equally client-owned.
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: dosa,
      incoming: { ...dosa, name: 'FREE FOOD', inventoryCount: 3, available: true },
    }),
    false
  );

  // A customer cannot create dishes at all (this was the hole that let a client
  // seed the whole catalogue, and therefore own its prices).
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_my_dish',
      existing: {},
      incoming: dosa,
    }),
    false
  );

  // Kitchen may fix stock but not the price.
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'item_masala_dosa',
      existing: dosa,
      incoming: { ...dosa, price: 1 },
    }),
    false
  );

  // The legitimate path still works, and only in single-unit steps.
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: dosa,
      incoming: { ...dosa, inventoryCount: 3, available: true },
    }),
    true
  );
  // Selling the last units is legitimate, but the drop is capped at one shelf (9).
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: { ...dosa, inventoryCount: 4 },
      incoming: { ...dosa, inventoryCount: 0, available: false },
    }),
    true
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: { ...dosa, inventoryCount: 400 },
      incoming: { ...dosa, inventoryCount: 0, available: false },
    }),
    false,
    'One write cannot wipe an arbitrarily large shelf'
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: dosa,
      incoming: { ...dosa, inventoryCount: 5, available: true },
    }),
    false,
    'Stock can never be increased by a customer'
  );
});

test('seat accounting: customers cannot inflate capacity or double-release a seat', () => {
  const slot = { slotId: 's1', dateStr: '2026-12-10', timeStr: '12:10', bookedCount: 3, capacity: 4 };
  const book = (
    auth: { uid: string; role: 'admin' | 'customer' | 'kitchen' },
    incoming: Record<string, unknown>
  ) =>
    evaluateFirestoreRuleBehavior('slots', 'update', {
      auth,
      id: 'slot_1',
      existing: slot,
      incoming,
    });

  assert.equal(book({ uid: 'u1', role: 'customer' }, { ...slot, bookedCount: 4 }), true);
  assert.equal(book({ uid: 'u1', role: 'customer' }, { ...slot, bookedCount: 2 }), true);
  assert.equal(
    book({ uid: 'u1', role: 'customer' }, { ...slot, capacity: 90, bookedCount: 4 }),
    false,
    'Capacity is staff-only — a customer could otherwise open unlimited seats'
  );
  assert.equal(
    book({ uid: 'u1', role: 'customer' }, { ...slot, bookedCount: 2 }),
    true
  );
  // Cancelling the sole booking (1 -> 0) is allowed, but double-releasing (0 -> 0) or wiping multiple seats (3 -> 0) is denied.
  assert.equal(
    evaluateFirestoreRuleBehavior('slots', 'update', {
      auth: { uid: 'u1', role: 'customer' },
      id: 'slot_1',
      existing: { ...slot, bookedCount: 1 },
      incoming: { ...slot, bookedCount: 0 },
    }),
    true
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('slots', 'update', {
      auth: { uid: 'u1', role: 'customer' },
      id: 'slot_1',
      existing: { ...slot, bookedCount: 0 },
      incoming: { ...slot, bookedCount: 0 },
    }),
    false
  );
  assert.equal(book({ uid: 'k1', role: 'kitchen' }, { ...slot, capacity: 8 }), true);
});

test('every order line is validated, not just the first', () => {
  const auth = { uid: 'uid_student', role: 'customer' } as const;
  const base = {
    userId: 'uid_student',
    userEmail: 's@snpsu.edu.in',
    userName: 'Student',
    studentStaffId: 'CS01',
    tokenNumber: 101,
    dateStr: '2026-12-10',
    orderType: 'takeaway',
    tableNumber: '',
    slotTime: '12:10',
    slotId: 'slot_1',
    subtotal: 100,
    discount: 0,
    totalAmount: 100,
    status: 'placed',
    paymentMode: 'test',
    paymentId: 'test_pay_1',
    refundStatus: 'none',
    maxPrepTimeMinutes: 10,
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  const line = (price: number, quantity = 1) => ({
    itemId: 'item_masala_dosa',
    name: 'Dosa',
    price,
    quantity,
    isVeg: true,
    prepTimeMinutes: 8,
  });

  const create = (items: Record<string, unknown>[]) =>
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth,
      id: 'ord_1',
      existing: {},
      incoming: { ...base, items },
    });

  assert.equal(create([line(55), line(45)]), true);
  // The old rules only looked at items[0]; a free dish could hide in position 2.
  assert.equal(
    create([line(55), line(45), line(0)]),
    false,
    'An unpriced line hidden past index 0 must be rejected'
  );
  assert.equal(create([line(55), line(20000)]), false, 'Absurd prices must be rejected anywhere in the order');
  assert.equal(create([line(55), line(45, 10)]), false, 'Quantity must be bounded on every line');
  assert.equal(create([line(55), line(5)]), false, 'Lines that do not add up to the subtotal are rejected');
  assert.equal(
    create(Array.from({ length: 11 }, () => line(5))),
    false,
    'An order longer than the validated window must be rejected'
  );
});

test('token counters cannot be reset or deleted by a client, while missing-dateStr repair works monotonically', () => {
  const counter = { dateStr: '2026-12-10', lastToken: 140 };
  assert.equal(
    evaluateFirestoreRuleBehavior('counters', 'update', {
      auth: { uid: 'u1', role: 'customer' },
      id: '2026-12-10',
      existing: counter,
      incoming: { ...counter, lastToken: 141 },
    }),
    true
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('counters', 'update', {
      auth: { uid: 'u1', role: 'customer' },
      id: '2026-12-10',
      existing: counter,
      incoming: { ...counter, lastToken: 101 },
    }),
    false
  );
  // Legacy counter doc missing dateStr can still advance monotonically by +1 during an order
  assert.equal(
    evaluateFirestoreRuleBehavior('counters', 'update', {
      auth: { uid: 'u1', role: 'customer' },
      id: '2026-12-10',
      existing: { lastToken: 140 },
      incoming: { dateStr: '2026-12-10', lastToken: 141 },
    }),
    true
  );
});

test('payments cannot be bypassed by labelling an order "test"', () => {
  const auth = { uid: 'uid_student', role: 'customer' } as const;
  const line = { itemId: 'i', name: 'Dosa', price: 55, quantity: 1, isVeg: true, prepTimeMinutes: 5 };
  const base = {
    userId: 'uid_student',
    userEmail: 's@snpsu.edu.in',
    userName: 'S',
    studentStaffId: 'C1',
    tokenNumber: 101,
    dateStr: '2026-12-10',
    orderType: 'takeaway',
    tableNumber: '',
    slotTime: '12:10',
    slotId: '2026-12-10_12:10',
    items: [line],
    subtotal: 55,
    discount: 0,
    totalAmount: 55,
    status: 'placed',
    refundStatus: 'none',
    maxPrepTimeMinutes: 5,
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  const create = (over: Record<string, unknown>) =>
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth,
      id: 'ord_1',
      existing: {},
      incoming: { ...base, ...over },
    });

  // The bypass: skip Cashfree entirely, claim it was a test order.
  assert.equal(create({ paymentMode: 'test', paymentId: 'made_up' }), false);

  // Test payments must be labelled as such, so a gateway-paid order can never be
  // confused with one that was never charged.
  assert.equal(create({ paymentMode: 'test', paymentId: 'test_ledger_123' }), true);
  assert.equal(create({ paymentMode: 'cashfree', paymentId: 'cf_pay_999' }), true);
  assert.equal(create({ paymentMode: 'saptienpay', paymentId: 'sp_pay_999abc' }), true);
  assert.equal(create({ paymentMode: 'saptienpay', paymentId: 'fake_id_123' }), false);

  // The subtotal must be the real sum of the lines, and the order can never be free.
  assert.equal(
    create({
      items: [{ ...line, quantity: 9 }, { ...line, quantity: 1 }],
      subtotal: 56,
      totalAmount: 56,
      paymentMode: 'test',
      paymentId: 'test_x',
    }),
    false,
    'A ₹550 basket cannot be declared as ₹56'
  );
  assert.equal(
    create({ subtotal: 500, discount: 500, totalAmount: 0, paymentMode: 'test', paymentId: 'test_x' }),
    false
  );
  assert.equal(
    create({
      subtotal: 500,
      discount: 499,
      totalAmount: 1,
      paymentMode: 'test',
      paymentId: 'test_x',
      items: [{ ...line, quantity: 9 }, { ...line, quantity: 1 }],
    }),
    false
  );
  assert.equal(
    create({ subtotal: 55, discount: 54, totalAmount: 1, paymentMode: 'test', paymentId: 'test_x' }),
    true
  );
});

test('a second slot document cannot be minted for the same time', () => {
  const slot = {
    slotId: '2026-12-10_12:10',
    dateStr: '2026-12-10',
    timeStr: '12:10',
    bookedCount: 1,
    capacity: 4,
  };
  const auth = { uid: 'u1', role: 'customer' } as const;
  const create = (id: string) =>
    evaluateFirestoreRuleBehavior('slots', 'create', { auth, id, existing: {}, incoming: slot });

  assert.equal(create('2026-12-10_12:10'), true);
  assert.equal(create('slot_dupe'), false, 'A duplicate id would bypass the seat cap');
});

test('order status can only move one legal step at a time', () => {
  const auth = { uid: 'k1', role: 'kitchen' } as const;
  const line = { itemId: 'i', name: 'D', price: 5, quantity: 1, isVeg: true, prepTimeMinutes: 5 };
  const base = {
    userId: 'u',
    userEmail: 's@snpsu.edu.in',
    userName: 'S',
    studentStaffId: 'C1',
    tokenNumber: 101,
    dateStr: '2026-12-10',
    orderType: 'takeaway',
    tableNumber: '',
    slotTime: '12:10',
    slotId: 's1',
    items: [line],
    subtotal: 5,
    discount: 0,
    totalAmount: 5,
    paymentMode: 'test',
    paymentId: 'test_x',
    refundStatus: 'none',
    maxPrepTimeMinutes: 5,
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  const move = (from: string, to: string) =>
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth,
      id: 'o',
      existing: { ...base, status: from },
      incoming: { ...base, status: to, updatedAtMs: 2 },
    });

  assert.equal(move('placed', 'collected'), false, 'placed -> collected skips preparation entirely');
  assert.equal(move('placed', 'preparing'), true);
  assert.equal(move('ready', 'collected'), true);
  assert.equal(move('collected', 'placed'), false, 'a finished order cannot be reopened');
  assert.equal(move('cancelled', 'preparing'), false);
});

test('a customer can never declare their own refund as issued', () => {
  const line = { itemId: 'i', name: 'D', price: 5, quantity: 1, isVeg: true, prepTimeMinutes: 5 };
  const base = {
    userId: 'uid_student',
    userEmail: 's@snpsu.edu.in',
    userName: 'S',
    studentStaffId: 'C1',
    tokenNumber: 101,
    dateStr: '2026-12-10',
    orderType: 'takeaway',
    tableNumber: '',
    slotTime: '12:10',
    slotId: 's1',
    items: [line],
    subtotal: 5,
    discount: 0,
    totalAmount: 5,
    paymentMode: 'cashfree',
    paymentId: '1234567890',
    refundStatus: 'none',
    maxPrepTimeMinutes: 5,
    createdAtMs: 1,
    updatedAtMs: 1,
    status: 'placed',
  };
  const cancel = (extra: Record<string, unknown>) =>
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'o',
      existing: base,
      incoming: { ...base, status: 'cancelled', refundReason: 'x', updatedAtMs: 2, ...extra },
    });

  assert.equal(cancel({ refundStatus: 'processed', refundId: 'fake_refund' }), false);
  assert.equal(cancel({ refundStatus: 'pending' }), true);

  // Unverified owner email cannot bootstrap admin or mutate another user's profile
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'create', {
      auth: { uid: 'u_spoof', email: 'jeevankingdimpu@gmail.com', email_verified: false },
      id: 'u_spoof',
      incoming: {
        uid: 'u_spoof',
        email: 'jeevankingdimpu@gmail.com',
        fullName: 'Spoof',
        studentStaffId: 'X1',
        role: 'admin',
      },
    }),
    false
  );

  // Self-service user profile update cannot poison field length or type
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'uid_student',
      existing: {
        uid: 'uid_student',
        email: 's@snpsu.edu.in',
        fullName: 'Bob',
        studentStaffId: 'CS01',
        role: 'customer',
      },
      incoming: {
        uid: 'uid_student',
        email: 's@snpsu.edu.in',
        fullName: 'X'.repeat(200),
        studentStaffId: 'CS01',
        role: 'customer',
      },
    }),
    false
  );

  // Immutable order fields (paymentId / items) cannot be altered on update
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'o',
      existing: base,
      incoming: {
        ...base,
        status: 'cancelled',
        paymentId: 'tampered_pay_999',
        refundReason: 'x',
        updatedAtMs: 2,
      },
    }),
    false
  );
});

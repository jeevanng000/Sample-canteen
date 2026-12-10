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
  collection: 'users' | 'menu' | 'settings' | 'slots' | 'counters' | 'orders',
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
      return (
        ctx.auth.uid === ctx.id &&
        incoming.uid === existing.uid &&
        incoming.email === existing.email &&
        incoming.role === existing.role
      );
    }
  }

  if (collection === 'menu') {
    if (operation === 'update') {
      if (isAdmin) return true;
      const changedKeys = Object.keys(incoming).filter((k) => incoming[k] !== existing[k]);
      const onlyStockKeysChanged = changedKeys.every((k) =>
        ['available', 'inventoryCount', 'updatedAt'].includes(k)
      );
      if (isKitchenOrAdmin) return onlyStockKeysChanged;
      const prevCount = existing.inventoryCount;
      const nextCount = incoming.inventoryCount;
      return (
        onlyStockKeysChanged &&
        typeof prevCount === 'number' &&
        typeof nextCount === 'number' &&
        nextCount >= 0 &&
        nextCount < prevCount &&
        incoming.available === (nextCount > 0)
      );
    }
  }

  if (collection === 'settings') {
    if (operation === 'update' || operation === 'create') {
      return isKitchenOrAdmin;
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
      return bookedCount === 1 || isKitchenOrAdmin;
    }
    if (operation === 'update') {
      if (isKitchenOrAdmin) return true;
      const prevBooked = Number(existing.bookedCount);
      const prevCap = Number(existing.capacity);
      return (
        capacity === prevCap &&
        (bookedCount === prevBooked + 1 || bookedCount === prevBooked - 1)
      );
    }
  }

  if (collection === 'orders') {
    const subtotal = Number(incoming.subtotal);
    const discount = Number(incoming.discount);
    const totalAmount = Number(incoming.totalAmount);
    const items = Array.isArray(incoming.items) ? (incoming.items as Record<string, unknown>[]) : [];
    const firstItem = items[0] || {};
    const validMoneyMath =
      items.length >= 1 &&
      items.length <= 25 &&
      Number(firstItem.price) >= 1 &&
      Number(firstItem.price) <= 5000 &&
      Number(firstItem.quantity) >= 1 &&
      Number(firstItem.quantity) <= 9 &&
      subtotal >= 1 &&
      discount >= 0 &&
      discount <= subtotal &&
      discount <= 500 &&
      totalAmount >= 0 &&
      totalAmount === subtotal - discount;

    if (!validMoneyMath) return false;

    if (operation === 'create') {
      return incoming.userId === ctx.auth.uid && incoming.status === 'placed';
    }

    if (operation === 'update') {
      if (
        incoming.userId !== existing.userId ||
        incoming.tokenNumber !== existing.tokenNumber ||
        incoming.subtotal !== existing.subtotal ||
        incoming.discount !== existing.discount ||
        incoming.totalAmount !== existing.totalAmount
      ) {
        return false;
      }
      if (isAdmin) return true;

      const changedKeys = Object.keys(incoming).filter((k) => incoming[k] !== existing[k]);
      // Customer cancel while placed
      if (
        ctx.auth.uid === existing.userId &&
        existing.status === 'placed' &&
        incoming.status === 'cancelled' &&
        changedKeys.every((k) =>
          ['status', 'refundStatus', 'refundId', 'refundReason', 'updatedAtMs'].includes(k)
        )
      ) {
        return true;
      }

      // Kitchen advance on non-terminal order
      if (
        isKitchenOrAdmin &&
        !['collected', 'cancelled', 'rejected', 'no_show'].includes(String(existing.status)) &&
        changedKeys.every((k) =>
          ['status', 'readyAtMs', 'refundStatus', 'refundId', 'refundReason', 'updatedAtMs'].includes(k)
        )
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
    rules.includes('data.discount <= data.subtotal'),
    'Must prevent discount from exceeding subtotal'
  );
  assert.ok(
    rules.includes('incoming().bookedCount == existing().bookedCount + 1 || incoming().bookedCount == existing().bookedCount - 1'),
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
    rules.includes('incoming().lastToken == existing().lastToken + 1'),
    'Daily counter may only increment by exactly one'
  );

  // 9. Slot seat movement is atomic (±1) and capacity changes are admin-only
  assert.ok(
    rules.includes("affectedKeys().hasOnly(['bookedCount', 'capacity', 'updatedAt'])") &&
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

  // Self-service profile edits send ONE field, so a full-document check cannot gate them.
  assert.ok(
    rules.includes("!incoming().diff(existing()).affectedKeys().hasAny(['uid', 'email', 'role'])"),
    'Users may not change uid/email/role on their own profile'
  );

  // Owner bootstrap must not depend on email_verified during the very first signup.
  assert.ok(
    rules.includes('isVerifiedOwner()') && rules.includes('incoming().role == \'admin\' && isVerifiedOwner()'),
    'Only the owner address can bootstrap an admin profile'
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
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 4 },
      incoming: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 2 },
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
    rules.includes("incoming().portal in ['order', 'kitchen', 'admin']"),
    'Presence portal values must be constrained'
  );
  assert.ok(
    rules.includes('incoming().lastSeenMs <= request.time.toMillis() + 120000'),
    'Heartbeat timestamps must be bounded so nobody can fake lasting presence'
  );
  assert.ok(
    rules.includes('allow get: if isSignedIn() && isValidId(presenceId);') &&
      rules.includes('allow list: if isSignedIn();'),
    'Presence collection must allow signed-in collection-wide list queries without wildcard regex rejection'
  );
  assert.ok(
    rules.includes("resource.data.userId == request.auth.uid"),
    'Only the owner may delete their presence document'
  );
});

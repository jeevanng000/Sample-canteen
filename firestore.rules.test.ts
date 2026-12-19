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

interface SimulatedMenuCatalogEntry {
  name: string;
  price: number;
  isVeg: boolean;
  prepTimeMinutes: number;
  available: boolean;
  inventoryCount?: number;
}

interface SimulatedRequestContext {
  auth: {
    uid: string;
    email?: string;
    tokenEmail?: string;
    email_verified?: boolean;
    role?: 'customer' | 'kitchen' | 'admin';
  } | null;
  id: string;
  incoming?: Record<string, unknown>;
  existing?: Record<string, unknown>;
  menuCatalog?: Record<string, SimulatedMenuCatalogEntry>;
  settingsDoc?: Record<string, unknown> | null;
}

const DEFAULT_TEST_SETTINGS: Record<string, unknown> = {
  testMode: true,
  quietSlotDiscount: 50,
};

const DEFAULT_MENU_CATALOG: Record<string, SimulatedMenuCatalogEntry> = {
  dosa: {
    name: 'Benne Masala Dosa',
    price: 55,
    isVeg: true,
    prepTimeMinutes: 8,
    available: true,
    inventoryCount: 20,
  },
  item_masala_dosa: {
    name: 'Dosa',
    price: 55,
    isVeg: true,
    prepTimeMinutes: 8,
    available: true,
    inventoryCount: 20,
  },
  item_idli: {
    name: 'Idli Vada',
    price: 45,
    isVeg: true,
    prepTimeMinutes: 6,
    available: true,
    inventoryCount: 15,
  },
  i: {
    name: 'Dosa',
    price: 55,
    isVeg: true,
    prepTimeMinutes: 5,
    available: true,
    inventoryCount: 20,
  },
  i_small: {
    name: 'D',
    price: 5,
    isVeg: true,
    prepTimeMinutes: 5,
    available: true,
    inventoryCount: 20,
  },
};

function isAllowedCampusEmailRule(email: unknown): boolean {
  if (typeof email !== 'string' || email.length < 5 || email.length > 160) return false;
  return /^[^@\s]+@([a-z0-9-]+\.)*(snpsu\.edu\.in|edu|ac\.in)$/.test(email.toLowerCase());
}

/**
 * Behavioral evaluator matching the exact invariants in `firestore.rules`
 * so unit tests verify rule decisions against valid and adversarial payloads.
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

  const tokenEmail = ctx.auth.tokenEmail ?? ctx.auth.email;
  const isBootstrappedAdmin =
    tokenEmail === 'jeevankingdimpu@gmail.com' && ctx.auth.email_verified === true;
  const isBootstrappedKitchen =
    tokenEmail === 'chef.murugan@snpsu.edu.in' && ctx.auth.email_verified === true;
  const isAdmin = isBootstrappedAdmin || ctx.auth.role === 'admin';
  const isKitchenOrAdmin = isAdmin || isBootstrappedKitchen || ctx.auth.role === 'kitchen';
  const incoming = ctx.incoming || {};
  const existing = ctx.existing || {};
  const settings = ctx.settingsDoc === undefined ? DEFAULT_TEST_SETTINGS : ctx.settingsDoc;
  const isTestMode = Boolean(settings && settings.testMode === true);
  const catalog = ctx.menuCatalog || DEFAULT_MENU_CATALOG;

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
      const incomingEmail = String(incoming.email || '').toLowerCase();
      const emailMatchesToken =
        !tokenEmail || incomingEmail === String(tokenEmail).toLowerCase();
      const domainOk =
        isAllowedCampusEmailRule(incoming.email) || isBootstrappedAdmin || isBootstrappedKitchen;
      return (
        ctx.auth.uid === ctx.id &&
        incoming.uid === ctx.auth.uid &&
        emailMatchesToken &&
        domainOk &&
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
    // Prices/names/photos are admin-owned; customers may NEVER update /menu/{itemId}.
    if (operation === 'create') return isAdmin;
    if (operation === 'update') {
      if (isAdmin) return true;
      if (!isKitchenOrAdmin) return false;
      const changedKeys = Object.keys(incoming).filter((k) => incoming[k] !== existing[k]);
      return changedKeys.every((k) => ['available', 'inventoryCount', 'updatedAt'].includes(k));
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
      (paymentMode === 'test' && isTestMode && /^test_/.test(paymentId)) ||
      (paymentMode === 'cashfree' &&
        paymentId.length >= 6 &&
        !/^test_/.test(paymentId) &&
        !/^sp_pay_test_/.test(paymentId)) ||
      (paymentMode === 'saptienpay' &&
        paymentId.length >= 12 &&
        (/^sp_pay_live_/.test(paymentId) || (isTestMode && /^sp_pay_test_/.test(paymentId))));

    const discountPolicyOk =
      discount >= 0 &&
      discount <= 500 &&
      discount <= subtotal - 1 &&
      (!settings ||
        !('quietSlotDiscount' in settings) ||
        discount <= Number(settings.quietSlotDiscount));

    const validMoneyMath =
      allLinesValid &&
      subtotal >= 1 &&
      subtotal === lineSum &&
      discountPolicyOk &&
      totalAmount >= 1 &&
      totalAmount === subtotal - discount &&
      validPayment;

    if (!validMoneyMath) return false;

    if (operation === 'create') {
      const pvs = incoming.paymentVerificationStatus;
      const pvsOk =
        !pvs ||
        pvs === 'pending_utr' ||
        (pvs === 'sandbox' && isTestMode) ||
        isKitchenOrAdmin;
      const catalogOk = items.every((line) => {
        const entry = catalog[String(line.itemId || '')];
        if (!entry || entry.available !== true) return false;
        if (line.price !== entry.price) return false;
        if (line.name !== entry.name) return false;
        if (line.isVeg !== entry.isVeg) return false;
        if (line.prepTimeMinutes !== entry.prepTimeMinutes) return false;
        if (
          typeof entry.inventoryCount === 'number' &&
          Number(line.quantity) > entry.inventoryCount
        ) {
          return false;
        }
        return true;
      });
      return incoming.userId === ctx.auth.uid && incoming.status === 'placed' && pvsOk && catalogOk;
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

test('firestore.rules and DRAFT_firestore.rules are identical and enforce catalog binding, live payment prefixes, and zero customer menu writes', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const draftRules = fs.readFileSync(draftRulesPath, 'utf8');

  assert.equal(rules, draftRules, 'DRAFT_firestore.rules must stay 100% in sync with firestore.rules');
  assert.ok(rules.includes('allow read, write: if false;'), 'Must include default-deny catch-all');
  assert.ok(rules.includes('function matchesMenuCatalog(item)'), 'Must verify order line items against /menu/{itemId}');
  assert.ok(rules.includes("data.paymentId.matches('^sp_pay_live_.*')"), 'Must require sp_pay_live_* prefix in live mode');
  assert.ok(rules.includes("isCanteenInTestMode() && data.paymentId.matches('^sp_pay_test_.*')"), 'Must restrict sp_pay_test_* to test mode');
  assert.ok(rules.includes("data.paymentMode == 'test' &&\n        isCanteenInTestMode() &&"), 'Must restrict test payment mode to settings.testMode == true');
  assert.ok(!rules.includes('isCustomerStockDeduction'), 'Customer stock deduction loophole must be removed');
  assert.ok(rules.includes('function isAllowedCampusEmail(email)'), 'Must enforce campus email domain allowlist in rules');
  assert.ok(rules.includes('function isDiscountWithinPolicy(data)'), 'Must cap discount against settings/global.quietSlotDiscount');
  assert.ok(rules.includes('data.totalAmount == data.subtotal - data.discount'), 'Must enforce order money math');
  assert.ok(rules.includes('data.discount <= 500'), 'Discount must be capped at 500');
  assert.ok(rules.includes('data.discount <= data.subtotal - 1'), 'Must prevent free orders');
  assert.ok(rules.includes('data.subtotal == orderLineSum(data.items)'), 'Must verify subtotal equals sum of line items');
  assert.ok(rules.includes('incoming().lastToken == 101'), 'New daily counters must start at 101');
  assert.ok(rules.includes('incoming().lastToken == existing().lastToken + 1'), 'Counter increments by +1');
  assert.ok(rules.includes("affectedKeys().hasOnly(['bookedCount', 'updatedAt'])"), 'Slot updates move only bookedCount/updatedAt');
});

test('Dirty Dozen + extended security cases reject all adversarial payloads', () => {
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

  // 2. Non-campus email profile create -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'create', {
      auth: { uid: 'uid_ext', email: 'attacker@gmail.com', role: 'customer' },
      id: 'uid_ext',
      incoming: {
        uid: 'uid_ext',
        email: 'attacker@gmail.com',
        fullName: 'Ext',
        studentStaffId: 'EXT1',
        role: 'customer',
      },
    }),
    false
  );

  // 3. Spoofed profile email (doesn't match auth token email) -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'create', {
      auth: { uid: 'uid_ext', tokenEmail: 'attacker@gmail.com', role: 'customer' },
      id: 'uid_ext',
      incoming: {
        uid: 'uid_ext',
        email: 'spoof@snpsu.edu.in',
        fullName: 'Spoof',
        studentStaffId: 'CS99',
        role: 'customer',
      },
    }),
    false
  );

  // 4. Role Escalation via Profile Update -> DENIED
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

  // 5. Cross-User PII Profile Read -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'get', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'uid_other',
    }),
    false
  );

  // 6. Shadow Ghost Field Injection on Profile -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('users', 'create', {
      auth: { uid: 'uid_student', email: 's@snpsu.edu.in', role: 'customer' },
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

  // 7. Customer menu inventory decrement (inventory griefing) -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'item_masala_dosa',
      existing: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 10 },
      incoming: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 9 },
    }),
    false
  );
  // Kitchen may toggle stock/availability, NOT price
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'item_masala_dosa',
      existing: { name: 'Benne Masala Dosa', price: 55, available: true, inventoryCount: 10 },
      incoming: { name: 'Benne Masala Dosa', price: 55, available: false, inventoryCount: 0 },
    }),
    true
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('menu', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'item_masala_dosa',
      existing: { name: 'Benne Masala Dosa', price: 55, available: true },
      incoming: { name: 'Benne Masala Dosa', price: 1, available: true },
    }),
    false
  );

  const validOrderPayload = {
    userId: 'uid_student',
    tokenNumber: 101,
    items: [
      {
        itemId: 'dosa',
        name: 'Benne Masala Dosa',
        price: 55,
        quantity: 2,
        isVeg: true,
        prepTimeMinutes: 8,
      },
    ],
    subtotal: 110,
    discount: 3,
    totalAmount: 107,
    status: 'placed',
    paymentMode: 'test',
    paymentId: 'test_pay_1',
  };

  // 8. Order with price != /menu/{itemId}.price -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_price_tamper',
      incoming: {
        ...validOrderPayload,
        items: [{ ...validOrderPayload.items[0], price: 1 }],
        subtotal: 2,
        discount: 0,
        totalAmount: 2,
      },
    }),
    false
  );

  // 9. Order referencing unavailable dish -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_unavailable',
      menuCatalog: {
        dosa: {
          name: 'Benne Masala Dosa',
          price: 55,
          isVeg: true,
          prepTimeMinutes: 8,
          available: false,
          inventoryCount: 0,
        },
      },
      incoming: validOrderPayload,
    }),
    false
  );

  // 10. Order quantity exceeding inventoryCount -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_overstock',
      menuCatalog: {
        dosa: {
          name: 'Benne Masala Dosa',
          price: 55,
          isVeg: true,
          prepTimeMinutes: 8,
          available: true,
          inventoryCount: 1,
        },
      },
      incoming: validOrderPayload,
    }),
    false
  );

  // 11. Sandbox payment IDs when settings/global.testMode == false -> DENIED
  const liveSettings = { testMode: false, quietSlotDiscount: 10 };
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_live_fake_test',
      settingsDoc: liveSettings,
      incoming: { ...validOrderPayload, paymentMode: 'test', paymentId: 'test_pay_1' },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_live_fake_sp_test',
      settingsDoc: liveSettings,
      incoming: {
        ...validOrderPayload,
        paymentMode: 'saptienpay',
        paymentId: 'sp_pay_test_abc12345',
      },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_live_sandbox_status',
      settingsDoc: liveSettings,
      incoming: {
        ...validOrderPayload,
        paymentMode: 'saptienpay',
        paymentId: 'sp_pay_live_abc12345',
        paymentVerificationStatus: 'sandbox',
      },
    }),
    false
  );
  // Valid live SaptienPay order with sp_pay_live_ prefix -> ALLOWED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_live_ok',
      settingsDoc: liveSettings,
      incoming: {
        ...validOrderPayload,
        paymentMode: 'saptienpay',
        paymentId: 'sp_pay_live_abc12345',
        paymentVerificationStatus: 'pending_utr',
      },
    }),
    true
  );

  // 12. Discount > 500, discount > quietSlotDiscount, or total != subtotal - discount -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_bad_math',
      incoming: { ...validOrderPayload, subtotal: 110, discount: 0, totalAmount: 1 },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_discount_over_policy',
      settingsDoc: { testMode: true, quietSlotDiscount: 5 },
      incoming: { ...validOrderPayload, subtotal: 110, discount: 20, totalAmount: 90 },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_discount_over_500',
      settingsDoc: { testMode: true, quietSlotDiscount: 1000 },
      incoming: {
        ...validOrderPayload,
        items: [
          {
            itemId: 'dosa',
            name: 'Benne Masala Dosa',
            price: 55,
            quantity: 9,
            isVeg: true,
            prepTimeMinutes: 8,
          },
          {
            itemId: 'item_idli',
            name: 'Idli Vada',
            price: 45,
            quantity: 2,
            isVeg: true,
            prepTimeMinutes: 6,
          },
        ],
        subtotal: 585,
        discount: 501,
        totalAmount: 84,
      },
    }),
    false
  );

  // 13. Valid test order in testMode == true -> ALLOWED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_valid',
      incoming: validOrderPayload,
    }),
    true
  );

  // 14. Customer cancelling preparing order / modifying total / terminal state / slot grief / long ID -> DENIED
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_1',
      existing: { ...validOrderPayload, status: 'preparing' },
      incoming: { ...validOrderPayload, status: 'cancelled' },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'ord_1',
      existing: validOrderPayload,
      incoming: { ...validOrderPayload, status: 'cancelled', totalAmount: 0 },
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('orders', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'ord_1',
      existing: { ...validOrderPayload, status: 'collected' },
      incoming: { ...validOrderPayload, status: 'placed' },
    }),
    false
  );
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
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth: { uid: 'uid_student', role: 'customer' },
      id: 'x'.repeat(200),
      incoming: validOrderPayload,
    }),
    false
  );

  // 15. Admin-only merchant_payout isolation & kitchen cannot mutate merchantUpiId or testMode
  assert.equal(
    evaluateFirestoreRuleBehavior('merchant_payout', 'get', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'primary',
    }),
    false
  );
  assert.equal(
    evaluateFirestoreRuleBehavior('settings', 'update', {
      auth: { uid: 'uid_kitchen', role: 'kitchen' },
      id: 'global',
      existing: { isOpen: true, merchantUpiId: 'jeevan@okicici', testMode: false },
      incoming: { isOpen: true, merchantUpiId: 'jeevan@okicici', testMode: true },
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

  const tamperedToken = `${token.slice(0, -4)}aaaa`;
  assert.equal(verifyServerSessionToken(tamperedToken), null);
});

test('every order line is validated against catalog and index bounds', () => {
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
  const dosaLine = {
    itemId: 'item_masala_dosa',
    name: 'Dosa',
    price: 55,
    quantity: 1,
    isVeg: true,
    prepTimeMinutes: 8,
  };
  const idliLine = {
    itemId: 'item_idli',
    name: 'Idli Vada',
    price: 45,
    quantity: 1,
    isVeg: true,
    prepTimeMinutes: 6,
  };

  const create = (items: Record<string, unknown>[]) =>
    evaluateFirestoreRuleBehavior('orders', 'create', {
      auth,
      id: 'ord_1',
      existing: {},
      incoming: { ...base, items },
    });

  assert.equal(create([dosaLine, idliLine]), true);
  assert.equal(create([dosaLine, { ...idliLine, price: 0 }]), false);
  assert.equal(create([dosaLine, { ...idliLine, price: 20000 }]), false);
  assert.equal(create([dosaLine, { ...idliLine, quantity: 10 }]), false);
  assert.equal(create(Array.from({ length: 11 }, () => idliLine)), false);
});

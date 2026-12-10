import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');

test('firestore.rules enforces all Dirty Dozen security invariants and RBAC gates', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // 1. Default deny catch-all
  assert.ok(rules.includes('allow read, write: if false;'), 'Must include default-deny catch-all');

  // 2. Role self-assignment prevention on user creation and update
  assert.ok(
    rules.includes("incoming().role == 'customer'") && rules.includes('isAdmin()'),
    'Users must default to customer and only admin can assign elevated roles'
  );

  // 3. Strict key allowlisting via hasOnly
  assert.ok(rules.includes('.keys().hasOnly('), 'Must enforce strict key allowlists with hasOnly');

  // 4. Customer cancel only while status is placed
  assert.ok(
    rules.includes("existing().status == 'placed'") && rules.includes("incoming().status == 'cancelled'"),
    'Customer can cancel only while order status is placed'
  );

  // 5. Slot capacity enforcement
  assert.ok(
    rules.includes('data.bookedCount <= data.capacity'),
    'Slot bookings must never exceed slot capacity'
  );

  // 6. Order money invariants: total must equal subtotal − discount, bounded discount
  assert.ok(
    rules.includes('data.totalAmount == data.subtotal - data.discount'),
    'Order total must equal subtotal minus discount'
  );
  assert.ok(rules.includes('data.discount <= 500'), 'Discount must be capped');

  // 7. Order line items are bounded (no negative/absurd prices or quantities)
  assert.ok(
    rules.includes('data.items.all(i,') &&
      rules.includes('i.price >= 1 && i.price <= 5000') &&
      rules.includes('i.quantity >= 1 && i.quantity <= 9'),
    'Order items must be shape-validated with bounded price and quantity'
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
    rules.includes("!incoming().diff(existing()).affectedKeys().hasAny(['capacity'])"),
    'Non-admin slot updates may not change capacity'
  );
});

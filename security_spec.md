# Security Specification: Saptien · SAPTHAGIRI NPS UNIVERSITY (`security_spec.md`)

## 1. Data Invariants

1. **Identity, Email Domain & Role Escalation Prevention (`/users/{userId}`)**:
   - Every newly registered user profile must have `uid == request.auth.uid`, match `request.auth.token.email`, use an approved campus email domain (`snpsu.edu.in`, `.edu`, `.ac.in`), and default to `role == 'customer'` (unless the user is the verified bootstrapped admin email).
   - Users can read only their own profile (`request.auth.uid == userId`), while admins can read/list all profiles to manage roles by email.
   - Non-admin users can NEVER modify their `role`, `uid`, or `email` fields during profile updates. Only admins can update a user's `role` to `'kitchen'` or `'admin'`.

2. **Menu & Settings Integrity (`/menu/{itemId}`, `/settings/{settingId}`)**:
   - All authenticated users can read menu items and canteen settings.
   - Only admins can create, delete, or modify pricing/names on menu items; Kitchen Staff (`role == 'kitchen'`) and Admins (`isKitchenOrAdmin()`) can toggle item stock availability (`available`, `inventoryCount`, `updatedAt`).
   - Customers may **never** update `/menu/{itemId}` directly (customer stock deduction loophole removed).
   - Only admins can mutate `testMode` or merchant collection fields (`merchantUpiId`, `merchantName`, `liveUpiEnabled`, `requireUtrOnLiveUpi`).

3. **Transactional Slot & Token Counters (`/slots/{slotId}`, `/counters/{dateStr}`)**:
   - Authenticated users can read slot capacity and daily token counters.
   - Non-admin customers creating a new slot booking doc must initialize `bookedCount == 1`, and updates to an existing `/slots/{slotId}` document by non-admins must keep `capacity` immutable while changing `bookedCount` monotonically by `+1` or `-1`.
   - Daily token counters (`/counters/{dateStr}`) require `lastToken == 101` on initial creation and `lastToken == existing().lastToken + 1` on every update.

4. **Server-Authoritative Order Pricing, Payment Binding & Lifecycle (`/orders/{orderId}`)**:
   - Every order line item (`0..9`) is bound directly to `/menu/{itemId}` (`exists`, `available == true`, exact `price`, `name`, `isVeg`, `prepTimeMinutes`, and `quantity <= inventoryCount`).
   - Orders enforce `subtotal >= 1`, `subtotal == orderLineSum(items)`, `discount >= 0`, `discount <= 500`, `discount <= subtotal - 1`, `discount <= settings/global.quietSlotDiscount`, and `totalAmount == subtotal - discount`.
   - Payment binding enforces live/sandbox separation: `paymentMode == 'test'` and `sp_pay_test_*` are **denied** when `settings/global.testMode == false`; live SaptienPay orders require `sp_pay_live_*` verified against a `PAID`, owner-matched, amount-matched session.
   - Customers can only read/cancel their own orders while `status == 'placed'`, or submit feedback once `status in ['ready', 'collected']`.
   - Terminal statuses (`collected`, `cancelled`, `rejected`, `no_show`) are locked against non-admin status mutations.

---

## 2. Adversarial "Dirty Dozen" (+ Hardened Cases)

1. **Self-Promoted Admin at Signup**: `role: "admin"` on `users/{uid}` create -> **DENIED**
2. **Role Escalation via Profile Update**: `PATCH /users/{uid}` changing `role` -> **DENIED**
3. **Cross-User PII Profile Read**: `GET /users/uid_other` by student -> **DENIED**
4. **Shadow Ghost Field Injection on Profile**: `{ isSuperAdmin: true }` -> **DENIED**
5. **Menu Price Tampering**: `PATCH /menu/masala_dosa` `{ price: 1 }` by student or kitchen -> **DENIED**
6. **Unauthorized Canteen Open/Close or `testMode` Toggle**: by student (or `testMode` by kitchen) -> **DENIED**
7. **Order Money-Math Tampering**: `totalAmount != subtotal - discount` or `discount > 500` -> **DENIED**
8. **Customer Cancelling Order Already in `preparing` State** -> **DENIED**
9. **Customer Modifying Order `totalAmount` During Cancellation** -> **DENIED**
10. **Terminal State Mutation (`collected` -> `placed`) by Kitchen** -> **DENIED**
11. **Arbitrary Slot Counter Reset / Griefing by Student** -> **DENIED**
12. **Resource Exhaustion / 200+ char ID Poisoning** -> **DENIED**
13. **Client Price Tampering (`items[i].price != /menu/{itemId}.price`)** -> **DENIED**
14. **Unavailable / Over-Stock Item Order** -> **DENIED**
15. **Fake / Sandbox Payment Used on Live Order (`test_*` or `sp_pay_test_*` when `testMode == false`)** -> **DENIED**
16. **Customer Inventory Griefing (`PATCH /menu/{itemId}` stock decrement)** -> **DENIED**
17. **Non-Campus Email Signup or Spoofed Profile Email** -> **DENIED**
18. **Unscoped `CANTEEN_API_TOKEN` Attempting Admin Routes** -> **DENIED (`403`)**

# Security Specification: Saptien · SAPTHAGIRI NPS UNIVERSITY (`security_spec.md`)

## 1. Data Invariants

1. **Identity & Role Escalation Prevention (`/users/{userId}`)**:
   - Every newly registered user profile must have `uid == request.auth.uid` and `role == 'customer'` (unless the user is the verified bootstrapped admin email `jeevankingdimpu@gmail.com`).
   - Users can read only their own profile (`request.auth.uid == userId`), while admins can read/list all profiles to manage roles by email.
   - Non-admin users can NEVER modify their `role`, `uid`, or `email` fields during profile updates. Only admins can update a user's `role` to `'kitchen'` or `'admin'`.

2. **Menu & Settings Integrity (`/menu/{itemId}`, `/settings/{settingId}`)**:
   - All authenticated users can read menu items and canteen settings.
   - Only admins can create, delete, or modify pricing/names on menu items; Kitchen Staff (`role == 'kitchen'`) and Admins (`isKitchenOrAdmin()`) can toggle item stock availability (`available`, `inventoryCount`, `updatedAt`) and configure canteen operating hours and rate-limit settings (`/settings/{settingId}`).
   - Every string field enforces strict `.size()` boundaries and every numeric field (`price`, `prepTimeMinutes`, `ordersPerSlot`) enforces positive range bounds.

3. **Transactional Slot & Token Counters (`/slots/{slotId}`, `/counters/{dateStr}`)**:
   - Authenticated users can read slot capacity and daily token counters.
   - Non-admin customers creating a new slot booking doc must initialize `bookedCount == 1`, and updates to an existing `/slots/{slotId}` document by non-admins must keep `capacity` immutable (`incoming().capacity == existing().capacity`) while changing `bookedCount` monotonically by `+1` (booking) or `-1` (cancellation).
   - Daily token counters (`/counters/{dateStr}`) require `lastToken == 101` on initial creation by a customer and `lastToken == existing().lastToken + 1` on every update.

4. **Order Money Math, Lifecycle & Terminal State Locking (`/orders/{orderId}`)**:
   - Orders created by a customer must have `userId == request.auth.uid` and initial `status == 'placed'`.
   - Every order enforces strict money-math invariants: `subtotal >= 1`, `discount >= 0`, `discount <= subtotal`, `discount <= 500`, `totalAmount == subtotal - discount`, and valid line-item bounds (`items[0].price >= 1`, `items[0].quantity <= 9`).
   - Customers can only read/list their own orders (`resource.data.userId == request.auth.uid`), while kitchen staff and admins can read/list orders for fulfillment and reconciliation.
   - Customers can only cancel their own order while `resource.data.status == 'placed'`, or submit feedback (`feedbackRating`, `feedbackTags`, `feedbackComment`) once `resource.data.status in ['ready', 'collected']`.
   - Terminal statuses (`collected`, `cancelled`, `rejected`, `no_show`) are locked against non-admin status mutations.

---

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Self-Promoted Admin at Signup**:
   `POST /users/uid_student` -> `{ uid: "uid_student", email: "s@snpsu.edu.in", fullName: "Bob", studentStaffId: "CS01", role: "admin" }` -> **DENIED**
2. **Role Escalation via Profile Update**:
   `PATCH /users/uid_student` -> `{ role: "admin" }` by `uid_student` -> **DENIED**
3. **Cross-User PII Profile Read**:
   `GET /users/uid_other` by `uid_student` -> **DENIED**
4. **Shadow Ghost Field Injection on Profile**:
   `POST /users/uid_student` -> `{ ..., isSuperAdmin: true }` -> **DENIED** (`hasOnly` check)
5. **Unauthorized Menu Price Tampering by Customer or Kitchen**:
   `PATCH /menu/masala_dosa` -> `{ price: 1 }` by `uid_student` or `uid_kitchen` -> **DENIED**
6. **Unauthorized Canteen Open/Close Toggle by Customer**:
   `PATCH /settings/global` -> `{ isOpen: false }` by `uid_student` -> **DENIED** (`isKitchenOrAdmin()` check)
7. **Order Money-Math Tampering (`totalAmount != subtotal - discount`)**:
   `POST /orders/ord_1` -> `{ subtotal: 500, discount: 0, totalAmount: 0, ... }` by `uid_student` -> **DENIED** (`totalAmount == subtotal - discount`)
8. **Customer Cancelling Order Already in `preparing` State**:
   `PATCH /orders/ord_1` (where `existing.status == 'preparing'`) -> `{ status: "cancelled" }` by `uid_customer` -> **DENIED**
9. **Customer Modifying Order `totalAmount` During Cancellation**:
   `PATCH /orders/ord_1` -> `{ status: "cancelled", totalAmount: 0 }` by `uid_customer` -> **DENIED** (`affectedKeys().hasOnly`)
10. **Terminal State Mutation (`collected` -> `placed`) by Kitchen**:
    `PATCH /orders/ord_1` (where `existing.status == 'collected'`) -> `{ status: "placed" }` -> **DENIED**
11. **Arbitrary Slot Counter Reset or Griefing by Student**:
    `PATCH /slots/2026-10-23_12:10` (where `existing.bookedCount == 3`) -> `{ bookedCount: 0, capacity: 4 }` by `uid_student` -> **DENIED** (`bookedCount == existing().bookedCount + 1 || existing().bookedCount - 1`)
12. **Resource Exhaustion / 1MB ID Poisoning**:
    `POST /orders/<200-char-junk-id>` -> **DENIED** (`isValidId` check)

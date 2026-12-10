# Security Summary

This walkthrough documents the end-to-end remediation of the 18-point security and engineering audit across Saptien (`Saptien · SAPTHAGIRI NPS UNIVERSITY`):

1. **Authenticated Payment, Refund & Reconciliation Routes (`src/server/canteenServerPlugin.ts`)**:
   - Protected `/api/cashfree/create-order`, `/api/cashfree/record-payment`, `/api/cashfree/refund`, `/api/cashfree/reconcile`, and `/api/auth/register-staff` with HMAC-SHA256 signed server session tokens (`Authorization: Bearer <token>`) and same-origin / custom header verification (`X-Requested-With: SaptienCanteenClient`).
   - Enforced role-based access control (`admin` for `/api/cashfree/reconcile` and `/api/auth/register-staff`; order owner or `kitchen`/`admin` for `/api/cashfree/refund`).

2. **Accurate Refund Status Reporting (`src/server/canteenServerPlugin.ts`, `src/services/canteenContext.tsx`)**:
   - Eliminated the silent fallback that marked failed gateway refunds as `processed`. When Cashfree returns a non-OK response or throws, `/api/cashfree/refund` now returns HTTP 502 with `{ refundStatus: 'failed' }`, and `triggerServerCashfreeRefund` records `refundStatus: 'failed'` on the order document.

3. **Zero Hardcoded Staff Passwords & Server-Side `scrypt` Hashing (`src/utils/canteenLogic.ts`, `src/components/AuthScreen.tsx`, `src/components/AdminDashboardView.tsx`, `src/server/canteenServerPlugin.ts`)**:
   - Removed `.password` from `DEFAULT_KITCHEN_CREDENTIALS` and `DEFAULT_ADMIN_CREDENTIALS` and removed all plaintext password displays from `AuthScreen.tsx` and `AdminDashboardView.tsx`.
   - Implemented `crypto.scryptSync` password hashing with timing-safe comparison (`crypto.timingSafeEqual`) on the server, environment secret support (`SAPTIEN_ADMIN_PASSCODE`, `SAPTIEN_KITCHEN_PASSCODE`), and a First-Run Staff Passcode Claim flow (`/api/auth/claim-staff-passcode`).
   - Removed the unverified local auth fallback in `loginWithEmail` and `signupWithEmail` so failed Firebase Auth requests never fabricate local `'admin'` or `'customer'` profiles.

4. **Firestore Rules Money-Math & Monotonic Slot Capacity Enforcement (`firestore.rules`, `DRAFT_firestore.rules`, `security_spec.md`)**:
   - `isValidOrder` now enforces `data.discount <= data.subtotal`, `data.discount <= 500`, `data.totalAmount == data.subtotal - data.discount`, and line-item price/quantity bounds.
   - `match /slots/{slotId}` now restricts non-admin customers to `bookedCount == 1` on create and monotonic `+1` / `-1` deltas with immutable `capacity` on update.
   - Synchronized `DRAFT_firestore.rules` and `security_spec.md` with `firestore.rules` and added `firebase.json`.

5. **Order Transaction Integrity, Authoritative Quiet-Slot Discount & Persistent Reconciliation Ledger**:
   - `placeOrder` now rethrows Firestore `runTransaction` errors instead of swallowing them and honors `0` returned by `/api/calculate-discount`.
   - `toggleMenuItemAvailability` and `updateMenuItemInventory` no longer auto-reject and auto-refund all `placed` orders on a stock toggle.
   - Persisted `cashfreeLedger` inside `.saptien-live-state.json` and defaulted `includeSimulatedDiscrepancies` to `false`.

---

## PoC Verification

All security controls and behavioral invariants are verified via automated tests (`npm test`) and ESLint security rules (`npm run lint:rules`):

- **PoC 1 — Unauthenticated Refund & Tampered Session Token Rejection**:
  - `POST /api/cashfree/refund` and `POST /api/cashfree/reconcile` without a valid `Authorization: Bearer <token>` return `HTTP 401 Unauthorized`.
  - Tampering with the HMAC signature of a session token is rejected by `verifyServerSessionToken` (`firestore.rules.test.ts`).
- **PoC 2 — Order Money-Math Tampering (`totalAmount != subtotal - discount`)**:
  - Submitting an order with `{ subtotal: 500, discount: 0, totalAmount: 0 }` is rejected by `isValidOrder` (`data.totalAmount == data.subtotal - data.discount`).
- **PoC 3 — Slot Capacity Counter Griefing (`bookedCount: 0` or `bookedCount: capacity`)**:
  - A student attempting to reset `bookedCount` from `3` to `0` on `/slots/{slotId}` is denied by `incoming().bookedCount == existing().bookedCount + 1 || incoming().bookedCount == existing().bookedCount - 1`.
- **PoC 4 — Client Bundle Credential Audit**:
  - `'password' in DEFAULT_KITCHEN_CREDENTIALS` and `'password' in DEFAULT_ADMIN_CREDENTIALS` both evaluate to `false` (`src/utils/canteenLogic.test.ts`).

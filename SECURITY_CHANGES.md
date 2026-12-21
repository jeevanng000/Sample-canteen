# Security Changes Summary

This document summarizes the security hardening implemented across Firestore rules, the Express API (`src/server/canteenServerPlugin.ts`), durable server storage (`src/server/durableStore.ts`), and the React client (`src/services/canteenContext.tsx`).

## What Was Fixed

- **A. Server-Authoritative Order Pricing**
  - Added `POST /api/orders/quote` to resolve cart items against live `/menu/{itemId}`, day `/slots`, and `/settings/global`, recompute `subtotal`, quiet-slot `discount` (evaluated across the day's slots), and `totalAmount`, reject missing/unavailable/over-stock items, and return a 15-minute HMAC-signed `quoteToken`.
  - Verified `quoteToken` (signature, expiry, caller `uid`, `slotId`, cart `itemsDigest`, and amount) whenever supplied to `POST /api/gateway/sessions`, `POST /api/wallet/pay`, and `POST /api/orders/verify-payment`.
  - Updated `placeOrder` to fail closed in live Firebase sessions on quote or payment-verification network errors or HTTP `5xx` responses (offline fallback only runs when `isDemoSession === true`).
  - Updated `firestore.rules` (and synced `DRAFT_firestore.rules`) with `matchesMenuCatalog(item)` and `hasUniqueOrderItemIds(items)` across indices `0..7` (8 unique items max, fitting within Firestore's 10-call `get()` limit), `is int` checks on numeric INR/counter/quantity fields, and `isDiscountWithinPolicy(data)`.

- **B. Payment-to-Order Binding & Saptien Wallet Integrity**
  - Added `POST /api/orders/verify-payment` to verify `saptienpay` (`status === 'PAID'`, matching `amount`, owner/staff match, non-sandbox in live mode), `wallet` (verified `wal_pay_*` debit txn matching amount and owner), and `test` (only when `settings.testMode === true`).
  - Removed Cashfree completely (no `/api/cashfree/*` routes, no Cashfree SDK/keys, no `cashfree` payment mode).
  - Added Saptien Wallet (`/wallets/{uid}` + `/wallet_txns/{txnId}`) with whole-INR non-negative balances, atomic debit paired with `/orders/{orderId}` via Firestore `getAfter()`, staff-only counter top-ups, and idempotent `wal_ref_<orderId>` refunds. Refunds for direct live UPI (`sp_pay_live_*`) explicitly note they credit Saptien Wallet and do not perform an automated PSP reversal (`externalUpiReversalPerformed: false`).
  - `POST /api/gateway/verify` also checks mode-tagged HMAC signatures (`LIVE` vs `TEST`), matching amount, owner/staff, and rejects sandbox sessions when `settings.testMode === false`.

- **C. Locked-Down Test / Sandbox Payment Sessions**
  - `POST /api/gateway/sessions` no longer accepts `body.isTestMode` as authoritative. It resolves `settings/global.testMode` from trusted server lookup (falling back to sandbox only for unauthenticated non-production local demos or `SAPTIEN_LOCAL_DEMO_MODE=true`; failing closed to live mode when authenticated and unreadable).
  - Live sessions issue `sp_pay_live_*` payment IDs, require authentication and a valid non-placeholder merchant VPA, and refuse simulated outcomes (`decline`, `card`, `netbanking`, `wallet`, or missing UTR).
  - Sandbox sessions issue `sp_pay_test_*` payment IDs, which `firestore.rules` strictly rejects when `settings/global.testMode == false`.

- **D. Removed Customer Inventory Griefing**
  - Deleted `isCustomerStockDeduction()` from `firestore.rules`; customers can no longer update `/menu/{itemId}`.
  - Updated `placeOrder` so only `kitchen` or `admin` sessions execute Firestore stock `writeBatch` updates; students see optimistic local updates only.

- **E. Env-Driven Privilege Bootstrap & Email Validation**
  - Server token verification reads `SAPTIEN_ADMIN_EMAIL` and `SAPTIEN_KITCHEN_EMAIL` and prioritizes Firebase custom claims (`role` / `admin`) ahead of Firestore `users/{uid}.role`.
  - Note: Client bootstrap fallback (`canteenContext.tsx`) and `firestore.rules` still retain Starter Tier bootstrap email checks (`jeevankingdimpu@gmail.com` / `chef.murugan@snpsu.edu.in`) because Starter Tier projects cannot run `firebase-admin` `setCustomUserClaims()`. Signup always creates the profile as `role: 'customer'` first so non-bootstrapped accounts never fail profile creation.
  - Ordering and signup are open to all valid email addresses (students, lecturers, parents, and visitors) with optional `studentStaffId` (default `'VISITOR'`); `firestore.rules` still validates email shape and exact auth-token email matching. Set `ALLOWED_EMAIL_DOMAINS` only if you want to restrict domains later.

- **F. Scoped API Tokens**
  - `CANTEEN_API_TOKEN` no longer grants `admin`. It is scoped strictly to `['health:read', 'reconcile:run']`.
  - Separate `CANTEEN_RECONCILE_TOKEN` (`['reconcile:run']`) and `CANTEEN_HEALTH_TOKEN` (`['health:read']`) tokens are supported.
  - All API tokens are rejected (`403`) from `/api/merchant/verify-vpa`, `/api/wallet/topup`, `/api/wallet/refund`, `/api/gateway/sessions`, `/api/orders/*`, and unredacted ledger PII.

- **G. Durable Server State, Rate Limits & Required Secret**
  - Added `src/server/durableStore.ts` (snapshot v2) backing SaptienPay sessions, session owners, timestamped live UPI UTR dedupe (30-day retention, capped at `10,000` entries), payment ledger/owners, wallets, wallet transactions, idempotent wallet refund indices, and rate-limit buckets.
  - Serializes async `syncIn()`/`persist()` with an in-process mutex, writes unique per-operation temp files with SHA-256 disk-change detection, and fails loudly on Redis errors instead of silently falling back to local disk.
  - Supports Redis REST (`REDIS_REST_URL` + `REDIS_REST_TOKEN`), atomic single-instance local JSON persistence (`SAPTIEN_STATE_FILE`, default `.saptien-server-state.json`), or in-memory mode (`SAPTIEN_STORE_BACKEND=memory`).
  - Rate limiting resolves client IPs via Express `req.ip` (respecting `trust proxy`) or `x-forwarded-for` only when `TRUST_PROXY=true`.
  - Production `POST /api/reconcile` disables synthetic discrepancy hooks (`includeSimulatedDiscrepancies`, `mismatch`, `missing_ledger`).
  - Enforces `SAPTIEN_PAYMENT_API_SECRET` (minimum 16 characters) in production (`NODE_ENV=production`), failing closed with HTTP `503` if missing or too short.

- **H. Tests & Spec**
  - Extended `firestore.rules.test.ts` and `src/server/canteenServerPlugin.test.ts` covering all loopholes above.
  - Updated `security_spec.md` to stay aligned with the hardened rules.

- **I. Preserved Demo & Existing Flows**
  - Local Demo mode (without Firebase), quiet-slot discounts, rate limits, slot `±1` accounting, token `101+1` counters, cancel-only-while-placed, feedback-after-ready, and Admin/Kitchen workflows remain intact.

## Environment Variables

Configure these in your server environment (never prefix secrets with `VITE_`):

| Variable | Purpose |
| --- | --- |
| `SAPTIEN_PAYMENT_API_SECRET` | **Required in production (min 16 chars)**. Signs session tokens, order quotes, and gateway HMAC receipts. |
| `SAPTIEN_ADMIN_EMAIL` | Bootstrap admin email (optional override; prefer Firebase custom claims). |
| `SAPTIEN_KITCHEN_EMAIL` | Bootstrap kitchen email (optional override; prefer Firebase custom claims). |
| `ALLOWED_EMAIL_DOMAINS` | Optional comma-separated domain allowlist (empty by default so anyone can order). |
| `CANTEEN_API_TOKEN` | Scoped service token (`health:read`, `reconcile:run` only — never admin). |
| `CANTEEN_RECONCILE_TOKEN` | Optional dedicated token scoped only to `reconcile:run`. |
| `CANTEEN_HEALTH_TOKEN` | Optional dedicated token scoped only to `health:read`. |
| `SAPTIEN_STORE_BACKEND` | Storage backend: `auto`, `redis`, `file`, or `memory`. |
| `SAPTIEN_STATE_FILE` | Path for atomic JSON state file (default: `.saptien-server-state.json`). |
| `REDIS_REST_URL` / `REDIS_REST_TOKEN` | Shared Redis REST store for multi-instance production deployments. |
| `REDIS_STATE_KEY` | Optional Redis key name override. |
| `SAPTIEN_LOCAL_DEMO_MODE` | Set `true` only for explicit offline classroom demos. |

## Deployment Note (Starter Tier vs Upgraded GCP Project)

Because this AI Studio Starter Tier Firebase project does not grant server-side IAM permissions for `firebase-admin` Firestore/Auth writes, the backend reads live Firestore documents via REST using the caller's verified Firebase ID token, and `firestore.rules` strictly enforces catalog pricing, unique order lines (max 8), integer INR amounts, stock bounds, live/test payment prefixes, email shape, and zero customer menu updates.

Two limitations remain while on Starter Tier (without `firebase-admin`):
1. `firestore.rules` checks the `sp_pay_live_*` payment ID prefix and length, not server-side capture proof against a trusted backend receipt collection (a malicious client writing directly to Firestore could bypass the client checkout flow unless orders are created solely by `firebase-admin`).
2. `POST /api/reconcile` accepts caller-supplied `dbOrders` from the authenticated Admin client rather than reading `/orders` directly with Admin SDK credentials.

If you migrate to a user-owned GCP/Firebase project with a service account, move order creation, reconciliation reads, atomic inventory decrements, and `setCustomUserClaims()` exclusively behind `firebase-admin` (and remove the Starter Tier bootstrap email fallback from `firestore.rules` and `canteenContext.tsx`).

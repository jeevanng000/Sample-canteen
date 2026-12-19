# Security Changes Summary

This document summarizes the security hardening implemented across Firestore rules, the Express API (`src/server/canteenServerPlugin.ts`), durable server storage (`src/server/durableStore.ts`), and the React client (`src/services/canteenContext.tsx`).

## What Was Fixed

- **A. Server-Authoritative Order Pricing**
  - Added `POST /api/orders/quote` to resolve cart items against live `/menu/{itemId}`, `/slots/{slotId}`, and `/settings/global`, recompute `subtotal`, quiet-slot `discount`, and `totalAmount`, and reject missing, unavailable, or over-stock items.
  - Updated `placeOrder` to use the server quote before initiating payment or committing the order for live Firebase sessions.
  - Updated `firestore.rules` (and synced `DRAFT_firestore.rules`) with `matchesMenuCatalog(item)` across indices `0..9` to verify `available == true`, exact `price`, `name`, `isVeg`, `prepTimeMinutes`, and `quantity <= inventoryCount`, plus `isDiscountWithinPolicy(data)`.

- **B. Payment-to-Order Binding**
  - Added `POST /api/orders/verify-payment` to verify `saptienpay` (`status === 'PAID'`, matching `amount`, owner/staff match, non-sandbox in live mode), `cashfree` (status, amount, owner), and `test` (only when `settings.testMode === true`).
  - `POST /api/gateway/verify` also checks mode-tagged HMAC signatures (`LIVE` vs `TEST`), matching amount, owner/staff, and rejects sandbox sessions when `settings.testMode === false`.

- **C. Locked-Down Test / Sandbox Payment Sessions**
  - `POST /api/gateway/sessions` no longer accepts `body.isTestMode` as authoritative. It resolves `settings/global.testMode` from trusted server lookup (falling back to sandbox only for unauthenticated non-production local demos or `SAPTIEN_LOCAL_DEMO_MODE=true`; failing closed to live mode when authenticated and unreadable).
  - Live sessions issue `sp_pay_live_*` payment IDs, require authentication, campus email, and a valid non-placeholder merchant VPA, and refuse simulated outcomes (`decline`, `card`, `netbanking`, `wallet`, or missing UTR).
  - Sandbox sessions issue `sp_pay_test_*` payment IDs, which `firestore.rules` strictly rejects when `settings/global.testMode == false`.

- **D. Removed Customer Inventory Griefing**
  - Deleted `isCustomerStockDeduction()` from `firestore.rules`; customers can no longer update `/menu/{itemId}`.
  - Updated `placeOrder` so only `kitchen` or `admin` sessions execute Firestore stock `writeBatch` updates; students see optimistic local updates only.

- **E. Env-Driven Privilege Bootstrap & Campus Email Allowlist**
  - Moved bootstrap emails to `SAPTIEN_ADMIN_EMAIL` and `SAPTIEN_KITCHEN_EMAIL`.
  - Server token verification prioritizes Firebase custom claims (`role` / `admin`) ahead of Firestore `users/{uid}.role`.
  - Added `ALLOWED_EMAIL_DOMAINS` (default `snpsu.edu.in,.edu,.ac.in`), `POST /api/auth/validate-email`, signup-time server check, and Firestore `isAllowedCampusEmail()` + token-email matching on `users/{userId}` create.

- **F. Scoped API Tokens**
  - `CANTEEN_API_TOKEN` no longer grants `admin`. It is scoped strictly to `['health:read', 'reconcile:run']`.
  - Separate `CANTEEN_RECONCILE_TOKEN` (`['reconcile:run']`) and `CANTEEN_HEALTH_TOKEN` (`['health:read']`) tokens are supported.
  - All API tokens are rejected (`403`) from `/api/merchant/verify-vpa`, `/api/cashfree/refund`, `/api/cashfree/record-payment`, `/api/gateway/sessions`, `/api/orders/*`, and unredacted ledger PII.

- **G. Durable Server State & Required Secret**
  - Added `src/server/durableStore.ts` backing SaptienPay sessions, session owners, live UPI UTR dedupe, Cashfree ledger/owners, and rate-limit buckets.
  - Supports Redis REST (`REDIS_REST_URL` + `REDIS_REST_TOKEN`), atomic local JSON persistence (`SAPTIEN_STATE_FILE`, default `.saptien-server-state.json`), or in-memory test mode (`SAPTIEN_STORE_BACKEND=memory`).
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
| `ALLOWED_EMAIL_DOMAINS` | Comma-separated campus email allowlist (default: `snpsu.edu.in,.edu,.ac.in`). |
| `CANTEEN_API_TOKEN` | Scoped service token (`health:read`, `reconcile:run` only — never admin). |
| `CANTEEN_RECONCILE_TOKEN` | Optional dedicated token scoped only to `reconcile:run`. |
| `CANTEEN_HEALTH_TOKEN` | Optional dedicated token scoped only to `health:read`. |
| `SAPTIEN_STORE_BACKEND` | Storage backend: `auto`, `redis`, `file`, or `memory`. |
| `SAPTIEN_STATE_FILE` | Path for atomic JSON state file (default: `.saptien-server-state.json`). |
| `REDIS_REST_URL` / `REDIS_REST_TOKEN` | Shared Redis REST store for multi-instance production deployments. |
| `REDIS_STATE_KEY` | Optional Redis key name override. |
| `SAPTIEN_LOCAL_DEMO_MODE` | Set `true` only for explicit offline classroom demos. |

## Deployment Note (Starter Tier vs Upgraded GCP Project)

Because this AI Studio Starter Tier Firebase project does not grant server-side IAM permissions for `firebase-admin` Firestore/Auth writes, the backend reads live Firestore documents via REST using the caller's verified Firebase ID token, and `firestore.rules` strictly enforces catalog pricing, stock bounds, live/test payment prefixes, email domains, and zero customer menu updates. If you migrate to a user-owned GCP/Firebase project with a service account, you can additionally move order creation, atomic inventory decrements, and `setCustomUserClaims()` exclusively behind `firebase-admin`.

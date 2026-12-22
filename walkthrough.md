# Security Summary

This document summarizes the verified security architecture, payment integrity protections, and API/Firestore hardening across Saptien Campus Canteen:

1. **Authenticated Backend APIs & Role-Based Access (`src/server/canteenServerPlugin.ts`, `src/utils/apiClient.ts`)**:
   - All client requests to `/api/*` go through `authorizedFetch`, attaching the user's Firebase ID token (`Authorization: Bearer <token>`) and custom anti-CSRF header (`X-Requested-With: SaptienCanteenClient`).
   - The server verifies Firebase RS256 ID tokens against Google's public x509 certificates and resolves roles (`admin`, `kitchen`, `customer`) from verified claims and Firestore profiles.
   - `POST /api/wallet/refund` verifies staff permissions or requires a confirmed placed order record owned by the caller plus an already-captured `PAID` gateway session or wallet debit transaction (never trusting unpaid/pending gateway sessions or unverified client totals).
   - `GET /api/gateway/ledger` reads merchant identity strictly from authoritative server settings rather than URL query parameters.

2. **Authoritative Pricing, Replay Protection & Payment Integrity (`src/server/canteenServerPlugin.ts`, `src/utils/saptienPayLogic.ts`)**:
   - `POST /api/wallet/pay` and `POST /api/gateway/sessions` fail closed (`503`) if cart items are submitted without a signed `quoteToken` and live catalog settings cannot be read.
   - `POST /api/orders/verify-payment` binds each consumed payment reference (`saptienpay`, `wallet`, and `test`) to a single `orderId` (`409` on replay).
   - `POST /api/orders/pending-sync` verifies matching `paymentId` against the `PAID` gateway session and rejects underpriced item subtotals.
   - Live UPI links strip non-ASCII punctuation (`·`), clean transaction references, reject placeholder VPAs (`saptien.canteen@okaxis`), require a unique 12-digit UTR, and enforce exact captured amounts.

3. **Request Hardening, Headers & Dish Media Validation (`src/server/canteenServerPlugin.ts`, `server.ts`, `src/utils/canteenLogic.ts`)**:
   - Enforced same-origin checks, 64 KB JSON body limits (`413`), prototype-pollution key rejection (`400`), per-IP rate limiting (`429` + `Retry-After`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cache-Control: no-store`.
   - Client and Firestore validation restrict dish photos to valid `https://` URLs or safe raster/SVG image data URIs while blocking `javascript:` schemes, HTML documents, and active SVG tags/handlers (`<script`, `foreignObject`, `on*=`).
   - Dependency audit reviewed dev-only tooling notices without altering dependencies.

4. **Firestore Rules Integrity (`firestore.rules`, `DRAFT_firestore.rules`)**:
   - Rules enforce per-user order/wallet isolation, non-negative integer wallet balances, atomic wallet-debit + order + transaction pairing, idempotent `wal_ref_<orderId>` kitchen refunds, immutable totals, admin-only menu pricing and safe photo formats, and matching `settings/global.ordersPerSlot` capacity when creating new pickup slots.

---

## PoC Verification

All checks run automatically via `npm run verify` (`tsc --noEmit && npm run test && npm run lint:rules`):

- **PoC 1 — Self-Refund & Unpaid Session Abuse Blocked (`src/server/canteenServerPlugin.test.ts`)**:
  - Confirmed `POST /api/wallet/refund` with `ownerAutoRefund: true` against an unpaid `PENDING` session or uncaptured order returns `404`/`409` with wallet balance unchanged at `₹0`.
- **PoC 2 — Fail-Closed Pricing, Replay & Spoof Prevention (`src/server/canteenServerPlugin.test.ts`)**:
  - Confirmed `POST /api/wallet/pay` and `POST /api/gateway/sessions` fail closed (`503`) when item pricing cannot read live settings, `POST /api/orders/verify-payment` blocks `test`/`wallet`/`saptienpay` reference reuse (`409`), `GET /api/gateway/ledger` ignores merchant query overrides, and `POST /api/orders/pending-sync` rejects mismatched `paymentId` (`409`) and underpriced subtotals (`400`).
- **PoC 3 — Dish Media & Firestore Slot Capacity Guardrails (`src/utils/canteenLogic.test.ts`, `firestore.rules.test.ts`)**:
  - Verified all seed menu illustrations pass validation while `javascript:`, `http://`, HTML data URIs, and scripted SVGs are denied on client and Firestore rules, and verified new student slot creation rejects tampered capacity (`1` vs `ordersPerSlot: 4`).
- **PoC 4 — UPI Deep Link & API Security Rules (`src/utils/saptienPayLogic.test.ts`, `firestore.rules.test.ts`)**:
  - Verified ASCII/percent-encoded UPI URIs, placeholder VPA rejection, live UTR checks, origin/size/rate limits, and ESLint security rules check.

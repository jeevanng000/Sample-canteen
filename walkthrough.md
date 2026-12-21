# Security Summary

This document summarizes the verified security architecture, UPI payment integrity protections, and API hardening across the Saptien Campus Canteen web application and payment gateway:

1. **Authenticated Backend APIs & Strict Role-Based Access (`src/server/canteenServerPlugin.ts`, `src/utils/apiClient.ts`)**:
   - All client requests to `/api/*` go through `authorizedFetch`, attaching the signed-in user's Firebase ID token (`Authorization: Bearer <token>`) and custom anti-CSRF header (`X-Requested-With: SaptienCanteenClient`).
   - The server independently verifies Firebase RS256 ID tokens against Google's public x509 certificates (`securetoken@system.gserviceaccount.com`) and resolves user roles (`admin`, `kitchen`, `customer`) from verified claims and Firestore user profiles.
   - Administrative endpoints (`POST /api/merchant/verify-vpa`, `POST /api/reconcile`) strictly enforce `admin` role or scoped reconcile token (`401`/`403` otherwise); wallet counter top-ups (`POST /api/wallet/topup`) and idempotent order refunds to Saptien Wallet (`POST /api/wallet/refund`) enforce `kitchen` or `admin`; wallet reads/debits (`GET /api/wallet/:uid`, `POST /api/wallet/pay`) enforce ownership and non-negative integer balances; session reads/authorizations/cancellations enforce ownership and mask sensitive PII on `GET /api/gateway/ledger` for non-staff viewers.

2. **Real-World UPI Intent Sanitization & Live Collection Guardrails (`src/utils/saptienPayLogic.ts`, `src/components/MerchantCollectionSetupCard.tsx`, `src/components/SaptienPayCheckoutPanel.tsx`)**:
   - Eliminated non-ASCII punctuation (`·` / `%C2%B7`) from UPI payee (`pn`) and note (`tn`) fields, stripped underscores from transaction references (`tr`), and encoded URI components strictly with `%20` instead of `+` so bank/PSP apps like Paytm, Google Pay, and PhonePe parse the merchant name and amount cleanly.
   - Blocked unconfigured or placeholder VPAs (`saptien.canteen@okaxis`) from generating live payment QR codes/links or entering Live UPI collection mode (`isTestMode: false`).
   - Live mode on the server (`POST /api/gateway/sessions`, `POST /api/gateway/sessions/:id/authorize`, `POST /api/gateway/verify`) requires an authenticated user, a verified non-placeholder VPA, blocks simulated Card/NetBanking/Wallet methods, ignores client flags attempting to bypass the mandatory 12-digit UTR (`requireUtr`), prevents replay of the same UTR across multiple orders (`409`), and verifies exact payment amounts.

3. **Request Hardening, Rate Limiting & Headers (`src/server/canteenServerPlugin.ts`, `server.ts`)**:
   - Enforced same-origin checks (`Origin` / `ALLOWED_ORIGINS` / `returnUrl` validation), 64 KB JSON body size limits (`413`), prototype-pollution key rejection (`__proto__`, `constructor`, `prototype` -> `400`), sliding-window per-IP rate limiting (`429` + `Retry-After`), disabled `X-Powered-By`, set `trust proxy`, and emitted `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cache-Control: no-store` on API responses.

4. **Firestore Rules Integrity (`firestore.rules`, `DRAFT_firestore.rules`)**:
   - Rules enforce per-user order and wallet isolation, non-negative integer wallet balances, atomic wallet-debit + order + transaction pairing via `getAfter()`, idempotent `wal_ref_<orderId>` kitchen refunds, immutable order totals matching `subtotal - discount`, bounded discounts, monotonic `+1`/`-1` pickup slot booking deltas with immutable slot capacity, and admin-only merchant settings updates.

---

## PoC Verification

All checks are automated in `npm run verify` (`tsc --noEmit && npm run test && npm run lint:rules`):

- **PoC 1 — UPI Deep Link Cleanliness & Placeholder Rejection (`src/utils/saptienPayLogic.test.ts`)**:
  - Verified `buildUpiDeepLink` normalizes `'SAPTIEN · SAPTHAGIRI NPS UNIVERSITY'` to ASCII without `%C2%B7`, encodes spaces with `%20` (no `+`), strips underscores from `tr`, and returns `''` for placeholder VPAs like `saptien.canteen@okaxis`.
- **PoC 2 — VPA Verification RBAC & Rejection (`src/server/canteenServerPlugin.test.ts`)**:
  - Confirmed `POST /api/merchant/verify-vpa` returns `401` for anonymous callers, `403` for students/kitchen staff, `400` for placeholder or malformed VPAs, and `200` with NPCI handle inspection for authorized admins.
- **PoC 3 — Live Payment Bypass & UTR Replay Prevention (`src/server/canteenServerPlugin.test.ts`)**:
  - Confirmed Live mode rejects unauthenticated sessions (`401`), placeholder VPAs (`400`), Card/NetBanking simulation (`400`), attempts to bypass UTR with `{ requireUtr: false }` (`400`), mismatched verification totals (`409`), cross-user session hijacking (`403`), and reusing an already-claimed 12-digit UTR (`409`).
- **PoC 4 — API Abuse & Cross-Origin Defenses (`src/server/canteenServerPlugin.test.ts`, `firestore.rules.test.ts`)**:
  - Verified untrusted `Origin` headers (`403`), prototype-pollution keys (`400`), payloads >64 KB (`413`), unauthenticated or over-limit refunds (`401`/`403`/`409`), PII redaction on the public ledger, per-IP mutation throttling (`429`), and Firestore security rules via `@firebase/eslint-plugin-security-rules`.

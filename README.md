# Saptien · SAPTHAGIRI NPS UNIVERSITY Campus Canteen

Saptien is a mobile-first campus canteen pre-ordering web app for **SAPTHAGIRI NPS UNIVERSITY**. Students and faculty pre-order from a Bengaluru-style menu, choose a 10-minute pickup slot, pay via test mode, the built-in **SaptienPay** UPI gateway, or optional **Cashfree PG**, and track a live pickup token (`#101+`). Kitchen staff run a real-time KDS queue with stock alerts and printable GST slips, while admins manage the menu, staff roles, order rate limits, merchant UPI settings, and daily settlements.

## Features

- **Campus email authentication & role-based portals**: Firebase Auth with campus email allowlist validation (`snpsu.edu.in`, `.edu`, `.ac.in`) and isolated portals for `customer`, `kitchen`, and `admin` (plus standalone `gateway` view).
- **Live menu & smart slots**: Bengaluru-style tiffin, meals, snacks, and beverages with dietary badges (`Vegan`, `High Protein`, `Spicy`), live stock checks, slot capacity booking, and quiet-slot discounts.
- **Order lifecycle & safeguards**: `placed` → `preparing` → `ready` → `collected` (plus `cancelled`, `rejected`, and `no_show`). Blocks sold-out items, full slots, over-stock quantities, and past cutoff times.
- **Flexible payments**:
  - **Test mode** (`settings/global.testMode == true`, `test_*` payment IDs)
  - **Built-in SaptienPay gateway** (UPI QR / UPI ID with HMAC-SHA256 signed sessions, `sp_pay_live_*` vs `sp_pay_test_*` prefixes, and UTR replay protection)
  - **Optional Cashfree Payment Gateway** (`SANDBOX` or `PRODUCTION`)
- **Kitchen KDS, bills & ratings**: Live order queue with urgency timers, low-stock alerts and restock steppers, printable 80mm GST tax invoice / token slip (`2.5% CGST + 2.5% SGST`), Ready push notifications, and 1–5★ order ratings.
- **Firestore realtime sync & PWA support**: Shared Firestore listeners sync orders, slots, tokens, and menu updates across devices; installable as a PWA via `vite-plugin-pwa` with an in-app install prompt.
- **Hardened security**: Default-deny Firestore rules (`firestore.rules`) binding order line items to `/menu/{itemId}`, blocking customer menu mutations, and enforcing live/test payment prefixes, paired with an Express payment & quoting API (`src/server/canteenServerPlugin.ts`) backed by durable storage (`src/server/durableStore.ts`).

## Portals & Routes

| Portal | Path / Query | Role | Purpose |
| :--- | :--- | :--- | :--- |
| **Student Ordering** | `/`, `/order`, `/?studentOnly=1` | `customer` | Browse menu, book pickup slots, pay, track token status, view receipts, rate orders |
| **Kitchen KDS** | `/kitchen`, `/?portal=kitchen` | `kitchen` / `admin` | Live prep queue, accept/reject/advance orders, manage stock, print GST token slips |
| **Admin Console** | `/admin`, `/?portal=admin` | `admin` | Menu CRUD, role management, rate limits, merchant UPI / `testMode`, daily reports & reconciliation |
| **SaptienPay Gateway** | `/gateway`, `/pay`, `/?portal=gateway` | Hosted checkout | Signed session launcher, UPI authorization, receipt verification, and ledger view |

> **Demo mode:** Signing in via the local demo buttons keeps orders on the current device only so you can preview flows without modifying live Firestore data.

## Stack

- **Frontend**: React 19, Vite 8, TypeScript, Tailwind CSS v4, `lucide-react`, `motion`, `vite-plugin-pwa`
- **Backend**: Express 4 (`server.ts`) + `src/server/canteenServerPlugin.ts` (order quoting, payment session signing/verification, UPI VPA checks, discounts, refunds, reconciliation, scoped API tokens, rate limiting)
- **Durable Server Store**: `src/server/durableStore.ts` (atomic local JSON file by default; optional Upstash/Redis REST for multi-instance deployments; `memory` mode for tests)
- **Data & Auth**: Firebase Auth + Cloud Firestore (named database configured in `firebase-applet-config.json`)
- **Optional Integrations**: Cashfree Payment Gateway (`CASHFREE_*`), `@google/genai` (listed as a dependency with optional `GEMINI_API_KEY` placeholder in `.env.example`; not called directly by current `src/` UI/routes)

## Quick Start

```bash
git clone https://github.com/jeevanng000/Sample-canteen.git
cd Sample-canteen
npm install --legacy-peer-deps   # note TS peer warnings if any
cp .env.example .env             # fill secrets — never commit .env
npm run dev                      # Vite + API plugin on http://localhost:3000

# production-style:
npm run build && npm start
```

## Firebase Setup

1. Enable **Email/Password** (and **Google** if needed) under **Firebase Console → Authentication → Sign-in method**.
2. Add your local and production hostnames (`localhost`, Cloud Run URL, custom domain) under **Authentication → Settings → Authorized domains**.
3. Ensure your Firestore database matches `firebase-applet-config.json` (collections used: `users`, `menu`, `settings`, `merchant_payout`, `slots`, `counters`, `presence`, `orders`).
4. Deploy security rules with:
   ```bash
   npx firebase-tools deploy --only firestore:rules
   ```

## Environment Variables

Copy `.env.example` to `.env` (server-side only — **never** expose secrets in `VITE_*` variables):

| Variable | Purpose |
| :--- | :--- |
| `SAPTIEN_PAYMENT_API_SECRET` | **Required in production (min 16 chars).** HMAC-SHA256 secret for sessions, quotes, and receipts. Fails closed (`503`) if missing/short in production. |
| `APP_URL` / `ALLOWED_ORIGINS` | Trusted origin(s) for API CSRF/origin checks. |
| `SAPTIEN_ADMIN_EMAIL` / `SAPTIEN_KITCHEN_EMAIL` | Optional bootstrap staff emails prior to setting Firebase custom claims (`role: 'admin' \| 'kitchen'`). |
| `ALLOWED_EMAIL_DOMAINS` | Comma-separated campus email allowlist (default: `snpsu.edu.in,.edu,.ac.in`). |
| `CANTEEN_API_TOKEN` | Scoped service token (`health:read`, `reconcile:run` only — never grants admin). Optional dedicated `CANTEEN_RECONCILE_TOKEN`, `CANTEEN_HEALTH_TOKEN`. |
| `SAPTIEN_STORE_BACKEND` / `SAPTIEN_STATE_FILE` | Store mode (`file`, `redis`, or `memory`) and atomic state file path (default `.saptien-server-state.json`). |
| `REDIS_REST_URL` / `REDIS_REST_TOKEN` / `REDIS_STATE_KEY` | Optional shared Redis REST store for multi-instance production deployments. |
| `SAPTIEN_LOCAL_DEMO_MODE` | Set `"true"` only for offline classroom demos without live Firestore settings. |
| `CASHFREE_APP_ID` / `CASHFREE_SECRET_KEY` / `CASHFREE_ENV` | Optional Cashfree PG credentials (`SANDBOX` or `PRODUCTION`). Leave placeholders for simulated sandbox ledger. |
| `SAPTIEN_ADMIN_PASSCODE` / `SAPTIEN_KITCHEN_PASSCODE` | Optional server-side staff passcodes (leave empty to require Firebase accounts). |
| `GEMINI_API_KEY` | Optional; unused unless Gemini helpers are enabled. |

## Security Model

See [`security_spec.md`](./security_spec.md) and [`SECURITY_CHANGES.md`](./SECURITY_CHANGES.md) for full details. Key guarantees:

- Order line items (`0..9`) are quoted via `POST /api/orders/quote` and validated in `firestore.rules` against `/menu/{itemId}` (`available == true`, exact `price`, `name`, `isVeg`, `prepTimeMinutes`, and `quantity <= inventoryCount`).
- `POST /api/gateway/sessions` determines `testMode` from trusted server settings (never trusting client `isTestMode`). Live orders require `sp_pay_live_*` payment IDs; `test_*` and `sp_pay_test_*` are rejected when `settings/global.testMode == false`.
- Customers cannot update `/menu/{itemId}` directly (only `kitchen`/`admin` manage stock).
- Users cannot self-promote roles, spoof another email, or register non-campus domains.
- API tokens are strictly scoped to `health:read` / `reconcile:run` and rejected on admin/payment/refund/PII routes.

## Scripts & Verification

| Script | Command / Purpose |
| :--- | :--- |
| `npm run dev` | Start Vite dev server + embedded API middleware on port `3000` |
| `npm run build` | Build production frontend bundle into `dist/` |
| `npm start` | Start Express production server (`tsx server.ts`) serving `dist/` and `/api/*` |
| `npm run typecheck` | Run `tsc --noEmit` (alias: `npm run lint`) |
| `npm test` | Run unit, SaptienPay, server API, and Firestore rules behavioral tests via `tsx --test` |
| `npm run lint:rules` | Lint `firestore.rules` with `@firebase/eslint-plugin-security-rules` |
| `npm run verify` | Run `typecheck`, `test`, and `lint:rules` together |

## Project Structure

```text
├── server.ts                          # Express entry point (API routes + SPA static serving)
├── firestore.rules                    # Firestore security rules (synced with DRAFT_firestore.rules)
├── firestore.rules.test.ts            # Behavioral rules & Dirty Dozen security tests
├── security_spec.md                   # Data invariants & adversarial payload spec
├── SECURITY_CHANGES.md                # Summary of hardening fixes & env vars
├── .env.example                       # Environment variable template (no real secrets)
└── src/
    ├── components/                    # Ordering, Kitchen KDS, Admin, SaptienPay, GST bill & PWA UI
    ├── data/seedMenu.ts               # Bengaluru canteen seed menu
    ├── hooks/usePWAInstall.ts         # PWA install prompt hook
    ├── server/
    │   ├── canteenServerPlugin.ts     # API routes (quote, verify, gateway, Cashfree, discounts)
    │   ├── canteenServerPlugin.test.ts
    │   └── durableStore.ts            # Persistent session/UTR/ledger/rate-limit store
    ├── services/canteenContext.tsx    # Firebase Auth, Firestore sync, checkout & portal state
    └── utils/                         # Pure logic, UPI/card validators, API client, QR & tests
```

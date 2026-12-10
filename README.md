# Saptien · SAPTHAGIRI NPS UNIVERSITY Campus Canteen

A mobile-first campus canteen pre-ordering PWA with three linked websites:

| Website | Route | Who it is for |
| --- | --- | --- |
| **Student Ordering** | `/` (or `/order`) | Students & faculty — menu, cart, pickup slots, tokens, live order tracker |
| **Kitchen KDS** | `/kitchen` | Kitchen staff — live order queue, prep timers, stock toggles, reject + refund |
| **Payment & Admin** | `/admin` | Admins — revenue, reconciliation, menu, staff roles, settings |

Orders are stored in **Cloud Firestore**, so an order placed on one phone appears in
the Kitchen website on any other device — usually in under a second.

---

## Why cross-device orders used to fail (and what changed)

1. **Demo accounts were pre-signed-in.** A fresh device was handed a fake local
   session, so `placeOrder` only wrote to `localStorage` and the kitchen never saw
   it. Demo sessions are now clearly labelled, kept on-device, and **cannot place
   orders** — they show a clear "sign in to order" message instead.
2. **Silent local-auth fallbacks.** Login/signup fell back to fake credentials when
   Firebase failed. They now surface a real, actionable error.
3. **Listener gaps.** Firestore listeners were only attached in some states, and
   `if (!snapshot.empty)` guards kept stale cache data forever. Listeners now
   attach for every signed-in user and replace state unconditionally.
4. **Writes that never reached the server.** Cancel, reject, no-show, "clear all
   orders" and staff-role changes are now real Firestore transactions.
5. **Token counter.** Tokens are allocated inside a transaction with
   `lastToken + 1` (rules enforce it), so two phones can never share a token.

## Setup

```bash
npm install            # dependencies
cp .env.example .env   # optional: Cashfree / API token
npm run dev            # http://localhost:3000  (bound to 0.0.0.0)
```

Production-style run (Vite build + Express API server for refunds):

```bash
npm run build && npm start
```

## Firebase

The app talks to the Firebase project in `firebase-applet-config.json`
(`dogwood-factor-xlxdt`, named Firestore database `ai-studio-…`).

Checklist for a working multi-device setup:

1. **Authentication → Sign-in method**: enable **Email/Password** (and Google if
   you want one-tap sign-in).
2. **Authentication → Settings → Authorized domains**: add every domain you serve
   the app from (`localhost`, your Cloud Run host, any custom domain).
3. **Firestore**: the collections used are `users`, `menu`, `settings`, `slots`,
   `counters`, `orders`.
4. First admin: sign up with the campus/bootstrapped admin email — the profile
   document is created with the `admin` role, which unlocks the Admin portal.

### Deploy security rules

```bash
npx firebase-tools deploy --only firestore:rules
```

`firebase.json` + `.firebaserc` are already configured for that project.

## Security model (summary)

* **Firestore rules** (`firestore.rules`, covered by `firestore.rules.test.ts`):
  default deny, role gating for kitchen/admin, users can never self-assign a
  role, customers can cancel only while `placed`, slot seats move by exactly ±1
  per transaction, orders must satisfy `total == subtotal − discount` with
  bounded prices/quantities, tokens start at 101 and increment by one.
* **Payment API** (`src/server/canteenServerPlugin.ts`): refund/reconcile calls
  must come from the app's own origin (or present `CANTEEN_API_TOKEN`), order IDs
  are validated, and a gateway failure is reported as `failed` — never faked as
  "processed". Demo discrepancy rows are opt-in only.
* **No credentials in the UI.** Login screens no longer pre-fill or print
  passwords; staff accounts are promoted by email from the Admin → Roles tab.

## Testing with Cashfree (sandbox first)

1. Sign in at <https://merchant.cashfree.com> → **Developers → API keys** and copy
   the **sandbox** Client ID + Secret.
2. Put them in `.env` (server-side only — this file is git-ignored):

   ```bash
   CASHFREE_APP_ID="your_sandbox_client_id"
   CASHFREE_SECRET_KEY="your_sandbox_secret"
   CASHFREE_ENV="SANDBOX"
   ```

3. Restart the server (`npm run dev` / `npm start`).
4. Open the app → **Admin → Settings**: the *Payment gateway* chip should read
   **Cashfree connected · SANDBOX**. Switch **TEST_MODE** off to route the student
   checkout through the real Cashfree payment window.
5. Pay in the sandbox window (card `4111 1111 1111 1111`, any future expiry,
   CVV `123`; or UPI `testsuccess@gocash`). The order is only written **after**
   the server confirms the payment with Cashfree, and a failed confirmation is
   refunded automatically.
6. Cancelling or rejecting that order from Kitchen/Orders now issues a **real
   sandbox refund** — the UI shows the Cashfree refund id, or an honest failure.

`GET /api/health` reports whether the keys are loaded (`configured`, `environment`)
without exposing them. For **live** money: complete Cashfree KYC + bank account
setup, then set `CASHFREE_ENV="PRODUCTION"`, `CANTEEN_API_TOKEN` (a long random
string) and switch TEST_MODE off.

## Test accounts (self-service, no shared passwords)

Passwords are never pre-filled or stored in the repo — you create them once:

| Role | How to get access |
| --- | --- |
| **Admin** | Sign up at `/admin` with `jeevankingdimpu@gmail.com` (bootstrapped owner) — the profile is created with the admin role. |
| **Kitchen** | Sign up at `/kitchen` with a campus email (e.g. `chef.murugan@snpsu.edu.in`), then Admin → **Roles** → *Add Kitchen or Admin account* with that same email to promote it. |
| **Student** | Sign up at `/` with any college-style email (`@snpsu.edu.in`, `.edu`, `.ac.in`, …). |

Demo buttons on the sign-in screens ("Explore … demo") still exist for a quick
look, but they are **device-only** and cannot place real orders — that is the
whole point of the cross-device fix.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `APP_URL` | Public origin, trusted by the payment API guard |
| `CANTEEN_API_TOKEN` | Bearer token for machine-to-machine API calls (set before going live) |
| `CASHFREE_APP_ID` / `CASHFREE_SECRET_KEY` / `CASHFREE_ENV` | Server-only Cashfree refunds (`SANDBOX`/`PRODUCTION`) |
| `GEMINI_API_KEY` | Optional |

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on port 3000 |
| `npm run build` | Production build |
| `npm start` | Express server (static build + `/api` payment endpoints) |
| `npm run typecheck` / `npm run lint` | TypeScript checks |
| `npm test` | Unit + rules tests (`node:test` via `tsx`) |
| `npm run lint:rules` | Firestore rules lint |
| `npm run verify` | typecheck + tests + rules lint |

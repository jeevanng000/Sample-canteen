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

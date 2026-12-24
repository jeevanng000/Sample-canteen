# Saptien — Skip the Canteen Line

> **Fresh dosa. Zero queue. Built for SAPTHAGIRI NPS UNIVERSITY.**

Between lectures, nobody wants to spend ten minutes standing at the counter just to ask if the masala dosa is ready. **Saptien** turns the campus canteen into a calm, phone-first experience: pick your food, grab a 10-minute pickup slot, pay online, get a token (`#101+`), and walk up only when the kitchen calls it **Ready**.

---

## How a Campus Break Works

```text
  Student Phone                 Kitchen Screen                Counter
  ──────────────                ──────────────                ───────
  Browse menu
   └─ Pick a 10-min slot
       └─ Pay (SaptienPay UPI / Saptien Wallet / Test)
           └─ Get Token #101 ──▶ Pops up live in KDS
                                  └─ Cooking → Ready! ──▶ 🔔 Push alert
                                                            └─ Pick up & rate ★
```

Every order and wallet ledger entry lives in **Cloud Firestore**, so what happens on one phone shows up on the kitchen screen across the room in real time.

---

## Four Doorways, One App

| Doorway | Open It At | Who Walks In | What They Do |
| :--- | :--- | :--- | :--- |
| **Order** | `/` · `/order` · `/?studentOnly=1` | Students, lecturers, parents & visitors | Browse Bengaluru favorites, filter by dietary badges, book a quiet slot for a discount, pay with UPI or Saptien Wallet, track status, view wallet history, and rate meals. |
| **Kitchen** | `/kitchen` · `/?portal=kitchen` | Kitchen staff | Watch incoming tickets with urgency timers, accept or reject orders, top up wallets from counter cash, refund eligible orders to Saptien Wallet, manage stock, and print 80mm GST slips. |
| **Admin** | `/admin` · `/?portal=admin` | Canteen admins | Edit menu items and prices, assign staff roles, top up wallets, tune order rate limits, set merchant UPI / `testMode`, and reconcile daily payments. |
| **SaptienPay** | `/gateway` · `/pay` · `/?portal=gateway` | Hosted checkout | Launch signed UPI payment sessions, handle UPI QR / UPI ID payments, verify receipts, and inspect the gateway ledger. |

> **Just exploring?** Demo buttons let you click around locally without touching live orders or Firestore.

---

## What Makes Saptien Tick

- **Open to everyone** — Students, lecturers, parents, and visitors can sign up and order with any valid email (Student/Staff ID is optional). Kitchen and admin portals stay strictly locked to authorized staff.
- **Honest menu & smart slots** — Dietary badges (`Vegan`, `High Protein`, `Spicy`), live stock checks, full-slot blocking, past-cutoff protection, and quiet-slot discounts that gently spread out the rush.
- **Built-in order guardrails** — Every order moves cleanly along `placed → preparing → ready → collected` (or `cancelled`, `rejected`, `no_show`). Students can only cancel while `placed`; finished orders can't be rewritten.
- **Simple, campus-ready payments** — **SaptienPay** (live UPI QR / UPI ID, HMAC-SHA256 signed with UTR replay protection), **Saptien Wallet** (counter cash top-ups, instant checkout, and one-tap idempotent refunds to wallet), plus **Test mode** for local demos.
- **Ready-to-run counter tools** — Low-stock warnings, quick restock steppers, printable thermal GST tax bills (`2.5% CGST + 2.5% SGST`), Ready notifications, and 1–5★ feedback.
- **Installable like an app** — Built as a PWA (`vite-plugin-pwa`) so anyone can pin Saptien right to their phone home screen.

---

## Under the Hood

| Layer | Built With |
| :--- | :--- |
| **UI & Styling** | React 19, Vite 8, TypeScript, Tailwind CSS v4, `lucide-react`, `motion` |
| **Server & Payments API** | Express 4 (`server.ts`) + `src/server/canteenServerPlugin.ts` |
| **Session & Ledger Store** | `src/server/durableStore.ts` (single-instance atomic JSON file, Redis REST for multi-instance, or in-memory for tests) |
| **Auth & Live Data** | Firebase Auth + Cloud Firestore |

---

## Run It in 60 Seconds

```bash
git clone https://github.com/jeevanng000/Sample-canteen.git
cd Sample-canteen
npm ci --legacy-peer-deps        # reproducible install; legacy peer mode handles TypeScript 7 peer ranges
cp .env.example .env             # add your own secrets — never commit .env
npm run dev                      # starts Vite + API on http://localhost:3000

# production-style run (builds dist/ frontend + dist/server.js API bundle):
npm run build && npm start
```

### Optional MCP Client

The REST API is also available to MCP clients through a read-only stdio bridge.
Start the app with `npm run dev`, then configure your MCP client to launch the
repository's `tsx` executable directly. The bridge exposes only
`get_canteen_api_health` and `validate_customer_email`; it does not expose order,
payment, wallet, or staff write operations. Do not start it through `npm run` in
an MCP client because npm writes a banner to stdout.

Set `SAPTIEN_API_BASE_URL` if the API is not at `http://127.0.0.1:3000`. For
example, a Claude Desktop server entry can use:

```json
{
  "mcpServers": {
    "saptien-canteen": {
      "command": "/absolute/path/to/Sample-canteen/node_modules/.bin/tsx",
      "args": ["/absolute/path/to/Sample-canteen/src/mcp/server.ts"],
      "env": {
        "SAPTIEN_API_BASE_URL": "http://127.0.0.1:3000"
      }
    }
  }
}
```

### Connecting Your Firebase Project

1. In **Firebase Console → Authentication → Sign-in method**, turn on **Email/Password** (and **Google** if desired).
2. Under **Authentication → Settings → Authorized domains**, add `localhost` and any hosted URL you deploy to.
3. Make sure your database matches `firebase-applet-config.json` (collections: `users`, `menu`, `settings`, `merchant_payout`, `slots`, `counters`, `presence`, `orders`, `wallets`, `wallet_txns`).
4. Push the security rules:
   ```bash
   npx firebase-tools deploy --only firestore:rules
   ```

---

## The Safety Net (Plain English)

Most campus apps trust whatever the browser sends. Saptien doesn't:

- **Real menu prices only** — `POST /api/orders/quote` calculates totals from the live menu and issues a 15-minute HMAC-signed `quoteToken` (verified on payment/session calls), and `firestore.rules` double-checks price, name, availability, unique item IDs, integer amounts, and stock on every order line (`0..7`, max 8 items).
- **No fake "paid" receipts** — `POST /api/gateway/sessions` reads `testMode` from trusted server settings (never trusting the browser). Live orders require `sp_pay_live_*` or paired `wal_pay_*` payment IDs; `test_*` and `sp_pay_test_*` are blocked whenever live mode is on. (Direct live-UPI refunds credit the customer's Saptien Wallet; they do not trigger an automated bank/PSP reversal.)
- **Safe Saptien Wallet** — Balances live in `/wallets/{uid}` (whole INR rupees, never negative). Customers can only read their own wallet and debit it atomically when paired with a matching order and `/wallet_txns/{txnId}` record. Only Kitchen/Admin can top up wallets or issue idempotent `wal_ref_<orderId>` refunds.
- **No stock tampering** — Students cannot edit `/menu/{itemId}` directly; only `kitchen` and `admin` staff update stock.
- **No silent admin promotions** — Users can't change their own role, spoof someone else's email, or access staff portals without permission.
- **Scoped server tokens** — `CANTEEN_API_TOKEN` only grants `health:read` and `reconcile:run`, never full admin power.

Want the full breakdown? Read [`security_spec.md`](./security_spec.md) and [`SECURITY_CHANGES.md`](./SECURITY_CHANGES.md).

---

## Key Environment Variables

Set these in the AI Studio **Secrets** panel or your server `.env` (never prefix secrets with `VITE_`, and do not set any `CASHFREE_*` variables):

| Variable | AI Studio / Demo Value | Notes |
| :--- | :--- | :--- |
| `ALLOWED_ORIGINS` | *(empty)* | Extra comma-separated origins (no trailing slash) only if CORS fails |
| `SAPTIEN_ADMIN_EMAIL` | owner's login email | Verified bootstrap admin email so the owner can open `/admin` |
| `SAPTIEN_KITCHEN_EMAIL` | *(empty)* | Optional bootstrap kitchen email |
| `ALLOWED_EMAIL_DOMAINS` | *(empty)* | Empty = open ordering for any valid email (students, lecturers, parents, visitors) |
| `SAPTIEN_PAYMENT_API_SECRET` | random string (≥ 16 chars) | Required HMAC signing secret; production fails closed (`503`) if missing/short |
| `CANTEEN_API_TOKEN` | random string | Scoped server-to-server token (`health:read`, `reconcile:run` — never full admin) |
| `CANTEEN_RECONCILE_TOKEN` | *(empty or random)* | Optional dedicated token for `POST /api/reconcile` |
| `CANTEEN_HEALTH_TOKEN` | *(empty or random)* | Optional dedicated token for detailed `GET /api/health` |
| `SAPTIEN_STORE_BACKEND` | `memory` | Use `memory` on AI Studio; `file` (single host) or `redis` (multi-instance) in production |
| `SAPTIEN_STATE_FILE` | `.saptien-server-state.json` | Used only when `SAPTIEN_STORE_BACKEND=file` |
| `REDIS_REST_URL` | *(empty)* | Optional Upstash/Redis REST URL |
| `REDIS_REST_TOKEN` | *(empty)* | Optional Upstash/Redis REST token |
| `REDIS_STATE_KEY` | `saptien:server_state:v2` | Optional Redis key name (defaults to `saptien:server_state:v2` if empty) |
| `SAPTIEN_LOCAL_DEMO_MODE` | `true` | `true` for classroom/AI Studio demos; `false` when live Firebase settings are used |

> **Do not set:** `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` (removed — SaptienPay + Saptien Wallet only), or any secret prefixed with `VITE_`.

---

## Commands You'll Actually Use

```bash
npm run dev         # App + API on http://localhost:3000
npm run build       # Build frontend into dist/ and server into dist/server.js
npm start           # Run compiled production Express server (node dist/server.js)
npm run typecheck   # TypeScript check (alias: npm run lint)
npm test            # Logic, SaptienPay, Wallet, API & behavioral Firestore rules tests
npm run lint:rules  # Check firestore.rules with ESLint security plugin
npm run verify      # Run typecheck + test + lint:rules in one go
```

> **Optional real Firestore Emulator rules testing:** `firestore.rules.test.ts` runs fast behavioral and static checks without Java or Firebase Emulator dependencies. If you deploy changes outside AI Studio, you can additionally test `firestore.rules` against the live emulator by installing `@firebase/rules-unit-testing` and running `npx firebase emulators:exec --only firestore "npm test"`.

> **Multi-instance deployments:** `SAPTIEN_STORE_BACKEND=file` is for **single-instance** servers only. Set `SAPTIEN_STORE_BACKEND=redis` with `REDIS_REST_URL` and `REDIS_REST_TOKEN` whenever running multiple instances (Redis errors fail loudly rather than falling back to local disk). Set `TRUST_PROXY=true` only when running behind a trusted reverse proxy so rate limiting reads the client IP accurately.

---

## Map of the Repo

```text
server.ts                     Express entry point (API + built app)
firestore.rules               Database security rules (synced with DRAFT_firestore.rules)
firestore.rules.test.ts       Automated checks against adversarial writes
security_spec.md              Plain rules & Dirty Dozen attack scenarios
SECURITY_CHANGES.md           Hardening changelog & setup guide
.env.example                  Safe template for server variables

src/
├── components/               Ordering, Wallet, Kitchen KDS, Admin, SaptienPay, GST bill & PWA UI
├── data/seedMenu.ts          Bengaluru canteen starter menu
├── hooks/usePWAInstall.ts    Home-screen install prompt
├── server/
│   ├── canteenServerPlugin.ts  Quoting, payment verification, gateway, wallet & reconciliation API
│   └── durableStore.ts         Persistent session, UTR, ledger, wallet & rate-limit storage
├── services/canteenContext.tsx Auth, live Firestore sync, wallet & checkout flow
└── utils/                    Pure rules, UPI checks, QR generator, API client & tests
```

---

*Built to make short college breaks taste better and move faster.*

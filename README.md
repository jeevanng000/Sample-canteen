<<<<<<< HEAD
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
=======
# Saptien · Campus Canteen Pre-Ordering Web App

**Saptien** is a mobile-first campus canteen pre-ordering web application built for **Sapthagiri NPS University (Bengaluru)**. Students and faculty can browse everyday local Bengaluru tiffin and meals, pick a 10-minute pickup slot, pay online, get a live **Token Number (`#101+`)**, receive a **Browser Push Notification** the moment their food is marked **Ready**, and rate their meal experience.

---

## Why Saptien?

College canteen breaks are short. Saptien eliminates long counter queues and kitchen bottlenecks by connecting **Students**, **Kitchen Staff**, and **Canteen Admins** in real time across phones and tablets:

```text
Browse Menu  →  Add to Cart  →  Pick Pickup Slot  →  Pay  →  Token #101  →  Live Status  →  Rate ★
                                                                             ├─ Placed
                                                                             ├─ Preparing (Pulsing Live)
                                                                             ├─ Ready (Push Alert + 20m Counter Window)
                                                                             └─ Collected
```

---

## 3 Portals in 1 Unified App

You can switch between all three websites using the top **3-in-1 Prototype Switcher Bar**, or open each portal directly via URL:

| Portal | URL Path | Who Uses It | What You Can Do |
| :--- | :--- | :--- | :--- |
| **1. Student Ordering** | `/` or `/?studentOnly=1` | Students & Faculty | Browse local Bengaluru menu, filter by *Pure Veg / Non-Veg* & dietary badges (*Vegan, High Protein, Spicy*), pick a pickup slot, pay, track live 0–100% ETA, receive Ready push alerts, print 80mm GST Token bills, and rate orders 1–5★. |
| **2. Kitchen KDS & Printer** | `/?portal=kitchen` | Kitchen Staff | View incoming orders sorted by *Start Cooking In* urgency, accept/reject orders, advance `Placed → Preparing → Ready → Collected`, monitor **Low Stock (`< 5 left`)** warnings, adjust live unit counts, and print 80mm thermal GST token slips. |
| **3. Payment & Admin Console** | `/?portal=admin` | Canteen Admin | Manage menu items & pricing, configure per-hour/per-30-min order rate limits, inspect daily revenue & category breakdowns, and run 1-click **Cashfree Payment & Refund Reconciliation**. |

> **Classroom Testing Tip (Student-Only QR Code):**
> Click **Class QR** in the top bar to display a scannable QR code (`/?studentOnly=1`). Students scanning this QR on their phones are locked strictly to the **Student Ordering Website** (hiding Kitchen and Admin controls), and all orders sync live across every phone in the classroom.

---

## Instant Demo Accounts (For Testing)

You can sign in with any university email ending in **`.edu`** or **`.ac.in`** (e.g. `name@snpsu.edu.in`), or use the **1-Tap Demo Login** buttons on the login screen:

| Role | Email / Login ID | Staff / Student ID | Authentication |
| :--- | :--- | :--- | :--- |
| **Student (Demo)** | `ananya.r@snpsu.edu.in` | `CS23B018` | Firebase Auth (`@snpsu.edu.in`) *(or 1-tap Demo Login)* |
| **Kitchen Staff** | `chef.murugan@snpsu.edu.in` | `SAP-KIT-101` | Server-hashed (`scrypt` / `SAPTIEN_KITCHEN_PASSCODE` / First-Run Claim) |
| **Canteen Admin** | `jeevankingdimpu@gmail.com` | `SAP-ADM-001` | Server-hashed (`scrypt` / `SAPTIEN_ADMIN_PASSCODE` / First-Run Claim) |

---

## Key Features

### 1. Local Bengaluru Campus Menu & Dietary Badges
- Everyday campus favorites across **Dosa & Idli**, **Rice & Meals**, **Snacks & Vada**, and **Beverages** (*Benne Masala Dosa, Thatte Idli with Benne & Podi, Akki Rotti, Crispy Maddur Vada, Chow Chow Bath, Bisi Bele Bath, Donne Chicken Biryani, Filter Kaapi*, etc.).
- Subtle **Vegan**, **High Protein**, and **Spicy** badges on every dish card so students can make quick dietary choices at a glance.
- Translucent **iOS / macOS Frosted-Glass Theme** with **System / Light / Dark** mode switching.

### 2. Smart Pickup Slots, Rush Meter & Safeguards
- **Prevents Bad Orders**: Automatically blocks sold-out items, full pickup slots, past cutoff times, and per-item quantity overflows (`max 9` per item).
- **Live Canteen Rush Meter**: Classifies upcoming 10-minute slots as **Calm**, **Busy**, or **Packed** and applies an automatic **₹3 Quiet-Slot Campus Discount**.

### 3. Live Order Tracking & Browser Push Notifications
- **Pulsing Live Kitchen Indicator**: Orders in the `Preparing` state display a subtle amber pulsing animation and a 0–100% progress bar (*About to be accepted → Order accepted → Preparing → Prepared*).
- **Browser Push Notification (`Preparing → Ready`)**: Triggers a native browser push notification + audio chime + in-app alert banner the exact moment Kitchen marks an order **Ready for Collection**.
- **Customer Experience Feedback Modal**: Automatically prompts customers to rate their order (**1–5 stars**, quick highlight tags like *Hot & Fresh* or *Fast Prep Time*, and optional kitchen notes) once their order reaches the **Ready** state.

### 4. Kitchen Inventory Alerts & 80mm Thermal GST Bill
- **Low-Stock Warning Badge (`< 5 units`)**: Kitchen KDS highlights any dish with fewer than 5 units remaining (`Low Stock · X left` / `Out of Stock · 0 left`) with `-1`, `+1`, and `+10 Batch` quick restock steppers.
- **Physical 80mm GST Tax Invoice & Token Slip**: Generates a printable thermal bill with **2.5% CGST + 2.5% SGST** breakdown, Invoice Number, and 4-digit Counter Pickup PIN.
- **Payment, Cancellation & Refund Terms Popup**: Built-in smooth modal detailing RBI-compliant UPI/Card rules, instant 100% Cashfree refunds on unstarted (`Placed`) or kitchen-rejected orders, and the 20-minute counter pickup policy.

---

## Quick Start (Run Locally)

### Prerequisites
- **Node.js** `v18+` (or `v20+` recommended)
- **npm** or **bun**

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables (Optional for Local Sandbox)
Copy `.env.example` to `.env` if you want to connect live Cashfree PG credentials:
```bash
cp .env.example .env
```

### 3. Start the App
For development with the Express cross-phone sync API + Vite:
```bash
npm start
```
Then open **[http://localhost:3000](http://localhost:3000)** in your browser.

---

## Running Automated Tests & Type Checks

Saptien decouples core canteen business rules into pure, unit-tested TypeScript functions (`src/utils/canteenLogic.ts`) and verifies Firestore security invariants (`firestore.rules.test.ts`):

```bash
# Run all 24 unit & security rules tests
npx tsx --test src/utils/canteenLogic.test.ts firestore.rules.test.ts

# Run TypeScript type checking
npm run lint

# Build production bundle
npm run build
```

---

## Connecting Cashfree Payments (Sandbox or Production)

Saptien includes backend Express routes in `server.ts` for Cashfree order creation, refunds, and daily settlement reconciliation:

1. Create a merchant account at **[cashfree.com](https://www.cashfree.com/)** and open **Payment Gateway → Developers → API Keys**.
2. Add your keys to `.env` (or your Cloud Run / hosting secrets panel) — **never** put secret keys in frontend code:
   ```env
   CASHFREE_APP_ID="YOUR_CASHFREE_APP_ID"
   CASHFREE_SECRET_KEY="YOUR_CASHFREE_SECRET_KEY"
   CASHFREE_ENV="SANDBOX" # Change to "PRODUCTION" when going live
   ```
3. In the **Admin Console (`/?portal=admin`)**, toggle **Test Mode OFF** when you are ready to switch from instant simulated campus checkout to live Cashfree PG sessions.

---

## Project Structure

```text
├── src/
│   ├── components/
│   │   ├── AuthScreen.tsx             # College email login, signup & 1-tap demo accounts
│   │   ├── CustomerMenuView.tsx       # Bengaluru menu, dietary badges, slot picker & side cart
│   │   ├── CustomerOrdersView.tsx     # Live ETA bar, pulsing preparing state, push & rating trigger
│   │   ├── CustomerProfileView.tsx    # Student profile, stats & past order quick-reorder
│   │   ├── KitchenQueueView.tsx       # Kitchen KDS, start-cooking timers & <5 unit stock alerts
│   │   ├── AdminDashboardView.tsx     # Menu CRUD, rate limits & Cashfree reconciliation
│   │   ├── OrderFeedbackModal.tsx     # 1–5★ customer rating modal on 'ready' orders
│   │   ├── PaymentTermsModal.tsx      # Smooth popup for payment, cancellation & refund T&Cs
│   │   ├── PhysicalGstBillModal.tsx   # Printable 80mm GST invoice & token slip
│   │   └── ClassroomQrModal.tsx       # Scannable student-only QR code for classroom testing
│   ├── data/
│   │   └── seedMenu.ts                # Local Bengaluru canteen seed menu & initial unit stock
│   ├── services/
│   │   └── canteenContext.tsx         # Firebase Auth, Firestore + Express cross-phone live sync
│   └── utils/
│       ├── canteenLogic.ts            # Pure business logic (pricing, slots, GST, push, ratings)
│       └── canteenLogic.test.ts       # Unit test suite (node:test)
├── firestore.rules                    # Strict RBAC & schema validation rules for Firestore
├── server.ts                          # Express server: cross-phone order sync & Cashfree API routes
└── README.md                          # Project documentation
```
>>>>>>> origin/main

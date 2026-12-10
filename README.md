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

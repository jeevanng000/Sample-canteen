# Build prompt: harden, scale and monetise the Saptien canteen PWA

> Paste everything below the line into AI Studio as a single prompt.

---

You are a senior full-stack engineer working on an existing, **already-deployed** campus canteen Progressive Web App ("Saptien"). Do not rewrite it from scratch — evolve it surgically, keeping the architecture it already has.

## 1. Current state (verify this yourself before changing anything)

**Stack:** React 19 + TypeScript + Vite 8 + Tailwind 4, Firebase Auth, Cloud Firestore, a custom Vite dev server plugin (`src/server/canteenServerPlugin.ts`) providing `/api/health` and Cashfree endpoints. Deployed as a PWA (vite-plugin-pwa / Workbox). Tests run with `node:test` via `npx tsx --test`.

**Key files**
- `src/services/canteenContext.tsx` — the single app context: auth, Firestore listeners (`menu`, `slots`, `orders`, `users`, `presence`), server-first writes, cart, order placement, feedback, settings. ~2000 lines.
- `src/utils/canteenLogic.ts` — pure business logic, 60+ exported helpers (slot capacity, urgency, quiet-slot discount, rate limits, inventory clamping, stock deduction, payments terms, presence counting). Has a paired test file.
- `src/utils/cashfreeClient.ts` — Cashfree client helpers.
- `src/server/canteenServerPlugin.ts` — server endpoints: Cashfree order creation/session, HMAC-signed server session tokens, scrypt password helpers.
- `firestore.rules` + `DRAFT_firestore.rules` — **byte-identical copies, enforced by a test**. Rules encode real invariants: money math, ±1 seat invariant on slot booking capacity, feedback bounds, inventory key allow-lists, presence ownership. `npx eslint firestore.rules` must stay at 0.
- `src/components/` — `CustomerMenuView`, `CustomerOrdersView`, `CustomerProfileView`, `KitchenQueueView`, `AdminDashboardView`, `AuthScreen`, `OrderFeedbackModal`, `PaymentTermsModal`, `PhysicalGstBillModal`, `LiveOrderBottomTracker`, skeletons.
- Three portals on one SPA: customer (`/`), kitchen, admin.

**What already works:** realtime cross-device order sync, role-based auth (customer/kitchen/admin), slot booking with capacity caps, live "N students online" presence counter (30 s heartbeat / 90 s stale window), order feedback + ratings, inventory counts with cart clamping, school-domain signup restriction, hardened Firestore rules.

**Known weaknesses (confirmed in the code — fix these)**
1. **Menu photos are base64 data URLs stored inside the menu document** (`FileReader.readAsDataURL`, up to 2.5 MB). Firestore documents cap at 1 MiB, so large uploads fail outright, and every menu read downloads every image byte. This is the single biggest correctness + cost bug.
2. **Unbounded list reads** — `getDocs(collection(db,'orders'))` and similar load whole collections; no pagination, no `limit()`, no cursor.
3. **No composite indexes declared**; queries like orders-by-user-ordered-by-time will fail at scale.
4. **Cashfree is not end-to-end** — order creation exists but there is **no webhook handler, no signature verification, no idempotency key, no refund path, and no reconciliation**. Payment status must never be trusted from the client.
5. **No error telemetry** — failures land in `console` only.
6. **Aggregate counts are recomputed client-side** on every screen instead of being denormalised counters.
7. **No data lifecycle** — finished orders, presence rows and stale sessions accumulate forever.

## 2. Non-negotiable constraints

- **Do not break the rules contract.** `firestore.rules` and `DRAFT_firestore.rules` stay byte-identical; every rule change must keep the existing invariants (money fields recomputed server-side, ±1 slot capacity, `hasOnly` allow-lists). Update `firestore.rules.test.ts` when assertions change.
- **Keep the security posture:** no plaintext or stored passwords, no persistent demo sessions, **no client-trusted prices** — the server recomputes totals from menu documents on every order and every payment.
- Every phase must leave the repo green: `npx tsc --noEmit`, the full test suite, `npx eslint firestore.rules`, `npm run build`.
- Never commit secrets. Cashfree keys come from env only (`CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`, `APP_URL`, `CANTEEN_API_TOKEN`). Client bundle must contain zero API secrets.
- Preserve the mobile-first UI and the three existing portals. New UI must match the existing glass/rounded design language and stay accessible (labels, `aria-live` on changing counts).
- Small, reviewable commits with a one-line rationale each. No drive-by refactors of working code.

## 3. Work in five phases, in this order

### Phase 0 — Audit first, change nothing
Map the code: list every Firestore collection, every read/write path, every listener, every API endpoint. Report: document size risks, query shapes that need indexes, duplicated client-side aggregation, and any place where the client computes money. Produce a short table of findings with file:line references. **Wait for approval before Phase 1.**

### Phase 1 — Storage and scale (Firestore done right)
- **Move images to Firebase Storage.** Upload menu photos to `gs://…/menu/{itemId}/{hash}.webp`, store only the download URL + a `photoPath` in the doc, serve resized variants (Firebase Resize Images extension or client-side canvas downscale to ≤1280 px / WebP). Migrate existing base64 docs with a one-off script that is safe to re-run. Add Storage rules: public read, admin-only write, 5 MB cap, `image/*` only.
- **Cap document sizes.** Enforce ≤ 1 MiB per doc in rules where feasible (`request.resource.data.size() < …`); assert in tests.
- **Paginate everything.** Orders: `orderBy('createdAt','desc')` + `limit(20)` + `startAfter` cursor, with a "load more" affordance and a stable skeleton. Kitchen queue: bound to today's active statuses only.
- **Declare composite indexes** in `firestore.indexes.json`; ship the file and document the deploy command.
- **Denormalise counters.** Keep `slots/{slotId}.bookedCount` correct via a transaction (never `increment` without a guard) and add `stats/daily` docs updated in the same transaction as order status changes; UI reads the counter, not a full scan.
- **Lifecycle.** Add TTL policies: presence rows expire, `sessions`, and archive orders older than N months to a cold collection or export bucket. Presence cleanup must be server-side (scheduled function), not reliant on the tab closing.
- **Offline-first.** Confirm persistence is enabled, queue order placement while offline, and show an honest "queued, will send when back online" state instead of a failure toast.

### Phase 2 — Cashfree, end to end, provably safe
- **Server-side order creation only.** `POST /api/payments/create` → server re-reads the cart's menu items, recomputes subtotal + quiet-slot discount + GST, ignores any price sent by the client, writes an `orders/{id}` doc with `status: 'awaiting_payment'` and a server-generated `paymentOrderId`, then calls Cashfree `POST /pg/orders`. Store `cashfreeOrderId` and an **idempotency key** (derived from orderId) — a retried request must never create two payments.
- **Webhook handler** `POST /api/payments/webhook`: verify the `x-webhook-signature` HMAC-SHA256 over the raw body with `CASHFREE_SECRET_KEY` using a **timing-safe compare**, reject unsigned/mismatched requests with 401, be idempotent on `payment_id`, and only then transition the order state machine:
  `awaiting_payment → paid → preparing → ready → collected`, plus `cancelled`, `refunded`, `payment_failed`.
  Illegal transitions must throw, not silently pass — encode them as a pure function in `canteenLogic.ts` with tests covering every edge including duplicate and out-of-order webhooks.
- **Reconciliation:** a scheduled job that polls Cashfree for orders stuck in `awaiting_payment` older than 15 minutes and settles or cancels them. On any disagreement, log loudly and surface in the admin dashboard.
- **Refunds:** admin-triggered, server-only, recording `refundId`, amount, reason, and who authorised it. Never refund more than captured.
- **Front end:** never mark an order paid from the redirect alone — subscribe to the Firestore doc and show a "confirming payment…" state until the webhook lands. Handle the drop-off case (user closes Cashfree page) with the reconciliation job, not a timeout in the UI.
- **Test mode in SANDBOX**, with a documented sandbox card; add an in-app banner when `CASHFREE_ENV=SANDBOX`.
- **Tests:** signature verification (valid, tampered body, wrong key, replay), state-machine transitions, price-tampering rejection, idempotent double-webhook, refund overrun.

### Phase 3 — Operations and trust
- **Error telemetry** (Sentry or Firebase Crashlytics for web) with PII scrubbing, plus a `/api/health` that reports Firestore reachability and Cashfree reachability.
- **CI**: typecheck, unit tests, **rules unit tests against the emulator**, build. Rules changes that fail tests must block merge.
- **Backups**: scheduled Firestore export to a Cloud Storage bucket; document the restore drill.
- **Admin observability screen**: today's revenue, failed payments, stuck orders, average prep time, top items, peak hours — all read from the denormalised counters, no collection scans.

### Phase 4 — SQL, but only where it earns its place
**Recommendation to implement: do NOT migrate transactional storage to SQL.** Firestore's realtime listeners are what make the kitchen screen and the online counter work, and swapping the OLTP store while payments are landing doubles the risk for no user-visible gain. Instead:
- Keep Firestore as the source of truth for orders/menu/users/presence.
- Add a **read-only analytics mirror**: nightly (or streaming) export of `orders` to BigQuery (native Firestore→BigQuery extension), or Postgres if the school already runs one. Reporting, exports, GST summaries and academic-year trend queries hit SQL; the app never does.
- If you ever do need relational OLTP, the trigger is a real requirement (multi-tenant billing, complex joins, strong cross-entity transactions), not "SQL feels safer". Document that decision in `docs/architecture.md` with the trade-offs, and stop there.

### Phase 5 — Deliverables
- All of the above merged behind clean commits, repo green.
- `docs/architecture.md`: data model, collection/index inventory, payment lifecycle diagram, decision log (Firestore vs BigQuery, image storage, denormalised counters).
- A short `UPGRADE.md` with the exact commands the operator must run: rules deploy, indexes deploy, Storage rules deploy, Storage CORS, env vars, scheduled function deploy, webhook URL to paste into the Cashfree dashboard, and a rollback path.
- A final report: what changed, what was measured (doc sizes before/after, reads per screen before/after), what is still risky.

## 4. Definition of done

- Menu load no longer transfers image bytes through Firestore; no document can exceed 1 MiB.
- Every list view is paginated; no unbounded `getDocs` remains on a user-facing path.
- A tampered price, a forged webhook, a replayed webhook, and a double-submitted order all fail closed — each with a passing test.
- An order can only reach `paid` through a verified server-side event.
- `npx tsc --noEmit`, full tests, `npx eslint firestore.rules`, `npm run build` all pass at every commit.
- `docs/architecture.md` and `UPGRADE.md` are written and accurate to the code.

Start by outputting the Phase 0 audit only. Do not modify files until I approve the findings.

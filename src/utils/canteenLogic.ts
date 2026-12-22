export type UserRole = 'customer' | 'kitchen' | 'admin';

export type OrderStatus =
  | 'placed'
  | 'preparing'
  | 'ready'
  | 'collected'
  | 'cancelled'
  | 'rejected'
  | 'no_show';

export type RefundStatus = 'none' | 'pending' | 'processing' | 'processed' | 'failed';

export type OrderType = 'takeaway' | 'dine_in';

export type DietaryBadge = 'Vegan' | 'High Protein' | 'Spicy';

export interface MenuItem {
  id: string;
  name: string;
  price: number;
  category: 'Dosa & Idli' | 'Rice & Meals' | 'Snacks & Vada' | 'Beverages';
  photo: string;
  isVeg: boolean;
  dietaryBadge?: DietaryBadge;
  description: string;
  prepTimeMinutes: number;
  available: boolean;
  /** Optional stock count; the app falls back to a default when absent. */
  inventoryCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type RateLimitWindowMinutes = 30 | 60;

export type PaymentVerificationStatus = 'pending_utr' | 'verified' | 'sandbox';

export interface CanteenSettings {
  isOpen: boolean;
  openTime: string; // "08:00"
  closeTime: string; // "20:00"
  ordersPerSlot: number; // default 4
  noShowMinutes: number; // default 20
  quietSlotDiscount: number; // default 3
  testMode: boolean; // default true
  rateLimitWindowMinutes?: RateLimitWindowMinutes; // 30 (per 30 mins) or 60 (per hour), default 60
  maxOrdersPerWindow?: number; // customizable order cap per window, default 30
  merchantName?: string;
  merchantUpiId?: string;
  merchantBranch?: string;
  merchantGstin?: string;
  merchantFssai?: string;
  merchantPhone?: string;
  liveUpiEnabled?: boolean;
  requireUtrOnLiveUpi?: boolean;
}

export interface SlotInfo {
  slotId: string; // e.g. "2026-10-23_12:10"
  dateStr: string; // "2026-10-23"
  timeStr: string; // "12:10"
  label: string; // "12:10 PM"
  bookedCount: number;
  capacity: number;
  isFull: boolean;
  isPastCutoff: boolean;
  loadRatio: number; // bookedCount / capacity
  qualifiesForQuietDiscount: boolean;
  discountAmount: number;
}

export interface OrderItemSnapshot {
  itemId: string;
  name: string;
  price: number;
  quantity: number;
  isVeg: boolean;
  prepTimeMinutes: number;
}

export interface CanteenOrder {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  studentStaffId: string;
  tokenNumber: number;
  dateStr: string;
  orderType: OrderType;
  tableNumber: string;
  slotTime: string; // "12:30"
  slotId: string; // "2026-10-23_12:30"
  items: OrderItemSnapshot[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  status: OrderStatus;
  paymentMode: 'test' | 'saptienpay' | 'wallet';
  paymentId: string;
  upiUtr?: string;
  paymentVerificationStatus?: PaymentVerificationStatus;
  paymentChannelLabel?: string;
  merchantUpiId?: string;
  refundStatus: RefundStatus;
  refundId?: string;
  refundReason?: string;
  maxPrepTimeMinutes: number;
  // Optional post-order rating (Order Feedback modal)
  feedbackRating?: number;
  feedbackTags?: string[];
  feedbackComment?: string;
  feedbackSubmittedAtMs?: number;
  customerGender?: UserGender;
  readyAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PendingPaidOrderSync {
  orderId: string;
  userId: string;
  userEmail: string;
  userName: string;
  studentStaffId: string;
  orderType: OrderType;
  tableNumber: string;
  slotId: string;
  slotTime: string;
  dateStr: string;
  items: OrderItemSnapshot[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  maxPrepTimeMinutes: number;
  paymentMode: 'saptienpay' | 'test';
  paymentId: string;
  sessionId: string;
  upiUtr?: string;
  paymentChannelLabel?: string;
  merchantUpiId?: string;
  paymentVerificationStatus: PaymentVerificationStatus;
  createdAtMs: number;
  lastError?: string;
  attempts: number;
}

export type RushLevel = 'Calm' | 'Busy' | 'Packed';

export interface RushMeterResult {
  level: RushLevel;
  occupancyPercent: number;
  totalBooked: number;
  totalCapacity: number;
  nextSlotsCount: number;
  summary: string;
}

export interface StartCookingUrgency {
  startCookingTimeStr: string;
  minutesUntilStart: number;
  urgency: 'green' | 'amber' | 'red';
  countdownLabel: string;
}

export type WalletTxnType = 'credit' | 'debit';
export type WalletTxnReason = 'topup' | 'refund' | 'order_payment' | 'adjustment';

export interface WalletAccount {
  uid: string;
  balance: number; // integer INR rupees >= 0
  currency: 'INR';
  updatedAtMs: number;
  lastTxnId?: string;
}

export interface WalletTxn {
  id: string;
  uid: string;
  type: WalletTxnType;
  amount: number; // positive integer INR rupees >= 1
  reason: WalletTxnReason;
  orderId?: string;
  tokenNumber?: number;
  createdAtMs: number;
  createdBy: string; // staff uid, user uid, or "kitchen"/"system"
  note: string;
}

export function evaluateWalletPayment(balance: number, totalAmount: number): {
  canPay: boolean;
  safeBalance: number;
  safeTotal: number;
  shortfall: number;
  message: string | null;
} {
  const safeBalance = Math.max(0, Math.floor(Number(balance) || 0));
  const safeTotal = Math.max(1, Math.round(Number(totalAmount) || 0));
  if (safeBalance >= safeTotal) {
    return { canPay: true, safeBalance, safeTotal, shortfall: 0, message: null };
  }
  const shortfall = safeTotal - safeBalance;
  return {
    canPay: false,
    safeBalance,
    safeTotal,
    shortfall,
    message: `Wallet balance ₹${safeBalance} — need ₹${shortfall} more. Pay with UPI or ask the counter to top up.`,
  };
}

export function isOrderRefundableToWallet(
  order: Pick<CanteenOrder, 'status' | 'refundStatus' | 'totalAmount'> | null | undefined
): boolean {
  if (!order) return false;
  if (order.refundStatus === 'processed') return false;
  if ((Number(order.totalAmount) || 0) <= 0) return false;
  return ['placed', 'preparing', 'ready', 'cancelled', 'rejected'].includes(order.status);
}

export function buildWalletTxnLabel(txn: Pick<WalletTxn, 'reason' | 'tokenNumber' | 'note'>): string {
  const tokenPart =
    typeof txn.tokenNumber === 'number' && txn.tokenNumber > 0
      ? ` · Order #T-${txn.tokenNumber}`
      : '';
  if (txn.reason === 'refund') return `Refund${tokenPart}`;
  if (txn.reason === 'order_payment') return `Order payment${tokenPart}`;
  if (txn.reason === 'topup') return txn.note?.trim() || 'Counter top-up';
  return txn.note?.trim() || 'Wallet adjustment';
}

export interface PaymentLedgerRecord {
  paymentRefId: string;
  orderId: string;
  tokenNumber: number;
  customerEmail: string;
  paymentMode: 'saptienpay' | 'wallet' | 'test';
  capturedAmount: number;
  paymentStatus: 'SUCCESS' | 'REFUNDED' | 'FAILED';
  refundedAmount: number;
  capturedAt: string;
  notes?: string;
}

export interface ReconciliationRow {
  orderId: string;
  tokenNumber: number;
  customerEmail: string;
  slotTime: string;
  orderStatus: OrderStatus;
  paymentMode: 'saptienpay' | 'wallet' | 'test';
  dbAmount: number;
  paymentRefId: string | null;
  gatewayCapturedAmount: number | null;
  gatewayStatus: string | null;
  refundStatus: RefundStatus;
  reconciliationStatus:
    | 'MATCHED'
    | 'AMOUNT_MISMATCH'
    | 'MISSING_IN_LEDGER'
    | 'MISSING_IN_DB'
    | 'REFUND_MISMATCH';
  discrepancyNote: string;
}

/**
 * Validates any standard email address so students, lecturers, parents, and
 * visitors can sign up, sign in, and place orders without domain restrictions.
 */
export function isValidEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length < 5 || normalized.length > 160) return false;
  return /^[^\s@]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(normalized);
}

/**
 * Kept for backwards compatibility with existing imports.
 * Ordering is now open to all valid email addresses (not restricted to campus domains).
 */
export function isValidCollegeEmail(email: string): boolean {
  return isValidEmail(email);
}

/**
 * Maps Firebase Authentication error codes to friendly, actionable messages.
 * Keeping this pure makes it unit-testable and keeps the Auth screen free of
 * raw Firebase error strings (e.g. "Firebase: Error (auth/operation-not-allowed).").
 */
export function describeFirebaseAuthError(error: unknown): string {
  let rawCode = '';
  let rawMessage = '';
  if (typeof error === 'string') {
    rawCode = error;
  } else if (error && typeof error === 'object') {
    const candidate = error as { code?: unknown; message?: unknown };
    rawCode = typeof candidate.code === 'string' ? candidate.code : '';
    rawMessage = typeof candidate.message === 'string' ? candidate.message : '';
  }
  const normalized = rawCode.trim().toLowerCase();
  switch (normalized) {
    case 'auth/operation-not-allowed':
      return 'Email & password sign-in is not enabled for this app yet. In the Firebase Console open Authentication → Sign-in method and enable “Email/Password”, then reload this page.';
    case 'auth/unauthorized-domain':
      return 'This website’s domain is not authorized. In the Firebase Console open Authentication → Settings → Authorized domains, add it, then reload.';
    case 'auth/invalid-email':
      return 'That does not look like a valid email address. Please check and try again.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/weak-password':
      return 'Please choose a stronger password (at least 6 characters).';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email. Switch to “Log In” instead.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/user-mismatch':
      return 'Incorrect email or password. Please try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a minute and try again.';
    case 'auth/network-request-failed':
      return 'Network error — check your connection and try again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled before it finished.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.';
    case 'auth/requires-recent-login':
      return 'For security, please sign in again to continue.';
    case '':
      return rawMessage.trim() || 'Something went wrong signing in. Please try again.';
    default:
      return rawMessage.trim() || `Sign-in failed (${normalized}). Please try again.`;
  }
}

// ---------------------------------------------------------------------------
// Live "students online" presence
// ---------------------------------------------------------------------------

/** How often each open tab refreshes its heartbeat (ms). */
export const PRESENCE_HEARTBEAT_MS = 30_000;

/** A tab is counted as online while its heartbeat is this fresh (ms). */
export const PRESENCE_STALE_MS = 90_000;

export interface PresenceRecord {
  /** Presence doc id (uid + stable per-tab id). */
  id: string;
  /** Portal the tab is sitting on. */
  portal: string;
  role: 'customer' | 'kitchen' | 'admin';
  /** Last heartbeat, epoch ms. */
  lastSeenMs: number;
}

/**
 * Builds a stable-per-tab presence id. The tab id lives in sessionStorage so a
 * reload keeps the same identity, while two tabs count as two viewers.
 */
export function buildPresenceId(uid: string, tabId: string): string {
  const safeUid = String(uid || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60);
  const safeTab = String(tabId || 'tab').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return `p_${safeUid}_${safeTab}`;
}

/**
 * Counts students currently browsing the ordering website. Kitchen/admin tabs and
 * stale heartbeats (closed tab, sleeping phone, dead battery) are excluded, so the
 * number reflects people who can actually order right now.
 */
export function countStudentsOnline(
  records: PresenceRecord[],
  nowMs: number,
  staleMs: number = PRESENCE_STALE_MS
): { total: number; ordering: number; otherPortals: number } {
  let ordering = 0;
  let otherPortals = 0;
  const seen = new Set<string>();

  for (const record of records) {
    if (!record || !record.id) continue;
    // De-duplicate per uid+tab identity in case a listener delivers twice.
    if (seen.has(record.id)) continue;
    seen.add(record.id);

    if (record.role === 'kitchen' || record.role === 'admin') continue;
    const lastSeen = Number(record.lastSeenMs);
    if (!Number.isFinite(lastSeen) || nowMs - lastSeen > staleMs) continue;

    if (record.portal === 'order') ordering += 1;
    else otherPortals += 1;
  }

  return { total: ordering, ordering, otherPortals };
}

export function getTodayDateStr(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseTimeToMinutes(timeStr: string): number {
  const [hh, mm] = timeStr.split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(hh) || Number.isNaN(mm)) return 0;
  return hh * 60 + mm;
}

export function formatMinutesToTimeStr(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatTime12Hour(timeStr: string): string {
  const total = parseTimeToMinutes(timeStr);
  const hh24 = Math.floor(total / 60);
  const mm = total % 60;
  const period = hh24 >= 12 ? 'PM' : 'AM';
  const hh12 = hh24 % 12 === 0 ? 12 : hh24 % 12;
  return `${hh12}:${String(mm).padStart(2, '0')} ${period}`;
}

/**
 * Evaluates quiet-slot discount across upcoming slots:
 * "when any upcoming slot is 75% full, slots at 25% or less get an admin-set discount (default ₹3)."
 */
export function evaluateQuietSlotDiscounts(
  upcomingSlots: Array<{ slotId: string; bookedCount: number; capacity: number }>,
  configuredDiscount: number
): Record<string, number> {
  const safeDiscount = Math.max(0, Number(configuredDiscount) || 0);
  const anyPeakSlot = upcomingSlots.some((slot) => {
    const cap = Math.max(1, slot.capacity);
    return slot.bookedCount / cap >= 0.75;
  });

  const result: Record<string, number> = {};
  for (const slot of upcomingSlots) {
    const cap = Math.max(1, slot.capacity);
    const ratio = slot.bookedCount / cap;
    if (anyPeakSlot && ratio <= 0.25 && slot.bookedCount < cap) {
      result[slot.slotId] = safeDiscount;
    } else {
      result[slot.slotId] = 0;
    }
  }
  return result;
}

/**
 * Generates 10-minute pickup slots for today within canteen opening hours,
 * starting at least 10 minutes from `now`.
 */
export function generatePickupSlots(
  settings: CanteenSettings,
  slotBookingsMap: Record<string, number>,
  now: Date = new Date()
): SlotInfo[] {
  const dateStr = getTodayDateStr(now);
  const openMins = parseTimeToMinutes(settings.openTime || '08:00');
  const closeMins = parseTimeToMinutes(settings.closeTime || '20:00');
  const currentMins = now.getHours() * 60 + now.getMinutes();

  // Minimum ready-by time is at least 10 minutes from now, rounded up to next 10-min boundary
  const minCutoffMins = Math.ceil((currentMins + 10) / 10) * 10;

  // If current time is outside opening hours (e.g. late night test), still show upcoming slots for the canteen window
  // so students/evaluators can pre-book for the canteen window, while clearly marking cutoff rules.
  const effectiveStart =
    minCutoffMins <= closeMins - 10 ? Math.max(openMins, minCutoffMins) : openMins;

  const rawSlots: Array<{
    slotId: string;
    dateStr: string;
    timeStr: string;
    bookedCount: number;
    capacity: number;
    isPastCutoff: boolean;
  }> = [];

  const capacity = Math.max(1, settings.ordersPerSlot || 4);

  for (let m = effectiveStart; m <= closeMins; m += 10) {
    if (m < openMins) continue;
    const timeStr = formatMinutesToTimeStr(m);
    const slotId = `${dateStr}_${timeStr}`;
    const bookedCount = slotBookingsMap[slotId] || 0;
    rawSlots.push({
      slotId,
      dateStr,
      timeStr,
      bookedCount,
      capacity,
      isPastCutoff: false,
    });
  }

  const discountMap = evaluateQuietSlotDiscounts(
    rawSlots.map((s) => ({
      slotId: s.slotId,
      bookedCount: s.bookedCount,
      capacity: s.capacity,
    })),
    settings.quietSlotDiscount ?? 3
  );

  return rawSlots.map((s) => {
    const isFull = s.bookedCount >= s.capacity;
    const loadRatio = s.bookedCount / s.capacity;
    const discountAmount = discountMap[s.slotId] || 0;
    return {
      ...s,
      label: formatTime12Hour(s.timeStr),
      isFull,
      loadRatio,
      qualifiesForQuietDiscount: discountAmount > 0,
      discountAmount,
    };
  });
}

/**
 * Calculates the Rush Meter from the load of the next 3 upcoming slots:
 * Calm (< 40%), Busy (40% - 74%), Packed (>= 75%).
 */
export function calculateRushMeter(slots: SlotInfo[]): RushMeterResult {
  const nextThree = slots.slice(0, 3);
  if (nextThree.length === 0) {
    return {
      level: 'Calm',
      occupancyPercent: 0,
      totalBooked: 0,
      totalCapacity: 0,
      nextSlotsCount: 0,
      summary: 'No active upcoming slots right now',
    };
  }

  const totalBooked = nextThree.reduce((sum, s) => sum + s.bookedCount, 0);
  const totalCapacity = nextThree.reduce((sum, s) => sum + s.capacity, 0);
  const ratio = totalCapacity > 0 ? totalBooked / totalCapacity : 0;
  const occupancyPercent = Math.min(100, Math.round(ratio * 100));

  let level: RushLevel = 'Calm';
  let summary = 'Quick pickup — minimal queue across the next 30 mins';

  if (ratio >= 0.75) {
    level = 'Packed';
    summary = 'High demand in the next 3 slots — pick a quiet slot for ₹3 off';
  } else if (ratio >= 0.4) {
    level = 'Busy';
    summary = 'Moderate kitchen load across the next 3 pickup slots';
  }

  return {
    level,
    occupancyPercent,
    totalBooked,
    totalCapacity,
    nextSlotsCount: nextThree.length,
    summary,
  };
}

/**
 * Calculates authoritative order totals from Firestore menu items (never trusting cart prices).
 * Enforces max 9 quantity per item and skips unavailable/sold-out items.
 */
export function computeAuthoritativeOrderSnapshot(
  cartQuantities: Record<string, number>,
  authoritativeMenu: MenuItem[],
  serverDiscount: number
): {
  items: OrderItemSnapshot[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  maxPrepTimeMinutes: number;
  skippedSoldOutNames: string[];
} {
  const menuById = new Map(authoritativeMenu.map((item) => [item.id, item]));
  const items: OrderItemSnapshot[] = [];
  const skippedSoldOutNames: string[] = [];

  for (const [itemId, rawQty] of Object.entries(cartQuantities)) {
    const qty = Math.min(9, Math.max(0, Math.floor(Number(rawQty) || 0)));
    if (qty <= 0) continue;
    const menuItem = menuById.get(itemId);
    if (!menuItem) continue;
    if (!menuItem.available) {
      skippedSoldOutNames.push(menuItem.name);
      continue;
    }
    items.push({
      itemId: menuItem.id,
      // Snapshot values are clamped to the same bounds the security rules
      // enforce, so a malformed menu doc can never block a real order.
      name: String(menuItem.name).slice(0, 160),
      price: Math.min(5000, Math.max(1, Math.round(Number(menuItem.price) || 0))),
      quantity: qty,
      isVeg: Boolean(menuItem.isVeg),
      prepTimeMinutes: Math.min(
        120,
        Math.max(1, Math.round(Number(menuItem.prepTimeMinutes) || 10))
      ),
    });
  }

  // Everything is an integer in rupees. The security rules recompute
  // subtotal == sum(price * quantity) and total == subtotal - discount, so a
  // fractional value here would be rejected at write time, not silently rounded.
  const subtotal = items.reduce(
    (sum, item) => sum + Math.round(Number(item.price)) * Math.round(Number(item.quantity)),
    0
  );
  const maxPrepTimeMinutes = items.reduce(
    (max, item) => Math.max(max, item.prepTimeMinutes),
    0
  );
  // Discount is capped by the subtotal, the configured quiet-slot ceiling (500)
  // and a ₹1 floor on the payable total — exactly what the rules validate.
  const safeDiscount =
    subtotal > 1
      ? Math.min(subtotal - 1, 500, Math.max(0, Math.round(Number(serverDiscount) || 0)))
      : 0;
  const totalAmount = subtotal - safeDiscount;

  return {
    items,
    subtotal,
    discount: safeDiscount,
    totalAmount,
    maxPrepTimeMinutes,
    skippedSoldOutNames,
  };
}

/**
 * Kitchen card calculation:
 * "Start cooking at" time = ready-by minus the longest prep time among its items, with a countdown.
 * Card colour: green (plenty of time, > 5 min), amber (under 5 min, 1..5 min), red (start now or late, <= 0 min).
 */
export function calculateStartCookingUrgency(
  slotTimeStr: string,
  maxPrepTimeMinutes: number,
  now: Date = new Date()
): StartCookingUrgency {
  const readyByMins = parseTimeToMinutes(slotTimeStr);
  const prep = Math.max(1, maxPrepTimeMinutes || 10);
  const startCookingMins = readyByMins - prep;
  const startCookingTimeStr = formatMinutesToTimeStr(startCookingMins);

  const currentMins = now.getHours() * 60 + now.getMinutes();
  const minutesUntilStart = startCookingMins - currentMins;

  let urgency: 'green' | 'amber' | 'red' = 'green';
  let countdownLabel = `in ${minutesUntilStart} min`;

  if (minutesUntilStart <= 0) {
    urgency = 'red';
    countdownLabel =
      minutesUntilStart === 0
        ? 'Start cooking now'
        : `${Math.abs(minutesUntilStart)} min overdue`;
  } else if (minutesUntilStart <= 5) {
    urgency = 'amber';
    countdownLabel = `Start in ${minutesUntilStart} min`;
  }

  return {
    startCookingTimeStr: formatTime12Hour(startCookingTimeStr),
    minutesUntilStart,
    urgency,
    countdownLabel,
  };
}

/**
 * Checks whether an order in 'ready' status has exceeded the configurable no-show timeout.
 * "an order left in 'ready' for 20 minutes becomes 'no_show' automatically (no refund)."
 */
export function isOrderExpiredNoShow(
  order: Pick<CanteenOrder, 'status' | 'readyAtMs'>,
  noShowMinutes: number,
  nowMs: number = Date.now()
): boolean {
  if (order.status !== 'ready' || !order.readyAtMs) return false;
  const thresholdMs = Math.max(1, noShowMinutes || 20) * 60 * 1000;
  return nowMs - order.readyAtMs >= thresholdMs;
}

/**
 * Reconciles paid orders in our database vs. SaptienPay & Saptien Wallet records.
 */
export function reconcileOrdersWithGateway(
  dbOrders: CanteenOrder[],
  ledgerRecords: PaymentLedgerRecord[]
): ReconciliationRow[] {
  const rows: ReconciliationRow[] = [];
  const byOrderId = new Map(ledgerRecords.map((p) => [p.orderId, p]));
  const seenOrderIds = new Set<string>();

  for (const order of dbOrders) {
    seenOrderIds.add(order.id);
    const rec = byOrderId.get(order.id);

    if (!rec) {
      rows.push({
        orderId: order.id,
        tokenNumber: order.tokenNumber,
        customerEmail: order.userEmail,
        slotTime: order.slotTime,
        orderStatus: order.status,
        paymentMode: order.paymentMode,
        dbAmount: order.totalAmount,
        paymentRefId: null,
        gatewayCapturedAmount: null,
        gatewayStatus: null,
        refundStatus: order.refundStatus,
        reconciliationStatus: 'MISSING_IN_LEDGER',
        discrepancyNote: 'Order recorded in DB without a matching SaptienPay / Wallet record',
      });
      continue;
    }

    const shouldBeRefunded = order.status === 'cancelled' || order.status === 'rejected';
    if (shouldBeRefunded && rec.paymentStatus !== 'REFUNDED' && order.refundStatus !== 'processed') {
      rows.push({
        orderId: order.id,
        tokenNumber: order.tokenNumber,
        customerEmail: order.userEmail,
        slotTime: order.slotTime,
        orderStatus: order.status,
        paymentMode: order.paymentMode,
        dbAmount: order.totalAmount,
        paymentRefId: rec.paymentRefId,
        gatewayCapturedAmount: rec.capturedAmount,
        gatewayStatus: rec.paymentStatus,
        refundStatus: order.refundStatus,
        reconciliationStatus: 'REFUND_MISMATCH',
        discrepancyNote: `Order ${order.status} in DB — wallet refund pending`,
      });
      continue;
    }

    if (rec.capturedAmount !== order.totalAmount) {
      rows.push({
        orderId: order.id,
        tokenNumber: order.tokenNumber,
        customerEmail: order.userEmail,
        slotTime: order.slotTime,
        orderStatus: order.status,
        paymentMode: order.paymentMode,
        dbAmount: order.totalAmount,
        paymentRefId: rec.paymentRefId,
        gatewayCapturedAmount: rec.capturedAmount,
        gatewayStatus: rec.paymentStatus,
        refundStatus: order.refundStatus,
        reconciliationStatus: 'AMOUNT_MISMATCH',
        discrepancyNote: `DB total ₹${order.totalAmount} vs recorded ₹${rec.capturedAmount}`,
      });
      continue;
    }

    rows.push({
      orderId: order.id,
      tokenNumber: order.tokenNumber,
      customerEmail: order.userEmail,
      slotTime: order.slotTime,
      orderStatus: order.status,
      paymentMode: order.paymentMode,
      dbAmount: order.totalAmount,
      paymentRefId: rec.paymentRefId,
      gatewayCapturedAmount: rec.capturedAmount,
      gatewayStatus: rec.paymentStatus,
      refundStatus: order.refundStatus,
      reconciliationStatus: 'MATCHED',
      discrepancyNote: 'Verified match',
    });
  }

  for (const rec of ledgerRecords) {
    if (!seenOrderIds.has(rec.orderId)) {
      rows.push({
        orderId: rec.orderId,
        tokenNumber: rec.tokenNumber,
        customerEmail: rec.customerEmail,
        slotTime: '--:--',
        orderStatus: 'placed',
        paymentMode: rec.paymentMode,
        dbAmount: 0,
        paymentRefId: rec.paymentRefId,
        gatewayCapturedAmount: rec.capturedAmount,
        gatewayStatus: rec.paymentStatus,
        refundStatus: 'none',
        reconciliationStatus: 'MISSING_IN_DB',
        discrepancyNote: rec.notes || 'Payment captured in SaptienPay/Wallet with no matching order',
      });
    }
  }

  return rows;
}

export interface OrderEtaProgress {
  progressPercent: number; // 0 to 100
  stageKey: 'about_to_accept' | 'accepted' | 'preparing' | 'prepared' | 'collected';
  stageTitle: string;
  nextStepLabel: string;
  etaMinutes: number;
  etaLabel: string;
  activeStepIndex: number; // 0..3 for [About to be accepted, Order accepted, Preparing, Prepared]
}

/**
 * Computes delivery-app style live ETA and 0-100% full-filling progress bar state
 * across: "About to be accepted" -> "Order accepted" -> "Preparing" -> "Prepared".
 */
export function calculateOrderEtaAndProgress(
  order: Pick<
    CanteenOrder,
    'status' | 'slotTime' | 'maxPrepTimeMinutes' | 'createdAtMs' | 'updatedAtMs'
  >,
  now: Date = new Date()
): OrderEtaProgress {
  const nowMs = now.getTime();
  const currentMins = now.getHours() * 60 + now.getMinutes();
  const slotMins = parseTimeToMinutes(order.slotTime);
  const rawRemainingToSlot = slotMins - currentMins;
  const fallbackPrep = Math.max(2, order.maxPrepTimeMinutes || 8);

  if (order.status === 'ready') {
    return {
      progressPercent: 100,
      stageKey: 'prepared',
      stageTitle: 'Prepared · Ready for pickup at counter',
      nextStepLabel: 'Completed — pick up with your token number',
      etaMinutes: 0,
      etaLabel: 'Ready now · 0 min',
      activeStepIndex: 3,
    };
  }

  if (order.status === 'collected') {
    return {
      progressPercent: 100,
      stageKey: 'collected',
      stageTitle: 'Order Collected',
      nextStepLabel: 'Enjoy your meal!',
      etaMinutes: 0,
      etaLabel: 'Completed',
      activeStepIndex: 3,
    };
  }

  const etaMinutes =
    rawRemainingToSlot > 0 && rawRemainingToSlot <= 90
      ? rawRemainingToSlot
      : fallbackPrep;

  if (order.status === 'preparing') {
    const elapsedPrepMins = Math.max(0, (nowMs - (order.updatedAtMs || order.createdAtMs)) / 60000);
    const prepRatio = Math.min(1, elapsedPrepMins / Math.max(1, fallbackPrep));
    const progressPercent = Math.min(92, Math.max(58, Math.round(58 + prepRatio * 34)));
    const remainingPrep = Math.max(1, Math.min(etaMinutes, Math.ceil(fallbackPrep - elapsedPrepMins)));

    return {
      progressPercent,
      stageKey: 'preparing',
      stageTitle: 'Order accepted · Preparing now',
      nextStepLabel: 'Next: Prepared & ready at counter',
      etaMinutes: remainingPrep,
      etaLabel: `ETA ${remainingPrep} min${remainingPrep === 1 ? '' : 's'}`,
      activeStepIndex: 2,
    };
  }

  // status === 'placed'
  const elapsedSincePlacedSec = Math.max(0, (nowMs - order.createdAtMs) / 1000);
  if (elapsedSincePlacedSec < 90) {
    const earlyPct = Math.min(28, Math.max(12, Math.round(12 + (elapsedSincePlacedSec / 90) * 16)));
    return {
      progressPercent: earlyPct,
      stageKey: 'about_to_accept',
      stageTitle: 'Order is about to be accepted',
      nextStepLabel: 'Next: Order accepted → Preparing → Prepared',
      etaMinutes,
      etaLabel: `ETA ${etaMinutes} min${etaMinutes === 1 ? '' : 's'}`,
      activeStepIndex: 0,
    };
  }

  const acceptedPct = Math.min(48, Math.max(32, Math.round(32 + Math.min(16, elapsedSincePlacedSec / 60))));
  return {
    progressPercent: acceptedPct,
    stageKey: 'accepted',
    stageTitle: 'Order accepted · Queued for kitchen prep',
    nextStepLabel: 'Next: Preparing → Prepared',
    etaMinutes,
    etaLabel: `ETA ${etaMinutes} min${etaMinutes === 1 ? '' : 's'}`,
    activeStepIndex: 1,
  };
}

export type CanteenPortal = 'order' | 'kitchen' | 'admin' | 'gateway';

/**
 * Checks whether the current URL is in "Student Website Only" classroom mode
 * (`?studentOnly=1`, `?studentOnly=true`, or `?mode=student`).
 * When active, the 3-in-1 Prototype switcher bar and Kitchen/Admin portals are hidden
 * so students scanning the classroom QR code can ONLY access the Student Ordering Website.
 */
export function isStudentOnlyMode(search: string = '', hash: string = ''): boolean {
  const params = new URLSearchParams(search || '');
  const studentOnlyParam = params.get('studentOnly')?.toLowerCase();
  const modeParam = params.get('mode')?.toLowerCase();
  if (
    studentOnlyParam === '1' ||
    studentOnlyParam === 'true' ||
    modeParam === 'student'
  ) {
    return true;
  }

  const hashQueryIdx = (hash || '').indexOf('?');
  if (hashQueryIdx !== -1) {
    const hashParams = new URLSearchParams(hash.slice(hashQueryIdx + 1));
    const hStudentOnly = hashParams.get('studentOnly')?.toLowerCase();
    const hMode = hashParams.get('mode')?.toLowerCase();
    if (hStudentOnly === '1' || hStudentOnly === 'true' || hMode === 'student') {
      return true;
    }
  }
  return false;
}

/**
 * Builds the public shareable Student-Only URL for the classroom QR code.
 * Automatically converts `localhost`, `127.0.0.1`, and private `ais-dev-*` preview hosts
 * to the public `ais-pre-*` Shared App URL so every student in class can scan and open it on their phone.
 */
export function buildStudentOnlyClassroomUrl(origin: string): string {
  const fallbackSharedOrigin =
    'https://ais-pre-fhyiowbxmdbhjsxaduccsa-763214530749.asia-northeast1.run.app';
  const rawOrigin = (origin || fallbackSharedOrigin).trim().replace(/\/+$/, '');
  if (
    !rawOrigin ||
    rawOrigin.includes('localhost') ||
    rawOrigin.includes('127.0.0.1')
  ) {
    return `${fallbackSharedOrigin}/?studentOnly=1`;
  }
  const publicOrigin = rawOrigin.replace('://ais-dev-', '://ais-pre-');
  return `${publicOrigin}/?studentOnly=1`;
}

/**
 * Resolves which standalone website portal is active from the URL pathname, query string, or hash:
 * 1. 'order'   -> Student Ordering Website (/, /?portal=order, /#order, /order)
 * 2. 'kitchen' -> Kitchen Preparation Website (/?portal=kitchen, /#kitchen, /kitchen)
 * 3. 'admin'   -> Payment Checking & Admin Website (/?portal=admin, /#admin, /admin, /payments)
 *
 * If `isStudentOnlyMode(search, hash)` is true, strictly returns `'order'`.
 */
export function resolvePortalFromPath(
  pathname: string,
  search: string = '',
  hash: string = ''
): CanteenPortal {
  if (isStudentOnlyMode(search, hash)) {
    return 'order';
  }

  const cleanPath = (pathname || '/').toLowerCase();
  const params = new URLSearchParams(search || '');
  const queryPortal = params.get('portal')?.toLowerCase();
  const cleanHash = (hash || '').replace(/^#\/?/, '').split('?')[0].toLowerCase();

  if (
    queryPortal === 'gateway' ||
    queryPortal === 'saptienpay' ||
    cleanHash === 'gateway' ||
    cleanHash === 'saptienpay' ||
    cleanPath.startsWith('/gateway') ||
    cleanPath === '/pay' ||
    cleanPath.startsWith('/pay/')
  ) {
    return 'gateway';
  }
  if (
    queryPortal === 'kitchen' ||
    cleanHash === 'kitchen' ||
    cleanPath.startsWith('/kitchen')
  ) {
    return 'kitchen';
  }
  if (
    queryPortal === 'admin' ||
    queryPortal === 'payment' ||
    queryPortal === 'payments' ||
    cleanHash === 'admin' ||
    cleanHash === 'payment' ||
    cleanHash === 'payments' ||
    cleanPath.startsWith('/admin') ||
    cleanPath.startsWith('/payment')
  ) {
    return 'admin';
  }
  return 'order';
}

/**
 * Returns a proxy-safe relative URL that always targets the root `/` path so no
 * static proxy, CDN, or service worker ever returns a 404 on deep reload.
 */
export function buildPortalRelativeUrl(portal: CanteenPortal): string {
  if (portal === 'gateway') return '/?portal=gateway';
  if (portal === 'kitchen') return '/?portal=kitchen';
  if (portal === 'admin') return '/?portal=admin';
  return '/';
}

/**
 * Builds a full shareable URL for one of the 3 canteen websites using the root query parameter
 * format (`/?portal=kitchen`, `/?portal=admin`) so opening it in a new tab never returns 404.
 */
export function buildPortalShareUrl(origin: string, portal: CanteenPortal): string {
  const cleanOrigin = (origin || '').replace(/\/+$/, '');
  return `${cleanOrigin}${buildPortalRelativeUrl(portal)}`;
}

/**
 * Checks whether the separate All-in-One Prototype Website mode is active
 * (`?prototype=1`, `?prototype=all`, `?portal=prototype`, `#prototype`, or `/prototype`).
 * Strictly returns `false` whenever Classroom Student-Only mode (`?studentOnly=1`) is set
 * so students cannot unlock Kitchen/Admin views by appending `&prototype=1`.
 */
export function isAllInOnePrototypeMode(
  search: string = '',
  hash: string = '',
  pathname: string = ''
): boolean {
  if (isStudentOnlyMode(search, hash)) {
    return false;
  }
  const params = new URLSearchParams(search || '');
  const protoParam = params.get('prototype')?.toLowerCase();
  const portalParam = params.get('portal')?.toLowerCase();
  if (
    protoParam === '1' ||
    protoParam === 'true' ||
    protoParam === 'all' ||
    portalParam === 'prototype'
  ) {
    return true;
  }

  const cleanPath = (pathname || '').toLowerCase();
  if (cleanPath.startsWith('/prototype')) {
    return true;
  }

  const cleanHash = (hash || '').replace(/^#\/?/, '').split('?')[0].toLowerCase();
  if (cleanHash === 'prototype') {
    return true;
  }

  const hashQueryIdx = (hash || '').indexOf('?');
  if (hashQueryIdx !== -1) {
    const hashParams = new URLSearchParams(hash.slice(hashQueryIdx + 1));
    const hProto = hashParams.get('prototype')?.toLowerCase();
    const hPortal = hashParams.get('portal')?.toLowerCase();
    if (hProto === '1' || hProto === 'true' || hProto === 'all' || hPortal === 'prototype') {
      return true;
    }
  }
  return false;
}

export function buildPrototypeRelativeUrl(portal?: CanteenPortal): string {
  if (!portal || portal === 'order') {
    return '/?prototype=1';
  }
  return `/?prototype=1&portal=${encodeURIComponent(portal)}`;
}

export function buildPrototypeHubUrl(origin: string, portal?: CanteenPortal): string {
  const cleanOrigin = (origin || '').trim().replace(/\/+$/, '');
  return `${cleanOrigin}${buildPrototypeRelativeUrl(portal)}`;
}

/**
 * Enforces strict role isolation across the portals:
 * - Ordering website ('order'): accessible to customers (and staff)
 * - Kitchen website ('kitchen'): strictly restricted to 'kitchen' and 'admin' roles
 * - Payment & Admin website ('admin'): strictly restricted to 'admin' role
 * - Standalone Gateway Console ('gateway'): strictly restricted to 'admin' role
 *   (students pay via the inline checkout modal, never the standalone gateway console)
 */
export function canUserAccessPortal(portal: CanteenPortal, role: UserRole): boolean {
  if (portal === 'gateway' || portal === 'admin') {
    return role === 'admin';
  }
  if (portal === 'kitchen') {
    return role === 'kitchen' || role === 'admin';
  }
  return role === 'customer' || role === 'kitchen' || role === 'admin';
}

export interface OrderHistoryItemAvailability {
  itemId: string;
  name: string;
  quantity: number;
  currentPrice: number;
  isVeg: boolean;
  available: boolean;
}

export interface OrderHistorySummary {
  order: CanteenOrder;
  itemAvailability: OrderHistoryItemAvailability[];
  availableItemCount: number;
  soldOutItemNames: string[];
  canReorder: boolean;
}

/**
 * Evaluates a student's order history against the live menu so the Student Profile
 * Order History section can display current stock availability and support 1-tap reordering
 * while skipping sold-out items.
 */
export function buildProfileOrderHistory(
  userOrders: CanteenOrder[],
  liveMenu: MenuItem[]
): OrderHistorySummary[] {
  const menuById = new Map(liveMenu.map((item) => [item.id, item]));
  const sorted = [...userOrders].sort((a, b) => b.createdAtMs - a.createdAtMs);

  return sorted.map((order) => {
    const soldOutItemNames: string[] = [];
    let availableItemCount = 0;

    const itemAvailability: OrderHistoryItemAvailability[] = order.items.map((it) => {
      const liveItem = menuById.get(it.itemId);
      const available = Boolean(liveItem && liveItem.available);
      if (available) {
        availableItemCount += 1;
      } else {
        soldOutItemNames.push(it.name);
      }
      return {
        itemId: it.itemId,
        name: liveItem ? liveItem.name : it.name,
        quantity: it.quantity,
        currentPrice: liveItem ? liveItem.price : it.price,
        isVeg: liveItem ? liveItem.isVeg : it.isVeg,
        available,
      };
    });

    return {
      order,
      itemAvailability,
      availableItemCount,
      soldOutItemNames,
      canReorder: availableItemCount > 0,
    };
  });
}

export interface PeakHourBannerState {
  isPeakDetected: boolean;
  discountAmount: number;
  headline: string;
  subtext: string;
  recommendedSlot: SlotInfo | null;
  peakSlots: SlotInfo[];
  quietSlots: SlotInfo[];
}

/**
 * Evaluates upcoming 10-minute pickup slots to generate a dynamic Peak Hour & Quiet-Slot
 * Discount alert banner for the Student Menu page.
 */
export function evaluatePeakHourAlertBanner(
  slots: SlotInfo[],
  quietSlotDiscount: number = 3
): PeakHourBannerState {
  const discountAmount = Math.max(0, Number(quietSlotDiscount) || 0);
  const peakSlots = slots.filter(
    (s) => s.capacity > 0 && s.bookedCount / s.capacity >= 0.75
  );
  const quietSlots = slots.filter(
    (s) =>
      !s.isFull &&
      (s.qualifiesForQuietDiscount ||
        (s.capacity > 0 && s.bookedCount / s.capacity <= 0.25))
  );

  const recommendedSlot = quietSlots[0] || slots.find((s) => !s.isFull) || null;
  const isPeakDetected = peakSlots.length > 0;

  if (isPeakDetected && recommendedSlot) {
    const firstPeak = peakSlots[0];
    const peakPct = Math.round((firstPeak.bookedCount / firstPeak.capacity) * 100);
    const quietLabels = quietSlots
      .slice(0, 3)
      .map((s) => s.label)
      .join(', ');

    return {
      isPeakDetected: true,
      discountAmount,
      headline: `Upcoming Peak Hour Alert (${firstPeak.label} is ${peakPct}% full) — Pick a Quiet Slot for ₹${discountAmount} Off!`,
      subtext: `Peak slot ${firstPeak.label} has ${firstPeak.bookedCount} of ${firstPeak.capacity} orders booked. Order for a quiet pickup slot (${quietLabels}) to skip the queue and get an automatic ₹${discountAmount} quiet-slot discount.`,
      recommendedSlot,
      peakSlots,
      quietSlots,
    };
  }

  return {
    isPeakDetected: false,
    discountAmount,
    headline: `Beat Campus Break-Hour Rush — Pre-order Early for a ₹${discountAmount} Quiet-Slot Discount`,
    subtext: recommendedSlot
      ? `Next low-crowd pickup window is ${recommendedSlot.label} (${recommendedSlot.bookedCount} of ${recommendedSlot.capacity} booked). When peak slots reach 75% capacity, slots ≤25% full automatically receive ₹${discountAmount} off.`
      : `When any upcoming slot reaches 75% capacity, slots at 25% or less automatically receive a ₹${discountAmount} quiet-slot discount.`,
    recommendedSlot,
    peakSlots,
    quietSlots,
  };
}

export type ThemePreference = 'system' | 'light' | 'dark';

export type UserGender = 'male' | 'female' | 'unspecified';

export type ThemePalette = 'mono' | 'rose';

export function normalizeUserGender(value: unknown): UserGender {
  if (value === 'male' || value === 'boy') return 'male';
  if (value === 'female' || value === 'girl') return 'female';
  return 'unspecified';
}

/**
 * Dual aesthetic theme resolver inside the same website:
 * - Girls (`female`) receive the sleek monochrome theme with Pink Accent detailing.
 * - Boys (`male`), staff, and unspecified users receive the sharp Black & White monochrome palette.
 */
export function resolveThemePalette(gender?: UserGender | null): ThemePalette {
  return gender === 'female' ? 'rose' : 'mono';
}

/**
 * Resolves the active 'light' or 'dark' theme from user preference ('system' by default)
 * and OS prefers-color-scheme media query.
 */
export function resolveEffectiveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): 'light' | 'dark' {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export const DEFAULT_KITCHEN_CREDENTIALS = {
  staffId: 'SAP-KIT-101',
  uniqueId: 'SAP-KIT-101',
  email: 'kitchen@saptien.local',
  fullName: 'Kitchen Staff',
} as const;

export const DEFAULT_ADMIN_CREDENTIALS = {
  staffId: 'SAP-ADM-001',
  uniqueId: 'SAP-ADM-001',
  email: 'admin@saptien.local',
  fullName: 'Canteen Administrator',
} as const;

export type MenuSortOption = 'featured' | 'price_asc' | 'price_desc' | 'prep_asc';

export interface MenuFilterCriteria {
  category: 'All' | MenuItem['category'];
  dietFilter: 'all' | 'veg' | 'non_veg';
  searchQuery: string;
  maxPrice?: number;
  maxPrepTime?: number;
  onlyAvailable?: boolean;
  sortBy?: MenuSortOption;
}

/**
 * Resolves a subtle dietary badge ('Vegan' | 'High Protein' | 'Spicy') for any menu item
 * so students can make informed dietary choices at a glance. Uses explicit `item.dietaryBadge`
 * when present, or deterministically infers the badge from dish attributes.
 */
export function resolveMenuItemDietaryBadge(
  item: Pick<MenuItem, 'id' | 'name' | 'description' | 'isVeg' | 'dietaryBadge'>
): DietaryBadge {
  if (
    item.dietaryBadge === 'Vegan' ||
    item.dietaryBadge === 'High Protein' ||
    item.dietaryBadge === 'Spicy'
  ) {
    return item.dietaryBadge;
  }

  const text = `${item.name} ${item.description}`.toLowerCase();

  if (!item.isVeg) {
    return 'High Protein';
  }
  if (
    /kempu|spicy|khara|masala dosa/i.test(text) &&
    !/chitranna/i.test(item.name)
  ) {
    return 'Spicy';
  }
  if (!/butter|benne|ghee|milk|curd|mosaranna|kaapi/i.test(text)) {
    return 'Vegan';
  }
  return 'High Protein';
}

/**
 * Pure helper for filtering and sorting canteen menu items across interactive controls
 * (category tabs, dietary filter, search input, price ceiling slider, prep time slider,
 * in-stock toggle, and sort order).
 */
export function filterAndSortMenuItems(
  menu: MenuItem[],
  criteria: MenuFilterCriteria
): MenuItem[] {
  const {
    category,
    dietFilter,
    searchQuery,
    maxPrice = Infinity,
    maxPrepTime = Infinity,
    onlyAvailable = false,
    sortBy = 'featured',
  } = criteria;

  const q = searchQuery.trim().toLowerCase();

  const filtered = menu.filter((item) => {
    if (category !== 'All' && item.category !== category) return false;
    if (dietFilter === 'veg' && !item.isVeg) return false;
    if (dietFilter === 'non_veg' && item.isVeg) return false;
    if (onlyAvailable && !item.available) return false;
    if (item.price > maxPrice) return false;
    if (item.prepTimeMinutes > maxPrepTime) return false;
    if (q) {
      const badge = resolveMenuItemDietaryBadge(item).toLowerCase();
      const matchesName = item.name.toLowerCase().includes(q);
      const matchesDesc = item.description.toLowerCase().includes(q);
      const matchesCat = item.category.toLowerCase().includes(q);
      const matchesBadge = badge.includes(q);
      if (!matchesName && !matchesDesc && !matchesCat && !matchesBadge) return false;
    }
    return true;
  });

  if (sortBy === 'price_asc') {
    return [...filtered].sort((a, b) => a.price - b.price);
  }
  if (sortBy === 'price_desc') {
    return [...filtered].sort((a, b) => b.price - a.price);
  }
  if (sortBy === 'prep_asc') {
    return [...filtered].sort((a, b) => a.prepTimeMinutes - b.prepTimeMinutes);
  }
  return filtered;
}

export interface CategorySalesMetric {
  category: MenuItem['category'];
  portionsSold: number;
  revenue: number;
  revenueSharePercent: number;
  itemCount: number;
  availableCount: number;
  totalItems: number;
  inStockItems: number;
}

/**
 * Computes real category-by-category sales and stock metrics from live orders and menu items.
 */
export function computeCategorySalesBreakdown(
  orders: CanteenOrder[],
  menu: MenuItem[]
): CategorySalesMetric[] {
  const categories: MenuItem['category'][] = [
    'Dosa & Idli',
    'Rice & Meals',
    'Snacks & Vada',
    'Beverages',
  ];

  const menuById = new Map(menu.map((m) => [m.id, m]));
  const stats = new Map<
    MenuItem['category'],
    { portionsSold: number; revenue: number; itemCount: number; availableCount: number }
  >();

  for (const cat of categories) {
    stats.set(cat, { portionsSold: 0, revenue: 0, itemCount: 0, availableCount: 0 });
  }

  for (const item of menu) {
    const entry = stats.get(item.category);
    if (entry) {
      entry.itemCount += 1;
      if (item.available) entry.availableCount += 1;
    }
  }

  const validOrders = orders.filter(
    (o) => o.status !== 'cancelled' && o.status !== 'rejected'
  );

  let totalRevenue = 0;

  for (const ord of validOrders) {
    for (const snap of ord.items) {
      const menuItem = menuById.get(snap.itemId);
      const cat: MenuItem['category'] = menuItem?.category || 'Dosa & Idli';
      const entry = stats.get(cat);
      if (entry) {
        const lineRev = snap.price * snap.quantity;
        entry.portionsSold += snap.quantity;
        entry.revenue += lineRev;
        totalRevenue += lineRev;
      }
    }
  }

  return categories.map((category) => {
    const entry = stats.get(category)!;
    const revenueSharePercent =
      totalRevenue > 0 ? Math.round((entry.revenue / totalRevenue) * 100) : 0;
    return {
      category,
      portionsSold: entry.portionsSold,
      revenue: entry.revenue,
      revenueSharePercent,
      itemCount: entry.itemCount,
      availableCount: entry.availableCount,
      totalItems: entry.itemCount,
      inStockItems: entry.availableCount,
    };
  });
}

export interface AccountRecord {
  uid: string;
  email: string;
  fullName: string;
  studentStaffId: string;
  role: UserRole;
}

export interface CustomerDetailSummary {
  uid: string;
  fullName: string;
  email: string;
  studentStaffId: string;
  role: UserRole;
  totalOrdersCount: number;
  activeOrdersCount: number;
  completedOrdersCount: number;
  cancelledOrRefundedCount: number;
  totalSpent: number;
  totalDiscountSaved: number;
  lastOrderToken: number | null;
  lastOrderSlot: string | null;
  lastOrderStatus: OrderStatus | null;
  orders: CanteenOrder[];
}

/**
 * Aggregates all registered users and orders so the Admin can inspect every customer
 * and all their details (ID, email, total spend, discounts saved, and full order history).
 */
export function buildCustomerDirectoryDetails(
  users: AccountRecord[],
  orders: CanteenOrder[]
): CustomerDetailSummary[] {
  const byKey = new Map<string, CustomerDetailSummary>();

  for (const u of users) {
    byKey.set(u.email.toLowerCase(), {
      uid: u.uid,
      fullName: u.fullName,
      email: u.email,
      studentStaffId: u.studentStaffId,
      role: u.role,
      totalOrdersCount: 0,
      activeOrdersCount: 0,
      completedOrdersCount: 0,
      cancelledOrRefundedCount: 0,
      totalSpent: 0,
      totalDiscountSaved: 0,
      lastOrderToken: null,
      lastOrderSlot: null,
      lastOrderStatus: null,
      orders: [],
    });
  }

  const sortedOrders = [...orders].sort((a, b) => b.createdAtMs - a.createdAtMs);

  for (const ord of sortedOrders) {
    const emailKey = ord.userEmail.toLowerCase();
    if (!byKey.has(emailKey)) {
      byKey.set(emailKey, {
        uid: ord.userId,
        fullName: ord.userName,
        email: ord.userEmail,
        studentStaffId: ord.studentStaffId,
        role: 'customer',
        totalOrdersCount: 0,
        activeOrdersCount: 0,
        completedOrdersCount: 0,
        cancelledOrRefundedCount: 0,
        totalSpent: 0,
        totalDiscountSaved: 0,
        lastOrderToken: null,
        lastOrderSlot: null,
        lastOrderStatus: null,
        orders: [],
      });
    }

    const entry = byKey.get(emailKey)!;
    entry.totalOrdersCount += 1;
    entry.orders.push(ord);

    if (entry.lastOrderToken === null) {
      entry.lastOrderToken = ord.tokenNumber;
      entry.lastOrderSlot = ord.slotTime;
      entry.lastOrderStatus = ord.status;
    }

    if (ord.status === 'placed' || ord.status === 'preparing' || ord.status === 'ready') {
      entry.activeOrdersCount += 1;
    } else if (ord.status === 'collected') {
      entry.completedOrdersCount += 1;
    } else {
      entry.cancelledOrRefundedCount += 1;
    }

    if (ord.status !== 'cancelled' && ord.status !== 'rejected') {
      entry.totalSpent += ord.totalAmount;
      entry.totalDiscountSaved += ord.discount || 0;
    }
  }

  return Array.from(byKey.values()).sort((a, b) => b.totalOrdersCount - a.totalOrdersCount);
}

/**
 * 3-IN-1 PROTOTYPE CONFIGURATION:
 * Keeping `PROTOTYPE_UNIFIED_MODE = true` surfaces the unified 3-Website Prototype Dock
 * so evaluators can switch between Student Ordering (/), Kitchen KDS (/?portal=kitchen),
 * and Admin & Payment Console (/?portal=admin) inside one shell.
 * Set `PROTOTYPE_UNIFIED_MODE = false` in production to deploy the 3 websites as
 * strictly isolated standalone applications (the dock disappears; each portal is
 * reached through its own URL only).
 */
export const PROTOTYPE_UNIFIED_MODE = true;

export interface PrototypePortalMeta {
  id: CanteenPortal;
  stepNumber: number;
  label: string;
  subtitle: string;
  defaultRole: UserRole;
  routeHint: string;
}

export const PROTOTYPE_PORTALS: PrototypePortalMeta[] = [
  {
    id: 'order',
    stepNumber: 1,
    label: 'Student Ordering',
    subtitle: 'Pre-Order & Token Bill',
    defaultRole: 'customer',
    routeHint: '/',
  },
  {
    id: 'kitchen',
    stepNumber: 2,
    label: 'Kitchen KDS & Printer',
    subtitle: 'Accept Order & Print GST Bill',
    defaultRole: 'kitchen',
    routeHint: '/?portal=kitchen',
  },
  {
    id: 'admin',
    stepNumber: 3,
    label: 'Payment & Admin',
    subtitle: 'SaptienPay, Wallet & Menu',
    defaultRole: 'admin',
    routeHint: '/?portal=admin',
  },
];

export interface GstBillLineItem {
  index: number;
  itemId: string;
  name: string;
  sacCode: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  isVeg: boolean;
}

export interface PhysicalGstTokenBill {
  isIssued: boolean;
  lifecycleStageLabel: string;
  canteenName: string;
  canteenBranch: string;
  gstin: string;
  fssaiLicense: string;
  sacCode: string;
  invoiceNumber: string;
  kotNumber: string;
  tokenNumber: number;
  tokenDisplay: string;
  pickupVerificationCode: string;
  barcodeBars: number[];
  orderId: string;
  paymentId: string;
  paymentModeLabel: string;
  customerName: string;
  studentStaffId: string;
  customerEmail: string;
  orderTypeLabel: string;
  slotTimeFormatted: string;
  issuedAtFormatted: string;
  lineItems: GstBillLineItem[];
  totalQuantity: number;
  itemsGrossSubtotal: number;
  discountAmount: number;
  taxableAmount: number;
  cgstRatePercent: number;
  cgstAmount: number;
  sgstRatePercent: number;
  sgstAmount: number;
  totalGstAmount: number;
  grandTotalPaid: number;
}

/**
 * Generates the 2026 Smart Pre-Order & Kitchen-Accepted Physical 80mm Thermal GST Tax Invoice
 * and Counter Collection Token Slip.
 *
 * Ecosystem Workflow (2026 Campus QSR & Cloud Kitchen Standard):
 * 1. When the student places a pre-order (`status === 'placed'`), payment is authorized and
 *    queued on the Kitchen Display System (KDS), while the Physical GST Tax Bill & Counter Token
 *    Slip awaits kitchen acceptance (`isIssued = false`).
 * 2. The moment the kitchen accepts the order (`status` transitions to `'preparing'`), the POS/KDS
 *    issues the official GST Tax Invoice (SAC 996331, 5% GST split into 2.5% CGST + 2.5% SGST)
 *    with the bold Counter Collection Token (`#101`) and verification code for student collection.
 */
export function generateGstTaxBill(
  order: CanteenOrder,
  settings?: Partial<CanteenSettings>
): PhysicalGstTokenBill {
  const isIssued =
    order.status === 'preparing' ||
    order.status === 'ready' ||
    order.status === 'collected';

  let lifecycleStageLabel = 'PENDING KITCHEN ACCEPTANCE';
  if (order.status === 'preparing') {
    lifecycleStageLabel = 'KITCHEN ACCEPTED · PREPARING';
  } else if (order.status === 'ready') {
    lifecycleStageLabel = 'READY AT PICKUP COUNTER';
  } else if (order.status === 'collected') {
    lifecycleStageLabel = 'COLLECTED & SETTLED';
  } else if (order.status === 'cancelled' || order.status === 'rejected') {
    lifecycleStageLabel = 'CANCELLED & REFUNDED';
  } else if (order.status === 'no_show') {
    lifecycleStageLabel = 'EXPIRED (NO-SHOW)';
  }

  const compactDate = (order.dateStr || '2026-11-11').replace(/-/g, '');
  const paddedToken = String(order.tokenNumber).padStart(4, '0');
  const suffixSource = (order.id || '00').slice(-2).toUpperCase().replace(/[^A-Z0-9]/g, '7');
  const invoiceNumber = `INV-${compactDate}-${paddedToken}`;
  const kotNumber = `KOT-${compactDate.slice(-4)}-${order.tokenNumber}`;
  const pickupVerificationCode = `MC-${order.tokenNumber}-${suffixSource.padEnd(2, '9')}`;

  // Deterministic visual barcode bar widths (1..3px) derived from tokenNumber & orderId
  const seedStr = `${order.tokenNumber}-${order.id}-${order.totalAmount}`;
  const barcodeBars: number[] = [];
  for (let i = 0; i < 28; i++) {
    const code = seedStr.charCodeAt(i % seedStr.length) + i * 7;
    barcodeBars.push((code % 3) + 1);
  }

  const lineItems: GstBillLineItem[] = order.items.map((item, idx) => ({
    index: idx + 1,
    itemId: item.itemId,
    name: item.name,
    sacCode: '996331',
    quantity: item.quantity,
    unitPrice: item.price,
    lineTotal: item.price * item.quantity,
    isVeg: item.isVeg,
  }));

  const totalQuantity = lineItems.reduce((sum, item) => sum + item.quantity, 0);
  const grandTotalPaid = Math.max(0, Number(order.totalAmount) || 0);

  // Indian Restaurant & Campus Canteen GST @ 5% (2.5% CGST + 2.5% SGST) included in authoritative total
  const taxableAmount = Number((grandTotalPaid / 1.05).toFixed(2));
  const totalGstAmount = Number((grandTotalPaid - taxableAmount).toFixed(2));
  const cgstAmount = Number((totalGstAmount / 2).toFixed(2));
  const sgstAmount = Number((totalGstAmount - cgstAmount).toFixed(2));

  const issuedDate = new Date(order.updatedAtMs || order.createdAtMs || Date.now());
  const hh = String(issuedDate.getHours()).padStart(2, '0');
  const mm = String(issuedDate.getMinutes()).padStart(2, '0');
  const issuedAtFormatted = `${order.dateStr} · ${formatTime12Hour(`${hh}:${mm}`)}`;

  const orderTypeLabel =
    order.orderType === 'dine_in'
      ? `DINE-IN${order.tableNumber ? ` (TABLE ${order.tableNumber})` : ''}`
      : 'COUNTER TAKEAWAY';

  const utrTag = order.upiUtr ? ` · UTR ${order.upiUtr}` : '';
  const channelHasUtr = Boolean(order.upiUtr && order.paymentChannelLabel?.includes(order.upiUtr));
  const paymentModeLabel =
    order.paymentMode === 'saptienpay'
      ? `${order.paymentChannelLabel || 'SAPTIENPAY UPI'}${channelHasUtr ? '' : utrTag}`
      : order.paymentMode === 'wallet'
        ? 'SAPTIEN WALLET'
        : 'TEST MODE SANDBOX';

  const canteenName =
    (settings?.merchantName || '').trim() || 'SAPTIEN · SAPTHAGIRI NPS UNIVERSITY';
  const canteenBranch =
    (settings?.merchantBranch || '').trim() ||
    'Sapthagiri NPS University Campus Canteen';
  const gstin = (settings?.merchantGstin || '').trim() || 'UNREGISTERED / EXEMPT';
  const fssaiLicense = (settings?.merchantFssai || '').trim() || 'PENDING UPDATE';

  return {
    isIssued,
    lifecycleStageLabel,
    canteenName,
    canteenBranch,
    gstin,
    fssaiLicense,
    sacCode: '996331',
    invoiceNumber,
    kotNumber,
    tokenNumber: order.tokenNumber,
    tokenDisplay: `#${order.tokenNumber}`,
    pickupVerificationCode,
    barcodeBars,
    orderId: order.id,
    paymentId: order.upiUtr ? `${order.paymentId} · UTR ${order.upiUtr}` : order.paymentId,
    paymentModeLabel,
    customerName: order.userName,
    studentStaffId: order.studentStaffId,
    customerEmail: order.userEmail,
    orderTypeLabel,
    slotTimeFormatted: formatTime12Hour(order.slotTime),
    issuedAtFormatted,
    lineItems,
    totalQuantity,
    itemsGrossSubtotal: order.subtotal,
    discountAmount: order.discount || 0,
    taxableAmount,
    cgstRatePercent: 2.5,
    cgstAmount,
    sgstRatePercent: 2.5,
    sgstAmount,
    totalGstAmount,
    grandTotalPaid,
  };
}

export interface OrderRateLimitStatus {
  windowMinutes: RateLimitWindowMinutes;
  windowLabel: string;
  shortWindowLabel: string;
  maxOrders: number;
  ordersInWindow: number;
  remainingOrders: number;
  utilizationPercent: number;
  isLimitReached: boolean;
  isNearLimit: boolean;
  minutesUntilNextSlotFrees: number;
  statusSummary: string;
}

/**
 * Evaluates the customizable per-hour (60m) or per-30-minute (30m) order acceptance cap
 * configured by Kitchen Staff or the Canteen Owner (default: 30 orders per hour).
 */
export function evaluateOrderRateLimit(
  orders: Pick<CanteenOrder, 'status' | 'createdAtMs'>[],
  settings: Pick<CanteenSettings, 'rateLimitWindowMinutes' | 'maxOrdersPerWindow'>,
  nowMs: number = Date.now()
): OrderRateLimitStatus {
  const windowMinutes: RateLimitWindowMinutes =
    settings.rateLimitWindowMinutes === 30 ? 30 : 60;
  const windowLabel = windowMinutes === 30 ? '30 Minutes' : '1 Hour';
  const shortWindowLabel = windowMinutes === 30 ? '30m' : '1h';
  const rawMax = Number(settings.maxOrdersPerWindow);
  const maxOrders =
    Number.isFinite(rawMax) && rawMax >= 1
      ? Math.min(500, Math.floor(rawMax))
      : 30;

  const windowDurationMs = windowMinutes * 60 * 1000;
  const windowStartMs = nowMs - windowDurationMs;

  const countedOrders = orders.filter((ord) => {
    if (ord.status === 'cancelled' || ord.status === 'rejected') return false;
    const createdMs = Number(ord.createdAtMs) || 0;
    return createdMs >= windowStartMs && createdMs <= nowMs + 60_000;
  });

  const ordersInWindow = countedOrders.length;
  const remainingOrders = Math.max(0, maxOrders - ordersInWindow);
  const utilizationPercent = Math.min(
    100,
    Math.round((ordersInWindow / Math.max(1, maxOrders)) * 100)
  );
  const isLimitReached = ordersInWindow >= maxOrders;
  const isNearLimit = !isLimitReached && utilizationPercent >= 80;

  let minutesUntilNextSlotFrees = 0;
  if (countedOrders.length > 0) {
    const oldestCreatedMs = Math.min(...countedOrders.map((o) => o.createdAtMs));
    const msUntilRollOff = Math.max(0, oldestCreatedMs + windowDurationMs - nowMs);
    minutesUntilNextSlotFrees = Math.max(1, Math.ceil(msUntilRollOff / 60_000));
  }

  const statusSummary = isLimitReached
    ? `Order limit reached (${ordersInWindow}/${maxOrders} per ${windowLabel}) — next slot frees in ~${minutesUntilNextSlotFrees}m`
    : `${ordersInWindow} / ${maxOrders} orders in ${windowLabel} · ${remainingOrders} remaining`;

  return {
    windowMinutes,
    windowLabel,
    shortWindowLabel,
    maxOrders,
    ordersInWindow,
    remainingOrders,
    utilizationPercent,
    isLimitReached,
    isNearLimit,
    minutesUntilNextSlotFrees,
    statusSummary,
  };
}

export interface OrderReadyPushPayload {
  title: string;
  body: string;
  tag: string;
  icon: string;
  badge: string;
  requireInteraction: boolean;
  data: {
    url: string;
    orderId: string;
    tokenNumber: number;
  };
}

/**
 * Determines whether an order status transition should trigger a "Ready for Collection"
 * browser push notification (specifically when transitioning from 'preparing' or 'placed' to 'ready').
 */
export function shouldTriggerOrderReadyPushNotification(
  previousStatus: OrderStatus | undefined,
  nextStatus: OrderStatus
): boolean {
  return previousStatus === 'preparing' && nextStatus === 'ready';
}

/**
 * Builds a structured Web Notification / ServiceWorker Push Notification payload
 * when a student's order changes from 'preparing' to 'ready' for collection.
 */
export function buildOrderReadyPushPayload(
  order: Pick<
    CanteenOrder,
    'id' | 'tokenNumber' | 'items' | 'orderType' | 'tableNumber' | 'slotTime'
  >
): OrderReadyPushPayload {
  const itemSummary =
    order.items.length > 0
      ? order.items.map((item) => `${item.quantity}× ${item.name}`).join(', ')
      : 'Campus Canteen Order';

  const collectionMode =
    order.orderType === 'dine_in' && order.tableNumber
      ? `Dine-in (${order.tableNumber})`
      : 'Counter Pickup';

  return {
    title: `Order Ready for Collection! · Token #${order.tokenNumber}`,
    body: `Your Saptien order (${itemSummary}) is hot and ready for ${collectionMode}. Show Token #${order.tokenNumber} at the counter.`,
    tag: `saptien-order-ready-${order.id}`,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    requireInteraction: true,
    data: {
      url: '/?portal=order#orders',
      orderId: order.id,
      tokenNumber: order.tokenNumber,
    },
  };
}

// ---------------------------------------------------------------------------
// Ported from main: inventory, payment terms, order feedback, skeletons & merge
// ---------------------------------------------------------------------------

export function mergeSyncedOrders(
  localOrders: CanteenOrder[],
  remoteOrders: CanteenOrder[],
  clearedAtMs: number = 0
): CanteenOrder[] {
  const map = new Map<string, CanteenOrder>();

  for (const ord of localOrders) {
    if (!ord || !ord.id) continue;
    if (clearedAtMs > 0 && (ord.createdAtMs || 0) <= clearedAtMs) continue;
    map.set(ord.id, ord);
  }

  for (const rem of remoteOrders) {
    if (!rem || !rem.id) continue;
    if (clearedAtMs > 0 && (rem.createdAtMs || 0) <= clearedAtMs) continue;
    const existing = map.get(rem.id);
    if (!existing) {
      map.set(rem.id, rem);
    } else {
      const remUpdated = Number(rem.updatedAtMs || rem.createdAtMs || 0);
      const locUpdated = Number(existing.updatedAtMs || existing.createdAtMs || 0);
      if (remUpdated >= locUpdated) {
        map.set(rem.id, rem);
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export function computeSlotBookingsFromOrders(
  orders: Pick<CanteenOrder, 'slotId' | 'status'>[]
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const ord of orders) {
    if (!ord.slotId) continue;
    if (ord.status === 'cancelled' || ord.status === 'rejected') continue;
    counts[ord.slotId] = (counts[ord.slotId] || 0) + 1;
  }
  return counts;
}

export const LOW_INVENTORY_THRESHOLD = 5;

export const DEFAULT_MENU_INVENTORY_COUNTS: Record<string, number> = {
  item_masala_dosa: 18,
  item_idli_sambar: 24,
  item_onion_uttapam: 3, // < 5 units (Low Stock Warning)
  item_medu_vada: 2, // < 5 units (Low Stock Warning)
  item_chow_chow_bath: 14,
  item_veg_biryani: 16,
  item_chicken_biryani: 4, // < 5 units (Low Stock Warning)
  item_ven_pongal: 15,
  item_curd_rice: 20,
  item_mysore_bonda: 0, // Sold Out (0 units)
  item_filter_coffee: 30,
  item_badam_milk: 12,
  item_idli_chutney: 25,
  item_steamed_rice_sambar: 22,
  item_campus_veg_biryani: 20,
  item_veg_fried_rice: 18,
  item_veg_hakka_noodles: 18,
  item_crispy_samosa: 30,
  item_veg_cheese_sandwich: 16,
  item_veggie_burger: 14,
  item_packaged_snacks: 40,
  item_masala_chai: 45,
  item_watermelon_juice: 25,
  item_bottled_soft_drink: 35,
};

export interface MenuItemInventoryStatus {
  inventoryCount: number;
  isBelowThreshold: boolean;
  isLowStockWarning: boolean;
  isOutOfStock: boolean;
  warningLabel: string | null;
}

export function resolveMenuItemInventoryCount(
  item: Pick<MenuItem, 'id' | 'available' | 'inventoryCount'>
): number {
  if (!item.available) return 0;
  if (typeof item.inventoryCount === 'number' && Number.isFinite(item.inventoryCount)) {
    return Math.max(0, Math.floor(item.inventoryCount));
  }
  const fallback = DEFAULT_MENU_INVENTORY_COUNTS[item.id];
  return typeof fallback === 'number' ? Math.max(1, fallback) : 12;
}

export function evaluateMenuItemInventory(
  item: Pick<MenuItem, 'id' | 'available' | 'inventoryCount'>,
  threshold: number = LOW_INVENTORY_THRESHOLD
): MenuItemInventoryStatus {
  const inventoryCount = resolveMenuItemInventoryCount(item);
  const isBelowThreshold = inventoryCount < threshold;
  const isOutOfStock = !item.available || inventoryCount === 0;
  const isLowStockWarning = item.available && inventoryCount > 0 && inventoryCount < threshold;

  let warningLabel: string | null = null;
  if (isOutOfStock) {
    warningLabel = '0 units · Out of Stock (<5)';
  } else if (isLowStockWarning) {
    warningLabel = `Low Stock · ${inventoryCount} ${
      inventoryCount === 1 ? 'unit' : 'units'
    } left (<${threshold})`;
  }

  return {
    inventoryCount,
    isBelowThreshold,
    isLowStockWarning,
    isOutOfStock,
    warningLabel,
  };
}

export const MAX_ORDERABLE_QTY_PER_ITEM = 9;

/**
 * Maximum number of distinct dishes in one order. Mirrors `data.items.size() <= 10`
 * in firestore.rules, where every line item is validated explicitly (the rules
 * language has no .all() macro). Keep the two in sync.
 */
// Capped at 8 so Firestore order create rules (8 menu lookups + settings/global + users/{uid})
// never exceed the 10-call single-document read limit.
export const MAX_ORDER_LINES = 8;

export function getMaxOrderableQuantity(
  item: Pick<MenuItem, 'id' | 'available' | 'inventoryCount'>
): number {
  if (!item.available) return 0;
  const availableStock = resolveMenuItemInventoryCount(item);
  return Math.max(0, Math.min(MAX_ORDERABLE_QTY_PER_ITEM, availableStock));
}

/** How long after placing an order a refund may still be issued from the app. */
export const REFUND_WINDOW_MS = 6 * 60 * 60 * 1000;

export interface RefundDecision {
  allowed: boolean;
  /** Amount the SERVER will refund — never the amount the caller asked for. */
  amount: number;
  reason: string;
  paymentId: string;
}

/**
 * Decide whether a refund may be issued for an order.
 * Pure helper shared by the server refund route and unit tests.
 */
export function validateRefundRequest(args: {
  order: {
    totalAmount: number;
    paymentId: string;
    createdAtMs: number;
    status: string;
    refundStatus?: string;
  } | null;
  requestedAmount: number;
  nowMs: number;
  maxAgeMs?: number;
}): RefundDecision {
  const { order, requestedAmount, nowMs } = args;
  const maxAgeMs = args.maxAgeMs ?? REFUND_WINDOW_MS;
  const deny = (reason: string): RefundDecision => ({
    allowed: false,
    amount: 0,
    reason,
    paymentId: '',
  });

  if (!order) return deny('Order not found.');
  if (order.refundStatus === 'processed') return deny('This order has already been refunded.');
  if (!['placed', 'preparing', 'ready', 'cancelled', 'rejected'].includes(order.status)) {
    return deny(`An order that is "${order.status}" cannot be refunded.`);
  }
  const totalAmount = Math.round(Number(order.totalAmount));
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    return deny('The stored order has no refundable amount.');
  }
  const age = nowMs - Number(order.createdAtMs);
  if (!Number.isFinite(age) || age < 0 || age > maxAgeMs) {
    return deny('This order is outside the refund window — raise it at the counter.');
  }
  if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
    return deny('refundAmount must be greater than 0.');
  }
  if (Math.round(requestedAmount) !== totalAmount) {
    return deny('Refund amount does not match the amount collected for this order.');
  }
  const paymentId = String(order.paymentId || '').trim();
  if (!paymentId) return deny('This order has no captured payment to refund.');

  return {
    allowed: true,
    amount: totalAmount,
    reason: 'Refund approved',
    paymentId,
  };
}

export function clampCartToMenuInventory(
  cart: Record<string, number>,
  menu: MenuItem[]
): {
  nextCart: Record<string, number>;
  changed: boolean;
} {
  let changed = false;
  const nextCart: Record<string, number> = {};
  const menuById = new Map(menu.map((item) => [item.id, item]));

  for (const [itemId, rawQty] of Object.entries(cart)) {
    const currentQty = Math.floor(Number(rawQty) || 0);
    const item = menuById.get(itemId);
    if (!item || !item.available || currentQty <= 0) {
      changed = true;
      continue;
    }
    const maxAllowed = getMaxOrderableQuantity(item);
    if (maxAllowed <= 0) {
      changed = true;
      continue;
    }
    const clampedQty = Math.min(maxAllowed, currentQty);
    if (clampedQty !== rawQty) {
      changed = true;
    }
    nextCart[itemId] = clampedQty;
  }

  return { nextCart, changed };
}

export function deductOrderItemsFromMenuInventory(
  menu: MenuItem[],
  orderedItems: Pick<OrderItemSnapshot, 'itemId' | 'quantity'>[]
): MenuItem[] {
  const orderedQtyById = new Map<string, number>();
  for (const ordItem of orderedItems) {
    const qty = Math.max(0, Math.floor(Number(ordItem.quantity) || 0));
    if (qty > 0) {
      orderedQtyById.set(ordItem.itemId, (orderedQtyById.get(ordItem.itemId) || 0) + qty);
    }
  }

  if (orderedQtyById.size === 0) return menu;

  return menu.map((item) => {
    const deducted = orderedQtyById.get(item.id) || 0;
    if (deducted <= 0) return item;
    const currentStock = resolveMenuItemInventoryCount(item);
    const nextStock = Math.max(0, currentStock - deducted);
    return {
      ...item,
      inventoryCount: nextStock,
      available: nextStock > 0,
    };
  });
}

export function computeUpdatedMenuItemStock(
  item: Pick<MenuItem, 'id' | 'available' | 'inventoryCount'>,
  action:
    | { type: 'set_quantity'; quantity: number }
    | { type: 'adjust_quantity'; delta: number }
    | { type: 'set_availability'; available: boolean }
): { inventoryCount: number; available: boolean } {
  const currentStock = resolveMenuItemInventoryCount(item);
  if (action.type === 'set_quantity') {
    const clamped = Math.min(999, Math.max(0, Math.floor(Number(action.quantity) || 0)));
    return {
      inventoryCount: clamped,
      available: clamped > 0,
    };
  }
  if (action.type === 'adjust_quantity') {
    const delta = Math.trunc(Number(action.delta) || 0);
    const nextStock = Math.min(999, Math.max(0, currentStock + delta));
    return {
      inventoryCount: nextStock,
      available: nextStock > 0,
    };
  }
  if (!action.available) {
    return {
      inventoryCount: 0,
      available: false,
    };
  }
  if (currentStock > 0) {
    return {
      inventoryCount: currentStock,
      available: true,
    };
  }
  const defaultStock = DEFAULT_MENU_INVENTORY_COUNTS[item.id];
  const restored = typeof defaultStock === 'number' && defaultStock > 0 ? defaultStock : 12;
  return {
    inventoryCount: restored,
    available: true,
  };
}

export type PaymentTermsCategory =
  | 'all'
  | 'gateway_security'
  | 'cancellation_refunds'
  | 'pickup_noshow'
  | 'gst_pricing';

export interface PaymentTermsSection {
  id: string;
  sectionNumber: string;
  category: Exclude<PaymentTermsCategory, 'all'>;
  categoryLabel: string;
  title: string;
  summaryBadge: string;
  clauses: string[];
}

export interface PaymentTermsHighlight {
  id: string;
  label: string;
  value: string;
  detail: string;
  tone: 'emerald' | 'amber' | 'sky' | 'slate';
}

export const PAYMENT_TERMS_HIGHLIGHTS: PaymentTermsHighlight[] = [
  {
    id: 'cancel_window',
    label: 'Free Cancellation',
    value: '100% Refund to Wallet',
    detail: 'Cancel while Placed; eligible refunds go to your Saptien Wallet',
    tone: 'emerald',
  },
  {
    id: 'cooking_lock',
    label: 'Once Preparing / Ready',
    value: 'No Cancellation',
    detail: 'Locked after kitchen starts cooking to avoid food wastage',
    tone: 'amber',
  },
  {
    id: 'noshow_window',
    label: 'Counter Pickup Window',
    value: '20 Mins from Ready',
    detail: 'Uncollected orders after 20m expire as No-Show (no refund)',
    tone: 'sky',
  },
  {
    id: 'gst_settlement',
    label: 'Payments & Wallet',
    value: 'SaptienPay · Wallet',
    detail: 'Pay by UPI or Saptien Wallet; counter top-ups & instant wallet refunds',
    tone: 'slate',
  },
];

export const PAYMENT_TERMS_AND_CONDITIONS: PaymentTermsSection[] = [
  {
    id: 'gateway_authorization',
    sectionNumber: '01',
    category: 'gateway_security',
    categoryLabel: 'Payments & Security',
    title: 'Payments via SaptienPay (UPI) & Saptien Wallet',
    summaryBadge: 'Verified Order Total',
    clauses: [
      'All payments on Saptien (Sapthagiri NPS University Canteen) are processed via SaptienPay (UPI QR / UPI ID) or your Saptien Wallet balance. Sandbox mode orders are simulated for payment testing and do not move real money.',
      'Server-Verified Menu Prices: Your payable total is always checked against the live Saptien menu on our server. Out-of-stock dishes and full pickup slots are blocked before payment.',
      'Zero Credential Storage: Saptien never stores your UPI MPIN or banking passwords. Your pickup token number (#) is generated immediately after verified payment confirmation.',
    ],
  },
  {
    id: 'saptien_wallet_terms',
    sectionNumber: '02',
    category: 'gateway_security',
    categoryLabel: 'Payments & Security',
    title: 'Saptien Wallet Balance, Top-Ups & Usage Rules',
    summaryBadge: 'Linked to Your Account',
    clauses: [
      'Saptien Wallet is a campus canteen balance linked to your signed-in Saptien account — it is not a bank account and cannot be withdrawn as cash or transferred to another user.',
      'Top-Ups at the Counter: Pay cash at the canteen counter and staff will add the exact amount to your Saptien Wallet immediately. Eligible order refunds are also credited to this same wallet.',
      'Wallet Payments at Checkout: You can pay using your Saptien Wallet whenever your balance covers the full order total. If your balance is low, pay with SaptienPay (UPI) or top up at the counter first.',
      'Your wallet balance can never go negative, and every credit or debit is recorded in your Wallet History for transparency.',
    ],
  },
  {
    id: 'cancellation_policy',
    sectionNumber: '03',
    category: 'cancellation_refunds',
    categoryLabel: 'Cancellations & Refunds',
    title: 'Order Cancellation Policy & Refund to Saptien Wallet',
    summaryBadge: 'Refund to Wallet',
    clauses: [
      'Cancel While "Placed": You may cancel your pre-order from "My Orders" while its status is "Placed" (before kitchen accepts and starts cooking).',
      'Locked Once "Preparing" or "Ready": Once the kitchen starts preparing your meal, ingredients are committed and the order can no longer be cancelled by the customer.',
      'Refunds Returned to Saptien Wallet: All approved refunds for eligible cancelled or kitchen-rejected orders are credited directly to the Saptien Wallet linked to the same account that placed the order (not to an external UPI ID).',
      'Kitchen Rejections & Stock-Outs: If the kitchen rejects an order or an item runs out before preparation starts, the kitchen credits 100% of the paid order total to your Saptien Wallet.',
      'No Duplicate Refunds: Each order can only be refunded once. Refund status and reference ID appear directly on your order card and Wallet History.',
    ],
  },
  {
    id: 'pickup_noshow_policy',
    sectionNumber: '04',
    category: 'pickup_noshow',
    categoryLabel: 'Pickup & No-Show',
    title: 'Pickup Window, Collected Orders & 20-Minute No-Show Rule',
    summaryBadge: '20-Min Collection Window',
    clauses: [
      'Fresh Preparation Schedule: Kitchen stations time cooking around your selected pickup slot so your food is ready and warm when you arrive.',
      '20-Minute Pickup Window: Once Kitchen marks your order "Ready for Collection", please collect it within 20 minutes using your token number.',
      'When Refunds Are Not Available: Orders that have already been Collected or left uncollected past the 20-minute window (expired as No-Show) are not eligible for a refund.',
    ],
  },
  {
    id: 'gst_tax_and_offers',
    sectionNumber: '05',
    category: 'gst_pricing',
    categoryLabel: 'GST & Campus Offers',
    title: 'GST Tax Invoice & Quiet-Slot Discount Rules',
    summaryBadge: '5% GST (SAC 996331)',
    clauses: [
      'Official 80mm GST Bill: Upon kitchen acceptance, Saptien prepares your printable 80mm GST Tax Invoice under SAC Code 996331 with 5% GST (2.5% CGST + 2.5% SGST) included in the menu total.',
      'Quiet-Slot Discounts: When enabled during peak hours, automatic discounts apply to eligible quiet slots and cannot be exchanged for cash.',
      'Refunds on Discounted Orders: Eligible refunds return the exact net amount you paid after any quiet-slot discount.',
    ],
  },
  {
    id: 'verification_and_disputes',
    sectionNumber: '06',
    category: 'gateway_security',
    categoryLabel: 'Payments & Security',
    title: 'Open Ordering, Counter Pickup & Wallet Dispute Help',
    summaryBadge: 'History Is Your Reference',
    clauses: [
      'Open to Everyone: Students, lecturers, parents, and campus visitors can sign in with any valid email address and place pre-orders. A Student / Staff ID is optional for guests and visitors.',
      'Counter Handover Verification: Show your live Token # or printed GST Token Slip at the pickup counter to collect your order.',
      'Wallet & Payment Disputes: If a balance, top-up, or refund ever looks wrong, speak with the canteen counter or admin team. Your Wallet History entry and Order ID are the official reference for checking and resolving any discrepancy.',
    ],
  },
];

export function filterPaymentTermsSections(
  category: PaymentTermsCategory = 'all',
  searchQuery: string = ''
): PaymentTermsSection[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  return PAYMENT_TERMS_AND_CONDITIONS.filter((section) => {
    if (category !== 'all' && section.category !== category) {
      return false;
    }
    if (!normalizedQuery) return true;
    const inTitle = section.title.toLowerCase().includes(normalizedQuery);
    const inBadge = section.summaryBadge.toLowerCase().includes(normalizedQuery);
    const inCategory = section.categoryLabel.toLowerCase().includes(normalizedQuery);
    const inClauses = section.clauses.some((clause) =>
      clause.toLowerCase().includes(normalizedQuery)
    );
    return inTitle || inBadge || inCategory || inClauses;
  });
}

export const ORDER_FEEDBACK_QUICK_TAGS: readonly string[] = [
  'Hot & Fresh',
  'Fast Prep Time',
  'Great Campus Taste',
  'Generous Portion',
  'Clean Counter Pickup',
  'Great Value',
];

export const ORDER_RATING_LABELS: Record<number, string> = {
  1: 'Needs Improvement (1/5)',
  2: 'Below Average (2/5)',
  3: 'Good Campus Meal (3/5)',
  4: 'Very Good Experience (4/5)',
  5: 'Loved It · 5-Star Campus Meal! (5/5)',
};

export function canRateOrderExperience(
  order: Pick<CanteenOrder, 'status'> | null | undefined
): boolean {
  if (!order) return false;
  return order.status === 'ready' || order.status === 'collected';
}

export function shouldPromptOrderFeedbackOnReady(
  previousStatus: OrderStatus | undefined,
  nextOrder: Pick<CanteenOrder, 'status' | 'feedbackRating'>
): boolean {
  if (nextOrder.status !== 'ready') return false;
  if (typeof nextOrder.feedbackRating === 'number' && nextOrder.feedbackRating >= 1) {
    return false;
  }
  return previousStatus === 'placed' || previousStatus === 'preparing';
}

export interface OrderFeedbackValidationResult {
  valid: boolean;
  error?: string;
  sanitizedRating: number;
  sanitizedTags: string[];
  sanitizedComment: string;
}

export function validateOrderFeedbackInput(
  rating: number,
  tags: string[] = [],
  comment: string = ''
): OrderFeedbackValidationResult {
  const numRating = Math.round(Number(rating));
  if (!Number.isFinite(numRating) || numRating < 1 || numRating > 5) {
    return {
      valid: false,
      error: 'Please select a star rating from 1 to 5 stars.',
      sanitizedRating: 0,
      sanitizedTags: [],
      sanitizedComment: '',
    };
  }

  const uniqueTags = Array.from(
    new Set(
      (Array.isArray(tags) ? tags : [])
        .map((t) => String(t).trim())
        .filter((t) => t.length > 0 && t.length <= 48)
    )
  ).slice(0, 6);

  const cleanComment = String(comment || '')
    .trim()
    .slice(0, 280);

  return {
    valid: true,
    sanitizedRating: numRating,
    sanitizedTags: uniqueTags,
    sanitizedComment: cleanComment,
  };
}

export const SKELETON_CARD_COUNTS = {
  customerSummaryMetrics: 4,
  customerOrders: 2,
  kitchenTickets: 2,
  kitchenInventoryItems: 6,
}

export function shouldShowOrdersSkeleton(params: {
  ordersLoading: boolean;
  ordersSyncing?: boolean;
  search?: string;
  hash?: string;
}): boolean {
  if (params.ordersLoading || params.ordersSyncing) return true;
  const searchStr = String(params.search || '');
  const hashStr = String(params.hash || '');
  try {
    const searchParams = new URLSearchParams(searchStr);
    if (searchParams.get('skeleton') === '1' || searchParams.get('skeleton') === 'true') {
      return true;
    }
    const qIdx = hashStr.indexOf('?');
    if (qIdx >= 0) {
      const hashParams = new URLSearchParams(hashStr.slice(qIdx));
      if (hashParams.get('skeleton') === '1' || hashParams.get('skeleton') === 'true') {
        return true;
      }
    }
  } catch {
    // ignore malformed URL params
  }
  return false;
}

export const ORDER_PAGE_SIZE = 20;
export const STAFF_ORDER_PAGE_SIZE = 50;
export const CUSTOMERS_PAGE_SIZE = 30;
export const FIRESTORE_BATCH_LIMIT = 400;

/**
 * Merges a live page of Firestore documents with previously loaded cursor pages,
 * letting the live snapshot win on duplicate IDs while preserving chronological order.
 */
export function mergePaginatedRecords<T extends { id: string }>(
  livePage: T[],
  olderPages: T[]
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const item of livePage) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  for (const item of olderPages) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/**
 * Merges the live staff roster, first directory page, and cursor-paginated user pages
 * without duplicate UIDs.
 */
export function mergePaginatedUsers<T extends { uid: string }>(
  staffUsers: T[],
  livePage: T[],
  olderPages: T[]
): T[] {
  const byUid = new Map<string, T>();
  for (const user of olderPages) {
    if (user?.uid) byUid.set(user.uid, user);
  }
  for (const user of livePage) {
    if (user?.uid) byUid.set(user.uid, user);
  }
  for (const staff of staffUsers) {
    if (staff?.uid) byUid.set(staff.uid, staff);
  }
  return Array.from(byUid.values());
}

/**
 * Splits a list of write operations into safe Firestore WriteBatch chunks (< 500 ops).
 */
export function chunkArray<T>(items: T[], chunkSize: number = FIRESTORE_BATCH_LIMIT): T[][] {
  const safeSize = Math.max(1, Math.min(500, Math.floor(chunkSize)));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

export type LayoutRatioMode = 'auto' | 'phone' | 'laptop';

export function resolveEffectiveLayoutRatio(
  mode: LayoutRatioMode,
  viewportWidth: number
): 'phone' | 'laptop' {
  if (mode === 'phone') return 'phone';
  if (mode === 'laptop') return 'laptop';
  return Number.isFinite(viewportWidth) && viewportWidth < 1024 ? 'phone' : 'laptop';
}

export interface GenderTopDish {
  itemId: string;
  name: string;
  quantity: number;
  revenue: number;
}

export interface GenderOrderingSummary {
  gender: 'male' | 'female';
  label: string;
  orderCount: number;
  totalItems: number;
  totalRevenue: number;
  avgOrderValue: number;
  vegSharePercent: number;
  topCategory: string | null;
  peakSlotTime: string | null;
  topDishes: GenderTopDish[];
}

export interface GenderOrderingInsights {
  boys: GenderOrderingSummary;
  girls: GenderOrderingSummary;
  unspecifiedOrderCount: number;
  totalAnalyzedOrders: number;
}

function summarizeGenderCohort(
  gender: 'male' | 'female',
  label: string,
  cohortOrders: CanteenOrder[],
  menuById: Map<string, MenuItem>
): GenderOrderingSummary {
  const dishStats = new Map<string, GenderTopDish>();
  const categoryQty = new Map<string, number>();
  const slotCounts = new Map<string, number>();

  let totalRevenue = 0;
  let totalItems = 0;
  let vegItems = 0;

  for (const order of cohortOrders) {
    totalRevenue += Math.max(0, Number(order.totalAmount) || 0);
    if (order.slotTime) {
      slotCounts.set(order.slotTime, (slotCounts.get(order.slotTime) || 0) + 1);
    }
    for (const item of order.items || []) {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const rev = Math.max(0, (Number(item.price) || 0) * qty);
      totalItems += qty;
      if (item.isVeg) vegItems += qty;

      const prev = dishStats.get(item.itemId);
      if (prev) {
        prev.quantity += qty;
        prev.revenue += rev;
      } else {
        dishStats.set(item.itemId, {
          itemId: item.itemId,
          name: item.name,
          quantity: qty,
          revenue: rev,
        });
      }

      const menuEntry = menuById.get(item.itemId);
      if (menuEntry) {
        categoryQty.set(menuEntry.category, (categoryQty.get(menuEntry.category) || 0) + qty);
      }
    }
  }

  const topDishes = Array.from(dishStats.values())
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 3);

  const topCategoryEntry = Array.from(categoryQty.entries()).sort((a, b) => b[1] - a[1])[0];
  const peakSlotEntry = Array.from(slotCounts.entries()).sort((a, b) => b[1] - a[1])[0];

  return {
    gender,
    label,
    orderCount: cohortOrders.length,
    totalItems,
    totalRevenue,
    avgOrderValue: cohortOrders.length > 0 ? Math.round(totalRevenue / cohortOrders.length) : 0,
    vegSharePercent: totalItems > 0 ? Math.round((vegItems / totalItems) * 100) : 0,
    topCategory: topCategoryEntry ? topCategoryEntry[0] : null,
    peakSlotTime: peakSlotEntry ? peakSlotEntry[0] : null,
    topDishes,
  };
}

/**
 * Computes real ordering-pattern analytics comparing Boys vs Girls from non-cancelled orders.
 */
export function computeGenderOrderingInsights(
  orders: CanteenOrder[],
  menu: MenuItem[]
): GenderOrderingInsights {
  const validOrders = orders.filter(
    (o) => !['cancelled', 'rejected', 'no_show'].includes(o.status)
  );
  const menuById = new Map(menu.map((m) => [m.id, m]));
  const boysOrders: CanteenOrder[] = [];
  const girlsOrders: CanteenOrder[] = [];
  let unspecifiedOrderCount = 0;

  for (const order of validOrders) {
    const g = normalizeUserGender(order.customerGender);
    if (g === 'male') boysOrders.push(order);
    else if (g === 'female') girlsOrders.push(order);
    else unspecifiedOrderCount += 1;
  }

  return {
    boys: summarizeGenderCohort('male', 'Boys', boysOrders, menuById),
    girls: summarizeGenderCohort('female', 'Girls', girlsOrders, menuById),
    unspecifiedOrderCount,
    totalAnalyzedOrders: validOrders.length,
  };
}

/**
 * Recommends available, in-stock dishes tailored to the signed-in user's cohort
 * using real order frequency (never fake stats).
 */
export function getRecommendedMenuItemsForGender(
  gender: UserGender,
  orders: CanteenOrder[],
  menu: MenuItem[],
  maxItems: number = 4
): {
  label: string;
  subtitle: string;
  source: 'cohort' | 'trending' | 'featured';
  items: Array<{ item: MenuItem; orderCount: number }>;
} {
  const availableItems = menu.filter(
    (m) => m.available && resolveMenuItemInventoryCount(m) > 0
  );
  if (availableItems.length === 0) {
    return {
      label: 'Popular Picks',
      subtitle: 'Freshly prepared at Sapthagiri NPS University Canteen',
      source: 'featured',
      items: [],
    };
  }

  const menuById = new Map(availableItems.map((m) => [m.id, m]));
  const validOrders = orders.filter(
    (o) => !['cancelled', 'rejected', 'no_show'].includes(o.status)
  );

  const countByDish = (sourceOrders: CanteenOrder[]) => {
    const counts = new Map<string, number>();
    for (const order of sourceOrders) {
      for (const line of order.items || []) {
        if (!menuById.has(line.itemId)) continue;
        counts.set(line.itemId, (counts.get(line.itemId) || 0) + Math.max(1, line.quantity || 1));
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, maxItems)
      .map(([itemId, orderCount]) => ({
        item: menuById.get(itemId)!,
        orderCount,
      }));
  };

  if (gender === 'male' || gender === 'female') {
    const cohortOrders = validOrders.filter(
      (o) => normalizeUserGender(o.customerGender) === gender
    );
    const ranked = countByDish(cohortOrders);
    if (cohortOrders.length >= 2 && ranked.length > 0) {
      return {
        label: gender === 'female' ? 'Popular with Girls' : 'Popular with Boys',
        subtitle:
          gender === 'female'
            ? 'Top picks from recent orders by girls on campus'
            : 'Top picks from recent orders by boys on campus',
        source: 'cohort',
        items: ranked,
      };
    }
  }

  const overallRanked = countByDish(validOrders);
  if (overallRanked.length > 0) {
    return {
      label:
        gender === 'female'
          ? 'Popular Picks'
          : gender === 'male'
            ? 'Most Ordered on Campus'
            : 'Trending Today',
      subtitle: 'Quick picks from recent campus orders',
      source: 'trending',
      items: overallRanked,
    };
  }

  return {
    label:
      gender === 'female'
        ? 'Curated for You'
        : gender === 'male'
          ? 'Quick Campus Picks'
          : 'Fresh on the Counter',
    subtitle: 'Handpicked favorites ready to pre-order right now',
    source: 'featured',
    items: availableItems.slice(0, maxItems).map((item) => ({ item, orderCount: 0 })),
  };
}

const MAX_DISH_PHOTO_LENGTH = 15000;

/**
 * Validates dish photo URLs and data URIs, rejecting javascript:, HTTP, or SVG active-content payloads.
 */
export function isValidDishPhotoUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_DISH_PHOTO_LENGTH) return false;

  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' && parsed.hostname.length > 0 && !/[\u0000-\u001f\u007f]/.test(trimmed);
    } catch {
      return false;
    }
  }

  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }

  if (/^data:image\/svg\+xml[;,]/i.test(trimmed)) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx === -1) return false;
    const header = trimmed.slice(0, commaIdx).toLowerCase();
    const rawPayload = trimmed.slice(commaIdx + 1);
    let decoded = rawPayload;
    try {
      if (header.includes(';base64')) {
        decoded =
          typeof atob === 'function'
            ? atob(rawPayload)
            : Buffer.from(rawPayload, 'base64').toString('utf8');
      } else {
        decoded = decodeURIComponent(rawPayload);
      }
    } catch {
      return false;
    }

    const lowerCombined = `${rawPayload}\n${decoded}`.toLowerCase();
    if (
      /<\s*(script|foreignobject|iframe|object|embed)\b/.test(lowerCombined) ||
      /javascript:/.test(lowerCombined) ||
      /[\s"'`/]on[a-z]+\s*=/.test(lowerCombined)
    ) {
      return false;
    }
    return /<\s*svg\b/i.test(decoded);
  }

  return false;
}

export function sanitizeDishPhotoUrl(rawUrl: string, fallbackUrl: string = ''): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (isValidDishPhotoUrl(trimmed)) return trimmed;
  return fallbackUrl;
}


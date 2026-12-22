import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  ChefHat,
  Clock,
  Minus,
  PackageCheck,
  Plus,
  Printer,
  Receipt,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Timer,
  Trash2,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import {
  calculateStartCookingUrgency,
  formatTime12Hour,
  generateGstTaxBill,
  isOrderRefundableToWallet,
  parseTimeToMinutes,
  resolveMenuItemInventoryCount,
  type CanteenOrder,
  type RateLimitWindowMinutes,
} from '../utils/canteenLogic';
import { PhysicalGstBillModal } from './PhysicalGstBillModal';

type UrgencyFilter = 'all' | 'red' | 'amber' | 'green' | 'ready';

export const KitchenQueueView: React.FC = () => {
  const {
    currentUser,
    isPrototypeMode,
    navigateToPortal,
    orders,
    hasMoreOrders,
    loadingMoreOrders,
    loadMoreOrders,
    menu,
    settings,
    orderRateLimit,
    updateSettings,
    advanceKitchenOrderStatus,
    verifyOrderPaymentUtr,
    rejectKitchenOrderWithRefund,
    refundOrderToWallet,
    topUpCustomerWallet,
    lookupUserWallet,
    simulateOrderAgedReadyForNoShow,
    toggleMenuItemAvailability,
    updateMenuItemInventory,
    adjustMenuItemInventory,
    clearAllOrders,
    studentsOnline,
    presenceSummary,
    pendingPaidOrders,
    dismissPendingPaidOrder,
    refreshPendingPaidOrders,
  } = useCanteen();

  const [filterTab, setFilterTab] = useState<'active' | 'completed'>('active');
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [printedBillOrderId, setPrintedBillOrderId] = useState<string | null>(null);
  const [stockInputDrafts, setStockInputDrafts] = useState<Record<string, string>>({});
  const [confirmRefundOrder, setConfirmRefundOrder] = useState<CanteenOrder | null>(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [topUpTarget, setTopUpTarget] = useState<{
    uid: string;
    name: string;
    email: string;
    currentBalance: number;
  } | null>(null);
  const [topUpAmount, setTopUpAmount] = useState('100');
  const [topUpNote, setTopUpNote] = useState('Counter cash top-up');
  const [topUpSubmitting, setTopUpSubmitting] = useState(false);

  // Restrict access to kitchen and admin roles unless exploring via All-in-One Prototype mode
  if (!isPrototypeMode && (!currentUser || (currentUser.role !== 'kitchen' && currentUser.role !== 'admin'))) {
    return (
      <div className="rounded-3xl border border-red-200 bg-red-50 p-10 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-red-600" />
        <h2 className="mt-3 font-display text-xl font-bold text-red-950">
          Kitchen Access Restricted
        </h2>
        <p className="mt-1 text-xs text-red-700">
          This live order preparation queue is accessible to Kitchen Staff and Canteen Admins only.
        </p>
      </div>
    );
  }

  // Sort live queue by ready-by time (slotTime ascending, then tokenNumber ascending)
  const activeOrders = useMemo(() => {
    return orders
      .filter((o) => o.status === 'placed' || o.status === 'preparing' || o.status === 'ready')
      .sort((a, b) => {
        const diff = parseTimeToMinutes(a.slotTime) - parseTimeToMinutes(b.slotTime);
        return diff !== 0 ? diff : a.tokenNumber - b.tokenNumber;
      });
  }, [orders]);

  // Compute urgency counts for live visualization
  const urgencyBreakdown = useMemo(() => {
    let red = 0;
    let amber = 0;
    let green = 0;
    let ready = 0;
    for (const order of activeOrders) {
      if (order.status === 'ready') {
        ready += 1;
      } else {
        const u = calculateStartCookingUrgency(order.slotTime, order.maxPrepTimeMinutes).urgency;
        if (u === 'red') red += 1;
        else if (u === 'amber') amber += 1;
        else green += 1;
      }
    }
    return { red, amber, green, ready, total: activeOrders.length };
  }, [activeOrders]);

  const displayedActiveOrders = useMemo(() => {
    return activeOrders.filter((order) => {
      if (urgencyFilter === 'ready') {
        if (order.status !== 'ready') return false;
      } else if (urgencyFilter !== 'all') {
        if (order.status === 'ready') return false;
        const u = calculateStartCookingUrgency(order.slotTime, order.maxPrepTimeMinutes).urgency;
        if (u !== urgencyFilter) return false;
      }
      if (queueSearch.trim()) {
        const q = queueSearch.trim().toLowerCase();
        const matchesToken = String(order.tokenNumber).includes(q);
        const matchesUser =
          order.userName.toLowerCase().includes(q) ||
          order.studentStaffId.toLowerCase().includes(q);
        const matchesDish = order.items.some((i) => i.name.toLowerCase().includes(q));
        if (!matchesToken && !matchesUser && !matchesDish) return false;
      }
      return true;
    });
  }, [activeOrders, urgencyFilter, queueSearch]);

  const completedOrders = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.status === 'collected' ||
          o.status === 'cancelled' ||
          o.status === 'rejected' ||
          o.status === 'no_show'
      )
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [orders]);

  const handleAcceptAndPrintBill = async (order: CanteenOrder) => {
    try {
      await advanceKitchenOrderStatus(order.id, 'preparing');
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'Could not accept the order.');
      return;
    }
    const bill = generateGstTaxBill({ ...order, status: 'preparing' }, settings);
    setPrintedBillOrderId(order.id);
    setFeedbackBanner(
      `Order #${order.tokenNumber} accepted! Generated 80mm Physical GST Tax Invoice (${bill.invoiceNumber}) & Counter Collection Token #${order.tokenNumber} for student pickup.`
    );
  };

  // Status buttons must report failures (e.g. the shared queue rejected the
  // write) instead of silently doing nothing on the kitchen screen.
  const handleAdvanceStatus = async (
    orderId: string,
    tokenNumber: number,
    nextStatus: CanteenOrder['status']
  ) => {
    try {
      await advanceKitchenOrderStatus(orderId, nextStatus);
      if (nextStatus === 'ready') {
        setFeedbackBanner(`Order #${tokenNumber} marked READY — the student was notified.`);
      } else if (nextStatus === 'collected') {
        setFeedbackBanner(`Token #${tokenNumber} verified and handed over.`);
      }
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'Could not update the order.');
    }
  };

  const handleReject = async (orderId: string, tokenNumber: number) => {
    try {
      const refund = await rejectKitchenOrderWithRefund(
        orderId,
        'Rejected by kitchen — refunded to Saptien Wallet'
      );
      if (refund?.refundStatus === 'processed') {
        setFeedbackBanner(
          `Order #${tokenNumber} rejected and refunded to wallet (${refund.refundId}).`
        );
      } else if (refund) {
        setFeedbackBanner(
          `Order #${tokenNumber} rejected — refund needs counter check (${refund.refundReason}).`
        );
      }
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'Could not reject the order.');
    }
  };

  const handleConfirmRefundToWallet = async () => {
    if (!confirmRefundOrder) return;
    setRefundSubmitting(true);
    try {
      const res = await refundOrderToWallet(
        confirmRefundOrder.id,
        `Refunded to Saptien Wallet · Token #${confirmRefundOrder.tokenNumber}`
      );
      setFeedbackBanner(res.message);
      setConfirmRefundOrder(null);
    } catch (err) {
      setFeedbackBanner(
        err instanceof Error ? err.message : 'Could not refund order to wallet.'
      );
    } finally {
      setRefundSubmitting(false);
    }
  };

  const handleOpenTopUp = async (order: CanteenOrder) => {
    const acct = await lookupUserWallet(order.userId);
    setTopUpAmount('100');
    setTopUpNote('Counter cash top-up');
    setTopUpTarget({
      uid: order.userId,
      name: order.userName,
      email: order.userEmail,
      currentBalance: acct.balance,
    });
  };

  const handleSubmitTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topUpTarget) return;
    setTopUpSubmitting(true);
    try {
      const res = await topUpCustomerWallet(topUpTarget.uid, Number(topUpAmount), topUpNote);
      setFeedbackBanner(res.message);
      setTopUpTarget(null);
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'Could not top up wallet.');
    } finally {
      setTopUpSubmitting(false);
    }
  };

  const handleStockToggle = async (itemId: string, itemName: string, nextAvailable: boolean) => {
    try {
      await toggleMenuItemAvailability(itemId, nextAvailable);
      setStockInputDrafts((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      setFeedbackBanner(
        nextAvailable
          ? `${itemName} marked Available and restored in stock.`
          : `${itemName} marked Unavailable (Sold Out). Any unstarted 'placed' orders with this item were refunded to Saptien Wallet.`
      );
    } catch (err) {
      setFeedbackBanner(
        err instanceof Error ? err.message : `Could not update ${itemName} stock.`
      );
    }
  };

  const handleStockDelta = async (itemId: string, itemName: string, delta: number) => {
    try {
      await adjustMenuItemInventory(itemId, delta);
      setStockInputDrafts((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      setFeedbackBanner(
        `${itemName} stock updated (${delta > 0 ? `+${delta}` : delta} portions).`
      );
    } catch (err) {
      setFeedbackBanner(
        err instanceof Error ? err.message : `Could not adjust ${itemName} quantity.`
      );
    }
  };

  const handleCommitTypedStock = async (itemId: string, itemName: string, rawVal: string) => {
    const trimmed = rawVal.trim();
    if (trimmed === '') {
      setStockInputDrafts((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      return;
    }
    const parsed = Math.min(999, Math.max(0, Math.floor(Number(trimmed))));
    if (!Number.isFinite(parsed)) return;
    try {
      await updateMenuItemInventory(itemId, parsed);
      setStockInputDrafts((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      setFeedbackBanner(
        parsed === 0
          ? `${itemName} quantity set to 0 (Unavailable / Sold Out).`
          : `${itemName} stock quantity updated to ${parsed} portions.`
      );
    } catch (err) {
      setFeedbackBanner(
        err instanceof Error ? err.message : `Could not set ${itemName} quantity.`
      );
    }
  };

  const handleRateWindowChange = async (windowMinutes: RateLimitWindowMinutes) => {
    await updateSettings({ rateLimitWindowMinutes: windowMinutes });
    setFeedbackBanner(
      `Kitchen order window updated to Per ${windowMinutes === 30 ? '30 Minutes' : '1 Hour'} (max ${orderRateLimit.maxOrders} orders).`
    );
  };

  const handleMaxOrdersChange = async (nextMax: number) => {
    const clamped = Math.min(500, Math.max(1, Math.floor(nextMax)));
    await updateSettings({ maxOrdersPerWindow: clamped });
  };

  const applyRatePreset = async (windowMinutes: RateLimitWindowMinutes, maxOrders: number) => {
    await updateSettings({
      rateLimitWindowMinutes: windowMinutes,
      maxOrdersPerWindow: maxOrders,
    });
    setFeedbackBanner(
      `Applied preset: Max ${maxOrders} orders per ${windowMinutes === 30 ? '30 Minutes' : '1 Hour'}.`
    );
  };

  return (
    <div className="space-y-6 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ChefHat className="h-6 w-6 text-amber-600" />
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Live Kitchen Preparation Queue
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Zero pre-seeded orders · Only real student orders appear here sorted by Ready-by pickup slot
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {orders.length > 0 && currentUser?.role === 'admin' && (
            <button
              type="button"
              onClick={async () => {
                const res = await clearAllOrders();
                setFeedbackBanner(res.message);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5 text-slate-500" />
              <span>Reset Queue (0)</span>
            </button>
          )}

          <div className="flex rounded-2xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              aria-pressed={filterTab === 'active'}
              onClick={() => setFilterTab('active')}
              className={`min-h-[40px] rounded-xl px-4 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                filterTab === 'active'
                  ? 'mac-pill-active'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Active Queue ({activeOrders.length})
            </button>
            <button
              type="button"
              aria-pressed={filterTab === 'completed'}
              onClick={() => setFilterTab('completed')}
              className={`min-h-[40px] rounded-xl px-4 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                filterTab === 'completed'
                  ? 'mac-pill-active'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              History &amp; Refunds ({completedOrders.length})
            </button>
          </div>
        </div>
      </div>

      {/* Kitchen-Friendly Customizable Per-Hour / Per-30-Minute Order Acceptance Limit Controller */}
      <section
        aria-label="Kitchen Order Rate Limit Controller"
        className="mac-glass-card rounded-3xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-amber-600" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Customizable Kitchen Order Limit (Per-Hour / Per-30-Min Cap)
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Restrict how many orders the kitchen accepts per 1 Hour or per 30 Minutes (default: 30 orders/hour). Fully customizable by Kitchen Staff &amp; Canteen Owner.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Window Selector: Per 1 Hour vs Per 30 Minutes */}
            <div
              role="group"
              aria-label="Order rate limit window"
              className="inline-flex rounded-2xl border border-slate-200 bg-slate-100 p-1"
            >
              <button
                type="button"
                aria-pressed={orderRateLimit.windowMinutes === 60}
                onClick={() => handleRateWindowChange(60)}
                className={`min-h-[36px] rounded-xl px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  orderRateLimit.windowMinutes === 60
                    ? 'mac-pill-active'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Per 1 Hour (60m)
              </button>
              <button
                type="button"
                aria-pressed={orderRateLimit.windowMinutes === 30}
                onClick={() => handleRateWindowChange(30)}
                className={`min-h-[36px] rounded-xl px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  orderRateLimit.windowMinutes === 30
                    ? 'mac-pill-active'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Per 30 Minutes (30m)
              </button>
            </div>
          </div>
        </div>

        {/* Customizer Controls Row: Steppers + Slider + Quick Presets */}
        <div className="grid grid-cols-1 gap-4 pt-1 lg:grid-cols-12 lg:items-center">
          {/* Left: Stepper + Direct Input */}
          <div className="flex flex-wrap items-center gap-2.5 lg:col-span-5">
            <span className="text-xs font-semibold text-slate-700">
              Max Orders / {orderRateLimit.windowLabel}:
            </span>
            <div className="inline-flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => handleMaxOrdersChange(orderRateLimit.maxOrders - 5)}
                aria-label="Decrease order limit by 5"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <input
                type="number"
                aria-label="Maximum orders per window"
                min={1}
                max={500}
                value={orderRateLimit.maxOrders}
                onChange={(e) => handleMaxOrdersChange(Number(e.target.value) || 30)}
                className="h-9 w-16 rounded-xl border border-slate-200 bg-white text-center font-mono text-sm font-bold text-slate-900 tabular-nums"
              />
              <button
                type="button"
                onClick={() => handleMaxOrdersChange(orderRateLimit.maxOrders + 5)}
                aria-label="Increase order limit by 5"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Middle: Range Slider */}
          <div className="lg:col-span-4">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>Adjust Capacity Slider</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {orderRateLimit.maxOrders} orders / {orderRateLimit.shortWindowLabel}
              </span>
            </div>
            <input
              type="range"
              aria-label="Slide to customize kitchen order cap"
              min={1}
              max={120}
              step={1}
              value={Math.min(120, orderRateLimit.maxOrders)}
              onChange={(e) => handleMaxOrdersChange(Number(e.target.value))}
              className="mt-1.5 w-full"
            />
          </div>

          {/* Right: 1-Tap Kitchen Presets */}
          <div className="flex flex-wrap items-center gap-1.5 lg:col-span-3 lg:justify-end">
            {(
              [
                { w: 30 as const, max: 15, label: '15 / 30m' },
                { w: 60 as const, max: 30, label: '30 / 1h (Default)' },
                { w: 60 as const, max: 45, label: '45 / 1h' },
                { w: 60 as const, max: 60, label: '60 / 1h' },
              ]
            ).map((preset) => {
              const isSelected =
                orderRateLimit.windowMinutes === preset.w &&
                orderRateLimit.maxOrders === preset.max;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyRatePreset(preset.w, preset.max)}
                  className={`min-h-[34px] rounded-xl border px-2.5 py-1 font-mono text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    isSelected ? 'mac-pill-active' : 'mac-pill-inactive'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Utilization Meter */}
        <div className="border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700">
              {orderRateLimit.statusSummary}
            </span>
            <span
              className={`font-mono font-bold tabular-nums ${
                orderRateLimit.isLimitReached
                  ? 'text-red-700'
                  : orderRateLimit.isNearLimit
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {orderRateLimit.utilizationPercent}% of {orderRateLimit.windowLabel} cap used
            </span>
          </div>
          <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                orderRateLimit.isLimitReached
                  ? 'bg-red-600'
                  : orderRateLimit.isNearLimit
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
              }`}
              style={{ width: `${Math.max(3, orderRateLimit.utilizationPercent)}%` }}
            />
          </div>
        </div>
      </section>

      {feedbackBanner && (
        <div
          role="status"
          className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-950"
        >
          <span>{feedbackBanner}</span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-xs font-bold text-emerald-800 underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {pendingPaidOrders.length > 0 && (
        <section
          aria-label="Paid orders awaiting queue sync"
          className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-4 space-y-2.5 dark:border-amber-500/50 dark:bg-amber-950/40"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-amber-700 dark:text-amber-300" />
              <h2 className="font-display text-sm font-bold text-amber-950 dark:text-amber-100">
                Paid Orders Awaiting Queue Sync ({pendingPaidOrders.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void refreshPendingPaidOrders()}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
            >
              Refresh
            </button>
          </div>
          <p className="text-[11px] text-amber-900/90 dark:text-amber-200">
            These customers completed payment, but their phone lost signal before saving to the live queue. Ask them to tap &ldquo;Retry Sending Order&rdquo; or resolve after verifying at the counter.
          </p>
          <div className="space-y-2">
            {pendingPaidOrders.map((rec) => (
              <div
                key={rec.orderId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-white px-3.5 py-2.5 text-xs dark:border-amber-500/30 dark:bg-slate-900"
              >
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-slate-100">
                    ₹{rec.totalAmount} · {rec.userName} ({rec.studentStaffId})
                  </p>
                  <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {rec.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                    {rec.upiUtr ? ` · UTR: ${rec.upiUtr}` : ''}
                  </p>
                  <p className="font-mono text-[10px] text-slate-500">
                    Ref: {rec.paymentId} · Order: {rec.orderId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void dismissPendingPaidOrder(rec.orderId)}
                  className="min-h-[34px] rounded-xl border border-slate-300 bg-slate-50 px-3 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  Mark Resolved
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Live Kitchen Station Load Visualization & Interactive Urgency Filters */}
      {filterTab === 'active' && (
        <div className="mac-glass-card rounded-3xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">
                Real-Time Station Urgency Distribution
              </h2>
              <p className="text-xs text-slate-500">
                Click any urgency bucket below to isolate tickets or search by token / dish
              </p>
              <div className="mt-2 inline-flex flex-wrap items-center gap-2">
                <span className="mac-pill-inactive inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {studentsOnline === 1
                    ? '1 student ordering now'
                    : `${studentsOnline} students ordering now`}
                </span>
                <span className="mac-pill-inactive rounded-xl px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                  {activeOrders.length} live{' '}
                  {activeOrders.length === 1 ? 'ticket' : 'tickets'} ·{' '}
                  {presenceSummary.otherPortals > 0
                    ? `${presenceSummary.otherPortals} on other portals`
                    : 'counter idle'}
                </span>
              </div>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Filter kitchen queue by token or dish"
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Search Token # or Dish..."
                className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {/* Stacked Proportion Bar */}
          {urgencyBreakdown.total > 0 && (
            <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 flex">
              {urgencyBreakdown.red > 0 && (
                <div
                  style={{ width: `${(urgencyBreakdown.red / urgencyBreakdown.total) * 100}%` }}
                  className="bg-red-600 transition-all duration-300"
                  title={`Urgent: ${urgencyBreakdown.red}`}
                />
              )}
              {urgencyBreakdown.amber > 0 && (
                <div
                  style={{ width: `${(urgencyBreakdown.amber / urgencyBreakdown.total) * 100}%` }}
                  className="bg-amber-500 transition-all duration-300"
                  title={`Approaching: ${urgencyBreakdown.amber}`}
                />
              )}
              {urgencyBreakdown.green > 0 && (
                <div
                  style={{ width: `${(urgencyBreakdown.green / urgencyBreakdown.total) * 100}%` }}
                  className="bg-emerald-500 transition-all duration-300"
                  title={`On Schedule: ${urgencyBreakdown.green}`}
                />
              )}
              {urgencyBreakdown.ready > 0 && (
                <div
                  style={{ width: `${(urgencyBreakdown.ready / urgencyBreakdown.total) * 100}%` }}
                  className="bg-sky-600 transition-all duration-300"
                  title={`Ready at Counter: ${urgencyBreakdown.ready}`}
                />
              )}
            </div>
          )}

          {/* Interactive Urgency Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: `All Active (${urgencyBreakdown.total})` },
                { id: 'red', label: `Red · Cook Now (${urgencyBreakdown.red})` },
                { id: 'amber', label: `Amber · ≤5m (${urgencyBreakdown.amber})` },
                { id: 'green', label: `Green · >5m (${urgencyBreakdown.green})` },
                { id: 'ready', label: `Ready at Counter (${urgencyBreakdown.ready})` },
              ] as const
            ).map((pill) => {
              const active = urgencyFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setUrgencyFilter(pill.id)}
                  className={`min-h-[38px] rounded-xl border px-3.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    active ? 'mac-pill-active' : 'mac-pill-inactive'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {filterTab === 'active' ? (
        displayedActiveOrders.length === 0 ? (
          <div className="mac-glass-card rounded-3xl p-12 text-center">
            <PackageCheck className="mx-auto h-10 w-10 text-emerald-600" />
            <h2 className="mt-3 font-display text-lg font-bold text-slate-900">
              {activeOrders.length === 0
                ? 'Zero orders in kitchen queue — Ready for incoming student orders!'
                : 'No tickets match your current urgency/search filter'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {activeOrders.length === 0
                ? 'When you place an order on the Student Ordering screen, it appears here immediately so the kitchen can accept it and print the GST Token Bill.'
                : 'Reset the filter above to view all active kitchen tokens.'}
            </p>
            {activeOrders.length === 0 ? (
              <button
                type="button"
                onClick={() => navigateToPortal('order')}
                className="mac-pill-active mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold cursor-pointer"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Go to 1. Student Ordering to Place an Order</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setUrgencyFilter('all');
                  setQueueSearch('');
                }}
                className="mt-4 min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Show All Active Tickets ({activeOrders.length})
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {displayedActiveOrders.map((order) => {
              const urgencyInfo = calculateStartCookingUrgency(
                order.slotTime,
                order.maxPrepTimeMinutes
              );

              const cardStyle =
                order.status === 'ready'
                  ? 'border-emerald-300 bg-emerald-50/50'
                  : urgencyInfo.urgency === 'red'
                    ? 'border-red-300 bg-red-50/60'
                    : urgencyInfo.urgency === 'amber'
                      ? 'border-amber-300 bg-amber-50/60'
                      : 'border-emerald-200 bg-emerald-50/30';

              const badgeText =
                order.status === 'ready'
                  ? 'Ready at Counter — Awaiting Pickup'
                  : urgencyInfo.urgency === 'red'
                    ? `Urgent · ${urgencyInfo.countdownLabel}`
                    : urgencyInfo.urgency === 'amber'
                      ? `Approaching · ${urgencyInfo.countdownLabel}`
                      : `On Schedule · ${urgencyInfo.countdownLabel}`;


              return (
                <article
                  key={order.id}
                  className={`flex flex-col justify-between rounded-3xl border-2 p-5 shadow-xs ${cardStyle}`}
                >
                  <div>
                    {/* Top Row: Token, Order Type, Table Number, Ready-By */}
                    <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 pb-3.5">
                      <div className="flex items-center gap-3">
                        <div className="flex h-12 w-16 items-center justify-center rounded-2xl bg-slate-900 font-mono text-lg font-bold text-amber-400 tabular-nums dark:border dark:border-amber-400/35 dark:bg-slate-950">
                          #{order.tokenNumber}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                            <span>
                              {order.orderType === 'dine_in' ? 'Dine-in' : 'Takeaway'}
                            </span>
                            {order.orderType === 'dine_in' && order.tableNumber && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-amber-800">
                                  Table {order.tableNumber}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-xs text-slate-600">
                            {order.userName} ({order.studentStaffId})
                          </p>
                          {(order.upiUtr || order.paymentVerificationStatus) && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {order.upiUtr && (
                                <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-slate-800 border border-slate-300 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
                                  UTR: {order.upiUtr}
                                </span>
                              )}
                              {order.paymentVerificationStatus === 'verified' && (
                                <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200">
                                  UTR Verified
                                </span>
                              )}
                              {order.paymentVerificationStatus === 'pending_utr' && (
                                <button
                                  type="button"
                                  data-testid={`kitchen-verify-utr-${order.id}`}
                                  onClick={() =>
                                    void verifyOrderPaymentUtr(order.id, 'verified')
                                      .then(() =>
                                        setFeedbackBanner(
                                          `Verified UPI UTR for Token #${order.tokenNumber}.`
                                        )
                                      )
                                      .catch((err) =>
                                        setFeedbackBanner(
                                          err instanceof Error ? err.message : 'Could not verify UTR.'
                                        )
                                      )
                                  }
                                  className="inline-flex min-h-[26px] items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 font-mono text-[10px] font-bold text-white hover:bg-emerald-500 cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>Verify UTR</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="text-right">
                        <p className="font-mono text-base font-extrabold text-slate-900 tabular-nums">
                          ₹{order.totalAmount}
                        </p>
                        <p className="text-[11px] font-semibold text-slate-500">
                          Ready-by {formatTime12Hour(order.slotTime)}
                        </p>
                      </div>
                    </div>

                    {order.paymentVerificationStatus === 'pending_utr' && (
                      <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-200">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
                        <span>
                          Verify exact <strong>₹{order.totalAmount}</strong> received in UPI app
                          {order.upiUtr ? ` for UTR ${order.upiUtr}` : ''} before accepting.
                        </span>
                      </div>
                    )}

                    {/* Start Cooking At & Countdown Strip */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/90 px-3.5 py-2.5 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                        <Timer className="h-4 w-4 text-amber-600" />
                        <span>
                          Start cooking at{' '}
                          <strong className="font-mono tabular-nums">
                            {urgencyInfo.startCookingTimeStr}
                          </strong>{' '}
                          (max prep {order.maxPrepTimeMinutes}m)
                        </span>
                      </div>
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          urgencyInfo.urgency === 'red'
                            ? 'text-red-700'
                            : urgencyInfo.urgency === 'amber'
                              ? 'text-amber-800'
                              : 'text-emerald-800'
                        }`}
                      >
                        {badgeText}
                      </span>
                    </div>

                    {/* Items to Prepare */}
                    <div className="mt-3.5 space-y-2 rounded-2xl bg-white p-3.5">
                      {order.items.map((item) => (
                        <div
                          key={item.itemId}
                          className="flex items-center justify-between text-sm font-semibold text-slate-900"
                        >
                          <span>
                            <strong className="font-mono text-amber-700 tabular-nums">
                              {item.quantity}×
                            </strong>{' '}
                            {item.name}
                          </span>
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            {item.prepTimeMinutes}m prep
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Kitchen Workflow Buttons: Accept & Print GST Bill -> Mark ready -> Hand over */}
                  <div className="mt-4 space-y-2 pt-2">
                    {order.status === 'placed' && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => handleAcceptAndPrintBill(order)}
                          className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer"
                        >
                          <Printer className="h-4 w-4 text-amber-400 dark:text-slate-950" />
                          <span>Accept &amp; Print GST Bill</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReject(order.id, order.tokenNumber)}
                          className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-red-300 bg-white px-4 py-2.5 text-xs font-bold text-red-700 hover:bg-red-50 cursor-pointer"
                        >
                          <XCircle className="h-4 w-4" />
                          <span>Reject &amp; Refund</span>
                        </button>
                      </div>
                    )}

                    {order.status === 'preparing' && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleAdvanceStatus(order.id, order.tokenNumber, 'ready')}
                            className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-600 cursor-pointer"
                          >
                            <Bell className="h-4 w-4" />
                            <span>Mark Ready</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReject(order.id, order.tokenNumber)}
                            className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-red-300 bg-white px-4 py-2.5 text-xs font-bold text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <XCircle className="h-4 w-4" />
                            <span>Item Ran Out (Refund)</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPrintedBillOrderId(order.id)}
                          className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
                        >
                          <Receipt className="h-3.5 w-3.5 text-amber-600" />
                          <span>View / Reprint Physical GST Bill &amp; Token #{order.tokenNumber}</span>
                        </button>
                      </div>
                    )}

                    {order.status === 'ready' && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <button
                            type="button"
                            onClick={() => handleAdvanceStatus(order.id, order.tokenNumber, 'collected')}
                            className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400 cursor-pointer"
                          >
                            <CheckCircle2 className="h-4 w-4 text-emerald-400 dark:text-slate-950" />
                            <span>Verify Token &amp; Hand Over</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              simulateOrderAgedReadyForNoShow(order.id).catch((err) =>
                                setFeedbackBanner(
                                  err instanceof Error ? err.message : 'Could not mark no-show.'
                                )
                              );
                            }}
                            className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Clock className="h-4 w-4 text-amber-600" />
                            <span>Mark No-Show ({settings.noShowMinutes}m+)</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPrintedBillOrderId(order.id)}
                          className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
                        >
                          <Receipt className="h-3.5 w-3.5 text-amber-600" />
                          <span>View / Reprint Physical GST Bill &amp; Token #{order.tokenNumber}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : (
        <div className="space-y-3">
          {completedOrders.map((order) => (
            <div
              key={order.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 text-xs"
            >
              <div className="flex items-center gap-3">
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  #{order.tokenNumber}
                </span>
                <div>
                  <p className="font-semibold text-slate-900">
                    {order.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                  </p>
                  <p className="text-slate-500">
                    {order.userName} · Slot {formatTime12Hour(order.slotTime)} · Status:{' '}
                    <strong className="uppercase">{order.status}</strong>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleOpenTopUp(order)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  <span>Top up wallet</span>
                </button>
                {isOrderRefundableToWallet(order) && (
                  <button
                    type="button"
                    data-testid={`kitchen-refund-wallet-${order.id}`}
                    onClick={() => setConfirmRefundOrder(order)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    <span>Refund to wallet</span>
                  </button>
                )}
                {order.status === 'collected' && (
                  <button
                    type="button"
                    onClick={() => setPrintedBillOrderId(order.id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5 text-amber-600" />
                    <span>GST Bill</span>
                  </button>
                )}
                <div className="text-right">
                  <p className="font-mono font-bold text-slate-900 tabular-nums">
                    ₹{order.totalAmount}
                  </p>
                  {order.refundStatus === 'processed' && (
                    <p className="font-mono text-[11px] font-semibold text-emerald-700">
                      Refunded to wallet ({order.refundId})
                    </p>
                  )}
                  {(order.refundStatus === 'pending' || order.refundStatus === 'processing') && (
                    <p className="font-mono text-[11px] font-semibold text-amber-700">
                      Refund pending
                    </p>
                  )}
                </div>
              </div>
            </div>
          ))}

          {hasMoreOrders && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMoreOrders}
                onClick={() => void loadMoreOrders()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <Clock className={`h-3.5 w-3.5 ${loadingMoreOrders ? 'animate-spin' : ''}`} />
                <span>{loadingMoreOrders ? 'Loading older orders...' : 'Load Older Orders'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Quick Kitchen Stock & Quantity Switchboard (-1, Type Quantity, +1, +10, Make Unavailable) */}
      <section className="mac-glass-card rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Quick Kitchen Stock &amp; Quantity Switchboard ({menu.length} Dishes)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Type an exact stock count, tap -1 / +1 / +10, or mark an item Unavailable (Sold Out). Changes sync immediately to Student Ordering.
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {menu.map((item) => {
            const liveCount = resolveMenuItemInventoryCount(item);
            const isAvailable = item.available && liveCount > 0;
            const draftVal =
              stockInputDrafts[item.id] !== undefined
                ? stockInputDrafts[item.id]
                : String(liveCount);

            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white/80 px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-bold text-slate-900">{item.name}</span>
                    <span className="font-mono font-semibold text-slate-600 tabular-nums">
                      ₹{item.price}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {item.category} ·{' '}
                    <strong
                      className={
                        !isAvailable
                          ? 'text-red-700'
                          : liveCount < 5
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }
                    >
                      {isAvailable ? `${liveCount} in stock` : '0 in stock (Unavailable)'}
                    </strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {/* -1 button */}
                  <button
                    type="button"
                    onClick={() => handleStockDelta(item.id, item.name, -1)}
                    disabled={liveCount <= 0}
                    aria-label={`Decrease ${item.name} stock by 1`}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white font-mono text-xs font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    -1
                  </button>

                  {/* Type-in stock quantity input */}
                  <input
                    type="number"
                    min={0}
                    max={999}
                    aria-label={`${item.name} stock quantity`}
                    value={draftVal}
                    onChange={(e) => {
                      const val = e.target.value;
                      setStockInputDrafts((prev) => ({ ...prev, [item.id]: val }));
                    }}
                    onBlur={(e) => handleCommitTypedStock(item.id, item.name, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleCommitTypedStock(
                          item.id,
                          item.name,
                          (e.target as HTMLInputElement).value
                        );
                      }
                    }}
                    className="h-9 w-16 rounded-xl border border-slate-300 bg-white px-2 text-center font-mono text-xs font-bold text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
                  />

                  {/* +1 button */}
                  <button
                    type="button"
                    onClick={() => handleStockDelta(item.id, item.name, 1)}
                    aria-label={`Increase ${item.name} stock by 1`}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white font-mono text-xs font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
                  >
                    +1
                  </button>

                  {/* +10 button */}
                  <button
                    type="button"
                    onClick={() => handleStockDelta(item.id, item.name, 10)}
                    aria-label={`Increase ${item.name} stock by 10`}
                    className="flex h-9 items-center justify-center rounded-xl border border-teal-200 bg-teal-50 px-2.5 font-mono text-xs font-bold text-teal-900 hover:bg-teal-100 cursor-pointer"
                  >
                    +10
                  </button>

                  {/* Available / Make Unavailable toggle */}
                  <button
                    type="button"
                    onClick={() => handleStockToggle(item.id, item.name, !isAvailable)}
                    className={`min-h-[36px] rounded-xl px-3 py-1.5 font-semibold transition cursor-pointer whitespace-nowrap ${
                      isAvailable
                        ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                        : 'bg-red-100 text-red-900 hover:bg-red-200'
                    }`}
                  >
                    {isAvailable ? 'Available' : 'Unavailable'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Confirm Refund to Saptien Wallet Sheet */}
      {confirmRefundOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm refund to Saptien Wallet"
          className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto overscroll-y-contain touch-pan-y bg-slate-950/60 p-0 sm:items-center sm:p-4"
          onClick={() => !refundSubmitting && setConfirmRefundOrder(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-slate-900"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800">
                <Wallet className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Credit ₹{confirmRefundOrder.totalAmount} to their Saptien Wallet?
                </h3>
                <p className="text-xs text-slate-500">
                  Token #{confirmRefundOrder.tokenNumber} · {confirmRefundOrder.userName}
                </p>
              </div>
            </div>
            <p className="mt-4 rounded-2xl bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              This adds <strong>₹{confirmRefundOrder.totalAmount}</strong> to their wallet balance right away. Each order can only be refunded once.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={refundSubmitting}
                onClick={() => setConfirmRefundOrder(null)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-refund-wallet-btn"
                disabled={refundSubmitting}
                onClick={() => void handleConfirmRefundToWallet()}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
              >
                {refundSubmitting ? 'Refunding...' : `Confirm ₹${confirmRefundOrder.totalAmount}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Counter Cash Top-Up Modal */}
      {topUpTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Top up Saptien Wallet"
          className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto overscroll-y-contain touch-pan-y bg-slate-950/60 p-0 sm:items-center sm:p-4"
          onClick={() => !topUpSubmitting && setTopUpTarget(null)}
        >
          <form
            onSubmit={handleSubmitTopUp}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-slate-900"
          >
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Top up Saptien Wallet
              </h3>
              <p className="text-xs text-slate-500">
                {topUpTarget.name} · {topUpTarget.email} · Current balance:{' '}
                <strong className="font-mono">₹{topUpTarget.currentBalance}</strong>
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Cash received (₹1 – ₹10,000)
              </label>
              <input
                type="number"
                required
                min={1}
                max={10000}
                step={1}
                value={topUpAmount}
                onChange={(e) => setTopUpAmount(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-base font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Note (optional)
              </label>
              <input
                type="text"
                maxLength={120}
                value={topUpNote}
                onChange={(e) => setTopUpNote(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={topUpSubmitting}
                onClick={() => setTopUpTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={topUpSubmitting}
                className="min-h-[44px] rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                {topUpSubmitting ? 'Adding...' : `Add ₹${topUpAmount || 0}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Physical 80mm Thermal GST Bill & Counter Token Modal */}
      <PhysicalGstBillModal
        order={orders.find((o) => o.id === printedBillOrderId) || null}
        onClose={() => setPrintedBillOrderId(null)}
        contextLabel="Kitchen KDS · Printed 80mm GST Bill & Student Collection Token"
      />
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Star,
  XCircle,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import {
  calculateOrderEtaAndProgress,
  canRateOrderExperience,
  formatTime12Hour,
  generateGstTaxBill,
  ORDER_RATING_LABELS,
  shouldShowOrdersSkeleton,
  type CanteenOrder,
} from '../utils/canteenLogic';
import { PhysicalGstBillModal } from './PhysicalGstBillModal';
import { PaymentTermsModal } from './PaymentTermsModal';
import { CustomerOrdersSkeleton } from './MacGlassSkeletons';

interface CustomerOrdersViewProps {
  onNavigateToMenu: () => void;
}

type OrderFilterTab = 'all' | 'active' | 'completed' | 'exception' | 'campus_live';

const DELIVERY_STAGE_LABELS = [
  'About to be accepted',
  'Order accepted',
  'Preparing',
  'Prepared',
];

export const CustomerOrdersView: React.FC<CustomerOrdersViewProps> = ({ onNavigateToMenu }) => {
  const {
    orders,
    myOrders,
    hasMoreOrders,
    loadingMoreOrders,
    loadMoreOrders,
    ordersLoading,
    ordersSyncing,
    settings,
    readyBannerOrder,
    dismissReadyBanner,
    syncOrdersNow,
    cancelCustomerOrder,
    orderAgainFromPastOrder,
    stepActiveOrderDemoStage,
    syncStatus,
    pushPermission,
    pushAlertsEnabled,
    enableBrowserPushNotifications,
    togglePushAlertsEnabled,
    sendTestOrderReadyPush,
    openOrderFeedbackModal,
  } = useCanteen();

  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<OrderFilterTab>('all');
  const [expandedReceiptId, setExpandedReceiptId] = useState<string | null>(null);
  const [selectedBillOrderId, setSelectedBillOrderId] = useState<string | null>(null);
  const [isPaymentTermsOpen, setIsPaymentTermsOpen] = useState<boolean>(false);

  const anyReadyOrders = myOrders.filter((o) => o.status === 'ready');

  const orderSummary = useMemo(() => {
    const activeCount = myOrders.filter(
      (o) => o.status === 'placed' || o.status === 'preparing' || o.status === 'ready'
    ).length;
    const completedCount = myOrders.filter((o) => o.status === 'collected').length;
    const exceptionCount = myOrders.filter(
      (o) => o.status === 'cancelled' || o.status === 'rejected' || o.status === 'no_show'
    ).length;
    const validOrders = myOrders.filter(
      (o) => o.status !== 'cancelled' && o.status !== 'rejected'
    );
    const totalSpent = validOrders.reduce((sum, o) => sum + o.totalAmount, 0);
    const totalSaved = validOrders.reduce((sum, o) => sum + (o.discount || 0), 0);

    return {
      activeCount,
      completedCount,
      exceptionCount,
      totalSpent,
      totalSaved,
    };
  }, [myOrders]);

  const filteredOrders = useMemo(() => {
    if (statusFilter === 'campus_live') {
      return [...orders].sort((a, b) => b.createdAtMs - a.createdAtMs);
    }
    const sourceList = myOrders;
    return sourceList.filter((o) => {
      if (statusFilter === 'active') {
        return o.status === 'placed' || o.status === 'preparing' || o.status === 'ready';
      }
      if (statusFilter === 'completed') {
        return o.status === 'collected';
      }
      if (statusFilter === 'exception') {
        return o.status === 'cancelled' || o.status === 'rejected' || o.status === 'no_show';
      }
      return true;
    });
  }, [myOrders, orders, statusFilter]);

  const handleCancelOrder = async (order: CanteenOrder) => {
    setCancellingId(order.id);
    setActionFeedback(null);
    try {
      const refund = await cancelCustomerOrder(order.id);
      setActionFeedback(
        refund?.refundStatus === 'processed'
          ? `Token #${order.tokenNumber} cancelled${
              refund.refundId ? ` · refund ${refund.refundId}` : ''
            } · ₹${order.totalAmount} refund requested.`
          : `Token #${order.tokenNumber} cancelled. The refund could not be completed automatically — please show your token at the counter.`
      );
    } catch (err: unknown) {
      setActionFeedback(err instanceof Error ? err.message : 'Could not cancel order.');
    } finally {
      setCancellingId(null);
    }
  };

  const handleOrderAgain = (order: CanteenOrder) => {
    const { addedCount, skippedNames } = orderAgainFromPastOrder(order);
    if (addedCount === 0) {
      setActionFeedback(
        `Could not re-order Token #${order.tokenNumber}: all items (${skippedNames.join(', ')}) are currently sold out.`
      );
      return;
    }
    if (skippedNames.length > 0) {
      setActionFeedback(
        `Added ${addedCount} available item(s) to cart. Skipped sold-out item(s): ${skippedNames.join(', ')}.`
      );
    }
    onNavigateToMenu();
  };

  const handleEnablePush = async () => {
    const perm = await enableBrowserPushNotifications();
    if (perm === 'granted') {
      setActionFeedback(
        'Browser Push Notifications enabled! You will be alerted immediately when your order moves from Preparing to Ready.'
      );
    } else if (perm === 'denied') {
      setActionFeedback(
        'Browser notification permission is blocked in your browser settings. In-app sound & banner alerts remain active.'
      );
    } else {
      setActionFeedback(
        'Ready Push Alerts enabled! You will receive a sound + banner alert (and OS push notification when permitted) as soon as Kitchen marks your order Ready.'
      );
    }
  };

  const handleTestReadyPush = async () => {
    await sendTestOrderReadyPush();
    setActionFeedback(
      'Sent a test "Order Ready for Collection" browser push notification + audio chime!'
    );
  };

  return (
    <div className="space-y-6 pb-36">
      {/* Big "Your order is ready" Banner */}
      {(readyBannerOrder || anyReadyOrders.length > 0) && (
        <div
          role="alert"
          className="mac-glass-card rounded-3xl border border-emerald-400/60 bg-emerald-50/75 p-6 text-slate-900"
        >
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-700">
                <BellRing className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-bold tracking-wide text-emerald-700">
                  Counter Pickup Alert · Push Notification Triggered
                </p>
                <h2 className="mt-0.5 font-display text-2xl font-bold text-slate-900">
                  Your order is ready!
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Please show Token{' '}
                  <span className="font-mono font-bold text-amber-700">
                    #{(readyBannerOrder || anyReadyOrders[0]).tokenNumber}
                  </span>{' '}
                  at the Saptien pickup counter within 20 minutes to avoid automatic no-show expiry.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="ready-banner-print-receipt-btn"
                onClick={() =>
                  setSelectedBillOrderId((readyBannerOrder || anyReadyOrders[0]).id)
                }
                className="mac-pill-inactive inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-slate-800 cursor-pointer whitespace-nowrap"
              >
                <Printer className="h-4 w-4 text-amber-600" />
                <span>Print Receipt</span>
              </button>
              <button
                type="button"
                data-testid="ready-banner-rate-btn"
                onClick={() => openOrderFeedbackModal(readyBannerOrder || anyReadyOrders[0])}
                className="mac-pill-active inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Star className="h-4 w-4" />
                <span>Rate Experience</span>
              </button>
              {readyBannerOrder && (
                <button
                  type="button"
                  onClick={dismissReadyBanner}
                  className="mac-pill-inactive min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  Dismiss Alert
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Browser Push Notification Control Card (Preparing -> Ready Alert) */}
      <section
        aria-label="Browser Push Notification Settings"
        className="mac-glass-card flex flex-col justify-between gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:rounded-3xl sm:px-5"
      >
        <div className="flex items-start gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
              pushAlertsEnabled
                ? 'bg-emerald-500/20 text-emerald-700'
                : 'bg-slate-200/70 text-slate-500'
            }`}
          >
            {pushAlertsEnabled ? (
              <Bell className="h-5 w-5" />
            ) : (
              <BellOff className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-bold text-slate-900">
                Browser Push Notification (Preparing &rarr; Ready)
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  pushPermission === 'granted' && pushAlertsEnabled
                    ? 'bg-emerald-100 text-emerald-800'
                    : pushAlertsEnabled
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {pushPermission === 'granted' && pushAlertsEnabled
                  ? 'Browser Push Active'
                  : pushAlertsEnabled
                    ? 'Ready Alert Armed'
                    : 'Muted'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Automatically sends a browser push notification &amp; sound chime the moment Kitchen marks your order <strong>Ready</strong> for collection.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pushPermission === 'default' && (
            <button
              type="button"
              onClick={() => void handleEnablePush()}
              className="mac-pill-active min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              Allow Browser Push
            </button>
          )}
          <button
            type="button"
            onClick={() => togglePushAlertsEnabled(!pushAlertsEnabled)}
            className="mac-pill-inactive min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {pushAlertsEnabled ? 'Mute Alerts' : 'Unmute Alerts'}
          </button>
          <button
            type="button"
            onClick={() => void handleTestReadyPush()}
            className="mac-pill-inactive min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-bold text-emerald-700 cursor-pointer whitespace-nowrap"
          >
            Test Ready Push
          </button>
        </div>
      </section>

      {actionFeedback && (
        <div
          role="status"
          className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-800 shadow-2xs"
        >
          {actionFeedback}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            My Canteen Orders
          </h1>
          <p className="text-xs text-slate-500">
            Live ETA &amp; 0–100% progress · About to be accepted → Order accepted → Preparing → Prepared
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="open-payment-terms-orders-btn"
            onClick={() => setIsPaymentTermsOpen(true)}
            className="mac-pill-inactive inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
            <span>Payment &amp; Refund Terms</span>
          </button>
          <button
            type="button"
            data-testid="sync-customer-orders-btn"
            disabled={ordersSyncing}
            onClick={async () => {
              await syncOrdersNow({ showSkeleton: true });
              setActionFeedback('Synced live orders across all classroom phones.');
            }}
            className="mac-pill-inactive inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-amber-600 ${ordersSyncing ? 'animate-spin' : ''}`}
            />
            <span>{ordersSyncing ? 'Syncing...' : 'Sync Phones'}</span>
          </button>
          <button
            type="button"
            onClick={onNavigateToMenu}
            className="min-h-[44px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer whitespace-nowrap"
          >
            + New Pre-Order
          </button>
        </div>
      </div>

      {shouldShowOrdersSkeleton({
        ordersLoading,
        ordersSyncing,
        search: typeof window !== 'undefined' ? window.location.search : '',
        hash: typeof window !== 'undefined' ? window.location.hash : '',
      }) ? (
        <CustomerOrdersSkeleton />
      ) : (
        <>
          {/* Personal Order Summary Metrics & Interactive Filter Bar */}
          {(myOrders.length > 0 || orders.length > 0) && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="mac-glass-card rounded-2xl p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">Total Tokens</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {myOrders.length}
                  </p>
                </div>
                <div className="mac-glass-card rounded-2xl p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">Active In Kitchen</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-amber-700 tabular-nums">
                    {orderSummary.activeCount}
                  </p>
                </div>
                <div className="mac-glass-card rounded-2xl p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">Net Spend</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    ₹{orderSummary.totalSpent}
                  </p>
                </div>
                <div className="mac-glass-card rounded-2xl p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">Campus Offer Saved</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-emerald-700 tabular-nums">
                    ₹{orderSummary.totalSaved}
                  </p>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Filter my orders by status"
                className="flex items-center gap-2 overflow-x-auto pb-1"
              >
                {(
                  [
                    { id: 'all', label: `My Orders (${myOrders.length})` },
                    { id: 'active', label: `Active (${orderSummary.activeCount})` },
                    { id: 'completed', label: `Collected (${orderSummary.completedCount})` },
                    { id: 'exception', label: `Refunded / Expired (${orderSummary.exceptionCount})` },
                    { id: 'campus_live', label: `All Classroom Phones (${orders.length})` },
                  ] as const
                ).map((tab) => {
                  const active = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => setStatusFilter(tab.id)}
                      className={`min-h-[40px] rounded-xl border px-3.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        active ? 'mac-pill-active' : 'mac-pill-inactive'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {myOrders.length === 0 && orders.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center">
              <ShoppingBag className="mx-auto h-10 w-10 text-slate-400" />
              <h2 className="mt-3 font-display text-lg font-bold text-slate-900">
                No orders placed yet
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Pick your favorite South Indian tiffin items and place an instant campus pre-order.
              </p>
              <button
                type="button"
                onClick={onNavigateToMenu}
                className="mt-5 min-h-[44px] rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                Browse Menu
              </button>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center">
              <p className="font-display text-base font-bold text-slate-900">
                No orders match this status filter
              </p>
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="mt-3 min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Show All Orders
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredOrders.map((order) => {
                const etaInfo = calculateOrderEtaAndProgress(order);
                const isTerminalException =
                  order.status === 'cancelled' ||
                  order.status === 'rejected' ||
                  order.status === 'no_show';
            const isPreparing = order.status === 'preparing';
            const isReceiptOpen = expandedReceiptId === order.id;

            const statusBadgeConfig =
              order.status === 'preparing'
                ? {
                    label: 'Preparing in Kitchen',
                    badgeClass:
                      'status-preparing-pulse border-amber-300 bg-amber-100/90 text-amber-950',
                    dotClass: 'status-preparing-dot-pulse bg-amber-500',
                  }
                : order.status === 'ready'
                  ? {
                      label: 'Ready for Collection',
                      badgeClass: 'border-emerald-300 bg-emerald-100 text-emerald-900',
                      dotClass: 'bg-emerald-500',
                    }
                  : order.status === 'placed'
                    ? {
                        label: 'Placed · Awaiting Kitchen',
                        badgeClass: 'border-sky-200 bg-sky-50 text-sky-900',
                        dotClass: 'bg-sky-500',
                      }
                    : order.status === 'collected'
                      ? {
                          label: 'Collected',
                          badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
                          dotClass: 'bg-slate-400',
                        }
                      : {
                          label: order.status.toUpperCase(),
                          badgeClass: 'border-red-200 bg-red-50 text-red-800',
                          dotClass: 'bg-red-500',
                        };

            return (
              <article
                key={order.id}
                className="mac-glass-card rounded-3xl p-5"
              >
                {/* Header Row: Token Number + Status Indicator + Metadata */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/60 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="mac-pill-active flex h-12 w-16 items-center justify-center rounded-2xl font-mono text-lg font-bold tabular-nums">
                      #{order.tokenNumber}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span
                          data-testid={`order-status-indicator-${order.id}`}
                          data-order-status={order.status}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusBadgeConfig.badgeClass}`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 rounded-full ${statusBadgeConfig.dotClass}`}
                          />
                          <span>{statusBadgeConfig.label}</span>
                        </span>
                        <span className="font-semibold text-slate-900">
                          {order.orderType === 'dine_in'
                            ? `Dine-in${order.tableNumber ? ` (${order.tableNumber})` : ''}`
                            : 'Takeaway'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700 tabular-nums">
                          <Clock className="h-3.5 w-3.5 text-amber-600" />
                          Ready by {formatTime12Hour(order.slotTime)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{order.dateStr}</span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {order.userName} ({order.studentStaffId}) · Order ID: {order.id} · Payment:{' '}
                        {order.paymentId}
                        {order.upiUtr ? ` · UTR: ${order.upiUtr}` : ''}
                      </p>
                      {order.paymentVerificationStatus && order.paymentVerificationStatus !== 'sandbox' && (
                        <span
                          className={`mt-1 inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                            order.paymentVerificationStatus === 'verified'
                              ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200'
                              : 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'
                          }`}
                        >
                          {order.paymentVerificationStatus === 'verified'
                            ? 'UPI Payment Verified'
                            : 'Pending Counter UTR Check'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-right">
                    <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      ₹{order.totalAmount}
                    </p>
                    {order.discount > 0 && (
                      <p className="font-mono text-[11px] font-semibold text-emerald-700">
                        Includes ₹{order.discount} quiet-slot discount
                      </p>
                    )}
                  </div>
                </div>

                {/* Delivery-App Style Live ETA Header & 0-100% Full-Filling Bar */}
                <div className="mt-5">
                  {isTerminalException ? (
                    <div className="flex flex-col justify-between gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center">
                      <div className="flex items-center gap-2.5 text-xs font-bold text-red-900">
                        <XCircle className="h-4 w-4 shrink-0 text-red-600" />
                        <span>
                          Status:{' '}
                          {order.status === 'cancelled'
                            ? 'Cancelled by Customer'
                            : order.status === 'rejected'
                              ? 'Rejected by Kitchen'
                              : 'Expired (No-Show after 20m in Ready — No Refund)'}
                        </span>
                      </div>
                      {order.refundStatus === 'processed' ? (
                        <span className="font-mono text-xs font-semibold text-emerald-800">
                          Refund Processed{order.refundId ? ` (${order.refundId})` : ''}
                        </span>
                      ) : order.refundStatus === 'pending' || order.refundStatus === 'processing' ? (
                        <span className="font-mono text-xs font-semibold text-amber-800">
                          Refund Pending · ₹{order.totalAmount}
                        </span>
                      ) : order.refundStatus === 'failed' ? (
                        <span className="font-mono text-xs font-semibold text-red-700">
                          Refund Needs Counter Check
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div
                      className={`rounded-2xl border p-4 ${
                        isPreparing
                          ? 'border-amber-300/80 bg-amber-50/40'
                          : 'border-slate-200 bg-slate-50/80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            {isPreparing && (
                              <span
                                aria-hidden="true"
                                className="status-preparing-dot-pulse inline-block h-2.5 w-2.5 rounded-full bg-amber-500"
                              />
                            )}
                            <p className="font-display text-sm font-bold text-slate-900">
                              {etaInfo.stageTitle}
                            </p>
                          </div>
                          <p className="text-xs text-slate-500">{etaInfo.nextStepLabel}</p>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-xs font-bold text-amber-800 tabular-nums">
                            {etaInfo.etaLabel}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {etaInfo.progressPercent}%
                          </span>
                        </div>
                      </div>

                      {/* 0 to 100% Full-Filling Bar */}
                      <div
                        role="progressbar"
                        aria-label={`Token #${order.tokenNumber} preparation progress`}
                        aria-valuenow={etaInfo.progressPercent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-200"
                      >
                        <div
                          className={`progress-bar-shimmer h-full rounded-full transition-all duration-700 ease-out ${
                            etaInfo.progressPercent === 100
                              ? 'bg-emerald-600'
                              : 'bg-amber-500'
                          }`}
                          style={{ width: `${etaInfo.progressPercent}%` }}
                        />
                      </div>

                      {/* 4 Delivery Milestones */}
                      <div className="mt-2.5 grid grid-cols-4 gap-2">
                        {DELIVERY_STAGE_LABELS.map((label, idx) => {
                          const completed = idx <= etaInfo.activeStepIndex;
                          const current = idx === etaInfo.activeStepIndex;
                          const isPreparingStepActive = isPreparing && current && idx === 2;
                          return (
                            <div
                              key={label}
                              className={`flex items-center gap-1 text-xs ${
                                idx === 3 ? 'justify-end text-right' : ''
                              }`}
                            >
                              {isPreparingStepActive ? (
                                <span
                                  aria-hidden="true"
                                  className="status-preparing-dot-pulse h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500"
                                />
                              ) : (
                                completed && (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                )
                              )}
                              <span
                                className={
                                  isPreparingStepActive
                                    ? 'status-preparing-pulse rounded-md bg-amber-100/80 px-1.5 py-0.5 font-bold text-amber-950'
                                    : current
                                      ? 'font-bold text-slate-900'
                                      : completed
                                        ? 'font-semibold text-emerald-800'
                                        : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Snapshot Items List */}
                <div className="mt-4 rounded-2xl bg-slate-50 p-3.5">
                  <div className="space-y-1.5">
                    {order.items.map((item) => (
                      <div
                        key={item.itemId}
                        className="flex items-center justify-between text-xs text-slate-700"
                      >
                        <span>
                          <strong className="font-mono tabular-nums">{item.quantity}×</strong>{' '}
                          {item.name}
                        </span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          ₹{item.price * item.quantity}
                        </span>
                      </div>
                    ))}
                  </div>

                  {isReceiptOpen && (() => {
                    const gstBill = generateGstTaxBill(order, settings);
                    return (
                      <div className="mt-3 border-t border-slate-200 pt-2.5 text-[11px] text-slate-600 space-y-1 font-mono">
                        <div className="flex justify-between">
                          <span>Items Gross Value</span>
                          <span className="tabular-nums">₹{order.subtotal.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-emerald-700">
                          <span>Campus Price Offer Discount</span>
                          <span className="tabular-nums">-₹{order.discount.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Taxable Value (Excl. 5% GST)</span>
                          <span className="tabular-nums">₹{gstBill.taxableAmount.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>CGST (2.5%) + SGST (2.5%)</span>
                          <span className="tabular-nums">
                            ₹{gstBill.cgstAmount.toFixed(2)} + ₹{gstBill.sgstAmount.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between font-bold text-slate-900">
                          <span>Grand Total Paid ({order.paymentMode.toUpperCase()})</span>
                          <span className="tabular-nums">₹{order.totalAmount.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-500 dark:text-slate-400 pt-1">
                          <span>Invoice / Pickup PIN</span>
                          <span>
                            {gstBill.invoiceNumber} · {gstBill.pickupVerificationCode}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Customer Order Experience Rating Summary or Prompt (Ready / Collected Orders) */}
                {canRateOrderExperience(order) && (
                  <div className="mt-4">
                    {typeof order.feedbackRating === 'number' && order.feedbackRating >= 1 ? (
                      <div
                        data-testid={`order-feedback-summary-${order.id}`}
                        className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 sm:flex-row sm:items-center"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-0.5 font-mono text-xs font-bold text-slate-950">
                              <Star className="h-3.5 w-3.5 fill-slate-950 text-slate-950" />
                              <span>{order.feedbackRating}/5</span>
                            </span>
                            <span className="font-display text-xs font-bold text-slate-900">
                              {ORDER_RATING_LABELS[order.feedbackRating] || 'Rated Experience'}
                            </span>
                            {order.feedbackTags &&
                              order.feedbackTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-lg border border-amber-300/80 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900"
                                >
                                  {tag}
                                </span>
                              ))}
                          </div>
                          {order.feedbackComment && (
                            <p className="text-xs text-slate-700 italic">
                              &ldquo;{order.feedbackComment}&rdquo;
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          data-testid={`rate-order-btn-${order.id}`}
                          onClick={() => openOrderFeedbackModal(order)}
                          className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-amber-100/60 cursor-pointer whitespace-nowrap"
                        >
                          <Star className="h-3.5 w-3.5 text-amber-600" />
                          <span>Edit Rating</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 sm:flex-row sm:items-center">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
                            <Star className="h-4 w-4 fill-slate-950 text-slate-950" />
                          </div>
                          <div>
                            <p className="font-display text-xs font-bold text-slate-900">
                              How was your Token #{order.tokenNumber} experience?
                            </p>
                            <p className="text-[11px] text-slate-600">
                              Rate food freshness, speed &amp; counter pickup in 5 seconds.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid={`rate-order-btn-${order.id}`}
                          onClick={() => openOrderFeedbackModal(order)}
                          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-amber-300 hover:bg-slate-800 dark:border dark:border-amber-400/40 dark:bg-slate-950 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                        >
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                          <span>Rate Order Experience</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Action Footer: GST Bill & Token Slip, Cancel (only while placed), Next Stage preview & Order Again */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-2">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedReceiptId((prev) => (prev === order.id ? null : order.id))
                      }
                      className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                    >
                      <Receipt className="h-3.5 w-3.5 text-amber-600" />
                      <span>{isReceiptOpen ? 'Hide GST Breakdown' : 'GST Breakdown'}</span>
                      {isReceiptOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <span aria-hidden="true">·</span>
                    {order.status === 'placed' ? (
                      <span>Physical GST Token Bill prints automatically once Kitchen accepts</span>
                    ) : order.refundStatus === 'processed' ? (
                      <span className="font-medium text-emerald-700">
                        Refunded ₹{order.totalAmount} to Saptien Wallet
                        {order.refundId ? ` (${order.refundId})` : ''}
                      </span>
                    ) : order.refundStatus === 'pending' || order.refundStatus === 'processing' ? (
                      <span className="font-medium text-amber-700">
                        Refund of ₹{order.totalAmount} requested · awaiting settlement confirmation
                      </span>
                    ) : order.refundStatus === 'failed' ? (
                      <span className="font-medium text-red-700">
                        Automatic refund failed · show Token #{order.tokenNumber} at the counter
                      </span>
                    ) : order.status === 'cancelled' ? (
                      <span className="font-medium text-red-700">Order cancelled before preparation</span>
                    ) : order.status === 'rejected' ? (
                      <span className="font-medium text-red-700">Order rejected by kitchen</span>
                    ) : order.status === 'no_show' ? (
                      <span className="font-medium text-red-700">
                        Order expired (no-show after 20 min in Ready)
                      </span>
                    ) : (
                      <span className="font-semibold text-emerald-700">
                        Kitchen Accepted · Physical GST Token #{order.tokenNumber} Issued
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid={`print-receipt-btn-${order.id}`}
                      aria-label={`Print Receipt for Token #${order.tokenNumber}`}
                      onClick={() => setSelectedBillOrderId(order.id)}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold cursor-pointer whitespace-nowrap ${
                        order.status === 'preparing' ||
                        order.status === 'ready' ||
                        order.status === 'collected'
                          ? 'mac-pill-active'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>Print Receipt</span>
                      <span className="hidden font-mono text-[10px] opacity-80 sm:inline">
                        (80mm GST #{order.tokenNumber})
                      </span>
                    </button>

                    {settings.testMode &&
                      syncStatus === 'demo' &&
                      (order.status === 'placed' ||
                        order.status === 'preparing' ||
                        order.status === 'ready') && (
                        <button
                          type="button"
                          onClick={() => {
                            const wasPlaced = order.status === 'placed';
                            const elapsedSec = (Date.now() - order.createdAtMs) / 1000;
                            stepActiveOrderDemoStage(order.id);
                            if (wasPlaced && elapsedSec >= 90) {
                              setSelectedBillOrderId(order.id);
                            }
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                        >
                          <span>Simulate Next Stage →</span>
                        </button>
                      )}

                    {order.status === 'placed' && (
                      <button
                        type="button"
                        disabled={cancellingId === order.id}
                        onClick={() => handleCancelOrder(order)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>
                          {cancellingId === order.id
                            ? 'Refunding...'
                            : 'Cancel & Refund'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOrderAgain(order)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-amber-600" />
                      <span>Order Again</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}

          {hasMoreOrders && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMoreOrders}
                onClick={() => void loadMoreOrders()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingMoreOrders ? 'animate-spin' : ''}`} />
                <span>{loadingMoreOrders ? 'Loading older orders...' : 'Load Older Orders'}</span>
              </button>
            </div>
          )}
        </div>
      )}
        </>
      )}

      {/* Physical 80mm Thermal GST Bill & Student Collection Token Modal */}
      <PhysicalGstBillModal
        order={
          orders.find((o) => o.id === selectedBillOrderId) ||
          myOrders.find((o) => o.id === selectedBillOrderId) ||
          null
        }
        onClose={() => setSelectedBillOrderId(null)}
        contextLabel="Student Copy · 80mm GST Tax Invoice & Counter Collection Token"
      />

      {/* Payment, Cancellation & Refund Terms Popup Modal */}
      <PaymentTermsModal
        isOpen={isPaymentTermsOpen}
        onClose={() => setIsPaymentTermsOpen(false)}
        contextLabel="Saptien Order, Cancellation, 20-Min Pickup & Saptien Wallet Refund Policy"
      />
    </div>
  );
};


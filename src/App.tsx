/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  BookOpen,
  ChefHat,
  ClipboardList,
  CreditCard,
  Eye,
  EyeOff,
  Laptop,
  Layers,
  LogOut,
  Monitor,
  Moon,
  QrCode,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Sun,
  User,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { CanteenProvider, useCanteen } from './services/canteenContext';
import {
  buildOrderReadyPushPayload,
  canUserAccessPortal,
  isStudentOnlyMode,
  PROTOTYPE_PORTALS,
  PROTOTYPE_UNIFIED_MODE,
  type CanteenPortal,
  type LayoutRatioMode,
  type ThemePreference,
} from './utils/canteenLogic';
import { AuthScreen } from './components/AuthScreen';
import { CustomerMenuView } from './components/CustomerMenuView';
import { CustomerOrdersView } from './components/CustomerOrdersView';
import { SaptienLogo } from './components/SaptienLogo';
import { CustomerProfileView } from './components/CustomerProfileView';
import { FirebaseGuideModal } from './components/FirebaseGuideModal';
import { OrderFeedbackModal } from './components/OrderFeedbackModal';

import { ClassroomQrModal } from './components/ClassroomQrModal';
import { LiveOrderBottomTracker } from './components/LiveOrderBottomTracker';
import { MoreMenuButton, type MoreMenuItem } from './components/MoreMenuButton';
import { SaptienPayCheckoutModal } from './components/SaptienPayCheckoutModal';
import { GenderThemePromptModal } from './components/GenderThemePromptModal';

// Code-split the heavy kitchen/admin/gateway portals so the student ordering app loads fast.
const KitchenQueueView = lazy(() =>
  import('./components/KitchenQueueView').then((m) => ({ default: m.KitchenQueueView }))
);
const AdminDashboardView = lazy(() =>
  import('./components/AdminDashboardView').then((m) => ({ default: m.AdminDashboardView }))
);
const SaptienPayGatewayView = lazy(() =>
  import('./components/SaptienPayGatewayView').then((m) => ({ default: m.SaptienPayGatewayView }))
);

type CustomerTab = 'menu' | 'orders' | 'profile';

/**
 * 3-Websites-in-1 Prototype Switcher Bar:
 * Gives instant 1-tap switching across:
 *   1. Student Ordering (/)
 *   2. Kitchen KDS & Bill Printer (/?portal=kitchen)
 *   3. Payment & Admin Console (/?portal=admin)
 * Hidden automatically when opened via the Classroom Student-Only QR Code (`/?studentOnly=1`).
 */
const PrototypeUnifiedSwitcherBar: React.FC<{
  hiddenInStudentOnlyMode: boolean;
  onOpenClassQr: () => void;
}> = ({ hiddenInStudentOnlyMode, onOpenClassQr }) => {
  const {
    activePortal,
    currentUser,
    isPrototypeMode,
    exitPrototypeMode,
    navigateToPortal,
    orders,
    orderRateLimit,
  } = useCanteen();

  if (
    !PROTOTYPE_UNIFIED_MODE ||
    hiddenInStudentOnlyMode ||
    (currentUser?.role !== 'admin' && !isPrototypeMode)
  ) {
    return null;
  }

  const canShareClassQr = currentUser?.role === 'admin' || isPrototypeMode;
  const placedCount = orders.filter((o) => o.status === 'placed').length;
  const activeKitchenCount = orders.filter(
    (o) => o.status === 'placed' || o.status === 'preparing' || o.status === 'ready'
  ).length;

  const handlePortalSwitch = (portalId: CanteenPortal) => {
    navigateToPortal(portalId);
  };

  return (
    <div
      role="navigation"
      aria-label="3-in-1 Prototype Website Switcher"
      className="mac-dock-bar px-2.5 py-1.5 text-slate-800 sm:px-6 sm:py-2 lg:px-8"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 overflow-x-auto">
        <div className="hidden items-center gap-2.5 text-xs md:flex shrink-0">
          <span className="mac-pill-inactive inline-flex items-center gap-1.5 rounded-lg px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-slate-700 uppercase">
            <Layers className="h-3 w-3 text-amber-600" />
            3-in-1 Prototype
          </span>
          <span className="hidden text-slate-600 lg:inline">
            Limit:{' '}
            <strong className="font-mono text-slate-900 tabular-nums">
              {orderRateLimit.ordersInWindow}/{orderRateLimit.maxOrders} per {orderRateLimit.shortWindowLabel}
            </strong>
          </span>
          {canShareClassQr && (
            <button
              type="button"
              onClick={onOpenClassQr}
              className="mac-pill-inactive inline-flex min-h-[28px] items-center gap-1.5 rounded-lg px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 cursor-pointer whitespace-nowrap"
            >
              <QrCode className="h-3 w-3 text-emerald-600" />
              <span>Class QR (Student-Only)</span>
            </button>
          )}
          {isPrototypeMode && (
            <button
              type="button"
              onClick={exitPrototypeMode}
              title="Exit All-in-One Prototype URL"
              className="mac-pill-inactive inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
            >
              <X className="h-3 w-3" />
              <span>Exit</span>
            </button>
          )}
        </div>

        <div className="grid w-full grid-cols-4 gap-1 sm:flex sm:w-auto sm:items-center sm:gap-1.5">
          {PROTOTYPE_PORTALS.map((portal) => {
            const active = activePortal === portal.id;
            const Icon =
              portal.id === 'order'
                ? ShoppingBag
                : portal.id === 'kitchen'
                  ? ChefHat
                  : ShieldCheck;

            const shortMobileLabel =
              portal.id === 'order'
                ? '1. Order'
                : portal.id === 'kitchen'
                  ? '2. Kitchen'
                  : '3. Admin';

            return (
              <button
                key={portal.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handlePortalSwitch(portal.id)}
                className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-xl px-2 py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap sm:gap-1.5 sm:px-3 sm:text-xs ${
                  active ? 'mac-pill-active' : 'mac-pill-inactive'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden">{shortMobileLabel}</span>
                <span className="hidden sm:inline">
                  {portal.stepNumber}. {portal.label}
                </span>
                {portal.id === 'kitchen' && activeKitchenCount > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                        : placedCount > 0
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-200/70 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {activeKitchenCount}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            aria-current={activePortal === 'gateway' ? 'page' : undefined}
            onClick={() => handlePortalSwitch('gateway')}
            className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-xl px-2 py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap sm:gap-1.5 sm:px-3 sm:text-xs ${
              activePortal === 'gateway' ? 'mac-pill-active' : 'mac-pill-inactive'
            }`}
          >
            <CreditCard className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">4. Pay</span>
            <span className="hidden sm:inline">4. SaptienPay</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/**
 * Standalone Light / Dark / System Theme Switcher (Default: System)
 */
export const ThemeModeControl: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { themePreference, setThemePreference } = useCanteen();

  const themeOptions: {
    id: ThemePreference;
    label: string;
    icon: React.FC<{ className?: string }>;
  }[] = [
    { id: 'system', label: 'System', icon: Monitor },
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
  ];

  return (
    <div
      role="group"
      aria-label="Theme mode"
      className={`mac-pill-inactive inline-flex items-center gap-0.5 rounded-2xl ${
        compact ? 'p-0.5' : 'p-0.5 sm:p-1'
      }`}
    >
      {themeOptions.map((opt) => {
        const Icon = opt.icon;
        const active = themePreference === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            aria-label={`Switch theme to ${opt.label}`}
            title={opt.label}
            onClick={() => setThemePreference(opt.id)}
            className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
              compact ? 'px-1.5' : 'px-1.5 sm:px-2'
            } ${
              active
                ? 'mac-pill-active'
                : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
            }`}
          >
            <Icon className={compact ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5 sm:h-3 sm:w-3'} />
            {!compact && <span className="hidden lg:inline">{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
};

/**
 * Separate Phone (9:16) vs Laptop (16:9 Split) Layout Ratio Switcher
 */
export const LayoutRatioControl: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { layoutMode, effectiveLayout, setLayoutMode } = useCanteen();

  const ratioOptions: {
    id: LayoutRatioMode;
    label: string;
    icon: React.FC<{ className?: string }> | null;
  }[] = [
    { id: 'auto', label: 'Auto', icon: null },
    { id: 'phone', label: 'Phone', icon: Smartphone },
    { id: 'laptop', label: 'Laptop', icon: Laptop },
  ];

  return (
    <div
      role="group"
      aria-label="Screen layout ratio"
      title={`Current layout: ${effectiveLayout === 'phone' ? 'Phone 9:16' : 'Laptop Split'}`}
      className={`mac-pill-inactive inline-flex items-center gap-0.5 rounded-2xl ${
        compact ? 'p-0.5' : 'p-0.5 sm:p-1'
      }`}
    >
      {ratioOptions.map((opt) => {
        const Icon = opt.icon;
        const active = layoutMode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            data-testid={`layout-mode-${opt.id}`}
            aria-pressed={active}
            aria-label={`Use ${opt.label} layout ratio`}
            title={`${opt.label} layout ratio`}
            onClick={() => setLayoutMode(opt.id)}
            className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg py-1 text-[10px] font-bold cursor-pointer whitespace-nowrap ${
              compact ? 'px-1.5' : 'px-1.5 sm:px-2 sm:text-[11px]'
            } ${
              active
                ? 'mac-pill-active'
                : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
            }`}
          >
            {Icon ? (
              <>
                <Icon className={compact ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5 sm:h-3 sm:w-3'} />
                {!compact && <span className="hidden lg:inline">{opt.label}</span>}
              </>
            ) : (
              <span>Auto</span>
            )}
          </button>
        );
      })}
    </div>
  );
};

/**
 * Realtime sync health indicator — shows whether this device is connected
 * to the shared Firebase data in real time.
 */
export const SyncStatusPill: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { syncStatus, syncMessage } = useCanteen();
  if (syncStatus === 'signed-out') return null;
  const config =
    syncStatus === 'live'
      ? {
          dot: 'bg-emerald-500',
          text: 'Live',
          title: 'Orders sync in real time across every signed-in device.',
        }
      : syncStatus === 'error'
        ? {
            dot: 'bg-amber-500',
            text: 'Sync issue',
            title: syncMessage || 'Live sync encountered an error — reload to retry.',
          }
        : {
            dot: 'bg-slate-400',
            text: 'Offline',
            title: syncMessage || 'Waiting for live connection.',
          };
  return (
    <span
      title={config.title}
      className="mac-pill-inactive inline-flex min-h-[28px] items-center gap-1.5 rounded-xl px-2 text-[11px] font-semibold text-slate-600 sm:px-2.5"
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${config.dot}`} />
      {!compact && <span className="hidden whitespace-nowrap sm:inline">{config.text}</span>}
    </span>
  );
};

/**
 * "Students online now" — a realtime headcount of people browsing the ordering
 * website (heartbeat presence docs, stale tabs excluded). Kitchen/admin tabs are
 * not counted because they cannot place orders.
 */
export const StudentsOnlinePill: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { studentsOnline, syncStatus } = useCanteen();
  const [pulse, setPulse] = useState(false);

  const previous = React.useRef(studentsOnline);
  useEffect(() => {
    if (previous.current === studentsOnline) return;
    previous.current = studentsOnline;
    setPulse(true);
    const timer = window.setTimeout(() => setPulse(false), 900);
    return () => window.clearTimeout(timer);
  }, [studentsOnline]);

  if (syncStatus === 'signed-out') return null;

  const label = studentsOnline === 1 ? '1 student online' : `${studentsOnline} students online`;

  return (
    <span
      title="People on the ordering website right now. Counted from live heartbeats on this device network."
      aria-live="polite"
      className={`inline-flex min-h-[28px] items-center gap-1.5 rounded-xl px-2 text-[11px] font-semibold transition-colors sm:px-2.5 ${
        pulse
          ? 'border border-emerald-300/70 bg-emerald-50/80 text-emerald-800'
          : 'mac-pill-inactive text-slate-600'
      }`}
    >
      <Users className="h-3 w-3 text-emerald-600" aria-hidden="true" />
      <span className="whitespace-nowrap tabular-nums">
        {compact ? (
          <span>{studentsOnline}</span>
        ) : (
          <>
            <span className="sm:hidden">{studentsOnline}</span>
            <span className="hidden sm:inline">{label}</span>
          </>
        )}
      </span>
    </span>
  );
};

/**
 * Global, dismissible warning shown when a signed-in device loses its realtime
 * connection to the shared canteen data. Without it, users would silently see a
 * frozen queue and assume orders are not reaching the kitchen.
 */
export const SyncErrorBanner: React.FC = () => {
  const { syncStatus, syncMessage } = useCanteen();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (syncStatus !== 'error') setDismissed(false);
  }, [syncStatus]);

  if (syncStatus !== 'error' || dismissed) return null;

  return (
    <div
      role="status"
      className="mx-auto mb-3 flex max-w-7xl items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-200"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <div className="flex-1">
        <p className="font-bold">Live sync is interrupted on this device</p>
        <p className="mt-0.5 leading-relaxed">
          {syncMessage ||
            'Orders may not reach the kitchen. Check your connection, then reload this page.'}{' '}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="font-bold underline underline-offset-2 cursor-pointer"
          >
            Reload
          </button>
        </p>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss sync warning"
        className="rounded-lg p-1 text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};

/**
 * Shown whenever a customer's payment succeeded (money received) but the
 * browser lost signal or hit a slot race before writing the order to Kitchen.
 * Lets the student finish syncing with 1 tap without ever paying twice.
 */
export const PendingPaidOrderBanner: React.FC = () => {
  const {
    currentUser,
    pendingPaidOrders,
    retryingPaidOrderId,
    retryPendingPaidOrder,
  } = useCanteen();
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const ownPending = currentUser
    ? pendingPaidOrders.filter((r) => r.userId === currentUser.uid)
    : [];

  if (ownPending.length === 0 && !bannerSuccess) return null;

  if (ownPending.length === 0 && bannerSuccess) {
    return (
      <div
        role="status"
        className="mx-auto mb-3 flex max-w-7xl items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-200"
      >
        <span>{bannerSuccess}</span>
        <button
          type="button"
          onClick={() => setBannerSuccess(null)}
          className="text-xs font-bold underline cursor-pointer"
        >
          Dismiss
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto mb-3 max-w-7xl space-y-2 px-3 sm:px-6">
      {ownPending.map((rec) => {
        const isRetrying = retryingPaidOrderId === rec.orderId;
        return (
          <div
            key={rec.orderId}
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-xs text-amber-950 shadow-xs dark:border-amber-500/60 dark:bg-amber-950/60 dark:text-amber-100"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
              <div>
                <p className="font-bold">
                  Payment received (₹{rec.totalAmount}) — syncing your order to the Kitchen
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed">
                  Do <strong>not</strong> pay again. Tap retry to send your order now
                  {rec.upiUtr ? ` (UTR: ${rec.upiUtr})` : ` (Ref: ${rec.paymentId})`}.
                </p>
                {bannerError && (
                  <p className="mt-1 font-semibold text-red-700 dark:text-red-300">{bannerError}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={isRetrying}
              onClick={async () => {
                setBannerError(null);
                setBannerSuccess(null);
                try {
                  const committed = await retryPendingPaidOrder(rec.orderId);
                  if (committed) {
                    setBannerSuccess(
                      `Order #${committed.tokenNumber} sent to the Kitchen successfully!`
                    );
                  }
                } catch (err) {
                  setBannerError(err instanceof Error ? err.message : 'Retry failed.');
                }
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} />
              <span>{isRetrying ? 'Sending...' : 'Retry Sending Order'}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
};

/**
 * WEBSITE 1: Student & Faculty Ordering Website (/ or /order)
 */
const StudentOrderingWebsite: React.FC<{
  isUrlStudentOnly: boolean;
  isStudentOnlyPreview: boolean;
  onExitStudentOnlyPreview: () => void;
}> = ({ isUrlStudentOnly, isStudentOnlyPreview, onExitStudentOnlyPreview }) => {
  const {
    myOrders,
    readyBannerOrder,
    dismissReadyBanner,
    effectiveLayout,
    layoutMode,
    currentUser,
    logout,
  } = useCanteen();
  const isPhoneLayout = effectiveLayout === 'phone';
  const [customerTab, setCustomerTab] = useState<CustomerTab>(() => {
    if (typeof window !== 'undefined') {
      const h = window.location.hash.replace(/^#\/?/, '').toLowerCase();
      if (h === 'orders') return 'orders';
      if (h === 'profile') return 'profile';
    }
    return 'menu';
  });

  const selectTab = (tab: CustomerTab) => {
    setCustomerTab(tab);
    if (typeof window !== 'undefined') {
      const nextHash = `#${tab}`;
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
      }
    }
  };

  const readyCustomerCount = myOrders.filter((o) => o.status === 'ready').length;
  const readyPushPayload = readyBannerOrder
    ? buildOrderReadyPushPayload(readyBannerOrder)
    : null;

  return (
    <div
      data-testid="student-website-shell"
      data-layout-ratio={effectiveLayout}
      className="ios-ambient-canvas min-h-screen text-slate-900"
    >
      {/* Top Bar Contract: 3 Zones */}
      <header
        className={`mac-glass-bar sticky top-0 z-30 flex h-14 items-center justify-between ${
          isPhoneLayout ? 'gap-1 px-2.5' : 'gap-3 px-5 lg:px-8'
        }`}
      >
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#menu"
          onClick={(e) => {
            e.preventDefault();
            selectTab('menu');
          }}
          className="min-w-0 shrink-0 whitespace-nowrap"
        >
          <SaptienLogo
            variant="header"
            compact={isPhoneLayout}
            subtitle="Sapthagiri NPS University Canteen"
          />
        </a>

        {/* Zone 2: Laptop / Desktop Top Navigation Links */}
        {!isPhoneLayout && (
          <nav
            aria-label="Customer ordering navigation"
            className="flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              aria-current={customerTab === 'menu' ? 'page' : undefined}
              onClick={() => selectTab('menu')}
              className={`min-h-[36px] border-b-2 px-1 py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                customerTab === 'menu'
                  ? 'border-canteen-accent font-bold text-[#0d0d0e] dark:text-white'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              Menu
            </button>
            <button
              type="button"
              aria-current={customerTab === 'orders' ? 'page' : undefined}
              onClick={() => selectTab('orders')}
              className={`min-h-[36px] border-b-2 px-1 py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                customerTab === 'orders'
                  ? 'border-canteen-accent font-bold text-[#0d0d0e] dark:text-white'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              My Orders ({myOrders.length})
            </button>
            <button
              type="button"
              aria-current={customerTab === 'profile' ? 'page' : undefined}
              onClick={() => selectTab('profile')}
              className={`min-h-[36px] border-b-2 px-1 py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                customerTab === 'profile'
                  ? 'border-canteen-accent font-bold text-[#0d0d0e] dark:text-white'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              Profile
            </button>
          </nav>
        )}

        {/* Zone 3: Presence + Ratio Toggle + Theme Mode + 3-dot menu */}
        <div className={`flex items-center shrink-0 ${isPhoneLayout ? 'gap-1' : 'gap-1.5'}`}>
          {isStudentOnlyPreview && !isUrlStudentOnly && (
            <button
              type="button"
              onClick={onExitStudentOnlyPreview}
              className="mac-pill-active inline-flex min-h-[30px] items-center gap-1 rounded-xl px-2 py-1 text-[11px] font-bold cursor-pointer whitespace-nowrap"
            >
              <span>Exit Preview</span>
            </button>
          )}
          <StudentsOnlinePill compact={isPhoneLayout} />
          <SyncStatusPill compact={isPhoneLayout} />
          {!isPhoneLayout && (
            <>
              <LayoutRatioControl />
              <ThemeModeControl />
            </>
          )}
          <MoreMenuButton
            compact={isPhoneLayout}
            items={[
              {
                id: 'refresh',
                label: 'Refresh Menu',
                icon: RefreshCw,
                onSelect: () => window.location.reload(),
              },
              ...(currentUser
                ? [
                    {
                      id: 'sign-out',
                      label: 'Sign Out',
                      icon: LogOut,
                      danger: true,
                      onSelect: () => {
                        void logout();
                      },
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </header>

      {/* Global Push Notification Banner when an order transitions from 'preparing' -> 'ready' */}
      {readyBannerOrder && readyPushPayload && customerTab !== 'orders' && (
        <div
          role="alert"
          aria-live="assertive"
          className="mx-auto max-w-2xl px-4 pt-3"
        >
          <div className="mac-glass-card flex items-center justify-between gap-3 rounded-2xl border-2 border-emerald-500/70 px-4 py-3 shadow-lg">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950">
                <BellRing className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="font-display text-xs sm:text-sm font-bold text-slate-900 truncate">
                  {readyPushPayload.title}
                </p>
                <p className="text-xs text-slate-600 line-clamp-1">
                  {readyPushPayload.body}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => selectTab('orders')}
                className="mac-pill-active min-h-[34px] rounded-xl px-3 py-1 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                View Token #{readyBannerOrder.tokenNumber}
              </button>
              <button
                type="button"
                onClick={dismissReadyBanner}
                aria-label="Dismiss push notification banner"
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delivery-App Style Live Order ETA & 0-100% Full-Filling Bar (Inline, never blocks Menu or Cart) */}
      <LiveOrderBottomTracker onOpenOrders={() => selectTab('orders')} />

      {/* Main Content Container */}
      <main
        className={`mx-auto pt-4 ${
          isPhoneLayout
            ? 'max-w-[430px] px-3 pb-24'
            : 'max-w-[1380px] px-4 pb-10 sm:px-6 lg:px-8'
        }`}
      >
        <div key={customerTab} className="animate-view-enter">
          {customerTab === 'menu' && (
            <CustomerMenuView onOrderPlaced={() => selectTab('orders')} />
          )}
          {customerTab === 'orders' && (
            <CustomerOrdersView onNavigateToMenu={() => selectTab('menu')} />
          )}
          {customerTab === 'profile' && (
            <CustomerProfileView onNavigateToMenu={() => selectTab('menu')} />
          )}
        </div>
      </main>

      {/* Fixed Bottom Navigation Bar — Shown exclusively in Phone Layout (Menu, Orders, Profile) */}
      {isPhoneLayout && (
        <nav
          aria-label="Mobile customer navigation"
          className={`ios-bottom-tabbar fixed bottom-0 z-40 px-2 py-1 ${
            layoutMode === 'phone'
              ? 'left-1/2 w-full max-w-[430px] -translate-x-1/2'
              : 'right-0 left-0'
          }`}
        >
          <div className="grid h-13 grid-cols-3 items-center gap-1.5">
            <button
              type="button"
              onClick={() => selectTab('menu')}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl cursor-pointer ${
                customerTab === 'menu' ? 'mac-pill-active' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <UtensilsCrossed className="h-4 w-4" />
              <span className="mt-0.5 text-[10px] tracking-tight whitespace-nowrap">Menu</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('orders')}
              className={`relative flex min-h-[44px] flex-col items-center justify-center rounded-xl cursor-pointer ${
                customerTab === 'orders' ? 'mac-pill-active' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <ClipboardList className="h-4 w-4" />
              <span className="mt-0.5 text-[10px] tracking-tight whitespace-nowrap">
                Orders{readyCustomerCount > 0 ? ' (!)' : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('profile')}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl cursor-pointer ${
                customerTab === 'profile' ? 'mac-pill-active' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <User className="h-4 w-4" />
              <span className="mt-0.5 text-[10px] tracking-tight whitespace-nowrap">Profile</span>
            </button>
          </div>
        </nav>
      )}
    </div>
  );
};

/**
 * WEBSITE 2: Standalone Kitchen Website (/kitchen)
 * Accessible strictly to Kitchen Staff and Admins.
 */
const KitchenPortalWebsite: React.FC<{ onOpenGuide: () => void }> = ({ onOpenGuide }) => {
  const { currentUser, logout } = useCanteen();

  return (
    <div className="ios-ambient-canvas min-h-screen text-slate-900">
      <header className="mac-glass-bar sticky top-0 z-30 flex h-14 items-center justify-between gap-2 px-3 sm:gap-6 sm:px-6 lg:px-8">
        <a
          href="/?portal=kitchen"
          className="min-w-0 shrink-0 whitespace-nowrap"
        >
          <SaptienLogo variant="header" subtitle="Kitchen Dispatch · Sapthagiri NPS University" />
        </a>

        <div className="hidden min-w-0 items-center gap-3 text-xs font-medium text-slate-600 whitespace-nowrap 2xl:flex">
          <span className="truncate">
            Kitchen Staff: <strong className="text-slate-900">{currentUser?.fullName}</strong> ·{' '}
            <span className="font-mono tabular-nums">{currentUser?.studentStaffId}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
          <StudentsOnlinePill />
          <SyncStatusPill />
          <div className="hidden items-center gap-1.5 sm:flex sm:gap-2">
            <LayoutRatioControl />
            <ThemeModeControl />
          </div>
          <button
            type="button"
            onClick={onOpenGuide}
            className="mac-pill-inactive hidden min-h-[34px] rounded-xl px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer sm:inline-flex sm:items-center"
          >
            Setup Guide
          </button>
          <button
            type="button"
            onClick={logout}
            aria-label="Sign Out"
            title="Sign Out"
            className="mac-pill-inactive hidden min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer sm:inline-flex sm:px-3"
          >
            <LogOut className="h-3.5 w-3.5 text-amber-600" />
            <span>Sign Out</span>
          </button>
          <MoreMenuButton
            items={[
              { id: 'setup-guide', label: 'Setup Guide', icon: BookOpen, onSelect: onOpenGuide },
              {
                id: 'refresh',
                label: 'Refresh Queue',
                icon: RefreshCw,
                onSelect: () => window.location.reload(),
              },
              {
                id: 'sign-out',
                label: 'Sign Out',
                icon: LogOut,
                danger: true,
                onSelect: () => {
                  void logout();
                },
              },
            ]}
          />
        </div>
      </header>

      <main className="animate-view-enter mx-auto max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
        <KitchenQueueView />
      </main>
    </div>
  );
};

/**
 * WEBSITE 3: Standalone Payment Checking & Admin Website (/admin)
 * Accessible strictly to Canteen Administrators.
 */
const AdminAndPaymentWebsite: React.FC<{
  onOpenGuide: () => void;
  onOpenClassQr: () => void;
}> = ({ onOpenGuide, onOpenClassQr }) => {
  const { currentUser, logout } = useCanteen();
  const [revealAdminEmail, setRevealAdminEmail] = useState(false);

  return (
    <div className="ios-ambient-canvas min-h-screen text-slate-900">
      <header className="mac-glass-bar sticky top-0 z-30 flex h-14 items-center justify-between gap-2 px-3 sm:gap-3 sm:px-5 lg:px-6">
        <a
          href="/?portal=admin"
          className="min-w-0 shrink-0 whitespace-nowrap"
        >
          <SaptienLogo variant="header" subtitle="Admin · Sapthagiri NPS University" />
        </a>

        <div className="hidden min-w-0 items-center gap-2 text-xs font-medium text-slate-600 whitespace-nowrap 2xl:flex">
          <span className="truncate">
            Admin: <strong className="text-slate-900">{currentUser?.fullName}</strong> ·{' '}
          </span>
          <span
            className={`font-mono transition ${
              revealAdminEmail ? '' : 'blur-[5px] select-none'
            }`}
            aria-label={revealAdminEmail ? currentUser?.email : 'Admin email hidden'}
          >
            {currentUser?.email}
          </span>
          <button
            type="button"
            onClick={() => setRevealAdminEmail((prev) => !prev)}
            aria-label={revealAdminEmail ? 'Hide admin email' : 'Reveal admin email'}
            title={revealAdminEmail ? 'Hide admin email' : 'Reveal admin email'}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-slate-800 cursor-pointer"
          >
            {revealAdminEmail ? (
              <EyeOff className="h-3.5 w-3.5" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
          <StudentsOnlinePill />
          <SyncStatusPill />
          <div className="hidden items-center gap-1.5 sm:flex sm:gap-2">
            <LayoutRatioControl />
            <ThemeModeControl />
          </div>
          <button
            type="button"
            onClick={onOpenClassQr}
            title="Share Classroom Student-Only QR Code"
            aria-label="Open Classroom Student-Only QR Code"
            className="mac-pill-inactive inline-flex min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold text-emerald-700 whitespace-nowrap cursor-pointer sm:px-3"
          >
            <QrCode className="h-3.5 w-3.5 text-emerald-600" />
            <span className="hidden md:inline">Class QR</span>
          </button>
          <button
            type="button"
            onClick={onOpenGuide}
            className="mac-pill-inactive hidden min-h-[34px] rounded-xl px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer 2xl:inline-flex 2xl:items-center"
          >
            Setup Guide
          </button>
          <button
            type="button"
            onClick={logout}
            aria-label="Sign Out"
            title="Sign Out"
            className="mac-pill-inactive hidden min-h-[34px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer sm:inline-flex sm:px-3"
          >
            <LogOut className="h-3.5 w-3.5 text-amber-600" />
            <span>Sign Out</span>
          </button>
          <MoreMenuButton
            items={[
              {
                id: 'class-qr',
                label: 'Class QR (Student-Only)',
                icon: QrCode,
                onSelect: onOpenClassQr,
              },
              { id: 'setup-guide', label: 'Setup Guide', icon: BookOpen, onSelect: onOpenGuide },
              {
                id: 'refresh',
                label: 'Refresh Console',
                icon: RefreshCw,
                onSelect: () => window.location.reload(),
              },
              {
                id: 'sign-out',
                label: 'Sign Out',
                icon: LogOut,
                danger: true,
                onSelect: () => {
                  void logout();
                },
              },
            ]}
          />
        </div>
      </header>

      <main className="animate-view-enter mx-auto max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
        <AdminDashboardView />
      </main>
    </div>
  );
};

const MainShell: React.FC = () => {
  const {
    activePortal,
    isPrototypeMode,
    currentUser,
    logout,
    navigateToPortal,
    feedbackPromptOrder,
    closeOrderFeedbackModal,
    submitOrderFeedback,
    effectiveLayout,
    layoutMode,
  } = useCanteen();
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isClassQrOpen, setIsClassQrOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('qr') === '1';
  });

  const [isUrlStudentOnly, setIsUrlStudentOnly] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return isStudentOnlyMode(window.location.search, window.location.hash);
  });

  const [isStudentOnlyPreview, setIsStudentOnlyPreview] = useState<boolean>(false);

  useEffect(() => {
    const syncStudentOnly = () => {
      const next = isStudentOnlyMode(window.location.search, window.location.hash);
      setIsUrlStudentOnly(next);
      if (next && activePortal !== 'order') {
        navigateToPortal('order');
      }
    };
    window.addEventListener('popstate', syncStudentOnly);
    window.addEventListener('hashchange', syncStudentOnly);
    return () => {
      window.removeEventListener('popstate', syncStudentOnly);
      window.removeEventListener('hashchange', syncStudentOnly);
    };
  }, [activePortal, navigateToPortal]);

  const isAdminUser = currentUser?.role === 'admin';
  const showAllInOnePrototype =
    isPrototypeMode && !isUrlStudentOnly && !isStudentOnlyPreview;
  const canAccessPrototypeTools = isAdminUser || showAllInOnePrototype;
  const studentOnlyLocked =
    isUrlStudentOnly ||
    isStudentOnlyPreview ||
    (!showAllInOnePrototype && currentUser?.role === 'customer');
  const effectivePortal: CanteenPortal = studentOnlyLocked ? 'order' : activePortal;

  // Signed-in students (customers) are always kept strictly on the ordering website,
  // even if they manually type /kitchen, /admin, or /gateway into the address bar.
  useEffect(() => {
    if (!showAllInOnePrototype && currentUser?.role === 'customer' && activePortal !== 'order') {
      navigateToPortal('order');
    }
  }, [showAllInOnePrototype, currentUser?.role, activePortal, navigateToPortal]);

  useEffect(() => {
    if (!canAccessPrototypeTools && isClassQrOpen) {
      setIsClassQrOpen(false);
    }
  }, [canAccessPrototypeTools, isClassQrOpen]);

  // Browser tab title follows the active portal (modern multi-portal UX).
  useEffect(() => {
    document.title =
      effectivePortal === 'gateway'
        ? 'SaptienPay · Standalone Payment Gateway'
        : effectivePortal === 'kitchen'
          ? 'Saptien Kitchen · Sapthagiri NPS University Canteen'
          : effectivePortal === 'admin'
            ? 'Saptien Admin · Sapthagiri NPS University Canteen'
            : 'Saptien · Sapthagiri NPS University Canteen';
  }, [effectivePortal]);

  const isAuthorizedForCurrentWebsite =
    showAllInOnePrototype ||
    (currentUser !== null && canUserAccessPortal(effectivePortal, currentUser.role));

  const handleToggleStudentOnlyPreview = (nextVal: boolean) => {
    setIsStudentOnlyPreview(nextVal);
    if (nextVal && activePortal !== 'order') {
      navigateToPortal('order');
    }
  };

  const handleOpenClassQr = () => {
    if (canAccessPrototypeTools) {
      setIsClassQrOpen(true);
    }
  };

  const isForcedPhoneShell = effectiveLayout === 'phone' && layoutMode === 'phone';

  return (
    <div>
      <PrototypeUnifiedSwitcherBar
        hiddenInStudentOnlyMode={studentOnlyLocked}
        onOpenClassQr={handleOpenClassQr}
      />
      <SyncErrorBanner />
      <PendingPaidOrderBanner />
      <div
        className={
          isForcedPhoneShell
            ? 'mx-auto min-h-screen max-w-[430px] overflow-x-clip border-x border-slate-200/90 shadow-2xl dark:border-white/15'
            : 'w-full'
        }
      >
        <Suspense
          fallback={
            <div className="flex min-h-[60vh] items-center justify-center">
              <div
                role="status"
                aria-label="Loading"
                className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-amber-500"
              />
            </div>
          }
        >
          {!isAuthorizedForCurrentWebsite ? (
            <AuthScreen onOpenGuide={() => setIsGuideOpen(true)} />
          ) : effectivePortal === 'gateway' ? (
            <div className="ios-ambient-canvas min-h-screen text-slate-900">
              <header className="mac-glass-bar sticky top-0 z-30 flex h-14 items-center justify-between gap-2 px-3 sm:gap-6 sm:px-6 lg:px-8">
                <a
                  href="/?portal=gateway"
                  className="min-w-0 truncate font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap sm:text-lg"
                >
                  SaptienPay{' '}
                  <span className="hidden text-xs font-semibold text-amber-600 sm:inline">
                    · Payment Gateway
                  </span>
                </a>
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <div className="hidden items-center gap-1.5 sm:flex sm:gap-2">
                    <LayoutRatioControl />
                    <ThemeModeControl />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsGuideOpen(true)}
                    className="mac-pill-inactive hidden min-h-[34px] rounded-xl px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer sm:inline-flex sm:items-center"
                  >
                    Setup Guide
                  </button>
                  <MoreMenuButton
                    items={[
                      {
                        id: 'setup-guide',
                        label: 'Setup Guide',
                        icon: BookOpen,
                        onSelect: () => setIsGuideOpen(true),
                      },
                      {
                        id: 'refresh',
                        label: 'Refresh Gateway',
                        icon: RefreshCw,
                        onSelect: () => window.location.reload(),
                      },
                      ...(currentUser
                        ? [
                            {
                              id: 'sign-out',
                              label: 'Sign Out',
                              icon: LogOut,
                              danger: true,
                              onSelect: () => {
                                void logout();
                              },
                            },
                          ]
                        : []),
                    ] as MoreMenuItem[]}
                  />
                </div>
              </header>
              <main className="animate-view-enter mx-auto max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
                <SaptienPayGatewayView />
              </main>
            </div>
          ) : effectivePortal === 'kitchen' ? (
            <KitchenPortalWebsite onOpenGuide={() => setIsGuideOpen(true)} />
          ) : effectivePortal === 'admin' ? (
            <AdminAndPaymentWebsite
              onOpenGuide={() => setIsGuideOpen(true)}
              onOpenClassQr={handleOpenClassQr}
            />
          ) : (
            <StudentOrderingWebsite
              isUrlStudentOnly={isUrlStudentOnly}
              isStudentOnlyPreview={isStudentOnlyPreview}
              onExitStudentOnlyPreview={() => setIsStudentOnlyPreview(false)}
            />
          )}
        </Suspense>
      </div>

      <ClassroomQrModal
        isOpen={canAccessPrototypeTools && isClassQrOpen}
        onClose={() => setIsClassQrOpen(false)}
        isStudentOnlyPreview={isStudentOnlyPreview}
        onToggleStudentOnlyPreview={handleToggleStudentOnlyPreview}
      />

      <FirebaseGuideModal
        isOpen={(canAccessPrototypeTools || activePortal === 'admin') && isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
      />

      <SaptienPayCheckoutModal />

      {/* Post-order rating modal (auto-prompted when an order turns 'ready') */}
      <OrderFeedbackModal
        order={feedbackPromptOrder}
        onClose={closeOrderFeedbackModal}
        onSubmitFeedback={submitOrderFeedback}
      />

      <GenderThemePromptModal />
    </div>
  );
};

export default function App() {
  return (
    <CanteenProvider>
      <MainShell />
    </CanteenProvider>
  );
}



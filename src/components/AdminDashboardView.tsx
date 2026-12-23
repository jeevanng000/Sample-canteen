import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Landmark,
  Plus,
  Printer,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  UserPlus,
  Users,
  Utensils,
  Wallet,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import { authorizedFetch } from '../utils/apiClient';
import { SEED_SOUTH_INDIAN_MENU } from '../data/seedMenu';
import {
  buildCustomerDirectoryDetails,
  buildPortalShareUrl,
  computeCategorySalesBreakdown,
  computeGenderOrderingInsights,
  formatTime12Hour,
  isValidDishPhotoUrl,
  LEGACY_MENU_CATEGORIES,
  MENU_CATEGORIES,
  reconcileOrdersWithGateway,
  resolveMenuItemInventoryCount,
  type MenuItem,
  type OrderStatus,
  type PaymentLedgerRecord,
  type ReconciliationRow,
  type UserRole,
} from '../utils/canteenLogic';
import { validateUpiId } from '../utils/saptienPayLogic';
import {
  CounterTopUpModal,
  type CounterTopUpCustomer,
} from './CounterTopUpModal';
import { MerchantCollectionSetupCard } from './MerchantCollectionSetupCard';
import { PhysicalGstBillModal } from './PhysicalGstBillModal';

export type AdminTab =
  | 'reconciliation'
  | 'orders'
  | 'customers'
  | 'analytics'
  | 'menu'
  | 'settings'
  | 'roles';

const PUBLIC_ORIGIN =
  typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'https://ais-pre-fhyiowbxmdbhjsxaduccsa-763214530749.asia-northeast1.run.app';

export const AdminDashboardView: React.FC = () => {
  const {
    currentUser,
    isLiveFirebaseSyncActive,
    navigateToPortal,
    menu,
    settings,
    merchantPayout,
    orders,
    hasMoreOrders,
    loadingMoreOrders,
    loadMoreOrders,
    slots,
    registeredUsers,
    hasMoreCustomers,
    loadingMoreCustomers,
    loadMoreCustomers,
    updateSettings,
    saveMenuItem,
    deleteMenuItem,
    toggleMenuItemAvailability,
    updateMenuItemInventory,
    adjustMenuItemInventory,
    syncOfficialMenu,
    verifyOrderPaymentUtr,
    updateUserRoleByEmail,
    addStaffMember,
    removeStaffMember,
    orderRateLimit,
    clearAllOrders,
    lookupUserWallet,
    topUpCustomerWallet,
  } = useCanteen();

  const [activeTab, setActiveTab] = useState<AdminTab>('reconciliation');
  const [orderStatusFilter, setOrderStatusFilter] = useState<
    'all' | 'active' | OrderStatus | 'exception'
  >('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [selectedAdminBillOrderId, setSelectedAdminBillOrderId] = useState<string | null>(null);

  // Menu Item Form State
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState('50');
  const [itemCategory, setItemCategory] = useState<MenuItem['category']>('Breakfast');
  const [itemPhoto, setItemPhoto] = useState('');
  const [itemIsVeg, setItemIsVeg] = useState(true);
  const [itemPrepTime, setItemPrepTime] = useState('8');
  const [itemInventoryCount, setItemInventoryCount] = useState('20');
  const [itemAvailable, setItemAvailable] = useState(true);
  const [itemDesc, setItemDesc] = useState('');
  const [menuBanner, setMenuBanner] = useState<string | null>(null);
  const [menuCategoryFilter, setMenuCategoryFilter] = useState<'All' | MenuItem['category']>('All');
  const [menuSearchQuery, setMenuSearchQuery] = useState('');
  const [syncingOfficialMenu, setSyncingOfficialMenu] = useState(false);
  const [stockInputDrafts, setStockInputDrafts] = useState<Record<string, string>>({});

  // Role & Staff Manager State
  const [roleEmail, setRoleEmail] = useState('');
  const [targetRole, setTargetRole] = useState<UserRole>('kitchen');
  const [roleMessage, setRoleMessage] = useState<string | null>(null);
  const [revealedAdminUids, setRevealedAdminUids] = useState<Record<string, boolean>>({});

  // New Kitchen/Admin Account Creation State
  const [staffFullName, setStaffFullName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffUniqueId, setStaffUniqueId] = useState('');
  const [staffRole, setStaffRole] = useState<'kitchen' | 'admin'>('kitchen');
  const [customerSearch, setCustomerSearch] = useState('');

  // Reconciliation State
  const [reconciliationRows, setReconciliationRows] = useState<ReconciliationRow[]>([]);
  const [reconcileSummary, setReconcileSummary] = useState<{
    totalChecked: number;
    matchedCount: number;
    mismatchCount: number;
    dbTotalRevenue: number;
    gatewayTotalCaptured: number;
  } | null>(null);
  const [reconcileLoading, setReconcileLoading] = useState(false);
  const [clearOrdersMessage, setClearOrdersMessage] = useState<string | null>(null);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);
  const [menuSaving, setMenuSaving] = useState(false);
  const [isCounterTopUpOpen, setIsCounterTopUpOpen] = useState(false);
  const [counterTopUpInitialCustomer, setCounterTopUpInitialCustomer] =
    useState<CounterTopUpCustomer | null>(null);
  const [walletBanner, setWalletBanner] = useState<string | null>(null);

  /**
   * Every setting/menu write goes through here so a rejected Firestore write is
   * reported instead of silently leaving the admin screen out of sync with the
   * shared canteen data.
   */
  const runSettingsUpdate = async (label: string, update: () => Promise<void>) => {
    setSettingsMessage(null);
    try {
      await update();
      setSettingsMessage(`${label} saved for every device.`);
    } catch (err) {
      setSettingsMessage(
        `${label} was NOT saved: ${
          err instanceof Error ? err.message : 'check your connection and admin access.'
        }`
      );
    }
  };
  // Live payment API health check (SaptienPay & Saptien Wallet).
  const [gatewayHealth, setGatewayHealth] = useState<{
    saptienPay?: { configured: boolean; liveReady?: boolean };
    wallet?: { enabled: boolean; currency: string };
  } | null>(null);
  const [gatewayHealthError, setGatewayHealthError] = useState<string | null>(null);
  const [reconcileFilter, setReconcileFilter] = useState<'all' | 'matched' | 'mismatch'>('all');
  const [reconcileSearch, setReconcileSearch] = useState('');
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(6);

  // Restrict strictly to admin role
  if (!currentUser || currentUser.role !== 'admin') {
    return (
      <div className="rounded-3xl border border-red-200 bg-red-50 p-10 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-red-600" />
        <h2 className="mt-3 font-display text-xl font-bold text-red-950">
          Admin Access Only
        </h2>
        <p className="mt-1 text-xs text-red-700">
          Only Canteen Administrators can access menu management, slot settings, analytics, and payment reconciliation.
        </p>
      </div>
    );
  }

  useEffect(() => {
    let active = true;
    authorizedFetch('/api/health')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        if (active && (data?.saptienPay || data?.wallet)) {
          setGatewayHealth({ saptienPay: data.saptienPay, wallet: data.wallet });
        }
      })
      .catch(() => {
        if (active) setGatewayHealthError('Payment API server unreachable in this preview.');
      });
    return () => {
      active = false;
    };
  }, []);

  // Run server-side SaptienPay & Wallet reconciliation when tab opens or orders change
  useEffect(() => {
    let active = true;
    const allowOfflineFallback = !isLiveFirebaseSyncActive;
    const applyLocalReconcileFallback = () => {
      if (!active) return;
      const localLedger: PaymentLedgerRecord[] = orders
        .filter((o) => Boolean(o.paymentId))
        .map((o) => ({
          paymentRefId: o.paymentId,
          orderId: o.id,
          tokenNumber: o.tokenNumber,
          customerEmail: o.userEmail,
          paymentMode: o.paymentMode,
          capturedAmount: o.totalAmount,
          paymentStatus: o.refundStatus === 'processed' ? 'REFUNDED' : 'SUCCESS',
          refundedAmount: o.refundStatus === 'processed' ? o.totalAmount : 0,
          capturedAt: new Date(o.createdAtMs).toISOString(),
        }));
      const rows = reconcileOrdersWithGateway(orders, localLedger);
      const matchedCount = rows.filter((r) => r.reconciliationStatus === 'MATCHED').length;
      const dbTotalRevenue = orders
        .filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
        .reduce((sum, o) => sum + o.totalAmount, 0);
      const gatewayTotalCaptured = localLedger.reduce((sum, r) => sum + r.capturedAmount, 0);
      setReconciliationRows(rows);
      setReconcileSummary({
        totalChecked: rows.length,
        matchedCount,
        mismatchCount: rows.length - matchedCount,
        dbTotalRevenue,
        gatewayTotalCaptured,
      });
    };

    async function runReconciliation() {
      setReconcileLoading(true);
      try {
        if (allowOfflineFallback) {
          applyLocalReconcileFallback();
          return;
        }
        const res = await authorizedFetch('/api/reconcile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dbOrders: orders,
            includeSimulatedDiscrepancies: false,
          }),
        });
        if (res.ok && active) {
          const data = await res.json();
          setReconciliationRows(data.rows || []);
          setReconcileSummary(data.summary || null);
        }
      } catch {
        // ignore transient network errors
      } finally {
        if (active) setReconcileLoading(false);
      }
    }
    void runReconciliation();
    return () => {
      active = false;
    };
  }, [orders, activeTab, isLiveFirebaseSyncActive]);

  // Analytics Computations
  const analyticsData = useMemo(() => {
    const validOrders = orders.filter(
      (o) => o.status !== 'cancelled' && o.status !== 'rejected'
    );
    const todayRevenue = validOrders.reduce((sum, o) => sum + o.totalAmount, 0);
    const refundedOrders = orders.filter((o) => o.refundStatus === 'processed');

    // Best Sellers
    const itemCounts: Record<string, { name: string; qty: number; revenue: number }> = {};
    for (const ord of validOrders) {
      for (const it of ord.items) {
        if (!itemCounts[it.itemId]) {
          itemCounts[it.itemId] = { name: it.name, qty: 0, revenue: 0 };
        }
        itemCounts[it.itemId].qty += it.quantity;
        itemCounts[it.itemId].revenue += it.price * it.quantity;
      }
    }
    const bestSellers = Object.values(itemCounts).sort((a, b) => b.qty - a.qty);

    // Real last 7 days aggregated directly from live Firestore orders
    const dayFormatter = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });
    const dateFormatter = new Intl.DateTimeFormat('en-IN', { month: 'short', day: 'numeric' });
    const nowDate = new Date();
    const sevenDays = Array.from({ length: 7 }, (_, i) => {
      const target = new Date(nowDate);
      target.setHours(0, 0, 0, 0);
      target.setDate(target.getDate() - (6 - i));
      const next = new Date(target);
      next.setDate(next.getDate() + 1);
      const startMs = target.getTime();
      const endMs = next.getTime();
      const dayOrders = validOrders.filter(
        (o) => o.createdAtMs >= startMs && o.createdAtMs < endMs
      );
      return {
        day: i === 6 ? `${dayFormatter.format(target)} (Today)` : dayFormatter.format(target),
        date: dateFormatter.format(target),
        orders: dayOrders.length,
        revenue: dayOrders.reduce((sum, o) => sum + o.totalAmount, 0),
      };
    });

    const categoryBreakdown = computeCategorySalesBreakdown(orders, menu);
    const genderInsights = computeGenderOrderingInsights(orders, menu);

    return {
      todayOrdersCount: orders.length,
      validOrdersCount: validOrders.length,
      todayRevenue,
      refundedCount: refundedOrders.length,
      bestSellers,
      sevenDays,
      categoryBreakdown,
      genderInsights,
    };
  }, [orders, menu]);

  const filteredReconciliationRows = useMemo(() => {
    return reconciliationRows.filter((row) => {
      if (reconcileFilter === 'matched' && row.reconciliationStatus !== 'MATCHED') return false;
      if (reconcileFilter === 'mismatch' && row.reconciliationStatus === 'MATCHED') return false;
      if (reconcileSearch.trim()) {
        const q = reconcileSearch.trim().toLowerCase();
        const matchToken = String(row.tokenNumber).includes(q);
        const matchOrder = row.orderId.toLowerCase().includes(q);
        const matchEmail = row.customerEmail.toLowerCase().includes(q);
        if (!matchToken && !matchOrder && !matchEmail) return false;
      }
      return true;
    });
  }, [reconciliationRows, reconcileFilter, reconcileSearch]);

  const startEditMenuItem = (item: MenuItem) => {
    setMenuBanner(null);
    setEditingItemId(item.id);
    setItemName(item.name);
    setItemPrice(String(item.price));
    setItemCategory(item.category);
    setItemPhoto(item.photo);
    setItemIsVeg(item.isVeg);
    setItemPrepTime(String(item.prepTimeMinutes));
    setItemInventoryCount(String(resolveMenuItemInventoryCount(item)));
    setItemAvailable(item.available);
    setItemDesc(item.description);
    setActiveTab('menu');
    // Let the tab render before scrolling the editor into view.
    window.setTimeout(() => {
      document
        .getElementById('admin-menu-form')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const resetMenuForm = () => {
    setEditingItemId(null);
    setItemName('');
    setItemPrice('50');
    setItemCategory('Breakfast');
    setItemPhoto('');
    setItemIsVeg(true);
    setItemPrepTime('8');
    setItemInventoryCount('20');
    setItemAvailable(true);
    setItemDesc('');
  };

  const handleSyncOfficialMenu = async () => {
    if (syncingOfficialMenu) return;
    setMenuBanner(null);
    setSyncingOfficialMenu(true);
    try {
      const res = await syncOfficialMenu();
      setMenuBanner(
        `Synced GD Palate menu (${res.addedOrUpdated} sorted dishes across ${MENU_CATEGORIES.length} categories${
          res.removedLegacy > 0 ? `, replaced ${res.removedLegacy} old items` : ''
        }).`
      );
    } catch (err) {
      setMenuBanner(
        `Could not sync GD Palate menu: ${
          err instanceof Error ? err.message : 'check your connection and admin access.'
        }`
      );
    } finally {
      setSyncingOfficialMenu(false);
    }
  };

  const filteredAdminMenu = useMemo(() => {
    const q = menuSearchQuery.trim().toLowerCase();
    return menu.filter((item) => {
      if (menuCategoryFilter !== 'All' && item.category !== menuCategoryFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [menu, menuCategoryFilter, menuSearchQuery]);

  const handleSaveMenuForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim() || menuSaving) return;
    const trimmedPhoto = itemPhoto.trim();
    if (trimmedPhoto && !isValidDishPhotoUrl(trimmedPhoto)) {
      setMenuBanner(
        'Invalid dish photo URL: enter an https:// image URL or safe uploaded image (scripts and unsafe schemes are blocked).'
      );
      return;
    }
    setMenuBanner(null);
    setMenuSaving(true);
    const parsedStock = Math.min(999, Math.max(0, Math.floor(Number(itemInventoryCount) || 0)));
    const effectiveAvailable = itemAvailable && parsedStock > 0;
    try {
      await saveMenuItem({
        id: editingItemId || undefined,
        name: itemName,
        price: Number(itemPrice) || 40,
        category: itemCategory,
        photo: itemPhoto.trim() || SEED_SOUTH_INDIAN_MENU[0].photo,
        isVeg: itemIsVeg,
        description: itemDesc || 'Freshly prepared in the campus canteen.',
        prepTimeMinutes: Number(itemPrepTime) || 8,
        available: effectiveAvailable,
        inventoryCount: effectiveAvailable ? parsedStock : 0,
      });
    } catch (err) {
      setMenuBanner(
        `Could not save "${itemName}": ${
          err instanceof Error ? err.message : 'check your connection and admin access.'
        }`
      );
      setMenuSaving(false);
      return;
    }
    setMenuSaving(false);
    setMenuBanner(
      editingItemId
        ? `Updated "${itemName}" in the menu (${effectiveAvailable ? `${parsedStock} in stock` : 'Unavailable'}).`
        : `Added "${itemName}" to the menu (${effectiveAvailable ? `${parsedStock} in stock` : 'Unavailable'}).`
    );
    resetMenuForm();
  };

  const handleRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await updateUserRoleByEmail(roleEmail, targetRole);
    setRoleMessage(res.message);
    if (res.ok) setRoleEmail('');
  };

  const handleAddStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await addStaffMember({
      fullName: staffFullName,
      email: staffEmail,
      staffId: staffUniqueId,
      role: staffRole,
    });
    setRoleMessage(res.message);
    if (res.ok) {
      setStaffFullName('');
      setStaffEmail('');
      setStaffUniqueId('');
    }
  };

  const handleRemoveStaffClick = async (uid: string) => {
    const res = await removeStaffMember(uid);
    setRoleMessage(res.message);
  };

  const staffUsers = useMemo(
    () => registeredUsers.filter((u) => u.role === 'kitchen' || u.role === 'admin'),
    [registeredUsers]
  );

  const allCustomers = useMemo(
    () => buildCustomerDirectoryDetails(registeredUsers, orders),
    [registeredUsers, orders]
  );

  const customerDirectory = useMemo(() => {
    if (!customerSearch.trim()) return allCustomers;
    const q = customerSearch.trim().toLowerCase();
    return allCustomers.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.studentStaffId.toLowerCase().includes(q)
    );
  }, [allCustomers, customerSearch]);

  const filteredAdminOrders = useMemo(() => {
    const sorted = [...orders].sort((a, b) => b.createdAtMs - a.createdAtMs);
    const q = orderSearch.trim().toLowerCase();
    return sorted.filter((ord) => {
      if (orderStatusFilter === 'active') {
        if (!['placed', 'preparing', 'ready'].includes(ord.status)) return false;
      } else if (orderStatusFilter === 'exception') {
        if (!['cancelled', 'rejected', 'no_show'].includes(ord.status)) return false;
      } else if (orderStatusFilter !== 'all' && ord.status !== orderStatusFilter) {
        return false;
      }

      if (q) {
        const matchToken = String(ord.tokenNumber).includes(q);
        const matchId = ord.id.toLowerCase().includes(q);
        const matchUtr = (ord.upiUtr || '').toLowerCase().includes(q);
        const matchEmail = ord.userEmail.toLowerCase().includes(q);
        const matchName = ord.userName.toLowerCase().includes(q);
        const matchStaffId = ord.studentStaffId.toLowerCase().includes(q);
        const matchDish = ord.items.some((i) => i.name.toLowerCase().includes(q));
        if (!matchToken && !matchId && !matchUtr && !matchEmail && !matchName && !matchStaffId && !matchDish) {
          return false;
        }
      }
      return true;
    });
  }, [orders, orderStatusFilter, orderSearch]);

  return (
    <div className="space-y-6 pb-24">
      {/* Top Header & Quick Canteen Open/Closed Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Saptien Payment Checking &amp; Admin Console
          </h1>
          <p className="text-xs text-slate-500">
            SAPTHAGIRI NPS UNIVERSITY (/admin) · SaptienPay &amp; Wallet Reconciliation, Order Details, Customer Directory, Analytics &amp; Staff
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="admin-open-counter-topup-btn"
            onClick={() => {
              setWalletBanner(null);
              setCounterTopUpInitialCustomer(null);
              setIsCounterTopUpOpen(true);
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400 cursor-pointer whitespace-nowrap"
          >
            <Wallet className="h-4 w-4" />
            <span>Counter Top-Up</span>
          </button>
          <button
            type="button"
            onClick={() =>
              runSettingsUpdate('Canteen open/closed', () =>
                updateSettings({ isOpen: !settings.isOpen })
              )
            }
            className={`min-h-[44px] rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer whitespace-nowrap ${
              settings.isOpen
                ? 'bg-emerald-700 text-white hover:bg-emerald-600'
                : 'bg-red-600 text-white hover:bg-red-500'
            }`}
          >
            Canteen Status: {settings.isOpen ? 'OPEN (Tap to Close)' : 'CLOSED (Tap to Open)'}
          </button>
        </div>
      </div>

      {/* Merchant Collection Account Quick Status Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
          settings.testMode === false && settings.merchantUpiId
            ? 'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-900/30 dark:text-emerald-200'
            : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-900/30 dark:text-amber-200'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <Landmark className="h-4 w-4 shrink-0" />
          <div>
            {settings.testMode === false && settings.merchantUpiId ? (
              <p>
                <strong>Live IRL Payment Collection Active:</strong> Payments route to{' '}
                <span className="font-mono font-bold">{settings.merchantUpiId}</span>
                {merchantPayout?.accountNumberMasked
                  ? ` · Settled to ${merchantPayout.bankName} (${merchantPayout.accountNumberMasked})`
                  : ''}
              </p>
            ) : (
              <p>
                <strong>Collection Setup:</strong>{' '}
                {settings.merchantUpiId
                  ? `Saved VPA ${settings.merchantUpiId} is currently in Test Sandbox mode.`
                  : 'Register your real UPI ID and bank payout account to collect real money from students.'}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          data-testid="banner-open-merchant-setup-btn"
          onClick={() => setActiveTab('settings')}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer whitespace-nowrap"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>{settings.merchantUpiId ? 'Manage Collection Account' : 'Register Payment Account'}</span>
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <div
        role="tablist"
        aria-label="Admin sections"
        className="flex items-center gap-2 overflow-x-auto pb-1"
      >
        {[
          { id: 'reconciliation', label: 'Payment Checking', icon: FileSpreadsheet },
          { id: 'orders', label: 'Order Details', icon: ClipboardList },
          { id: 'customers', label: 'Customer Details', icon: Users },
          { id: 'analytics', label: 'Analytics & Sales', icon: BarChart3 },
          { id: 'menu', label: 'Menu & Stock', icon: Utensils },
          { id: 'settings', label: 'Account & Rules', icon: Settings },
          { id: 'roles', label: 'Staff & Portals', icon: KeyRound },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setActiveTab(tab.id as AdminTab)}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-2xl border px-4 py-2 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                active ? 'mac-pill-active' : 'mac-pill-inactive'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: ANALYTICS & SALES */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-3xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">Today&apos;s Orders</p>
              <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {analyticsData.todayOrdersCount}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                {analyticsData.validOrdersCount} active/completed · {analyticsData.refundedCount} refunded
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">Today&apos;s Net Sales</p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                ₹{analyticsData.todayRevenue}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Authoritative menu pricing
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">Quiet-Slot Discount</p>
              <p className="mt-1 font-mono text-2xl font-bold text-amber-600 tabular-nums">
                ₹{settings.quietSlotDiscount}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Server-calculated when peak ≥75%
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">No-Show Timeout</p>
              <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {settings.noShowMinutes}m
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Auto-expires uncollected Ready orders
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Orders Per Pickup Slot Chart */}
            <section className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <h2 className="font-display text-base font-bold text-slate-900">
                Orders Per 10-Minute Pickup Slot
              </h2>
              <p className="text-xs text-slate-500">
                Live slot capacity utilization (Capacity: {settings.ordersPerSlot} orders per slot)
              </p>

              <div className="mt-5 space-y-3">
                {slots.slice(0, 6).map((slot) => {
                  const pct = Math.min(100, Math.round((slot.bookedCount / slot.capacity) * 100));
                  return (
                    <div key={slot.slotId} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-slate-800 tabular-nums">
                          {slot.label}
                        </span>
                        <span className="font-mono text-slate-600 tabular-nums">
                          {slot.bookedCount} / {slot.capacity} booked ({pct}%)
                          {slot.qualifiesForQuietDiscount ? ` · Quiet Slot (-₹${slot.discountAmount})` : ''}
                        </span>
                      </div>
                      <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 75
                              ? 'bg-red-600'
                              : pct >= 50
                                ? 'bg-amber-500'
                                : 'bg-emerald-600'
                          }`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Best Sellers Ranking */}
            <section className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <h2 className="font-display text-base font-bold text-slate-900">
                Today&apos;s Best Sellers
              </h2>
              <p className="text-xs text-slate-500">
                Ranked by portion quantity ordered today
              </p>

              <div className="mt-4 divide-y divide-slate-100">
                {analyticsData.bestSellers.length === 0 ? (
                  <p className="py-6 text-xs text-slate-500">No items ordered yet today.</p>
                ) : (
                  analyticsData.bestSellers.map((item, idx) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between py-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono font-bold text-slate-400 tabular-nums">
                          0{idx + 1}.
                        </span>
                        <span className="font-semibold text-slate-900">{item.name}</span>
                      </div>
                      <div className="font-mono text-slate-700 tabular-nums">
                        <strong>{item.qty} sold</strong> · ₹{item.revenue}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Category Revenue & Menu Stock Breakdown */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Category Revenue &amp; Live Stock Distribution
                </h2>
                <p className="text-xs text-slate-500">
                  Real-time revenue share, portions sold, and active dish availability across all 4 campus kitchen stations
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {analyticsData.categoryBreakdown.map((cat) => (
                <div
                  key={cat.category}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-bold text-slate-900">
                        {cat.category}
                      </span>
                      <span className="font-mono text-xs font-bold text-amber-700 tabular-nums">
                        {cat.revenueSharePercent}% share
                      </span>
                    </div>
                    <p className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
                      ₹{cat.revenue}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                      {cat.portionsSold} portions sold · {cat.inStockItems}/{cat.totalItems} in stock
                    </p>
                  </div>

                  <div className="mt-3">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                        style={{ width: `${Math.max(6, cat.revenueSharePercent)}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Interactive Last 7 Days of Sales Chart */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Interactive 7-Day Canteen Sales Explorer
                </h2>
                <p className="text-xs text-slate-500">
                  Click any day bar below to inspect daily revenue, fulfilled orders, and average order value
                </p>
              </div>
              {analyticsData.sevenDays[selectedDayIdx] && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-2 text-xs">
                  <span className="font-bold text-slate-900">
                    {analyticsData.sevenDays[selectedDayIdx].day} ({analyticsData.sevenDays[selectedDayIdx].date})
                  </span>
                  <span aria-hidden="true" className="mx-1.5 text-slate-400">·</span>
                  <span className="font-mono font-bold text-emerald-800 tabular-nums">
                    ₹{analyticsData.sevenDays[selectedDayIdx].revenue}
                  </span>
                  <span aria-hidden="true" className="mx-1.5 text-slate-400">·</span>
                  <span className="font-mono text-slate-700 tabular-nums">
                    {analyticsData.sevenDays[selectedDayIdx].orders} orders (Avg ₹
                    {Math.round(
                      analyticsData.sevenDays[selectedDayIdx].revenue /
                        Math.max(1, analyticsData.sevenDays[selectedDayIdx].orders)
                    )}
                    /order)
                  </span>
                </div>
              )}
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-7">
              {analyticsData.sevenDays.map((day, idx) => {
                const maxRev = Math.max(7000, ...analyticsData.sevenDays.map((d) => d.revenue));
                const heightPct = Math.min(100, Math.max(15, Math.round((day.revenue / maxRev) * 100)));
                const isSelected = selectedDayIdx === idx;
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setSelectedDayIdx(idx)}
                    aria-pressed={isSelected}
                    className={`flex flex-col justify-between rounded-2xl border p-3 text-left transition cursor-pointer ${
                      isSelected
                        ? 'border-slate-900 bg-amber-50/50 ring-2 ring-amber-500/40'
                        : 'border-slate-100 bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex h-28 w-full items-end justify-center pb-2">
                      <div
                        className={`w-full max-w-[36px] rounded-t-xl transition-all duration-300 ${
                          isSelected ? 'bg-emerald-600' : 'bg-amber-500'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <div className="w-full border-t border-slate-200 pt-2 text-center">
                      <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                        ₹{day.revenue}
                      </p>
                      <p className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {day.orders} orders
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold text-slate-700">
                        {day.day}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Boys vs Girls Ordering Patterns */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Ordering Patterns · Boys vs Girls
                </h2>
                <p className="text-xs text-slate-500">
                  Real aggregate trends from active and completed orders ({analyticsData.genderInsights.totalAnalyzedOrders} total
                  {analyticsData.genderInsights.unspecifiedOrderCount > 0
                    ? ` · ${analyticsData.genderInsights.unspecifiedOrderCount} unspecified`
                    : ''})
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              {[
                {
                  summary: analyticsData.genderInsights.boys,
                  badge: `${analyticsData.genderInsights.boys.orderCount} orders`,
                  surfaceClass: 'border-[#0d0d0e]/15 bg-[#f8f8f9] dark:border-white/15 dark:bg-[#161619]',
                  accentText: 'text-[#0d0d0e] dark:text-white',
                },
                {
                  summary: analyticsData.genderInsights.girls,
                  badge: `${analyticsData.genderInsights.girls.orderCount} orders`,
                  surfaceClass: 'border-[#c93b6b]/25 bg-[#f8f8f9] dark:border-[#ec7fa4]/25 dark:bg-[#161619]',
                  accentText: 'text-[#c93b6b] dark:text-[#ec7fa4]',
                },
              ].map(({ summary, badge, surfaceClass, accentText }) => (
                <div
                  key={summary.gender}
                  className={`rounded-2xl border p-4 ${surfaceClass}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className={`font-display text-base font-bold ${accentText}`}>
                      {summary.label}
                    </h3>
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
                      {badge}
                    </span>
                  </div>

                  {summary.orderCount === 0 ? (
                    <p className="mt-4 py-4 text-xs text-slate-500">
                      No orders recorded for {summary.label.toLowerCase()} yet. Data appears automatically as students place orders.
                    </p>
                  ) : (
                    <>
                      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-xl bg-white/80 p-2.5 dark:bg-black/25">
                          <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                            {summary.orderCount}
                          </p>
                          <p className="text-[10px] text-slate-500">Orders</p>
                        </div>
                        <div className="rounded-xl bg-white/80 p-2.5 dark:bg-black/25">
                          <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                            ₹{summary.avgOrderValue}
                          </p>
                          <p className="text-[10px] text-slate-500">Avg Order</p>
                        </div>
                        <div className="rounded-xl bg-white/80 p-2.5 dark:bg-black/25">
                          <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                            {summary.vegSharePercent}%
                          </p>
                          <p className="text-[10px] text-slate-500">Pure Veg</p>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-600">
                        {summary.topCategory && (
                          <span className="rounded-md bg-white/80 px-2 py-1 font-medium dark:bg-black/25">
                            Fav: <strong>{summary.topCategory}</strong>
                          </span>
                        )}
                        {summary.peakSlotTime && (
                          <span className="rounded-md bg-white/80 px-2 py-1 font-mono dark:bg-black/25">
                            Peak: <strong>{formatTime12Hour(summary.peakSlotTime)}</strong>
                          </span>
                        )}
                      </div>

                      <div className="mt-3.5 border-t border-black/10 pt-3 dark:border-white/10">
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
                          Top Ordered Dishes
                        </p>
                        <ul className="mt-1.5 space-y-1">
                          {summary.topDishes.map((dish, idx) => (
                            <li
                              key={dish.itemId}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                {idx + 1}. {dish.name}
                              </span>
                              <span className="shrink-0 font-mono font-bold text-slate-600 tabular-nums">
                                {dish.quantity}×
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: MENU & STOCK CRUD */}
      {activeTab === 'menu' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Add / Edit Item Form */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-5">
            <h2 className="font-display text-base font-bold text-slate-900">
              {editingItemId ? 'Edit Menu Item' : 'Add New Menu Item'}
            </h2>
            <p className="text-xs text-slate-500">
              Changes sync immediately to the student menu and Firestore
            </p>

            {menuBanner && (
              <div
                role="status"
                className={`mt-3 rounded-xl border p-3 text-xs font-semibold ${
                  menuBanner.startsWith('Could not')
                    ? 'border-red-200 bg-red-50 text-red-900'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                {menuBanner}
              </div>
            )}

            <form
              id="admin-menu-form"
              onSubmit={handleSaveMenuForm}
              className="mt-4 scroll-mt-24 space-y-3.5"
            >
              <div>
                <label htmlFor="item-name" className="block text-xs font-semibold text-slate-700">
                  Dish Name
                </label>
                <input
                  id="item-name"
                  type="text"
                  required
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g. Rava Onion Masala Dosa"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="item-price" className="block text-xs font-semibold text-slate-700">
                    Price (₹)
                  </label>
                  <input
                    id="item-price"
                    type="number"
                    min={1}
                    max={2000}
                    required
                    value={itemPrice}
                    onChange={(e) => setItemPrice(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="item-prep" className="block text-xs font-semibold text-slate-700">
                    Prep Time (mins)
                  </label>
                  <input
                    id="item-prep"
                    type="number"
                    min={1}
                    max={90}
                    required
                    value={itemPrepTime}
                    onChange={(e) => setItemPrepTime(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="item-category" className="block text-xs font-semibold text-slate-700">
                    Category
                  </label>
                  <select
                    id="item-category"
                    value={itemCategory}
                    onChange={(e) => setItemCategory(e.target.value as MenuItem['category'])}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                  >
                    {MENU_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                    {LEGACY_MENU_CATEGORIES.filter((c) => c !== 'Beverages').map((cat) => (
                      <option key={cat} value={cat}>
                        {cat} (Legacy)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-700">Dietary Type</span>
                  <div className="mt-1 grid grid-cols-2 gap-2" role="group" aria-label="Dietary type">
                    <button
                      type="button"
                      aria-pressed={itemIsVeg}
                      onClick={() => setItemIsVeg(true)}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold cursor-pointer ${
                        itemIsVeg
                          ? 'border-emerald-700 bg-emerald-700 text-white'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Veg
                    </button>
                    <button
                      type="button"
                      aria-pressed={!itemIsVeg}
                      onClick={() => setItemIsVeg(false)}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold cursor-pointer ${
                        !itemIsVeg
                          ? 'border-red-700 bg-red-700 text-white'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Non-Veg
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="item-desc" className="block text-xs font-semibold text-slate-700">
                  Description
                </label>
                <textarea
                  id="item-desc"
                  rows={2}
                  value={itemDesc}
                  onChange={(e) => setItemDesc(e.target.value)}
                  placeholder="Describe ingredients and accompaniments..."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex items-center justify-between">
                  <label htmlFor="item-stock" className="block text-xs font-semibold text-slate-700">
                    Stock Quantity (Portions)
                  </label>
                  <span className="text-[11px] font-medium text-slate-500">
                    Type quantity or use -1 / +1 / +10
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.max(0, (Number(itemInventoryCount) || 0) - 1);
                      setItemInventoryCount(String(next));
                      setItemAvailable(next > 0);
                    }}
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
                    aria-label="Decrease form stock by 1"
                  >
                    −1
                  </button>
                  <input
                    id="item-stock"
                    type="number"
                    min={0}
                    max={999}
                    required
                    value={itemInventoryCount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setItemInventoryCount(val);
                      const num = Number(val);
                      if (Number.isFinite(num)) {
                        setItemAvailable(num > 0);
                      }
                    }}
                    className="min-h-[40px] w-full flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-center font-mono text-sm font-bold text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.min(999, (Number(itemInventoryCount) || 0) + 1);
                      setItemInventoryCount(String(next));
                      setItemAvailable(next > 0);
                    }}
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-emerald-300 bg-emerald-50 text-sm font-bold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                    aria-label="Increase form stock by 1"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.min(999, (Number(itemInventoryCount) || 0) + 10);
                      setItemInventoryCount(String(next));
                      setItemAvailable(next > 0);
                    }}
                    className="flex min-h-[40px] items-center justify-center rounded-xl border border-emerald-600 bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-600 cursor-pointer"
                    aria-label="Increase form stock by 10"
                  >
                    +10
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5">
                <span className="text-xs font-semibold text-slate-700">
                  Available for Ordering (students can add it to the cart)
                </span>
                <input
                  type="checkbox"
                  checked={itemAvailable}
                  onChange={(e) => {
                    const nextAvail = e.target.checked;
                    setItemAvailable(nextAvail);
                    if (!nextAvail) {
                      setItemInventoryCount('0');
                    } else if ((Number(itemInventoryCount) || 0) <= 0) {
                      setItemInventoryCount('20');
                    }
                  }}
                  className="h-5 w-5 accent-slate-900"
                  aria-label="Available for ordering"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={menuSaving}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 disabled:opacity-60 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>
                    {menuSaving
                      ? 'Saving…'
                      : editingItemId
                        ? 'Update Dish'
                        : 'Add Dish to Menu'}
                  </span>
                </button>
                {editingItemId && (
                  <button
                    type="button"
                    onClick={resetMenuForm}
                    className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </section>

          {/* Existing Menu List */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Canteen Menu Items ({filteredAdminMenu.length}
                  {filteredAdminMenu.length !== menu.length ? ` of ${menu.length}` : ''})
                </h2>
                <p className="text-xs text-slate-500">
                  Sorted across {MENU_CATEGORIES.length} categories · Type stock or use −1 / +1 / +10
                </p>
              </div>
              <button
                type="button"
                disabled={syncingOfficialMenu}
                onClick={() => void handleSyncOfficialMenu()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingOfficialMenu ? 'animate-spin' : ''}`} />
                <span>
                  {syncingOfficialMenu
                    ? 'Syncing GD Palate Menu…'
                    : `Sync GD Palate Menu (${SEED_SOUTH_INDIAN_MENU.length})`}
                </span>
              </button>
            </div>

            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="search"
                value={menuSearchQuery}
                onChange={(e) => setMenuSearchQuery(e.target.value)}
                placeholder="Search dishes in menu…"
                aria-label="Search admin menu items"
                className="min-h-[40px] flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
              <select
                value={menuCategoryFilter}
                onChange={(e) => setMenuCategoryFilter(e.target.value as 'All' | MenuItem['category'])}
                aria-label="Filter admin menu by category"
                className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900"
              >
                <option value="All">All Categories ({menu.length})</option>
                {MENU_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat} ({menu.filter((m) => m.category === cat).length})
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-4 divide-y divide-slate-100">
              {filteredAdminMenu.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No dishes match this filter. Try switching to All Categories.
                </p>
              ) : filteredAdminMenu.map((item) => {
                const currentStock = resolveMenuItemInventoryCount(item);
                const draftValue = stockInputDrafts[item.id] ?? String(currentStock);

                const commitTypedQuantity = () => {
                  const raw = stockInputDrafts[item.id];
                  if (raw === undefined) return;
                  const parsed = Math.floor(Number(raw));
                  setStockInputDrafts((prev) => {
                    const next = { ...prev };
                    delete next[item.id];
                    return next;
                  });
                  if (!Number.isFinite(parsed) || parsed < 0) return;
                  runSettingsUpdate(`"${item.name}" stock (${parsed})`, () =>
                    updateMenuItemInventory(item.id, parsed)
                  );
                };

                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-bold ${
                            item.isVeg ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          [{item.isVeg ? 'VEG' : 'NON-VEG'}]
                        </span>
                        <span className="font-bold text-slate-900">{item.name}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          ₹{item.price}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                            item.available && currentStock > 0
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-red-50 text-red-800'
                          }`}
                        >
                          {item.available && currentStock > 0
                            ? `${currentStock} in stock`
                            : '0 in stock (Unavailable)'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-500">
                        {item.category} · {item.prepTimeMinutes}m prep
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={currentStock <= 0}
                        onClick={() =>
                          runSettingsUpdate(`"${item.name}" stock (−1)`, () =>
                            adjustMenuItemInventory(item.id, -1)
                          )
                        }
                        aria-label={`Remove 1 from ${item.name} stock`}
                        className="flex min-h-[38px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white px-2 font-mono text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      >
                        −1
                      </button>

                      <input
                        type="number"
                        min={0}
                        max={999}
                        inputMode="numeric"
                        aria-label={`Quantity for ${item.name}`}
                        value={draftValue}
                        onChange={(e) =>
                          setStockInputDrafts((prev) => ({
                            ...prev,
                            [item.id]: e.target.value,
                          }))
                        }
                        onBlur={commitTypedQuantity}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitTypedQuantity();
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        className="min-h-[38px] w-16 rounded-xl border border-slate-300 bg-white px-2 py-1 text-center font-mono text-xs font-bold text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                      />

                      <button
                        type="button"
                        onClick={() =>
                          runSettingsUpdate(`"${item.name}" stock (+1)`, () =>
                            adjustMenuItemInventory(item.id, 1)
                          )
                        }
                        aria-label={`Add 1 to ${item.name} stock`}
                        className="flex min-h-[38px] min-w-[36px] items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-2 font-mono text-xs font-bold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                      >
                        +1
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          runSettingsUpdate(`"${item.name}" stock (+10)`, () =>
                            adjustMenuItemInventory(item.id, 10)
                          )
                        }
                        aria-label={`Add 10 to ${item.name} stock`}
                        className="flex min-h-[38px] items-center justify-center rounded-xl border border-emerald-600 bg-emerald-700 px-2.5 font-mono text-xs font-bold text-white hover:bg-emerald-600 cursor-pointer"
                      >
                        +10
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          runSettingsUpdate(
                            `"${item.name}" availability`,
                            () => toggleMenuItemAvailability(item.id, !item.available)
                          )
                        }
                        className={`min-h-[38px] rounded-xl px-3 py-1.5 font-semibold cursor-pointer ${
                          item.available && currentStock > 0
                            ? 'bg-emerald-100 text-emerald-900'
                            : 'bg-red-100 text-red-900'
                        }`}
                      >
                        {item.available && currentStock > 0 ? 'Available' : 'Unavailable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditMenuItem(item)}
                        aria-label={`Edit ${item.name}`}
                        className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runSettingsUpdate(`Removing "${item.name}"`, () =>
                            deleteMenuItem(item.id)
                          )
                        }
                        aria-label={`Delete ${item.name}`}
                        className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: MERCHANT COLLECTION SETUP, SLOTS, HOURS & RATE-LIMIT RULES */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          <MerchantCollectionSetupCard />

          <section className="rounded-3xl border border-slate-200 bg-white p-6">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Canteen Hours, Slot Capacity &amp; Pricing Rules
            </h2>
          <p className="text-xs text-slate-500">
            Configure opening hours, 10-minute slot capacity, automatic no-show expiry, and server-side quiet-slot discounts
          </p>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="open-time" className="block text-xs font-semibold text-slate-700">
                Opening Time (24h)
              </label>
              <input
                id="open-time"
                type="time"
                value={settings.openTime}
                onChange={(e) => updateSettings({ openTime: e.target.value })}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="close-time" className="block text-xs font-semibold text-slate-700">
                Closing Time (24h)
              </label>
              <input
                id="close-time"
                type="time"
                value={settings.closeTime}
                onChange={(e) => updateSettings({ closeTime: e.target.value })}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="slot-cap" className="block text-xs font-semibold text-slate-700">
                Max Orders Per 10-Min Slot
              </label>
              <input
                id="slot-cap"
                type="number"
                min={1}
                max={50}
                value={settings.ordersPerSlot}
                onChange={(e) =>
                  updateSettings({ ordersPerSlot: Math.max(1, Number(e.target.value) || 4) })
                }
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="noshow-mins" className="block text-xs font-semibold text-slate-700">
                No-Show Auto-Expiry (Minutes in Ready)
              </label>
              <input
                id="noshow-mins"
                type="number"
                min={1}
                max={120}
                value={settings.noShowMinutes}
                onChange={(e) =>
                  updateSettings({ noShowMinutes: Math.max(1, Number(e.target.value) || 20) })
                }
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="quiet-disc" className="block text-xs font-semibold text-slate-700">
                Quiet-Slot Discount Amount (₹)
              </label>
              <input
                id="quiet-disc"
                type="number"
                min={0}
                max={100}
                value={settings.quietSlotDiscount}
                onChange={(e) =>
                  updateSettings({ quietSlotDiscount: Math.max(0, Number(e.target.value) || 0) })
                }
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900"
              />
            </div>

            <div className="flex flex-col justify-end">
              <button
                type="button"
                onClick={() => {
                  const goingLive = settings.testMode;
                  if (goingLive) {
                    const vpaCheck = validateUpiId(settings.merchantUpiId || '', {
                      allowPlaceholder: false,
                    });
                    if (!vpaCheck.valid) {
                      setSettingsMessage(
                        `Live mode was NOT saved: configure a real receiving UPI ID above first (${vpaCheck.reason || 'UPI ID missing'}).`
                      );
                      return;
                    }
                  }
                  void runSettingsUpdate('Payments test mode', () =>
                    updateSettings({
                      testMode: !goingLive,
                      liveUpiEnabled: goingLive,
                    })
                  );
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                TEST_MODE Flag: {settings.testMode ? 'ON (Test Pay)' : 'OFF (Live SaptienPay)'}
              </button>
            </div>
          </div>

          {/* Live payment system readiness — SaptienPay (UPI) + Saptien Wallet */}
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900">Payment system</span>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
                  SaptienPay UPI · ONLINE
                </span>
                {gatewayHealthError ? (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                    {gatewayHealthError}
                  </span>
                ) : gatewayHealth?.wallet?.enabled ? (
                  <span className="rounded-full bg-sky-100 px-2 py-0.5 font-semibold text-sky-800">
                    Saptien Wallet · ENABLED ({gatewayHealth.wallet.currency})
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => navigateToPortal('gateway')}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <span>Open SaptienPay Gateway</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
            <p className="mt-1.5 leading-relaxed text-slate-600">
              SaptienPay handles direct UPI QR / UPI ID payments with HMAC-SHA256 verification. Saptien Wallet stores prepaid campus balances for instant checkout, counter cash top-ups, and one-tap refunds.
            </p>
          </div>

          {/* Customizable Per-Hour (60m) or Per-30-Min (30m) Order Cap for Canteen Owner */}
          <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Canteen Order Rate Limit (Per-Hour / Per-30-Minute Cap)
                </h3>
                <p className="text-xs text-slate-600">
                  Restrict total incoming student orders per hour or per 30 minutes (Default: 30 orders / hour). Synchronized live with Kitchen KDS.
                </p>
              </div>
              <span className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-mono text-xs font-bold text-amber-800">
                Live: {orderRateLimit.ordersInWindow} / {orderRateLimit.maxOrders} ({orderRateLimit.shortWindowLabel})
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Rate Limit Time Window
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      runSettingsUpdate('Rate limit window', () =>
                        updateSettings({ rateLimitWindowMinutes: 60 })
                      )
                    }
                    className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-bold transition-all cursor-pointer ${
                      (settings.rateLimitWindowMinutes ?? 60) === 60
                        ? 'border-slate-900 bg-slate-900 text-amber-300 shadow-sm dark:border-amber-400 dark:bg-amber-500/20 dark:text-amber-200'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Per 1 Hour (60m)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      runSettingsUpdate('Rate limit window', () =>
                        updateSettings({ rateLimitWindowMinutes: 30 })
                      )
                    }
                    className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-bold transition-all cursor-pointer ${
                      settings.rateLimitWindowMinutes === 30
                        ? 'border-slate-900 bg-slate-900 text-amber-300 shadow-sm dark:border-amber-400 dark:bg-amber-500/20 dark:text-amber-200'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Per 30 Mins (30m)
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="admin-max-orders-window" className="block text-xs font-semibold text-slate-700">
                  Max Orders Allowed ({orderRateLimit.windowLabel})
                </label>
                <input
                  id="admin-max-orders-window"
                  type="number"
                  min={1}
                  max={500}
                  value={settings.maxOrdersPerWindow ?? 30}
                  onChange={(e) =>
                    runSettingsUpdate('Order cap', () =>
                      updateSettings({
                        maxOrdersPerWindow: Math.max(1, Math.min(500, Number(e.target.value) || 30)),
                      })
                    )
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm font-bold text-slate-900"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: '15 / 30m', win: 30 as const, max: 15 },
                  { label: '30 / 1h (Default)', win: 60 as const, max: 30 },
                  { label: '45 / 1h', win: 60 as const, max: 45 },
                  { label: '60 / 1h', win: 60 as const, max: 60 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      runSettingsUpdate(`Rate preset ${preset.label}`, () =>
                        updateSettings({
                          rateLimitWindowMinutes: preset.win,
                          maxOrdersPerWindow: preset.max,
                        })
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {orders.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      runSettingsUpdate('Clearing all orders', async () => {
                        const res = await clearAllOrders();
                        setClearOrdersMessage(res.message);
                        if (!res.ok) throw new Error(res.message);
                      })
                    }
                    className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    Clear All Kitchen Orders ({orders.length})
                  </button>
                  {clearOrdersMessage && (
                    <span className="text-xs font-medium text-slate-600">{clearOrdersMessage}</span>
                  )}
                </div>
              )}
            </div>

            {settingsMessage && (
              <p
                role="status"
                className={`mt-3 rounded-xl px-3 py-2 text-[11px] font-semibold ${
                  settingsMessage.includes('NOT saved')
                    ? 'bg-red-50 text-red-800'
                    : 'bg-emerald-50 text-emerald-800'
                }`}
              >
                {settingsMessage}
              </p>
            )}
          </div>
          </section>
        </div>
      )}

      {/* TAB 4: STAFF ACCOUNTS, WEBSITE LINKS & CUSTOMER DIRECTORY */}
      {activeTab === 'roles' && (
        <div className="space-y-6">
          {/* 1. Separate Website Links & Default Unique Access Credentials */}
          <section className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  4 Working Website Links &amp; Staff Access
                </h2>
                <p className="text-xs text-slate-500">
                  Share each dedicated URL with the corresponding campus group. Kitchen, Admin, and SaptienPay portals require authorized staff/admin sign-in.
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              {/* Website 1: Student Ordering */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold uppercase text-amber-700">
                      1. Ordering Website
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                  </div>
                  <p className="mt-1.5 break-all font-mono text-xs font-semibold text-slate-900">
                    {buildPortalShareUrl(PUBLIC_ORIGIN, 'order')}
                  </p>
                  <p className="mt-2 text-[11px] text-slate-600">
                    Access: All SAPTHAGIRI NPS UNIVERSITY students, faculty &amp; visitors
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToPortal('order')}
                  className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Ordering</span>
                </button>
              </div>

              {/* Website 2: Kitchen Portal */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold uppercase text-emerald-700">
                      2. Kitchen Website
                    </span>
                    <KeyRound className="h-3.5 w-3.5 text-emerald-600" />
                  </div>
                  <p className="mt-1.5 break-all font-mono text-xs font-semibold text-slate-900">
                    {buildPortalShareUrl(PUBLIC_ORIGIN, 'kitchen')}
                  </p>
                  <div className="mt-2 space-y-0.5 text-[11px] text-slate-700">
                    <p>
                      Sign in with <strong className="font-mono">staff email + password</strong>
                    </p>
                    <p className="text-slate-500">Promote staff from the Roles tab</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToPortal('kitchen')}
                  className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Kitchen</span>
                </button>
              </div>

              {/* Website 3: Admin Console */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold uppercase text-sky-700">
                      3. Admin Website
                    </span>
                    <KeyRound className="h-3.5 w-3.5 text-sky-600" />
                  </div>
                  <p className="mt-1.5 break-all font-mono text-xs font-semibold text-slate-900">
                    {buildPortalShareUrl(PUBLIC_ORIGIN, 'admin')}
                  </p>
                  <div className="mt-2 space-y-0.5 text-[11px] text-slate-700">
                    <p>
                      Sign in with <strong className="font-mono">admin email + password</strong>
                    </p>
                    <p className="text-slate-500">Restricted to authorized administrators</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToPortal('admin')}
                  className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Admin</span>
                </button>
              </div>

              {/* Website 4: SaptienPay Payment Gateway */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold uppercase text-violet-700">
                      4. Payment (SaptienPay)
                    </span>
                    <KeyRound className="h-3.5 w-3.5 text-violet-600" />
                  </div>
                  <p className="mt-1.5 break-all font-mono text-xs font-semibold text-slate-900">
                    {buildPortalShareUrl(PUBLIC_ORIGIN, 'gateway')}
                  </p>
                  <div className="mt-2 space-y-0.5 text-[11px] text-slate-700">
                    <p>
                      Sign in with <strong className="font-mono">admin email + password</strong>
                    </p>
                    <p className="text-slate-500">Direct UPI sessions &amp; payment ledger</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToPortal('gateway')}
                  className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Payment</span>
                </button>
              </div>
            </div>
          </section>

          {roleMessage && (
            <div
              role="status"
              className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-950"
            >
              {roleMessage}
            </div>
          )}

          {/* 2. Add or Remove Kitchen & Admin Accounts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Add New Kitchen or Admin Account Form */}
            <section className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-slate-900" />
                <h2 className="font-display text-base font-bold text-slate-900">
                  Add Kitchen or Admin Account
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Grant Kitchen or Admin access to an existing Saptien account by email — staff keep
                their own password (they sign up once on the Ordering website first)
              </p>

              <form onSubmit={handleAddStaffSubmit} className="mt-4 space-y-3.5">
                <div>
                  <label htmlFor="staff-name" className="block text-xs font-semibold text-slate-700">
                    Full Name
                  </label>
                  <input
                    id="staff-name"
                    type="text"
                    required
                    value={staffFullName}
                    onChange={(e) => setStaffFullName(e.target.value)}
                    placeholder="e.g. Chef Senthil Kumar"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="staff-email" className="block text-xs font-semibold text-slate-700">
                    Email Address
                  </label>
                  <input
                    id="staff-email"
                    type="email"
                    required
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    placeholder="chef.senthil@snpsu.edu.in"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="staff-id" className="block text-xs font-semibold text-slate-700">
                    Unique Staff / Admin ID
                  </label>
                  <input
                    id="staff-id"
                    type="text"
                    required
                    value={staffUniqueId}
                    onChange={(e) => setStaffUniqueId(e.target.value)}
                    placeholder="SAP-KIT-102"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="staff-role-select" className="block text-xs font-semibold text-slate-700">
                    Account Role
                  </label>
                  <select
                    id="staff-role-select"
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as 'kitchen' | 'admin')}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900"
                  >
                    <option value="kitchen">Kitchen Staff (/kitchen)</option>
                    <option value="admin">Canteen Admin (/admin)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add {staffRole === 'kitchen' ? 'Kitchen' : 'Admin'} Account</span>
                </button>
              </form>

              {/* Quick Promote Existing Email */}
              <form onSubmit={handleRoleSubmit} className="mt-6 border-t border-slate-200 pt-5 space-y-3">
                <h3 className="text-xs font-bold text-slate-800">
                  Or Change Existing Account Role by Email
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    id="role-email"
                    type="email"
                    required
                    aria-label="User Email Address"
                    value={roleEmail}
                    onChange={(e) => setRoleEmail(e.target.value)}
                    placeholder="student@snpsu.edu.in"
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                  />
                  <select
                    id="role-select"
                    aria-label="Target Role"
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value as UserRole)}
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900"
                  >
                    <option value="kitchen">Kitchen Staff (kitchen)</option>
                    <option value="admin">Canteen Admin (admin)</option>
                    <option value="customer">Customer / Student (customer)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  Update Role by Email
                </button>
              </form>
            </section>

            {/* Active Kitchen & Admin Staff Roster (with Remove button) */}
            <section className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <h2 className="font-display text-base font-bold text-slate-900">
                Active Kitchen &amp; Admin Staff Accounts ({staffUsers.length})
              </h2>
              <p className="text-xs text-slate-500">
                Manage authorized Kitchen and Admin personnel. Removing a staff account revokes portal access immediately.
              </p>

              <div className="mt-4 divide-y divide-slate-100">
                {staffUsers.length === 0 ? (
                  <p className="py-6 text-xs text-slate-500">
                    No kitchen or admin staff accounts found.
                  </p>
                ) : (
                  staffUsers.map((u) => {
                    const isSelf = currentUser?.uid === u.uid;
                    return (
                      <div
                        key={u.uid}
                        className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900">{u.fullName}</span>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-800">
                              ID: {u.studentStaffId}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                u.role === 'admin'
                                  ? 'bg-sky-100 text-sky-900'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {u.role}
                            </span>
                          </div>
                          {u.role === 'admin' ? (
                            <div className="flex items-center gap-1.5">
                              <p
                                className={`font-mono text-slate-500 transition ${
                                  revealedAdminUids[u.uid] ? '' : 'blur-[5px] select-none'
                                }`}
                              >
                                {u.email}
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedAdminUids((prev) => ({
                                    ...prev,
                                    [u.uid]: !prev[u.uid],
                                  }))
                                }
                                aria-label={revealedAdminUids[u.uid] ? 'Hide admin email' : 'Reveal admin email'}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {revealedAdminUids[u.uid] ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <p className="font-mono text-slate-500">{u.email}</p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await updateUserRoleByEmail(
                                u.email,
                                u.role === 'kitchen' ? 'admin' : 'kitchen'
                              );
                              setRoleMessage(res.message);
                            }}
                            className="min-h-[36px] rounded-xl border border-slate-200 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Switch to {u.role === 'kitchen' ? 'Admin' : 'Kitchen'}
                          </button>
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => handleRemoveStaffClick(u.uid)}
                            aria-label={`Remove ${u.fullName}`}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-red-200 px-3 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{isSelf ? 'Current Admin' : 'Remove'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* SEPARATE ADMIN TAB: ORDER DETAILS */}
      {activeTab === 'orders' && (
        <section
          aria-label="Admin Order Details"
          className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Order Details ({filteredAdminOrders.length} shown · {orders.length} loaded)
              </h2>
              <p className="text-xs text-slate-500">
                Itemized canteen pre-orders, pickup slots, payment references, refunds, and student feedback
              </p>
            </div>

            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <input
                type="search"
                aria-label="Search orders by token, order ID, student name, ID, email, or dish"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Search #token, name, ID, email, dish..."
                className="min-h-[40px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900 sm:w-72"
              />
              {orderSearch && (
                <button
                  type="button"
                  onClick={() => setOrderSearch('')}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl bg-slate-50 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Loaded Orders</p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {orders.length}
              </p>
            </div>
            <div className="rounded-2xl bg-amber-50 p-3.5">
              <p className="text-[11px] font-medium text-amber-800">Active Queue</p>
              <p className="mt-1 font-mono text-xl font-bold text-amber-950 tabular-nums">
                {orders.filter((o) => ['placed', 'preparing', 'ready'].includes(o.status)).length}
              </p>
            </div>
            <div className="rounded-2xl bg-emerald-50 p-3.5">
              <p className="text-[11px] font-medium text-emerald-800">Collected</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-950 tabular-nums">
                {orders.filter((o) => o.status === 'collected').length}
              </p>
            </div>
            <div className="rounded-2xl bg-red-50 p-3.5">
              <p className="text-[11px] font-medium text-red-800">Cancelled / Rejected</p>
              <p className="mt-1 font-mono text-xl font-bold text-red-950 tabular-nums">
                {
                  orders.filter((o) => ['cancelled', 'rejected', 'no_show'].includes(o.status))
                    .length
                }
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: 'All Orders' },
                { id: 'active', label: 'Active Queue' },
                { id: 'placed', label: 'Placed' },
                { id: 'preparing', label: 'Preparing' },
                { id: 'ready', label: 'Ready' },
                { id: 'collected', label: 'Collected' },
                { id: 'exception', label: 'Cancelled / Rejected / No-Show' },
              ] as const
            ).map((pill) => {
              const active = orderStatusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setOrderStatusFilter(pill.id)}
                  className={`min-h-[36px] rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    active ? 'mac-pill-active' : 'mac-pill-inactive'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          {filteredAdminOrders.length === 0 ? (
            <div className="rounded-2xl border border-slate-100 bg-slate-50 py-10 text-center text-xs text-slate-500">
              No matching orders found for the current filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAdminOrders.map((ord) => (
                <article
                  key={ord.id}
                  className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-bold text-amber-400 tabular-nums dark:border dark:border-amber-400/35 dark:bg-slate-950">
                          Token #{ord.tokenNumber}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            ord.status === 'ready' || ord.status === 'collected'
                              ? 'bg-emerald-100 text-emerald-900'
                              : ord.status === 'placed' || ord.status === 'preparing'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-red-100 text-red-900'
                          }`}
                        >
                          {ord.status.replace('_', ' ')}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {ord.dateStr} · Slot {formatTime12Hour(ord.slotTime)} ·{' '}
                          {ord.orderType === 'dine_in'
                            ? `Dine-in${ord.tableNumber ? ` (Table ${ord.tableNumber})` : ''}`
                            : 'Takeaway'}
                        </span>
                      </div>
                      <p className="text-slate-700">
                        <strong className="text-slate-900">{ord.userName}</strong>{' '}
                        <span className="font-mono text-slate-500">
                          ({ord.studentStaffId} · {ord.userEmail})
                        </span>
                      </p>
                      <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        Order ID: {ord.id} · Payment:{' '}
                        {ord.paymentMode === 'saptienpay'
                          ? ord.paymentChannelLabel || 'SaptienPay'
                          : ord.paymentMode === 'wallet'
                            ? 'Saptien Wallet'
                            : 'Test'}{' '}
                        ({ord.paymentId})
                        {ord.merchantUpiId ? ` → ${ord.merchantUpiId}` : ''}
                      </p>
                      {(ord.upiUtr || ord.paymentVerificationStatus) && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {ord.upiUtr && (
                            <span className="rounded-md border border-slate-300 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100">
                              UTR: {ord.upiUtr}
                            </span>
                          )}
                          {ord.paymentVerificationStatus === 'verified' && (
                            <span className="rounded-md bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200">
                              UTR Verified
                            </span>
                          )}
                          {ord.paymentVerificationStatus === 'pending_utr' && (
                            <>
                              <span className="rounded-md bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                                Awaiting UTR Check
                              </span>
                              <button
                                type="button"
                                onClick={() => void verifyOrderPaymentUtr(ord.id, 'verified')}
                                className="inline-flex min-h-[28px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-500 cursor-pointer"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                <span>Verify UTR</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right font-mono tabular-nums">
                        <p className="text-base font-bold text-slate-900">₹{ord.totalAmount}</p>
                        {ord.discount > 0 && (
                          <p className="text-[10px] text-emerald-700">
                            Subtotal ₹{ord.subtotal} − ₹{ord.discount}
                          </p>
                        )}
                        {ord.refundStatus !== 'none' && (
                          <p className="text-[10px] font-semibold text-amber-800">
                            Refund: {ord.refundStatus.toUpperCase()}
                            {ord.refundId ? ` (${ord.refundId})` : ''}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedAdminBillOrderId(ord.id)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                      >
                        <Printer className="h-3.5 w-3.5 text-amber-600" />
                        <span>GST Bill</span>
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {ord.items.map((item) => (
                        <span
                          key={`${ord.id}-${item.itemId}`}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800"
                        >
                          <strong className="font-mono">{item.quantity}×</strong> {item.name} (₹
                          {item.price * item.quantity})
                        </span>
                      ))}
                    </div>

                    {typeof ord.feedbackRating === 'number' && ord.feedbackRating >= 1 && (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                        <span>{ord.feedbackRating}/5</span>
                        {ord.feedbackComment && (
                          <span className="max-w-[200px] truncate italic text-amber-800">
                            &ldquo;{ord.feedbackComment}&rdquo;
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {ord.refundReason && (
                    <p className="mt-2 text-[11px] text-slate-600">
                      Note: <span className="font-medium">{ord.refundReason}</span>
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}

          {hasMoreOrders && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMoreOrders}
                onClick={() => void loadMoreOrders()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingMoreOrders ? 'animate-spin' : ''}`} />
                <span>{loadingMoreOrders ? 'Loading older orders...' : 'Load Older Orders'}</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* SEPARATE ADMIN TAB: CUSTOMER DETAILS */}
      {activeTab === 'customers' && (
        <section
          aria-label="Admin Customer Details"
          className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Customer Details ({customerDirectory.length})
              </h2>
              <p className="text-xs text-slate-500">
                Student &amp; faculty profile directory, campus ID, college email, cumulative spend, and latest token summary
              </p>
            </div>

            <div className="w-full sm:w-72">
              <input
                type="search"
                aria-label="Search customers by name, ID or email"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Search name, roll ID, or email..."
                className="min-h-[40px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs text-slate-900"
              />
            </div>
          </div>

          {roleMessage && (
            <div
              role="status"
              className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-950"
            >
              {roleMessage}
            </div>
          )}

          <div className="space-y-3">
            {customerDirectory.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                No matching customers found.
              </p>
            ) : (
              customerDirectory.map((cust) => (
                <div
                  key={cust.uid}
                  className="rounded-2xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-sm font-bold text-slate-900">
                          {cust.fullName}
                        </h3>
                        <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-slate-800">
                          ID: {cust.studentStaffId}
                        </span>
                        <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-700">
                          {cust.role}
                        </span>
                        <span className="font-mono text-xs text-slate-600">{cust.email}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Account UID: <span className="font-mono">{cust.uid}</span>
                        {cust.lastOrderToken !== null
                          ? ` · Latest Token #${cust.lastOrderToken} (${cust.lastOrderStatus?.toUpperCase()})`
                          : ' · No orders in loaded window'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-right">
                        <p className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                          Orders
                        </p>
                        <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                          {cust.totalOrdersCount} total ({cust.activeOrdersCount} active ·{' '}
                          {cust.completedOrdersCount} done)
                        </p>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-right">
                        <p className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                          Total Spend
                        </p>
                        <p className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                          ₹{cust.totalSpent}
                          {cust.totalDiscountSaved > 0
                            ? ` (Saved ₹${cust.totalDiscountSaved})`
                            : ''}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setWalletBanner(null);
                          setCounterTopUpInitialCustomer({
                            uid: cust.uid,
                            fullName: cust.fullName,
                            email: cust.email,
                            studentStaffId: cust.studentStaffId,
                            role: cust.role,
                          });
                          setIsCounterTopUpOpen(true);
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        <Wallet className="h-3.5 w-3.5" />
                        <span>Top up wallet</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setOrderSearch(cust.email);
                          setOrderStatusFilter('all');
                          setActiveTab('orders');
                        }}
                        className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                      >
                        View Orders
                      </button>

                      {cust.role === 'customer' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await updateUserRoleByEmail(cust.email, 'kitchen');
                            setRoleMessage(res.message);
                          }}
                          className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          Promote to Kitchen
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {hasMoreCustomers && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMoreCustomers}
                onClick={() => void loadMoreCustomers()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingMoreCustomers ? 'animate-spin' : ''}`}
                />
                <span>
                  {loadingMoreCustomers ? 'Loading more customers...' : 'Load More Customers'}
                </span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* TAB 5: DAILY SAPTIENPAY & WALLET RECONCILIATION */}
      {activeTab === 'reconciliation' && (
        <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Daily SaptienPay &amp; Wallet Reconciliation
              </h2>
              <p className="text-xs text-slate-500">
                Server-side comparison of paid Firestore orders vs. SaptienPay &amp; Wallet ledger records
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-[11px] font-bold ${
                  settings.testMode === false && settings.merchantUpiId
                    ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200'
                    : 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {settings.testMode === false && settings.merchantUpiId
                  ? `Live → ${settings.merchantUpiId}`
                  : 'Sandbox Mode'}
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <Landmark className="text-canteen-accent h-3.5 w-3.5" />
                <span>Collection Account</span>
              </button>
            </div>
          </div>

          {reconcileSummary && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-2xl bg-slate-50 p-3.5">
                <p className="text-xs text-slate-500">Records Checked</p>
                <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {reconcileSummary.totalChecked}
                </p>
              </div>
              <div className="rounded-2xl bg-emerald-50 p-3.5">
                <p className="text-xs text-emerald-800">Verified Matched</p>
                <p className="mt-1 font-mono text-xl font-bold text-emerald-900 tabular-nums">
                  {reconcileSummary.matchedCount}
                </p>
              </div>
              <div className="rounded-2xl bg-red-50 p-3.5">
                <p className="text-xs text-red-800">Mismatches Highlighted</p>
                <p className="mt-1 font-mono text-xl font-bold text-red-900 tabular-nums">
                  {reconcileSummary.mismatchCount}
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50 p-3.5">
                <p className="text-xs text-slate-500">DB vs Ledger Net</p>
                <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  ₹{reconcileSummary.dbTotalRevenue} vs ₹{reconcileSummary.gatewayTotalCaptured}
                </p>
              </div>
            </div>
          )}

          {/* Interactive Filter & Audit Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `All Records (${reconciliationRows.length})` },
                  {
                    id: 'matched',
                    label: `Matched (${reconciliationRows.filter((r) => r.reconciliationStatus === 'MATCHED').length})`,
                  },
                  {
                    id: 'mismatch',
                    label: `Mismatches Only (${reconciliationRows.filter((r) => r.reconciliationStatus !== 'MATCHED').length})`,
                  },
                ] as const
              ).map((pill) => {
                const active = reconcileFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setReconcileFilter(pill.id)}
                    className={`min-h-[38px] rounded-xl border px-3.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      active ? 'mac-pill-active' : 'mac-pill-inactive'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>

            <div className="w-full sm:w-64">
              <input
                type="search"
                aria-label="Filter reconciliation rows by token, order ID, or student email"
                value={reconcileSearch}
                onChange={(e) => setReconcileSearch(e.target.value)}
                placeholder="Search Token #, Order ID, or Email..."
                className="min-h-[38px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {reconcileLoading ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Reconciling database orders with SaptienPay &amp; Wallet ledger...
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-3 pr-4 font-semibold">Token &amp; Order ID</th>
                    <th className="px-4 py-3 font-semibold">Email</th>
                    <th className="px-4 py-3 font-semibold">Slot</th>
                    <th className="px-4 py-3 text-right font-semibold">DB Amount</th>
                    <th className="px-4 py-3 text-right font-semibold">Ledger Amount</th>
                    <th className="px-4 py-3 font-semibold">Reconciliation Status</th>
                    <th className="py-3 pl-4 font-semibold">Audit Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReconciliationRows.map((row) => {
                    const isMismatch = row.reconciliationStatus !== 'MATCHED';
                    return (
                      <tr
                        key={row.orderId}
                        className={isMismatch ? 'bg-red-50/70' : 'hover:bg-slate-50'}
                      >
                        <td className="py-3.5 pr-4 font-mono font-bold text-slate-900 tabular-nums">
                          #{row.tokenNumber} · {row.orderId}
                        </td>
                        <td className="px-4 py-3.5 text-slate-700">{row.customerEmail}</td>
                        <td className="px-4 py-3.5 font-mono text-slate-600 tabular-nums">
                          {row.slotTime !== '--:--' ? formatTime12Hour(row.slotTime) : '--:--'}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                          ₹{row.dbAmount}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                          {row.gatewayCapturedAmount !== null ? `₹${row.gatewayCapturedAmount}` : '—'}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex items-center gap-1 font-mono text-xs font-bold ${
                              isMismatch ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {isMismatch ? (
                              <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            )}
                            {row.reconciliationStatus}
                          </span>
                        </td>
                        <td className="py-3.5 pl-4 text-slate-600">{row.discrepancyNote}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {walletBanner && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900 shadow-lg"
        >
          <span>{walletBanner}</span>
          <button
            type="button"
            onClick={() => setWalletBanner(null)}
            className="underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <CounterTopUpModal
        isOpen={isCounterTopUpOpen}
        onClose={() => {
          setIsCounterTopUpOpen(false);
          setCounterTopUpInitialCustomer(null);
        }}
        customers={allCustomers}
        initialCustomer={counterTopUpInitialCustomer}
        onLookupWallet={lookupUserWallet}
        onSubmitTopUp={topUpCustomerWallet}
        onSuccessBanner={(msg) => setWalletBanner(msg)}
      />

      {/* Physical 80mm Thermal GST Bill Modal */}
      <PhysicalGstBillModal
        order={orders.find((o) => o.id === selectedAdminBillOrderId) || null}
        onClose={() => setSelectedAdminBillOrderId(null)}
        contextLabel="Admin Copy · 80mm GST Tax Invoice & Collection Token"
      />
    </div>
  );
};

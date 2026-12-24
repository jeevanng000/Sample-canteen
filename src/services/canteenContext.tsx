import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import { authorizedFetch, isFetchAbortError } from '../utils/apiClient';
import {
  validateUpiId,
  type MerchantPayoutAccount,
  type SaptienPaySessionPublic,
} from '../utils/saptienPayLogic';
import {
  INITIAL_CANTEEN_SETTINGS,
  LEGACY_SEED_MENU_IDS,
  SEED_SOUTH_INDIAN_MENU,
} from '../data/seedMenu';
import {
  buildPortalRelativeUrl,
  calculateRushMeter,
  canUserAccessPortal,
  chunkArray,
  MENU_CATEGORIES,
  computeAuthoritativeOrderSnapshot,
  CUSTOMERS_PAGE_SIZE,
  DEFAULT_ADMIN_CREDENTIALS,
  DEFAULT_KITCHEN_CREDENTIALS,
  describeFirebaseAuthError,
  isStudentOnlyMode,
  validateOrderFeedbackInput,
  buildPresenceId,
  countStudentsOnline,
  mergePaginatedRecords,
  mergePaginatedUsers,
  ORDER_PAGE_SIZE,
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_STALE_MS,
  STAFF_ORDER_PAGE_SIZE,
  type PresenceRecord,
  clampCartToMenuInventory,
  computeUpdatedMenuItemStock,
  MAX_ORDER_LINES,
  getMaxOrderableQuantity,
  resolveMenuItemInventoryCount,
  deductOrderItemsFromMenuInventory,
  evaluateOrderRateLimit,
  evaluateWalletPayment,
  formatMinutesToTimeStr,
  generatePickupSlots,
  getTodayDateStr,
  isOrderExpiredNoShow,
  isOrderRefundableToWallet,
  isValidDishPhotoUrl,
  isValidEmail,
  sanitizeDishPhotoUrl,
  resolveEffectiveLayoutRatio,
  resolveEffectiveTheme,
  resolvePortalFromPath,
  resolveThemePalette,
  normalizeUserGender,
  shouldTriggerOrderReadyPushNotification,
  shouldPromptOrderFeedbackOnReady,
  type CanteenOrder,
  type CanteenPortal,
  type CanteenSettings,
  type LayoutRatioMode,
  type MenuItem,
  type OrderRateLimitStatus,
  type OrderStatus,
  type OrderType,
  type PendingPaidOrderSync,
  type RushMeterResult,
  type SlotInfo,
  type ThemePalette,
  type ThemePreference,
  type UserGender,
  type UserRole,
  type WalletAccount,
  type WalletTxn,
} from '../utils/canteenLogic';
import {
  getBrowserPushPermission,
  requestBrowserPushPermission,
  sendOrderReadyBrowserPushNotification,
  triggerOrderReadyAlert,
  type BrowserPushPermissionState,
} from '../utils/notifications';

export interface UserProfile {
  uid: string;
  email: string;
  fullName: string;
  studentStaffId: string;
  role: UserRole;
  gender?: UserGender;
}

interface CanteenContextValue {
  // Theme Mode (System Default, Light, Dark) & Dual Palette (mono = Boy, rose = Girl)
  themePreference: ThemePreference;
  effectiveTheme: 'light' | 'dark';
  setThemePreference: (theme: ThemePreference) => void;
  themePalette: ThemePalette;
  setPreviewPalette: (palette: ThemePalette | null) => void;
  setPaletteOverride: (palette: ThemePalette | null) => void;

  // Layout Ratio Mode (Auto, Phone 9:16, Laptop Widescreen Split)
  layoutMode: LayoutRatioMode;
  effectiveLayout: 'phone' | 'laptop';
  setLayoutMode: (mode: LayoutRatioMode) => void;

  // Portal Routing (4 Separate Working Websites)
  activePortal: CanteenPortal;
  navigateToPortal: (portal: CanteenPortal) => void;
  isLiveFirebaseSyncActive: boolean;

  // Auth & Profile (Real Firebase session shared across portals)
  currentUser: UserProfile | null;
  /** Real Firebase-signed-in profile (null in demo mode) — used for role checks even when a portal blocks access. */
  firebaseProfile: UserProfile | null;
  /**
   * Cross-device sync health:
   * - 'live'      → Firestore listeners connected; orders sync across phones/devices.
   * - 'error'     → connected but a listener failed (permission/network) — data may be stale.
   * - 'demo'      → local demo session; data stays on THIS device only.
   * - 'signed-out'→ no session.
   */
  syncStatus: 'live' | 'error' | 'demo' | 'signed-out';
  syncMessage: string | null;
  /** True on the first Firestore snapshot for the signed-in user. */
  ordersLoading: boolean;
  /** True while a manual refresh is running (drives the skeleton). */
  ordersSyncing: boolean;
  syncOrdersNow: (options?: { showSkeleton?: boolean }) => Promise<void>;
  /** Students currently browsing the ordering website (realtime). */
  studentsOnline: number;
  /** Full presence breakdown (ordering vs other portals) for dashboards. */
  presenceSummary: { total: number; ordering: number; otherPortals: number };
  /** Order whose rating modal is open (post-order feedback). */
  feedbackPromptOrder: CanteenOrder | null;
  openOrderFeedbackModal: (order: CanteenOrder) => void;
  closeOrderFeedbackModal: () => void;
  submitOrderFeedback: (
    orderId: string,
    payload: { rating: number; tags: string[]; comment: string }
  ) => Promise<void>;
  authLoading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (
    email: string,
    password: string,
    fullName: string,
    studentStaffId: string,
    gender?: UserGender
  ) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ ok: boolean; message: string }>;
  logout: () => Promise<void>;
  updateOwnProfile: (
    fullName: string,
    studentStaffId: string,
    gender?: UserGender
  ) => Promise<void>;
  updateOwnGender: (gender: UserGender) => Promise<void>;

  // Auth helpers & email verification
  firebaseEmailVerified: boolean | null;
  resendVerificationEmail: () => Promise<{ ok: boolean; message: string }>;

  // Menu, Settings & Merchant Payout Registration
  menu: MenuItem[];
  menuLoading: boolean;
  settings: CanteenSettings;
  merchantPayout: MerchantPayoutAccount | null;
  updateSettings: (partial: Partial<CanteenSettings>) => Promise<void>;
  saveMerchantCollectionSetup: (params: {
    settingsPatch: Partial<CanteenSettings>;
    payoutAccount?: MerchantPayoutAccount | null;
  }) => Promise<void>;
  saveMenuItem: (item: Omit<MenuItem, 'id'> & { id?: string }) => Promise<void>;
  updateMenuItemPhoto: (itemId: string, photoUrl: string) => Promise<void>;
  deleteMenuItem: (id: string) => Promise<void>;
  toggleMenuItemAvailability: (id: string, available: boolean) => Promise<void>;
  updateMenuItemInventory: (id: string, nextQuantity: number) => Promise<void>;
  adjustMenuItemInventory: (id: string, delta: number) => Promise<void>;
  syncOfficialMenu: () => Promise<{ addedOrUpdated: number; removedLegacy: number }>;

  // Slots, Rush Meter & Per-Hour / Per-30-Min Order Rate Limit
  slots: SlotInfo[];
  rushMeter: RushMeterResult;
  slotBookings: Record<string, number>;
  orderRateLimit: OrderRateLimitStatus;

  // SaptienPay Built-in Payment Gateway Checkout Modal State
  pendingGatewaySession: SaptienPaySessionPublic | null;
  completePendingGatewaySession: (paidSession: SaptienPaySessionPublic) => void;
  cancelPendingGatewaySession: () => void;

  // Saptien Wallet (per-user whole INR rupee balance + activity history)
  wallet: WalletAccount | null;
  walletTxns: WalletTxn[];
  walletLoading: boolean;
  walletError: string | null;
  lookupUserWallet: (targetUid: string) => Promise<WalletAccount>;
  topUpCustomerWallet: (
    targetUid: string,
    amount: number,
    note?: string
  ) => Promise<{ ok: boolean; balance: number; txnId: string; message: string }>;
  refundOrderToWallet: (
    orderId: string,
    reason?: string
  ) => Promise<{
    ok: boolean;
    alreadyRefunded?: boolean;
    refundId: string;
    refundAmount: number;
    balance?: number;
    message: string;
  }>;

  // Cart & Ordering
  cart: Record<string, number>;
  setItemQuantity: (itemId: string, qty: number) => void;
  clearCart: () => void;
  orderAgainFromPastOrder: (order: CanteenOrder) => { addedCount: number; skippedNames: string[] };
  placeOrder: (params: {
    orderType: OrderType;
    tableNumber: string;
    slotId: string;
    paymentChannel?: 'saptienpay' | 'wallet' | 'test';
  }) => Promise<CanteenOrder>;

  // Orders, Kitchen Queue & Browser Push Notifications
  orders: CanteenOrder[];
  myOrders: CanteenOrder[];
  hasMoreOrders: boolean;
  loadingMoreOrders: boolean;
  loadMoreOrders: () => Promise<void>;
  readyBannerOrder: CanteenOrder | null;
  dismissReadyBanner: () => void;
  pendingPaidOrders: PendingPaidOrderSync[];
  retryingPaidOrderId: string | null;
  retryPendingPaidOrder: (orderId: string) => Promise<CanteenOrder | null>;
  dismissPendingPaidOrder: (orderId: string) => Promise<void>;
  refreshPendingPaidOrders: () => Promise<void>;
  pushPermission: BrowserPushPermissionState;
  pushAlertsEnabled: boolean;
  enableBrowserPushNotifications: () => Promise<BrowserPushPermissionState>;
  togglePushAlertsEnabled: (enabled: boolean) => void;
  sendTestOrderReadyPush: () => Promise<void>;
  cancelCustomerOrder: (
    orderId: string
  ) => Promise<{ refundStatus: 'processed' | 'failed'; refundId: string; refundReason: string } | null>;
  advanceKitchenOrderStatus: (orderId: string, nextStatus: OrderStatus) => Promise<void>;
  verifyOrderPaymentUtr: (
    orderId: string,
    verificationStatus?: 'verified' | 'pending_utr'
  ) => Promise<void>;
  rejectKitchenOrderWithRefund: (
    orderId: string,
    reason: string
  ) => Promise<{ refundStatus: 'processed' | 'failed'; refundId: string; refundReason: string } | undefined>;
  simulateOrderAgedReadyForNoShow: (orderId: string) => Promise<void>;
  clearAllOrders: () => Promise<{ ok: boolean; message: string }>;

  // Admin Role & Staff Management
  registeredUsers: UserProfile[];
  hasMoreCustomers: boolean;
  loadingMoreCustomers: boolean;
  loadMoreCustomers: () => Promise<void>;
  updateUserRoleByEmail: (email: string, newRole: UserRole) => Promise<{ ok: boolean; message: string }>;
  addStaffMember: (params: {
    fullName: string;
    email: string;
    staffId: string;
    role: 'kitchen' | 'admin';
  }) => Promise<{ ok: boolean; message: string }>;
  removeStaffMember: (uid: string) => Promise<{ ok: boolean; message: string }>;
}

const CanteenContext = createContext<CanteenContextValue | null>(null);

const STORAGE_KEYS = {
  THEME: 'saptien_theme_pref_v1',
  PALETTE_OVERRIDE: 'saptien_palette_override_v1',
  LAYOUT_MODE: 'saptien_layout_mode_v1',
  PUSH_ENABLED: 'saptien_push_enabled_v1',
  USERS_LIST: 'saptien_users_v10',
  MENU: 'saptien_menu_v10',
  SETTINGS: 'saptien_settings_v10',
  MERCHANT_PAYOUT: 'saptien_merchant_payout_v1',
  ORDERS: 'saptien_orders_v10',
  SLOTS: 'saptien_slots_v10',
  COUNTER: 'saptien_counter_v10',
  PRESENCE_TAB: 'saptien_presence_tab_v1',
  WALLETS: 'saptien_wallets_v1',
  WALLET_TXNS: 'saptien_wallet_txns_v1',
  PENDING_PAID_ORDERS: 'saptien_pending_paid_orders_v1',
  ACTIVE_GATEWAY_DRAFT: 'saptien_active_gw_draft_v1',
};

function buildInitialSampleState() {
  const now = new Date();
  const dateStr = getTodayDateStr(now);
  const currentMins = now.getHours() * 60 + now.getMinutes();
  const baseSlotMins = Math.ceil((currentMins + 10) / 10) * 10;

  const slot1Time = formatMinutesToTimeStr(baseSlotMins);
  const slot2Time = formatMinutesToTimeStr(baseSlotMins + 10);
  const slot3Time = formatMinutesToTimeStr(baseSlotMins + 20);

  const slot1Id = `${dateStr}_${slot1Time}`;
  const slot2Id = `${dateStr}_${slot2Time}`;
  const slot3Id = `${dateStr}_${slot3Time}`;

  // Start with ZERO pre-seeded orders and ZERO booked slots so the Kitchen section
  // begins completely empty (0 orders) and only displays real orders placed by students.
  const initialSlots: Record<string, number> = {};
  return {
    nowMs: now.getTime(),
    dateStr,
    slot1Time,
    slot2Time,
    slot3Time,
    slot1Id,
    slot2Id,
    slot3Id,
    initialSlots,
    initialOrders: [] as CanteenOrder[],
    initialUsers: [
      {
        uid: 'demo_customer_uid',
        email: 'ananya.r@snpsu.edu.in',
        fullName: 'Ananya Krishnan',
        studentStaffId: 'CS23B018',
        role: 'customer' as UserRole,
      },
      {
        uid: 'demo_user_2',
        email: 'rohan.m@snpsu.edu.in',
        fullName: 'Rohan Menon',
        studentStaffId: 'EE22B044',
        role: 'customer' as UserRole,
      },
      {
        uid: 'demo_kitchen_uid',
        email: DEFAULT_KITCHEN_CREDENTIALS.email,
        fullName: DEFAULT_KITCHEN_CREDENTIALS.fullName,
        studentStaffId: DEFAULT_KITCHEN_CREDENTIALS.staffId,
        role: 'kitchen' as UserRole,
      },
      {
        uid: 'demo_admin_uid',
        email: DEFAULT_ADMIN_CREDENTIALS.email,
        fullName: DEFAULT_ADMIN_CREDENTIALS.fullName,
        studentStaffId: DEFAULT_ADMIN_CREDENTIALS.staffId,
        role: 'admin' as UserRole,
      },
    ],
  };
}

export const CanteenProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const sample = useMemo(() => buildInitialSampleState(), []);

  // Theme Preference: defaults to 'system'
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.THEME);
      if (saved === 'light' || saved === 'dark' || saved === 'system') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'system';
  });

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  const effectiveTheme = useMemo(
    () => resolveEffectiveTheme(themePreference, systemPrefersDark),
    [themePreference, systemPrefersDark]
  );

  const [previewPalette, setPreviewPalette] = useState<ThemePalette | null>(null);
  const [paletteOverride, setPaletteOverrideState] = useState<ThemePalette | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.PALETTE_OVERRIDE);
      return saved === 'mono' || saved === 'rose' ? saved : null;
    } catch {
      return null;
    }
  });

  const setPaletteOverride = (palette: ThemePalette | null) => {
    setPaletteOverrideState(palette);
    try {
      if (palette) {
        localStorage.setItem(STORAGE_KEYS.PALETTE_OVERRIDE, palette);
      } else {
        localStorage.removeItem(STORAGE_KEYS.PALETTE_OVERRIDE);
      }
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', effectiveTheme === 'dark');
    }
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, themePreference);
    } catch {
      // ignore
    }
  }, [effectiveTheme, themePreference]);

  const setThemePreference = (theme: ThemePreference) => {
    setThemePreferenceState(theme);
  };

  // Layout Ratio Preference: 'auto' | 'phone' | 'laptop'
  const [layoutMode, setLayoutModeState] = useState<LayoutRatioMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.LAYOUT_MODE);
      if (saved === 'auto' || saved === 'phone' || saved === 'laptop') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'auto';
  });

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(max-width: 1023px)');
    const syncWidth = () => setViewportWidth(window.innerWidth);
    mql.addEventListener('change', syncWidth);
    return () => mql.removeEventListener('change', syncWidth);
  }, []);

  const effectiveLayout = useMemo(
    () => resolveEffectiveLayoutRatio(layoutMode, viewportWidth),
    [layoutMode, viewportWidth]
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.LAYOUT_MODE, layoutMode);
    } catch {
      // ignore
    }
  }, [layoutMode]);

  const setLayoutMode = (mode: LayoutRatioMode) => {
    setLayoutModeState(mode);
  };

  const [registeredUsers, setRegisteredUsers] = useState<UserProfile[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.USERS_LIST);
      if (saved) {
        // Older builds cached plaintext demo passwords on this device — drop them.
        const parsed = JSON.parse(saved) as (UserProfile & { accessPassword?: string })[];
        return parsed.map(({ accessPassword: _legacy, ...rest }) => rest as UserProfile);
      }
    } catch {
      // ignore
    }
    return sample.initialUsers;
  });

  const [activePortal, setActivePortal] = useState<CanteenPortal>(() => {
    if (typeof window === 'undefined') return 'order';
    return resolvePortalFromPath(
      window.location.pathname,
      window.location.search,
      window.location.hash
    );
  });

  useEffect(() => {
    const syncPortalFromLocation = () => {
      const resolved = resolvePortalFromPath(
        window.location.pathname,
        window.location.search,
        window.location.hash
      );
      setActivePortal(resolved);
      setAuthError(null);
    };
    window.addEventListener('popstate', syncPortalFromLocation);
    window.addEventListener('hashchange', syncPortalFromLocation);
    return () => {
      window.removeEventListener('popstate', syncPortalFromLocation);
      window.removeEventListener('hashchange', syncPortalFromLocation);
    };
  }, []);

  const navigateToPortal = (portal: CanteenPortal) => {
    const targetUrl = buildPortalRelativeUrl(portal);
    if (typeof window !== 'undefined') {
      const currentFull = `${window.location.pathname}${window.location.search}`;
      if (currentFull !== targetUrl) {
        window.history.pushState({}, '', targetUrl);
      }
    }
    setAuthError(null);
    setActivePortal(portal);
  };

  // Demo sessions are NEVER restored from localStorage and never pre-seeded:
  // every device starts signed out and must authenticate for real, so orders
  // written here are visible on every other device (kitchen, admin, phones).
  const [portalUsers, setPortalUsers] = useState<Record<CanteenPortal, UserProfile | null>>(() => ({
    order: null,
    kitchen: null,
    admin: null,
    gateway: null,
  }));

  // The real Firebase profile (null in demo mode). Single source of truth for identity.
  const [firebaseProfile, setFirebaseProfile] = useState<UserProfile | null>(null);
  const [isFirebaseConnectedUser, setIsFirebaseConnectedUser] = useState<boolean>(false);

  const isLiveFirebaseSyncActive = isFirebaseConnectedUser;
  const currentUser = firebaseProfile ?? portalUsers[activePortal];

  const themePalette: ThemePalette = useMemo(() => {
    if (previewPalette) return previewPalette;
    if (paletteOverride) return paletteOverride;
    return resolveThemePalette(currentUser?.gender);
  }, [previewPalette, paletteOverride, currentUser?.gender]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-theme-palette', themePalette);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const nextColor =
        themePalette === 'rose'
          ? effectiveTheme === 'dark'
            ? '#09090b'
            : '#c93b6b'
          : effectiveTheme === 'dark'
            ? '#09090b'
            : '#0d0d0e';
      metaTheme.setAttribute('content', nextColor);
    }
  }, [themePalette, effectiveTheme]);

  // Keep the latest active portal available to long-lived callbacks
  // (onAuthStateChanged, async auth flows) without stale-closure bugs.
  const activePortalRef = useRef<CanteenPortal>(activePortal);
  activePortalRef.current = activePortal;

  const firebaseProfileRef = useRef<UserProfile | null>(null);
  firebaseProfileRef.current = firebaseProfile;

  const setCurrentUser = (nextUser: UserProfile | null) => {
    if (firebaseProfileRef.current) {
      // Real sessions are owned by Firebase Auth, not per-portal local state.
      setFirebaseProfile(nextUser);
      return;
    }
    setPortalUsers((prev) => ({
      ...prev,
      [activePortalRef.current]: nextUser,
    }));
  };

  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  // First-load / manual-refresh indicators & pagination cursors for orders/customers.
  const [ordersLoading, setOrdersLoading] = useState<boolean>(false);
  const [ordersSyncing, setOrdersSyncing] = useState<boolean>(false);
  const [hasMoreOrders, setHasMoreOrders] = useState<boolean>(false);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState<boolean>(false);
  const [hasMoreCustomers, setHasMoreCustomers] = useState<boolean>(false);
  const [loadingMoreCustomers, setLoadingMoreCustomers] = useState<boolean>(false);
  const [feedbackPromptOrder, setFeedbackPromptOrder] = useState<CanteenOrder | null>(null);
  // Live presence: raw heartbeat docs + a ticking clock so stale rows age out.
  const [presenceRecords, setPresenceRecords] = useState<PresenceRecord[]>([]);
  const [presenceTick, setPresenceTick] = useState<number>(Date.now());

  const liveOrdersPageRef = useRef<CanteenOrder[]>([]);
  const olderOrdersPageRef = useRef<CanteenOrder[]>([]);
  const ordersCursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const ordersIndexFallbackRef = useRef<boolean>(false);

  const staffUsersRef = useRef<UserProfile[]>([]);
  const liveUsersPageRef = useRef<UserProfile[]>([]);
  const olderUsersPageRef = useRef<UserProfile[]>([]);
  const customersCursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);

  const isFirebaseConnectedUserRef = useRef<boolean>(false);
  isFirebaseConnectedUserRef.current = isLiveFirebaseSyncActive;

  const logFirestoreFailure = (err: unknown, op: OperationType, path: string | null) => {
    try {
      handleFirestoreError(err, op, path);
    } catch {
      // handleFirestoreError already logs structured FirestoreErrorInfo JSON
    }
  };

  const [menu, setMenu] = useState<MenuItem[]>(() => {
    const legacySet = new Set<string>(LEGACY_SEED_MENU_IDS);
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.MENU);
      if (saved) {
        const parsed = JSON.parse(saved) as MenuItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const hasGdPalate = parsed.some((m) => m.id.startsWith('gd_'));
          const cleaned = hasGdPalate ? parsed.filter((m) => !legacySet.has(m.id)) : parsed;
          if (hasGdPalate && cleaned.length > 0) {
            return cleaned;
          }
        }
      }
    } catch {
      // ignore
    }
    return SEED_SOUTH_INDIAN_MENU;
  });
  const [menuLoading, setMenuLoading] = useState<boolean>(false);

  const [settings, setSettings] = useState<CanteenSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return INITIAL_CANTEEN_SETTINGS;
  });

  const [merchantPayout, setMerchantPayout] = useState<MerchantPayoutAccount | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.MERCHANT_PAYOUT);
      if (saved) return JSON.parse(saved) as MerchantPayoutAccount;
    } catch {
      // ignore
    }
    return null;
  });

  const [firebaseEmailVerified, setFirebaseEmailVerified] = useState<boolean | null>(null);

  const [slotBookings, setSlotBookings] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SLOTS);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return sample.initialSlots;
  });

  const [orders, setOrders] = useState<CanteenOrder[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.ORDERS);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return sample.initialOrders;
  });

  // Saptien Wallet state (Firestore-backed in Live mode; localStorage in Demo mode)
  const [wallet, setWallet] = useState<WalletAccount | null>(null);
  const [walletTxns, setWalletTxns] = useState<WalletTxn[]>([]);
  const [walletLoading, setWalletLoading] = useState<boolean>(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const [demoWallets, setDemoWallets] = useState<Record<string, WalletAccount>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.WALLETS);
      if (saved) return JSON.parse(saved) as Record<string, WalletAccount>;
    } catch {
      // ignore
    }
    return {};
  });

  const [demoWalletTxns, setDemoWalletTxns] = useState<WalletTxn[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.WALLET_TXNS);
      if (saved) return JSON.parse(saved) as WalletTxn[];
    } catch {
      // ignore
    }
    return [];
  });

  const [cart, setCart] = useState<Record<string, number>>({});
  const [readyBannerOrder, setReadyBannerOrder] = useState<CanteenOrder | null>(null);
  const previousStatusMapRef = useRef<Record<string, OrderStatus>>({});

  // SaptienPay Checkout Modal promise bridge
  const [pendingGatewaySession, setPendingGatewaySession] = useState<SaptienPaySessionPublic | null>(
    null
  );
  const gatewayCheckoutResolverRef = useRef<{
    resolve: (session: SaptienPaySessionPublic) => void;
    reject: (err: Error) => void;
  } | null>(null);

  const clearActiveGatewayDraft = () => {
    try {
      sessionStorage.removeItem(STORAGE_KEYS.ACTIVE_GATEWAY_DRAFT);
    } catch {
      // ignore storage errors
    }
  };

  const readActiveGatewayDraft = (): (Omit<PendingPaidOrderSync, 'paymentId' | 'attempts'> & {
    sessionId: string;
  }) | null => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEYS.ACTIVE_GATEWAY_DRAFT);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<
        Omit<PendingPaidOrderSync, 'paymentId' | 'attempts'> & { sessionId: string }
      >;
      if (!parsed || !parsed.sessionId || !parsed.orderId || !parsed.userId) return null;
      if (Date.now() - Number(parsed.createdAtMs || 0) > 15 * 60 * 1000) {
        clearActiveGatewayDraft();
        return null;
      }
      return parsed as Omit<PendingPaidOrderSync, 'paymentId' | 'attempts'> & { sessionId: string };
    } catch {
      return null;
    }
  };

  const promoteRestoredPaidSession = async (paidSession: SaptienPaySessionPublic) => {
    const draft = readActiveGatewayDraft();
    clearActiveGatewayDraft();
    if (!draft || draft.orderId !== paidSession.orderId || !paidSession.paymentId) return;
    const isLive = paidSession.isTestMode === false;
    const recoveryRecord: PendingPaidOrderSync = {
      orderId: draft.orderId,
      userId: draft.userId,
      userEmail: draft.userEmail,
      userName: draft.userName,
      studentStaffId: draft.studentStaffId,
      orderType: draft.orderType,
      tableNumber: draft.tableNumber,
      slotId: draft.slotId,
      slotTime: draft.slotTime,
      dateStr: draft.dateStr,
      items: draft.items,
      subtotal: draft.subtotal,
      discount: draft.discount,
      totalAmount: paidSession.amount,
      maxPrepTimeMinutes: draft.maxPrepTimeMinutes,
      paymentMode: 'saptienpay',
      paymentId: paidSession.paymentId,
      sessionId: paidSession.sessionId,
      ...(paidSession.upiUtr ? { upiUtr: paidSession.upiUtr } : {}),
      ...(paidSession.instrumentLabel ? { paymentChannelLabel: paidSession.instrumentLabel } : {}),
      ...(paidSession.merchantUpiId ? { merchantUpiId: paidSession.merchantUpiId } : {}),
      paymentVerificationStatus: isLive || Boolean(paidSession.upiUtr) ? 'pending_utr' : 'sandbox',
      createdAtMs: draft.createdAtMs || Date.now(),
      attempts: 0,
    };
    setPendingPaidOrders((prev) => [
      recoveryRecord,
      ...prev.filter((r) => r.orderId !== recoveryRecord.orderId),
    ]);
    await authorizedFetch('/api/orders/pending-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(recoveryRecord),
    }).catch(() => null);
    setCart({});
    // Commit into shared Firestore immediately so Kitchen receives it after tab reload.
    void retryPendingPaidOrderRef.current?.(recoveryRecord.orderId, recoveryRecord).catch(() => null);
  };

  const retryPendingPaidOrderRef = useRef<
    ((orderId: string, overrideRecord?: PendingPaidOrderSync) => Promise<CanteenOrder | null>) | null
  >(null);

  const completePendingGatewaySession = (paidSession: SaptienPaySessionPublic) => {
    setPendingGatewaySession(null);
    const resolver = gatewayCheckoutResolverRef.current;
    gatewayCheckoutResolverRef.current = null;
    if (resolver) {
      clearActiveGatewayDraft();
      resolver.resolve(paidSession);
      return;
    }
    // Tab reloaded while user was in GPay/PhonePe — commit using saved session draft.
    void promoteRestoredPaidSession(paidSession);
  };

  const cancelPendingGatewaySession = () => {
    setPendingGatewaySession(null);
    clearActiveGatewayDraft();
    const resolver = gatewayCheckoutResolverRef.current;
    gatewayCheckoutResolverRef.current = null;
    resolver?.reject(
      new Error('Payment cancelled — you have not been charged and no order was placed.')
    );
  };
  const notifiedReadyOrderIdsRef = useRef<Set<string>>(new Set());
  const promptedFeedbackOrderIdsRef = useRef<Set<string>>(new Set());
  const [clockTick, setClockTick] = useState<number>(Date.now());
  const [pendingPaidOrders, setPendingPaidOrders] = useState<PendingPaidOrderSync[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.PENDING_PAID_ORDERS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [retryingPaidOrderId, setRetryingPaidOrderId] = useState<string | null>(null);
  const lastClockMinuteRef = useRef<number>(Math.floor(Date.now() / 60_000));

  // Latest orders snapshot for long-lived timers (no-show expiry) without stale closures.
  const ordersRef = useRef<CanteenOrder[]>(orders);
  ordersRef.current = orders;

  // Browser Push Notification state
  const [pushPermission, setPushPermission] = useState<BrowserPushPermissionState>(() =>
    getBrowserPushPermission()
  );
  const [pushAlertsEnabled, setPushAlertsEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.PUSH_ENABLED);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore
    }
    return true;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.PUSH_ENABLED, String(pushAlertsEnabled));
    } catch {
      // ignore
    }
  }, [pushAlertsEnabled]);

  const enableBrowserPushNotifications = async (): Promise<BrowserPushPermissionState> => {
    const nextPerm = await requestBrowserPushPermission();
    setPushPermission(nextPerm);
    if (nextPerm === 'granted') {
      setPushAlertsEnabled(true);
    }
    return nextPerm;
  };

  const togglePushAlertsEnabled = (enabled: boolean) => {
    setPushAlertsEnabled(enabled);
    if (enabled && getBrowserPushPermission() === 'default') {
      void enableBrowserPushNotifications();
    }
  };

  // Debounced persistence of demo-only local state. When signed into Firebase,
  // never write shared PII to localStorage so campus shared terminals stay clean.
  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.USERS_LIST, JSON.stringify(registeredUsers));
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [registeredUsers, isFirebaseConnectedUser]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(menu));
      } catch {
        // ignore
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [menu]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
      } catch {
        // ignore
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [settings]);

  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.SLOTS, JSON.stringify(slotBookings));
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [slotBookings, isFirebaseConnectedUser]);

  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [orders, isFirebaseConnectedUser]);

  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.WALLETS, JSON.stringify(demoWallets));
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [demoWallets, isFirebaseConnectedUser]);

  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.WALLET_TXNS, JSON.stringify(demoWalletTxns));
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [demoWalletTxns, isFirebaseConnectedUser]);

  useEffect(() => {
    try {
      if (pendingPaidOrders.length === 0) {
        localStorage.removeItem(STORAGE_KEYS.PENDING_PAID_ORDERS);
      } else {
        localStorage.setItem(STORAGE_KEYS.PENDING_PAID_ORDERS, JSON.stringify(pendingPaidOrders));
      }
    } catch {
      // ignore
    }
  }, [pendingPaidOrders]);

  // Keep active demo / prototype user's wallet view synchronized when not connected to live Firebase
  useEffect(() => {
    if (isLiveFirebaseSyncActive) return;
    if (!currentUser) {
      setWallet(null);
      setWalletTxns([]);
      setWalletLoading(false);
      setWalletError(null);
      return;
    }
    setWallet(
      demoWallets[currentUser.uid] || {
        uid: currentUser.uid,
        balance: 0,
        currency: 'INR',
        updatedAtMs: Date.now(),
      }
    );
    setWalletTxns(
      demoWalletTxns
        .filter((t) => t.uid === currentUser.uid)
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
    );
    setWalletLoading(false);
    setWalletError(null);
  }, [isLiveFirebaseSyncActive, currentUser?.uid, demoWallets, demoWalletTxns]);

  const firestoreMenuIdsRef = useRef<Set<string>>(new Set());
  const menuSeededRef = useRef<boolean>(false);
  const activeFirestoreUnsubsRef = useRef<Array<() => void>>([]);
  const activeListenersUidRef = useRef<string | null>(null);
  const authChangeSeqRef = useRef<number>(0);
  const googleSignInInFlightRef = useRef<boolean>(false);

  const teardownFirestoreListeners = () => {
    const unsubs = activeFirestoreUnsubsRef.current;
    activeFirestoreUnsubsRef.current = [];
    activeListenersUidRef.current = null;
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // ignore unsubscribe errors during auth transitions
      }
    }
  };

  const resetUserScopedSessionState = () => {
    liveOrdersPageRef.current = [];
    olderOrdersPageRef.current = [];
    ordersCursorRef.current = null;
    ordersIndexFallbackRef.current = false;
    staffUsersRef.current = [];
    liveUsersPageRef.current = [];
    olderUsersPageRef.current = [];
    customersCursorRef.current = null;
    menuSeededRef.current = false;
    setHasMoreOrders(false);
    setHasMoreCustomers(false);
    setOrders([]);
    setWallet(null);
    setWalletTxns([]);
    setWalletLoading(false);
    setWalletError(null);
    setMerchantPayout(null);
    setPresenceRecords([]);
    setSyncError(null);
    setReadyBannerOrder(null);
    setPendingGatewaySession(null);
    const danglingResolver = gatewayCheckoutResolverRef.current;
    gatewayCheckoutResolverRef.current = null;
    danglingResolver?.reject(
      new Error('Payment session closed because your account changed.')
    );
    previousStatusMapRef.current = {};
    notifiedReadyOrderIdsRef.current.clear();
  };

  const buildFirestoreMenuDoc = (item: MenuItem): Record<string, unknown> => {
    const defaultSeed = SEED_SOUTH_INDIAN_MENU.find((m) => m.id === item.id);
    const rawCount =
      typeof item.inventoryCount === 'number' && Number.isFinite(item.inventoryCount)
        ? item.inventoryCount
        : typeof defaultSeed?.inventoryCount === 'number'
          ? defaultSeed.inventoryCount
          : item.available
            ? 20
            : 0;
    const inventoryCount = Math.min(999, Math.max(0, Math.floor(rawCount)));
    const available = Boolean(item.available) && inventoryCount > 0;
    const docPayload: Record<string, unknown> = {
      name: (item.name || defaultSeed?.name || 'Campus Dish').trim().slice(0, 120) || 'Campus Dish',
      price: Math.min(5000, Math.max(1, Math.round(Number(item.price) || 20))),
      category: item.category || defaultSeed?.category || 'Breakfast',
      photo: sanitizeDishPhotoUrl(
        item.photo || '',
        defaultSeed?.photo || SEED_SOUTH_INDIAN_MENU[0].photo
      ).slice(0, 15000),
      isVeg: Boolean(item.isVeg),
      description: (
        item.description ||
        defaultSeed?.description ||
        'Freshly prepared in the campus canteen.'
      )
        .trim()
        .slice(0, 400),
      prepTimeMinutes: Math.min(120, Math.max(1, Math.round(Number(item.prepTimeMinutes) || 8))),
      available,
      inventoryCount,
      updatedAt: Date.now(),
    };
    if (item.dietaryBadge && ['Vegan', 'High Protein', 'Spicy'].includes(item.dietaryBadge)) {
      docPayload.dietaryBadge = item.dietaryBadge;
    }
    return docPayload;
  };

  // Loads (or lazily creates) the users/{uid} profile document for a signed-in
  // Firebase account. Elevated roles (admin/kitchen) are resolved strictly from
  // the server-verified token via GET /api/auth/me or Firestore users/{uid}.role
  // so no real admin Gmail is ever shipped inside the client bundle.
  const loadOrCreateFirebaseProfile = async (fbUser: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
  }): Promise<UserProfile> => {
    const cleanEmail = (fbUser.email || '').toLowerCase().trim();
    let serverVerifiedRole: UserRole | null = null;
    try {
      const meRes = await authorizedFetch('/api/auth/me', { method: 'GET' });
      if (meRes.ok) {
        const meData = (await meRes.json().catch(() => ({}))) as { role?: unknown };
        if (meData.role === 'admin' || meData.role === 'kitchen' || meData.role === 'customer') {
          serverVerifiedRole = meData.role;
        }
      }
    } catch {
      // Fail safe: rely on Firestore role or default to 'customer'.
    }

    const fallbackProfile = (): UserProfile => ({
      uid: fbUser.uid,
      email: cleanEmail || 'guest@example.com',
      fullName: (fbUser.displayName || 'Guest').trim() || 'Guest',
      studentStaffId:
        serverVerifiedRole === 'admin'
          ? 'SAP-ADM-001'
          : serverVerifiedRole === 'kitchen'
            ? 'SAP-KIT-101'
            : 'VISITOR',
      role: serverVerifiedRole || 'customer',
    });

    try {
      const userDocRef = doc(db, 'users', fbUser.uid);
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        const raw = snap.data() as Partial<UserProfile>;
        const rawEmail = (raw.email || cleanEmail || 'guest@example.com').toLowerCase().trim();
        const effectiveRole: UserRole =
          serverVerifiedRole === 'admin' || raw.role === 'admin'
            ? 'admin'
            : serverVerifiedRole === 'kitchen' || raw.role === 'kitchen'
              ? 'kitchen'
              : 'customer';
        const normalized: UserProfile = {
          uid: fbUser.uid,
          email: rawEmail,
          fullName: (raw.fullName || fbUser.displayName || 'Guest').trim() || 'Guest',
          studentStaffId:
            (
              raw.studentStaffId ||
              (effectiveRole === 'admin'
                ? 'SAP-ADM-001'
                : effectiveRole === 'kitchen'
                  ? 'SAP-KIT-101'
                  : 'VISITOR')
            ).trim() || 'VISITOR',
          role: effectiveRole,
          ...(raw.gender === 'male' || raw.gender === 'female' || raw.gender === 'unspecified'
            ? { gender: raw.gender }
            : {}),
        };
        if (
          auth.currentUser?.uid === fbUser.uid &&
          (raw.role !== normalized.role || !raw.uid || !raw.email || !raw.fullName)
        ) {
          void setDoc(userDocRef, normalized).catch(() => {});
        }
        return normalized;
      }
      const newProfile = fallbackProfile();
      if (auth.currentUser?.uid === fbUser.uid) {
        await setDoc(userDocRef, newProfile);
      }
      return newProfile;
    } catch (err) {
      console.error('Could not load user profile from Firestore:', err);
      return fallbackProfile();
    }
  };

  // Listen to real Firebase Auth state — the ONLY source of sessions.
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      const seq = ++authChangeSeqRef.current;
      const previousUid = activeListenersUidRef.current || firebaseProfileRef.current?.uid || null;

      if (!fbUser) {
        teardownFirestoreListeners();
        setIsFirebaseConnectedUser(false);
        setFirebaseProfile(null);
        setFirebaseEmailVerified(null);
        resetUserScopedSessionState();
        setOrdersLoading(false);
        return;
      }

      // Immediately detach listeners and clear user-scoped data if switching accounts
      // so the previous user's listeners never re-run under the new auth token.
      if (previousUid && previousUid !== fbUser.uid) {
        teardownFirestoreListeners();
        setIsFirebaseConnectedUser(false);
        setFirebaseProfile(null);
        resetUserScopedSessionState();
      }

      setFirebaseEmailVerified(Boolean(fbUser.emailVerified));
      const profile = await loadOrCreateFirebaseProfile(fbUser);
      if (seq !== authChangeSeqRef.current || auth.currentUser?.uid !== fbUser.uid) {
        return;
      }
      setFirebaseProfile(profile);
      setPortalUsers({ order: null, kitchen: null, admin: null, gateway: null });
      setIsFirebaseConnectedUser(true);
    });
    return () => {
      teardownFirestoreListeners();
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Attach real Firestore onSnapshot listeners when authenticated with Firebase.
  // Every connected device mirrors the SAME shared collections, which is what
  // makes an order placed on one phone appear instantly on the kitchen website.
  const describeSyncError = (error: unknown): string => {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: string }).code || '')
        : '';
    if (code === 'permission-denied') {
      return 'Live sync blocked — your account does not have access to the shared canteen data. Reload the page or sign in again.';
    }
    if (code === 'unavailable') {
      return 'Live sync interrupted — check your internet connection. Orders may be delayed.';
    }
    return 'Live sync encountered an error — some data may be stale. Reload the page to retry.';
  };

  useEffect(() => {
    if (
      !isLiveFirebaseSyncActive ||
      !auth.currentUser ||
      !firebaseProfile?.uid ||
      auth.currentUser.uid !== firebaseProfile.uid
    ) {
      return;
    }
    teardownFirestoreListeners();

    const uid = firebaseProfile.uid;
    let cancelled = false;
    const isStale = () => cancelled || !auth.currentUser || auth.currentUser.uid !== uid;
    activeListenersUidRef.current = uid;

    const registerUnsub = (fn: () => void) => {
      activeFirestoreUnsubsRef.current.push(fn);
      return fn;
    };

    const legacyIdSet = new Set<string>(LEGACY_SEED_MENU_IDS);
    const categoryOrder = new Map<string, number>(
      MENU_CATEGORIES.map((cat, index) => [cat, index])
    );
    const seedOrder = new Map<string, number>(
      SEED_SOUTH_INDIAN_MENU.map((seed, index) => [seed.id, index])
    );
    const sortMenuItems = (list: MenuItem[]): MenuItem[] =>
      [...list].sort((a, b) => {
        const catDiff = (categoryOrder.get(a.category) ?? 99) - (categoryOrder.get(b.category) ?? 99);
        if (catDiff !== 0) return catDiff;
        const seedDiff = (seedOrder.get(a.id) ?? 9999) - (seedOrder.get(b.id) ?? 9999);
        if (seedDiff !== 0) return seedDiff;
        return a.name.localeCompare(b.name);
      });

    registerUnsub(
      onSnapshot(
        query(collection(db, 'menu'), limit(250)),
        (snap) => {
          if (isStale()) return;
          const items: MenuItem[] = [];
          const docIds = new Set<string>();
          snap.forEach((docSnap) => {
            docIds.add(docSnap.id);
            items.push({ id: docSnap.id, ...(docSnap.data() as Omit<MenuItem, 'id'>) });
          });
          firestoreMenuIdsRef.current = docIds;

          // Only admins can create/delete menu documents under firestore.rules.
          // Auto-sync the official GD Palate menu once when an Admin signs in and gd_* docs are absent.
          const isAdminForSeed = firebaseProfile?.role === 'admin';
          const hasGdDocs = items.some((i) => i.id.startsWith('gd_'));
          const missingSeeds = SEED_SOUTH_INDIAN_MENU.filter((s) => !docIds.has(s.id));
          const obsoleteLegacyIds = items
            .map((i) => i.id)
            .filter((id) => legacyIdSet.has(id));
          if (
            !hasGdDocs &&
            missingSeeds.length > 0 &&
            !menuSeededRef.current &&
            !isStale() &&
            isAdminForSeed
          ) {
            menuSeededRef.current = true;
            void (async () => {
              for (const chunk of chunkArray(missingSeeds, 40)) {
                if (isStale()) return;
                const batch = writeBatch(db);
                for (const seedItem of chunk) {
                  batch.set(doc(db, 'menu', seedItem.id), buildFirestoreMenuDoc(seedItem));
                }
                await batch.commit().catch((err) => {
                  if (!isStale()) logFirestoreFailure(err, OperationType.WRITE, 'menu');
                });
              }
              if (obsoleteLegacyIds.length > 0) {
                for (const idChunk of chunkArray(obsoleteLegacyIds, 40)) {
                  if (isStale()) return;
                  const delBatch = writeBatch(db);
                  for (const oldId of idChunk) {
                    delBatch.delete(doc(db, 'menu', oldId));
                  }
                  await delBatch.commit().catch((err) => {
                    if (!isStale()) logFirestoreFailure(err, OperationType.DELETE, 'menu');
                  });
                }
              }
            })();
          }

          const mergedMenu =
            items.length > 0
              ? sortMenuItems(hasGdDocs ? items.filter((i) => !legacyIdSet.has(i.id)) : items)
              : SEED_SOUTH_INDIAN_MENU;
          setMenu(mergedMenu);
          setSyncError(null);
        },
        (error) => {
          if (isStale()) return;
          logFirestoreFailure(error, OperationType.LIST, 'menu');
          setSyncError(describeSyncError(error));
        }
      )
    );

    registerUnsub(
      onSnapshot(
        doc(db, 'settings', 'global'),
        (docSnap) => {
          if (isStale()) return;
          if (docSnap.exists()) {
            setSettings(docSnap.data() as CanteenSettings);
          }
          setSyncError(null);
        },
        (error) => {
          if (isStale()) return;
          logFirestoreFailure(error, OperationType.GET, 'settings/global');
          setSyncError(describeSyncError(error));
        }
      )
    );

    const todayStr = getTodayDateStr();
    registerUnsub(
      onSnapshot(
        query(collection(db, 'slots'), where('dateStr', '==', todayStr), limit(100)),
        (snap) => {
          if (isStale()) return;
          // Replace (not merge): slot counts must come ONLY from today's shared
          // Firestore docs — stale localStorage ghosts would fake capacity.
          const nextMap: Record<string, number> = {};
          snap.forEach((d) => {
            const data = d.data();
            nextMap[d.id] = Number(data.bookedCount || 0);
          });
          setSlotBookings(nextMap);
          setSyncError(null);
        },
        (error) => {
          if (isStale()) return;
          logFirestoreFailure(error, OperationType.LIST, 'slots');
          setSyncError(describeSyncError(error));
        }
      )
    );

    const isFirebaseAdmin = firebaseProfile.role === 'admin';
    const isFirebaseStaff = isFirebaseAdmin || firebaseProfile.role === 'kitchen';
    const orderPageSize = isFirebaseStaff ? STAFF_ORDER_PAGE_SIZE : ORDER_PAGE_SIZE;

    liveOrdersPageRef.current = [];
    olderOrdersPageRef.current = [];
    ordersCursorRef.current = null;
    ordersIndexFallbackRef.current = false;
    setHasMoreOrders(false);
    setOrdersLoading(true);

    let activeOrdersUnsub: (() => void) | null = null;
    registerUnsub(() => {
      activeOrdersUnsub?.();
      activeOrdersUnsub = null;
    });
    const subscribeOrders = (useFallbackWithoutOrderBy: boolean) => {
      if (isStale()) return;
      activeOrdersUnsub?.();
      const ordersQuery = isFirebaseStaff
        ? query(collection(db, 'orders'), orderBy('createdAtMs', 'desc'), limit(orderPageSize))
        : useFallbackWithoutOrderBy
          ? query(collection(db, 'orders'), where('userId', '==', uid), limit(orderPageSize))
          : query(
              collection(db, 'orders'),
              where('userId', '==', uid),
              orderBy('createdAtMs', 'desc'),
              limit(orderPageSize)
            );

      activeOrdersUnsub = onSnapshot(
        ordersQuery,
        (snap) => {
          if (isStale()) return;
          setOrdersLoading(false);
          const list: CanteenOrder[] = [];
          snap.forEach((d) => {
            list.push({ id: d.id, ...(d.data() as Omit<CanteenOrder, 'id'>) });
          });
          if (useFallbackWithoutOrderBy) {
            list.sort((a, b) => b.createdAtMs - a.createdAtMs);
          }
          liveOrdersPageRef.current = list;
          // Only reset cursor from page 1 if no older pages are currently loaded
          if (olderOrdersPageRef.current.length === 0) {
            ordersCursorRef.current =
              snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
            setHasMoreOrders(snap.docs.length >= orderPageSize);
          }
          setOrders(mergePaginatedRecords(list, olderOrdersPageRef.current));
          setSyncError(null);
        },
        (error) => {
          if (isStale()) return;
          const code = (error as { code?: string })?.code || '';
          if (!useFallbackWithoutOrderBy && !isFirebaseStaff && code === 'failed-precondition') {
            ordersIndexFallbackRef.current = true;
            subscribeOrders(true);
            return;
          }
          logFirestoreFailure(error, OperationType.LIST, 'orders');
          setOrdersLoading(false);
          setSyncError(describeSyncError(error));
        }
      );
    };
    subscribeOrders(false);

    // Live profile listener: picks up role promotions/demotions made by the
    // admin WITHOUT requiring the user to reload or sign in again.
    registerUnsub(
      onSnapshot(
        doc(db, 'users', uid),
        (docSnap) => {
          if (isStale()) return;
          if (docSnap.exists()) {
            const data = docSnap.data() as Partial<UserProfile>;
            setFirebaseProfile((prev) => {
              if (!prev || prev.uid !== docSnap.id) return prev;
              return {
                ...prev,
                ...data,
                uid: docSnap.id,
                email: (data.email || prev.email || 'guest@example.com').toLowerCase().trim(),
                fullName: (data.fullName || prev.fullName || 'Campus Student').trim() || 'Campus Student',
                studentStaffId:
                  (data.studentStaffId || prev.studentStaffId || 'VISITOR').trim() || 'VISITOR',
                role: prev.role === 'admin' ? 'admin' : data.role || prev.role,
              };
            });
          }
        },
        (error) => {
          if (isStale()) return;
          logFirestoreFailure(error, OperationType.GET, `users/${uid}`);
        }
      )
    );

    // Admins load the staff roster, paginated directory page 1, and Admin-only bank payout registration.
    if (isFirebaseAdmin) {
      staffUsersRef.current = [];
      liveUsersPageRef.current = [];
      olderUsersPageRef.current = [];
      customersCursorRef.current = null;
      setHasMoreCustomers(false);

      registerUnsub(
        onSnapshot(
          query(collection(db, 'users'), where('role', 'in', ['kitchen', 'admin']), limit(50)),
          (snap) => {
            if (isStale()) return;
            const list: UserProfile[] = [];
            snap.forEach((d) => {
              list.push({ ...(d.data() as Omit<UserProfile, 'uid'>), uid: d.id });
            });
            staffUsersRef.current = list;
            setRegisteredUsers(
              mergePaginatedUsers(list, liveUsersPageRef.current, olderUsersPageRef.current)
            );
          },
          (error) => {
            if (isStale()) return;
            logFirestoreFailure(error, OperationType.LIST, 'users(staff)');
          }
        )
      );

      registerUnsub(
        onSnapshot(
          query(collection(db, 'users'), orderBy('email', 'asc'), limit(CUSTOMERS_PAGE_SIZE)),
          (snap) => {
            if (isStale()) return;
            const list: UserProfile[] = [];
            snap.forEach((d) => {
              list.push({ ...(d.data() as Omit<UserProfile, 'uid'>), uid: d.id });
            });
            liveUsersPageRef.current = list;
            if (olderUsersPageRef.current.length === 0) {
              customersCursorRef.current =
                snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
              setHasMoreCustomers(snap.docs.length >= CUSTOMERS_PAGE_SIZE);
            }
            setRegisteredUsers(
              mergePaginatedUsers(staffUsersRef.current, list, olderUsersPageRef.current)
            );
          },
          (error) => {
            if (isStale()) return;
            logFirestoreFailure(error, OperationType.LIST, 'users');
          }
        )
      );

      registerUnsub(
        onSnapshot(
          doc(db, 'merchant_payout', 'primary'),
          (snap) => {
            if (isStale()) return;
            if (snap.exists()) {
              setMerchantPayout(snap.data() as MerchantPayoutAccount);
            } else {
              setMerchantPayout(null);
            }
          },
          (error) => {
            if (isStale()) return;
            logFirestoreFailure(error, OperationType.GET, 'merchant_payout/primary');
          }
        )
      );
    }

    // Saptien Wallet listeners (owner balance + bounded history)
    setWalletLoading(true);
    setWalletError(null);
    registerUnsub(
      onSnapshot(
        doc(db, 'wallets', uid),
        (snap) => {
          if (isStale()) return;
          if (snap.exists()) {
            const data = snap.data() as WalletAccount;
            setWallet({
              uid: snap.id,
              balance: Math.max(0, Math.round(Number(data.balance || 0))),
              currency: 'INR',
              updatedAtMs: Number(data.updatedAtMs || Date.now()),
              ...(data.lastTxnId ? { lastTxnId: String(data.lastTxnId) } : {}),
            });
          } else {
            setWallet({ uid, balance: 0, currency: 'INR', updatedAtMs: Date.now() });
          }
          setWalletLoading(false);
          setWalletError(null);
        },
        (error) => {
          if (isStale()) return;
          logFirestoreFailure(error, OperationType.GET, `wallets/${uid}`);
          setWalletLoading(false);
          setWalletError('Could not load your Saptien Wallet balance right now.');
        }
      )
    );

    registerUnsub(
      onSnapshot(
        query(collection(db, 'wallet_txns'), where('uid', '==', uid), limit(50)),
        (snap) => {
          if (isStale()) return;
          const list: WalletTxn[] = [];
          snap.forEach((d) => {
            list.push({ ...(d.data() as WalletTxn), id: d.id });
          });
          list.sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
          setWalletTxns(list);
        },
        (error) => {
          if (isStale()) return;
          logFirestoreFailure(error, OperationType.LIST, 'wallet_txns');
        }
      )
    );

    return () => {
      cancelled = true;
      teardownFirestoreListeners();
    };
  }, [isLiveFirebaseSyncActive, firebaseProfile?.uid, firebaseProfile?.role]);

  // ---------------------------------------------------------------------
  // Live presence — "students online now"
  // Each open tab writes a heartbeat doc (own uid + stable per-tab id) every
  // PRESENCE_HEARTBEAT_MS. Students subscribe only to fresh customer presence
  // rows so staff sessions are never exposed to non-staff clients.
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (
      !isLiveFirebaseSyncActive ||
      !firebaseProfile?.uid ||
      !auth.currentUser ||
      auth.currentUser.uid !== firebaseProfile.uid
    ) {
      setPresenceRecords([]);
      return;
    }
    const uid = firebaseProfile.uid;
    const role = firebaseProfile.role;
    let cancelled = false;
    const isStale = () => cancelled || !auth.currentUser || auth.currentUser.uid !== uid;

    // Stable per-tab identity (survives reloads, two tabs = two viewers).
    let tabId = '';
    try {
      tabId = sessionStorage.getItem(STORAGE_KEYS.PRESENCE_TAB) || '';
      if (!tabId) {
        tabId =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
            : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        sessionStorage.setItem(STORAGE_KEYS.PRESENCE_TAB, tabId);
      }
    } catch {
      tabId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    }

    const presenceRef = doc(db, 'presence', buildPresenceId(uid, tabId));
    const portal = activePortalRef.current;

    const beat = () => {
      if (isStale()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return; // a backgrounded tab is not ordering right now
      }
      void setDoc(
        presenceRef,
        { userId: uid, portal, role, lastSeenMs: Date.now() },
        { merge: true }
      ).catch((err) => {
        if (!isStale()) {
          console.warn('Presence heartbeat failed (counter disabled for this tab):', err);
        }
      });
    };

    beat();
    const heartbeat = window.setInterval(beat, PRESENCE_HEARTBEAT_MS);

    // Come back to the tab → re-announce immediately, don't wait for the tick.
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') beat();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const isStaffViewer = role === 'kitchen' || role === 'admin';
    const staleWindowStart = Date.now() - PRESENCE_STALE_MS * 2;
    let activePresenceUnsub: (() => void) | null = null;

    const subscribePresence = (useFallbackWithoutRange: boolean) => {
      if (isStale()) return;
      activePresenceUnsub?.();
      const presenceQuery = isStaffViewer
        ? query(collection(db, 'presence'), where('lastSeenMs', '>=', staleWindowStart), limit(100))
        : useFallbackWithoutRange
          ? query(collection(db, 'presence'), where('role', '==', 'customer'), limit(100))
          : query(
              collection(db, 'presence'),
              where('role', '==', 'customer'),
              where('lastSeenMs', '>=', staleWindowStart),
              limit(100)
            );

      activePresenceUnsub = onSnapshot(
        presenceQuery,
        (snap) => {
          if (isStale()) return;
          const list: PresenceRecord[] = [];
          snap.forEach((d) => {
            const data = d.data() as Omit<PresenceRecord, 'id'>;
            list.push({
              id: d.id,
              portal: String(data.portal || ''),
              role: (data.role || 'customer') as PresenceRecord['role'],
              lastSeenMs: Number(data.lastSeenMs || 0),
            });
          });
          setPresenceRecords(list);
          setPresenceTick(Date.now());
        },
        (error) => {
          if (isStale()) return;
          const code = (error as { code?: string })?.code || '';
          if (!useFallbackWithoutRange && !isStaffViewer && code === 'failed-precondition') {
            subscribePresence(true);
            return;
          }
          // Presence is a nicety — never turn it into a sync error banner.
          console.warn('Presence listener error:', error);
        }
      );
    };
    subscribePresence(false);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      activePresenceUnsub?.();
      // Announce the tab closed only if the same user is still authenticated.
      if (auth.currentUser?.uid === uid) {
        void deleteDoc(presenceRef).catch(() => {});
      }
    };
  }, [isLiveFirebaseSyncActive, firebaseProfile?.uid, firebaseProfile?.role, activePortal]);

  // Age stale heartbeats out of the count even when nothing is written.
  useEffect(() => {
    const timer = window.setInterval(() => setPresenceTick(Date.now()), PRESENCE_HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  }, []);

  const presenceSummary = useMemo(
    () => countStudentsOnline(presenceRecords, presenceTick),
    [presenceRecords, presenceTick]
  );

  // Remove sold-out items and cap quantities to live stock as the menu changes
  useEffect(() => {
    setCart((prev) => {
      const { nextCart, changed } = clampCartToMenuInventory(prev, menu);
      if (changed) return nextCart;
      return prev;
    });
  }, [menu]);

  useEffect(() => {
    setCart((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const itemId of Object.keys(next)) {
        const item = menu.find((m) => m.id === itemId);
        if (!item || !item.available) {
          delete next[itemId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [menu]);

  // Detect transition from 'preparing' (or 'placed') to 'ready' -> dispatch Browser Push Notification, play bell sound, vibrate, and show Ready banner!
  useEffect(() => {
    const prevMap = previousStatusMapRef.current;
    const studentProfile = portalUsers.order || currentUser;

    for (const order of orders) {
      const prevStatus = prevMap[order.id];
      const isStudentOrder =
        !studentProfile ||
        order.userId === studentProfile.uid ||
        order.userEmail === studentProfile.email ||
        order.userId === currentUser?.uid;

      if (
        isStudentOrder &&
        shouldTriggerOrderReadyPushNotification(prevStatus, order.status) &&
        !notifiedReadyOrderIdsRef.current.has(order.id)
      ) {
        notifiedReadyOrderIdsRef.current.add(order.id);
        setReadyBannerOrder(order);
        if (pushAlertsEnabled) {
          void sendOrderReadyBrowserPushNotification(order);
        } else {
          triggerOrderReadyAlert();
        }
      }

      // Ask the student for a rating once their order becomes ready (only for
      // their own account, once per order).
      if (
        firebaseProfile &&
        order.userId === firebaseProfile.uid &&
        shouldPromptOrderFeedbackOnReady(prevStatus, order) &&
        !promptedFeedbackOrderIdsRef.current.has(order.id)
      ) {
        promptedFeedbackOrderIdsRef.current.add(order.id);
        setFeedbackPromptOrder(order);
      }
      prevMap[order.id] = order.status;
    }
  }, [orders, currentUser, firebaseProfile, portalUsers.order, pushAlertsEnabled]);

  // Periodic timer (every 15 seconds) for No-Show rule & live countdown refresh:
  // "2. No-show rule: an order left in 'ready' for 20 minutes becomes 'no_show' automatically (no refund). Make the minutes configurable by admin."
  useEffect(() => {
    const interval = setInterval(() => {
      const nowMs = Date.now();
      // Only update clockTick once per minute to avoid unnecessary full-app re-renders
      // every 15 seconds on low-RAM Android phones while still checking no-show expiry promptly.
      const currentMinute = Math.floor(nowMs / 60_000);
      if (currentMinute !== lastClockMinuteRef.current) {
        lastClockMinuteRef.current = currentMinute;
        setClockTick(nowMs);
      }
      const expired = ordersRef.current.filter((ord) =>
        isOrderExpiredNoShow(ord, settings.noShowMinutes, nowMs)
      );
      if (expired.length === 0) return;
      const expiredIds = new Set(expired.map((o) => o.id));
      const reason = `No-show after ${settings.noShowMinutes} mins in Ready state (no refund)`;
      setOrders((prevOrders) =>
        prevOrders.map((ord) =>
          expiredIds.has(ord.id)
            ? {
                ...ord,
                status: 'no_show' as OrderStatus,
                refundStatus: 'none' as const,
                refundReason: reason,
                updatedAtMs: nowMs,
              }
            : ord
        )
      );
      // Kitchen/Admin devices persist expired ready orders in one atomic batch.
      const role = firebaseProfileRef.current?.role;
      if (isFirebaseConnectedUserRef.current && (role === 'kitchen' || role === 'admin')) {
        void (async () => {
          for (const chunk of chunkArray(expired)) {
            const batch = writeBatch(db);
            for (const ord of chunk) {
              batch.update(doc(db, 'orders', ord.id), {
                status: 'no_show',
                refundStatus: 'none',
                refundReason: reason,
                updatedAtMs: nowMs,
              });
            }
            await batch.commit().catch((err) => {
              logFirestoreFailure(err, OperationType.UPDATE, 'orders');
            });
          }
        })();
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [settings.noShowMinutes]);

  // Anchor slot generation to session start so 15-second clock ticks never drop Slot 1 mid-order
  const slots = useMemo(
    () => generatePickupSlots(settings, slotBookings, new Date(sample.nowMs)),
    [settings, slotBookings, sample.nowMs]
  );

  const rushMeter = useMemo(() => calculateRushMeter(slots), [slots]);

  const orderRateLimit = useMemo(
    () => evaluateOrderRateLimit(orders, settings, clockTick),
    [orders, settings, clockTick]
  );

  const myOrders = useMemo(() => {
    if (!currentUser) return [];
    return orders
      .filter((o) => o.userId === currentUser.uid)
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [orders, currentUser]);

  const clearAuthError = () => setAuthError(null);

  const signupWithEmail = async (
    email: string,
    password: string,
    fullName: string,
    studentStaffId: string,
    gender?: UserGender
  ) => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim().slice(0, 120) || 'Guest';
    const cleanGender: UserGender = normalizeUserGender(gender);
    // Student / Staff ID is optional for parents, lecturers, and campus visitors.
    const cleanId = studentStaffId.trim().toUpperCase().slice(0, 64) || 'VISITOR';

    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    setAuthLoading(true);
    try {
      // Server-side email validation check (open to all valid emails by default).
      try {
        const domainRes = await authorizedFetch('/api/auth/validate-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail }),
        });
        if (!domainRes.ok && (domainRes.status === 400 || domainRes.status === 403)) {
          const domainErr = (await domainRes.json().catch(() => ({}))) as { error?: string };
          setAuthError(domainErr.error || 'Please enter a valid email address.');
          return;
        }
      } catch {
        // Offline / proxy unavailable: client check and Firestore rules still validate format.
      }

      // Real Firebase account + users/{uid} profile doc. Always create new profiles as
      // "customer" first so signup succeeds before email verification (Firestore rules
      // require email_verified == true before bootstrap admin privileges activate).
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      const profile: UserProfile = {
        uid: cred.user.uid,
        email: cleanEmail,
        fullName: cleanName,
        studentStaffId: cleanId,
        role: 'customer',
        gender: cleanGender,
      };
      await setDoc(doc(db, 'users', cred.user.uid), profile);
      // Verification email: needed for staff promotion and the owner bootstrap.
      await sendEmailVerification(cred.user).catch((err) => {
        console.warn('Verification email could not be sent:', err);
      });
      setPreviewPalette(null);
      setPaletteOverride(null);
      setFirebaseProfile(profile);
      setRegisteredUsers((prev) => [
        ...prev.filter((u) => u.email !== cleanEmail),
        profile,
      ]);
    } catch (err: unknown) {
      console.error('Signup failed:', err);
      const code = firebaseErrCode(err);
      setAuthError(code ? describeFirebaseAuthError(code) : 'Signup failed. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  };

  const firebaseErrCode = (err: unknown): string =>
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code || '') : '';

  // A real session exists but this account's role cannot open the requested
  // portal (e.g. a customer opening /kitchen). End the session so stale
  // credentials stop blocking the sign-in form, and explain what to do next.
  const denyPortalAccess = (profile: UserProfile): void => {
    teardownFirestoreListeners();
    setIsFirebaseConnectedUser(false);
    setFirebaseProfile(null);
    resetUserScopedSessionState();
    void auth.signOut().catch(() => {});
    setAuthError(
      activePortalRef.current === 'kitchen'
        ? `Access denied: ${profile.email} (${profile.role.toUpperCase()}) is not Kitchen Staff. Only Kitchen Staff or Admin accounts can open the Saptien Kitchen website.`
        : `Access denied: ${profile.email} (${profile.role.toUpperCase()}) is not an Admin. Only Canteen Admin accounts can open the Saptien Payment & Admin website.`
    );
  };

  const loginWithEmail = async (identifier: string, password: string) => {
    setAuthError(null);
    const lowerInput = identifier.trim().toLowerCase();

    if (!lowerInput) {
      setAuthError('Please enter your email address.');
      return;
    }
    if (!lowerInput.includes('@')) {
      setAuthError(
        'Please enter your full email address (for example you@gmail.com). Staff IDs are not used for sign-in.'
      );
      return;
    }
    if (!password) {
      setAuthError('Please enter your password.');
      return;
    }
    if (!isValidEmail(lowerInput)) {
      setAuthError('Please enter a valid email address.');
      return;
    }

    setAuthLoading(true);
    try {
      // Real Firebase Authentication only — there are no local fallback accounts,
      // so a "signed in" session always corresponds to a real, shared identity.
      const cred = await signInWithEmailAndPassword(auth, lowerInput, password);
      const profile = await loadOrCreateFirebaseProfile(cred.user);
      if (!canUserAccessPortal(activePortalRef.current, profile.role)) {
        teardownFirestoreListeners();
        await signOut(auth);
        denyPortalAccess(profile);
        return;
      }
      setFirebaseProfile(profile);
      setAuthError(null);
    } catch (err: unknown) {
      console.error('Sign-in failed:', err);
      const code = firebaseErrCode(err);
      setAuthError(code ? describeFirebaseAuthError(code) : 'Sign in failed. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  };

  const loginWithGoogle = async () => {
    // Synchronous ref lock prevents double-taps from triggering concurrent
    // signInWithPopup() calls (which crash Firebase Auth 13.1.0's PopupOperation).
    if (googleSignInInFlightRef.current) return;
    googleSignInInFlightRef.current = true;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const email = (cred.user.email || '').toLowerCase();
      if (!isValidEmail(email)) {
        teardownFirestoreListeners();
        await signOut(auth);
        setAuthError('Could not read a valid email address from your Google account.');
        return;
      }
      const profile = await loadOrCreateFirebaseProfile(cred.user);
      if (!canUserAccessPortal(activePortalRef.current, profile.role)) {
        teardownFirestoreListeners();
        await signOut(auth);
        denyPortalAccess(profile);
        return;
      }
      setFirebaseProfile(profile);
    } catch (err: unknown) {
      const code = firebaseErrCode(err);
      const rawMessage = err instanceof Error ? err.message : '';
      const isCancelledPopup =
        code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request';
      const isPendingPromiseAssertion = rawMessage.includes('Pending promise was never set');

      if (!isCancelledPopup && !isPendingPromiseAssertion) {
        console.error('Google sign-in failed:', err);
      }

      if (isPendingPromiseAssertion) {
        setAuthError(
          'Google sign-in popup was interrupted — please tap Continue with Google once more.'
        );
      } else {
        setAuthError(
          code
            ? describeFirebaseAuthError(code)
            : describeFirebaseAuthError(rawMessage || 'Google sign-in could not complete. Please try again.')
        );
      }
    } finally {
      setAuthLoading(false);
      // Brief cooldown prevents bounce-taps while Chrome finishes closing the popup.
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          googleSignInInFlightRef.current = false;
        }, 250);
      } else {
        googleSignInInFlightRef.current = false;
      }
    }
  };

  /**
   * Sends a Firebase password-reset email. This is the ONLY way to recover a
   * staff account — no shared passwords are stored anywhere in the app.
   */
  const requestPasswordReset = async (email: string): Promise<{ ok: boolean; message: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes('@')) {
      return { ok: false, message: 'Enter the email address of the account first.' };
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      return {
        ok: true,
        message: `Password reset link sent to ${cleanEmail}. Check the inbox (and spam) on that account.`,
      };
    } catch (err) {
      console.error('Password reset failed:', err);
      return {
        ok: false,
        message: describeFirebaseAuthError(err),
      };
    }
  };

  const logout = async () => {
    // Detach all Firestore listeners BEFORE revoking the auth token so active
    // listeners never emit permission-denied errors on sign-out.
    teardownFirestoreListeners();
    setFirebaseProfile(null);
    setPreviewPalette(null);
    setIsFirebaseConnectedUser(false);
    setPortalUsers({ order: null, kitchen: null, admin: null, gateway: null });
    resetUserScopedSessionState();
    setRegisteredUsers(sample.initialUsers);
    setSlotBookings({});
    setCart({});
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    try {
      localStorage.removeItem(STORAGE_KEYS.ORDERS);
      localStorage.removeItem(STORAGE_KEYS.USERS_LIST);
      localStorage.removeItem(STORAGE_KEYS.SLOTS);
    } catch {
      // ignore
    }
  };

  const updateOwnProfile = async (
    fullName: string,
    studentStaffId: string,
    gender?: UserGender
  ) => {
    if (!currentUser) return;
    const cleanName = fullName.trim().slice(0, 120);
    const cleanId = studentStaffId.trim().slice(0, 64) || 'VISITOR';
    if (!cleanName) return;
    const nextGender = gender !== undefined ? normalizeUserGender(gender) : currentUser.gender;

    // Users can NEVER change their own role; keep currentUser.role immutable here
    const updated: UserProfile = {
      ...currentUser,
      fullName: cleanName,
      studentStaffId: cleanId,
      ...(nextGender ? { gender: nextGender } : {}),
    };
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      await updateDoc(doc(db, 'users', auth.currentUser.uid), {
        fullName: cleanName,
        studentStaffId: cleanId,
        ...(nextGender ? { gender: nextGender } : {}),
      });
    }
    setCurrentUser(updated);
    setRegisteredUsers((prev) =>
      prev.map((u) => (u.uid === currentUser.uid ? updated : u))
    );
  };

  const updateOwnGender = async (gender: UserGender) => {
    if (!currentUser) return;
    const cleanGender = normalizeUserGender(gender);
    const updated: UserProfile = { ...currentUser, gender: cleanGender };
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      await updateDoc(doc(db, 'users', auth.currentUser.uid), {
        gender: cleanGender,
      });
    }
    setPreviewPalette(null);
    setPaletteOverride(null);
    setFirebaseProfile((prev) => (prev && prev.uid === currentUser.uid ? updated : prev));
    setCurrentUser(updated);
    setRegisteredUsers((prev) =>
      prev.map((u) => (u.uid === currentUser.uid ? updated : u))
    );
  };

  const resendVerificationEmail = async (): Promise<{ ok: boolean; message: string }> => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      return {
        ok: false,
        message: 'Sign in with a real Firebase campus account to verify your email address.',
      };
    }
    try {
      await fbUser.reload();
      if (fbUser.emailVerified) {
        setFirebaseEmailVerified(true);
        return { ok: true, message: 'Your campus email is already verified!' };
      }
      await sendEmailVerification(fbUser);
      return {
        ok: true,
        message: `Verification link sent to ${fbUser.email}. Check your inbox (and spam folder), click the link, then refresh.`,
      };
    } catch (err) {
      const code = firebaseErrCode(err);
      return {
        ok: false,
        message: code
          ? describeFirebaseAuthError(code)
          : 'Could not resend verification email right now. Please wait a minute and retry.',
      };
    }
  };

  const updateSettings = async (partial: Partial<CanteenSettings>) => {
    if (currentUser?.role !== 'admin' && currentUser?.role !== 'kitchen') {
      return;
    }
    const nextSettings: CanteenSettings = {
      ...INITIAL_CANTEEN_SETTINGS,
      ...settings,
      ...partial,
    };
    // Firestore rejects `undefined` values, and the rules allow only known keys,
    // so drop empty/undefined fields before the write.
    const payload: Record<string, unknown> = { updatedAt: Date.now() };
    for (const [key, value] of Object.entries(nextSettings)) {
      if (value === undefined || value === null) continue;
      payload[key] = value;
    }

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      // Connected mode: the shared doc is the source of truth. If the write is
      // rejected the UI must NOT pretend the setting changed.
      await setDoc(doc(db, 'settings', 'global'), payload);
    }
    setSettings(nextSettings);
  };

  const saveMerchantCollectionSetup = async (params: {
    settingsPatch: Partial<CanteenSettings>;
    payoutAccount?: MerchantPayoutAccount | null;
  }) => {
    if (currentUser?.role !== 'admin') {
      throw new Error('Only the Canteen Admin can register or change the payment collection account.');
    }
    const nextSettings: CanteenSettings = {
      ...INITIAL_CANTEEN_SETTINGS,
      ...settings,
      ...params.settingsPatch,
    };
    const settingsPayload: Record<string, unknown> = { updatedAt: Date.now() };
    for (const [key, value] of Object.entries(nextSettings)) {
      if (value === undefined || value === null) continue;
      settingsPayload[key] = value;
    }

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      const batch = writeBatch(db);
      batch.set(doc(db, 'settings', 'global'), settingsPayload);
      if (params.payoutAccount) {
        const cleanPayout: Record<string, unknown> = {
          accountHolderName: params.payoutAccount.accountHolderName,
          bankName: params.payoutAccount.bankName,
          accountNumberLast4: params.payoutAccount.accountNumberLast4,
          accountNumberMasked: params.payoutAccount.accountNumberMasked,
          ifscCode: params.payoutAccount.ifscCode,
          settlementUpiId: params.payoutAccount.settlementUpiId,
          updatedAtMs: params.payoutAccount.updatedAtMs,
        };
        if (params.payoutAccount.panLast4) {
          cleanPayout.panLast4 = params.payoutAccount.panLast4;
        }
        batch.set(doc(db, 'merchant_payout', 'primary'), cleanPayout);
      }
      await batch.commit();
    } else {
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(nextSettings));
        if (params.payoutAccount) {
          localStorage.setItem(STORAGE_KEYS.MERCHANT_PAYOUT, JSON.stringify(params.payoutAccount));
        }
      } catch {
        // ignore storage quota
      }
    }

    setSettings(nextSettings);
    if (params.payoutAccount) {
      setMerchantPayout(params.payoutAccount);
    }
  };

  /**
   * Write a full menu document. Only admins reach this (see saveMenuItem), and the
   * rules additionally require admin for both create and field-level edits. We look
   * the document up first because a create and an update are authorised differently.
   */
  const saveMenuItemDocById = async (itemId: string, item: MenuItem) => {
    const existing = await getDoc(doc(db, 'menu', itemId));
    if (existing.exists()) {
      await updateDoc(doc(db, 'menu', itemId), buildFirestoreMenuDoc(item));
    } else {
      await setDoc(doc(db, 'menu', itemId), buildFirestoreMenuDoc(item));
    }
    firestoreMenuIdsRef.current.add(itemId);
  };

  const saveMenuItem = async (item: Omit<MenuItem, 'id'> & { id?: string }) => {
    if (currentUser?.role !== 'admin') return;
    const itemId = item.id || `item_${Date.now()}`;
    const existingItem = menu.find((m) => m.id === itemId);
    const resolvedInventory =
      typeof item.inventoryCount === 'number' && Number.isFinite(item.inventoryCount)
        ? Math.min(999, Math.max(0, Math.floor(item.inventoryCount)))
        : existingItem
          ? resolveMenuItemInventoryCount(existingItem)
          : item.available
            ? 20
            : 0;
    const finalInventory = item.available ? Math.max(1, resolvedInventory) : 0;
    const cleanItem: MenuItem = {
      id: itemId,
      name: item.name.trim().slice(0, 120),
      price: Math.min(5000, Math.max(1, Math.round(Number(item.price) || 20))),
      category: item.category,
      photo: sanitizeDishPhotoUrl(item.photo || '', SEED_SOUTH_INDIAN_MENU[0].photo),
      isVeg: Boolean(item.isVeg),
      description: item.description.trim().slice(0, 400),
      prepTimeMinutes: Math.min(120, Math.max(1, Math.round(Number(item.prepTimeMinutes) || 8))),
      available: Boolean(item.available) && finalInventory > 0,
      inventoryCount: finalInventory,
    };

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      await saveMenuItemDocById(itemId, cleanItem);
      firestoreMenuIdsRef.current.add(itemId);
    }
    setMenu((prev) => {
      const exists = prev.some((m) => m.id === itemId);
      return exists ? prev.map((m) => (m.id === itemId ? cleanItem : m)) : [cleanItem, ...prev];
    });
  };

  const updateMenuItemPhoto = async (itemId: string, photoUrl: string) => {
    // Firestore rules only allow admins to change menu photos — align the
    // client so other roles never produce a local-only divergence.
    if (currentUser?.role !== 'admin') return;
    const trimmed = photoUrl.trim();
    if (trimmed && !isValidDishPhotoUrl(trimmed)) {
      throw new Error('Invalid dish photo URL. Use an https:// image URL or supported image upload.');
    }
    const defaultItem = SEED_SOUTH_INDIAN_MENU.find((m) => m.id === itemId);
    const resolvedPhoto = sanitizeDishPhotoUrl(
      trimmed,
      defaultItem?.photo || SEED_SOUTH_INDIAN_MENU[0].photo
    );

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      // Photo edits are admin-owned: write the field only. Re-creating the whole
      // document here would let a stale client resurrect an old price.
      await updateDoc(doc(db, 'menu', itemId), { photo: resolvedPhoto, updatedAt: Date.now() });
    }
    setMenu((prev) =>
      prev.map((m) => (m.id === itemId ? { ...m, photo: resolvedPhoto } : m))
    );
  };

  const deleteMenuItem = async (id: string) => {
    if (currentUser?.role !== 'admin') return;
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      await deleteDoc(doc(db, 'menu', id));
      firestoreMenuIdsRef.current.delete(id);
    }
    setMenu((prev) => prev.filter((m) => m.id !== id));
  };

  const syncOfficialMenu = async (): Promise<{
    addedOrUpdated: number;
    removedLegacy: number;
  }> => {
    if (currentUser?.role !== 'admin') {
      throw new Error('Only Administrators can sync the official menu.');
    }
    const legacyIdSet = new Set<string>(LEGACY_SEED_MENU_IDS);
    const seedIdSet = new Set(SEED_SOUTH_INDIAN_MENU.map((m) => m.id));
    const legacyToRemove = menu
      .map((m) => m.id)
      .filter((id) => legacyIdSet.has(id) && !seedIdSet.has(id));

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      for (const chunk of chunkArray(SEED_SOUTH_INDIAN_MENU, 40)) {
        const batch = writeBatch(db);
        for (const seedItem of chunk) {
          batch.set(doc(db, 'menu', seedItem.id), buildFirestoreMenuDoc(seedItem));
        }
        await batch.commit();
      }
      if (legacyToRemove.length > 0) {
        for (const idChunk of chunkArray(legacyToRemove, 40)) {
          const delBatch = writeBatch(db);
          for (const oldId of idChunk) {
            delBatch.delete(doc(db, 'menu', oldId));
          }
          await delBatch.commit();
        }
      }
      SEED_SOUTH_INDIAN_MENU.forEach((m) => firestoreMenuIdsRef.current.add(m.id));
      legacyToRemove.forEach((id) => firestoreMenuIdsRef.current.delete(id));
    }

    setMenu((prev) => {
      const customItems = prev.filter(
        (m) => !legacyIdSet.has(m.id) && !seedIdSet.has(m.id)
      );
      return [...SEED_SOUTH_INDIAN_MENU, ...customItems];
    });
    return {
      addedOrUpdated: SEED_SOUTH_INDIAN_MENU.length,
      removedLegacy: legacyToRemove.length,
    };
  };

  const persistMenuItemStockChange = async (
    id: string,
    action:
      | { type: 'set_quantity'; quantity: number }
      | { type: 'adjust_quantity'; delta: number }
      | { type: 'set_availability'; available: boolean }
  ) => {
    if (currentUser?.role !== 'admin' && currentUser?.role !== 'kitchen') {
      return;
    }
    const targetItem =
      menu.find((m) => m.id === id) || SEED_SOUTH_INDIAN_MENU.find((m) => m.id === id);
    if (!targetItem) return;

    const { inventoryCount, available } = computeUpdatedMenuItemStock(targetItem, action);
    const updatedItem: MenuItem = {
      ...targetItem,
      inventoryCount,
      available,
    };

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      // Stock edits are staff-only and are always field writes, never whole-document
      // rewrites: a rewritten document would silently revert an admin's price edit
      // that this device had not yet observed.
      if (!firestoreMenuIdsRef.current.has(id)) {
        // The dish only exists in the bundled seed list, not in Firestore yet.
        await setDoc(doc(db, 'menu', id), buildFirestoreMenuDoc(updatedItem));
        firestoreMenuIdsRef.current.add(id);
      } else {
        await updateDoc(doc(db, 'menu', id), {
          available,
          inventoryCount,
          updatedAt: Date.now(),
        });
      }
    }

    setMenu((prev) =>
      prev.map((m) => (m.id === id ? { ...m, available, inventoryCount } : m))
    );

    // If the dish hit zero units, any order already placed for it can no longer be
    // prepared, so refund it.
    if (inventoryCount === 0) {
      const affectedOrders = orders.filter(
        (o) => o.status === 'placed' && o.items.some((i) => i.itemId === id)
      );
      for (const ord of affectedOrders) {
        await rejectKitchenOrderWithRefund(
          ord.id,
          'Item ran out of stock — refunded to Saptien Wallet'
        );
      }
    }
  };

  const toggleMenuItemAvailability = async (id: string, available: boolean) => {
    await persistMenuItemStockChange(id, { type: 'set_availability', available });
  };

  const updateMenuItemInventory = async (id: string, nextQuantity: number) => {
    await persistMenuItemStockChange(id, { type: 'set_quantity', quantity: nextQuantity });
  };

  const adjustMenuItemInventory = async (id: string, delta: number) => {
    await persistMenuItemStockChange(id, { type: 'adjust_quantity', delta });
  };

  const setItemQuantity = (itemId: string, qty: number) => {
    const targetItem = menu.find((m) => m.id === itemId);
    if (!targetItem || !targetItem.available) return;
    // Never allow more than the kitchen actually has in stock.
    const maxOrderable = getMaxOrderableQuantity(targetItem);
    const clamped = Math.min(maxOrderable, Math.max(0, Math.floor(qty)));
    if (clamped <= 0 && Math.floor(qty) > 0) {
      return; // item is out of stock — leave the cart untouched
    }
    setCart((prev) => {
      const next = { ...prev };
      if (clamped <= 0) {
        delete next[itemId];
      } else {
        // Order documents are validated line-by-line for up to MAX_ORDER_LINES
        // entries; a longer cart would be rejected by the server after payment.
        if (!(itemId in next) && Object.keys(next).length >= MAX_ORDER_LINES) {
          return prev;
        }
        next[itemId] = clamped;
      }
      return next;
    });
  };

  const clearCart = () => setCart({});

  const orderAgainFromPastOrder = (order: CanteenOrder) => {
    let addedCount = 0;
    const skippedNames: string[] = [];
    const nextCart = { ...cart };

    for (const snapItem of order.items) {
      const liveItem = menu.find((m) => m.id === snapItem.itemId);
      if (!liveItem) {
        skippedNames.push(snapItem.name);
        continue;
      }
      const maxOrderable = getMaxOrderableQuantity(liveItem);
      if (maxOrderable <= 0) {
        skippedNames.push(snapItem.name);
        continue;
      }
      const existingQty = nextCart[liveItem.id] || 0;
      const clampedQty = Math.min(maxOrderable, existingQty + snapItem.quantity);
      if (clampedQty <= existingQty) {
        skippedNames.push(snapItem.name);
        continue;
      }
      nextCart[liveItem.id] = clampedQty;
      addedCount += 1;
    }

    setCart(nextCart);
    return { addedCount, skippedNames };
  };

  /**
   * Checks authoritative Saptien Wallet balance before placing a wallet-paid order.
   * Actual debit happens atomically inside the Firestore order transaction so a slot
   * race never takes money without creating an order.
   */
  const authorizeWalletPayment = async (params: {
    orderId: string;
    amount: number;
    items?: { itemId: string; quantity: number }[];
    slotId?: string;
    quoteToken?: string;
  }): Promise<{ paymentId: string; amount: number }> => {
    const wholeAmount = Math.max(1, Math.round(params.amount));
    const isDemo = !isLiveFirebaseSyncActive || !auth.currentUser;
    if (isDemo) {
      const currentBalance = demoWallets[currentUser?.uid || '']?.balance || 0;
      const check = evaluateWalletPayment(currentBalance, wholeAmount);
      if (!check.canPay) {
        throw new Error(check.message || 'Insufficient wallet balance.');
      }
      const txnId = `wal_pay_${params.orderId.replace(/[^A-Za-z0-9_-]/g, '').slice(-18)}_${Math.random().toString(36).slice(2, 6)}`;
      return { paymentId: txnId, amount: wholeAmount };
    }

    let res: Response;
    try {
      res = await authorizedFetch('/api/wallet/pay', {
        method: 'POST',
        timeoutMs: 12_000,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: params.orderId,
          amount: wholeAmount,
          items: params.items,
          slotId: params.slotId,
          ...(params.quoteToken ? { quoteToken: params.quoteToken } : {}),
        }),
      });
    } catch (err) {
      if (isFetchAbortError(err)) {
        throw new Error(
          'Wallet payment timed out — please check your internet connection and try again.'
        );
      }
      throw new Error(
        'Payment server is unreachable. Could not verify Saptien Wallet balance — please try again.'
      );
    }

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      paymentId?: string;
      txnId?: string;
      amount?: number;
    };
    if (!res.ok) {
      throw new Error(
        typeof data.error === 'string' && data.error
          ? data.error
          : 'Could not pay with Saptien Wallet right now.'
      );
    }
    const paymentId = String(data.paymentId || data.txnId || '').trim();
    if (!paymentId.startsWith('wal_pay_')) {
      throw new Error('Payment server returned an invalid wallet payment reference.');
    }
    return {
      paymentId,
      amount: Math.max(1, Math.round(Number(data.amount || wholeAmount))),
    };
  };

  const authorizeSaptienPayPayment = async (params: {
    orderId: string;
    amount: number;
    customerEmail: string;
    customerName: string;
    items?: { itemId: string; quantity: number }[];
    slotId?: string;
    quoteToken?: string;
    recoveryDraft?: Omit<PendingPaidOrderSync, 'paymentId' | 'sessionId' | 'attempts'>;
  }): Promise<{
    paymentId: string;
    sessionId: string;
    gatewayMode: 'saptienpay';
    upiUtr?: string;
    paymentChannelLabel?: string;
    merchantUpiId?: string;
    isTestMode?: boolean;
  }> => {
    let sessionObj: SaptienPaySessionPublic | null = null;
    try {
      const createRes = await authorizedFetch('/api/gateway/sessions', {
        method: 'POST',
        timeoutMs: 12_000,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: params.orderId,
          amount: params.amount,
          customerEmail: params.customerEmail,
          customerName: params.customerName,
          merchantName: settings.merchantName || '',
          merchantUpiId: settings.merchantUpiId || '',
          items: params.items,
          slotId: params.slotId,
          ...(params.quoteToken ? { quoteToken: params.quoteToken } : {}),
        }),
      });
      const created = await createRes.json().catch(() => ({}));
      if (createRes.ok && created.session) {
        sessionObj = created.session as SaptienPaySessionPublic;
      } else {
        throw new Error(
          typeof created.error === 'string' && created.error
            ? created.error
            : 'Could not initialize SaptienPay Gateway session.'
        );
      }
    } catch (err) {
      if (isFetchAbortError(err)) {
        throw new Error(
          'Payment gateway took too long to open — please check your internet connection and tap Pay again.'
        );
      }
      throw err;
    }

    if (!sessionObj) {
      throw new Error('Could not initialize SaptienPay Gateway session.');
    }

    const resolvedSession = sessionObj;
    if (params.recoveryDraft) {
      try {
        sessionStorage.setItem(
          STORAGE_KEYS.ACTIVE_GATEWAY_DRAFT,
          JSON.stringify({
            ...params.recoveryDraft,
            sessionId: resolvedSession.sessionId,
          })
        );
      } catch {
        // ignore storage quota
      }
    }

    const previousResolver = gatewayCheckoutResolverRef.current;
    gatewayCheckoutResolverRef.current = null;
    previousResolver?.reject(new Error('Previous payment session replaced.'));

    const paidSession = await new Promise<SaptienPaySessionPublic>((resolve, reject) => {
      gatewayCheckoutResolverRef.current = { resolve, reject };
      setPendingGatewaySession(resolvedSession);
    });

    // Never trust client callback alone: verify HMAC signature + PAID status + exact amount with gateway server
    let verifyRes: Response;
    try {
      verifyRes = await authorizedFetch('/api/gateway/verify', {
        method: 'POST',
        timeoutMs: 12_000,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: paidSession.sessionId,
          orderId: params.orderId,
          expectedAmount: params.amount,
        }),
      });
    } catch (err) {
      if (isFetchAbortError(err)) {
        throw new Error(
          'Payment confirmation timed out — please check your connection and tap "Retry Sending Order" if already paid.'
        );
      }
      throw err;
    }
    const verified = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !verified.verified || !verified.paymentId) {
      throw new Error(
        typeof verified.error === 'string' && verified.error
          ? verified.error
          : 'SaptienPay could not verify the payment signature.'
      );
    }

    return {
      paymentId: String(verified.paymentId),
      sessionId: paidSession.sessionId,
      gatewayMode: 'saptienpay',
      upiUtr: typeof verified.upiUtr === 'string' ? verified.upiUtr : undefined,
      paymentChannelLabel:
        typeof verified.paymentChannelLabel === 'string'
          ? verified.paymentChannelLabel
          : typeof verified.instrumentLabel === 'string'
            ? verified.instrumentLabel
            : undefined,
      merchantUpiId:
        typeof verified.merchantUpiId === 'string' ? verified.merchantUpiId : undefined,
      isTestMode: typeof verified.isTestMode === 'boolean' ? verified.isTestMode : undefined,
    };
  };

  const placeOrder = async ({
    orderType,
    tableNumber,
    slotId,
    paymentChannel,
  }: {
    orderType: OrderType;
    tableNumber: string;
    slotId: string;
    paymentChannel?: 'saptienpay' | 'wallet' | 'test';
  }): Promise<CanteenOrder> => {
    if (!currentUser) {
      throw new Error('Please sign in to place an order.');
    }
    const isDemoSession = !isLiveFirebaseSyncActive || !auth.currentUser;
    if (isDemoSession && paymentChannel !== 'saptienpay' && paymentChannel !== 'wallet') {
      throw new Error(
        'Demo mode keeps orders on this device only. Sign up or log in with your email so the kitchen sees your order instantly on every phone.'
      );
    }
    if (!settings.isOpen) {
      throw new Error('The canteen is currently closed. Ordering is blocked.');
    }

    // Check customizable per-hour (60m) or per-30-minute (30m) kitchen order limit
    const liveRateCheck = evaluateOrderRateLimit(orders, settings, Date.now());
    if (liveRateCheck.isLimitReached) {
      throw new Error(
        `Kitchen order limit reached (${liveRateCheck.ordersInWindow}/${liveRateCheck.maxOrders} orders per ${liveRateCheck.windowLabel}). Next slot frees in ~${liveRateCheck.minutesUntilNextSlotFrees} min.`
      );
    }

    const targetSlot =
      slots.find((s) => s.slotId === slotId && !s.isFull) ||
      slots.find((s) => !s.isFull && s.qualifiesForQuietDiscount) ||
      slots.find((s) => !s.isFull) ||
      slots[0];
    if (!targetSlot) {
      throw new Error('Could not assign an order window.');
    }
    const resolvedSlotId = targetSlot.slotId;

    // 1. Live Firebase quotes come strictly from POST /api/orders/quote (which already
    // computes the authoritative quiet-slot discount server-side in a single round-trip).
    // Local demo mode uses targetSlot.discountAmount directly.
    const serverDiscount = targetSlot.discountAmount;

    // 2. Build local cart snapshot for validation & demo mode.
    const cartLineInputs = Object.entries(cart)
      .filter(([, qty]) => Number(qty) > 0)
      .map(([itemId, qty]) => ({ itemId, quantity: Math.floor(Number(qty)) }));

    let snapshot = computeAuthoritativeOrderSnapshot(cart, menu, serverDiscount);
    if (snapshot.items.length === 0) {
      throw new Error('Your cart has no available items.');
    }
    if (snapshot.skippedSoldOutNames.length > 0) {
      throw new Error(
        `Just sold out: ${snapshot.skippedSoldOutNames.join(', ')}. ${
          snapshot.items.length > 0
            ? 'Remove it to continue with the rest of your cart.'
            : 'Please pick something else.'
        }`
      );
    }

    let serverQuoteToken: string | undefined;
    if (!isDemoSession) {
      let quoteRes: Response;
      try {
        quoteRes = await authorizedFetch('/api/orders/quote', {
          method: 'POST',
          timeoutMs: 12_000,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: cartLineInputs,
            slotId: resolvedSlotId,
          }),
        });
      } catch (err) {
        if (isFetchAbortError(err)) {
          throw new Error(
            'Pricing server timed out — please check your internet connection and tap Pay again.'
          );
        }
        throw new Error(
          'Could not reach the pricing server to verify your order total. Please check your connection and try again.'
        );
      }

      const quoteData = (await quoteRes.json().catch(() => ({}))) as {
        error?: string;
        items?: CanteenOrder['items'];
        subtotal?: number;
        discount?: number;
        totalAmount?: number;
        maxPrepTimeMinutes?: number;
        quoteToken?: string;
      };
      if (!quoteRes.ok) {
        throw new Error(
          typeof quoteData.error === 'string' && quoteData.error
            ? quoteData.error
            : 'Your order could not be priced against the live menu. Please refresh and retry.'
        );
      }
      if (
        !Array.isArray(quoteData.items) ||
        quoteData.items.length === 0 ||
        typeof quoteData.subtotal !== 'number' ||
        typeof quoteData.totalAmount !== 'number'
      ) {
        throw new Error(
          'Received an invalid price quote from the server. No payment was charged.'
        );
      }
      snapshot = {
        ...snapshot,
        items: quoteData.items,
        subtotal: Math.round(quoteData.subtotal),
        discount: Math.round(Number(quoteData.discount || 0)),
        totalAmount: Math.round(quoteData.totalAmount),
        maxPrepTimeMinutes: Math.max(
          1,
          Math.round(Number(quoteData.maxPrepTimeMinutes || snapshot.maxPrepTimeMinutes))
        ),
      };
      if (typeof quoteData.quoteToken === 'string' && quoteData.quoteToken.trim()) {
        serverQuoteToken = quoteData.quoteToken.trim();
      }
    }

    const dateStr = getTodayDateStr();
    const nowMs = Date.now();
    const orderId = `ord_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const paymentId = `test_pay_${nowMs.toString().slice(-6)}`;

    // 0. Money first, after the slot is resolved so an already-full slot is never charged.
    let settledPaymentId = paymentId;
    let settledSessionId = '';
    let settledPaymentMode: 'test' | 'saptienpay' | 'wallet' = settings.testMode
      ? 'test'
      : 'saptienpay';
    let settledUpiUtr: string | undefined;
    let settledPaymentChannelLabel: string | undefined;
    let settledMerchantUpiId: string | undefined = (settings.merchantUpiId || '').trim() || undefined;
    let settledVerificationStatus: 'pending_utr' | 'verified' | 'sandbox' = settings.testMode
      ? 'sandbox'
      : 'pending_utr';
    let paymentWasCaptured = false;
    const requestedChannel = paymentChannel || (settings.testMode ? 'test' : 'saptienpay');

    if (requestedChannel === 'test' && !settings.testMode) {
      throw new Error('Test mode is disabled. Please pay with SaptienPay (UPI) or Saptien Wallet.');
    }

    if (!settings.testMode && requestedChannel === 'saptienpay') {
      const liveMerchantVpa = validateUpiId(settings.merchantUpiId || '', { allowPlaceholder: false });
      if (!liveMerchantVpa.valid) {
        throw new Error(
          liveMerchantVpa.reason ||
            'Canteen Admin must configure and verify a real receiving UPI ID before accepting live payments.'
        );
      }
    }

    if (requestedChannel === 'saptienpay') {
      const spAuth = await authorizeSaptienPayPayment({
        orderId,
        amount: snapshot.totalAmount,
        customerEmail: currentUser.email,
        customerName: currentUser.fullName,
        items: cartLineInputs,
        slotId: resolvedSlotId,
        quoteToken: serverQuoteToken,
        recoveryDraft: !isDemoSession
          ? {
              orderId,
              userId: auth.currentUser!.uid,
              userEmail: (currentUser.email || auth.currentUser?.email || 'guest@example.com')
                .trim()
                .slice(0, 160),
              userName: (currentUser.fullName || auth.currentUser?.displayName || 'Guest')
                .trim()
                .slice(0, 120),
              studentStaffId: (currentUser.studentStaffId || 'VISITOR').trim().slice(0, 64),
              orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
              tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
              slotId: resolvedSlotId,
              slotTime: targetSlot.timeStr,
              dateStr,
              items: snapshot.items,
              subtotal: Math.round(snapshot.subtotal),
              discount: Math.round(snapshot.discount),
              totalAmount: Math.round(snapshot.subtotal) - Math.round(snapshot.discount),
              maxPrepTimeMinutes: Math.max(1, Math.round(snapshot.maxPrepTimeMinutes)),
              paymentMode: 'saptienpay',
              ...(settledMerchantUpiId ? { merchantUpiId: settledMerchantUpiId } : {}),
              paymentVerificationStatus: settledVerificationStatus,
              createdAtMs: nowMs,
            }
          : undefined,
      });
      settledPaymentId = spAuth.paymentId;
      settledSessionId = spAuth.sessionId;
      settledPaymentMode = 'saptienpay';
      settledUpiUtr = spAuth.upiUtr;
      settledPaymentChannelLabel = spAuth.paymentChannelLabel;
      settledMerchantUpiId = spAuth.merchantUpiId || settledMerchantUpiId;
      if (!settings.testMode && spAuth.isTestMode !== false) {
        throw new Error(
          'Payment session was created in sandbox mode while live collection is active. No order was placed — please refresh and retry.'
        );
      }
      settledVerificationStatus = spAuth.isTestMode === false || Boolean(spAuth.upiUtr)
        ? 'pending_utr'
        : 'sandbox';
      paymentWasCaptured = true;
    } else if (requestedChannel === 'wallet') {
      const walAuth = await authorizeWalletPayment({
        orderId,
        amount: snapshot.totalAmount,
        items: cartLineInputs,
        slotId: resolvedSlotId,
        quoteToken: serverQuoteToken,
      });
      settledPaymentId = walAuth.paymentId;
      settledPaymentMode = 'wallet';
      settledPaymentChannelLabel = 'Saptien Wallet';
      settledVerificationStatus = 'verified';
      // Wallet debit commits atomically inside runTransaction below (never loses funds on slot race)
      paymentWasCaptured = false;
    }

    // Bind payment verification to the server before committing any live Firebase order.
    // Fail closed on network errors, 5xx errors, or missing verified: true.
    if (!isDemoSession && settledPaymentMode !== 'wallet') {
      let verifyOrderRes: Response;
      try {
        verifyOrderRes = await authorizedFetch('/api/orders/verify-payment', {
          method: 'POST',
          timeoutMs: 12_000,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentMode: settledPaymentMode,
            paymentId: settledPaymentId,
            orderId,
            sessionId: settledSessionId,
            slotId: resolvedSlotId,
            expectedAmount: snapshot.totalAmount,
            ...(serverQuoteToken ? { quoteToken: serverQuoteToken } : {}),
          }),
        });
      } catch {
        // Persist recovery payload even if verify-payment hit a transient network drop after capture
        if (paymentWasCaptured) {
          const recoveryRecord: PendingPaidOrderSync = {
            orderId,
            userId: currentUser.uid,
            userEmail: currentUser.email,
            userName: currentUser.fullName,
            studentStaffId: currentUser.studentStaffId || 'VISITOR',
            orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
            tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
            slotId: resolvedSlotId,
            slotTime: targetSlot.timeStr,
            dateStr,
            items: snapshot.items,
            subtotal: Math.round(snapshot.subtotal),
            discount: Math.round(snapshot.discount),
            totalAmount: Math.round(snapshot.subtotal) - Math.round(snapshot.discount),
            maxPrepTimeMinutes: Math.max(1, Math.round(snapshot.maxPrepTimeMinutes)),
            paymentMode: 'saptienpay',
            paymentId: settledPaymentId,
            sessionId: settledSessionId,
            ...(settledUpiUtr ? { upiUtr: settledUpiUtr } : {}),
            ...(settledPaymentChannelLabel ? { paymentChannelLabel: settledPaymentChannelLabel } : {}),
            ...(settledMerchantUpiId ? { merchantUpiId: settledMerchantUpiId } : {}),
            paymentVerificationStatus: settledVerificationStatus,
            createdAtMs: nowMs,
            lastError: 'Network dropped while verifying payment with the server.',
            attempts: 0,
          };
          setPendingPaidOrders((prev) => [
            recoveryRecord,
            ...prev.filter((r) => r.orderId !== orderId),
          ]);
          void authorizedFetch('/api/orders/pending-sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(recoveryRecord),
          }).catch(() => null);
        }
        throw new Error(
          'Payment received, but the server could not be reached right now. Tap "Retry Sending Order" in the banner above to sync it to the Kitchen without paying again.'
        );
      }

      const verifyData = (await verifyOrderRes.json().catch(() => ({}))) as {
        verified?: boolean;
        error?: string;
      };
      if (!verifyOrderRes.ok || verifyData.verified !== true) {
        throw new Error(
          typeof verifyData.error === 'string' && verifyData.error
            ? verifyData.error
            : 'Payment verification failed. No order was placed.'
        );
      }
    }

    // In Demo Sandbox Mode with SaptienPay or Saptien Wallet, keep order & wallet local
    if (isDemoSession) {
      const demoToken =
        Math.max(100, ...orders.map((o) => Math.floor(Number(o.tokenNumber || 100)))) + 1;
      const wholeTotal = Math.round(snapshot.subtotal) - Math.round(snapshot.discount);
      if (settledPaymentMode === 'wallet') {
        const prevBal = demoWallets[currentUser.uid]?.balance || 0;
        const check = evaluateWalletPayment(prevBal, wholeTotal);
        if (!check.canPay) {
          throw new Error(check.message || 'Insufficient wallet balance.');
        }
        const txn: WalletTxn = {
          id: settledPaymentId,
          uid: currentUser.uid,
          type: 'debit',
          amount: wholeTotal,
          reason: 'order_payment',
          orderId,
          tokenNumber: demoToken,
          createdAtMs: nowMs,
          createdBy: currentUser.uid,
          note: `Order #T-${demoToken}`,
        };
        setDemoWallets((prev) => ({
          ...prev,
          [currentUser.uid]: {
            uid: currentUser.uid,
            balance: prevBal - wholeTotal,
            currency: 'INR',
            updatedAtMs: nowMs,
            lastTxnId: txn.id,
          },
        }));
        setDemoWalletTxns((prev) => [txn, ...prev]);
      }

      const demoOrder: CanteenOrder = {
        id: orderId,
        userId: currentUser.uid,
        userEmail: currentUser.email,
        userName: currentUser.fullName,
        studentStaffId: currentUser.studentStaffId || 'VISITOR',
        tokenNumber: demoToken,
        dateStr,
        orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
        tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
        slotTime: targetSlot.timeStr,
        slotId: resolvedSlotId,
        items: snapshot.items,
        subtotal: Math.round(snapshot.subtotal),
        discount: Math.round(snapshot.discount),
        totalAmount: wholeTotal,
        status: 'placed',
        paymentMode: settledPaymentMode,
        paymentId: settledPaymentId,
        ...(settledUpiUtr ? { upiUtr: settledUpiUtr } : {}),
        paymentVerificationStatus: settledVerificationStatus,
        ...(settledPaymentChannelLabel ? { paymentChannelLabel: settledPaymentChannelLabel } : {}),
        ...(settledMerchantUpiId ? { merchantUpiId: settledMerchantUpiId } : {}),
        refundStatus: 'none',
        maxPrepTimeMinutes: Math.max(1, Math.round(snapshot.maxPrepTimeMinutes)),
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      setMenu((prev) => deductOrderItemsFromMenuInventory(prev, snapshot.items));
      setSlotBookings((prev) => ({
        ...prev,
        [resolvedSlotId]: (prev[resolvedSlotId] || 0) + 1,
      }));
      setOrders((prev) => [demoOrder, ...prev]);
      previousStatusMapRef.current[orderId] = 'placed';
      setCart({});
      return demoOrder;
    }


    let assignedToken = 101;
    let committedSlotId = resolvedSlotId;
    let committedSlotTime = targetSlot.timeStr;
    const slotDateStr = targetSlot.dateStr || dateStr;
    const wholeOrderTotal = Math.round(snapshot.subtotal) - Math.round(snapshot.discount);

    // Save durable recovery record BEFORE attempting the Firestore write so even if the
    // mobile browser tab dies or loses Wi-Fi mid-commit, the paid order is never lost.
    const recoveryPayload: PendingPaidOrderSync | null = paymentWasCaptured
      ? {
          orderId,
          userId: auth.currentUser!.uid,
          userEmail: (currentUser.email || auth.currentUser?.email || 'guest@example.com').trim().slice(0, 160),
          userName: (currentUser.fullName || auth.currentUser?.displayName || 'Guest').trim().slice(0, 120),
          studentStaffId: (currentUser.studentStaffId || 'VISITOR').trim().slice(0, 64),
          orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
          tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
          slotId: resolvedSlotId,
          slotTime: targetSlot.timeStr,
          dateStr,
          items: snapshot.items,
          subtotal: Math.round(snapshot.subtotal),
          discount: Math.round(snapshot.discount),
          totalAmount: wholeOrderTotal,
          maxPrepTimeMinutes: Math.max(1, Math.round(snapshot.maxPrepTimeMinutes)),
          paymentMode: settledPaymentMode === 'test' ? 'test' : 'saptienpay',
          paymentId: settledPaymentId,
          sessionId: settledSessionId,
          ...(settledUpiUtr ? { upiUtr: settledUpiUtr.slice(0, 40) } : {}),
          ...(settledPaymentChannelLabel
            ? { paymentChannelLabel: settledPaymentChannelLabel.slice(0, 120) }
            : {}),
          ...(settledMerchantUpiId ? { merchantUpiId: settledMerchantUpiId.slice(0, 100) } : {}),
          paymentVerificationStatus: settledVerificationStatus,
          createdAtMs: nowMs,
          attempts: 0,
        }
      : null;

    if (recoveryPayload) {
      setPendingPaidOrders((prev) => [
        recoveryPayload,
        ...prev.filter((r) => r.orderId !== orderId),
      ]);
      void authorizedFetch('/api/orders/pending-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(recoveryPayload),
      }).catch(() => null);
    }

    // Build ordered candidate slots: preferred slot first, then remaining open slots
    // so an already-paid student order never gets discarded just because one slot filled up.
    const candidateSlots = paymentWasCaptured
      ? [
          targetSlot,
          ...slots.filter((s) => s.slotId !== resolvedSlotId && !s.isFull),
        ]
      : [targetSlot];

    // 3. Atomic transaction with idempotency check + automatic retry for transient errors.
    const attemptCommit = async (slotCandidate: SlotInfo): Promise<boolean> => {
      const txPromise = runTransaction(db, async (tx) => {
        const orderRef = doc(db, 'orders', orderId);
        const existingOrderSnap = await tx.get(orderRef);
        if (existingOrderSnap.exists()) {
          const existingOrder = existingOrderSnap.data() as CanteenOrder;
          return {
            alreadyExists: true,
            tokenNumber: Math.max(101, Math.floor(Number(existingOrder.tokenNumber || 101))),
            slotId: existingOrder.slotId || slotCandidate.slotId,
            slotTime: existingOrder.slotTime || slotCandidate.timeStr,
          };
        }

        const slotRef = doc(db, 'slots', slotCandidate.slotId);
        const counterRef = doc(db, 'counters', dateStr);
        const walletRef = doc(db, 'wallets', auth.currentUser!.uid);
        const walletTxnRef = doc(db, 'wallet_txns', settledPaymentId);

        const [slotSnap, counterSnap, walletSnap] = await Promise.all([
          tx.get(slotRef),
          tx.get(counterRef),
          settledPaymentMode === 'wallet' ? tx.get(walletRef) : Promise.resolve(null),
        ]);

        const isStaffBooking =
          currentUser.role === 'admin' || currentUser.role === 'kitchen';
        const existingSlotData = slotSnap.exists() ? slotSnap.data() : null;
        const currentBooked = existingSlotData
          ? Math.max(0, Math.floor(Number(existingSlotData.bookedCount || 0)))
          : 0;

        const existingCap =
          existingSlotData &&
          Number(existingSlotData.capacity) >= 1 &&
          Number(existingSlotData.capacity) <= 100
            ? Math.floor(Number(existingSlotData.capacity))
            : 0;
        const configuredCap = Math.min(
          100,
          Math.max(1, Math.floor(Number(settings.ordersPerSlot || 4)))
        );
        const slotCapacity =
          existingCap > 0
            ? isStaffBooking
              ? Math.max(existingCap, configuredCap)
              : existingCap
            : configuredCap;
        if (currentBooked >= slotCapacity) {
          throw new Error('Slot just filled up! Another student took the last place.');
        }

        const wholeTotal = wholeOrderTotal;
        if (settledPaymentMode === 'wallet') {
          const currentBalance = walletSnap?.exists()
            ? Math.max(0, Math.round(Number(walletSnap.data().balance || 0)))
            : 0;
          const check = evaluateWalletPayment(currentBalance, wholeTotal);
          if (!check.canPay) {
            throw new Error(check.message || 'Insufficient wallet balance.');
          }
          tx.update(walletRef, {
            balance: currentBalance - wholeTotal,
            currency: 'INR',
            updatedAtMs: nowMs,
            lastTxnId: settledPaymentId,
          });
        }

        const existingCounterData = counterSnap.exists() ? counterSnap.data() : null;
        const rawLastToken = existingCounterData
          ? Math.floor(Number(existingCounterData.lastToken || 0))
          : 0;

        if (existingSlotData) {
          const slotUpdatePatch: Record<string, unknown> = {
            bookedCount: currentBooked + 1,
            updatedAt: nowMs,
          };
          if (isStaffBooking && slotCapacity !== existingCap) {
            slotUpdatePatch.capacity = slotCapacity;
          }
          tx.update(slotRef, slotUpdatePatch);
        } else {
          tx.set(slotRef, {
            slotId: slotCandidate.slotId,
            dateStr: slotCandidate.dateStr || slotDateStr,
            timeStr: slotCandidate.timeStr,
            bookedCount: 1,
            capacity: slotCapacity,
            updatedAt: nowMs,
          });
        }

        let nextToken = 101;
        if (!existingCounterData) {
          nextToken = 101;
          tx.set(counterRef, {
            dateStr,
            lastToken: 101,
            updatedAt: nowMs,
          });
        } else if (
          typeof existingCounterData.dateStr === 'string' &&
          rawLastToken >= 100 &&
          rawLastToken < 99999
        ) {
          nextToken = rawLastToken + 1;
          tx.update(counterRef, {
            lastToken: nextToken,
            updatedAt: nowMs,
          });
        } else if (
          !existingCounterData.dateStr &&
          rawLastToken >= 100 &&
          rawLastToken < 99999
        ) {
          nextToken = rawLastToken + 1;
          tx.set(counterRef, {
            dateStr,
            lastToken: nextToken,
            updatedAt: nowMs,
          });
        } else if (isStaffBooking) {
          nextToken = Math.min(99999, Math.max(101, rawLastToken + 1));
          tx.set(counterRef, {
            dateStr,
            lastToken: nextToken,
            updatedAt: nowMs,
          });
        } else {
          nextToken = Math.min(99999, Math.max(101, rawLastToken + 1));
          tx.update(counterRef, {
            lastToken: nextToken,
            updatedAt: nowMs,
          });
        }

        if (nextToken > 99999) {
          throw new Error('Daily token limit reached — please contact the canteen counter.');
        }

        if (settledPaymentMode === 'wallet') {
          tx.set(walletTxnRef, {
            id: settledPaymentId,
            uid: auth.currentUser!.uid,
            type: 'debit',
            amount: wholeTotal,
            reason: 'order_payment',
            orderId,
            tokenNumber: nextToken,
            createdAtMs: nowMs,
            createdBy: auth.currentUser!.uid,
            note: `Order #T-${nextToken}`,
          });
        }

        const safeUserEmail =
          (currentUser.email || auth.currentUser?.email || 'guest@example.com')
            .trim()
            .slice(0, 160) || 'guest@example.com';
        const safeUserName =
          (currentUser.fullName || auth.currentUser?.displayName || 'Guest')
            .trim()
            .slice(0, 120) || 'Guest';
        const safeStudentStaffId =
          (currentUser.studentStaffId || 'VISITOR').trim().slice(0, 64) || 'VISITOR';

        const newOrderDoc: Omit<CanteenOrder, 'id'> = {
          userId: auth.currentUser!.uid,
          userEmail: safeUserEmail,
          userName: safeUserName,
          studentStaffId: safeStudentStaffId,
          tokenNumber: nextToken,
          dateStr,
          orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
          tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
          slotTime: slotCandidate.timeStr,
          slotId: slotCandidate.slotId,
          items: snapshot.items,
          subtotal: Math.round(snapshot.subtotal),
          discount: Math.round(snapshot.discount),
          totalAmount: wholeTotal,
          status: 'placed',
          paymentMode: settledPaymentMode,
          paymentId: settledPaymentId,
          ...(settledUpiUtr ? { upiUtr: settledUpiUtr.slice(0, 40) } : {}),
          paymentVerificationStatus: settledVerificationStatus,
          ...(settledPaymentChannelLabel
            ? { paymentChannelLabel: settledPaymentChannelLabel.slice(0, 120) }
            : {}),
          ...(settledMerchantUpiId ? { merchantUpiId: settledMerchantUpiId.slice(0, 100) } : {}),
          refundStatus: 'none',
          maxPrepTimeMinutes: Math.max(1, Math.round(snapshot.maxPrepTimeMinutes)),
          ...(currentUser.gender === 'male' || currentUser.gender === 'female'
            ? { customerGender: currentUser.gender }
            : {}),
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        tx.set(orderRef, newOrderDoc);
        return {
          alreadyExists: false,
          tokenNumber: nextToken,
          slotId: slotCandidate.slotId,
          slotTime: slotCandidate.timeStr,
        };
      });

      let txTimer: ReturnType<typeof setTimeout> | null = null;
      const result = await Promise.race([
        txPromise,
        new Promise<never>((_, reject) => {
          txTimer = setTimeout(() => {
            const timeoutErr = new Error('Saving order timed out — please retry.') as Error & {
              code?: string;
            };
            timeoutErr.code = 'deadline-exceeded';
            reject(timeoutErr);
          }, 15_000);
        }),
      ]).finally(() => {
        if (txTimer !== null) clearTimeout(txTimer);
      });

      assignedToken = result.tokenNumber;
      committedSlotId = result.slotId;
      committedSlotTime = result.slotTime;
      return true;
    };

    try {
      let committed = false;
      let lastTxErr: unknown = null;
      let refreshedTokenOnce = false;
      const maxRounds = paymentWasCaptured ? 3 : 2;

      for (let round = 0; round < maxRounds && !committed; round++) {
        for (const slotCandidate of candidateSlots) {
          try {
            committed = await attemptCommit(slotCandidate);
            if (committed) break;
          } catch (innerErr) {
            lastTxErr = innerErr;
            const isSlotRaceInner =
              innerErr instanceof Error && innerErr.message.includes('Slot just filled up');
            if (isSlotRaceInner && paymentWasCaptured) {
              // Automatically try next open slot so paid order reaches Kitchen!
              continue;
            }
            const code = (innerErr as { code?: string })?.code || '';
            if (code === 'permission-denied' && !refreshedTokenOnce && auth.currentUser) {
              refreshedTokenOnce = true;
              try {
                await auth.currentUser.getIdToken(true);
                break; // retry once with refreshed Firebase Auth ID token
              } catch {
                // fall through and throw original permission error
              }
            }
            const isTransient =
              code === 'aborted' ||
              code === 'unavailable' ||
              code === 'deadline-exceeded' ||
              code === 'resource-exhausted';
            if (isTransient && round < maxRounds - 1) {
              break; // retry after short backoff
            }
            throw innerErr;
          }
        }
        if (!committed && round < maxRounds - 1) {
          await new Promise((r) => setTimeout(r, 450 * (round + 1)));
        }
      }

      if (!committed) {
        throw lastTxErr || new Error('Could not save your order after multiple retries.');
      }

      // Order landed safely in shared Firestore — clear recovery record immediately!
      if (recoveryPayload) {
        setPendingPaidOrders((prev) => prev.filter((r) => r.orderId !== orderId));
        void authorizedFetch(
          `/api/orders/pending-sync/${encodeURIComponent(orderId)}/resolve`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
        ).catch(() => null);
      }
    } catch (err) {
      const isSlotRace = err instanceof Error && err.message.includes('Slot just filled up');
      const isWalletShort = err instanceof Error && err.message.includes('Wallet balance');
      if (!isSlotRace && !isWalletShort) {
        console.error('Order transaction failed:', err);
        logFirestoreFailure(
          err,
          OperationType.WRITE,
          `orders/${orderId} (slot=${resolvedSlotId}, counter=${dateStr}, mode=${settledPaymentMode})`
        );
      }

      if (isWalletShort) {
        throw err;
      }

      // If a SaptienPay session was already captured, KEEP the recovery payload alive
      // (both locally and on server) so the user can retry with 1 tap and Kitchen sees it.
      if (paymentWasCaptured && recoveryPayload) {
        const errMessage =
          err instanceof Error ? err.message : 'Connection interrupted while saving order.';
        const updatedRecovery: PendingPaidOrderSync = {
          ...recoveryPayload,
          lastError: errMessage.slice(0, 240),
          attempts: 3,
        };
        setPendingPaidOrders((prev) => [
          updatedRecovery,
          ...prev.filter((r) => r.orderId !== orderId),
        ]);
        void authorizedFetch('/api/orders/pending-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updatedRecovery),
        }).catch(() => null);

        throw new Error(
          `Your payment of ₹${wholeOrderTotal} was received (Ref: ${settledPaymentId}), and we saved your order for automatic retry. Tap "Retry Sending Order" in the banner above — do NOT pay again.`
        );
      }

      if (isSlotRace) {
        throw err;
      }

      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        if (settledPaymentMode === 'wallet') {
          throw new Error(
            'Could not complete the wallet order (permission denied by database rules — check that the item is in stock, your wallet balance matches, and sign in again). No order was placed.'
          );
        }
        throw new Error(
          'The canteen server rejected this order (permission denied). Re-open the app or sign in again, then retry.'
        );
      }
      throw new Error(
        'Could not save your order to the shared kitchen queue. Please check your connection and try again.'
      );
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Authentication session expired. Please sign in again.');
    }

    const safeOrderEmail =
      (currentUser.email || fbUser.email || 'student@snpsu.edu.in')
        .trim()
        .slice(0, 160) || 'student@snpsu.edu.in';
    const safeOrderName =
      (currentUser.fullName || fbUser.displayName || 'Campus Student')
        .trim()
        .slice(0, 120) || 'Campus Student';
    const safeOrderStaffId =
      (currentUser.studentStaffId || 'VISITOR').trim().slice(0, 64) || 'VISITOR';

    const createdOrder: CanteenOrder = {
      id: orderId,
      userId: fbUser.uid,
      userEmail: safeOrderEmail,
      userName: safeOrderName,
      studentStaffId: safeOrderStaffId,
      tokenNumber: assignedToken,
      dateStr,
      orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
      tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
      slotTime: committedSlotTime,
      slotId: committedSlotId,
      items: snapshot.items,
      subtotal: Math.round(snapshot.subtotal),
      discount: Math.round(snapshot.discount),
      totalAmount: wholeOrderTotal,
      status: 'placed',
      paymentMode: settledPaymentMode,
      paymentId: settledPaymentId,
      ...(settledUpiUtr ? { upiUtr: settledUpiUtr.slice(0, 40) } : {}),
      paymentVerificationStatus: settledVerificationStatus,
      ...(settledPaymentChannelLabel
        ? { paymentChannelLabel: settledPaymentChannelLabel.slice(0, 120) }
        : {}),
      ...(settledMerchantUpiId ? { merchantUpiId: settledMerchantUpiId.slice(0, 100) } : {}),
      refundStatus: 'none',
      maxPrepTimeMinutes: Math.max(1, Math.round(snapshot.maxPrepTimeMinutes)),
      ...(currentUser.gender === 'male' || currentUser.gender === 'female'
        ? { customerGender: currentUser.gender }
        : {}),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    // Update local menu stock optimistically; Firestore stock writes are restricted
    // strictly to kitchen/admin roles (or Admin SDK backend when upgraded) to prevent
    // customer inventory griefing.
    const nextMenuWithDeductions = deductOrderItemsFromMenuInventory(menu, snapshot.items);
    setMenu(nextMenuWithDeductions);
    const canWriteMenuStock =
      currentUser.role === 'admin' || currentUser.role === 'kitchen';
    if (isLiveFirebaseSyncActive && auth.currentUser && canWriteMenuStock) {
      const stockUpdates = nextMenuWithDeductions.filter((updatedItem) => {
        const before = menu.find((m) => m.id === updatedItem.id);
        return (
          before &&
          resolveMenuItemInventoryCount(before) !==
            resolveMenuItemInventoryCount(updatedItem)
        );
      });
      // Batch all ordered item stock decrements into a single atomic WriteBatch.
      const validUpdates = stockUpdates.filter((updatedItem) => {
        const orderedQty = Math.max(
          0,
          Math.round(snapshot.items.find((i) => i.itemId === updatedItem.id)?.quantity || 0)
        );
        return orderedQty > 0;
      });
      if (validUpdates.length > 0) {
        try {
          const updateTs = Date.now();
          for (const chunk of chunkArray(validUpdates)) {
            const batch = writeBatch(db);
            for (const updatedItem of chunk) {
              batch.update(doc(db, 'menu', updatedItem.id), {
                inventoryCount: Math.max(0, Number(updatedItem.inventoryCount) || 0),
                available: Boolean(updatedItem.available),
                updatedAt: updateTs,
              });
            }
            await batch.commit();
          }
        } catch (err) {
          // Stock bookkeeping must never block a paid order; log structured error for staff review.
          logFirestoreFailure(err, OperationType.UPDATE, 'menu');
        }
      }
    }

    // Update slot booking count & orders state
    setSlotBookings((prev) => ({
      ...prev,
      [resolvedSlotId]: (prev[resolvedSlotId] || 0) + 1,
    }));
    setOrders((prev) => [createdOrder, ...prev]);
    previousStatusMapRef.current[orderId] = 'placed';
    setCart({});


    return createdOrder;
  };

  const lookupUserWallet = async (targetUid: string): Promise<WalletAccount> => {
    const cleanUid = targetUid.trim();
    if (!cleanUid) {
      return { uid: '', balance: 0, currency: 'INR', updatedAtMs: Date.now() };
    }
    if (!isLiveFirebaseSyncActive || !auth.currentUser) {
      return (
        demoWallets[cleanUid] || {
          uid: cleanUid,
          balance: 0,
          currency: 'INR',
          updatedAtMs: Date.now(),
        }
      );
    }
    try {
      const snap = await getDoc(doc(db, 'wallets', cleanUid));
      if (snap.exists()) {
        const d = snap.data() as WalletAccount;
        return {
          uid: snap.id,
          balance: Math.max(0, Math.round(Number(d.balance || 0))),
          currency: 'INR',
          updatedAtMs: Number(d.updatedAtMs || Date.now()),
          ...(d.lastTxnId ? { lastTxnId: String(d.lastTxnId) } : {}),
        };
      }
      return { uid: cleanUid, balance: 0, currency: 'INR', updatedAtMs: Date.now() };
    } catch {
      return { uid: cleanUid, balance: 0, currency: 'INR', updatedAtMs: Date.now() };
    }
  };

  const topUpCustomerWallet = async (
    targetUid: string,
    amount: number,
    note = 'Counter cash top-up'
  ): Promise<{ ok: boolean; balance: number; txnId: string; message: string }> => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') {
      throw new Error('Only Kitchen or Admin staff can add counter top-ups.');
    }
    const cleanUid = targetUid.trim();
    const wholeAmount = Math.round(Number(amount || 0));
    if (!cleanUid) {
      throw new Error('Please choose a valid user account.');
    }
    if (!Number.isFinite(wholeAmount) || wholeAmount < 1 || wholeAmount > 10000) {
      throw new Error('Top-up amount must be between ₹1 and ₹10,000.');
    }
    const cleanNote = note.trim().slice(0, 200) || 'Counter cash top-up';
    const nowMs = Date.now();
    const txnId = `wal_top_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    if (!isLiveFirebaseSyncActive || !auth.currentUser) {
      const prevBal = demoWallets[cleanUid]?.balance || 0;
      const nextBal = Math.min(50000, prevBal + wholeAmount);
      const added = nextBal - prevBal;
      if (added <= 0) {
        throw new Error('Wallet has reached the ₹50,000 maximum balance.');
      }
      const txn: WalletTxn = {
        id: txnId,
        uid: cleanUid,
        type: 'credit',
        amount: added,
        reason: 'topup',
        createdAtMs: nowMs,
        createdBy: currentUser.uid,
        note: cleanNote,
      };
      setDemoWallets((prev) => ({
        ...prev,
        [cleanUid]: { uid: cleanUid, balance: nextBal, currency: 'INR', updatedAtMs: nowMs, lastTxnId: txnId },
      }));
      setDemoWalletTxns((prev) => [txn, ...prev]);
      return {
        ok: true,
        balance: nextBal,
        txnId,
        message: `Added ₹${added} to Saptien Wallet. New balance: ₹${nextBal}.`,
      };
    }

    // Best-effort server durable mirror
    const serverRes = await authorizedFetch('/api/wallet/topup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUid: cleanUid, amount: wholeAmount, note: cleanNote, txnId }),
    }).catch(() => null);
    if (serverRes && !serverRes.ok && serverRes.status >= 400 && serverRes.status < 500) {
      const errData = (await serverRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Could not process wallet top-up.');
    }

    let nextBalance = 0;
    let addedAmount = wholeAmount;
    await runTransaction(db, async (tx) => {
      const walletRef = doc(db, 'wallets', cleanUid);
      const txnRef = doc(db, 'wallet_txns', txnId);
      const walletSnap = await tx.get(walletRef);
      const prevBal = walletSnap.exists()
        ? Math.max(0, Math.round(Number(walletSnap.data().balance || 0)))
        : 0;
      nextBalance = Math.min(50000, prevBal + wholeAmount);
      addedAmount = nextBalance - prevBal;
      if (addedAmount <= 0) {
        throw new Error('Wallet has reached the ₹50,000 maximum balance.');
      }
      if (walletSnap.exists()) {
        tx.update(walletRef, {
          balance: nextBalance,
          currency: 'INR',
          updatedAtMs: nowMs,
          lastTxnId: txnId,
        });
      } else {
        tx.set(walletRef, {
          uid: cleanUid,
          balance: nextBalance,
          currency: 'INR',
          updatedAtMs: nowMs,
          lastTxnId: txnId,
        });
      }
      tx.set(txnRef, {
        id: txnId,
        uid: cleanUid,
        type: 'credit',
        amount: addedAmount,
        reason: 'topup',
        createdAtMs: nowMs,
        createdBy: auth.currentUser!.uid,
        note: cleanNote,
      });
    });

    return {
      ok: true,
      balance: nextBalance,
      txnId,
      message: `Added ₹${addedAmount} to Saptien Wallet. New balance: ₹${nextBalance}.`,
    };
  };

  const refundOrderToWallet = async (
    orderId: string,
    reason = 'Refunded to Saptien Wallet'
  ): Promise<{
    ok: boolean;
    alreadyRefunded?: boolean;
    refundId: string;
    refundAmount: number;
    balance?: number;
    message: string;
  }> => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') {
      throw new Error('Only Kitchen or Admin staff can issue refunds to Saptien Wallet.');
    }
    const target = orders.find((o) => o.id === orderId);
    if (!target) {
      throw new Error('Order not found.');
    }
    const refundId = `wal_ref_${orderId}`;
    const refundAmount = Math.max(1, Math.round(Number(target.totalAmount || 0)));
    if (target.refundStatus === 'processed') {
      return {
        ok: true,
        alreadyRefunded: true,
        refundId: target.refundId || refundId,
        refundAmount,
        message: `Already refunded ₹${refundAmount} to wallet.`,
      };
    }
    if (!isOrderRefundableToWallet(target)) {
      throw new Error(
        target.status === 'collected' || target.status === 'no_show'
          ? `Orders marked ${target.status.replace('_', ' ')} cannot be refunded.`
          : 'This order is not eligible for a wallet refund.'
      );
    }
    const cleanReason = reason.trim().slice(0, 220) || 'Refunded to Saptien Wallet';
    const nowMs = Date.now();

    if (!isLiveFirebaseSyncActive || !auth.currentUser) {
      const alreadyExists = demoWalletTxns.some((t) => t.id === refundId);
      if (alreadyExists) {
        return {
          ok: true,
          alreadyRefunded: true,
          refundId,
          refundAmount,
          balance: demoWallets[target.userId]?.balance || 0,
          message: `Already refunded ₹${refundAmount} to wallet.`,
        };
      }
      const prevBal = demoWallets[target.userId]?.balance || 0;
      const nextBal = Math.min(50000, prevBal + refundAmount);
      const txn: WalletTxn = {
        id: refundId,
        uid: target.userId,
        type: 'credit',
        amount: refundAmount,
        reason: 'refund',
        orderId,
        tokenNumber: target.tokenNumber,
        createdAtMs: nowMs,
        createdBy: currentUser.uid,
        note: `Refund · Order #T-${target.tokenNumber}`,
      };
      setDemoWallets((prev) => ({
        ...prev,
        [target.userId]: {
          uid: target.userId,
          balance: nextBal,
          currency: 'INR',
          updatedAtMs: nowMs,
          lastTxnId: refundId,
        },
      }));
      setDemoWalletTxns((prev) => [txn, ...prev]);
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                refundStatus: 'processed',
                refundId,
                refundReason: cleanReason,
                updatedAtMs: nowMs,
              }
            : o
        )
      );
      return {
        ok: true,
        refundId,
        refundAmount,
        balance: nextBal,
        message: `Refunded ₹${refundAmount} to wallet`,
      };
    }

    // Best-effort server durable ledger call (idempotent by wal_ref_<orderId>)
    const serverRes = await authorizedFetch('/api/wallet/refund', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId,
        targetUid: target.userId,
        amount: refundAmount,
        tokenNumber: target.tokenNumber,
        orderStatus: target.status,
        paymentId: target.paymentId,
        paymentMode: target.paymentMode,
        reason: cleanReason,
      }),
    }).catch(() => null);
    if (serverRes && !serverRes.ok && serverRes.status >= 400 && serverRes.status < 500) {
      const errData = (await serverRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Could not process wallet refund.');
    }

    let alreadyRefunded = false;
    let nextBalance = 0;
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', orderId);
      const walletRef = doc(db, 'wallets', target.userId);
      const txnRef = doc(db, 'wallet_txns', refundId);

      const [orderSnap, walletSnap, txnSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(walletRef),
        tx.get(txnRef),
      ]);

      if (txnSnap.exists()) {
        alreadyRefunded = true;
        nextBalance = walletSnap.exists()
          ? Math.max(0, Math.round(Number(walletSnap.data().balance || 0)))
          : 0;
        return;
      }
      if (!orderSnap.exists()) {
        throw new Error('Order no longer exists.');
      }
      const liveOrder = orderSnap.data() as CanteenOrder;
      if (liveOrder.refundStatus === 'processed') {
        alreadyRefunded = true;
        nextBalance = walletSnap.exists()
          ? Math.max(0, Math.round(Number(walletSnap.data().balance || 0)))
          : 0;
        return;
      }
      if (liveOrder.status === 'collected' || liveOrder.status === 'no_show') {
        throw new Error('Collected and no-show orders cannot be refunded.');
      }

      const prevBal = walletSnap.exists()
        ? Math.max(0, Math.round(Number(walletSnap.data().balance || 0)))
        : 0;
      nextBalance = Math.min(50000, prevBal + refundAmount);
      const actualCredited = Math.max(1, nextBalance - prevBal);

      if (walletSnap.exists()) {
        tx.update(walletRef, {
          balance: nextBalance,
          currency: 'INR',
          updatedAtMs: nowMs,
          lastTxnId: refundId,
        });
      } else {
        tx.set(walletRef, {
          uid: target.userId,
          balance: nextBalance,
          currency: 'INR',
          updatedAtMs: nowMs,
          lastTxnId: refundId,
        });
      }
      tx.set(txnRef, {
        id: refundId,
        uid: target.userId,
        type: 'credit',
        amount: actualCredited,
        reason: 'refund',
        orderId,
        tokenNumber: target.tokenNumber,
        createdAtMs: nowMs,
        createdBy: auth.currentUser!.uid,
        note: `Refund · Order #T-${target.tokenNumber}`,
      });
      tx.update(orderRef, {
        refundStatus: 'processed',
        refundId,
        refundReason: cleanReason,
        updatedAtMs: nowMs,
      });
    });

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              refundStatus: 'processed',
              refundId,
              refundReason: cleanReason,
              updatedAtMs: nowMs,
            }
          : o
      )
    );

    return {
      ok: true,
      alreadyRefunded,
      refundId,
      refundAmount,
      balance: nextBalance,
      message: alreadyRefunded
        ? `Already refunded ₹${refundAmount} to wallet.`
        : `Refunded ₹${refundAmount} to wallet`,
    };
  };

  const cancelCustomerOrder = async (
    orderId: string
  ): Promise<{ refundStatus: 'processed' | 'failed'; refundId: string; refundReason: string } | null> => {
    const target = orders.find((o) => o.id === orderId);
    if (!target) return null;
    if (target.status !== 'placed') {
      throw new Error('Orders can only be cancelled before Preparing starts.');
    }

    const nowMs = Date.now();
    const refundId = `wal_ref_${orderId}`;
    const refundReason = 'Cancelled before Preparing — refund to Saptien Wallet requested';

    // Demo Sandbox sessions credit the local sandbox wallet right away.
    if (!isLiveFirebaseSyncActive || !auth.currentUser) {
      const prevBal = demoWallets[target.userId]?.balance || 0;
      const refundAmount = Math.max(1, Math.round(Number(target.totalAmount || 0)));
      const alreadyExists = demoWalletTxns.some((t) => t.id === refundId);
      if (!alreadyExists) {
        const nextBal = Math.min(50000, prevBal + refundAmount);
        setDemoWallets((prev) => ({
          ...prev,
          [target.userId]: {
            uid: target.userId,
            balance: nextBal,
            currency: 'INR',
            updatedAtMs: nowMs,
            lastTxnId: refundId,
          },
        }));
        setDemoWalletTxns((prev) => [
          {
            id: refundId,
            uid: target.userId,
            type: 'credit',
            amount: refundAmount,
            reason: 'refund',
            orderId,
            tokenNumber: target.tokenNumber,
            createdAtMs: nowMs,
            createdBy: 'system',
            note: `Refund · Order #T-${target.tokenNumber}`,
          },
          ...prev,
        ]);
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: 'cancelled' as OrderStatus,
                refundStatus: 'processed' as const,
                refundId,
                refundReason: 'Cancelled before Preparing — refunded to wallet',
                updatedAtMs: nowMs,
              }
            : o
        )
      );
      setSlotBookings((prev) => ({
        ...prev,
        [target.slotId]: Math.max(0, (prev[target.slotId] || 1) - 1),
      }));
      return {
        refundStatus: 'processed',
        refundId,
        refundReason: 'Cancelled before Preparing — refunded to wallet',
      };
    }

    // 1. Authoritative pre-check: never cancel an order the kitchen already started.
    const orderRef = doc(db, 'orders', orderId);
    const preSnap = await getDoc(orderRef);
    if (!preSnap.exists()) {
      throw new Error('This order no longer exists.');
    }
    if ((preSnap.data() as CanteenOrder).status !== 'placed') {
      throw new Error('This order has already started preparing and can no longer be cancelled.');
    }

    // 2. Atomic cancel + slot release (rules forbid customers from crediting wallets directly;
    //    kitchen confirms the refund into Saptien Wallet with one tap).
    const orderCancelPatch = {
      status: 'cancelled' as OrderStatus,
      refundStatus: 'pending' as CanteenOrder['refundStatus'],
      refundReason,
      updatedAtMs: nowMs,
    };
    try {
      await runTransaction(db, async (tx) => {
        const slotRef = doc(db, 'slots', target.slotId);
        const [orderSnap, slotSnap] = await Promise.all([tx.get(orderRef), tx.get(slotRef)]);
        if (!orderSnap.exists()) {
          throw new Error('This order no longer exists.');
        }
        if ((orderSnap.data() as CanteenOrder).status !== 'placed') {
          throw new Error('This order has already started preparing and can no longer be cancelled.');
        }
        tx.update(orderRef, orderCancelPatch);
        if (slotSnap.exists()) {
          const booked = Number(slotSnap.data().bookedCount || 0);
          if (booked > 0) {
            tx.update(slotRef, { bookedCount: Math.max(0, booked - 1), updatedAt: nowMs });
          }
        }
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('no longer exists')) throw err;
      if (err instanceof Error && err.message.includes('started preparing')) throw err;
      try {
        await updateDoc(orderRef, orderCancelPatch);
      } catch (fallbackErr) {
        console.error('Cancel order transaction failed:', fallbackErr);
        throw new Error(
          'Could not cancel the order — check your connection and try again, or ask the canteen counter.'
        );
      }
    }

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'cancelled',
              refundStatus: 'pending',
              refundReason,
              updatedAtMs: nowMs,
            }
          : o
      )
    );
    setSlotBookings((prev) => ({
      ...prev,
      [target.slotId]: Math.max(0, (prev[target.slotId] || 1) - 1),
    }));
    return {
      refundStatus: 'processed',
      refundId,
      refundReason: 'Order cancelled. Ask the counter or wait for the kitchen to confirm your Saptien Wallet refund.',
    };
  };

  const advanceKitchenOrderStatus = async (orderId: string, nextStatus: OrderStatus) => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') {
      return;
    }
    const target = orders.find((o) => o.id === orderId);
    if (!target) return;

    const nowMs = Date.now();
    const readyAtMs = nextStatus === 'ready' ? nowMs : target.readyAtMs;
    const updatedOrder: CanteenOrder = {
      ...target,
      status: nextStatus,
      readyAtMs,
      updatedAtMs: nowMs,
    };

    // Shared queue first: only show the new status locally once Firestore has
    // accepted it, otherwise the kitchen screen would lie about the order.
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      try {
        await updateDoc(doc(db, 'orders', orderId), {
          status: nextStatus,
          ...(readyAtMs ? { readyAtMs } : {}),
          updatedAtMs: nowMs,
        });
      } catch (err) {
        console.error(`Could not move order ${orderId} to ${nextStatus}:`, err);
        throw new Error(
          'The shared kitchen queue did not accept that update. Check the connection and try again.'
        );
      }
    }

    // Only announce "ready" once the write really landed.
    if (
      nextStatus === 'ready' &&
      !notifiedReadyOrderIdsRef.current.has(target.id)
    ) {
      notifiedReadyOrderIdsRef.current.add(target.id);
      setReadyBannerOrder(updatedOrder);
      if (pushAlertsEnabled) {
        void sendOrderReadyBrowserPushNotification(updatedOrder);
      } else {
        triggerOrderReadyAlert();
      }
    }

    previousStatusMapRef.current[orderId] = nextStatus;

    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? updatedOrder : o))
    );
  };

  const verifyOrderPaymentUtr = async (
    orderId: string,
    verificationStatus: 'verified' | 'pending_utr' = 'verified'
  ) => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') {
      return;
    }
    const nowMs = Date.now();
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      await updateDoc(doc(db, 'orders', orderId), {
        paymentVerificationStatus: verificationStatus,
        updatedAtMs: nowMs,
      });
    }
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? { ...o, paymentVerificationStatus: verificationStatus, updatedAtMs: nowMs }
          : o
      )
    );
  };

  const rejectKitchenOrderWithRefund = async (orderId: string, reason: string) => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') {
      return;
    }
    const target = orders.find((o) => o.id === orderId);
    if (!target) return;
    const isTerminal = ['collected', 'cancelled', 'rejected', 'no_show'].includes(target.status);
    if (isTerminal) {
      throw new Error('This order is already in a terminal state — no refund is needed.');
    }

    const cleanReason = reason.trim().slice(0, 220) || 'Rejected by kitchen — refunded to Saptien Wallet';
    const refundId = `wal_ref_${orderId}`;
    const refundAmount = Math.max(1, Math.round(Number(target.totalAmount || 0)));
    const nowMs = Date.now();

    if (!isLiveFirebaseSyncActive || !auth.currentUser) {
      const alreadyExists = demoWalletTxns.some((t) => t.id === refundId);
      if (!alreadyExists) {
        const prevBal = demoWallets[target.userId]?.balance || 0;
        const nextBal = Math.min(50000, prevBal + refundAmount);
        setDemoWallets((prev) => ({
          ...prev,
          [target.userId]: {
            uid: target.userId,
            balance: nextBal,
            currency: 'INR',
            updatedAtMs: nowMs,
            lastTxnId: refundId,
          },
        }));
        setDemoWalletTxns((prev) => [
          {
            id: refundId,
            uid: target.userId,
            type: 'credit',
            amount: refundAmount,
            reason: 'refund',
            orderId,
            tokenNumber: target.tokenNumber,
            createdAtMs: nowMs,
            createdBy: currentUser.uid,
            note: `Refund · Order #T-${target.tokenNumber}`,
          },
          ...prev,
        ]);
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: 'rejected',
                refundStatus: 'processed',
                refundId,
                refundReason: cleanReason,
                updatedAtMs: nowMs,
              }
            : o
        )
      );
      setSlotBookings((prev) => ({
        ...prev,
        [target.slotId]: Math.max(0, (prev[target.slotId] || 1) - 1),
      }));
      return { refundStatus: 'processed' as const, refundId, refundReason: cleanReason };
    }

    // Best-effort server durable ledger call
    await authorizedFetch('/api/wallet/refund', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId,
        targetUid: target.userId,
        amount: refundAmount,
        tokenNumber: target.tokenNumber,
        orderStatus: target.status,
        reason: cleanReason,
      }),
    }).catch(() => null);

    // One atomic transaction: reject order, release slot seat, and credit user's Saptien Wallet once.
    const orderRef = doc(db, 'orders', orderId);
    try {
      await runTransaction(db, async (tx) => {
        const slotRef = doc(db, 'slots', target.slotId);
        const walletRef = doc(db, 'wallets', target.userId);
        const txnRef = doc(db, 'wallet_txns', refundId);
        const [orderSnap, slotSnap, walletSnap, txnSnap] = await Promise.all([
          tx.get(orderRef),
          tx.get(slotRef),
          tx.get(walletRef),
          tx.get(txnRef),
        ]);
        if (orderSnap.exists()) {
          const existingStatus = (orderSnap.data() as CanteenOrder).status;
          if (!['collected', 'cancelled', 'rejected', 'no_show'].includes(existingStatus)) {
            tx.update(orderRef, {
              status: 'rejected' as OrderStatus,
              refundStatus: 'processed',
              refundId,
              refundReason: cleanReason,
              updatedAtMs: nowMs,
            });
          }
        }
        if (slotSnap.exists()) {
          const booked = Number(slotSnap.data().bookedCount || 0);
          if (booked > 0) {
            tx.update(slotRef, { bookedCount: Math.max(0, booked - 1), updatedAt: nowMs });
          }
        }
        if (!txnSnap.exists()) {
          const prevBal = walletSnap.exists()
            ? Math.max(0, Math.round(Number(walletSnap.data().balance || 0)))
            : 0;
          const nextBal = Math.min(50000, prevBal + refundAmount);
          const actualCredited = Math.max(1, nextBal - prevBal);
          if (walletSnap.exists()) {
            tx.update(walletRef, {
              balance: nextBal,
              currency: 'INR',
              updatedAtMs: nowMs,
              lastTxnId: refundId,
            });
          } else {
            tx.set(walletRef, {
              uid: target.userId,
              balance: nextBal,
              currency: 'INR',
              updatedAtMs: nowMs,
              lastTxnId: refundId,
            });
          }
          tx.set(txnRef, {
            id: refundId,
            uid: target.userId,
            type: 'credit',
            amount: actualCredited,
            reason: 'refund',
            orderId,
            tokenNumber: target.tokenNumber,
            createdAtMs: nowMs,
            createdBy: auth.currentUser!.uid,
            note: `Refund · Order #T-${target.tokenNumber}`,
          });
        }
      });
    } catch (err) {
      console.error('Reject & refund transaction failed:', err);
      throw new Error(
        'Could not reject and refund this order right now. Check your connection and try again.'
      );
    }

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'rejected',
              refundStatus: 'processed',
              refundId,
              refundReason: cleanReason,
              updatedAtMs: nowMs,
            }
          : o
      )
    );
    setSlotBookings((prev) => ({
      ...prev,
      [target.slotId]: Math.max(0, (prev[target.slotId] || 1) - 1),
    }));
    return { refundStatus: 'processed' as const, refundId, refundReason: cleanReason };
  };

  const simulateOrderAgedReadyForNoShow = async (orderId: string) => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') {
      return;
    }
    const nowMs = Date.now();
    const expiredReadyAt = nowMs - (settings.noShowMinutes + 1) * 60 * 1000;
    const reason = `No-show after ${settings.noShowMinutes} mins in Ready state (no refund)`;

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      try {
        await updateDoc(doc(db, 'orders', orderId), {
          status: 'no_show',
          readyAtMs: expiredReadyAt,
          refundStatus: 'none',
          refundReason: reason,
          updatedAtMs: nowMs,
        });
      } catch (err) {
        console.error('Mark no-show failed:', err);
        throw new Error(
          'Could not mark this order as no-show — it may already be completed. Refresh and try again.'
        );
      }
    }

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'no_show',
              readyAtMs: expiredReadyAt,
              refundStatus: 'none',
              refundReason: reason,
              updatedAtMs: nowMs,
            }
          : o
      )
    );
  };

  const updateUserRoleByEmail = async (
    email: string,
    newRole: UserRole
  ): Promise<{ ok: boolean; message: string }> => {
    if (currentUser?.role !== 'admin') {
      return { ok: false, message: 'Only admins can modify user roles.' };
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      return { ok: false, message: 'Please enter a user email address.' };
    }

    // Firestore is authoritative when connected: promote the REAL users/{uid}
    // doc first so the person's live profile listener picks up the new role.
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      try {
        const q = query(collection(db, 'users'), where('email', '==', cleanEmail), limit(5));
        const snap = await getDocs(q);
        if (snap.empty) {
          return {
            ok: false,
            message: `No live Saptien account found for ${cleanEmail}. Ask them to sign up once on the Ordering website, then run this again.`,
          };
        }
        const batch = writeBatch(db);
        const updatedAt = Date.now();
        snap.docs.forEach((docSnap) => {
          batch.update(doc(db, 'users', docSnap.id), { role: newRole, updatedAt });
        });
        await batch.commit();
      } catch (err) {
        logFirestoreFailure(err, OperationType.UPDATE, 'users');
        return {
          ok: false,
          message: `Could not update ${cleanEmail} in Firestore — check your admin access and connection.`,
        };
      }
    }

    const existing = registeredUsers.find((u) => u.email.toLowerCase() === cleanEmail);
    if (existing) {
      const updatedUser: UserProfile = { ...existing, role: newRole };
      setRegisteredUsers((prev) =>
        prev.map((u) => (u.email.toLowerCase() === cleanEmail ? updatedUser : u))
      );
      if (firebaseProfileRef.current?.email.toLowerCase() === cleanEmail) {
        setFirebaseProfile((prev) => (prev ? { ...prev, role: newRole } : prev));
      }
    } else {
      const createdUser: UserProfile = {
        uid: `user_${Date.now()}`,
        email: cleanEmail,
        fullName: cleanEmail.split('@')[0].replace(/[._]/g, ' '),
        studentStaffId: 'STAFF-ASSIGNED',
        role: newRole,
      };
      setRegisteredUsers((prev) => [...prev, createdUser]);
    }

    return {
      ok: true,
      message: `Updated ${cleanEmail} to role "${newRole.toUpperCase()}".`,
    };
  };

  const addStaffMember = async (params: {
    fullName: string;
    email: string;
    staffId: string;
    role: 'kitchen' | 'admin';
  }): Promise<{ ok: boolean; message: string }> => {
    if (currentUser?.role !== 'admin') {
      return { ok: false, message: 'Only admins can add Kitchen or Admin staff.' };
    }
    const cleanName = params.fullName.trim();
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanStaffId = params.staffId.trim().toUpperCase();

    if (!cleanName || !cleanEmail || !cleanStaffId) {
      return {
        ok: false,
        message: 'Full name, email, and unique Staff/Admin ID are all required.',
      };
    }
    if (!cleanEmail.includes('@')) {
      return {
        ok: false,
        message: 'Please enter the staff member’s email address — they sign in with it.',
      };
    }

    const idConflict = registeredUsers.find(
      (u) =>
        u.studentStaffId.toUpperCase() === cleanStaffId &&
        u.email.toLowerCase() !== cleanEmail
    );
    if (idConflict) {
      return {
        ok: false,
        message: `Staff ID "${cleanStaffId}" is already assigned to ${idConflict.fullName}. Please use a unique ID.`,
      };
    }

    // Connected mode: real accounts live in Firebase Auth (created by the staff
    // member themselves at sign-up). Admin only PROMOTES an existing account by
    // email — passwords are never created or stored by the admin console.
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      try {
        const snap = await getDocs(
          query(collection(db, 'users'), where('email', '==', cleanEmail), limit(5))
        );
        if (snap.empty) {
          return {
            ok: false,
            message: `No Saptien account exists for ${cleanEmail} yet. Ask them to sign up once on the Ordering website, then add them here — they keep their own password.`,
          };
        }
        const batch = writeBatch(db);
        const updatedAt = Date.now();
        snap.docs.forEach((docSnap) => {
          batch.update(doc(db, 'users', docSnap.id), { role: params.role, updatedAt });
        });
        await batch.commit();
        const promoted = snap.docs[0].data() as Omit<UserProfile, 'uid'>;
        setRegisteredUsers((prev) => [
          ...prev.filter((u) => u.email.toLowerCase() !== cleanEmail),
          { ...promoted, role: params.role, uid: snap.docs[0].id },
        ]);
        return {
          ok: true,
          message: `${cleanName} can now sign in on the ${params.role === 'kitchen' ? 'Kitchen' : 'Payment & Admin'} website with ${cleanEmail}.`,
        };
      } catch (err) {
        logFirestoreFailure(err, OperationType.UPDATE, 'users');
        return {
          ok: false,
          message: 'Could not update the staff role — check your admin access and connection.',
        };
      }
    }

    // Demo mode: local directory only, no password stored.
    const newStaffProfile: UserProfile = {
      uid: `staff_${Date.now()}`,
      email: cleanEmail,
      fullName: cleanName,
      studentStaffId: cleanStaffId,
      role: params.role,
    };

    setRegisteredUsers((prev) => [
      ...prev.filter((u) => u.email.toLowerCase() !== cleanEmail),
      newStaffProfile,
    ]);

    return {
      ok: true,
      message: `Added ${params.role.toUpperCase()} account "${cleanName}" (${cleanStaffId}) to this device's demo directory. Cross-device sign-in requires a real account.`,
    };
  };

  const removeStaffMember = async (
    uid: string
  ): Promise<{ ok: boolean; message: string }> => {
    if (currentUser?.role !== 'admin') {
      return { ok: false, message: 'Only admins can remove Kitchen or Admin staff.' };
    }
    const target = registeredUsers.find((u) => u.uid === uid);
    if (!target) {
      return { ok: false, message: 'Staff account not found.' };
    }
    if (target.uid === currentUser?.uid) {
      return {
        ok: false,
        message: 'You cannot remove the currently active Admin account you are signed into.',
      };
    }

    // Connected mode: revoke staff access by demoting the REAL account to
    // customer (Firebase Auth accounts cannot be deleted from the client).
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      try {
        const snap = await getDocs(
          query(collection(db, 'users'), where('email', '==', target.email), limit(5))
        );
        if (!snap.empty) {
          const batch = writeBatch(db);
          const updatedAt = Date.now();
          snap.docs.forEach((docSnap) => {
            batch.update(doc(db, 'users', docSnap.id), { role: 'customer', updatedAt });
          });
          await batch.commit();
        }
      } catch (err) {
        logFirestoreFailure(err, OperationType.UPDATE, 'users');
        return {
          ok: false,
          message: `Could not revoke ${target.email} — check your admin access and connection.`,
        };
      }
    }

    setRegisteredUsers((prev) => prev.filter((u) => u.uid !== uid));
    setPortalUsers((prev) => ({
      order: prev.order?.uid === uid ? null : prev.order,
      kitchen: prev.kitchen?.uid === uid ? null : prev.kitchen,
      admin: prev.admin?.uid === uid ? null : prev.admin,
      gateway: prev.gateway?.uid === uid ? null : prev.gateway,
    }));

    return {
      ok: true,
      message: `Removed staff access for ${target.fullName} (${target.email}). They keep their sign-in but are now a Customer.`,
    };
  };

  /**
   * Ratings/feedback are written straight to the order document (rules allow the
   * owner to add feedback keys once the order is ready or collected), so the
   * kitchen and admin screens see the same review on every device.
   */
  const openOrderFeedbackModal = (order: CanteenOrder) => {
    setFeedbackPromptOrder(order);
  };

  const closeOrderFeedbackModal = () => {
    setFeedbackPromptOrder(null);
  };

  const submitOrderFeedback = async (
    orderId: string,
    payload: { rating: number; tags: string[]; comment: string }
  ) => {
    const validation = validateOrderFeedbackInput(payload.rating, payload.tags, payload.comment);
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid feedback rating.');
    }

    const nowMs = Date.now();
    const feedback = {
      feedbackRating: validation.sanitizedRating,
      feedbackTags: validation.sanitizedTags,
      feedbackComment: validation.sanitizedComment,
      feedbackSubmittedAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    if (isLiveFirebaseSyncActive && auth.currentUser) {
      // Shared doc first: a rejected write must not look like a saved review.
      await updateDoc(doc(db, 'orders', orderId), feedback);
    } else {
      throw new Error('Ratings need a signed-in account so they are saved for the canteen.');
    }

    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, ...feedback } : o)));
    setFeedbackPromptOrder(null);
  };

  /**
   * Manual refresh of the live feed. Firestore listeners already stream changes;
   * this forces a fresh server read (useful on flaky campus wifi) and drives the
   * skeleton states the customer/kitchen screens expect.
   */
  const syncOrdersNow = async (options?: { showSkeleton?: boolean }) => {
    if (options?.showSkeleton) setOrdersSyncing(true);
    const uid = auth.currentUser?.uid || null;
    try {
      if (
        isLiveFirebaseSyncActive &&
        uid &&
        firebaseProfile?.uid &&
        uid === firebaseProfile.uid
      ) {
        const isStaff =
          firebaseProfile.role === 'admin' || firebaseProfile.role === 'kitchen';
        const pageSize = isStaff ? STAFF_ORDER_PAGE_SIZE : ORDER_PAGE_SIZE;
        let fresh;
        try {
          fresh = await getDocs(
            isStaff
              ? query(collection(db, 'orders'), orderBy('createdAtMs', 'desc'), limit(pageSize))
              : ordersIndexFallbackRef.current
                ? query(collection(db, 'orders'), where('userId', '==', uid), limit(pageSize))
                : query(
                    collection(db, 'orders'),
                    where('userId', '==', uid),
                    orderBy('createdAtMs', 'desc'),
                    limit(pageSize)
                  )
          );
        } catch (err) {
          if (auth.currentUser?.uid !== uid) return;
          if (!isStaff && (err as { code?: string })?.code === 'failed-precondition') {
            ordersIndexFallbackRef.current = true;
            fresh = await getDocs(
              query(collection(db, 'orders'), where('userId', '==', uid), limit(pageSize))
            );
          } else {
            throw err;
          }
        }
        if (auth.currentUser?.uid !== uid) return;
        const list: CanteenOrder[] = [];
        fresh.forEach((d) => list.push({ id: d.id, ...(d.data() as Omit<CanteenOrder, 'id'>) }));
        if (ordersIndexFallbackRef.current && !isStaff) {
          list.sort((a, b) => b.createdAtMs - a.createdAtMs);
        }
        liveOrdersPageRef.current = list;
        if (olderOrdersPageRef.current.length === 0) {
          ordersCursorRef.current =
            fresh.docs.length > 0 ? fresh.docs[fresh.docs.length - 1] : null;
          setHasMoreOrders(fresh.docs.length >= pageSize);
        }
        setOrders(mergePaginatedRecords(list, olderOrdersPageRef.current));
        setSyncError(null);
      }
    } catch (err) {
      if (uid && auth.currentUser?.uid !== uid) return;
      logFirestoreFailure(err, OperationType.LIST, 'orders');
      setSyncError(describeSyncError(err));
    } finally {
      if (options?.showSkeleton) {
        // Keep the shimmer visible long enough to be perceivable, not jarring.
        window.setTimeout(() => setOrdersSyncing(false), 320);
      }
    }
  };

  const loadMoreOrders = async () => {
    const uid = auth.currentUser?.uid || null;
    if (
      !isLiveFirebaseSyncActive ||
      !uid ||
      !firebaseProfile?.uid ||
      uid !== firebaseProfile.uid ||
      !ordersCursorRef.current ||
      loadingMoreOrders ||
      !hasMoreOrders
    ) {
      return;
    }
    setLoadingMoreOrders(true);
    try {
      const isStaff =
        firebaseProfile.role === 'admin' || firebaseProfile.role === 'kitchen';
      const pageSize = isStaff ? STAFF_ORDER_PAGE_SIZE : ORDER_PAGE_SIZE;
      const q = isStaff
        ? query(
            collection(db, 'orders'),
            orderBy('createdAtMs', 'desc'),
            startAfter(ordersCursorRef.current),
            limit(pageSize)
          )
        : ordersIndexFallbackRef.current
          ? query(
              collection(db, 'orders'),
              where('userId', '==', uid),
              startAfter(ordersCursorRef.current),
              limit(pageSize)
            )
          : query(
              collection(db, 'orders'),
              where('userId', '==', uid),
              orderBy('createdAtMs', 'desc'),
              startAfter(ordersCursorRef.current),
              limit(pageSize)
            );
      const snap = await getDocs(q);
      if (auth.currentUser?.uid !== uid) return;
      const nextPage: CanteenOrder[] = [];
      snap.forEach((d) => nextPage.push({ id: d.id, ...(d.data() as Omit<CanteenOrder, 'id'>) }));
      if (ordersIndexFallbackRef.current && !isStaff) {
        nextPage.sort((a, b) => b.createdAtMs - a.createdAtMs);
      }
      olderOrdersPageRef.current = mergePaginatedRecords(olderOrdersPageRef.current, nextPage);
      ordersCursorRef.current =
        snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      setHasMoreOrders(snap.docs.length >= pageSize);
      setOrders(mergePaginatedRecords(liveOrdersPageRef.current, olderOrdersPageRef.current));
    } catch (err) {
      if (auth.currentUser?.uid !== uid) return;
      logFirestoreFailure(err, OperationType.LIST, 'orders(loadMore)');
    } finally {
      setLoadingMoreOrders(false);
    }
  };

  const loadMoreCustomers = async () => {
    const uid = auth.currentUser?.uid || null;
    if (
      !isLiveFirebaseSyncActive ||
      !uid ||
      !firebaseProfile?.uid ||
      uid !== firebaseProfile.uid ||
      firebaseProfile.role !== 'admin' ||
      !customersCursorRef.current ||
      loadingMoreCustomers ||
      !hasMoreCustomers
    ) {
      return;
    }
    setLoadingMoreCustomers(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'users'),
          orderBy('email', 'asc'),
          startAfter(customersCursorRef.current),
          limit(CUSTOMERS_PAGE_SIZE)
        )
      );
      if (auth.currentUser?.uid !== uid) return;
      const nextPage: UserProfile[] = [];
      snap.forEach((d) => {
        nextPage.push({ ...(d.data() as Omit<UserProfile, 'uid'>), uid: d.id });
      });
      olderUsersPageRef.current = mergePaginatedUsers(
        [],
        olderUsersPageRef.current,
        nextPage
      );
      customersCursorRef.current =
        snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      setHasMoreCustomers(snap.docs.length >= CUSTOMERS_PAGE_SIZE);
      setRegisteredUsers(
        mergePaginatedUsers(
          staffUsersRef.current,
          liveUsersPageRef.current,
          olderUsersPageRef.current
        )
      );
    } catch (err) {
      logFirestoreFailure(err, OperationType.LIST, 'users(loadMore)');
    } finally {
      setLoadingMoreCustomers(false);
    }
  };

  const clearAllOrders = async (): Promise<{ ok: boolean; message: string }> => {
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      if (currentUser?.role !== 'admin') {
        return {
          ok: false,
          message: 'Only admins can reset the shared queue on every device.',
        };
      }
      try {
        // Delete orders and slots in bounded WriteBatch chunks instead of individual RPCs.
        let hasMoreToDelete = true;
        while (hasMoreToDelete) {
          const [orderSnap, slotSnap] = await Promise.all([
            getDocs(query(collection(db, 'orders'), limit(200))),
            getDocs(query(collection(db, 'slots'), limit(200))),
          ]);
          const allRefs = [...orderSnap.docs.map((d) => d.ref), ...slotSnap.docs.map((d) => d.ref)];
          if (allRefs.length === 0) {
            hasMoreToDelete = false;
            break;
          }
          for (const chunk of chunkArray(allRefs)) {
            const batch = writeBatch(db);
            for (const ref of chunk) {
              batch.delete(ref);
            }
            await batch.commit();
          }
          if (orderSnap.docs.length < 200 && slotSnap.docs.length < 200) {
            hasMoreToDelete = false;
          }
        }
      } catch (err) {
        logFirestoreFailure(err, OperationType.DELETE, 'orders');
        return {
          ok: false,
          message: 'Could not clear the shared queue — check your connection and try again.',
        };
      }
    }
    liveOrdersPageRef.current = [];
    olderOrdersPageRef.current = [];
    ordersCursorRef.current = null;
    setHasMoreOrders(false);
    setOrders([]);
    setSlotBookings({});
    setReadyBannerOrder(null);
    previousStatusMapRef.current = {};
    notifiedReadyOrderIdsRef.current.clear();
    return { ok: true, message: 'Cleared all orders — queue reset to 0 orders on every device.' };
  };

  const sendTestOrderReadyPush = async () => {
    if (getBrowserPushPermission() === 'default') {
      const perm = await enableBrowserPushNotifications();
      setPushPermission(perm);
    }
    const sampleOrder: CanteenOrder =
      myOrders.find((o) => o.status === 'ready' || o.status === 'preparing' || o.status === 'placed') ||
      myOrders[0] || {
        id: 'ord_demo_push',
        userId: currentUser?.uid || 'demo_customer_uid',
        userEmail: currentUser?.email || 'ananya.r@snpsu.edu.in',
        userName: currentUser?.fullName || 'Ananya Krishnan',
        studentStaffId: currentUser?.studentStaffId || 'CS23B018',
        tokenNumber: 101,
        dateStr: getTodayDateStr(),
        orderType: 'takeaway',
        tableNumber: '',
        slotTime: '12:30',
        slotId: 'slot_demo',
        items: [
          {
            itemId: 'item_masala_dosa',
            name: 'Benne Masala Dosa',
            price: 55,
            quantity: 1,
            isVeg: true,
            prepTimeMinutes: 8,
          },
        ],
        subtotal: 55,
        discount: 3,
        totalAmount: 52,
        status: 'ready',
        paymentMode: 'test',
        paymentId: `test_demo_${Date.now().toString().slice(-8)}`,
        refundStatus: 'none',
        maxPrepTimeMinutes: 8,
        readyAtMs: Date.now(),
        createdAtMs: Date.now() - 300_000,
        updatedAtMs: Date.now(),
      };

    setReadyBannerOrder({ ...sampleOrder, status: 'ready' });
    await sendOrderReadyBrowserPushNotification(sampleOrder);
  };

  const refreshPendingPaidOrders = async () => {
    if (!isLiveFirebaseSyncActive || !auth.currentUser) return;
    try {
      const res = await authorizedFetch('/api/orders/pending-sync', { method: 'GET' });
      if (!res.ok) return;
      const data = (await res.json().catch(() => ({}))) as { pending?: PendingPaidOrderSync[] };
      if (!Array.isArray(data.pending)) return;
      setPendingPaidOrders((prev) => {
        const merged = new Map<string, PendingPaidOrderSync>();
        for (const item of data.pending!) {
          if (item && item.orderId) merged.set(item.orderId, item);
        }
        for (const local of prev) {
          if (local && local.orderId && !merged.has(local.orderId)) {
            merged.set(local.orderId, local);
          }
        }
        return Array.from(merged.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
      });
    } catch {
      // ignore transient network errors during background sync check
    }
  };

  useEffect(() => {
    if (
      !isLiveFirebaseSyncActive ||
      !firebaseProfile?.uid ||
      auth.currentUser?.uid !== firebaseProfile.uid
    ) {
      return;
    }
    void refreshPendingPaidOrders();
    const draft = readActiveGatewayDraft();
    if (!draft || draft.userId !== firebaseProfile.uid || pendingGatewaySession) return;
    let active = true;
    void authorizedFetch(`/api/gateway/sessions/${encodeURIComponent(draft.sessionId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: { session?: SaptienPaySessionPublic }) => {
        if (!active || !data?.session) return;
        const sess = data.session;
        if (sess.status === 'PENDING' && sess.expiresAtMs > Date.now()) {
          setPendingGatewaySession(sess);
        } else if (sess.status === 'PAID') {
          void promoteRestoredPaidSession(sess);
        } else {
          clearActiveGatewayDraft();
        }
      })
      .catch(() => {
        // Keep draft only briefly on transient network errors; 15-min expiry cleans up stale entries.
      });
    return () => {
      active = false;
    };
  }, [isLiveFirebaseSyncActive, firebaseProfile?.uid]);

  const dismissPendingPaidOrder = async (orderId: string) => {
    setPendingPaidOrders((prev) => prev.filter((r) => r.orderId !== orderId));
    if (isLiveFirebaseSyncActive && auth.currentUser) {
      await authorizedFetch(`/api/orders/pending-sync/${encodeURIComponent(orderId)}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => null);
    }
  };

  const retryPendingPaidOrder = async (
    orderId: string,
    overrideRecord?: PendingPaidOrderSync
  ): Promise<CanteenOrder | null> => {
    const record = overrideRecord || pendingPaidOrders.find((r) => r.orderId === orderId);
    if (!record || !isLiveFirebaseSyncActive || !auth.currentUser) return null;
    if (auth.currentUser.uid !== record.userId) {
      throw new Error('Only the customer who paid can auto-resubmit this order from their device.');
    }

    setRetryingPaidOrderId(orderId);
    try {
      const candidateSlots = [
        slots.find((s) => s.slotId === record.slotId) || {
          slotId: record.slotId,
          dateStr: record.dateStr,
          timeStr: record.slotTime,
          label: record.slotTime,
          bookedCount: 0,
          capacity: settings.ordersPerSlot || 4,
          isFull: false,
          isPastCutoff: false,
          loadRatio: 0,
          qualifiesForQuietDiscount: false,
          discountAmount: record.discount,
        },
        ...slots.filter((s) => s.slotId !== record.slotId && !s.isFull),
      ];

      let committedOrder: CanteenOrder | null = null;
      let lastErr: unknown = null;
      const nowMs = Date.now();

      for (const slotCandidate of candidateSlots) {
        try {
          committedOrder = await runTransaction(db, async (tx) => {
            const orderRef = doc(db, 'orders', record.orderId);
            const existingSnap = await tx.get(orderRef);
            if (existingSnap.exists()) {
              return { id: existingSnap.id, ...(existingSnap.data() as Omit<CanteenOrder, 'id'>) };
            }

            const slotRef = doc(db, 'slots', slotCandidate.slotId);
            const counterRef = doc(db, 'counters', record.dateStr);
            const [slotSnap, counterSnap] = await Promise.all([
              tx.get(slotRef),
              tx.get(counterRef),
            ]);

            const existingSlotData = slotSnap.exists() ? slotSnap.data() : null;
            const currentBooked = existingSlotData
              ? Math.max(0, Math.floor(Number(existingSlotData.bookedCount || 0)))
              : 0;
            const existingCap =
              existingSlotData &&
              Number(existingSlotData.capacity) >= 1 &&
              Number(existingSlotData.capacity) <= 100
                ? Math.floor(Number(existingSlotData.capacity))
                : 0;
            const configuredCap = Math.min(100, Math.max(1, Math.floor(Number(settings.ordersPerSlot || 4))));
            const slotCapacity = existingCap > 0 ? existingCap : configuredCap;
            if (currentBooked >= slotCapacity) {
              throw new Error('Slot just filled up');
            }

            if (existingSlotData) {
              tx.update(slotRef, { bookedCount: currentBooked + 1, updatedAt: nowMs });
            } else {
              tx.set(slotRef, {
                slotId: slotCandidate.slotId,
                dateStr: slotCandidate.dateStr || record.dateStr,
                timeStr: slotCandidate.timeStr,
                bookedCount: 1,
                capacity: slotCapacity,
                updatedAt: nowMs,
              });
            }

            const existingCounterData = counterSnap.exists() ? counterSnap.data() : null;
            const rawLastToken = existingCounterData
              ? Math.floor(Number(existingCounterData.lastToken || 0))
              : 0;
            const nextToken = !existingCounterData
              ? 101
              : Math.min(99999, Math.max(101, rawLastToken + 1));
            if (!existingCounterData) {
              tx.set(counterRef, { dateStr: record.dateStr, lastToken: 101, updatedAt: nowMs });
            } else if (typeof existingCounterData.dateStr === 'string' && rawLastToken >= 100) {
              tx.update(counterRef, { lastToken: nextToken, updatedAt: nowMs });
            } else {
              tx.set(counterRef, { dateStr: record.dateStr, lastToken: nextToken, updatedAt: nowMs });
            }

            const orderDoc: Omit<CanteenOrder, 'id'> = {
              userId: auth.currentUser!.uid,
              userEmail: record.userEmail,
              userName: record.userName,
              studentStaffId: record.studentStaffId,
              tokenNumber: nextToken,
              dateStr: record.dateStr,
              orderType: record.orderType,
              tableNumber: record.tableNumber,
              slotTime: slotCandidate.timeStr,
              slotId: slotCandidate.slotId,
              items: record.items,
              subtotal: record.subtotal,
              discount: record.discount,
              totalAmount: record.totalAmount,
              status: 'placed',
              paymentMode: record.paymentMode,
              paymentId: record.paymentId,
              ...(record.upiUtr ? { upiUtr: record.upiUtr } : {}),
              paymentVerificationStatus: record.paymentVerificationStatus,
              ...(record.paymentChannelLabel ? { paymentChannelLabel: record.paymentChannelLabel } : {}),
              ...(record.merchantUpiId ? { merchantUpiId: record.merchantUpiId } : {}),
              refundStatus: 'none',
              maxPrepTimeMinutes: record.maxPrepTimeMinutes,
              createdAtMs: record.createdAtMs,
              updatedAtMs: nowMs,
            };
            tx.set(orderRef, orderDoc);
            return { id: record.orderId, ...orderDoc };
          });
          if (committedOrder) break;
        } catch (err) {
          lastErr = err;
          if (err instanceof Error && err.message.includes('Slot just filled up')) continue;
          throw err;
        }
      }

      if (!committedOrder) {
        throw lastErr || new Error('All pickup slots are currently full. Please contact the counter.');
      }

      setOrders((prev) =>
        prev.some((o) => o.id === committedOrder!.id) ? prev : [committedOrder!, ...prev]
      );
      setCart({});
      await dismissPendingPaidOrder(orderId);
      return committedOrder;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Retry failed.';
      setPendingPaidOrders((prev) =>
        prev.map((r) =>
          r.orderId === orderId ? { ...r, lastError: msg.slice(0, 240), attempts: r.attempts + 1 } : r
        )
      );
      throw err;
    } finally {
      setRetryingPaidOrderId(null);
    }
  };
  retryPendingPaidOrderRef.current = retryPendingPaidOrder;

  const syncStatus: 'live' | 'error' | 'demo' | 'signed-out' = firebaseProfile
    ? syncError
      ? 'error'
      : 'live'
    : currentUser
      ? 'demo'
      : 'signed-out';
  const syncMessage: string | null = firebaseProfile
    ? syncError
    : currentUser
      ? 'Demo mode — orders stay on this device and are not sent to the kitchen website.'
      : null;

  return (
    <CanteenContext.Provider
      value={{
        themePreference,
        effectiveTheme,
        setThemePreference,
        themePalette,
        setPreviewPalette,
        setPaletteOverride,
        layoutMode,
        effectiveLayout,
        setLayoutMode,
        activePortal,
        navigateToPortal,
        isLiveFirebaseSyncActive,
        currentUser,
        firebaseProfile,
        syncStatus,
        syncMessage,
        ordersLoading,
        ordersSyncing,
        syncOrdersNow,
        studentsOnline: presenceSummary.total,
        presenceSummary,
        feedbackPromptOrder,
        openOrderFeedbackModal,
        closeOrderFeedbackModal,
        submitOrderFeedback,
        authLoading,
        authError,
        clearAuthError,
        loginWithEmail,
        signupWithEmail,
        loginWithGoogle,
        requestPasswordReset,
        firebaseEmailVerified,
        resendVerificationEmail,
        logout,
        updateOwnProfile,
        updateOwnGender,
        menu,
        menuLoading,
        settings,
        merchantPayout,
        updateSettings,
        saveMerchantCollectionSetup,
        saveMenuItem,
        updateMenuItemPhoto,
        deleteMenuItem,
        toggleMenuItemAvailability,
        updateMenuItemInventory,
        adjustMenuItemInventory,
        syncOfficialMenu,
        slots,
        rushMeter,
        slotBookings,
        orderRateLimit,
        pendingGatewaySession,
        completePendingGatewaySession,
        cancelPendingGatewaySession,
        wallet,
        walletTxns,
        walletLoading,
        walletError,
        lookupUserWallet,
        topUpCustomerWallet,
        refundOrderToWallet,
        cart,
        setItemQuantity,
        clearCart,
        orderAgainFromPastOrder,
        placeOrder,
        orders,
        myOrders,
        hasMoreOrders,
        loadingMoreOrders,
        loadMoreOrders,
        readyBannerOrder,
        dismissReadyBanner: () => setReadyBannerOrder(null),
        pendingPaidOrders,
        retryingPaidOrderId,
        retryPendingPaidOrder,
        dismissPendingPaidOrder,
        refreshPendingPaidOrders,
        pushPermission,
        pushAlertsEnabled,
        enableBrowserPushNotifications,
        togglePushAlertsEnabled,
        sendTestOrderReadyPush,
        cancelCustomerOrder,
        advanceKitchenOrderStatus,
        verifyOrderPaymentUtr,
        rejectKitchenOrderWithRefund,
        simulateOrderAgedReadyForNoShow,
        clearAllOrders,
        registeredUsers,
        hasMoreCustomers,
        loadingMoreCustomers,
        loadMoreCustomers,
        updateUserRoleByEmail,
        addStaffMember,
        removeStaffMember,
      }}
    >
      {children}
    </CanteenContext.Provider>
  );
};

export function useCanteen() {
  const ctx = useContext(CanteenContext);
  if (!ctx) {
    throw new Error('useCanteen must be used within a CanteenProvider');
  }
  return ctx;
}

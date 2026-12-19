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
import { authorizedFetch } from '../utils/apiClient';
import {
  validateUpiId,
  type MerchantPayoutAccount,
  type SaptienPaySessionPublic,
} from '../utils/saptienPayLogic';
import { INITIAL_CANTEEN_SETTINGS, SEED_SOUTH_INDIAN_MENU } from '../data/seedMenu';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  buildPortalRelativeUrl,
  calculateRushMeter,
  canUserAccessPortal,
  chunkArray,
  computeAuthoritativeOrderSnapshot,
  CUSTOMERS_PAGE_SIZE,
  DEFAULT_ADMIN_CREDENTIALS,
  DEFAULT_KITCHEN_CREDENTIALS,
  describeFirebaseAuthError,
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
  formatMinutesToTimeStr,
  generatePickupSlots,
  getTodayDateStr,
  isOrderExpiredNoShow,
  isValidCollegeEmail,
  resolveEffectiveLayoutRatio,
  resolveEffectiveTheme,
  resolvePortalFromPath,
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
  type RushMeterResult,
  type SlotInfo,
  type ThemePreference,
  type UserRole,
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
}

interface CanteenContextValue {
  // Theme Mode (System Default, Light, Dark)
  themePreference: ThemePreference;
  effectiveTheme: 'light' | 'dark';
  setThemePreference: (theme: ThemePreference) => void;

  // Layout Ratio Mode (Auto, Phone 9:16, Laptop Widescreen Split)
  layoutMode: LayoutRatioMode;
  effectiveLayout: 'phone' | 'laptop';
  setLayoutMode: (mode: LayoutRatioMode) => void;

  // Portal Routing (3 Separate Websites)
  activePortal: CanteenPortal;
  navigateToPortal: (portal: CanteenPortal) => void;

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
    studentStaffId: string
  ) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  quickDemoLogin: (role: UserRole) => void;
  requestPasswordReset: (email: string) => Promise<{ ok: boolean; message: string }>;
  logout: () => Promise<void>;
  updateOwnProfile: (fullName: string, studentStaffId: string) => Promise<void>;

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

  // Slots, Rush Meter & Per-Hour / Per-30-Min Order Rate Limit
  slots: SlotInfo[];
  rushMeter: RushMeterResult;
  slotBookings: Record<string, number>;
  orderRateLimit: OrderRateLimitStatus;

  // SaptienPay Built-in Payment Gateway Checkout Modal State
  pendingGatewaySession: SaptienPaySessionPublic | null;
  completePendingGatewaySession: (paidSession: SaptienPaySessionPublic) => void;
  cancelPendingGatewaySession: () => void;

  // Cart & Ordering
  cart: Record<string, number>;
  setItemQuantity: (itemId: string, qty: number) => void;
  clearCart: () => void;
  orderAgainFromPastOrder: (order: CanteenOrder) => { addedCount: number; skippedNames: string[] };
  placeOrder: (params: {
    orderType: OrderType;
    tableNumber: string;
    slotId: string;
    paymentChannel?: 'saptienpay' | 'cashfree' | 'test';
  }) => Promise<CanteenOrder>;

  // Orders, Kitchen Queue & Browser Push Notifications
  orders: CanteenOrder[];
  myOrders: CanteenOrder[];
  hasMoreOrders: boolean;
  loadingMoreOrders: boolean;
  loadMoreOrders: () => Promise<void>;
  readyBannerOrder: CanteenOrder | null;
  dismissReadyBanner: () => void;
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
  stepActiveOrderDemoStage: (orderId: string) => void;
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

  const currentUser = firebaseProfile ?? portalUsers[activePortal];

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
  const [isFirebaseConnectedUser, setIsFirebaseConnectedUser] = useState<boolean>(false);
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
  isFirebaseConnectedUserRef.current = isFirebaseConnectedUser;

  const logFirestoreFailure = (err: unknown, op: OperationType, path: string | null) => {
    try {
      handleFirestoreError(err, op, path);
    } catch {
      // handleFirestoreError already logs structured FirestoreErrorInfo JSON
    }
  };

  const [menu, setMenu] = useState<MenuItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.MENU);
      if (saved) {
        const parsed = JSON.parse(saved) as MenuItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const existingIds = new Set(parsed.map((m) => m.id));
          const missingSeeds = SEED_SOUTH_INDIAN_MENU.filter((s) => !existingIds.has(s.id));
          return [...parsed, ...missingSeeds];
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

  const completePendingGatewaySession = (paidSession: SaptienPaySessionPublic) => {
    setPendingGatewaySession(null);
    const resolver = gatewayCheckoutResolverRef.current;
    gatewayCheckoutResolverRef.current = null;
    resolver?.resolve(paidSession);
  };

  const cancelPendingGatewaySession = () => {
    setPendingGatewaySession(null);
    const resolver = gatewayCheckoutResolverRef.current;
    gatewayCheckoutResolverRef.current = null;
    resolver?.reject(
      new Error('Payment cancelled — you have not been charged and no order was placed.')
    );
  };
  const notifiedReadyOrderIdsRef = useRef<Set<string>>(new Set());
  const promptedFeedbackOrderIdsRef = useRef<Set<string>>(new Set());
  const [clockTick, setClockTick] = useState<number>(Date.now());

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

  // Persist demo-only local state. When signed into Firebase, never write
  // shared PII (users, orders) to localStorage so campus shared terminals stay clean.
  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    try {
      localStorage.setItem(STORAGE_KEYS.USERS_LIST, JSON.stringify(registeredUsers));
    } catch {
      // ignore
    }
  }, [registeredUsers, isFirebaseConnectedUser]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.MENU, JSON.stringify(menu));
    } catch {
      // ignore
    }
  }, [menu]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    try {
      localStorage.setItem(STORAGE_KEYS.SLOTS, JSON.stringify(slotBookings));
    } catch {
      // ignore
    }
  }, [slotBookings, isFirebaseConnectedUser]);

  useEffect(() => {
    if (isFirebaseConnectedUser) return;
    try {
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));
    } catch {
      // ignore
    }
  }, [orders, isFirebaseConnectedUser]);

  const firestoreMenuIdsRef = useRef<Set<string>>(new Set());
  const menuSeededRef = useRef<boolean>(false);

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
      category: item.category || defaultSeed?.category || 'Dosa & Idli',
      photo: (item.photo || defaultSeed?.photo || SEED_SOUTH_INDIAN_MENU[0].photo).slice(0, 15000),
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
  // Firebase account. Used by the auth listener and the login/signup flows.
  const loadOrCreateFirebaseProfile = async (fbUser: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
  }): Promise<UserProfile> => {
    const cleanEmail = (fbUser.email || '').toLowerCase().trim();
    const isOwnerEmail = cleanEmail === BOOTSTRAPPED_ADMIN_EMAIL;
    const isDefaultKitchenEmail = cleanEmail === 'chef.murugan@snpsu.edu.in';
    const fallbackProfile = (): UserProfile => ({
      uid: fbUser.uid,
      email: cleanEmail || 'student@college.edu',
      fullName:
        (fbUser.displayName || (isDefaultKitchenEmail ? 'Chef Murugan S' : 'Campus Student')).trim() ||
        'Campus Student',
      studentStaffId: isOwnerEmail
        ? 'SAP-ADM-001'
        : isDefaultKitchenEmail
          ? 'SAP-KIT-101'
          : 'CAMPUS-ID',
      role: isOwnerEmail ? 'admin' : isDefaultKitchenEmail ? 'kitchen' : 'customer',
    });
    try {
      const userDocRef = doc(db, 'users', fbUser.uid);
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        const raw = snap.data() as Partial<UserProfile>;
        const rawEmail = (raw.email || cleanEmail || 'student@college.edu').toLowerCase().trim();
        const isOwner = isOwnerEmail || rawEmail === BOOTSTRAPPED_ADMIN_EMAIL;
        const isKitchen = isDefaultKitchenEmail || rawEmail === 'chef.murugan@snpsu.edu.in';
        const normalized: UserProfile = {
          uid: fbUser.uid,
          email: rawEmail,
          fullName: (raw.fullName || fbUser.displayName || 'Campus Student').trim() || 'Campus Student',
          studentStaffId:
            (
              raw.studentStaffId ||
              (isOwner ? 'SAP-ADM-001' : isKitchen ? 'SAP-KIT-101' : 'CAMPUS-ID')
            ).trim() || 'CAMPUS-ID',
          role: isOwner ? 'admin' : raw.role && raw.role !== 'customer' ? raw.role : isKitchen ? 'kitchen' : raw.role || 'customer',
        };
        if (
          raw.role !== normalized.role ||
          !raw.uid ||
          !raw.email ||
          !raw.fullName ||
          !raw.studentStaffId
        ) {
          void setDoc(userDocRef, normalized).catch(() => {});
        }
        return normalized;
      }
      const newProfile = fallbackProfile();
      await setDoc(userDocRef, newProfile);
      return newProfile;
    } catch (err) {
      // Never grant staff roles from a failed read — safe fallback, log for debugging.
      console.error('Could not load user profile from Firestore:', err);
      return fallbackProfile();
    }
  };

  // Listen to real Firebase Auth state — the ONLY source of sessions.
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setIsFirebaseConnectedUser(false);
        setFirebaseProfile(null);
        setFirebaseEmailVerified(null);
        setMerchantPayout(null);
        setOrdersLoading(false);
        return;
      }
      setFirebaseEmailVerified(Boolean(fbUser.emailVerified));
      const profile = await loadOrCreateFirebaseProfile(fbUser);
      setFirebaseProfile(profile);
      setPortalUsers({ order: null, kitchen: null, admin: null, gateway: null });
      setIsFirebaseConnectedUser(true);
    });
    return () => unsub();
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
    if (!isFirebaseConnectedUser || !auth.currentUser) return;
    const uid = auth.currentUser.uid;
    const userEmail = (auth.currentUser.email || '').toLowerCase();

    const menuUnsub = onSnapshot(
      query(collection(db, 'menu'), limit(100)),
      (snap) => {
        const items: MenuItem[] = [];
        const docIds = new Set<string>();
        snap.forEach((docSnap) => {
          docIds.add(docSnap.id);
          items.push({ id: docSnap.id, ...(docSnap.data() as Omit<MenuItem, 'id'>) });
        });
        firestoreMenuIdsRef.current = docIds;

        // Only admins can create menu documents under firestore.rules.
        // Batch missing seed items into a single atomic WriteBatch instead of 24 writes.
        const isAdminForSeed =
          firebaseProfile?.role === 'admin' || userEmail === BOOTSTRAPPED_ADMIN_EMAIL;
        const missingSeeds = SEED_SOUTH_INDIAN_MENU.filter((s) => !docIds.has(s.id));
        if (missingSeeds.length > 0 && !menuSeededRef.current && auth.currentUser && isAdminForSeed) {
          menuSeededRef.current = true;
          void (async () => {
            for (const chunk of chunkArray(missingSeeds)) {
              const batch = writeBatch(db);
              for (const seedItem of chunk) {
                batch.set(doc(db, 'menu', seedItem.id), buildFirestoreMenuDoc(seedItem));
              }
              await batch.commit().catch((err) => {
                logFirestoreFailure(err, OperationType.WRITE, 'menu');
              });
            }
          })();
        }

        const mergedMenu =
          items.length > 0
            ? [...items, ...SEED_SOUTH_INDIAN_MENU.filter((s) => !docIds.has(s.id))]
            : SEED_SOUTH_INDIAN_MENU;
        setMenu(mergedMenu);
        setSyncError(null);
      },
      (error) => {
        logFirestoreFailure(error, OperationType.LIST, 'menu');
        setSyncError(describeSyncError(error));
      }
    );

    const settingsUnsub = onSnapshot(
      doc(db, 'settings', 'global'),
      (docSnap) => {
        if (docSnap.exists()) {
          setSettings(docSnap.data() as CanteenSettings);
        }
        setSyncError(null);
      },
      (error) => {
        logFirestoreFailure(error, OperationType.GET, 'settings/global');
        setSyncError(describeSyncError(error));
      }
    );

    const todayStr = getTodayDateStr();
    const slotsUnsub = onSnapshot(
      query(collection(db, 'slots'), where('dateStr', '==', todayStr), limit(100)),
      (snap) => {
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
        logFirestoreFailure(error, OperationType.LIST, 'slots');
        setSyncError(describeSyncError(error));
      }
    );

    const isFirebaseAdmin =
      firebaseProfile?.role === 'admin' || userEmail === BOOTSTRAPPED_ADMIN_EMAIL;
    const isFirebaseStaff = isFirebaseAdmin || firebaseProfile?.role === 'kitchen';
    const orderPageSize = isFirebaseStaff ? STAFF_ORDER_PAGE_SIZE : ORDER_PAGE_SIZE;

    liveOrdersPageRef.current = [];
    olderOrdersPageRef.current = [];
    ordersCursorRef.current = null;
    ordersIndexFallbackRef.current = false;
    setHasMoreOrders(false);
    setOrdersLoading(true);

    let activeOrdersUnsub: (() => void) | null = null;
    const subscribeOrders = (useFallbackWithoutOrderBy: boolean) => {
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
    const profileUnsub = onSnapshot(
      doc(db, 'users', uid),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() as Partial<UserProfile>;
          setFirebaseProfile((prev) => {
            if (!prev) return prev;
            const isOwner =
              (data.email || prev.email || '').toLowerCase().trim() === BOOTSTRAPPED_ADMIN_EMAIL;
            return {
              ...prev,
              ...data,
              uid: docSnap.id,
              email: (data.email || prev.email || 'student@college.edu').toLowerCase().trim(),
              fullName: (data.fullName || prev.fullName || 'Campus Student').trim() || 'Campus Student',
              studentStaffId:
                (data.studentStaffId || prev.studentStaffId || 'CAMPUS-ID').trim() || 'CAMPUS-ID',
              role: isOwner ? 'admin' : data.role || prev.role,
            };
          });
        }
      },
      (error) => {
        logFirestoreFailure(error, OperationType.GET, `users/${uid}`);
      }
    );

    // Admins load the staff roster, paginated directory page 1, and Admin-only bank payout registration.
    let staffUsersUnsub: (() => void) | null = null;
    let directoryUsersUnsub: (() => void) | null = null;
    let payoutUnsub: (() => void) | null = null;

    if (isFirebaseAdmin) {
      staffUsersRef.current = [];
      liveUsersPageRef.current = [];
      olderUsersPageRef.current = [];
      customersCursorRef.current = null;
      setHasMoreCustomers(false);

      staffUsersUnsub = onSnapshot(
        query(collection(db, 'users'), where('role', 'in', ['kitchen', 'admin']), limit(50)),
        (snap) => {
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
          logFirestoreFailure(error, OperationType.LIST, 'users(staff)');
        }
      );

      directoryUsersUnsub = onSnapshot(
        query(collection(db, 'users'), orderBy('email', 'asc'), limit(CUSTOMERS_PAGE_SIZE)),
        (snap) => {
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
          logFirestoreFailure(error, OperationType.LIST, 'users');
        }
      );

      payoutUnsub = onSnapshot(
        doc(db, 'merchant_payout', 'primary'),
        (snap) => {
          if (snap.exists()) {
            setMerchantPayout(snap.data() as MerchantPayoutAccount);
          } else {
            setMerchantPayout(null);
          }
        },
        (error) => {
          logFirestoreFailure(error, OperationType.GET, 'merchant_payout/primary');
        }
      );
    }

    return () => {
      menuUnsub();
      settingsUnsub();
      slotsUnsub();
      activeOrdersUnsub?.();
      profileUnsub();
      staffUsersUnsub?.();
      directoryUsersUnsub?.();
      payoutUnsub?.();
    };
  }, [isFirebaseConnectedUser, firebaseProfile?.uid, firebaseProfile?.role]);

  // ---------------------------------------------------------------------
  // Live presence — "students online now"
  // Each open tab writes a heartbeat doc (own uid + stable per-tab id) every
  // PRESENCE_HEARTBEAT_MS. Students subscribe only to fresh customer presence
  // rows so staff sessions are never exposed to non-staff clients.
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (!isFirebaseConnectedUser || !firebaseProfile?.uid || !auth.currentUser) {
      setPresenceRecords([]);
      return;
    }
    const uid = firebaseProfile.uid;
    const role = firebaseProfile.role;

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
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return; // a backgrounded tab is not ordering right now
      }
      void setDoc(
        presenceRef,
        { userId: uid, portal, role, lastSeenMs: Date.now() },
        { merge: true }
      ).catch((err) => {
        console.warn('Presence heartbeat failed (counter disabled for this tab):', err);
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
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      activePresenceUnsub?.();
      // Announce the tab closed so the counter drops immediately.
      void deleteDoc(presenceRef).catch(() => {});
    };
  }, [isFirebaseConnectedUser, firebaseProfile?.uid, firebaseProfile?.role, activePortal]);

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
      setClockTick(nowMs);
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
    studentStaffId: string
  ) => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();
    const cleanId = studentStaffId.trim().toUpperCase();

    if (!cleanName || !cleanId) {
      setAuthError('Full name and Student/Staff ID are required.');
      return;
    }
    if (!isValidCollegeEmail(cleanEmail)) {
      setAuthError('Please use a valid college email (.edu, .ac.in, or campus domain).');
      return;
    }
    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    setAuthLoading(true);
    try {
      // Server-side campus email allowlist check before creating a Firebase account.
      try {
        const domainRes = await authorizedFetch('/api/auth/validate-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail }),
        });
        if (!domainRes.ok && (domainRes.status === 400 || domainRes.status === 403)) {
          const domainErr = (await domainRes.json().catch(() => ({}))) as { error?: string };
          setAuthError(
            domainErr.error || 'Only approved campus email domains are allowed to register.'
          );
          return;
        }
      } catch {
        // Offline / proxy unavailable: client check above and Firestore rules still enforce the allowlist.
      }

      // Real Firebase account + users/{uid} profile doc. Every new user is a
      // "customer" by default (unless the bootstrapped admin email). No silent
      // local fallback: if Firebase is misconfigured the user sees WHY.
      const assignedRole: UserRole =
        cleanEmail === BOOTSTRAPPED_ADMIN_EMAIL ? 'admin' : 'customer';

      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      const profile: UserProfile = {
        uid: cred.user.uid,
        email: cleanEmail,
        fullName: cleanName,
        studentStaffId: cleanId,
        role: assignedRole,
      };
      await setDoc(doc(db, 'users', cred.user.uid), profile);
      // Verification email: needed for staff promotion and the owner bootstrap.
      await sendEmailVerification(cred.user).catch((err) => {
        console.warn('Verification email could not be sent:', err);
      });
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
    void auth.signOut().catch(() => {});
    setFirebaseProfile(null);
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
        'Please enter your full email address (for example chef.murugan@snpsu.edu.in). Staff IDs are not used for sign-in.'
      );
      return;
    }
    if (!password) {
      setAuthError('Please enter your password.');
      return;
    }
    if (!isValidCollegeEmail(lowerInput)) {
      setAuthError('Please use a valid college email (.edu, .ac.in, or campus domain).');
      return;
    }

    setAuthLoading(true);
    try {
      // Real Firebase Authentication only — there are no local fallback accounts,
      // so a "signed in" session always corresponds to a real, shared identity.
      const cred = await signInWithEmailAndPassword(auth, lowerInput, password);
      const profile = await loadOrCreateFirebaseProfile(cred.user);
      if (!canUserAccessPortal(activePortalRef.current, profile.role)) {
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
    setAuthError(null);
    setAuthLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const email = (cred.user.email || '').toLowerCase();
      if (!isValidCollegeEmail(email)) {
        await signOut(auth);
        setAuthError('Only college emails (.edu / .ac.in) or authorized admin accounts are permitted.');
        return;
      }
      const profile = await loadOrCreateFirebaseProfile(cred.user);
      if (!canUserAccessPortal(activePortalRef.current, profile.role)) {
        await signOut(auth);
        denyPortalAccess(profile);
        return;
      }
      setFirebaseProfile(profile);
    } catch (err: unknown) {
      console.error('Google sign-in failed:', err);
      const code = firebaseErrCode(err);
      setAuthError(
        code ? describeFirebaseAuthError(code) : 'Google sign-in could not complete. Please try again.'
      );
    } finally {
      setAuthLoading(false);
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

  const quickDemoLogin = (role: UserRole) => {
    setAuthError(null);
    if (firebaseProfileRef.current) {
      setAuthError('Sign out of your real account first to explore the demo.');
      return;
    }
    const found = registeredUsers.find((u) => u.role === role);
    const fallback: UserProfile =
      found ||
      (role === 'admin'
        ? sample.initialUsers[3]
        : role === 'kitchen'
          ? sample.initialUsers[2]
          : sample.initialUsers[0]);
    if (!canUserAccessPortal(activePortalRef.current, fallback.role)) {
      setAuthError(
        `Role "${fallback.role.toUpperCase()}" does not have permission for this website.`
      );
      return;
    }
    setPortalUsers((prev) => ({ ...prev, [activePortalRef.current]: fallback }));
  };

  const logout = async () => {
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    setFirebaseProfile(null);
    setIsFirebaseConnectedUser(false);
    setSyncError(null);
    // Clear every demo session and the local data mirrors so a shared device
    // never leaks the previous user's orders/slots to the next person.
    setPortalUsers({ order: null, kitchen: null, admin: null, gateway: null });
    liveOrdersPageRef.current = [];
    olderOrdersPageRef.current = [];
    ordersCursorRef.current = null;
    staffUsersRef.current = [];
    liveUsersPageRef.current = [];
    olderUsersPageRef.current = [];
    customersCursorRef.current = null;
    setHasMoreOrders(false);
    setHasMoreCustomers(false);
    setOrders([]);
    setRegisteredUsers(sample.initialUsers);
    setSlotBookings({});
    setCart({});
    setReadyBannerOrder(null);
    previousStatusMapRef.current = {};
    notifiedReadyOrderIdsRef.current.clear();
    try {
      localStorage.removeItem(STORAGE_KEYS.ORDERS);
      localStorage.removeItem(STORAGE_KEYS.USERS_LIST);
      localStorage.removeItem(STORAGE_KEYS.SLOTS);
    } catch {
      // ignore
    }
  };

  const updateOwnProfile = async (fullName: string, studentStaffId: string) => {
    if (!currentUser) return;
    const cleanName = fullName.trim().slice(0, 120);
    const cleanId = studentStaffId.trim().slice(0, 64);
    if (!cleanName || !cleanId) return;

    // Users can NEVER change their own role; keep currentUser.role immutable here
    const updated: UserProfile = {
      ...currentUser,
      fullName: cleanName,
      studentStaffId: cleanId,
    };
    if (isFirebaseConnectedUser && auth.currentUser) {
      await updateDoc(doc(db, 'users', auth.currentUser.uid), {
        fullName: cleanName,
        studentStaffId: cleanId,
      });
    }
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
    if (currentUser?.role !== 'admin' && currentUser?.role !== 'kitchen') return;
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

    if (isFirebaseConnectedUser && auth.currentUser) {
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

    if (isFirebaseConnectedUser && auth.currentUser) {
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
      price: Math.max(1, Number(item.price) || 20),
      category: item.category,
      photo: item.photo || SEED_SOUTH_INDIAN_MENU[0].photo,
      isVeg: Boolean(item.isVeg),
      description: item.description.trim().slice(0, 400),
      prepTimeMinutes: Math.max(1, Number(item.prepTimeMinutes) || 8),
      available: Boolean(item.available) && finalInventory > 0,
      inventoryCount: finalInventory,
    };

    if (isFirebaseConnectedUser && auth.currentUser) {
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
    const defaultItem = SEED_SOUTH_INDIAN_MENU.find((m) => m.id === itemId);
    const resolvedPhoto = trimmed || defaultItem?.photo || SEED_SOUTH_INDIAN_MENU[0].photo;

    if (isFirebaseConnectedUser && auth.currentUser) {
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
    if (isFirebaseConnectedUser && auth.currentUser) {
      await deleteDoc(doc(db, 'menu', id));
      firestoreMenuIdsRef.current.delete(id);
    }
    setMenu((prev) => prev.filter((m) => m.id !== id));
  };

  const persistMenuItemStockChange = async (
    id: string,
    action:
      | { type: 'set_quantity'; quantity: number }
      | { type: 'adjust_quantity'; delta: number }
      | { type: 'set_availability'; available: boolean }
  ) => {
    if (currentUser?.role !== 'admin' && currentUser?.role !== 'kitchen') return;
    const targetItem =
      menu.find((m) => m.id === id) || SEED_SOUTH_INDIAN_MENU.find((m) => m.id === id);
    if (!targetItem) return;

    const { inventoryCount, available } = computeUpdatedMenuItemStock(targetItem, action);
    const updatedItem: MenuItem = {
      ...targetItem,
      inventoryCount,
      available,
    };

    if (isFirebaseConnectedUser && auth.currentUser) {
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
          'Item ran out of stock — automatic Cashfree refund triggered'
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
   * Creates a Cashfree order and opens the payment window. Only used when the
   * admin switched TEST_MODE off. Returns the gateway payment id when the money
   * is actually captured; throws when the shopper cancels or the gateway fails —
   * in which case NO order is created and the cart is left intact.
   */
  const authorizeCashfreePayment = async (params: {
    orderId: string;
    amount: number;
    customerEmail: string;
    customerName: string;
    customerPhone?: string;
    items?: { itemId: string; quantity: number }[];
    slotId?: string;
  }): Promise<{ paymentId: string; gatewayMode: 'cashfree_api' | 'sandbox_test_ledger' }> => {
    const createRes = await authorizedFetch('/api/cashfree/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: params.orderId,
        amount: params.amount,
        customerEmail: params.customerEmail,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        items: params.items,
        slotId: params.slotId,
        returnUrl:
          typeof window !== 'undefined'
            ? `${window.location.origin}/orders?paid=1&orderId=${encodeURIComponent(params.orderId)}`
            : undefined,
      }),
    });
    const created = await createRes.json().catch(() => ({}));
    if (!createRes.ok) {
      throw new Error(
        typeof created.error === 'string' && created.error
          ? created.error
          : 'Could not start the payment. Please retry in a moment.'
      );
    }

    // Local sandbox (no Cashfree keys configured): simulate a successful payment
    // so the ordering → kitchen → refund flow can still be tested end to end.
    if (created.gatewayMode === 'sandbox_test_ledger' || !created.paymentSessionId) {
      return { paymentId: `test_ledger_${Date.now().toString().slice(-8)}`, gatewayMode: 'sandbox_test_ledger' };
    }

    const { openCashfreeCheckout } = await import('../utils/cashfreeClient');
    const outcome = await openCashfreeCheckout({
      paymentSessionId: String(created.paymentSessionId),
      mode: created.environment === 'production' ? 'production' : 'sandbox',
    });
    if (outcome.error) throw new Error(outcome.error);
    if (outcome.cancelled) {
      throw new Error('Payment cancelled — you have not been charged and no order was placed.');
    }

    // Never trust the browser's word: ask our server, which asks Cashfree.
    const statusRes = await authorizedFetch('/api/cashfree/order-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: params.orderId }),
    });
    const statusData = await statusRes.json().catch(() => ({}));
    if (!statusRes.ok || statusData.orderStatus !== 'PAID') {
      throw new Error(
        typeof statusData.error === 'string' && statusData.error
          ? statusData.error
          : 'We could not confirm the payment with Cashfree. No order was placed — if money was debited it is refunded automatically.'
      );
    }
    const confirmedPaymentId = String(statusData.paymentId || '').trim();
    if (!confirmedPaymentId) {
      throw new Error(
        'Cashfree confirmed the order but returned no payment id, so the order was not saved. If money was debited, quote this order at the counter — it is refunded automatically.'
      );
    }
    return {
      paymentId: confirmedPaymentId,
      gatewayMode: 'cashfree_api',
    };
  };

  const authorizeSaptienPayPayment = async (params: {
    orderId: string;
    amount: number;
    customerEmail: string;
    customerName: string;
    items?: { itemId: string; quantity: number }[];
    slotId?: string;
  }): Promise<{
    paymentId: string;
    sessionId: string;
    gatewayMode: 'saptienpay';
    upiUtr?: string;
    paymentChannelLabel?: string;
    merchantUpiId?: string;
    isTestMode?: boolean;
  }> => {
    const createRes = await authorizedFetch('/api/gateway/sessions', {
      method: 'POST',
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
      }),
    });
    const created = await createRes.json().catch(() => ({}));
    if (!createRes.ok || !created.session) {
      throw new Error(
        typeof created.error === 'string' && created.error
          ? created.error
          : 'Could not initialize SaptienPay Gateway session.'
      );
    }

    const paidSession = await new Promise<SaptienPaySessionPublic>((resolve, reject) => {
      gatewayCheckoutResolverRef.current = { resolve, reject };
      setPendingGatewaySession(created.session as SaptienPaySessionPublic);
    });

    // Never trust client callback alone: verify HMAC signature + PAID status + exact amount with gateway server
    const verifyRes = await authorizedFetch('/api/gateway/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: paidSession.sessionId,
        orderId: params.orderId,
        expectedAmount: params.amount,
      }),
    });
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
    paymentChannel?: 'saptienpay' | 'cashfree' | 'test';
  }): Promise<CanteenOrder> => {
    if (!currentUser) {
      throw new Error('Please sign in to place an order.');
    }
    const isDemoSession = !isFirebaseConnectedUser || !auth.currentUser;
    if (isDemoSession && paymentChannel !== 'saptienpay') {
      throw new Error(
        'Demo mode keeps orders on this device only. Sign up or log in with your campus account so the kitchen sees your order instantly on every phone.'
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

    // 1. Server-authoritative quiet-slot discount via /api/calculate-discount.
    let serverDiscount = targetSlot.discountAmount;
    try {
      const discRes = await authorizedFetch('/api/calculate-discount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          upcomingSlots: slots.map((s) => ({
            slotId: s.slotId,
            bookedCount: s.bookedCount,
            capacity: s.capacity,
          })),
          selectedSlotId: resolvedSlotId,
          configuredDiscount: settings.quietSlotDiscount,
        }),
      });
      if (discRes.ok) {
        const discData = await discRes.json();
        serverDiscount = Number(discData.discountAmount || 0);
      }
    } catch {
      serverDiscount = targetSlot.discountAmount;
    }

    // 2. Read authoritative prices from the live server quote (for Firebase users)
    // and fall back to the local snapshot strictly in Demo mode or offline quote failure.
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

    if (!isDemoSession) {
      const quoteRes = await authorizedFetch('/api/orders/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cartLineInputs,
          slotId: resolvedSlotId,
        }),
      }).catch(() => null);

      if (quoteRes) {
        const quoteData = (await quoteRes.json().catch(() => ({}))) as {
          error?: string;
          items?: CanteenOrder['items'];
          subtotal?: number;
          discount?: number;
          totalAmount?: number;
          maxPrepTimeMinutes?: number;
        };
        if (!quoteRes.ok) {
          if (quoteRes.status >= 400 && quoteRes.status < 500) {
            throw new Error(
              typeof quoteData.error === 'string' && quoteData.error
                ? quoteData.error
                : 'Your order could not be priced against the live menu. Please refresh and retry.'
            );
          }
        } else if (
          Array.isArray(quoteData.items) &&
          quoteData.items.length > 0 &&
          typeof quoteData.subtotal === 'number' &&
          typeof quoteData.totalAmount === 'number'
        ) {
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
        }
      }
    }

    const dateStr = getTodayDateStr();
    const nowMs = Date.now();
    const orderId = `ord_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const paymentId = `test_pay_${nowMs.toString().slice(-6)}`;

    // 0. Money first, after the slot is resolved so an already-full slot is never charged.
    let settledPaymentId = paymentId;
    let settledSessionId = '';
    let settledPaymentMode: 'test' | 'cashfree' | 'saptienpay' = settings.testMode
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
      });
      settledPaymentId = spAuth.paymentId;
      settledSessionId = spAuth.sessionId;
      settledPaymentMode = 'saptienpay';
      settledUpiUtr = spAuth.upiUtr;
      settledPaymentChannelLabel = spAuth.paymentChannelLabel;
      settledMerchantUpiId = spAuth.merchantUpiId || settledMerchantUpiId;
      settledVerificationStatus = spAuth.isTestMode === false || Boolean(spAuth.upiUtr)
        ? 'pending_utr'
        : 'sandbox';
      paymentWasCaptured = true;
    } else if (requestedChannel === 'cashfree' && !settings.testMode) {
      const authPayment = await authorizeCashfreePayment({
        orderId,
        amount: snapshot.totalAmount,
        customerEmail: currentUser.email,
        customerName: currentUser.fullName,
        items: cartLineInputs,
        slotId: resolvedSlotId,
      });
      settledPaymentId = authPayment.paymentId;
      settledPaymentMode = authPayment.gatewayMode === 'cashfree_api' ? 'cashfree' : 'test';
      settledVerificationStatus = settledPaymentMode === 'cashfree' ? 'pending_utr' : 'sandbox';
      paymentWasCaptured = true;
    }

    // Bind payment verification to the server before committing any live Firebase order.
    if (!isDemoSession) {
      const verifyOrderRes = await authorizedFetch('/api/orders/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentMode: settledPaymentMode,
          paymentId: settledPaymentId,
          orderId,
          sessionId: settledSessionId,
          expectedAmount: snapshot.totalAmount,
        }),
      }).catch(() => null);

      if (verifyOrderRes && !verifyOrderRes.ok && verifyOrderRes.status < 500) {
        const verifyErr = (await verifyOrderRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          verifyErr.error || 'Payment verification failed. No order was placed.'
        );
      }
    }

    // In Demo Mode with SaptienPay Gateway, keep order local to this device after real gateway capture
    if (isDemoSession) {
      const demoToken = 101 + orders.length;
      const demoOrder: CanteenOrder = {
        id: orderId,
        userId: currentUser.uid,
        userEmail: currentUser.email,
        userName: currentUser.fullName,
        studentStaffId: currentUser.studentStaffId,
        tokenNumber: demoToken,
        dateStr,
        orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
        tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
        slotTime: targetSlot.timeStr,
        slotId: resolvedSlotId,
        items: snapshot.items,
        subtotal: Math.round(snapshot.subtotal),
        discount: Math.round(snapshot.discount),
        totalAmount: Math.round(snapshot.subtotal) - Math.round(snapshot.discount),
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

    const slotDateStr = targetSlot.dateStr || dateStr;

    // 3. Atomic transaction: slot booking + daily token (#101, #102…) + order
    // creation in ONE commit. This is the only path that writes orders, and the
    // shared Firestore listeners push it to every other signed-in device.
    try {
      await runTransaction(db, async (tx) => {
        const slotRef = doc(db, 'slots', resolvedSlotId);
        const counterRef = doc(db, 'counters', dateStr);
        const orderRef = doc(db, 'orders', orderId);

        const [slotSnap, counterSnap] = await Promise.all([
          tx.get(slotRef),
          tx.get(counterRef),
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
        // Non-staff customers must honour existing slot capacity (rules keep capacity immutable for customers),
        // while staff can expand an older slot's capacity if settings.ordersPerSlot increased.
        const slotCapacity =
          existingCap > 0
            ? isStaffBooking
              ? Math.max(existingCap, configuredCap)
              : existingCap
            : configuredCap;
        if (currentBooked >= slotCapacity) {
          throw new Error('Slot just filled up! Another student took the last place.');
        }

        // Daily counter restarts at 101 every day (rules enforce first create
        // == 101 and each update == previous + 1).
        const existingCounterData = counterSnap.exists() ? counterSnap.data() : null;
        const rawLastToken = existingCounterData
          ? Math.floor(Number(existingCounterData.lastToken || 0))
          : 0;

        // Seat accounting must be a MERGE, never a whole-document overwrite: two
        // students booking the same slot simultaneously would otherwise each write
        // their own bookedCount and one seat would vanish.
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
            slotId: resolvedSlotId,
            dateStr: slotDateStr,
            timeStr: targetSlot.timeStr,
            bookedCount: 1,
            capacity: slotCapacity,
            updatedAt: nowMs,
          });
        }

        if (!existingCounterData) {
          assignedToken = 101;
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
          assignedToken = rawLastToken + 1;
          tx.update(counterRef, {
            lastToken: assignedToken,
            updatedAt: nowMs,
          });
        } else if (
          !existingCounterData.dateStr &&
          rawLastToken >= 100 &&
          rawLastToken < 99999
        ) {
          assignedToken = rawLastToken + 1;
          tx.set(counterRef, {
            dateStr,
            lastToken: assignedToken,
            updatedAt: nowMs,
          });
        } else if (isStaffBooking) {
          assignedToken = Math.min(99999, Math.max(101, rawLastToken + 1));
          tx.set(counterRef, {
            dateStr,
            lastToken: assignedToken,
            updatedAt: nowMs,
          });
        } else {
          assignedToken = Math.min(99999, Math.max(101, rawLastToken + 1));
          tx.update(counterRef, {
            lastToken: assignedToken,
            updatedAt: nowMs,
          });
        }

        if (assignedToken > 99999) {
          throw new Error('Daily token limit reached — please contact the canteen counter.');
        }

        const safeUserEmail =
          (currentUser.email || auth.currentUser?.email || 'student@snpsu.edu.in')
            .trim()
            .slice(0, 160) || 'student@snpsu.edu.in';
        const safeUserName =
          (currentUser.fullName || auth.currentUser?.displayName || 'Campus Student')
            .trim()
            .slice(0, 120) || 'Campus Student';
        const safeStudentStaffId =
          (currentUser.studentStaffId || 'CAMPUS-ID').trim().slice(0, 64) || 'CAMPUS-ID';

        const newOrderDoc: Omit<CanteenOrder, 'id'> = {
          userId: auth.currentUser!.uid,
          userEmail: safeUserEmail,
          userName: safeUserName,
          studentStaffId: safeStudentStaffId,
          tokenNumber: assignedToken,
          dateStr,
          orderType: orderType === 'dine_in' ? 'dine_in' : 'takeaway',
          tableNumber: orderType === 'dine_in' ? tableNumber.trim().slice(0, 32) : '',
          slotTime: targetSlot.timeStr,
          slotId: resolvedSlotId,
          items: snapshot.items,
          subtotal: Math.round(snapshot.subtotal),
          discount: Math.round(snapshot.discount),
          totalAmount: Math.round(snapshot.subtotal) - Math.round(snapshot.discount),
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
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        tx.set(orderRef, newOrderDoc);
      });
    } catch (err) {
      const isSlotRace = err instanceof Error && err.message.includes('Slot just filled up');
      if (!isSlotRace) {
        console.error('Order transaction failed:', err);
        logFirestoreFailure(
          err,
          OperationType.WRITE,
          `orders/${orderId} (slot=${resolvedSlotId}, counter=${dateStr}, mode=${settledPaymentMode})`
        );
      }

      // Money was already captured but the order could not be saved (lost
      // connection, slot race). Refund immediately instead of keeping the cash.
      if (paymentWasCaptured) {
        const refundReason = isSlotRace
          ? 'Selected pickup slot just filled up after payment — automatic refund'
          : 'Order could not be saved after payment — automatic refund';
        const refund = await triggerServerCashfreeRefund(
          {
            id: orderId,
            tokenNumber: 0,
            userEmail: currentUser.email,
            totalAmount: snapshot.totalAmount,
            paymentMode: settledPaymentMode,
            paymentId: settledPaymentId,
          } as CanteenOrder,
          refundReason
        );
        throw new Error(
          refund.refundStatus === 'processed'
            ? `Your payment of ₹${snapshot.totalAmount} was refunded (${refund.refundId}) because ${
                isSlotRace ? 'that pickup slot just filled up' : 'the order could not be saved'
              }. Please pick another slot and try again.`
            : `Your payment of ₹${snapshot.totalAmount} could not be refunded automatically (${refund.refundReason}). Please show this message at the counter.`
        );
      }

      if (isSlotRace) {
        throw err;
      }

      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied') {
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
      (currentUser.studentStaffId || 'CAMPUS-ID').trim().slice(0, 64) || 'CAMPUS-ID';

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
      slotTime: targetSlot.timeStr,
      slotId: resolvedSlotId,
      items: snapshot.items,
      subtotal: Math.round(snapshot.subtotal),
      discount: Math.round(snapshot.discount),
      totalAmount: Math.round(snapshot.subtotal) - Math.round(snapshot.discount),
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
    if (isFirebaseConnectedUser && auth.currentUser && canWriteMenuStock) {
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

  const triggerServerCashfreeRefund = async (
    order: CanteenOrder,
    reason: string
  ): Promise<{ refundStatus: 'processed' | 'failed'; refundId: string; refundReason: string }> => {
    const fallbackRefundId = `cf_rfnd_${(order.id || 'order').slice(-6)}_${Date.now().toString().slice(-5)}`;
    const isSaptienPayOrder =
      order.paymentMode === 'saptienpay' || order.paymentId?.startsWith('sp_pay_');
    const isTestOrder =
      isSaptienPayOrder ||
      order.paymentMode === 'test' ||
      settings.testMode ||
      !order.paymentId ||
      order.paymentId.startsWith('test_') ||
      order.paymentId.startsWith('cf_pay_') ||
      order.paymentId.startsWith('local_');
    try {
      const res = await authorizedFetch('/api/cashfree/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          ...(/^\d+$/.test(order.paymentId) ||
          order.paymentId?.startsWith('test_') ||
          order.paymentId?.startsWith('sp_pay_')
            ? { paymentId: order.paymentId }
            : {}),
          paymentMode: order.paymentMode || (settings.testMode ? 'test' : 'saptienpay'),
          tokenNumber: order.tokenNumber,
          customerEmail: order.userEmail,
          refundAmount: order.totalAmount,
          reason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.refundStatus === 'processed') {
        return {
          refundStatus: 'processed',
          refundId: String(data.refundId || fallbackRefundId).slice(0, 128),
          refundReason: reason.slice(0, 400),
        };
      }
      // Static-hosting fallback (HTTP 200 HTML response with no JSON body) or test-mode order
      // where no external live gateway capture exists: settle locally as processed.
      if ((res.ok && !data.refundStatus && !data.error) || isTestOrder) {
        return {
          refundStatus: 'processed',
          refundId: String(data.refundId || fallbackRefundId).slice(0, 128),
          refundReason: reason.slice(0, 400),
        };
      }
      const detail =
        typeof data.error === 'string' && data.error
          ? data.error
          : `refund service returned HTTP ${res.status}`;
      console.error('Refund failed:', detail);
      return {
        refundStatus: 'failed',
        refundId: '',
        refundReason: `${reason} — refund failed (${detail}). Ask the canteen counter to retry.`.slice(0, 400),
      };
    } catch (err) {
      if (isTestOrder) {
        return {
          refundStatus: 'processed',
          refundId: fallbackRefundId,
          refundReason: reason.slice(0, 400),
        };
      }
      console.error('Refund request failed:', err);
      return {
        refundStatus: 'failed',
        refundId: '',
        refundReason: `${reason} — refund service unreachable. Ask the canteen counter to retry.`.slice(0, 400),
      };
    }
  };

  const cancelCustomerOrder = async (
    orderId: string
  ): Promise<{ refundStatus: 'processed' | 'failed'; refundId: string; refundReason: string } | null> => {
    const target = orders.find((o) => o.id === orderId);
    if (!target) return null;
    if (target.status !== 'placed') {
      throw new Error('Orders can only be cancelled before Preparing starts.');
    }

    // Demo (non-Firebase) sessions only own local state.
    if (!isFirebaseConnectedUser || !auth.currentUser) {
      const nowMs = Date.now();
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: 'cancelled' as OrderStatus,
                refundStatus: 'processed' as const,
                refundId: `local_${nowMs}`,
                refundReason: 'Customer cancelled (demo mode)',
                updatedAtMs: nowMs,
              }
            : o
        )
      );
      setSlotBookings((prev) => ({
        ...prev,
        [target.slotId]: Math.max(0, (prev[target.slotId] || 1) - 1),
      }));
      return { refundStatus: 'processed', refundId: `local_${nowMs}`, refundReason: 'Cancelled (demo mode)' };
    }

    // 1. Authoritative pre-check: never refund an order the kitchen already took.
    const orderRef = doc(db, 'orders', orderId);
    const preSnap = await getDoc(orderRef);
    if (!preSnap.exists()) {
      throw new Error('This order no longer exists.');
    }
    if ((preSnap.data() as CanteenOrder).status !== 'placed') {
      throw new Error('This order has already started preparing and can no longer be cancelled.');
    }

    // 2. Refund first so the single order write can carry the REAL refund result.
    const refundInfo = await triggerServerCashfreeRefund(
      target,
      'Customer cancelled before Preparing'
    );

    // 3. One atomic write: cancel the order AND release the slot seat so every
    // device sees the cancellation and the freed capacity together.
    // Rules only let a customer record refundStatus as pending/none/failed — the
    // refund id and final confirmation belong to the server / staff path.
    const nowMs = Date.now();
    const customerRefundStatus: CanteenOrder['refundStatus'] =
      refundInfo.refundStatus === 'processed' ? 'pending' : 'failed';
    const orderCancelPatch = {
      status: 'cancelled' as OrderStatus,
      refundStatus: customerRefundStatus,
      refundReason: refundInfo.refundReason.slice(0, 400),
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
          throw new Error(
            refundInfo.refundStatus === 'processed'
              ? `Your refund (${refundInfo.refundId}) was issued, but the kitchen had already started preparing this order — please show the refund ID at the counter.`
              : 'This order has already started preparing and can no longer be cancelled.'
          );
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
      if (err instanceof Error && err.message.includes('refund')) throw err;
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

    // 4. Local mirror (listeners will confirm the same state).
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'cancelled',
              refundStatus: customerRefundStatus,
              refundReason: refundInfo.refundReason,
              updatedAtMs: nowMs,
            }
          : o
      )
    );
    setSlotBookings((prev) => ({
      ...prev,
      [target.slotId]: Math.max(0, (prev[target.slotId] || 1) - 1),
    }));
    return refundInfo;
  };

  const advanceKitchenOrderStatus = async (orderId: string, nextStatus: OrderStatus) => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') return;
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
    if (isFirebaseConnectedUser && auth.currentUser) {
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
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') return;
    const nowMs = Date.now();
    if (isFirebaseConnectedUser && auth.currentUser) {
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
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') return;
    const target = orders.find((o) => o.id === orderId);
    if (!target) return;
    const isTerminal = ['collected', 'cancelled', 'rejected', 'no_show'].includes(target.status);
    if (isTerminal) {
      throw new Error('This order is already in a terminal state — no refund is needed.');
    }

    const refundInfo = await triggerServerCashfreeRefund(target, reason);
    const nowMs = Date.now();
    const orderRejectPatch = {
      status: 'rejected' as OrderStatus,
      refundStatus: refundInfo.refundStatus,
      refundReason: refundInfo.refundReason.slice(0, 400),
      ...(refundInfo.refundId ? { refundId: refundInfo.refundId.slice(0, 128) } : {}),
      updatedAtMs: nowMs,
    };

    if (isFirebaseConnectedUser && auth.currentUser) {
      // One atomic write: reject the order AND release its slot seat so the
      // freed capacity shows up on every device at once.
      const orderRef = doc(db, 'orders', orderId);
      try {
        await runTransaction(db, async (tx) => {
          const slotRef = doc(db, 'slots', target.slotId);
          const [orderSnap, slotSnap] = await Promise.all([tx.get(orderRef), tx.get(slotRef)]);
          if (orderSnap.exists()) {
            const existingStatus = (orderSnap.data() as CanteenOrder).status;
            if (!['collected', 'cancelled', 'rejected', 'no_show'].includes(existingStatus)) {
              tx.update(orderRef, orderRejectPatch);
            }
          }
          if (slotSnap.exists()) {
            const booked = Number(slotSnap.data().bookedCount || 0);
            if (booked > 0) {
              tx.update(slotRef, { bookedCount: Math.max(0, booked - 1), updatedAt: nowMs });
            }
          }
        });
      } catch {
        try {
          await updateDoc(orderRef, orderRejectPatch);
        } catch (fallbackErr) {
          console.error('Reject order transaction failed:', fallbackErr);
          throw new Error(
            `Could not reject the order${refundInfo.refundStatus === 'processed' ? ` — your refund (${refundInfo.refundId}) WAS issued, so please note it down` : ''}. Check your connection and try again.`
          );
        }
      }
    }

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'rejected',
              refundStatus: refundInfo.refundStatus,
              ...(refundInfo.refundId ? { refundId: refundInfo.refundId } : {}),
              refundReason: refundInfo.refundReason,
              updatedAtMs: nowMs,
            }
          : o
      )
    );

    setSlotBookings((prev) => ({
      ...prev,
      [target.slotId]: Math.max(0, (prev[target.slotId] || 1) - 1),
    }));
    return refundInfo;
  };

  const simulateOrderAgedReadyForNoShow = async (orderId: string) => {
    if (currentUser?.role !== 'kitchen' && currentUser?.role !== 'admin') return;
    const nowMs = Date.now();
    const expiredReadyAt = nowMs - (settings.noShowMinutes + 1) * 60 * 1000;
    const reason = `No-show after ${settings.noShowMinutes} mins in Ready state (no refund)`;

    if (isFirebaseConnectedUser && auth.currentUser) {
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

  const stepActiveOrderDemoStage = (orderId: string) => {
    // Demo-only helper: real status transitions must go through the kitchen
    // actions (advanceKitchenOrderStatus) so they persist for every device.
    if (isFirebaseConnectedUser) return;
    const nowMs = Date.now();
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        const elapsedSec = (nowMs - o.createdAtMs) / 1000;
        if (o.status === 'placed' && elapsedSec < 90) {
          // Move from "About to be accepted" -> "Order accepted"
          return {
            ...o,
            createdAtMs: nowMs - 180 * 1000,
            updatedAtMs: nowMs,
          };
        }
        if (o.status === 'placed') {
          // Move from "Order accepted" -> "Preparing"
          return {
            ...o,
            status: 'preparing',
            updatedAtMs: nowMs - 120 * 1000,
          };
        }
        if (o.status === 'preparing') {
          // Move from "Preparing" -> "Prepared (Ready)"
          const readyOrd: CanteenOrder = {
            ...o,
            status: 'ready',
            readyAtMs: nowMs,
            updatedAtMs: nowMs,
          };
          if (!notifiedReadyOrderIdsRef.current.has(o.id)) {
            notifiedReadyOrderIdsRef.current.add(o.id);
            if (pushAlertsEnabled) {
              void sendOrderReadyBrowserPushNotification(readyOrd);
            } else {
              triggerOrderReadyAlert();
            }
          }
          previousStatusMapRef.current[o.id] = 'ready';
          setReadyBannerOrder(readyOrd);
          return readyOrd;
        }
        if (o.status === 'ready') {
          // Move from "Prepared" -> "Collected"
          return {
            ...o,
            status: 'collected',
            updatedAtMs: nowMs,
          };
        }
        return o;
      })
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
    if (isFirebaseConnectedUser && auth.currentUser) {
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
    if (isFirebaseConnectedUser && auth.currentUser) {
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
    if (target.uid === currentUser.uid) {
      return {
        ok: false,
        message: 'You cannot remove the currently active Admin account you are signed into.',
      };
    }

    // Connected mode: revoke staff access by demoting the REAL account to
    // customer (Firebase Auth accounts cannot be deleted from the client).
    if (isFirebaseConnectedUser && auth.currentUser) {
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

    if (isFirebaseConnectedUser && auth.currentUser) {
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
    try {
      if (isFirebaseConnectedUser && auth.currentUser) {
        const isStaff =
          firebaseProfile?.role === 'admin' ||
          firebaseProfile?.role === 'kitchen' ||
          (auth.currentUser.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
        const pageSize = isStaff ? STAFF_ORDER_PAGE_SIZE : ORDER_PAGE_SIZE;
        let fresh;
        try {
          fresh = await getDocs(
            isStaff
              ? query(collection(db, 'orders'), orderBy('createdAtMs', 'desc'), limit(pageSize))
              : ordersIndexFallbackRef.current
                ? query(collection(db, 'orders'), where('userId', '==', auth.currentUser.uid), limit(pageSize))
                : query(
                    collection(db, 'orders'),
                    where('userId', '==', auth.currentUser.uid),
                    orderBy('createdAtMs', 'desc'),
                    limit(pageSize)
                  )
          );
        } catch (err) {
          if (!isStaff && (err as { code?: string })?.code === 'failed-precondition') {
            ordersIndexFallbackRef.current = true;
            fresh = await getDocs(
              query(collection(db, 'orders'), where('userId', '==', auth.currentUser.uid), limit(pageSize))
            );
          } else {
            throw err;
          }
        }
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
    if (
      !isFirebaseConnectedUser ||
      !auth.currentUser ||
      !ordersCursorRef.current ||
      loadingMoreOrders ||
      !hasMoreOrders
    ) {
      return;
    }
    setLoadingMoreOrders(true);
    try {
      const isStaff =
        firebaseProfile?.role === 'admin' ||
        firebaseProfile?.role === 'kitchen' ||
        (auth.currentUser.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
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
              where('userId', '==', auth.currentUser.uid),
              startAfter(ordersCursorRef.current),
              limit(pageSize)
            )
          : query(
              collection(db, 'orders'),
              where('userId', '==', auth.currentUser.uid),
              orderBy('createdAtMs', 'desc'),
              startAfter(ordersCursorRef.current),
              limit(pageSize)
            );
      const snap = await getDocs(q);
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
      logFirestoreFailure(err, OperationType.LIST, 'orders(loadMore)');
    } finally {
      setLoadingMoreOrders(false);
    }
  };

  const loadMoreCustomers = async () => {
    if (
      !isFirebaseConnectedUser ||
      !auth.currentUser ||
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
    if (isFirebaseConnectedUser && auth.currentUser) {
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
        layoutMode,
        effectiveLayout,
        setLayoutMode,
        activePortal,
        navigateToPortal,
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
        quickDemoLogin,
        requestPasswordReset,
        firebaseEmailVerified,
        resendVerificationEmail,
        logout,
        updateOwnProfile,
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
        slots,
        rushMeter,
        slotBookings,
        orderRateLimit,
        pendingGatewaySession,
        completePendingGatewaySession,
        cancelPendingGatewaySession,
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
        stepActiveOrderDemoStage,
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

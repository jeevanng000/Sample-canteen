import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Camera,
  Check,
  Clock,
  Flame,
  ImagePlus,
  Leaf,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Utensils,
  X,
  Zap,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import { SEED_SOUTH_INDIAN_MENU } from '../data/seedMenu';
import {
  computeAuthoritativeOrderSnapshot,
  evaluateMenuItemInventory,
  evaluateWalletPayment,
  filterAndSortMenuItems,
  formatTime12Hour,
  getMaxOrderableQuantity,
  getRecommendedMenuItemsForGender,
  isValidDishPhotoUrl,
  MENU_CATEGORIES,
  normalizeUserGender,
  resolveMenuItemDietaryBadge,
  sanitizeDishPhotoUrl,
  type MenuItem,
  type OrderType,
} from '../utils/canteenLogic';
import { validateUpiId } from '../utils/saptienPayLogic';
import { PaymentTermsModal } from './PaymentTermsModal';

interface CustomerMenuViewProps {
  onOrderPlaced: () => void;
}

interface MenuDishCardProps {
  item: MenuItem;
  qty: number;
  isStoreOpen: boolean;
  isAdmin: boolean;
  onSetQuantity: (itemId: string, nextQty: number) => void;
  onEditPhoto: (item: MenuItem) => void;
}

const MenuDishCard: React.FC<MenuDishCardProps> = memo(
  ({ item, qty, isStoreOpen, isAdmin, onSetQuantity, onEditPhoto }) => {
    const inventoryStatus = evaluateMenuItemInventory(item);
    const maxOrderableQty = getMaxOrderableQuantity(item);
    const isSoldOut =
      !item.available || inventoryStatus.isOutOfStock || maxOrderableQty <= 0;
    const isAtStockLimit = qty > 0 && qty >= maxOrderableQty;
    const dietaryBadge = resolveMenuItemDietaryBadge(item);

    const badgeStyleClass =
      dietaryBadge === 'Vegan'
        ? 'dietary-badge-vegan'
        : dietaryBadge === 'High Protein'
          ? 'dietary-badge-protein'
          : 'dietary-badge-spicy';

    const BadgeIcon =
      dietaryBadge === 'Vegan'
        ? Leaf
        : dietaryBadge === 'High Protein'
          ? Zap
          : Flame;

    return (
      <article
        data-testid={`menu-card-${item.id}`}
        className={`mac-glass-card menu-card-perf flex items-start justify-between gap-3 rounded-2xl sm:rounded-3xl p-3 sm:p-4 ${
          isSoldOut ? 'opacity-65' : ''
        }`}
      >
        {/* Left Side: Veg/Non-Veg Symbol + Dietary Badge, Dish Title, Price, Description */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              aria-label={item.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-xs border-2 ${
                item.isVeg ? 'border-emerald-600' : 'border-red-600'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                }`}
              />
            </span>
            <span
              className={`text-xs font-bold ${
                item.isVeg ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {item.isVeg ? 'Veg' : 'Non-Veg'}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
              ·
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <Clock className="h-3 w-3" />
              {item.prepTimeMinutes}m
            </span>
            <span
              aria-label={`Dietary badge: ${dietaryBadge}`}
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tracking-tight leading-none whitespace-nowrap ${badgeStyleClass}`}
            >
              <BadgeIcon className="h-2.5 w-2.5 shrink-0" />
              <span>{dietaryBadge}</span>
            </span>
            <span
              data-testid={`menu-item-stock-${item.id}`}
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-tight leading-none whitespace-nowrap tabular-nums ${
                isSoldOut
                  ? 'border border-red-200 bg-red-100 text-red-700'
                  : inventoryStatus.isLowStockWarning
                    ? 'border border-amber-300 bg-amber-100 text-amber-800'
                    : 'border border-slate-200 bg-slate-100 text-slate-600'
              }`}
            >
              {inventoryStatus.isLowStockWarning && (
                <AlertTriangle className="h-2.5 w-2.5 shrink-0 text-amber-600" />
              )}
              <span>
                {isSoldOut
                  ? '0 in stock'
                  : inventoryStatus.isLowStockWarning
                    ? `Only ${inventoryStatus.inventoryCount} left`
                    : `${inventoryStatus.inventoryCount} in stock`}
              </span>
            </span>
          </div>

          <h3 className="mt-1 font-display text-base sm:text-lg font-bold leading-snug text-slate-900">
            {item.name}
          </h3>

          <p className="mt-0.5 font-mono text-base sm:text-lg font-extrabold text-slate-900 tabular-nums">
            ₹{item.price}
          </p>

          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">
            {item.description}
          </p>
        </div>

        {/* Right Side: Square Dish Photo + Edit Pic Button + Overlapping ADD / - 1 + */}
        <div className="relative flex w-26 sm:w-28 shrink-0 flex-col items-center pb-2">
          <div className="relative h-24 w-26 sm:h-26 sm:w-28 overflow-hidden rounded-2xl border border-slate-200 bg-slate-900">
            <img
              src={item.photo}
              alt={item.name}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className={`h-full w-full object-cover ${
                isSoldOut ? 'grayscale' : ''
              }`}
            />

            {isAdmin && (
              <button
                type="button"
                onClick={() => onEditPhoto(item)}
                title={`Edit picture for ${item.name}`}
                aria-label={`Edit picture for ${item.name}`}
                className="absolute top-1.5 right-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-slate-950/75 text-white shadow-xs hover:bg-slate-950 cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
            )}

            {isSoldOut && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/65">
                <span className="rounded-lg bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                  Sold Out
                </span>
              </div>
            )}
          </div>

          <div className="-mt-3.5 z-10 w-24">
            {isSoldOut ? (
              <div className="flex min-h-[38px] w-full items-center justify-center rounded-xl border border-slate-300 bg-slate-100 px-2 py-1 text-center text-xs font-bold text-slate-500">
                Sold Out
              </div>
            ) : qty === 0 ? (
              <button
                type="button"
                data-testid={`add-to-cart-${item.id}`}
                disabled={!isStoreOpen}
                onClick={() => onSetQuantity(item.id, 1)}
                aria-label={`Add ${item.name} to cart`}
                className="swiggy-add-btn flex min-h-[40px] w-full items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-sm font-extrabold tracking-wide disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <span>ADD</span>
                <Plus className="h-4 w-4 stroke-[2.8]" />
              </button>
            ) : (
              <div className="flex min-h-[40px] w-full items-center justify-between rounded-xl bg-emerald-600 px-1 py-1 text-white shadow-md">
                <button
                  type="button"
                  data-testid={`decrease-qty-${item.id}`}
                  onClick={() => onSetQuantity(item.id, qty - 1)}
                  aria-label={`Decrease quantity of ${item.name}`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <Minus className="h-4 w-4 stroke-[2.8]" />
                </button>
                <span
                  data-testid={`item-qty-${item.id}`}
                  className="font-mono text-sm sm:text-base font-extrabold tabular-nums"
                >
                  {qty}
                </span>
                <button
                  type="button"
                  data-testid={`increase-qty-${item.id}`}
                  disabled={qty >= maxOrderableQty}
                  onClick={() => onSetQuantity(item.id, qty + 1)}
                  aria-label={`Increase quantity of ${item.name}`}
                  title={
                    qty >= maxOrderableQty
                      ? `Only ${maxOrderableQty} available in stock`
                      : `Add one more ${item.name}`
                  }
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="h-4 w-4 stroke-[2.8]" />
                </button>
              </div>
            )}
            {isAtStockLimit && (
              <p
                data-testid={`stock-limit-hint-${item.id}`}
                className="mt-1 text-center font-mono text-[10px] font-bold text-amber-700 tabular-nums"
              >
                {inventoryStatus.inventoryCount <= 9
                  ? `Max ${maxOrderableQty} in stock`
                  : `Max ${maxOrderableQty} per order`}
              </p>
            )}
          </div>
        </div>
      </article>
    );
  }
);
MenuDishCard.displayName = 'MenuDishCard';

export const CustomerMenuView: React.FC<CustomerMenuViewProps> = ({ onOrderPlaced }) => {
  const {
    currentUser,
    menu,
    menuLoading,
    settings,
    slots,
    orderRateLimit,
    cart,
    setItemQuantity,
    clearCart,
    placeOrder,
    updateMenuItemPhoto,
    pushPermission,
    pushAlertsEnabled,
    enableBrowserPushNotifications,
    togglePushAlertsEnabled,
    effectiveLayout,
    layoutMode,
    wallet,
    orders,
  } = useCanteen();

  const isPhoneLayout = effectiveLayout === 'phone';

  const [selectedCategory, setSelectedCategory] = useState<'All' | MenuItem['category']>('All');
  const [dietFilter, setDietFilter] = useState<'all' | 'veg' | 'non_veg'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Side Cart Bubble Drawer State (Phone Ratio)
  const [isCartDrawerOpen, setIsCartDrawerOpen] = useState(false);

  useEffect(() => {
    if (!isPhoneLayout && isCartDrawerOpen) {
      setIsCartDrawerOpen(false);
    }
  }, [isPhoneLayout, isCartDrawerOpen]);
  const [orderType, setOrderType] = useState<OrderType>('takeaway');
  const [tableNumber, setTableNumber] = useState('');
  const [selectedSlotId, setSelectedSlotId] = useState<string>('');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [showOfferToast, setShowOfferToast] = useState<boolean>(true);
  const [isPaymentTermsOpen, setIsPaymentTermsOpen] = useState<boolean>(false);
  const [acceptedPaymentTerms, setAcceptedPaymentTerms] = useState<boolean>(true);
  const [paymentChannel, setPaymentChannel] = useState<'saptienpay' | 'wallet' | 'test'>('saptienpay');

  // Dish Picture Editor Modal State
  const [editingPhotoItem, setEditingPhotoItem] = useState<MenuItem | null>(null);
  const [customPhotoInput, setCustomPhotoInput] = useState<string>('');
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);

  // Automatically assign an open slot if none is picked yet or if the picked slot fills up
  useEffect(() => {
    const currentIsUsable =
      selectedSlotId && slots.some((s) => s.slotId === selectedSlotId && !s.isFull);
    if (currentIsUsable) return;
    const preferredSlot =
      slots.find((s) => !s.isFull && s.qualifiesForQuietDiscount) ||
      slots.find((s) => !s.isFull) ||
      slots[0];
    if (preferredSlot && preferredSlot.slotId !== selectedSlotId) {
      setSelectedSlotId(preferredSlot.slotId);
    }
  }, [slots, selectedSlotId]);

  const selectedSlot = useMemo(
    () =>
      slots.find((s) => s.slotId === selectedSlotId) ||
      slots.find((s) => !s.isFull && s.qualifiesForQuietDiscount) ||
      slots.find((s) => !s.isFull) ||
      slots[0] ||
      null,
    [slots, selectedSlotId]
  );

  const filteredMenu = useMemo(
    () =>
      filterAndSortMenuItems(menu, {
        category: selectedCategory,
        dietFilter,
        searchQuery,
        maxPrice: 1000,
        maxPrepTime: 120,
        onlyAvailable: false,
        sortBy: 'featured',
      }),
    [menu, selectedCategory, dietFilter, searchQuery]
  );

  const menuById = useMemo(() => {
    const map = new Map<string, MenuItem>();
    for (const item of menu) {
      map.set(item.id, item);
    }
    return map;
  }, [menu]);

  const userGender = normalizeUserGender(currentUser?.gender);
  const recommendedPicks = useMemo(
    () => getRecommendedMenuItemsForGender(userGender, orders, menu, 4),
    [userGender, orders, menu]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: menu.length };
    for (const item of menu) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [menu]);

  const visibleCategories = useMemo<Array<'All' | MenuItem['category']>>(() => {
    const present = new Set(menu.map((m) => m.category));
    const ordered: Array<'All' | MenuItem['category']> = ['All'];
    for (const cat of MENU_CATEGORIES) {
      if (present.has(cat)) ordered.push(cat);
    }
    for (const cat of present) {
      if (!ordered.includes(cat)) ordered.push(cat);
    }
    return ordered;
  }, [menu]);

  const photoPresetItems = useMemo(() => {
    const seen = new Set<string>();
    const presets: MenuItem[] = [];
    for (const item of SEED_SOUTH_INDIAN_MENU) {
      const key = `${item.category}_${item.isVeg ? 'v' : 'n'}`;
      if (!seen.has(key) && presets.length < 15) {
        seen.add(key);
        presets.push(item);
      }
    }
    return presets;
  }, []);

  const activeSlotDiscount = selectedSlot?.discountAmount ?? 0;

  const cartSummary = useMemo(
    () =>
      computeAuthoritativeOrderSnapshot(
        cart,
        menu,
        activeSlotDiscount
      ),
    [cart, menu, activeSlotDiscount]
  );

  const totalCartItems = useMemo(
    () => cartSummary.items.reduce((sum, item) => sum + item.quantity, 0),
    [cartSummary.items]
  );

  const resetFilters = () => {
    setSelectedCategory('All');
    setDietFilter('all');
    setSearchQuery('');
  };

  const openPhotoEditor = useCallback((item: MenuItem) => {
    setEditingPhotoItem(item);
    setCustomPhotoInput(item.photo.startsWith('data:image/svg') ? '' : item.photo);
    setPhotoUploadError(null);
  }, []);

  const handlePhotoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      setPhotoUploadError('Please choose an image smaller than 2.5 MB.');
      return;
    }
    setPhotoUploadError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomPhotoInput(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSavePhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPhotoItem) return;
    const trimmed = customPhotoInput.trim();
    if (trimmed && !isValidDishPhotoUrl(trimmed)) {
      setPhotoUploadError(
        'Enter a valid https:// image URL, pick a preset, or upload an image file.'
      );
      return;
    }
    setPhotoUploadError(null);
    await updateMenuItemPhoto(editingPhotoItem.id, trimmed);
    setEditingPhotoItem(null);
  };

  const handleResetPhotoToDefault = async () => {
    if (!editingPhotoItem) return;
    const seedDefault = SEED_SOUTH_INDIAN_MENU.find((m) => m.id === editingPhotoItem.id);
    if (seedDefault) {
      await updateMenuItemPhoto(editingPhotoItem.id, seedDefault.photo);
    }
    setEditingPhotoItem(null);
  };

  const executeOrderPlacement = async () => {
    setCheckoutError(null);
    if (!acceptedPaymentTerms) {
      setCheckoutError('Please accept the Payment Terms & Conditions before completing payment.');
      setIsPaymentTermsOpen(true);
      return;
    }
    if (!settings.isOpen) {
      setCheckoutError('Canteen is closed right now. Please order during opening hours.');
      setIsCartDrawerOpen(true);
      return;
    }
    if (orderRateLimit.isLimitReached) {
      setCheckoutError(
        `Kitchen is full for this ${orderRateLimit.windowLabel} (${orderRateLimit.ordersInWindow}/${orderRateLimit.maxOrders} orders). Next slot opens in ~${orderRateLimit.minutesUntilNextSlotFrees} min.`
      );
      setIsCartDrawerOpen(true);
      return;
    }

    const fallbackSlotId =
      selectedSlotId ||
      slots.find((s) => !s.isFull)?.slotId ||
      slots[0]?.slotId ||
      'slot_auto';

    const resolvedChannel: 'saptienpay' | 'wallet' | 'test' =
      paymentChannel === 'test' && !settings.testMode ? 'saptienpay' : paymentChannel;

    setPlacingOrder(true);
    if (resolvedChannel === 'saptienpay') {
      setIsCartDrawerOpen(false);
    }
    try {
      await placeOrder({
        orderType,
        tableNumber,
        slotId: fallbackSlotId,
        paymentChannel: resolvedChannel,
      });
      setIsCartDrawerOpen(false);
      onOrderPlaced();
    } catch (err: unknown) {
      setCheckoutError(err instanceof Error ? err.message : 'Could not place order.');
      setIsCartDrawerOpen(true);
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeOrderPlacement();
  };

  const handlePushPillClick = async () => {
    if (pushPermission === 'default') {
      await enableBrowserPushNotifications();
      return;
    }
    togglePushAlertsEnabled(!pushAlertsEnabled);
  };

  const renderMenuSearchAndCategories = () => (
    <section className="space-y-2.5" aria-label="Menu search and categories">
      <div className={isPhoneLayout ? 'flex flex-col gap-2.5' : 'flex flex-row items-center gap-2.5'}>
        {/* Search Box */}
        <div className="relative flex-1">
          <label htmlFor="menu-search" className="sr-only">
            Search menu items
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
          <input
            id="menu-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Dosa, Idli, Chinese, Biryani, Chaat, Puff, Juice..."
            className="min-h-[44px] w-full rounded-[6px] border border-[#0d0d0e]/16 pr-9 pl-10 text-sm text-[#0d0d0e] placeholder:text-[#71717a] focus:border-[#0d0d0e] focus:outline-hidden"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Simple Veg / Non-Veg Toggle */}
        <div
          role="group"
          aria-label="Dietary preference filter"
          className={`mac-pill-inactive rounded-2xl p-1 ${
            isPhoneLayout ? 'grid grid-cols-3' : 'inline-flex shrink-0'
          }`}
        >
          <button
            type="button"
            aria-pressed={dietFilter === 'all'}
            onClick={() => setDietFilter('all')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap ${
              dietFilter === 'all'
                ? 'mac-pill-active'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>All</span>
          </button>
          <button
            type="button"
            aria-pressed={dietFilter === 'veg'}
            onClick={() => setDietFilter('veg')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap ${
              dietFilter === 'veg'
                ? 'mac-pill-active'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-xs border border-emerald-700 bg-emerald-600"
            />
            <span>Pure Veg</span>
          </button>
          <button
            type="button"
            aria-pressed={dietFilter === 'non_veg'}
            onClick={() => setDietFilter('non_veg')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap ${
              dietFilter === 'non_veg'
                ? 'mac-pill-active'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-xs border border-red-700 bg-red-600"
            />
            <span>Non-Veg</span>
          </button>
        </div>
      </div>

      {/* Category Tabs */}
      <div
        role="tablist"
        aria-label="Menu categories"
        className="flex items-center gap-2 overflow-x-auto pb-1"
      >
        {visibleCategories.map((category) => {
          const active = selectedCategory === category;
          const count = categoryCounts[category] ?? 0;
          return (
            <button
              key={category}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setSelectedCategory(category)}
              className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                active ? 'mac-pill-active' : 'mac-pill-inactive'
              }`}
            >
              <span>{category}</span>
              <span className="font-mono text-xs opacity-75 tabular-nums">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Personalized Gender/Theme Quick Picks */}
      {!searchQuery.trim() &&
        selectedCategory === 'All' &&
        dietFilter === 'all' &&
        recommendedPicks.items.length > 0 && (
          <div className="mac-glass-card rounded-2xl p-3 sm:p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-canteen-accent font-mono text-[10px] font-bold uppercase tracking-[0.14em]">
                  {recommendedPicks.label}
                </p>
                <p className="truncate text-[11px] text-slate-500">
                  {recommendedPicks.subtitle}
                </p>
              </div>
              <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.1em] text-slate-400">
                1-Tap Add
              </span>
            </div>
            <div className="mt-2.5 flex items-center gap-2 overflow-x-auto pb-0.5">
              {recommendedPicks.items.map(({ item, orderCount }) => {
                const qty = cart[item.id] || 0;
                const maxQty = getMaxOrderableQuantity(item);
                const disabled = !settings.isOpen || qty >= maxQty;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setItemQuantity(item.id, qty + 1)}
                    className="mac-pill-inactive inline-flex min-h-[42px] shrink-0 items-center gap-2.5 rounded-xl px-3 py-1.5 text-left transition disabled:opacity-50 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="max-w-[140px] truncate text-xs font-bold text-slate-900">
                        {item.name}
                      </p>
                      <p className="font-mono text-[10px] text-slate-500 tabular-nums">
                        ₹{item.price}
                        {orderCount > 0 ? ` · ${orderCount} ordered` : ''}
                      </p>
                    </div>
                    <span className="mac-pill-active inline-flex h-6 min-w-[24px] items-center justify-center rounded-md px-1.5 font-mono text-[11px] font-bold tabular-nums">
                      {qty > 0 ? qty : '+'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
    </section>
  );

  const renderMenuCardsGrid = () => {
    const gridColsClass = isPhoneLayout ? 'grid-cols-1 gap-2.5' : 'grid-cols-2 gap-3.5';

    if (menuLoading) {
      return (
        <div className={`grid ${gridColsClass}`}>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-36 animate-pulse rounded-3xl border border-slate-200 bg-white p-4"
            />
          ))}
        </div>
      );
    }

    if (filteredMenu.length === 0) {
      return (
        <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center">
          <Utensils className="mx-auto h-10 w-10 text-slate-400 dark:text-slate-500" />
          <h3 className="mt-3 font-display text-lg font-bold text-slate-900">
            No dishes found
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            Try clearing your search or choosing &ldquo;All&rdquo; categories.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 min-h-[44px] rounded-xl bg-slate-900 px-5 py-2 text-sm font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer"
          >
            Show All Dishes
          </button>
        </div>
      );
    }

    const isAdminUser = currentUser?.role === 'admin';

    if (selectedCategory === 'All' && !searchQuery.trim()) {
      const grouped = new Map<MenuItem['category'], MenuItem[]>();
      for (const item of filteredMenu) {
        const list = grouped.get(item.category);
        if (list) list.push(item);
        else grouped.set(item.category, [item]);
      }
      const orderedCats = [
        ...MENU_CATEGORIES.filter((c) => grouped.has(c)),
        ...Array.from(grouped.keys()).filter(
          (c) => !(MENU_CATEGORIES as readonly string[]).includes(c)
        ),
      ];

      return (
        <div className="space-y-6">
          {orderedCats.map((cat) => {
            const items = grouped.get(cat) || [];
            return (
              <section key={cat} aria-label={cat} className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200/80 pb-2 dark:border-slate-700/80">
                  <h2 className="font-display text-base font-extrabold text-slate-900 sm:text-lg">
                    {cat}
                  </h2>
                  <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                    {items.length} {items.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className={`grid ${gridColsClass}`}>
                  {items.map((item) => (
                    <MenuDishCard
                      key={item.id}
                      item={item}
                      qty={cart[item.id] || 0}
                      isStoreOpen={settings.isOpen}
                      isAdmin={isAdminUser}
                      onSetQuantity={setItemQuantity}
                      onEditPhoto={openPhotoEditor}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      );
    }

    return (
      <div className={`grid ${gridColsClass}`}>
        {filteredMenu.map((item) => (
          <MenuDishCard
            key={item.id}
            item={item}
            qty={cart[item.id] || 0}
            isStoreOpen={settings.isOpen}
            isAdmin={isAdminUser}
            onSetQuantity={setItemQuantity}
            onEditPhoto={openPhotoEditor}
          />
        ))}
      </div>
    );
  };

  const renderCartBody = () => {
    if (cartSummary.items.length === 0) {
      return (
        <div className="py-8 text-center">
          <ShoppingBag className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 font-display text-base font-bold text-slate-800">
            Your cart is empty
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Tap <strong className="text-emerald-700">ADD +</strong> on any dish to start an order.
          </p>
          {selectedSlot && (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-xs">
              <p className="font-bold uppercase tracking-wider text-slate-500">Next Pickup Slot</p>
              <p className="mt-1 font-mono font-bold text-slate-900 tabular-nums">
                {formatTime12Hour(selectedSlot.timeStr)} ·{' '}
                <span className="text-emerald-700">
                  {Math.max(0, selectedSlot.capacity - selectedSlot.bookedCount)}/{selectedSlot.capacity} seats left
                </span>
              </p>
            </div>
          )}
        </div>
      );
    }

    return (
      <form id="side-cart-form" onSubmit={handleCheckoutSubmit} className="space-y-4">
        <div className="space-y-2.5">
          {cartSummary.items.map((item) => {
            const liveMenuItem = menuById.get(item.itemId);
            const maxCartQty = liveMenuItem
              ? getMaxOrderableQuantity(liveMenuItem)
              : item.quantity;
            const liveStock = liveMenuItem
              ? evaluateMenuItemInventory(liveMenuItem).inventoryCount
              : item.quantity;
            const reachedStockCap = item.quantity >= maxCartQty;

            return (
              <div
                key={item.itemId}
                className="flex items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                        item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                      }`}
                    />
                    <p className="truncate text-sm font-bold text-slate-900">
                      {item.name}
                    </p>
                  </div>
                  <p className="mt-0.5 pl-4 font-mono text-xs text-slate-500 tabular-nums">
                    ₹{item.price} each · {liveStock} in stock
                    {reachedStockCap ? (
                      <span className="ml-1.5 font-bold text-amber-700">
                        (Max {maxCartQty})
                      </span>
                    ) : null}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex h-9 items-center rounded-xl border border-emerald-600 bg-white px-1">
                    <button
                      type="button"
                      data-testid={`cart-decrease-qty-${item.itemId}`}
                      onClick={() => setItemQuantity(item.itemId, item.quantity - 1)}
                      aria-label={`Remove one ${item.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg font-bold text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                    >
                      -
                    </button>
                    <span
                      data-testid={`cart-item-qty-${item.itemId}`}
                      className="w-6 text-center font-mono text-sm font-extrabold text-slate-900 tabular-nums"
                    >
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      data-testid={`cart-increase-qty-${item.itemId}`}
                      disabled={item.quantity >= maxCartQty}
                      onClick={() => setItemQuantity(item.itemId, item.quantity + 1)}
                      aria-label={`Add one more ${item.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg font-bold text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                    >
                      +
                    </button>
                  </div>

                  <span className="w-12 text-right font-mono text-sm font-bold text-slate-900 tabular-nums">
                    ₹{item.price * item.quantity}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Pickup Slot Picker */}
        {slots.length > 0 && (
          <div className="border-t border-slate-200 pt-3.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                Pickup Slot
              </label>
              {selectedSlot && (
                <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
                  {formatTime12Hour(selectedSlot.timeStr)} · {Math.max(0, selectedSlot.capacity - selectedSlot.bookedCount)} left
                </span>
              )}
            </div>
            <div
              role="radiogroup"
              aria-label="Choose a pickup time slot"
              className="mt-2 grid grid-cols-2 gap-2"
            >
              {slots.slice(0, 6).map((slot) => {
                const isSelected = selectedSlot?.slotId === slot.slotId;
                const seatsLeft = Math.max(0, slot.capacity - slot.bookedCount);
                return (
                  <button
                    key={slot.slotId}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={slot.isFull}
                    data-testid={`pickup-slot-${slot.slotId}`}
                    onClick={() => setSelectedSlotId(slot.slotId)}
                    className={`flex min-h-[44px] flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                      isSelected ? 'mac-pill-active' : 'mac-pill-inactive'
                    }`}
                  >
                    <span className="flex w-full items-center justify-between gap-1 font-mono text-xs font-bold tabular-nums">
                      <span>{formatTime12Hour(slot.timeStr)}</span>
                      {slot.discountAmount > 0 && !slot.isFull && (
                        <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-extrabold text-emerald-800 dark:text-emerald-300">
                          -₹{slot.discountAmount}
                        </span>
                      )}
                    </span>
                    <span className="text-[10px] font-medium opacity-80">
                      {slot.isFull ? 'Slot Full' : `${seatsLeft}/${slot.capacity} seats`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Takeaway vs Dine-In */}
        <div className="border-t border-slate-200 pt-3.5">
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
            Order Preference
          </label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={orderType === 'takeaway'}
              onClick={() => setOrderType('takeaway')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-bold cursor-pointer ${
                orderType === 'takeaway'
                  ? 'mac-pill-active'
                  : 'mac-pill-inactive'
              }`}
            >
              {orderType === 'takeaway' && <Check className="h-4 w-4 stroke-[2.5]" />}
              <span>Takeaway</span>
            </button>
            <button
              type="button"
              aria-pressed={orderType === 'dine_in'}
              onClick={() => setOrderType('dine_in')}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-bold cursor-pointer ${
                orderType === 'dine_in'
                  ? 'mac-pill-active'
                  : 'mac-pill-inactive'
              }`}
            >
              {orderType === 'dine_in' && <Check className="h-4 w-4 stroke-[2.5]" />}
              <span>Dine-in</span>
            </button>
          </div>

          {orderType === 'dine_in' && (
            <div className="mt-2.5">
              <label
                htmlFor="dine-in-table"
                className="block text-xs font-semibold text-slate-600"
              >
                Table Number (Optional)
              </label>
              <input
                id="dine-in-table"
                type="text"
                maxLength={16}
                value={tableNumber}
                onChange={(e) => setTableNumber(e.target.value)}
                placeholder="e.g. Table 4"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-hidden"
              />
            </div>
          )}
        </div>

        {/* Simple Bill Summary */}
        <div className="space-y-1.5 rounded-2xl bg-slate-50 p-4 text-sm">
          <div className="flex justify-between text-slate-600">
            <span>Item Total</span>
            <span className="font-mono font-semibold tabular-nums">
              ₹{cartSummary.subtotal}
            </span>
          </div>
          {cartSummary.discount > 0 && (
            <div className="flex justify-between font-semibold text-emerald-700">
              <span>Campus Offer Discount</span>
              <span className="font-mono font-bold tabular-nums">
                -₹{cartSummary.discount}
              </span>
            </div>
          )}
          <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-slate-900">
            <span>To Pay</span>
            <span className="font-mono text-lg tabular-nums">
              ₹{cartSummary.totalAmount}
            </span>
          </div>
        </div>

        {/* Payment Terms & Conditions Bar with Popup Trigger */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3 text-xs dark:border-white/12 dark:bg-[#141417]">
          <div className="flex items-start justify-between gap-2">
            <label className="flex items-start gap-2.5 text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={acceptedPaymentTerms}
                onChange={(e) => {
                  setAcceptedPaymentTerms(e.target.checked);
                  if (e.target.checked) setCheckoutError(null);
                }}
                data-testid="cart-payment-terms-checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-[var(--canteen-accent)] cursor-pointer"
              />
              <span className="leading-snug">
                I agree to the{' '}
                <strong className="text-slate-900">
                  Payment, Cancellation &amp; 20-Min Pickup Terms
                </strong>{' '}
                (100% refund while Placed; locked once Preparing).
              </span>
            </label>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-white/10">
            <span className="truncate font-mono text-[10px] text-slate-500">
              SaptienPay · Wallet Refunds
            </span>
            <button
              type="button"
              data-testid="open-payment-terms-cart-btn"
              onClick={() => setIsPaymentTermsOpen(true)}
              className="text-canteen-accent inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-bold underline underline-offset-2 hover:opacity-80 cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>View T&amp;C</span>
            </button>
          </div>
        </div>

        {/* Payment Method Selector: SaptienPay (UPI), Saptien Wallet, optional Test Mode */}
        {(() => {
          const walletCheck = evaluateWalletPayment(
            Math.max(0, Math.round(wallet?.balance || 0)),
            cartSummary.totalAmount
          );
          const effectiveChannel: 'saptienpay' | 'wallet' | 'test' =
            paymentChannel === 'test' && !settings.testMode ? 'saptienpay' : paymentChannel;

          return (
            <div className="rounded-2xl border border-slate-200 bg-white p-3 text-xs dark:border-white/12 dark:bg-[#141417]">
              <p className="font-bold text-slate-900">How do you want to pay?</p>
              <div className={`mt-2 grid gap-2 ${settings.testMode ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2'}`}>
                <button
                  type="button"
                  data-testid="pay-channel-saptienpay"
                  aria-pressed={effectiveChannel === 'saptienpay'}
                  onClick={() => setPaymentChannel('saptienpay')}
                  className={`min-h-[46px] rounded-xl border px-3 py-2 text-left text-xs font-bold transition cursor-pointer ${
                    effectiveChannel === 'saptienpay'
                      ? 'border-canteen-accent bg-canteen-accent-soft text-[#0d0d0e] dark:text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-white/12 dark:bg-[#1a1a1f] dark:text-slate-300'
                  }`}
                >
                  <span className="block">Pay with UPI</span>
                  <span className="block truncate text-[10px] font-medium opacity-75">
                    {!settings.testMode
                      ? validateUpiId(settings.merchantUpiId || '', { allowPlaceholder: false }).valid
                        ? 'SaptienPay · QR / UPI ID'
                        : 'Waiting for UPI setup'
                      : 'SaptienPay · QR / UPI ID'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="pay-channel-wallet"
                  aria-pressed={effectiveChannel === 'wallet'}
                  disabled={!walletCheck.canPay}
                  onClick={() => setPaymentChannel('wallet')}
                  className={`min-h-[46px] rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                    !walletCheck.canPay
                      ? 'cursor-not-allowed border-slate-200 bg-slate-100/80 text-slate-400 dark:border-white/10 dark:bg-[#111114] dark:text-slate-500'
                      : effectiveChannel === 'wallet'
                        ? 'cursor-pointer border-canteen-accent bg-canteen-accent-soft text-[#0d0d0e] dark:text-white'
                        : 'cursor-pointer border-slate-200 bg-slate-50 text-slate-700 dark:border-white/12 dark:bg-[#1a1a1f] dark:text-slate-200'
                  }`}
                >
                  <span className="block">Saptien Wallet</span>
                  <span className="block font-mono text-[10px] font-semibold tabular-nums opacity-80">
                    Balance: ₹{walletCheck.safeBalance}
                  </span>
                </button>

                {settings.testMode && (
                  <button
                    type="button"
                    data-testid="pay-channel-test"
                    aria-pressed={effectiveChannel === 'test'}
                    onClick={() => setPaymentChannel('test')}
                    className={`min-h-[46px] rounded-xl border px-3 py-2 text-left text-xs font-bold transition cursor-pointer ${
                      effectiveChannel === 'test'
                        ? 'border-canteen-accent bg-canteen-accent-soft text-[#0d0d0e] dark:text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-white/12 dark:bg-[#1a1a1f] dark:text-slate-300'
                    }`}
                  >
                    <span className="block">Instant Test</span>
                    <span className="block text-[10px] font-medium opacity-75">
                      Test mode only
                    </span>
                  </button>
                )}
              </div>

              {!settings.testMode &&
                effectiveChannel === 'saptienpay' &&
                !validateUpiId(settings.merchantUpiId || '', { allowPlaceholder: false }).valid && (
                  <p
                    role="alert"
                    className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    Live UPI isn&apos;t set up yet. Ask the Canteen Admin to save a real receiving UPI ID in Admin → Settings before paying via UPI.
                  </p>
                )}

              {!walletCheck.canPay && (
                <p
                  data-testid="wallet-insufficient-msg"
                  className="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-600 dark:border-white/10 dark:bg-[#1a1a1f] dark:text-slate-300"
                >
                  {walletCheck.message}
                </p>
              )}
            </div>
          );
        })()}
      </form>
    );
  };

  const renderCartSubmitFooter = () => {
    if (cartSummary.items.length === 0) return null;
    const effectiveChannel: 'saptienpay' | 'wallet' | 'test' =
      paymentChannel === 'test' && !settings.testMode ? 'saptienpay' : paymentChannel;
    const walletCheck = evaluateWalletPayment(
      Math.max(0, Math.round(wallet?.balance || 0)),
      cartSummary.totalAmount
    );
    const walletBlocked = effectiveChannel === 'wallet' && !walletCheck.canPay;

    return (
      <div className="space-y-2.5 border-t border-slate-200 px-4 py-3.5 sm:px-5 dark:border-white/10">
        {checkoutError && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-xs font-semibold leading-snug text-red-800 dark:border-red-500/40 dark:bg-red-950/50 dark:text-red-200"
          >
            {checkoutError}
          </div>
        )}

        <button
          type="submit"
          form="side-cart-form"
          disabled={
            !settings.isOpen ||
            orderRateLimit.isLimitReached ||
            placingOrder ||
            walletBlocked ||
            cartSummary.items.length === 0
          }
          className="mac-pill-active flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl px-5 py-3 text-base font-extrabold transition disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
        >
          {placingOrder && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>
            {placingOrder
              ? effectiveChannel === 'wallet'
                ? 'Paying from wallet...'
                : 'Opening SaptienPay...'
              : orderRateLimit.isLimitReached
                ? `Kitchen Full (${orderRateLimit.ordersInWindow}/${orderRateLimit.maxOrders})`
                : effectiveChannel === 'wallet'
                  ? `Pay with Wallet · ₹${cartSummary.totalAmount}`
                  : effectiveChannel === 'saptienpay'
                    ? `Pay with UPI · ₹${cartSummary.totalAmount}`
                    : `Pay (test) · ₹${cartSummary.totalAmount}`}
          </span>
        </button>
      </div>
    );
  };

  return (
    <div className={`space-y-4 ${isPhoneLayout ? 'pb-4' : 'pb-4'}`}>
      {/* 1. Compact Canteen Header + Price Offer Banner */}
      <div className={isPhoneLayout ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-12 gap-3'}>
        <div
          className={`mac-glass-card flex flex-col justify-between rounded-2xl p-3.5 sm:rounded-3xl sm:p-5 ${
            isPhoneLayout ? '' : 'col-span-7'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 ${
                  settings.isOpen
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-800'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    settings.isOpen ? 'bg-emerald-600' : 'bg-red-600'
                  }`}
                />
                {settings.isOpen ? 'Open Now' : 'Closed'}
              </span>
              <span className="text-slate-500">
                {settings.openTime} – {settings.closeTime}
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="inline-flex items-center gap-1 text-slate-600">
                <Clock className="text-canteen-accent h-3.5 w-3.5" />
                8–12 mins
              </span>
            </div>

            {/* 1-Tap Browser Push Alert Status + Payment Terms & Conditions Popup Trigger */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="open-payment-terms-header-btn"
                onClick={() => setIsPaymentTermsOpen(true)}
                className="mac-pill-inactive inline-flex min-h-[28px] items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold text-slate-700 cursor-pointer transition"
              >
                <ShieldCheck className="text-canteen-accent h-3.5 w-3.5" />
                <span>Payment Terms</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePushPillClick()}
                title="Browser push notification when order status changes from Preparing to Ready"
                className={`inline-flex min-h-[28px] items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold cursor-pointer transition ${
                  pushAlertsEnabled
                    ? 'bg-emerald-500/15 text-emerald-800 border border-emerald-500/30'
                    : 'mac-pill-inactive text-slate-600'
                }`}
              >
                {pushAlertsEnabled ? (
                  <>
                    <Bell className="h-3 w-3 text-emerald-600" />
                    <span>
                      {pushPermission === 'default'
                        ? 'Enable Ready Push Alerts'
                        : 'Ready Push Alerts: ON'}
                    </span>
                  </>
                ) : (
                  <>
                    <BellOff className="h-3 w-3 text-slate-400" />
                    <span>Push Alerts: Muted</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-[1.75rem]">
            Sapthagiri NPS University Canteen
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">
            Freshly prepared campus meals, ready when you arrive. Tap <strong className="font-bold text-[#0d0d0e] dark:text-white">ADD +</strong>, pick your slot, and collect with your live token.
          </p>
        </div>

        {/* Simple Price Offer Card */}
        <div className={`flex ${isPhoneLayout ? '' : 'col-span-5'}`}>
          {showOfferToast ? (
            <aside
              role="status"
              aria-live="polite"
              aria-label="Campus Price Offer Notification"
              className="mac-glass-card flex w-full items-center justify-between gap-3 rounded-2xl px-4 py-3.5 sm:rounded-3xl sm:px-5 sm:py-4"
            >
              <div className="flex items-center gap-3">
                <div className="mac-pill-active flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl">
                  <Sparkles className="h-5 w-5 stroke-[2.2]" />
                </div>
                <div>
                  <span className="text-canteen-accent font-mono text-[10px] font-bold uppercase tracking-[0.14em]">
                    Quiet-Slot Offer
                  </span>
                  <p className="font-display text-sm sm:text-base font-bold text-slate-900">
                    {activeSlotDiscount > 0 && selectedSlot
                      ? `₹${activeSlotDiscount} OFF Quiet Slot (${formatTime12Hour(selectedSlot.timeStr)})`
                      : `Up to ₹${settings.quietSlotDiscount} OFF Quiet Slots`}
                  </p>
                  <p className="text-xs text-slate-600">
                    {totalCartItems > 0
                      ? cartSummary.discount > 0
                        ? `₹${cartSummary.discount} saved! Pay ₹${cartSummary.totalAmount} using the side bubble.`
                        : `Selected slot is standard rate · Pay ₹${cartSummary.totalAmount}.`
                      : `Applied automatically on quiet pickup slots.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOfferToast(false)}
                aria-label="Dismiss price offer notification"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </aside>
          ) : (
            <div className="mac-glass-card flex w-full items-center justify-between rounded-2xl px-4 py-3.5 sm:rounded-3xl sm:px-5">
              <div>
                <p className="font-display text-sm font-bold text-slate-900">
                  Up to ₹{settings.quietSlotDiscount} OFF Quiet Slots
                </p>
                <p className="text-xs text-slate-500">Applied on off-peak pickup slots</p>
              </div>
              <button
                type="button"
                onClick={() => setShowOfferToast(true)}
                className="mac-pill-inactive min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer"
              >
                Show Offer
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Closed or Kitchen Rate-Limit Reached Alerts */}
      {!settings.isOpen && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
          <div>
            <p>Canteen is currently closed</p>
            <p className="text-xs font-normal text-red-700">
              Ordering is available during canteen hours ({settings.openTime} – {settings.closeTime}).
            </p>
          </div>
        </div>
      )}

      {settings.isOpen && orderRateLimit.isLimitReached && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <p>
              Kitchen is at full capacity ({orderRateLimit.ordersInWindow}/{orderRateLimit.maxOrders} orders in {orderRateLimit.windowLabel})
            </p>
            <p className="text-xs font-normal text-amber-800">
              Please wait ~{orderRateLimit.minutesUntilNextSlotFrees} min for the next order window to open.
            </p>
          </div>
        </div>
      )}

      {/* 2. Separate Phone vs Laptop Layout */}
      {isPhoneLayout ? (
        <>
          {renderMenuSearchAndCategories()}
          <div data-testid="phone-menu-list">{renderMenuCardsGrid()}</div>

          {/* Floating Side Cart Bubble — Phone Ratio (portaled to body so it always floats cleanly) */}
          {totalCartItems > 0 &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                data-testid="floating-cart-bubble-bar"
                className={`pointer-events-none fixed bottom-[calc(4.15rem+env(safe-area-inset-bottom,0px))] z-40 flex items-center gap-2 px-3 ${
                  layoutMode === 'phone'
                    ? 'left-1/2 w-full max-w-[430px] -translate-x-1/2 justify-between'
                    : 'left-0 right-0 justify-between'
                }`}
              >
                <aside
                  aria-label="Floating Side Cart Bubble"
                  className="pointer-events-auto flex w-full items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setIsCartDrawerOpen(true)}
                    aria-label={`Open Cart Bubble: ${totalCartItems} items, ₹${cartSummary.totalAmount}`}
                    className="side-cart-bubble group relative flex flex-1 items-center gap-2.5 rounded-full px-4 py-2.5 text-left cursor-pointer"
                  >
                    <span className="bg-canteen-accent flex h-6 min-w-[24px] items-center justify-center rounded-[4px] px-1.5 font-mono text-xs font-bold tabular-nums">
                      {totalCartItems}
                    </span>

                    <ShoppingBag className="h-5 w-5 shrink-0 stroke-[2.2]" />
                    <div className="leading-tight">
                      <span className="block font-display text-xs font-extrabold tracking-tight">
                        ₹{cartSummary.totalAmount}
                      </span>
                      <span className="block text-[10px] font-bold opacity-80">
                        View Cart &rarr;
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={!settings.isOpen || orderRateLimit.isLimitReached || placingOrder}
                    onClick={() => {
                      const floatWalletCheck = evaluateWalletPayment(
                        Math.max(0, Math.round(wallet?.balance || 0)),
                        cartSummary.totalAmount
                      );
                      if (paymentChannel === 'wallet' && !floatWalletCheck.canPay) {
                        setCheckoutError(floatWalletCheck.message);
                        setIsCartDrawerOpen(true);
                        return;
                      }
                      void executeOrderPlacement();
                    }}
                    className="mac-pill-active flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-full px-5 py-2.5 text-xs font-extrabold shadow-xl disabled:opacity-70 cursor-pointer"
                  >
                    {placingOrder && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>
                      {placingOrder
                        ? 'Paying...'
                        : paymentChannel === 'wallet'
                          ? `Wallet · ₹${cartSummary.totalAmount}`
                          : !settings.testMode || paymentChannel === 'saptienpay'
                            ? `Pay · ₹${cartSummary.totalAmount}`
                            : `Pay (test) · ₹${cartSummary.totalAmount}`}
                    </span>
                  </button>
                </aside>
              </div>,
              document.body
            )}

          {/* Slide-Over Cart Drawer (Phone Ratio — portaled to body) */}
          {isCartDrawerOpen &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60"
                role="dialog"
                aria-modal="true"
                aria-label="Your Food Cart Drawer"
                onClick={() => setIsCartDrawerOpen(false)}
              >
                <div
                  className="ios-glass-drawer animate-drawer-up flex max-h-[88dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                    <div className="flex items-center gap-2.5">
                      <ShoppingBag className="text-canteen-accent h-5 w-5" />
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        Your Food Cart ({totalCartItems})
                      </h2>
                    </div>
                    <div className="flex items-center gap-2">
                      {totalCartItems > 0 && (
                        <button
                          type="button"
                          onClick={clearCart}
                          className="rounded-lg px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsCartDrawerOpen(false)}
                        aria-label="Close cart drawer"
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        <X className="h-5 w-5" />
                      </button>
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain touch-pan-y p-5">{renderCartBody()}</div>

                  {renderCartSubmitFooter()}
                </div>
              </div>,
              document.body
            )}
        </>
      ) : (
        /* Widescreen Laptop Ratio: Persistent 8-col Menu + 4-col Sticky Inline Cart */
        <div className="overflow-x-auto pb-2 lg:overflow-visible">
          <div className="grid min-w-[840px] grid-cols-12 items-start gap-5 lg:min-w-0">
            <div className="col-span-8 min-w-0 space-y-4">
              {renderMenuSearchAndCategories()}
              <div data-testid="laptop-menu-grid">{renderMenuCardsGrid()}</div>
            </div>

            <aside
              data-testid="laptop-cart-sidebar"
              aria-label="Inline Food Cart Sidebar"
              className="col-span-4 sticky top-18"
            >
              <div className="mac-glass-card flex max-h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-3xl">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                  <div className="flex items-center gap-2.5">
                    <ShoppingBag className="h-5 w-5 text-emerald-600" />
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Your Food Cart ({totalCartItems})
                    </h2>
                  </div>
                  {totalCartItems > 0 && (
                    <button
                      type="button"
                      onClick={clearCart}
                      className="rounded-lg px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain touch-pan-y p-4">{renderCartBody()}</div>

                {renderCartSubmitFooter()}
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* 6. EDIT ITEM PICTURE MODAL (Upload Photo, Paste Image URL, or Choose Preset) */}
      {editingPhotoItem && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto overscroll-y-contain touch-pan-y bg-slate-950/60 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit picture for ${editingPhotoItem.name}`}
          onClick={() => setEditingPhotoItem(null)}
        >
          <div className="flex min-h-full items-start justify-center py-2 sm:items-center">
            <div
              className="ios-glass-drawer my-auto w-full max-w-md rounded-3xl p-5"
              onClick={(e) => e.stopPropagation()}
            >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Edit Dish Picture
                </h3>
                <p className="text-xs text-slate-500">{editingPhotoItem.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPhotoItem(null)}
                aria-label="Close picture editor"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSavePhoto} className="mt-4 space-y-4">
              {/* Live Thumbnail Preview */}
              <div className="flex items-center gap-4">
                <img
                  src={sanitizeDishPhotoUrl(customPhotoInput, editingPhotoItem.photo)}
                  alt={editingPhotoItem.name}
                  referrerPolicy="no-referrer"
                  className="h-24 w-24 shrink-0 rounded-2xl border border-slate-200 bg-slate-900 object-cover"
                />
                <div className="flex-1 space-y-2">
                  <label className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100">
                    <ImagePlus className="h-4 w-4 text-emerald-600" />
                    <span>Upload Photo from Device</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoFileUpload}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleResetPhotoToDefault()}
                    className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset to Default Illustration</span>
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="dish-photo-url"
                  className="block text-xs font-bold text-slate-700"
                >
                  Or Paste Image URL
                </label>
                <input
                  id="dish-photo-url"
                  type="url"
                  value={customPhotoInput.startsWith('data:') ? '' : customPhotoInput}
                  onChange={(e) => setCustomPhotoInput(e.target.value)}
                  placeholder="https://example.com/my-dish-photo.jpg"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-hidden"
                />
              </div>

              {/* Quick Built-in Dish Illustration Picker */}
              <div>
                <p className="text-xs font-bold text-slate-700">
                  Or Pick a Dish Illustration Preset
                </p>
                <div className="mt-2 grid grid-cols-5 gap-2">
                  {photoPresetItems.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setCustomPhotoInput(preset.photo)}
                      title={`${preset.category} (${preset.isVeg ? 'Veg' : 'Non-Veg'})`}
                      className="overflow-hidden rounded-xl border-2 border-slate-200 hover:border-amber-500 cursor-pointer"
                    >
                      <img
                        src={preset.photo}
                        alt={preset.name}
                        className="h-12 w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </div>

              {photoUploadError && (
                <p className="text-xs font-semibold text-red-600">{photoUploadError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingPhotoItem(null)}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="mac-pill-active min-h-[42px] rounded-xl px-5 py-2 text-xs font-extrabold cursor-pointer"
                >
                  Save Picture
                </button>
              </div>
            </form>
            </div>
          </div>
        </div>
      )}

      {/* 7. PAYMENT TERMS & CONDITIONS POPUP MODAL WITH SMOOTH SPRING ANIMATION */}
      <PaymentTermsModal
        isOpen={isPaymentTermsOpen}
        onClose={() => setIsPaymentTermsOpen(false)}
        accepted={acceptedPaymentTerms}
        onAcceptAndContinue={() => {
          setAcceptedPaymentTerms(true);
          setCheckoutError(null);
          setIsPaymentTermsOpen(false);
        }}
        payableAmount={totalCartItems > 0 ? cartSummary.totalAmount : undefined}
      />
    </div>
  );
};

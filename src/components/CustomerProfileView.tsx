import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  MailCheck,
  RotateCcw,
  ShoppingBag,
  Wallet,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import {
  buildProfileOrderHistory,
  buildWalletTxnLabel,
  formatTime12Hour,
  normalizeUserGender,
  type CanteenOrder,
  type UserGender,
} from '../utils/canteenLogic';
import { PWAInstallButton } from './PWAInstallButton';

interface CustomerProfileViewProps {
  onNavigateToMenu?: () => void;
}

export const CustomerProfileView: React.FC<CustomerProfileViewProps> = ({
  onNavigateToMenu,
}) => {
  const {
    currentUser,
    myOrders,
    hasMoreOrders,
    loadingMoreOrders,
    loadMoreOrders,
    menu,
    cart,
    updateOwnProfile,
    orderAgainFromPastOrder,
    logout,
    firebaseEmailVerified,
    resendVerificationEmail,
    wallet,
    walletTxns,
    walletLoading,
    walletError,
    themePalette,
    setPaletteOverride,
  } = useCanteen();

  const [fullName, setFullName] = useState(currentUser?.fullName || '');
  const [studentStaffId, setStudentStaffId] = useState(currentUser?.studentStaffId || '');
  const [gender, setGender] = useState<UserGender>(normalizeUserGender(currentUser?.gender));
  const [savedNotice, setSavedNotice] = useState(false);
  const [verifMessage, setVerifMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingVerif, setSendingVerif] = useState(false);
  const [showWalletHistory, setShowWalletHistory] = useState(false);
  const [showTopUpHelp, setShowTopUpHelp] = useState(false);
  const [reorderFeedback, setReorderFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const orderHistory = useMemo(
    () => buildProfileOrderHistory(myOrders, menu),
    [myOrders, menu]
  );

  const totalCartItems = useMemo(
    () => (Object.values(cart) as number[]).reduce((sum, q) => sum + q, 0),
    [cart]
  );

  useEffect(() => {
    setGender(normalizeUserGender(currentUser?.gender));
  }, [currentUser?.gender]);

  if (!currentUser) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateOwnProfile(fullName, studentStaffId, gender);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const handleReorderFavoriteMeal = (order: CanteenOrder, goToCheckoutImmediately = false) => {
    const { addedCount, skippedNames } = orderAgainFromPastOrder(order);
    if (addedCount === 0) {
      setReorderFeedback({
        type: 'error',
        message: `Cannot reorder Token #${order.tokenNumber}: all items (${skippedNames.join(', ')}) are currently Sold Out.`,
      });
      return;
    }

    const skipNote =
      skippedNames.length > 0
        ? ` Skipped currently sold-out item(s): ${skippedNames.join(', ')}.`
        : '';

    setReorderFeedback({
      type: 'success',
      message: `Added ${addedCount} available item(s) from Token #${order.tokenNumber} to your cart!${skipNote}`,
    });

    if (goToCheckoutImmediately && onNavigateToMenu) {
      onNavigateToMenu();
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-32">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Campus Profile &amp; Order History
          </h1>
          <p className="text-xs text-slate-500">
            Manage your student/staff identification and reorder favorite past canteen meals
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <PWAInstallButton />
        </div>
      </div>

      {/* Main Profile Card */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div>
            <p className="text-xs font-medium text-slate-500">Signed in as</p>
            <h2 className="mt-0.5 font-display text-xl font-bold text-slate-900">
              {currentUser.fullName}
            </h2>
            <p className="font-mono text-xs text-slate-600">
              {currentUser.email} · ID: {currentUser.studentStaffId}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {firebaseEmailVerified === true && (
              <div className="inline-flex items-center gap-1.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-900/30 dark:text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Email Verified</span>
              </div>
            )}
            {firebaseEmailVerified === false && (
              <button
                type="button"
                disabled={sendingVerif}
                onClick={() => {
                  setSendingVerif(true);
                  setVerifMessage(null);
                  void resendVerificationEmail()
                    .then((res) => setVerifMessage({ ok: res.ok, text: res.message }))
                    .finally(() => setSendingVerif(false));
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-400/50 dark:bg-amber-500/20 dark:text-amber-200 cursor-pointer disabled:opacity-50"
              >
                <MailCheck className="h-3.5 w-3.5" />
                <span>{sendingVerif ? 'Sending...' : 'Email Not Verified — Resend Link'}</span>
              </button>
            )}
            <div className="flex items-center gap-2 rounded-2xl bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-800">
              <Lock className="h-3.5 w-3.5 text-slate-500" />
              <span>Role: {currentUser.role.toUpperCase()} (Read-Only)</span>
            </div>
          </div>
        </div>

        {verifMessage && (
          <p
            role="status"
            className={`mt-4 rounded-xl px-3.5 py-2.5 text-xs font-semibold ${
              verifMessage.ok
                ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-900/30 dark:text-emerald-200'
                : 'bg-red-50 text-red-800 dark:bg-red-900/30 dark:text-red-200'
            }`}
          >
            {verifMessage.text}
          </p>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-fullname"
                className="block text-xs font-semibold text-slate-700"
              >
                Full Name
              </label>
              <input
                id="profile-fullname"
                type="text"
                required
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-hidden"
              />
            </div>

            <div>
              <label
                htmlFor="profile-id"
                className="block text-xs font-semibold text-slate-700"
              >
                Student / Staff ID{' '}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="profile-id"
                type="text"
                maxLength={64}
                placeholder="Leave blank for Visitor / Guest"
                value={studentStaffId}
                onChange={(e) => setStudentStaffId(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-hidden"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold text-slate-700">
              Color
            </span>
            <div
              role="radiogroup"
              aria-label="Color theme"
              className="mt-2 flex items-center gap-3"
            >
              <button
                type="button"
                role="radio"
                aria-checked={themePalette === 'mono'}
                aria-label="Black and White"
                data-testid="profile-palette-bw"
                onClick={() => setPaletteOverride('mono')}
                className={`group flex min-h-[56px] min-w-[92px] flex-col items-center justify-center gap-1.5 rounded-xl border px-4 py-2.5 transition cursor-pointer ${
                  themePalette === 'mono'
                    ? 'border-[#0d0d0e] ring-2 ring-[#0d0d0e]/25 dark:border-white dark:ring-white/30 bg-white dark:bg-[#141417]'
                    : 'border-slate-300 dark:border-white/15 bg-white/60 dark:bg-[#141417] hover:border-[#0d0d0e]/50 dark:hover:border-white/40'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="flex h-6 w-10 overflow-hidden rounded-md border border-black/20 dark:border-white/25"
                >
                  <span className="h-full w-1/2 bg-[#0d0d0e]" />
                  <span className="h-full w-1/2 bg-white" />
                </span>
                <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
                  B&amp;W
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={themePalette === 'rose'}
                aria-label="Pink"
                data-testid="profile-palette-pink"
                onClick={() => setPaletteOverride('rose')}
                className={`group flex min-h-[56px] min-w-[92px] flex-col items-center justify-center gap-1.5 rounded-xl border px-4 py-2.5 transition cursor-pointer ${
                  themePalette === 'rose'
                    ? 'border-[#c93b6b] ring-2 ring-[#c93b6b]/30 dark:border-[#ec7fa4] dark:ring-[#ec7fa4]/35 bg-white dark:bg-[#141417]'
                    : 'border-slate-300 dark:border-white/15 bg-white/60 dark:bg-[#141417] hover:border-[#c93b6b]/60 dark:hover:border-[#ec7fa4]/50'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="h-6 w-10 rounded-md border border-[#c93b6b]/30 bg-[#c93b6b] dark:bg-[#ec7fa4]"
                />
                <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
                  Pink
                </span>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Account Role (Protected by Firestore Security Rules)
            </label>
            <input
              type="text"
              disabled
              value={`${currentUser.role.toUpperCase()} — Users cannot modify their own role; only Admin can reassign roles`}
              className="mt-1.5 min-h-[44px] w-full cursor-not-allowed rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs text-slate-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer"
            >
              <Check className="h-4 w-4" />
              <span>Save Profile Changes</span>
            </button>

            {savedNotice && (
              <span role="status" className="text-xs font-semibold text-emerald-700">
                Profile updated successfully!
              </span>
            )}
          </div>
        </form>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <p className="text-xs text-slate-500">
            Signed into <strong>Saptien · SAPTHAGIRI NPS UNIVERSITY</strong>
          </p>
          <button
            type="button"
            onClick={logout}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out of Ordering Website</span>
          </button>
        </div>
      </section>

      {/* Saptien Wallet Card — Simple, Jargon-Free Balance & History */}
      <section
        aria-label="Saptien Wallet"
        data-testid="customer-wallet-card"
        className="rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-orange-50/40 p-6 shadow-xs dark:border-amber-500/30 dark:from-slate-900 dark:via-slate-900 dark:to-amber-950/20"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 shadow-xs">
              <Wallet className="h-6 w-6 stroke-[2.2]" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                Saptien Wallet
              </p>
              <p
                data-testid="customer-wallet-balance"
                className="mt-0.5 font-mono text-3xl font-extrabold text-slate-900 dark:text-white tabular-nums"
              >
                {walletLoading ? '₹—' : `₹${Math.max(0, Math.round(wallet?.balance || 0))}`}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Use for quick canteen orders &amp; instant refunds. Not a bank account.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="wallet-view-history-btn"
              onClick={() => {
                setShowWalletHistory((prev) => !prev);
                setShowTopUpHelp(false);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer whitespace-nowrap"
            >
              <span>{showWalletHistory ? 'Hide history' : 'View history'}</span>
            </button>
            <button
              type="button"
              data-testid="wallet-how-to-topup-btn"
              onClick={() => {
                setShowTopUpHelp((prev) => !prev);
                setShowWalletHistory(false);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-bold text-amber-900 hover:bg-amber-50 dark:border-amber-500/40 dark:bg-slate-800 dark:text-amber-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
            >
              <span>How to top up</span>
            </button>
          </div>
        </div>

        {walletError && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800 dark:border-red-500/40 dark:bg-red-900/30 dark:text-red-200"
          >
            {walletError}
          </p>
        )}

        {showTopUpHelp && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-white p-4 text-xs leading-relaxed text-slate-700 dark:border-amber-500/30 dark:bg-slate-800/80 dark:text-slate-200">
            <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Add money at the canteen counter
            </p>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li>Show your name or email ({currentUser.email}) to the counter staff.</li>
              <li>Pay cash for the amount you want to add (₹1 to ₹10,000).</li>
              <li>Your Saptien Wallet balance updates right away on your phone.</li>
            </ol>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              Cancelled or rejected orders are also refunded straight into this balance.
            </p>
          </div>
        )}

        {showWalletHistory && (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900/80">
            <p className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Wallet history
            </p>
            {walletTxns.length === 0 ? (
              <p className="mt-3 rounded-xl bg-slate-50 px-4 py-6 text-center text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                No wallet activity yet. Pay with UPI or top up at the counter.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {walletTxns.map((txn) => {
                  const isCredit = txn.type === 'credit';
                  const formattedDate = new Date(txn.createdAtMs).toLocaleString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    hour: 'numeric',
                    minute: '2-digit',
                  });
                  return (
                    <li
                      key={txn.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {buildWalletTxnLabel(txn)}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {formattedDate}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-sm font-extrabold tabular-nums ${
                          isCredit
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {isCredit ? `+ ₹${txn.amount}` : `− ₹${txn.amount}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Order History & Favorite Meals Reorder Section */}
      <section
        aria-label="Order History"
        className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-amber-600" />
              <h2 className="font-display text-xl font-bold text-slate-900">
                Order History
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Reorder your favorite past canteen meals in one tap · Sold-out items are automatically skipped
            </p>
          </div>

          {totalCartItems > 0 && onNavigateToMenu && (
            <button
              type="button"
              onClick={onNavigateToMenu}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 cursor-pointer whitespace-nowrap"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>View Cart ({totalCartItems}) &amp; Checkout</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {reorderFeedback && (
          <div
            role="status"
            className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-xs font-semibold ${
              reorderFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            <span>{reorderFeedback.message}</span>
            {reorderFeedback.type === 'success' && onNavigateToMenu && (
              <button
                type="button"
                onClick={onNavigateToMenu}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer whitespace-nowrap"
              >
                <span>Go to Menu &amp; Cart</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {orderHistory.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-slate-100 bg-slate-50 p-10 text-center">
            <ShoppingBag className="mx-auto h-9 w-9 text-slate-400" />
            <h3 className="mt-3 font-display text-base font-bold text-slate-900">
              No past orders in your history yet
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Once you place a canteen pre-order, your favorite meals will appear here for instant 1-tap reordering.
            </p>
            {onNavigateToMenu && (
              <button
                type="button"
                onClick={onNavigateToMenu}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer"
              >
                <span>Browse Canteen Menu</span>
              </button>
            )}
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {orderHistory.map((entry) => {
              const { order, itemAvailability, soldOutItemNames, canReorder } = entry;
              return (
                <article
                  key={order.id}
                  className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 transition hover:border-slate-300 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 pb-3.5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-14 items-center justify-center rounded-xl bg-slate-900 font-mono text-sm font-bold text-amber-400 tabular-nums dark:border dark:border-amber-400/35 dark:bg-slate-950">
                        #{order.tokenNumber}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-bold text-slate-900">
                            {order.orderType === 'dine_in' ? 'Dine-in' : 'Takeaway'}
                            {order.orderType === 'dine_in' && order.tableNumber
                              ? ` · Table ${order.tableNumber}`
                              : ''}
                          </span>
                          <span className="rounded-lg bg-slate-200/80 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-700">
                            {order.status}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                          {order.dateStr} · Pickup Slot {formatTime12Hour(order.slotTime)}
                        </p>
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                        ₹{order.totalAmount}
                      </p>
                      {order.discount > 0 && (
                        <p className="font-mono text-[11px] font-semibold text-emerald-700 tabular-nums">
                          Saved ₹{order.discount} Quiet-Slot
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Meal Items with Live Stock Status */}
                  <div className="mt-3.5 space-y-2">
                    {itemAvailability.map((item) => (
                      <div
                        key={item.itemId}
                        className="flex items-center justify-between gap-2 rounded-xl bg-white px-3.5 py-2 text-xs border border-slate-100"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-xs ${
                              item.isVeg ? 'bg-emerald-600' : 'bg-red-600'
                            }`}
                            aria-hidden="true"
                          />
                          <span
                            className={`truncate font-semibold ${
                              item.available ? 'text-slate-900' : 'text-slate-400 line-through'
                            }`}
                          >
                            <strong className="font-mono tabular-nums">{item.quantity}×</strong>{' '}
                            {item.name}
                          </span>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-mono text-slate-600 tabular-nums">
                            ₹{item.currentPrice * item.quantity}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                              item.available
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {item.available ? 'In Stock' : 'Sold Out'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Footer with Sold-Out Warning (if any) and Reorder Action Buttons */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="text-xs text-slate-500">
                      {soldOutItemNames.length > 0 ? (
                        <span className="font-medium text-amber-800">
                          Note: {soldOutItemNames.join(', ')} will be skipped (Sold Out)
                        </span>
                      ) : (
                        <span className="font-medium text-emerald-800">
                          All items in stock for immediate reorder
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!canReorder}
                        onClick={() => handleReorderFavoriteMeal(order, false)}
                        aria-label={`Reorder Token #${order.tokenNumber}`}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-amber-400 dark:text-slate-950" />
                        <span>Reorder Meal</span>
                      </button>

                      {onNavigateToMenu && canReorder && (
                        <button
                          type="button"
                          onClick={() => handleReorderFavoriteMeal(order, true)}
                          aria-label={`Reorder Token #${order.tokenNumber} and checkout`}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                        >
                          <span>Reorder &amp; Checkout</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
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
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className={`h-3.5 w-3.5 ${loadingMoreOrders ? 'animate-spin' : ''}`} />
                  <span>{loadingMoreOrders ? 'Loading older orders...' : 'Load Older Orders'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};

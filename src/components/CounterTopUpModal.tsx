import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Search,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';

export interface CounterTopUpCustomer {
  uid: string;
  fullName: string;
  email: string;
  studentStaffId?: string;
  role?: string;
}

export interface CounterTopUpResult {
  ok: boolean;
  balance: number;
  txnId: string;
  message: string;
}

export interface CounterTopUpModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: CounterTopUpCustomer[];
  initialCustomer?: CounterTopUpCustomer | null;
  onLookupWallet: (uid: string) => Promise<{ balance: number }>;
  onSubmitTopUp: (
    uid: string,
    amount: number,
    note: string
  ) => Promise<CounterTopUpResult>;
  onSuccessBanner?: (message: string) => void;
}

const MIN_TOP_UP = 1;
const MAX_TOP_UP = 10000;
const MAX_WALLET_BALANCE = 50000;
const QUICK_AMOUNTS = [50, 100, 200, 500] as const;
const DEFAULT_NOTE = 'Counter cash top-up';

interface ReceiptState {
  customer: CounterTopUpCustomer;
  creditedAmount: number;
  newBalance: number;
  txnId: string;
  note: string;
  cashReceived: number | null;
  changeDue: number | null;
  message: string;
}

export const CounterTopUpModal: React.FC<CounterTopUpModalProps> = ({
  isOpen,
  onClose,
  customers,
  initialCustomer = null,
  onLookupWallet,
  onSubmitTopUp,
  onSuccessBanner,
}) => {
  const [selectedCustomer, setSelectedCustomer] =
    useState<CounterTopUpCustomer | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [currentBalance, setCurrentBalance] = useState<number | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState<string | null>(null);

  const [amountInput, setAmountInput] = useState('100');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [noteInput, setNoteInput] = useState(DEFAULT_NOTE);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptState | null>(null);

  const lookupReqIdRef = useRef(0);
  const onLookupWalletRef = useRef(onLookupWallet);
  onLookupWalletRef.current = onLookupWallet;

  const fetchBalance = async (uid: string) => {
    const reqId = ++lookupReqIdRef.current;
    setBalanceLoading(true);
    setBalanceError(null);
    setCurrentBalance(null);
    try {
      const acct = await onLookupWalletRef.current(uid);
      if (lookupReqIdRef.current !== reqId) return;
      const safeBal = Math.max(0, Math.round(Number(acct?.balance || 0)));
      setCurrentBalance(safeBal);
    } catch (err) {
      if (lookupReqIdRef.current !== reqId) return;
      setBalanceError(
        err instanceof Error
          ? err.message
          : 'Could not load current wallet balance.'
      );
    } finally {
      if (lookupReqIdRef.current === reqId) {
        setBalanceLoading(false);
      }
    }
  };

  const resetFormFields = () => {
    setAmountInput('100');
    setCashReceivedInput('');
    setNoteInput(DEFAULT_NOTE);
    setSubmitError(null);
    setReceipt(null);
  };

  // Initialize or reset modal state each time it opens
  useEffect(() => {
    if (!isOpen) return;
    resetFormFields();
    setSearchQuery('');
    if (initialCustomer) {
      setSelectedCustomer(initialCustomer);
      void fetchBalance(initialCustomer.uid);
    } else {
      setSelectedCustomer(null);
      setCurrentBalance(null);
      setBalanceError(null);
      setBalanceLoading(false);
    }
    return () => {
      lookupReqIdRef.current += 1;
    };
  }, [isOpen, initialCustomer]);

  // Escape key closes modal when not submitting
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.studentStaffId || '').toLowerCase().includes(q) ||
        c.uid.toLowerCase().includes(q)
    );
  }, [customers, searchQuery]);

  if (!isOpen) return null;

  const trimmedAmount = amountInput.trim();
  const parsedAmount = trimmedAmount === '' ? NaN : Number(trimmedAmount);
  const isWholePositiveAmount =
    Number.isFinite(parsedAmount) && Number.isInteger(parsedAmount);
  const amountValidationError = (() => {
    if (trimmedAmount === '') return 'Enter a top-up amount in whole rupees.';
    if (!Number.isFinite(parsedAmount)) return 'Enter a valid number.';
    if (!Number.isInteger(parsedAmount))
      return 'Top-up amount must be a whole rupee amount (no paise).';
    if (parsedAmount < MIN_TOP_UP)
      return `Minimum top-up is ₹${MIN_TOP_UP}.`;
    if (parsedAmount > MAX_TOP_UP)
      return `Maximum single top-up is ₹${MAX_TOP_UP.toLocaleString('en-IN')}.`;
    return null;
  })();

  const maxAllowedForWallet =
    currentBalance !== null
      ? Math.max(0, MAX_WALLET_BALANCE - currentBalance)
      : MAX_TOP_UP;

  const projectedBalance =
    currentBalance !== null && isWholePositiveAmount && parsedAmount >= 0
      ? currentBalance + parsedAmount
      : null;

  const exceedsWalletCap =
    projectedBalance !== null && projectedBalance > MAX_WALLET_BALANCE;

  const trimmedCash = cashReceivedInput.trim();
  const parsedCash = trimmedCash === '' ? null : Number(trimmedCash);
  const cashInvalid =
    parsedCash !== null && (!Number.isFinite(parsedCash) || parsedCash < 0);
  const cashShortfall =
    parsedCash !== null &&
    !cashInvalid &&
    isWholePositiveAmount &&
    parsedAmount > 0 &&
    parsedCash < parsedAmount
      ? parsedAmount - parsedCash
      : 0;
  const changeDue =
    parsedCash !== null &&
    !cashInvalid &&
    isWholePositiveAmount &&
    parsedAmount > 0 &&
    parsedCash >= parsedAmount
      ? Math.round((parsedCash - parsedAmount) * 100) / 100
      : null;

  const canSubmit =
    Boolean(selectedCustomer) &&
    !balanceLoading &&
    !balanceError &&
    !amountValidationError &&
    !exceedsWalletCap &&
    !cashInvalid &&
    !submitting;

  const handleSelectCustomer = (cust: CounterTopUpCustomer) => {
    resetFormFields();
    setSelectedCustomer(cust);
    void fetchBalance(cust.uid);
  };

  const handleSwitchCustomer = () => {
    if (submitting) return;
    lookupReqIdRef.current += 1;
    setSelectedCustomer(null);
    setCurrentBalance(null);
    setBalanceError(null);
    setBalanceLoading(false);
    setSubmitError(null);
    setReceipt(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || !canSubmit) return;

    setSubmitting(true);
    setSubmitError(null);
    const cleanNote = noteInput.trim() || DEFAULT_NOTE;
    try {
      const res = await onSubmitTopUp(
        selectedCustomer.uid,
        parsedAmount,
        cleanNote
      );
      const prevBal = currentBalance ?? Math.max(0, res.balance - parsedAmount);
      const actualCredited = Math.max(0, res.balance - prevBal);
      setCurrentBalance(res.balance);
      setReceipt({
        customer: selectedCustomer,
        creditedAmount: actualCredited || parsedAmount,
        newBalance: res.balance,
        txnId: res.txnId,
        note: cleanNote,
        cashReceived:
          parsedCash !== null && !cashInvalid ? parsedCash : null,
        changeDue,
        message: res.message,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Could not add wallet top-up. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDone = () => {
    if (receipt && onSuccessBanner) {
      onSuccessBanner(receipt.message);
    }
    onClose();
  };

  const handleTopUpAnother = () => {
    if (receipt && onSuccessBanner) {
      onSuccessBanner(receipt.message);
    }
    resetFormFields();
    setSearchQuery('');
    setSelectedCustomer(null);
    setCurrentBalance(null);
    setBalanceError(null);
    setBalanceLoading(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="counter-topup-modal-title"
      data-testid="counter-topup-modal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl sm:rounded-3xl dark:border-slate-700 dark:bg-slate-900"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="counter-topup-modal-title"
                className="font-display text-lg font-bold text-slate-900 dark:text-white"
              >
                Counter Cash Top-Up
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Credit a customer&apos;s Saptien Wallet with cash
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close counter top-up modal"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 cursor-pointer dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain touch-pan-y px-5 py-4">
          {receipt ? (
            /* Step 3: Success Receipt */
            <div
              data-testid="counter-topup-receipt"
              className="space-y-4 py-1"
            >
              <div className="flex flex-col items-center rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-5 text-center dark:border-emerald-500/30 dark:bg-emerald-950/40">
                <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <p className="text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                  Wallet Credited
                </p>
                <p className="mt-1 font-mono text-3xl font-bold text-emerald-950 tabular-nums dark:text-emerald-100">
                  +₹{receipt.creditedAmount.toLocaleString('en-IN')}
                </p>
                <p className="mt-1 text-xs text-emerald-800/90 dark:text-emerald-200/80">
                  New balance:{' '}
                  <strong className="font-mono">
                    ₹{receipt.newBalance.toLocaleString('en-IN')}
                  </strong>
                </p>
              </div>

              <dl className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-slate-50 px-4 text-xs dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="flex items-center justify-between gap-3 py-3">
                  <dt className="text-slate-500 dark:text-slate-400">Customer</dt>
                  <dd className="text-right font-semibold text-slate-900 dark:text-white">
                    <div>{receipt.customer.fullName}</div>
                    <div className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                      {receipt.customer.email}
                    </div>
                  </dd>
                </div>
                {receipt.cashReceived !== null && (
                  <div className="flex items-center justify-between gap-3 py-3">
                    <dt className="text-slate-500 dark:text-slate-400">
                      Cash Received / Change
                    </dt>
                    <dd className="font-mono font-bold text-slate-900 tabular-nums dark:text-white">
                      ₹{receipt.cashReceived.toLocaleString('en-IN')}
                      {receipt.changeDue !== null && receipt.changeDue > 0 && (
                        <span className="ml-1.5 text-emerald-700 dark:text-emerald-300">
                          (Return ₹{receipt.changeDue.toLocaleString('en-IN')})
                        </span>
                      )}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 py-3">
                  <dt className="text-slate-500 dark:text-slate-400">Note</dt>
                  <dd className="max-w-[65%] truncate text-right font-medium text-slate-800 dark:text-slate-200">
                    {receipt.note}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <dt className="text-slate-500 dark:text-slate-400">
                    Reference ID
                  </dt>
                  <dd
                    data-testid="counter-topup-txn-id"
                    className="font-mono text-[11px] font-bold text-slate-900 dark:text-slate-100"
                  >
                    {receipt.txnId}
                  </dd>
                </div>
              </dl>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleTopUpAnother}
                  className="min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-50 cursor-pointer dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  Top up another
                </button>
                <button
                  type="button"
                  data-testid="counter-topup-done-btn"
                  onClick={handleDone}
                  className="min-h-[46px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-slate-800 cursor-pointer dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
                >
                  Done
                </button>
              </div>
            </div>
          ) : !selectedCustomer ? (
            /* Step 1: Search & Select Customer */
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="counter-topup-customer-search"
                  className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Find customer
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="counter-topup-customer-search"
                    type="search"
                    autoFocus
                    data-testid="counter-topup-search-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by name, email, or ID..."
                    className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-amber-400"
                  />
                </div>
              </div>

              {customers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center dark:border-slate-700 dark:bg-slate-800/40">
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    No customer accounts loaded yet
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Once customers sign in or place an order, they will appear
                    here for counter cash top-ups.
                  </p>
                </div>
              ) : filteredCustomers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center dark:border-slate-700 dark:bg-slate-800/40">
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    No matching customers
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Try searching a different name, email, or ID.
                  </p>
                </div>
              ) : (
                <ul className="max-h-72 space-y-2 overflow-y-auto overscroll-y-contain touch-pan-y pr-0.5">
                  {filteredCustomers.map((cust) => (
                    <li key={cust.uid}>
                      <button
                        type="button"
                        data-testid={`counter-topup-pick-${cust.uid}`}
                        onClick={() => handleSelectCustomer(cust)}
                        className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-left transition hover:border-amber-400 hover:bg-amber-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800/70 dark:hover:border-amber-500/70 dark:hover:bg-amber-950/30"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
                              {cust.fullName}
                            </span>
                            {cust.role && (
                              <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-700 dark:bg-slate-700 dark:text-slate-300">
                                {cust.role}
                              </span>
                            )}
                          </div>
                          <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {cust.email}
                            {cust.studentStaffId
                              ? ` · ID: ${cust.studentStaffId}`
                              : ''}
                          </p>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            /* Step 2: Top-Up Form */
            <form
              id="counter-topup-form"
              onSubmit={handleSubmit}
              className="space-y-4"
            >
              {/* Selected customer + live balance */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {selectedCustomer.fullName}
                      </p>
                      <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {selectedCustomer.email}
                        {selectedCustomer.studentStaffId
                          ? ` · ${selectedCustomer.studentStaffId}`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSwitchCustomer}
                    className="min-h-[34px] shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 transition hover:bg-slate-100 disabled:opacity-40 cursor-pointer dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Switch
                  </button>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-xs dark:border-slate-700">
                  <span className="text-slate-500 dark:text-slate-400">
                    Current wallet balance
                  </span>
                  {balanceLoading ? (
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Checking...
                    </span>
                  ) : balanceError ? (
                    <button
                      type="button"
                      onClick={() => void fetchBalance(selectedCustomer.uid)}
                      className="inline-flex items-center gap-1 font-bold text-red-700 underline cursor-pointer dark:text-red-300"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Retry
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1.5">
                      <span
                        data-testid="counter-topup-current-balance"
                        className="font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-white"
                      >
                        ₹{(currentBalance ?? 0).toLocaleString('en-IN')}
                      </span>
                      <button
                        type="button"
                        aria-label="Refresh wallet balance"
                        disabled={submitting}
                        onClick={() => void fetchBalance(selectedCustomer.uid)}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer dark:hover:bg-slate-700 dark:hover:text-slate-200"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>

                {balanceError && (
                  <p
                    role="alert"
                    className="mt-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700 dark:bg-red-950/50 dark:text-red-300"
                  >
                    {balanceError}
                  </p>
                )}
              </div>

              {/* Quick cash presets */}
              <div>
                <p className="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Quick cash amount
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {QUICK_AMOUNTS.map((preset) => {
                    const active = trimmedAmount === String(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={submitting}
                        data-testid={`counter-topup-preset-${preset}`}
                        onClick={() => {
                          setAmountInput(String(preset));
                          setSubmitError(null);
                        }}
                        className={`min-h-[44px] rounded-xl border font-mono text-sm font-bold transition cursor-pointer disabled:opacity-50 ${
                          active
                            ? 'border-amber-500 bg-amber-500 text-slate-950 shadow-xs'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-amber-300 hover:bg-amber-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-amber-500/60'
                        }`}
                      >
                        ₹{preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Amount + Cash Received */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="counter-topup-amount"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Top-up amount (₹1 – ₹10,000)
                  </label>
                  <input
                    id="counter-topup-amount"
                    data-testid="counter-topup-amount-input"
                    type="number"
                    required
                    min={MIN_TOP_UP}
                    max={MAX_TOP_UP}
                    step={1}
                    inputMode="numeric"
                    disabled={submitting}
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setSubmitError(null);
                    }}
                    className="mt-1 min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-base font-bold text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-amber-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor="counter-topup-cash-received"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Cash received (optional)
                  </label>
                  <div className="relative mt-1">
                    <Banknote className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="counter-topup-cash-received"
                      data-testid="counter-topup-cash-input"
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      disabled={submitting}
                      placeholder="e.g. 500"
                      value={cashReceivedInput}
                      onChange={(e) => setCashReceivedInput(e.target.value)}
                      className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3.5 py-2 font-mono text-base font-semibold text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-amber-400"
                    />
                  </div>
                </div>
              </div>

              {/* Change due or shortfall helper */}
              {cashInvalid ? (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300">
                  Cash received cannot be negative.
                </p>
              ) : cashShortfall > 0 ? (
                <p
                  data-testid="counter-topup-cash-shortfall"
                  className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  Cash received is ₹{cashShortfall.toLocaleString('en-IN')} short
                  of the ₹{parsedAmount.toLocaleString('en-IN')} top-up.
                </p>
              ) : changeDue !== null && parsedCash !== null ? (
                <div
                  data-testid="counter-topup-change-due"
                  className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs dark:border-emerald-500/30 dark:bg-emerald-950/40"
                >
                  <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                    Change to return to customer
                  </span>
                  <span className="font-mono text-sm font-bold text-emerald-900 tabular-nums dark:text-emerald-100">
                    ₹{changeDue.toLocaleString('en-IN')}
                  </span>
                </div>
              ) : null}

              {/* Note */}
              <div>
                <label
                  htmlFor="counter-topup-note"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Note (optional)
                </label>
                <input
                  id="counter-topup-note"
                  type="text"
                  maxLength={120}
                  disabled={submitting}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder={DEFAULT_NOTE}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-amber-400"
                />
              </div>

              {/* Live balance preview */}
              {currentBalance !== null && !amountValidationError && (
                <div
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs ${
                    exceedsWalletCap
                      ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200'
                  }`}
                >
                  <span className="font-medium">Balance after top-up</span>
                  <span className="font-mono font-bold tabular-nums">
                    ₹{currentBalance.toLocaleString('en-IN')} → ₹
                    {(projectedBalance ?? currentBalance).toLocaleString('en-IN')}
                  </span>
                </div>
              )}

              {/* Inline validation & submit errors */}
              {(amountValidationError || exceedsWalletCap || submitError) && (
                <div
                  role="alert"
                  data-testid="counter-topup-error"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {submitError ||
                      (exceedsWalletCap
                        ? `Exceeds the ₹${MAX_WALLET_BALANCE.toLocaleString('en-IN')} maximum wallet balance. Maximum you can add now is ₹${maxAllowedForWallet.toLocaleString('en-IN')}.`
                        : amountValidationError)}
                  </span>
                </div>
              )}

              {/* Submit Actions */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40 cursor-pointer dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="counter-topup-submit-btn"
                  disabled={!canSubmit}
                  className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Crediting...</span>
                    </>
                  ) : (
                    <span>
                      Confirm · Add ₹
                      {isWholePositiveAmount && parsedAmount > 0
                        ? parsedAmount.toLocaleString('en-IN')
                        : '0'}
                    </span>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

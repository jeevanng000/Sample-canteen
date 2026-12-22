import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  CreditCard,
  FileText,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  Timer,
  X,
} from 'lucide-react';
import {
  filterPaymentTermsSections,
  PAYMENT_TERMS_AND_CONDITIONS,
  PAYMENT_TERMS_HIGHLIGHTS,
  type PaymentTermsCategory,
} from '../utils/canteenLogic';

interface PaymentTermsModalProps {
  isOpen: boolean;
  onClose: () => void;
  accepted?: boolean;
  onAcceptAndContinue?: () => void;
  payableAmount?: number;
  contextLabel?: string;
}

const CATEGORY_TABS: Array<{ id: PaymentTermsCategory; label: string }> = [
  { id: 'all', label: `All Terms (${PAYMENT_TERMS_AND_CONDITIONS.length})` },
  { id: 'gateway_security', label: 'Payments & Security' },
  { id: 'cancellation_refunds', label: 'Cancellations & Refunds' },
  { id: 'pickup_noshow', label: 'Pickup & No-Show' },
  { id: 'gst_pricing', label: 'GST & Offers' },
];

export const PaymentTermsModal: React.FC<PaymentTermsModalProps> = ({
  isOpen,
  onClose,
  accepted = true,
  onAcceptAndContinue,
  payableAmount,
  contextLabel,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<PaymentTermsCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isClosing, setIsClosing] = useState(false);
  const [acknowledged, setAcknowledged] = useState(accepted);

  useEffect(() => {
    setAcknowledged(accepted);
  }, [accepted, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setIsClosing(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleAnimatedClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const filteredSections = useMemo(
    () => filterPaymentTermsSections(selectedCategory, searchQuery),
    [selectedCategory, searchQuery]
  );

  if ((!isOpen && !isClosing) || typeof document === 'undefined') return null;

  const handleAnimatedClose = () => {
    setIsClosing(true);
    setTimeout(() => {
      setIsClosing(false);
      onClose();
    }, 145);
  };

  const handleConfirmOk = () => {
    setAcknowledged(true);
    setIsClosing(true);
    setTimeout(() => {
      setIsClosing(false);
      if (onAcceptAndContinue) {
        onAcceptAndContinue();
      } else {
        onClose();
      }
    }, 145);
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Payment Terms and Conditions"
      data-testid="payment-terms-modal"
      onClick={handleAnimatedClose}
      className={`fixed inset-0 z-[75] flex items-end justify-center bg-slate-950/65 p-0 lg:backdrop-blur-xs sm:items-center sm:p-4 ${
        isClosing ? 'animate-terms-backdrop-out' : 'animate-terms-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`ios-glass-drawer flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-3xl sm:max-w-3xl sm:rounded-3xl ${
          isClosing ? 'animate-terms-popup-out' : 'animate-terms-popup-in'
        }`}
      >
        {/* Top Mobile Drag Indicator */}
        <div className="mx-auto mt-2.5 h-1.5 w-11 shrink-0 rounded-full bg-slate-300/80 dark:bg-slate-700 sm:hidden" />

        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 shadow-xs">
              <ShieldCheck className="h-6 w-6 stroke-[2.2]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
                <span>Saptien · SAPTHAGIRI NPS UNIVERSITY</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">SaptienPay UPI &amp; Saptien Wallet</span>
              </div>
              <h2 className="mt-0.5 font-display text-lg font-bold text-slate-900 dark:text-slate-50 sm:text-xl">
                Payment, Cancellation &amp; Refund Terms &amp; Conditions
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                {contextLabel ||
                  'Campus pre-ordering rules for SaptienPay (UPI), Saptien Wallet balance, counter top-ups, and wallet refunds.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleAnimatedClose}
            aria-label="Close payment terms popup"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-y-contain touch-pan-y px-5 py-4 sm:px-6">
          {/* 4 Key Highlights at a Glance */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {PAYMENT_TERMS_HIGHLIGHTS.map((item) => {
              const Icon =
                item.id === 'cancel_window'
                  ? RotateCcw
                  : item.id === 'cooking_lock'
                    ? Lock
                    : item.id === 'noshow_window'
                      ? Timer
                      : CreditCard;

              const cardTone =
                item.tone === 'emerald'
                  ? 'border-emerald-200 bg-emerald-50/85 dark:border-emerald-700/60 dark:bg-emerald-950/45'
                  : item.tone === 'amber'
                    ? 'border-amber-200 bg-amber-50/85 dark:border-amber-700/60 dark:bg-amber-950/40'
                    : item.tone === 'sky'
                      ? 'border-sky-200 bg-sky-50/85 dark:border-sky-700/60 dark:bg-sky-950/45'
                      : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/75';

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-3 ${cardTone}`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    <Icon className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>{item.label}</span>
                  </div>
                  <p className="mt-1 font-display text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-50">
                    {item.value}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-300">
                    {item.detail}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Interactive Category Tabs + Quick Clause Search */}
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Filter payment terms by category"
                className="flex flex-wrap items-center gap-1.5"
              >
                {CATEGORY_TABS.map((tab) => {
                  const active = selectedCategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => setSelectedCategory(tab.id)}
                      className={`min-h-[34px] rounded-xl border px-3 py-1 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                        active ? 'mac-pill-active' : 'mac-pill-inactive'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-52 shrink-0">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
                <input
                  type="search"
                  aria-label="Search payment terms"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search refund, GST, UPI..."
                  className="min-h-[34px] w-full rounded-xl border border-slate-200 dark:border-slate-700 pl-8 pr-3 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:border-amber-500 focus:outline-hidden"
                />
              </div>
            </div>
          </div>

          {/* Detailed Clause Sections */}
          {filteredSections.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/75 p-8 text-center">
              <FileText className="mx-auto h-8 w-8 text-slate-500 dark:text-slate-400" />
              <p className="mt-2 font-display text-sm font-bold text-slate-900 dark:text-slate-50">
                No matching terms found
              </p>
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('all');
                  setSearchQuery('');
                }}
                className="mt-3 min-h-[38px] rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300 cursor-pointer"
              >
                Show All Payment Terms
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredSections.map((section) => (
                <article
                  key={section.id}
                  data-testid={`payment-terms-section-${section.id}`}
                  className="mac-glass-card rounded-2xl p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-7 items-center justify-center rounded-lg bg-slate-900 font-mono text-xs font-bold text-amber-400 tabular-nums">
                        {section.sectionNumber}
                      </span>
                      <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                        {section.title}
                      </h3>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <span>{section.summaryBadge}</span>
                    </div>
                  </div>

                  <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-700">
                    {section.clauses.map((clause, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span
                          aria-hidden="true"
                          className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                        />
                        <span>{clause}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )}
        </div>

        {/* Sticky Modal Footer with Acknowledgment Checkbox & Smooth "OK, I Agree" Button */}
        <div className="border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5 sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                data-testid="payment-terms-checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 dark:border-slate-600 accent-emerald-600 cursor-pointer"
              />
              <span>
                I have read and agree to the{' '}
                <strong className="text-slate-900 dark:text-white">
                  SaptienPay, Saptien Wallet, 20-Min Pickup &amp; Wallet Refund Terms
                </strong>
                .
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={handleAnimatedClose}
                className="mac-pill-inactive min-h-[42px] rounded-xl px-4 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
              <button
                type="button"
                data-testid="payment-terms-ok-button"
                onClick={handleConfirmOk}
                className="mac-pill-active inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-5 py-2 text-xs sm:text-sm font-extrabold cursor-pointer whitespace-nowrap shadow-md"
              >
                <Check className="h-4 w-4 stroke-[2.5]" />
                <span>
                  {typeof payableAmount === 'number' && payableAmount > 0
                    ? `OK, I Agree · ₹${payableAmount}`
                    : 'OK, I Understand & Agree'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

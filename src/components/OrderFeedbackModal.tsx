import React, { useEffect, useState } from 'react';
import {
  Check,
  MessageSquareHeart,
  Sparkles,
  Star,
  Utensils,
  X,
} from 'lucide-react';
import {
  formatTime12Hour,
  ORDER_FEEDBACK_QUICK_TAGS,
  ORDER_RATING_LABELS,
  validateOrderFeedbackInput,
  type CanteenOrder,
} from '../utils/canteenLogic';

interface OrderFeedbackModalProps {
  order: CanteenOrder | null;
  onClose: () => void;
  onSubmitFeedback: (
    orderId: string,
    payload: { rating: number; tags: string[]; comment: string }
  ) => Promise<void>;
}

export const OrderFeedbackModal: React.FC<OrderFeedbackModalProps> = ({
  order,
  onClose,
  onSubmitFeedback,
}) => {
  const [rating, setRating] = useState<number>(5);
  const [hoveredStar, setHoveredStar] = useState<number>(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([
    'Hot & Fresh',
    'Great Campus Taste',
  ]);
  const [comment, setComment] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [isClosing, setIsClosing] = useState<boolean>(false);

  useEffect(() => {
    if (!order) {
      setIsClosing(false);
      return;
    }
    setRating(order.feedbackRating && order.feedbackRating >= 1 ? order.feedbackRating : 5);
    setHoveredStar(0);
    setSelectedTags(
      Array.isArray(order.feedbackTags) && order.feedbackTags.length > 0
        ? order.feedbackTags
        : ['Hot & Fresh', 'Great Campus Taste']
    );
    setComment(order.feedbackComment || '');
    setErrorMsg(null);
    setSubmitting(false);
    setIsClosing(false);
  }, [order]);

  useEffect(() => {
    if (!order) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleAnimatedClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [order]);

  if (!order && !isClosing) return null;

  const activeOrder = order;
  if (!activeOrder) return null;

  const displayStarCount = hoveredStar > 0 ? hoveredStar : rating;

  const handleAnimatedClose = () => {
    setIsClosing(true);
    setTimeout(() => {
      setIsClosing(false);
      onClose();
    }, 145);
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateOrderFeedbackInput(rating, selectedTags, comment);
    if (!validation.valid) {
      setErrorMsg(validation.error || 'Please select a star rating.');
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onSubmitFeedback(activeOrder.id, {
        rating: validation.sanitizedRating,
        tags: validation.sanitizedTags,
        comment: validation.sanitizedComment,
      });
      handleAnimatedClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Rate Order Experience for Token #${activeOrder.tokenNumber}`}
      data-testid="order-feedback-modal"
      onClick={handleAnimatedClose}
      className={`fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 lg:backdrop-blur-xs sm:items-center sm:p-4 ${
        isClosing ? 'animate-terms-backdrop-out' : 'animate-terms-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`ios-glass-drawer flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-3xl sm:max-w-lg sm:rounded-3xl ${
          isClosing ? 'animate-terms-popup-out' : 'animate-terms-popup-in'
        }`}
      >
        {/* Top Mobile Drag Indicator */}
        <div className="mx-auto mt-2.5 h-1.5 w-11 shrink-0 rounded-full bg-slate-300/80 dark:bg-slate-600 sm:hidden" />

        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-400 text-slate-950 shadow-xs">
              <MessageSquareHeart className="h-6 w-6 stroke-[2.2]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <span>Order Ready for Pickup</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">Token #{activeOrder.tokenNumber}</span>
              </div>
              <h2 className="mt-0.5 font-display text-lg font-bold text-slate-900 sm:text-xl">
                Rate Your Order Experience
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                How was your Saptien campus pre-order &amp; preparation speed today?
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleAnimatedClose}
            aria-label="Close order feedback modal"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Form Body */}
        <form onSubmit={handleSubmit} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-y-contain touch-pan-y px-5 py-4 sm:px-6">
          {/* Order Snapshot Summary Card */}
          <div className="mac-glass-card flex items-center justify-between gap-3 rounded-2xl p-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-11 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-900 font-mono text-base font-bold text-amber-400 tabular-nums dark:border dark:border-amber-400/35 dark:bg-slate-950">
                #{activeOrder.tokenNumber}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs sm:text-sm font-bold text-slate-900">
                  {activeOrder.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  {activeOrder.orderType === 'dine_in' ? 'Dine-in' : 'Takeaway'} · Slot{' '}
                  {formatTime12Hour(activeOrder.slotTime)} · ₹{activeOrder.totalAmount}
                </p>
              </div>
            </div>
            <Utensils className="h-4 w-4 shrink-0 text-amber-600" />
          </div>

          {/* 1-5 Star Rating Picker */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 text-center dark:border-slate-700/80 dark:bg-slate-800/60">
            <p className="text-xs font-bold text-slate-600">
              Tap a star to rate your overall experience
            </p>
            <div
              role="radiogroup"
              aria-label="Star rating from 1 to 5"
              className="mt-2.5 flex items-center justify-center gap-2"
            >
              {[1, 2, 3, 4, 5].map((starValue) => {
                const filled = starValue <= displayStarCount;
                const selected = starValue === rating;
                return (
                  <button
                    key={starValue}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`Rate ${starValue} ${starValue === 1 ? 'star' : 'stars'}`}
                    data-testid={`feedback-star-${starValue}`}
                    onMouseEnter={() => setHoveredStar(starValue)}
                    onMouseLeave={() => setHoveredStar(0)}
                    onClick={() => {
                      setRating(starValue);
                      setErrorMsg(null);
                    }}
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl border transition cursor-pointer ${
                      filled
                        ? 'border-amber-400 bg-amber-50 text-amber-500 shadow-xs dark:border-amber-400/70 dark:bg-amber-950/55 dark:text-amber-300'
                        : 'border-slate-200 bg-white text-slate-300 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500 dark:hover:border-slate-500'
                    }`}
                  >
                    <Star
                      className={`h-6 w-6 transition-transform ${
                        filled
                          ? 'fill-amber-400 text-amber-500 scale-105 dark:text-amber-400'
                          : 'text-slate-300 dark:text-slate-500'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
            <p
              data-testid="feedback-rating-label"
              className="mt-2 font-display text-xs sm:text-sm font-bold text-slate-900"
            >
              {ORDER_RATING_LABELS[displayStarCount] || 'Select a rating'}
            </p>
          </div>

          {/* Quick Highlight Tags */}
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">
                What stood out? (Select any)
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {selectedTags.length} selected
              </span>
            </div>
            <div
              role="group"
              aria-label="Order experience highlight tags"
              className="mt-2 flex flex-wrap gap-1.5"
            >
              {ORDER_FEEDBACK_QUICK_TAGS.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    data-testid={`feedback-tag-${tag}`}
                    onClick={() => toggleTag(tag)}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      active ? 'mac-pill-active' : 'mac-pill-inactive'
                    }`}
                  >
                    {active ? (
                      <Check className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Sparkles className="h-3 w-3 shrink-0 text-amber-600" />
                    )}
                    <span>{tag}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Comment Input */}
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="order-feedback-comment"
                className="block text-xs font-bold text-slate-700"
              >
                Additional Notes for Saptien Kitchen (Optional)
              </label>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {comment.length}/280
              </span>
            </div>
            <textarea
              id="order-feedback-comment"
              data-testid="feedback-comment-input"
              rows={2}
              maxLength={280}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="e.g., Fresh, hot meal and quick pickup right on time!"
              className="mt-1.5 w-full rounded-[6px] border border-[#0d0d0e]/16 px-3.5 py-2.5 text-xs sm:text-sm text-[#0d0d0e] placeholder:text-[#71717a] focus:border-[#0d0d0e] focus:outline-hidden"
            />
          </div>

          {errorMsg && (
            <p role="alert" className="text-xs font-semibold text-red-600">
              {errorMsg}
            </p>
          )}

          {/* Modal Action Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 pt-3.5">
            <button
              type="button"
              onClick={handleAnimatedClose}
              className="mac-pill-inactive min-h-[42px] rounded-xl px-4 py-2 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              Maybe Later
            </button>
            <button
              type="submit"
              disabled={submitting}
              data-testid="submit-order-feedback-btn"
              className="mac-pill-active inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-5 py-2 text-xs sm:text-sm font-extrabold cursor-pointer whitespace-nowrap shadow-md"
            >
              <Check className="h-4 w-4 stroke-[2.5]" />
              <span>
                {submitting
                  ? 'Saving...'
                  : activeOrder.feedbackRating
                    ? 'Update Rating'
                    : `Submit ${rating}★ Feedback`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

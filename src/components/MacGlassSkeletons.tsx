import React from 'react';
import { SKELETON_CARD_COUNTS } from '../utils/canteenLogic';

/**
 * High-Craft mac-glass Shimmer Skeleton Loader for CustomerOrdersView.
 * Mirrors the exact layout of:
 *   1. 4-Card Personal Order Summary Metrics (Total Tokens, Active In Kitchen, Net Spend, Campus Offer Saved)
 *   2. 5-Tab Status Filter Bar
 *   3. Order Cards (Token Badge, Status Indicator, Live 0-100% ETA Progress Bar, 4 Milestones, Item List & Action Footer)
 */
export const CustomerOrdersSkeleton: React.FC = () => {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading your campus canteen orders"
      data-testid="customer-orders-skeleton"
      className="space-y-5"
    >
      {/* 4-Card Summary Metrics Skeleton */}
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: SKELETON_CARD_COUNTS.customerSummaryMetrics }).map((_, idx) => (
            <div
              key={idx}
              data-testid={`customer-summary-skeleton-${idx}`}
              className="mac-glass-skeleton rounded-2xl p-3.5"
            >
              <div className="mac-skeleton-shimmer h-3 w-24 rounded-md" />
              <div className="mac-skeleton-shimmer mt-2 h-6 w-14 rounded-lg" />
            </div>
          ))}
        </div>

        {/* Filter Tab Bar Skeleton */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {[112, 92, 104, 138, 152].map((widthPx, idx) => (
            <div
              key={idx}
              style={{ width: `${widthPx}px` }}
              className="mac-glass-skeleton h-10 shrink-0 rounded-xl p-2"
            >
              <div className="mac-skeleton-shimmer h-full w-full rounded-lg" />
            </div>
          ))}
        </div>
      </div>

      {/* Order Cards Shimmer Skeleton */}
      <div className="space-y-4">
        {Array.from({ length: SKELETON_CARD_COUNTS.customerOrders }).map((_, cardIdx) => (
          <article
            key={cardIdx}
            data-testid={`customer-order-skeleton-card-${cardIdx}`}
            className="mac-glass-skeleton rounded-3xl p-5"
          >
            {/* Header Row: Token Badge + Status Pill + Slot Metadata + Total Amount */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-4">
              <div className="flex items-center gap-3">
                <div className="mac-skeleton-token-shimmer flex h-12 w-16 shrink-0 items-center justify-center rounded-2xl" />
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="mac-skeleton-shimmer h-5 w-36 rounded-full" />
                    <div className="mac-skeleton-shimmer h-4 w-20 rounded-md" />
                    <div className="mac-skeleton-shimmer h-4 w-28 rounded-md" />
                  </div>
                  <div className="mac-skeleton-shimmer h-3.5 w-64 max-w-full rounded-md" />
                </div>
              </div>

              <div className="space-y-1.5 text-right">
                <div className="mac-skeleton-shimmer ml-auto h-6 w-16 rounded-lg" />
                <div className="mac-skeleton-shimmer ml-auto h-3 w-32 rounded-md" />
              </div>
            </div>

            {/* Delivery-App Style Live ETA Header & 0-100% Full-Filling Bar Skeleton */}
            <div className="mt-5 rounded-2xl border border-slate-200/70 bg-white/55 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1.5">
                  <div className="mac-skeleton-shimmer h-4 w-52 rounded-md" />
                  <div className="mac-skeleton-shimmer h-3 w-40 rounded-md" />
                </div>
                <div className="flex items-center gap-2">
                  <div className="mac-skeleton-shimmer h-4 w-20 rounded-md" />
                  <div className="mac-skeleton-shimmer h-4 w-10 rounded-md" />
                </div>
              </div>

              {/* Shimmering Progress Track */}
              <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-200/75">
                <div
                  className="mac-skeleton-shimmer h-full rounded-full"
                  style={{ width: cardIdx === 0 ? '68%' : '42%' }}
                />
              </div>

              {/* 4 Delivery Milestones */}
              <div className="mt-2.5 grid grid-cols-4 gap-2">
                {[0, 1, 2, 3].map((step) => (
                  <div
                    key={step}
                    className={`flex items-center gap-1 ${step === 3 ? 'justify-end' : ''}`}
                  >
                    <div className="mac-skeleton-shimmer h-3.5 w-24 max-w-full rounded-md" />
                  </div>
                ))}
              </div>
            </div>

            {/* Snapshot Items List Skeleton */}
            <div className="mt-4 space-y-2 rounded-2xl bg-white/55 p-3.5">
              <div className="flex items-center justify-between">
                <div className="mac-skeleton-shimmer h-3.5 w-44 rounded-md" />
                <div className="mac-skeleton-shimmer h-3.5 w-12 rounded-md" />
              </div>
              <div className="flex items-center justify-between">
                <div className="mac-skeleton-shimmer h-3.5 w-36 rounded-md" />
                <div className="mac-skeleton-shimmer h-3.5 w-10 rounded-md" />
              </div>
            </div>

            {/* Action Footer Skeleton */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-2">
              <div className="mac-skeleton-shimmer h-4 w-56 rounded-md" />
              <div className="flex flex-wrap items-center gap-2">
                <div className="mac-skeleton-shimmer h-11 w-44 rounded-xl" />
                <div className="mac-skeleton-shimmer h-11 w-28 rounded-xl" />
              </div>
            </div>
          </article>
        ))}
      </div>
      <span className="sr-only">Syncing live campus canteen orders...</span>
    </div>
  );
};

/**
 * High-Craft mac-glass Shimmer Skeleton Loader for KitchenQueueView.
 * Mirrors the exact layout of:
 *   1. Real-Time Station Urgency Distribution Card (Search input, Stacked Bar, 5 Urgency Filter Pills)
 *   2. 2-Column Kitchen KDS Ticket Grid (Token Badge, Dine-in/Takeaway, Start-Cooking Countdown Strip, Dish Prep List & 2-Button Action Row)
 */
export const KitchenQueueSkeleton: React.FC<{ showUrgencyHeader?: boolean }> = ({
  showUrgencyHeader = true,
}) => {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading live kitchen preparation queue"
      data-testid="kitchen-queue-skeleton"
      className="space-y-5"
    >
      {showUrgencyHeader && (
        <div
          data-testid="kitchen-urgency-skeleton"
          className="mac-glass-skeleton rounded-3xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5">
              <div className="mac-skeleton-shimmer h-4 w-56 rounded-md" />
              <div className="mac-skeleton-shimmer h-3 w-72 max-w-full rounded-md" />
            </div>
            <div className="mac-skeleton-shimmer h-9 w-full rounded-xl sm:w-64" />
          </div>

          {/* Stacked Proportion Bar Shimmer */}
          <div className="mac-skeleton-shimmer h-3 w-full rounded-full" />

          {/* 5 Interactive Urgency Filter Pill Skeletons */}
          <div className="flex flex-wrap items-center gap-2">
            {[108, 126, 118, 114, 136].map((widthPx, idx) => (
              <div
                key={idx}
                style={{ width: `${widthPx}px` }}
                className="mac-skeleton-shimmer h-9 rounded-xl"
              />
            ))}
          </div>
        </div>
      )}

      {/* 2-Column Kitchen KDS Ticket Cards Skeleton */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {Array.from({ length: SKELETON_CARD_COUNTS.kitchenTickets }).map((_, idx) => (
          <article
            key={idx}
            data-testid={`kitchen-ticket-skeleton-card-${idx}`}
            className="mac-glass-skeleton flex flex-col justify-between rounded-3xl p-5"
          >
            <div>
              {/* Top Row: Token Badge, Order Type, Student Name, Ready-By */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-200/70 pb-3.5">
                <div className="flex items-center gap-3">
                  <div className="mac-skeleton-token-shimmer flex h-12 w-16 shrink-0 items-center justify-center rounded-2xl" />
                  <div className="space-y-2">
                    <div className="mac-skeleton-shimmer h-4 w-28 rounded-md" />
                    <div className="mac-skeleton-shimmer h-3.5 w-40 rounded-md" />
                  </div>
                </div>
                <div className="space-y-1.5 text-right">
                  <div className="mac-skeleton-shimmer ml-auto h-3 w-14 rounded-md" />
                  <div className="mac-skeleton-shimmer ml-auto h-5 w-20 rounded-md" />
                </div>
              </div>

              {/* Start Cooking At & Countdown Strip Skeleton */}
              <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl bg-white/65 px-3.5 py-2.5">
                <div className="mac-skeleton-shimmer h-4 w-48 rounded-md" />
                <div className="mac-skeleton-shimmer h-4 w-24 rounded-md" />
              </div>

              {/* Items to Prepare Skeleton */}
              <div className="mt-3.5 space-y-2.5 rounded-2xl bg-white/65 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="mac-skeleton-shimmer h-4 w-40 rounded-md" />
                    <div className="mac-skeleton-shimmer h-5 w-24 rounded-lg" />
                  </div>
                  <div className="mac-skeleton-shimmer h-3.5 w-14 rounded-md" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="mac-skeleton-shimmer h-4 w-36 rounded-md" />
                  <div className="mac-skeleton-shimmer h-3.5 w-14 rounded-md" />
                </div>
              </div>
            </div>

            {/* Kitchen Workflow Buttons Skeleton */}
            <div className="mt-4 grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
              <div className="mac-skeleton-shimmer h-11 w-full rounded-xl" />
              <div className="mac-skeleton-shimmer h-11 w-full rounded-xl" />
            </div>
          </article>
        ))}
      </div>
      <span className="sr-only">Syncing live kitchen preparation queue...</span>
    </div>
  );
};

/**
 * High-Craft mac-glass Shimmer Skeleton Loader for the Kitchen Stock Switchboard & Inventory Grid.
 */
export const KitchenInventorySkeleton: React.FC = () => {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading kitchen menu inventory"
      data-testid="kitchen-inventory-skeleton"
      className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
    >
      {Array.from({ length: SKELETON_CARD_COUNTS.kitchenInventoryItems }).map((_, idx) => (
        <div
          key={idx}
          data-testid={`kitchen-inventory-skeleton-card-${idx}`}
          className="mac-glass-skeleton flex flex-col justify-between gap-2.5 rounded-2xl p-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1.5">
              <div className="mac-skeleton-shimmer h-4 w-36 rounded-md" />
              <div className="mac-skeleton-shimmer h-3 w-24 rounded-md" />
            </div>
            <div className="mac-skeleton-shimmer h-8 w-20 rounded-xl" />
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-slate-200/60 pt-2">
            <div className="mac-skeleton-shimmer h-6 w-28 rounded-lg" />
            <div className="mac-skeleton-shimmer h-8 w-24 rounded-xl" />
          </div>
        </div>
      ))}
    </div>
  );
};

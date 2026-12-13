"use client";

import { Skeleton } from "@/components/ui/skeleton";
import type { SellerEarningsSummaryDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Amount, HideAmountsButton } from "./Amount";
import { SectionError } from "./SectionError";
import type { Loadable } from "./walletUtils";

/**
 * The seller's money in three plain amounts. Payouts are automatic, so there
 * is nothing to withdraw: money is on its way, still in escrow, or paid out.
 * A failed load shows an error with "Try again", never ₦0.
 */
export function WalletBalance({
  earnings,
  onRetry,
}: {
  earnings: Loadable<SellerEarningsSummaryDTO>;
  onRetry: () => Promise<void>;
}) {
  if (earnings.state === "error") {
    return (
      <SectionError
        title="We couldn't load your balance."
        description="Your money is safe. This is only the page."
        onRetry={onRetry}
      />
    );
  }

  const items = [
    {
      key: "owed",
      label: "On its way to you",
      hint: "From released orders. Most arrive within minutes.",
      value: earnings.state === "ready" ? earnings.data.availableBalance ?? 0 : null,
      strong: true,
    },
    {
      key: "escrow",
      label: "In escrow (buyer checking)",
      hint: "Held until the buyer accepts the item or their check time ends.",
      value: earnings.state === "ready" ? earnings.data.pendingBalance ?? 0 : null,
    },
    {
      key: "paid",
      label: "Paid out so far",
      hint: "Already in your bank account.",
      value: earnings.state === "ready" ? earnings.data.totalPaidOut ?? 0 : null,
    },
  ];

  return (
    <section
      aria-labelledby="balance-heading"
      aria-busy={earnings.state === "loading" || undefined}
      className="rounded-card border border-ink/15 bg-surface shadow-soft-sm"
    >
      <div className="flex items-center justify-between gap-3 border-b border-ink/10 py-1 pl-5 pr-2 sm:pl-6">
        <h2 id="balance-heading" className="font-primary text-lg font-semibold tracking-[-0.02em]">
          Your money
        </h2>
        <HideAmountsButton />
      </div>
      <dl className="grid grid-cols-1 divide-y divide-ink/10 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {items.map((item) => (
          <div key={item.key} className="flex flex-col gap-1 p-5 sm:p-6">
            <dt className="text-sm font-medium text-ink-medium">{item.label}</dt>
            <dd
              className={cn(
                "font-primary font-semibold tabular-nums tracking-[-0.02em] text-ink",
                item.strong ? "text-3xl" : "text-2xl"
              )}
            >
              {item.value === null ? (
                <>
                  <span className="sr-only">Loading</span>
                  <Skeleton className={cn("my-1", item.strong ? "h-8 w-36" : "h-7 w-28")} />
                </>
              ) : (
                <Amount value={item.value} />
              )}
            </dd>
            <dd className="text-sm text-ink-medium">{item.hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

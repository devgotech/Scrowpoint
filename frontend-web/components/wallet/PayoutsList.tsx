"use client";

import Link from "next/link";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { Skeleton } from "@/components/ui/skeleton";
import type { PayoutDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SectionError } from "./SectionError";
import { PAYOUT_LABELS, naira, shortOrder, when, type Loadable } from "./walletUtils";

/** One payout per released order, newest first, with what each status means. */
export function PayoutsList({ payouts, onRetry }: { payouts: Loadable<PayoutDTO[]>; onRetry: () => Promise<void> }) {
  return (
    <section aria-labelledby="payouts-heading" className="rounded-card border border-ink/15 bg-surface shadow-soft-sm">
      <div className="border-b border-ink/10 p-5">
        <h2 id="payouts-heading" className="font-primary text-lg font-semibold tracking-[-0.02em]">
          Payouts
        </h2>
        <p className="mt-0.5 text-sm text-ink-medium">One for each released order, newest first.</p>
      </div>

      {payouts.state === "loading" ? (
        <ul role="status" aria-busy="true" className="divide-y divide-ink/10">
          <li className="sr-only">Loading your payouts…</li>
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-start justify-between gap-4 p-5">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-48" />
              </div>
              <div className="space-y-2">
                <Skeleton className="ml-auto h-5 w-24" />
                <Skeleton className="ml-auto h-6 w-16 rounded-full" />
              </div>
            </li>
          ))}
        </ul>
      ) : payouts.state === "error" ? (
        <div className="p-5">
          <SectionError
            title="We couldn't load your payouts."
            description="Your money is safe. This is only the page."
            onRetry={onRetry}
          />
        </div>
      ) : payouts.data.length === 0 ? (
        <div className="flex flex-col items-center gap-2 p-5 text-center">
          <StateFigure kind="no-payouts" className="max-w-xs" />
          <p className="max-w-xs text-sm text-ink-medium">
            No payouts yet. When a buyer accepts an item, its money is sent here automatically.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-ink/10">
          {payouts.data.map((p) => {
            const label = PAYOUT_LABELS[p.status] ?? PAYOUT_LABELS.processing;
            const meta = [p.account, when(p.paidAt ?? p.createdAt), p.status === "held" ? "" : p.reference]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={p.id} className="space-y-2 p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-ink">
                      {p.orderId ? (
                        <Link
                          href={`/escrow/${p.orderId}`}
                          className="inline-flex min-h-11 items-center underline decoration-ink/25 underline-offset-4 hover:decoration-ink sm:min-h-0"
                        >
                          Order {shortOrder(p.orderId)}
                        </Link>
                      ) : p.kind === "return_cost" ? (
                        "Return delivery refund"
                      ) : (
                        "Payout"
                      )}
                    </p>
                    <p className="mt-0.5 break-words text-xs text-ink-medium">{meta}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-base font-semibold tabular-nums text-ink">{naira(p.amount)}</p>
                    <span className={cn("mt-1 inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold", label.tone)}>
                      {label.label}
                    </span>
                  </div>
                </div>
                {p.deductions && p.deductions.length > 0 && (
                  <p className="text-sm text-ink-medium">
                    {naira(p.deductions.reduce((sum, d) => sum + d.amount, 0))} of {naira(p.gross ?? p.amount)} kept for a
                    buyer&apos;s return delivery cost.
                  </p>
                )}
                {(p.status === "held" || p.status === "failed") && p.failureReason && (
                  <p className="text-sm text-ink">{p.failureReason}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

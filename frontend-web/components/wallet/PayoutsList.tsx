"use client";

import Link from "next/link";
import { AlertCircle, FileText, RefreshCw, Search } from "lucide-react";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { PayoutDTO, PayoutMonthDTO, PayoutStatusFilter, SellerEarningsSummaryDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Amount } from "./Amount";
import { SectionError } from "./SectionError";
import type { PayoutHistoryState } from "./usePayoutHistory";
import { PAYOUT_LABELS, shortOrder, when } from "./walletUtils";

const STATUS_FILTERS: { value: PayoutStatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "paid", label: "Paid" },
  { value: "waiting", label: "Waiting on you" },
  { value: "sending", label: "Sending" },
];

// Months are counted in Lagos time, as the server does.
const monthKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit" });
const monthNameFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", month: "long", year: "numeric" });
const monthKey = (iso: string) => monthKeyFormat.format(new Date(iso)).slice(0, 7);

/** Does a pinned payout match the search? (The server filters the rest.) */
function matchesSearch(p: PayoutDTO, q: string) {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const order = shortOrder(p.orderId).toLowerCase().replace(/^#/, "");
  return p.reference.toLowerCase().includes(needle) || (order !== "" && order.includes(needle.replace(/^#/, "")));
}

/**
 * The seller's payouts, newest first, a page at a time and grouped by month.
 * Held and failed payouts are pinned at the top under "Needs you" and only
 * there (never repeated in the months below), so they can't be missed.
 */
export function PayoutsList({
  payouts,
  onGetStatement,
  courierCharges = [],
}: {
  payouts: PayoutHistoryState;
  onGetStatement: () => void;
  /** Courier costs still to be taken from the next payouts (after at-fault refunds). */
  courierCharges?: NonNullable<SellerEarningsSummaryDTO["pendingCourierCharges"]>;
}) {
  const { history, needsAction, status, search, query, refreshing, more, hasAny } = payouts;
  const filtered = status !== "all" || query.trim() !== "";
  const pinnedIds = new Set(needsAction.map((p) => p.id));
  // "Needs you" shows unless the status filter is about something else.
  const pinned =
    status === "all" || status === "waiting" ? needsAction.filter((p) => matchesSearch(p, query)) : [];
  const listed = history.state === "ready" ? history.data.items.filter((p) => !pinnedIds.has(p.id)) : [];
  const groups = groupByMonth(listed);
  const nextCursor = history.state === "ready" ? history.data.nextCursor : undefined;

  return (
    <section aria-labelledby="payouts-heading" className="rounded-card border border-ink/15 bg-surface shadow-soft-sm">
      <div className="flex flex-col gap-3 border-b border-ink/10 p-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="payouts-heading" className="font-primary text-lg font-semibold tracking-[-0.02em]">
            Payouts
          </h2>
          <p className="mt-0.5 text-sm text-ink-medium">One for each released order, newest first.</p>
        </div>
        <Button variant="secondary" leadingIcon={<FileText />} onClick={onGetStatement} className="self-start">
          Get a statement
        </Button>
      </div>

      {courierCharges.length > 0 && (
        <div className="border-b border-ink/10">
          <h3 className="bg-state-warning/10 px-5 py-2.5 text-sm font-semibold text-ink">Coming out of your next payout</h3>
          <ul className="divide-y divide-ink/10">
            {courierCharges.map((c) => (
              <li key={c.orderId} className="flex items-start justify-between gap-4 p-5">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-ink">
                    <Link
                      href={`/escrow/${c.orderId}`}
                      className="inline-flex min-h-11 items-center underline decoration-ink/25 underline-offset-4 hover:decoration-ink sm:min-h-0"
                    >
                      Courier cost, order {shortOrder(c.orderId)}
                    </Link>
                  </p>
                  <p className="mt-0.5 text-sm text-ink-medium">
                    The buyer was refunded because of a problem with the item, and we had already paid the courier. It&apos;s taken from your
                    next payout, and the rest from the ones after if that one is smaller.
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-base font-semibold text-ink">
                    −<Amount value={c.owed} />
                  </p>
                  <span className="mt-1 inline-block rounded-full border border-state-warning-strong/40 px-2.5 py-0.5 text-xs font-semibold text-ink">
                    Pending
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(hasAny || filtered) && history.state !== "error" && (
        <div className="flex flex-col gap-3 border-b border-ink/10 p-5">
          <fieldset>
            <legend className="sr-only">Show</legend>
            <div className="flex flex-wrap gap-2">
              {STATUS_FILTERS.map((f) => (
                <label
                  key={f.value}
                  className={cn(
                    "inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
                    status === f.value ? "border-ink bg-ink text-surface" : "border-ink/30 text-ink hover:border-ink/60"
                  )}
                >
                  <input
                    type="radio"
                    name="payout-status"
                    value={f.value}
                    checked={status === f.value}
                    onChange={() => payouts.setStatus(f.value)}
                    className="sr-only"
                  />
                  {f.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="relative">
            <label htmlFor="payout-search" className="sr-only">
              Order number or reference
            </label>
            <Input
              id="payout-search"
              type="search"
              value={search}
              onChange={(e) => payouts.setSearch(e.target.value)}
              placeholder="Order number or reference"
              autoComplete="off"
              leading={<Search className="size-4" />}
            />
          </div>
        </div>
      )}

      {history.state === "loading" ? (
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
      ) : history.state === "error" ? (
        <div className="p-5">
          <SectionError
            title="We couldn't load your payouts."
            description="Your money is safe. This is only the page."
            onRetry={payouts.reload}
          />
        </div>
      ) : !filtered && listed.length === 0 && needsAction.length === 0 && !nextCursor ? (
        <div className="flex flex-col items-center gap-2 p-5 text-center">
          <StateFigure kind="no-payouts" className="max-w-xs" />
          <p className="max-w-xs text-sm text-ink-medium">
            No payouts yet. When a buyer accepts an item, its money is sent here automatically.
          </p>
        </div>
      ) : (
        <div aria-busy={refreshing || undefined} className={cn("transition-opacity", refreshing && "opacity-60")}>
          {pinned.length > 0 && (
            <div className="border-b border-ink/10">
              <h3 className="bg-state-warning/10 px-5 py-2.5 text-sm font-semibold text-ink">Needs you</h3>
              <ul className="divide-y divide-ink/10">
                {pinned.map((p) => (
                  <PayoutRow key={p.id} payout={p} />
                ))}
              </ul>
            </div>
          )}

          {groups.map((group) => (
            <div key={group.key}>
              <h3 className="border-b border-ink/10 bg-surface-muted px-5 py-2.5 text-sm font-semibold text-ink">
                <MonthHeading sample={group.items[0]} totals={history.data.months[group.key]} />
              </h3>
              <ul className="divide-y divide-ink/10">
                {group.items.map((p) => (
                  <PayoutRow key={p.id} payout={p} />
                ))}
              </ul>
            </div>
          ))}

          {pinned.length === 0 && listed.length === 0 && !nextCursor && (
            <p className="p-5 text-sm text-ink-medium" role="status">
              No payouts match.
            </p>
          )}

          {more === "error" ? (
            <div role="alert" className="flex flex-col gap-3 border-t border-ink/10 p-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-start gap-2 text-sm text-ink">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-state-error-strong" aria-hidden="true" />
                We couldn&apos;t load more payouts.
              </p>
              <Button variant="secondary" leadingIcon={<RefreshCw />} onClick={() => void payouts.loadMore()}>
                Try again
              </Button>
            </div>
          ) : nextCursor ? (
            <div className="border-t border-ink/10 p-5">
              <Button variant="secondary" block loading={more === "loading"} onClick={() => void payouts.loadMore()}>
                Show more
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** "December 2026 · ₦1,240,000 paid · 8 payouts" */
function MonthHeading({ sample, totals }: { sample: PayoutDTO; totals?: PayoutMonthDTO }) {
  const name = monthNameFormat.format(new Date(sample.createdAt));
  if (!totals) return <>{name}</>;
  return (
    <>
      {name} · <Amount value={totals.paidAmount} /> paid · {totals.count} {totals.count === 1 ? "payout" : "payouts"}
    </>
  );
}

function PayoutRow({ payout: p }: { payout: PayoutDTO }) {
  const label = PAYOUT_LABELS[p.status] ?? PAYOUT_LABELS.processing;
  const meta = [p.account, when(p.paidAt ?? p.createdAt), p.status === "held" ? "" : p.reference].filter(Boolean).join(" · ");
  return (
    <li className="space-y-2 p-5">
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
          <p className="mt-0.5 break-words text-sm text-ink-medium">{meta}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-base font-semibold text-ink">
            <Amount value={p.amount} />
          </p>
          <span className={cn("mt-1 inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold", label.tone)}>
            {label.label}
          </span>
        </div>
      </div>
      {p.deductions && p.deductions.length > 0 && (
        <p className="text-sm text-ink-medium">
          <Amount value={p.deductions.reduce((sum, d) => sum + d.amount, 0)} /> of <Amount value={p.gross ?? p.amount} /> kept
          for {keptFor(p.deductions)}.
        </p>
      )}
      {(p.status === "held" || p.status === "failed") && p.failureReason && <p className="text-sm text-ink">{p.failureReason}</p>}
    </li>
  );
}

/** What a payout's deductions were kept for, in words: a return delivery cost, a courier cost for an order, or both. */
function keptFor(deductions: NonNullable<PayoutDTO["deductions"]>): string {
  const courier = deductions.filter((d) => d.courierRechargeId);
  const returns = deductions.length - courier.length;
  const parts: string[] = [];
  if (returns > 0) parts.push("a buyer's return delivery cost");
  const orders = [...new Set(courier.map((d) => (d.orderId ? shortOrder(d.orderId) : "")).filter(Boolean))];
  if (courier.length > 0) parts.push(orders.length > 0 ? `courier cost, order ${orders.join(", ")}` : "a courier cost");
  return parts.join(" and ");
}

function groupByMonth(items: PayoutDTO[]): { key: string; items: PayoutDTO[] }[] {
  const groups: { key: string; items: PayoutDTO[] }[] = [];
  for (const p of items) {
    const key = monthKey(p.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(p);
    else groups.push({ key, items: [p] });
  }
  return groups;
}

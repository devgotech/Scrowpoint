"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, Hand } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { PageHeading } from "@/components/ui/page-heading";
import { StatusChip, type ChipTone } from "@/components/ui/status-chip";
import { ListSkeleton, LoadError } from "@/components/ui/states";
import { useAccountActivity, type EscrowTrade } from "@/components/providers/useAccountActivity";
import { nextAction, type NextAction } from "@/components/escrow/nextAction";
import { deadlineDate } from "@/components/escrow/NextStepCard";
import { escrowStateOf, useNow } from "@/components/escrow/useEscrowOrder";
import { mediaImageUrl } from "@/lib/mediaUrl";
import { cn } from "@/lib/utils";

/**
 * Route: /escrow, the signed-in user's orders, as buyer and seller.
 *
 * Each row says what happens next, in the same words as that order's Next
 * step card, with its deadline. Orders waiting on you come first.
 */

type Side = "all" | "buying" | "selling";
type Row = { trade: EscrowTrade; action: NextAction; now: number };

const SIDES: { id: Side; label: string }[] = [
  { id: "all", label: "All" },
  { id: "buying", label: "Buying" },
  { id: "selling", label: "Selling" },
];

const CHIP: Record<NextAction["tone"], { tone: ChipTone; icon: React.ComponentType<{ className?: string }> }> = {
  action: { tone: "amber", icon: Hand },
  problem: { tone: "red", icon: AlertTriangle },
  wait: { tone: "slate", icon: Clock },
  done: { tone: "green", icon: CheckCircle2 },
};

const naira = (amount: number) => `₦${Math.round(amount).toLocaleString("en-NG")}`;

function actionOf(t: EscrowTrade): NextAction {
  const buying = t.side === "buying";
  const createdAt = t.createdAt;
  return nextAction({
    role: buying ? "buyer" : "seller",
    state: escrowStateOf(t.escrowState),
    method: t.fulfillmentMethod ?? "shipping",
    sellerName: t.listing?.seller?.displayName || "the seller",
    buyerName: t.buyerName || "the buyer",
    itemPrice: t.itemPrice ?? 0,
    total: t.totalAmount,
    sellerAmount: (t.itemPrice ?? 0) + (t.deliveryFee ?? 0),
    // An unpaid order is cancelled 24 hours after it was placed.
    paymentDeadline: createdAt ? new Date(Date.parse(createdAt) + 24 * 3_600_000).toISOString() : null,
    inspectionEnds: t.inspectionExpiresAt ?? null,
    cancelledByBuyer: t.cancelReason === "buyer_cancelled",
  });
}

export default function EscrowTradesPage() {
  const { loaded, tradesFailed, trades, refresh } = useAccountActivity();
  const [side, setSide] = useState<Side>("all");
  const now = useNow(60_000);

  const rows: Row[] = trades.map((trade) => ({ trade, action: actionOf(trade), now }));
  const shown = side === "all" ? rows : rows.filter((r) => r.trade.side === side);
  const needsYou = shown.filter((r) => r.action.tone === "action" || r.action.tone === "problem");
  const waiting = shown.filter((r) => r.action.tone === "wait");
  const finished = shown.filter((r) => r.action.tone === "done");
  const sells = trades.some((t) => t.side === "selling");

  return (
    <div className="flex min-h-screen flex-col bg-paper pb-20 font-secondary text-ink antialiased md:pb-0">
      <Navbar />
      <main className="w-full flex-1 py-8 sm:py-12">
        <div className="mx-auto max-w-3xl space-y-6 px-4 sm:px-8">
          <PageHeading title="Your orders" description="Everything you've bought or sold with escrow, with what happens next on each." />

          {!loaded ? (
            <ListSkeleton rows={3} />
          ) : tradesFailed && trades.length === 0 ? (
            <LoadError
              title="We couldn't load your orders"
              description="Your orders and any money in escrow are safe. Check your connection and try again."
              onRetry={refresh}
            />
          ) : trades.length === 0 ? (
            <EmptyState
              figure={<StateFigure kind="empty-vault" />}
              title="No orders yet"
              description="When you buy or sell a gadget, the payment is held here until the buyer has checked it."
              actionLabel="Browse the marketplace"
              actionHref="/marketplace"
            />
          ) : (
            <>
              {tradesFailed && (
                <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                  Some of your orders couldn&apos;t be loaded. They&apos;re safe; refresh in a moment to see them all.
                </p>
              )}

              {sells && (
                <div className="flex gap-2" role="group" aria-label="Show orders">
                  {SIDES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={side === s.id}
                      onClick={() => setSide(s.id)}
                      className={cn(
                        "min-h-11 rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2",
                        side === s.id ? "border-ink bg-ink font-semibold text-white" : "border-ink/20 bg-surface hover:border-ink"
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              )}

              <Group id="needs-you" title="Needs you" rows={needsYou} empty="Nothing needs you right now." />
              <Group id="waiting" title="In progress" rows={waiting} />
              <Group id="finished" title="Finished" rows={finished} />
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function Group({ id, title, rows, empty }: { id: string; title: string; rows: Row[]; empty?: string }) {
  if (rows.length === 0 && !empty) return null;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="flex items-center gap-2 text-base font-semibold">
        {title}
        <span className="text-ink-medium tabular-nums">{rows.length}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-medium">{empty}</p>
      ) : (
        <ul className="divide-y divide-ink/10 overflow-hidden rounded-card border border-ink/15 bg-surface">
          {rows.map((r) => (
            <li key={r.trade.id}>
              <TradeRow row={r} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TradeRow({ row: { trade, action, now } }: { row: Row }) {
  const buying = trade.side === "buying";
  const name = [trade.listing?.brand, trade.listing?.model, trade.listing?.storage].filter(Boolean).join(" ") || "Your gadget";
  const photo = [...(trade.listing?.media ?? [])]
    .filter((m) => (m.mediaType ?? "photo") === "photo")
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0]?.mediaUrl;
  const other = buying ? trade.listing?.seller?.displayName : trade.buyerName;
  const chip = CHIP[action.tone];
  const chipLabel = action.tone === "action" ? "Your turn" : action.tone === "problem" ? "Problem" : action.tone === "done" ? "Finished" : action.waitingOn ? `Waiting on ${action.waitingOn}` : "In progress";
  const deadlinePassed = action.deadline && Date.parse(action.deadline.at) < now;

  return (
    <Link
      href={`/escrow/${encodeURIComponent(trade.id)}`}
      className="flex items-center gap-3 p-4 transition-colors sm:gap-4 hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink sm:p-5"
    >
      <div className="size-14 shrink-0 self-start overflow-hidden rounded-ui border border-ink/10 bg-paper sm:size-16">
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mediaImageUrl(photo, 160)} alt="" className="size-full object-cover" />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="line-clamp-2 text-base font-semibold">{name}</p>
          <p className="shrink-0 text-base font-semibold tabular-nums">{naira(trade.totalAmount)}</p>
        </div>
        <p className="truncate text-sm text-ink-medium">
          {buying ? "Buying" : "Selling"}
          {other ? ` · ${buying ? "from" : "to"} ${other}` : ""}
          <span className="hidden sm:inline"> · Order {trade.id.slice(0, 8).toUpperCase()}</span>
        </p>
        <p className="text-sm font-medium">{action.title}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusChip tone={chip.tone} icon={chip.icon} size="sm">
            {chipLabel}
          </StatusChip>
          {action.deadline && !deadlinePassed && (
            <span className="text-sm text-ink-medium">
              {action.deadline.label} {deadlineDate(action.deadline.at)}
            </span>
          )}
        </div>
      </div>
      <ChevronRight className="size-5 shrink-0 text-ink-medium" aria-hidden="true" />
    </Link>
  );
}

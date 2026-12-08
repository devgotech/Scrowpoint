"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Lock } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { useAccountActivity, type EscrowTrade } from "@/components/providers/useAccountActivity";
import { OPEN_ESCROW_STATES } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Route: /escrow — the signed-in user's escrow trades, as buyer and seller.
 * New users see an empty state that points them to the marketplace.
 */

const STATE_LABELS: Record<string, string> = {
  created: "Created",
  pending_payment: "Awaiting payment",
  funds_held: "Funds held in escrow",
  in_transit: "In transit",
  inspection_period: "Inspection period",
  completed: "Completed",
  disputed: "In dispute",
  refunded: "Refunded",
  released_manual: "Released",
  cancelled: "Cancelled",
};

function formatNaira(amount: number, currency = "NGN") {
  try {
    return new Intl.NumberFormat("en-NG", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `₦${Math.round(amount).toLocaleString()}`;
  }
}

function TradeRow({ trade }: { trade: EscrowTrade }) {
  const open = OPEN_ESCROW_STATES.includes(trade.escrowState);
  return (
    <Link
      href={`/escrow/${encodeURIComponent(trade.id)}`}
      className="flex items-center justify-between gap-4 border border-ink-faint bg-surface p-4 rounded-card hover:border-ink/40 transition-colors"
    >
      <div className="min-w-0 space-y-1">
        <p className="font-primary text-sm font-bold text-ink truncate">
          {[trade.listing?.brand, trade.listing?.model].filter(Boolean).join(" ") || "Escrow trade"}
        </p>
        <p className="font-mono text-caption uppercase tracking-wider text-ink/55">
          {trade.side === "buying" ? "Buying" : "Selling"} · {new Date(trade.createdAt).toLocaleDateString()}
        </p>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <div className="text-right space-y-1">
          <p className="font-mono text-sm font-semibold text-ink">{formatNaira(trade.totalAmount, trade.currency)}</p>
          <span
            className={cn(
              "inline-block px-2 py-0.5 rounded-full text-caption font-mono",
              trade.escrowState === "disputed"
                ? "bg-state-error/10 text-state-error-strong"
                : open
                ? "bg-trust/10 text-trust-strong"
                : "bg-ink/5 text-ink/60"
            )}
          >
            {STATE_LABELS[trade.escrowState] || trade.escrowState}
          </span>
        </div>
        <ArrowRight className="h-4 w-4 text-ink/40" />
      </div>
    </Link>
  );
}

export default function EscrowTradesPage() {
  const { loaded, tradesFailed, trades, openTrades, refresh } = useAccountActivity();
  const closedTrades = trades.filter((t) => !OPEN_ESCROW_STATES.includes(t.escrowState));

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased pb-20 md:pb-0">
      <Navbar />
      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[920px] px-4 sm:px-8 space-y-8">
          <div className="pb-6 border-b border-ink-faint">
            <h1 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.04em] flex items-center gap-2.5">
              <Lock className="h-6 w-6" />
              My Escrow Trades
            </h1>
            <p className="text-sm text-ink/65 mt-1">
              Every purchase and sale protected by Scrowpoint escrow, newest first.
            </p>
          </div>

          {!loaded ? (
            <div className="space-y-3" aria-busy="true" aria-label="Loading trades">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-[74px] border border-ink-faint bg-surface rounded-card animate-pulse" />
              ))}
            </div>
          ) : tradesFailed && trades.length === 0 ? (
            <EmptyState
              role="alert"
              figure={<StateFigure kind="offline" />}
              title="We couldn't load your trades"
              description="Your trades and any money in escrow are safe; we just couldn't reach them right now. Please try again in a moment."
              actionLabel="Try again"
              onAction={refresh}
            />
          ) : trades.length === 0 ? (
            <EmptyState
              figure={<StateFigure kind="empty-vault" />}
              title="No escrow trades yet"
              description="When you buy or sell a gadget, the payment is held safely here until the buyer confirms it arrived as described."
              actionLabel="Browse the marketplace"
              actionHref="/marketplace"
            />
          ) : (
            <div className="space-y-8">
              {tradesFailed && (
                <p role="alert" className="text-sm text-state-error-strong">
                  Some of your trades couldn&apos;t be loaded. They&apos;re safe; refresh in a moment to see them all.
                </p>
              )}
              <section className="space-y-3">
                <h2 className="label">Open ({openTrades.length})</h2>
                {openTrades.length === 0 ? (
                  <p className="text-sm text-ink/60">No open trades right now.</p>
                ) : (
                  openTrades.map((t) => <TradeRow key={t.id} trade={t} />)
                )}
              </section>
              {closedTrades.length > 0 && (
                <section className="space-y-3">
                  <h2 className="label">Past ({closedTrades.length})</h2>
                  {closedTrades.map((t) => (
                    <TradeRow key={t.id} trade={t} />
                  ))}
                </section>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

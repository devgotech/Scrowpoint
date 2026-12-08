"use client";

import React from "react";
import { DollarSign, Lock, ShieldCheck, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * SellerStatsOverview: the seller's money and orders at a glance, from the
 * earnings summary and their orders. Payouts go to the bank automatically,
 * so there's no "available to withdraw" figure.
 */

export interface SellerStatsData {
  /** Sale prices of paid orders not yet released. */
  inEscrowNaira: number;
  /** Released to the seller, payout not yet in their bank. */
  onItsWayNaira: number;
  /** Paid into the seller's bank so far. */
  paidOutNaira: number;
  /** Orders still in progress (awaiting payment to disputed). */
  openOrders: number;
  /** Orders settled in the seller's favour. */
  completedOrders: number;
}

/** Made-up figures for the /sandbox design gallery only. */
export const SAMPLE_SELLER_STATS: SellerStatsData = {
  inEscrowNaira: 1530000,
  onItsWayNaira: 420000,
  paidOutNaira: 8450000,
  openOrders: 3,
  completedOrders: 18,
};

export interface SellerStatsOverviewProps {
  stats: SellerStatsData;
  className?: string;
}

export function SellerStatsOverview({ stats, className }: SellerStatsOverviewProps) {
  const formatNaira = (val: number) => {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0,
    }).format(val);
  };
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  const cards = [
    {
      label: "In Escrow",
      value: formatNaira(stats.inEscrowNaira),
      subtext: "Held until buyers confirm their gadgets",
      icon: Lock,
      isHighlight: true,
      badgeText: "Protected",
    },
    {
      label: "On Its Way",
      value: formatNaira(stats.onItsWayNaira),
      subtext: "Released and being sent to your bank",
      icon: DollarSign,
      badgeText: "Automatic",
    },
    {
      label: "Paid Out",
      value: formatNaira(stats.paidOutNaira),
      subtext: "Paid into your bank so far",
      icon: TrendingUp,
      badgeText: "Total",
    },
    {
      label: "Orders",
      value: String(stats.openOrders),
      subtext: `${plural(stats.openOrders, "open order", "open orders")} · ${plural(stats.completedOrders, "completed", "completed")}`,
      icon: ShieldCheck,
      badgeText: "Open",
    },
  ];

  return (
    <div className={cn("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4", className)}>
      {cards.map((card, i) => {
        const Icon = card.icon;

        return (
          <div
            key={i}
            className={cn(
              "border bg-surface p-5 flex flex-col justify-between transition-all duration-200 ease-out hover:border-ink/35 rounded-card",
              card.isHighlight ? "border-trust/40 ring-1 ring-trust/20" : "border-ink-faint"
            )}
          >
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="label">
                  {card.label}
                </span>
                <span
                  className={cn(
                    "font-mono text-caption font-bold px-2 py-0.5 uppercase tracking-wider",
                    card.isHighlight
                      ? "bg-trust/15 text-trust-strong border border-trust/30"
                      : "bg-surface-muted text-ink/70 border border-ink-faint rounded-card"
                  )}
                >
                  {card.badgeText}
                </span>
              </div>

              <div className="font-mono text-2xl font-extrabold text-ink tracking-[-0.04em]">
                {card.value}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-ink-faint flex items-center justify-between text-meta font-secondary text-ink/65">
              <span>{card.subtext}</span>
              <Icon className="h-3.5 w-3.5 text-ink" />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default SellerStatsOverview;

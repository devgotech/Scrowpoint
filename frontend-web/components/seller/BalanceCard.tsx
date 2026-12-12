"use client";

import React from "react";
import { CheckCircle2, Clock, Lock, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * BalanceCard Component (Phase 3 §2 - Wallet & Payouts)
 *
 * Payouts are automatic: each order's money goes to the seller's bank account
 * when the order is released. So there is no balance to withdraw, only money
 * still in escrow, money on its way, and money already paid out.
 */

export interface BalanceCardProps {
  /** Released orders not paid out yet (on the way, held or failed). */
  owedNaira?: number;
  /** Orders still in escrow, including disputed ones. */
  lockedInEscrowNaira?: number;
  /** Everything paid to the seller's bank so far. */
  paidOutNaira?: number;
  className?: string;
}

const formatNaira = (val: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  }).format(val);

export function BalanceCard({
  owedNaira = 0,
  lockedInEscrowNaira = 0,
  paidOutNaira = 0,
  className,
}: BalanceCardProps) {
  return (
    <div className={cn("border border-ink-faint bg-surface p-6 space-y-6 rounded-card", className)}>
      <div className="flex items-center justify-between pb-4 border-b border-ink-faint">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center bg-ink text-surface">
            <Wallet className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-primary text-sm font-bold tracking-[-0.02em] text-ink">Your earnings</h3>
            <span className="label text-micro!">Paid to your bank automatically</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="border border-ink-faint bg-paper p-5 space-y-2 rounded-card">
          <div className="flex items-center justify-between">
            <span className="font-secondary text-xs font-semibold text-ink/65">In escrow</span>
            <Lock className="h-4 w-4 text-ink/60" />
          </div>
          <div className="font-mono text-2xl font-extrabold text-ink">{formatNaira(lockedInEscrowNaira)}</div>
          <p className="font-secondary text-meta text-ink/65">
            Held until the buyer accepts the item or the inspection window ends.
          </p>
        </div>

        <div className="border border-state-warning/40 bg-state-warning/10 p-5 space-y-2 rounded-card">
          <div className="flex items-center justify-between">
            <span className="font-secondary text-xs font-semibold text-ink/75">On its way</span>
            <Clock className="h-4 w-4 text-state-warning-strong" />
          </div>
          <div className="font-mono text-2xl font-extrabold text-ink">{formatNaira(owedNaira)}</div>
          <p className="font-secondary text-meta text-ink/65">
            Released orders being sent to your bank. Most arrive within minutes.
          </p>
        </div>

        <div className="border border-trust/40 bg-trust/10 p-5 space-y-2 rounded-card">
          <div className="flex items-center justify-between">
            <span className="font-secondary text-xs font-semibold text-trust-strong">Paid out</span>
            <CheckCircle2 className="h-4 w-4 text-trust" />
          </div>
          <div className="font-mono text-2xl font-extrabold text-trust-strong">{formatNaira(paidOutNaira)}</div>
          <p className="font-secondary text-meta text-trust-strong/80">Already in your bank account.</p>
        </div>
      </div>
    </div>
  );
}

export default BalanceCard;

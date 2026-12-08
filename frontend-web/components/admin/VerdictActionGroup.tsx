"use client";

import React, { useState } from "react";
import { CheckCircle2, RotateCcw, Scale } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * VerdictActionGroup: the mediator's ruling on a dispute. Refund the buyer,
 * release to the seller, or split the item price 50/50. The amounts match
 * what the server moves (EscrowService.RefundBuyerWithFee, ReleaseFundsToSeller
 * and SplitFunds).
 */

export type VerdictType = "refund_buyer" | "release_seller" | "split";

export interface VerdictActionGroupProps {
  /** Item price held in escrow. */
  itemPrice: number;
  /** Delivery fee paid at checkout, held with the item. */
  deliveryFee?: number;
  /** Escrow and payment processing fees the buyer paid. */
  fees?: number;
  caseId: string;
  /**
   * Called with the chosen ruling, the mediator's reason, and refundFee: true
   * when "Refund our fee too" is ticked (used for a refund or a split).
   */
  onExecuteVerdict?: (
    verdictType: VerdictType,
    options: { refundFee: boolean; notes: string }
  ) => Promise<void> | void;
  /** Set when the case can't be ruled on, with the reason shown instead. */
  disabledReason?: string | null;
  className?: string;
}

const formatNaira = (val: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  }).format(val);

const LABELS: Record<VerdictType, string> = {
  refund_buyer: "Refund the buyer",
  release_seller: "Release to the seller",
  split: "Split 50/50",
};

export function VerdictActionGroup({
  itemPrice,
  deliveryFee = 0,
  fees = 0,
  caseId,
  onExecuteVerdict,
  disabledReason,
  className,
}: VerdictActionGroupProps) {
  const [refundFee, setRefundFee] = useState(false);
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState<VerdictType | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const held = itemPrice + deliveryFee;
  const feeBack = refundFee ? fees : 0;
  const buyerHalf = Math.round((itemPrice / 2) * 100) / 100;
  const amounts: Record<VerdictType, { buyer: number; seller: number }> = {
    refund_buyer: { buyer: held + feeBack, seller: 0 },
    release_seller: { buyer: 0, seller: held },
    split: { buyer: buyerHalf + feeBack, seller: itemPrice - buyerHalf + deliveryFee },
  };

  const disabled = Boolean(disabledReason) || submitting;
  const notesReady = notes.trim().length >= 10;

  const confirm = async () => {
    if (!pending || !notesReady) return;
    setSubmitting(true);
    try {
      await onExecuteVerdict?.(pending, {
        refundFee: pending !== "release_seller" && refundFee,
        notes: notes.trim(),
      });
    } finally {
      setSubmitting(false);
      setPending(null);
    }
  };

  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface p-6 space-y-4 rounded-card",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-ink-faint">
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-ink" />
          <h4 className="font-primary text-sm font-bold text-ink tracking-[-0.02em]">
            Ruling
          </h4>
        </div>
        <span className="font-mono text-xs font-bold text-ink">
          Held: {formatNaira(held)}
          {deliveryFee > 0 && (
            <span className="font-normal text-ink/60"> (incl. {formatNaira(deliveryFee)} delivery)</span>
          )}
        </span>
      </div>

      {disabledReason ? (
        <p className="font-secondary text-xs text-ink/75 leading-relaxed p-3 border border-ink-faint bg-paper rounded-card">
          {disabledReason}
        </p>
      ) : (
        <>
          <p className="font-secondary text-xs text-ink/65 leading-relaxed">
            A ruling is final and the money moves straight away. Refunds go back to the buyer&apos;s card or
            bank through Paystack; the seller&apos;s share is paid to their bank account.
          </p>

          <label className="block space-y-1.5">
            <span className="font-primary text-xs font-bold text-ink">Reason for the ruling</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="What the evidence showed and why you decided this way."
              className="w-full border border-ink-faint bg-paper p-3 font-secondary text-xs text-ink rounded-card focus:outline-none focus:border-ink"
            />
            {!notesReady && (
              <span className="font-secondary text-meta text-ink/55">
                Write at least a sentence; it&apos;s kept with the case.
              </span>
            )}
          </label>

          <label className="flex items-start gap-2.5 p-3 border border-ink-faint bg-paper rounded-card cursor-pointer">
            <input
              type="checkbox"
              checked={refundFee}
              onChange={(e) => setRefundFee(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-ink"
            />
            <span className="font-secondary text-xs text-ink/80 leading-relaxed">
              <span className="font-bold text-ink">Refund our fee too ({formatNaira(fees)}).</span> By default
              the buyer gets the item price back and we keep our fee. Tick this when the buyer did nothing
              wrong, for example a fake or misdescribed item. Applies to a refund or a split.
            </span>
          </label>
        </>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setPending("refund_buyer")}
          className={cn(
            "p-4 border border-state-error/40 bg-state-error/10 hover:bg-state-error/20 text-left transition-all duration-200 ease-out space-y-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
            pending === "refund_buyer" && "ring-2 ring-state-error"
          )}
        >
          <div className="flex items-center justify-between">
            <span className="font-primary text-xs font-bold text-state-error-strong">
              {LABELS.refund_buyer}
            </span>
            <RotateCcw className="h-4 w-4 text-state-error" />
          </div>
          <div className="font-mono text-sm font-extrabold text-state-error-strong">
            {formatNaira(amounts.refund_buyer.buyer)}
          </div>
          <p className="font-secondary text-meta text-state-error-deep leading-tight">
            The buyer gets the item price{deliveryFee > 0 ? " and delivery fee" : ""} back
            {refundFee ? ", plus our fee" : ""}.
          </p>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => setPending("release_seller")}
          className={cn(
            "p-4 border border-trust/40 bg-trust/10 hover:bg-trust/20 text-left transition-all duration-200 ease-out space-y-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
            pending === "release_seller" && "ring-2 ring-trust"
          )}
        >
          <div className="flex items-center justify-between">
            <span className="font-primary text-xs font-bold text-trust-strong">
              {LABELS.release_seller}
            </span>
            <CheckCircle2 className="h-4 w-4 text-trust" />
          </div>
          <div className="font-mono text-sm font-extrabold text-trust-strong">
            {formatNaira(amounts.release_seller.seller)}
          </div>
          <p className="font-secondary text-meta text-trust-strong/80 leading-tight">
            The claim is turned down and the seller is paid.
          </p>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => setPending("split")}
          className={cn(
            "p-4 border border-ink bg-paper hover:bg-surface-muted text-left transition-all duration-200 ease-out space-y-1 cursor-pointer rounded-card disabled:opacity-50 disabled:cursor-not-allowed",
            pending === "split" && "ring-2 ring-ink"
          )}
        >
          <div className="flex items-center justify-between">
            <span className="font-primary text-xs font-bold text-ink">{LABELS.split}</span>
            <Scale className="h-4 w-4 text-ink" />
          </div>
          <div className="font-mono text-xs font-extrabold text-ink space-y-0.5">
            <div>Buyer {formatNaira(amounts.split.buyer)}</div>
            <div>Seller {formatNaira(amounts.split.seller)}</div>
          </div>
          <p className="font-secondary text-meta text-ink/65 leading-tight">
            Half the item price each; the seller keeps any delivery fee.
          </p>
        </button>
      </div>

      {pending && !disabledReason && (
        <div className="p-4 border border-ink bg-paper rounded-card flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="font-secondary text-xs text-ink">
            <span className="font-bold">{LABELS[pending]}</span> on case {caseId.slice(0, 8)}:{" "}
            {amounts[pending].buyer > 0 && <>buyer gets {formatNaira(amounts[pending].buyer)}</>}
            {amounts[pending].buyer > 0 && amounts[pending].seller > 0 && ", "}
            {amounts[pending].seller > 0 && <>seller gets {formatNaira(amounts[pending].seller)}</>}. This
            can&apos;t be undone.
          </p>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPending(null)}
              disabled={submitting}
              className="px-3 py-2 border border-ink-faint font-primary text-xs font-bold text-ink rounded-ui cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm}
              disabled={!notesReady || submitting}
              className="px-3 py-2 bg-ink text-white font-primary text-xs font-bold rounded-ui cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? "Recording…" : notesReady ? "Confirm ruling" : "Add a reason first"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default VerdictActionGroup;

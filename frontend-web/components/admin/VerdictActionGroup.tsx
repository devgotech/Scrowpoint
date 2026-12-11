"use client";

import React, { useId, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";

/**
 * VerdictActionGroup: the mediator's ruling on a dispute. Refund the buyer in
 * full, release to the seller, or a partial refund of an amount the mediator
 * sets (the buyer keeps the device). The amounts match what the server moves
 * (EscrowService.RefundBuyerWithFee, ReleaseFundsToSeller and PartialRefund).
 *
 * Three choices, each showing what the buyer and the seller get, then the
 * reason, then "Record ruling…", which asks to confirm before anything is sent.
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
   * Called with the chosen ruling, the mediator's reason, refundFee (full
   * refund only) and refundAmount (partial refund only).
   */
  onExecuteVerdict?: (
    verdictType: VerdictType,
    options: { refundFee: boolean; notes: string; refundAmount?: number }
  ) => Promise<void> | void;
  /** Set when the case can't be ruled on, with the reason shown instead. */
  disabledReason?: string | null;
  /** Heading; "Your ruling" by default. */
  title?: string;
  /** The line about when the money moves. */
  intro?: string;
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
  split: "Split: buyer keeps it",
};

const QUESTIONS: Record<VerdictType, string> = {
  refund_buyer: "Refund the buyer?",
  release_seller: "Release the money to the seller?",
  split: "Split the money, and the buyer keeps the gadget?",
};

const ORDER: VerdictType[] = ["refund_buyer", "release_seller", "split"];

export function VerdictActionGroup({
  itemPrice,
  deliveryFee = 0,
  fees = 0,
  caseId,
  onExecuteVerdict,
  disabledReason,
  title = "Your ruling",
  intro = "Money moves 24 hours after your ruling, unless someone appeals; an appeal keeps it held until it's decided. Refunds go back to the buyer's card or bank through Paystack; the seller's share is paid to their bank account.",
  className,
}: VerdictActionGroupProps) {
  const uid = useId();
  const [refundFee, setRefundFee] = useState(false);
  const [partial, setPartial] = useState("");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState<VerdictType | null>(null);
  // The ruling the confirmation is about; kept after it closes so the dialog can animate out.
  const [asked, setAsked] = useState<VerdictType | null>(null);
  const [confirming, setConfirming] = useState(false);

  const held = itemPrice + deliveryFee;
  const feeBack = refundFee ? fees : 0;
  const partialAmount = Number(partial) || 0;
  const partialValid = partialAmount > 0 && partialAmount < itemPrice;
  const amounts: Record<VerdictType, { buyer: number; seller: number }> = {
    refund_buyer: { buyer: held + feeBack, seller: 0 },
    release_seller: { buyer: 0, seller: held },
    split: { buyer: partialAmount, seller: Math.max(0, itemPrice - partialAmount) + deliveryFee },
  };

  const notesReady = notes.trim().length >= 10;
  const ready = Boolean(pending) && notesReady && (pending !== "split" || partialValid);
  const missing = !pending
    ? "Choose a ruling first."
    : pending === "split" && !partialValid
      ? "Enter the amount that goes back to the buyer."
      : !notesReady
        ? "Add a reason first: at least a sentence."
        : null;

  const confirm = async () => {
    if (!asked || !ready) return;
    try {
      await onExecuteVerdict?.(asked, {
        refundFee: asked === "refund_buyer" && refundFee,
        notes: notes.trim(),
        ...(asked === "split" ? { refundAmount: partialAmount } : {}),
      });
    } finally {
      setPending(null);
    }
  };

  const gets = (type: VerdictType) =>
    type === "split" && !partialValid
      ? "You set how much goes back to the buyer"
      : `Buyer gets ${formatNaira(amounts[type].buyer)} · seller ${formatNaira(amounts[type].seller)}`;

  return (
    <section aria-labelledby={`${uid}-title`} className={cn("space-y-4", className)}>
      <h3 id={`${uid}-title`} className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
        {title}
      </h3>

      {disabledReason ? (
        <p className="rounded-ui border border-ink-faint bg-paper px-4 py-3 text-sm leading-relaxed text-ink">{disabledReason}</p>
      ) : (
        <>
          <ChoiceGroup legend="What happens to the money" className="[&>legend]:sr-only">
            {ORDER.map((type) => (
              <Choice
                key={type}
                name={`${uid}-ruling`}
                value={type}
                checked={pending === type}
                onChange={() => setPending(type)}
                title={LABELS[type]}
                description={<span className="tabular-nums">{gets(type)}</span>}
              />
            ))}
          </ChoiceGroup>

          {pending === "refund_buyer" && (
            <Choice
              type="checkbox"
              name={`${uid}-fee`}
              value="fee"
              checked={refundFee}
              onChange={(_, checked) => setRefundFee(checked)}
              title={<span className="tabular-nums">Also refund the escrow fee ({formatNaira(fees)})</span>}
              description="Tick this when the buyer did nothing wrong, for example a fake or misdescribed item. Otherwise the buyer gets the item price back and we keep our fee."
            />
          )}

          {pending === "split" && (
            <Field
              label="Amount back to the buyer"
              hint={`More than ₦0 and less than the item price (${formatNaira(itemPrice)}). The seller keeps the rest${deliveryFee > 0 ? " and the delivery fee" : ""}; we keep our fee.`}
              error={
                partial && !partialValid
                  ? `Enter more than ₦0 and less than the item price (${formatNaira(itemPrice)}). For everything back, use Refund the buyer.`
                  : undefined
              }
            >
              <Input
                value={partial}
                onChange={(e) => setPartial(e.target.value.replace(/[^\d]/g, ""))}
                inputMode="numeric"
                autoComplete="off"
                leading="₦"
              />
            </Field>
          )}

          <Field label="Reason for the ruling" hint="What the evidence showed and why you decided this way. It's kept with the case.">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={2000} />
          </Field>

          <div className="space-y-2">
            <Button block disabled={!ready} onClick={() => {
                setAsked(pending);
                setConfirming(true);
              }} aria-describedby={`${uid}-after`}>
              Record ruling…
            </Button>
            {missing && <p className="text-sm text-ink-medium">{missing}</p>}
            <p id={`${uid}-after`} className="text-sm leading-relaxed text-ink-medium">
              {intro}
            </p>
          </div>

          {asked && (
            <ConfirmDialog
              open={confirming}
              onOpenChange={setConfirming}
              title={QUESTIONS[asked]}
              description={
                <>
                  On case {caseId.slice(0, 8)}:{" "}
                  {amounts[asked].buyer > 0 && <>the buyer gets {formatNaira(amounts[asked].buyer)}</>}
                  {amounts[asked].buyer > 0 && amounts[asked].seller > 0 && ", "}
                  {amounts[asked].seller > 0 && <>the seller gets {formatNaira(amounts[asked].seller)}</>}. This can&apos;t be
                  undone.
                </>
              }
              confirmLabel="Confirm ruling"
              onConfirm={confirm}
            />
          )}
        </>
      )}
    </section>
  );
}

export default VerdictActionGroup;

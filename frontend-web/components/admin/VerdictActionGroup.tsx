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

/** What goes with the chosen ruling. */
export interface VerdictOptions {
  refundFee: boolean;
  notes: string;
  /** Partial refund only. */
  refundAmount?: number;
  /** Full refund only: the buyer keeps the item, and why (5 to 300 characters). */
  noReturn?: boolean;
  noReturnReason?: string;
  /** Full refund only: the seller isn't charged the courier cost, and why (10 to 300 characters). */
  waiveCourierCost?: boolean;
  courierWaiveReason?: string;
}

/** Shortest and longest reason for a refund with no return (the server checks the same). */
const NO_RETURN_MIN = 5;
const NO_RETURN_MAX = 300;

/** Shortest and longest reason for not charging the seller the courier cost (the server checks the same). */
const COURIER_WAIVE_MIN = 10;
const COURIER_WAIVE_MAX = 300;

export interface VerdictActionGroupProps {
  /** Item price held in escrow. */
  itemPrice: number;
  /** Delivery fee paid at checkout, held with the item. */
  deliveryFee?: number;
  /** Escrow and payment processing fees the buyer paid. */
  fees?: number;
  /**
   * What Scrowpoint paid a courier it booked, once the courier has collected
   * the item: a full refund charges it to the seller unless it's waived here.
   * Leave out when it doesn't apply.
   */
  courierCost?: number;
  caseId: string;
  /**
   * Called with the chosen ruling, the mediator's reason, refundFee and
   * noReturn with its reason (full refund only) and refundAmount (partial
   * refund only).
   */
  onExecuteVerdict?: (verdictType: VerdictType, options: VerdictOptions) => Promise<void> | void;
  /**
   * Whether a full refund first needs the item back (false when it never
   * arrived, or it's already back with the seller). Hides "No return needed".
   */
  returnNeeded?: boolean;
  /** Set when the case can't be ruled on, with the reason shown instead. */
  disabledReason?: string | null;
  /**
   * A reason to think twice (the seller can still reply). The ruling can be
   * made, but only after the mediator ticks to say they've read it.
   */
  earlyWarning?: string;
  /** Heading; "Your ruling" by default. */
  title?: string;
  /** The line about when the money moves. */
  intro?: string;
  /**
   * The ruling takes effect with no appeal (an appeal decision). Otherwise
   * either side can appeal it for 24 hours, and the confirm dialog says so.
   */
  final?: boolean;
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
  courierCost = 0,
  caseId,
  onExecuteVerdict,
  disabledReason,
  returnNeeded = true,
  title = "Your ruling",
  earlyWarning,
  intro = "Money moves 24 hours after your ruling, unless someone appeals; an appeal keeps it held until it's decided. Refunds go back to the buyer's card or bank through Paystack; the seller's share is paid to their bank account.",
  final = false,
  className,
}: VerdictActionGroupProps) {
  const uid = useId();
  const [refundFee, setRefundFee] = useState(false);
  const [noReturn, setNoReturn] = useState(false);
  const [noReturnReason, setNoReturnReason] = useState("");
  const [waiveCourier, setWaiveCourier] = useState(false);
  const [courierWaiveReason, setCourierWaiveReason] = useState("");
  const [partial, setPartial] = useState("");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState<VerdictType | null>(null);
  // The ruling the confirmation is about; kept after it closes so the dialog can animate out.
  const [asked, setAsked] = useState<VerdictType | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [earlyOk, setEarlyOk] = useState(false);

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
  const askingNoReturn = pending === "refund_buyer" && returnNeeded && noReturn;
  const noReturnLength = noReturnReason.trim().length;
  const noReturnReady = !askingNoReturn || (noReturnLength >= NO_RETURN_MIN && noReturnLength <= NO_RETURN_MAX);
  const earlyReady = !earlyWarning || earlyOk;
  const showsCourier = pending === "refund_buyer" && courierCost > 0;
  const courierWaiveLength = courierWaiveReason.trim().length;
  const courierWaiveReady =
    !showsCourier || !waiveCourier || (courierWaiveLength >= COURIER_WAIVE_MIN && courierWaiveLength <= COURIER_WAIVE_MAX);
  const ready =
    Boolean(pending) && earlyReady && notesReady && (pending !== "split" || partialValid) && noReturnReady && courierWaiveReady;
  const missing = !pending
    ? "Choose a ruling first."
    : pending === "split" && !partialValid
      ? "Enter the amount that goes back to the buyer."
      : !noReturnReady
        ? `Say why no return is needed: at least ${NO_RETURN_MIN} characters.`
        : !courierWaiveReady
          ? `Say why the seller isn't charged the courier cost: at least ${COURIER_WAIVE_MIN} characters.`
        : !notesReady
          ? "Add a reason first: at least a sentence."
          : !earlyReady
            ? "Tick \"Rule now anyway\" first."
            : null;
  const keepsItem = asked === "refund_buyer" && returnNeeded && noReturn;
  const waivesCourier = asked === "refund_buyer" && courierCost > 0 && waiveCourier;

  const confirm = async () => {
    if (!asked || !ready) return;
    try {
      await onExecuteVerdict?.(asked, {
        refundFee: asked === "refund_buyer" && refundFee,
        notes: notes.trim(),
        ...(asked === "split" ? { refundAmount: partialAmount } : {}),
        ...(keepsItem ? { noReturn: true, noReturnReason: noReturnReason.trim() } : {}),
        ...(waivesCourier ? { waiveCourierCost: true, courierWaiveReason: courierWaiveReason.trim() } : {}),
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
          {earlyWarning && (
            <div className="space-y-2 rounded-ui border border-state-warning-strong/30 bg-state-warning/15 px-4 py-3">
              <p className="text-sm leading-relaxed text-ink tabular-nums">{earlyWarning}</p>
              <Choice
                type="checkbox"
                name={`${uid}-early`}
                value="early"
                checked={earlyOk}
                onChange={(_, checked) => setEarlyOk(checked)}
                title="Rule now anyway"
                description="Use this for a flagged or escalated case that can't wait."
              />
            </div>
          )}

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

          {pending === "refund_buyer" && returnNeeded && (
            <>
              <Choice
                type="checkbox"
                name={`${uid}-no-return`}
                value="no-return"
                checked={noReturn}
                onChange={(_, checked) => setNoReturn(checked)}
                title="No return needed"
                description="The buyer keeps the item and is refunded once the ruling is final. For a counterfeit or unsafe item, or one that costs more to send back than it's worth. Otherwise the buyer has 72 hours to send it back first, and is refunded once it's back."
              />
              {noReturn && (
                <Field
                  label="Why no return is needed"
                  hint={`${NO_RETURN_MIN} to ${NO_RETURN_MAX} characters. Both sides see it, and it's kept with the case.`}
                >
                  <Input
                    value={noReturnReason}
                    onChange={(e) => setNoReturnReason(e.target.value)}
                    maxLength={NO_RETURN_MAX}
                    autoComplete="off"
                  />
                </Field>
              )}
            </>
          )}

          {showsCourier && (
            <div className="space-y-3 rounded-ui border border-ink-faint bg-paper px-4 py-3">
              <p className="text-sm leading-relaxed text-ink tabular-nums">
                The courier has already collected this item. If it&apos;s refunded, the courier cost ({formatNaira(courierCost)}) comes
                out of the seller&apos;s next payout, and the seller is told.
              </p>
              <Choice
                type="checkbox"
                name={`${uid}-waive-courier`}
                value="waive-courier"
                checked={waiveCourier}
                onChange={(_, checked) => setWaiveCourier(checked)}
                title="Don't charge the seller the courier cost"
                description="Use this when the seller isn't to blame for it, for example the courier damaged the parcel. Say why below."
              />
              {waiveCourier && (
                <Field
                  label="Why the seller isn't charged the courier cost"
                  hint={`${COURIER_WAIVE_MIN} to ${COURIER_WAIVE_MAX} characters. It's kept with the case; the seller isn't charged.`}
                >
                  <Input
                    value={courierWaiveReason}
                    onChange={(e) => setCourierWaiveReason(e.target.value)}
                    maxLength={COURIER_WAIVE_MAX}
                    autoComplete="off"
                  />
                </Field>
              )}
            </div>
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
                  {amounts[asked].seller > 0 && <>the seller gets {formatNaira(amounts[asked].seller)}</>}
                  {asked === "refund_buyer" && returnNeeded
                    ? keepsItem
                      ? ", and keeps the item"
                      : ", once the item is back with the seller"
                    : ""}
                  .{" "}
                  {asked === "refund_buyer" && courierCost > 0 && (
                    <>
                      {waiveCourier
                        ? "The seller isn't charged the courier cost. "
                        : `The seller is charged the courier cost (${formatNaira(courierCost)}) from their next payout. `}
                    </>
                  )}
                  {final ? "This is final and can't be undone." : "Either side can appeal it for 24 hours."}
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

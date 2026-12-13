"use client";

import React, { useId, useState } from "react";
import { ChevronDown, HandCoins } from "lucide-react";
import { adminApi, type PartialRefundOfferDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) : "";

/**
 * The latest offer on a case, and the mediator's way to suggest a partial refund that
 * both sides can accept in the escrow room (the buyer keeps the device). It's
 * a suggestion, not a ruling: a no or no answer in 48 hours leaves it here.
 * The form stays folded away until "Suggest an offer" is pressed.
 */
export function SuggestOfferPanel({
  caseId,
  itemPrice,
  offer,
  canSuggest,
  onDone,
}: {
  caseId: string;
  itemPrice: number;
  offer?: PartialRefundOfferDTO;
  canSuggest: boolean;
  onDone: () => void | Promise<void>;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = offer?.status === "pending" ? offer : null;
  const value = Number(amount) || 0;
  const valid = value > 0 && value < itemPrice;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    const res = await adminApi.suggestOffer(caseId, { amount: value, notes: note.trim() || undefined });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "Couldn't send the suggestion.");
      return;
    }
    setAmount("");
    setNote("");
    setOpen(false);
    await onDone();
  };

  if (!offer && !canSuggest) return null;

  return (
    <div className="space-y-3">
      {offer && (
        <div className="rounded-ui border border-ink-faint bg-paper px-4 py-3 text-sm leading-relaxed text-ink">
          <p className="font-semibold tabular-nums">
            {offer.from === "mediator" ? "Suggested" : "Seller offered"} {naira(offer.amount)}
          </p>
          <p className="text-ink-medium tabular-nums">
            {when(offer.offeredAt)} ·{" "}
            {offer.status === "pending"
              ? `waiting (buyer ${offer.buyerAcceptedAt ? "yes" : "?"}, seller ${offer.sellerAcceptedAt ? "yes" : "?"}) until ${when(offer.expiresAt)}`
              : offer.status === "declined"
                ? `declined by the ${offer.declinedBy || "buyer"}`
                : offer.status === "expired"
                  ? "no answer in 48 hours"
                  : offer.status}
          </p>
          {offer.notes ? <p className="mt-1 break-words">&ldquo;{offer.notes}&rdquo;</p> : null}
        </div>
      )}

      {canSuggest && !pending && (
        <>
          <Button
            variant="secondary"
            block
            aria-expanded={open}
            aria-controls={`${uid}-form`}
            onClick={() => setOpen((v) => !v)}
            leadingIcon={<HandCoins aria-hidden="true" />}
            trailingIcon={<ChevronDown aria-hidden="true" className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
          >
            Suggest an offer
          </Button>
          <form id={`${uid}-form`} onSubmit={send} hidden={!open} className="space-y-3 rounded-ui border border-ink-faint p-4">
            <p className="text-sm leading-relaxed text-ink-medium">
              Suggest an amount back to the buyer, who keeps the device. If both sides accept within 48 hours, the money moves
              and the case closes without a ruling. You can still rule if they don&apos;t.
            </p>
            <Field
              label="Amount back to the buyer"
              hint={`Less than ${naira(itemPrice)}.`}
              error={amount && !valid ? `Enter more than ₦0 and less than ${naira(itemPrice)}.` : undefined}
            >
              <Input
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
                inputMode="numeric"
                autoComplete="off"
                leading="₦"
              />
            </Field>
            <Field label="Why this amount" hint="Shown to both sides." optional>
              <Input value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} autoComplete="off" />
            </Field>
            {error && (
              <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                {error}
              </p>
            )}
            <Button type="submit" block disabled={!valid} loading={busy}>
              Send the suggestion
            </Button>
          </form>
        </>
      )}
    </div>
  );
}

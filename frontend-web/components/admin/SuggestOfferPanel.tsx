"use client";

import React, { useState } from "react";
import { HandCoins } from "lucide-react";
import { adminApi, type PartialRefundOfferDTO } from "@/lib/api";

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) : "";

/**
 * The latest offer on a case, and the mediator's way to suggest a partial refund that
 * both sides can accept in the escrow room (the buyer keeps the device). It's
 * a suggestion, not a ruling: a no or no answer in 48 hours leaves it here.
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
    await onDone();
  };

  if (!offer && !canSuggest) return null;

  return (
    <div className="border border-ink-faint bg-surface p-6 space-y-4 rounded-card">
      <div className="flex items-center gap-2 pb-3 border-b border-ink-faint">
        <HandCoins className="h-4 w-4 text-ink" />
        <h4 className="font-primary text-sm font-bold text-ink tracking-[-0.02em]">Settlement offer</h4>
      </div>

      {offer && (
        <p className="font-secondary text-xs text-ink/80">
          <span className="font-bold text-ink">
            {offer.from === "mediator" ? "Suggested" : "Seller offered"} {naira(offer.amount)}
          </span>{" "}
          · {when(offer.offeredAt)} ·{" "}
          {offer.status === "pending"
            ? `waiting (buyer ${offer.buyerAcceptedAt ? "yes" : "?"}, seller ${offer.sellerAcceptedAt ? "yes" : "?"}) until ${when(offer.expiresAt)}`
            : offer.status === "declined"
              ? `declined by the ${offer.declinedBy || "buyer"}`
              : offer.status === "expired"
                ? "no answer in 48 hours"
                : offer.status}
          {offer.notes ? <span className="text-ink/60"> · &ldquo;{offer.notes}&rdquo;</span> : null}
        </p>
      )}

      {canSuggest && !pending && (
        <form onSubmit={send} className="space-y-2">
          <p className="font-secondary text-xs text-ink/65 leading-relaxed">
            Suggest an amount back to the buyer, who keeps the device. If both sides accept within 48 hours, the money moves
            and the case closes without a ruling. You can still rule if they don&apos;t.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))}
              inputMode="numeric"
              placeholder={`₦ amount, less than ${naira(itemPrice)}`}
              aria-label="Amount back to the buyer"
              className="flex-1 h-10 px-3 border border-ink-faint bg-paper font-mono text-xs text-ink rounded-ui focus:outline-none focus:border-ink"
            />
            <input
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 500))}
              placeholder="Why this amount (shown to both sides)"
              aria-label="Note for both sides"
              className="flex-[2] h-10 px-3 border border-ink-faint bg-paper font-secondary text-xs text-ink rounded-ui focus:outline-none focus:border-ink"
            />
            <button
              type="submit"
              disabled={!valid || busy}
              className="h-10 px-4 bg-ink text-white font-primary text-xs font-bold rounded-ui disabled:opacity-50"
            >
              {busy ? "Sending…" : "Suggest"}
            </button>
          </div>
          {amount && !valid && (
            <p className="font-secondary text-meta text-state-error-strong">More than ₦0 and less than {naira(itemPrice)}.</p>
          )}
        </form>
      )}

      {error && (
        <p role="alert" className="font-secondary text-xs text-state-error-strong">
          {error}
        </p>
      )}
    </div>
  );
}

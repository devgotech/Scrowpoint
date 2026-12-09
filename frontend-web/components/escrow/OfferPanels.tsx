"use client";

import React, { useState } from "react";
import { HandCoins, Loader2 } from "lucide-react";
import { disputesApi, type PartialRefundOfferDTO } from "@/lib/api";

/**
 * Partial refund offers (D5). The seller can offer part of the item price
 * back, or a mediator can suggest an amount; the buyer keeps the device. A
 * seller's offer needs the buyer's yes, a mediator's suggestion both sides'.
 * A no, or no answer within 48 hours, leaves it to a mediator.
 */

const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 2 }).format(amount);

const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-NG", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })
    : "";

const SHARES = [25, 50, 75];

const primaryButton =
  "btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-60 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2";
const secondaryButton =
  "w-full h-11 rounded-full border border-ink-faint bg-surface hover:bg-paper disabled:opacity-60 text-ink text-xs font-mono uppercase tracking-wider font-bold transition-colors";
const labelClass = "font-mono text-caption uppercase tracking-wider font-bold text-ink/70";

/** Seller: offer part of the item price back instead of taking the device back. */
export function OfferForm({
  disputeId,
  itemPrice,
  onCancel,
  onDone,
}: {
  disputeId: string;
  itemPrice: number;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = useState(String(Math.round(itemPrice / 2)));
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(amount.replace(/[,\s₦]/g, ""));
  const valid = Number.isFinite(value) && value > 0 && value < itemPrice;

  const ask = () => {
    setError(null);
    if (!valid) {
      setError(`Offer an amount above ₦0 and less than ${naira(itemPrice)}. To refund all of it, accept a return instead.`);
      return;
    }
    setConfirming(true);
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await disputesApi.offer(disputeId, { amount: value, notes: note.trim() || undefined });
    setBusy(false);
    if (!res.ok) {
      setConfirming(false);
      setError(res.error || "That didn't go through. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <div className="border border-ink-faint bg-paper p-3 space-y-3 rounded-card">
      <p className="font-secondary text-xs text-ink/80 leading-relaxed">
        Offer part of the {naira(itemPrice)} back and the buyer keeps the device. If they accept, the dispute ends and
        you&apos;re paid the rest. If they decline, or don&apos;t answer within 48 hours, a mediator decides.
      </p>
      <div className="space-y-1.5">
        <span className={labelClass}>Amount back to the buyer</span>
        <div className="flex flex-wrap gap-2">
          {SHARES.map((share) => {
            const v = Math.round((itemPrice * share) / 100);
            const on = value === v;
            return (
              <button
                key={share}
                type="button"
                aria-pressed={on}
                onClick={() => setAmount(String(v))}
                className={`rounded-full border px-3 py-1.5 font-mono text-caption font-bold uppercase tracking-wider transition-colors ${
                  on ? "bg-ink text-white border-ink" : "border-ink/20 text-ink/75 hover:border-ink"
                }`}
              >
                {share}% · {naira(v)}
              </button>
            );
          })}
        </div>
        <label htmlFor="offer-amount" className="sr-only">
          Amount in naira
        </label>
        <input
          id="offer-amount"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full h-11 border border-ink-faint bg-surface px-3 text-sm text-ink focus:outline-none focus:border-ink rounded-ui"
        />
        {valid && (
          <p className="font-secondary text-xs text-ink/65">
            You&apos;d be paid {naira(itemPrice - value)} of the item price, plus any delivery fee.
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <label htmlFor="offer-note" className={labelClass}>
          Note to the buyer (optional)
        </label>
        <input
          id="offer-note"
          type="text"
          maxLength={1000}
          placeholder="e.g. Sorry about the crack. The courier damaged the box."
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-full h-11 border border-ink-faint bg-surface px-3 text-sm text-ink placeholder:text-ink/40 focus:outline-none focus:border-ink rounded-ui"
        />
      </div>
      {error && (
        <p role="alert" className="font-secondary text-xs text-state-error-strong">
          {error}
        </p>
      )}
      {confirming ? (
        <div className="border border-ink p-3 space-y-3 rounded-card bg-surface" role="group" aria-label="Confirm your offer">
          <p className="font-secondary text-xs text-ink leading-relaxed">
            Offer {naira(value)} back if the buyer keeps it? You can&apos;t change or withdraw it; the buyer has 48 hours
            to answer.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button type="button" disabled={busy} onClick={() => void send()} className={primaryButton}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>Yes, send the offer</span>
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={secondaryButton}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row gap-2">
          <button type="button" onClick={ask} className={primaryButton}>
            <HandCoins className="h-4 w-4 text-accent-orange" />
            <span>Send the offer</span>
          </button>
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Answer an offer: the buyer answers the seller's offer; either side answers
 * a mediator's suggestion.
 */
export function OfferAnswer({
  disputeId,
  offer,
  role,
  onDone,
}: {
  disputeId: string;
  offer: PartialRefundOfferDTO;
  role: "buyer" | "seller";
  onDone: () => void;
}) {
  const fromMediator = offer.from === "mediator";
  const otherSide = role === "buyer" ? "the seller" : "the buyer";
  const [confirming, setConfirming] = useState<"accept" | "decline" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!confirming) return;
    setBusy(true);
    setError(null);
    const res = await disputesApi.answerOffer(disputeId, confirming === "accept");
    setBusy(false);
    if (!res.ok) {
      setConfirming(null);
      setError(res.error || "That didn't go through. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <div className="border border-accent-orange/40 bg-paper p-3 space-y-3 rounded-card">
      <div className="flex items-center gap-2 text-xs font-bold text-ink">
        <HandCoins className="h-4 w-4 text-accent-orange" />
        <span>
          {fromMediator
            ? `The mediator suggests ${naira(offer.amount)} back to the buyer, who keeps the device`
            : `The seller offers ${naira(offer.amount)} back if you keep it`}
        </span>
      </div>
      {offer.notes && <p className="font-secondary text-xs text-ink/80 leading-relaxed">&ldquo;{offer.notes}&rdquo;</p>}
      <ul className="font-secondary text-xs text-ink/80 leading-relaxed list-disc pl-4 space-y-1">
        <li>
          <span className="font-bold text-ink">Accept:</span>{" "}
          {role === "buyer"
            ? `you keep the device and ${naira(offer.amount)} comes back to the card or bank you paid with.`
            : `the buyer keeps the device and gets ${naira(offer.amount)} back; the rest of the price and any delivery fee is paid out to you.`}{" "}
          {fromMediator ? `Once ${otherSide} accepts too, the dispute ends.` : "The dispute ends."}
        </li>
        <li>
          <span className="font-bold text-ink">Decline:</span> a mediator decides with the evidence: a full refund with
          the device sent back, a release to the seller, or a partial refund. The money stays held until then.
        </li>
      </ul>
      <p className="font-secondary text-xs text-ink/70">
        Answer by <span className="font-bold text-ink">{when(offer.expiresAt)}</span>. If you don&apos;t, a mediator
        decides.
      </p>
      {error && (
        <p role="alert" className="font-secondary text-xs text-state-error-strong">
          {error}
        </p>
      )}
      {confirming ? (
        <div className="border border-ink p-3 space-y-3 rounded-card bg-surface" role="group" aria-label="Confirm your answer">
          <p className="font-secondary text-xs text-ink leading-relaxed">
            {confirming === "accept"
              ? role === "buyer"
                ? `Keep the device and get ${naira(offer.amount)} back? You can't change this later.`
                : `Settle for ${naira(offer.amount)} back to the buyer? You can't change this later.`
              : "Decline and let a mediator decide? You can't take this offer after that."}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button type="button" disabled={busy} onClick={() => void send()} className={primaryButton}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>{confirming === "accept" ? "Yes, accept" : "Yes, decline"}</span>
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(null)} className={secondaryButton}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row gap-2">
          <button type="button" onClick={() => setConfirming("accept")} className={primaryButton}>
            Accept {naira(offer.amount)}
          </button>
          <button type="button" onClick={() => setConfirming("decline")} className={secondaryButton}>
            Decline
          </button>
        </div>
      )}
    </div>
  );
}

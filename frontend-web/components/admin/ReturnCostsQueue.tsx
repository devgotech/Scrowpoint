"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, PackageX, Truck } from "lucide-react";
import { adminApi, type AdminReturnCostDTO, type ReturnCostStatus } from "@/lib/api";
import { ProofPhotos } from "@/components/escrow/DeviceCheckPanel";
import { cn } from "@/lib/utils";

/**
 * Return delivery costs on the admin Payouts page. When a dispute ends with
 * the buyer refunded (the seller at fault), the buyer can claim what they
 * paid to send the device back, with a receipt. Staff approve it (up to the
 * claim) or decline it. An approved cost is taken from the seller's next
 * payouts and then sent to the buyer's bank account; until then it shows
 * here as owed.
 */

const MIN_NOTES = 10;

const STATUS: Record<ReturnCostStatus, { label: string; tone: string }> = {
  claimed: { label: "To decide", tone: "bg-state-warning/20 text-state-warning-strong border-state-warning/40" },
  owed: { label: "Owed by seller", tone: "bg-paper text-ink/75 border-ink-faint" },
  collected: { label: "Sending to buyer", tone: "bg-paper text-ink/75 border-ink-faint" },
  repaid: { label: "Paid to buyer", tone: "bg-trust/10 text-trust-strong border-trust-strong/30" },
  declined: { label: "Declined", tone: "bg-paper text-ink/55 border-ink-faint" },
  waived: { label: "Waived", tone: "bg-paper text-ink/55 border-ink-faint" },
};

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-NG", { style: "currency", currency: currency || "NGN", maximumFractionDigits: 2 }).format(
      amount
    );
  } catch {
    return `${currency} ${amount.toLocaleString("en-NG")}`;
  }
}

function when(iso?: string) {
  return iso ? new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }) : "";
}

const shortId = (id: string) => id.slice(0, 8).toUpperCase();

const pill =
  "rounded-full px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider disabled:opacity-50 transition-colors";

export function ReturnCostsQueue({ canWaive }: { canWaive: boolean }) {
  const [items, setItems] = useState<AdminReturnCostDTO[] | null>(null);
  const [counts, setCounts] = useState<{ toDecide: number; owed: number; owedAmount: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.listReturnCosts();
    if (!res.ok || !res.data) {
      setLoadError(res.error || "Couldn't load return costs.");
      return;
    }
    setLoadError(null);
    setItems(res.data.items);
    setCounts(res.data.counts);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const done = async (text: string) => {
    setNotice({ ok: true, text });
    await load();
  };

  return (
    <section className="space-y-4" aria-labelledby="return-costs-heading">
      <div>
        <h2 id="return-costs-heading" className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink">
          Return delivery costs<span className="text-accent-orange">.</span>
        </h2>
        <p className="text-sm text-ink/70 mt-1 max-w-2xl">
          When the seller was at fault, the buyer gets back what they paid to send the device back. Check the receipt
          and approve it, or decline it. An approved cost comes out of the seller&apos;s next payouts and is then sent
          to the buyer&apos;s bank account.
        </p>
        {counts && (
          <p className="font-mono text-caption uppercase tracking-wider text-ink/60 mt-2">
            {counts.toDecide} to decide · {counts.owed} owed by sellers
            {counts.owed > 0 ? ` (${money(counts.owedAmount, "NGN")} still to collect)` : ""}
          </p>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className={cn(
            "flex items-start justify-between gap-3 border p-3 rounded-card text-sm",
            notice.ok
              ? "border-trust-strong/30 bg-trust/10 text-trust-strong"
              : "border-state-error/30 bg-state-error/10 text-state-error-strong"
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {loadError && (
        <p className="text-sm text-state-error-strong flex items-center gap-2">
          <AlertTriangle className="h-4 w-4" /> {loadError}
        </p>
      )}

      {items && items.length === 0 && (
        <div className="border border-dashed border-ink-faint rounded-card p-6 text-center text-sm text-ink/60">
          No return delivery costs yet.
        </div>
      )}

      <ul className="space-y-3">
        {items?.map((item) => (
          <ReturnCostRow key={item.id} item={item} canWaive={canWaive} onDone={done} onError={(text) => setNotice({ ok: false, text })} />
        ))}
      </ul>
    </section>
  );
}

function ReturnCostRow({
  item,
  canWaive,
  onDone,
  onError,
}: {
  item: AdminReturnCostDTO;
  canWaive: boolean;
  onDone: (text: string) => Promise<void>;
  onError: (text: string) => void;
}) {
  const [mode, setMode] = useState<"approve" | "decline" | "waive" | null>(null);
  const [amount, setAmount] = useState(String(item.claimedAmount));
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = STATUS[item.status];
  const left = Math.max(0, item.amount - item.collected);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = notes.trim();
    if (clean.length < MIN_NOTES) {
      setError(`Write at least ${MIN_NOTES} characters. The buyer and seller are told.`);
      return;
    }
    const value = Number(amount);
    if (mode === "approve" && (!Number.isFinite(value) || value <= 0 || value > item.claimedAmount)) {
      setError(`Enter an amount above 0 and up to ${money(item.claimedAmount, item.currency)}.`);
      return;
    }
    setBusy(true);
    setError(null);
    const res =
      mode === "waive"
        ? await adminApi.waiveReturnCost(item.id, clean)
        : await adminApi.decideReturnCost(item.id, { approve: mode === "approve", amount: mode === "approve" ? value : undefined, notes: clean });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "That didn't save. Try again.");
      onError(`${item.buyerName}: ${res.error || "that didn't save."}`);
      return;
    }
    setMode(null);
    await onDone(
      mode === "approve"
        ? `Approved ${money(value, item.currency)} for ${item.buyerName}. It comes out of ${item.sellerName}'s next payouts.`
        : mode === "decline"
          ? `Declined ${item.buyerName}'s return cost. They've been told why.`
          : `Waived the return cost ${item.sellerName} owed.`
    );
  };

  return (
    <li className="border border-ink-faint bg-surface rounded-card p-4 sm:p-5">
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-caption uppercase tracking-wider text-ink/60">
              <Truck className="h-3.5 w-3.5" /> Return cost
            </span>
            <span className={cn("font-mono text-caption font-bold uppercase tracking-wider px-2 py-0.5 border", status.tone)}>
              {status.label}
            </span>
          </div>
          <p className="font-primary text-lg font-bold text-ink tracking-[-0.02em]">
            {money(item.status === "claimed" || item.status === "declined" ? item.claimedAmount : item.amount, item.currency)}
            <span className="font-secondary text-sm font-normal text-ink/70">
              {" "}
              {item.status === "claimed" ? "claimed by" : "for"} {item.buyerName}, from {item.sellerName}
            </span>
          </p>
          <p className="text-xs text-ink/65">
            {item.gadget ? `${item.gadget}, ` : ""}order {shortId(item.orderId)}
            {item.buyerEmail && ` · buyer ${item.buyerEmail}`}
            {item.sellerEmail && ` · seller ${item.sellerEmail}`}
          </p>
          {item.status !== "claimed" && item.amount > 0 && item.amount !== item.claimedAmount && (
            <p className="text-xs text-ink/65">Claimed {money(item.claimedAmount, item.currency)}.</p>
          )}
          {item.status === "owed" && (
            <p className="text-xs text-ink/80">
              {money(item.collected, item.currency)} taken so far · {money(left, item.currency)} still to come out of the
              seller&apos;s next payouts.
            </p>
          )}
          {item.status === "collected" && item.repayReason && (
            <p className="text-sm text-state-warning-strong flex items-start gap-1.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{item.repayReason}</span>
            </p>
          )}
          {item.status === "claimed" && !item.sellerAtFault && (
            <p className="text-xs text-state-warning-strong flex items-start gap-1.5">
              <PackageX className="h-4 w-4 shrink-0" />
              <span>
                The dispute hasn&apos;t ended with the buyer refunded yet, so this can only be declined for now. Approve it
                once the seller is found at fault.
              </span>
            </p>
          )}
          {item.buyerNote && <p className="text-xs text-ink/80">Buyer: &ldquo;{item.buyerNote}&rdquo;</p>}
          {item.receipts.length > 0 && <ProofPhotos photos={item.receipts} label="Receipt" />}
          {item.decisionNotes && (
            <p className="text-xs text-ink/70 whitespace-pre-line">
              {item.decidedByName ? `${item.decidedByName}: ` : ""}
              {item.decisionNotes}
            </p>
          )}
          <p className="font-mono text-caption text-ink/50">
            Claimed {when(item.createdAt)}
            {item.decidedAt && ` · decided ${when(item.decidedAt)}`}
            {item.collectedAt && ` · collected ${when(item.collectedAt)}`}
            {item.repaidAt && ` · paid ${when(item.repaidAt)}`}
          </p>
        </div>

        {(item.status === "claimed" || (canWaive && item.status === "owed" && item.collected === 0)) && (
          <div className="lg:w-80 shrink-0 space-y-2">
            {mode ? (
              <form onSubmit={submit} className="border border-ink/15 rounded-card p-3 space-y-2 bg-paper" noValidate>
                {mode === "approve" && (
                  <label className="block space-y-1">
                    <span className="font-mono text-caption uppercase tracking-wider font-bold text-ink/70">Amount (₦)</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      max={item.claimedAmount}
                      step="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      className="w-full h-10 border border-ink-faint bg-surface px-3 text-sm text-ink rounded-ui focus:outline-none focus:border-ink"
                    />
                  </label>
                )}
                <label className="block space-y-1">
                  <span className="font-mono text-caption uppercase tracking-wider font-bold text-ink/70">
                    {mode === "approve" ? "Notes for both sides" : mode === "decline" ? "Why (the buyer is told)" : "Why"}
                  </span>
                  <textarea
                    rows={3}
                    maxLength={1000}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full border border-ink-faint bg-surface px-3 py-2 text-sm text-ink rounded-ui focus:outline-none focus:border-ink"
                  />
                </label>
                {error && (
                  <p role="alert" className="text-xs text-state-error-strong">
                    {error}
                  </p>
                )}
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className={cn(pill, "bg-ink text-white hover:bg-accent-orange")}>
                    {busy ? "Saving…" : mode === "approve" ? "Approve" : mode === "decline" ? "Decline" : "Waive"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode(null);
                      setError(null);
                    }}
                    className={cn(pill, "border border-ink/20 text-ink/70 hover:border-ink")}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : item.status === "claimed" ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!item.sellerAtFault}
                  onClick={() => setMode("approve")}
                  className={cn(pill, "bg-ink text-white hover:bg-accent-orange")}
                >
                  Approve
                </button>
                <button type="button" onClick={() => setMode("decline")} className={cn(pill, "border border-ink text-ink hover:bg-ink hover:text-white")}>
                  Decline
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setMode("waive")} className={cn(pill, "border border-ink/30 text-ink/75 hover:border-ink")}>
                Waive
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

export default ReturnCostsQueue;

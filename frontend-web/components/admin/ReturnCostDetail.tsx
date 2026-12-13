"use client";

import React, { useState } from "react";
import { AlertTriangle, PackageX } from "lucide-react";
import { adminApi, type AdminReturnCostDTO } from "@/lib/api";
import { ProofPhotos } from "@/components/escrow/dispute/parts";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { formatMoney, formatWhen } from "@/components/admin/list/format";

const MIN_NOTES = 10;

/**
 * One return delivery cost, opened from the list: who paid what, the
 * receipt, what was decided, and the approve, decline or waive form.
 */
export function ReturnCostDetail({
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
  const money = (value: number) => formatMoney(value, item.currency, { kobo: true });
  const left = Math.max(0, item.amount - item.collected);
  const canAct = item.status === "claimed" || (canWaive && item.status === "owed" && item.collected === 0);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = notes.trim();
    if (clean.length < MIN_NOTES) {
      setError(`Write at least ${MIN_NOTES} characters. The buyer and seller are told.`);
      return;
    }
    const value = Number(amount);
    if (mode === "approve" && (!Number.isFinite(value) || value <= 0 || value > item.claimedAmount)) {
      setError(`Enter an amount above 0 and up to ${money(item.claimedAmount)}.`);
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
        ? `Approved ${money(value)} for ${item.buyerName}. It comes out of ${item.sellerName}'s next payouts.`
        : mode === "decline"
          ? `Declined ${item.buyerName}'s return cost. They've been told why.`
          : `Waived the return cost ${item.sellerName} owed.`
    );
  };

  return (
    <div className="flex flex-col gap-4 text-sm lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 space-y-1.5 text-ink/80">
        <p>
          {item.gadget ? `${item.gadget}. ` : ""}
          {item.buyerEmail && `Buyer ${item.buyerEmail}`}
          {item.buyerEmail && item.sellerEmail && " · "}
          {item.sellerEmail && `seller ${item.sellerEmail}`}
        </p>
        {item.status !== "claimed" && item.amount > 0 && item.amount !== item.claimedAmount && <p>Claimed {money(item.claimedAmount)}.</p>}
        {item.status === "owed" && (
          <p>
            {money(item.collected)} taken so far · {money(left)} still to come out of the seller&apos;s next payouts.
          </p>
        )}
        {item.status === "collected" && item.repayReason && (
          <p className="flex items-start gap-1.5 text-state-warning-strong">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{item.repayReason}</span>
          </p>
        )}
        {item.status === "claimed" && !item.sellerAtFault && (
          <p className="flex items-start gap-1.5 text-state-warning-strong">
            <PackageX className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              The dispute hasn&apos;t ended with the buyer refunded yet, so this can only be declined for now. Approve it once the seller is
              found at fault.
            </span>
          </p>
        )}
        {item.buyerNote && <p>Buyer: &ldquo;{item.buyerNote}&rdquo;</p>}
        {item.receipts.length > 0 && <ProofPhotos photos={item.receipts} label="Receipt" />}
        {item.decisionNotes && (
          <p className="whitespace-pre-line">
            {item.decidedByName ? `${item.decidedByName}: ` : ""}
            {item.decisionNotes}
          </p>
        )}
        <p className="text-xs tabular-nums text-ink/65">
          Claimed {formatWhen(item.createdAt)}
          {item.decidedAt && ` · decided ${formatWhen(item.decidedAt)}`}
          {item.collectedAt && ` · collected ${formatWhen(item.collectedAt)}`}
          {item.repaidAt && ` · paid ${formatWhen(item.repaidAt)}`}
        </p>
      </div>

      {canAct && (
        <div className="shrink-0 lg:w-80">
          {mode ? (
            <form onSubmit={submit} className="space-y-3 rounded-card border border-ink/20 bg-surface p-3" noValidate>
              {mode === "approve" && (
                <Field label="Amount (₦)">
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={item.claimedAmount}
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </Field>
              )}
              <Field
                label={mode === "approve" ? "Notes for both sides" : mode === "decline" ? "Why (the buyer is told)" : "Why"}
                error={error ?? undefined}
              >
                <Textarea rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" loading={busy}>
                  {mode === "approve" ? "Approve" : mode === "decline" ? "Decline" : "Waive"}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setMode(null);
                    setError(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : item.status === "claimed" ? (
            <div className="flex flex-wrap gap-2">
              <Button disabled={!item.sellerAtFault} onClick={() => setMode("approve")}>
                Approve
              </Button>
              <Button variant="secondary" onClick={() => setMode("decline")}>
                Decline
              </Button>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setMode("waive")}>
              Waive
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

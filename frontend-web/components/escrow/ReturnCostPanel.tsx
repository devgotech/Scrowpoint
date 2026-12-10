"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Receipt } from "lucide-react";
import { ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { ProofPhotos } from "@/components/escrow/dispute/parts";
import { disputesApi, type ProofPhotoDTO, type ReturnCostDTO } from "@/lib/api";

/**
 * The return delivery cost on a dispute, once the buyer has sent the device
 * back. The buyer uploads the receipt and the amount; staff approve it when
 * the seller was at fault. The approved amount comes out of the seller's
 * next payouts and is then sent to the buyer's bank account.
 */

const money = (amount: number, currency = "NGN") => {
  try {
    return new Intl.NumberFormat("en-NG", { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString("en-NG")}`;
  }
};

const inputClass =
  "h-12 w-full rounded-ui border border-ink/30 bg-surface px-4 text-base text-ink placeholder:text-ink/50 focus:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink";
const labelClass = "text-sm font-medium text-ink";

export function ReturnCostPanel({
  orderId,
  disputeId,
  role,
}: {
  orderId: string;
  disputeId: string;
  role: "buyer" | "seller" | string;
}) {
  const [cost, setCost] = useState<ReturnCostDTO | null | undefined>(undefined);
  const [receipts, setReceipts] = useState<ProofPhotoDTO[]>([]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let mounted = true;
    disputesApi.returnCost(disputeId).then((res) => {
      if (!mounted) return;
      setCost(res.ok && res.data ? res.data.returnCost : null);
      setReceipts(res.ok && res.data?.receipts ? res.data.receipts : []);
    });
    return () => {
      mounted = false;
    };
  }, [disputeId, reload]);

  if (cost === undefined) return null;
  if (!cost) {
    return role === "buyer" ? (
      <ClaimForm orderId={orderId} disputeId={disputeId} onDone={() => setReload((n) => n + 1)} />
    ) : null;
  }

  const left = Math.max(0, cost.amount - cost.collected);
  let line: React.ReactNode;
  if (role === "buyer") {
    switch (cost.status) {
      case "claimed":
        line = `We're checking your receipt for ${money(cost.claimedAmount, cost.currency)}. If the seller is found at fault, you get it back.`;
        break;
      case "owed":
        line = (
          <>
            Approved: {money(cost.amount, cost.currency)}. We take it from the seller&apos;s next payout, then send it to
            your bank account. Make sure you&apos;ve{" "}
            <Link href="/seller/wallet" className="underline font-bold text-ink">
              added a bank account
            </Link>{" "}
            in your name.
          </>
        );
        break;
      case "collected":
        line = (
          <>
            {money(cost.amount, cost.currency)} is ready and being sent to your bank account. If you haven&apos;t yet,{" "}
            <Link href="/seller/wallet" className="underline font-bold text-ink">
              add a bank account
            </Link>
            .
          </>
        );
        break;
      case "repaid":
        line = `${money(cost.amount, cost.currency)} has been sent to your bank account.`;
        break;
      case "declined":
        line = `We couldn't approve the ${money(cost.claimedAmount, cost.currency)} you claimed.`;
        break;
      case "waived":
        line = "This was settled with the seller directly.";
        break;
    }
  } else {
    switch (cost.status) {
      case "claimed":
        line = `The buyer claimed ${money(cost.claimedAmount, cost.currency)} for sending it back. If you're found at fault, it comes out of your next payout.`;
        break;
      case "owed":
        line = (
          <>
            You owe the buyer {money(cost.amount, cost.currency)} for the return. {money(left, cost.currency)} comes out
            of your next{" "}
            <Link href="/seller/wallet" className="underline font-bold text-ink">
              payouts
            </Link>
            .
          </>
        );
        break;
      case "collected":
      case "repaid":
        line = `${money(cost.amount, cost.currency)} for the buyer's return was taken from your payouts.`;
        break;
      case "declined":
        line = "The buyer's return delivery claim was declined. You don't pay it.";
        break;
      case "waived":
        line = "The return delivery cost was waived.";
        break;
    }
  }

  return (
    <div className="border border-ink-faint bg-paper p-3 space-y-2 rounded-card">
      <div className="flex items-center gap-2 text-sm font-semibold text-ink">
        <Receipt className="h-4 w-4" />
        <span>Return delivery cost</span>
      </div>
      <p className="text-sm text-ink/80 leading-relaxed">{line}</p>
      {cost.decisionNotes && (cost.status === "declined" || cost.status === "owed") && (
        <p className="text-sm text-ink/70 leading-relaxed whitespace-pre-line">&ldquo;{cost.decisionNotes}&rdquo;</p>
      )}
      {role === "buyer" && <ProofPhotos photos={receipts} label="Your receipt" />}
    </div>
  );
}

function ClaimForm({ orderId, disputeId, onDone }: { orderId: string; disputeId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <div className="border border-ink-faint bg-paper p-3 space-y-2 rounded-card">
        <p className="text-sm text-ink/80 leading-relaxed">
          Paid to send it back? If the seller is found at fault, they pay for the return. Send us the receipt.
        </p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/45 px-5 text-sm font-semibold text-ink hover:bg-paper disabled:opacity-45"
        >
          <Receipt className="h-3.5 w-3.5" /> Add the receipt
        </button>
      </div>
    );
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = Number(amount.replace(/[,\s₦]/g, ""));
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter what you paid to send it back, in naira.");
      return;
    }
    if (uploading) {
      setError("Wait for the photo to finish uploading.");
      return;
    }
    if (photos.length === 0) {
      setError("Add a photo of the receipt.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await disputesApi.claimReturnCost(disputeId, {
      amount: value,
      receiptKeys: photos.map((p) => p.key),
      note: note.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "We couldn't save it. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <form onSubmit={submit} className="border border-ink-faint bg-paper p-3 space-y-3 rounded-card" noValidate>
      <p className="text-sm text-ink/80 leading-relaxed">
        If the seller is found at fault, we take this from their next payout and send it to your bank account.
      </p>
      <div className="space-y-1.5">
        <label htmlFor="return-cost-amount" className={labelClass}>
          What you paid (₦)
        </label>
        <input
          id="return-cost-amount"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="e.g. 6500"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className={inputClass}
        />
      </div>
      <ProofPhotoPicker
        referenceId={orderId}
        photos={photos}
        onChange={setPhotos}
        onBusyChange={setUploading}
        label="Receipt photo"
        hint="The courier or park receipt, with the amount and date showing."
        max={3}
      />
      <div className="space-y-1.5">
        <label htmlFor="return-cost-note" className={labelClass}>
          Note (optional)
        </label>
        <input
          id="return-cost-note"
          type="text"
          maxLength={500}
          placeholder="e.g. GIG, Ikeja to Abuja"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={inputClass}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || uploading}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-ink px-5 text-sm font-semibold text-surface hover:bg-ink/80 disabled:opacity-45"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {busy ? "Sending…" : "Send the receipt"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-ink/45 px-5 text-sm font-semibold text-ink hover:bg-paper disabled:opacity-45"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export default ReturnCostPanel;

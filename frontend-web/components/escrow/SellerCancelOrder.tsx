"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { ordersApi, type SellerCancelReason, type SellerCancelResultDTO } from "@/lib/api";

const REASONS: { value: SellerCancelReason; title: string; description: string }[] = [
  { value: "sold_elsewhere", title: "Sold elsewhere", description: "The listing comes off sale." },
  { value: "damaged_or_faulty", title: "Damaged or faulty", description: "The listing comes off sale." },
  { value: "cant_ship", title: "I can't send it", description: "The listing goes back on sale." },
  { value: "other", title: "Something else", description: "Tell the buyer why. The listing goes back on sale." },
];

const NOTE_MIN = 5;
const NOTE_MAX = 300;

const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;

export interface SellerCancelOrderProps {
  orderId: string;
  /** Everything the buyer paid, which they get back. */
  total: number;
  onCancelled: (result: SellerCancelResultDTO) => void;
}

/**
 * The seller's way out of a paid order they can't send: a secondary action
 * under the shipping steps, then a confirm step with the reason, the full
 * refund and the strike warning. The server decides; this only asks.
 */
export function SellerCancelOrder({ orderId, total, onCancelled }: SellerCancelOrderProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<SellerCancelReason | null>(null);
  const [note, setNote] = useState("");

  const confirm = async () => {
    if (!reason) throw new Error("Choose why you're cancelling.");
    const words = note.trim().replace(/\s+/g, " ");
    if (reason === "other" && (words.length < NOTE_MIN || words.length > NOTE_MAX)) {
      throw new Error(`Tell the buyer why in ${NOTE_MIN} to ${NOTE_MAX} characters.`);
    }
    const res = await ordersApi.sellerCancel(orderId, { reason, note: reason === "other" ? words : undefined });
    if (!res.ok || !res.data) throw new Error(res.error || "The order wasn't cancelled. Try again.");
    onCancelled(res.data);
  };

  return (
    <div className="border-t border-ink/10 pt-4">
      <p className="text-sm text-ink-medium">Can&apos;t send it?</p>
      <Button variant="secondary" size="sm" className="mt-2" onClick={() => setOpen(true)}>
        Cancel this order
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setReason(null);
            setNote("");
          }
        }}
        title="Cancel this order?"
        description={`The buyer gets everything they paid back, ${naira(total)} including our fee. Cancelling counts as a strike. 3 strikes in 90 days pauses your listings.`}
        confirmLabel="Cancel order"
        cancelLabel="Keep the order"
        tone="danger"
        onConfirm={confirm}
      >
        <ChoiceGroup legend="Why are you cancelling?">
          {REASONS.map((r) => (
            <Choice
              key={r.value}
              name="seller-cancel-reason"
              value={r.value}
              checked={reason === r.value}
              onChange={() => setReason(r.value)}
              title={r.title}
              description={r.description}
            />
          ))}
        </ChoiceGroup>
        {reason === "other" && (
          <Field label="What should the buyer know?" hint={`${NOTE_MIN} to ${NOTE_MAX} characters. The buyer sees this.`}>
            <Textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
      </ConfirmDialog>
    </div>
  );
}

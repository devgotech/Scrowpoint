"use client";

import React, { useState } from "react";
import { Gavel } from "lucide-react";
import { adminApi, type AdminAppealDTO, type ProofPhotoDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { PhotoThumbs } from "@/components/admin/dispute-case/EvidenceLightbox";
import { VerdictActionGroup, type VerdictOptions, type VerdictType } from "@/components/admin/VerdictActionGroup";

const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";

export interface AppealPanelProps {
  appeal: AdminAppealDTO;
  itemPrice: number;
  deliveryFee: number;
  fees: number;
  /** What a full refund charges the seller for the courier (a courier we booked had collected the item). */
  courierCost?: number;
  caseId: string;
  /** Why this person can't decide the appeal (they made or approved the ruling, or it's for a senior). */
  blockedReason?: string | null;
  /** New photos sent with the appeal. */
  photos?: ProofPhotoDTO[];
  onDone: () => void;
}

/**
 * An appeal of a ruling: the reason, and (while pending) uphold the ruling or
 * replace it with a new one. Either is final and moves the money at once.
 */
export function AppealPanel({ appeal, itemPrice, deliveryFee, fees, courierCost, caseId, blockedReason, photos = [], onDone }: AppealPanelProps) {
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = appeal.status === "pending";
  const who = appeal.party ? `The ${appeal.party}` : "A party";

  const fail = (status: number, message?: string) =>
    setError(
      status === 403
        ? "You made this ruling, so someone else has to decide the appeal."
        : message || "The decision couldn't be recorded."
    );

  const uphold = async () => {
    setError(null);
    const res = await adminApi.decideAppeal(appeal.id, { uphold: true, notes: notes.trim() });
    if (!res.ok) return fail(res.status, res.error);
    onDone();
  };

  const overturn = async (type: VerdictType, options: VerdictOptions) => {
    setError(null);
    const outcome = type === "release_seller" ? "release_to_seller" : type;
    const res = await adminApi.decideAppeal(appeal.id, {
      uphold: false,
      notes: options.notes,
      ruling: {
        outcome,
        ...(type === "refund_buyer" ? { refundFee: options.refundFee } : {}),
        ...(type === "refund_buyer" && options.noReturn ? { noReturn: true, noReturnReason: options.noReturnReason } : {}),
        ...(type === "refund_buyer" && options.waiveCourierCost
          ? { waiveCourierCost: true, courierWaiveReason: options.courierWaiveReason }
          : {}),
        ...(type === "split" ? { refundAmount: options.refundAmount } : {}),
      },
    });
    if (!res.ok) return fail(res.status, res.error);
    onDone();
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-ui border border-state-warning-strong/30 bg-state-warning/15 px-4 py-3">
        <h3 className="flex items-center gap-2 font-primary text-base font-semibold tracking-[-0.02em] text-ink">
          <Gavel className="size-4 shrink-0" aria-hidden="true" />
          {pending ? `${who} appealed the ruling` : appeal.status === "upheld" ? "Appeal turned down" : "Ruling changed on appeal"}
        </h3>
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">&ldquo;{appeal.reason}&rdquo;</p>
        <PhotoThumbs photos={photos} label="Appeal photo" when={when(appeal.createdAt)} />
        <p className="text-sm text-ink-medium tabular-nums">
          Filed {when(appeal.createdAt)}
          {pending && appeal.decideBy ? ` · decide by ${when(appeal.decideBy)}` : ""}
          {!pending && appeal.decidedAt ? ` · decided ${when(appeal.decidedAt)}` : ""}
        </p>
        {!pending && appeal.selfDecided && (
          <p className="text-sm leading-relaxed text-ink">Decided by the same person who ruled (no one else could).</p>
        )}
        {!pending && appeal.arbitratorVerdictNotes && (
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">Reason: {appeal.arbitratorVerdictNotes}</p>
        )}
        {pending && (
          <p className="text-sm leading-relaxed text-ink">
            The money stays held until this is decided; your decision is final and moves it at once.
          </p>
        )}
      </div>

      {pending && blockedReason && (
        <p className="rounded-ui border border-ink-faint bg-paper px-4 py-3 text-sm leading-relaxed text-ink">{blockedReason}</p>
      )}

      {error && (
        <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
          {error}
        </p>
      )}

      {pending && !blockedReason && (
        <>
          <section className="space-y-3">
            <h3 className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">Keep the ruling</h3>
            <Field label="Why the ruling stands" hint="Both sides see this. At least a sentence.">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} />
            </Field>
            <Button variant="secondary" block disabled={notes.trim().length < 10} onClick={() => setConfirming(true)}>
              Turn the appeal down…
            </Button>
            <ConfirmDialog
              open={confirming}
              onOpenChange={setConfirming}
              title="Turn the appeal down?"
              description="The ruling stands and the money moves at once. This is final and can't be undone."
              confirmLabel="Keep the ruling and move the money"
              onConfirm={uphold}
            />
          </section>
          <div className="border-t border-ink-faint pt-4">
            <VerdictActionGroup
              title="Or change the ruling"
              final
              intro="Replaces the ruling. Final: the money moves as soon as you confirm (a full refund that needs the item back starts its 72-hour return instead)."
              itemPrice={itemPrice}
              deliveryFee={deliveryFee}
              fees={fees}
              courierCost={courierCost}
              caseId={caseId}
              onExecuteVerdict={overturn}
            />
          </div>
        </>
      )}
    </div>
  );
}

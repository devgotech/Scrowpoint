"use client";

import React, { useState } from "react";
import { Gavel, Loader2 } from "lucide-react";
import { adminApi, type AdminAppealDTO, type ProofPhotoDTO } from "@/lib/api";
import { ProofPhotos } from "@/components/escrow/DeviceCheckPanel";
import { VerdictActionGroup, type VerdictType } from "@/components/admin/VerdictActionGroup";

const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";

export interface AppealPanelProps {
  appeal: AdminAppealDTO;
  itemPrice: number;
  deliveryFee: number;
  fees: number;
  caseId: string;
  /** Set when this person made the ruling: they can't decide its appeal. */
  ownRuling: boolean;
  /** New photos sent with the appeal. */
  photos?: ProofPhotoDTO[];
  onDone: () => void;
}

/**
 * An appeal of a ruling: the reason, and (while pending) uphold the ruling or
 * replace it with a new one. Either is final and moves the money at once.
 */
export function AppealPanel({ appeal, itemPrice, deliveryFee, fees, caseId, ownRuling, photos = [], onDone }: AppealPanelProps) {
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    setError(null);
    const res = await adminApi.decideAppeal(appeal.id, { uphold: true, notes: notes.trim() });
    setBusy(false);
    setConfirming(false);
    if (!res.ok) return fail(res.status, res.error);
    onDone();
  };

  const overturn = async (
    type: VerdictType,
    options: { refundFee: boolean; notes: string; refundAmount?: number }
  ) => {
    setError(null);
    const outcome = type === "release_seller" ? "release_to_seller" : type;
    const res = await adminApi.decideAppeal(appeal.id, {
      uphold: false,
      notes: options.notes,
      ruling: {
        outcome,
        ...(type === "refund_buyer" ? { refundFee: options.refundFee } : {}),
        ...(type === "split" ? { refundAmount: options.refundAmount } : {}),
      },
    });
    if (!res.ok) return fail(res.status, res.error);
    onDone();
  };

  return (
    <div className="space-y-4">
      <div className="border border-state-warning/50 bg-state-warning/10 p-5 rounded-card space-y-2">
        <div className="flex items-center gap-2">
          <Gavel className="h-4 w-4 text-ink" />
          <h2 className="font-primary text-sm font-bold text-ink">
            {pending ? `${who} appealed the ruling` : appeal.status === "upheld" ? "Appeal turned down" : "Ruling changed on appeal"}
          </h2>
        </div>
        <p className="font-secondary text-xs text-ink/80 leading-relaxed">&ldquo;{appeal.reason}&rdquo;</p>
        <ProofPhotos photos={photos} label="Appeal photo" />
        <p className="font-mono text-meta text-ink/60">
          Filed {when(appeal.createdAt)}
          {pending && appeal.decideBy ? ` · decide by ${when(appeal.decideBy)}` : ""}
          {!pending && appeal.decidedAt ? ` · decided ${when(appeal.decidedAt)}` : ""}
        </p>
        {!pending && appeal.arbitratorVerdictNotes && (
          <p className="font-secondary text-xs text-ink/80">Reason: {appeal.arbitratorVerdictNotes}</p>
        )}
        {pending && (
          <p className="font-secondary text-xs text-ink/70">
            The money stays held until this is decided; your
            decision is final and moves it at once.
          </p>
        )}
      </div>

      {pending && ownRuling && (
        <p className="font-secondary text-xs text-ink/75 p-3 border border-ink-faint bg-paper rounded-card">
          You made this ruling, so an admin or another mediator decides the appeal.
        </p>
      )}

      {pending && !ownRuling && (
        <>
          <div className="border border-ink-faint bg-surface p-5 rounded-card space-y-3">
            <h3 className="font-primary text-sm font-bold text-ink">Keep the ruling</h3>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Why the ruling stands. Both sides see this."
              className="w-full border border-ink-faint bg-paper p-3 font-secondary text-xs text-ink rounded-card focus:outline-none focus:border-ink"
            />
            {confirming ? (
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void uphold()}
                  className="h-10 px-5 rounded-full bg-ink text-white text-xs font-mono uppercase tracking-wider font-bold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Yes, keep it and move the money
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                  className="h-10 px-5 rounded-full border border-ink-faint text-ink text-xs font-mono uppercase tracking-wider font-bold"
                >
                  Go back
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={notes.trim().length < 10}
                onClick={() => setConfirming(true)}
                className="h-10 px-5 rounded-full bg-ink text-white text-xs font-mono uppercase tracking-wider font-bold disabled:opacity-60"
              >
                Turn the appeal down
              </button>
            )}
          </div>
          <VerdictActionGroup
            title="Or change the ruling"
            intro="Replaces the ruling. Final: the money moves as soon as you confirm."
            itemPrice={itemPrice}
            deliveryFee={deliveryFee}
            fees={fees}
            caseId={caseId}
            onExecuteVerdict={overturn}
          />
        </>
      )}
      {error && (
        <p role="alert" className="font-secondary text-xs text-state-error-strong">
          {error}
        </p>
      )}
    </div>
  );
}

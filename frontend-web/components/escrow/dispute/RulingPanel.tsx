"use client";

import React, { useState } from "react";
import {
  Loader2,
  Scale,
} from "lucide-react";
import {
  ProofPhotoPicker,
  type ProofPhoto,
} from "@/components/escrow/ProofPhotoPicker";
import {
  disputesApi,
  type ProofPhotoDTO,
} from "@/lib/api";
import {
  ErrorText,
  Note,
  ProofPhotos,
  labelClass,
  primaryButton,
  rulingInWords,
  secondaryButton,
  when,
  type DisputeView,
} from "@/components/escrow/dispute/parts";

/**
 * A mediator's ruling: what was decided and why, when the money moves, and
 * the appeal (once per case, within 24 hours; the money stays held until
 * it's decided, and that decision is final).
 */
export function RulingPanel({
  dispute,
  role,
  orderId,
  appealPhotos,
  onDone,
}: {
  dispute: DisputeView;
  role: string;
  orderId: string;
  appealPhotos: ProofPhotoDTO[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appeal = dispute.appeal;
  const party = role === "buyer" || role === "seller" ? role : "";
  // A final refund ruling waiting for the item to come back; the return steps show under this.
  const returning = Boolean(dispute.rulingReturn && dispute.status === "admin_mediation");
  // A refund ruling still open for appeal that will need the item back first.
  const returnFirst =
    !dispute.rulingSettledAt &&
    !returning &&
    dispute.mediationOutcome === "refund_buyer" &&
    !dispute.rulingNoReturnReason &&
    dispute.issueType !== "not_received" &&
    !dispute.returnStage;
  const outcome =
    rulingInWords(dispute.mediationOutcome, dispute.rulingRefundAmount ?? 0, !!dispute.rulingRefundFee, party) +
    (returning || returnFirst ? (party === "seller" ? ", once the item is back with you" : ", once the item is back with the seller") : "");
  const trimmed = reason.trim();

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await disputesApi.appeal(dispute.id, { reason: trimmed, photoKeys: photos.map((p) => p.key) });
    setBusy(false);
    if (!res.ok) {
      setConfirming(false);
      setError(res.error || "That didn't go through. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <div className="space-y-3">
      <Note tone={dispute.rulingSettledAt ? "good" : "plain"}>
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Scale className="h-4 w-4" />
          <span>
            {dispute.returnAddressMissedAt
              ? "Refunded without a return"
              : appeal && appeal.status !== "pending"
                ? "Decided on appeal"
                : "The mediator has decided"}
          </span>
        </div>
        <p className="text-sm font-bold text-ink">{outcome}</p>
        {dispute.mediatorNotes && !(dispute.returnAddressMissedAt && !dispute.rulingReturn) && (
          <p className="text-sm text-ink/80 leading-relaxed">&ldquo;{dispute.mediatorNotes}&rdquo;</p>
        )}
        {dispute.rulingNoReturnReason && (
          <p className="text-sm text-ink/80 leading-relaxed">
            <span className="font-bold text-ink">{dispute.returnAddressMissedAt ? "Why:" : "No return needed:"}</span>{" "}
            {dispute.rulingNoReturnReason}
          </p>
        )}
        <p className="text-sm text-ink/70">
          {dispute.returnMissedAt
            ? `The item wasn't sent back within 72 hours, so the money went to the seller${dispute.rulingSettledAt ? ` on ${when(dispute.rulingSettledAt)}` : ""}.`
            : returning
            ? "This decision is final. The item goes back to the seller first, and the refund follows once it's back. The money stays held until then."
            : dispute.rulingSettledAt
            ? `Carried out on ${when(dispute.rulingSettledAt)}.`
            : appeal?.status === "pending"
              ? "The money stays held until the appeal is decided."
              : appeal
                ? "The money is being moved now."
                : dispute.rulingSettlesAt && returnFirst
                ? `This becomes final on ${when(dispute.rulingSettlesAt)} unless either side appeals. Then the buyer has 72 hours to send the item back.`
                : dispute.rulingSettlesAt
                ? `The money moves on ${when(dispute.rulingSettlesAt)} unless either side appeals.`
                : "The money is being moved."}
        </p>
      </Note>

      {appeal && (
        <Note tone={appeal.status === "pending" ? "warn" : "plain"}>
          <p className="text-sm font-bold text-ink">
            {appeal.party === party ? "Your appeal" : `The ${appeal.party}'s appeal`} · {when(appeal.createdAt)}
          </p>
          <p className="text-sm text-ink/80 leading-relaxed">&ldquo;{appeal.reason}&rdquo;</p>
          <ProofPhotos photos={appealPhotos} label="Appeal photo" />
          {appeal.status === "pending" ? (
            <p className="text-sm text-ink/70">
              Someone who didn&apos;t make the ruling reviews it, where possible
              {appeal.decideBy ? `, aiming to decide by ${when(appeal.decideBy)}` : ""}. Their decision is final.
            </p>
          ) : (
            <p className="text-sm text-ink/80 leading-relaxed">
              <span className="font-bold text-ink">
                {appeal.status === "upheld" ? "Turned down: the ruling stands." : "Accepted: the ruling was changed."}
              </span>
              {appeal.notes && appeal.notes !== dispute.mediatorNotes ? ` “${appeal.notes}”` : ""} This is final.
            </p>
          )}
        </Note>
      )}

      {dispute.canAppeal && !appeal && (
        open ? (
          <div className="border border-ink-faint bg-paper p-3 space-y-3 rounded-card">
            <p className="text-sm text-ink/80 leading-relaxed">
              Tell us what the mediator got wrong, and add anything new: photos, a receipt, the courier&apos;s
              report. You can appeal once. Someone who didn&apos;t make the ruling reviews it, where possible; their
              decision is final. The money stays held until then.
            </p>
            <label className="block space-y-1.5">
              <span className={labelClass}>Why you&apos;re appealing</span>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value.slice(0, 2000))}
                rows={4}
                className="w-full border border-ink-faint bg-surface p-3 text-sm text-ink focus:outline-none focus:border-ink rounded-ui"
              />
              <span className="text-sm text-ink-medium">At least 20 characters ({trimmed.length}/2000).</span>
            </label>
            <ProofPhotoPicker
              referenceId={orderId}
              photos={photos}
              onChange={setPhotos}
              onBusyChange={setUploading}
              label="New photos (optional)"
              hint="Anything the mediator didn't see."
            />
            <ErrorText error={error} />
            {confirming ? (
              <div className="border border-ink p-3 space-y-3 rounded-card bg-surface" role="group" aria-label="Confirm your appeal">
                <p className="text-sm text-ink leading-relaxed">
                  Send your appeal? You can&apos;t appeal this case again, and the decision on it is final.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <button type="button" disabled={busy} onClick={() => void send()} className={primaryButton}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    <span>Yes, send the appeal</span>
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={secondaryButton}>
                    Go back
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={uploading || trimmed.length < 20}
                  onClick={() => setConfirming(true)}
                  className={primaryButton}
                >
                  Send appeal
                </button>
                <button type="button" onClick={() => setOpen(false)} className={secondaryButton}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className={secondaryButton}>
            Appeal this decision
          </button>
        )
      )}
    </div>
  );
}

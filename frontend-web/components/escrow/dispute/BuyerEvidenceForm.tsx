"use client";

import React, { useRef, useState } from "react";
import { Clock, Loader2 } from "lucide-react";
import { disputesApi, type DisputeEvidenceItemDTO } from "@/lib/api";
import { MAX_PROOF_PHOTOS, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { EvidenceInputs, EvidenceLeftNote, MAX_EVIDENCE_VIDEOS, evidenceHint } from "@/components/escrow/dispute/EvidenceInputs";
import { ErrorText, EvidenceLinks, Note, primaryButton, when } from "@/components/escrow/dispute/parts";

/**
 * Buyer, while the dispute is collecting evidence: the 24-hour rule in plain
 * words, what's been added so far, photo and video boxes, and Submit.
 *
 * Each upload is attached to the dispute as soon as it finishes, so it
 * counts even if the buyer never presses Submit: when the 24 hours end, a
 * dispute with evidence goes to the seller, and one without is closed and
 * the seller paid. The countdown itself is in the Next step card above.
 */
export function BuyerEvidenceForm({
  orderId,
  disputeId,
  issueType,
  deadline,
  evidence,
  left,
  onDone,
}: {
  orderId: string;
  disputeId: string;
  issueType: string;
  deadline?: string;
  /** The buyer's evidence already on the dispute. */
  evidence: DisputeEvidenceItemDTO[];
  /** How many more photos and videos the buyer may add. */
  left?: { photos: number; videos: number };
  onDone: () => void;
}) {
  const notReceived = issueType === "not_received";
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  // Remounts the video box once its uploads are attached, so it starts empty.
  const [videoBox, setVideoBox] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Keys already sent, so a photo the picker reports twice is attached once.
  const attached = useRef(new Set<string>());

  const attach = async (items: { mediaUrl: string; evidenceType: "photo" | "video" }[]) => {
    setAttaching(true);
    setError(null);
    for (const item of items) {
      if (attached.current.has(item.mediaUrl)) continue;
      attached.current.add(item.mediaUrl);
      const res = await disputesApi.addEvidence(disputeId, { ...item, description: `${issueType}: added after opening` });
      if (!res.ok) {
        attached.current.delete(item.mediaUrl);
        setError(res.error || `That ${item.evidenceType} didn't attach. Please add it again.`);
        break;
      }
    }
    setAttaching(false);
    onDone();
  };

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    const res = await disputesApi.finalizeEvidence(disputeId);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error || "That didn't go through. Please try again.");
      return;
    }
    onDone();
  };

  const busy = uploading || attaching || submitting;
  const canSubmit = notReceived || evidence.length > 0;

  return (
    <div className="space-y-4">
      <Note tone="warn">
        <div className="flex items-start gap-2 text-sm text-ink">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-state-warning-strong" aria-hidden="true" />
          {notReceived ? (
            <p className="leading-relaxed">
              <span className="font-semibold">No photos needed for a parcel that never arrived.</span> Press Submit to
              send it to the seller now. If you don&apos;t, it goes to them automatically
              {deadline ? ` on ${when(deadline)}` : " when the 24 hours end"}.
            </p>
          ) : (
            <p className="leading-relaxed">
              <span className="font-semibold">
                Add photos or a video within 24 hours, then press Submit. If you add nothing, the dispute closes and
                the seller is paid.
              </span>
              {deadline ? ` Your 24 hours end ${when(deadline)}.` : ""}
            </p>
          )}
        </div>
      </Note>

      {evidence.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-ink">Added so far</p>
          <EvidenceLinks items={evidence} label="Your evidence" />
        </div>
      )}

      {!notReceived && (
        <>
          <p className="rounded-ui bg-paper px-3 py-2.5 text-sm text-ink">{evidenceHint(issueType)}</p>
          <EvidenceLeftNote left={left} />
          <EvidenceInputs
            key={videoBox}
            referenceId={orderId}
            photos={photos}
            onPhotosChange={(next) => {
              // Attach each new photo now, then clear the box: it shows under "Added so far".
              const fresh = next.filter((photo) => !attached.current.has(photo.key));
              setPhotos([]);
              if (fresh.length > 0) void attach(fresh.map((photo) => ({ mediaUrl: photo.key, evidenceType: "photo" })));
            }}
            onVideoUploaded={(keys) => {
              setVideoBox((n) => n + 1);
              void attach(keys.map((mediaUrl) => ({ mediaUrl, evidenceType: "video" })));
            }}
            onBusyChange={setUploading}
            onError={setError}
            maxPhotos={left ? Math.min(MAX_PROOF_PHOTOS, left.photos) : MAX_PROOF_PHOTOS}
            maxVideos={left ? Math.min(MAX_EVIDENCE_VIDEOS, left.videos) : MAX_EVIDENCE_VIDEOS}
            photoLabel="Add photos or screenshots"
            photoHint="Each one is added to your dispute as soon as it's uploaded. Only the seller and a mediator see them."
            videoLabel="Add a video"
          />
        </>
      )}

      <ErrorText error={error} />

      <button type="button" disabled={busy || !canSubmit} onClick={() => void submit()} className={primaryButton}>
        {submitting || attaching ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        <span>{attaching ? "Adding your evidence" : submitting ? "Submitting" : "Submit"}</span>
      </button>
      {!canSubmit && (
        <p className="text-sm text-ink-medium">Add at least one photo or video to submit.</p>
      )}
    </div>
  );
}

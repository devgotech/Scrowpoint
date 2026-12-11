"use client";

import React, { useEffect, useRef, useState } from "react";
import { Clock, Loader2 } from "lucide-react";
import { disputesApi, EVIDENCE_REQUEST_MAX_PHOTOS, EVIDENCE_REQUEST_MAX_VIDEOS, type DisputeEvidenceItemDTO, type EvidenceRequestDTO } from "@/lib/api";
import { MAX_PROOF_PHOTOS, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { EvidenceInputs, EvidenceLeftNote, MAX_EVIDENCE_VIDEOS } from "@/components/escrow/dispute/EvidenceInputs";
import { ErrorText, EvidenceLinks, Note, when } from "@/components/escrow/dispute/parts";

/** "5 hours 20 minutes left", rounded down to the minute; "Time's up" once it has passed. */
function timeLeft(due: string, now: number): string {
  const ms = Date.parse(due) - now;
  if (Number.isNaN(ms)) return "";
  if (ms <= 0) return "Time's up";
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const part = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (h === 0) return `${part(Math.max(m, 1), "minute")} left`;
  return `${part(h, "hour")}${m > 0 ? ` ${part(m, "minute")}` : ""} left`;
}

/**
 * The buyer or the seller, after a mediator asked them for more: what was
 * asked, how long is left, and photo and video boxes. Each upload is attached
 * to the dispute as soon as it finishes, which also marks the request
 * answered; there's no Submit. The request closes when its time is up, and the
 * mediator decides with what's there.
 */
export function EvidenceRequestForm({
  orderId,
  disputeId,
  request,
  evidence,
  left,
  onDone,
}: {
  orderId: string;
  disputeId: string;
  request: EvidenceRequestDTO;
  /** This side's evidence already on the dispute. */
  evidence: DisputeEvidenceItemDTO[];
  /** How many more photos and videos this side may add. */
  left?: { photos: number; videos: number };
  onDone: () => void;
}) {
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  // Remounts the boxes once their uploads are attached, so they start empty.
  const [box, setBox] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const attached = useRef(new Set<string>());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const over = Date.parse(request.dueAt) <= now;
  const answered = request.state === "fulfilled";

  const attach = async (items: { mediaUrl: string; evidenceType: "photo" | "video" }[]) => {
    setAttaching(true);
    setError(null);
    for (const item of items) {
      if (attached.current.has(item.mediaUrl)) continue;
      attached.current.add(item.mediaUrl);
      const res = await disputesApi.addEvidence(disputeId, { ...item, description: `Asked for by the mediator: ${request.request}` });
      if (!res.ok) {
        attached.current.delete(item.mediaUrl);
        setError(res.error || `That ${item.evidenceType} didn't attach. Please add it again.`);
        break;
      }
    }
    setAttaching(false);
    onDone();
  };

  return (
    <div className="space-y-4">
      <Note tone="warn">
        <div className="flex items-start gap-2 text-sm text-ink">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-state-warning-strong" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">The mediator needs something more from you.</p>
            <p className="leading-relaxed">
              They asked for: <span className="font-semibold">&ldquo;{request.request}&rdquo;</span>
            </p>
            <p className="tabular-nums text-ink/80">
              Add it by {when(request.dueAt)}
              {over ? ". Time's up." : ` (${timeLeft(request.dueAt, now)}).`} If nothing comes, they decide with what they have.
            </p>
          </div>
        </div>
      </Note>

      {answered && (
        <p className="text-sm font-medium text-trust-strong" role="status">
          Thanks, the mediator has it. You can add more until the time is up.
        </p>
      )}

      {evidence.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-ink">Added so far</p>
          <EvidenceLinks items={evidence} label="Your evidence" />
        </div>
      )}

      {!over && (
        <>
          <EvidenceLeftNote
            left={left}
            forRequest
            maxPhotos={EVIDENCE_REQUEST_MAX_PHOTOS}
            maxVideos={EVIDENCE_REQUEST_MAX_VIDEOS}
          />
          <EvidenceInputs
            key={box}
            referenceId={orderId}
            photos={photos}
            onPhotosChange={(next) => {
              // Attach each new photo now, then clear the box: it shows under "Added so far".
              const fresh = next.filter((photo) => !attached.current.has(photo.key));
              setPhotos([]);
              if (fresh.length > 0) void attach(fresh.map((photo) => ({ mediaUrl: photo.key, evidenceType: "photo" })));
            }}
            onVideoUploaded={(keys) => {
              setBox((n) => n + 1);
              void attach(keys.map((mediaUrl) => ({ mediaUrl, evidenceType: "video" })));
            }}
            onBusyChange={setUploading}
            onError={setError}
            maxPhotos={left ? Math.min(MAX_PROOF_PHOTOS, left.photos) : MAX_PROOF_PHOTOS}
            maxVideos={left ? Math.min(MAX_EVIDENCE_VIDEOS, left.videos) : MAX_EVIDENCE_VIDEOS}
            photoLabel="Add photos or screenshots"
            photoHint="Each one goes to the mediator as soon as it's uploaded. Only the mediator and the other side see them."
            videoLabel="Add a video"
          />
        </>
      )}

      <ErrorText error={error} />
      {(uploading || attaching) && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-medium">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {attaching ? "Sending it to the mediator" : "Uploading"}
        </p>
      )}
    </div>
  );
}

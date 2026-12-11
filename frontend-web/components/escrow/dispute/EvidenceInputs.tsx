"use client";

import React, { useState } from "react";
import { FileUploader } from "@/components/FileUploader";
import { MAX_PROOF_PHOTOS, ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { EVIDENCE_MAX_PHOTOS, EVIDENCE_MAX_VIDEOS } from "@/lib/api";
import { uploadErrorText } from "@/lib/uploadErrors";

/** Most videos one side sends at a time (the API's limit for a seller's reply). */
export const MAX_EVIDENCE_VIDEOS = 2;

/**
 * What to film or photograph for each problem, shown above the photo and
 * video boxes. "not_received" has nothing to film.
 */
export const EVIDENCE_HINTS: Record<string, string> = {
  not_as_described:
    "Show the IMEI first (dial *#06#, or the label), then what's different from the listing: model, storage, colour or condition.",
  dead_on_arrival:
    "Show the IMEI or serial label first, then try to switch it on and charge it while recording.",
  hardware_defect: "Show the IMEI first (dial *#06#), then the part that doesn't work.",
  transit_damage: "Show the box and its label as they arrived, then the damage.",
  counterfeit: "Show the IMEI first, then the account lock or what shows it isn't genuine.",
};

/**
 * How much more one side can add to a dispute: the totals (EVIDENCE_MAX_PHOTOS
 * photos and EVIDENCE_MAX_VIDEOS videos) less what they've already added.
 */
export function EvidenceLeftNote({
  left,
  maxPhotos = EVIDENCE_MAX_PHOTOS,
  maxVideos = EVIDENCE_MAX_VIDEOS,
  forRequest = false,
}: {
  left?: { photos: number; videos: number };
  maxPhotos?: number;
  maxVideos?: number;
  /** The allowance is for answering a mediator request. */
  forRequest?: boolean;
}) {
  if (!left) return null;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return (
    <p className="text-sm text-ink-medium tabular-nums">
      {left.photos === 0 && left.videos === 0
        ? `You've added the most allowed${forRequest ? " for this request" : ""}: ${maxPhotos} photos and ${maxVideos} videos.`
        : `You can add ${plural(left.photos, "more photo")} and ${plural(left.videos, "more video")} (up to ${maxPhotos} photos and ${maxVideos} videos${forRequest ? " for this request" : " in all"}).`}
    </p>
  );
}

export function evidenceHint(issueType: string): string {
  return EVIDENCE_HINTS[issueType] ?? "Show the IMEI first (dial *#06#), then the problem.";
}

/**
 * Photos and videos for a dispute, side by side. Photos are re-saved in the
 * browser (which removes their location) and uploaded privately as
 * "shipping_proof"; videos go up as "dispute_evidence". The parent holds the
 * uploaded keys and decides when to send them.
 */
export function EvidenceInputs({
  referenceId,
  photos,
  onPhotosChange,
  onVideoUploaded,
  onVideoRemoved,
  onBusyChange,
  onError,
  photoLabel = "Photos",
  photoHint,
  videoLabel = "Video",
  maxVideos = MAX_EVIDENCE_VIDEOS,
  maxPhotos = MAX_PROOF_PHOTOS,
}: {
  referenceId: string;
  photos: ProofPhoto[];
  onPhotosChange: (photos: ProofPhoto[]) => void;
  onVideoUploaded: (keys: string[]) => void;
  onVideoRemoved?: (key: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onError?: (message: string) => void;
  photoLabel?: string;
  photoHint?: string;
  videoLabel?: string;
  maxVideos?: number;
  /** At most this many photos in the box at once (a step takes 6). */
  maxPhotos?: number;
}) {
  const [photoBusy, setPhotoBusy] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  const report = (photoNow: boolean, videoNow: boolean) => onBusyChange?.(photoNow || videoNow);

  return (
    <div className="space-y-5">
      <ProofPhotoPicker
        referenceId={referenceId}
        photos={photos}
        onChange={onPhotosChange}
        onBusyChange={(busy) => {
          setPhotoBusy(busy);
          report(busy, videoBusy);
        }}
        label={photoLabel}
        hint={photoHint ?? "Clear photos or screenshots, up to 6. Only the other side and a mediator see them."}
        max={maxPhotos}
      />
      {maxVideos > 0 && (
        <div className="space-y-2">
          <div>
            <p className="text-sm font-medium text-ink">{videoLabel}</p>
            <p className="mt-0.5 text-sm text-ink/65">
              Up to {maxVideos} {maxVideos === 1 ? "video" : "videos"}, each 60 seconds and 100 MB at most.
            </p>
          </div>
          <FileUploader
            referenceId={referenceId}
            accept="video/mp4,video/quicktime,video/webm"
            maxFiles={maxVideos}
            multiple
            title="Add a video"
            description="MP4, MOV or WebM, up to 60 seconds."
            onUploadStateChange={(busy) => {
              setVideoBusy(busy);
              report(photoBusy, busy);
            }}
            onUploadComplete={(results) => onVideoUploaded(results.map((result) => result.s3Key))}
            onRemove={(result) => onVideoRemoved?.(result.s3Key)}
            onError={(error) => onError?.(uploadErrorText(error, "The video couldn't be uploaded."))}
          />
        </div>
      )}
    </div>
  );
}

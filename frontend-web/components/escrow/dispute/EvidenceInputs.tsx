"use client";

import React, { useState } from "react";
import { FileUploader } from "@/components/FileUploader";
import { ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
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

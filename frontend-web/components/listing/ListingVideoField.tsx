"use client";

import { useState } from "react";
import { Loader2, Trash2, Video } from "lucide-react";
import InspectionVideoRecorder, { type RecordedVideo } from "@/components/listing/InspectionVideoRecorder";
import { uploadToPresignedUrl } from "@/lib/s3";
import type { ListingMediaDTO } from "@/lib/api";
import { MAX_VIDEO_SECONDS, MIN_VIDEO_SECONDS, canRecordVideo, formatVideoTime } from "@/lib/listingVideo";

type ApiResult<T> = { ok: boolean; data: T | null; error?: string };

interface Props {
  /** The listing's current video, if any. */
  video?: Pick<ListingMediaDTO, "mediaUrl" | "durationSec">;
  /** The listing's 4-digit video code. */
  code: string;
  /** Attach an uploaded video to the listing. */
  attach: (mediaUrl: string, durationSec: number) => Promise<ApiResult<ListingMediaDTO>>;
  /** Take the video off the listing. */
  remove: () => Promise<ApiResult<unknown>>;
  onChange: (video: ListingMediaDTO | undefined) => void;
}

/**
 * The optional inspection video on the sell and edit pages: record one with
 * the guided recorder, upload it, see it, record again or remove it.
 */
export default function ListingVideoField({ video, code, attach, remove, onChange }: Props) {
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const openRecorder = () => {
    setError(null);
    if (!canRecordVideo()) {
      setError("This browser can't record video. Open this page in a recent Chrome or Safari on your phone.");
      return;
    }
    setRecorderOpen(true);
  };

  const save = async (recorded: RecordedVideo) => {
    setRecorderOpen(false);
    setError(null);
    setProgress(0);
    try {
      const extension = recorded.fileType === "video/mp4" ? "mp4" : "webm";
      const file = new File([recorded.blob], `inspection.${extension}`, { type: recorded.fileType });
      const uploaded = await uploadToPresignedUrl(file, "listing-video", {
        purpose: "listing_video",
        onProgress: setProgress,
      });
      if (!uploaded.fileUrl) throw new Error("The video was stored but has no address.");
      const attached = await attach(uploaded.fileUrl, recorded.durationSec);
      if (!attached.ok || !attached.data) throw new Error(attached.error || "The video couldn't be added to your listing.");
      onChange(attached.data);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message.replace(/^(Upload verification failed|Presign Request Failed) ?(\[\d+\])?: ?/, "")
          : "The video couldn't be uploaded.";
      setError(`${message} Your recording wasn't saved; please record it again.`);
    } finally {
      setProgress(null);
    }
  };

  const removeVideo = async () => {
    setError(null);
    setRemoving(true);
    const result = await remove();
    setRemoving(false);
    if (!result.ok) {
      setError(result.error || "The video couldn't be removed.");
      return;
    }
    onChange(undefined);
  };

  const uploading = progress !== null;

  return (
    <div className="border border-ink/15 bg-surface-muted p-5 sm:p-6 rounded-card space-y-4">
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 shrink-0 bg-ink text-white flex items-center justify-center">
          <Video className="h-4 w-4 text-accent-orange" />
        </div>
        <div className="min-w-0">
          <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
            Inspection video <span className="font-mono text-micro uppercase tracking-wider text-ink/50">Optional</span>
          </h3>
          <p className="text-xs text-ink/65 font-secondary mt-0.5 leading-relaxed">
            Record {MIN_VIDEO_SECONDS} to {MAX_VIDEO_SECONDS} seconds showing the gadget working: screen, buttons, ports,
            sound and cameras if it has them. You record it here, with code {code} and today&apos;s date stamped on it, so buyers know
            it&apos;s this gadget, filmed for this listing. Listings with a video get a &ldquo;Has video&rdquo; badge.
          </p>
        </div>
      </div>

      {video && !uploading && (
        <div className="space-y-3">
          <video
            src={video.mediaUrl}
            controls
            playsInline
            preload="metadata"
            className="w-full max-h-72 bg-ink border border-ink/20"
          />
          <p className="font-mono text-micro uppercase tracking-wider text-trust-strong font-bold">
            Video added{video.durationSec ? ` · ${formatVideoTime(video.durationSec)}` : ""}
          </p>
        </div>
      )}

      {uploading && (
        <div className="space-y-2" aria-live="polite">
          <div className="flex items-center gap-2 text-xs text-ink/75">
            <Loader2 className="h-4 w-4 animate-spin" />
            Uploading your video… {progress}%
          </div>
          <div className="h-1.5 bg-ink/10">
            <div className="h-full bg-accent-orange transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-xs text-ink/55">Keep this page open until it finishes.</p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-state-error-strong">
          {error}
        </p>
      )}

      {!uploading && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openRecorder}
            className="h-10 px-5 rounded-full bg-ink hover:bg-ink/90 text-white font-primary font-bold text-sm flex items-center gap-2"
          >
            <Video className="h-4 w-4" />
            {video ? "Record again" : "Record a video"}
          </button>
          {video && (
            <button
              type="button"
              onClick={removeVideo}
              disabled={removing}
              className="h-10 px-4 rounded-full border border-ink/20 hover:border-ink/40 text-ink/80 font-mono text-micro uppercase tracking-wider flex items-center gap-2 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {removing ? "Removing…" : "Remove"}
            </button>
          )}
        </div>
      )}

      {recorderOpen && (
        <InspectionVideoRecorder code={code} onUse={save} onClose={() => setRecorderOpen(false)} />
      )}
    </div>
  );
}

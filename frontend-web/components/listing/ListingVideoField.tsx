"use client";

import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Loader2, Trash2, Video } from "lucide-react";
import InspectionVideoRecorder, { type RecordedVideo } from "@/components/listing/InspectionVideoRecorder";
import { uploadToPresignedUrl } from "@/lib/s3";
import { uploadErrorText } from "@/lib/uploadErrors";
import type { ListingMediaDTO } from "@/lib/api";
import { canRecordVideo } from "@/lib/listingVideo";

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
 * Recording, uploading, replacing and removing a listing's inspection video.
 * Render `recorder` anywhere on the page; it opens full screen.
 */
export function useListingVideo({ video, code, attach, remove, onChange }: Props) {
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const openRecorder = () => {
    setError(null);
    if (!canRecordVideo()) {
      setError("This browser can't record video. Open this page in Chrome or Safari on a phone.");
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
      const message = uploadErrorText(err, "video", "The video couldn't be uploaded.");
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

  return {
    openRecorder,
    removeVideo,
    /** 0 to 100 while the video uploads, else null. */
    progress,
    removing,
    error,
    hasVideo: Boolean(video),
    recorder: recorderOpen ? (
      <InspectionVideoRecorder code={code} onUse={save} onClose={() => setRecorderOpen(false)} />
    ) : null,
  };
}

/** The optional inspection video on the edit page. */
export default function ListingVideoField(props: Props) {
  const { video } = props;
  const { openRecorder, removeVideo, progress, removing, error, recorder } = useListingVideo(props);
  const uploading = progress !== null;

  return (
    <section aria-labelledby="listing-video-heading" className="space-y-4 rounded-card border border-ink/15 bg-surface p-5 sm:p-6">
      <div>
        <h3 id="listing-video-heading" className="text-base font-semibold">
          Video <span className="font-normal text-ink-medium">(optional)</span>
        </h3>
        <p className="mt-1 text-sm text-ink-medium">
          {video ? "Buyers see it right after your cover photo." : "Show it working in 30 to 90 seconds. Buyers see it right after your cover photo."}
        </p>
      </div>

      {video && !uploading && (
        <video src={video.mediaUrl} controls playsInline preload="metadata" className="max-h-72 w-full rounded-ui bg-scrim" />
      )}

      {uploading && <VideoProgress progress={progress} />}

      {error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {error}
        </p>
      )}

      {!uploading && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={video ? "secondary" : "primary"} onClick={openRecorder} leadingIcon={<Video aria-hidden="true" />}>
            {video ? "Record again" : "Record a video"}
          </Button>
          {video && (
            <Button variant="ghost" onClick={removeVideo} loading={removing} leadingIcon={<Trash2 aria-hidden="true" />}>
              {removing ? "Removing" : "Remove video"}
            </Button>
          )}
        </div>
      )}

      {recorder}
    </section>
  );
}

/** The upload bar, with its one instruction. */
export function VideoProgress({ progress }: { progress: number }) {
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm" role="status">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Uploading your video. Keep this page open.
      </p>
      <div
        role="progressbar"
        aria-label="Video upload"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        className="h-1.5 overflow-hidden rounded-full bg-ink/10"
      >
        <div className="h-full rounded-full bg-ink transition-[width] motion-reduce:transition-none" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

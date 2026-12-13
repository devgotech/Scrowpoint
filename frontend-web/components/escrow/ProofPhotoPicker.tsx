"use client";

import { useEffect, useId, useRef } from "react";
import { Camera, Loader2, X } from "lucide-react";
import { uploadErrorText } from "@/lib/uploadErrors";
import { cn } from "@/lib/utils";
import { uploadPhoto } from "@/components/upload/uploadCore";
import { UploadAlert, uploadFocusRing, useAddButton, useUploadQueue } from "@/components/upload/useUpload";

/** Most photos one step takes (the API allows 6). */
export const MAX_PROOF_PHOTOS = 6;

export interface ProofPhoto {
  /** Private storage key, sent to the API. */
  key: string;
  /** Local preview of the photo as uploaded. */
  previewUrl: string;
}

export interface ProofPhotoPickerProps {
  /** Used as the upload's reference (e.g. the order ID). */
  referenceId: string;
  photos: ProofPhoto[];
  onChange: (photos: ProofPhoto[]) => void;
  /** Told when an upload starts and when all have finished. */
  onBusyChange?: (busy: boolean) => void;
  label: string;
  hint?: string;
  max?: number;
  /** Id of an error shown for this picker; linked to the Add button. */
  errorId?: string;
  /** Id for the Add button, so a form can move focus to it. */
  buttonId?: string;
}

/**
 * Takes or picks photos of a packed or returned device. Each photo is
 * resized and re-encoded in the browser (which drops its location and other
 * camera data) and uploaded to private storage that only the buyer, the
 * seller and the mediator can view. The add button and upload queue are
 * shared with the video field (components/upload).
 */
export function ProofPhotoPicker({
  referenceId,
  photos,
  onChange,
  onBusyChange,
  label,
  hint,
  max = MAX_PROOF_PHOTOS,
  errorId,
  buttonId,
}: ProofPhotoPickerProps) {
  const labelId = useId();
  const hintId = useId();
  const addTextId = useId();
  // The latest list, so uploads that finish one after another all land.
  const photosRef = useRef(photos);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  // Previews are object URLs; free them when the picker goes away.
  const previewsRef = useRef<string[]>([]);
  useEffect(() => {
    const previews = previewsRef.current;
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  // An upload can finish after the picker has gone; its preview would never be freed.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const queue = useUploadQueue({
    upload: (file, onProgress) => uploadPhoto(file, referenceId, "shipping_proof", onProgress),
    onUploaded: ({ prepared, result }) => {
      if (!mountedRef.current) return;
      const previewUrl = URL.createObjectURL(prepared);
      previewsRef.current.push(previewUrl);
      const next = [...photosRef.current, { key: result.s3Key, previewUrl }];
      photosRef.current = next;
      onChange(next);
    },
    onFailed: (file, err) => `${file.name}: ${uploadErrorText(err, "photo", "The photo couldn't be uploaded.")}`,
    onBusyChange,
  });
  const uploading = queue.items;

  const handleFiles = (picked: File[]) => {
    queue.setProblem(null);
    const room = max - photosRef.current.length - uploading.length;
    const files = picked.slice(0, Math.max(0, room));
    if (files.length < picked.length) {
      queue.setProblem(`You can add up to ${max} photos.`);
    }
    if (files.length > 0) void queue.add(files);
  };

  const full = photos.length + uploading.length >= max;
  const add = useAddButton({
    onFiles: handleFiles,
    onRefused: (refused) => queue.setProblem(`${refused[0].name} isn't a photo. Add photos or screenshots here.`),
    accept: "image/*",
    full,
    fullNote: "You've added the most photos you can here. Remove one to add another.",
    describedBy: [hint && hintId, queue.problem && queue.problemId, errorId],
  });

  const remove = (key: string) => {
    // Free the removed photo's preview.
    const gone = photosRef.current.find((photo) => photo.key === key);
    if (gone) {
      URL.revokeObjectURL(gone.previewUrl);
      // In place: the unmount clean-up holds this same array.
      const at = previewsRef.current.indexOf(gone.previewUrl);
      if (at >= 0) previewsRef.current.splice(at, 1);
    }
    const next = photosRef.current.filter((photo) => photo.key !== key);
    photosRef.current = next;
    onChange(next);
    // The remove button goes away with its photo; put focus back on the add button.
    add.focus();
  };

  return (
    <div className="space-y-2">
      <div>
        <p id={labelId} className="text-sm font-medium text-ink">
          {label}
        </p>
        {hint && (
          <p id={hintId} className="text-sm text-ink-medium mt-0.5">
            {hint}
          </p>
        )}
      </div>

      <input {...add.inputProps} />

      <div className="flex flex-wrap gap-2">
        {photos.map((photo, index) => (
          <div key={photo.key} className="relative h-20 w-20 overflow-hidden border border-ink-faint rounded-ui bg-paper">
            {/* Local object URL of the photo just taken. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.previewUrl} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
            {/* A 44px tap area around the small round button. */}
            <button
              type="button"
              onClick={() => remove(photo.key)}
              aria-label={`Remove photo ${index + 1}`}
              className="group absolute right-0 top-0 flex size-11 items-start justify-end p-1 focus-visible:outline-none"
            >
              <span className="flex size-5 items-center justify-center rounded-full bg-ink/80 text-surface ring-ink ring-offset-1 group-hover:bg-ink group-focus-visible:ring-2">
                <X className="size-3" aria-hidden="true" />
              </span>
            </button>
          </div>
        ))}
        {uploading.map((item) => (
          <div
            key={item.id}
            className="flex h-20 w-20 flex-col items-center justify-center gap-1 border border-dashed border-ink-faint rounded-ui bg-paper"
            aria-live="polite"
          >
            <Loader2 className="h-4 w-4 animate-spin text-ink-medium" aria-hidden="true" />
            <span className="text-xs text-ink-medium tabular-nums">{item.progress}%</span>
          </div>
        ))}
        <button
          {...add.buttonProps}
          id={buttonId}
          aria-labelledby={`${addTextId} ${labelId}`}
          className={cn(
            "flex h-20 w-20 flex-col items-center justify-center gap-1 border border-dashed rounded-ui text-ink-medium transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
            add.isDragOver
              ? "border-ink bg-paper"
              : "border-ink/40 bg-surface [&:not([aria-disabled])]:hover:border-ink [&:not([aria-disabled])]:hover:bg-paper",
            uploadFocusRing
          )}
        >
          <Camera className="h-5 w-5" aria-hidden="true" />
          <span id={addTextId} className="text-sm">
            Add
          </span>
        </button>
      </div>

      {add.notes}

      <UploadAlert id={queue.problemId} message={queue.problem} />
    </div>
  );
}

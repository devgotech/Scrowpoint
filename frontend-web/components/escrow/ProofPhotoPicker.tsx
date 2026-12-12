"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Camera, Loader2, X } from "lucide-react";
import { prepareListingPhoto } from "@/lib/listingPhotos";
import { uploadToPresignedUrl } from "@/lib/s3";
import { uploadErrorText } from "@/lib/uploadErrors";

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
  /** Id of an error shown for this picker; marks it invalid and links the message. */
  errorId?: string;
  /** Id for the Add button, so a form can move focus to it. */
  buttonId?: string;
}

/**
 * Takes or picks photos of a packed or returned device. Each photo is
 * resized and re-encoded in the browser (which drops its location and other
 * camera data) and uploaded to private storage that only the buyer, the
 * seller and the mediator can view.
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
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<{ id: string; name: string; progress: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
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

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const room = max - photosRef.current.length;
    const files = Array.from(fileList).slice(0, Math.max(0, room));
    if (files.length < fileList.length) {
      setError(`You can add up to ${max} photos.`);
    }
    if (files.length === 0) return;

    onBusyChange?.(true);
    // One at a time: on mobile data, parallel uploads only slow each other down.
    for (const file of files) {
      const uploadId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setUploading((current) => [...current, { id: uploadId, name: file.name, progress: 0 }]);
      try {
        const prepared = await prepareListingPhoto(file);
        const uploaded = await uploadToPresignedUrl(prepared, referenceId, {
          purpose: "shipping_proof",
          onProgress: (progress) =>
            setUploading((current) =>
              current.map((item) => (item.id === uploadId ? { ...item, progress } : item))
            ),
        });
        const previewUrl = URL.createObjectURL(prepared);
        previewsRef.current.push(previewUrl);
        const next = [...photosRef.current, { key: uploaded.s3Key, previewUrl }];
        photosRef.current = next;
        onChange(next);
      } catch (err) {
        setError(`${file.name}: ${uploadErrorText(err, "The photo couldn't be uploaded.")}`);
      } finally {
        setUploading((current) => current.filter((item) => item.id !== uploadId));
      }
    }
    onBusyChange?.(false);
  };

  const remove = (key: string) => {
    const next = photosRef.current.filter((photo) => photo.key !== key);
    photosRef.current = next;
    onChange(next);
  };

  const full = photos.length + uploading.length >= max;

  return (
    <div className="space-y-2">
      <div>
        <label
          htmlFor={inputId}
          className="text-sm font-medium text-ink"
        >
          {label}
        </label>
        {hint && <p className="text-sm text-ink/65 mt-0.5">{hint}</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        {photos.map((photo, index) => (
          <div key={photo.key} className="relative h-20 w-20 overflow-hidden border border-ink-faint rounded-ui bg-paper">
            {/* Local object URL of the photo just taken. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.previewUrl} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => remove(photo.key)}
              aria-label={`Remove photo ${index + 1}`}
              className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-ink/80 text-white hover:bg-ink"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {uploading.map((item) => (
          <div
            key={item.id}
            className="flex h-20 w-20 flex-col items-center justify-center gap-1 border border-dashed border-ink-faint rounded-ui bg-paper"
          >
            <Loader2 className="h-4 w-4 animate-spin text-ink/60" />
            <span className="font-mono text-caption text-ink/60">{item.progress}%</span>
          </div>
        ))}
        {!full && (
          <button
            id={buttonId}
            type="button"
            onClick={() => inputRef.current?.click()}
            aria-describedby={errorId}
            className="flex h-20 w-20 flex-col items-center justify-center gap-1 border border-dashed border-ink/40 rounded-ui bg-surface hover:border-ink hover:bg-paper text-ink/70 transition-colors"
          >
            <Camera className="h-5 w-5" />
            <span className="text-sm">Add</span>
          </button>
        )}
      </div>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/*"
        multiple
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        className="sr-only"
        onChange={(event) => {
          void handleFiles(event.target.files);
          event.target.value = "";
        }}
      />

      {error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {error}
        </p>
      )}
    </div>
  );
}

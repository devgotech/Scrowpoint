"use client";

import React, { useId, useRef } from "react";
import { Activity, AlertCircle, Hash, Info, Lock, Plus, RotateCcw, Sun, Tag, Trash2, Usb } from "lucide-react";
import { Button } from "@/components/ui/button";
import ListingVideoField from "@/components/listing/ListingVideoField";
import { uploadFocusRing, useAddButton } from "@/components/upload/useUpload";
import { listingsApi } from "@/lib/api";
import { videoCodeFor } from "@/lib/listingVideo";
import { cn } from "@/lib/utils";
import { CATEGORY_ICONS } from "./DetailsStep";
import { MAX_PHOTOS, SLOT_COUNT, type PhotoSlotKind, type PostGadgetForm } from "./usePostGadget";

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";

const SLOT_ICONS: Record<Exclude<PhotoSlotKind, "front">, React.ComponentType<{ className?: string }>> = {
  back: RotateCcw,
  screen: Sun,
  number: Hash,
  about: Info,
  sticker: Tag,
  ports: Usb,
  strap: Activity,
};

const focusRing = uploadFocusRing;

/** The line under a slot that says who sees it (the private IMEI photo). */
function SlotHint({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p className="mt-1.5 flex items-start gap-1 text-xs leading-snug text-ink-medium">
      <Lock className="mt-px size-3 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

/**
 * Step 3: a checklist of five photos (front, back, screen on, the number and
 * the ports, adapted per category), then extra photos and the optional
 * inspection video. The front photo is the cover. The IMEI screen photo is
 * private: it is stored apart and never shown on the listing.
 */
export function PhotosStep({ form }: { form: PostGadgetForm }) {
  const {
    cat,
    category,
    slots,
    slotPhotos,
    extraPhotos,
    orderedPhotos,
    filledSlots,
    photoUploads,
    photoError,
    photoFailures,
    roomLeft,
    handleExtraFiles,
    handleSlotFile,
    retryPhoto,
    dismissFailure,
    handleRemovePhoto,
    setPhotoError,
    draftLoaded,
    draftId,
    video,
    setVideo,
  } = form;

  const slotInputRef = useRef<HTMLInputElement>(null);
  // Each empty slot's add button, so focus can land there after its photo is removed.
  const slotAddRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const photoErrorId = useId();
  // The extra-photos tile is the shared add button (components/upload); the
  // guided slots, cover and replace logic stay here and in usePostGadget.
  const addExtra = useAddButton({
    onFiles: (files) => void handleExtraFiles(files),
    onRefused: (refused) => setPhotoError(`${refused[0].name} isn't a photo. Use a JPEG, PNG, WebP or HEIC photo.`),
    accept: ACCEPT,
    full: roomLeft <= 0,
    fullNote: `A listing can have up to ${MAX_PHOTOS} photos. Remove one to add another.`,
    disabledReason: draftLoaded ? undefined : "Getting your listing ready…",
    describedBy: [photoError && photoErrorId],
  });
  const pendingSlot = useRef<number | null>(null);

  /** Removes a slot's photo; once it's gone, focus moves to that slot's add button. */
  const removeSlotPhoto = async (slot: number, photoId: string) => {
    if (await handleRemovePhoto(photoId)) {
      requestAnimationFrame(() => slotAddRefs.current[slot]?.focus());
    }
  };

  const pickForSlot = (slot: number) => {
    pendingSlot.current = slot;
    slotInputRef.current?.click();
  };

  const coverId = orderedPhotos[0]?.id;
  // Front is the cover once it's added; until then the first photo there is.
  const coverSlot = slotPhotos.findIndex((p) => p?.id === coverId);
  const coverNote =
    !coverId || coverSlot === 0
      ? "Front is the cover photo"
      : `${coverSlot > 0 ? slots[coverSlot].label : "Your first extra photo"} is the cover until you add Front`;
  const extraUploads = photoUploads.filter((upload) => upload.slot === undefined);
  const FrontIcon = CATEGORY_ICONS[category];

  return (
    <>
      <section aria-labelledby="sell-photos-heading" className="space-y-4">
        <div>
          <h3 id="sell-photos-heading" className="text-base font-semibold">
            The {SLOT_COUNT} photos buyers look for
          </h3>
          <p className="mt-1 text-sm text-ink-medium">
            <span className="font-medium text-ink">
              {filledSlots} of {SLOT_COUNT} done
            </span>{" "}
            · {coverNote}
          </p>
        </div>

        <input
          ref={slotInputRef}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label="Choose a photo"
          tabIndex={-1}
          onChange={(event) => {
            const slot = pendingSlot.current;
            const file = event.target.files?.[0];
            event.target.value = "";
            pendingSlot.current = null;
            if (slot !== null) void handleSlotFile(slot, file);
          }}
        />

        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {slots.map((slot, idx) => {
            const photo = slotPhotos[idx];
            const upload = photoUploads.find((item) => item.slot === idx);
            const Icon = slot.kind === "front" ? FrontIcon : SLOT_ICONS[slot.kind];
            const isCover = photo ? photo.id === coverId : false;
            const targetId = idx === 0 ? "sell-photos" : undefined;

            if (upload) {
              return (
                <li key={slot.kind + idx}>
                  <div
                    className="flex aspect-4/3 flex-col items-center justify-center rounded-card border border-ink/15 bg-paper p-3 text-center"
                    aria-live="polite"
                  >
                    <div
                      className="mb-2 size-5 animate-spin rounded-full border-2 border-ink border-t-transparent motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-medium">{slot.label}</span>
                    <span className="text-xs text-ink-medium">
                      {upload.progress > 0 ? `Uploading ${upload.progress}%` : "Preparing"}
                    </span>
                  </div>
                </li>
              );
            }

            if (photo) {
              return (
                <li key={slot.kind + idx}>
                  <div className="overflow-hidden rounded-card border border-ink/15 bg-surface">
                    <div className="relative aspect-4/3 bg-paper">
                      {photo.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={photo.url}
                          alt={`${slot.label} photo`}
                          className="h-full w-full object-cover"
                          // A private photo's link expires after a few minutes.
                          onError={(event) => {
                            event.currentTarget.style.visibility = "hidden";
                          }}
                        />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-sm text-ink-medium">
                          Photo added
                        </span>
                      )}
                      <span className="absolute left-2 top-2 rounded-full bg-ink/85 px-2 py-0.5 text-xs font-medium text-surface">
                        {slot.label}
                        {isCover ? " · Cover" : ""}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-ink/10 border-t border-ink/10">
                      <button
                        type="button"
                        id={targetId}
                        onClick={() => pickForSlot(idx)}
                        disabled={!draftLoaded}
                        aria-label={`Replace ${slot.label} photo`}
                        className="min-h-11 text-sm font-medium hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink disabled:opacity-45"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeSlotPhoto(idx, photo.id)}
                        aria-label={`Remove ${slot.label} photo`}
                        className="min-h-11 text-sm font-medium text-state-error-strong hover:bg-state-error-strong/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  <SlotHint text={slot.hint} />
                </li>
              );
            }

            return (
              <li key={slot.kind + idx}>
                <button
                  ref={(node) => {
                    slotAddRefs.current[idx] = node;
                  }}
                  type="button"
                  id={targetId}
                  onClick={() => pickForSlot(idx)}
                  disabled={!draftLoaded}
                  className={cn(
                    "flex aspect-4/3 min-h-28 w-full flex-col items-center justify-center gap-1.5 rounded-card border-2 border-dashed border-ink/30 bg-paper p-3 text-center transition-colors hover:border-ink motion-reduce:transition-none disabled:opacity-45",
                    focusRing,
                  )}
                >
                  <span
                    className="flex size-9 items-center justify-center rounded-full border border-ink/15 bg-surface text-ink-medium"
                    aria-hidden="true"
                  >
                    <Icon className="size-4.5" />
                  </span>
                  <span className="text-sm font-medium leading-tight">{slot.label}</span>
                  <span className="text-xs text-ink-medium">{idx === 0 ? "Add photo · cover" : "Add photo"}</span>
                </button>
                <SlotHint text={slot.hint} />
              </li>
            );
          })}
        </ul>

        {filledSlots < SLOT_COUNT && (
          <p className="flex items-start gap-1.5 rounded-ui bg-paper px-3 py-2.5 text-sm text-ink-medium">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>Buyers trust listings with all {SLOT_COUNT} photos.</span>
          </p>
        )}
      </section>

      <section aria-labelledby="sell-extra-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="sell-extra-heading" className="text-base font-semibold">
            Extra photos <span className="font-normal text-ink-medium">(optional)</span>
          </h3>
          <p className="text-sm text-ink-medium">Up to {MAX_PHOTOS} photos in all</p>
        </div>

        <input {...addExtra.inputProps} />

        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {extraPhotos.map((photo, idx) => (
            <li key={photo.id} className="relative aspect-4/3 overflow-hidden rounded-card border border-ink/15 bg-paper">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt={`Extra photo ${idx + 1}`} className="h-full w-full object-cover" />
              {photo.id === coverId && (
                <span className="absolute bottom-2 left-2 rounded-full bg-ink/85 px-2 py-0.5 text-xs font-medium text-surface">
                  Cover
                </span>
              )}
              <button
                type="button"
                onClick={async () => {
                  // The remove button goes away with its photo: once it's gone, focus the add tile.
                  if (await handleRemovePhoto(photo.id)) requestAnimationFrame(() => addExtra.focus());
                }}
                className="group absolute right-0 top-0 flex size-11 items-center justify-center rounded-full focus-visible:outline-none"
                aria-label={`Remove extra photo ${idx + 1}`}
              >
                <span className="flex size-8 items-center justify-center rounded-full bg-ink/85 text-surface ring-ink ring-offset-2 group-focus-visible:ring-2">
                  <Trash2 className="size-4" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}

          {extraUploads.map((upload) => (
            <li
              key={upload.id}
              className="flex aspect-4/3 flex-col items-center justify-center rounded-card border border-ink/15 bg-paper p-3 text-center"
              aria-live="polite"
            >
              <div
                className="mb-2 size-5 animate-spin rounded-full border-2 border-ink border-t-transparent motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span className="max-w-full truncate text-xs text-ink-medium">
                {upload.progress > 0 ? `Uploading ${upload.progress}%` : "Preparing"}
              </span>
            </li>
          ))}

          <li>
            {/* Stays focusable when the listing is full (aria-disabled), with a note saying why. */}
            <button
              {...addExtra.buttonProps}
              className={cn(
                "flex aspect-4/3 min-h-24 w-full flex-col items-center justify-center gap-1 rounded-card border border-dashed bg-paper p-3 text-center transition-colors motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-45",
                addExtra.isDragOver ? "border-ink" : "border-ink/35 [&:not([aria-disabled])]:hover:border-ink",
                focusRing,
              )}
            >
              <Plus className="size-5 text-ink-medium" aria-hidden="true" />
              <span className="text-sm font-medium">Add extra photos</span>
              <span className="text-xs text-ink-medium">the box, marks, accessories</span>
            </button>
          </li>
        </ul>

        {addExtra.notes}

        {photoError && (
          <p id={photoErrorId} role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{photoError}</span>
          </p>
        )}

        {photoFailures.length > 0 && (
          <ul role="alert" className="space-y-2">
            {photoFailures.map((failure) => (
              <li
                key={failure.id}
                className="flex flex-col gap-2 rounded-ui border border-state-error-strong/30 bg-state-error-strong/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="flex min-w-0 items-start gap-1.5 text-state-error-strong">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {failure.slot !== undefined ? `${slots[failure.slot]?.label ?? "Photo"}: ` : ""}
                      {failure.file.name}
                    </span>
                    <span className="block">{failure.message}</span>
                  </span>
                </span>
                <span className="flex shrink-0 gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => retryPhoto(failure.id)}
                    disabled={roomLeft <= 0 && !failure.replacing}
                    aria-label={`Try again: ${failure.file.name}`}
                  >
                    Try again
                  </Button>
                  <Button variant="ghost" onClick={() => dismissFailure(failure.id)} aria-label={`Dismiss: ${failure.file.name}`}>
                    Dismiss
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}

        <p className="text-sm leading-relaxed text-ink-medium">
          Photograph the {cat.noun} you are selling, not stock images. Photos are resized before upload, and their
          hidden location data is removed.
          {slots.some((slot) => slot.private) &&
            " Listing photos are public, so keep the IMEI or serial number out of them: only the private IMEI or serial photo should show it."}
        </p>
      </section>

      {draftId && (
        <ListingVideoField
          video={video}
          code={videoCodeFor(draftId)}
          attach={(url, seconds) => listingsApi.setDraftVideo(url, seconds)}
          remove={() => (video ? listingsApi.removeDraftMedia(video.id) : Promise.resolve({ ok: true, data: null }))}
          onChange={setVideo}
        />
      )}
    </>
  );
}

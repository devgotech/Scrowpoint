"use client";

import React, { useId, useRef, useState } from "react";
import { AlertCircle, Camera, Check, ImageIcon, Loader2, Lock, Maximize2, Play, Plus, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { VideoProgress, useListingVideo } from "@/components/listing/ListingVideoField";
import { uploadFocusRing, useAddButton } from "@/components/upload/useUpload";
import { listingsApi } from "@/lib/api";
import { formatVideoTime, videoCodeFor } from "@/lib/listingVideo";
import { cn } from "@/lib/utils";
import { ShotFigure, shotCopy } from "./photoShots";
import { MAX_PHOTOS, PRIVATE_PHOTO_HINT, SHOT_ORDER, SLOT_COUNT, type PostGadgetForm } from "./usePostGadget";

const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";
const tile = "relative flex aspect-square w-full flex-col items-center justify-center overflow-hidden rounded-card text-center";

/**
 * Step 3, one photo at a time: front, back, screen and ports, then the
 * private IMEI or serial photo checked against the number typed, then a
 * review of everything with the video beside the cover. The page's Back and
 * Next buttons move between them (StepActions in the page).
 */
export function PhotosStep({ form }: { form: PostGadgetForm }) {
  if (!form.draftLoaded) {
    return (
      <p role="status" className="flex min-h-72 items-center justify-center gap-2 text-sm text-ink-medium">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Getting your listing ready
      </p>
    );
  }
  return (
    <div id="sell-photos-top" className="scroll-mt-24">
      {form.photoView === "review" ? <Review form={form} /> : <Shot key={form.photoView} form={form} slot={form.photoView} />}
    </div>
  );
}

/* --------------------------------- one photo --------------------------------- */

function Shot({ form, slot }: { form: PostGadgetForm; slot: number }) {
  const { category, condition, slots, slotPhotos, privateSlot, localPreviews, photoUploads, slotFilled, handleSlotFile } = form;
  const { title, tip } = shotCopy(category, slots[slot].kind, condition === "salvage");
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const isPrivate = slot === privateSlot;
  const photo = slotPhotos[slot];
  const upload = photoUploads.find((item) => item.slot === slot);
  const failed = form.photoFailures.some((item) => item.slot === slot);
  const [large, setLarge] = useState(false);
  const showing = Boolean(photo || upload || (failed && localPreviews[slot]));

  const onChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    void handleSlotFile(slot, file);
  };

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <p className="text-sm text-ink-medium">
          Photo {SHOT_ORDER.indexOf(slot) + 1} of {SLOT_COUNT}
        </p>
        <div className="flex gap-1.5" aria-hidden="true">
          {SHOT_ORDER.map((item) => (
            <span
              key={item}
              className={cn(
                "h-1 flex-1 rounded-full",
                item === slot ? "bg-ink" : slotFilled(item) ? "bg-trust-strong" : "bg-ink/15",
              )}
            />
          ))}
        </div>
      </div>

      <div>
        <h3 id="sell-photos" tabIndex={-1} className="font-primary text-xl font-semibold tracking-[-0.02em] focus:outline-none">
          {title}
        </h3>
        <p className="mt-1 text-base text-ink-medium">{showing && isPrivate ? "Do the two numbers match?" : tip}</p>
        {isPrivate && !showing && (
          <p className="mt-2 flex items-start gap-1.5 text-sm text-ink-medium">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {PRIVATE_PHOTO_HINT}
          </p>
        )}
      </div>

      <div className="relative flex aspect-square max-h-[42vh] w-full items-center justify-center overflow-hidden rounded-card bg-paper">
        {showing ? (
          <SlotImage form={form} slot={slot} alt={`Your photo: ${title}`} className="size-full object-contain" />
        ) : (
          <ShotFigure category={category} kind={slots[slot].kind} className="h-[78%] text-ink/55" />
        )}
        {showing && isPrivate && (
          <button
            type="button"
            onClick={() => setLarge(true)}
            aria-label="See your photo larger"
            className={cn("absolute bottom-3 end-3 flex size-11 items-center justify-center rounded-full bg-scrim/80 text-white", uploadFocusRing)}
          >
            <Maximize2 className="size-4" aria-hidden="true" />
          </button>
        )}
        {upload && (
          <span
            role="status"
            className="absolute bottom-3 start-3 inline-flex items-center gap-1.5 rounded-full bg-scrim/80 px-3 py-1 text-sm text-white"
          >
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            Saving
          </span>
        )}
      </div>

      <input
        ref={cameraRef}
        type="file"
        accept={ACCEPT}
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onChange}
      />
      <input ref={galleryRef} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label={`Choose: ${title}`} onChange={onChange} />

      <Failures form={form} slot={slot} />

      <Dialog open={large} onOpenChange={setLarge}>
        <DialogContent className="sm:max-w-2xl">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>You typed {form.imei.trim() || "no number yet"}</DialogDescription>
          <SlotImage form={form} slot={slot} alt={`Your photo: ${title}`} className="max-h-[70dvh] w-full object-contain" />
        </DialogContent>
      </Dialog>

      {isPrivate && showing && <NumberCheck form={form} />}

      {showing ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => galleryRef.current?.click()} className="max-sm:flex-1">
            Try another photo
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          {/* A camera button only where there is a camera to hold: phones and tablets. */}
          <Button
            size="lg"
            onClick={() => cameraRef.current?.click()}
            leadingIcon={<Camera aria-hidden="true" />}
            className="hidden pointer-coarse:inline-flex"
          >
            Take photo
          </Button>
          <Button
            size="lg"
            variant="secondary"
            onClick={() => galleryRef.current?.click()}
            leadingIcon={<ImageIcon aria-hidden="true" />}
            className="hidden pointer-coarse:inline-flex"
          >
            Choose from gallery
          </Button>
          <Button
            size="lg"
            onClick={() => galleryRef.current?.click()}
            leadingIcon={<ImageIcon aria-hidden="true" />}
            className="pointer-coarse:hidden"
          >
            Choose a photo
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The photo in a slot: the picked file straight away, then the stored one.
 * The private photo's link stops working after a few minutes, so a failed one
 * is asked for again, and the seller is never left with a blank box.
 */
function SlotImage({ form, slot, alt, className }: { form: PostGadgetForm; slot: number; alt: string; className?: string }) {
  const { localPreviews, slotPhotos, privateSlot, forgetLocal, refreshImeiPhoto } = form;
  const local = localPreviews[slot];
  const stored = slotPhotos[slot]?.url;
  const src = local ?? stored;
  const [state, setState] = useState<"ok" | "asking" | "failed">("ok");
  const asked = useRef(false);

  const askAgain = async () => {
    setState("asking");
    asked.current = true;
    setState((await refreshImeiPhoto()) ? "ok" : "failed");
  };

  const onError = () => {
    // A format this browser can't draw (some HEIC photos): use the stored copy.
    if (local) forgetLocal(slot);
    else if (slot === privateSlot && !asked.current) void askAgain();
    else setState("failed");
  };

  if (state === "asking") {
    return <Loader2 role="status" aria-label="Loading your photo" className="size-5 animate-spin text-ink-medium motion-reduce:animate-none" />;
  }
  if (state === "failed" || !src) {
    return (
      <span className="flex flex-col items-center gap-2 p-3 text-sm text-ink-medium">
        Your photo is saved.
        {slotPhotos[slot] && (
          <Button
            variant="secondary"
            onClick={() => {
              if (slot === privateSlot) void askAgain();
              else setState("ok");
            }}
          >
            Show it
          </Button>
        )}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} className={className} referrerPolicy="no-referrer" onLoad={() => (asked.current = false)} onError={onError} />
  );
}

/** The number typed in Details, beside the private photo, with a way to fix it here. */
function NumberCheck({ form }: { form: PostGadgetForm }) {
  const { cat, imei, numberDraft, setNumberDraft, numberDraftError, setNumberDraftError, saveNumber } = form;

  if (numberDraft !== null) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          saveNumber();
        }}
        className="space-y-1.5"
      >
        <label htmlFor="sell-number-fix" className="text-sm font-medium">
          {cat.numberLabel}
        </label>
        <Input
          id="sell-number-fix"
          value={numberDraft}
          onChange={(event) => {
            setNumberDraft(event.target.value);
            setNumberDraftError(null);
          }}
          inputMode={cat.needsImei ? "numeric" : "text"}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          error={Boolean(numberDraftError)}
          aria-describedby={numberDraftError ? "sell-number-fix-error" : undefined}
          className="font-mono text-lg"
        />
        {numberDraftError && (
          <p id="sell-number-fix-error" role="alert" className="text-sm text-state-error-strong">
            {numberDraftError}
          </p>
        )}
      </form>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card border border-ink/15 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm text-ink-medium">You typed</p>
        <p className="break-all font-mono text-lg font-semibold tabular-nums">{imei.trim() || "No number yet"}</p>
      </div>
      <Button
        variant="link"
        className="min-h-11"
        onClick={() => {
          setNumberDraft(imei);
          requestAnimationFrame(() => document.getElementById("sell-number-fix")?.focus());
        }}
      >
        Fix the number
      </Button>
    </div>
  );
}

/** Photos that didn't upload, each with a way to try again. */
function Failures({ form, slot }: { form: PostGadgetForm; slot?: number }) {
  const { photoFailures, photoError, slots, retryPhoto, dismissFailure, roomLeft } = form;
  const failures = slot === undefined ? photoFailures : photoFailures.filter((item) => item.slot === slot);
  if (!photoError && failures.length === 0) return null;
  return (
    <div role="alert" className="space-y-2">
      {photoError && (
        <p className="flex items-start gap-1.5 text-sm text-state-error-strong">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {photoError}
        </p>
      )}
      {failures.map((failure) => {
        const name = failure.slot !== undefined ? slots[failure.slot].label : failure.file.name;
        return (
          <div
            key={failure.id}
            className="flex flex-col gap-2 rounded-ui border border-state-error-strong/30 bg-state-error-strong/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="flex min-w-0 items-start gap-1.5 text-state-error-strong">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                {slot === undefined && <span className="block truncate font-medium">{name}</span>}
                {failure.message}
              </span>
            </p>
            <span className="flex shrink-0 gap-2">
              <Button
                variant="secondary"
                onClick={() => retryPhoto(failure.id)}
                disabled={roomLeft <= 0 && !failure.replacing && !(failure.slot !== undefined && slots[failure.slot].private)}
                aria-label={`Try again: ${name}`}
              >
                Try again
              </Button>
              {slot === undefined && (
                <Button variant="ghost" onClick={() => dismissFailure(failure.id)} aria-label={`Dismiss: ${name}`}>
                  Dismiss
                </Button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------- the review --------------------------------- */

function Review({ form }: { form: PostGadgetForm }) {
  const {
    slots,
    slotPhotos,
    orderedPhotos,
    photoUploads,
    privateSlot,
    missingSlots,
    numberMatched,
    roomLeft,
    handleExtraFiles,
    setPhotoError,
    openPhotoView,
    video,
    setVideo,
    draftId,
  } = form;
  const [openId, setOpenId] = useState<string | null>(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const errorId = useId();
  const clip = useListingVideo({
    video,
    code: draftId ? videoCodeFor(draftId) : "",
    attach: (url, seconds) => listingsApi.setDraftVideo(url, seconds),
    remove: () => (video ? listingsApi.removeDraftMedia(video.id) : Promise.resolve({ ok: true, data: null })),
    onChange: setVideo,
  });
  const addMore = useAddButton({
    onFiles: (files) => void handleExtraFiles(files),
    onRefused: (refused) => setPhotoError(`${refused[0].name} isn't a photo. Use a JPEG, PNG, WebP or HEIC photo.`),
    accept: ACCEPT,
    full: roomLeft <= 0,
    fullNote: `That's all ${MAX_PHOTOS} photos. Remove one to add another.`,
  });

  const publicMissing = missingSlots.filter((slot) => slot !== privateSlot);
  const publicUploads = photoUploads.filter((upload) => upload.slot !== privateSlot);
  const labelOf = (photoId: string) => slots.find((_, idx) => slotPhotos[idx]?.id === photoId)?.label;
  const open = orderedPhotos.find((photo) => photo.id === openId) ?? null;
  const done = SLOT_COUNT - missingSlots.length;
  const imeiPhoto = slotPhotos[privateSlot];
  const imeiUploading = form.slotUploading(privateSlot);

  const videoTile = (
    <li key="video">
      {clip.progress !== null ? (
        <div className={cn(tile, "bg-paper p-3")}>
          <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span className="mt-2 text-sm">Saving video</span>
        </div>
      ) : video ? (
        <button type="button" onClick={() => setVideoOpen(true)} className={cn(tile, "bg-scrim text-white", uploadFocusRing)}>
          <video src={video.mediaUrl} preload="metadata" muted playsInline className="absolute inset-0 size-full object-cover" aria-hidden="true" tabIndex={-1} />
          <span className="relative flex size-11 items-center justify-center rounded-full bg-scrim/70">
            <Play className="size-5 fill-current" aria-hidden="true" />
          </span>
          <Tag>Video{video.durationSec ? ` ${formatVideoTime(video.durationSec)}` : ""}</Tag>
        </button>
      ) : (
        <button
          type="button"
          onClick={clip.openRecorder}
          disabled={!draftId}
          className={cn(tile, "gap-1 border-2 border-ink bg-surface p-3 hover:bg-paper", uploadFocusRing)}
        >
          <Video className="size-6" aria-hidden="true" />
          <span className="mt-1 text-sm font-semibold sm:text-base">Add a video</span>
          <span className="text-sm text-ink-medium">Show it working</span>
        </button>
      )}
    </li>
  );

  return (
    <div className="space-y-6">
      <div>
        <h3 id="sell-photos" tabIndex={-1} className="font-primary text-xl font-semibold tracking-[-0.02em] focus:outline-none">
          {missingSlots.length === 0 ? "All five photos are in" : `${done} of ${SLOT_COUNT} photos added`}
        </h3>
        <p className="mt-1 text-base text-ink-medium">
          {missingSlots.length === 0
            ? "Tap a photo to change it."
            : "Add the rest now, or before you publish."}
        </p>
      </div>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {orderedPhotos.slice(0, 1).map((photo) => (
          <PhotoTile key={photo.id} url={photo.url} label="Cover" onOpen={() => setOpenId(photo.id)} />
        ))}
        {orderedPhotos.length === 0 && publicUploads.length === 0 && <MissingTile slot={0} form={form} />}
        {orderedPhotos.length > 0 && videoTile}
        {orderedPhotos.slice(1).map((photo) => (
          <PhotoTile key={photo.id} url={photo.url} label={labelOf(photo.id)} onOpen={() => setOpenId(photo.id)} />
        ))}
        {publicUploads.map((upload) => (
          <li key={upload.id} className={cn(tile, "bg-paper p-3")}>
            <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <span className="mt-2 text-sm">{upload.slot !== undefined ? slots[upload.slot].label : "Saving photo"}</span>
          </li>
        ))}
        {publicMissing
          .filter((slot) => !(slot === 0 && orderedPhotos.length === 0 && publicUploads.length === 0))
          .map((slot) => (
            <MissingTile key={slot} slot={slot} form={form} />
          ))}
        {orderedPhotos.length > 0 && (
          <li>
            <button
              {...addMore.buttonProps}
              className={cn(
                tile,
                "gap-1 border border-dashed border-ink/45 p-3 text-ink-medium hover:border-ink hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-45",
                addMore.isDragOver && "border-ink",
                uploadFocusRing,
              )}
            >
              <Plus className="size-5" aria-hidden="true" />
              <span className="text-sm font-medium">More photos</span>
            </button>
          </li>
        )}
      </ul>
      <input {...addMore.inputProps} />
      {addMore.notes}

      {clip.progress !== null && <VideoProgress progress={clip.progress} />}
      {clip.error && (
        <p role="alert" className="text-sm text-state-error-strong">
          {clip.error}
        </p>
      )}
      <div id={errorId}>
        <Failures form={form} />
      </div>

      {/* The private photo, apart from what buyers see. */}
      <button
        type="button"
        onClick={() => openPhotoView(privateSlot, true)}
        className={cn("flex min-h-18 w-full items-center gap-4 rounded-card border border-ink/15 p-3 text-start hover:border-ink/45", uploadFocusRing)}
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-ui bg-paper">
          <Lock className="size-5 text-ink-medium" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{slots[privateSlot].label}</span>
          <span className="block text-sm text-ink-medium">
            {imeiUploading
              ? "Saving"
              : !imeiPhoto
              ? "Still to add"
              : numberMatched
              ? "Added, and the number matches"
              : "Added. Check it matches the number you typed"}
          </span>
        </span>
        {imeiPhoto && numberMatched && <Check className="size-5 shrink-0 text-trust-strong" aria-hidden="true" />}
        <span className="shrink-0 text-sm font-semibold underline underline-offset-4">{imeiPhoto ? "Look" : "Add"}</span>
      </button>

      <PhotoDialog form={form} photo={open} label={open ? labelOf(open.id) ?? "Extra photo" : ""} onClose={() => setOpenId(null)} />

      <Dialog open={videoOpen && Boolean(video)} onOpenChange={setVideoOpen}>
        <DialogContent>
          <DialogTitle>Your video</DialogTitle>
          <DialogDescription className="sr-only">Watch it, record it again or remove it.</DialogDescription>
          {video && <video src={video.mediaUrl} controls playsInline className="max-h-[50vh] w-full rounded-ui bg-scrim" />}
          {clip.error && (
            <p role="alert" className="text-sm text-state-error-strong">
              {clip.error}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => {
                setVideoOpen(false);
                clip.openRecorder();
              }}
            >
              Record again
            </Button>
            <Button variant="ghost" className="flex-1" loading={clip.removing} onClick={() => void clip.removeVideo()}>
              Remove
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {clip.recorder}
    </div>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="absolute bottom-2 start-2 rounded-full bg-scrim/80 px-2.5 py-1 text-xs font-medium text-white">{children}</span>;
}

function PhotoTile({ url, label, onOpen }: { url: string; label?: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} aria-label={`Change ${label ?? "extra"} photo`} className={cn(tile, "bg-paper", uploadFocusRing)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" className="size-full object-cover" />
        {label && <Tag>{label}</Tag>}
      </button>
    </li>
  );
}

function MissingTile({ slot, form }: { slot: number; form: PostGadgetForm }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => form.openPhotoView(slot, true)}
        className={cn(tile, "gap-1 border-2 border-dashed border-ink/45 bg-paper p-3 hover:border-ink", uploadFocusRing)}
      >
        <ShotFigure category={form.category} kind={form.slots[slot].kind} className="size-12 text-ink/55" />
        <span className="text-sm font-semibold">Add {form.slots[slot].short}</span>
      </button>
    </li>
  );
}

/** One photo, large: replace it, make it the cover or remove it. */
function PhotoDialog({
  form,
  photo,
  label,
  onClose,
}: {
  form: PostGadgetForm;
  photo: { id: string; url: string } | null;
  label: string;
  onClose: () => void;
}) {
  const { orderedPhotos, slotPhotos, handleSlotFile, replaceExtra, handleRemovePhoto, setCoverChoice, photoError } = form;
  const inputRef = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState(false);
  const isCover = photo !== null && orderedPhotos[0]?.id === photo.id;

  return (
    <Dialog open={photo !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogTitle>{isCover && label !== "Front" ? `${label}, your cover` : label}</DialogTitle>
        <DialogDescription className="sr-only">Replace this photo, make it the cover or remove it.</DialogDescription>
        {photo && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt={`${label} photo`} className="max-h-[50vh] w-full rounded-ui bg-paper object-contain" />
            {photoError && (
              <p role="alert" className="text-sm text-state-error-strong">
                {photoError}
              </p>
            )}
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-label="Choose another photo"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                const slot = slotPhotos.findIndex((item) => item?.id === photo.id);
                if (slot >= 0) void handleSlotFile(slot, file);
                else void replaceExtra(photo.id, file);
                onClose();
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => inputRef.current?.click()} className={isCover ? "" : "col-span-2"}>
                Replace
              </Button>
              {!isCover && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCoverChoice(photo.id);
                    onClose();
                  }}
                >
                  Make cover
                </Button>
              )}
              <Button
                variant="ghost"
                loading={removing}
                className="text-state-error-strong"
                onClick={async () => {
                  setRemoving(true);
                  const gone = await handleRemovePhoto(photo.id);
                  setRemoving(false);
                  if (gone) onClose();
                }}
              >
                Remove
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useState, type KeyboardEvent } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ChevronLeft, ChevronRight, ExternalLink, FileWarning, ImageOff, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** One photo or video the viewer can show. Links are short-lived and private. */
export interface LightboxItem {
  id: string;
  kind: "photo" | "video";
  /** Empty when the file can't be opened. */
  url: string;
  poster?: string;
  /** The file as uploaded, when url is a smaller copy. */
  originalUrl?: string;
  /** Who sent it and what it is: "Buyer's video 1". */
  title: string;
  /** When it was sent, already formatted. */
  when?: string;
  /** What the sender wrote about it. */
  note?: string;
  /** Set when the file can't be opened; says why. */
  unavailableReason?: string;
}

// The viewer sits on the scrim (black behind videos) in both themes, so its controls stay white.
const roundButton =
  "flex size-11 shrink-0 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-35 motion-reduce:transition-none";

/**
 * The full-screen viewer: one photo or video at a time, with who sent it and
 * when. Previous and Next buttons, the left and right arrow keys, and Escape
 * to close. Videos play here with the browser's own controls.
 */
export function EvidenceLightbox({
  items,
  index,
  onIndexChange,
  onClose,
}: {
  items: LightboxItem[];
  /** The item shown; null when closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const open = index !== null && index >= 0 && index < items.length;
  const at = open ? (index as number) : 0;
  const item = items[at];
  const many = items.length > 1;
  const go = (step: number) => onIndexChange((at + step + items.length) % items.length);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!many) return;
    // The arrow keys seek inside a focused video; leave those alone.
    if ((event.target as HTMLElement).tagName === "VIDEO") return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      go(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
    }
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-scrim/90 duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <DialogPrimitive.Popup
          onKeyDown={onKeyDown}
          className="fixed inset-0 z-50 flex flex-col p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] font-secondary text-white outline-none duration-200 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 sm:p-6"
        >
          {item && (
            <>
              <div className="mx-auto flex w-full max-w-5xl items-start justify-between gap-3 pb-3">
                <div className="min-w-0">
                  <DialogPrimitive.Title className="font-primary text-lg font-semibold leading-snug">{item.title}</DialogPrimitive.Title>
                  <p className="text-sm text-white/80" aria-live="polite">
                    {many ? `${at + 1} of ${items.length}` : ""}
                    {many && item.when ? " · " : ""}
                    {item.when ? `Sent ${item.when}` : ""}
                  </p>
                </div>
                <DialogPrimitive.Close aria-label="Close the viewer" className={roundButton}>
                  <X className="size-5" aria-hidden="true" />
                </DialogPrimitive.Close>
              </div>

              <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 items-center gap-1 sm:gap-3">
                {many && (
                  <button type="button" onClick={() => go(-1)} aria-label="Previous" className={roundButton}>
                    <ChevronLeft className="size-6" aria-hidden="true" />
                  </button>
                )}
                <div className="flex h-full min-w-0 flex-1 items-center justify-center">
                  {item.unavailableReason || !item.url ? (
                    <div className="flex max-w-sm flex-col items-center gap-2 text-center">
                      <FileWarning className="size-7" aria-hidden="true" />
                      <p className="text-base font-semibold">File unavailable</p>
                      <p className="text-sm text-white/80">{item.unavailableReason || "This file couldn't be opened."}</p>
                    </div>
                  ) : item.kind === "video" ? (
                    <video
                      key={item.id}
                      src={item.url}
                      poster={item.poster}
                      controls
                      playsInline
                      preload="metadata"
                      aria-label={item.title}
                      className="max-h-full max-w-full rounded-ui bg-scrim"
                    />
                  ) : (
                    // Short-lived private link; next/image can't optimise it.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={item.id} src={item.url} alt={item.title} className="max-h-full max-w-full rounded-ui object-contain" />
                  )}
                </div>
                {many && (
                  <button type="button" onClick={() => go(1)} aria-label="Next" className={roundButton}>
                    <ChevronRight className="size-6" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-3">
                <p className="min-w-0 flex-1 text-sm leading-relaxed text-white/85">{item.note ?? ""}</p>
                {(item.originalUrl || (item.url && !item.unavailableReason)) && (
                  <a
                    href={item.originalUrl || item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 rounded-control px-3 text-sm font-semibold text-white underline decoration-white/40 underline-offset-4 hover:decoration-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    <ExternalLink className="size-4" aria-hidden="true" />
                    {item.originalUrl ? "Open the original file" : "Open in a new tab"}
                  </a>
                )}
              </div>
            </>
          )}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * A row of small photo thumbnails (packing photos, a chat photo, appeal
 * photos) that open in the viewer. A photo whose link is missing shows as a
 * dashed box, never as nothing.
 */
export function PhotoThumbs({
  photos,
  label,
  when,
  className,
}: {
  photos: { key: string; url?: string }[];
  /** What the photos are: "Packed by the seller". */
  label: string;
  when?: string;
  className?: string;
}) {
  const [index, setIndex] = useState<number | null>(null);
  if (photos.length === 0) return null;
  const items: LightboxItem[] = photos.map((photo, i) => ({
    id: photo.key,
    kind: "photo",
    url: photo.url ?? "",
    title: photos.length > 1 ? `${label}, photo ${i + 1}` : label,
    when,
    unavailableReason: photo.url ? undefined : "The photo's link couldn't be made. Reload the page to try again.",
  }));
  return (
    <>
      <ul className={cn("flex flex-wrap gap-2", className)} aria-label={label}>
        {photos.map((photo, i) => (
          <li key={photo.key}>
            <button
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Open ${items[i].title.toLowerCase()} larger`}
              className="flex size-16 items-center justify-center overflow-hidden rounded-ui border border-ink-faint bg-surface-muted text-ink-medium transition-[border-color] hover:border-ink/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 motion-reduce:transition-none"
            >
              {photo.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo.url} alt="" className="size-full object-cover" />
              ) : (
                <ImageOff className="size-5" aria-hidden="true" />
              )}
            </button>
          </li>
        ))}
      </ul>
      <EvidenceLightbox items={items} index={index} onIndexChange={setIndex} onClose={() => setIndex(null)} />
    </>
  );
}

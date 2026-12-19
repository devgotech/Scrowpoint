"use client";

import React, { useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { formatVideoTime } from "@/lib/listingVideo";
import { cn } from "@/lib/utils";

/**
 * The listing's photos and the seller's inspection video. One stage shows the
 * chosen photo (arrows, arrow keys or a swipe move between them) or the video,
 * with native controls; the strip underneath picks either.
 */
export function ListingGallery({
  title,
  images,
  conditionLabel,
  video,
}: {
  title: string;
  images: string[];
  conditionLabel?: string;
  video?: { url: string; durationSec?: number; posterUrl?: string; code?: string };
}) {
  const [index, setIndex] = useState(0);
  const [showVideo, setShowVideo] = useState(false);
  const touchX = useRef<number | null>(null);
  const total = images.length;
  const go = (by: number) => {
    setShowVideo(false);
    setIndex((i) => (i + by + total) % total);
  };

  const videoThumb = video ? (
    <li key="video" className="shrink-0">
              <button
                type="button"
                onClick={() => setShowVideo(true)}
                aria-current={showVideo ? "true" : undefined}
                className={cn(
                  "flex size-16 flex-col items-center justify-center gap-1 rounded-ui border-2 bg-ink text-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 sm:size-20",
                  showVideo ? "border-accent-orange" : "border-transparent hover:bg-ink/85"
                )}
              >
                <Play className="size-5 fill-current" aria-hidden="true" />
                <span className="text-xs tabular-nums">
                  <span className="sr-only">Seller&apos;s video, </span>
                  {video.durationSec ? formatVideoTime(video.durationSec) : "Video"}
                </span>
              </button>
            </li>
  ) : null;

  return (
    <section aria-label="Photos and video" className="space-y-3">
      {showVideo && video ? (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-card bg-ink">
            <video
              src={video.url}
              poster={video.posterUrl ?? images[0]}
              controls
              playsInline
              autoPlay
              muted
              className="aspect-video w-full object-contain"
            >
              <track kind="captions" />
            </video>
          </div>
          <div className="rounded-card border border-ink/15 bg-surface p-5">
            <h2 className="text-base font-semibold">What to look for in the video</h2>
            <p className="mt-1 text-sm text-ink-medium">
              The seller recorded this on Scrowpoint for this listing
              {video.code ? (
                <>
                  , and the bottom of the picture shows <span className="font-mono text-ink">code {video.code}</span> and the date
                  it was filmed
                </>
              ) : null}
              . Scrowpoint doesn&apos;t review the video itself. Check that it shows:
            </p>
            <ul className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              {[
                "The same gadget as the photos, all around",
                "The screen working to the touch",
                "The cameras working, if it has any",
                "The model and storage in its settings",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-trust-strong" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div
          className="group relative overflow-hidden rounded-card border border-ink/10 bg-surface-muted"
          role="group"
          aria-roledescription="carousel"
          aria-label={`${title} photos`}
          tabIndex={total > 1 ? 0 : undefined}
          onKeyDown={(e) => {
            if (total < 2) return;
            if (e.key === "ArrowRight") go(1);
            if (e.key === "ArrowLeft") go(-1);
          }}
          onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            if (touchX.current === null || total < 2) return;
            const dx = e.changedTouches[0].clientX - touchX.current;
            touchX.current = null;
            if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
          }}
        >
          {total > 0 ? (
            <MediaPhoto
              src={images[index]}
              widths={[640, 960, 1200, 1600]}
              sizes="(min-width: 1200px) 640px, (min-width: 1024px) 52vw, 100vw"
              alt={`${title}, photo ${index + 1} of ${total}`}
              className="aspect-4/3 w-full object-contain"
            />
          ) : (
            <div className="flex aspect-4/3 items-center justify-center text-sm text-ink-medium">No photos yet</div>
          )}

          {conditionLabel && (
            <span className="absolute start-3 top-3 rounded-full bg-surface px-3 py-1 text-sm font-medium shadow-sm">
              {conditionLabel}
            </span>
          )}

          {total > 1 && (
            <>
              <StageButton side="start" label="Previous photo" onClick={() => go(-1)}>
                <ChevronLeft className="size-5" aria-hidden="true" />
              </StageButton>
              <StageButton side="end" label="Next photo" onClick={() => go(1)}>
                <ChevronRight className="size-5" aria-hidden="true" />
              </StageButton>
              <span
                className="absolute bottom-3 start-1/2 -translate-x-1/2 rounded-full bg-ink/80 px-3 py-1 text-sm tabular-nums text-surface"
                aria-live="polite"
              >
                {index + 1} of {total}
              </span>
            </>
          )}
        </div>
      )}

      {(total > 1 || video) && (
        <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1" aria-label="Choose a photo or the video">
          {/* The video comes right after the cover. */}
          {images.flatMap((src, i) => {
            const current = !showVideo && i === index;
            const photo = (
              <li key={src} className="shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowVideo(false);
                    setIndex(i);
                  }}
                  aria-label={`Show photo ${i + 1}`}
                  aria-current={current ? "true" : undefined}
                  className={cn(
                    "block size-16 overflow-hidden rounded-ui border-2 bg-surface-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 sm:size-20",
                    current ? "border-ink" : "border-transparent opacity-75 hover:opacity-100"
                  )}
                >
                  <MediaPhoto src={src} widths={[160, 320]} sizes="80px" alt="" className="size-full object-cover" />
                </button>
              </li>
            );
            return i === 0 && videoThumb ? [photo, videoThumb] : [photo];
          })}
          {images.length === 0 && videoThumb}
        </ul>
      )}
    </section>
  );
}

function StageButton({
  side,
  label,
  onClick,
  children,
}: {
  side: "start" | "end";
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "absolute top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface text-ink shadow-sm transition-colors hover:bg-ink hover:text-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink",
        side === "start" ? "start-3" : "end-3"
      )}
    >
      {children}
    </button>
  );
}

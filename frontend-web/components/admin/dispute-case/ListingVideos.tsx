"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import type { ListingVideoDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { EvidenceLightbox, type LightboxItem } from "./EvidenceLightbox";

function clock(seconds?: number) {
  if (!seconds || seconds <= 0) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * The seller's inspection video(s) from the listing, with a play badge on the
 * poster. They open in the same full-screen viewer as the case's evidence,
 * and play from the smaller 720p copy once it's made.
 */
export function ListingVideos({ videos, className }: { videos: ListingVideoDTO[]; className?: string }) {
  const [index, setIndex] = useState<number | null>(null);
  if (videos.length === 0) return null;
  const items: LightboxItem[] = videos.map((video, i) => ({
    id: `listing-video-${i}`,
    kind: "video",
    url: video.playbackUrl || video.url,
    poster: video.posterUrl,
    originalUrl: video.playbackUrl ? video.url : undefined,
    title: videos.length > 1 ? `Seller's listing video ${i + 1}` : "Seller's listing video",
  }));
  return (
    <>
      <ul className={cn("flex flex-wrap gap-2", className)} aria-label="Listing videos">
        {videos.map((video, i) => {
          const length = clock(video.durationSec);
          return (
            <li key={items[i].id}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Play ${items[i].title.toLowerCase()}${length ? `, ${length}` : ""}`}
                className="relative flex h-16 w-28 items-center justify-center overflow-hidden rounded-ui border border-ink-faint bg-ink text-surface transition-[border-color] hover:border-ink/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 motion-reduce:transition-none"
              >
                {video.posterUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={video.posterUrl} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
                )}
                <span className="relative flex size-8 items-center justify-center rounded-full bg-ink/80 ring-1 ring-surface/40">
                  <Play className="size-4 translate-x-px fill-current" aria-hidden="true" />
                </span>
                {length && (
                  <span className="absolute bottom-1 left-1 rounded-full bg-ink/80 px-1.5 text-xs font-semibold tabular-nums">{length}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <EvidenceLightbox items={items} index={index} onIndexChange={setIndex} onClose={() => setIndex(null)} />
    </>
  );
}

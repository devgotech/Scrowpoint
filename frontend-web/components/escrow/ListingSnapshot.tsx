"use client";

import React, { useState } from "react";
import { ChevronLeft, ChevronRight, ZoomIn } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";
import { mediaImageUrl } from "@/lib/mediaUrl";
import type { BackendOrderDTO } from "@/lib/api";

type OrderListing = NonNullable<BackendOrderDTO["listing"]>;

/**
 * The listing as the buyer agreed to it: every photo (tap to enlarge),
 * the condition and the seller's notes, so the buyer can check the gadget
 * that arrives against what was shown. A listing can't be edited while its
 * order is open, so this is what the buyer saw at checkout.
 */
export function ListingSnapshot({ listing, itemName, isSeller }: { listing: OrderListing; itemName: string; isSeller: boolean }) {
  const photos = [...(listing.media ?? [])]
    .filter((m) => (m.mediaType ?? "photo") === "photo")
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((m) => m.mediaUrl);
  const [open, setOpen] = useState<number | null>(null);
  const condition = LISTING_CONDITIONS.find((c) => c.id === listing.condition);
  const facts = [
    condition && { label: "Condition", value: condition.title, note: condition.description },
    listing.storage && { label: "Storage", value: listing.storage },
    listing.color && { label: "Colour", value: listing.color },
    listing.batteryHealth ? { label: "Battery health", value: `${listing.batteryHealth}%` } : null,
    listing.imeiLast4 && { label: "IMEI or serial ends", value: listing.imeiLast4, mono: true },
  ].filter(Boolean) as { label: string; value: string; note?: string; mono?: boolean }[];

  const step = (by: number) => setOpen((i) => (i === null ? i : (i + by + photos.length) % photos.length));

  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-medium">
        {isSeller
          ? "Your listing as the buyer saw it. They'll compare the gadget with these photos."
          : "The listing as you bought it. When it arrives, compare the gadget with these photos and details."}
      </p>

      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((src, i) => (
            <li key={src}>
              <button
                type="button"
                onClick={() => setOpen(i)}
                aria-label={`Open photo ${i + 1} of ${photos.length}`}
                className="group/photo relative block aspect-square w-full overflow-hidden rounded-ui border border-ink/10 bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mediaImageUrl(src, 320)}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover transition-transform duration-300 group-hover/photo:scale-[1.03] motion-reduce:transition-none"
                />
                <span className="absolute bottom-1.5 end-1.5 flex size-7 items-center justify-center rounded-full bg-ink/70 text-white opacity-0 transition-opacity group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100">
                  <ZoomIn className="size-4" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-medium">This listing has no photos.</p>
      )}

      {facts.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          {facts.map((f) => (
            <div key={f.label}>
              <dt className="text-sm text-ink-medium">{f.label}</dt>
              <dd className={f.mono ? "font-mono text-base" : "text-base"}>{f.value}</dd>
              {f.note && <dd className="text-sm text-ink-medium">{f.note}</dd>}
            </div>
          ))}
        </dl>
      )}

      {listing.description && (
        <div>
          <h3 className="text-sm text-ink-medium">Seller&apos;s notes</h3>
          <p className="mt-1 whitespace-pre-line text-base">{listing.description}</p>
        </div>
      )}

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent
          className="sm:max-w-3xl"
          onKeyDown={(e) => {
            if (photos.length < 2) return;
            if (e.key === "ArrowRight") step(1);
            if (e.key === "ArrowLeft") step(-1);
          }}
        >
          <div className="pe-10">
            <DialogTitle className="text-base font-semibold">{itemName}</DialogTitle>
            <DialogDescription className="text-sm text-ink-medium">
              Photo {(open ?? 0) + 1} of {photos.length}
            </DialogDescription>
          </div>
          {open !== null && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={mediaImageUrl(photos[open], 1200)}
              alt={`${itemName}, photo ${open + 1}`}
              className="max-h-[65dvh] w-full rounded-ui bg-paper object-contain"
            />
          )}
          {photos.length > 1 && (
            <div className="flex items-center justify-between gap-3">
              <Button variant="secondary" onClick={() => step(-1)} leadingIcon={<ChevronLeft aria-hidden="true" />}>
                Previous
              </Button>
              <Button variant="secondary" onClick={() => step(1)}>
                Next
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

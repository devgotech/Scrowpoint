"use client";

import React, { useState } from "react";
import { ChevronLeft, ChevronRight, ZoomIn } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { Button } from "@/components/ui/button";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";
import type { BackendOrderDTO, ListingSnapshotDTO } from "@/lib/api";
import { conditionNote, hasListingDetails, KnownFaults, ListingDetails } from "@/components/listing/ListingDetails";
import { PrivateImeiPhoto } from "@/components/listing/PrivateImeiPhoto";

type OrderListing = NonNullable<BackendOrderDTO["listing"]>;

/**
 * The listing as the buyer agreed to it: every photo (tap to enlarge),
 * the condition and the seller's notes, so the buyer can check the gadget
 * that arrives against what was shown. A listing can't be edited while its
 * order is open, so this is what the buyer saw at checkout. Once an order has a
 * snapshot (E7) that is shown instead of the live listing, which can change
 * after a cancelled order unlocks it.
 */
export function ListingSnapshot({
  listing,
  snapshot,
  itemName,
  isSeller,
  staff = false,
  orderId,
}: {
  listing: OrderListing;
  /** The listing as it was when ordered (E7); older orders have none and show the live listing. */
  snapshot?: ListingSnapshotDTO;
  itemName: string;
  isSeller: boolean;
  /** Staff reading the order: no "you". */
  staff?: boolean;
  /** Shows the private IMEI photo to whoever the server allows (the buyer once paid). */
  orderId?: string;
}) {
  const source = snapshot ?? listing;
  const photos = snapshot
    ? (snapshot.photos ?? [])
    : [...(listing.media ?? [])]
    .filter((m) => (m.mediaType ?? "photo") === "photo")
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((m) => m.mediaUrl);
  const [open, setOpen] = useState<number | null>(null);
  const condition = LISTING_CONDITIONS.find((c) => c.id === source.condition);
  const facts = [
    condition && { label: "Condition", value: condition.title, note: conditionNote(condition.description, source.faults) },
    source.storage && { label: "Storage", value: source.storage },
    source.color && { label: "Colour", value: source.color },
    source.batteryHealth ? { label: "Battery health", value: `${source.batteryHealth}%` } : null,
    source.imeiLast4 && { label: "IMEI or serial ends", value: source.imeiLast4, mono: true },
  ].filter(Boolean) as { label: string; value: string; note?: string; mono?: boolean }[];

  const step = (by: number) => setOpen((i) => (i === null ? i : (i + by + photos.length) % photos.length));

  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-medium">
        {staff
          ? "The listing as the buyer saw it when they ordered."
          : isSeller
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
                <MediaPhoto
                  src={src}
                  widths={[160, 320, 480]}
                  sizes="(min-width: 640px) 25vw, 33vw"
                  alt=""
                  loading="lazy"
                  className="size-full object-cover transition-transform duration-300 group-hover/photo:scale-[1.03] motion-reduce:transition-none"
                />
                <span className="absolute bottom-1.5 end-1.5 flex size-7 items-center justify-center rounded-full bg-ink/70 text-surface opacity-0 transition-opacity group-hover/photo:opacity-100 group-focus-visible/photo:opacity-100">
                  <ZoomIn className="size-4" aria-hidden="true" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-medium">This listing has no photos.</p>
      )}

      {orderId && <PrivateImeiPhoto source={{ order: orderId }} />}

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

      <KnownFaults faults={source.faults} className="rounded-ui bg-state-warning/15 px-4 py-3" />

      {source.description && (
        <div>
          <h3 className="text-sm text-ink-medium">Seller&apos;s notes</h3>
          <p className="mt-1 whitespace-pre-line text-base">{source.description}</p>
        </div>
      )}

      {snapshot && hasListingDetails(snapshot) && (
        <ListingDetails listing={snapshot} variant="plain" title="Details" idPrefix="order" />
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
            <MediaPhoto
              src={photos[open]}
              widths={[640, 960, 1200, 1600]}
              sizes="(min-width: 640px) 712px, 100vw"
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

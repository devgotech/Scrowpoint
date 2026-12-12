"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Heart, MapPin, Play, Smartphone, Star } from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/providers/AuthContext";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { useSavedListings } from "@/components/providers/useSavedListings";
import type { DeliveryFeeMode, DeliveryMethod } from "@/lib/api";

/**
 * The listing card (R9, context_docs/17_ui_redesign.md).
 *
 * Photo first, like Airbnb and Back Market: a big square photo, then what a
 * buyer compares (name, storage, condition, battery), the price, and who sells
 * it and where. Nothing every listing shares: every seller passed the ID check
 * and every order goes through escrow, so the marketplace says that once in
 * its header, not on each card.
 *
 * The save button sits beside the link, not inside it (one control each,
 * 44px), and isn't shown on your own listings.
 */

export type DeviceCondition = "mint" | "good" | "fair" | "salvage";

export interface GadgetListingData {
  id: string;
  title: string;
  brand?: string;
  model?: string;
  category?: string;
  /** Amount in base kobo (e.g. 15000000 = ₦150,000) or standard major Naira if kobo flag is set */
  price: number;
  /** True if price is in base kobo/cents. Defaults to true per Spec 5 §6 */
  isPriceInKobo?: boolean;
  currency?: string;
  condition: DeviceCondition;
  images: string[];
  location?: string;
  batteryHealth?: number | null;
  storage?: string;
  color?: string;
  /** Last 4 digits of the IMEI or serial number. */
  imeiLast4?: string;
  /** The IMEI passed its check-digit test (not a blacklist check). */
  imeiVerified?: boolean;
  sellerId?: string;
  sellerName?: string;
  sellerVerified?: boolean;
  /** The seller's average star rating and how many ratings it's from. */
  sellerRating?: number;
  sellerRatingCount?: number;
  /** The seller's inspection video, recorded on the sell page. */
  videoUrl?: string;
  videoDurationSec?: number;
  /** A frame from the video, once the media service has made it. */
  videoPosterUrl?: string;
  /** The 4-digit code stamped in the video (see lib/listingVideo.ts). */
  videoCode?: string;
  /** The seller's own notes. Empty for a real listing without notes; undefined for sample listings. */
  description?: string;
  /** Unused: saved state comes from the signed-in user's saved list. */
  isSaved?: boolean;
  /** How it can be delivered and what delivery costs (real listings only). */
  delivery?: GadgetDelivery;
}

export interface GadgetDelivery {
  methods: DeliveryMethod[];
  /** Unset on older listings: delivery is arranged with the seller. */
  feeMode?: DeliveryFeeMode;
  /** Integer kobo, when the fee is paid at checkout. */
  feeSameStateKobo: number;
  feeOtherStateKobo: number;
  /** The state the seller ships from. */
  fromState?: string;
}

export interface GadgetListingCardProps {
  listing: GadgetListingData;
  className?: string;
  onSaveToggle?: (id: string, isSaved: boolean) => void;
  showSaveButton?: boolean;
  onSelect?: (id: string) => void;
  href?: string;
  /**
   * A mark across the photo when the gadget can't be bought any more, like
   * "Sold" on the saved page. The photo greys out behind it.
   */
  unavailable?: string;
}

/** Real listings have UUID ids; sample cards (sandbox, empty states) don't. */
function isRealListingId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export function GadgetListingCard({
  listing,
  className,
  onSaveToggle,
  showSaveButton = true,
  onSelect,
  href,
  unavailable,
}: GadgetListingCardProps) {
  const [imageError, setImageError] = useState(false);
  const { user } = useAuth();
  const saved = useSavedListings();
  const isSaved = saved.isSaved(listing.id);
  // Sellers can't save their own listing, and sample listings can't be saved.
  const canSave = showSaveButton && !(user?.id && listing.sellerId === user.id) && isRealListingId(listing.id);

  const priceInKobo = listing.isPriceInKobo ?? true ? listing.price : listing.price * 100;
  const photo = !imageError && listing.images?.length ? listing.images[0] : null;
  const name = [listing.brand, listing.model].filter(Boolean).join(" ") || listing.title;
  const specs = [
    listing.storage,
    CONDITION_LABELS[listing.condition] ?? listing.condition,
    listing.batteryHealth ? `${listing.batteryHealth}% battery` : null,
  ].filter(Boolean);
  const town = listing.location || listing.delivery?.fromState;
  const ratingCount = listing.sellerRatingCount ?? 0;

  const toggleSaved = () => {
    const next = !isSaved;
    void saved.toggle(listing.id);
    onSaveToggle?.(listing.id, next);
  };

  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-card border border-ink/15 bg-surface shadow-soft-sm transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-ink/30 hover:shadow-soft-md has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ink has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-paper motion-reduce:transition-none motion-reduce:hover:translate-y-0",
        className,
      )}
    >
      <Link
        href={href || `/gadget/${listing.id}`}
        onClick={() => onSelect?.(listing.id)}
        className="flex flex-1 flex-col focus-visible:outline-none"
      >
        <div className="relative aspect-square w-full overflow-hidden border-b border-ink/10 bg-surface-muted">
          {photo ? (
            // Two cards across on phones, then 3, 4 and 5 as the screen widens.
            <MediaPhoto
              src={photo}
              widths={[320, 480, 640]}
              sizes="(min-width: 1536px) 20vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
              alt=""
              loading="lazy"
              onError={() => setImageError(true)}
              className={cn(
                "size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100",
                unavailable && "opacity-60 grayscale",
              )}
            />
          ) : (
            <div className="flex size-full flex-col items-center justify-center gap-2 text-ink-medium">
              <Smartphone className="size-10 stroke-[1.4]" aria-hidden="true" />
              <span className="text-sm">No photo yet</span>
            </div>
          )}
          {unavailable && (
            <span className="absolute inset-0 flex items-center justify-center bg-scrim/25">
              <span className="rounded-full bg-ink px-3.5 py-1.5 text-sm font-semibold text-surface shadow-soft-sm">{unavailable}</span>
            </span>
          )}
          {listing.videoUrl && !unavailable && (
            <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 rounded-full bg-ink/80 py-1 pl-2 pr-2.5 text-xs font-medium text-surface backdrop-blur-sm">
              <Play className="size-3 fill-current" aria-hidden="true" />
              Video
            </span>
          )}
        </div>

        <div className="flex flex-1 flex-col p-3 sm:p-4">
          <h3 className="line-clamp-2 font-secondary text-[15px] font-semibold leading-snug text-ink sm:text-base">{name}</h3>
          {specs.length > 0 && <p className="mt-0.5 line-clamp-2 text-sm text-ink-medium">{specs.join(" · ")}</p>}
          <p className="mt-2 font-primary text-lg font-semibold tracking-[-0.02em] text-ink tabular-nums sm:text-xl">
            {formatCurrency(priceInKobo)}
          </p>
          <p className="mt-1 text-sm text-ink-medium">
            {ratingCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-ink">
                <Star className="size-3.5 fill-current" aria-hidden="true" />
                <span className="font-medium">{(listing.sellerRating ?? 0).toFixed(1)}</span>
                <span className="text-ink-medium">({ratingCount})</span>
                <span className="sr-only">seller rating</span>
              </span>
            ) : (
              "New seller"
            )}
          </p>
          {town && (
            <p className="mt-0.5 flex min-w-0 items-center gap-1 text-sm text-ink-medium">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{town}</span>
            </p>
          )}
        </div>
      </Link>

      {canSave && (
        <button
          type="button"
          onClick={toggleSaved}
          aria-pressed={isSaved}
          aria-label={isSaved ? `Remove ${name} from saved` : `Save ${name}`}
          className="absolute right-1 top-1 flex size-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
        >
          <span
            className={cn(
              "flex size-9 items-center justify-center rounded-full bg-surface/90 shadow-soft-sm backdrop-blur-sm transition-transform duration-200 active:scale-90 motion-reduce:transition-none",
              isSaved ? "text-accent-orange-strong" : "text-ink",
            )}
          >
            <Heart className={cn("size-[18px]", isSaved && "fill-current")} aria-hidden="true" />
          </span>
        </button>
      )}
    </article>
  );
}

const CONDITION_LABELS: Record<DeviceCondition, string> = {
  mint: "Like new",
  good: "Good",
  fair: "Fair",
  salvage: "For parts",
};

export default GadgetListingCard;

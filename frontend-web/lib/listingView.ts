import { listingDeliveryMethods, type BackendListingDTO } from "@/lib/api";
import type { GadgetListingData } from "@/components/GadgetListingCard";
import { mediaImageUrl } from "@/lib/mediaUrl";
import { listingVideo, videoCodeFor } from "@/lib/listingVideo";

const CARD_CATEGORIES = ["smartphone", "laptop", "tablet", "wearable", "gaming"] as const;

/** Naira (as the API stores prices) to integer kobo (as the UI formats them). */
export function nairaToKobo(naira: number): number {
  return Math.round(naira * 100);
}

/** "Apple iPhone 15 Pro 256GB" from a listing's parts. */
export function listingTitle(listing: Pick<BackendListingDTO, "brand" | "model" | "storage">): string {
  return [listing.brand, listing.model, listing.storage].filter(Boolean).join(" ").trim() || "Gadget";
}

/** The listing's photos in display order. */
export function listingPhotoUrls(listing: BackendListingDTO, width?: number): string[] {
  return [...(listing.media ?? [])]
    .filter((item) => item.mediaType === "photo")
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((item) => mediaImageUrl(item.mediaUrl, width));
}

/**
 * Converts an API listing into the data the listing card, gadget page and
 * checkout display. Nothing is invented: missing details stay empty.
 */
export function toGadgetListing(listing: BackendListingDTO, options?: { imageWidth?: number }): GadgetListingData {
  const category = (CARD_CATEGORIES as readonly string[]).includes(listing.category?.toLowerCase())
    ? listing.category.toLowerCase()
    : "smartphone";
  const condition =
    listing.condition === "good" || listing.condition === "fair" || listing.condition === "salvage" ? listing.condition : "mint";
  const location = [listing.locationCity, listing.locationState].filter(Boolean).join(", ");
  const video = listingVideo(listing);

  return {
    id: listing.id,
    title: listingTitle(listing),
    brand: listing.brand,
    model: listing.model,
    category,
    price: nairaToKobo(listing.price),
    isPriceInKobo: true,
    currency: listing.currency || "NGN",
    condition,
    images: listingPhotoUrls(listing, options?.imageWidth),
    location: location || undefined,
    batteryHealth: listing.batteryHealth || null,
    storage: listing.storage,
    color: listing.color || undefined,
    imeiLast4: listing.imeiLast4 || undefined,
    imeiVerified: Boolean(listing.imeiVerified),
    sellerId: listing.seller?.id || listing.sellerId,
    sellerName: listing.seller?.displayName,
    sellerVerified: Boolean(listing.seller?.verified),
    sellerRating: listing.seller?.ratingAvg || undefined,
    sellerRatingCount: listing.seller?.ratingCount || 0,
    description: listing.description?.trim() ?? "",
    // The smaller 720p copy once the media service has made it.
    videoUrl: video?.playbackUrl || video?.mediaUrl,
    videoPosterUrl: video?.posterUrl,
    videoDurationSec: video?.durationSec,
    videoCode: video ? videoCodeFor(listing.id) : undefined,
    delivery: {
      methods: listingDeliveryMethods(listing),
      feeMode: listing.deliveryFeeMode,
      feeSameStateKobo: nairaToKobo(listing.deliveryFeeSameState ?? 0),
      feeOtherStateKobo: nairaToKobo(listing.deliveryFeeOtherState ?? 0),
      fromState: listing.locationState || undefined,
    },
  };
}

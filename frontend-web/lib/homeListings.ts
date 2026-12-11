import "server-only";
import { cacheLife } from "next/cache";
import type { GadgetListingData } from "@/components/GadgetListingCard";
import type { BackendListingDTO } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";

/**
 * Live listings for the home page's shop section, fetched on the server.
 *
 * The section is in the server HTML (it never pops in) and is left out when
 * this returns nothing, so every failure (API down, slow, a non-2xx answer,
 * a body that isn't the expected JSON) returns [] instead of throwing.
 *
 * Cache Components is on (next.config.ts), so the result is cached with
 * "use cache" and refreshed about every 60 seconds; a failure is cached for
 * the same minute, and the next refresh tries again.
 */

/** What a shop card needs: the marketplace card's own data. */
export type HomeListing = GadgetListingData;

const HOME_LISTING_LIMIT = 8;
const TIMEOUT_MS = 5_000;

export async function getHomeListings(): Promise<HomeListing[]> {
  "use cache";
  // "minutes": refreshed on the server every minute (expires after an hour);
  // its 5-minute stale time keeps the result in the prerendered shell.
  cacheLife("minutes");

  const base = (process.env.CORE_BACKEND_URL || "http://localhost:8080").replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/api/listings?limit=${HOME_LISTING_LIMIT}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const body: unknown = await res.json();
    const items = (body as { data?: { items?: unknown } } | null)?.data?.items;
    if (!Array.isArray(items)) return [];

    const cards: HomeListing[] = [];
    for (const item of items as BackendListingDTO[]) {
      if (!item || typeof item !== "object" || item.status !== "live" || !item.id || !item.model) continue;
      // The API sends naira as a number today; older builds sent a string.
      const price = Number(item.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      // Media that is missing, or has no URL, leaves images empty so the card
      // shows its own "No photo yet" tile instead of a broken <img>.
      const media = Array.isArray(item.media) ? item.media.filter((m) => m && m.mediaUrl) : [];
      cards.push(toGadgetListing({ ...item, price, media }, { imageWidth: 640 }));
      if (cards.length === HOME_LISTING_LIMIT) break;
    }
    return cards;
  } catch {
    return [];
  }
}

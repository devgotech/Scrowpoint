import Link from "next/link";
import { GadgetListingCard } from "@/components/GadgetListingCard";
import { CATEGORIES } from "@/lib/listingCategories";
import type { HomeListing } from "@/lib/homeListings";
import { cn } from "@/lib/utils";
import { FOCUS_RING, HomeSection, LINK_LABEL, PRESS_STEP, SectionHeading, STANDALONE_LINK } from "./parts";
import { CATEGORY_LABELS, HEADINGS, SHOP } from "./homeContent";

// Two rows on desktop (4 a row), three on phones (2 a row) and two on
// tablets (3 a row): the last two cards only show from lg up.
const MAX_CARDS = 8;
const SMALL_SCREEN_CARDS = 6;

/**
 * The shop: category links into the marketplace and up to 8 live listings
 * (6 below the lg breakpoint),
 * as the marketplace shows them. Not rendered at all without listings (the
 * API returned none or failed), so there is never an empty shelf.
 */
export function ShopSection({ listings }: { listings: HomeListing[] }) {
  if (listings.length === 0) return null;

  return (
    <HomeSection id="shop">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <SectionHeading id="shop">{HEADINGS.shop}</SectionHeading>
        <Link href={SHOP.all.href} className={STANDALONE_LINK}>
          <span className={LINK_LABEL}>{SHOP.all.label}</span>
        </Link>
      </div>

      <nav aria-label="Categories" className="mt-10">
        <ul className="flex flex-wrap gap-2">
          {CATEGORIES.map((category) => (
            <li key={category.id}>
              <Link
                href={`/marketplace?category=${category.id}`}
                className={cn(
                  "inline-flex h-11 items-center rounded-control border border-ink/45 bg-surface px-5 text-sm font-medium text-ink hover:border-ink hover:bg-paper",
                  PRESS_STEP,
                  FOCUS_RING,
                )}
              >
                {CATEGORY_LABELS[category.id]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
        {listings.slice(0, MAX_CARDS).map((listing, index) => (
          <GadgetListingCard
            key={listing.id}
            listing={listing}
            href={`/gadget/${listing.id}`}
            className={index >= SMALL_SCREEN_CARDS ? "max-lg:hidden" : undefined}
          />
        ))}
      </div>
    </HomeSection>
  );
}

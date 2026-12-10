"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import {
  GadgetListingCard,
  type GadgetListingData,
} from "@/components/GadgetListingCard";
import { GadgetListingSkeleton } from "@/components/GadgetListingSkeleton";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import {
  FilterSidebar,
  type FilterState,
} from "@/components/marketplace/FilterSidebar";
import { listingsApi, type BackendListingDTO } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";
import { cn } from "@/lib/utils";

/**
 * Screen 4: Public Marketplace Catalog (Phase 1 §4)
 * Route: app/(public)/marketplace/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 * - Sharp 0px architectural cards (border-ink-faint) paired with 999px pill primary CTAs
 */

/** The price slider's top stop: there it means "any price". */
const ANY_PRICE = 1500000;

/** Listings fetched per page; "Show more" fetches the next page. */
const PAGE_SIZE = 24;

const DEFAULT_FILTERS: FilterState = {
  category: "all",
  brand: "all",
  condition: "all",
  minPrice: 0,
  maxPrice: ANY_PRICE,
  kycOnly: false,
};

/** One query's results: `key` says which search and filters they answer. */
interface CatalogResults {
  key: string;
  items: GadgetListingData[];
  total: number;
  page: number;
  error: string | null;
}

const toCard = (listing: BackendListingDTO) => toGadgetListing(listing, { imageWidth: 640 });

export interface MarketplacePageProps {
  onSelectGadget?: (gadgetId: string) => void;
  onNavigateHome?: () => void;
}

export default function MarketplacePage({
  onSelectGadget,
  onNavigateHome,
}: MarketplacePageProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [results, setResults] = useState<CatalogResults | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  // Search waits for a pause in typing, so each keystroke isn't a request.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Search and filters run on the server, across every live listing.
  const query = useMemo(
    () => ({
      search: debouncedSearch,
      category: filters.category,
      brand: filters.brand,
      condition: filters.condition,
      maxPrice: filters.maxPrice < ANY_PRICE ? filters.maxPrice : undefined,
      verifiedOnly: filters.kycOnly,
    }),
    [debouncedSearch, filters],
  );
  const queryKey = JSON.stringify(query);

  useEffect(() => {
    let current = true;
    const key = JSON.stringify(query);
    listingsApi.list({ ...query, page: 1, limit: PAGE_SIZE }).then((res) => {
      if (!current) return;
      if (!res.ok || !Array.isArray(res.data)) {
        setResults({ key, items: [], total: 0, page: 1, error: res.error || "We couldn't load the marketplace. Please refresh to try again." });
        return;
      }
      setResults({ key, items: res.data.map(toCard), total: res.total, page: 1, error: null });
    });
    return () => {
      current = false;
    };
  }, [query]);

  const isLoading = results === null;
  // Showing the previous results while the new ones load.
  const isStale = results !== null && results.key !== queryKey;
  const listings = results?.items ?? [];
  const total = results?.total ?? 0;
  const loadError = results?.error ?? null;
  const isFiltered =
    debouncedSearch !== "" ||
    filters.category !== "all" ||
    filters.brand !== "all" ||
    filters.condition !== "all" ||
    filters.minPrice > 0 ||
    filters.maxPrice < ANY_PRICE ||
    filters.kycOnly;

  const loadMore = () => {
    if (!results || isStale || loadingMore) return;
    const key = results.key;
    const nextPage = results.page + 1;
    setLoadingMore(true);
    setMoreError(null);
    listingsApi.list({ ...query, page: nextPage, limit: PAGE_SIZE }).then((res) => {
      setLoadingMore(false);
      if (!res.ok || !Array.isArray(res.data)) {
        setMoreError(res.error || "We couldn't load more gadgets. Please try again.");
        return;
      }
      const more = res.data.map(toCard);
      setResults((prev) => {
        if (!prev || prev.key !== key) return prev;
        const seen = new Set(prev.items.map((item) => item.id));
        return { ...prev, items: [...prev.items, ...more.filter((item) => !seen.has(item.id))], total: res.total, page: nextPage };
      });
    });
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setSearchQuery("");
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full">
        {/* Marketplace Header Strip */}
        <div className="bg-surface border-b border-ink-faint py-8 sm:py-10">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-3">
              <Link
                href="/"
                onClick={onNavigateHome}
                className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Home</span>
              </Link>
              <span aria-hidden="true" className="text-ink/25">
                /
              </span>
              <span className="font-bold text-ink">
                Verified Marketplace
              </span>
            </div>

            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h1 className="font-primary text-3xl sm:text-5xl font-bold tracking-[-0.04em] text-ink uppercase leading-[0.95]">
                  USED GADGETS, PAID THROUGH ESCROW
                  <span className="text-accent-orange">.</span>
                </h1>
                <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-2">
                  Payment held until you&apos;ve checked it • 48 hours to check •
                  Sellers verified by Smile ID
                </p>
              </div>

              {/* Mobile Filter Toggle Button */}
              <div className="flex items-center gap-2 lg:hidden">
                <button
                  type="button"
                  onClick={() => setIsMobileFilterOpen(true)}
                  className="h-11 px-4 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink flex items-center gap-2 rounded-ui"
                >
                  <SlidersHorizontal className="h-4 w-4 text-accent-orange" />
                  <span>Filter Catalog</span>
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-white text-caption font-mono">
                    {
                      [
                        filters.category !== "all",
                        filters.brand !== "all",
                        filters.condition !== "all",
                        filters.kycOnly,
                      ].filter(Boolean).length
                    }
                  </span>
                </button>
              </div>
            </div>

            {/* Live Search Input Bar */}
            <div className="mt-6 relative max-w-2xl">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-ink/50" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by brand, model, storage or SKU (e.g. iPhone 14 Pro, Galaxy 256GB)..."
                className="w-full h-11 pl-10 pr-16 rounded-ui border border-ink/15 bg-paper text-xs sm:text-sm font-secondary text-ink placeholder:text-ink/45 focus:bg-surface focus:border-ink focus:ring-1 focus:ring-ink outline-none transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-mono uppercase tracking-wider font-bold text-accent-orange hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Catalog Body: Filters + Grid */}
        <section className="py-8 sm:py-12">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="flex flex-col lg:flex-row gap-8 items-start">
              {/* Filter Sidebar */}
              <FilterSidebar
                filters={filters}
                onChangeFilters={setFilters}
                onResetFilters={handleResetFilters}
                isOpenOnMobile={isMobileFilterOpen}
                onCloseMobile={() => setIsMobileFilterOpen(false)}
              />

              {/* Main Catalog View Area */}
              <div className="flex-1 w-full min-w-0">
                {/* Result Status Strip */}
                <div className="flex items-center justify-between pb-4 mb-6 border-b border-ink-faint">
                  <span className="font-mono text-xs uppercase tracking-wider text-ink/65">
                    Showing{" "}
                    <strong className="text-ink font-bold">
                      {listings.length < total ? `${listings.length} of ${total}` : total}
                    </strong>{" "}
                    {total === 1 ? "gadget" : "gadgets"}
                  </span>

                  <div className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3 py-1 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
                    <ShieldCheck className="h-3.5 w-3.5 text-trust" />
                    <span>Escrow on every order</span>
                  </div>
                </div>

                {/* Loading State Check */}
                {loadError && listings.length === 0 ? (
                  <EmptyState
                    role="alert"
                    figure={<StateFigure kind="offline" />}
                    title="We couldn't reach the marketplace"
                    description={loadError}
                    actionLabel="Try again"
                    onAction={() => window.location.reload()}
                  />
                ) : isLoading ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <GadgetListingSkeleton key={i} />
                    ))}
                  </div>
                ) : total === 0 && !isFiltered ? (
                  <EmptyState
                    figure={<StateFigure kind="empty-shelf" />}
                    title="No Gadgets Listed Yet"
                    description="Nobody has listed a gadget yet. Check back soon, or be the first to sell one."
                    actionLabel="Sell a Gadget"
                    actionHref="/seller/post-gadget"
                  />
                ) : total === 0 ? (
                  <EmptyState
                    figure={<StateFigure kind="no-match" />}
                    title="No Verified Gadgets Found"
                    description="No gadget matches your search and filters. Try fewer words, a higher price limit or another brand."
                    actionLabel="Reset All Filters"
                    onAction={handleResetFilters}
                  />
                ) : (
                  <div aria-busy={isStale} className={cn("space-y-8 transition-opacity duration-200", isStale && "opacity-50")}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                      {listings.map((item) => (
                        <GadgetListingCard
                          key={item.id}
                          listing={item}
                          onSelect={onSelectGadget}
                          href={`/gadget/${item.id}`}
                        />
                      ))}
                    </div>
                    {listings.length < total && (
                      <div className="flex flex-col items-center gap-2">
                        <button
                          type="button"
                          onClick={loadMore}
                          disabled={loadingMore || isStale}
                          className="h-11 px-6 rounded-full border border-ink/20 bg-surface hover:border-ink disabled:opacity-50 text-xs font-mono uppercase tracking-wider font-bold text-ink transition-colors"
                        >
                          {loadingMore ? "Loading…" : `Show more (${total - listings.length} left)`}
                        </button>
                        {moreError && (
                          <p role="alert" className="text-xs text-state-error-strong">
                            {moreError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}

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
import { listingsApi } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";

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

export interface MarketplacePageProps {
  onSelectGadget?: (gadgetId: string) => void;
  onNavigateHome?: () => void;
}

export default function MarketplacePage({
  onSelectGadget,
  onNavigateHome,
}: MarketplacePageProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [catalogListings, setCatalogListings] = useState<GadgetListingData[]>([]);

  const [filters, setFilters] = useState<FilterState>({
    category: "all",
    brand: "all",
    condition: "all",
    minPrice: 50000,
    maxPrice: ANY_PRICE,
    kycOnly: true,
  });

  useEffect(() => {
    let mounted = true;
    listingsApi.list().then((res) => {
      if (!mounted) return;
      setIsLoading(false);
      if (!res.ok || !Array.isArray(res.data)) {
        setLoadError(res.error || "We couldn't load the marketplace. Please refresh to try again.");
        return;
      }
      setLoadError(null);
      setCatalogListings(res.data.map((listing) => toGadgetListing(listing, { imageWidth: 640 })));
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleResetFilters = () => {
    setFilters({
      category: "all",
      brand: "all",
      condition: "all",
      minPrice: 50000,
      maxPrice: ANY_PRICE,
      kycOnly: false,
    });
    setSearchQuery("");
  };

  // Filter listings
  const filteredListings = useMemo(() => {
    return catalogListings.filter((item) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = item.title.toLowerCase().includes(q);
        const matchesBrand = (item.brand || "").toLowerCase().includes(q);
        const matchesModel = (item.model || "").toLowerCase().includes(q);
        if (!matchesTitle && !matchesBrand && !matchesModel) return false;
      }

      if (filters.category !== "all" && item.category !== filters.category) {
        return false;
      }

      if (filters.brand !== "all" && item.brand !== filters.brand) {
        return false;
      }

      if (filters.condition !== "all" && item.condition !== filters.condition) {
        return false;
      }

      if (filters.kycOnly && !item.sellerVerified) {
        return false;
      }

      const itemPriceNaira = item.price / 100;
      if (filters.maxPrice < ANY_PRICE && itemPriceNaira > filters.maxPrice) {
        return false;
      }

      return true;
    });
  }, [catalogListings, searchQuery, filters]);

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
                  VERIFIED SECONDHAND GADGETS
                  <span className="text-accent-orange">.</span>
                </h1>
                <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-2">
                  100% Paystack Escrow Custody • 48-Hour Hardware Diagnostic SLA
                  • SmileID Biometric Merchants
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
                placeholder="Search by brand, model, SKU or condition (e.g. iPhone 14 Pro, M2 MacBook)..."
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
                      {filteredListings.length}
                    </strong>{" "}
                    verified gadgets
                  </span>

                  <div className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3 py-1 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
                    <ShieldCheck className="h-3.5 w-3.5 text-trust" />
                    <span>Vault Protection Active</span>
                  </div>
                </div>

                {/* Loading State Check */}
                {loadError ? (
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
                ) : catalogListings.length === 0 ? (
                  <EmptyState
                    figure={<StateFigure kind="empty-shelf" />}
                    title="No Gadgets Listed Yet"
                    description="Nobody has listed a gadget yet. Check back soon, or be the first to sell one."
                    actionLabel="Sell a Gadget"
                    actionHref="/seller/post-gadget"
                  />
                ) : filteredListings.length === 0 ? (
                  <EmptyState
                    figure={<StateFigure kind="no-match" />}
                    title="No Verified Gadgets Found"
                    description="We couldn't find any gadgets matching your filter criteria. Try broadening your price range or clearing manufacturer filters."
                    actionLabel="Reset All Filters"
                    onAction={handleResetFilters}
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                    {filteredListings.map((item) => (
                      <GadgetListingCard
                        key={item.id}
                        listing={item}
                        onSelect={onSelectGadget}
                        href={`/gadget/${item.id}`}
                      />
                    ))}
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

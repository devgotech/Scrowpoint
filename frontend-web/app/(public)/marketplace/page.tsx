"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Gamepad2, LayoutGrid, Laptop, Search, ShieldCheck, Smartphone, Tablet, Watch, X } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { GadgetListingCard, type GadgetListingData } from "@/components/GadgetListingCard";
import { GadgetListingSkeleton } from "@/components/GadgetListingSkeleton";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { LoadError } from "@/components/ui/states";
import { InfoTip } from "@/components/ui/info-tip";
import { Pagination } from "@/components/ui/pagination";
import { listingsApi, type BackendListingDTO } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";
import { cn } from "@/lib/utils";

/**
 * The marketplace (R9, context_docs/17_ui_redesign.md).
 *
 * Search first, then categories as chips and three plain filters, then as
 * many gadgets as the screen holds: two across on a phone, up to five on a
 * wide screen. The escrow promise is said once here instead of on every card.
 */

/** Gadgets per page. The page number lives in the address (?page=2). */
const PAGE_SIZE = 24;

/** The categories sellers choose from on the sell form. */
const CATEGORIES = [
  { id: "all", label: "All", icon: LayoutGrid },
  { id: "smartphone", label: "Phones", icon: Smartphone },
  { id: "laptop", label: "Laptops", icon: Laptop },
  { id: "tablet", label: "Tablets", icon: Tablet },
  { id: "wearable", label: "Watches", icon: Watch },
  { id: "gaming", label: "Consoles", icon: Gamepad2 },
] as const;

const BRANDS = [
  "Apple", "Samsung", "Google", "Tecno", "Infinix", "itel", "Xiaomi", "Redmi", "Oppo", "Vivo", "Realme",
  "OnePlus", "Huawei", "Nokia", "Motorola", "Sony", "Microsoft", "Nintendo", "Dell", "HP", "Lenovo", "Asus", "Acer",
];

const CONDITIONS = [
  { id: "mint", label: "Like new" },
  { id: "good", label: "Good" },
  { id: "fair", label: "Fair" },
  { id: "salvage", label: "For parts" },
];

/** Price caps in naira. */
const PRICE_CAPS = [100_000, 200_000, 300_000, 500_000, 750_000, 1_000_000];
const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

interface Filters {
  category: string;
  brand: string;
  condition: string;
  maxPrice: number;
}

const DEFAULT_FILTERS: Filters = { category: "all", brand: "all", condition: "all", maxPrice: 0 };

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

export default function MarketplacePage({ onSelectGadget }: MarketplacePageProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [results, setResults] = useState<CatalogResults | null>(null);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState(1);
  const resultsTop = useRef<HTMLParagraphElement>(null);

  // The page number comes from the address, and the back button moves between pages.
  useEffect(() => {
    const read = () => setPage(pageFromUrl());
    void Promise.resolve().then(read);
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  /** Puts the page in the address; page 1 has none. */
  const writePage = (p: number, push: boolean) => {
    const url = new URL(window.location.href);
    if (p > 1) url.searchParams.set("page", String(p));
    else url.searchParams.delete("page");
    if (url.href === window.location.href) return;
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  };

  const goToPage = (p: number) => {
    setPage(p);
    writePage(p, true);
    const top = resultsTop.current;
    if (top) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: top.getBoundingClientRect().top + window.scrollY - 96, behavior: reduce ? "auto" : "smooth" });
      top.focus({ preventScroll: true });
    }
  };

  // Search waits for a pause in typing, so each keystroke isn't a request.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchQuery.trim();
      setDebouncedSearch((prev) => {
        if (prev !== next) {
          // A new search starts on page 1.
          setPage(1);
          writePage(1, false);
        }
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Search and filters run on the server, across every live listing.
  const query = useMemo(
    () => ({
      search: debouncedSearch,
      category: filters.category,
      brand: filters.brand,
      condition: filters.condition,
      maxPrice: filters.maxPrice || undefined,
    }),
    [debouncedSearch, filters],
  );
  const queryKey = JSON.stringify({ ...query, page });

  useEffect(() => {
    let current = true;
    const key = JSON.stringify({ ...query, page });
    listingsApi.list({ ...query, page, limit: PAGE_SIZE }).then((res) => {
      if (!current) return;
      if (!res.ok || !Array.isArray(res.data)) {
        setResults({ key, items: [], total: 0, page, error: res.error || "Check your connection and try again." });
        return;
      }
      setResults({ key, items: res.data.map(toCard), total: res.total, page, error: null });
    });
    return () => {
      current = false;
    };
  }, [query, page, retry]);

  const isLoading = results === null;
  // The previous results stay on screen, faded, while new ones load.
  const isStale = results !== null && results.key !== queryKey;
  const listings = results?.items ?? [];
  const total = results?.total ?? 0;
  const loadError = results?.error ?? null;
  const activeFilters = [filters.brand !== "all", filters.condition !== "all", filters.maxPrice > 0].filter(Boolean).length;
  const isFiltered = debouncedSearch !== "" || filters.category !== "all" || activeFilters > 0;

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const shownFrom = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const shownTo = Math.min(page * PAGE_SIZE, total);

  // A filter change starts again on page 1.
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
    writePage(1, false);
  };
  const reset = () => {
    setFilters(DEFAULT_FILTERS);
    setSearchQuery("");
    setPage(1);
    writePage(1, false);
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />

      <main className="w-full flex-1">
        {/* Search and the one promise */}
        <section aria-labelledby="market-title" className="border-b border-ink-faint">
          <div className="mx-auto max-w-[1440px] px-4 pb-5 pt-8 sm:px-8 sm:pt-12">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <h1 id="market-title" className="font-primary text-3xl font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl">
                Used gadgets,
                <span className="text-ink/40"> checked before you pay.</span>
              </h1>
              <p className="flex max-w-md items-start gap-2 text-base text-ink-medium lg:pb-1.5">
                <ShieldCheck className="mt-0.5 size-5 shrink-0 text-trust-strong" aria-hidden="true" />
                <span>
                  We hold your money until you&apos;ve had 48 hours with the gadget. Every seller passed an ID check.{" "}
                  <InfoTip label="How buying through escrow works" title="How escrow works">
                    You pay Scrowpoint, not the seller. Your 48 hours start when you confirm you&apos;ve received the gadget. Report a
                    problem in that time and the seller isn&apos;t paid until it&apos;s sorted out. Otherwise the seller is paid when the 48
                    hours end.
                  </InfoTip>
                </span>
              </p>
            </div>

            <form role="search" onSubmit={(e) => e.preventDefault()} className="relative mt-7">
              <label htmlFor="market-search" className="sr-only">
                Search gadgets
              </label>
              <Search className="pointer-events-none absolute left-5 top-1/2 size-5 -translate-y-1/2 text-ink/55" aria-hidden="true" />
              <input
                id="market-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search iPhone 13, Galaxy S22, MacBook…"
                className="h-14 w-full rounded-full border border-ink/50 bg-surface pl-13 pr-14 text-base text-ink shadow-soft-sm outline-none transition-colors placeholder:text-ink/60 hover:border-ink/75 focus-visible:border-ink focus-visible:ring-1 focus-visible:ring-ink [&::-webkit-search-cancel-button]:hidden"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-ink-medium hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
              )}
            </form>

            {/* Categories */}
            <div className="-mx-4 mt-5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
              <ul aria-label="Category" className="flex w-max gap-2">
                {CATEGORIES.map(({ id, label, icon: Icon }) => {
                  const on = filters.category === id;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => set("category", id)}
                        className={cn(
                          "inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
                          on ? "border-ink bg-ink text-surface" : "border-ink/25 bg-surface text-ink hover:border-ink/60",
                        )}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                        {label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </section>

        <section aria-label="Gadgets for sale" className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8 sm:py-8">
          {/* Filters and count */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p ref={resultsTop} tabIndex={-1} aria-live="polite" className="rounded-ui text-base text-ink-medium focus:outline-none">
              {isLoading ? (
                "Loading gadgets…"
              ) : (
                <>
                  <strong className="font-semibold text-ink">{total.toLocaleString("en-NG")}</strong> {total === 1 ? "gadget" : "gadgets"}
                  {isFiltered && " match"}
                  {pageCount > 1 && <span className="text-ink-medium tabular-nums"> · page {Math.min(page, pageCount)} of {pageCount}</span>}
                </>
              )}
            </p>
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:items-center sm:overflow-visible sm:px-0">
              <FilterSelect label="Brand" value={filters.brand} onChange={(v) => set("brand", v)}>
                <option value="all">All brands</option>
                {BRANDS.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </FilterSelect>
              <FilterSelect label="Condition" value={filters.condition} onChange={(v) => set("condition", v)}>
                <option value="all">Any condition</option>
                {CONDITIONS.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </FilterSelect>
              <span className="flex shrink-0 items-center px-1 text-ink-medium">
                <InfoTip label="What the conditions mean" title="Conditions" side="bottom">
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                    <dt className="font-semibold">Like new</dt>
                    <dd>No dents or scratches.</dd>
                    <dt className="font-semibold">Good</dt>
                    <dd>Faint marks you only see in direct light.</dd>
                    <dt className="font-semibold">Fair</dt>
                    <dd>Visible wear or scratches. Everything works.</dd>
                    <dt className="font-semibold">For parts</dt>
                    <dd>Doesn&apos;t fully work.</dd>
                  </dl>
                </InfoTip>
              </span>
              <FilterSelect label="Highest price" value={String(filters.maxPrice)} onChange={(v) => set("maxPrice", Number(v))}>
                <option value="0">Any price</option>
                {PRICE_CAPS.map((cap) => (
                  <option key={cap} value={cap}>Up to {naira(cap)}</option>
                ))}
              </FilterSelect>
              {isFiltered && (
                <Button variant="ghost" onClick={reset} className="shrink-0">
                  Clear all
                </Button>
              )}
            </div>
          </div>

          <div className="mt-6">
            {loadError && listings.length === 0 ? (
              <LoadError title="We couldn't load the marketplace" description={loadError} onRetry={() => setRetry((n) => n + 1)} />
            ) : isLoading ? (
              <Grid>
                {Array.from({ length: 10 }, (_, i) => (
                  <GadgetListingSkeleton key={i} />
                ))}
              </Grid>
            ) : total === 0 && !isFiltered ? (
              <EmptyState
                figure={<StateFigure kind="empty-shelf" />}
                title="Nothing for sale yet"
                description="Be the first to list a gadget. Buyers pay into escrow, and you're paid once they've checked it."
                actionLabel="Sell a gadget"
                actionHref="/seller/post-gadget"
              />
            ) : total === 0 ? (
              <EmptyState
                figure={<StateFigure kind="no-match" />}
                title="No gadgets match"
                description="Try fewer words, another brand or a higher price."
                actionLabel="Clear all filters"
                onAction={reset}
              />
            ) : (
              <div aria-busy={isStale} className={cn("transition-opacity duration-200", isStale && "opacity-50")}>
                <Grid>
                  {listings.map((item) => (
                    <GadgetListingCard key={item.id} listing={item} onSelect={onSelectGadget} href={`/gadget/${item.id}`} />
                  ))}
                </Grid>
                {pageCount > 1 && (
                  <div className="mt-12 flex flex-col items-center gap-4 border-t border-ink-faint pt-8">
                    <Pagination
                      page={Math.min(page, pageCount)}
                      pageCount={pageCount}
                      onChange={goToPage}
                      hrefFor={(p) => (p > 1 ? `?page=${p}` : "?")}
                      label="Marketplace pages"
                    />
                    <p className="text-sm text-ink-medium tabular-nums">
                      Showing {shownFrom.toLocaleString("en-NG")}–{shownTo.toLocaleString("en-NG")} of {total.toLocaleString("en-NG")} gadgets
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 2xl:grid-cols-5">{children}</div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  const active = value !== "all" && value !== "0";
  return (
    <div className="shrink-0">
    <Select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn("h-11 w-auto rounded-full pl-4 pr-10", active && "border-ink bg-ink/[0.04] font-medium")}
    >
      {children}
    </Select>
    </div>
  );
}

/** The page number in the address, or 1. */
function pageFromUrl(): number {
  const n = Number(new URLSearchParams(window.location.search).get("page"));
  return Number.isInteger(n) && n > 1 ? n : 1;
}

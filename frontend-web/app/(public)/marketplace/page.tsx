"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { BatteryFull, CircleCheck, Gamepad2, Handshake, LayoutGrid, Laptop, Play, Search, ShieldCheck, SlidersHorizontal, Smartphone, Tablet, Watch, Wrench, X } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { GadgetListingCard, type GadgetListingData } from "@/components/GadgetListingCard";
import { GadgetListingSkeleton } from "@/components/GadgetListingSkeleton";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { LoadError } from "@/components/ui/states";
import { InfoTip } from "@/components/ui/info-tip";
import { Pagination } from "@/components/ui/pagination";
import { listingsApi, NIGERIAN_STATES, type BackendListingDTO } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";
import { CATEGORIES as SELL_CATEGORIES } from "@/lib/listingCategories";
import { LISTING_ORIGINS } from "@/lib/listingSpecs";
import { ORIGIN_CHOICES } from "@/lib/listingDetailsForm";
import { useAuth } from "@/components/providers/AuthContext";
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

/** Brands in the marketplace: the sell form's lists for every category, plus the ones this page always offered. */
const ALL_BRANDS = uniqueSorted([...BRANDS, ...SELL_CATEGORIES.flatMap((c) => c.brands)]);

/** Storage sizes, smallest first ("64GB" before "1TB"). */
function storageBytes(s: string): number {
  const n = parseFloat(s);
  return /TB/i.test(s) ? n * 1000 : n;
}
const ALL_STORAGES = uniqueSorted(SELL_CATEGORIES.flatMap((c) => c.storages), (a, b) => storageBytes(a) - storageBytes(b));

function uniqueSorted(list: string[], compare?: (a: string, b: string) => number): string[] {
  const seen = new Map<string, string>();
  for (const item of list) if (!seen.has(item.toLowerCase())) seen.set(item.toLowerCase(), item);
  return [...seen.values()].sort(compare ?? ((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
}

/** Phones, tablets and laptops have a RAM answer; watches and consoles don't. */
const CATEGORIES_WITH_RAM = ["smartphone", "tablet", "laptop"];
const RAM_STEPS = [4, 8, 12, 16];

/** "Battery 85%+": enough to last a day, and where Apple and most sellers call it healthy. */
const GOOD_BATTERY = 85;

/** One-tap filters on what the seller declared. The id is also the address parameter ("?noFaults=1"). */
const TOGGLES = [
  { id: "video", label: "Has video", icon: Play },
  { id: "noFaults", label: "No known faults", icon: CircleCheck },
  { id: "noRepairs", label: "Never repaired", icon: Wrench },
  { id: "battery", label: `Battery ${GOOD_BATTERY}%+`, icon: BatteryFull },
  { id: "warranty", label: "Under warranty", icon: ShieldCheck },
  { id: "meet", label: "Meet in person", icon: Handshake },
] as const;
type ToggleId = (typeof TOGGLES)[number]["id"];
/** The toggles' part of the address: "1" when on, nothing when off. */
const toggleParams = (f: Record<ToggleId, boolean>) => Object.fromEntries(TOGGLES.map((t) => [t.id, f[t.id] ? "1" : null]));

const CONDITIONS = [
  { id: "mint", label: "Like new" },
  { id: "good", label: "Good" },
  { id: "fair", label: "Fair" },
  { id: "salvage", label: "For parts" },
];

/** Price caps in naira. */
const PRICE_CAPS = [100_000, 200_000, 300_000, 500_000, 750_000, 1_000_000];
const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

interface Filters extends Record<ToggleId, boolean> {
  category: string;
  brand: string;
  condition: string;
  maxPrice: number;
  origin: string;
  state: string;
  storage: string;
  minRam: number;
}

const DEFAULT_FILTERS: Filters = { category: "all", brand: "all", condition: "all", maxPrice: 0, origin: "all", state: "all", storage: "all", minRam: 0, video: false, noFaults: false, noRepairs: false, battery: false, warranty: false, meet: false };

/** The address keeps the search, every filter and the page, so links and Back work. */
function readUrl(): { filters: Filters; search: string; page: number } {
  const q = new URLSearchParams(window.location.search);
  const pick = (name: string, allowed?: readonly string[]) => {
    const v = (q.get(name) ?? "").trim();
    return v && v.length <= 40 && (!allowed || allowed.includes(v)) ? v : "all";
  };
  const num = (name: string) => {
    const n = Number(q.get(name));
    return Number.isInteger(n) && n > 0 && n <= 100_000_000 ? n : 0;
  };
  return {
    filters: {
      category: pick("category", CATEGORIES.map((c) => c.id)),
      brand: pick("brand"),
      condition: pick("condition", CONDITIONS.map((c) => c.id)),
      maxPrice: num("maxPrice"),
      origin: pick("origin", LISTING_ORIGINS),
      state: pick("state", NIGERIAN_STATES),
      storage: pick("storage"),
      minRam: Math.min(num("minRam"), 128),
      ...(Object.fromEntries(TOGGLES.map((t) => [t.id, num(t.id) === 1])) as Record<ToggleId, boolean>),
    },
    search: (q.get("q") ?? "").trim().slice(0, 100),
    page: pageFromUrl(),
  };
}

/** Changes some address parameters (null removes one); page 1 and defaults leave no trace. */
function patchUrl(changes: Record<string, string | null>, push: boolean) {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null || v === "" || v === "all" || v === "0" || (k === "page" && v === "1")) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  if (url.href === window.location.href) return;
  if (push) window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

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
  const { isStaff } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [results, setResults] = useState<CatalogResults | null>(null);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const resultsTop = useRef<HTMLParagraphElement>(null);

  // Search, filters and page come from the address, and the back button moves between them.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const read = () => {
      const from = readUrl();
      setFilters(from.filters);
      setSearchQuery(from.search);
      setDebouncedSearch(from.search);
      setPage(from.page);
      setReady(true);
    };
    void Promise.resolve().then(read);
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  /** Puts the page in the address; page 1 has none. */
  const writePage = (p: number, push: boolean) => patchUrl({ page: String(p) }, push);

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
          patchUrl({ q: next, page: null }, false);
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
      origin: filters.origin,
      state: filters.state,
      storage: filters.storage,
      minRam: filters.minRam || undefined,
      withVideo: filters.video || undefined,
      noFaults: filters.noFaults || undefined,
      noRepairs: filters.noRepairs || undefined,
      minBattery: filters.battery ? GOOD_BATTERY : undefined,
      warranty: filters.warranty || undefined,
      meet: filters.meet || undefined,
    }),
    [debouncedSearch, filters],
  );
  const queryKey = JSON.stringify({ ...query, page });

  useEffect(() => {
    if (!ready) return;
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
  }, [query, page, retry, ready]);

  const isLoading = results === null;
  // The previous results stay on screen, faded, while new ones load.
  const isStale = results !== null && results.key !== queryKey;
  const listings = results?.items ?? [];
  const total = results?.total ?? 0;
  const loadError = results?.error ?? null;
  const activeFilters = [
    filters.brand !== "all",
    filters.condition !== "all",
    filters.maxPrice > 0,
    filters.origin !== "all",
    filters.state !== "all",
    filters.storage !== "all",
    filters.minRam > 0,
    ...TOGGLES.map((t) => filters[t.id]),
  ].filter(Boolean).length;
  const isFiltered = debouncedSearch !== "" || filters.category !== "all" || activeFilters > 0;

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const shownFrom = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const shownTo = Math.min(page * PAGE_SIZE, total);

  // A filter change starts again on page 1.
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => {
    const next: Filters = { ...filters, [key]: value };
    // Choosing another category drops brand, storage, RAM and battery choices it doesn't offer.
    if (key === "category") {
      const cat = SELL_CATEGORIES.find((c) => c.id === value);
      if (cat) {
        if (!cat.brands.some((b) => b.toLowerCase() === next.brand.toLowerCase())) next.brand = "all";
        if (!cat.storages.includes(next.storage)) next.storage = "all";
        if (!CATEGORIES_WITH_RAM.includes(cat.id)) next.minRam = 0;
        if (cat.id === "gaming") next.battery = false;
      }
    }
    setFilters(next);
    setPage(1);
    patchUrl(
      {
        category: next.category,
        brand: next.brand,
        condition: next.condition,
        maxPrice: String(next.maxPrice),
        origin: next.origin,
        state: next.state,
        storage: next.storage,
        minRam: String(next.minRam),
        ...toggleParams(next),
        page: null,
      },
      true,
    );
  };
  const reset = () => {
    setFilters(DEFAULT_FILTERS);
    setSearchQuery("");
    setDebouncedSearch("");
    setPage(1);
    patchUrl(
      { category: null, brand: null, condition: null, maxPrice: null, origin: null, state: null, storage: null, minRam: null, ...toggleParams(DEFAULT_FILTERS), q: null, page: null },
      true,
    );
  };

  /** Clears the filters but keeps the search and the category chosen on the page. */
  const clearFilters = () => {
    setFilters({ ...DEFAULT_FILTERS, category: filters.category });
    setPage(1);
    patchUrl(
      { brand: null, condition: null, maxPrice: null, origin: null, state: null, storage: null, minRam: null, ...toggleParams(DEFAULT_FILTERS), page: null },
      true,
    );
  };

  const chosenCategory = SELL_CATEGORIES.find((c) => c.id === filters.category);
  const brandOptions = withChosen(chosenCategory ? uniqueSorted(chosenCategory.brands) : ALL_BRANDS, filters.brand);
  const storageOptions = withChosen(chosenCategory ? chosenCategory.storages : ALL_STORAGES, filters.storage);
  const showBattery = filters.category !== "gaming";
  const showRam = !chosenCategory || CATEGORIES_WITH_RAM.includes(chosenCategory.id);

  /** The dropdown filters: pills in a row on wider screens, labelled fields in the sheet on phones. */
  const option = (value: string | number, label: string = String(value)) => (
    <option key={value} value={value}>
      {label}
    </option>
  );
  const selects: { key: string; label: string; value: string; onChange: (value: string) => void; options: React.ReactNode }[] = [
    {
      key: "state",
      label: "Location",
      value: filters.state,
      onChange: (v) => set("state", v),
      options: [option("all", "Any location"), ...NIGERIAN_STATES.map((st) => option(st, st === "FCT" ? "Abuja (FCT)" : st))],
    },
    {
      key: "maxPrice",
      label: "Highest price",
      value: String(filters.maxPrice),
      onChange: (v) => set("maxPrice", Number(v)),
      options: [option(0, "Any price"), ...PRICE_CAPS.map((cap) => option(cap, `Up to ${naira(cap)}`))],
    },
    {
      key: "brand",
      label: "Brand",
      value: filters.brand,
      onChange: (v) => set("brand", v),
      options: [option("all", "All brands"), ...brandOptions.map((b) => option(b))],
    },
    {
      key: "condition",
      label: "Condition",
      value: filters.condition,
      onChange: (v) => set("condition", v),
      options: [option("all", "Any condition"), ...CONDITIONS.map((c) => option(c.id, c.label))],
    },
    {
      key: "origin",
      label: "New or used",
      value: filters.origin,
      onChange: (v) => set("origin", v),
      options: [option("all", "New or used"), ...ORIGIN_CHOICES.map((o) => option(o.id, o.title))],
    },
    {
      key: "storage",
      label: "Storage",
      value: filters.storage,
      onChange: (v) => set("storage", v),
      options: [option("all", "Any storage"), ...storageOptions.map((st) => option(st))],
    },
    ...(showRam
      ? [
          {
            key: "minRam",
            label: "RAM",
            value: String(filters.minRam),
            onChange: (v: string) => set("minRam", Number(v)),
            options: [option(0, "Any RAM"), ...RAM_STEPS.map((gb) => option(gb, `${gb} GB or more`))],
          },
        ]
      : []),
  ];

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
                <span className="text-ink-medium"> checked before you pay.</span>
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
          <div className="flex flex-col gap-4">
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
            {/* Phones: every filter behind one button. */}
            <div className="flex flex-wrap items-center gap-2 sm:hidden">
              <Button variant="secondary" onClick={() => setFiltersOpen(true)} leadingIcon={<SlidersHorizontal aria-hidden="true" />} className="h-11">
                {activeFilters > 0 ? `Filters (${activeFilters})` : "Filters"}
              </Button>
              {isFiltered && (
                <Button variant="ghost" onClick={reset} className="h-11">
                  Clear all
                </Button>
              )}
            </div>

            <div className="hidden flex-wrap items-center gap-2 sm:flex">
              {selects.map((s) => (
                <React.Fragment key={s.key}>
                  <FilterSelect label={s.label} value={s.value} onChange={s.onChange}>
                    {s.options}
                  </FilterSelect>
                  {s.key === "condition" && (
                    <span className="flex shrink-0 items-center px-1 text-ink-medium">
                      <ConditionTip />
                    </span>
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>
          <div role="group" aria-label="Quick filters" className="mt-4 hidden flex-wrap gap-2 sm:flex">
            <Toggles filters={filters} showBattery={showBattery} onChange={(id) => set(id, !filters[id])} />
            {isFiltered && (
              <Button variant="ghost" onClick={reset} className="shrink-0">
                Clear all
              </Button>
            )}
          </div>

          <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
            <DialogContent className="gap-0 p-0 pb-0 sm:p-0">
              <DialogHeader className="px-6 pb-4 pt-6">
                <DialogTitle>Filters</DialogTitle>
              </DialogHeader>
              <div className="space-y-5 px-6 pb-6">
                <div role="group" aria-label="Quick filters" className="flex flex-wrap gap-2">
                  <Toggles filters={filters} showBattery={showBattery} onChange={(id) => set(id, !filters[id])} />
                </div>
                {selects.map((s) => (
                  <Field key={s.key} label={s.label} labelAside={s.key === "condition" ? <ConditionTip /> : undefined}>
                    <Select value={s.value} onChange={(e) => s.onChange(e.target.value)}>
                      {s.options}
                    </Select>
                  </Field>
                ))}
              </div>
              <div className="sticky bottom-0 flex gap-2 border-t border-ink/15 bg-surface px-6 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
                <Button variant="ghost" onClick={clearFilters} disabled={activeFilters === 0} className="px-3">
                  Clear filters
                </Button>
                <Button onClick={() => setFiltersOpen(false)} className="flex-1 px-4">
                  {isStale || isLoading ? "Checking…" : total === 0 ? "No matches" : `Show ${total.toLocaleString("en-NG")} ${total === 1 ? "gadget" : "gadgets"}`}
                </Button>
              </div>
            </DialogContent>
          </Dialog>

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
                actionLabel={isStaff ? undefined : "Sell a gadget"}
                actionHref={isStaff ? undefined : "/seller/post-gadget"}
              />
            ) : total === 0 ? (
              <EmptyState
                figure={<StateFigure kind="no-match" />}
                title="No gadgets match these filters"
                description="Try fewer words, another brand or location, a lower storage size or a higher price. Older listings may not say everything these filters ask."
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

/** Keeps a choice from the address in the list even when the list doesn't carry it. */
function withChosen(options: string[], chosen: string): string[] {
  return chosen === "all" || options.some((o) => o.toLowerCase() === chosen.toLowerCase()) ? options : [...options, chosen];
}

function Grid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 2xl:grid-cols-5">{children}</div>
  );
}

/** The one-tap filters, on the page and in the phone sheet. */
function Toggles({ filters, showBattery, onChange }: { filters: Filters; showBattery: boolean; onChange: (id: ToggleId) => void }) {
  return TOGGLES.filter((t) => t.id !== "battery" || showBattery).map(({ id, label, icon: Icon }) => (
    <button
      key={id}
      type="button"
      aria-pressed={filters[id]}
      onClick={() => onChange(id)}
      className={cn(
        "inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
        filters[id] ? "border-ink bg-ink text-surface" : "border-ink/25 bg-surface text-ink hover:border-ink/60",
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </button>
  ));
}

function ConditionTip() {
  return (
    <InfoTip label="What the conditions mean" title="Conditions" side="bottom">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="font-semibold">Like new</dt>
        <dd>No dents or scratches.</dd>
        <dt className="font-semibold">Good</dt>
        <dd>Faint marks you only see in direct light.</dd>
        <dt className="font-semibold">Fair</dt>
        <dd>Visible wear or scratches.</dd>
        <dt className="font-semibold">For parts</dt>
        <dd>Doesn&apos;t fully work.</dd>
      </dl>
    </InfoTip>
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

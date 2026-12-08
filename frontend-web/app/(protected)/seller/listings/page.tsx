"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { listingDeliveryMethods, listingsApi, type BackendListingDTO } from "@/lib/api";
import { listingPhotoUrls } from "@/lib/listingView";
import { cn } from "@/lib/utils";

/**
 * Screen: My listings (seller)
 * Route: app/(protected)/seller/listings/page.tsx
 *
 * Every listing the seller has published, with edit, unpublish / relist and
 * delete. A listing with an open order, or a sold one, can't be changed.
 */

type Filter = "all" | "live" | "removed" | "locked" | "sold";

const STATUS: Record<string, { label: string; tone: string; hint: string }> = {
  live: { label: "Live", tone: "bg-trust-strong/10 text-trust-strong", hint: "Buyers can see and buy it." },
  removed: { label: "Unpublished", tone: "bg-ink/10 text-ink/70", hint: "Hidden from buyers. Relist it when you're ready." },
  locked: { label: "Order open", tone: "bg-accent-orange/15 text-accent-orange", hint: "A buyer has an order on it, so it can't be changed." },
  sold: { label: "Sold", tone: "bg-ink text-white", hint: "Sold listings stay here as a record." },
  draft: { label: "Draft", tone: "bg-state-warning/15 text-state-warning-strong", hint: "Not published yet." },
};

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "live", label: "Live" },
  { id: "removed", label: "Unpublished" },
  { id: "locked", label: "Order open" },
  { id: "sold", label: "Sold" },
];

function naira(amount: number): string {
  return `₦${Math.round(amount).toLocaleString("en-NG")}`;
}

function titleOf(l: BackendListingDTO): string {
  return [l.brand, l.model, l.storage].filter(Boolean).join(" ") || "Untitled gadget";
}

export default function MyListingsPage() {
  const [listings, setListings] = useState<BackendListingDTO[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await listingsApi.mine();
    if (!res.ok) {
      setLoadError(res.error || "We couldn't load your listings. Please refresh to try again.");
      setListings([]);
      return;
    }
    setLoadError(null);
    setListings(res.data ?? []);
  }, []);

  useEffect(() => {
    // load() only sets state once the request answers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const draft = (listings ?? []).find((l) => l.status === "draft");
  const published = (listings ?? []).filter((l) => l.status !== "draft");
  const shown = filter === "all" ? published : published.filter((l) => l.status === filter);
  const countOf = (f: Filter) => (f === "all" ? published.length : published.filter((l) => l.status === f).length);

  const act = async (id: string, action: "unpublish" | "relist" | "remove") => {
    setBusyId(id);
    setRowError(null);
    const res = await listingsApi[action](id);
    setBusyId(null);
    setConfirmDelete(null);
    if (!res.ok) {
      const message = res.error || "That didn't work. Please try again.";
      setRowError({ id, message: message.charAt(0).toUpperCase() + message.slice(1) });
      return;
    }
    await load();
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-ink-faint">
            <div>
              <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-2">
                <Link
                  href="/seller/dashboard"
                  className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Merchant Desk</span>
                </Link>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="font-bold text-ink">My listings</span>
              </div>
              <h1 className="font-primary text-3xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                MY LISTINGS<span className="text-accent-orange">.</span>
              </h1>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                Change a price or delivery, hide a gadget for a while, or delete it.
              </p>
            </div>
            <Link
              href="/seller/post-gadget"
              className="h-10 px-5 rounded-full bg-accent-orange hover:bg-accent-orange/90 text-white text-xs font-primary font-bold inline-flex items-center gap-2 transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>Post a gadget</span>
            </Link>
          </div>

          {draft && (
            <div className="border border-state-warning/40 bg-state-warning/10 p-4 rounded-card flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-state-warning-strong">
                You have an unfinished listing{draft.brand || draft.model ? ` (${titleOf(draft)})` : ""}.
              </p>
              <Link href="/seller/post-gadget" className="font-mono text-xs font-bold uppercase tracking-wider text-ink underline">
                Finish it
              </Link>
            </div>
          )}

          {loadError && (
            <div role="alert" className="border border-state-error/40 bg-state-error/10 p-4 text-xs text-state-error-strong rounded-card">
              {loadError}
            </div>
          )}

          {listings === null ? (
            <p className="font-mono text-xs uppercase tracking-wider text-ink/55">Loading your listings…</p>
          ) : published.length === 0 ? (
            !loadError && (
              <EmptyState
                title="No listings yet"
                description="When you post a gadget it shows up here, and you can edit, hide or delete it."
                figure={<StateFigure kind="empty-shelf" />}
                actionLabel="Post a gadget"
                actionHref="/seller/post-gadget"
              />
            )
          ) : (
            <>
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter listings">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === f.id}
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      "h-9 px-4 border font-mono text-xs uppercase tracking-wider rounded-full transition-colors",
                      filter === f.id
                        ? "bg-ink text-white border-ink font-bold"
                        : "bg-surface text-ink/70 border-ink/15 hover:border-ink hover:text-ink"
                    )}
                  >
                    {f.label} <span className="opacity-60">({countOf(f.id)})</span>
                  </button>
                ))}
              </div>

              {shown.length === 0 ? (
                <p className="font-secondary text-sm text-ink/60">Nothing here.</p>
              ) : (
                <ul className="border border-ink-faint bg-surface divide-y divide-ink-faint rounded-card">
                  {shown.map((l) => {
                    const status = STATUS[l.status] ?? STATUS.live;
                    const photo = listingPhotoUrls(l, 160)[0];
                    const busy = busyId === l.id;
                    const canChange = l.status === "live" || l.status === "removed";
                    const needsDelivery = canChange && !l.deliveryFeeMode && !listingDeliveryMethods(l).every((m) => m === "local_handoff");
                    return (
                      <li key={l.id} className="p-4 sm:p-5 flex flex-col md:flex-row md:flex-wrap md:items-center gap-4">
                        <div className="flex items-center gap-4 flex-1 min-w-0">
                          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-ui border border-ink-faint bg-paper">
                            {photo ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={photo} alt="" className="h-full w-full object-cover" />
                            ) : null}
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/gadget/${encodeURIComponent(l.id)}`}
                                className="font-primary text-base font-bold tracking-[-0.02em] text-ink hover:underline truncate"
                              >
                                {titleOf(l)}
                              </Link>
                              <span className={cn("px-2 py-0.5 font-mono text-caption font-bold uppercase tracking-wider rounded-full", status.tone)}>
                                {status.label}
                              </span>
                            </div>
                            <div className="font-mono text-sm font-bold text-ink">{naira(l.price)}</div>
                            <p className="text-meta text-ink/60">{status.hint}</p>
                            {needsDelivery && (
                              <p className="text-meta text-state-warning-strong">
                                Add delivery details so buyers know how they&apos;ll get it.
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 md:justify-end">
                          {canChange && (
                            <Link
                              href={`/seller/listings/${encodeURIComponent(l.id)}/edit`}
                              className="h-9 px-3.5 border border-ink/15 bg-surface hover:border-ink text-xs font-mono uppercase tracking-wider font-bold text-ink inline-flex items-center gap-1.5 rounded-ui transition-colors"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Link>
                          )}
                          {l.status === "live" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => act(l.id, "unpublish")}
                              className="h-9 px-3.5 border border-ink/15 bg-surface hover:border-ink text-xs font-mono uppercase tracking-wider font-bold text-ink inline-flex items-center gap-1.5 rounded-ui transition-colors disabled:opacity-50"
                            >
                              <EyeOff className="h-3.5 w-3.5" />
                              Unpublish
                            </button>
                          )}
                          {l.status === "removed" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => act(l.id, "relist")}
                              className="h-9 px-3.5 border border-ink bg-ink text-white hover:bg-ink/90 text-xs font-mono uppercase tracking-wider font-bold inline-flex items-center gap-1.5 rounded-ui transition-colors disabled:opacity-50"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Relist
                            </button>
                          )}
                          {canChange &&
                            (confirmDelete === l.id ? (
                              <span className="inline-flex items-center gap-2">
                                <span className="text-meta text-ink/70">Delete for good?</span>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => act(l.id, "remove")}
                                  className="h-9 px-3.5 bg-state-error text-white text-xs font-mono uppercase tracking-wider font-bold rounded-ui disabled:opacity-50"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDelete(null)}
                                  className="h-9 px-3 text-xs font-mono uppercase tracking-wider text-ink/70 hover:text-ink"
                                >
                                  Keep
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDelete(l.id)}
                                aria-label={`Delete ${titleOf(l)}`}
                                className="h-9 px-3 border border-ink/15 bg-surface hover:border-state-error hover:text-state-error text-ink/70 inline-flex items-center rounded-ui transition-colors disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ))}
                        </div>

                        {rowError?.id === l.id && (
                          <p role="alert" className="md:basis-full text-xs text-state-error-strong">
                            {rowError.message}
                            {needsDelivery && (
                              <>
                                {" "}
                                <Link href={`/seller/listings/${encodeURIComponent(l.id)}/edit`} className="font-bold underline">
                                  Add delivery details
                                </Link>
                              </>
                            )}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </main>

      <DashboardUtilityBar />
    </div>
  );
}

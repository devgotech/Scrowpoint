"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Heart } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { GadgetListingCard } from "@/components/GadgetListingCard";
import { useSavedListings } from "@/components/providers/useSavedListings";
import { listingsApi, type BackendListingDTO } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";

/**
 * Route: /saved — the gadgets the signed-in user saved, newest saved first.
 * Listings that sold or are in someone's escrow stay, marked, so the user sees
 * what happened; ones the seller took down drop off.
 */

const STATUS_NOTE: Record<string, string> = {
  locked: "In someone's escrow",
  sold: "Sold",
};

export default function SavedItemsPage() {
  const saved = useSavedListings();
  const [listings, setListings] = useState<BackendListingDTO[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    const res = await listingsApi.saved();
    if (!res.ok) {
      setFailed(true);
      setListings((current) => current ?? []);
      return;
    }
    setListings(res.data ?? []);
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(first);
  }, [load]);

  // Unsaving a heart here hides the card straight away (the list itself
  // reloads on the next visit).
  const shown = (listings ?? []).filter((l) => !saved.loaded || saved.isSaved(l.id));

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased pb-20 md:pb-0">
      <Navbar />
      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-8 space-y-8">
          <div className="pb-6 border-b border-ink-faint">
            <h1 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.04em] flex items-center gap-2.5">
              <Heart className="h-6 w-6" />
              Saved items
            </h1>
            <p className="text-sm text-ink/65 mt-1">
              Gadgets you saved, newest first. Tap the heart on a gadget to save it or remove it.
            </p>
          </div>

          {listings === null ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6" aria-busy="true" aria-label="Loading saved items">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-[360px] border border-ink-faint bg-surface rounded-card animate-pulse" />
              ))}
            </div>
          ) : failed && shown.length === 0 ? (
            <EmptyState
              role="alert"
              figure={<StateFigure kind="offline" />}
              title="We couldn't load your saved items"
              description="Please try again in a moment."
              actionLabel="Try again"
              onAction={() => void load()}
            />
          ) : shown.length === 0 ? (
            <EmptyState
              figure={<StateFigure kind="empty-shelf" />}
              title="Nothing saved yet"
              description="Tap the heart on any gadget in the marketplace to keep it here and come back to it later."
              actionLabel="Browse the marketplace"
              actionHref="/marketplace"
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
              {shown.map((listing) => (
                <div key={listing.id} className="space-y-2">
                  <GadgetListingCard listing={toGadgetListing(listing)} href={`/gadget/${listing.id}`} />
                  {STATUS_NOTE[listing.status] && (
                    <p className="font-mono text-caption uppercase tracking-wider text-ink/60">
                      {STATUS_NOTE[listing.status]}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { GadgetListingCard } from "@/components/GadgetListingCard";
import { GadgetListingSkeleton } from "@/components/GadgetListingSkeleton";
import { PageHeading } from "@/components/ui/page-heading";
import { LoadError } from "@/components/ui/states";
import { useSavedListings } from "@/components/providers/useSavedListings";
import { listingsApi, type BackendListingDTO } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";

/**
 * Route: /saved (R13) — the gadgets the signed-in user saved, newest saved
 * first, on the same cards as the marketplace. Listings that sold or are in
 * someone's escrow stay, marked across the photo, so the user sees what
 * happened; ones the seller took down drop off.
 */

const UNAVAILABLE: Record<string, string> = {
  locked: "In escrow",
  sold: "Sold",
};

function Grid({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4" {...props}>
      {children}
    </div>
  );
}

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
  const gone = shown.filter((l) => UNAVAILABLE[l.status]).length;

  return (
    <div className="flex min-h-screen flex-col bg-paper pb-20 font-secondary text-ink antialiased md:pb-0">
      <Navbar />
      <main className="w-full flex-1 py-8 sm:py-12">
        <div className="mx-auto max-w-6xl space-y-6 px-4 sm:px-8">
          <PageHeading
            title="Saved"
            description={
              listings && shown.length > 0
                ? `${shown.length} ${shown.length === 1 ? "gadget" : "gadgets"} you saved, newest first${gone > 0 ? `. ${gone} can't be bought any more.` : "."}`
                : "Gadgets you saved, newest first. Tap the heart on a gadget to save it or remove it."
            }
          />

          {listings === null ? (
            <Grid role="status" aria-busy="true">
              <span className="sr-only">Loading your saved gadgets…</span>
              {Array.from({ length: 4 }, (_, i) => (
                <GadgetListingSkeleton key={i} />
              ))}
            </Grid>
          ) : failed && shown.length === 0 ? (
            <LoadError
              title="We couldn't load your saved gadgets"
              description="They're still saved. Check your connection and try again."
              onRetry={load}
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
            <>
              {failed && (
                <LoadError compact title="We couldn't refresh your saved gadgets" description="This list may be out of date." onRetry={load} />
              )}
              <Grid>
                {shown.map((listing) => (
                  <GadgetListingCard
                    key={listing.id}
                    listing={toGadgetListing(listing)}
                    href={`/gadget/${listing.id}`}
                    unavailable={UNAVAILABLE[listing.status]}
                  />
                ))}
              </Grid>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

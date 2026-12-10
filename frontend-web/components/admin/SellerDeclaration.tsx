"use client";

import React, { useEffect, useState } from "react";
import { listingsApi, type BackendListingDTO } from "@/lib/api";
import { hasListingDetails, ListingDetails } from "@/components/listing/ListingDetails";

/**
 * "What the seller declared" on a dispute, to set beside the buyer's
 * complaint. Orders don't keep a copy of the listing yet (card E7), so this is
 * the listing as it is now. A listing can't be edited while an order on it is
 * open, so it is what the buyer saw when they paid.
 */
export function SellerDeclaration({ listingId }: { listingId?: string }) {
  const [loaded, setLoaded] = useState<{ id: string; listing: BackendListingDTO | null } | null>(null);

  useEffect(() => {
    if (!listingId) return;
    let active = true;
    listingsApi
      .getById(listingId)
      .then((res) => {
        if (active) setLoaded({ id: listingId, listing: res.ok && res.data ? res.data : null });
      })
      .catch(() => active && setLoaded({ id: listingId, listing: null }));
    return () => {
      active = false;
    };
  }, [listingId]);

  if (!listingId) return null;
  const done = loaded?.id === listingId;
  const listing = done ? loaded.listing : null;

  return (
    <div className="border border-ink-faint bg-surface p-5 rounded-card space-y-3">
      <div>
        <h2 className="font-primary text-sm font-bold text-ink">What the seller declared</h2>
        <p className="mt-0.5 text-xs text-ink/65">
          From the listing as it is now; it can&apos;t be edited while an order is open.
        </p>
      </div>
      {!done ? (
        <p className="text-xs text-ink/65">Loading the listing…</p>
      ) : !listing ? (
        <p className="text-xs text-ink/65">The listing couldn&apos;t be loaded.</p>
      ) : hasListingDetails(listing) ? (
        <ListingDetails listing={listing} variant="staff" title="Details" idPrefix="dispute" />
      ) : (
        <p className="text-xs text-ink/65">This listing was published before sellers were asked for these details.</p>
      )}
    </div>
  );
}

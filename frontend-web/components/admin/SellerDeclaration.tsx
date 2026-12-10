"use client";

import React, { useEffect, useState } from "react";
import { listingsApi, type BackendListingDTO, type ListingSnapshotDTO } from "@/lib/api";
import { hasListingDetails, ListingDetails } from "@/components/listing/ListingDetails";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * "What the seller declared" on a dispute, to set beside the buyer's
 * complaint. An order keeps a snapshot of the listing from when the buyer
 * ordered (card E7), and that is shown when the case has one. Older orders
 * have none, so those fall back to the listing as it is now.
 */
export function SellerDeclaration({
  listingId,
  snapshot,
}: {
  listingId?: string;
  snapshot?: ListingSnapshotDTO;
}) {
  const [loaded, setLoaded] = useState<{ id: string; listing: BackendListingDTO | null } | null>(null);

  useEffect(() => {
    if (!listingId || snapshot) return;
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
  }, [listingId, snapshot]);

  if (!listingId && !snapshot) return null;
  const done = loaded !== null && loaded.id === listingId;
  const listing = snapshot ?? (done ? (loaded?.listing ?? null) : null);
  const taken = snapshot ? formatDate(snapshot.takenAt) : "";

  return (
    <div className="border border-ink-faint bg-surface p-5 rounded-card space-y-3">
      <div>
        <h2 className="font-primary text-sm font-bold text-ink">What the seller declared</h2>
        <p className="mt-0.5 text-xs text-ink/65">
          {snapshot
            ? `As listed when the buyer ordered${taken ? ` (${taken})` : ""}.`
            : "From the listing as it is now; it can't be edited while an order is open."}
        </p>
      </div>
      {!snapshot && !done ? (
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

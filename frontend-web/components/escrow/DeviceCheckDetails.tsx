"use client";

import React from "react";
import { type DeviceCheckDTO } from "@/lib/api";
import { ClaimSummary, Ending, ProofPhotos, when } from "@/components/escrow/dispute/parts";

/**
 * The record of the device: the IMEI or serial on the listing and when it
 * was packed, the packing photos, and during a dispute what each side said
 * and sent. What to do next is in the Next step card, not here.
 */
export function DeviceCheckDetails({ check }: { check: DeviceCheckDTO }) {
  const dispute = check.dispute;
  const shipped = Boolean(check.shippedAt || check.packingPhotos.length > 0);
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="text-ink-medium">On the listing</dt>
          <dd className="mt-1">
            <Ending last4={check.listingImeiLast4} />
          </dd>
        </div>
        <div>
          <dt className="text-ink-medium">When it was packed</dt>
          <dd className="mt-1">{shipped ? <Ending last4={check.shippedImeiLast4} /> : <span className="text-ink-medium">Not packed yet</span>}</dd>
        </div>
      </dl>

      {check.packingPhotos.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm text-ink-medium">Packing photos{check.shippedAt ? ` · ${when(check.shippedAt)}` : ""}</p>
          <ProofPhotos photos={check.packingPhotos} label="Packing photo" />
        </div>
      )}

      {(check.waybillPhotos?.length ?? 0) > 0 && (
        <div className="space-y-2">
          <p className="text-sm text-ink-medium">Waybill the seller showed after the cancel</p>
          <ProofPhotos photos={check.waybillPhotos ?? []} label="Waybill photo" />
        </div>
      )}

      {dispute && dispute.status !== "open" && dispute.status !== "evidence_collection" && (
        <ClaimSummary dispute={dispute} evidence={check.evidence || []} role={check.viewerRole} />
      )}

    </div>
  );
}

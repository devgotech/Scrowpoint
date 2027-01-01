import React from "react";
import { BadgeCheck } from "lucide-react";
import type { GadgetListingData } from "@/components/GadgetListingCard";
import { conditionNote, KnownFaults } from "@/components/listing/ListingDetails";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";

/**
 * What the seller says about the gadget, and their notes. Nothing here is
 * checked by Scrowpoint apart from the IMEI's check digit, and the page says so.
 */
export function ListingFacts({ gadget, faults }: { gadget: GadgetListingData; faults?: string[] }) {
  const condition = LISTING_CONDITIONS.find((c) => c.id === gadget.condition);
  const facts: { label: string; value?: string; note?: string; mono?: boolean; verified?: boolean }[] = [
    { label: "Condition", value: condition?.title, note: conditionNote(condition?.description, faults) },
    { label: "Storage", value: gadget.storage },
    { label: "Colour", value: gadget.color },
    { label: "Battery health", value: gadget.batteryHealth ? `${gadget.batteryHealth}%` : undefined },
    {
      label: "IMEI or serial",
      value: gadget.imeiLast4 ? `Ends in ${gadget.imeiLast4}` : undefined,
      note: gadget.imeiVerified ? "A valid IMEI number" : undefined,
      verified: gadget.imeiVerified,
    },
    { label: "Ships from", value: gadget.location },
  ];

  return (
    <div className="space-y-6">
      <section aria-labelledby="facts-title" className="rounded-card border border-ink/15 bg-surface p-5 sm:p-6">
        <h2 id="facts-title" className="font-primary text-xl font-semibold tracking-[-0.02em]">
          About this gadget
        </h2>
        <p className="mt-1 text-sm text-ink-medium">As described by the seller.</p>
        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
          {facts.map((f) => (
            <div key={f.label}>
              <dt className="text-sm text-ink-medium">{f.label}</dt>
              <dd className={f.value ? "mt-0.5 text-base font-medium" : "mt-0.5 text-base text-ink-medium"}>{f.value || "Not given"}</dd>
              {f.note && (
                <dd className={f.verified ? "mt-0.5 flex items-center gap-1 text-sm text-trust-strong" : "mt-0.5 text-sm text-ink-medium"}>
                  {f.verified && <BadgeCheck className="size-4" aria-hidden="true" />}
                  {f.note}
                </dd>
              )}
            </div>
          ))}
        </dl>
        <KnownFaults faults={faults} className="mt-5 rounded-ui bg-state-warning/15 px-4 py-3" />
        <p className="mt-6 border-t border-ink/10 pt-4 text-sm text-ink-medium">
          You check the gadget yourself: it goes straight from the seller to you. Your payment stays in escrow until it reaches you,
          and you have 48 hours to check it. If it isn&apos;t as described, report it before then and the seller isn&apos;t paid.
        </p>
      </section>

      <section aria-labelledby="notes-title" className="rounded-card border border-ink/15 bg-surface p-5 sm:p-6">
        <h2 id="notes-title" className="font-primary text-xl font-semibold tracking-[-0.02em]">
          Seller&apos;s notes
        </h2>
        <p className="mt-2 whitespace-pre-line text-base">
          {gadget.description || <span className="text-ink-medium">The seller hasn&apos;t added notes about this gadget.</span>}
        </p>
      </section>
    </div>
  );
}

import React from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BackendListingDTO } from "@/lib/api";
import { asCategory, LISTING_CONDITIONS } from "@/lib/listingCategories";
import {
  BOX_LABELS,
  FAULT_LABELS,
  MONTHS,
  optionLabel,
  ORIGIN_CHOICES,
  QUESTIONS,
  REPAIR_LABELS,
} from "@/lib/listingDetailsForm";
import { NOT_SURE, specsFor, type SpecDef } from "@/lib/listingSpecs";

/**
 * What the seller declared about a gadget (E6): where it's from, condition,
 * the answers for its type of gadget, faults and repairs. Shown on the listing
 * page and, for mediators, on a dispute. Answers that weren't given are left
 * out, and so are whole sections: a listing from before E6 shows only what it
 * has. A missing list is not the same as "none", so "No faults reported"
 * appears only when the seller said so.
 */

type Row = { label: string; value: string };

/** The listing facts this renders: a live listing, or an order's snapshot of one (E7). */
export type ListingDetailsSource = Partial<Pick<
  BackendListingDTO,
  "category" | "condition" | "storage" | "batteryHealth" | "origin" | "faults" | "repairs" | "inTheBox" | "warrantyUntil" | "specs"
>>;

/** Specs shown in their own rows, in their own place. */
const OWN_ROWS = new Set(["batteryHealth", "accountLock", "networkLockedTo"]);

const UNITS: Record<string, (n: string) => string> = {
  ram: (n) => `${n} GB`,
  screenSizeInches: (n) => `${n} in`,
  sizeMm: (n) => `${n} mm`,
  batteryCycles: (n) => `${n} cycles`,
  batteryHours: (n) => `${n} hours`,
};

const ACCOUNT_LOCK: Record<string, string> = {
  signed_out: "Signed out",
  not_applicable: "Not applicable",
  locked: "Still locked",
};

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function specValue(def: SpecDef, raw: string, specs: Record<string, string>): string {
  if (raw === NOT_SURE) return optionLabel(def.key, raw);
  if (def.kind === "number") return (UNITS[def.key] ?? ((n: string) => n))(raw);
  if (def.kind === "text") return raw;
  if (def.key === "network" && raw === "locked" && specs.networkLockedTo) return `Locked to ${specs.networkLockedTo}`;
  return optionLabel(def.key, raw).replace(/_/g, " ");
}

function warrantyText(listing: ListingDetailsSource): string | undefined {
  const match = /^(\d{4})-(\d{2})$/.exec(listing.warrantyUntil ?? "");
  if (match) {
    const month = MONTHS[Number(match[2]) - 1];
    if (month) return `Until ${month} ${match[1]}`;
  }
  // The seller answered the details questions and gave no warranty.
  return listing.origin ? "None" : undefined;
}

/** The "Details" rows, in reading order, without the unanswered ones. */
export function detailRows(listing: ListingDetailsSource): Row[] {
  const category = asCategory(listing.category?.toLowerCase());
  const specs = listing.specs ?? {};
  const rows: Row[] = [];
  const add = (label: string, value: string | undefined) => {
    if (value) rows.push({ label, value });
  };

  add("Where it's from", ORIGIN_CHOICES.find((o) => o.id === listing.origin)?.title);
  add("Condition", LISTING_CONDITIONS.find((c) => c.id === listing.condition)?.title);
  add("Storage", listing.storage);

  for (const def of specsFor(category)) {
    if (OWN_ROWS.has(def.key)) continue;
    const raw = specs[def.key];
    if (raw) add(QUESTIONS[def.key]?.label ?? sentenceCase(def.label), specValue(def, raw, specs));
  }

  if (listing.batteryHealth && listing.batteryHealth > 0) add("Battery health", `${listing.batteryHealth}%`);
  else if (specs.batteryHealth === NOT_SURE) add("Battery health", "Not shown");

  if (specs.accountLock) add("Account lock", ACCOUNT_LOCK[specs.accountLock] ?? optionLabel("accountLock", specs.accountLock));

  add("Warranty", warrantyText(listing));
  if (listing.inTheBox?.length) {
    add("In the box", listing.inTheBox.map((v) => (v === "other" ? "Other" : (BOX_LABELS[v] ?? v))).join(", "));
  }
  return rows;
}

export function faultLines(faults: string[] | undefined): string[] {
  if (!faults?.length) return [];
  if (faults.length === 1 && faults[0] === "none") return ["No faults reported"];
  return faults.map((f) => (f === "other" ? "Other (see the seller's notes)" : (FAULT_LABELS[f] ?? f)));
}

/** The faults the seller ticked, in words; empty when there are none or they weren't asked. */
export function knownFaults(faults: string[] | undefined): string[] {
  return faultLines((faults ?? []).filter((f) => f !== "none"));
}

/** The condition's description, without "Everything works." once a fault is known. */
export function conditionNote(description: string | undefined, faults: string[] | undefined): string | undefined {
  if (!description || knownFaults(faults).length === 0) return description;
  return description.replace(/\s*Everything works\.$/, "");
}

/** Known faults, said right beside the condition so a buyer can't miss them. */
export function KnownFaults({ faults, className }: { faults: string[] | undefined; className?: string }) {
  const lines = knownFaults(faults);
  if (lines.length === 0) return null;
  return (
    <p className={cn("flex items-start gap-1.5 text-sm font-medium text-ink", className)}>
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-state-warning-strong" aria-hidden="true" />
      <span>Known faults: {lines.join(", ")}</span>
    </p>
  );
}

export function repairLines(repairs: string[] | undefined): string[] {
  if (!repairs?.length) return [];
  if (repairs.length === 1 && repairs[0] === "none") return ["Never repaired"];
  return repairs.map((r) => (r === "other" ? "Other (see the seller's notes)" : (REPAIR_LABELS[r] ?? r)));
}

export function hasListingDetails(listing: ListingDetailsSource): boolean {
  return detailRows(listing).length > 0 || faultLines(listing.faults).length > 0 || repairLines(listing.repairs).length > 0;
}

export interface ListingDetailsProps {
  listing: ListingDetailsSource;
  /** "page" is the public listing page; "staff" is the smaller mediator view; "plain" is the page text without its card, to sit inside another section. */
  variant?: "page" | "staff" | "plain";
  /** Heading for the Details section. */
  title?: string;
  /** Prefix for heading ids, so two on one page don't clash. */
  idPrefix?: string;
}

export function ListingDetails({ listing, variant = "page", title = "Details", idPrefix = "listing" }: ListingDetailsProps) {
  const rows = detailRows(listing);
  const faults = faultLines(listing.faults);
  const repairs = repairLines(listing.repairs);
  if (!rows.length && !faults.length && !repairs.length) return null;

  const staff = variant === "staff";
  const h2 = staff ? "font-primary text-sm font-bold text-ink" : "font-primary text-xl font-semibold tracking-[-0.02em]";
  const h3 = staff ? "font-primary text-xs font-bold text-ink" : "font-primary text-base font-semibold";
  const text = staff ? "text-xs" : "text-base";
  const muted = staff ? "text-ink/65" : "text-ink-medium";
  const list = (items: string[]) => (
    <ul className={`mt-2 list-disc space-y-1 pl-5 ${text}`}>
      {items.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );

  return (
    <section
      aria-labelledby={`${idPrefix}-details-title`}
      className={staff ? "space-y-4" : variant === "plain" ? "space-y-6" : "rounded-card border border-ink/15 bg-surface p-5 sm:p-6 space-y-6"}
    >
      {rows.length > 0 && (
        <div>
          <h2 id={`${idPrefix}-details-title`} className={h2}>
            {title}
          </h2>
          <dl className={`mt-3 divide-y ${staff ? "divide-ink-faint" : "divide-ink/10"} ${text}`}>
            {rows.map((row) => (
              <div key={row.label} className="grid grid-cols-2 gap-x-4 py-2">
                <dt className={muted}>{row.label}</dt>
                <dd className="font-medium">{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {faults.length > 0 && (
        <div>
          <h3 className={h3} id={rows.length ? undefined : `${idPrefix}-details-title`}>
            Faults
          </h3>
          {list(faults)}
        </div>
      )}
      {repairs.length > 0 && (
        <div>
          <h3 className={h3}>Repairs</h3>
          {list(repairs)}
        </div>
      )}
    </section>
  );
}

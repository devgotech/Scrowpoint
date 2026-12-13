"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, Minus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { listingsApi, type BackendListingDTO, type DeviceCheckDTO, type ListingSnapshotDTO, type ListingVideoDTO } from "@/lib/api";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";
import { detailRows, faultLines, repairLines } from "@/components/listing/ListingDetails";
import { caseCard, formatWhen } from "./caseFormat";
import { PhotoThumbs } from "./EvidenceLightbox";
import { ListingVideos } from "./ListingVideos";
import { PrivateImeiPhoto } from "@/components/listing/PrivateImeiPhoto";

type Verdict = "matches" | "differs" | "unknown";

/** "Matches" or "Differs" with an icon, so it never rests on colour. */
function Result({ verdict, unknown = "Can't compare" }: { verdict: Verdict; unknown?: string }) {
  const Icon = verdict === "matches" ? Check : verdict === "differs" ? X : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-sm font-semibold",
        verdict === "matches" && "border-trust-strong/35 bg-trust/10 text-trust-strong",
        verdict === "differs" && "border-state-error-strong/35 bg-state-error/10 text-state-error-strong",
        verdict === "unknown" && "border-ink-faint bg-surface-muted text-ink-medium"
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {verdict === "matches" ? "Matches" : verdict === "differs" ? "Differs" : unknown}
    </span>
  );
}

function Ending({ last4 }: { last4?: string }) {
  return last4 ? (
    <span className="font-semibold tabular-nums tracking-wider text-ink">••••&thinsp;{last4}</span>
  ) : (
    <span className="text-ink-medium">Not recorded</span>
  );
}

interface CompareRow {
  what: string;
  listed: ReactNode;
  found: ReactNode;
  verdict: Verdict;
}

/**
 * The listing the case is judged against: the copy the order kept from when
 * the buyer ordered (card E7), or, for older orders, the listing as it is now.
 */
function useDeclaredListing(listingId?: string, snapshot?: ListingSnapshotDTO) {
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

  const done = Boolean(snapshot) || (loaded !== null && loaded.id === listingId);
  const listing: ListingSnapshotDTO | BackendListingDTO | null = snapshot ?? (done ? (loaded?.listing ?? null) : null);
  return { listing, loading: Boolean(listingId) && !done };
}

function takenOn(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const subhead = "text-sm font-semibold text-ink";

/**
 * What the seller listed, set against what was found. Only facts both sides
 * recorded are compared line by line (the IMEI or serial ending at each step,
 * and the condition on return). Everything else sits side by side: the
 * listing's details, and the buyer's report with the photos taken on the way.
 */
export function ListingVsFound({
  orderId,
  listingId,
  snapshot,
  videos = [],
  check,
  issueLabel,
  buyerEvidenceCount,
}: {
  /** The case's order, for the listing's private IMEI photo. */
  orderId?: string;
  listingId?: string;
  snapshot?: ListingSnapshotDTO;
  /** The listing's inspection video(s), from the case (the snapshot's, or the live listing's on older orders). */
  videos?: ListingVideoDTO[];
  check?: DeviceCheckDTO;
  issueLabel: string;
  buyerEvidenceCount: number;
}) {
  const { listing, loading } = useDeclaredListing(listingId, snapshot);
  const returned = check?.dispute?.returnCheck;
  const listedEnding = listing?.imeiLast4 || check?.listingImeiLast4;
  const listedCondition = LISTING_CONDITIONS.find((c) => c.id === listing?.condition)?.title;

  const rows: CompareRow[] = [];
  if (check) {
    rows.push({
      what: "IMEI or serial, packed by the seller",
      listed: <Ending last4={listedEnding} />,
      found: <Ending last4={check.shippedImeiLast4} />,
      verdict: listedEnding && check.shippedImeiLast4 ? (listedEnding === check.shippedImeiLast4 ? "matches" : "differs") : "unknown",
    });
  }
  if (returned?.notArrived) {
    rows.push({
      what: "Return, as the seller found it",
      listed: <span className="text-ink-medium">Sent back by the buyer</span>,
      found: "Hasn't arrived",
      verdict: "differs",
    });
  } else if (returned) {
    rows.push({
      what: "IMEI or serial, found by the seller on return",
      listed: <Ending last4={listedEnding} />,
      found: <Ending last4={returned.imeiFoundLast4} />,
      // The server compares the full number the seller typed, not only the ending.
      verdict: returned.imeiMatches ? "matches" : "differs",
    });
    rows.push({
      what: "Condition on return, as the seller found it",
      listed: listedCondition ?? <span className="text-ink-medium">Not recorded</span>,
      found: returned.conditionOk ? "As it was sent" : "Not as it was sent",
      verdict: returned.conditionOk ? "matches" : "differs",
    });
  }

  const details = listing ? detailRows(listing) : [];
  const faults = listing ? faultLines(listing.faults) : [];
  const repairs = listing ? repairLines(listing.repairs) : [];
  const listingPhotos = (snapshot?.photos ?? []).map((url, i) => ({ key: `listing-${i}`, url }));
  const steps = check
    ? [
        { label: "Packed by the seller", when: formatWhen(check.shippedAt), photos: check.packingPhotos },
        { label: "Sent back by the buyer", when: formatWhen(check.dispute?.returnShippedAt), photos: check.returnPhotos },
        { label: "Found by the seller on return", when: formatWhen(returned?.checkedAt), photos: check.returnCheckPhotos },
      ].filter((step) => step.photos.length > 0)
    : [];

  return (
    <section aria-labelledby="case-compare-title" className={cn(caseCard, "p-4 sm:p-5")}>
      <h2 id="case-compare-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
        Listing vs what the buyer found
      </h2>
      <p className="mt-0.5 text-sm text-ink-medium">
        Only facts both sides recorded are compared line by line. The rest sits side by side for you to judge.
      </p>

      {rows.length > 0 && (
        <div className="mt-4 overflow-hidden rounded-ui border border-ink-faint">
          <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_8.5rem] gap-3 bg-paper px-4 py-2 text-sm text-ink-medium sm:grid">
            <span>What</span>
            <span>Listing</span>
            <span>Found</span>
            <span>Result</span>
          </div>
          <ul className="divide-y divide-ink-faint">
            {rows.map((row) => (
              <li key={row.what} className="grid grid-cols-2 gap-x-3 gap-y-2 px-4 py-3 text-sm sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_8.5rem] sm:items-center">
                <span className="col-span-2 font-medium text-ink sm:col-span-1">{row.what}</span>
                <span className="min-w-0">
                  <span className="block text-xs text-ink-medium sm:sr-only">Listing</span>
                  {row.listed}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs text-ink-medium sm:sr-only">Found</span>
                  {row.found}
                </span>
                <span className="col-span-2 sm:col-span-1">
                  <span className="sr-only">Result: </span>
                  <Result verdict={row.verdict} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="min-w-0 rounded-ui border border-ink-faint p-4">
          <h3 className={subhead}>What the seller listed</h3>
          <p className="text-xs text-ink-medium">
            {snapshot
              ? `As listed when the buyer ordered${takenOn(snapshot.takenAt) ? ` (${takenOn(snapshot.takenAt)})` : ""}.`
              : "From the listing as it is now; it can't be edited while an order is open."}
          </p>
          {loading ? (
            <p role="status" className="mt-3 text-sm text-ink-medium">
              Loading the listing…
            </p>
          ) : !listing ? (
            <p className="mt-3 text-sm text-ink-medium">
              {listingId ? "The listing couldn't be loaded." : "This case has no listing attached."}
            </p>
          ) : (
            <div className="mt-3 space-y-4">
              {details.length === 0 && faults.length === 0 && repairs.length === 0 && (
                <p className="text-sm text-ink-medium">This listing was published before sellers were asked for these details.</p>
              )}
              {details.length > 0 && (
                <dl className="divide-y divide-ink-faint text-sm">
                  {details.map((row) => (
                    <div key={row.label} className="grid grid-cols-2 gap-x-4 py-2">
                      <dt className="text-ink-medium">{row.label}</dt>
                      <dd className="break-words font-medium text-ink">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {faults.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium text-ink">Faults</h4>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink">
                    {faults.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
              {repairs.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium text-ink">Repairs</h4>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink">
                    {repairs.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
              {listing.description && (
                <div>
                  <h4 className="text-sm font-medium text-ink">Seller&apos;s notes</h4>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{listing.description}</p>
                </div>
              )}
              {listingPhotos.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium text-ink">Listing photos</h4>
                  <PhotoThumbs photos={listingPhotos} label="Listing photo" className="mt-2" />
                </div>
              )}
            </div>
          )}
          {videos.length > 0 && (
            <div className="mt-4">
              <h4 className="text-sm font-medium text-ink">Listing video</h4>
              <p className="text-xs text-ink-medium">The seller&apos;s own inspection video of the gadget.</p>
              <ListingVideos videos={videos} className="mt-2" />
            </div>
          )}
          {orderId && (
            <PrivateImeiPhoto
              source={{ order: orderId }}
              className="mt-4"
              note="The seller's photo of the IMEI or serial screen at listing. Not public; compare it with the number packed and returned."
            />
          )}
        </div>

        <div className="min-w-0 rounded-ui border border-ink-faint p-4">
          <h3 className={subhead}>What the buyer found</h3>
          <p className="text-xs text-ink-medium">In their own words; it isn&apos;t recorded field by field.</p>
          <div className="mt-3 space-y-4">
            <dl className="divide-y divide-ink-faint text-sm">
              <div className="grid grid-cols-2 gap-x-4 py-2">
                <dt className="text-ink-medium">The problem</dt>
                <dd className="font-medium text-ink">{issueLabel}</dd>
              </div>
              <div className="grid grid-cols-2 gap-x-4 py-2">
                <dt className="text-ink-medium">Their evidence</dt>
                <dd className="font-medium text-ink">
                  {buyerEvidenceCount > 0 ? (
                    <a
                      href="#evidence"
                      className="underline decoration-ink/30 underline-offset-4 hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                    >
                      {buyerEvidenceCount} {buyerEvidenceCount === 1 ? "item" : "items"}
                    </a>
                  ) : (
                    "None sent"
                  )}
                </dd>
              </div>
            </dl>
            {steps.map((step) => (
              <div key={step.label}>
                <h4 className="text-sm font-medium text-ink">
                  {step.label}
                  {step.when && <span className="font-normal text-ink-medium tabular-nums"> · {step.when}</span>}
                </h4>
                <PhotoThumbs photos={step.photos} label={step.label} when={step.when} className="mt-2" />
              </div>
            ))}
            {check?.dispute?.returnShippedAt && !steps.some((s) => s.label === "Sent back by the buyer") && (
              <p className="text-sm text-ink-medium tabular-nums">
                The buyer sent the gadget back {formatWhen(check.dispute.returnShippedAt)}.
              </p>
            )}
            {returned?.notes && (
              <div>
                <h4 className="text-sm font-medium text-ink">The seller on the return</h4>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{returned.notes}</p>
              </div>
            )}
            {!check && <p className="text-sm text-ink-medium">No device check was recorded for this order.</p>}
          </div>
        </div>
      </div>
    </section>
  );
}

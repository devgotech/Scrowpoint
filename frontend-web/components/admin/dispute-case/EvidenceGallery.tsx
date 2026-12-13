"use client";

import { useState } from "react";
import { FileWarning, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AdminDisputeCaseDTO, AdminDisputeEvidenceDTO } from "@/lib/api";
import { caseCard, formatWhen, span } from "./caseFormat";
import { EvidenceLightbox, type LightboxItem } from "./EvidenceLightbox";

type GroupKey = "buyer" | "seller" | "tracking" | "staff";

const GROUP_TITLE: Record<GroupKey, string> = {
  buyer: "From the buyer",
  seller: "From the seller",
  tracking: "Tracking and waybill",
  staff: "Added by staff",
};

const GROUP_OWNER: Record<GroupKey, string> = {
  buyer: "Buyer's",
  seller: "Seller's",
  tracking: "Proof of delivery",
  staff: "Staff",
};

interface GalleryItem extends LightboxItem {
  group: GroupKey;
  durationSec?: number;
}

function groupOf(item: AdminDisputeEvidenceDTO): GroupKey {
  if (item.evidenceType === "tracking") return "tracking";
  return item.party === "buyer" || item.party === "seller" ? item.party : "staff";
}

/** Evidence in viewing order: the buyer's, the seller's, proof of delivery, then staff's; oldest first in each. */
function toItems(evidence: AdminDisputeEvidenceDTO[]): GalleryItem[] {
  const order: GroupKey[] = ["buyer", "seller", "tracking", "staff"];
  const counts: Record<string, number> = {};
  return order.flatMap((group) =>
    evidence
      .filter((item) => groupOf(item) === group)
      .map((item) => {
        const video = item.evidenceType === "video";
        const kind = video ? "video" : "photo";
        const n = (counts[`${group}-${kind}`] = (counts[`${group}-${kind}`] ?? 0) + 1);
        const sender = item.party === "buyer" ? "from the buyer" : item.party === "seller" ? "from the seller" : "";
        return {
          id: item.id,
          group,
          kind,
          // Videos play from the smaller 720p copy once it's made; the original stays one click away.
          url: item.unavailable ? "" : item.playbackUrl || item.downloadUrl || "",
          poster: item.posterUrl,
          originalUrl: !item.unavailable && item.playbackUrl ? item.downloadUrl : undefined,
          title:
            group === "tracking"
              ? `Proof of delivery ${n}${sender ? ` (${sender})` : ""}`
              : `${GROUP_OWNER[group]} ${kind} ${n}`,
          when: formatWhen(item.createdAt),
          note: item.description || "No description.",
          unavailableReason:
            item.unavailable || !item.downloadUrl ? item.unavailableReason || "This file couldn't be opened." : undefined,
          durationSec: item.durationSec,
        } satisfies GalleryItem;
      })
  );
}

function clock(seconds?: number) {
  if (!seconds || seconds <= 0) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Whether the buyer's 24 hours for evidence are still running, and how much arrived inside them. */
function windowLine(c: AdminDisputeCaseDTO | undefined, evidence: AdminDisputeEvidenceDTO[], now: number): string | null {
  const deadline = c?.evidenceDeadline ? Date.parse(c.evidenceDeadline) : NaN;
  if (!c || Number.isNaN(deadline)) return null;
  const fromBuyer = evidence.filter((item) => item.party === "buyer");
  const inTime = fromBuyer.filter((item) => {
    const sent = Date.parse(item.createdAt);
    return Number.isNaN(sent) || sent <= deadline;
  }).length;
  const late = fromBuyer.length - inTime;
  const items = `${inTime} ${inTime === 1 ? "item" : "items"}`;
  const collecting = c.status === "open" || c.status === "evidence_collection";
  if (collecting && deadline > now) return `Buyer's 24 h window: open, closes in ${span(deadline - now)} · ${items} so far`;
  return `Buyer's 24 h window: closed, ${items} in time${late > 0 ? `, ${late} after it closed` : ""}`;
}

/**
 * Everything both sides sent, grouped by who sent it. Photos are thumbnails
 * and videos carry a play badge; any of them opens the full-screen viewer.
 * On phones each group is a row to swipe through.
 */
export function EvidenceGallery({
  evidence,
  dispute,
  issueType,
  now,
}: {
  evidence: AdminDisputeEvidenceDTO[];
  dispute?: AdminDisputeCaseDTO;
  issueType: string;
  now: number;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const items = toItems(evidence);
  const groups = (["buyer", "seller", "tracking", "staff"] as GroupKey[])
    .map((key) => ({ key, items: items.filter((item) => item.group === key) }))
    .filter((group) => group.items.length > 0);
  const line = windowLine(dispute, evidence, now);

  return (
    <section id="evidence" aria-labelledby="case-evidence-title" className={cn(caseCard, "p-4 sm:p-5")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="case-evidence-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
          Evidence
          <span className="font-secondary text-sm font-normal text-ink-medium tabular-nums"> · {items.length}</span>
        </h2>
        {line && <p className="text-sm text-ink-medium tabular-nums">{line}</p>}
      </div>

      {groups.length === 0 ? (
        <p className="mt-4 rounded-ui bg-paper px-4 py-6 text-center text-sm text-ink-medium">
          {issueType === "not_received"
            ? "No evidence yet. There's nothing to film for a parcel that never came; proof of delivery from the seller answers it."
            : "No evidence has been sent for this dispute."}
        </p>
      ) : (
        <div className="mt-4 space-y-5">
          {groups.map((group) => (
            <div key={group.key}>
              <h3 className="text-sm font-semibold text-ink">
                {GROUP_TITLE[group.key]}
                <span className="font-normal text-ink-medium tabular-nums"> · {group.items.length}</span>
              </h3>
              <ul className="-mx-4 mt-2 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4 pb-2 sm:mx-0 sm:grid sm:snap-none sm:grid-cols-3 sm:overflow-visible sm:px-0 sm:pb-0 xl:grid-cols-4">
                {group.items.map((item) => {
                  const at = items.indexOf(item);
                  const length = clock(item.durationSec);
                  const thumb = item.kind === "video" ? item.poster : item.url;
                  return (
                    <li key={item.id} className="w-40 shrink-0 snap-start sm:w-auto">
                      <button
                        type="button"
                        onClick={() => setIndex(at)}
                        aria-label={`Open ${item.title}${item.when ? `, sent ${item.when}` : ""}`}
                        className="group block w-full rounded-ui text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
                      >
                        <span className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-ui border border-ink-faint bg-surface-muted text-ink-medium transition-[border-color] group-hover:border-ink/50 motion-reduce:transition-none">
                          {item.unavailableReason ? (
                            <span className="flex flex-col items-center gap-1 px-2 text-center text-xs">
                              <FileWarning className="size-5" aria-hidden="true" />
                              File unavailable
                            </span>
                          ) : thumb ? (
                            // Short-lived private link; next/image can't optimise it.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={thumb} alt="" loading="lazy" className="size-full object-cover" />
                          ) : (
                            <span className="size-full bg-ink" />
                          )}
                          {item.kind === "video" && !item.unavailableReason && (
                            <>
                              <span className="absolute inset-0 flex items-center justify-center">
                                <span className="flex size-11 items-center justify-center rounded-full bg-ink/80 text-surface ring-1 ring-surface/40">
                                  <Play className="size-5 translate-x-px fill-current" aria-hidden="true" />
                                </span>
                              </span>
                              <span className="absolute bottom-1.5 left-1.5 rounded-full bg-ink/80 px-2 py-0.5 text-xs font-semibold text-surface tabular-nums">
                                Video{length ? ` · ${length}` : ""}
                              </span>
                            </>
                          )}
                        </span>
                        <span className="mt-1.5 block text-sm font-medium leading-snug text-ink">
                          {item.title}
                        </span>
                        <span className="block text-xs text-ink-medium tabular-nums">{item.when ? `Sent ${item.when}` : ""}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

      <EvidenceLightbox items={items} index={index} onIndexChange={setIndex} onClose={() => setIndex(null)} />
    </section>
  );
}

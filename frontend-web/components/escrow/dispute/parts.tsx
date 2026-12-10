"use client";

import React from "react";
import {
  Image as ImageIcon,
  Video,
} from "lucide-react";
import {
  type DeviceCheckDTO,
  type PartialRefundOfferDTO,
  type DisputeEvidenceItemDTO,
  type ProofPhotoDTO,
} from "@/lib/api";

export const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-NG", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })
    : "";

export const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 2 }).format(amount);

export const collapse = (value: string) => value.trim().replace(/\s+/g, " ");

export const inputClass =
  "h-12 w-full rounded-ui border border-ink/30 bg-surface px-4 text-base text-ink placeholder:text-ink/50 focus:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink";
export const labelClass = "text-sm font-medium text-ink";
export const primaryButton =
  "inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-surface transition-colors hover:bg-ink/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:opacity-45";
export const secondaryButton =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-ink/45 bg-surface px-5 text-sm font-semibold text-ink transition-colors hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:opacity-45";

export function Ending({ last4 }: { last4?: string }) {
  if (!last4) return <span className="text-ink/55">not recorded</span>;
  return (
    <span className="font-mono font-bold text-ink tracking-wider">
      ••••&thinsp;{last4}
    </span>
  );
}

/** Thumbnails of proof photos; each opens full size in a new tab. */
export function ProofPhotos({ photos, label }: { photos: ProofPhotoDTO[]; label: string }) {
  if (photos.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2" aria-label={label}>
      {photos.map((photo, index) =>
        photo.url ? (
          <a
            key={photo.key}
            href={photo.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block h-16 w-16 overflow-hidden border border-ink-faint rounded-ui bg-paper hover:border-ink"
          >
            {/* Short-lived private storage link. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt={`${label} ${index + 1}`} className="h-full w-full object-cover" />
          </a>
        ) : (
          <div
            key={photo.key}
            className="flex h-16 w-16 items-center justify-center border border-dashed border-ink-faint rounded-ui bg-paper font-mono text-caption text-ink/50 text-center px-1"
          >
            Photo {index + 1}
          </div>
        )
      )}
    </div>
  );
}

export function Note({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "good" | "warn" }) {
  const toneClass =
    tone === "good"
      ? "border-trust-strong/30 bg-trust/10"
      : tone === "warn"
      ? "border-state-warning/50 bg-state-warning/10"
      : "border-ink/10 bg-paper";
  return <div className={`space-y-2 rounded-card border p-4 ${toneClass}`}>{children}</div>;
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-state-error-strong">
      {error}
    </p>
  );
}

/** How a dispute's issue type reads to a person (same as the API's). */
export const ISSUE_LABELS: Record<string, string> = {
  not_as_described: "Not as described",
  dead_on_arrival: "Doesn't turn on",
  hardware_defect: "Hardware fault",
  transit_damage: "Damaged in delivery",
  counterfeit: "Counterfeit, locked or blacklisted",
  not_received: "Never arrived",
};

/** Shortest reason a seller can give for contesting (the API's rule). */
export const MIN_CONTEST_LENGTH = 10;

/** One side's evidence: links that open in a new tab. */
export function EvidenceLinks({ items, label }: { items: DisputeEvidenceItemDTO[]; label: string }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {items.map((item, index) => {
        const kind =
          item.evidenceType === "video" ? "Video" : item.evidenceType === "tracking" ? "Proof of delivery" : "Photo";
        const name = `${kind} ${index + 1}`;
        return (
          <li key={`${item.createdAt}-${index}`}>
            {item.url ? (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-ui border border-ink/20 bg-surface px-3 text-sm font-medium text-ink hover:border-ink"
              >
                {item.evidenceType === "video" ? <Video className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
                {name}
              </a>
            ) : (
              <span className="inline-flex min-h-11 items-center rounded-ui border border-dashed border-ink/20 px-3 text-sm text-ink-medium">
                {name}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What the buyer reported, what they sent, and the seller's answer. */
export function ClaimSummary({
  dispute,
  evidence,
  role,
}: {
  dispute: NonNullable<DeviceCheckDTO["dispute"]>;
  evidence: DisputeEvidenceItemDTO[];
  role: DeviceCheckDTO["viewerRole"];
}) {
  const buyerEvidence = evidence.filter((item) => item.party === "buyer");
  const sellerEvidence = evidence.filter((item) => item.party === "seller");
  const issue = ISSUE_LABELS[dispute.issueType] || "A problem with the order";
  return (
    <div className="space-y-3">
      <Note>
        <p className={labelClass}>{role === "buyer" ? "Your report" : "The buyer's report"}</p>
        <p className="font-primary text-sm font-bold text-ink">{issue}</p>
        {dispute.buyerNotes && (
          <p className="text-sm text-ink/80 leading-relaxed whitespace-pre-line">
            &ldquo;{dispute.buyerNotes}&rdquo;
          </p>
        )}
        {buyerEvidence.length > 0 ? (
          <EvidenceLinks items={buyerEvidence} label="The buyer's evidence" />
        ) : (
          dispute.issueType === "not_received" && (
            <p className="text-sm text-ink/65">
              Nothing to film for a parcel that never came. Proof of delivery answers it.
            </p>
          )
        )}
      </Note>
      {(dispute.sellerResponseNotes || sellerEvidence.length > 0) && (
        <Note>
          <p className={labelClass}>{role === "seller" ? "Your response" : "The seller's response"}</p>
          {dispute.sellerResponseNotes && (
            <p className="text-sm text-ink/80 leading-relaxed whitespace-pre-line">
              &ldquo;{dispute.sellerResponseNotes}&rdquo;
            </p>
          )}
          <EvidenceLinks items={sellerEvidence} label="The seller's evidence" />
        </Note>
      )}
    </div>
  );
}

/** Seller: accept a return or contest the claim, with photos. */
/** "The buyer declined the seller's offer of ₦40,000", from the viewer's side. */
export function offerEndedText(offer: PartialRefundOfferDTO, role: string): string {
  const what = `${offer.from === "mediator" ? "the mediator's suggestion" : "the seller's offer"} of ${naira(offer.amount)}`;
  if (offer.status === "expired") return `Nobody settled ${what} in 48 hours`;
  const who = offer.declinedBy === role ? "You" : `The ${offer.declinedBy || "buyer"}`;
  return `${who} declined ${what}`;
}

/** A ruling for one side, in words. */
export function rulingInWords(outcome: string | undefined, amount: number, fee: boolean, role: string): string {
  const buyer = role === "buyer";
  switch (outcome) {
    case "refund_buyer":
      return buyer
        ? `Full refund to you${fee ? ", including our fee" : ""}`
        : `Full refund to the buyer${fee ? ", including our fee" : ""}`;
    case "release_to_seller":
      return buyer ? "The payment is released to the seller" : "The payment is released to you";
    case "split":
      return buyer
        ? `${naira(amount)} back to you; you keep the device`
        : `${naira(amount)} back to the buyer, who keeps the device; you get the rest`;
  }
  return "Decided";
}

export type DisputeView = NonNullable<DeviceCheckDTO["dispute"]>;

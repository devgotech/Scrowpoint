"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { AdminDisputeCaseDTO, DisputeTimelineItemDTO } from "@/lib/api";
import { formatMoney, formatWhen } from "@/components/admin/list/format";

/** Wording, formatting and small hooks shared by the dispute case screen. */

/** The one card on the case screen: white, a hairline border, 12px corners. */
export const caseCard = "rounded-xl border border-ink-faint bg-surface";

export const STATUS_LABELS: Record<AdminDisputeCaseDTO["status"], string> = {
  open: "Open",
  evidence_collection: "Collecting evidence",
  seller_review: "Waiting for the seller",
  admin_mediation: "Ready for a ruling",
  resolved: "Ruled",
  appealed: "Appealed",
};

export const OUTCOME_LABELS: Record<NonNullable<AdminDisputeCaseDTO["mediationOutcome"]>, string> = {
  refund_buyer: "refund the buyer",
  release_to_seller: "release to the seller",
  split: "partial refund (the buyer kept the gadget)",
  partial_refund: "both sides agreed a partial refund and the buyer kept the gadget",
};

/** Plain wording for the case history; anything else shows the server's text. */
export const TIMELINE_LABELS: Record<string, string> = {
  DISPUTE_OPENED: "The buyer opened the dispute. The payment is on hold.",
  EVIDENCE_FINALIZED: "The buyer finished adding evidence.",
  EVIDENCE_WINDOW_ENDED: "The 24 hours for evidence ended; the buyer's evidence went to the seller.",
  EVIDENCE_MISSED: "The buyer added no evidence in 24 hours; the dispute was closed for the seller.",
  ACCEPTED_FAULT: "The seller accepted the claim; the buyer sends the gadget back.",
  ACCEPTED_NOT_RECEIVED: "The seller agreed it never arrived; the buyer is refunded in full.",
  RETURN_MISSED: "The buyer didn't send the gadget back in 72 hours; the dispute was closed for the seller.",
  RELEASE_FAILED: "Paying the seller failed; the dispute stays open and it's tried again.",
  DENIED_FAULT: "The seller disputed the claim; it goes to a mediator.",
  SELLER_NO_RESPONSE: "The seller didn't respond within 24 hours; it goes to a mediator.",
  RETURN_SHIPPED: "The buyer sent the gadget back.",
  RETURN_ACCEPTED: "The seller confirmed the returned gadget; the buyer is refunded.",
  RETURN_REJECTED: "The seller rejected the returned gadget; it goes to a mediator.",
  CASE_ASSIGNED: "Case assigned to a mediator.",
  CASE_UNASSIGNED: "Case unassigned.",
  CASE_ESCALATED: "Escalated to a senior mediator.",
  RULING_PROPOSED: "A ruling was proposed, waiting for a senior mediator's approval.",
  RULING_SENT_BACK: "A senior mediator sent the proposed ruling back.",
  RULING_APPROVED: "A senior mediator approved the ruling.",
  VERDICT_ISSUED: "Ruling recorded. The money moves in 24 hours unless either side appeals.",
  RULING_SETTLED: "The ruling was carried out: the money moved.",
  SETTLEMENT_FAILED: "Moving the ruling's money failed; it's retried automatically.",
  VERDICT_ROLLED_BACK: "The ruling's payment failed, so it was undone. The case can be ruled on again.",
  APPEAL_FILED: "An appeal was filed.",
  APPEAL_UPHELD: "The appeal was turned down; the ruling stands.",
  APPEAL_OVERTURNED: "The appeal was accepted; the ruling was overturned.",
  REFUND_FAILED: "A refund failed and needs attention.",
  PARTIAL_REFUND_OFFERED: "The seller offered part of the price back if the buyer keeps the gadget.",
  PARTIAL_REFUND_SUGGESTED: "The mediator suggested part of the price back; both sides were asked to accept.",
  PARTIAL_REFUND_ACCEPTED_BY_ONE: "One side accepted the suggestion; waiting for the other.",
  PARTIAL_REFUND_ACCEPTED: "Both sides accepted; the buyer keeps the gadget and the agreed amount is refunded.",
  PARTIAL_REFUND_DECLINED: "The offer was declined, so a mediator decides.",
  PARTIAL_REFUND_EXPIRED: "Nobody settled the offer in 48 hours, so a mediator decides.",
};

const EVIDENCE_NOUNS: Record<string, [string, string]> = {
  photo: ["photo", "photos"],
  video: ["video", "videos"],
  tracking: ["tracking proof", "tracking proofs"],
};

/**
 * One case-history line: an evidence upload in plain words ("The buyer added
 * 2 photos."), else the label above, else the server's text. The server's
 * evidence line ("Uploaded photo evidence: <type>: <what they wrote>") is
 * never shown: the reason has its own label and the description is shown
 * with what each side said.
 */
export function timelineText(item: DisputeTimelineItemDTO, count = 1): string {
  if (item.action === "EVIDENCE_SUBMITTED") {
    const type = /^Uploaded (\w+) evidence/.exec(item.description)?.[1] ?? "";
    const [one, many] = EVIDENCE_NOUNS[type] ?? ["file", "files"];
    const who = item.actor === "buyer" || item.actor === "seller" ? `The ${item.actor}` : "Someone";
    return `${who} added ${count === 1 ? `a ${one}` : `${count} ${many}`}.`;
  }
  return TIMELINE_LABELS[item.action] ?? item.description;
}

/**
 * The case history with back-to-back uploads of the same kind by the same
 * side folded into one line, each with how many it covers.
 */
export function foldTimeline(timeline: DisputeTimelineItemDTO[]): { item: DisputeTimelineItemDTO; count: number }[] {
  const out: { item: DisputeTimelineItemDTO; count: number }[] = [];
  const kind = (t: DisputeTimelineItemDTO) =>
    t.action === "EVIDENCE_SUBMITTED" ? `${t.actor}:${/^Uploaded (\w+) evidence/.exec(t.description)?.[1] ?? ""}` : null;
  for (const item of timeline) {
    const last = out[out.length - 1];
    const k = kind(item);
    if (last && k !== null && kind(last.item) === k) last.count += 1;
    else out.push({ item, count: 1 });
  }
  return out;
}

/** ₦862,500 */
export const formatNaira = (val: number) => formatMoney(val);

/** "9 Dec, 14:14"; one helper for every staff page (components/admin/list/format.ts). */
export { formatWhen };

/** A length of time in the largest unit that fits: "45 min", "14 h", "3 d". */
export function span(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** "3 h ago", "2 d ago", "just now". */
export function ago(iso: string | undefined, now: number): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const passed = now - ms;
  return passed < 60_000 ? "just now" : `${span(passed)} ago`;
}

/** The time now, refreshed on its own so countdowns move. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Whether a CSS media query matches; false on the server and on the first paint. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}

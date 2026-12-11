"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { AdminDisputeCaseDTO } from "@/lib/api";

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

export const formatNaira = (val: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  }).format(val);

/** "9 Dec, 14:14"; empty for a missing or bad date. */
export const formatWhen = (iso?: string) => {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  // Fixed day-month order and a 24-hour clock, like the rest of the staff pages,
  // whatever the browser's own locale is.
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
};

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

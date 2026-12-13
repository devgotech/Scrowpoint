"use client";

import React from "react";
import Link from "next/link";
import { Clock, Eye } from "lucide-react";
import { StatusChip } from "@/components/ui/status-chip";
import { deadlineDate } from "@/components/escrow/NextStepCard";
import type { EscrowState } from "@/components/EscrowTrackerStepper";

/**
 * What staff see in place of the Next step card: a plain read of where the
 * order stands, who is on each side, and a way to the dispute case. It has
 * no buttons that change the order.
 */

const STAND: Partial<Record<EscrowState, { title: string; body: string }>> = {
  pending_payment: {
    title: "Waiting for the buyer to pay",
    body: "Nothing is held yet. An unpaid order is cancelled 24 hours after it was placed.",
  },
  funds_held: { title: "Paid, waiting for the seller to send it", body: "The buyer's payment is held." },
  cancel_pending: {
    title: "The seller missed the time to send it",
    body: "The buyer is refunded unless they choose to keep the order.",
  },
  in_transit: { title: "On its way to the buyer", body: "The payment stays held until the buyer has checked it." },
  inspection_period: { title: "The buyer is checking it", body: "The payment stays held while they check it." },
  disputed: { title: "A problem is being looked at", body: "The money stays held until a mediator decides." },
  completed: { title: "Finished: the seller was paid", body: "The order is settled." },
  released_manual: { title: "Finished: the seller was paid", body: "The order is settled." },
  refunded: { title: "Finished: the buyer was refunded", body: "The order is closed." },
  cancelled: { title: "Cancelled", body: "The order was cancelled." },
};

export function StaffOrderCard({
  state,
  buyerName,
  sellerName,
  deadline,
  disputeId,
}: {
  state: EscrowState;
  buyerName: string;
  sellerName: string;
  /** The date that matters in this stage, if there is one. */
  deadline?: { label: string; at: string } | null;
  /** The open dispute's case ID, when there is one. */
  disputeId?: string;
}) {
  const stand = STAND[state] ?? { title: "Order", body: "" };
  return (
    <section aria-labelledby="staff-order-title" className="rounded-card border border-ink/15 bg-surface p-5 shadow-soft-md sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-medium">Where it stands</p>
        <StatusChip tone="slate" icon={Eye} size="sm">
          Staff view · read only
        </StatusChip>
      </div>
      <h2 id="staff-order-title" className="mt-3 font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-[1.75rem]">
        {stand.title}
      </h2>
      {stand.body && <p className="mt-2 max-w-prose text-base leading-relaxed text-ink-medium">{stand.body}</p>}

      {deadline && (
        <p className="mt-4 inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-ui bg-paper px-3 py-2 text-sm text-ink">
          <Clock className="size-4 shrink-0" aria-hidden="true" />
          <span>
            {deadline.label} <span className="font-semibold">{deadlineDate(deadline.at)}</span>
          </span>
        </p>
      )}

      <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
        <dt className="text-ink-medium">Buyer</dt>
        <dd className="font-medium">{buyerName}</dd>
        <dt className="text-ink-medium">Seller</dt>
        <dd className="font-medium">{sellerName}</dd>
      </dl>

      {disputeId && (
        <p className="mt-5 border-t border-ink/10 pt-4 text-sm">
          <Link
            href={`/admin/disputes/${encodeURIComponent(disputeId)}`}
            className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            Open the dispute case
          </Link>
        </p>
      )}
    </section>
  );
}

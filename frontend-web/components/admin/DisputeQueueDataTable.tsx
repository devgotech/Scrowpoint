"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, Clock, Scale } from "lucide-react";
import { cn } from "@/lib/utils";
import { SENIOR_FLAG_LABELS, type SeniorFlag } from "@/lib/api";

/**
 * DisputeQueueDataTable (Phase 6 §2 - Dispute Triage)
 *
 * The staff dispute queue: each open case with the gadget, the reported
 * issue, the two sides, the money held, where the case is and how long is
 * left. Cases waiting on staff come first, then the nearest deadline.
 */

export interface DisputeQueueRecord {
  id: string;
  orderId: string;
  gadget: string;
  /** The reported issue in words. */
  issue: string;
  /** What the buyer wrote, if anything. */
  buyerNotes?: string;
  buyerName: string;
  sellerName: string;
  currency: string;
  amountHeld: number;
  /** Where the case is, in words. */
  stage: string;
  waitingOn?: "buyer" | "seller" | "staff";
  /** Deadline of the current stage (ISO), if it has one. */
  dueAt?: string;
  /** When the case was opened (ISO). */
  openedAt: string;
  assigneeName?: string;
  /** Why the case needs a senior mediator. */
  flags?: SeniorFlag[];
  /** Flagged, a ruling to approve, or an appeal for a senior. */
  needsSenior?: boolean;
}

const HOUR = 3_600_000;

function hoursFromNow(h: number) {
  return new Date(Date.now() + h * HOUR).toISOString();
}

const NO_CASES: DisputeQueueRecord[] = [];

/** Component sandbox only. Never used as a fallback for real data. */
export const SAMPLE_DISPUTE_QUEUE: DisputeQueueRecord[] = [
  {
    id: "9b1f2c4a-0000-4000-8000-000000000101",
    orderId: "3c7d9e21-0000-4000-8000-000000009421",
    gadget: "Apple iPhone 14 Pro Max 256GB",
    issue: "Not as described",
    buyerNotes: "Battery health is 78%, the listing said 97%.",
    buyerName: "Adeola Fashola",
    sellerName: "Chidi Tech Hub",
    currency: "NGN",
    amountHeld: 862_500,
    stage: "Needs a decision (seller didn't answer)",
    waitingOn: "staff",
    openedAt: hoursFromNow(-30),
    assigneeName: "Ngozi (mediator)",
  },
  {
    id: "9b1f2c4a-0000-4000-8000-000000000102",
    orderId: "3c7d9e21-0000-4000-8000-000000009104",
    gadget: "Apple MacBook Air M2 512GB",
    issue: "Damaged in delivery",
    buyerName: "Emeka Okafor",
    sellerName: "Zainab Mobile Deals",
    currency: "NGN",
    amountHeld: 690_200,
    stage: "Waiting for the seller",
    waitingOn: "seller",
    dueAt: hoursFromNow(3.2),
    openedAt: hoursFromNow(-21),
  },
  {
    id: "9b1f2c4a-0000-4000-8000-000000000103",
    orderId: "3c7d9e21-0000-4000-8000-000000008812",
    gadget: "Google Pixel 7 Pro 128GB",
    issue: "Doesn't turn on",
    buyerName: "Fatima Bello",
    sellerName: "Adeola Tech Hub",
    currency: "NGN",
    amountHeld: 325_400,
    stage: "Buyer adding evidence",
    waitingOn: "buyer",
    dueAt: hoursFromNow(40),
    openedAt: hoursFromNow(-8),
  },
];

export interface DisputeQueueDataTableProps {
  cases?: DisputeQueueRecord[];
  onSelectCase?: (caseId: string) => void;
  className?: string;
}

/** Cases waiting on staff first, then the nearest deadline, then the oldest. */
function triageOrder(a: DisputeQueueRecord, b: DisputeQueueRecord) {
  const staffA = a.waitingOn === "staff" ? 0 : 1;
  const staffB = b.waitingOn === "staff" ? 0 : 1;
  if (staffA !== staffB) return staffA - staffB;
  const dueA = a.dueAt ? Date.parse(a.dueAt) : Infinity;
  const dueB = b.dueAt ? Date.parse(b.dueAt) : Infinity;
  if (dueA !== dueB) return dueA - dueB;
  return Date.parse(a.openedAt) - Date.parse(b.openedAt);
}

function span(ms: number) {
  const mins = Math.max(0, Math.round(ms / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m`;
}

/** "3h 12m left", "Overdue by 2h 05m" or, without a deadline, "Open 1d 6h". */
function timing(c: DisputeQueueRecord, now: number) {
  if (c.dueAt) {
    const left = Date.parse(c.dueAt) - now;
    if (left <= 0) return { text: `Overdue by ${span(-left)}`, tone: "urgent" as const };
    return { text: `${span(left)} left`, tone: left < 4 * HOUR ? ("urgent" as const) : ("normal" as const) };
  }
  const age = now - Date.parse(c.openedAt);
  return {
    text: `Open ${span(age)}`,
    tone: c.waitingOn === "staff" && age > 24 * HOUR ? ("urgent" as const) : ("normal" as const),
  };
}

const WAITING_LABEL: Record<string, string> = {
  buyer: "Waiting on buyer",
  seller: "Waiting on seller",
  staff: "Waiting on us",
};

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: currency || "NGN",
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString("en-NG")}`;
  }
}

function shortId(id: string) {
  return id.slice(0, 8).toUpperCase();
}

export function DisputeQueueDataTable({
  cases = NO_CASES,
  onSelectCase,
  className,
}: DisputeQueueDataTableProps) {
  // Countdowns move on their own once a minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const sorted = useMemo(() => [...cases].sort(triageOrder), [cases]);
  const needUs = cases.filter((c) => c.waitingOn === "staff").length;

  return (
    <div className={cn("border border-ink-faint bg-surface overflow-hidden rounded-card", className)}>
      <div className="flex items-center justify-between gap-3 p-5 border-b border-ink-faint">
        <div>
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-ink" />
            <h2 className="font-primary text-base font-bold text-ink tracking-[-0.03em]">Dispute queue</h2>
          </div>
          <p className="font-secondary text-xs text-ink/65 mt-0.5">
            Cases waiting on us come first, then the nearest deadline.
          </p>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          {needUs > 0 && (
            <span className="font-mono text-meta uppercase tracking-[0.12em] bg-state-error/15 text-state-error-strong border border-state-error/30 px-2.5 py-1 font-bold">
              {needUs} waiting on us
            </span>
          )}
          <span className="font-mono text-meta uppercase tracking-[0.12em] bg-paper border border-ink-faint px-2.5 py-1 font-bold text-ink">
            {cases.length} open {cases.length === 1 ? "case" : "cases"}
          </span>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="p-8 text-center text-xs font-secondary text-ink/60">No open disputes.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-ink-faint bg-paper font-mono text-caption uppercase tracking-[0.15em] font-bold text-ink/60">
                <th className="p-3.5">Case</th>
                <th className="p-3.5">Device &amp; issue</th>
                <th className="p-3.5">Parties</th>
                <th className="p-3.5">Held</th>
                <th className="p-3.5">Stage</th>
                <th className="p-3.5 text-right">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-faint">
              {sorted.map((c) => {
                const t = timing(c, now);
                return (
                  <tr key={c.id} className="hover:bg-paper transition-colors">
                    <td className="p-3.5 align-top">
                      <span className="font-mono font-bold text-ink block">#{shortId(c.id)}</span>
                      <span className="font-mono text-caption text-ink/60 block">Order {shortId(c.orderId)}</span>
                      <span className="font-secondary text-caption text-ink/55 block mt-0.5">
                        {c.assigneeName ? `With ${c.assigneeName}` : "Not assigned"}
                      </span>
                    </td>

                    <td className="p-3.5 align-top max-w-xs">
                      <span className="font-primary font-bold text-ink tracking-[-0.02em] block truncate" title={c.gadget}>
                        {c.gadget}
                      </span>
                      <span className="font-secondary text-meta text-state-error-strong block">{c.issue}</span>
                      {c.buyerNotes && (
                        <span className="font-secondary text-meta text-ink/60 block truncate" title={c.buyerNotes}>
                          &ldquo;{c.buyerNotes}&rdquo;
                        </span>
                      )}
                    </td>

                    <td className="p-3.5 align-top">
                      <span className="font-medium text-ink block">B: {c.buyerName}</span>
                      <span className="font-secondary text-meta text-ink/65 block">S: {c.sellerName}</span>
                    </td>

                    <td className="p-3.5 align-top font-mono font-bold text-ink text-sm whitespace-nowrap">
                      {money(c.amountHeld, c.currency)}
                    </td>

                    <td className="p-3.5 align-top">
                      <span className="font-secondary font-medium text-ink block">{c.stage}</span>
                      {c.needsSenior && (
                        <span
                          className="mt-1 inline-block font-mono text-caption uppercase tracking-wider bg-accent-orange/15 text-ink px-1.5 py-0.5 rounded-ui"
                          title={(c.flags ?? []).map((f) => SENIOR_FLAG_LABELS[f] ?? f).join(", ") || undefined}
                        >
                          Senior{c.flags && c.flags.length > 0 ? `: ${SENIOR_FLAG_LABELS[c.flags[0]] ?? c.flags[0]}` : ""}
                        </span>
                      )}
                      {c.waitingOn && (
                        <span className="font-mono text-caption uppercase tracking-wider text-ink/55 block">
                          {WAITING_LABEL[c.waitingOn]}
                        </span>
                      )}
                      <span
                        className={cn(
                          "mt-1 inline-flex items-center gap-1 font-mono text-caption font-bold px-2 py-0.5 border",
                          t.tone === "urgent"
                            ? "bg-state-error/15 text-state-error-strong border-state-error/30"
                            : "bg-paper text-ink/70 border-ink-faint"
                        )}
                        title={c.dueAt ? `Due ${new Date(c.dueAt).toLocaleString("en-NG")}` : undefined}
                      >
                        <Clock className="h-3 w-3" />
                        <span>{t.text}</span>
                      </span>
                    </td>

                    <td className="p-3.5 align-top text-right">
                      <button
                        type="button"
                        onClick={() => onSelectCase?.(c.id)}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-ink text-white hover:bg-accent-orange font-mono text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <span>Inspect</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default DisputeQueueDataTable;

"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, ChevronRight, Clock, Flag } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SENIOR_FLAG_LABELS, type SeniorFlag } from "@/lib/api";

/**
 * DisputeQueueDataTable (Phase 6 §2 - Dispute Triage)
 *
 * The staff dispute queue: each open case with the gadget, the reported
 * issue, the two sides, the money held, where the case is and how long is
 * left. Cases waiting on staff come first, then the nearest deadline.
 * A row of chips narrows the list. Phones get cards in the same order; the
 * table shows from 768px.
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
  /** Where a case opens. With it, rows and cards are real links. */
  caseHref?: (caseId: string) => string;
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

/** "3h 12m left", "Past its deadline by 2h 05m" or, without a deadline, "Open 1d 6h". */
function timing(c: DisputeQueueRecord, now: number) {
  if (c.dueAt) {
    const left = Date.parse(c.dueAt) - now;
    if (left <= 0) return { text: `Past its deadline by ${span(-left)}`, tone: "urgent" as const };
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

type QueueFilter = "all" | "us" | "them" | "senior";

/** How long is left, as a pill: a clock normally, a warning sign when it's urgent or late. */
function TimingPill({ c, now }: { c: DisputeQueueRecord; now: number }) {
  const t = timing(c, now);
  const Icon = t.tone === "urgent" ? AlertTriangle : Clock;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-sm font-semibold tabular-nums",
        t.tone === "urgent"
          ? "border-state-error-strong/40 bg-state-error/10 text-state-error-strong"
          : "border-ink-faint bg-surface-muted text-ink"
      )}
      title={c.dueAt ? `Due ${new Date(c.dueAt).toLocaleString("en-NG")}` : undefined}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {t.text}
    </span>
  );
}

function SeniorTag({ c }: { c: DisputeQueueRecord }) {
  if (!c.needsSenior) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full bg-state-warning/25 px-2.5 py-0.5 text-xs font-medium text-state-warning-strong"
      title={(c.flags ?? []).map((f) => SENIOR_FLAG_LABELS[f] ?? f).join(", ") || undefined}
    >
      <Flag className="size-3 shrink-0" aria-hidden="true" />
      Senior{c.flags && c.flags.length > 0 ? `: ${SENIOR_FLAG_LABELS[c.flags[0]] ?? c.flags[0]}` : ""}
    </span>
  );
}

export function DisputeQueueDataTable({
  cases = NO_CASES,
  onSelectCase,
  caseHref,
  className,
}: DisputeQueueDataTableProps) {
  // Countdowns move on their own once a minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [filter, setFilter] = useState<QueueFilter>("all");

  const sorted = useMemo(() => [...cases].sort(triageOrder), [cases]);
  const counts: Record<QueueFilter, number> = {
    all: cases.length,
    us: cases.filter((c) => c.waitingOn === "staff").length,
    them: cases.filter((c) => c.waitingOn === "buyer" || c.waitingOn === "seller").length,
    senior: cases.filter((c) => c.needsSenior).length,
  };
  const chips: { id: QueueFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "us", label: "Waiting on us" },
    { id: "them", label: "Waiting on buyer or seller" },
    ...(counts.senior > 0 || filter === "senior" ? [{ id: "senior" as const, label: "Needs a senior" }] : []),
  ];
  const shown = sorted.filter((c) =>
    filter === "us"
      ? c.waitingOn === "staff"
      : filter === "them"
        ? c.waitingOn === "buyer" || c.waitingOn === "seller"
        : filter === "senior"
          ? Boolean(c.needsSenior)
          : true
  );

  const open = (c: DisputeQueueRecord, label: string) =>
    caseHref ? (
      <ButtonLink href={caseHref(c.id)} size="sm" trailingIcon={<ArrowRight />} aria-label={`${label} ${c.gadget}, case ${shortId(c.id)}`}>
        {label}
      </ButtonLink>
    ) : (
      <Button
        size="sm"
        onClick={() => onSelectCase?.(c.id)}
        trailingIcon={<ArrowRight />}
        aria-label={`${label} ${c.gadget}, case ${shortId(c.id)}`}
      >
        {label}
      </Button>
    );

  return (
    <div className={cn("space-y-4", className)}>
      <div>
        <h2 className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">Dispute queue</h2>
        <p className="mt-0.5 text-sm text-ink-medium">Cases waiting on us come first, then the nearest deadline.</p>
      </div>

      {/* Filters: a row of chips that scrolls sideways on phones. */}
      <div role="group" aria-label="Show" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
        {chips.map((chip) => {
          const on = filter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={on}
              onClick={() => setFilter(chip.id)}
              className={cn(
                "inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper motion-reduce:transition-none",
                on ? "border-ink bg-ink font-semibold text-surface" : "border-ink/30 bg-surface font-medium text-ink hover:border-ink/60"
              )}
            >
              {chip.label}
              <span className={cn("tabular-nums", on ? "text-surface/80" : "text-ink-medium")}>{counts[chip.id]}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-xl border border-ink-faint bg-surface px-4 py-10 text-center text-sm text-ink-medium">
          {cases.length === 0 ? "No open disputes." : "No cases match this filter."}
        </p>
      ) : (
        <>
          {/* Phones: one card per case, same order as the table. */}
          <ul className="space-y-3 md:hidden">
            {shown.map((c) => {
              const body = (
                <>
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block break-words font-primary text-base font-semibold leading-snug tracking-[-0.02em] text-ink">
                        {c.gadget}
                      </span>
                      <span className="block text-sm text-ink-medium">{c.issue}</span>
                    </span>
                    <ChevronRight className="mt-1 size-5 shrink-0 text-ink-medium" aria-hidden="true" />
                  </span>
                  <span className="mt-3 flex flex-wrap items-center gap-2">
                    <TimingPill c={c} now={now} />
                    <SeniorTag c={c} />
                  </span>
                  <span className="mt-3 block text-sm font-medium text-ink">{c.stage}</span>
                  <span className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-ink-faint pt-2 text-sm">
                    <span className="font-semibold tabular-nums text-ink">{money(c.amountHeld, c.currency)} held</span>
                    <span className="text-ink-medium">{c.assigneeName ? `With ${c.assigneeName}` : "Not assigned"}</span>
                  </span>
                </>
              );
              const cardClass =
                "block w-full rounded-xl border border-ink-faint bg-surface p-4 text-left transition-colors hover:border-ink/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper motion-reduce:transition-none";
              return (
                <li key={c.id}>
                  {caseHref ? (
                    <Link href={caseHref(c.id)} className={cardClass}>
                      {body}
                    </Link>
                  ) : (
                    <button type="button" onClick={() => onSelectCase?.(c.id)} className={cn(cardClass, "cursor-pointer")}>
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {/* From 768px: the table. */}
          <div className="hidden overflow-hidden rounded-xl border border-ink-faint bg-surface md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-ink-faint bg-paper text-sm text-ink-medium">
                    <th scope="col" className="px-4 py-3 font-medium">Case</th>
                    <th scope="col" className="px-4 py-3 font-medium">Gadget and issue</th>
                    <th scope="col" className="px-4 py-3 font-medium">Buyer and seller</th>
                    <th scope="col" className="px-4 py-3 font-medium">Held</th>
                    <th scope="col" className="px-4 py-3 font-medium">Stage</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-faint">
                  {shown.map((c) => (
                    <tr key={c.id} className="transition-colors hover:bg-paper motion-reduce:transition-none">
                      <td className="px-4 py-3.5 align-top">
                        <span className="block font-semibold tabular-nums text-ink">#{shortId(c.id)}</span>
                        <span className="block text-xs tabular-nums text-ink-medium">Order {shortId(c.orderId)}</span>
                        <span className="mt-0.5 block text-xs text-ink-medium">
                          {c.assigneeName ? `With ${c.assigneeName}` : "Not assigned"}
                        </span>
                      </td>

                      <td className="max-w-xs px-4 py-3.5 align-top">
                        <span className="block truncate font-primary font-semibold tracking-[-0.02em] text-ink" title={c.gadget}>
                          {c.gadget}
                        </span>
                        <span className="block text-ink">{c.issue}</span>
                        {c.buyerNotes && (
                          <span className="block truncate text-xs text-ink-medium" title={c.buyerNotes}>
                            &ldquo;{c.buyerNotes}&rdquo;
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <span className="block font-medium text-ink">{c.buyerName} <span className="font-normal text-ink-medium">(buyer)</span></span>
                        <span className="block text-ink">{c.sellerName} <span className="text-ink-medium">(seller)</span></span>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5 align-top font-semibold tabular-nums text-ink">
                        {money(c.amountHeld, c.currency)}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <span className="block font-medium text-ink">{c.stage}</span>
                        {c.waitingOn && <span className="block text-xs text-ink-medium">{WAITING_LABEL[c.waitingOn]}</span>}
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <TimingPill c={c} now={now} />
                          <SeniorTag c={c} />
                        </span>
                      </td>

                      <td className="px-4 py-3.5 text-right align-top">{open(c, "Open")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default DisputeQueueDataTable;

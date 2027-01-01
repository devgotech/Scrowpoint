"use client";

import React, { useMemo, useState, useSyncExternalStore } from "react";
import { AlertTriangle, Clock, Flag, UserX } from "lucide-react";
import { cn } from "@/lib/utils";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { formatMoney, formatWhen, shortId } from "@/components/admin/list/format";
import { useNow } from "@/components/admin/dispute-case/caseFormat";
import { Button } from "@/components/ui/button";
import { SENIOR_FLAG_LABELS, type SeniorFlag } from "@/lib/api";

/**
 * DisputeQueueDataTable (Phase 6 §2 - Dispute Triage)
 *
 * The staff dispute queue: each open case with the gadget, the reported
 * issue, the two sides, the money held, where the case is and how long is
 * left. Cases waiting on staff come first, then the nearest deadline.
 * A row of chips narrows the list. Phones get cards in the same order; the
 * table shows from 768px. Built on the shared staff list (AdminList).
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
  /** The staff member who has the case, if anyone. */
  assigneeId?: string;
  /** Since when nobody has a case that waits on staff (ISO). */
  unassignedSince?: string;
  /** "resolved" cases here are ruled ones still in their appeal window. */
  status?: string;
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
  /** "Take this case": shown on unassigned rows that wait on staff. Missing for viewers who can't take cases. */
  onTake?: (caseId: string) => void;
  /** The case being taken right now. */
  takingId?: string | null;
  /** A plain mediator can't open an unassigned case, so Take is the row's main action. */
  mustTakeFirst?: boolean;
  className?: string;
}

/** Nobody has it, and it is waiting on staff (or the server has started its unassigned clock). */
const isUnassigned = (c: DisputeQueueRecord) => !c.assigneeId && !c.assigneeName;
const canBeTaken = (c: DisputeQueueRecord) =>
  isUnassigned(c) && c.status !== "resolved" && (c.waitingOn === "staff" || Boolean(c.unassignedSince));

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

type QueueFilter = "all" | "us" | "them" | "senior" | "appeal";

const noSubscribe = () => () => {};

/**
 * False while the server renders and while the browser hydrates, true after.
 * Times depend on the clock and the viewer's time zone, so they are left out
 * of the server's HTML; otherwise the two renders disagree (hydration mismatch).
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false
  );
}

/** How long is left, as a pill: a clock normally, a warning sign when it's urgent or late. */
function TimingPill({ c, now }: { c: DisputeQueueRecord; now: number | null }) {
  if (now === null) {
    // Until the page is running in the browser: same pill, no time yet.
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-ink-faint bg-surface-muted px-2.5 py-0.5 text-sm font-semibold tabular-nums text-ink/40">
        <Clock className="size-3.5 shrink-0" aria-hidden="true" />
        <span aria-hidden="true">…</span>
      </span>
    );
  }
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
      title={c.dueAt ? `Due ${formatWhen(c.dueAt)}` : undefined}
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

/** "Unassigned for 5h 20m": words and an icon, not only colour. */
function UnassignedTag({ c, now }: { c: DisputeQueueRecord; now: number | null }) {
  const since = c.unassignedSince ? Date.parse(c.unassignedSince) : NaN;
  const age = now !== null && !Number.isNaN(since) ? Math.max(0, now - since) : null;
  const urgent = age !== null && age >= 4 * HOUR;
  const Icon = urgent ? AlertTriangle : UserX;
  return (
    <span
      className={cn(
        "mt-0.5 inline-flex items-center gap-1 text-xs font-semibold",
        urgent ? "text-state-error-strong" : "text-ink/80"
      )}
      title={c.unassignedSince ? `Since ${formatWhen(c.unassignedSince)}` : undefined}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      {age !== null ? `Unassigned for ${span(age)}` : "Unassigned"}
    </span>
  );
}

const held = (c: DisputeQueueRecord) => formatMoney(c.amountHeld, c.currency);
const assignee = (c: DisputeQueueRecord) =>
  c.assigneeName ? `With ${c.assigneeName}` : c.status === "resolved" ? "Ruled" : "Unassigned";

export function DisputeQueueDataTable({
  cases = NO_CASES,
  onSelectCase,
  caseHref,
  onTake,
  takingId,
  mustTakeFirst = false,
  className,
}: DisputeQueueDataTableProps) {
  // Countdowns move on their own once a minute, and only once the page has
  // hydrated (see useHydrated).
  const clock = useNow();
  const now = useHydrated() ? clock : null;
  const [filter, setFilter] = useState<QueueFilter>("all");

  const sorted = useMemo(() => [...cases].sort(triageOrder), [cases]);
  const counts: Record<QueueFilter, number> = {
    all: cases.length,
    us: cases.filter((c) => c.waitingOn === "staff").length,
    them: cases.filter((c) => c.waitingOn === "buyer" || c.waitingOn === "seller").length,
    senior: cases.filter((c) => c.needsSenior).length,
    appeal: cases.filter((c) => c.status === "resolved").length,
  };
  const chips = [
    { key: "all" as const, label: "All active", count: counts.all },
    { key: "us" as const, label: "Waiting on us", count: counts.us },
    { key: "them" as const, label: "Waiting on buyer or seller", count: counts.them },
    ...(counts.appeal > 0 || filter === "appeal" ? [{ key: "appeal" as const, label: "Appeal window", count: counts.appeal }] : []),
    ...(counts.senior > 0 || filter === "senior" ? [{ key: "senior" as const, label: "Needs a senior", count: counts.senior }] : []),
  ];
  const shown = sorted.filter((c) =>
    filter === "us"
      ? c.waitingOn === "staff"
      : filter === "them"
        ? c.waitingOn === "buyer" || c.waitingOn === "seller"
        : filter === "senior"
          ? Boolean(c.needsSenior)
          : filter === "appeal"
            ? c.status === "resolved"
            : true
  );

  const takeButton = (c: DisputeQueueRecord) =>
    onTake && canBeTaken(c) ? (
      <Button
        variant={mustTakeFirst ? "primary" : "secondary"}
        className="min-h-11"
        loading={takingId === c.id}
        disabled={Boolean(takingId) && takingId !== c.id}
        onClick={() => onTake(c.id)}
        aria-label={`Take this case: ${c.gadget}, case ${shortId(c.id)}`}
      >
        Take this case
      </Button>
    ) : null;

  const columns: ListColumn<DisputeQueueRecord>[] = [
    {
      key: "case",
      header: "Case",
      className: "whitespace-nowrap",
      cell: (c) => (
        <>
          <span className="block font-semibold tabular-nums text-ink">#{shortId(c.id)}</span>
          <span className="block text-xs tabular-nums text-ink/65">Order {shortId(c.orderId)}</span>
          {isUnassigned(c) && c.status !== "resolved" ? (
            <UnassignedTag c={c} now={now} />
          ) : (
            <span className="mt-0.5 block text-xs text-ink/65">{assignee(c)}</span>
          )}
        </>
      ),
    },
    {
      key: "gadget",
      header: "Gadget and issue",
      className: "max-w-xs",
      cell: (c) => (
        <>
          <span className="block truncate font-primary font-semibold tracking-[-0.02em] text-ink" title={c.gadget}>
            {c.gadget}
          </span>
          <span className="block text-ink">{c.issue}</span>
          {c.buyerNotes && (
            <span className="block truncate text-xs text-ink/65" title={c.buyerNotes}>
              &ldquo;{c.buyerNotes}&rdquo;
            </span>
          )}
        </>
      ),
    },
    {
      key: "sides",
      header: "Buyer and seller",
      cell: (c) => (
        <>
          <span className="block font-medium text-ink">
            {c.buyerName} <span className="font-normal text-ink/65">(buyer)</span>
          </span>
          <span className="block text-ink">
            {c.sellerName} <span className="text-ink/65">(seller)</span>
          </span>
        </>
      ),
    },
    { key: "held", header: "Buyer paid", className: "whitespace-nowrap font-semibold tabular-nums", cell: held },
    {
      key: "stage",
      header: "Stage",
      cell: (c) => (
        <>
          <span className="block font-medium text-ink">{c.stage}</span>
          {c.waitingOn && <span className="block text-xs text-ink/65">{WAITING_LABEL[c.waitingOn]}</span>}
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <TimingPill c={c} now={now} />
            <SeniorTag c={c} />
          </span>
        </>
      ),
    },
    ...(onTake
      ? [
          {
            key: "action",
            header: "Actions",
            hideHeader: true,
            interactive: true,
            align: "right" as const,
            cell: (c: DisputeQueueRecord) => takeButton(c),
          },
        ]
      : []),
  ];

  return (
    <AdminList
      tableFrom="xl"
      className={className}
      label="Dispute queue"
      title="Dispute queue"
      description="Cases waiting on us come first, then the nearest deadline. Ruled cases stay for as long as they can be appealed."
      chips={chips}
      activeChip={filter}
      onChip={setFilter}
      rows={shown}
      rowKey={(c) => c.id}
      columns={columns}
      rowHref={caseHref ? (c) => (mustTakeFirst && canBeTaken(c) ? undefined : caseHref(c.id)) : undefined}
      onSelect={caseHref ? undefined : (c) => onSelectCase?.(c.id)}
      cardFooter={(c) => {
        const button = takeButton(c);
        return button ? <div className="px-4 pb-4">{button}</div> : null;
      }}
      rowLabel={(c) => `Open ${c.gadget}, case ${shortId(c.id)}`}
      empty={cases.length === 0 ? "No open disputes." : "No cases match this filter."}
      card={(c) => (
        <>
          <span className="block break-words font-primary text-base font-semibold leading-snug tracking-[-0.02em] text-ink">
            {c.gadget}
          </span>
          <span className="block text-sm text-ink/65">{c.issue}</span>
          <span className="mt-3 flex flex-wrap items-center gap-2">
            <TimingPill c={c} now={now} />
            <SeniorTag c={c} />
          </span>
          <span className="mt-3 block text-sm font-medium text-ink">{c.stage}</span>
          <span className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-ink-faint pt-2 text-sm">
            <span className="font-semibold tabular-nums text-ink">{held(c)} paid</span>
            <span className="text-ink/65">{assignee(c)}</span>
          </span>
        </>
      )}
    />
  );
}

export default DisputeQueueDataTable;

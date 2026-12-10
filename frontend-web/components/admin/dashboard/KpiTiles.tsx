"use client";

import { useId } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { AdminMetricsDTO, AdminMetricsRange, AdminSummaryDTO, EmailStatsDTO } from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { cardClass } from "./parts";
import { compactNaira, count, naira, percent, percentChange, pointChange, type Change } from "./format";

/** The eight headline figures: each a label, a big value, the change from the period before, and a small trend. */

export const RANGE_WORDS: Record<AdminMetricsRange, { period: string; versus: string; chart: string }> = {
  today: { period: "today", versus: "yesterday at this time", chart: "the last 14 days" },
  "30d": { period: "the last 30 days", versus: "the 30 days before", chart: "the last 30 days" },
  "90d": { period: "the last 90 days", versus: "the 90 days before", chart: "the last 90 days" },
};

interface Tile {
  label: string;
  /** What's shown big, e.g. "₦4.82m". */
  value: string;
  /** The exact figure, for the title and screen readers, when `value` is shortened. */
  full?: string;
  change?: Change | null;
  /** One short line of context under the value. */
  note?: string;
  /** Daily values for the small trend line. */
  trend?: number[];
  trendLabel?: string;
  href?: string;
  /** The value needs someone's attention. */
  attention?: boolean;
}

const TONE: Record<Change["tone"], string> = {
  good: "text-state-success",
  bad: "text-state-error-strong",
  neutral: "text-ink-medium",
};

function ChangeLine({ change, versus }: { change: Change; versus: string }) {
  const Icon = change.direction === "up" ? ArrowUpRight : change.direction === "down" ? ArrowDownRight : Minus;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
      <span className={cn("inline-flex items-center gap-0.5 font-semibold tabular-nums", TONE[change.tone])}>
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span aria-hidden="true">{change.text}</span>
        <span className="sr-only">{change.spoken}</span>
      </span>
      <span className="text-ink-medium" aria-hidden="true">
        vs {versus}
      </span>
    </p>
  );
}

/**
 * A small trend line: no axes, no numbers. A 2px line with a soft wash under
 * it and a dot on the latest day. The figures it draws are in the chart and
 * its table below.
 */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  const gradient = useId();
  const width = 96;
  const height = 36;
  const pad = 5;
  const max = Math.max(...values, 0);
  if (values.length < 2) return null;
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - pad * 2);
  // A flat line of zeros sits on the floor rather than in the middle.
  const y = (v: number) => (max === 0 ? height - pad : height - pad - (v / max) * (height - pad * 2));
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const last = values.length - 1;
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="shrink-0 overflow-visible">
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--chart-series)" stopOpacity="0.16" />
          <stop offset="1" stopColor="var(--chart-series)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`M${x(0)},${height - pad} L${points.join(" L")} L${x(last)},${height - pad} Z`} fill={`url(#${gradient})`} />
      <polyline points={points.join(" ")} fill="none" stroke="var(--chart-series)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(last)} cy={y(values[last])} r="4" fill="var(--chart-series)" stroke="var(--color-surface)" strokeWidth="2" />
    </svg>
  );
}

function TileCard({ tile, versus }: { tile: Tile; versus: string }) {
  const body = (
    <>
      <p className="text-sm font-medium text-ink-medium">{tile.label}</p>
      <div className="mt-2 flex items-end justify-between gap-3">
        <p
          title={tile.full}
          className={cn(
            "font-primary text-2xl font-semibold leading-none tracking-[-0.03em] tabular-nums sm:text-[1.75rem]",
            tile.attention ? "text-state-warning-strong" : "text-ink"
          )}
        >
          <span aria-hidden={tile.full ? true : undefined}>{tile.value}</span>
          {tile.full && <span className="sr-only">{tile.full}</span>}
        </p>
        {tile.trend && tile.trendLabel && (
          <span className="hidden @[13.5rem]:block">
            <Sparkline values={tile.trend} label={tile.trendLabel} />
          </span>
        )}
      </div>
      <div className="mt-3 space-y-0.5">
        {tile.change && <ChangeLine change={tile.change} versus={versus} />}
        {tile.change === null && !tile.note && <p className="text-sm text-ink-medium">Nothing earlier to compare with</p>}
        {tile.note && <p className="text-sm text-ink-medium">{tile.note}</p>}
      </div>
    </>
  );
  const shell = cn(cardClass, "@container block min-w-0 p-4 sm:p-5");
  if (tile.href) {
    return (
      <li className="min-w-0">
        <Link
          href={tile.href}
          className={cn(
            shell,
            "h-full transition-[border-color,box-shadow,transform] duration-200 ease-out hover:-translate-y-px hover:border-ink/30 hover:shadow-soft-md active:translate-y-0 active:shadow-none motion-reduce:transition-none motion-reduce:hover:translate-y-0",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
          )}
        >
          {body}
        </Link>
      </li>
    );
  }
  return <li className={cn(shell, "h-full")}>{body}</li>;
}

export const kpiGridClass = "grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4";

export function KpiSkeleton() {
  return (
    <div className={kpiGridClass} role="status" aria-busy="true">
      <span className="sr-only">Loading the figures…</span>
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className={cn(cardClass, "p-4 sm:p-5")}>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-3 h-7 w-28" />
          <Skeleton className="mt-4 h-4 w-32 max-w-full" />
        </div>
      ))}
    </div>
  );
}

/** A value that couldn't be loaded shows a dash and says so, never a zero. */
const MISSING = "–";

export function KpiTiles({
  metrics,
  summary,
  summaryFailed,
  emails,
  emailsFailed,
}: {
  metrics: AdminMetricsDTO;
  summary: AdminSummaryDTO | null;
  summaryFailed: boolean;
  emails: EmailStatsDTO | null;
  emailsFailed: boolean;
}) {
  const { totals, previous, series } = metrics;
  const words = RANGE_WORDS[metrics.range];
  const trendOf = (pick: (d: AdminMetricsDTO["series"][number]) => number) => series.map(pick);
  const trendLabel = (what: string) => `${what} by day over ${words.chart}. The figures are in the chart below.`;

  const emailTotals = emails?.totals ?? {};
  const emailProblems = (emailTotals.failed ?? 0) + (emailTotals.bounced ?? 0) + (emailTotals.complained ?? 0);
  const blocked = emails?.suppressed.length ?? 0;

  const tiles: Tile[] = [
    {
      label: "Sales value",
      value: compactNaira(totals.salesValue),
      full: naira(totals.salesValue),
      change: percentChange(totals.salesValue, previous.salesValue, true, words.versus),
      trend: trendOf((d) => d.salesValue),
      trendLabel: trendLabel("Sales value"),
    },
    {
      label: "Orders",
      value: count(totals.orders),
      change: percentChange(totals.orders, previous.orders, true, words.versus),
      trend: trendOf((d) => d.orders),
      trendLabel: trendLabel("Orders paid"),
    },
    {
      label: "Fees earned",
      value: compactNaira(totals.feesEarned),
      full: naira(totals.feesEarned),
      change: percentChange(totals.feesEarned, previous.feesEarned, true, words.versus),
      note: "On completed orders",
    },
    {
      label: "Money held in escrow",
      value: summary ? compactNaira(summary.totalEscrowHeld) : MISSING,
      full: summary ? naira(summary.totalEscrowHeld) : "Not available",
      note: summary
        ? `${count(summary.activeOrdersCount)} ${summary.activeOrdersCount === 1 ? "order" : "orders"} in progress now`
        : summaryFailed
          ? "Couldn't load. It'll try again."
          : "Loading…",
    },
    {
      label: "New people",
      value: count(totals.newUsers),
      change: percentChange(totals.newUsers, previous.newUsers, true, words.versus),
      note: `${count(totals.newBuyers)} ${totals.newBuyers === 1 ? "buyer" : "buyers"} · ${count(totals.newSellers)} ${totals.newSellers === 1 ? "seller" : "sellers"}`,
      trend: trendOf((d) => d.newUsers),
      trendLabel: trendLabel("New people"),
    },
    {
      label: "Dispute rate",
      value: totals.disputeRate === undefined ? MISSING : percent(totals.disputeRate),
      full: totals.disputeRate === undefined ? "No orders to measure it on" : undefined,
      // Fewer disputes is better, so a fall is the good direction.
      change: pointChange(totals.disputeRate, previous.disputeRate, false, words.versus),
      note:
        totals.disputeRate === undefined
          ? "No orders paid in this period"
          : `${count(totals.disputesOpened)} opened on ${count(totals.orders)} ${totals.orders === 1 ? "order" : "orders"}`,
    },
    {
      label: "Identity pass rate",
      value: totals.identityPassRate === undefined ? MISSING : percent(totals.identityPassRate),
      full: totals.identityPassRate === undefined ? "No checks to measure it on" : undefined,
      change: pointChange(totals.identityPassRate, previous.identityPassRate, true, words.versus),
      note:
        totals.identityPassRate === undefined
          ? "No first checks finished in this period"
          : `Passed first time, of ${count(totals.identityChecksFinished)} ${totals.identityChecksFinished === 1 ? "check" : "checks"}`,
    },
    {
      label: "Email problems",
      value: emails ? count(emailProblems) : MISSING,
      full: emails ? undefined : "Not available",
      note: emails
        ? `Last 7 days${blocked ? ` · ${count(blocked)} blocked` : ""}`
        : emailsFailed
          ? "Couldn't load. It'll try again."
          : "Loading…",
      href: "/admin/emails",
      attention: emailProblems > 0,
    },
  ];

  return (
    <ul className={kpiGridClass}>
      {tiles.map((tile) => (
        <TileCard key={tile.label} tile={tile} versus={words.versus} />
      ))}
    </ul>
  );
}

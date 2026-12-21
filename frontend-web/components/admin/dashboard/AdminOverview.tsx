"use client";

import { lagosStamp } from "@/lib/lagosTime";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BarChart3, Table2 } from "lucide-react";
import type { AdminMetricsDTO, AdminMetricsRange, AuditEntryDTO } from "@/lib/api";
import { ACTION_LABELS } from "@/components/admin/AuditLogScreen";
import { useAuth } from "@/components/providers/AuthContext";
import { Button, ButtonLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { BarList, type BarListRow } from "./BarList";
import { DayBarChart, DayTable, type DayPoint } from "./DayBarChart";
import { KpiSkeleton, KpiTiles, RANGE_WORDS } from "./KpiTiles";
import { QueueCards, QueueCardsSkeleton } from "./QueueCards";
import { Panel, Quiet, SectionError, Segmented, chartVars } from "./parts";
import { ago, compact, compactNaira, count, lagosDateLine, lagosGreeting, naira } from "./format";
import { useAdminOverview, useNow } from "./useAdminOverview";

/**
 * The staff overview (R19): what needs a person, the headline figures for the
 * chosen period, sales by day, where orders stand, what staff did lately and
 * which categories sell. Every section loads, fails and retries on its own.
 */

const RANGE_OPTIONS: { value: AdminMetricsRange; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
];

type Measure = "sales" | "orders" | "people";

const MEASURES: Record<
  Measure,
  {
    label: string;
    pick: (d: AdminMetricsDTO["series"][number]) => number;
    format: (v: number) => string;
    tick: (v: number) => string;
    whole: boolean;
    empty: string;
  }
> = {
  sales: { label: "Sales value", pick: (d) => d.salesValue, format: naira, tick: compactNaira, whole: false, empty: "No orders in this period" },
  orders: { label: "Orders", pick: (d) => d.orders, format: count, tick: compact, whole: true, empty: "No orders in this period" },
  people: { label: "New people", pick: (d) => d.newUsers, format: count, tick: compact, whole: true, empty: "Nobody new in this period" },
};

const MEASURE_OPTIONS: { value: Measure; label: string }[] = [
  { value: "sales", label: "Sales value" },
  { value: "orders", label: "Orders" },
  { value: "people", label: "New people" },
];

const CATEGORY_LABELS: Record<string, string> = {
  smartphone: "Phones",
  laptop: "Laptops",
  tablet: "Tablets",
  wearable: "Wearables",
  gaming: "Gaming",
  other: "Other",
};

const categoryLabel = (id: string) =>
  CATEGORY_LABELS[id] ?? id.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());

/** "Ada Obi ruled on a dispute" */
function sentence(entry: AuditEntryDTO): string {
  const label = ACTION_LABELS[entry.action] ?? entry.action.replace(/[._]+/g, " ");
  const did = label.charAt(0).toLowerCase() + label.slice(1);
  return `${entry.actorName || "A staff member"} ${did}`;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";

function SalesChart({ metrics }: { metrics: AdminMetricsDTO }) {
  const [measure, setMeasure] = useState<Measure>("sales");
  const [asTable, setAsTable] = useState(false);
  const m = MEASURES[measure];
  const points: DayPoint[] = metrics.series.map((d) => ({ date: d.date, value: m.pick(d) }));
  const span = RANGE_WORDS[metrics.range].chart;
  return (
    <Panel
      titleId="overview-chart"
      title={`${m.label} by day`}
      description={`${span.charAt(0).toUpperCase()}${span.slice(1)}, in Lagos time. Orders count on the day they're paid.`}
      className="lg:col-span-2"
      actions={
        <Button
          variant="ghost"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          leadingIcon={asTable ? <BarChart3 /> : <Table2 />}
          className="-mr-2 active:bg-ink/10"
        >
          {asTable ? "Show as chart" : "Show as table"}
        </Button>
      }
    >
      <Segmented label="What the chart shows" name="overview-measure" value={measure} onChange={setMeasure} options={MEASURE_OPTIONS} className="mb-4 self-start" />
      {asTable ? (
        <DayTable points={points} measure={m.label} formatValue={m.format} caption={`${m.label} by day over ${span}, newest first`} />
      ) : (
        <DayBarChart points={points} measure={m.label} formatValue={m.format} formatTick={m.tick} wholeNumbers={m.whole} emptyText={m.empty} />
      )}
    </Panel>
  );
}

function OrderStages({ metrics }: { metrics: AdminMetricsDTO }) {
  const s = metrics.stages;
  const rows: BarListRow[] = [
    { key: "awaiting", label: "Paid, waiting to be shipped", value: s.awaitingShipment, display: count(s.awaitingShipment) },
    { key: "shipped", label: "Shipped, on the way", value: s.shipped, display: count(s.shipped) },
    { key: "checking", label: "Buyer checking the gadget", value: s.buyerChecking, display: count(s.buyerChecking) },
    { key: "dispute", label: "In dispute", value: s.inDispute, display: count(s.inDispute) },
  ];
  const inProgress = rows.reduce((sum, r) => sum + r.value, 0);
  return (
    <Panel
      titleId="overview-stages"
      title="Orders by stage now"
      description={`${count(inProgress)} in progress`}
    >
      {inProgress === 0 ? <Quiet>No orders in progress right now</Quiet> : <BarList rows={rows} label="Orders in progress, by stage" shareOf="orders in progress" />}
      <p className="mt-auto flex items-baseline justify-between gap-3 border-t border-ink-faint pt-4 text-sm">
        <span className="text-ink-medium">Completed {metrics.range === "today" ? "today" : `in ${RANGE_WORDS[metrics.range].period}`}</span>
        <span className="font-semibold text-ink tabular-nums">{count(s.completedInRange)}</span>
      </p>
    </Panel>
  );
}

/** A quiet text link for a panel's corner. */
function ButtonLinkQuiet({ href, label }: { href: string; label: string }) {
  return (
    <ButtonLink href={href} variant="ghost" trailingIcon={<ArrowRight />} className="-mr-2 active:bg-ink/10">
      {label}
    </ButtonLink>
  );
}

function TopCategories({ metrics }: { metrics: AdminMetricsDTO }) {
  const rows: BarListRow[] = metrics.topCategories.map((c) => ({
    key: c.category,
    label: categoryLabel(c.category),
    value: c.salesValue,
    display: compactNaira(c.salesValue),
    full: naira(c.salesValue),
    detail: `${count(c.orders)} ${c.orders === 1 ? "order" : "orders"}`,
  }));
  return (
    <Panel titleId="overview-categories" title="Top categories" description={`Sales value, ${RANGE_WORDS[metrics.range].period}`}>
      {rows.length === 0 ? <Quiet>No orders in this period</Quiet> : <BarList rows={rows} label="Sales value by category" shareOf="these sales" />}
    </Panel>
  );
}

function RecentActivity({
  entries,
  failed,
  onRetry,
  now,
}: {
  entries: AuditEntryDTO[] | null;
  failed: boolean;
  onRetry: () => Promise<void>;
  now: number | null;
}) {
  return (
    <Panel
      titleId="overview-activity"
      title="Recent activity"
      description="What staff did with money and access"
      className="lg:col-span-2"
      actions={<ButtonLinkQuiet href="/admin/audit" label="Full audit log" />}
    >
      {failed ? (
        <SectionError what="recent activity" onRetry={onRetry} />
      ) : entries === null ? (
        <div role="status" aria-busy="true" className="space-y-4">
          <span className="sr-only">Loading recent activity…</span>
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-14" />
            </div>
          ))}
        </div>
      ) : entries.length === 0 ? (
        <Quiet>Nothing yet. Rulings, payouts, reviews and suspensions show up here.</Quiet>
      ) : (
        <ul className="-my-1 divide-y divide-ink-faint">
          {entries.map((entry) => {
            const text = sentence(entry);
            const href = entry.targetType === "dispute" && entry.targetId ? `/admin/disputes/${entry.targetId}` : null;
            return (
              <li key={entry.id} className="flex items-center gap-3 py-2.5">
                <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-xs font-semibold text-ink">
                  {initials(entry.actorName)}
                </span>
                <p className="min-w-0 flex-1 text-sm text-ink">
                  {href ? (
                    <Link
                      href={href}
                      className="rounded-xs underline decoration-ink/25 underline-offset-4 transition-colors hover:decoration-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                    >
                      {text}
                    </Link>
                  ) : (
                    text
                  )}
                </p>
                <time dateTime={entry.at} className="shrink-0 whitespace-nowrap text-sm text-ink-medium tabular-nums" title={lagosStamp(entry.at)}>
                  {now ? ago(entry.at, now) : ""}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function ChartRowSkeleton() {
  return (
    <div className="grid gap-4 lg:grid-cols-3" role="status" aria-busy="true">
      <span className="sr-only">Loading the charts…</span>
      <div className="rounded-xl border border-ink-faint bg-surface p-4 sm:p-5 lg:col-span-2">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-2 h-4 w-64 max-w-full" />
        <Skeleton className="mt-4 h-11 w-72 max-w-full rounded-full" />
        <Skeleton className="mt-4 h-[264px] w-full" />
      </div>
      <div className="rounded-xl border border-ink-faint bg-surface p-4 sm:p-5">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-2 h-4 w-24" />
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="mt-5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="mt-2 h-2 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}

function CategoriesSkeleton() {
  return (
    <div className="rounded-xl border border-ink-faint bg-surface p-4 sm:p-5" role="status" aria-busy="true">
      <span className="sr-only">Loading the top categories…</span>
      <Skeleton className="h-5 w-32" />
      <Skeleton className="mt-2 h-4 w-40" />
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="mt-5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-2 h-2 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function AdminOverview() {
  const { user } = useAuth();
  const { range, setRange, metrics, summary, emails, audit } = useAdminOverview(true);
  const now = useNow();

  const firstName = (user?.name ?? "").trim().split(/\s+/)[0];
  const at = now ? new Date(now) : null;

  // While another range loads, the last figures stay on screen, dimmed.
  const shown = metrics.data ?? metrics.stale;
  const dimmed = !metrics.data && Boolean(metrics.stale);
  const metricsError = metrics.failed ? <SectionError what="the figures" onRetry={metrics.reload} /> : null;

  return (
    <div className="space-y-6" style={chartVars}>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="min-w-0">
          <h1 className="font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-3xl">
            {at ? `${lagosGreeting(at)}${firstName ? `, ${firstName}` : ""}` : "Overview"}
          </h1>
          <p className="mt-1.5 min-h-6 text-base text-ink-medium">
            {at && (
              <>
                {lagosDateLine(at)}
                {metrics.loadedAt && (
                  <>
                    {" · "}
                    updated {ago(metrics.loadedAt, now ?? metrics.loadedAt)}
                  </>
                )}
              </>
            )}
          </p>
        </div>
        <Segmented label="Period" name="overview-range" value={range} onChange={setRange} options={RANGE_OPTIONS} className="self-start sm:self-auto" />
      </header>

      <section aria-labelledby="overview-queues" className="space-y-3">
        <h2 id="overview-queues" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
          Needs action
        </h2>
        {metricsError ?? (shown && now ? <QueueCards queues={shown.queues} now={now} /> : <QueueCardsSkeleton />)}
      </section>

      {!metricsError && (
        <div
          aria-busy={dimmed || undefined}
          className={cn("space-y-6 transition-opacity duration-200 motion-reduce:transition-none", dimmed && "opacity-60")}
        >
          <section aria-labelledby="overview-figures" className="space-y-3">
            <h2 id="overview-figures" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
              {shown ? `Figures for ${RANGE_WORDS[shown.range].period}` : "Figures"}
            </h2>
            {shown ? (
              <KpiTiles
                metrics={shown}
                summary={summary.data}
                summaryFailed={summary.failed}
                emails={emails.data}
                emailsFailed={emails.failed}
              />
            ) : (
              <KpiSkeleton />
            )}
          </section>

          {shown ? (
            <div className="grid gap-4 lg:grid-cols-3">
              <SalesChart metrics={shown} />
              <OrderStages metrics={shown} />
            </div>
          ) : (
            <ChartRowSkeleton />
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <RecentActivity entries={audit.data} failed={audit.failed} onRetry={audit.reload} now={now} />
        {metricsError ? null : shown ? (
          <div className={cn("flex transition-opacity duration-200 motion-reduce:transition-none [&>*]:flex-1", dimmed && "opacity-60")}>
            <TopCategories metrics={shown} />
          </div>
        ) : (
          <CategoriesSkeleton />
        )}
      </div>
    </div>
  );
}

export default AdminOverview;

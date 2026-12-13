"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { longDay, niceTicks, shortDay } from "./format";

/**
 * One measure by day, as thin bars (plain SVG, no chart library).
 *
 * - One y-scale, starting at zero, with three or four round ticks.
 * - Bars are at most 24px wide with a 4px rounded top and a square base, and
 *   a 2px gap between neighbours. The grid is solid hairlines.
 * - Hover or tap a day for its date and value; with the keyboard, focus the
 *   chart and use the arrow keys. Nothing is tooltip-only: the same figures
 *   are in the "Show as table" view.
 */

export interface DayPoint {
  /** "2026-12-10" */
  date: string;
  value: number;
}

const HEIGHT = 264; // the whole figure, x-axis labels included
const TOP = 12;
const BOTTOM = 28;
const RIGHT = 8;
const MAX_BAR = 24;
const GAP = 2;

/** A bar with a rounded top and a square base. */
function barPath(x: number, y: number, width: number, height: number) {
  const r = Math.min(4, width / 2, height);
  return `M${x},${y + height} V${y + r} Q${x},${y} ${x + r},${y} H${x + width - r} Q${x + width},${y} ${x + width},${y + r} V${y + height} Z`;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function DayBarChart({
  points,
  measure,
  formatValue,
  formatTick,
  wholeNumbers,
  emptyText,
}: {
  points: DayPoint[];
  /** What the bars measure, e.g. "Sales value". */
  measure: string;
  /** The exact value, for the tooltip. */
  formatValue: (value: number) => string;
  /** A short value, for the y-axis. */
  formatTick: (value: number) => string;
  /** Counts: never show a fractional tick. */
  wholeNumbers?: boolean;
  /** Shown over the empty frame when every day is zero. */
  emptyText: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  // Set once the keyboard is used, so the readout is only announced then.
  const [announce, setAnnounce] = useState(false);

  const max = Math.max(0, ...points.map((p) => p.value));
  const ticks = niceTicks(max, Boolean(wholeNumbers));
  const top = ticks[ticks.length - 1];
  const tickLabels = ticks.map(formatTick);
  // Room for the widest y label (about 6.5px a character at 11px).
  const left = Math.max(28, Math.max(...tickLabels.map((t) => t.length)) * 6.5 + 12);

  const plotWidth = Math.max(0, width - left - RIGHT);
  const plotHeight = HEIGHT - TOP - BOTTOM;
  const band = points.length > 0 ? plotWidth / points.length : 0;
  const barWidth = Math.max(1, Math.min(MAX_BAR, band - GAP));
  const y = (value: number) => TOP + plotHeight - (top > 0 ? (value / top) * plotHeight : 0);
  const barX = (i: number) => left + i * band + (band - barWidth) / 2;

  // Date labels: as many as fit, counted back from the latest day so it is always named.
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotWidth / 64))));
  const labelled = (i: number) => (points.length - 1 - i) % labelEvery === 0;

  const empty = max === 0;
  const shown = active !== null && active < points.length ? active : null;
  const point = shown !== null ? points[shown] : null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (points.length === 0) return;
    const last = points.length - 1;
    let next: number | null = null;
    if (event.key === "ArrowRight") next = shown === null ? last : Math.min(last, shown + 1);
    else if (event.key === "ArrowLeft") next = shown === null ? last : Math.max(0, shown - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else if (event.key === "Escape") {
      setActive(null);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    setAnnounce(true);
    setActive(next);
  };

  // Keep the tooltip inside the card: centred on its bar, clamped at the edges.
  const tipCentre = shown !== null ? barX(shown) + barWidth / 2 : 0;
  const tipLeft = Math.min(Math.max(tipCentre, 76), Math.max(76, width - 76));

  return (
    <div
      ref={ref}
      role="group"
      tabIndex={0}
      aria-label={`${measure} by day, bar chart, ${points.length} days. Use the left and right arrow keys to read each day, or switch to the table.`}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      onPointerLeave={() => setActive(null)}
      className="relative w-full rounded-ui focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-4 focus-visible:ring-offset-surface"
      style={{ height: HEIGHT }}
    >
      {width > 0 && (
        <svg width={width} height={HEIGHT} aria-hidden="true" className="block font-secondary">
          {/* Grid: hairlines, the baseline a step stronger. */}
          {ticks.map((tick, i) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width - RIGHT}
                y1={Math.round(y(tick)) + 0.5}
                y2={Math.round(y(tick)) + 0.5}
                stroke={i === 0 ? "var(--chart-axis)" : "var(--chart-grid)"}
                strokeWidth="1"
              />
              <text
                x={left - 8}
                y={y(tick)}
                dy="0.32em"
                textAnchor="end"
                fontSize="11"
                fill="var(--color-ink-medium)"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {tickLabels[i]}
              </text>
            </g>
          ))}

          {points.map((p, i) => {
            const height = TOP + plotHeight - y(p.value);
            return (
              <g key={p.date}>
                {shown === i && (
                  <rect x={left + i * band} y={TOP} width={band} height={plotHeight} fill="var(--chart-grid)" />
                )}
                {p.value > 0 && (
                  <path
                    d={barPath(barX(i), y(p.value) - (height < 2 ? 2 - height : 0), barWidth, Math.max(height, 2))}
                    fill={shown === i ? "var(--chart-series-strong)" : "var(--chart-series)"}
                  />
                )}
                {labelled(i) && (
                  <text
                    x={barX(i) + barWidth / 2}
                    y={HEIGHT - 8}
                    textAnchor={i === points.length - 1 ? "end" : "middle"}
                    dx={i === points.length - 1 ? barWidth / 2 : 0}
                    fontSize="11"
                    fill="var(--color-ink-medium)"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {shortDay(p.date)}
                  </text>
                )}
                {/* The whole column is the target, not just the painted bar. */}
                <rect
                  x={left + i * band}
                  y={TOP}
                  width={band}
                  height={plotHeight + BOTTOM}
                  fill="transparent"
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={() => setActive(i)}
                />
              </g>
            );
          })}
        </svg>
      )}

      {empty && width > 0 && (
        <p
          className="pointer-events-none absolute inset-x-0 flex items-center justify-center px-6 text-center text-sm text-ink-medium"
          style={{ top: TOP, height: plotHeight }}
        >
          {emptyText}
        </p>
      )}

      {point && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute z-10 w-max max-w-[152px] -translate-x-1/2 rounded-ui border border-ink-faint bg-surface px-3 py-2 shadow-soft-lg"
          )}
          style={{ left: tipLeft, top: Math.max(0, Math.min(y(point.value) - 68, HEIGHT - BOTTOM - 72)) }}
        >
          <p className="font-primary text-base font-semibold leading-tight text-ink tabular-nums">{formatValue(point.value)}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-medium">
            <span className="h-0.5 w-3 rounded-full bg-[var(--chart-series)]" />
            {measure}
          </p>
          <p className="text-xs text-ink-medium">{longDay(point.date)}</p>
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {announce && point ? `${longDay(point.date)}: ${formatValue(point.value)}` : ""}
      </p>
    </div>
  );
}

/** The same days as a table, newest first: the chart's accessible twin. */
export function DayTable({
  points,
  measure,
  formatValue,
  caption,
}: {
  points: DayPoint[];
  measure: string;
  formatValue: (value: number) => string;
  caption: string;
}) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={caption}
      className="overflow-y-auto rounded-ui border border-ink-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      style={{ height: HEIGHT }}
    >
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-surface-muted text-left text-ink">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-semibold">
              Day
            </th>
            <th scope="col" className="px-4 py-2.5 text-right font-semibold">
              {measure}
            </th>
          </tr>
        </thead>
        <tbody>
          {[...points].reverse().map((p) => (
            <tr key={p.date} className="border-t border-ink-faint">
              <th scope="row" className="px-4 py-2.5 text-left font-normal text-ink-medium">
                {longDay(p.date)}
              </th>
              <td className="px-4 py-2.5 text-right font-medium text-ink tabular-nums">{formatValue(p.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

"use client";

import { HoverTip } from "./parts";

/**
 * A short ranked list drawn as bars: a name, its figure, and a thin bar under
 * them, all bars on one scale. Every row carries its name and exact figure,
 * so nothing depends on colour or on the tooltip; hover or focus adds the
 * row's share of the total.
 */
export interface BarListRow {
  key: string;
  label: string;
  value: number;
  /** The figure as shown at the end of the row. */
  display: string;
  /** The exact figure, when `display` is shortened. */
  full?: string;
  /** Extra detail for the tooltip, e.g. "4 orders". */
  detail?: string;
}

export function BarList({ rows, label, shareOf }: { rows: BarListRow[]; label: string; shareOf: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  return (
    <ul aria-label={label} className="flex flex-col gap-1">
      {rows.map((row) => {
        const share = total > 0 ? Math.round((row.value / total) * 100) : 0;
        const tip = [row.full ?? row.display, row.detail, total > 0 ? `${share}% of ${shareOf}` : null].filter(Boolean).join(" · ");
        return (
          <HoverTip
            key={row.key}
            content={tip}
            side="top"
            render={
              <li
                tabIndex={0}
                className="group -mx-2 rounded-ui px-2 py-2 outline-none transition-colors hover:bg-ink/[0.03] focus-visible:ring-2 focus-visible:ring-ink"
              />
            }
          >
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-ink">{row.label}</span>
              <span className="shrink-0 font-semibold text-ink tabular-nums">
                <span aria-hidden={row.full ? true : undefined}>{row.display}</span>
                {row.full && <span className="sr-only">{row.full}</span>}
              </span>
            </div>
            <div className="mt-1.5 h-2" aria-hidden="true">
              {row.value > 0 && (
                <div
                  className="h-full min-w-1 rounded-r-[4px] bg-[var(--chart-series)] transition-[width,background-color] duration-300 ease-out group-hover:bg-[var(--chart-series-strong)] group-focus-visible:bg-[var(--chart-series-strong)] motion-reduce:transition-none"
                  style={{ width: `${max > 0 ? (row.value / max) * 100 : 0}%` }}
                />
              )}
            </div>
          </HoverTip>
        );
      })}
    </ul>
  );
}

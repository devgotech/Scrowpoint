"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { focusRing } from "./parts";

/** Rows picked for a bulk action (AdminList `selection`). */
export interface ListSelection<T> {
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  /** Rows that can't be picked show a disabled box. */
  isSelectable?: (row: T) => boolean;
  /** Every pickable key under the current filter, across all pages. */
  allKeys: string[];
  /** "Select all 120" by default; "Select all waiting", say. */
  selectAllLabel?: string;
  /** The bulk actions, e.g. "Invite 12…". */
  actions: React.ReactNode;
}

const linkButton = cn(
  "inline-flex min-h-11 cursor-pointer items-center rounded-ui px-1 text-sm font-semibold text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink",
  focusRing
);

/**
 * "12 selected · Select all 120 · Clear" and the actions. It follows the
 * bottom of the screen while the list scrolls under it.
 */
export function BulkBar<T>({ selection }: { selection: ListSelection<T> }) {
  const n = selection.selected.size;
  if (n === 0) return null;
  const all = selection.allKeys;
  const everything = all.length > 0 && all.every((k) => selection.selected.has(k));
  return (
    <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-ink-faint bg-surface px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-soft-lg sm:mx-0 sm:bottom-4 sm:rounded-card sm:border">
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink">
        <span className="font-semibold tabular-nums" aria-live="polite">
          {n} selected
        </span>
        {!everything && all.length > n && (
          <>
            <span aria-hidden="true" className="text-ink/40">·</span>
            <button type="button" className={linkButton} onClick={() => selection.onChange(new Set(all))}>
              {selection.selectAllLabel ?? `Select all ${all.length}`}
            </button>
          </>
        )}
        <span aria-hidden="true" className="text-ink/40">·</span>
        <button type="button" className={linkButton} onClick={() => selection.onChange(new Set())}>
          Clear
        </button>
      </p>
      <div className="flex flex-wrap items-center gap-2">{selection.actions}</div>
    </div>
  );
}

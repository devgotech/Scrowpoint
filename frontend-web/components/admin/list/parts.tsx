"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Small parts of the staff list (AdminList), usable on their own too. */

export const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

export interface ListChip<K extends string = string> {
  key: K;
  label: string;
  /** Only when the server (or the full list) says so. Never a guess. */
  count?: number;
}

/** Filter chips: one pressed at a time. A row that scrolls sideways on phones. */
export function FilterChips<K extends string>({
  chips,
  active,
  onChange,
  label = "Show",
}: {
  chips: ListChip<K>[];
  active: K;
  onChange: (key: K) => void;
  label?: string;
}) {
  return (
    <div role="group" aria-label={label} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
      {chips.map((chip) => {
        const on = chip.key === active;
        return (
          <button
            key={chip.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(chip.key)}
            className={cn(
              "inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm transition-colors duration-200 ease-out motion-reduce:transition-none",
              focusRing,
              on ? "border-ink bg-ink font-semibold text-surface" : "border-ink/30 bg-surface font-medium text-ink hover:border-ink/60"
            )}
          >
            {chip.label}
            {chip.count !== undefined && <span className={cn("tabular-nums", on ? "text-surface/80" : "text-ink/65")}>{chip.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A search box with a visible-to-screen-readers label and a clear button. */
export function SearchBox({
  value,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}) {
  const id = React.useId();
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-ink/50" aria-hidden="true" />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-12 w-full rounded-ui border border-ink/50 bg-surface pl-10 pr-12 font-secondary text-base text-ink transition-colors placeholder:text-ink/60 hover:border-ink/75 focus-visible:border-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear the search"
          className={cn("absolute right-0.5 top-1/2 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-ui text-ink/65 hover:text-ink", focusRing)}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** A checkbox with a 44px target around it. */
export function RowCheckbox({
  checked,
  onChange,
  label,
  disabled,
  indeterminate,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  indeterminate?: boolean;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate);
  }, [indeterminate]);
  return (
    <label className={cn("relative z-10 -m-2.5 inline-flex size-11 shrink-0 items-center justify-center", disabled ? "cursor-not-allowed" : "cursor-pointer")}>
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={label}
        className="size-4.5 cursor-pointer accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-35"
      />
    </label>
  );
}

/** "Show more (25 left)" or "Load older", under a list. */
export function ShowMore({ label, onClick, loading }: { label: string; onClick: () => void; loading?: boolean }) {
  return (
    <div className="flex justify-center pt-1">
      <Button variant="secondary" onClick={onClick} loading={loading}>
        {label}
      </Button>
    </div>
  );
}

/** What happened after an action, with a way to dismiss it. */
export function ListNotice({
  tone,
  children,
  onDismiss,
  className,
}: {
  tone: "ok" | "error";
  children: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const Icon = tone === "ok" ? CheckCircle2 : AlertCircle;
  return (
    <div
      role={tone === "ok" ? "status" : "alert"}
      className={cn(
        "flex items-start gap-3 rounded-card border py-1 pl-4 pr-1 text-sm text-ink",
        tone === "ok" ? "border-trust-strong/35 bg-trust/10" : "border-state-error-strong/35 bg-state-error/10",
        className
      )}
    >
      <Icon className={cn("mt-3 size-4 shrink-0", tone === "ok" ? "text-trust-strong" : "text-state-error-strong")} aria-hidden="true" />
      <div className="min-w-0 flex-1 py-2 leading-relaxed">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className={cn("inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-ui text-ink/65 hover:text-ink", focusRing)}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Skeleton rows shaped like the list: cards on phones, table rows from `from`. */
export function ListSkeletonRows({ rows = 5, columns, tableClass, cardClass }: { rows?: number; columns: number; tableClass: string; cardClass: string }) {
  const lines = Array.from({ length: rows }, (_, i) => i);
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <ul className={cn("space-y-3", cardClass)}>
        {lines.map((i) => (
          <li key={i} className="space-y-2.5 rounded-card border border-ink-faint bg-surface p-4">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3.5 w-1/2" />
            <Skeleton className="h-3.5 w-1/4" />
          </li>
        ))}
      </ul>
      <div className={cn("divide-y divide-ink-faint rounded-card border border-ink-faint bg-surface", tableClass)}>
        {lines.map((i) => (
          <div key={i} className="grid gap-4 px-4 py-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {Array.from({ length: columns }, (_, c) => (
              <Skeleton key={c} className={cn("h-4", c === 0 ? "w-4/5" : "w-3/5")} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

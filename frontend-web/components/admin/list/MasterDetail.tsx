"use client";

import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * The layout for useMasterDetail: the list and a sticky detail pane side by
 * side from 1024px; below that, one or the other, with a back button on top
 * of the detail.
 */
export function MasterDetail({
  open,
  list,
  detail,
  backLabel,
  onBack,
  detailRef,
  detailLabel,
  columns = "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]",
}: {
  /** Whether an item is open (on phones the detail then replaces the list). */
  open: boolean;
  list: React.ReactNode;
  detail: React.ReactNode;
  /** "All users" */
  backLabel: string;
  onBack: () => void;
  detailRef?: React.Ref<HTMLDivElement>;
  /** Names the detail region for screen readers. */
  detailLabel: string;
  /** Grid columns from 1024px. */
  columns?: string;
}) {
  return (
    <div className={cn("grid items-start gap-6", columns)}>
      <div className={cn("min-w-0", open && "max-lg:hidden")}>{list}</div>
      <section
        ref={detailRef}
        aria-label={detailLabel}
        className={cn(
          "min-w-0 scroll-mt-20 lg:sticky lg:top-20",
          open ? "max-lg:animate-pane-in" : "max-lg:hidden"
        )}
      >
        {open && (
          <button
            type="button"
            onClick={onBack}
            className="-ml-2 mb-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-ui px-2 text-sm font-semibold text-ink transition-colors hover:bg-ink/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink lg:hidden"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {backLabel}
          </button>
        )}
        <div className="rounded-card border border-ink-faint bg-surface p-4 sm:p-5">{detail}</div>
      </section>
    </div>
  );
}

/** A label and value in a detail pane. */
export function DetailItem({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-ink/65">{label}</dt>
      <dd className={cn("break-words text-sm text-ink", mono && "font-mono text-xs")}>{value}</dd>
    </div>
  );
}

/** The detail pane while the open item loads. */
export function DetailSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-4">
      <span className="sr-only">Loading…</span>
      <Skeleton className="h-6 w-1/2" />
      <Skeleton className="h-4 w-2/3" />
      <div className="grid grid-cols-2 gap-3 pt-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-9" />
        ))}
      </div>
      <Skeleton className="h-24" />
    </div>
  );
}

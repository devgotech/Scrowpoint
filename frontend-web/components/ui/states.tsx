"use client";

import * as React from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading, error and empty states (R0). Every screen that loads data shows
 * one of three things: the data, a skeleton shaped like it, or LoadError with
 * a way to retry. Never sample data, never a blank area. Empty lists use
 * <EmptyState> (components/EmptyState.tsx).
 */

export function LoadError({
  title = "We couldn't load this",
  description = "Check your connection and try again.",
  onRetry,
  compact,
  className,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void | Promise<void>;
  /** A one-line version for inside cards and table rows. */
  compact?: boolean;
  className?: string;
}) {
  const [retrying, setRetrying] = React.useState(false);
  async function retry() {
    if (!onRetry) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  }

  if (compact) {
    return (
      <div role="alert" className={cn("flex flex-wrap items-center justify-between gap-3 rounded-ui border border-state-error/30 bg-state-error/5 px-4 py-3", className)}>
        <p className="font-secondary text-sm text-ink">
          <span className="font-medium">{title}.</span> <span className="text-ink-medium">{description}</span>
        </p>
        {onRetry && (
          <Button variant="secondary" size="sm" onClick={retry} loading={retrying} leadingIcon={<RefreshCw />}>
            Try again
          </Button>
        )}
      </div>
    );
  }

  return (
    <div role="alert" className={cn("flex flex-col items-center px-6 py-14 text-center", className)}>
      <div className="mb-5 flex size-14 items-center justify-center rounded-full bg-surface-muted text-ink/60">
        <WifiOff className="size-6" aria-hidden="true" />
      </div>
      <h2 className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">{title}</h2>
      <p className="mt-2 max-w-sm font-secondary text-base text-ink-medium">{description}</p>
      {onRetry && (
        <Button className="mt-6" variant="secondary" onClick={retry} loading={retrying} leadingIcon={<RefreshCw />}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Skeleton rows for a list of cards (orders, listings, notifications). */
export function ListSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3", className)} role="status" aria-busy="true">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 rounded-card border border-ink-faint bg-surface p-4">
          <Skeleton className="size-14 shrink-0" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3.5 w-1/3" />
          </div>
          <Skeleton className="hidden h-4 w-20 sm:block" />
        </div>
      ))}
    </div>
  );
}

/** Skeleton for a grid of listing cards. */
export function CardGridSkeleton({ cards = 6, className }: { cards?: number; className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-4 md:grid-cols-3", className)} role="status" aria-busy="true">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="flex flex-col gap-3">
          <Skeleton className="aspect-square w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      ))}
    </div>
  );
}

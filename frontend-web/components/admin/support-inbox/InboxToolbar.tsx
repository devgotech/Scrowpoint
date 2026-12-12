"use client";

import React from "react";
import { Inbox, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { FILTERS, OWNERS, pill, type Filter, type Owner } from "./shared";

/** The inbox heading with the status filters, refresh and owner filters. */
export function InboxToolbar({
  filter,
  onFilter,
  owner,
  onOwner,
  onRefresh,
}: {
  filter: Filter;
  onFilter: (value: Filter) => void;
  owner: Owner;
  onOwner: (value: Owner) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-ink-faint">
      <div className="flex items-center gap-2">
        <Inbox className="h-4 w-4 text-trust-strong" />
        <h2 className="font-primary text-lg font-bold tracking-[-0.02em]">Support inbox</h2>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => onFilter(f.value)}
            aria-pressed={filter === f.value}
            className={cn(pill, filter === f.value ? "bg-ink text-surface" : "border border-ink/15 text-ink")}
          >
            {f.label}
          </button>
        ))}
        <button
          type="button"
          onClick={onRefresh}
          className={cn(pill, "border border-ink/15 text-ink")}
          aria-label="Refresh"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 w-full">
        {OWNERS.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onOwner(o.value)}
            aria-pressed={owner === o.value}
            className={cn(pill, "h-7 px-3", owner === o.value ? "bg-ink text-surface" : "border border-ink/15 text-ink")}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

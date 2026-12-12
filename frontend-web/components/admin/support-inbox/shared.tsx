import React from "react";
import { Star } from "lucide-react";
import type { SupportTicketStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

export type Filter = SupportTicketStatus | "all";
export type Owner = "mine" | "unassigned" | "everyone";

export const OWNERS: { value: Owner; label: string }[] = [
  { value: "everyone", label: "Everyone's" },
  { value: "mine", label: "Mine" },
  { value: "unassigned", label: "Unassigned" },
];
/** How often the open ticket and the ticket list refresh while visible. */
export const THREAD_POLL_MS = 4000;
export const LIST_POLL_MS = 10000;

export const FILTERS: { value: Filter; label: string }[] = [
  { value: "open", label: "Waiting on us" },
  { value: "answered", label: "Answered" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

/** Filter tabs and action buttons: sentence case in the normal font. */
export const pill = "h-9 px-4 rounded-full font-secondary text-sm font-medium disabled:opacity-40";

export function fmtWait(seconds: number): string {
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d`;
}

export function fmtDate(value?: string) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex", className)} aria-label={`${value.toFixed(1)} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("h-3.5 w-3.5", n <= Math.round(value) ? "fill-accent-orange text-accent-orange" : "text-ink/25")} />
      ))}
    </span>
  );
}

"use client";

import { BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadError } from "@/components/ui/states";
import type { QueueChanges } from "@/components/admin/useQueueWatch";

/** Queues shown in the identity panel (payout accounts, businesses, recoveries). */
export const IDENTITY_QUEUES = ["payoutAccounts", "businesses", "recoveries"];

const QUEUE_LABELS: Record<string, [string, string]> = {
  disputes: ["dispute", "disputes"],
  kyc: ["identity check", "identity checks"],
  payoutAccounts: ["payout account to review", "payout accounts to review"],
  businesses: ["business check", "business checks"],
  recoveries: ["recovery request", "recovery requests"],
};

/** "2 new disputes", or "Identity checks updated" when items left or changed. Only the queues named. */
export function describeChanges(changes: QueueChanges, names: string[]): string[] {
  const out: string[] = [];
  for (const [name, [one, many]] of Object.entries(QUEUE_LABELS)) {
    if (!names.includes(name)) continue;
    const change = changes[name];
    if (!change) continue;
    const added = change.now - change.before;
    if (added > 0) {
      out.push(`${added} new ${added === 1 ? one : many}`);
    } else {
      out.push(`${many.charAt(0).toUpperCase()}${many.slice(1)} updated`);
    }
  }
  return out;
}

/** Changed lists wait for "Show updates", so rows never move under the cursor. */
export function UpdatesBanner({ updates, onShow }: { updates: string[]; onShow: () => void }) {
  if (updates.length === 0) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-32 z-20 flex flex-col justify-between gap-3 rounded-card border border-accent-orange/40 bg-surface p-3 shadow-sm sm:flex-row sm:items-center sm:p-4 md:top-20"
    >
      <span className="flex items-center gap-2 text-sm font-semibold text-ink">
        <BellRing className="size-4 shrink-0 text-accent-orange" aria-hidden="true" />
        {updates.join(" · ")}
      </span>
      <Button variant="secondary" className="self-start sm:self-auto" onClick={onShow}>
        Show updates
      </Button>
    </div>
  );
}

/** Shown in place of a queue that failed to load. Never sample rows. */
export function QueueError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <LoadError compact title={message} description="Check your connection and try again." onRetry={onRetry} />;
}

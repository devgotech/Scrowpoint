"use client";

import React from "react";
import { CheckCircle2, Clock, Hand, LifeBuoy, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatusChip, type ChipTone } from "@/components/ui/status-chip";
import { useNow } from "@/components/escrow/useEscrowOrder";
import type { NextAction, NextTone } from "@/components/escrow/nextAction";

const CHIP: Record<NextTone, { tone: ChipTone; icon: React.ComponentType<{ className?: string }> }> = {
  action: { tone: "amber", icon: Hand },
  wait: { tone: "slate", icon: Clock },
  done: { tone: "green", icon: CheckCircle2 },
  problem: { tone: "red", icon: ShieldAlert },
};

export function deadlineDate(iso: string): string {
  return new Date(iso).toLocaleString("en-NG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** "4 days left", "47h 20m left", "12 min left", or null once it's passed. */
function timeLeft(iso: string, now: number): string | null {
  const ms = Date.parse(iso) - now;
  if (!(ms > 0)) return null;
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days >= 3) return `${days} days left`;
  if (hours >= 1) return `${hours}h ${minutes % 60}m left`;
  return `${Math.max(1, minutes)} min left`;
}

/**
 * The escrow room's one Next step: who it's waiting on, a title, one line of
 * why, the deadline as a date and a countdown, then the actions.
 */
export const NextStepCard = React.forwardRef<
  HTMLHeadingElement,
  { action: NextAction; children?: React.ReactNode; className?: string }
>(function NextStepCard({ action, children, className }, headingRef) {
  const now = useNow();
  const chip = CHIP[action.tone];
  const left = action.deadline ? timeLeft(action.deadline.at, now) : null;
  const urgent = action.deadline ? Date.parse(action.deadline.at) - now < 2 * 3_600_000 : false;
  const chipText =
    action.tone === "action"
      ? "Your turn"
      : action.tone === "done"
      ? "Finished"
      : action.tone === "problem"
      ? action.waitingOn
        ? `Waiting on ${action.waitingOn}`
        : "Problem reported"
      : `Waiting on ${action.waitingOn ?? "the other side"}`;

  return (
    <section
      aria-labelledby="next-step-title"
      className={cn(
        "rounded-card border bg-surface p-5 shadow-soft-md sm:p-7",
        action.tone === "action" ? "border-ink" : "border-ink/15",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-medium">{action.tone === "done" ? "Where it stands" : "Next step"}</p>
        <StatusChip tone={chip.tone} icon={chip.icon} size="sm">
          {chipText}
        </StatusChip>
      </div>
      <h2
        id="next-step-title"
        ref={headingRef}
        tabIndex={-1}
        className="mt-3 font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] text-ink focus:outline-none sm:text-[1.75rem]"
      >
        {action.title}
      </h2>
      {action.reason && <p className="mt-2 max-w-prose text-base leading-relaxed text-ink-medium">{action.reason}</p>}

      {action.deadline && (
        <p
          className={cn(
            "mt-4 inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-ui px-3 py-2 text-sm",
            urgent && left ? "bg-state-error-strong/10 text-state-error-strong" : "bg-paper text-ink"
          )}
        >
          <Clock className="size-4 shrink-0" aria-hidden="true" />
          <span>
            {action.deadline.label} <span className="font-semibold">{deadlineDate(action.deadline.at)}</span>
          </span>
          {left && <span className={cn("tabular-nums", urgent ? "" : "text-ink-medium")}>· {left}</span>}
        </p>
      )}

      {children && <div className="mt-6 space-y-4">{children}</div>}

      <p className="mt-6 flex flex-wrap items-center gap-x-1.5 border-t border-ink/10 pt-4 text-sm text-ink-medium">
        <LifeBuoy className="size-4 shrink-0" aria-hidden="true" />
        Need help with this order?
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("sp_open_live_chat"))}
          className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
        >
          Talk to Scrowpoint support
        </button>
      </p>
    </section>
  );
});

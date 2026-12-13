"use client";

import type { ComponentType } from "react";
import { ArrowRight, Banknote, Check, Flag, IdCard, LifeBuoy, Scale } from "lucide-react";
import type { AdminMetricsDTO, AdminMetricsQueueDTO } from "@/lib/api";
import { ButtonLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { cardClass } from "./parts";
import { count, naira, waited } from "./format";

/**
 * "Needs action": the five staff queues. Each card says how many items wait,
 * one line about them (how long the oldest has waited, what's held, who's
 * unassigned) and links to its page. The counts match the queue pages.
 */

type QueueName = keyof AdminMetricsDTO["queues"];

interface QueueCard {
  name: QueueName;
  title: string;
  /** "disputes", for the button's accessible name. */
  noun: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  /** Shown when nothing waits. */
  clear: string;
  context: (queue: AdminMetricsQueueDTO, oldest: string | null) => string;
}

const QUEUES: QueueCard[] = [
  {
    name: "disputes",
    title: "Disputes",
    noun: "disputes",
    href: "/admin/disputes",
    icon: Scale,
    clear: "No open cases",
    context: (q, oldest) => {
      const late = q.pastDeadline ?? 0;
      const lateText = late > 0 ? `${count(late)} past ${late === 1 ? "its" : "their"} deadline` : "none past a deadline";
      return oldest ? `Oldest: ${oldest} · ${lateText}` : lateText;
    },
  },
  {
    name: "identity",
    title: "Identity",
    noun: "ID checks",
    href: "/admin/identity",
    icon: IdCard,
    clear: "No ID checks waiting",
    context: (_q, oldest) => (oldest ? `Oldest has waited ${oldest}` : "Waiting for review"),
  },
  {
    name: "payouts",
    title: "Payouts",
    noun: "payouts",
    href: "/admin/payouts",
    icon: Banknote,
    clear: "Nothing failed or held",
    context: (q, oldest) => `${naira(q.amountHeld ?? 0)} held${oldest ? ` · oldest: ${oldest}` : ""}`,
  },
  {
    name: "support",
    title: "Support",
    noun: "support tickets",
    href: "/admin/support",
    icon: LifeBuoy,
    clear: "No open tickets",
    context: (q, oldest) => {
      const free = q.unassigned ?? 0;
      return `${free > 0 ? `${count(free)} unassigned` : "All assigned"}${oldest ? ` · oldest: ${oldest}` : ""}`;
    },
  },
  {
    name: "reports",
    title: "Reports",
    noun: "reports",
    href: "/admin/reports",
    icon: Flag,
    clear: "No open reports",
    context: (_q, oldest) => (oldest ? `Oldest has waited ${oldest}` : "Waiting for review"),
  },
];

export const queueGridClass = "grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 xl:grid-cols-5";

export function QueueCardsSkeleton() {
  return (
    <div className={queueGridClass} role="status" aria-busy="true">
      <span className="sr-only">Loading the queues…</span>
      {QUEUES.map((q) => (
        <div key={q.name} className={cn(cardClass, "p-4")}>
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-8" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="ml-auto h-6 w-8 rounded-full" />
          </div>
          <Skeleton className="mt-4 h-4 w-4/5" />
          <Skeleton className="mt-4 h-11 w-full rounded-full sm:mt-5" />
        </div>
      ))}
    </div>
  );
}

export function QueueCards({ queues, now }: { queues: AdminMetricsDTO["queues"]; now: number }) {
  return (
    <ul className={queueGridClass}>
      {QUEUES.map((card) => {
        const queue = queues[card.name];
        const waiting = queue.count > 0;
        const oldest = queue.oldestWaitingSince ? waited(queue.oldestWaitingSince, now) : null;
        return (
          <li key={card.name} className={cn(cardClass, "flex min-w-0 flex-col p-4")}>
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink">
                <card.icon className="size-4" aria-hidden="true" />
              </span>
              <h3 className="min-w-0 truncate font-secondary text-sm font-semibold text-ink">{card.title}</h3>
              {waiting ? (
                <span className="ml-auto inline-flex min-w-7 shrink-0 items-center justify-center rounded-full bg-state-warning/25 px-2 text-sm font-semibold leading-6 text-state-warning-strong tabular-nums">
                  <span aria-hidden="true">{count(queue.count)}</span>
                  <span className="sr-only">
                    {count(queue.count)} {queue.count === 1 ? "needs" : "need"} action
                  </span>
                </span>
              ) : (
                // Icon only: a word here squeezes the name on narrow cards, and
                // the line below already says the queue is empty.
                <span className="ml-auto inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-medium">
                  <Check className="size-4" aria-hidden="true" />
                  <span className="sr-only">All clear</span>
                </span>
              )}
            </div>
            <div className="mt-3 flex flex-1 items-center justify-between gap-3 sm:flex-col sm:items-stretch sm:gap-4">
              <p className="min-w-0 text-sm text-ink-medium">{waiting ? card.context(queue, oldest) : card.clear}</p>
              <ButtonLink
                href={card.href}
                variant="secondary"
                aria-label={`${waiting ? "Review" : "Open"} ${card.noun}`}
                trailingIcon={<ArrowRight />}
                className="active:bg-surface-muted sm:w-full"
              >
                {waiting ? "Review" : "Open"}
              </ButtonLink>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

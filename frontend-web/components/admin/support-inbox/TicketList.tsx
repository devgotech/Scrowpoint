"use client";

import React from "react";
import type { SupportTicketSummaryDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Stars, fmtWait } from "./shared";

/** The ticket list column; hidden on phones while a ticket is open. */
export function TicketList({
  tickets,
  listError,
  selected,
  myId,
  onOpen,
}: {
  tickets: SupportTicketSummaryDTO[];
  listError: string | null;
  selected: string | null;
  myId: string;
  onOpen: (ticketNumber: string) => void;
}) {
  return (
    <ul className={cn("border-b lg:border-b-0 lg:border-r border-ink-faint lg:max-h-[640px] lg:overflow-y-auto", selected && "max-lg:hidden")}>
      {listError && <li className="p-4 text-xs text-state-error-strong">{listError}</li>}
      {!listError && tickets.length === 0 && (
        <li className="p-6 text-xs text-ink/60">No tickets here.</li>
      )}
      {tickets.map((t) => (
        <li key={t.ticketNumber}>
          <button
            type="button"
            onClick={() => onOpen(t.ticketNumber)}
            aria-current={selected === t.ticketNumber || undefined}
            className={cn(
              "w-full text-left p-4 border-b border-ink-faint hover:bg-paper transition-colors",
              selected === t.ticketNumber && "bg-paper"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold">{t.ticketNumber}</span>
              {t.status === "open" && (
                <span className="font-mono text-micro text-accent-orange-strong">waiting {fmtWait(t.customerWaitingSec)}</span>
              )}
              {t.status !== "open" && <span className="font-mono text-micro text-ink-medium">{t.status}</span>}
            </div>
            <div className="mt-1 text-xs font-semibold truncate">
              {t.userName || t.userEmail || "Guest"}
              {t.signedIn && <span className="ml-1 text-trust-strong">· signed in</span>}
            </div>
            <div className="mt-1 text-xs text-ink/65 line-clamp-2">
              {t.lastSender === "agent" ? "Team: " : ""}
              {t.lastMessage}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-micro">
              <span className={t.assignedTo ? (t.assignedTo === myId ? "text-trust-strong" : "text-ink/60") : "text-accent-orange-strong"}>
                {t.assignedTo ? (t.assignedTo === myId ? "Assigned to you" : `With ${t.assignedName || "another agent"}`) : "Unassigned"}
              </span>
              {t.rating ? <Stars value={t.rating} /> : null}
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

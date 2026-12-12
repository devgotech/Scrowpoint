"use client";

import React from "react";
import { Mail, UserCheck, UserX } from "lucide-react";
import type { SupportTicketDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Stars, fmtDate, pill } from "./shared";

/** The open ticket's header: number, status, actions, who has it, customer and rating. */
export function TicketDetails({
  ticket,
  busy,
  ownTicket,
  heldByMe,
  heldByOther,
  onAssign,
  onTakeOver,
  onSetStatus,
}: {
  ticket: SupportTicketDTO;
  busy: boolean;
  ownTicket: boolean;
  heldByMe: boolean;
  heldByOther: boolean;
  onAssign: (action: "claim" | "release") => void;
  onTakeOver: () => void;
  onSetStatus: (status: "open" | "closed") => void;
}) {
  return (
    <div className="p-4 border-b border-ink-faint space-y-1 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono font-bold text-sm">
          {ticket.ticketNumber} · {ticket.status}
        </span>
        <div className={cn("flex flex-wrap gap-2", ownTicket && "hidden")}>
          {ticket.status !== "closed" && !ticket.assignedTo && (
            <button type="button" disabled={busy} onClick={() => onAssign("claim")} className={cn(pill, "bg-ink text-surface")}>
              Assign to me
            </button>
          )}
          {ticket.status !== "closed" && heldByOther && (
            <button
              type="button"
              disabled={busy}
              onClick={onTakeOver}
              className={cn(pill, "border border-ink/15")}
            >
              Take over
            </button>
          )}
          {heldByMe && ticket.status !== "closed" && (
            <button type="button" disabled={busy} onClick={() => onAssign("release")} className={cn(pill, "border border-ink/15")}>
              Release
            </button>
          )}
          {ticket.status === "closed" ? (
            <button type="button" disabled={busy} onClick={() => onSetStatus("open")} className={cn(pill, "border border-ink/15")}>
              Reopen
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => onSetStatus("closed")} className={cn(pill, "border border-ink/15")}>
              Close
            </button>
          )}
        </div>
      </div>
      <div className={cn("font-mono text-micro", heldByMe ? "text-trust-strong" : heldByOther ? "text-accent-orange-strong" : "text-ink/60")}>
        {heldByMe
          ? "Assigned to you"
          : heldByOther
            ? `Assigned to ${ticket.assignedName || "another agent"}`
            : "Unassigned: replying assigns it to you"}
      </div>
      <div className="flex items-center gap-1.5">
        {ticket.signedIn ? (
          <UserCheck className="h-3.5 w-3.5 text-trust-strong" />
        ) : (
          <UserX className="h-3.5 w-3.5 text-ink/50" />
        )}
        <span>
          {ticket.userName || "Guest"}
          {ticket.signedIn ? " (signed in: details from their account)" : " (guest: name and email typed, not verified)"}
        </span>
      </div>
      <div className="flex items-center gap-1.5 text-ink/70">
        <Mail className="h-3.5 w-3.5" />
        <span>{ticket.userEmail || "No email: replies only appear in their chat"}</span>
      </div>
      {ticket.orderId && <div className="text-ink/70">Order: {ticket.orderId}</div>}
      <div className="text-ink-medium">
        Opened {fmtDate(ticket.createdAt)}
        {ticket.status === "closed" && ticket.closedAt
          ? ` · ${ticket.closedBy === "customer" ? "ended by the customer" : "closed by the team"} ${fmtDate(ticket.closedAt)}`
          : ""}
      </div>
      {ticket.rating ? (
        <div className="mt-1 p-2 bg-paper border border-ink-faint rounded-ui">
          <div className="flex items-center gap-2">
            <Stars value={ticket.rating} />
            <span className="text-ink/60">
              for {ticket.ratedStaffName || "the team"} · {fmtDate(ticket.ratedAt)}
            </span>
          </div>
          {ticket.ratingComment && <p className="mt-1 text-ink/80 whitespace-pre-wrap">“{ticket.ratingComment}”</p>}
        </div>
      ) : null}
    </div>
  );
}

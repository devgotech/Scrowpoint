"use client";

import React from "react";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { TicketDetails } from "./TicketDetails";
import { fmtDate, pill } from "./shared";
import type { SupportMessageDTO, SupportTicketDTO } from "@/lib/api";

/** The thread column: the open ticket's details, messages, reply box and activity. */
export function Conversation({
  selected,
  ticket,
  messages,
  reply,
  setReply,
  busy,
  threadRef,
  messagesRef,
  closeTicket,
  sendReply,
  assign,
  setStatus,
  setConfirmTakeOver,
  heldByOther,
  heldByMe,
  ownTicket,
}: {
  selected: string | null;
  ticket: SupportTicketDTO | null;
  messages: SupportMessageDTO[];
  reply: string;
  setReply: (value: string) => void;
  busy: boolean;
  threadRef: React.RefObject<HTMLDivElement | null>;
  messagesRef: React.RefObject<HTMLDivElement | null>;
  closeTicket: () => void;
  sendReply: (close: boolean) => Promise<void>;
  assign: (action: "claim" | "release") => Promise<void>;
  setStatus: (status: "open" | "closed") => Promise<void>;
  setConfirmTakeOver: (open: boolean) => void;
  heldByOther: boolean;
  heldByMe: boolean;
  ownTicket: boolean;
}) {
  return (
    <div ref={threadRef} className={cn("scroll-mt-16 flex flex-col", selected ? "max-lg:animate-pane-in" : "max-lg:hidden")}>
      {selected && (
        <div className="lg:hidden border-b border-ink-faint px-2 py-1">
          <button
            type="button"
            onClick={closeTicket}
            className="inline-flex min-h-11 items-center gap-2 rounded-ui px-2 text-sm font-semibold text-ink hover:bg-paper"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All tickets
          </button>
        </div>
      )}
      {!selected && <p className="p-6 text-xs text-ink/60">Choose a ticket to read and reply.</p>}
      {selected && ticket?.ticketNumber !== selected && (
        <p role="status" className="p-6 text-xs text-ink/60">Opening {selected}…</p>
      )}
      {ticket && ticket.ticketNumber === selected && (
        <>
          <TicketDetails
            ticket={ticket}
            busy={busy}
            ownTicket={ownTicket}
            heldByMe={heldByMe}
            heldByOther={heldByOther}
            onAssign={(action) => void assign(action)}
            onTakeOver={() => setConfirmTakeOver(true)}
            onSetStatus={(status) => void setStatus(status)}
          />

          <div ref={messagesRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-paper/60 max-h-[60vh] lg:max-h-[420px]">
            {messages.map((m) => {
              const fromCustomer = m.sender === "user";
              return (
                <div key={m.id} className={cn("flex flex-col max-w-[85%]", fromCustomer ? "mr-auto items-start" : "ml-auto items-end")}>
                  <span className="font-mono text-micro text-ink-medium mb-0.5 px-1">
                    {fromCustomer ? ticket.userName || "Customer" : m.senderName} · {fmtDate(m.createdAt)}
                  </span>
                  <div
                    className={cn(
                      "p-3 text-xs leading-relaxed whitespace-pre-wrap break-words",
                      fromCustomer ? "bg-surface border border-ink-faint rounded-card" : "bg-ink text-surface"
                    )}
                  >
                    {m.text}
                  </div>
                </div>
              );
            })}
          </div>

          {ownTicket ? (
            <p className="p-4 border-t border-ink-faint text-xs text-ink/70">
              This is your own support ticket. Another team member has to handle it.
            </p>
          ) : ticket.status === "closed" ? (
            <p className="p-4 border-t border-ink-faint text-xs text-ink/60">
              This chat has ended. Reopen it to reply; the customer can also start a new chat.
            </p>
          ) : heldByOther ? (
            <p className="p-4 border-t border-ink-faint text-xs text-ink/70">
              {ticket.assignedName || "Another agent"} is handling this customer. Take the ticket over to reply, so the
              customer only ever hears from one person.
            </p>
          ) : (
            <div className="p-4 border-t border-ink-faint space-y-2">
              <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                rows={4}
                maxLength={4000}
                placeholder="Write a reply. It appears in the customer's chat and is emailed to them."
                className="w-full p-3 border border-ink/15 bg-surface text-xs text-ink outline-none focus:border-ink rounded-ui"
              />
              <p className="text-micro text-ink-medium">
                Never ask for passwords, codes or full card numbers. Check identity before discussing an account with a guest.
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={busy || !reply.trim()}
                  onClick={() => void sendReply(true)}
                  className={cn(pill, "border border-ink/15")}
                >
                  Send &amp; close
                </button>
                <button
                  type="button"
                  disabled={busy || !reply.trim()}
                  onClick={() => void sendReply(false)}
                  className={cn(pill, "bg-ink text-surface hover:bg-ink/85")}
                >
                  Send reply
                </button>
              </div>
            </div>
          )}

          {ticket.activity && ticket.activity.length > 0 && (
            <details className="px-4 pb-4 text-xs">
              <summary className="cursor-pointer font-secondary text-xs font-medium text-ink-medium">
                Activity ({ticket.activity.length})
              </summary>
              <ul className="mt-2 space-y-1 text-ink/70">
                {[...ticket.activity].reverse().map((event, i) => (
                  <li key={`${event.at}-${i}`}>
                    <span className="font-semibold text-ink">{event.staffName}</span> {event.action} ·{" "}
                    <span className="font-mono text-micro text-ink-medium">{fmtDate(event.at)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}

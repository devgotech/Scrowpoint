"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Inbox, Mail, RefreshCw, UserCheck, UserX } from "lucide-react";
import {
  adminSupportApi,
  type SupportMessageDTO,
  type SupportTicketDTO,
  type SupportTicketStatus,
  type SupportTicketSummaryDTO,
} from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Staff support inbox: tickets from the support chat, newest activity first.
 * Replies appear in the customer's chat and are emailed to them.
 */

type Filter = SupportTicketStatus | "all";
/** How often the open ticket and the ticket list refresh while visible. */
const THREAD_POLL_MS = 4000;
const LIST_POLL_MS = 10000;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "open", label: "Waiting on us" },
  { value: "answered", label: "Answered" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

const pill = "h-9 px-4 rounded-full text-xs font-mono uppercase tracking-wider font-bold disabled:opacity-40";

function fmtWait(seconds: number): string {
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d`;
}

function fmtDate(value?: string) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

export function SupportInbox() {
  const [filter, setFilter] = useState<Filter>("open");
  const [tickets, setTickets] = useState<SupportTicketSummaryDTO[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [ticket, setTicket] = useState<SupportTicketDTO | null>(null);
  const [messages, setMessages] = useState<SupportMessageDTO[]>([]);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async (which: Filter) => {
    const res = await adminSupportApi.list(which);
    if (!res.ok || !res.data) {
      setListError(res.error || "Could not load tickets.");
      return;
    }
    setListError(null);
    setTickets(res.data.tickets ?? []);
  }, []);

  const loadThread = useCallback(async (number: string) => {
    const res = await adminSupportApi.thread(number);
    if (!res.ok || !res.data) {
      setNotice(res.error || `Could not open ${number}.`);
      return;
    }
    setTicket(res.data.ticket);
    setMessages(res.data.messages ?? []);
  }, []);

  // Deep link from the alert email: /admin/support?ticket=SUP-4101
  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.search).get("ticket");
    if (!fromLink) return;
    const t = window.setTimeout(() => {
      setSelected(fromLink.toUpperCase());
      setFilter("all");
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  // Refresh often while the page is visible, so new tickets and customer
  // messages show up within seconds; skip it while the tab is in the background.
  useEffect(() => {
    const first = window.setTimeout(() => void loadList(filter), 0);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadList(filter);
    }, LIST_POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [filter, loadList]);

  useEffect(() => {
    if (!selected) return;
    const first = window.setTimeout(() => void loadThread(selected), 0);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadThread(selected);
    }, THREAD_POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [selected, loadThread]);

  const sendReply = async (close: boolean) => {
    if (!ticket || !reply.trim()) return;
    setBusy(true);
    const res = await adminSupportApi.reply(ticket.ticketNumber, reply.trim(), close);
    setBusy(false);
    if (!res.ok || !res.data) {
      setNotice(res.error || "The reply was not sent.");
      return;
    }
    setReply("");
    setNotice(
      res.data.emailed
        ? `Reply sent to the chat. An email copy is on its way to ${ticket.userEmail}.`
        : "Reply added to the chat. This customer left no email, so they'll only see it in the chat."
    );
    await Promise.all([loadThread(ticket.ticketNumber), loadList(filter)]);
  };

  const setStatus = async (status: "open" | "closed") => {
    if (!ticket) return;
    setBusy(true);
    const res = await adminSupportApi.setStatus(ticket.ticketNumber, status);
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || "Could not change the ticket.");
      return;
    }
    await Promise.all([loadThread(ticket.ticketNumber), loadList(filter)]);
  };

  return (
    <section className="border border-ink/15 bg-surface rounded-card">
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
              onClick={() => setFilter(f.value)}
              className={cn(pill, filter === f.value ? "bg-ink text-white" : "border border-ink/15 text-ink")}
            >
              {f.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void loadList(filter)}
            className={cn(pill, "border border-ink/15 text-ink")}
            aria-label="Refresh"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2 text-xs font-mono bg-trust/10 text-trust-strong flex justify-between gap-4">
          <span>{notice}</span>
          <button type="button" className="underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-[360px_1fr] min-h-[520px]">
        {/* Ticket list */}
        <ul className="border-b lg:border-b-0 lg:border-r border-ink-faint max-h-[640px] overflow-y-auto">
          {listError && <li className="p-4 text-xs text-state-error">{listError}</li>}
          {!listError && tickets.length === 0 && (
            <li className="p-6 text-xs text-ink/60">No tickets here.</li>
          )}
          {tickets.map((t) => (
            <li key={t.ticketNumber}>
              <button
                type="button"
                onClick={() => setSelected(t.ticketNumber)}
                className={cn(
                  "w-full text-left p-4 border-b border-ink-faint hover:bg-paper transition-colors",
                  selected === t.ticketNumber && "bg-paper"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold">{t.ticketNumber}</span>
                  {t.status === "open" && (
                    <span className="font-mono text-micro text-accent-orange">waiting {fmtWait(t.customerWaitingSec)}</span>
                  )}
                  {t.status !== "open" && <span className="font-mono text-micro text-ink/50">{t.status}</span>}
                </div>
                <div className="mt-1 text-xs font-semibold truncate">
                  {t.userName || t.userEmail || "Guest"}
                  {t.signedIn && <span className="ml-1 text-trust-strong">· signed in</span>}
                </div>
                <div className="mt-1 text-xs text-ink/65 line-clamp-2">
                  {t.lastSender === "agent" ? "You: " : ""}
                  {t.lastMessage}
                </div>
              </button>
            </li>
          ))}
        </ul>

        {/* Thread */}
        <div className="flex flex-col">
          {!ticket && <p className="p-6 text-xs text-ink/60">Choose a ticket to read and reply.</p>}
          {ticket && (
            <>
              <div className="p-4 border-b border-ink-faint space-y-1 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-sm">
                    {ticket.ticketNumber} · {ticket.status}
                  </span>
                  {ticket.status === "closed" ? (
                    <button type="button" disabled={busy} onClick={() => void setStatus("open")} className={cn(pill, "border border-ink/15")}>
                      Reopen
                    </button>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => void setStatus("closed")} className={cn(pill, "border border-ink/15")}>
                      Close
                    </button>
                  )}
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
                <div className="text-ink/50">Opened {fmtDate(ticket.createdAt)}</div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-paper/60 max-h-[420px]">
                {messages.map((m) => {
                  const fromCustomer = m.sender === "user";
                  return (
                    <div key={m.id} className={cn("flex flex-col max-w-[85%]", fromCustomer ? "mr-auto items-start" : "ml-auto items-end")}>
                      <span className="font-mono text-micro text-ink/55 mb-0.5 px-1">
                        {fromCustomer ? ticket.userName || "Customer" : m.senderName} · {fmtDate(m.createdAt)}
                      </span>
                      <div
                        className={cn(
                          "p-3 text-xs leading-relaxed whitespace-pre-wrap break-words",
                          fromCustomer ? "bg-surface border border-ink-faint rounded-card" : "bg-ink text-white"
                        )}
                      >
                        {m.text}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-4 border-t border-ink-faint space-y-2">
                <textarea
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  rows={4}
                  maxLength={4000}
                  placeholder="Write a reply. It appears in the customer's chat and is emailed to them."
                  className="w-full p-3 border border-ink/15 bg-surface text-xs text-ink outline-none focus:border-ink rounded-ui"
                />
                <p className="text-micro text-ink/55">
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
                    className={cn(pill, "bg-ink text-white hover:bg-accent-orange")}
                  >
                    Send reply
                  </button>
                </div>
              </div>

              {ticket.activity && ticket.activity.length > 0 && (
                <details className="px-4 pb-4 text-xs">
                  <summary className="cursor-pointer font-mono text-micro uppercase tracking-wider text-ink/60">
                    Staff activity ({ticket.activity.length})
                  </summary>
                  <ul className="mt-2 space-y-1 text-ink/70">
                    {[...ticket.activity].reverse().map((event, i) => (
                      <li key={`${event.at}-${i}`}>
                        <span className="font-semibold text-ink">{event.staffName}</span> {event.action} ·{" "}
                        <span className="font-mono text-micro text-ink/55">{fmtDate(event.at)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export default SupportInbox;

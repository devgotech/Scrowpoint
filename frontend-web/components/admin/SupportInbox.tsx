"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Inbox, Mail, RefreshCw, Star, UserCheck, UserX } from "lucide-react";
import {
  adminSupportApi,
  type SupportAgentRatingDTO,
  type SupportMessageDTO,
  type SupportTicketDTO,
  type SupportTicketStatus,
  type SupportTicketSummaryDTO,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/providers/AuthContext";
import { ConfirmDialog } from "@/components/ui/dialog";

/**
 * Staff support inbox: tickets from the support chat, newest activity first.
 * Replies appear in the customer's chat and are emailed to them.
 *
 * Each ticket has one agent at a time: replying to an unassigned ticket assigns
 * it to you, and another agent has to take it over before they can reply, so a
 * customer never gets two people answering at once. Customers can rate a chat
 * once it ends; ratings count for the assigned agent.
 */

type Filter = SupportTicketStatus | "all";
type Owner = "mine" | "unassigned" | "everyone";

const OWNERS: { value: Owner; label: string }[] = [
  { value: "everyone", label: "Everyone's" },
  { value: "mine", label: "Mine" },
  { value: "unassigned", label: "Unassigned" },
];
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

function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex", className)} aria-label={`${value.toFixed(1)} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("h-3.5 w-3.5", n <= Math.round(value) ? "fill-accent-orange text-accent-orange" : "text-ink/25")} />
      ))}
    </span>
  );
}

export function SupportInbox() {
  const { user } = useAuth();
  const myId = user?.id ?? "";
  const [filter, setFilter] = useState<Filter>("open");
  const [owner, setOwner] = useState<Owner>("everyone");
  const [ratings, setRatings] = useState<{ agents: SupportAgentRatingDTO[]; all: boolean } | null>(null);
  const [tickets, setTickets] = useState<SupportTicketSummaryDTO[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [ticket, setTicket] = useState<SupportTicketDTO | null>(null);
  const [messages, setMessages] = useState<SupportMessageDTO[]>([]);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmTakeOver, setConfirmTakeOver] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  // True while a chat we opened on a phone has its own history entry, so the
  // phone's back button (and our Back button) return to the list.
  const pushedRef = useRef(false);
  const scrollToThreadRef = useRef(false);

  const isPhone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches;

  const openTicket = (number: string) => {
    setSelected(number);
    setReply("");
    if (isPhone()) {
      const url = new URL(window.location.href);
      url.searchParams.set("ticket", number);
      window.history.pushState({ supportTicket: number }, "", url);
      pushedRef.current = true;
      scrollToThreadRef.current = true;
    }
  };

  const closeTicket = () => {
    if (pushedRef.current) {
      window.history.back();
      return;
    }
    setSelected(null);
    setTicket(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("ticket")) {
      url.searchParams.delete("ticket");
      window.history.replaceState(null, "", url);
    }
  };

  // Back (the phone's or ours) closes the chat and shows the list again; the
  // browser puts the list back where it was scrolled.
  useEffect(() => {
    const onPop = () => {
      pushedRef.current = false;
      const fromUrl = new URLSearchParams(window.location.search).get("ticket");
      setSelected(fromUrl ? fromUrl.toUpperCase() : null);
      if (!fromUrl) setTicket(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const loadList = useCallback(async (which: Filter) => {
    const res = await adminSupportApi.list(which);
    if (!res.ok || !res.data) {
      setListError(res.error || "Could not load tickets.");
      return;
    }
    setListError(null);
    setTickets(res.data.tickets ?? []);
  }, []);

  const loadRatings = useCallback(async () => {
    const res = await adminSupportApi.ratings();
    if (res.ok && res.data) setRatings({ agents: res.data.agents ?? [], all: res.data.all });
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void loadRatings(), 0);
    return () => window.clearTimeout(t);
  }, [loadRatings]);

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

  // On a phone, bring the opened chat to the top once the list is hidden.
  const threadReady = Boolean(selected && ticket?.ticketNumber === selected);
  useEffect(() => {
    if (!scrollToThreadRef.current || !threadReady) return;
    scrollToThreadRef.current = false;
    threadRef.current?.scrollIntoView({ block: "start" });
  }, [threadReady]);

  // Open each chat at its newest message, and follow new ones as they arrive.
  const lastMessageId = messages[messages.length - 1]?.id;
  useEffect(() => {
    const box = messagesRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [selected, lastMessageId]);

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

  const assign = async (action: "claim" | "release") => {
    if (!ticket) return;
    setBusy(true);
    const res = await adminSupportApi.assign(ticket.ticketNumber, action);
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || "Could not change who has the ticket.");
      return;
    }
    await Promise.all([loadThread(ticket.ticketNumber), loadList(filter)]);
  };

  const visibleTickets = tickets.filter((t) =>
    owner === "mine" ? t.assignedTo === myId : owner === "unassigned" ? !t.assignedTo : true
  );
  const heldByOther = Boolean(ticket?.assignedTo && ticket.assignedTo !== myId);
  const heldByMe = Boolean(ticket?.assignedTo && ticket.assignedTo === myId);
  // A staff member who opened this chat as a customer can read it but not handle it (the server refuses too).
  const ownTicket = Boolean(myId && ticket?.signedIn && ticket.userId === myId);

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
    <section ref={rootRef} className="scroll-mt-20 border border-ink/15 bg-surface rounded-card">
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
        <div className="flex flex-wrap items-center gap-2 w-full">
          {OWNERS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => setOwner(o.value)}
              className={cn(pill, "h-7 px-3", owner === o.value ? "bg-trust-strong text-white" : "border border-ink/15 text-ink")}
            >
              {o.label}
            </button>
          ))}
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
        <ul className={cn("border-b lg:border-b-0 lg:border-r border-ink-faint lg:max-h-[640px] lg:overflow-y-auto", selected && "max-lg:hidden")}>
          {listError && <li className="p-4 text-xs text-state-error">{listError}</li>}
          {!listError && visibleTickets.length === 0 && (
            <li className="p-6 text-xs text-ink/60">No tickets here.</li>
          )}
          {visibleTickets.map((t) => (
            <li key={t.ticketNumber}>
              <button
                type="button"
                onClick={() => openTicket(t.ticketNumber)}
                aria-current={selected === t.ticketNumber || undefined}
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
                  {t.lastSender === "agent" ? "Team: " : ""}
                  {t.lastMessage}
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-micro">
                  <span className={t.assignedTo ? (t.assignedTo === myId ? "text-trust-strong" : "text-ink/60") : "text-accent-orange"}>
                    {t.assignedTo ? (t.assignedTo === myId ? "Assigned to you" : `With ${t.assignedName || "another agent"}`) : "Unassigned"}
                  </span>
                  {t.rating ? <Stars value={t.rating} /> : null}
                </div>
              </button>
            </li>
          ))}
        </ul>

        {/* Thread */}
        <div key={selected ?? "none"} ref={threadRef} className={cn("scroll-mt-16 flex flex-col", selected ? "max-lg:animate-pane-in" : "max-lg:hidden")}>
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
              <div className="p-4 border-b border-ink-faint space-y-1 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-sm">
                    {ticket.ticketNumber} · {ticket.status}
                  </span>
                  <div className={cn("flex flex-wrap gap-2", ownTicket && "hidden")}>
                    {ticket.status !== "closed" && !ticket.assignedTo && (
                      <button type="button" disabled={busy} onClick={() => void assign("claim")} className={cn(pill, "bg-ink text-white")}>
                        Assign to me
                      </button>
                    )}
                    {ticket.status !== "closed" && heldByOther && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmTakeOver(true)}
                        className={cn(pill, "border border-ink/15")}
                      >
                        Take over
                      </button>
                    )}
                    {heldByMe && ticket.status !== "closed" && (
                      <button type="button" disabled={busy} onClick={() => void assign("release")} className={cn(pill, "border border-ink/15")}>
                        Release
                      </button>
                    )}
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
                </div>
                <div className={cn("font-mono text-micro", heldByMe ? "text-trust-strong" : heldByOther ? "text-accent-orange" : "text-ink/60")}>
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
                <div className="text-ink/50">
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

              <div ref={messagesRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-paper/60 max-h-[60vh] lg:max-h-[420px]">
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
              )}

              {ticket.activity && ticket.activity.length > 0 && (
                <details className="px-4 pb-4 text-xs">
                  <summary className="cursor-pointer font-mono text-micro uppercase tracking-wider text-ink/60">
                    Activity ({ticket.activity.length})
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

      {ratings && (
        <div className="border-t border-ink-faint p-4">
          <h3 className="font-mono text-micro uppercase tracking-wider text-ink/60 mb-2">
            {ratings.all ? "Customer ratings by agent" : "Your customer ratings"}
          </h3>
          {ratings.agents.length === 0 ? (
            <p className="text-xs text-ink/60">No ratings yet. Customers can rate a chat after it ends.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ratings.agents.map((a) => (
                <li key={a.staffId} className="border border-ink-faint rounded-ui p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{a.staffName || "Agent"}</span>
                    <span className="font-mono">
                      {a.average.toFixed(1)} · {a.count} rating{a.count === 1 ? "" : "s"}
                    </span>
                  </div>
                  <Stars value={a.average} />
                  {a.recent
                    .filter((r) => r.comment)
                    .slice(0, 2)
                    .map((r) => (
                      <p key={r.ticketNumber} className="text-ink/70">
                        “{r.comment}” <span className="font-mono text-micro text-ink/50">{r.ticketNumber}</span>
                      </p>
                    ))}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {ticket && (
        <ConfirmDialog
          open={confirmTakeOver}
          onOpenChange={setConfirmTakeOver}
          title={`Take this ticket over from ${ticket.assignedName || "the other agent"}?`}
          description="They won't be able to reply until it's handed back."
          confirmLabel="Take over"
          onConfirm={() => assign("claim")}
        />
      )}
    </section>
  );
}

export default SupportInbox;

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  adminSupportApi,
  type SupportAgentRatingDTO,
  type SupportMessageDTO,
  type SupportTicketDTO,
  type SupportTicketSummaryDTO,
} from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";
import { LIST_POLL_MS, THREAD_POLL_MS, type Filter, type Owner } from "./shared";

/**
 * State for the staff support inbox: the ticket list and the open ticket,
 * polling while the tab is visible, and the ?ticket= deep link / phone
 * history entry for an opened chat.
 */
export function useSupportInbox() {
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

  return {
    myId,
    filter,
    setFilter,
    owner,
    setOwner,
    ratings,
    listError,
    selected,
    ticket,
    messages,
    reply,
    setReply,
    busy,
    notice,
    setNotice,
    confirmTakeOver,
    setConfirmTakeOver,
    rootRef,
    messagesRef,
    threadRef,
    openTicket,
    closeTicket,
    loadList,
    sendReply,
    assign,
    setStatus,
    visibleTickets,
    heldByOther,
    heldByMe,
    ownTicket,
  };
}

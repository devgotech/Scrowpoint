"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supportApi, type SupportConversationDTO, type SupportTicketDTO } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";
import {
  POLL_MS,
  SUPPORT_EMAIL,
  WELCOME,
  keepSession,
  keptSessions,
  rememberCurrentSession,
  supportSessionId,
  toChatMessage,
  type ChatMessage,
} from "./storage";

type Confirming = null | "end";

/**
 * State for the support chat window: the current conversation, polling for
 * staff replies while open, "Your chats", unsent drafts, ending and rating.
 */
export function useSupportChat(owner: string, isOpen: boolean) {
  const { isAuthenticated, user } = useAuth();
  // Only read in event handlers and effects, never rendered, so the server's
  // empty value can't cause a hydration mismatch.
  const [sessionId, setSessionId] = useState(() => supportSessionId(owner));
  const [inputText, setInputText] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [ticket, setTicket] = useState<SupportTicketDTO | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  // The stars picked here; until the customer picks, an earlier rating shows.
  const [pickedRating, setRating] = useState(0);
  const [ratingComment, setRatingComment] = useState("");
  const [ratingSavedHere, setRatingSaved] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  // "Your chats": null while closed, otherwise the list (loading until fetched).
  const [chatList, setChatList] = useState<SupportConversationDTO[] | "loading" | null>(null);
  // Unsent text per chat, so switching chats doesn't lose it.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const ticketNumber = ticket?.ticketNumber ?? null;
  const ended = ticket?.status === "closed";
  const rating = pickedRating || ticket?.rating || 0;
  const ratingSaved = ratingSavedHere || (!pickedRating && Boolean(ticket?.rating));

  const load = useCallback(async () => {
    if (!sessionId) return;
    const res = await supportApi.conversation(sessionId);
    if (!res.ok || !res.data) return;
    setTicket(res.data.ticket ?? null);
    if (Array.isArray(res.data.messages) && res.data.messages.length > 0) {
      setMessages((current) => {
        const failed = current.filter((m) => m.failed);
        return [...res.data!.messages.map(toChatMessage), ...failed];
      });
    }
  }, [sessionId]);

  // Load the conversation when opened, then check for staff replies (and for
  // the team ending or reopening the chat).
  useEffect(() => {
    if (!isOpen || !sessionId) return;
    const first = window.setTimeout(() => void load(), 0);
    const timer = ticketNumber
      ? window.setInterval(() => {
          if (!document.hidden) void load();
        }, POLL_MS)
      : undefined;
    return () => {
      window.clearTimeout(first);
      if (timer) window.clearInterval(timer);
    };
  }, [isOpen, sessionId, ticketNumber, load]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, isOpen, ended]);

  const needsEmail = !isAuthenticated && !ticketNumber;

  /** Shows a chat: a fresh one (no id) or an earlier one. The current chat is kept in "Your chats". */
  const switchTo = (nextSessionId?: string) => {
    if (ticket) keepSession(owner, sessionId);
    setDrafts((current) => ({ ...current, [sessionId]: inputText }));
    const next = nextSessionId ?? supportSessionId(owner, true);
    if (nextSessionId) rememberCurrentSession(owner, nextSessionId);
    setSessionId(next);
    setInputText(drafts[next] ?? "");
    setTicket(null);
    setMessages([WELCOME]);
    setRating(0);
    setRatingComment("");
    setRatingSaved(false);
    setConfirming(null);
    setChatList(null);
    setError(null);
  };
  const resetToNewChat = () => switchTo();

  const openChatList = async () => {
    if (ticket) keepSession(owner, sessionId);
    setConfirming(null);
    setChatList("loading");
    const res = await supportApi.conversations(keptSessions(owner));
    setChatList(res.ok && res.data ? res.data.conversations : []);
    if (!res.ok) setError("We couldn't load your chats. Please try again.");
  };

  const endChat = async () => {
    if (!sessionId || busy) return false;
    setBusy(true);
    const res = await supportApi.endConversation(sessionId);
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "We couldn't end the chat. Please try again.");
      return false;
    }
    setTicket(res.data.ticket);
    setConfirming(null);
    setError(null);
    return true;
  };

  const submitRating = async () => {
    if (!sessionId || !rating || busy) return;
    setBusy(true);
    const res = await supportApi.rate(sessionId, rating, ratingComment.trim() || undefined);
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "We couldn't save your rating. Please try again.");
      return;
    }
    setTicket(res.data.ticket);
    setRatingSaved(true);
    setError(null);
  };

  /** Picks stars; the first pick brings back an earlier comment so it can be edited. */
  const pickRating = (value: number) => {
    if (!pickedRating && ticket?.ratingComment) setRatingComment(ticket.ratingComment);
    setRating(value);
    setRatingSaved(false);
  };

  const handleSend = async () => {
    const text = inputText.trim();
    if (!text || sending || !sessionId) return;
    const email = guestEmail.trim();
    if (needsEmail && email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
      setError("Please check your email address, or leave it empty.");
      return;
    }
    setError(null);
    setSending(true);
    const localId = `local-${Date.now()}`;
    setMessages((prev) => [...prev, { id: localId, sender: "user", text, time: "Sending…" }]);
    setInputText("");

    const res = ticketNumber
      ? await supportApi.sendMessage({ sessionId, text })
      : await supportApi.startTicket({
          sessionId,
          message: text,
          category: "general",
          userEmail: needsEmail && email ? email : undefined,
        });
    setSending(false);

    if (res.status === 409) {
      // The chat ended (staff closed it) or belongs to another account: keep
      // the text so it can go into a new chat.
      setMessages((prev) => prev.filter((m) => m.id !== localId));
      setInputText(text);
      if (/another account/i.test(res.error || "")) {
        resetToNewChat();
        setError("That chat belonged to another account, so we've started a new one. Press send again.");
      } else {
        await load();
        setError(res.error || "This chat has ended. Start a new chat to keep talking to us.");
      }
      return;
    }

    if (!res.ok || !res.data) {
      setMessages((prev) =>
        prev.map((m) => (m.id === localId ? { ...m, time: "Not sent", failed: true } : m))
      );
      setInputText(text);
      setError(
        res.status === 429
          ? res.error || "You're sending messages too quickly. Please wait a few minutes."
          : `Your message didn't send. Please try again, or email ${SUPPORT_EMAIL}.`
      );
      return;
    }

    const data = res.data;
    if (data.ticket) setTicket(data.ticket);
    keepSession(owner, sessionId);
    setDrafts((current) => {
      const rest = { ...current };
      delete rest[sessionId];
      return rest;
    });
    setMessages((prev) => {
      const next = prev.filter((m) => m.id !== localId && !m.failed);
      next.push(toChatMessage(data.userMessage));
      if (data.agentReply) next.push(toChatMessage(data.agentReply));
      return next;
    });
  };

  return {
    isAuthenticated,
    user,
    sessionId,
    inputText,
    setInputText,
    guestEmail,
    setGuestEmail,
    ticket,
    messages,
    sending,
    error,
    confirming,
    setConfirming,
    busy,
    rating,
    ratingComment,
    setRatingComment,
    ratingSaved,
    listRef,
    chatList,
    setChatList,
    drafts,
    ticketNumber,
    ended,
    needsEmail,
    switchTo,
    resetToNewChat,
    openChatList,
    endChat,
    submitRating,
    pickRating,
    handleSend,
  };
}

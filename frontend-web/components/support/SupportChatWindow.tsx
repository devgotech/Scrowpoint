"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LifeBuoy, MessageSquarePlus, Send, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FAQQuickLinks } from "./FAQQuickLinks";
import { cn } from "@/lib/utils";
import { supportApi, type SupportMessageDTO, type SupportTicketDTO } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";

/**
 * Support chat. Messages go to the Scrowpoint support team, who reply from the
 * admin support inbox; replies appear here and are emailed to the customer.
 * There are no automatic answers beyond the one acknowledgement that confirms
 * the ticket number.
 *
 * Each account (and guests) has its own conversation on a device, so signing
 * in as someone else never shows the previous person's chat; the server checks
 * this too. The customer can end a chat, rate it, and start a new one.
 */

export const SUPPORT_EMAIL = "support@scrowpoint.com";
const SESSION_KEY_PREFIX = "sp_support_session_id:";
/** Used before conversations were kept per account; no longer read. */
const LEGACY_SESSION_KEY = "sp_support_session_id";
const VALID_SESSION = /^[A-Za-z0-9_-]{24,128}$/;
/** How often an open chat checks for staff replies (only while the tab is visible). */
const POLL_MS = 4000;

interface ChatMessage {
  id: string;
  sender: "agent" | "user";
  senderName?: string;
  text: string;
  time: string;
  failed?: boolean;
}

/**
 * The conversation key for this account (or "guest") on this device. It is
 * private: together with the account, it is what lets someone read the chat,
 * so it must be random. fresh replaces it, starting a new conversation.
 */
function supportSessionId(owner: string, fresh = false): string {
  if (typeof window === "undefined") return "";
  const key = SESSION_KEY_PREFIX + owner;
  try {
    window.localStorage.removeItem(LEGACY_SESSION_KEY);
    const existing = window.localStorage.getItem(key);
    if (!fresh && existing && VALID_SESSION.test(existing)) return existing;
    const generated = `sp-sup-${window.crypto.randomUUID()}`;
    window.localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `sp-sup-${window.crypto.randomUUID()}`;
  }
}

function toChatMessage(m: SupportMessageDTO): ChatMessage {
  return {
    id: m.id,
    sender: m.sender === "user" ? "user" : "agent",
    senderName: m.sender === "agent" ? m.senderName : undefined,
    text: m.text,
    time: m.time || "",
  };
}

const WELCOME: ChatMessage = {
  id: "welcome",
  sender: "agent",
  senderName: "Scrowpoint Support",
  text: "Hi! Tell us what you need help with. Our support team reads every message and replies here.",
  time: "",
};

export interface SupportChatWindowProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Whose conversation this is: the signed-in user's id, or "guest". Mount the
   * window with key={owner} so switching accounts starts from a clean slate.
   */
  owner: string;
  className?: string;
}

type Confirming = null | "end" | "new";

export function SupportChatWindow({ isOpen, onClose, owner, className }: SupportChatWindowProps) {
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

  if (!isOpen) return null;

  const needsEmail = !isAuthenticated && !ticketNumber;

  /** Forgets this conversation on this device and opens an empty one. */
  const resetToNewChat = () => {
    setSessionId(supportSessionId(owner, true));
    setTicket(null);
    setMessages([WELCOME]);
    setRating(0);
    setRatingComment("");
    setRatingSaved(false);
    setConfirming(null);
    setError(null);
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

  const startNewChat = async () => {
    // An open chat is ended first, so the team doesn't wait on it.
    if (ticket && !ended && !(await endChat())) return;
    resetToNewChat();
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
    setMessages((prev) => {
      const next = prev.filter((m) => m.id !== localId && !m.failed);
      next.push(toChatMessage(data.userMessage));
      if (data.agentReply) next.push(toChatMessage(data.agentReply));
      return next;
    });
  };

  return (
    <div
      className={cn(
        // Never taller than the space above the launcher (bottom-20 on phones,
        // bottom-6 from sm), so the header and close button stay on screen.
        "w-[340px] sm:w-[380px] h-[540px] max-h-[calc(100dvh-6rem)] sm:max-h-[calc(100dvh-3rem)] border border-ink/15 bg-surface shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 z-50 rounded-ui",
        className
      )}
      role="dialog"
      aria-label="Scrowpoint support chat"
    >
      {/* Header */}
      <div className="bg-ink text-white p-3.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center bg-trust text-ink font-bold">
            <LifeBuoy className="h-4 w-4" />
          </div>
          <div>
            <h4 className="font-primary text-xs font-bold leading-tight tracking-[-0.02em]">Scrowpoint Support</h4>
            <span className="font-mono text-caption text-white/70">
              {ticketNumber
                ? ended
                  ? `Ticket ${ticketNumber} · chat ended`
                  : `Ticket ${ticketNumber} · we reply here and by email`
                : "We reply here and by email"}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {ticket && !ended && (
            <button
              type="button"
              onClick={() => setConfirming("end")}
              className="font-mono text-micro text-white/70 hover:text-white border border-white/25 hover:border-white/60 px-2 py-1 rounded-ui transition-colors cursor-pointer"
            >
              End chat
            </button>
          )}
          {ticket && (
            <button
              type="button"
              onClick={() => (ended ? resetToNewChat() : setConfirming("new"))}
              className="text-white/70 hover:text-white p-1 transition-colors cursor-pointer"
              aria-label="Start a new chat"
              title="Start a new chat"
            >
              <MessageSquarePlus className="h-4.5 w-4.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="text-white/60 hover:text-white p-1 transition-colors cursor-pointer"
            aria-label="Minimise support chat"
            title="Minimise (your chat stays open)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {confirming && (
        <div className="bg-paper border-b border-ink-faint px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0" role="alert">
          <p className="text-micro font-secondary text-ink">
            {confirming === "end"
              ? "End this chat? You can rate it, and start a new one any time."
              : "Start a new chat? This ends the current one."}
          </p>
          <div className="flex gap-1.5 shrink-0">
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-micro"
              disabled={busy}
              onClick={() => void (confirming === "end" ? endChat() : startNewChat())}
            >
              {confirming === "end" ? "End chat" : "New chat"}
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-micro" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Messages (the quick links scroll with them, so on short screens the
          header and the composer always stay visible) */}
      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 bg-paper/70" aria-live="polite">
        {!ticketNumber && <FAQQuickLinks className="-mx-4 -mt-4" />}
        {messages.map((msg) => {
          const isUser = msg.sender === "user";
          return (
            <div
              key={msg.id}
              className={cn("flex flex-col max-w-[85%]", isUser ? "ml-auto items-end" : "mr-auto items-start")}
            >
              {!isUser && msg.senderName && (
                <span className="font-mono text-micro text-ink/55 mb-0.5 px-1">{msg.senderName}</span>
              )}
              <div
                className={cn(
                  "p-3 text-xs font-secondary leading-relaxed whitespace-pre-wrap break-words",
                  isUser ? "bg-ink text-white" : "bg-surface text-ink border border-ink-faint rounded-card",
                  msg.failed && "opacity-60"
                )}
              >
                {msg.text}
              </div>
              {msg.time && (
                <span className={cn("font-mono text-micro mt-0.5 px-1", msg.failed ? "text-state-error" : "text-ink/55")}>
                  {msg.time}
                </span>
              )}
            </div>
          );
        })}
        {ended && (
          <p className="text-center font-mono text-micro text-ink/55 pt-1">
            {ticket?.closedBy === "customer" ? "You ended this chat" : "Our team closed this chat"}
            {ticketNumber ? ` · ${ticketNumber}` : ""}
          </p>
        )}
      </div>

      {ended ? (
        <div className="p-3 bg-surface border-t border-ink-faint space-y-2.5 shrink-0">
          {error && <p className="text-micro font-secondary text-state-error">{error}</p>}
          <div>
            <p className="text-xs font-secondary font-semibold text-ink">
              {ratingSaved ? "Thanks for your feedback" : "How did we do?"}
            </p>
            <div className="flex gap-1 mt-1" role="radiogroup" aria-label="Rate this chat from 1 to 5 stars">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={rating === value}
                  aria-label={`${value} star${value > 1 ? "s" : ""}`}
                  onClick={() => {
                    if (!pickedRating && ticket?.ratingComment) setRatingComment(ticket.ratingComment);
                    setRating(value);
                    setRatingSaved(false);
                  }}
                  className="p-0.5 cursor-pointer"
                >
                  <Star className={cn("h-5 w-5", value <= rating ? "fill-accent-orange text-accent-orange" : "text-ink/30")} />
                </button>
              ))}
            </div>
          </div>
          {rating > 0 && !ratingSaved && (
            <>
              <textarea
                value={ratingComment}
                onChange={(e) => setRatingComment(e.target.value)}
                rows={2}
                maxLength={1000}
                placeholder="Anything we could do better? (optional)"
                aria-label="Comment on this chat"
                className="w-full py-2 px-3 border border-ink/15 bg-surface text-xs font-secondary text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink rounded-ui resize-none"
              />
              <Button type="button" size="sm" className="h-8 text-xs" disabled={busy} onClick={() => void submitRating()}>
                Send rating
              </Button>
            </>
          )}
          <Button type="button" variant="outline" size="sm" className="w-full h-9 text-xs font-semibold" onClick={resetToNewChat}>
            <MessageSquarePlus className="h-3.5 w-3.5 mr-1.5" /> Start a new chat
          </Button>
        </div>
      ) : (
      <div className="p-3 bg-surface border-t border-ink-faint space-y-2 shrink-0">
        {error && <p className="text-micro font-secondary text-state-error">{error}</p>}
        {needsEmail && (
          <input
            type="email"
            value={guestEmail}
            onChange={(e) => setGuestEmail(e.target.value)}
            placeholder="Your email, so we can reply (optional)"
            autoComplete="email"
            className="w-full h-9 px-3 border border-ink/15 bg-surface text-xs font-secondary text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink rounded-ui"
          />
        )}
        {isAuthenticated && !ticketNumber && user?.email && (
          <p className="text-micro font-secondary text-ink/60">We&apos;ll email replies to {user.email}.</p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={1}
            maxLength={4000}
            placeholder="Type your message…"
            aria-label="Message to Scrowpoint support"
            className="flex-1 min-h-9 max-h-24 py-2 px-3 border border-ink/15 bg-surface text-xs font-secondary text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink rounded-ui resize-none"
          />
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => void handleSend()}
            disabled={sending || !inputText.trim()}
            className="h-9 px-3.5 rounded-full text-xs font-semibold"
            aria-label="Send message"
          >
            <Send className="h-3.5 w-3.5" />
          </Button>
        </div>
        <p className="text-micro font-secondary text-ink/50">
          Prefer email? Write to <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> ·{" "}
          <Link className="underline" href="/support">Help centre</Link>
        </p>
      </div>
      )}
    </div>
  );
}

export default SupportChatWindow;

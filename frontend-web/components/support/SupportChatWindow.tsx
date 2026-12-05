"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LifeBuoy, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FAQQuickLinks } from "./FAQQuickLinks";
import { cn } from "@/lib/utils";
import { supportApi, type SupportMessageDTO } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";

/**
 * Support chat. Messages go to the Scrowpoint support team, who reply from the
 * admin support inbox; replies appear here and are emailed to the customer.
 * There are no automatic answers beyond the one acknowledgement that confirms
 * the ticket number.
 */

export const SUPPORT_EMAIL = "support@scrowpoint.com";
const SESSION_KEY = "sp_support_session_id";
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

/** The conversation key is private: anyone holding it can read the chat, so it must be random. */
function supportSessionId(): string {
  if (typeof window === "undefined") return "";
  try {
    const existing = window.localStorage.getItem(SESSION_KEY);
    if (existing && VALID_SESSION.test(existing)) return existing;
    const generated = `sp-sup-${window.crypto.randomUUID()}`;
    window.localStorage.setItem(SESSION_KEY, generated);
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
  className?: string;
}

export function SupportChatWindow({ isOpen, onClose, className }: SupportChatWindowProps) {
  const { isAuthenticated, user } = useAuth();
  // Only read in event handlers and effects, never rendered, so the server's
  // empty value can't cause a hydration mismatch.
  const [sessionId] = useState(supportSessionId);
  const [inputText, setInputText] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [ticketNumber, setTicketNumber] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!sessionId) return;
    const res = await supportApi.conversation(sessionId);
    if (!res.ok || !res.data) return;
    if (res.data.ticket?.ticketNumber) setTicketNumber(res.data.ticket.ticketNumber);
    if (Array.isArray(res.data.messages) && res.data.messages.length > 0) {
      setMessages((current) => {
        const failed = current.filter((m) => m.failed);
        return [...res.data!.messages.map(toChatMessage), ...failed];
      });
    }
  }, [sessionId]);

  // Load the conversation when opened, then check for staff replies.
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
  }, [messages, isOpen]);

  if (!isOpen) return null;

  const needsEmail = !isAuthenticated && !ticketNumber;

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
    if (data.ticket?.ticketNumber) setTicketNumber(data.ticket.ticketNumber);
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
              {ticketNumber ? `Ticket ${ticketNumber} · we reply here and by email` : "We reply here and by email"}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-white/60 hover:text-white p-1 transition-colors cursor-pointer"
          aria-label="Close support chat"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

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
      </div>

      {/* Composer */}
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
    </div>
  );
}

export default SupportChatWindow;

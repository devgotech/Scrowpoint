"use client";

import React, { useId, useRef, useState } from "react";
import { CLIENT_HEADERS } from "@/lib/api";
import {
  AlertTriangle,
  Camera,
  CheckCheck,
  CheckCircle2,
  MessageSquareHeart,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import {
  SystemMilestoneBubble,
  type SystemMilestone,
} from "./SystemMilestoneBubble";
import { cn } from "@/lib/utils";

/**
 * ChatMessageList Component (Phase 3 §2)
 *
 * Friendly, welcoming P2P Trade Conversation & Milestone Stream.
 * Design Variation 7 Compliance (4_ui_system.md):
 * - Warm Editorial Paper (#F8F7F4) & Crisp White (#FFFFFF) surfaces with 0px sharp architectural cards
 * - Deep Carbon Ink (#111113) & Vermilion Orange (#FF5A25) accents
 * - Friendly participant presence bar, one-tap quick replies, unboxing photo attachments,
 *   and polite Trust Shield contact-masking assistance.
 */

export interface ChatMessage {
  id: string;
  /** The user who wrote it; empty for system milestones. */
  senderId?: string;
  sender: "buyer" | "seller" | "admin";
  senderName: string;
  text: string;
  timestamp: string;
  attachmentUrl?: string;
  attachmentCaption?: string;
  isMilestone?: boolean;
  milestoneData?: SystemMilestone;
}

export interface ChatMessageListProps {
  /** The order's full id, used to load and send messages. */
  orderId: string;
  /** Short code shown in the header; defaults to the start of orderId. */
  orderLabel?: string;
  isDisputed?: boolean;
  buyerName?: string;
  sellerName?: string;
  /** Which side of the trade is looking: decides "You" and the quick replies. */
  viewerRole?: "buyer" | "seller";
  /** The signed-in user, to mark their own messages. */
  viewerId?: string | null;
  /** What's held for this trade, shown while a dispute pauses the chat. */
  heldAmountLabel?: string;
  className?: string;
  onOpenEvidenceModal?: () => void;
}

const QUICK_REPLIES: Record<"buyer" | "seller", string[]> = {
  buyer: [
    "When will you ship it?",
    "It's arrived, I'm checking it now.",
    "Could you share the tracking number?",
  ],
  seller: [
    "Thanks for your order! I'll ship it soon.",
    "It's shipped; the tracking number is above.",
    "Let me know if you have any questions.",
  ],
};

function initialsOf(name: string): string {
  const parts = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export function ChatMessageList({
  orderId,
  orderLabel,
  isDisputed = false,
  buyerName = "Buyer",
  sellerName = "Seller",
  viewerRole = "buyer",
  viewerId,
  heldAmountLabel,
  className,
  onOpenEvidenceModal,
}: ChatMessageListProps) {
  const messageIdPrefix = useId();
  const messageSequence = useRef(0);
  // Starts empty: a new trade has no messages.
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [inputText, setInputText] = useState("");
  const counterpartName = viewerRole === "seller" ? buyerName : sellerName;
  const [regexWarning, setRegexWarning] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  // Sync order conversation & milestones with GET /api/orders/{id}/messages
  React.useEffect(() => {
    let isMounted = true;
    const loadOrderMessages = async () => {
      try {
        const headers: Record<string, string> = { ...CLIENT_HEADERS };

        const res = await fetch(
          `/api/orders/${encodeURIComponent(orderId)}/messages`,
          { headers }
        );
        if (!res.ok || !isMounted) return;
        const payload = await res.json();
        const items = payload?.data || payload;
        if (Array.isArray(items) && items.length > 0) {
          const mapped: ChatMessage[] = items.map((m: Record<string, unknown>, idx: number) => ({
            id: String(m.id || `srv-m-${idx}`),
            senderId: m.senderId ? String(m.senderId) : undefined,
            sender:
              m.sender === "seller" || m.sender === "admin"
                ? (m.sender as "seller" | "admin")
                : "buyer",
            senderName: String(
              m.senderName || (m.sender === "seller" ? sellerName : buyerName)
            ),
            text: String(m.text || ""),
            timestamp: String(m.timestamp || "Just now"),
            attachmentUrl: m.attachmentUrl ? String(m.attachmentUrl) : undefined,
            attachmentCaption: m.attachmentCaption
              ? String(m.attachmentCaption)
              : undefined,
            isMilestone: Boolean(m.isMilestone),
            milestoneData: m.isMilestone
              ? {
                  id: String(m.id || `ms-${idx}`),
                  type: (m.milestoneType as SystemMilestone["type"]) || "FUNDED",
                  title: String(m.milestoneTitle || "Escrow Milestone"),
                  description: String(m.milestoneDescription || ""),
                  nextStepHint: m.milestoneNextStepHint
                    ? String(m.milestoneNextStepHint)
                    : undefined,
                  timestamp: String(m.timestamp || "Just now"),
                }
              : undefined,
          }));
          setMessages(mapped);
        }
      } catch {
        // Keep what is shown if the server can't be reached.
      }
    };

    loadOrderMessages();
    return () => {
      isMounted = false;
    };
  }, [orderId, buyerName, sellerName]);

  // Regex patterns to protect both parties from off-platform diversion
  const PHONE_REGEX = /(?:(?:\+?234)|0)[789][01]\d{8}/g;
  const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const LINK_REGEX = /(?:https?:\/\/|www\.|wa\.me\/|whatsapp\.com\/)[^\s]+/gi;

  const maskForbiddenData = (content: string) => {
    let masked = content;
    let foundViolation = false;

    if (PHONE_REGEX.test(masked)) {
      masked = masked.replace(PHONE_REGEX, "[PHONE HIDDEN FOR SAFETY]");
      foundViolation = true;
    }
    if (EMAIL_REGEX.test(masked)) {
      masked = masked.replace(EMAIL_REGEX, "[EMAIL HIDDEN FOR SAFETY]");
      foundViolation = true;
    }
    if (LINK_REGEX.test(masked)) {
      masked = masked.replace(LINK_REGEX, "[EXTERNAL LINK HIDDEN]");
      foundViolation = true;
    }

    return { masked, foundViolation };
  };

  const pushMessage = async (rawText: string, attachmentUrl?: string) => {
    if ((!rawText.trim() && !attachmentUrl) || isDisputed) return;

    const { masked, foundViolation } = maskForbiddenData(rawText);

    if (foundViolation) {
      setRegexWarning(
        "Friendly heads-up: We hid a phone number, email, or external link in your message. Keeping all chat inside Scrowpoint ensures your 48-hour money-back guarantee stays 100% valid!"
      );
    } else {
      setRegexWarning(null);
    }

    const attachmentCaption = attachmentUrl
      ? "Unboxing & Settings > About verification photo"
      : undefined;

    const optimisticMessage: ChatMessage = {
      id: `m-${messageIdPrefix}-${messageSequence.current++}`,
      senderId: viewerId ?? undefined,
      sender: viewerRole,
      senderName: viewerRole === "seller" ? sellerName : buyerName,
      text: masked,
      attachmentUrl,
      attachmentCaption,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    };

    setMessages((prev) => [...prev, optimisticMessage]);
    setInputText("");

    setTimeout(() => {
      if (chatScrollRef.current) {
        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      }
    }, 80);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...CLIENT_HEADERS,
      };

      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderId)}/messages`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            text: rawText,
            attachmentUrl,
            attachmentCaption,
          }),
        }
      );
      if (res.ok) {
        const payload = await res.json();
        const saved = payload?.data || payload;
        if (saved?.sanitized && saved?.sanitizedReason) {
          setRegexWarning(String(saved.sanitizedReason));
        }
      }
    } catch {
      // Optimistic message already rendered in chat stream
    }
  };

  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    pushMessage(inputText);
  };


  return (
    <div
      className={cn(
        "flex flex-col h-[680px] border border-ink-faint bg-surface overflow-hidden rounded-ui",
        className
      )}
    >
      {/* 1. Friendly Trade Conversation Header */}
      <div className="p-4 sm:px-5 border-b border-ink-faint bg-surface flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {/* Overlapping Participant Avatars */}
          <div className="flex -space-x-2">
            <div
              className="h-9 w-9 rounded-full bg-ink text-white font-mono text-xs font-bold flex items-center justify-center ring-2 ring-white"
              title={sellerName}
            >
              {initialsOf(sellerName)}
            </div>
            <div
              className="h-9 w-9 rounded-full bg-accent-orange text-white font-mono text-xs font-bold flex items-center justify-center ring-2 ring-white"
              title={buyerName}
            >
              {initialsOf(buyerName)}
            </div>
          </div>

          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-primary text-sm font-bold tracking-[-0.02em] text-ink">
                Trade Chat
              </h3>
            </div>
            <p className="font-secondary text-xs text-ink/65">
              Chat directly with{" "}
              <strong className="font-semibold text-ink">{counterpartName}</strong>
            </p>
          </div>
        </div>

        {/* Friendly Protection Pill */}
        <div className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3 py-1 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
          <Shield className="h-3 w-3 text-trust" />
          <span>Protected Chat • {orderLabel ?? orderId.slice(0, 8).toUpperCase()}</span>
        </div>
      </div>

      {/* Reassuring Welcome Strip */}
      <div className="bg-surface-muted border-b border-ink/10 px-4 sm:px-5 py-2 flex items-center justify-between gap-2 text-meta font-secondary text-ink/75">
        <div className="flex items-center gap-2">
          <MessageSquareHeart className="h-3.5 w-3.5 text-accent-orange shrink-0" />
          <span>
            Ask questions, share unboxing photos, or confirm delivery right here.
            Everything is saved to protect both of you.
          </span>
        </div>
      </div>

      {/* 2. Dispute Read-Only Banner */}
      {isDisputed && (
        <div className="bg-state-error-strong text-white px-5 py-3 flex items-center justify-between text-xs font-secondary">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              <strong>Mediation Specialist Joined:</strong> Chat is paused while
              our team reviews the report.{heldAmountLabel ? ` The ${heldAmountLabel} stays held until it's resolved.` : " The payment stays held until it's resolved."}
            </span>
          </div>
          <span className="font-mono text-caption uppercase tracking-wider bg-black/25 px-2.5 py-0.5 shrink-0">
            Under Review
          </span>
        </div>
      )}

      {/* 3. Polite Trust Shield Toast */}
      {regexWarning && (
        <div className="bg-state-warning/20 border-b border-state-warning/50 text-state-warning-strong px-5 py-3 flex items-start justify-between gap-3 text-xs font-secondary">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-state-warning-strong" />
            <span>{regexWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setRegexWarning(null)}
            className="text-state-warning-strong hover:text-ink p-0.5"
            aria-label="Dismiss notice"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 4. Message & Milestone Stream */}
      <div
        ref={chatScrollRef}
        className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-paper"
      >
        {messages.length === 0 && (
          <p className="py-8 text-center font-secondary text-xs text-ink/60">
            No messages yet. Questions about the gadget or delivery go here, so they stay on record.
          </p>
        )}
        {messages.map((msg) => {
          if (msg.isMilestone && msg.milestoneData) {
            return (
              <SystemMilestoneBubble
                key={msg.id}
                milestone={msg.milestoneData}
              />
            );
          }

          const isMe = msg.senderId
            ? Boolean(viewerId) && msg.senderId === viewerId
            : msg.sender === viewerRole;
          const initials = initialsOf(msg.senderName);

          return (
            <div
              key={msg.id}
              className={cn(
                "flex items-end gap-2.5 max-w-[88%] sm:max-w-[80%]",
                isMe ? "ml-auto flex-row-reverse" : "mr-auto"
              )}
            >
              {/* Sender Avatar */}
              <div
                className={cn(
                  "h-7 w-7 rounded-full shrink-0 font-mono text-caption font-bold flex items-center justify-center",
                  isMe
                    ? "bg-accent-orange text-white"
                    : "bg-ink text-white"
                )}
              >
                {initials}
              </div>

              <div
                className={cn(
                  "flex flex-col",
                  isMe ? "items-end" : "items-start"
                )}
              >
                <div className="flex items-center gap-2 mb-1 px-0.5">
                  <span className="font-primary text-meta font-bold text-ink/75">
                    {isMe ? "You" : msg.senderName}
                  </span>
                  <span className="font-mono text-caption text-ink/50">
                    {msg.timestamp}
                  </span>
                </div>

                <div
                  className={cn(
                    "p-3.5 text-xs sm:text-[13px] font-secondary leading-relaxed",
                    isMe
                      ? "bg-ink text-white"
                      : "bg-surface text-ink border border-ink-faint rounded-card"
                  )}
                >
                  <p>{msg.text}</p>

                  {msg.attachmentUrl && (
                    <div className="mt-2.5 border border-white/15 bg-black/20 overflow-hidden">
                      <img
                        src={msg.attachmentUrl}
                        alt={msg.attachmentCaption || "Shared gadget photo"}
                        className="h-36 w-full object-cover"
                      />
                      {msg.attachmentCaption && (
                        <div className="px-2.5 py-1.5 text-caption font-mono text-white/80 flex items-center gap-1.5">
                          <CheckCircle2 className="h-3 w-3 text-trust" />
                          <span>{msg.attachmentCaption}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {isMe && (
                  <div className="flex items-center gap-1 mt-1 px-0.5 text-caption font-mono text-trust-strong">
                    <CheckCheck className="h-3 w-3" />
                    <span>Delivered • Saved to Trade Record</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 5. Quick Replies & Friendly Input Dock */}
      <div className="bg-surface border-t border-ink-faint p-3.5 sm:p-4 space-y-3">
        {isDisputed ? (
          <div className="bg-surface-muted border border-ink-faint p-3 text-center font-secondary text-xs text-ink/75 rounded-card">
            Direct chat is paused while your dedicated mediation officer reviews
            the inspection photos.
          </div>
        ) : (
          <>
            {/* One-Tap Quick Reply Suggestions */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              <span className="font-mono text-caption uppercase tracking-wider text-ink/50 shrink-0 flex items-center gap-1 pr-1">
                <Sparkles className="h-3 w-3 text-accent-orange" />
                <span>Quick reply:</span>
              </span>
              {QUICK_REPLIES[viewerRole].map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => pushMessage(suggestion)}
                  className="shrink-0 px-2.5 py-1 border border-ink/15 bg-paper hover:bg-ink hover:text-white hover:border-ink text-meta font-secondary text-ink/80 transition-colors rounded-card"
                >
                  {suggestion}
                </button>
              ))}
            </div>

            {/* Message Input Bar */}
            <form
              onSubmit={handleSendMessage}
              className="flex items-center gap-2"
            >
              {onOpenEvidenceModal && viewerRole === "buyer" && (
                <button
                  type="button"
                  onClick={onOpenEvidenceModal}
                  title="Report a hardware issue"
                  className="h-11 w-11 border border-ink/15 bg-paper text-ink/70 hover:text-ink hover:border-ink transition-colors flex items-center justify-center shrink-0 rounded-ui"
                >
                  <Camera className="h-4 w-4" />
                </button>
              )}

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={`Write a message to ${counterpartName}…`}
                className="flex-1 h-11 px-3.5 rounded-ui border border-ink/15 bg-surface text-xs sm:text-sm font-secondary text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink"
              />

              <button
                type="submit"
                disabled={!inputText.trim()}
                className="btn-primary h-11 px-5 rounded-full bg-ink text-white hover:bg-accent-orange disabled:opacity-40 text-xs font-mono uppercase tracking-wider font-bold transition-colors inline-flex items-center gap-1.5 shrink-0"
              >
                <span>Send</span>
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default ChatMessageList;

"use client";

import React, { useId, useRef, useState } from "react";
import { CLIENT_HEADERS, type DeliveryMethod } from "@/lib/api";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { ArrowUp, CheckCheck, EyeOff, ImagePlus, Loader2, Lock, ShieldAlert, X } from "lucide-react";
import { uploadPhoto } from "@/components/upload/uploadCore";
import { useAddButton, useUploadQueue } from "@/components/upload/useUpload";
import { uploadErrorText } from "@/lib/uploadErrors";
import {
  SystemMilestoneBubble,
  type SystemMilestone,
} from "./SystemMilestoneBubble";
import { cn } from "@/lib/utils";

/**
 * ChatMessageList Component (Phase 3 §2)
 *
 * Friendly, welcoming P2P Trade Conversation & Milestone Stream.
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
  /** A short-lived link to the photo, made by the server from attachmentKey. */
  attachmentUrl?: string;
  /** The photo in Scrowpoint's private storage. */
  attachmentKey?: string;
  attachmentCaption?: string;
  isMilestone?: boolean;
  milestoneData?: SystemMilestone;
  /** Your own message on its way to the server, or one that didn't get there. */
  status?: "sending" | "failed";
}

/** Longest photo caption the API accepts. */
const MAX_CAPTION_LENGTH = 140;

/** A photo picked for the next message, uploaded and waiting to be sent. */
interface PendingPhoto {
  key: string;
  /** Local preview of the photo as uploaded. */
  previewUrl: string;
}

/** How often the chat checks for new messages while the page is visible. */
const CHAT_REFRESH_MS = 5000;

/**
 * Photo links from the server last 5 minutes. Each refresh brings a new
 * link, so a photo's first link is kept for 4 minutes to stop it reloading
 * every few seconds.
 */
const PHOTO_LINK_REUSE_MS = 4 * 60 * 1000;

/** A message's time in the reader's own time zone. */
function chatTime(createdAt: unknown, fallback?: unknown): string {
  const ms = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
  if (!Number.isNaN(ms) && ms > 0) {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return fallback ? String(fallback) : "";
}

export interface ChatMessageListProps {
  /** The order's full id, used to load and send messages. */
  orderId: string;
  /** Short code shown in the header; defaults to the start of orderId. */
  orderLabel?: string;
  isDisputed?: boolean;
  /** A mediator has the case: neither side can write. */
  isPaused?: boolean;
  buyerName?: string;
  sellerName?: string;
  /** Which side of the trade is looking: decides "You" and the quick replies. Staff only read: no box to write in. */
  viewerRole?: "buyer" | "seller" | "staff";
  /** The signed-in user, to mark their own messages. */
  viewerId?: string | null;
  /** Where the order is, so the suggested replies fit. */
  stage?: ChatStage;
  /** How it's delivered: a park or a meet-up has no tracking number to ask about. */
  deliveryMethod?: DeliveryMethod;
  /** Full height with a close button, for the phone sheet. */
  sheet?: boolean;
  onClose?: () => void;
  /** What's held for this trade, shown while a dispute pauses the chat. */
  heldAmountLabel?: string;
  /** What the held amount is made of, e.g. "₦210,000 for the item, ₦5,000 delivery". */
  heldBreakdown?: string;
  className?: string;
  /** Buyer only: opens "Report a problem". Shown as a labelled button in the header when set. */
  onOpenEvidenceModal?: () => void;
}

type ChatStage = "unpaid" | "paid" | "on_the_way" | "checking" | "done";

/**
 * Suggested replies, by side and stage. Shown only when it's your turn to
 * answer and the box is empty; a tap fills the box so it can be edited.
 */
const SUGGESTIONS: Record<"buyer" | "seller", Record<ChatStage, string[]>> = {
  buyer: {
    unpaid: ["Is it still available?", "Does it come with a charger?"],
    paid: ["When will you send it?", "Thanks, I've paid."],
    on_the_way: ["Could you share the tracking number?", "Thanks, I'll let you know when it arrives."],
    checking: ["It's arrived, I'm checking it now.", "All good, thank you!"],
    done: ["Thanks, all good!"],
  },
  seller: {
    unpaid: ["Yes, it's available.", "It comes with the original box and charger."],
    paid: ["Thanks for your order! I'll send it today.", "I'll send it tomorrow morning."],
    on_the_way: ["It's on its way. The tracking is on this page.", "Let me know when it arrives."],
    checking: ["Let me know if you have any questions.", "Hope you enjoy it!"],
    done: ["Thanks for buying!"],
  },
};

/** While it's on the way by park bus or to a meet-up, there's no tracking: the driver's details are on the page. */
const ON_THE_WAY_WITHOUT_TRACKING: Record<"park" | "local_handoff", Record<"buyer" | "seller", string[]>> = {
  park: {
    buyer: ["I've collected it, checking it now.", "Thanks, I'll let you know when I've collected it."],
    seller: ["It's with the driver. Their details are on this page.", "Let me know when you've collected it."],
  },
  local_handoff: {
    buyer: ["I'm on my way to meet you.", "I've got it, checking it now."],
    seller: ["I'm on my way to meet you.", "Let me know when you're there."],
  },
};

/** The masks the server puts in place of contact details, and how to show them. */
const MASKS: Record<string, string> = {
  "[PHONE HIDDEN FOR SAFETY]": "Phone number hidden",
  "[EMAIL HIDDEN FOR SAFETY]": "Email hidden",
  "[EXTERNAL LINK HIDDEN]": "Link hidden",
  "[BANK ACCOUNT HIDDEN FOR SAFETY]": "Account number hidden",
};
const MASK_PATTERN = /(\[(?:PHONE HIDDEN FOR SAFETY|EMAIL HIDDEN FOR SAFETY|EXTERNAL LINK HIDDEN|BANK ACCOUNT HIDDEN FOR SAFETY)\])/;

/** Message text with each mask drawn as a small labelled tag. */
function MessageText({ text, mine }: { text: string; mine: boolean }) {
  const parts = text.split(MASK_PATTERN);
  return (
    <p className="whitespace-pre-wrap break-words">
      {parts.map((part, i) =>
        MASKS[part] ? (
          <span
            key={i}
            className={cn(
              "mx-0.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 align-baseline text-xs font-medium",
              mine ? "bg-surface/15 text-surface" : "bg-ink/[0.07] text-ink-medium"
            )}
          >
            <EyeOff className="size-3" aria-hidden="true" />
            {MASKS[part]}
          </span>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </p>
  );
}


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
  isPaused = false,
  buyerName = "Buyer",
  sellerName = "Seller",
  viewerRole = "buyer",
  viewerId,
  heldAmountLabel,
  heldBreakdown,
  stage = "paid",
  deliveryMethod,
  sheet = false,
  onClose,
  className,
  onOpenEvidenceModal,
}: ChatMessageListProps) {
  const messageIdPrefix = useId();
  const messageSequence = useRef(0);
  // Starts empty: a new trade has no messages.
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [inputText, setInputText] = useState("");
  const counterpartName = viewerRole === "staff" ? `${buyerName} and ${sellerName}` : viewerRole === "seller" ? buyerName : sellerName;
  // The server refused to show this chat (staff who can't read it).
  const [unreadable, setUnreadable] = useState(false);
  const [regexWarning, setRegexWarning] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pendingPhoto, setPendingPhoto] = useState<PendingPhoto | null>(null);
  const [caption, setCaption] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  // Local previews of photos picked here; freed when the chat closes.
  const previewUrls = useRef<string[]>([]);
  React.useEffect(() => {
    const urls = previewUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  // The photo link in use for each message, and when it was fetched.
  const photoLinks = useRef(new Map<string, { key: string; url: string; at: number }>());

  // GET /api/orders/{id}/messages, on open and then every few seconds while
  // the page is visible, so the other side's messages show without a reload.
  // Your own messages still sending, or not sent, stay below the saved ones;
  // dropId is a sent message whose saved copy is now in the list.
  const loadOrderMessages = React.useCallback(async (dropId?: string) => {
    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderId)}/messages`,
        { headers: { ...CLIENT_HEADERS }, cache: "no-store" }
      );
      if (!res.ok) {
        if (res.status === 403) setUnreadable(true);
        return;
      }
      setUnreadable(false);
      const payload = await res.json();
      const items = payload?.data || payload;
      if (!Array.isArray(items)) return;
      const now = Date.now();
      const photoLink = (id: string, key: string | undefined, url: string | undefined) => {
        if (!url) return undefined;
        const kept = photoLinks.current.get(id);
        if (kept && kept.key === (key ?? "") && now - kept.at < PHOTO_LINK_REUSE_MS) return kept.url;
        photoLinks.current.set(id, { key: key ?? "", url, at: now });
        return url;
      };
      const mapped: ChatMessage[] = items.map((m: Record<string, unknown>, idx: number) => {
        const time = chatTime(m.createdAt, m.timestamp);
        const id = String(m.id || `srv-m-${idx}`);
        const attachmentKey = m.attachmentKey ? String(m.attachmentKey) : undefined;
        return {
          id,
          senderId: m.senderId ? String(m.senderId) : undefined,
          sender:
            m.sender === "seller" || m.sender === "admin"
              ? (m.sender as "seller" | "admin")
              : "buyer",
          senderName: String(
            m.senderName || (m.sender === "seller" ? sellerName : buyerName)
          ),
          text: String(m.text || ""),
          timestamp: time,
          attachmentUrl: photoLink(id, attachmentKey, m.attachmentUrl ? String(m.attachmentUrl) : undefined),
          attachmentKey,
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
                timestamp: time,
              }
            : undefined,
        };
      });
      setMessages((prev) => [
        ...mapped,
        ...prev.filter((m) => m.status && m.id !== dropId),
      ]);
    } catch {
      // Keep what is shown if the server can't be reached.
    }
  }, [orderId, buyerName, sellerName]);

  React.useEffect(() => {
    queueMicrotask(() => void loadOrderMessages());
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadOrderMessages();
    }, CHAT_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadOrderMessages();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadOrderMessages]);

  // Keep the newest message in view as messages arrive, like any chat app.
  React.useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // Mirrors the server's check (SanitizeTradeChatMessage) so the message
  // shows as it will be saved: phone and account numbers on their own, not
  // digits inside a longer code such as a tracking number.
  const PHONE_REGEX = /(?<![0-9A-Za-z+-])(?:\+?234|0)[789][01]\d{8}(?![0-9A-Za-z-])/g;
  const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const LINK_REGEX = /(?:https?:\/\/|www\.|wa\.me\/|whatsapp\.com\/|t\.me\/)[^\s]+/gi;
  const ACCOUNT_REGEX = /(?<![0-9A-Za-z-])\d{10}(?![0-9A-Za-z-])/g;

  const maskForbiddenData = (content: string) => {
    let masked = content;
    const hidden: string[] = [];
    const hide = (re: RegExp, label: string, what: string) => {
      const next = masked.replace(re, label);
      if (next !== masked) {
        masked = next;
        hidden.push(what);
      }
    };
    hide(PHONE_REGEX, "[PHONE HIDDEN FOR SAFETY]", "a phone number");
    hide(EMAIL_REGEX, "[EMAIL HIDDEN FOR SAFETY]", "an email address");
    hide(LINK_REGEX, "[EXTERNAL LINK HIDDEN]", "a link");
    hide(ACCOUNT_REGEX, "[BANK ACCOUNT HIDDEN FOR SAFETY]", "a bank account number");
    return { masked, hidden };
  };

  /**
   * Takes or picks a photo for the next message: re-saved in the browser
   * (which removes its location and other camera data, as the API
   * requires) and uploaded privately as a "chat_photo".
   */
  const photoQueue = useUploadQueue({
    upload: (file, onProgress) => uploadPhoto(file, orderId, "chat_photo", onProgress),
    onUploaded: ({ prepared, result }) => {
      const previewUrl = URL.createObjectURL(prepared);
      previewUrls.current.push(previewUrl);
      setPendingPhoto({ key: result.s3Key, previewUrl });
      inputRef.current?.focus();
    },
    onFailed: (_file, err) => uploadErrorText(err, "photo", "The photo couldn't be uploaded. Please try again."),
  });
  const photoProgress = photoQueue.items.length > 0 ? photoQueue.items[0].progress : null;
  const photoError = photoQueue.problem;
  const pickPhoto = (files: File[]) => {
    photoQueue.setProblem(null);
    setSendError(null);
    void photoQueue.add(files.slice(0, 1));
  };
  const addPhoto = useAddButton({
    onFiles: pickPhoto,
    onRefused: (refused) => photoQueue.setProblem(`${refused[0].name} isn't a photo.`),
    accept: "image/*",
    multiple: false,
    disabledReason: photoProgress !== null ? "Uploading the photo…" : undefined,
    describedBy: [photoError && photoQueue.problemId],
  });

  /** Sends a message, with the photo waiting to go if there is one. */
  const pushMessage = async (rawText: string, photo?: PendingPhoto | null, photoCaption = "") => {
    const attachmentKey = photo?.key;
    if (viewerRole === "staff") return;
    if ((!rawText.trim() && !attachmentKey) || isPaused) return;
    setSendError(null);

    const { masked, hidden } = maskForbiddenData(rawText);

    if (hidden.length > 0) {
      const what =
        hidden.length === 1
          ? hidden[0]
          : `${hidden.slice(0, -1).join(", ")} and ${hidden[hidden.length - 1]}`;
      setRegexWarning(
        `We hid ${what} from your message. Trades agreed outside Scrowpoint aren't protected, so keep contact and payment here.`
      );
    } else {
      setRegexWarning(null);
    }

    const optimisticId = `m-${messageIdPrefix}-${messageSequence.current++}`;
    const optimisticMessage: ChatMessage = {
      id: optimisticId,
      senderId: viewerId ?? undefined,
      sender: viewerRole,
      senderName: viewerRole === "seller" ? sellerName : buyerName,
      text: masked,
      attachmentKey,
      attachmentUrl: photo?.previewUrl,
      attachmentCaption: attachmentKey ? photoCaption.trim() || undefined : undefined,
      timestamp: chatTime(new Date().toISOString()),
      status: "sending",
    };

    setMessages((prev) => [...prev, optimisticMessage]);
    setInputText("");
    setPendingPhoto(null);
    setCaption("");

    setTimeout(() => {
      if (chatScrollRef.current) {
        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      }
    }, 80);

    const markFailed = () =>
      setMessages((prev) =>
        prev.map((m) => (m.id === optimisticId ? { ...m, status: "failed" } : m))
      );

    try {
      const res = await fetch(
        `/api/orders/${encodeURIComponent(orderId)}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...CLIENT_HEADERS },
          body: JSON.stringify({
            text: rawText,
            ...(attachmentKey ? { attachmentKey, attachmentCaption: photoCaption.trim() || undefined } : {}),
          }),
        }
      );
      if (!res.ok) {
        markFailed();
        const failure = await res.json().catch(() => null);
        if (res.status >= 400 && res.status < 500 && typeof failure?.error === "string") {
          setSendError(failure.error);
        }
        return;
      }
      const payload = await res.json();
      const saved = payload?.data || payload;
      // The server's own check is the one that counts.
      setRegexWarning(saved?.sanitized && saved?.sanitizedReason ? String(saved.sanitizedReason) : null);
      // Replace the optimistic copy with the saved message.
      await loadOrderMessages(optimisticId);
    } catch {
      markFailed();
    }
  };

  // Suggest replies only when it's your turn: nothing said yet, or the
  // other side spoke last. Typing anything hides them.
  const lastSpoken = [...messages].reverse().find((m) => !m.isMilestone);
  const lastIsMine = lastSpoken
    ? lastSpoken.senderId
      ? Boolean(viewerId) && lastSpoken.senderId === viewerId
      : lastSpoken.sender === viewerRole
    : false;
  const suggestions =
    viewerRole === "staff"
      ? []
      : stage === "on_the_way" && (deliveryMethod === "park" || deliveryMethod === "local_handoff")
        ? ON_THE_WAY_WITHOUT_TRACKING[deliveryMethod][viewerRole]
        : SUGGESTIONS[viewerRole][stage];
  const showSuggestions = !isDisputed && !inputText && !lastIsMine && suggestions.length > 0;

  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (photoProgress !== null) return;
    void pushMessage(inputText, pendingPhoto, caption);
  };
  const canSend = (inputText.trim().length > 0 || pendingPhoto !== null) && photoProgress === null;


  return (
    <section
      aria-label={`Messages with ${counterpartName}`}
      className={cn(
        "flex flex-col overflow-hidden bg-surface",
        sheet ? "h-full" : "h-[640px] rounded-card border border-ink/15 shadow-soft-md",
        className
      )}
    >
      {/* Who you're talking to */}
      <header className="flex items-center gap-3 border-b border-ink/10 px-4 py-3 sm:px-5">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
            viewerRole === "seller" ? "bg-accent-orange/20 text-ink" : "bg-ink text-surface"
          )}
        >
          {initialsOf(counterpartName)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-ink">{counterpartName}</h2>
          <p className="flex items-center gap-1 truncate text-sm text-ink-medium">
            <Lock className="size-3.5 shrink-0" aria-hidden="true" />
            {viewerRole === "staff" ? "Read only" : viewerRole === "seller" ? "Buyer" : "Seller"} · Order {orderLabel ?? orderId.slice(0, 8).toUpperCase()}
          </p>
        </div>
        {onOpenEvidenceModal && viewerRole === "buyer" && !isDisputed && (
          <button
            type="button"
            onClick={onOpenEvidenceModal}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-ink/25 px-3.5 text-sm font-medium text-ink transition-colors hover:border-ink hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <ShieldAlert className="size-4 text-state-error-strong" aria-hidden="true" />
            Report a problem
          </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close messages"
            className="-me-2 flex size-11 shrink-0 items-center justify-center rounded-full text-ink-medium hover:bg-paper hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        )}
      </header>

      {isDisputed && (
        <p className="flex items-start gap-2 border-b border-state-error/20 bg-state-error/10 px-4 py-3 text-sm text-state-error-strong sm:px-5">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            {isPaused
              ? "Messages are paused while a mediator looks at the problem."
              : viewerRole === "staff"
                ? "A problem was reported. Both sides can still message each other until a mediator has the case."
                : `A problem was reported. You and ${counterpartName} can still sort it out here.`}
            {heldAmountLabel
              ? ` The ${heldAmountLabel} ${viewerRole === "seller" ? "the buyer paid" : "you paid"}${heldBreakdown ? ` (${heldBreakdown})` : ""} stays held until it's decided.`
              : " The money stays held until it's decided."}
          </span>
        </p>
      )}

      {/* The conversation */}
      <div ref={chatScrollRef} className="flex-1 space-y-1 overflow-y-auto bg-paper/60 px-3 py-4 sm:px-4" aria-live="polite">
        <p className="mx-auto mb-3 max-w-xs text-center text-xs leading-relaxed text-ink-medium">
          Messages stay with this order, and a mediator can read them if there&apos;s a problem. Phone numbers, links and
          account numbers are hidden.
        </p>

        {messages.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <StateFigure kind="no-messages" className="max-w-[14rem]" />
            <p className="max-w-xs text-sm text-ink-medium">
              {viewerRole === "staff" || isPaused
                ? unreadable
                  ? "You can't read this chat."
                  : "No messages yet."
                : `No messages yet. Ask ${counterpartName} anything about the gadget or delivery.`}
            </p>
          </div>
        )}

        {messages.map((msg, index) => {
          if (msg.isMilestone && msg.milestoneData) {
            return <SystemMilestoneBubble key={msg.id} milestone={msg.milestoneData} />;
          }
          const mineOf = (m: ChatMessage) =>
            m.senderId ? Boolean(viewerId) && m.senderId === viewerId : m.sender === viewerRole;
          const isMe = mineOf(msg);
          // Messages in a row from the same person sit together: one name, one avatar.
          const prev = messages[index - 1];
          const next = messages[index + 1];
          const firstOfRun = !prev || prev.isMilestone || mineOf(prev) !== isMe || prev.senderName !== msg.senderName;
          const lastOfRun = !next || next.isMilestone || mineOf(next) !== isMe || next.senderName !== msg.senderName;

          return (
            <div
              key={msg.id}
              className={cn("flex items-end gap-2", isMe ? "justify-end" : "justify-start", firstOfRun && index > 0 && "pt-3")}
            >
              {!isMe && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                    msg.sender === "seller" ? "bg-ink text-surface" : msg.sender === "admin" ? "bg-violet-600 text-white" : "bg-accent-orange/20 text-ink",
                    !lastOfRun && "invisible"
                  )}
                >
                  {initialsOf(msg.senderName)}
                </span>
              )}

              <div className={cn("flex max-w-[82%] flex-col", isMe ? "items-end" : "items-start")}>
                {firstOfRun && !isMe && msg.sender === "admin" && (
                  <span className="mb-1 px-1 text-xs font-medium text-ink-medium">{msg.senderName} · Scrowpoint</span>
                )}
                <div
                  className={cn(
                    "rounded-[1.25rem] px-3.5 py-2.5 text-[0.9375rem] leading-snug",
                    isMe ? "bg-ink text-surface" : "border border-ink/10 bg-surface text-ink",
                    lastOfRun && (isMe ? "rounded-br-md" : "rounded-bl-md"),
                    msg.status === "sending" && "opacity-70"
                  )}
                >
                  <span className="sr-only">{isMe ? "You" : msg.senderName}: </span>
                  {msg.text && <MessageText text={msg.text} mine={isMe} />}
                  {msg.attachmentKey && !msg.attachmentUrl && (
                    <span className={cn("block text-sm italic", isMe ? "text-surface/80" : "text-ink-medium", msg.text && "mt-1")}>
                      Photo unavailable right now
                    </span>
                  )}
                  {msg.attachmentUrl && (
                    <span className={cn("block overflow-hidden rounded-xl", msg.text && "mt-2")}>
                      {msg.attachmentUrl.startsWith("blob:") ? (
                        // Your own photo, still sending: the local copy.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={msg.attachmentUrl}
                          alt={msg.attachmentCaption || "Your photo"}
                          className="h-48 w-full min-w-48 object-cover"
                        />
                      ) : (
                        <a
                          href={msg.attachmentUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open the photo full size${msg.attachmentCaption ? `: ${msg.attachmentCaption}` : ""}`}
                          className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                        >
                          {/* Short-lived private link from the API. */}
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={msg.attachmentUrl}
                            alt={msg.attachmentCaption || "Photo from the chat"}
                            className="h-48 w-full min-w-48 object-cover"
                          />
                        </a>
                      )}
                      {msg.attachmentCaption && (
                        <span className={cn("block px-1 pt-1.5 text-sm", isMe ? "text-surface/80" : "text-ink-medium")}>
                          {msg.attachmentCaption}
                        </span>
                      )}
                    </span>
                  )}
                </div>
                {lastOfRun && (
                  <span
                    className={cn(
                      "mt-1 flex items-center gap-1 px-1 text-xs",
                      msg.status === "failed" ? "text-state-error-strong" : "text-ink-medium"
                    )}
                  >
                    {msg.status === "failed" ? (
                      "Not sent. Check your connection and try again."
                    ) : msg.status === "sending" ? (
                      "Sending…"
                    ) : (
                      <>
                        {msg.timestamp}
                        {isMe && (
                          <>
                            <span aria-hidden="true">·</span>
                            <CheckCheck className="size-3.5" aria-hidden="true" />
                            <span>Sent</span>
                          </>
                        )}
                      </>
                    )}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Writing a message */}
      <div className="space-y-2.5 border-t border-ink/10 bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4">
        {viewerRole === "staff" ? (
          <p className="text-center text-sm text-ink-medium">Staff view. You can read this chat but not write in it.</p>
        ) : isPaused ? (
          <p className="text-center text-sm text-ink-medium">You can write again once the mediator has decided.</p>
        ) : (
          <>
            {regexWarning && (
              <div role="status" className="flex items-start gap-2 rounded-ui bg-paper px-3 py-2.5 text-sm text-ink">
                <EyeOff className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
                <p className="flex-1 leading-snug">{regexWarning}</p>
                <button
                  type="button"
                  onClick={() => setRegexWarning(null)}
                  className="-m-2 flex size-11 shrink-0 items-center justify-center rounded-ui text-ink-medium hover:text-ink"
                  aria-label="Dismiss"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {showSuggestions && (
              <div className="flex flex-wrap gap-2" aria-label="Suggested replies" role="group">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setInputText(suggestion);
                      inputRef.current?.focus();
                    }}
                    className="min-h-9 rounded-full border border-ink/20 bg-surface px-3.5 text-sm text-ink transition-colors hover:border-ink hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}

            {(pendingPhoto || photoProgress !== null) && (
              <div className="flex items-start gap-3 rounded-ui bg-paper p-2.5">
                <div className="relative size-16 shrink-0 overflow-hidden rounded-ui border border-ink/10 bg-surface">
                  {pendingPhoto ? (
                    // Local copy of the photo just uploaded.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pendingPhoto.previewUrl} alt="Photo to send" className="size-full object-cover" />
                  ) : (
                    <span className="flex size-full flex-col items-center justify-center gap-0.5 text-ink-medium">
                      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      <span className="text-xs tabular-nums">{photoProgress ?? 0}%</span>
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  {pendingPhoto ? (
                    <>
                      <label htmlFor={`${messageIdPrefix}-caption`} className="sr-only">
                        Caption for the photo (optional)
                      </label>
                      <input
                        id={`${messageIdPrefix}-caption`}
                        type="text"
                        value={caption}
                        maxLength={MAX_CAPTION_LENGTH}
                        onChange={(e) => setCaption(e.target.value)}
                        placeholder="Add a caption (optional)"
                        className="h-11 w-full rounded-ui border border-ink/20 bg-surface px-3 text-base text-ink outline-none placeholder:text-ink/45 focus:border-ink"
                      />
                      <p className="text-xs text-ink-medium">
                        Only {counterpartName} and, if there&apos;s a problem, a mediator see it.
                      </p>
                    </>
                  ) : (
                    <p className="pt-1 text-sm text-ink-medium" role="status">
                      Uploading the photo…
                    </p>
                  )}
                </div>
                {pendingPhoto && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingPhoto(null);
                      setCaption("");
                    }}
                    aria-label="Remove the photo"
                    className="-m-1.5 flex size-11 shrink-0 items-center justify-center rounded-ui text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {(photoError || sendError) && (
              <p id={photoError ? photoQueue.problemId : undefined} role="alert" className="text-sm text-state-error-strong">
                {photoError || sendError}
              </p>
            )}

            <form onSubmit={handleSendMessage} className="flex items-center gap-2">
              <input {...addPhoto.inputProps} />
              <button
                {...addPhoto.buttonProps}
                aria-label="Add a photo"
                title="Add a photo"
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-ink-medium transition-colors [&:not([aria-disabled])]:hover:bg-paper [&:not([aria-disabled])]:hover:text-ink aria-disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                <ImagePlus className="size-5" aria-hidden="true" />
              </button>
              {/* Why the photo button is off while one uploads (the row above shows it too). */}
              <div className="sr-only">{addPhoto.notes}</div>
              <div className="relative flex-1">
                <input
                  ref={inputRef}
                  type="text"
                  aria-label={`Message ${counterpartName}`}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder={`Message ${counterpartName}`}
                  className="h-12 w-full rounded-full border border-ink/20 bg-paper/60 pe-14 ps-4 text-base text-ink outline-none transition-colors placeholder:text-ink/45 focus:border-ink focus:bg-surface"
                />
                <button
                  type="submit"
                  disabled={!canSend}
                  aria-label="Send"
                  className="absolute end-1.5 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-ink text-surface transition-[opacity,transform] hover:bg-ink/80 active:scale-95 disabled:opacity-25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
                >
                  <ArrowUp className="size-4.5" aria-hidden="true" />
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </section>
  );
}

export default ChatMessageList;

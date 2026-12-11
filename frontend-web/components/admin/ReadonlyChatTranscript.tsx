"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { PhotoThumbs } from "@/components/admin/dispute-case/EvidenceLightbox";

/**
 * The buyer and seller's trade chat, read only, for the mediator. Each
 * message names who sent it and when; system updates sit in the middle;
 * chat photos show as thumbnails that open larger. A message that had contact
 * details hidden says so.
 */

export interface TranscriptMessage {
  id: string;
  sender: "buyer" | "seller" | "system";
  senderName: string;
  text: string;
  timestamp: string;
  hasMaskedContent?: boolean;
  /** A photo sent with the message (a short-lived private link). */
  attachment?: { url: string; caption?: string };
}

const NO_MESSAGES: TranscriptMessage[] = [];

/** Component sandbox only. */
export const SAMPLE_TRANSCRIPT: TranscriptMessage[] = [
  {
    id: "tr-1",
    sender: "system",
    senderName: "SYSTEM LEDGER",
    text: "🟢 ₦850,000 paid by Adeola Fashola and held in escrow.",
    timestamp: "10:14 AM",
  },
  {
    id: "tr-2",
    sender: "seller",
    senderName: "Chidi Tech Hub (Seller)",
    text: "Thanks Adeola, packing the iPhone 14 Pro Max now. Original box, 97% battery health.",
    timestamp: "10:18 AM",
  },
  {
    id: "tr-3",
    sender: "seller",
    senderName: "Chidi Tech Hub (Seller)",
    text: "You can also text me on [CONTACT INFO HIDDEN] if courier delays.",
    timestamp: "10:20 AM",
    hasMaskedContent: true,
  },
  {
    id: "tr-4",
    sender: "system",
    senderName: "SYSTEM LEDGER",
    text: "🚚 Sent with GIG Logistics, tracking #GIG-948102-LOS.",
    timestamp: "11:45 AM",
  },
  {
    id: "tr-5",
    sender: "buyer",
    senderName: "Adeola Fashola (Buyer)",
    text: "Package received today, but battery health is showing 78% in iOS Settings and 3uTools!",
    timestamp: "Yesterday 04:30 PM",
  },
  {
    id: "tr-6",
    sender: "system",
    senderName: "SYSTEM LEDGER",
    text: "⚠️ DISPUTE OPENED by Buyer: Screen & Battery Misrepresentation. Funds frozen in escrow.",
    timestamp: "Yesterday 04:35 PM",
  },
];

export interface ReadonlyChatTranscriptProps {
  messages?: TranscriptMessage[];
  /** Shown when there are no messages. */
  emptyText?: string;
  /** Heading; "Chat between them" by default. */
  title?: string;
  className?: string;
}

export function ReadonlyChatTranscript({
  messages = NO_MESSAGES,
  emptyText = "The buyer and seller didn't send any messages.",
  title = "Chat between them",
  className,
}: ReadonlyChatTranscriptProps) {
  const titleId = React.useId();
  return (
    <section
      aria-labelledby={titleId}
      className={cn("flex min-w-0 flex-col rounded-xl border border-ink-faint bg-surface", className)}
    >
      <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
        <h2 id={titleId} className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
          {title}
        </h2>
        <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink">Read only</span>
      </div>

      {messages.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-ink-medium sm:px-5">{emptyText}</p>
      ) : (
        // Focusable so the keyboard can scroll it.
        <ol
          tabIndex={0}
          aria-label={`${title}, ${messages.length} ${messages.length === 1 ? "message" : "messages"}`}
          className="mt-3 max-h-[32rem] space-y-3 overflow-y-auto overscroll-contain px-4 pb-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink sm:px-5 sm:pb-5"
        >
          {messages.map((m) => {
            if (m.sender === "system") {
              return (
                <li key={m.id} className="rounded-ui bg-paper px-3 py-2 text-center text-sm leading-relaxed text-ink-medium">
                  <span className="whitespace-pre-wrap break-words">{m.text}</span>
                  <span className="block text-xs tabular-nums">
                    {m.senderName} · {m.timestamp}
                  </span>
                </li>
              );
            }
            const isBuyer = m.sender === "buyer";
            return (
              <li key={m.id} className={cn("flex flex-col", isBuyer ? "items-start pr-6" : "items-end pl-6")}>
                <span className="mb-1 text-xs text-ink-medium tabular-nums">
                  <span className="font-semibold text-ink">{m.senderName}</span> · {m.timestamp}
                </span>
                <div
                  className={cn(
                    "max-w-full space-y-2 rounded-2xl border px-3.5 py-2.5 text-sm leading-relaxed text-ink",
                    isBuyer ? "rounded-tl-sm border-ink-faint bg-surface-muted" : "rounded-tr-sm border-ink/25 bg-surface"
                  )}
                >
                  {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}
                  {m.attachment && (
                    <div>
                      <PhotoThumbs
                        photos={[{ key: `${m.id}-photo`, url: m.attachment.url }]}
                        label={`Chat photo from ${m.senderName}`}
                        when={m.timestamp}
                      />
                      {m.attachment.caption && <p className="mt-1 break-words text-xs text-ink-medium">{m.attachment.caption}</p>}
                    </div>
                  )}
                  {m.hasMaskedContent && (
                    <p className="text-xs font-medium text-state-error-strong">Contact details were hidden from this message.</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export default ReadonlyChatTranscript;

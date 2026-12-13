"use client";

import React from "react";
import { FAQQuickLinks } from "../FAQQuickLinks";
import { cn } from "@/lib/utils";
import type { SupportTicketDTO } from "@/lib/api";
import type { ChatMessage } from "./storage";

/**
 * Messages (the quick links scroll with them, so on short screens the header
 * and the composer always stay visible).
 */
export function MessageList({
  listRef,
  messages,
  ticket,
  ticketNumber,
  ended,
}: {
  listRef: React.RefObject<HTMLDivElement | null>;
  messages: ChatMessage[];
  ticket: SupportTicketDTO | null;
  ticketNumber: string | null;
  ended: boolean;
}) {
  return (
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
              <span className="font-mono text-micro text-ink-medium mb-0.5 px-1">{msg.senderName}</span>
            )}
            <div
              className={cn(
                "p-3 text-xs font-secondary leading-relaxed whitespace-pre-wrap break-words",
                isUser ? "bg-ink text-surface" : "bg-surface text-ink border border-ink-faint rounded-card",
                msg.failed && "opacity-60"
              )}
            >
              {msg.text}
            </div>
            {msg.time && (
              <span className={cn("font-mono text-micro mt-0.5 px-1", msg.failed ? "text-state-error-strong" : "text-ink-medium")}>
                {msg.time}
              </span>
            )}
          </div>
        );
      })}
      {ended && (
        <p className="text-center font-mono text-micro text-ink-medium pt-1">
          {ticket?.closedBy === "customer" ? "You ended this chat" : "Our team closed this chat"}
          {ticketNumber ? ` · ${ticketNumber}` : ""}
        </p>
      )}
    </div>
  );
}

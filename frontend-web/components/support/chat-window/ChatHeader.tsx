"use client";

import React from "react";
import { History, LifeBuoy, MessageSquarePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { useSupportChat } from "./useSupportChat";

/** The dark header bar (title, ticket, actions) and the "End this chat?" bar under it. */
export function ChatHeader({ chat, onClose }: { chat: ReturnType<typeof useSupportChat>; onClose: () => void }) {
  const { ticket, ticketNumber, ended, chatList, setChatList, openChatList, resetToNewChat, confirming, setConfirming, busy, endChat } =
    chat;

  return (
    <>
      {/* Header */}
      <div className="bg-ink text-white p-3.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          {/* Neutral, not trust green: green is kept for held money and verified states. */}
          <div className="flex h-8 w-8 items-center justify-center bg-surface text-ink">
            <LifeBuoy className="h-4 w-4" aria-hidden="true" />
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
          <button
            type="button"
            onClick={() => (chatList ? setChatList(null) : void openChatList())}
            className={cn("p-1 transition-colors cursor-pointer", chatList ? "text-white" : "text-white/70 hover:text-white")}
            aria-label="Your chats"
            aria-pressed={Boolean(chatList)}
            title="Your chats"
          >
            <History className="h-4.5 w-4.5" />
          </button>
          {ticket && (
            <button
              type="button"
              onClick={resetToNewChat}
              className="text-white/70 hover:text-white p-1 transition-colors cursor-pointer"
              aria-label="Start a new chat"
              title="Start a new chat (this one stays in Your chats)"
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
            End this chat? You can rate it, and start a new one any time.
          </p>
          <div className="flex gap-1.5 shrink-0">
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-micro"
              disabled={busy}
              onClick={() => void endChat()}
            >
              End chat
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-micro" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

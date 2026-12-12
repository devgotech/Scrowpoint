"use client";

import React from "react";
import { History, LifeBuoy, MessageSquarePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { useSupportChat } from "./useSupportChat";

/** The header's icon buttons: 44px on phones, smaller from sm up. */
const ICON_BUTTON =
  "inline-flex size-11 items-center justify-center rounded-ui transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper sm:size-8";

/** The dark header bar (title, ticket, actions) and the "End this chat?" bar under it. */
export function ChatHeader({ chat, onClose }: { chat: ReturnType<typeof useSupportChat>; onClose: () => void }) {
  const { ticket, ticketNumber, ended, chatList, setChatList, openChatList, resetToNewChat, confirming, setConfirming, busy, endChat } =
    chat;

  return (
    <>
      {/* Header */}
      <div className="bg-ink text-paper p-3.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5">
          {/* Neutral, not trust green: green is kept for held money and verified states. */}
          <div className="flex h-8 w-8 items-center justify-center bg-surface text-ink">
            <LifeBuoy className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h4 className="font-primary text-sm font-semibold leading-tight tracking-[-0.02em]">Scrowpoint support</h4>
            <span className="block font-secondary text-xs text-paper/75">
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
              className="inline-flex min-h-11 items-center rounded-ui border border-paper/30 px-2.5 font-secondary text-xs font-medium text-paper/85 transition-colors hover:border-paper/70 hover:text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper sm:min-h-8 cursor-pointer"
            >
              End chat
            </button>
          )}
          <button
            type="button"
            onClick={() => (chatList ? setChatList(null) : void openChatList())}
            className={cn(ICON_BUTTON, chatList ? "text-paper" : "text-paper/75 hover:text-paper")}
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
              className={cn(ICON_BUTTON, "text-paper/75 hover:text-paper")}
              aria-label="Start a new chat"
              title="Start a new chat (this one stays in Your chats)"
            >
              <MessageSquarePlus className="h-4.5 w-4.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className={cn(ICON_BUTTON, "text-paper/75 hover:text-paper")}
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

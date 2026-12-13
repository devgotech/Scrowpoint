"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { ChatHeader } from "./ChatHeader";
import { ChatList } from "./ChatList";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { RatingPanel } from "./RatingPanel";
import { useSupportChat } from "./useSupportChat";

export { SUPPORT_EMAIL } from "./storage";

/**
 * Support chat. Messages go to the Scrowpoint support team, who reply from the
 * admin support inbox; replies appear here and are emailed to the customer.
 * There are no automatic answers beyond the one acknowledgement that confirms
 * the ticket number.
 *
 * Each account (and guests) has its own conversation on a device, so signing
 * in as someone else never shows the previous person's chat; the server checks
 * this too. The customer can end a chat, rate it, and start a new one.
 * Starting a new chat leaves the old one as it was: "Your chats" lists them
 * all (an account's from every device, a guest's from this device), so an
 * unfinished chat can be picked up again. Unsent text is kept per chat.
 */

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

export function SupportChatWindow({ isOpen, onClose, owner, className }: SupportChatWindowProps) {
  const chat = useSupportChat(owner, isOpen);

  if (!isOpen) return null;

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
      <ChatHeader chat={chat} onClose={onClose} />

      {chat.chatList ? (
        <ChatList
          chatList={chat.chatList}
          sessionId={chat.sessionId}
          drafts={chat.drafts}
          onBack={() => chat.setChatList(null)}
          onNewChat={chat.resetToNewChat}
          onSwitch={chat.switchTo}
        />
      ) : (
        <>
          <MessageList
            listRef={chat.listRef}
            messages={chat.messages}
            ticket={chat.ticket}
            ticketNumber={chat.ticketNumber}
            ended={chat.ended}
          />
          {chat.ended ? <RatingPanel chat={chat} /> : <Composer chat={chat} />}
        </>
      )}
    </div>
  );
}

export default SupportChatWindow;

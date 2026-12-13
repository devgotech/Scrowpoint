"use client";

import React from "react";
import { ArrowLeft } from "lucide-react";
import type { SupportConversationDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { chatStatusLabel, shortDate } from "./storage";

/** "Your chats": this owner's conversations, with the current one marked and any unsent text. */
export function ChatList({
  chatList,
  sessionId,
  drafts,
  onBack,
  onNewChat,
  onSwitch,
}: {
  chatList: SupportConversationDTO[] | "loading";
  sessionId: string;
  drafts: Record<string, string>;
  onBack: () => void;
  onNewChat: () => void;
  onSwitch: (sessionId: string) => void;
}) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-paper/70">
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-ink-faint bg-surface">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-ink/70 hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>
        <span className="text-xs font-semibold text-ink">Your chats</span>
        <button type="button" onClick={onNewChat} className="text-xs font-semibold text-ink hover:text-accent-orange-strong">
          New chat
        </button>
      </div>
      {chatList === "loading" ? (
        <p className="p-4 text-xs text-ink/60">Loading your chats…</p>
      ) : chatList.length === 0 ? (
        <p className="p-4 text-xs text-ink/60">No earlier chats yet. Send a message and it will show here.</p>
      ) : (
        <ul className="divide-y divide-ink-faint">
          {chatList.map((chat) => {
            const current = chat.sessionId === sessionId;
            const draft = drafts[chat.sessionId];
            return (
              <li key={chat.sessionId}>
                <button
                  type="button"
                  onClick={() => (current ? onBack() : onSwitch(chat.sessionId))}
                  className={cn("w-full text-left px-3.5 py-3 hover:bg-surface transition-colors", current && "bg-surface")}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-mono text-micro text-ink/60">
                      {chat.ticketNumber}
                      {current ? " · this chat" : ""}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "px-1.5 py-0.5 font-mono text-micro rounded-ui",
                          chat.status === "closed" ? "bg-ink/5 text-ink-medium" : chat.status === "answered" ? "bg-trust/15 text-trust-strong" : "bg-accent-orange/10 text-ink"
                        )}
                      >
                        {chatStatusLabel(chat.status)}
                      </span>
                      <span className="font-mono text-micro text-ink-medium">{shortDate(chat.updatedAt)}</span>
                    </span>
                  </span>
                  <span className="mt-1 block text-xs text-ink line-clamp-2">
                    {chat.lastSender === "agent" ? "Support: " : "You: "}
                    {chat.lastMessage || "…"}
                  </span>
                  {draft && <span className="mt-0.5 block text-micro text-accent-orange-strong truncate">Unsent: {draft}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

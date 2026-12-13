"use client";

import React from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SUPPORT_EMAIL } from "./storage";
import type { useSupportChat } from "./useSupportChat";

/** The message box: optional guest email, the text area and send button, and the email fallback. */
export function Composer({ chat }: { chat: ReturnType<typeof useSupportChat> }) {
  const { error, needsEmail, guestEmail, setGuestEmail, isAuthenticated, ticketNumber, user, inputText, setInputText, handleSend, sending } =
    chat;

  return (
    <div className="p-3 bg-surface border-t border-ink-faint space-y-2 shrink-0">
      {error && <p className="text-micro font-secondary text-state-error-strong">{error}</p>}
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
      <p className="text-micro font-secondary text-ink-medium">
        Prefer email? Write to <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> ·{" "}
        <Link className="underline" href="/support">Help centre</Link>
      </p>
    </div>
  );
}

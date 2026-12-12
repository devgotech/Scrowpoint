"use client";

import React from "react";
import { MessageSquarePlus, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { useSupportChat } from "./useSupportChat";

/** Shown once a chat has ended: rate it, comment, or start a new chat. */
export function RatingPanel({ chat }: { chat: ReturnType<typeof useSupportChat> }) {
  const { error, rating, ratingSaved, ratingComment, setRatingComment, pickRating, busy, submitRating, resetToNewChat } = chat;

  return (
    <div className="p-3 bg-surface border-t border-ink-faint space-y-2.5 shrink-0">
      {error && <p className="text-micro font-secondary text-state-error-strong">{error}</p>}
      <div>
        <p className="text-xs font-secondary font-semibold text-ink">
          {ratingSaved ? "Thanks for your feedback" : "How did we do?"}
        </p>
        <div className="flex gap-1 mt-1" role="radiogroup" aria-label="Rate this chat from 1 to 5 stars">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={rating === value}
              aria-label={`${value} star${value > 1 ? "s" : ""}`}
              onClick={() => pickRating(value)}
              className="p-0.5 cursor-pointer"
            >
              <Star className={cn("h-5 w-5", value <= rating ? "fill-accent-orange text-accent-orange" : "text-ink-medium")} />
            </button>
          ))}
        </div>
      </div>
      {rating > 0 && !ratingSaved && (
        <>
          <textarea
            value={ratingComment}
            onChange={(e) => setRatingComment(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="Anything we could do better? (optional)"
            aria-label="Comment on this chat"
            className="w-full py-2 px-3 border border-ink/15 bg-surface text-xs font-secondary text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink rounded-ui resize-none"
          />
          <Button type="button" size="sm" className="h-8 text-xs" disabled={busy} onClick={() => void submitRating()}>
            Send rating
          </Button>
        </>
      )}
      <Button type="button" variant="outline" size="sm" className="w-full h-9 text-xs font-semibold" onClick={resetToNewChat}>
        <MessageSquarePlus className="h-3.5 w-3.5 mr-1.5" /> Start a new chat
      </Button>
    </div>
  );
}

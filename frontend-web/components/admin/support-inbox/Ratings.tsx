"use client";

import React from "react";
import type { SupportAgentRatingDTO } from "@/lib/api";
import { Stars } from "./shared";

/** Customer ratings per agent (all agents for admins, otherwise your own). */
export function Ratings({ ratings }: { ratings: { agents: SupportAgentRatingDTO[]; all: boolean } }) {
  return (
    <div className="border-t border-ink-faint p-4">
      <h3 className="font-mono text-micro uppercase tracking-wider text-ink/60 mb-2">
        {ratings.all ? "Customer ratings by agent" : "Your customer ratings"}
      </h3>
      {ratings.agents.length === 0 ? (
        <p className="text-xs text-ink/60">No ratings yet. Customers can rate a chat after it ends.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ratings.agents.map((a) => (
            <li key={a.staffId} className="border border-ink-faint rounded-ui p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{a.staffName || "Agent"}</span>
                <span className="font-mono">
                  {a.average.toFixed(1)} · {a.count} rating{a.count === 1 ? "" : "s"}
                </span>
              </div>
              <Stars value={a.average} />
              {a.recent
                .filter((r) => r.comment)
                .slice(0, 2)
                .map((r) => (
                  <p key={r.ticketNumber} className="text-ink/70">
                    “{r.comment}” <span className="font-mono text-micro text-ink/50">{r.ticketNumber}</span>
                  </p>
                ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

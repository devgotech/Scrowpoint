"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";
import { StoryCaption, type StoryLine } from "./StoryCaption";
import { SCALE_SVG } from "./balance-scale-art";
import { useBalanceScale, type BalanceLines } from "./useBalanceScale";

/** The story line for each moment of the loop (the motion is in useBalanceScale). */
const LINES: BalanceLines<StoryLine> = {
  buyerFirst: { lead: "The buyer pays first", detail: "and carries the risk", tone: "risk" },
  sellerFirst: { lead: "The seller ships first", detail: "and carries the risk", tone: "risk" },
  stepsIn: { lead: "Escrow steps in", detail: "under both sides", tone: "held" },
  holdsBoth: { lead: "Escrow holds both", detail: "nobody has to go first", tone: "released" },
};

export function BalanceScale({ className }: { className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const line = useBalanceScale(stageRef, LINES);

  return (
    <figure className={cn("iso", className)} data-theme="light">
      <div className="relative border border-ink-faint bg-surface">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-5 top-4 font-mono text-micro uppercase tracking-[0.12em] text-ink-medium sm:inset-x-8 sm:top-5">
          Who goes first
        </div>
        <div
          ref={stageRef}
          role="img"
          aria-label="Balance scale: the beam tips toward whoever goes first, until escrow holds both sides level."
          className="mx-auto max-w-xl px-3 pb-2 pt-11 sm:px-6"
          dangerouslySetInnerHTML={{ __html: SCALE_SVG }}
        />
        <StoryCaption line={line} />
      </div>
    </figure>
  );
}

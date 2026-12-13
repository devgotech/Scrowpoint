"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";
import { useStaticArt } from "@/components/iso/useStaticArt";
import { useBalanceScale, type BalanceLines } from "@/components/marketing/waitlist/useBalanceScale";
import { BALANCE_FIGURE } from "./homeContent";
import "./figure-ground.css";

/**
 * Fig 2 on the home page: the waitlist's balance scale, with the same drawing
 * (marketing/waitlist/balance-scale-art.ts) and the same motion (useBalanceScale),
 * standing on the page with no card. Unlike the waitlist's card it has no
 * corner labels: only the story line under the drawing, which meets 4.5:1 on
 * the paper.
 */

type Tone = "held" | "released" | "risk";
interface Line {
  lead: string;
  detail: string;
  tone: Tone;
}

const LINES: BalanceLines<Line> = {
  buyerFirst: { ...BALANCE_FIGURE.buyerFirst, tone: "risk" },
  sellerFirst: { ...BALANCE_FIGURE.sellerFirst, tone: "risk" },
  stepsIn: { ...BALANCE_FIGURE.stepsIn, tone: "held" },
  holdsBoth: { ...BALANCE_FIGURE.holdsBoth, tone: "released" },
};

/** The still drawing, built on the server only (see useStaticArt); the client keeps only the beam and props code. */
const serverArt =
  typeof window === "undefined"
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      () => (require("@/components/marketing/waitlist/balance-scale-art") as typeof import("@/components/marketing/waitlist/balance-scale-art")).SCALE_SVG
    : undefined;
/** After a client-side navigation: the drawing code, in its own chunk. */
const loadArt = () => import("@/components/marketing/waitlist/balance-scale-art").then((m) => m.SCALE_SVG);

const DOT: Record<Tone, string> = {
  held: "bg-accent-orange",
  released: "bg-trust",
  risk: "bg-state-error",
};

export function BalanceScaleFigure({ className }: { className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const art = useStaticArt(serverArt, loadArt);
  const line = useBalanceScale(stageRef, LINES, art.svg);

  return (
    // No card: the scale stands on the page (figure-ground.css), with the story line close under it.
    <figure className={cn("iso fig-ground", className)} data-theme="light">
      <div
        ref={stageRef}
        role="img"
        aria-label={BALANCE_FIGURE.label}
        className="mx-auto max-w-xl px-3 sm:px-6"
        id={art.id}
        style={art.svg ? undefined : { aspectRatio: "620 / 450" }}
        dangerouslySetInnerHTML={{ __html: art.svg }}
      />
      {/* The story line: what the scale is showing now. */}
      <figcaption className="mx-auto mt-4 min-h-14 max-w-xl px-3 sm:min-h-20 sm:px-6">
        <p
          key={line.lead}
          className="animate-in fade-in slide-in-from-bottom-1 font-primary text-base font-medium leading-snug tracking-[-0.02em] text-ink duration-500 motion-reduce:animate-none sm:text-xl"
        >
          <span aria-hidden="true" className={cn("mr-2 inline-block size-2.5 rounded-full align-middle transition-colors duration-500 motion-reduce:transition-none", DOT[line.tone])} />
          {line.lead}
          <span className="text-ink-medium tabular-nums"> · {line.detail}</span>
        </p>
      </figcaption>
    </figure>
  );
}

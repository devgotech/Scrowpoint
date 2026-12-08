"use client";

import { useEffect, useRef } from "react";
import "@/components/iso/iso.css";
import "./state-figures.css";
import { cn } from "@/lib/utils";
import { GAUGE_SVG, INDEX_SVG, SHELF_SVG, TERMINAL_SVG, VAULT_SVG, jawShift, shelfNeedle, vaultNeedle } from "./figures";

/**
 * Isometric figures for empty and error states.
 *
 * - "empty-shelf": nothing has been listed yet (an empty display case).
 * - "no-match": items exist, but none fit the filters (a range gauge).
 * - "offline": the data couldn't be loaded (a pulled cable).
 * - "empty-vault": no escrow trades yet (an escrow vault with nothing in it).
 * - "not-found": a 404 (a card index with no card at that address).
 *
 * The art is a static SVG string built once; only a couple of parts move,
 * through attributes on refs, and everything holds still under reduced motion
 * or offscreen.
 */
export type StateFigureKind = "empty-shelf" | "no-match" | "offline" | "empty-vault" | "not-found";

const ART: Record<StateFigureKind, string> = {
  "empty-shelf": SHELF_SVG,
  "no-match": GAUGE_SVG,
  offline: TERMINAL_SVG,
  "empty-vault": VAULT_SVG,
  "not-found": INDEX_SVG,
};

const NEEDLES: Partial<Record<StateFigureKind, (share: number) => string>> = {
  "empty-shelf": shelfNeedle,
  "empty-vault": vaultNeedle,
};

export function StateFigure({ kind, className }: { kind: StateFigureKind; className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const part = (name: string) => stage.querySelector<SVGElement>(`[data-part="${name}"]`);
    const needle = part("needle");
    const jawMin = part("jaw-min");
    const jawMax = part("jaw-max");
    if (!needle && !jawMin) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let visible = true;
    let start = 0;
    const baseMin = jawMin?.getAttribute("transform") ?? "";
    const baseMax = jawMax?.getAttribute("transform") ?? "";

    const draw = (t: number) => {
      const needleAt = NEEDLES[kind];
      if (needle && needleAt) {
        // The counter checks every few seconds and settles back on zero.
        const phase = (t % 5) / 5;
        const kick = phase < 0.12 ? Math.sin((phase / 0.12) * Math.PI) * 0.06 : 0;
        needle.setAttribute("d", needleAt(kick));
      }
      if (jawMin && jawMax) {
        // The jaws widen and narrow slowly, looking for a fit; the handset stays outside.
        const sweep = Math.sin((t / 9) * Math.PI * 2);
        jawMin.setAttribute("transform", `${baseMin} ${jawShift(-8 - sweep * 8)}`);
        jawMax.setAttribute("transform", `${baseMax} ${jawShift(8 + sweep * 10)}`);
      }
    };

    const tick = (now: number) => {
      if (!start) start = now;
      draw((now - start) / 1000);
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!still.matches && visible) frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      run();
    });
    observer.observe(stage);
    const onMotion = () => {
      if (still.matches) {
        cancelAnimationFrame(frame);
        draw(0);
      } else run();
    };
    still.addEventListener("change", onMotion);
    draw(0);
    run();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      still.removeEventListener("change", onMotion);
    };
  }, [kind]);

  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      data-theme="light"
      className={cn("iso sp-state-figure w-full max-w-sm", className)}
      dangerouslySetInnerHTML={{ __html: ART[kind] }}
    />
  );
}

export default StateFigure;

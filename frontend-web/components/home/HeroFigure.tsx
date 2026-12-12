"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { HERO_FIGURE } from "./homeContent";
import { useStaticArt } from "@/components/iso/useStaticArt";
import { LOUPE_MAX, LOUPE_MIN, LOUPE_X, loupeAt } from "./hero-figure/hero-pose";
import "./hero-figure/hero-figure.css";
import "./figure-ground.css";

/**
 * Fig 1, the hero figure: the money locked in a cage while the phone is
 * checked under a magnifier (geometry in hero-figure/hero-figure.ts).
 *
 * The entrance plays once on load, in CSS (hero-figure.css), so it needs no
 * script, never replays on scroll and is off under reduced motion. The one
 * thing script adds: the magnifier's carriage follows the pointer across the
 * phone, eased (exponential follow), and goes back to the middle when the
 * pointer leaves. Under reduced motion it jumps instead of gliding.
 */

/** The drawing, built on the server only (see useStaticArt), once per server process; hero-figure.ts never reaches the client bundle. */
let heroSvg: string | undefined;
const serverArt =
  typeof window === "undefined"
    ? () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const art = require("./hero-figure/hero-figure") as typeof import("./hero-figure/hero-figure");
        return (heroSvg ??= art.HERO_FIGURE_SVG(HERO_FIGURE.label));
      }
    : undefined;
/** After a client-side navigation: the drawing code, in its own chunk. */
const loadArt = () => import("./hero-figure/hero-figure").then((m) => m.HERO_FIGURE_SVG(HERO_FIGURE.label));
const TAU = 0.22;

export function HeroFigure({ className }: { className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const art = useStaticArt(serverArt, loadArt);

  useEffect(() => {
    const stage = stageRef.current;
    const loupe = stage?.querySelector<SVGGElement>('[data-part="loupe"]');
    if (!stage || !loupe) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let x = LOUPE_X;
    let target = LOUPE_X;
    let frame = 0;
    let last = 0;

    const draw = () => {
      if (Math.abs(x - LOUPE_X) < 0.01) loupe.removeAttribute("transform");
      else loupe.setAttribute("transform", loupeAt(x));
    };
    const tick = (now: number) => {
      const gap = last ? (now - last) / 1000 : 1 / 60;
      last = now;
      // A throttled page (a long gap between frames) settles at once instead of crawling.
      if (gap > 0.25) x = target;
      else x += (target - x) * (1 - Math.exp(-gap / TAU));
      if (Math.abs(target - x) < 0.02) x = target;
      draw();
      frame = x === target ? 0 : requestAnimationFrame(tick);
    };
    const aim = (to: number) => {
      target = to;
      if (still.matches) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        x = target;
        draw();
      } else if (!frame) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    };

    // The phone spans the middle of the drawing; map the pointer's place across the figure onto the carriage's travel.
    const onMove = (event: PointerEvent) => {
      const box = stage.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, ((event.clientX - box.left) / box.width - 0.45) / 0.45));
      aim(LOUPE_MIN + (LOUPE_MAX - LOUPE_MIN) * f);
    };
    const onLeave = () => aim(LOUPE_X);
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerleave", onLeave);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerleave", onLeave);
    };
  }, [art.svg]);

  return (
    // No card: the drawing stands on the page (figure-ground.css), with its one status line close under it.
    <figure className={cn("iso hf fig-ground", className)} data-theme="light">
      <div ref={stageRef} id={art.id} className="mx-auto px-2 sm:px-4 [touch-action:pan-y]" style={art.svg ? undefined : { aspectRatio: "640 / 420" }} dangerouslySetInnerHTML={{ __html: art.svg }} />
      <figcaption className="mt-3 px-4 text-center text-sm leading-snug text-ink-medium sm:text-base">
        <span aria-hidden="true" className="mr-2 inline-block size-2 rounded-full bg-accent-orange align-middle" />
        {HERO_FIGURE.readout}
      </figcaption>
    </figure>
  );
}

"use client";

import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MONEY_FLOW, type MoneyStep } from "../homeContent";
import { useStaticArt } from "@/components/iso/useStaticArt";
import { LAST_STEP, WINDOW_HOURS, needleAt, poseAt, translate, type Pose } from "./money-flow-pose";
import "./money-flow.css";
import "../figure-ground.css";

/**
 * Fig 3, "Where's your money?". The step list (children, rendered on the
 * server) scrolls past the sticky figure; the step whose title crosses the
 * reading line drives the figure. Buttons and the left and right arrow keys
 * step it too. Under reduced motion nothing follows the scroll: the buttons
 * and keys jump between settled stills, and every step stays listed.
 *
 * With the pointer (or keyboard focus) on the figure, the lamp of whoever
 * holds the money glows and its legend entry is emphasised.
 *
 * One value, u (0 to 5), poses the whole bench (money-flow.ts poseAt). It
 * eases toward the target with a critically damped spring, in one
 * requestAnimationFrame loop that runs only while the section is on screen
 * and something is still moving; parts are moved by writing attributes.
 */

const TAU = 0.3;
const MAX_RATE = 2.6;
/** Scrolling this far after a button or key press hands control back to the scroll. */
const HAND_BACK_PX = 120;

function readoutOf(pose: Pose) {
  if (pose.review > 0.5) return `${MONEY_FLOW.holders.scrowpoint} · ${MONEY_FLOW.review}`;
  const counting = pose.holder === "scrowpoint" && pose.hours > 0.5 && pose.hours < WINDOW_HOURS - 0.5;
  const holder = MONEY_FLOW.holders[pose.holder];
  return counting ? `${holder} · ${MONEY_FLOW.hoursLeft(Math.round(pose.hours))}` : holder;
}

const REST = poseAt(0);

/** The drawing, built on the server only (see useStaticArt); money-flow.ts never reaches the client bundle. */
const serverArt =
  typeof window === "undefined"
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      () => (require("./money-flow") as typeof import("./money-flow")).MONEY_FLOW_SVG
    : undefined;
/** After a client-side navigation: the drawing code, in its own chunk. */
const loadArt = () => import("./money-flow").then((m) => m.MONEY_FLOW_SVG);

/** Legend swatches, the lamps' colours; the mediator's is a ring. */
const SWATCH: Record<string, string> = {
  buyer: "bg-ink",
  scrowpoint: "bg-accent-orange",
  seller: "bg-trust",
  review: "border-2 border-accent-orange bg-surface",
};

export function MoneyFlow({ steps, children }: { steps: readonly MoneyStep[]; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const art = useStaticArt(serverArt, loadArt);
  const readoutRef = useRef<HTMLSpanElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  /** Steps the figure: by a delta from the step shown, or to "first" or "last". */
  const goRef = useRef<(by: number | "first" | "last") => void>(() => {});
  const [active, setActive] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [pointer, setPointer] = useState(false);
  const last = Math.min(LAST_STEP, steps.length - 1);

  useEffect(() => {
    const root = rootRef.current;
    const card = cardRef.current;
    const stage = stageRef.current;
    if (!root || !card || !stage) return;
    const part = (name: string) => stage.querySelector<SVGElement>(`[data-part="${name}"]`);
    const shuttle = part("shuttle");
    const pin = part("pin");
    const carrier = part("carrier");
    const needle = part("needle");
    const pool = part("pool");
    const lamps = {
      buyer: part("lamp-buyer"),
      vault: part("lamp-vault"),
      seller: part("lamp-seller"),
      review: part("lamp-review"),
    };
    const svg = stage.querySelector<SVGSVGElement>("svg");
    if (!shuttle || !pin || !carrier || !needle || !pool || !svg) return;
    const glows = Array.from(stage.querySelectorAll<SVGElement>("[data-glow]"));
    const items = Array.from(root.querySelectorAll<HTMLElement>("[data-step]"));
    const keys = Array.from(root.querySelectorAll<HTMLElement>("[data-legend]"));

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const wide = window.matchMedia("(min-width: 1024px)");
    const s = { x: 0, v: 0, target: 0, manual: false, manualY: 0 };
    let shown = 0;
    let readout = "";
    let current = "";
    let visible = false;
    let frame = 0;
    let lastTime = 0;

    const setState = (el: SVGElement | null, state: string) => {
      if (el && el.dataset.state !== state) el.dataset.state = state;
    };

    const draw = (pose: Pose) => {
      shuttle.setAttribute("transform", translate([pose.shuttleX, 0, 0]));
      svg.style.opacity = pose.dim > 0 ? String(Math.round((1 - pose.dim) * 1000) / 1000) : "";
      pin.setAttribute("transform", translate([0, 0, pose.pinLift]));
      carrier.setAttribute("transform", translate([pose.carrier[0], pose.carrier[1], 0]));
      needle.setAttribute("d", needleAt(pose.hours));
      pool.style.opacity = String(Math.round(pose.review * 0.13 * 1000) / 1000);
      const lit = {
        buyer: pose.holder === "buyer",
        vault: pose.holder === "scrowpoint" && pose.locked,
        seller: pose.holder === "seller",
        review: pose.review > 0.5,
      };
      setState(lamps.buyer, lit.buyer ? "buyer" : "off");
      setState(lamps.vault, lit.vault ? "held" : "off");
      setState(lamps.seller, lit.seller ? "released" : "off");
      setState(lamps.review, lit.review ? "held" : "off");
      const who = lit.review ? "review" : pose.holder;
      const signature = `${who} ${lit.buyer} ${lit.vault} ${lit.seller} ${lit.review}`;
      if (signature !== current) {
        current = signature;
        for (const el of glows) {
          const name = el.dataset.glow as keyof typeof lit;
          if (lit[name]) el.setAttribute("data-on", "");
          else el.removeAttribute("data-on");
        }
        for (const el of keys) {
          // The holder's key, and the mediator's too while one is reviewing.
          if (el.dataset.legend === pose.holder || (lit.review && el.dataset.legend === "review")) el.setAttribute("data-current", "");
          else el.removeAttribute("data-current");
        }
      }
      const text = readoutOf(pose);
      if (text !== readout) {
        readout = text;
        if (readoutRef.current) readoutRef.current.textContent = text;
        if (dotRef.current) dotRef.current.dataset.holder = pose.holder;
      }
    };

    /** The step under the reading line, with a pause on each step so it settles while you read. */
    const fromScroll = () => {
      const height = window.innerHeight;
      let line = height * 0.5;
      if (!wide.matches) {
        const bottom = card.getBoundingClientRect().bottom;
        line = Math.max(line, bottom + (height - bottom) * 0.35);
      }
      const marks = items.map((item) => item.getBoundingClientRect().top + 36);
      if (!marks.length || line <= marks[0]!) return 0;
      for (let i = 0; i < marks.length - 1; i++) {
        if (line < marks[i + 1]!) {
          const f = (line - marks[i]!) / (marks[i + 1]! - marks[i]!);
          const t = Math.max(0, Math.min(1, (f - 0.3) / 0.45));
          return Math.min(last, i + t * t * (3 - 2 * t));
        }
      }
      return last;
    };

    const show = (step: number) => {
      if (step === shown) return;
      shown = step;
      setActive(step);
      items.forEach((item, index) => {
        if (index === step) {
          item.setAttribute("data-active", "");
          item.setAttribute("aria-current", "step");
        } else {
          item.removeAttribute("data-active");
          item.removeAttribute("aria-current");
        }
      });
    };

    const tick = (now: number) => {
      const gap = lastTime ? (now - lastTime) / 1000 : 1 / 60;
      lastTime = now;
      if (gap > 0.25) {
        // A throttled page (a few frames a second) would run the spring in slow motion while the
        // step title has already moved on, so jump to the settled pose instead; the next scroll restarts the loop.
        settle();
        frame = 0;
        return;
      }
      const calm = still.matches;
      if (!calm && !s.manual) s.target = fromScroll();
      if (calm) {
        s.x = Math.round(s.target);
        s.v = 0;
      } else {
        const w = 1 / TAU;
        const n = Math.max(4, Math.ceil(gap * 240));
        const h = gap / n;
        for (let step = 0; step < n; step++) {
          s.v += (w * w * (s.target - s.x) - 2 * w * s.v) * h;
          s.v = Math.max(-MAX_RATE, Math.min(MAX_RATE, s.v));
          s.x += s.v * h;
        }
        if (Math.abs(s.target - s.x) < 1e-3 && Math.abs(s.v) < 1e-3) {
          s.x = s.target;
          s.v = 0;
        }
      }
      draw(poseAt(s.x));
      show(Math.round(s.target));
      const moving = s.x !== s.target || s.v !== 0;
      frame = visible && moving ? requestAnimationFrame(tick) : 0;
    };
    /** Jumps straight to the settled pose, for a page the browser has hidden (it runs no animation frames). */
    const settle = () => {
      if (!still.matches && !s.manual) s.target = fromScroll();
      s.x = still.matches ? Math.round(s.target) : s.target;
      s.v = 0;
      draw(poseAt(s.x));
      show(Math.round(s.target));
    };
    const kick = () => {
      if (document.hidden) {
        // A hidden page gets no animation frames, so a spring started now would sit
        // half way (the step title moved on, the bench not) until it is shown again.
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        if (visible) settle();
        return;
      }
      if (!frame && visible) {
        lastTime = 0;
        frame = requestAnimationFrame(tick);
      }
    };

    goRef.current = (by) => {
      const from = Math.round(s.target);
      const next = by === "first" ? 0 : by === "last" ? last : Math.max(0, Math.min(last, from + by));
      if (next === from && s.manual) return;
      s.target = next;
      s.manual = true;
      s.manualY = window.scrollY;
      setAnnouncement(
        `${MONEY_FLOW.stepOf(next + 1, last + 1)}: ${steps[next]!.title}. ${MONEY_FLOW.holders[steps[next]!.holder]}.`,
      );
      if (still.matches || !visible) {
        s.x = next;
        s.v = 0;
        draw(poseAt(next));
        show(next);
      } else kick();
    };

    const onScroll = () => {
      if (still.matches) return;
      if (s.manual && Math.abs(window.scrollY - s.manualY) > HAND_BACK_PX) s.manual = false;
      kick();
    };
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries[entries.length - 1]!.isIntersecting;
        if (visible) kick();
        else if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
      },
      { rootMargin: "120px 0px" },
    );
    observer.observe(root);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", kick);
    const onMotion = () => {
      s.target = Math.round(s.target);
      kick();
    };
    still.addEventListener("change", onMotion);
    document.addEventListener("visibilitychange", kick);
    draw(REST);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", kick);
      still.removeEventListener("change", onMotion);
      document.removeEventListener("visibilitychange", kick);
      goRef.current = () => {};
    };
  }, [last, steps, art.svg]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    let to: number | "first" | "last" | null = null;
    if (event.key === "ArrowRight") to = 1;
    if (event.key === "ArrowLeft") to = -1;
    if (event.key === "Home") to = "first";
    if (event.key === "End") to = "last";
    if (to === null) return;
    event.preventDefault();
    goRef.current(to);
  };

  const step = steps[active]!;
  const isBranch = step.id === "dispute";
  const onFocusOut = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPointer(false);
  };
  // The glow stays on while keyboard focus is still inside the figure.
  const onPointerLeave = (event: { currentTarget: HTMLElement }) => {
    if (!event.currentTarget.contains(document.activeElement)) setPointer(false);
  };

  return (
    <div ref={rootRef} className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-14">
      {children}

      <div
        ref={cardRef}
        className="sticky top-16 z-10 order-first -mx-5 self-start border-b border-ink-faint bg-paper px-5 pb-3 pt-3 sm:-mx-8 sm:px-8 lg:order-none lg:top-24 lg:mx-0 lg:border-b-0 lg:px-0 lg:pb-0 lg:pt-0 [@media(max-height:600px)]:static"
      >
        <figure
          className="iso mf fig-ground group/fig"
          data-theme="light"
          data-pointer={pointer || undefined}
          onKeyDown={onKeyDown}
          onPointerEnter={() => setPointer(true)}
          onPointerLeave={onPointerLeave}
          onFocus={() => setPointer(true)}
          onBlur={onFocusOut}
        >
          {/* No card: the bench stands on the page (figure-ground.css); the step row sits under it. */}
          <div
            ref={stageRef}
            className="mx-auto max-w-3xl px-1 pt-1 sm:px-5 [&_svg]:max-h-[40svh] lg:[&_svg]:max-h-[50svh]"
            // Clip sideways only, so the contact shadow under the bench is not cut off at the bottom.
            // (Inline: the dev server's Tailwind does not generate overflow-x-clip for this file.)
            style={art.svg ? { overflowX: "clip" } : { overflowX: "clip", aspectRatio: "800 / 450" }}
            id={art.id}
            dangerouslySetInnerHTML={{ __html: art.svg }}
          />
          <div className="mt-6 flex items-center gap-3 border-t border-ink-faint pt-3 sm:pt-4">
            <div className="min-w-0 flex-1">
              <p className="font-primary text-base font-semibold leading-snug tracking-[-0.02em] text-ink sm:text-lg">
                {!isBranch && (
                  <span className="mr-2 font-mono text-sm font-normal tabular-nums text-ink-medium">0{active + 1}</span>
                )}
                {step.title}
              </p>
              <p className="mt-1 text-sm leading-snug text-ink-medium sm:text-base">
                <span
                  ref={dotRef}
                  aria-hidden="true"
                  data-holder={REST.holder}
                  className="mr-2 inline-block size-2 rounded-full bg-ink align-middle transition-colors duration-500 data-[holder=scrowpoint]:bg-accent-orange data-[holder=seller]:bg-trust motion-reduce:transition-none"
                />
                <span ref={readoutRef} className="tabular-nums">
                  {readoutOf(REST)}
                </span>
              </p>
            </div>
            <div role="group" aria-label={MONEY_FLOW.controls} className="flex shrink-0 gap-2">
              <Button
                variant="secondary"
                size="icon"
                className="rounded-full"
                aria-label={MONEY_FLOW.previous}
                aria-disabled={active === 0 || undefined}
                onClick={() => goRef.current(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button
                variant="secondary"
                size="icon"
                className="rounded-full"
                aria-label={MONEY_FLOW.next}
                aria-disabled={active === last || undefined}
                onClick={() => goRef.current(1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          </div>
          {/* The legend, under the step row: one key per lamp colour. */}
          <figcaption className="mt-3">
            <ul aria-label={MONEY_FLOW.legendLabel} className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-ink-medium">
              {MONEY_FLOW.legend.map((entry) => (
                <li
                  key={entry.key}
                  data-legend={entry.key}
                  data-current={entry.key === REST.holder ? "" : undefined}
                  className="group/key inline-flex items-center gap-2 transition-colors duration-300 motion-reduce:transition-none group-data-[pointer]/fig:data-[current]:font-semibold group-data-[pointer]/fig:data-[current]:text-ink"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-2.5 shrink-0 rounded-full transition-shadow duration-300 motion-reduce:transition-none",
                      SWATCH[entry.key],
                      "group-data-[pointer]/fig:group-data-[current]/key:ring-2 group-data-[pointer]/fig:group-data-[current]/key:ring-ink/25 group-data-[pointer]/fig:group-data-[current]/key:ring-offset-1",
                    )}
                  />
                  {entry.label}
                </li>
              ))}
            </ul>
          </figcaption>
          <p aria-live="polite" className="sr-only">
            {announcement}
          </p>
        </figure>
      </div>
    </div>
  );
}

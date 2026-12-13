"use client";

import { useEffect, useRef, useState } from "react";
import { translateAlong } from "@/components/iso/iso-kit";
import { cn } from "@/lib/utils";
import { StoryCaption, type StoryLine } from "./StoryCaption";
import {
  BENCH_SVG,
  BUYER_X,
  P,
  PARCEL_FROM,
  PARCEL_TO,
  PIN_LIFT,
  SELLER_X,
  VAULT_X,
  WINDOW_HOURS,
  needleAt,
} from "./escrow-bench";

const LOOP = 15;
const AMOUNT = "₦850,000";
// Where each of the three steps starts, in seconds; arrow keys jump here.
const STEP_AT = [0, 4.1, 10.1];
// With reduced motion the bench shows one settled moment per step.
const STILL_AT = [3.9, 8.4, 13.4];

const STEPS = ["Buyer pays into escrow", "48 hours to inspect", "Seller gets paid"];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => {
  const t = clamp01(v);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
const span = (t: number, from: number, to: number) => ease((t - from) / (to - from));

interface BenchState {
  shuttleX: number;
  pinLift: number;
  parcelX: number;
  hours: number;
  lamp: "off" | "held" | "released";
  movers: number;
  step: number;
  line: StoryLine;
}

function stateAt(t: number): BenchState {
  const toVault = span(t, 1.2, 3.2);
  const toSeller = span(t, 10.8, 12.8);
  const shuttleX = BUYER_X + (VAULT_X - BUYER_X) * toVault + (SELLER_X - VAULT_X) * toSeller;
  const pinLift = PIN_LIFT * (1 - span(t, 3.2, 3.8) + span(t, 10.1, 10.7));
  const parcelX = PARCEL_FROM + (PARCEL_TO - PARCEL_FROM) * span(t, 4.2, 6.6);
  const sweep = clamp01((t - 6.8) / 3.2);
  const hours = t < 14.2 ? WINDOW_HOURS * (1 - sweep) : WINDOW_HOURS * span(t, 14.2, 14.9);
  const lamp = t >= 3.75 && t < 10.1 ? "held" : t >= 10.1 && t < 14.4 ? "released" : "off";
  const movers = t < 0.5 ? clamp01(t / 0.5) : t > 14.2 ? 1 - clamp01((t - 14.2) / 0.6) : 1;
  const step = t < STEP_AT[1] ? 0 : t < STEP_AT[2] ? 1 : 2;

  let line: StoryLine = { lead: "The buyer pays", detail: AMOUNT, tone: "neutral" };
  if (t >= 1.2) line = { lead: "Paying into escrow", detail: "through Paystack", tone: "neutral" };
  if (t >= 3.75) line = { lead: "Held in escrow", detail: "the seller sees it's paid", tone: "held" };
  if (t >= 4.2) line = { lead: "The seller ships", detail: "the money stays locked", tone: "held" };
  if (t >= 6.8) line = { lead: "The buyer checks the phone", detail: `${Math.ceil(WINDOW_HOURS * (1 - sweep))} h left`, tone: "held" };
  if (t >= 10.1) line = { lead: "The buyer confirms", detail: "the lock lifts", tone: "released" };
  if (t >= 10.8) line = { lead: "The seller gets paid", detail: AMOUNT, tone: "released" };
  return { shuttleX, pinLift, parcelX, hours, lamp, movers, step, line };
}

export function EscrowBench({ className }: { className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(1);
  const [line, setLine] = useState<StoryLine>(() => stateAt(STILL_AT[1]!).line);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const part = (name: string) => stage.querySelector<SVGElement>(`[data-part="${name}"]`);
    const shuttle = part("shuttle");
    const pin = part("pin");
    const parcel = part("parcel");
    const needle = part("needle");
    const lamp = part("lamp");
    if (!shuttle || !pin || !parcel || !needle || !lamp) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let clock = still.matches ? STILL_AT[1] : 0;
    let lastStep = -1;
    let paused = false;
    let visible = false;
    let frame = 0;
    let last = 0;

    const draw = () => {
      const s = stateAt(clock);
      shuttle.setAttribute("transform", translateAlong(P, [s.shuttleX, 0, 0]));
      shuttle.style.opacity = String(s.movers);
      pin.setAttribute("transform", translateAlong(P, [0, 0, s.pinLift]));
      parcel.setAttribute("transform", translateAlong(P, [s.parcelX, 0, 0]));
      parcel.style.opacity = String(s.movers);
      needle.setAttribute("d", needleAt(s.hours));
      if (lamp.dataset.state !== s.lamp) lamp.dataset.state = s.lamp;
      setLine((prev) => (prev.lead === s.line.lead && prev.detail === s.line.detail && prev.tone === s.line.tone ? prev : s.line));
      if (s.step !== lastStep) {
        lastStep = s.step;
        setStep(s.step);
      }
    };

    const tick = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 1 / 20) : 0;
      last = now;
      if (!paused) clock = (clock + dt) % LOOP;
      draw();
      frame = visible && !paused && !still.matches ? requestAnimationFrame(tick) : 0;
    };
    const run = () => {
      if (!frame && visible && !paused && !still.matches) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    };
    const halt = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };

    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries[entries.length - 1]!.isIntersecting;
        if (visible) run();
        else halt();
      },
      { rootMargin: "120px 0px" },
    );
    observer.observe(stage);

    const onEnter = () => {
      paused = true;
      halt();
    };
    const onLeave = () => {
      paused = false;
      run();
    };
    const onKey = (event: KeyboardEvent) => {
      const marks = still.matches ? STILL_AT : STEP_AT;
      const here = stateAt(clock).step;
      let to: number | null = null;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") to = Math.min(2, here + 1);
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") to = Math.max(0, here - 1);
      if (event.key === "Home") to = 0;
      if (event.key === "End") to = 2;
      if (to === null) return;
      event.preventDefault();
      clock = marks[to]!;
      draw();
    };
    stage.addEventListener("pointerenter", onEnter);
    stage.addEventListener("pointerleave", onLeave);
    stage.addEventListener("keydown", onKey);
    const onMotion = () => {
      if (still.matches) {
        halt();
        clock = STILL_AT[stateAt(clock).step]!;
        draw();
      } else run();
    };
    still.addEventListener("change", onMotion);
    draw();

    return () => {
      halt();
      observer.disconnect();
      stage.removeEventListener("pointerenter", onEnter);
      stage.removeEventListener("pointerleave", onLeave);
      stage.removeEventListener("keydown", onKey);
      still.removeEventListener("change", onMotion);
    };
  }, []);

  return (
    <figure className={cn("iso", className)} data-theme="light">
      <div className="relative border border-ink-faint bg-surface">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-5 top-4 flex justify-between font-mono text-micro uppercase tracking-[0.12em] text-ink-medium sm:inset-x-8 sm:top-5">
          <span>Escrow bench</span>
          <span className="hidden sm:block">Hover to pause · ← → to step</span>
        </div>
        <div
          ref={stageRef}
          tabIndex={0}
          role="group"
          aria-label="Escrow bench. Arrow keys step through paying, inspecting and paying the seller."
          className="mx-auto max-w-5xl px-3 pb-4 pt-12 outline-none sm:px-8 sm:pt-14 focus-visible:ring-2 focus-visible:ring-ink/20"
          dangerouslySetInnerHTML={{ __html: BENCH_SVG }}
        />
        <StoryCaption line={line} />
      </div>
      <figcaption className="mt-5 grid gap-3 sm:grid-cols-3 sm:gap-6">
        {STEPS.map((label, index) => (
          <div
            key={label}
            className={cn(
              "flex items-baseline gap-3 border-t pt-3 transition-colors duration-500",
              step === index ? "border-ink text-ink" : "border-ink-faint text-ink-medium",
            )}
          >
            <span className="font-mono text-caption tabular-nums">0{index + 1}</span>
            <span className="font-secondary text-sm font-medium">{label}</span>
          </div>
        ))}
      </figcaption>
    </figure>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { StoryCaption, type StoryLine } from "./StoryCaption";
import { HANG_X, MAX_TILT, PROP_FULL, SCALE_SVG, beamSvg, panShift, propSvg } from "./balance-scale";

const LOOP = 12;
const STILL_AT = 9;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => {
  const t = clamp01(v);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

/** What the scale is doing at time t: target tilt, prop height and the words. */
function planAt(t: number) {
  const props = ease((t - 6.6) / 1.1) * (1 - ease((t - 10.8) / 0.9));
  let target = 0;
  let line: StoryLine = { lead: "Escrow holds both", detail: "nobody has to go first", tone: "released" };
  if (t < 3.2) {
    target = -MAX_TILT;
    line = { lead: "The buyer pays first", detail: "and carries the risk", tone: "risk" };
  } else if (t < 6.4) {
    target = MAX_TILT;
    line = { lead: "The seller ships first", detail: "and carries the risk", tone: "risk" };
  }
  if (t >= 6.4 && props < 0.98 && t < 7.7) line = { lead: "Escrow steps in", detail: "under both sides", tone: "held" };
  return { target, props, line };
}

export function BalanceScale({ className }: { className?: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<StoryLine>(() => planAt(0).line);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const part = (name: string) => stage.querySelector<SVGGElement>(`[data-part="${name}"]`);
    const beam = part("beam");
    const panLeft = part("pan-left");
    const panRight = part("pan-right");
    const propLeft = part("prop-left");
    const propRight = part("prop-right");
    if (!beam || !panLeft || !panRight || !propLeft || !propRight) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let clock = still.matches ? STILL_AT : 0;
    let theta = 0;
    let rate = 0;
    let lastTheta = Infinity;
    let lastProp = -1;
    let paused = false;
    let visible = false;
    let frame = 0;
    let last = 0;

    const draw = () => {
      const plan = planAt(clock);
      // The props can only lift a level beam, so they win over the swing.
      const shown = theta * (1 - plan.props);
      if (Math.abs(shown - lastTheta) > 1e-4) {
        lastTheta = shown;
        beam.innerHTML = beamSvg(shown);
        panLeft.setAttribute("transform", panShift(shown, -1));
        panRight.setAttribute("transform", panShift(shown, 1));
      }
      const height = PROP_FULL * plan.props;
      if (Math.abs(height - lastProp) > 0.05) {
        lastProp = height;
        propLeft.innerHTML = propSvg(-HANG_X, height);
        propRight.innerHTML = propSvg(HANG_X, height);
      }
      setLine((prev) => (prev.lead === plan.line.lead && prev.tone === plan.line.tone ? prev : plan.line));
    };

    const step = (dt: number) => {
      const { target, props } = planAt(clock);
      // A lightly damped swing, like a real beam settling.
      const stiffness = 9;
      const damping = props > 0 ? 9 : 2.6;
      for (let i = 0; i < 4; i++) {
        rate += ((target - theta) * stiffness - rate * damping) * (dt / 4);
        theta += rate * (dt / 4);
      }
    };

    const tick = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 1 / 20) : 0;
      last = now;
      if (!paused) {
        clock = (clock + dt) % LOOP;
        step(dt);
      }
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
    const onMotion = () => {
      if (still.matches) {
        halt();
        clock = STILL_AT;
        theta = 0;
        rate = 0;
        draw();
      } else run();
    };
    stage.addEventListener("pointerenter", onEnter);
    stage.addEventListener("pointerleave", onLeave);
    still.addEventListener("change", onMotion);
    draw();

    return () => {
      halt();
      observer.disconnect();
      stage.removeEventListener("pointerenter", onEnter);
      stage.removeEventListener("pointerleave", onLeave);
      still.removeEventListener("change", onMotion);
    };
  }, []);

  return (
    <figure className={cn("iso", className)} data-theme="light">
      <div className="relative border border-ink-faint bg-surface">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-5 top-4 font-mono text-micro uppercase tracking-[0.12em] text-ink/45 sm:inset-x-8 sm:top-5">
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

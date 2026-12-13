"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { HANG_X, MAX_TILT, PROP_FULL, beamSvg, panShift, propSvg } from "./balance-scale";

/**
 * Fig 2's motion, shared by the waitlist's BalanceScale and the home page's
 * BalanceScaleFigure: a 12 s loop in which the beam tips toward the buyer,
 * then the seller, then escrow's props lift it level. One requestAnimationFrame
 * loop moves the parts by writing to the SVG; it runs only while the stage is
 * on screen, pauses while the pointer is on it, and under reduced motion shows
 * one settled still (the props holding the beam level).
 *
 * Each card brings its own words for the four moments, as module constants;
 * the hook returns the one to show now.
 */

export interface BalanceLines<Line> {
  buyerFirst: Line;
  sellerFirst: Line;
  stepsIn: Line;
  holdsBoth: Line;
}

const LOOP = 12;
const STILL_AT = 9;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => {
  const t = clamp01(v);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

/** What the scale is doing at time t: target tilt, prop height and which words. */
function planAt<Line>(t: number, lines: BalanceLines<Line>) {
  const props = ease((t - 6.6) / 1.1) * (1 - ease((t - 10.8) / 0.9));
  let target = 0;
  let line = lines.holdsBoth;
  if (t < 3.2) {
    target = -MAX_TILT;
    line = lines.buyerFirst;
  } else if (t < 6.4) {
    target = MAX_TILT;
    line = lines.sellerFirst;
  }
  if (t >= 6.4 && props < 0.98 && t < 7.7) line = lines.stepsIn;
  return { target, props, line };
}

/** `drawing` is the stage's markup when it can change after mounting (useStaticArt), so the loop starts once the parts exist. */
export function useBalanceScale<Line>(stageRef: RefObject<HTMLElement | null>, lines: BalanceLines<Line>, drawing?: string): Line {
  const linesRef = useRef(lines);
  const [line, setLine] = useState<Line>(() => planAt(0, lines).line);

  useEffect(() => {
    const words = linesRef.current;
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
      const plan = planAt(clock, words);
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
      setLine(plan.line);
    };

    const step = (dt: number) => {
      const { target, props } = planAt(clock, words);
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
    // The pointer on the scale holds it where it is.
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
  }, [stageRef, drawing]);

  return line;
}

/**
 * Numbers, money and times for the staff overview. Days are Lagos days, to
 * match the server's metrics, whatever the staff member's own clock says.
 */

import { LAGOS_TIME_ZONE as LAGOS } from "@/lib/lagosTime";

const fullNaira = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 });
const whole = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 });

/** ₦4,820,000 */
export const naira = (amount: number) => fullNaira.format(amount);

/** 1,284 */
export const count = (n: number) => whole.format(n);

/** Trims "4.80" to "4.8" and "5.00" to "5". */
function trim(value: number, digits: number) {
  const fixed = value.toFixed(digits);
  // Only trailing zeros after a decimal point: "200" must stay "200".
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

/** 1,284 / 12.9k / 4.82m / 1.2bn, for big figures and axis ticks. */
export function compact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${trim(n / 1e9, 2)}bn`;
  if (abs >= 1e6) return `${trim(n / 1e6, 2)}m`;
  if (abs >= 1e4) return `${trim(n / 1e3, 1)}k`;
  return whole.format(n);
}

/** ₦4.82m; amounts under ₦10,000 are shown in full. */
export const compactNaira = (amount: number) => `₦${compact(Math.round(amount))}`;

/** 4.2% (one decimal under 10%, none above). */
export function percent(fraction: number): string {
  const value = fraction * 100;
  return `${trim(value, Math.abs(value) < 10 ? 1 : 0)}%`;
}

/** "Thursday 10 Dec" in Lagos. */
export function lagosDateLine(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: LAGOS, weekday: "long", day: "numeric", month: "short" }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}`;
}

/** "Good morning" before noon in Lagos, "Good afternoon" until 5pm, then "Good evening". */
export function lagosGreeting(at: Date): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: LAGOS, hour: "numeric", hourCycle: "h23" }).format(at));
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** A metrics day ("2026-12-10") as a date at noon UTC, which is the same calendar day in Lagos. */
const dayDate = (date: string) => new Date(`${date}T12:00:00Z`);

/** "10 Dec" */
export const shortDay = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(dayDate(date));

/** "Thu 10 Dec 2026" */
export const longDay = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" })
    .format(dayDate(date))
    .replace(",", "");

/** "just now", "2 min ago", "3 h ago", "5 d ago". */
export function ago(iso: string | number | Date, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}\u00a0min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}\u00a0h ago`;
  return `${Math.round(hours / 24)}\u00a0d ago`;
}

/** How long something has waited: "under 1 min", "12 min", "19 h", "3 d". */
export function waited(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "under 1 min";
  if (minutes < 60) return `${minutes}\u00a0min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}\u00a0h`;
  return `${Math.floor(hours / 24)}\u00a0d`;
}

export type Direction = "up" | "down" | "flat";

export interface Change {
  direction: Direction;
  /** "+12%", "−1.4 pts", "No change". */
  text: string;
  /** Read out in full: "up 12% on the previous 30 days". */
  spoken: string;
  /** Whether the move is good news, bad news or neither. */
  tone: "good" | "bad" | "neutral";
}

const MINUS = "−";

function describe(delta: number, amount: string, unit: string, higherIsBetter: boolean | null, versus: string): Change {
  if (Math.abs(delta) < 1e-9) {
    return { direction: "flat", text: "No change", spoken: `no change on ${versus}`, tone: "neutral" };
  }
  const up = delta > 0;
  const tone = higherIsBetter === null ? "neutral" : up === higherIsBetter ? "good" : "bad";
  return {
    direction: up ? "up" : "down",
    text: `${up ? "+" : MINUS}${amount}${unit}`,
    spoken: `${up ? "up" : "down"} ${amount}${unit === " pts" ? " percentage points" : unit} on ${versus}`,
    tone,
  };
}

/**
 * The change from the previous period, as a percentage. Null when there is
 * nothing to compare with (the previous figure was zero and this one isn't).
 */
export function percentChange(current: number, previous: number, higherIsBetter: boolean | null, versus: string): Change | null {
  if (previous === 0) {
    return current === 0 ? describe(0, "", "", higherIsBetter, versus) : null;
  }
  const delta = (current - previous) / Math.abs(previous);
  const value = Math.abs(delta) * 100;
  const amount = value >= 1000 ? count(Math.round(value)) : trim(value, value < 10 ? 1 : 0);
  // A change that rounds to 0.0% is no change.
  if (amount === "0") return describe(0, "", "", higherIsBetter, versus);
  return describe(delta, amount, "%", higherIsBetter, versus);
}

/** The change in a rate, in percentage points. Null when either rate is missing. */
export function pointChange(
  current: number | undefined,
  previous: number | undefined,
  higherIsBetter: boolean,
  versus: string
): Change | null {
  if (current === undefined || previous === undefined) return null;
  const delta = (current - previous) * 100;
  const amount = trim(Math.abs(delta), 1);
  if (amount === "0") return describe(0, "", "", higherIsBetter, versus);
  return describe(delta, amount, " pts", higherIsBetter, versus);
}

/**
 * Round axis ticks from 0 to at least `max`: three or four steps of 1, 2,
 * 2.5 or 5 times a power of ten. Counts never get a fractional step.
 */
export function niceTicks(max: number, wholeNumbers: boolean): number[] {
  if (!(max > 0)) return wholeNumbers ? [0, 1, 2] : [0, 1];
  let best: number[] = [];
  for (const steps of [4, 3]) {
    const rough = max / steps;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough && (!wholeNumbers || Number.isInteger(s)));
    if (!step) continue;
    const ticks: number[] = [];
    for (let v = 0; v < max + step - 1e-9; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
    if (ticks.length >= 4 && ticks.length <= 5) return ticks;
    if (best.length === 0) best = ticks;
  }
  return best.length > 0 ? best : [0, max];
}

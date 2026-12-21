/**
 * Every date and time people see on the site, staff pages included, always in Lagos time (WAT, which
 * has no daylight saving), whatever zone their device is in. Formatting in a
 * fixed zone gives the same text on the server and in the browser. Countdowns
 * ("3h 12m left") are not dates and stay where they are.
 */

export const LAGOS_TIME_ZONE = "Africa/Lagos";

const dateTime = new Intl.DateTimeFormat("en-NG", {
  timeZone: LAGOS_TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const clock = new Intl.DateTimeFormat("en-NG", {
  timeZone: LAGOS_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const day = new Intl.DateTimeFormat("en-NG", { timeZone: LAGOS_TIME_ZONE, day: "numeric", month: "short" });

const stamp = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: LAGOS_TIME_ZONE } as const;
const stampThisYear = new Intl.DateTimeFormat("en-NG", stamp);
const stampWithYear = new Intl.DateTimeFormat("en-NG", { ...stamp, year: "numeric" });
const dayWithYear = new Intl.DateTimeFormat("en-NG", { timeZone: LAGOS_TIME_ZONE, day: "numeric", month: "short", year: "numeric" });
const inputParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: LAGOS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parse(iso?: string | number | Date | null): Date | null {
  if (iso === undefined || iso === null || iso === "") return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Tue, 15 Dec, 5:56 am WAT": a deadline or a time stamp. Empty when there's no valid time. */
export function lagosDateTime(iso?: string | null): string {
  const d = parse(iso);
  return d ? `${dateTime.format(d)} WAT` : "";
}

/** "Tue, 15 Dec, 5:56 am", for text that says "(Lagos time)" itself. Empty when there's no valid time. */
export function lagosDateTimeBare(iso?: string | null): string {
  const d = parse(iso);
  return d ? dateTime.format(d) : "";
}

/** "5:56 am WAT · 15 Dec": a short time stamp for the progress steps. Empty when there's no valid time. */
export function lagosTimeAndDay(iso?: string | null): string {
  const d = parse(iso);
  return d ? `${clock.format(d)} WAT · ${day.format(d)}` : "";
}

/** "5:56 am WAT": a chat message's time. Empty when there's no valid time. */
export function lagosClock(at?: string | number | Date | null): string {
  const d = parse(at);
  return d ? `${clock.format(d)} WAT` : "";
}

/** "15 Dec, 5:56 am WAT", with the year when it isn't this year. Empty when there's no valid time. */
export function lagosStamp(at?: string | number | Date | null): string {
  const d = parse(at);
  return d ? `${(sameLagosYear(d) ? stampThisYear : stampWithYear).format(d)} WAT` : "";
}

/** "15 Dec". Empty when there's no valid time. */
export function lagosDay(at?: string | number | Date | null): string {
  const d = parse(at);
  return d ? day.format(d) : "";
}

/** "15 Dec 2026". Empty when there's no valid time. */
export function lagosDate(at?: string | number | Date | null): string {
  const d = parse(at);
  return d ? dayWithYear.format(d) : "";
}

/** Whether a time falls in this year in Lagos. */
export function sameLagosYear(at: Date): boolean {
  return lagosInputValue(at).slice(0, 4) === lagosInputValue(new Date()).slice(0, 4);
}

/** Whether a time falls on today's date in Lagos. */
export function isLagosToday(at: Date): boolean {
  return lagosInputValue(at).slice(0, 10) === lagosInputValue(new Date()).slice(0, 10);
}

/** A time as a datetime-local value in Lagos time ("2026-12-08T14:30"). */
export function lagosInputValue(at: string | number | Date): string {
  const p = Object.fromEntries(inputParts.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Reads a datetime-local value typed as Lagos time; NaN when it isn't one. Lagos is UTC+1 all year. */
export function parseLagosInput(value: string): number {
  return Date.parse(`${value}+01:00`);
}

/**
 * Dates and times the buyer and seller see, always in Lagos time (WAT, which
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

function parse(iso?: string | null): Date | null {
  if (!iso) return null;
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

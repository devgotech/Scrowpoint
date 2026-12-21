import { LAGOS_TIME_ZONE, sameLagosYear } from "@/lib/lagosTime";

/**
 * Dates, money and status pills for every staff page, in one place. Dates are
 * en-GB with a 24-hour clock in Lagos time ("9 Dec, 14:14 WAT") whatever the
 * browser's locale or time zone.
 */

function parse(iso?: string): Date | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : new Date(ms);
}

/** "9 Dec, 14:14 WAT", with the year when it isn't this year ("9 Dec 2025, 14:14 WAT"). Empty for a missing or bad date. */
export function formatWhen(iso?: string): string {
  const date = parse(iso);
  if (!date) return "";
  const text = date.toLocaleString("en-GB", {
    timeZone: LAGOS_TIME_ZONE,
    day: "numeric",
    month: "short",
    ...(sameLagosYear(date) ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${text} WAT`;
}

/** "9 Dec", with the year when it isn't this year. */
export function formatDay(iso?: string): string {
  const date = parse(iso);
  if (!date) return "";
  return date.toLocaleDateString("en-GB", { timeZone: LAGOS_TIME_ZONE, day: "numeric", month: "short", ...(sameLagosYear(date) ? {} : { year: "numeric" }) });
}

/** ₦862,500 (or ₦862,500.50 with `kobo`). Falls back to "XYZ 1,000" for a currency the browser doesn't know. */
export function formatMoney(amount: number, currency = "NGN", { kobo = false }: { kobo?: boolean } = {}): string {
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: currency || "NGN",
      maximumFractionDigits: kobo ? 2 : 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString("en-NG")}`;
  }
}

/** The first 8 characters of an ID, upper case: "3C7D9E21". */
export const shortId = (id: string) => id.slice(0, 8).toUpperCase();

export type PillTone = "neutral" | "muted" | "good" | "warn" | "bad";

const PILL_TONES: Record<PillTone, string> = {
  neutral: "border-ink/20 bg-surface-muted text-ink",
  muted: "border-ink-faint bg-paper text-ink/65",
  good: "border-trust-strong/35 bg-trust/10 text-trust-strong",
  warn: "border-state-warning-strong/35 bg-state-warning/20 text-state-warning-strong",
  bad: "border-state-error-strong/35 bg-state-error/10 text-state-error-strong",
};

/** A small status pill. The words carry the meaning; the colour only backs them up. */
export const pillClass = (tone: PillTone) =>
  `inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${PILL_TONES[tone]}`;

/**
 * Turns an API error into text that is fine to show a person.
 *
 * The backend writes its messages for users (plain, lowercase sentences), so
 * known ones are mapped to clearer wording and everything else only gets a
 * capital letter and a full stop.
 */

const GENERIC = "That didn't work. Please try again.";
const UNREACHABLE = "We couldn't reach Scrowpoint. Check your connection and try again.";
const UPDATING = "We're updating Scrowpoint. Please try again in a few seconds.";
const RATE_LIMITED = "Too many attempts. Please wait a minute and try again.";

/**
 * "Too many attempts. Try again in N minutes." from a 429's Retry-After header
 * (seconds, or an HTTP date). Returns null when the header is missing or
 * unreadable, so the caller can fall back to the server's message.
 */
export function tooManyAttemptsMessage(retryAfter: string | null | undefined, now: number = Date.now()): string | null {
  const raw = (retryAfter ?? "").trim();
  if (!raw) return null;
  let seconds: number;
  if (/^\d+$/.test(raw)) {
    seconds = Number(raw);
  } else {
    const at = Date.parse(raw);
    if (Number.isNaN(at)) return null;
    seconds = (at - now) / 1000;
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

export function friendlyApiError(message: string | undefined | null, status?: number): string {
  const text = (message ?? "").trim();

  if (/server is being updated/i.test(text)) return UPDATING;
  // Specific 429 messages say how long to wait or what to do, so only a missing or bare generic one is replaced.
  if ((status === 429 && !text) || /^(too many requests|rate limit(ed| exceeded)?)\.?$/i.test(text)) {
    return RATE_LIMITED;
  }
  if (status === 0 || /^(network unreachable|failed to fetch|load failed|networkerror)/i.test(text)) {
    return UNREACHABLE;
  }
  // A server error that carries no message of its own (or just "HTTP 502").
  if (status !== undefined && status >= 500 && (!text || /^HTTP \d{3}$/i.test(text))) return UNREACHABLE;

  if (!text) return GENERIC;
  const sentence = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?…]["')\]]?$/.test(sentence) ? sentence : `${sentence}.`;
}

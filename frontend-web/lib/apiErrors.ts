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

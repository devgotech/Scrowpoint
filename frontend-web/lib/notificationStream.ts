/** Where the live notification stream (Server-Sent Events) is served. */
export function notificationStreamUrl(): string {
  // Optional direct-to-API address, for when the Vercel proxy buffers streams.
  // It is read here at call time so it is always the build's inlined value.
  const direct = process.env.NEXT_PUBLIC_NOTIFICATIONS_STREAM_URL?.trim();
  return direct ? direct : "/api/notifications/stream";
}

/** Background refresh while the tab is visible and there is no open stream. */
export const POLL_EVERY_MS = 60_000;
/** Background refresh while the stream is open: it is only a safety net then. */
export const POLL_WITH_STREAM_MS = 5 * 60_000;
/** Consecutive errors without a "ready" before the stream is given up on. */
export const MAX_STREAM_FAILURES = 3;
/** After giving up, the stream is tried again no sooner than this. */
export const STREAM_RETRY_AFTER_MS = 5 * 60_000;

/** How often to poll, given whether the stream is open right now. */
export function pollIntervalMs(streamOpen: boolean): number {
  return streamOpen ? POLL_WITH_STREAM_MS : POLL_EVERY_MS;
}

/** True when a stream that was given up on may be opened again. */
export function canRetryStream(gaveUpAt: number | null, now: number): boolean {
  return gaveUpAt !== null && now - gaveUpAt >= STREAM_RETRY_AFTER_MS;
}

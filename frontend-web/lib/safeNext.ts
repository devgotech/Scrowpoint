/**
 * Where to send someone after a task, from a `?next=` they arrived with.
 *
 * Plain TypeScript with no imports, so scripts/check-safe-next.ts can run it
 * under Node (npm run -s check:next).
 */

/** Staff screens. /dashboard and /disputes only redirect to /admin now, but stay guarded. */
const STAFF_ONLY = /^\/(dashboard|admin|disputes)(\/|$)/i;

export function isStaffOnlyPath(path: string): boolean {
  return STAFF_ONLY.test(path);
}

// Pages that would only send the person back to where they are.
const NO_RETURN = /^\/(verify-identity|kyc-handoff)(\/|$)/i;

const BASE = "https://scrowpoint.invalid";

/**
 * A path on this site that's safe to open, or null.
 *
 * Accepted: starts with "/" (not "//"), a path with no backslashes, spaces or
 * control characters even once decoded, stays on this site when resolved, and
 * isn't a staff screen for someone who isn't staff. Only the path is held to
 * that: the query and hash are kept as they are, so a search like
 * "?q=iphone%2013" or "?q=50%" survives.
 */
export function safeNextPath(raw: string | null | undefined, opts: { isStaff: boolean }): string | null {
  if (typeof raw !== "string" || raw === "") return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  // A literal control character has no place anywhere in a link (the URL
  // parser silently drops tabs and newlines).
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;

  const unsafe = /[\\\s\u0000-\u001f\u007f]/;
  const rawPath = raw.split(/[?#]/, 1)[0];
  if (unsafe.test(rawPath)) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decoded.startsWith("//") || unsafe.test(decoded)) return null;

  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  // Dot segments normalise away ("/.//evil.com" becomes "//evil.com"), so the
  // path we'd return is checked again, raw and decoded.
  if (url.pathname.startsWith("//") || url.pathname.includes("\\")) return null;

  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (path.startsWith("//") || unsafe.test(path)) return null;
  if (NO_RETURN.test(path)) return null;
  if (isStaffOnlyPath(path) && !opts.isStaff) return null;

  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * After an ID is verified: the safe `next` if there is one, else sellers go
 * to post a gadget and everyone else to the marketplace.
 */
export function afterVerifyPath(role: string, next: string | null): string {
  if (next) return next;
  return role === "seller" ? "/seller/post-gadget" : "/marketplace";
}

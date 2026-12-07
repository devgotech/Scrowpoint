/**
 * Before launch the site is invite-only: people who aren't signed in only see
 * the waitlist, sign-in, sign-up (which needs a founding invite, checked by the
 * API too), and the legal and help pages. Anyone signed in browses as normal.
 *
 * NEXT_PUBLIC_LAUNCH_MODE=open lifts it at launch; =waitlist forces it on.
 * Otherwise it's on in production builds (Vercel, including previews) and off
 * in `next dev`, matching the API's SIGNUP_MODE default.
 */
export function isWaitlistMode(): boolean {
  const mode = (process.env.NEXT_PUBLIC_LAUNCH_MODE || "").trim().toLowerCase();
  if (mode === "open") return false;
  if (mode === "waitlist") return true;
  return process.env.NODE_ENV === "production";
}

/** Pages that only show the waitlist to signed-out visitors before launch. */
export const PRELAUNCH_CLOSED_PREFIXES = [
  "/marketplace",
  "/gadget",
  "/pricing",
  "/trust-and-safety",
  "/pages",
  "/sandbox",
];

export function isClosedBeforeLaunch(pathname: string): boolean {
  if (pathname === "/") return true;
  return PRELAUNCH_CLOSED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/** Where the logo and "home" links go: the waitlist before launch. */
export function homeHref(): string {
  return isWaitlistMode() ? "/waitlist" : "/";
}

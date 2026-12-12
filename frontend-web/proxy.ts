import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { isClosedBeforeLaunch, isWaitlistMode } from "@/lib/launch-mode";
import { isLegalSlug } from "@/lib/legal-slugs";
import { isProtectedPath } from "@/lib/protected-routes";

/**
 * Protect account, checkout, escrow, and admin routes from anonymous requests,
 * and before launch send signed-out visitors from the shop pages to the
 * waitlist (see lib/launch-mode.ts). An unknown legal document address
 * (/legal/<not a slug>) gets the site 404 with a 404 status: the page's own
 * notFound() runs after the response has started (Cache Components), so it
 * could only send the 404 page with a 200.
 */

/** No route answers here, so Next renders app/not-found.tsx with a 404. */
const NOT_FOUND_PATH = "/legal/_not-found/_";

const SESSION_COOKIE_NAME = "sp_session";
const AUTH_COOKIE_NAME = "sp_token";
const FALLBACK_COOKIE_NAME = "auth_token";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (pathname.startsWith("/legal/")) {
    const slug = pathname.slice("/legal/".length);
    if (!slug.includes("/") && !isLegalSlug(slug)) {
      return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url));
    }
    return NextResponse.next();
  }

  const token =
    request.cookies.get(SESSION_COOKIE_NAME)?.value ||
    request.cookies.get(AUTH_COOKIE_NAME)?.value ||
    request.cookies.get(FALLBACK_COOKIE_NAME)?.value;
  const signedIn = Boolean(token && token.trim() !== "");

  if (!signedIn && isWaitlistMode() && isClosedBeforeLaunch(pathname)) {
    const waitlistUrl = new URL("/waitlist", request.url);
    // Keep ?ref= so a friend's link still credits them on the waitlist.
    const ref = request.nextUrl.searchParams.get("ref");
    if (ref) waitlistUrl.searchParams.set("ref", ref);
    return NextResponse.redirect(waitlistUrl);
  }

  if (isProtectedPath(pathname)) {
    if (!signedIn) {
      const loginUrl = new URL("/login", request.url);
      const originalPath = `${pathname}${search}`;
      loginUrl.searchParams.set("redirect", originalPath);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/marketplace/:path*",
    "/gadget/:path*",
    "/pricing/:path*",
    "/trust-and-safety/:path*",
    "/pages/:path*",
    "/sandbox/:path*",
    "/seller/:path*",
    "/settings/:path*",
    "/notifications/:path*",
    "/checkout/:path*",
    "/escrow/:path*",
    "/saved/:path*",
    "/admin/:path*",
    "/verify-identity/:path*",
    "/legal/:path*",
  ],
};

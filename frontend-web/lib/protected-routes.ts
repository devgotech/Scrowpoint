/**
 * Routes that need a signed-in user. The proxy guard redirects anonymous
 * requests for these, and sign-out leaves them so no private page stays on
 * screen.
 */
export const PROTECTED_PREFIXES = [
  "/dashboard",
  "/seller",
  "/settings",
  "/notifications",
  "/checkout",
  "/escrow",
  "/saved",
  "/admin",
  "/disputes",
  "/verify-identity",
];

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

import type { UserRole } from "@/components/providers/AuthContext";

/** Where each role lands after signing in, when no page asked for one. */
export function landingPathFor(role: UserRole): string {
  switch (role) {
    case "admin":
      return "/admin";
    case "mediator":
    case "senior_mediator":
      return "/admin/disputes";
    case "support":
      return "/admin/support";
    case "seller":
      return "/seller/dashboard";
    default:
      return "/marketplace";
  }
}

const STAFF_ROLES: UserRole[] = ["admin", "mediator", "senior_mediator", "support"];

export function isStaffRole(role: UserRole): boolean {
  return STAFF_ROLES.includes(role);
}

/**
 * The page to open after signing in: the one in `?redirect=` (or `?next=`) if
 * it's on this site and the role may see it, otherwise the role's landing page.
 */
export function pathAfterSignIn(role: UserRole): string {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("redirect") ?? params.get("next");
  const safe = requested?.startsWith("/") && !requested.startsWith("//") ? requested : null;
  if (!safe) return landingPathFor(role);
  const staffOnly = /^\/(dashboard|admin|disputes)(\/|$)/.test(safe);
  return staffOnly && !isStaffRole(role) ? landingPathFor(role) : safe;
}

/*
 * The email typed on one auth screen, carried to the next (sign in → forgot
 * password → sign in) in this tab only, so nobody types it twice and it never
 * goes in a URL.
 */
const EMAIL_KEY = "sp_auth_email";

export function carryEmail(email: string) {
  try {
    const clean = email.trim();
    if (clean) window.sessionStorage.setItem(EMAIL_KEY, clean.slice(0, 254));
  } catch {
    // Storage blocked: the next screen just starts empty.
  }
}

export function carriedEmail(): string {
  try {
    return window.sessionStorage.getItem(EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

/** A quick shape check; the API does the real one. */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** The API's password limits (core-backend AuthService). */
export const MIN_PASSWORD_LENGTH = 8;
export const MIN_STAFF_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 72;

"use client";

import { AuthFrame } from "@/components/auth/AuthFrame";

/**
 * The ID check (/verify-identity) sits in the sign-in frame (R4): the logo,
 * the page, and the footer, with no navbar. A layout of its own rather than a
 * move into app/(auth), so the URL, the protected-route list and the proxy
 * matcher stay exactly as they are, and this signed-in page never shares a
 * group with the signed-out sign-in pages.
 */
export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return <AuthFrame>{children}</AuthFrame>;
}

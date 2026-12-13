"use client";

import { Suspense } from "react";
import RouteLoading from "@/components/RouteLoading";
import { AuthFrame } from "@/components/auth/AuthFrame";
import { OnboardingAccountMenu } from "@/components/auth/OnboardingAccountMenu";

/**
 * The ID check (/verify-identity) sits in the sign-in frame (R4): the logo,
 * the page, and the footer, with no navbar. A layout of its own rather than a
 * move into app/(auth), so the URL, the protected-route list and the proxy
 * matcher stay exactly as they are, and this signed-in page never shares a
 * group with the signed-out sign-in pages. Signed in, so the top bar has the
 * account menu (orders, settings, sign out): the page says you can leave it.
 */
export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  // The boundary the root loading.tsx used to give (see components/RouteLoading.tsx).
  return (
    <Suspense fallback={<RouteLoading />}>
      <AuthFrame headerEnd={<OnboardingAccountMenu />}>{children}</AuthFrame>
    </Suspense>
  );
}

"use client";

import { Suspense } from "react";
import RouteLoading from "@/components/RouteLoading";
import { AuthFrame } from "@/components/auth/AuthFrame";

/**
 * Sign in, sign up, password reset and the staff invite share one frame
 * (R3): the logo, one card in the middle, and the site footer.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  // The boundary the root loading.tsx used to give (see components/RouteLoading.tsx).
  return (
    <Suspense fallback={<RouteLoading />}>
      <AuthFrame>{children}</AuthFrame>
    </Suspense>
  );
}

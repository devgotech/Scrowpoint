"use client";

import { AuthFrame } from "@/components/auth/AuthFrame";

/**
 * Sign in, sign up, password reset and the staff invite share one frame
 * (R3): the logo, one card in the middle, and the site footer.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <AuthFrame>{children}</AuthFrame>;
}

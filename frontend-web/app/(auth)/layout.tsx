"use client";

import { AuthHeader } from "@/components/auth/AuthHeader";
import { MinimalistAuthFooter } from "@/components/footers";

/**
 * Sign in, sign up, password reset and the staff invite share one frame
 * (R3): the logo, one card in the middle, and the site footer. A client
 * component, as the pages were before: the footer reads the current year,
 * which a server layout can't do while prerendering.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper font-secondary text-ink antialiased">
      <AuthHeader />
      <main className="flex flex-1 flex-col justify-center px-4 pb-10 pt-4 sm:px-6 sm:py-12">{children}</main>
      <MinimalistAuthFooter />
    </div>
  );
}

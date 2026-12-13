"use client";

import { AuthHeader } from "@/components/auth/AuthHeader";
import { MinimalistAuthFooter } from "@/components/footers";

/**
 * The focused frame (R3): the logo, one centred column, and the site footer,
 * with no navbar. Sign-in pages use it through app/(auth)/layout.tsx, and the
 * ID check through app/(onboarding)/layout.tsx. A client component, as the
 * pages were before: the footer reads the current year, which a server layout
 * can't do while prerendering. `headerEnd` goes on the right of the top bar.
 */
export function AuthFrame({ children, headerEnd }: { children: React.ReactNode; headerEnd?: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper font-secondary text-ink antialiased">
      <AuthHeader end={headerEnd} />
      <main className="flex flex-1 flex-col justify-center px-4 pb-10 pt-4 sm:px-6 sm:py-12">{children}</main>
      <MinimalistAuthFooter />
    </div>
  );
}

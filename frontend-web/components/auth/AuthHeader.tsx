import type { ReactNode } from "react";
import Link from "next/link";
import { homeHref } from "@/lib/launch-mode";

/**
 * Top bar for the sign-in pages: the logo, linking home (the waitlist before
 * launch). `end` sits on the right: the account menu on the ID check.
 */
export function AuthHeader({ end }: { end?: ReactNode }) {
  return (
    <header className="w-full px-5 sm:px-8">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4">
        <Link
          href={homeHref()}
          aria-label="Scrowpoint home"
          className="rounded-ui font-primary text-xl font-extrabold leading-none tracking-[-0.05em] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-4 focus-visible:ring-offset-paper"
        >
          SCROWPOINT<span className="text-accent-orange">.</span>
        </Link>
        {end}
      </div>
    </header>
  );
}

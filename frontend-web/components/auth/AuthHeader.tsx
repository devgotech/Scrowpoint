import Link from "next/link";
import { homeHref } from "@/lib/launch-mode";

/** Top bar for the sign-in pages: the logo, linking home (the waitlist before launch). */
export function AuthHeader() {
  return (
    <header className="w-full px-5 sm:px-8">
      <div className="mx-auto flex h-16 max-w-6xl items-center">
        <Link
          href={homeHref()}
          aria-label="Scrowpoint home"
          className="rounded-ui font-primary text-xl font-extrabold leading-none tracking-[-0.05em] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-4 focus-visible:ring-offset-paper"
        >
          SCROWPOINT<span className="text-accent-orange">.</span>
        </Link>
      </div>
    </header>
  );
}

import Link from "next/link";
import { homeHref } from "@/lib/launch-mode";

/** Top bar for the sign-in pages: the logo, linking home (the waitlist before launch). */
export function AuthHeader({ onNavigateHome }: { onNavigateHome?: () => void }) {
  return (
    <header className="w-full px-5 sm:px-8">
      <div className="mx-auto flex h-16 max-w-6xl items-center">
        <Link
          href={homeHref()}
          onClick={onNavigateHome}
          className="font-primary text-xl font-extrabold leading-none tracking-[-0.05em] text-ink"
        >
          SCROWPOINT<span className="text-accent-orange">.</span>
        </Link>
      </div>
    </header>
  );
}

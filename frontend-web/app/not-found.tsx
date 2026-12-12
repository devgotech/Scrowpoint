import type { Metadata } from "next";
import { Home, Search, ShieldCheck } from "lucide-react";
import { LazyStateFigure as StateFigure } from "@/components/empty-states/LazyStateFigure";
import { ButtonLink } from "@/components/ui/button";
import { homeHref, isWaitlistMode } from "@/lib/launch-mode";

/** Becomes "Page not found | Scrowpoint" through the root layout's title template. */
export const metadata: Metadata = {
  title: "Page not found",
};

/**
 * The site's 404 page: unknown addresses, unknown legal slugs, listings and
 * trades that no longer exist. One heading, one line of copy, the shared
 * buttons. Before launch the marketplace only leads back to the waitlist, so
 * the page offers just the way home.
 */
export default function NotFound() {
  const prelaunch = isWaitlistMode();

  return (
    <main className="flex min-h-[80vh] w-full items-center justify-center bg-paper p-4 font-secondary text-ink sm:p-6 lg:p-8">
      <div className="w-full max-w-lg overflow-hidden rounded-card border border-ink/15 bg-surface text-center">
        <div className="space-y-6 p-8">
          <StateFigure kind="not-found" className="mx-auto" />

          <div className="space-y-2">
            <h1 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink">
              We can&apos;t find that page
            </h1>
            <p className="mx-auto max-w-sm text-sm leading-relaxed text-ink-medium">
              The link may be old or mistyped, or the listing may have sold or been taken down.
            </p>
          </div>

          <p className="flex items-center justify-center gap-2 rounded-ui border border-trust-strong/30 bg-trust/10 p-3.5 text-sm text-trust-strong">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Money held for your trades isn&apos;t affected.</span>
          </p>

          <div className="flex flex-col items-center justify-center gap-3 pt-2 sm:flex-row">
            <ButtonLink href={homeHref()} leadingIcon={<Home aria-hidden="true" />} className="w-full sm:w-auto">
              Go to the home page
            </ButtonLink>
            {!prelaunch && (
              <ButtonLink
                href="/marketplace"
                variant="secondary"
                leadingIcon={<Search aria-hidden="true" />}
                className="w-full sm:w-auto"
              >
                Browse the marketplace
              </ButtonLink>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

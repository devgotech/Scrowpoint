import Link from "next/link";
import { cn } from "@/lib/utils";
import { SOCIAL_LINKS } from "@/lib/social-links";
import { homeHref, isWaitlistMode } from "@/lib/launch-mode";
import { LEGAL_TITLES } from "@/lib/legal-slugs";
import { ThemeSwitch } from "@/components/theme/ThemeSwitch";
import { CopyrightYear } from "./CopyrightYear";

export interface SiteFooterProps {
  className?: string;
  /** Show a "Home" link (off on the page that is home). */
  showHome?: boolean;
  /** A shorter footer for in-app pages: help and legal links, no social row. */
  compact?: boolean;
}

/**
 * The one footer (R2): public, sign-in and in-app pages all use it. Before
 * launch it leaves out pages that only lead back to the waitlist. We only set
 * the cookies the site needs to work, so there's no cookie banner; the
 * privacy policy explains them.
 */
export function SiteFooter({ className, showHome = true, compact = false }: SiteFooterProps) {
  const prelaunch = isWaitlistMode();
  const links = [
    ...(prelaunch || compact
      ? []
      : [
          { href: "/pricing", label: "Fees" },
          { href: "/trust-and-safety", label: "Trust and safety" },
        ]),
    { href: "/support", label: "Help" },
    // The documents' own titles, so the link reads like the page it opens.
    { href: "/legal/terms", label: LEGAL_TITLES.terms },
    { href: "/legal/privacy", label: LEGAL_TITLES.privacy },
    ...(showHome && !compact ? [{ href: homeHref(), label: "Home" }] : []),
  ];

  const linkClass =
    "inline-flex min-h-11 items-center rounded-ui px-1 font-secondary text-sm text-ink-medium underline-offset-4 transition-colors hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink";

  return (
    <footer className={cn("border-t border-ink-faint bg-paper px-5 sm:px-8 sm:pr-24", compact ? "py-4" : "py-10", className)}>
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row sm:gap-6">
        <p className="order-3 font-secondary text-sm text-ink-medium sm:order-1">© <CopyrightYear /> Scrowpoint</p>
        {!compact && SOCIAL_LINKS.some((link) => link.url) && (
          <ul aria-label="Scrowpoint on social media" className="order-1 flex items-center gap-1 sm:order-2">
            {SOCIAL_LINKS.map(({ label, url, icon: Icon }) => (
              <li key={label}>
                {url ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${label} (opens in a new tab)`}
                    className="flex size-11 items-center justify-center rounded-full text-ink-medium transition-colors hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                  >
                    <Icon className="size-[18px]" stroke={1.6} aria-hidden="true" />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <nav aria-label="Footer" className="order-2 sm:order-3">
          <ul className="flex flex-wrap justify-center gap-x-5">
            {links.map((link) => (
              <li key={link.label}>
                <Link href={link.href} className={linkClass}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {/* Light, dark or match the device (R23); the same choice as in Settings. */}
        <ThemeSwitch className="order-4" />
      </div>
    </footer>
  );
}

export default SiteFooter;

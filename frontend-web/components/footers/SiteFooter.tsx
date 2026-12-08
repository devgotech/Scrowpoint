import Link from "next/link";
import { cn } from "@/lib/utils";
import { SOCIAL_LINKS } from "@/lib/social-links";
import { homeHref, isWaitlistMode } from "@/lib/launch-mode";

export interface SiteFooterProps {
  className?: string;
  /** Show a "Home" link (off on the page that is home). */
  showHome?: boolean;
}

/**
 * The one footer for public, sign-in and focused pages: copyright, social
 * accounts and a few plain links, laid out like the waitlist. Before launch it
 * leaves out pages that only lead back to the waitlist.
 */
export function SiteFooter({ className, showHome = true }: SiteFooterProps) {
  const prelaunch = isWaitlistMode();
  const links = [
    ...(prelaunch
      ? []
      : [
          { href: "/pricing", label: "Pricing" },
          { href: "/trust-and-safety", label: "Trust & safety" },
        ]),
    { href: "/support", label: "Support" },
    { href: "/legal/privacy", label: "Privacy" },
    { href: "/legal/terms", label: "Terms" },
    { href: "#cookie-settings", label: "Cookie settings" },
    ...(showHome ? [{ href: homeHref(), label: "Home" }] : []),
  ];

  return (
    <footer className={cn("border-t border-ink-faint bg-paper px-5 py-10 sm:px-8", className)}>
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-6 font-mono text-caption text-ink/50 sm:flex-row">
        <span className="order-3 sm:order-1">© {new Date().getFullYear()} Scrowpoint</span>
        <ul aria-label="Scrowpoint on social media" className="order-1 flex items-center gap-1 sm:order-2">
          {SOCIAL_LINKS.map(({ label, url, icon: Icon }) => (
            <li key={label}>
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={label}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-ink/55 transition-colors hover:bg-ink/5 hover:text-ink"
                >
                  <Icon className="h-[18px] w-[18px]" stroke={1.6} />
                </a>
              ) : (
                <span title={`${label}: coming soon`} className="flex h-10 w-10 items-center justify-center text-ink/30">
                  <Icon className="h-[18px] w-[18px]" stroke={1.6} />
                  <span className="sr-only">{label} (coming soon)</span>
                </span>
              )}
            </li>
          ))}
        </ul>
        <nav aria-label="Footer" className="order-2 flex flex-wrap justify-center gap-x-6 gap-y-2 sm:order-3">
          {links.map((link) => (
            <Link key={link.label} href={link.href} className="hover:text-ink">
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}

export default SiteFooter;

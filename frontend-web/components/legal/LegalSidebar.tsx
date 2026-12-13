import Link from "next/link";
import { FOCUS_RING } from "@/components/home/parts";
import { LEGAL_NAV } from "@/lib/legalDocuments";
import { cn } from "@/lib/utils";

/**
 * The list of legal documents beside the open one, from wide screens up (the
 * phone menu, LegalPhoneMenu, takes its place below that). Plain links, the
 * current one marked with aria-current="page" and an ink bar. A server
 * component; the sandbox renders it on its own.
 */
export function LegalSidebar({ activeSlug, className }: { activeSlug: string; className?: string }) {
  return (
    <nav aria-label="Legal documents" className={className}>
      <p className="px-4 text-sm font-medium text-ink-medium">Legal documents</p>
      <ul className="mt-3 border-l border-ink-faint">
        {LEGAL_NAV.map((doc) => {
          const current = doc.slug === activeSlug;
          return (
            <li key={doc.slug}>
              <Link
                href={`/legal/${doc.slug}`}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "-ml-px flex min-h-11 items-center border-l-2 px-4 py-2 text-base leading-snug transition-colors duration-150 motion-reduce:transition-none",
                  current
                    ? "border-ink font-semibold text-ink"
                    : "border-transparent text-ink-medium hover:border-ink/30 hover:text-ink",
                  FOCUS_RING,
                  "focus-visible:outline-offset-0",
                )}
              >
                {doc.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

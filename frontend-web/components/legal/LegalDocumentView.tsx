import type { ReactNode } from "react";
import { TEXT_LINK } from "@/components/home/parts";
import "@/components/home/home-motion.css";
import type { LegalDocument } from "@/lib/legalDocuments";

/**
 * One legal document (R8, docs/superpowers/specs/2026-12-12-legal-and-support-design.md):
 * the page's only h1 (the title), one quiet "Last updated" line, the summary
 * in a neutral box, then the clauses as h2s with 16px text. The wording comes
 * from lib/legalDocuments.ts untouched; only email addresses in it turn into
 * mailto links. A server component. Motion: the h1 and summary enter once on
 * load, as on the pricing page (home-motion.css); reduced motion: none.
 */

const SUPPORT_EMAIL = "support@scrowpoint.com";

/* Any plain email address in the text. Group 1 so split() keeps the matches. */
const EMAIL = /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;

/** The text with each email address as a mailto link; every other character as written. */
function withEmailLinks(text: string): ReactNode {
  const parts = text.split(EMAIL);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={`mailto:${part}`} className={TEXT_LINK}>
        {part}
      </a>
    ) : (
      part
    ),
  );
}

export function LegalDocumentView({ doc }: { doc: LegalDocument }) {
  return (
    <article aria-labelledby="legal-heading" className="min-w-0 max-w-3xl">
      <h1
        id="legal-heading"
        className="hero-enter-h1 font-primary text-[2.4rem] font-semibold leading-[1.04] tracking-[-0.045em] text-ink sm:text-5xl"
      >
        {doc.title}
      </h1>
      <p className="hero-enter-up mt-4 text-base text-ink-medium">Last updated {doc.effectiveDate}</p>

      <div className="hero-enter-up mt-10 rounded-card border border-ink-faint bg-surface p-6 [--hero-step:1] sm:p-8">
        <p className="text-lg leading-relaxed text-ink">{withEmailLinks(doc.summary)}</p>
      </div>

      <div className="mt-14 space-y-12">
        {doc.clauses.map((clause) => (
          <section key={clause.title}>
            <h2 className="font-primary text-xl font-semibold leading-snug tracking-[-0.02em] text-ink sm:text-2xl">
              {clause.title}
            </h2>
            {clause.body?.map((paragraph, i) => (
              <p key={i} className="mt-4 text-base leading-relaxed text-ink-medium">
                {withEmailLinks(paragraph)}
              </p>
            ))}
            {clause.items && clause.items.length > 0 && (
              <ul className="mt-4 list-disc space-y-2.5 pl-5 text-base leading-relaxed text-ink-medium marker:text-ink/40">
                {clause.items.map((item, i) => (
                  <li key={i} className="pl-1">
                    {withEmailLinks(item)}
                  </li>
                ))}
              </ul>
            )}
            {clause.callout && (
              <p className="mt-5 border-l-2 border-ink pl-5 text-base font-medium leading-relaxed text-ink">
                {withEmailLinks(clause.callout)}
              </p>
            )}
          </section>
        ))}
      </div>

      <p className="mt-16 border-t border-ink-faint pt-8 text-base text-ink-medium">
        Questions about this document? Email{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} className={TEXT_LINK}>
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
    </article>
  );
}

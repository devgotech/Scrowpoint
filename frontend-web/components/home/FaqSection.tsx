import Link from "next/link";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { FOCUS_RING, HomeSection, LINK_LABEL, SectionHeading, STANDALONE_LINK, TEXT_LINK } from "./parts";
import { FAQS, FAQ_MORE, HEADINGS } from "./homeContent";

/**
 * Questions, as native disclosures: every answer is in the HTML (and matches
 * the FAQPage JSON-LD, which reads the same FAQS), and they open without
 * script. The first one starts open. The home page uses the defaults; the
 * pricing and trust pages pass their own questions and heading (and build
 * their JSON-LD from the same list). `more` is the line under the list: the
 * home page's "Contact support" by default, another link, or null for none.
 * An item's optional `id` goes on its disclosure, so a link to #id can open
 * that answer (the support page's anchors); its optional `link` is a page to
 * go to next, shown under the answer. Items without them render as before.
 */
export function FaqSection({
  items = FAQS,
  heading = HEADINGS.faq,
  more = FAQ_MORE,
}: {
  items?: readonly { q: string; a: string; id?: string; link?: { label: string; href: string } }[];
  heading?: string;
  more?: { lead: string; label: string; href: string } | null;
} = {}) {
  return (
    <HomeSection id="faq">
      <div className="mx-auto max-w-3xl">
        <SectionHeading id="faq" className="text-center">
          {heading}
        </SectionHeading>
        <div className="mt-14 border-t border-ink-faint">
          {items.map((item, index) => (
            <details
              key={item.q}
              id={item.id}
              open={index === 0}
              className={cn("group border-b border-ink-faint", item.id && "scroll-mt-20")}
            >
              <summary
                className={cn(
                  "flex min-h-11 cursor-pointer list-none items-center justify-between gap-6 py-6 text-left [&::-webkit-details-marker]:hidden",
                  FOCUS_RING,
                  "focus-visible:outline-offset-2",
                )}
              >
                <h3 className="font-primary text-lg font-medium tracking-[-0.02em] text-ink sm:text-xl">{item.q}</h3>
                <Plus
                  aria-hidden="true"
                  className="h-5 w-5 shrink-0 text-ink-medium transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none"
                />
              </summary>
              <p className="pb-6 pr-10 leading-relaxed text-ink-medium">{item.a}</p>
              {item.link ? (
                <p className="-mt-3 pb-4">
                  <Link href={item.link.href} className={STANDALONE_LINK}>
                    <span className={LINK_LABEL}>{item.link.label}</span>
                  </Link>
                </p>
              ) : null}
            </details>
          ))}
        </div>
        {more ? (
          <p className="mt-10 text-center text-ink-medium">
            {more.lead}{" "}
            <Link href={more.href} className={TEXT_LINK}>
              {more.label}
            </Link>
          </p>
        ) : null}
      </div>
    </HomeSection>
  );
}

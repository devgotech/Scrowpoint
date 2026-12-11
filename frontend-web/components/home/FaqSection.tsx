import Link from "next/link";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { FOCUS_RING, HomeSection, SectionHeading, TEXT_LINK } from "./parts";
import { FAQS, FAQ_MORE, HEADINGS } from "./homeContent";

/**
 * Questions, as native disclosures: every answer is in the HTML (and matches
 * the FAQPage JSON-LD, which reads the same FAQS), and they open without
 * script. The first one starts open.
 */
export function FaqSection() {
  return (
    <HomeSection id="faq">
      <div className="mx-auto max-w-3xl">
        <SectionHeading id="faq" className="text-center">
          {HEADINGS.faq}
        </SectionHeading>
        <div className="mt-14 border-t border-ink-faint">
          {FAQS.map((item, index) => (
            <details key={item.q} open={index === 0} className="group border-b border-ink-faint">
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
            </details>
          ))}
        </div>
        <p className="mt-10 text-center text-ink-medium">
          {FAQ_MORE.lead}{" "}
          <Link href={FAQ_MORE.href} className={TEXT_LINK}>
            {FAQ_MORE.label}
          </Link>
        </p>
      </div>
    </HomeSection>
  );
}

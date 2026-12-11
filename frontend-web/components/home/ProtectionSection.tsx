import Link from "next/link";
import { HomeSection, LINK_LABEL, SectionHeading, STANDALONE_LINK } from "./parts";
import { HEADINGS, PROTECTION, PROTECTIONS } from "./homeContent";

/** The rules that protect every trade, short and scannable, linking to the full rules. */
export function ProtectionSection() {
  return (
    <HomeSection id="protection">
      <div className="grid gap-12 lg:grid-cols-[1fr_1.35fr] lg:gap-20">
        <div>
          <SectionHeading id="protection">{HEADINGS.protection}</SectionHeading>
          <p className="mt-6 max-w-md text-base leading-relaxed text-ink-medium sm:text-lg">{PROTECTION.intro}</p>
          <p className="mt-6">
            <Link href={PROTECTION.more.href} className={STANDALONE_LINK}>
              <span className={LINK_LABEL}>{PROTECTION.more.label}</span>
            </Link>
          </p>
        </div>
        <ul className="border-t border-ink-faint">
          {PROTECTIONS.map((rule) => (
            <li key={rule.title} className="border-b border-ink-faint py-6">
              <h3 className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">{rule.title}</h3>
              <p className="mt-1.5 text-ink-medium">{rule.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </HomeSection>
  );
}

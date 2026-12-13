import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HomeSection, PRESS_STEP, SectionHeading } from "./parts";
import { HEADINGS, HERO, SELLERS, SELLER_POINTS } from "./homeContent";

/** For sellers: paid before you ship, no fake alerts, no fee, verify once. */
export function SellersSection() {
  return (
    <HomeSection id="sellers">
      <div className="max-w-2xl">
        <SectionHeading id="sellers">{HEADINGS.sellers}</SectionHeading>
        <p className="mt-6 text-base leading-relaxed text-ink-medium sm:text-lg">{SELLERS.intro}</p>
      </div>
      <ul className="mt-14 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
        {SELLER_POINTS.map((point) => (
          <li key={point.title} className="border-t border-ink pt-5">
            <h3 className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">{point.title}</h3>
            <p className="mt-2 text-ink-medium">{point.body}</p>
          </li>
        ))}
      </ul>
      <ButtonLink href={HERO.sell.href} size="lg" className={cn("mt-14 w-full sm:w-auto sm:min-w-52", PRESS_STEP)}>
        {HERO.sell.label}
      </ButtonLink>
    </HomeSection>
  );
}

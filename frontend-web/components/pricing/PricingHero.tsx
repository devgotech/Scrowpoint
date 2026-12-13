import { Container } from "@/components/home/parts";
import "@/components/home/home-motion.css";
import { PriceCalculator } from "./PriceCalculator";
import { PRICING } from "./pricingContent";

/**
 * The first screen: the page's only h1, one line, and the calculator. It
 * enters once on load like the home hero (home-motion.css): the h1 rises, the
 * line and the calculator fade up. Reduced motion: none.
 */
export function PricingHero() {
  return (
    <section id="calculator" aria-labelledby="pricing-heading" className="pb-20 pt-10 sm:pb-24 sm:pt-14 lg:pt-16">
      <Container>
        <h1
          id="pricing-heading"
          className="hero-enter-h1 max-w-4xl font-primary text-[2.4rem] font-semibold leading-[1.04] tracking-[-0.045em] text-ink sm:text-5xl lg:text-[3.5rem]"
        >
          {PRICING.hero.title}
        </h1>
        <p className="hero-enter-up mt-5 max-w-xl text-base leading-relaxed text-ink-medium sm:text-lg">{PRICING.hero.lead}</p>
        <div className="hero-enter-up mt-10 [--hero-step:1] lg:mt-12">
          <PriceCalculator />
        </div>
      </Container>
    </section>
  );
}

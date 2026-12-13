import { HeroFigure } from "@/components/home/HeroFigure";
import { Container } from "@/components/home/parts";
import "@/components/home/home-motion.css";
import { TRUST_HERO } from "./trustContent";

/**
 * The opening: the page's only h1 and one line, with Fig 1 (the home hero
 * figure: the money locked in while the phone is checked). Under them, the
 * three steps of a trade as an ordered list. It enters once on load like the
 * home hero (home-motion.css): the h1 rises, the rest fades up, the figure
 * settles. Reduced motion: none, and the figure rests.
 */
export function TrustHero() {
  return (
    <section id="opening" aria-labelledby="trust-heading" className="pb-20 pt-10 sm:pb-24 sm:pt-14 lg:pt-16">
      <Container>
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1.12fr] lg:gap-12 xl:gap-14">
          <div>
            <h1
              id="trust-heading"
              className="hero-enter-h1 font-primary text-[2.4rem] font-semibold leading-[1.04] tracking-[-0.045em] text-ink sm:text-5xl lg:text-[3.5rem]"
            >
              {TRUST_HERO.heading}
            </h1>
            <p className="hero-enter-up mt-6 max-w-xl text-base leading-relaxed text-ink-medium sm:text-lg">{TRUST_HERO.lead}</p>
          </div>
          <div className="hero-enter-figure mx-auto w-full max-w-xl lg:max-w-none">
            <HeroFigure />
          </div>
        </div>

        {/* Fig 1's caption: the trade in three steps. */}
        <ol
          aria-label={TRUST_HERO.stepsLabel}
          className="hero-enter-up mt-12 grid gap-6 border-t border-ink-faint pt-8 [--hero-step:1] sm:grid-cols-3 sm:gap-8"
        >
          {TRUST_HERO.steps.map((step, index) => (
            <li key={step} className="flex items-start gap-4">
              <span
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-full border border-ink-faint font-primary text-sm font-semibold tabular-nums text-ink"
              >
                {index + 1}
              </span>
              <p className="pt-1 font-primary text-lg font-medium leading-snug tracking-[-0.02em] text-ink">{step}</p>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
}

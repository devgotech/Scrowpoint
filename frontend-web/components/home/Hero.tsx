import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { CtaPair } from "./CtaPair";
import { Container } from "./parts";
import { FACTS, HERO } from "./homeContent";
import "./home-motion.css";

/**
 * The hero, alone on the first screen: the page's only h1, the sub-line, both
 * ways in and the hard-fact line. `figure` is the hero figure (Fig 1); with
 * none, the text takes the whole width. On phones and tablets the figure sits
 * under the text, so the h1 and both buttons stay on the first screen.
 *
 * The entrance (home-motion.css) plays once on load in CSS: the h1 rises, the
 * rest fades up 12px in turn, the figure settles. Reduced motion: none.
 */
export function Hero({ figure }: { figure: ReactNode }) {
  const hasFigure = Boolean(figure);
  return (
    <section
      id="hero"
      aria-labelledby="hero-heading"
      // The navbar is 4rem; the hero fills the rest of the first screen.
      className="flex min-h-[calc(100svh-4rem)] items-center py-16 sm:py-20"
    >
      <Container className={cn(hasFigure && "grid items-center gap-12 lg:grid-cols-[1fr_1.12fr] lg:gap-12 xl:gap-14")}>
        <div className={cn(!hasFigure && "max-w-4xl")}>
          <h1
            id="hero-heading"
            className={cn(
              "hero-enter-h1 font-primary text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.045em] text-ink sm:text-6xl",
              hasFigure ? "lg:text-[3.6rem] xl:text-[4.25rem]" : "lg:text-7xl",
            )}
          >
            {HERO.heading}
          </h1>
          <p className="hero-enter-up mt-7 max-w-xl text-base leading-relaxed text-ink-medium sm:text-lg">{HERO.subline}</p>
          <CtaPair className="hero-enter-up mt-10 [--hero-step:1]" />
          <ul className="hero-enter-up mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-medium [--hero-step:2]">
            {FACTS.map((fact) => (
              <li key={fact} className="inline-flex items-center gap-2">
                <Check className="h-4 w-4 text-trust-strong" aria-hidden="true" />
                {fact}
              </li>
            ))}
          </ul>
        </div>
        {hasFigure ? <div className="hero-enter-figure mx-auto w-full max-w-xl lg:max-w-none">{figure}</div> : null}
      </Container>
    </section>
  );
}

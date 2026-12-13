import { CornerDownRight } from "lucide-react";
import { BalanceScaleFigure } from "@/components/home/BalanceScaleFigure";
import { HomeSection, SectionHeading } from "@/components/home/parts";
import { STRANGER } from "./trustContent";

/**
 * Paying a stranger: the three ways it goes wrong (the home page's words),
 * each answered by what Scrowpoint does, beside Fig 2 (the home balance
 * scale). A plain heading; the scroll-lit one stays the home page's moment.
 * The answer marker is neutral: trust green is only for held money.
 */
export function StrangerSection() {
  return (
    <HomeSection id="stranger">
      <div className="grid items-start gap-14 lg:grid-cols-[1fr_1.15fr] lg:gap-20">
        <div>
          <SectionHeading id="stranger" lead={STRANGER.lead} className="lg:text-[2.7rem]">
            {STRANGER.heading}
          </SectionHeading>
          <ul className="mt-12 space-y-10">
            {STRANGER.problems.map((problem) => (
              <li key={problem.title}>
                <h3 className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">{problem.title}</h3>
                <p className="mt-1 text-ink-medium">{problem.body}</p>
                <p className="mt-3 flex gap-3 text-ink">
                  <CornerDownRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-ink-medium" />
                  <span>{problem.answer}</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
        <div className="lg:sticky lg:top-24">
          <BalanceScaleFigure />
        </div>
      </div>
    </HomeSection>
  );
}

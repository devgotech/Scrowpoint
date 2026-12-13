import type { ReactNode } from "react";
import { HomeSection } from "./parts";
import { LightUpHeading } from "./LightUpHeading";
import { HEADINGS, PAINS, PROBLEM_LEAD } from "./homeContent";

/**
 * The problem: someone has to go first, and the three ways that goes wrong.
 * `figure` sits beside it (Fig 2, the balance scale). The heading is the
 * page's type moment: its words light up as it scrolls past (LightUpHeading).
 */
export function ProblemSection({ figure }: { figure: ReactNode }) {
  const hasFigure = Boolean(figure);
  return (
    <HomeSection id="problem">
      <div className="grid items-start gap-14 lg:grid-cols-[1fr_1.15fr] lg:gap-20">
        <div>
          <LightUpHeading id="problem" heading={HEADINGS.problem} lead={PROBLEM_LEAD} className="lg:text-[2.7rem]" />
          <ol className="mt-12 space-y-7">
            {PAINS.map((pain, index) => (
              <li key={pain.title} className="flex gap-5">
                <span aria-hidden="true" className="pt-0.5 font-mono text-xs tabular-nums text-ink-medium">
                  0{index + 1}
                </span>
                <div>
                  <h3 className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">{pain.title}</h3>
                  <p className="mt-1 text-ink-medium">{pain.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        {hasFigure ? <div>{figure}</div> : null}
      </div>
    </HomeSection>
  );
}

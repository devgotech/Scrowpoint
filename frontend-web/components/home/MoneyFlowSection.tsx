import { cn } from "@/lib/utils";
import { HomeSection, SectionHeading } from "./parts";
import { HEADINGS, MONEY_FLOW, MONEY_STEPS, type MoneyHolder } from "./homeContent";
import { MoneyFlow } from "./money-flow/MoneyFlow";

/**
 * "Where's your money?", the "How it works" anchor (spec, page structure 4).
 *
 * Every step's words are here, in the server HTML: they read the same with no
 * script and under reduced motion. MoneyFlow (Fig 3) puts the list beside a
 * sticky figure, follows the scroll through it and marks the step it is
 * showing with data-active; under reduced motion it doesn't follow the scroll
 * and the list sits close together.
 */

const DOT: Record<MoneyHolder, string> = {
  buyer: "bg-ink",
  scrowpoint: "bg-accent-orange",
  seller: "bg-trust",
};

export function MoneyFlowSection() {
  const list = (
    <ol key="steps" className="space-y-10 motion-safe:space-y-0 [@media(max-height:600px)]:space-y-10!">
      {MONEY_STEPS.map((step, index) => {
        const branch = step.id === "dispute";
        return (
          <li
            key={step.id}
            data-step={step.id}
            data-active={index === 0 ? "" : undefined}
            aria-current={index === 0 ? "step" : undefined}
            className={cn(
              "group/step border-l-2 border-ink-faint pl-5 transition-colors duration-500 data-[active]:border-ink motion-reduce:transition-none sm:pl-6",
              "motion-safe:min-h-[34vh] motion-safe:last:min-h-[26vh] lg:motion-safe:min-h-[46vh] lg:motion-safe:last:min-h-[34vh]",
              // Short screens (a phone in landscape): the card doesn't stick, so the list sits close together.
              "[@media(max-height:600px)]:min-h-0!",
              branch && "border-dashed motion-reduce:mt-14",
            )}
          >
            {branch ? (
              // The branch happens instead of "released", not after it.
              <p className="flex items-center gap-3 text-sm font-medium text-ink">
                {MONEY_FLOW.branch}
                <span aria-hidden="true" className="h-px flex-1 bg-ink-faint" />
              </p>
            ) : (
              <span
                aria-hidden="true"
                className="font-mono text-xs tabular-nums text-ink-medium group-data-[active]/step:text-ink"
              >
                0{index + 1}
              </span>
            )}
            <h3 className="mt-2 font-primary text-xl font-semibold tracking-[-0.02em] text-ink">{step.title}</h3>
            <p className="mt-2 max-w-md text-ink-medium">{step.body}</p>
            <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-surface-muted px-3 py-1 text-sm text-ink">
              <span aria-hidden="true" className={cn("size-2 rounded-full", DOT[step.holder])} />
              {MONEY_FLOW.holders[step.holder]}
            </p>
          </li>
        );
      })}
    </ol>
  );

  return (
    <HomeSection id="how-it-works">
      <div className="max-w-2xl">
        <SectionHeading id="how-it-works">{HEADINGS.moneyFlow}</SectionHeading>
        <p className="mt-5 text-lg text-ink-medium">{MONEY_FLOW.intro}</p>
      </div>
      <div className="mt-14 sm:mt-16">
        <MoneyFlow steps={MONEY_STEPS}>{list}</MoneyFlow>
      </div>
    </HomeSection>
  );
}

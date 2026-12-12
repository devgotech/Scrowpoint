import { AlertTriangle, Check, Circle, CircleDot, Clock, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { caseCard } from "./caseFormat";
import type { CaseStage, Countdown, StageState } from "./caseStages";

const STATE_WORD: Record<StageState, string> = {
  done: "Done",
  current: "Now",
  todo: "To come",
  skipped: "Skipped",
};

const STATE_ICON: Record<StageState, typeof Check> = {
  done: Check,
  current: CircleDot,
  todo: Circle,
  skipped: Minus,
};

/** The deadline that matters most right now, as a pill. Words and an icon carry it, not colour alone. */
export function CountdownPill({ countdown, className }: { countdown: Countdown | null; className?: string }) {
  if (!countdown) return null;
  const late = countdown.tone === "late";
  const Icon = late ? AlertTriangle : Clock;
  return (
    <span
      title={countdown.detail}
      className={cn(
        "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold tabular-nums",
        late
          ? "border-state-error-strong/40 bg-state-error/10 text-state-error-strong"
          : countdown.tone === "soon"
            ? "border-state-warning-strong/40 bg-state-warning/20 text-state-warning-strong"
            : "border-ink-faint bg-surface-muted text-ink",
        className
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {countdown.text}
    </span>
  );
}

/**
 * The six steps of a dispute in a row: done, now, to come or skipped, each
 * with an icon and the word, and the most urgent deadline on the right.
 */
export function StageStrip({ stages, countdown }: { stages: CaseStage[]; countdown: Countdown | null }) {
  const current = stages.find((s) => s.state === "current");
  return (
    <section aria-labelledby="case-stage-title" className={cn(caseCard, "p-4 sm:p-5")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="case-stage-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
          {current ? `Now: ${current.doing ?? current.label.toLowerCase()}` : "Where this case is"}
        </h2>
        {/* On phones the pill sits in the header instead. */}
        <CountdownPill countdown={countdown} className="hidden md:inline-flex" />
      </div>
      <ol className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
        {stages.map((stage, index) => {
          const Icon = STATE_ICON[stage.state];
          return (
            <li
              key={stage.key}
              aria-current={stage.state === "current" ? "step" : undefined}
              className="flex min-w-0 items-start gap-2.5"
            >
              <span
                className={cn(
                  "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border",
                  stage.state === "done" && "border-ink bg-ink text-surface",
                  stage.state === "current" && "border-ink bg-surface text-ink ring-2 ring-ink/15",
                  stage.state === "todo" && "border-ink/50 bg-surface text-ink/60",
                  stage.state === "skipped" && "border-ink/50 bg-surface-muted text-ink-medium"
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span
                  className={cn(
                    "block text-sm leading-snug",
                    stage.state === "current" ? "font-semibold text-ink" : stage.state === "done" ? "font-medium text-ink" : "text-ink-medium"
                  )}
                >
                  <span className="sr-only">Step {index + 1}: </span>
                  {stage.label}
                </span>
                <span className="block text-xs text-ink-medium">
                  {stage.state === "current" ? (stage.stateWord ?? STATE_WORD.current) : STATE_WORD[stage.state]}
                  {stage.note ? ` · ${stage.note}` : ""}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

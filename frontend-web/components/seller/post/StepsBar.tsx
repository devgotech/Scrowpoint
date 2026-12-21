"use client";

import { AlertCircle, Check, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { STEPS, formatSavedTime, type PostGadgetForm } from "./usePostGadget";

/**
 * The four steps with their state, then "Step N of 4" and the draft's save
 * status. Done steps (and any step already reached) can be tapped to go back;
 * steps not reached yet can't.
 */
export function StepsBar({ form, onPreview }: { form: PostGadgetForm; onPreview?: () => void }) {
  const { currentStep, furthestStep, goForward, isAdvancing, missingSlots, draftLoaded } = form;

  return (
    <div className="mt-6">
      <nav aria-label="Steps">
        <ol className="grid grid-cols-4 gap-1.5 sm:gap-2">
          {STEPS.map((step) => {
            const isCurrent = currentStep === step.num;
            const passed = !isCurrent && (step.num < currentStep || step.num < furthestStep);
            // Photos can be left for later, so passing the step doesn't finish it.
            const missing = passed && step.num === 3 && draftLoaded ? missingSlots.length : 0;
            const isDone = passed && missing === 0;
            const reachable = !isCurrent && step.num <= furthestStep;
            const stateText = missing > 0 ? `, ${missing} ${missing === 1 ? "photo" : "photos"} missing` : isDone ? ", done" : isCurrent ? ", current step" : reachable ? "" : ", not reached yet";

            const inner = (
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1 w-full rounded-full transition-colors motion-reduce:transition-none",
                    isCurrent ? "bg-ink" : isDone ? "bg-trust-strong" : missing > 0 ? "bg-state-warning-strong" : "bg-ink/15",
                  )}
                />
                <span className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2" aria-hidden="true">
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                      isCurrent
                        ? "bg-ink text-surface"
                        : isDone
                        ? "bg-trust-strong/10 text-trust-strong"
                        : missing > 0
                        ? "bg-state-warning/20 text-ink"
                        : "border border-ink/25 text-ink-medium",
                    )}
                  >
                    {isDone ? <Check className="size-3.5" strokeWidth={3} /> : missing > 0 ? "!" : step.num}
                  </span>
                  <span
                    className={cn(
                      "text-xs leading-tight sm:text-sm",
                      isCurrent ? "font-semibold text-ink" : isDone || reachable ? "text-ink" : "text-ink-medium",
                    )}
                  >
                    <span className="sm:hidden">{step.short}</span>
                    <span className="hidden sm:inline">{step.title}</span>
                  </span>
                </span>
                <span className="sr-only">
                  {step.title}
                  {stateText}
                </span>
              </>
            );

            return (
              <li key={step.num} className="min-w-0">
                {reachable ? (
                  <button
                    type="button"
                    onClick={() => void goForward(step.num)}
                    disabled={isAdvancing}
                    className="group flex min-h-11 w-full flex-col gap-2 rounded-ui pb-1 pt-1 text-left hover:[&>span:first-child]:bg-ink/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
                  >
                    {inner}
                  </button>
                ) : (
                  <div
                    aria-current={isCurrent ? "step" : undefined}
                    className="flex min-h-11 w-full flex-col gap-2 pb-1 pt-1"
                  >
                    {inner}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <p className="text-ink-medium">
          Step {currentStep} of {STEPS.length}
        </p>
        <div className="flex items-center gap-3">
          <SaveStatus form={form} />
          {onPreview && (
            <button
              type="button"
              onClick={onPreview}
              aria-haspopup="dialog"
              className="inline-flex min-h-11 items-center gap-1.5 font-medium text-ink underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink lg:hidden"
            >
              <Eye className="size-4" aria-hidden="true" />
              Preview
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function SaveStatus({ form }: { form: PostGadgetForm }) {
  const { saveState, saveNow } = form;
  const text =
    saveState.kind === "saving"
      ? "Saving…"
      : saveState.kind === "saved"
      ? `Saved ${formatSavedTime(saveState.at)}`
      : saveState.kind === "error"
      ? "Couldn't save."
      : "";

  return (
    <div className="flex min-h-11 items-center gap-1.5 sm:min-h-0">
      <p
        role="status"
        className={cn(
          "flex items-center gap-1.5",
          saveState.kind === "error" ? "text-state-error-strong" : "text-ink-medium",
        )}
      >
        {saveState.kind === "error" && <AlertCircle className="size-4 shrink-0" aria-hidden="true" />}
        {saveState.kind === "saved" && <Check className="size-4 shrink-0 text-trust-strong" aria-hidden="true" />}
        <span>{text}</span>
      </p>
      {saveState.kind === "error" && (
        <Button variant="link" onClick={() => void saveNow()} className="min-h-11 px-1 sm:min-h-0">
          Try again
        </Button>
      )}
    </div>
  );
}

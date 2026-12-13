"use client";

import { useId } from "react";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTheme } from "./useTheme";
import type { ThemeChoice } from "./theme-store";

const OPTIONS: { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match device", icon: Monitor },
];

/**
 * The theme switch (R23): three real radio buttons, so arrow keys move
 * between them and a screen reader says "Dark, radio button, 2 of 3,
 * selected".
 *
 * - "compact" (the footer): icons in a small pill, each named for screen
 *   readers and with a tooltip; 44px targets.
 * - "full" (Settings): the same choice with visible words.
 */
export function ThemeSwitch({
  variant = "compact",
  hint,
  className,
}: {
  variant?: "compact" | "full";
  /** A line under the choice, read with the group. */
  hint?: string;
  className?: string;
}) {
  const [choice, setChoice] = useTheme();
  const name = useId();
  const hintId = `${name}-hint`;
  const compact = variant === "compact";

  return (
    <fieldset className={cn("min-w-0", className)} aria-describedby={hint ? hintId : undefined}>
      <legend className={compact ? "sr-only" : "mb-3 font-secondary text-sm font-medium text-ink"}>Theme</legend>
      <div
        className={cn(
          "inline-grid grid-cols-3 gap-1 rounded-full border border-ink-faint bg-surface p-1",
          !compact && "w-full max-w-md",
        )}
      >
        {OPTIONS.map(({ value, label, icon: Icon }) => {
          const selected = choice === value;
          return (
            <label
              key={value}
              title={compact ? label : undefined}
              className={cn(
                "relative flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full font-secondary text-sm font-medium transition-colors duration-200 ease-out motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface",
                compact ? "min-w-11" : "px-3",
                selected ? "bg-ink text-surface" : "text-ink-medium hover:bg-ink/5 hover:text-ink",
              )}
            >
              <input
                type="radio"
                name={name}
                value={value}
                checked={selected}
                onChange={() => setChoice(value)}
                className="sr-only"
              />
              <Icon className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span className={compact ? "sr-only" : "whitespace-nowrap"}>{label}</span>
            </label>
          );
        })}
      </div>
      {hint && (
        <p id={hintId} className="mt-3 text-sm text-ink-medium">
          {hint}
        </p>
      )}
    </fieldset>
  );
}

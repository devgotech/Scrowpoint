"use client";

import * as React from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { LoadError } from "@/components/ui/states";
import { cn } from "@/lib/utils";

/**
 * Small shared parts of the staff overview: the one card style, the section
 * title, the segmented switch and a hover-and-focus tooltip.
 */

/** The one card: a white surface, a hairline border, 12px corners on desktop. */
export const cardClass = "rounded-xl border border-ink-faint bg-surface";

/**
 * Colours of every chart on the overview, set once on the page. Every chart
 * here has one series, so they share one hue: blue, which is neither the
 * accent orange (kept for the main action) nor a status colour (green, amber
 * and red keep their meaning). It passes the dataviz palette checks on the
 * white card (lightness band, chroma floor, 4.1:1 against the surface). The
 * stronger shade is the same series under the pointer, not a second series.
 * In dark, light-dark() swaps in a lighter pair (6.2:1 and 8.4:1 on the dark
 * card). Grid and axis are ink at low strength, so they follow the theme.
 */
export const chartVars = {
  "--chart-series": "light-dark(#257de0, #5b9cf0)",
  "--chart-series-strong": "light-dark(#1b64be, #8ab8f5)",
  "--chart-grid": "color-mix(in srgb, var(--color-ink) 8%, transparent)",
  "--chart-axis": "color-mix(in srgb, var(--color-ink) 22%, transparent)",
} as React.CSSProperties;

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(cardClass, className)} {...props} />;
}

/** A card with a title row: the title, an optional line under it, and controls on the right. */
export function Panel({
  title,
  titleId,
  description,
  actions,
  children,
  className,
}: {
  title: React.ReactNode;
  titleId: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={titleId} className={cn(cardClass, "flex min-w-0 flex-col p-4 sm:p-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 id={titleId} className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-sm text-ink-medium">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="mt-4 flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

/** A section that failed to load: what, and a way to try again. */
export function SectionError({ what, onRetry, className }: { what: string; onRetry: () => void | Promise<void>; className?: string }) {
  return <LoadError compact title={`We couldn't load ${what}`} description="Check your connection and try again." onRetry={onRetry} className={className} />;
}

/** A calm line for a section with nothing in it. */
export function Quiet({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("flex flex-1 items-center justify-center px-4 py-8 text-center text-sm text-ink-medium", className)}>
      {children}
    </p>
  );
}

/**
 * A segmented switch: one choice out of a few, shown side by side. Real radio
 * inputs underneath, so arrow keys move between the choices and screen
 * readers announce "2 of 3". Each choice is a 44px target.
 */
export function Segmented<T extends string>({
  label,
  name,
  value,
  onChange,
  options,
  className,
}: {
  /** What is being chosen, for screen readers. */
  label: string;
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("inline-flex rounded-full border border-ink-faint bg-surface-muted px-0.5", className)}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <label key={option.value} className="group relative inline-flex min-h-11 cursor-pointer items-center px-0.5">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={checked}
              onChange={() => onChange(option.value)}
              className="peer sr-only"
            />
            <span
              className={cn(
                "inline-flex h-9 items-center whitespace-nowrap rounded-full px-3.5 text-sm transition-[background-color,color,box-shadow] duration-200 ease-out motion-reduce:transition-none",
                "peer-focus-visible:ring-2 peer-focus-visible:ring-ink peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-surface-muted",
                checked
                  ? "bg-surface font-semibold text-ink shadow-soft-sm ring-1 ring-ink/10"
                  : "font-medium text-ink-medium group-hover:text-ink group-active:bg-ink/5"
              )}
            >
              {option.label}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * A tooltip on the element given as `render`, shown on hover and on keyboard
 * focus. It only adds detail: whatever it says can also be read without it.
 */
export function HoverTip({
  content,
  render,
  children,
  side = "top",
}: {
  content: React.ReactNode;
  render: React.ReactElement<Record<string, unknown>>;
  children?: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger render={render} delay={150}>
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side={side} sideOffset={6} className="z-50">
          <TooltipPrimitive.Popup className="max-w-xs rounded-ui bg-ink px-2.5 py-1.5 font-secondary text-sm text-surface shadow-soft-md duration-150 ease-out motion-reduce:animate-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0">
            {content}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

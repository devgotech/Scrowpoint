import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * StatusChip: a soft, coloured pill for an order's state (R0).
 *
 * A tinted fill, a stronger border and an icon in a tinted square. Each
 * colour pair passes WCAG AA for text (4.5:1) and the border passes 3:1.
 * Colour is never the only signal: the words always say the state. In dark a
 * tinted outline with a light label replaces the pale fill (dark: variants).
 */
export type ChipTone = "amber" | "blue" | "violet" | "cyan" | "green" | "red" | "slate";

const TONE: Record<ChipTone, { chip: string; icon: string }> = {
  amber: { chip: "border-amber-600 bg-amber-50 text-amber-800 dark:border-amber-400 dark:bg-amber-400/10 dark:text-amber-200", icon: "bg-amber-200/70 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200" },
  blue: { chip: "border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-400/10 dark:text-blue-200", icon: "bg-blue-200/70 text-blue-800 dark:bg-blue-400/20 dark:text-blue-200" },
  violet: { chip: "border-violet-600 bg-violet-50 text-violet-800 dark:border-violet-400 dark:bg-violet-400/10 dark:text-violet-200", icon: "bg-violet-200/70 text-violet-800 dark:bg-violet-400/20 dark:text-violet-200" },
  cyan: { chip: "border-cyan-700 bg-cyan-50 text-cyan-800 dark:border-cyan-400 dark:bg-cyan-400/10 dark:text-cyan-200", icon: "bg-cyan-200/70 text-cyan-800 dark:bg-cyan-400/20 dark:text-cyan-200" },
  green: { chip: "border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-400 dark:bg-emerald-400/10 dark:text-emerald-200", icon: "bg-emerald-200/70 text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200" },
  red: { chip: "border-red-600 bg-red-50 text-red-800 dark:border-red-400 dark:bg-red-400/10 dark:text-red-200", icon: "bg-red-200/70 text-red-800 dark:bg-red-400/20 dark:text-red-200" },
  slate: { chip: "border-slate-500 bg-slate-50 text-slate-700 dark:border-slate-400 dark:bg-slate-400/10 dark:text-slate-200", icon: "bg-slate-200/70 text-slate-700 dark:bg-slate-400/20 dark:text-slate-200" },
};

export function StatusChip({
  tone,
  icon: Icon,
  children,
  size = "md",
  className,
}: {
  tone: ChipTone;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  size?: "sm" | "md";
  className?: string;
}) {
  const t = TONE[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border-[1.5px] font-semibold",
        size === "sm" ? "py-0.5 pl-0.5 pr-2.5 text-xs" : "py-1 pl-1 pr-3 text-sm",
        !Icon && (size === "sm" ? "pl-2.5" : "pl-3"),
        t.chip,
        className,
      )}
    >
      {Icon && (
        <span className={cn("flex items-center justify-center rounded-full", size === "sm" ? "size-5" : "size-6", t.icon)}>
          <Icon className={size === "sm" ? "size-3" : "size-3.5"} aria-hidden="true" />
        </span>
      )}
      {children}
    </span>
  );
}

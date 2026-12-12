import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Trust and status badge.
 * - Radius: only trust badges are pills (rounded-full); every other status
 *   uses the control radius (rounded-ui), unless isPill says otherwise.
 * - Colour means the same everywhere (tokens):
 *   - trust / trust-solid: the escrow protects this (`trust`, text `trust-strong`)
 *   - success: done, e.g. escrow funded (`state-success`)
 *   - warning: needs attention, e.g. dispute open or action needed (`state-warning`)
 *   - destructive: failed, e.g. verification failed (`state-error`)
 *   - transit: with the courier (`ink`)
 */
export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?:
    | "default"
    | "secondary"
    | "destructive"
    | "outline"
    | "trust"
    | "trust-solid"
    | "warning"
    | "success"
    | "transit";
  isPill?: boolean;
}

function Badge({
  className,
  variant = "default",
  isPill,
  ...props
}: BadgeProps) {
  // Only trust badges are pills; isPill overrides either way.
  const isTrustBadge = variant === "trust" || variant === "trust-solid";
  const usePillRadius = isPill !== undefined ? isPill : isTrustBadge;

  const variantStyles = {
    // Trust Green Badge: Backgrounds, badges, icons with --color-trust-strong text on white
    trust:
      "border border-trust/30 bg-trust/15 text-trust-strong font-semibold",
    "trust-solid":
      "border-transparent bg-trust-strong text-surface font-semibold",
    // Escrow funded
    success:
      "border border-state-success/30 bg-state-success/15 text-state-success font-semibold",
    // Needs attention: dispute open / action needed
    warning:
      "border border-state-warning/50 bg-state-warning/20 text-state-warning-strong font-semibold",
    // Failed, e.g. verification failed
    destructive:
      "border border-state-error/40 bg-state-error/15 text-state-error-strong font-semibold",
    // With the courier
    transit:
      "border border-ink/20 bg-ink text-surface font-semibold",
    // Default / secondary / outline
    default:
      "border-transparent bg-ink text-surface",
    secondary:
      "border border-ink-faint bg-surface-muted text-ink/75 rounded-card",
    outline:
      "border border-ink/15 text-ink bg-surface rounded-card",
  };

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold tracking-[0.12em] uppercase transition-colors duration-200 ease-out select-none",
        usePillRadius ? "rounded-full" : "rounded-ui",
        variantStyles[variant],
        className
      )}
      {...props}
    />
  );
}

export { Badge };

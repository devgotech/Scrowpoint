"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Lock,
  Package,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * EscrowStatusBar Component for Scrowpoint.
 *
 * Requirements (UI Context Spec 1, §2 & §3.C, Core Directive 3):
 * - Micro-summary component that mounts directly below the sticky top navbar during active trades.
 * - Trigger states: PENDING_PAYMENT, FUNDS_HELD, IN_TRANSIT, INSPECTION_PERIOD, or DISPUTED.
 * - Visual Theme: Slate 900 background (`bg-slate-900` / `dark:bg-slate-950`), crisp white text.
 * - Color Enforcement:
 *   - `trust` (#22c55e) strictly for verified / funds held states.
 *   - `warning` (#ecc94b) for pending, inspection warnings, or disputed states.
 * - Critical Alert Pulsing:
 *   - If inspection window drops below 2 hours (< 7200 seconds), pulses with the `warning` (#ecc94b) color.
 * - Typography: Tracking IDs & countdown timer in `font-mono`.
 * - Navigation: Actionable link directing to the active `/escrow/[id]` room.
 */

export type EscrowDisplayState =
  | "PENDING_PAYMENT"
  | "FUNDS_HELD"
  | "IN_TRANSIT"
  | "INSPECTION_PERIOD"
  | "DISPUTED"
  | "CANCELLED"
  | "COMPLETED"
  | "REFUNDED";

export interface EscrowStatusBarProps {
  className?: string;
  orderId?: string;
  orderShortId?: string;
  state?: EscrowDisplayState;
  /** Seconds remaining in the inspection or action window. Without this or a deadline, no timer shows. */
  initialSecondsRemaining?: number;
  /**
   * When the current window ends (ISO time). Overrides initialSecondsRemaining
   * and stays true to the clock. Pass null when there is no deadline to show.
   */
  deadline?: string | null;
  itemTitle?: string;
}

export function EscrowStatusBar({
  className,
  orderId,
  orderShortId,
  state = "PENDING_PAYMENT",
  initialSecondsRemaining,
  itemTitle,
  deadline,
}: EscrowStatusBarProps) {
  const deadlineMs = deadline ? Date.parse(deadline) : NaN;
  const hasDeadline = Number.isFinite(deadlineMs);
  const showTimer =
    deadline !== null && (deadline === undefined ? initialSecondsRemaining !== undefined : hasDeadline);
  const [now, setNow] = useState(() => Date.now());
  const [countdown, setCountdown] = useState<number>(initialSecondsRemaining ?? 0);

  // Live countdown: read from the clock when there's a deadline, otherwise
  // count down from initialSecondsRemaining.
  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
      if (!hasDeadline) setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [hasDeadline]);

  const secondsRemaining = hasDeadline
    ? Math.max(0, Math.round((deadlineMs - now) / 1000))
    : countdown;

  // Format seconds into HH:MM:SS
  const formattedCountdown = useMemo(() => {
    if (secondsRemaining <= 0) return "00:00:00 (Expired)";
    const hours = Math.floor(secondsRemaining / 3600);
    const minutes = Math.floor((secondsRemaining % 3600) / 60);
    const seconds = secondsRemaining % 60;
    return `${hours.toString().padStart(2, "0")}h ${minutes
      .toString()
      .padStart(2, "0")}m ${seconds.toString().padStart(2, "0")}s`;
  }, [secondsRemaining]);

  // Is inspection expiring within 2 hours (< 7200s)?
  const isUrgent =
    showTimer && state === "INSPECTION_PERIOD" && secondsRemaining > 0 && secondsRemaining < 7200;

  // Metadata configuration mapped strictly to UI Spec 1 & 2
  const statusConfig = useMemo(() => {
    switch (state) {
      case "FUNDS_HELD":
        return {
          label: "Funds Held Securely",
          variant: "trust" as const,
          icon: Lock,
          timerLabel: "Seller Ship Window",
          barAccent: "border-emerald-500/30",
        };
      case "IN_TRANSIT":
        return {
          label: "In Transit with Courier",
          variant: "trust" as const,
          icon: Package,
          timerLabel: "Estimated Delivery",
          barAccent: "border-emerald-500/30",
        };
      case "INSPECTION_PERIOD":
        return {
          label: isUrgent ? "Inspection Ending Soon" : "48-Hour Inspection Active",
          variant: isUrgent ? ("warning" as const) : ("trust" as const),
          icon: isUrgent ? AlertTriangle : ShieldCheck,
          timerLabel: "Auto-Release in",
          barAccent: isUrgent ? "border-amber-400/80 ring-1 ring-amber-400/30" : "border-emerald-500/30",
        };
      case "DISPUTED":
        return {
          label: "Dispute Arbitration Active",
          variant: "warning" as const,
          icon: ShieldAlert,
          timerLabel: "Evidence Deadline",
          barAccent: "border-amber-400/80",
        };
      case "COMPLETED":
        return {
          label: "Completed — seller paid",
          variant: "trust" as const,
          icon: ShieldCheck,
          timerLabel: "",
          barAccent: "border-emerald-500/30",
        };
      case "REFUNDED":
        return {
          label: "Refunded",
          variant: "secondary" as const,
          icon: XCircle,
          timerLabel: "",
          barAccent: "border-white/10",
        };
      case "CANCELLED":
        return {
          label: "Cancelled Before Payment",
          variant: "secondary" as const,
          icon: XCircle,
          timerLabel: "",
          barAccent: "border-white/10",
        };
      case "PENDING_PAYMENT":
      default:
        return {
          label: "Awaiting Buyer Funding",
          variant: "warning" as const,
          icon: Clock,
          timerLabel: "Pay within",
          barAccent: "border-amber-400/60",
        };
    }
  }, [state, isUrgent]);

  const StatusIcon = statusConfig.icon;

  return (
    <div
      role="region"
      aria-label="Active Escrow Status"
      className={cn(
        "relative w-full bg-ink text-white border-b border-white/10 px-4 py-2 transition-all duration-300",
        statusConfig.barAccent,
        isUrgent && "bg-ink ring-inset ring-1 ring-amber-400/50 animate-pulse",
        className
      )}
    >
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 sm:gap-4 text-xs font-secondary">
        {/* Left: Escrow Order ID & Status Badge */}
        <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 font-mono font-medium text-white/75">
            <Lock className="h-3.5 w-3.5 text-trust" />
            {orderShortId && (
              <>
                <span className="hidden sm:inline text-white/50">Order:</span>
                <span className="text-white font-semibold">{orderShortId}</span>
              </>
            )}
          </div>

          {itemTitle && (
            <>
              <span className="hidden md:inline text-white/25">|</span>

              {/* Item Title context */}
              <span className="hidden lg:inline text-white/80 font-medium truncate max-w-xs font-primary">
                {itemTitle}
              </span>

              <span className="hidden lg:inline text-white/25">|</span>
            </>
          )}

          {/* Status Badge */}
          <Badge
            variant={statusConfig.variant}
            className="gap-1 py-0.5 px-2 text-caption font-mono tracking-wider"
          >
            <StatusIcon className="h-3 w-3" />
            <span>{statusConfig.label}</span>
          </Badge>
        </div>

        {/* Right: Dynamic Countdown Timer & CTA */}
        <div className="flex items-center gap-3 sm:gap-4 ml-auto">
          {/* Countdown Clock */}
          {showTimer && (
          <div
            className={cn(
              "flex items-center gap-1.5 font-mono text-meta sm:text-xs px-2.5 py-0.5",
              isUrgent
                ? "bg-state-warning/20 text-state-warning font-bold"
                : "bg-white/10 text-white/90"
            )}
          >
            <Clock
              className={cn(
                "h-3.5 w-3.5",
                isUrgent ? "text-state-warning animate-spin" : "text-white/60"
              )}
            />
            <span className="hidden sm:inline text-white/60 font-secondary">
              {statusConfig.timerLabel}:
            </span>
            <span>{formattedCountdown}</span>
          </div>
          )}

          {/* Escrow Status Link */}
          {orderId && (
            <Link
              href={`/escrow/${orderId}`}
              className="group flex items-center gap-1 rounded-full bg-accent-orange hover:bg-accent-orange/90 px-3 py-1 text-meta font-primary uppercase tracking-[0.06em] font-semibold text-white transition-colors duration-200 ease-out"
            >
              <span>View Trade</span>
              <ArrowRight className="h-3 w-3 transition-transform duration-200 ease-out group-hover:translate-x-0.5" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export default EscrowStatusBar;

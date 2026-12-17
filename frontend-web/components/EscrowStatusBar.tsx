"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, Clock, Lock, Search, Truck, Undo2, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * EscrowStatusBar: the order's state as a small black "island" that hangs
 * from the bottom of the header, like a phone's notch (R12).
 *
 * Closed, it shows the state and any countdown. Tap it to open the details:
 * the gadget, what happens next and when. A ring round the icon shows how
 * much of the buyer's 48-hour check is left. It sticks under the header as
 * you scroll. Escape or a tap outside closes it.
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
  /** Seconds left in the current window. Without this or a deadline, no timer shows. */
  initialSecondsRemaining?: number;
  /** When the current window ends (ISO time). Overrides initialSecondsRemaining. Null hides the timer. */
  deadline?: string | null;
  itemTitle?: string;
  /** A courier booked by Scrowpoint is collecting this order: the 48-hour check starts when it reports delivery. */
  courierBooked?: boolean;
}

const INSPECTION_SECONDS = 48 * 3600;
const URGENT_SECONDS = 2 * 3600;

type Look = {
  label: string;
  /** One plain sentence for the open island. */
  detail: string;
  timerLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Accent on the black island: icon, ring and dot. */
  accent: string;
};

const LOOK: Record<EscrowDisplayState, Look> = {
  PENDING_PAYMENT: {
    label: "Waiting for payment",
    detail: "The order is held for the buyer while they pay. Nothing has been charged yet.",
    timerLabel: "Pay within",
    icon: Clock,
    accent: "text-amber-300 dark:text-amber-800",
  },
  FUNDS_HELD: {
    label: "Paid · waiting to ship",
    detail: "Scrowpoint is holding the payment. The seller packs and ships the gadget next.",
    icon: Lock,
    accent: "text-sky-300 dark:text-sky-800",
  },
  IN_TRANSIT: {
    label: "On its way",
    detail: "The seller has sent it. The buyer's 48-hour check starts when they confirm it arrived.",
    icon: Truck,
    accent: "text-violet-300 dark:text-violet-800",
  },
  INSPECTION_PERIOD: {
    label: "48-hour check",
    detail: "The buyer is checking the gadget. If no problem is reported, the seller is paid when the time runs out.",
    timerLabel: "Seller is paid in",
    icon: Search,
    accent: "text-emerald-300 dark:text-emerald-800",
  },
  DISPUTED: {
    label: "Problem reported",
    detail: "The payment stays held while a mediator looks at what both sides send.",
    icon: AlertTriangle,
    accent: "text-red-300 dark:text-red-800",
  },
  COMPLETED: {
    label: "Completed · seller paid",
    detail: "The buyer has the gadget and the seller has been paid. This order is closed.",
    icon: CheckCircle2,
    accent: "text-emerald-300 dark:text-emerald-800",
  },
  REFUNDED: {
    label: "Refunded",
    detail: "The buyer's money was returned. This order is closed.",
    icon: Undo2,
    accent: "text-surface/70",
  },
  CANCELLED: {
    label: "Cancelled",
    detail: "The order was cancelled before payment. Nobody was charged.",
    icon: XCircle,
    accent: "text-surface/70",
  },
};

export function EscrowStatusBar({
  className,
  orderId,
  orderShortId,
  state = "PENDING_PAYMENT",
  initialSecondsRemaining,
  itemTitle,
  deadline,
  courierBooked,
}: EscrowStatusBarProps) {
  const pathname = usePathname();
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const deadlineMs = deadline ? Date.parse(deadline) : NaN;
  const hasDeadline = Number.isFinite(deadlineMs);
  const showTimer = deadline !== null && (deadline === undefined ? initialSecondsRemaining !== undefined : hasDeadline);
  const [now, setNow] = useState(() => Date.now());
  const [startedAt] = useState(() => Date.now());

  useEffect(() => {
    if (!showTimer) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [showTimer]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const seconds = hasDeadline
    ? Math.max(0, Math.round((deadlineMs - now) / 1000))
    : Math.max(0, (initialSecondsRemaining ?? 0) - Math.round((now - startedAt) / 1000));

  const base = LOOK[state] ?? LOOK.PENDING_PAYMENT;
  const look =
    state === "IN_TRANSIT" && courierBooked
      ? { ...base, detail: "The courier has it. The buyer's 48-hour check starts when the courier reports delivery, or when the buyer confirms it arrived, whichever comes first." }
      : base;
  const urgent = showTimer && state === "INSPECTION_PERIOD" && seconds > 0 && seconds < URGENT_SECONDS;
  const accent = urgent ? "text-amber-300 dark:text-amber-800" : look.accent;
  const label = urgent ? "Check ends soon" : look.label;
  const Icon = urgent ? AlertTriangle : look.icon;
  const ring = state === "INSPECTION_PERIOD" && showTimer ? Math.min(1, seconds / INSPECTION_SECONDS) : null;
  const orderHref = orderId ? `/escrow/${encodeURIComponent(orderId)}` : null;
  const onOrderPage = !!orderHref && pathname === orderHref;
  const endsAt = showTimer ? new Date(hasDeadline ? deadlineMs : startedAt + (initialSecondsRemaining ?? 0) * 1000) : null;

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label="Order status"
      className={cn("pointer-events-none sticky top-16 z-30 flex h-0 justify-center", className)}
    >
      <div className="pointer-events-auto relative -mt-px">
        {/* The concave shoulders that join the island to the header. */}
        <Shoulder side="left" />
        <Shoulder side="right" />

        <div
          className={cn(
            "min-w-[15rem] overflow-hidden rounded-b-[22px] bg-ink text-surface shadow-[0_10px_30px_-12px_rgba(17,17,19,0.55)] transition-[width,border-radius] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
            open ? "w-[min(26rem,calc(100vw-2.5rem))] rounded-b-[28px]" : "w-auto",
          )}
        >
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((v) => !v)}
            className="flex min-h-11 w-full items-center gap-2.5 py-1.5 pl-2 pr-4 text-left sm:min-h-[52px] sm:gap-3 sm:pl-2.5 sm:pr-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-surface"
          >
            <StatusIcon icon={Icon} accent={accent} ring={ring} pulse={urgent} />
            <span className="whitespace-nowrap font-primary text-sm font-semibold sm:text-base">{label}</span>
            {showTimer && seconds > 0 && (
              <span className={cn("whitespace-nowrap font-primary text-sm tabular-nums sm:text-base", urgent ? "text-amber-300 dark:text-amber-800" : "text-surface/70")}>
                <span className="sr-only">, </span>
                {short(seconds)}
                <span className="sr-only"> left</span>
              </span>
            )}
            <ChevronDown
              className={cn("ml-auto size-4 shrink-0 text-surface/60 transition-transform duration-300 motion-reduce:transition-none", open && "rotate-180")}
              aria-hidden="true"
            />
            <span className="sr-only">{open ? "Hide order details" : "Show order details"}</span>
          </button>

          <div
            id={panelId}
            hidden={!open}
            className="border-t border-surface/10 px-5 pb-5 pt-4"
          >
            {itemTitle && <p className="font-primary text-base font-semibold leading-snug">{itemTitle}</p>}
            {orderShortId && <p className="mt-0.5 text-sm tabular-nums text-surface/60">Order {orderShortId}</p>}
            <p className="mt-3 text-sm leading-relaxed text-surface/85">{look.detail}</p>

            {showTimer && endsAt && seconds > 0 && (
              <div className="mt-4 flex items-baseline justify-between gap-3 rounded-2xl bg-surface/[0.07] px-4 py-3">
                <span className="text-sm text-surface/70">{look.timerLabel ?? "Time left"}</span>
                <span className="text-right">
                  <span className={cn("block font-primary text-lg font-semibold tabular-nums", urgent && "text-amber-300 dark:text-amber-800")}>{long(seconds)}</span>
                  <span className="block text-xs text-surface/60">
                    {endsAt.toLocaleString("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                  </span>
                </span>
              </div>
            )}

            {orderHref && !onOrderPage && (
              <Link
                href={orderHref}
                className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:bg-surface/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface focus-visible:ring-offset-2 focus-visible:ring-offset-ink"
              >
                Open order
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** An inward curve so the island looks cut from the header, not stuck on it. */
function Shoulder({ side }: { side: "left" | "right" }) {
  return (
    <span
      aria-hidden="true"
      className={cn("absolute top-0 size-4", side === "left" ? "-left-4" : "-right-4")}
      style={{
        background: `radial-gradient(circle at ${side === "left" ? "0" : "100%"} 100%, transparent 15.5px, var(--color-ink) 16px)`,
      }}
    />
  );
}

/** The state's icon, with a ring for the time left in the 48-hour check. */
function StatusIcon({
  icon: Icon,
  accent,
  ring,
  pulse,
}: {
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  ring: number | null;
  pulse?: boolean;
}) {
  const r = 14;
  const c = 2 * Math.PI * r;
  return (
    <span className={cn("relative flex size-8 shrink-0 items-center justify-center sm:size-9", accent)}>
      <svg viewBox="0 0 32 32" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
        <circle cx="16" cy="16" r={r} fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.5" />
        {ring !== null && (
          <circle
            cx="16"
            cy="16"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - ring)}
            className="transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none"
          />
        )}
      </svg>
      <Icon className={cn("size-3.5 sm:size-4", pulse && "animate-pulse motion-reduce:animate-none")} aria-hidden="true" />
    </span>
  );
}

/** "47h 12m", "12m", "45s". */
function short(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

/** "47h 12m 05s". */
function long(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}h ${m.toString().padStart(2, "0")}m ${sec.toString().padStart(2, "0")}s`;
}

export default EscrowStatusBar;

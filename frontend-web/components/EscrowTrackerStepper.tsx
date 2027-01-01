"use client";

import React, { useMemo } from "react";
import { AlertTriangle, Check, Clock, CreditCard, Lock, Search, ShieldCheck, Truck, Undo2 } from "lucide-react";
import { StatusChip, type ChipTone } from "@/components/ui/status-chip";
import { cn } from "@/lib/utils";
import { lagosTimeAndDay } from "@/lib/lagosTime";

/**
 * EscrowTrackerStepper: where the order is, at a glance (R12).
 *
 * A headline that says what's happening now and who it's waiting on, then
 * five steps on a line that grows in once and carries a soft light towards
 * the current step. Each step takes the colour of its state (the same
 * colours as the status island and the dashboard chips). Across on a
 * laptop, down the page on a phone. Motion stops under reduced motion.
 */

export type EscrowState =
  | "created"
  | "pending_payment"
  | "funds_held"
  | "cancel_pending"
  | "in_transit"
  | "inspection_period"
  | "completed"
  | "disputed"
  | "refunded"
  | "released_manual"
  | "cancelled";

export interface EscrowStepDetail {
  id: string;
  title: string;
  shortLabel: string;
  description: string;
  timestamp?: string;
  isCompleted: boolean;
  isCurrent: boolean;
  isWarning?: boolean;
}

export interface EscrowTrackerStepperProps {
  currentState?: EscrowState;
  orderNumber?: string;
  trackingNumber?: string;
  courierName?: string;
  /** The courier Scrowpoint booked, which collects it from the seller. */
  bookedCourier?: string;
  className?: string;
  /** When each step happened (ISO times), for a real order. Without it the sandbox shows sample times. */
  times?: { shipped?: string; delivered?: string; completed?: string };
  /** What happened to the money once the order settled, from the payout or refund itself. */
  settledNote?: string;
  /** Leave out the headline when a Next step card above already says it. */
  hideHeadline?: boolean;
  /** The order's dispute, if any: it decides whether the list shows the return and who gets the money. */
  dispute?: TrackerDispute;
}

/** The parts of a dispute the progress list needs. */
export interface TrackerDispute {
  issueType?: string;
  returnStage?: string;
  returnShippedAt?: string;
  returnCheck?: { checkedAt?: string };
  returnMissedAt?: string;
  mediationOutcome?: string;
  rulingNoReturnReason?: string;
  rulingSettledAt?: string;
}

type Icon = React.ComponentType<{ className?: string }>;

/** Colours per tone: the node when current (a fixed fill, so its icon stays white), its soft halo and the chip. */
const TONE: Record<ChipTone, { node: string; halo: string; text: string }> = {
  amber: { node: "bg-amber-500 text-white", halo: "bg-amber-400/30", text: "text-amber-800 dark:text-amber-300" },
  blue: { node: "bg-blue-600 text-white", halo: "bg-blue-500/25", text: "text-blue-800 dark:text-blue-300" },
  violet: { node: "bg-violet-600 text-white", halo: "bg-violet-500/25", text: "text-violet-800 dark:text-violet-300" },
  cyan: { node: "bg-cyan-700 text-white", halo: "bg-cyan-600/25", text: "text-cyan-800 dark:text-cyan-300" },
  green: { node: "bg-emerald-600 text-white", halo: "bg-emerald-500/25", text: "text-emerald-800 dark:text-emerald-300" },
  red: { node: "bg-red-600 text-white", halo: "bg-red-500/25", text: "text-red-800 dark:text-red-300" },
  slate: { node: "bg-slate-600 text-white", halo: "bg-slate-500/20", text: "text-slate-700 dark:text-slate-300" },
};

/** The headline for each state: what's happening and who it's waiting on. */
const NOW: Record<EscrowState, { headline: string; waiting: string; tone: ChipTone; icon: Icon }> = {
  created: { headline: "Waiting for payment", waiting: "Waiting on the buyer", tone: "amber", icon: Clock },
  pending_payment: { headline: "Waiting for payment", waiting: "Waiting on the buyer", tone: "amber", icon: Clock },
  funds_held: { headline: "Paid. The seller ships it next", waiting: "Waiting on the seller", tone: "blue", icon: Lock },
  cancel_pending: { headline: "Cancelled: it wasn't sent in time", waiting: "Money held for 24 hours", tone: "amber", icon: Clock },
  in_transit: { headline: "On its way to the buyer", waiting: "Waiting on delivery", tone: "violet", icon: Truck },
  inspection_period: { headline: "The buyer is checking it", waiting: "48-hour check running", tone: "cyan", icon: Search },
  disputed: { headline: "A problem was reported", waiting: "With a mediator", tone: "red", icon: AlertTriangle },
  completed: { headline: "Done. The seller has been paid", waiting: "Order closed", tone: "green", icon: ShieldCheck },
  released_manual: { headline: "Done. The seller has been paid", waiting: "Order closed", tone: "green", icon: ShieldCheck },
  refunded: { headline: "The buyer was refunded", waiting: "Order closed", tone: "slate", icon: Undo2 },
  cancelled: { headline: "Cancelled before payment", waiting: "Order closed", tone: "slate", icon: Clock },
};

type Step = EscrowStepDetail & { icon: Icon; tone: ChipTone };

export function EscrowTrackerStepper({
  currentState = "funds_held",
  orderNumber = "SP-ORD-94218A",
  trackingNumber,
  courierName,
  bookedCourier,
  times,
  settledNote,
  hideHeadline = false,
  dispute,
  className,
}: EscrowTrackerStepperProps) {
  const steps = useMemo<Step[]>(() => {
    const disputed = currentState === "disputed";
    const refunded = currentState === "refunded";
    const finished = currentState === "completed" || currentState === "released_manual" || refunded;
    const rank: Record<EscrowState, number> = {
      created: 0,
      pending_payment: 0,
      funds_held: 1,
      cancel_pending: 1,
      in_transit: 2,
      inspection_period: 3,
      disputed: 3,
      completed: 4,
      released_manual: 4,
      refunded: 4,
      cancelled: 0,
    };
    const r = rank[currentState] ?? 1;
    // A real order shows only the times it has; the sandbox shows samples.
    const at = (sample: string, iso?: string) => {
      if (!times) return sample;
      if (!iso) return undefined;
      return lagosTimeAndDay(iso) || undefined;
    };
    const done = (i: number) => r > i || (finished && i === 4);
    const now = (i: number) => !finished && r === i && currentState !== "cancelled";

    // A reported problem changes the story: no 48-hour check, maybe a return, and the money goes by the ruling.
    const d = disputed || finished ? dispute : undefined;
    const outcome = d?.mediationOutcome;
    const stage = d?.returnStage;
    const returnMissed = Boolean(d?.returnMissedAt);
    const returnShown =
      Boolean(d) &&
      d?.issueType !== "not_received" &&
      (Boolean(stage) || returnMissed || (outcome === "refund_buyer" && !d?.rulingNoReturnReason && !d?.rulingSettledAt));
    const returnLive = returnShown && !returnMissed;
    const toSeller = currentState === "completed" || currentState === "released_manual" || outcome === "release_to_seller" || returnMissed;
    const refundWay =
      !toSeller &&
      (refunded || outcome === "refund_buyer" || (returnLive && stage !== "rejected"));
    const shared = outcome === "split" ? "split" : outcome === "partial_refund" ? "partial" : undefined;
    const problem = Boolean(d);

    let payoutTitle = "Seller paid";
    let payoutShort = "Paid out";
    if (shared === "split") {
      payoutTitle = "Money shared";
      payoutShort = "Shared";
    } else if (shared === "partial") {
      payoutTitle = "Part refunded";
      payoutShort = "Part back";
    } else if (refundWay) {
      payoutTitle = "Refunded";
      payoutShort = "Refunded";
    } else if (disputed && !toSeller) {
      payoutTitle = "Payout or refund";
      payoutShort = "Settled";
    } else if (!problem && refunded) {
      payoutTitle = "Refunded";
      payoutShort = "Refunded";
    }
    const payoutRefund = payoutTitle === "Refunded" || payoutTitle === "Part refunded";

    const payoutDescription =
      settledNote ??
      (shared === "split"
        ? finished
          ? "The money was shared between the buyer and the seller, as decided."
          : "The money will be shared between the buyer and the seller, as decided."
        : shared === "partial"
          ? finished
            ? "Part of the price went back to the buyer, who kept the gadget."
            : "Part of the price goes back to the buyer, who keeps the gadget."
          : refundWay
            ? finished
              ? "The buyer's payment is returned to them."
              : returnLive && stage !== "accepted"
                ? "The buyer is refunded once the seller has the gadget back and checks it."
                : "The buyer's payment is returned to them."
            : toSeller
              ? finished
                ? "The order is complete. The seller's payout goes to their bank account."
                : "The seller is paid, as decided."
              : disputed
                ? "Paid out or refunded once the problem is settled."
                : currentState === "cancel_pending"
                  ? "The buyer is refunded, unless the seller shows in time that it was sent."
                  : currentState === "cancelled"
                    ? "Nothing was paid, so there is nothing to pay out."
                    : "The seller is paid once the buyer accepts it or the 48 hours end.");

    const base: Step[] = [
      {
        id: "step_payment",
        title: "Paid",
        shortLabel: "Paid",
        description: r > 0 ? "The buyer paid through Paystack." : "The buyer pays through Paystack.",
        timestamp: r > 0 ? at("10:14 am · 15 Oct") : undefined,
        isCompleted: done(0),
        isCurrent: now(0),
        icon: CreditCard,
        tone: "amber",
      },
      {
        id: "step_funds_held",
        title: "Money held",
        shortLabel: "Held",
        description: done(1)
          ? "Scrowpoint held the payment until the trade ended."
          : currentState === "cancel_pending"
            ? "It wasn't sent in time, so the order is cancelled. We hold the payment for 24 hours in case the seller shows it was sent."
            : "Scrowpoint holds the payment. The seller has been told to send the gadget.",
        timestamp: r >= 1 ? at("10:15 am · 15 Oct") : undefined,
        isCompleted: done(1),
        isCurrent: now(1),
        icon: Lock,
        tone: "blue",
      },
      {
        id: "step_in_transit",
        title: "Sent",
        shortLabel: "Sent",
        description:
          r >= 2
            ? trackingNumber
              ? `${courierName || "Courier"} tracking: ${trackingNumber}`
              : "The seller has sent it."
            : bookedCourier
            ? `${bookedCourier} collects it from the seller.`
            : "The seller sends it and adds the delivery details.",
        timestamp: r >= 2 ? at("2:30 pm · 15 Oct", times?.shipped) : undefined,
        isCompleted: done(2),
        isCurrent: now(2),
        icon: Truck,
        tone: "violet",
      },
      {
        id: "step_inspection",
        title: disputed || problem ? "Problem reported" : "48-hour check",
        shortLabel: disputed || problem ? "Disputed" : "Check",
        description:
          disputed || problem
            ? returnShown
              ? "The buyer reported a problem. The gadget goes back to the seller before the refund."
              : finished
                ? "The buyer reported a problem and it has been settled."
                : "The payment stays held while a mediator looks at what both sides send."
            : done(3)
              ? "The buyer's check ended with no problem reported."
              : "The buyer checks the battery, cameras, screen and network before the seller is paid.",
        timestamp: r >= 3 && !(disputed || problem) ? at("9:00 am · 16 Oct", times?.delivered) : undefined,
        isCompleted: problem && returnShown ? true : done(3),
        isCurrent: problem && returnShown ? false : now(3),
        isWarning: disputed || problem,
        icon: disputed || problem ? AlertTriangle : Search,
        tone: disputed || problem ? "red" : "cyan",
      },
      {
        id: "step_payout",
        title: payoutTitle,
        shortLabel: payoutShort,
        description: payoutDescription,
        timestamp: finished ? at("1:22 pm · 16 Oct", times?.completed) : undefined,
        isCompleted: done(4),
        isCurrent: false,
        icon: payoutRefund ? Undo2 : ShieldCheck,
        tone: payoutRefund ? "slate" : "green",
      },
    ];

    if (!returnShown) return base;

    // The return: the buyer sends it back, then the seller checks it.
    const sentDone = finished || stage === "shipped" || stage === "accepted" || stage === "rejected";
    const checkDone = finished ? !returnMissed : stage === "accepted" || stage === "rejected";
    const sentNow = disputed && !returnMissed && !sentDone;
    const checkNow = disputed && stage === "shipped";
    const returnSteps: Step[] = [
      {
        id: "step_return_sent",
        title: "Item sent back",
        shortLabel: "Sent back",
        description: returnMissed
          ? "It wasn't sent back in time, so the money went to the seller."
          : sentDone
            ? d?.returnShippedAt || stage === "shipped"
              ? "The buyer has sent the gadget back to the seller."
              : "The gadget went back to the seller."
            : "The buyer sends the gadget back to the seller, with proof it was sent.",
        timestamp: sentDone ? at("9:00 am · 18 Oct", d?.returnShippedAt) : undefined,
        isCompleted: sentDone && !returnMissed,
        isCurrent: sentNow,
        isWarning: returnMissed,
        icon: Truck,
        tone: "violet",
      },
      {
        id: "step_return_check",
        title: "Checked by the seller",
        shortLabel: "Checked",
        description: checkDone
          ? "The seller checked the gadget they got back."
          : "The seller checks it is the same gadget, in the same state, before the refund.",
        timestamp: checkDone ? at("9:00 am · 20 Oct", d?.returnCheck?.checkedAt) : undefined,
        isCompleted: checkDone,
        isCurrent: checkNow,
        icon: Search,
        tone: "cyan",
      },
    ];
    return [...base.slice(0, 4), ...returnSteps, base[4]];
  }, [currentState, courierName, bookedCourier, trackingNumber, times, settledNote, dispute]);

  const now = NOW[currentState] ?? NOW.funds_held;
  const currentIndex = steps.findIndex((s) => s.isCurrent);
  const reached = currentIndex >= 0 ? currentIndex : steps.filter((s) => s.isCompleted).length - 1;
  const progress = Math.max(0, reached) / (steps.length - 1);
  const current = currentIndex >= 0 ? steps[currentIndex] : undefined;
  const next = currentIndex >= 0 ? steps[currentIndex + 1] : undefined;
  const fill = TONE[now.tone];
  // Half a column, as a percentage: where the first node's centre sits.
  const edge = 50 / steps.length;

  return (
    <section
      aria-label="Order progress"
      className={cn("relative w-full overflow-hidden rounded-card border border-ink-faint bg-surface", className)}
    >
      {/* A faint wash of the state's colour behind the headline. */}
      <div aria-hidden="true" className={cn("pointer-events-none absolute -top-24 left-1/2 h-48 w-[70%] -translate-x-1/2 rounded-full blur-3xl", fill.halo)} />

      {hideHeadline ? (
        <div className="relative flex items-center justify-between gap-3 px-5 pt-5 sm:px-7 sm:pt-6">
          <h2 className="text-sm font-medium text-ink-medium">Progress</h2>
          <p className="text-sm text-ink-medium tabular-nums">Order {orderNumber}</p>
        </div>
      ) : (
      <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-7">
        <div className="min-w-0">
          <p className="text-sm text-ink-medium tabular-nums">Order {orderNumber}</p>
          <h2 className="mt-1 font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] sm:text-[28px]">{now.headline}</h2>
          {current && <p className="mt-2 max-w-xl text-base leading-relaxed text-ink-medium">{current.description}</p>}
        </div>
        <StatusChip tone={now.tone} icon={now.icon} className="self-start">
          {now.waiting}
        </StatusChip>
      </div>
      )}

      {/* Across, on a laptop */}
      <div className="relative hidden px-7 pb-8 pt-4 md:block">
        <div className="relative">
          {/* The line runs between the first and last node centres. */}
          <div aria-hidden="true" className="absolute top-6 h-1 rounded-full bg-ink/10" style={{ left: `${edge}%`, right: `${edge}%` }} />
          <div
            aria-hidden="true"
            className="absolute top-6 h-1 overflow-hidden rounded-full"
            style={{ left: `${edge}%`, width: `${progress * (100 - 2 * edge)}%` }}
          >
            <div className="animate-track-grow h-full w-full origin-left rounded-full bg-ink" style={{ ["--grow-x" as string]: 0 }} />
            {current && (
              <div className="animate-track-travel absolute inset-0 rounded-full" />
            )}
          </div>

          <ol className="relative grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
            {steps.map((step) => (
              <li key={step.id} aria-current={step.isCurrent ? "step" : undefined} className="flex flex-col items-center px-2 text-center">
                <Node step={step} />
                <p className={cn("mt-3 font-primary text-base font-semibold leading-tight", !step.isCompleted && !step.isCurrent && "text-ink-medium")}>
                  {step.title}
                </p>
                <p className={cn("mt-1 text-sm tabular-nums", step.isCurrent ? cn("font-medium", TONE[step.tone].text) : "text-ink-medium")}>
                  {step.isCurrent ? "Now" : step.timestamp ?? (step.isCompleted ? "Done" : "Next")}
                </p>
                <span className="sr-only">{step.isCompleted ? ", done" : step.isCurrent ? ", happening now" : ", not yet"}</span>
              </li>
            ))}
          </ol>
        </div>

        {next && (
          <p className="mt-7 flex items-center justify-center gap-2 text-sm text-ink-medium">
            <span className="rounded-full bg-paper px-2.5 py-0.5 font-semibold text-ink">Next</span>
            {next.description}
          </p>
        )}
      </div>

      {/* Down the page, on a phone */}
      <ol className="relative px-5 pb-6 pt-2 md:hidden">
        {steps.map((step, i) => {
          const last = i === steps.length - 1;
          const lineDone = step.isCompleted && !last;
          return (
            <li key={step.id} aria-current={step.isCurrent ? "step" : undefined} className="relative flex gap-4 pb-6 last:pb-0">
              {!last && (
                <span aria-hidden="true" className="absolute bottom-0 left-[19px] top-11 w-1 overflow-hidden rounded-full bg-ink/10">
                  {lineDone && <span className="animate-track-grow block h-full w-full origin-top rounded-full bg-ink" style={{ ["--grow-y" as string]: 0, ["--grow-x" as string]: 1 }} />}
                </span>
              )}
              <Node step={step} small />
              <div className={cn("min-w-0 flex-1 pt-1.5", step.isCurrent && "rounded-2xl")}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className={cn("font-primary text-base font-semibold", !step.isCompleted && !step.isCurrent && "text-ink-medium")}>{step.title}</p>
                  <p className={cn("shrink-0 text-sm tabular-nums", step.isCurrent ? cn("font-medium", TONE[step.tone].text) : "text-ink-medium")}>
                    {step.isCurrent ? "Now" : step.timestamp ?? (step.isCompleted ? "Done" : "")}
                  </p>
                </div>
                {(step.isCurrent || step.isCompleted) && step !== current && (
                  <p className="mt-0.5 text-sm leading-relaxed text-ink-medium">{step.description}</p>
                )}
                {!step.isCurrent && !step.isCompleted && <p className="mt-0.5 text-sm leading-relaxed text-ink-medium">{step.description}</p>}
                <span className="sr-only">{step.isCompleted ? ", done" : step.isCurrent ? ", happening now" : ", not yet"}</span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** One step's circle: ink with a tick when done, its colour with a halo when current, dashed when still to come. */
function Node({ step, small }: { step: Step; small?: boolean }) {
  const t = TONE[step.tone];
  const Icon = step.icon;
  return (
    <span className={cn("relative z-10 flex shrink-0 items-center justify-center", small ? "size-10" : "size-12")}>
      {step.isCurrent && (
        <>
          <span aria-hidden="true" className={cn("absolute inset-0 animate-ping rounded-full motion-reduce:animate-none", t.halo)} />
          <span aria-hidden="true" className={cn("absolute -inset-1.5 rounded-full", t.halo)} />
        </>
      )}
      <span
        className={cn(
          "relative flex size-full items-center justify-center rounded-full transition-colors duration-300",
          step.isCompleted
            ? "bg-ink text-surface"
            : step.isCurrent
              ? cn(t.node, "shadow-[0_6px_16px_-6px_rgba(17,17,19,0.45)]")
              : "border-2 border-dashed border-ink/30 bg-surface text-ink/45",
        )}
      >
        {step.isCompleted ? (
          <Check className={small ? "size-4" : "size-5"} strokeWidth={3} aria-hidden="true" />
        ) : (
          <Icon className={small ? "size-4" : "size-5"} aria-hidden="true" />
        )}
      </span>
    </span>
  );
}

export default EscrowTrackerStepper;

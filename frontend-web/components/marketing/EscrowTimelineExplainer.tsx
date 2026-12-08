"use client";

import React from "react";
import { CheckCircle2, Clock, Lock, Scale, ShieldCheck, Truck } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * EscrowTimelineExplainer Component (Phase 1 §3 - Trust & Safety Hub)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Visual interactive 5-stage timeline explaining lifecycle from fund lock to payout or dispute.
 * - Token Compliance: 8px container radius, 4px badges, Roboto headings, Geist Mono steps.
 */

export interface TimelineStep {
  step: string;
  title: string;
  subtitle: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  statusBadge: string;
  badgeVariant?: "trust" | "warning" | "default";
}

export const TIMELINE_STEPS: TimelineStep[] = [
  {
    step: "01",
    title: "Buyer Pays into Escrow",
    subtitle: "Through Paystack",
    description:
      "The buyer pays the price, the escrow fee and any delivery fee through Paystack. Scrowpoint holds it for the order, and the seller is told it's held.",
    icon: Lock,
    statusBadge: "Payment held",
    badgeVariant: "trust",
  },
  {
    step: "02",
    title: "Seller Sends It",
    subtitle: "Courier, park or in person",
    description:
      "The seller sends it by courier with a tracking number, through a motor park driver, or hands it over, and records the details in the escrow room.",
    icon: Truck,
    statusBadge: "Details recorded",
    badgeVariant: "default",
  },
  {
    step: "03",
    title: "48 Hours to Check",
    subtitle: "Starts when it arrives",
    description:
      "The buyer taps \"I've received it\" and has 48 hours to check the screen, cameras, battery health, network and that it isn't locked to someone else.",
    icon: Clock,
    statusBadge: "48h to check",
    badgeVariant: "warning",
  },
  {
    step: "04",
    title: "Release or Report a Problem",
    subtitle: "The buyer decides",
    description:
      "If it's as described, the buyer releases the payment. If not, they tap \"Report a problem\": the payment stays held and a mediator decides.",
    icon: Scale,
    statusBadge: "Payment stays held",
    badgeVariant: "trust",
  },
  {
    step: "05",
    title: "Seller Paid or Buyer Refunded",
    subtitle: "Through Paystack",
    description:
      "The seller's payout goes to their bank through Paystack. If the mediator refunds the buyer, it goes back to the card or account they paid with.",
    icon: CheckCircle2,
    statusBadge: "Paid or refunded",
    badgeVariant: "trust",
  },
];

export interface EscrowTimelineExplainerProps {
  className?: string;
}

export function EscrowTimelineExplainer({ className }: EscrowTimelineExplainerProps) {
  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface p-6 sm:p-8 space-y-6 rounded-card",
        className
      )}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-ink-faint">
        <div>
          <span className="label">
            Step by step
          </span>
          <h3 className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink mt-1">
            The Scrowpoint Escrow Cycle
          </h3>
          <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
            How the payment and the gadget move through a trade.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 bg-trust/15 border border-trust/30 px-3 py-1.5 rounded-full text-xs font-mono font-bold text-trust-strong">
          <ShieldCheck className="h-4 w-4 text-trust" />
          <span>Payment held until checked</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-4 relative">
        {TIMELINE_STEPS.map((s, idx) => {
          const Icon = s.icon;

          return (
            <div
              key={s.step}
              className="border border-ink-faint bg-paper p-4 flex flex-col justify-between space-y-3 relative group hover:border-ink/40 hover:bg-surface transition-all duration-200 ease-out rounded-card"
            >
              <div>
                {/* Step & Badge */}
                <div className="flex items-center justify-between mb-3">
                  <span className="flex h-7 w-7 items-center justify-center bg-ink text-white font-mono text-xs font-bold">
                    {s.step}
                  </span>
                  <span
                    className={cn(
                      "font-mono text-micro uppercase font-bold px-1.5 py-0.5",
                      s.badgeVariant === "trust"
                        ? "bg-trust/15 text-trust-strong border border-trust/30"
                        : s.badgeVariant === "warning"
                        ? "bg-state-warning/20 text-state-warning-strong border border-state-warning/40"
                        : "bg-surface text-ink/70 border border-ink-faint rounded-card"
                    )}
                  >
                    {s.statusBadge}
                  </span>
                </div>

                <div className="flex items-center gap-2 mb-2">
                  <Icon className="h-4 w-4 text-ink" />
                  <h4 className="font-primary text-xs font-bold tracking-[-0.02em] text-ink leading-snug">
                    {s.title}
                  </h4>
                </div>

                <div className="label text-micro! mb-2">
                  {s.subtitle}
                </div>

                <p className="font-secondary text-meta text-ink/70 leading-relaxed">
                  {s.description}
                </p>
              </div>

              <div className="pt-2 border-t border-ink-faint flex items-center justify-between text-caption font-mono text-ink/60">
                <span>State</span>
                <span className="font-bold text-ink">Stage {idx + 1}/5</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default EscrowTimelineExplainer;

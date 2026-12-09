"use client";

import React from "react";
import { Clock, Lock, Scale, ShieldCheck, UserCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * TrustPillarsGrid Component (Phase 1 §3 - Trust & Safety Hub)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Displays 4 core Trust & Safety pillars:
 *   1. 48-Hour Hardware Inspection SLA
 *   2. Segregated Paystack Escrow Vault
 *   3. SmileID Biometric Government ID Verification
 *   4. Independent Human Dispute Arbitration
 * - Token Compliance: 8px card radius, 4px badges, Roboto headings, Geist Mono metrics.
 */

export interface TrustPillar {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  metric: string;
  metricLabel: string;
  badge: string;
  description: string;
  points: string[];
}

export const TRUST_PILLARS: TrustPillar[] = [
  {
    id: "pillar-inspection",
    icon: Clock,
    title: "48 Hours to Check",
    metric: "48h",
    metricLabel: "To check the gadget",
    badge: "Buyer protection",
    description:
      "Once the gadget arrives, the buyer has 48 hours to check it before the payment is released: screen, cameras, battery health, network, and that it isn't locked to someone else.",
    points: [
      "A checklist for what to test",
      "Reporting a problem stops the timer",
      "Released when the buyer confirms, or when the 48 hours end",
    ],
  },
  {
    id: "pillar-vault",
    icon: Lock,
    title: "Payment Held for the Order",
    metric: "1st",
    metricLabel: "Buyer pays first",
    badge: "Through Paystack",
    description:
      "The buyer pays through Paystack before the seller sends anything, and Scrowpoint holds the payment for that order. Neither side can take it while the trade is in progress.",
    points: [
      "Sellers see the payment is held before sending",
      "Paid to the seller's bank through Paystack on release",
      "Refunds go back to the card or account that paid",
    ],
  },
  {
    id: "pillar-kyc",
    icon: UserCheck,
    title: "Sellers Verify Their Identity",
    metric: "ID",
    metricLabel: "Checked before listing",
    badge: "Through Smile ID",
    description:
      "Every seller checks a government ID, such as their NIN, and takes a live selfie that Smile ID compares with the ID photo, before they can list a gadget.",
    points: [
      "One verified account per ID",
      "Payouts only to a bank account in the verified name",
      "Each listing records the device's IMEI or serial number",
    ],
  },
  {
    id: "pillar-dispute",
    icon: Scale,
    title: "Disputes Decided by a Mediator",
    metric: "24h",
    metricLabel: "Each side to add evidence",
    badge: "Payment stays held",
    description:
      "If the buyer reports a problem, the payment stays held. Both sides add photos and video, and a Scrowpoint mediator decides: refund the buyer, release to the seller, or a partial refund.",
    points: [
      "Photos and video as evidence",
      "24 hours for each side to add theirs",
      "72 hours to send it back if a return is agreed",
    ],
  },
];

export interface TrustPillarsGridProps {
  className?: string;
}

export function TrustPillarsGrid({ className }: TrustPillarsGridProps) {
  return (
    <div className={cn("grid grid-cols-1 md:grid-cols-2 gap-6", className)}>
      {TRUST_PILLARS.map((pillar, index) => {
        const Icon = pillar.icon;

        return (
          <div
            key={pillar.id}
            className="v7-card flex flex-col justify-between hover:border-ink/40 transition-all duration-200 ease-out"
          >
            <div>
              {/* Header Strip */}
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center bg-ink text-white">
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="label">
                    [0{index + 1}] {pillar.badge}
                  </span>
                </div>
                <span className="font-mono text-caption font-bold uppercase tracking-wider bg-trust/15 text-trust-strong border border-trust/30 px-2.5 py-0.5 rounded-full">
                  {pillar.badge}
                </span>
              </div>

              {/* Title & Metric */}
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink">
                  {pillar.title}
                </h3>
                <div className="text-right">
                  <span className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink">
                    {pillar.metric}
                  </span>
                  <span className="block label text-micro!">
                    {pillar.metricLabel}
                  </span>
                </div>
              </div>

              <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed mb-4">
                {pillar.description}
              </p>

              {/* Bullet Features */}
              <ul className="space-y-2 border-t border-ink-faint pt-3">
                {pillar.points.map((pt, idx) => (
                  <li
                    key={idx}
                    className="flex items-center gap-2 text-xs font-secondary text-ink"
                  >
                    <ShieldCheck className="h-4 w-4 text-trust shrink-0" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default TrustPillarsGrid;

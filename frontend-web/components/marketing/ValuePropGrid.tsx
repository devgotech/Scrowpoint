"use client";

import React from "react";
import {
  Clock,
  Database,
  Lock,
  Scale,
  Truck,
  UserCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * ValuePropGrid Component for Scrowpoint Landing Page — Design Variation 7.
 */

export interface ValuePropItem {
  id: string;
  index: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle: string;
  description: string;
  highlightText: string;
  badgeColor?: "trust" | "warning" | "default";
}

export const VALUE_PROPS: ValuePropItem[] = [
  {
    id: "escrow-vault",
    index: "01",
    icon: Lock,
    title: "Payment Held for the Order",
    subtitle: "Paid through Paystack",
    description:
      "The buyer pays before the seller sends anything, and Scrowpoint holds the payment for that order. The seller can see it's held, and it isn't paid out until the trade ends.",
    highlightText: "No fake payment alerts",
    badgeColor: "trust",
  },
  {
    id: "inspection-period",
    index: "02",
    icon: Clock,
    title: "48-Hour Inspection Window",
    subtitle: "Checked by the buyer",
    description:
      "Once it arrives, the buyer has 48 hours to check the screen, battery health, network and condition. The payment is released when they confirm, or when the 48 hours end without a problem reported.",
    highlightText: "Report problems within 48h",
    badgeColor: "trust",
  },
  {
    id: "smileid-kyc",
    index: "03",
    icon: UserCheck,
    title: "Sellers Verify Their Identity",
    subtitle: "Through Smile ID",
    description:
      "Before listing, sellers check a government ID (such as their NIN) and take a live selfie that Smile ID compares with the ID photo. Payouts only go to a bank account in the verified name.",
    highlightText: "No Anonymous Sellers",
    badgeColor: "trust",
  },
  {
    id: "tracked-shipping",
    index: "04",
    icon: Truck,
    title: "Delivery Details on Record",
    subtitle: "Courier, park or in person",
    description:
      "The seller records how it was sent: a courier and tracking number, or the parks and the driver's name and number for park delivery. The buyer sees them in the escrow room.",
    highlightText: "Seller picks a reliable courier",
    badgeColor: "default",
  },
  {
    id: "immutable-ledger",
    index: "05",
    icon: Database,
    title: "Every Step in One Place",
    subtitle: "The escrow room",
    description:
      "Each trade has an escrow room with its status, delivery details and a chat between buyer and seller. You get an email when the payment is held, when the gadget is sent and when the payment is released.",
    highlightText: "Emails at each step",
    badgeColor: "default",
  },
  {
    id: "dispute-mediation",
    index: "06",
    icon: Scale,
    title: "Disputes Decided by People",
    subtitle: "Scrowpoint mediators",
    description:
      "If the buyer reports a problem, the payment stays held. Both sides add photos and video, and a Scrowpoint mediator decides: refund, release, or a split if both agree.",
    highlightText: "Payment held while it's decided",
    badgeColor: "warning",
  },
];

export interface ValuePropGridProps {
  className?: string;
}

export function ValuePropGrid({ className }: ValuePropGridProps) {
  return (
    <section
      aria-label="Value Propositions"
      className={cn("py-20 sm:py-24 bg-paper", className)}
    >
      <div className="mx-auto max-w-[1600px] px-4 sm:px-8">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-14 gap-6">
          <div>
            <span className="label block mb-3">How it protects you</span>
            <h2 className="font-primary text-3xl sm:text-5xl font-bold tracking-[-0.04em] text-ink leading-none">
              BUILT SO NEITHER SIDE GETS SCAMMED.
            </h2>
          </div>
          <p className="font-secondary text-sm sm:text-base text-ink/70 max-w-md leading-relaxed">
            On ordinary classifieds one side has to trust the other first. On Scrowpoint the payment is held, so neither has to.
          </p>
        </div>

        {/* 6-Card Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {VALUE_PROPS.map((prop) => {
            const Icon = prop.icon;

            return (
              <div
                key={prop.id}
                className="v7-card group flex flex-col justify-between transition-colors duration-200 hover:border-ink/40"
              >
                <div>
                  <div className="flex items-center justify-between mb-5">
                    <span className="label">[{prop.index}] {prop.subtitle}</span>
                    <div className="flex h-10 w-10 items-center justify-center border border-ink/15 bg-paper text-ink group-hover:bg-ink group-hover:text-white transition-colors duration-200 rounded-ui">
                      <Icon className="h-4 w-4" />
                    </div>
                  </div>

                  <h3 className="font-primary text-2xl font-bold tracking-[-0.04em] text-ink">
                    {prop.title}
                  </h3>

                  <p className="mt-3 font-secondary text-sm text-ink/70 leading-relaxed">
                    {prop.description}
                  </p>
                </div>

                <div className="mt-8 pt-4 border-t border-ink-faint flex items-center justify-between">
                  <span className="label">{prop.highlightText}</span>
                  <span className="font-mono text-xs font-bold text-ink">
                    ENFORCED
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default ValuePropGrid;

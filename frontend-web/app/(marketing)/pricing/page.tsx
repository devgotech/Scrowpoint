"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, HelpCircle, Lock } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { EscrowFeeCalculator } from "@/components/marketing/EscrowFeeCalculator";
import {
  PricingTierCards,
  PRICING_TIERS,
} from "@/components/marketing/PricingTierCards";

/**
 * Screen 2: Fee Calculator & Pricing Tiers (Phase 1 §2)
 * Route: app/(marketing)/pricing/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 * - Sharp 0px architectural cards (border-ink-faint) paired with 999px pill primary CTAs
 */

export interface PricingPageProps {
  onBackToHome?: () => void;
  onExploreMarketplace?: () => void;
  onInitiateEscrow?: (amount: number) => void;
}

export default function PricingPage({
  onBackToHome,
  onInitiateEscrow,
}: PricingPageProps) {
  const [activeAmount, setActiveAmount] = useState<number>(450000);

  const handleSelectTier = (tier: (typeof PRICING_TIERS)[0]) => {
    if (tier.id === "tier-1") setActiveAmount(75000);
    else if (tier.id === "tier-2") setActiveAmount(450000);
    else setActiveAmount(850000);
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      {/* 1. Global Navbar */}
      <Navbar />

      <main className="flex-1 w-full">
        {/* Header Breadcrumb & Title */}
        <div className="bg-surface border-b border-ink-faint py-10 sm:py-14">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-4">
              <Link
                href="/"
                onClick={onBackToHome}
                className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Home</span>
              </Link>
              <span aria-hidden="true" className="text-ink/25">
                /
              </span>
              <span className="font-bold text-ink">
                Pricing &amp; Calculator
              </span>
            </div>

            <div className="max-w-3xl space-y-3">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.15em] text-trust-strong font-bold">
                <Lock className="h-3.5 w-3.5 text-trust" />
                <span>Sellers pay nothing • Buyers pay one escrow fee</span>
              </div>
              <h1 className="font-primary text-3xl sm:text-5xl font-bold tracking-[-0.04em] text-ink uppercase leading-[0.95]">
                TRANSPARENT ESCROW FEE STRUCTURE
                <span className="text-accent-orange">.</span>
              </h1>
              <p className="font-secondary text-sm sm:text-base text-ink/70 leading-relaxed max-w-2xl">
                The buyer pays an escrow fee on the item price: 5% up to
                ₦150,000, 2.5% up to ₦750,000 and 1.5% above, plus Paystack&apos;s
                payment fee. Sellers get their full asking price. The payment is
                held until the buyer has had 48 hours to check the gadget.
              </p>
            </div>
          </div>
        </div>

        {/* Section 1: Dynamic Interactive Calculator */}
        <section aria-label="Fee Calculator" className="py-12 sm:py-16">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-6">
            <div>
              <span className="label block mb-1">
                [01] Fee calculator
              </span>
              <h2 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-ink uppercase">
                Work Out the Fee
                <span className="text-accent-orange">.</span>
              </h2>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                Enter a gadget price to see what the buyer pays and what the
                seller gets.
              </p>
            </div>

            <EscrowFeeCalculator
              initialAmount={activeAmount}
              onProceedToTrade={
                onInitiateEscrow ? (details) => onInitiateEscrow(details.amount) : undefined
              }
            />
          </div>
        </section>

        {/* Section 2: Pricing Tier Cards */}
        <section
          aria-label="Pricing Tiers"
          className="border-t border-ink-faint bg-surface py-14 sm:py-20"
        >
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-10">
            <div className="text-center max-w-2xl mx-auto space-y-2">
              <span className="label block">[02] Fee tiers</span>
              <h2 className="font-primary text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-ink uppercase">
                Every Gadget Category Covered
                <span className="text-accent-orange">.</span>
              </h2>
              <p className="font-secondary text-xs sm:text-sm text-ink/70">
                Select any tier below to simulate representative values in the
                calculator above.
              </p>
            </div>

            <PricingTierCards onSelectTier={handleSelectTier} />
          </div>
        </section>

        {/* Section 3: FAQ & Settlement Terms */}
        <section className="border-t border-ink-faint bg-paper py-14 sm:py-20">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-8">
            <div className="max-w-2xl mx-auto text-center mb-10 space-y-2">
              <span className="label block">[03] Questions</span>
              <h3 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-ink uppercase">
                Frequently Asked Escrow Questions
                <span className="text-accent-orange">.</span>
              </h3>
              <p className="font-secondary text-xs sm:text-sm text-ink/70">
                How payments, payouts and disputes work on Scrowpoint.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 border border-ink-faint bg-surface divide-y md:divide-x divide-ink-faint max-w-5xl mx-auto rounded-card">
              {[
                {
                  q: "When does the seller get paid?",
                  a: "When the buyer releases the payment, or their 48 hours to check the gadget end without a problem reported. The payout then goes to the seller's bank account through Paystack automatically.",
                },
                {
                  q: "What happens if the gadget is defective?",
                  a: "The buyer taps 'Report a problem' before their 48 hours end. The payment stays held, both sides add photos and video, and a Scrowpoint mediator decides: refund, release, or a partial refund. The seller can also offer part of the money back to settle it sooner.",
                },
                {
                  q: "Can the buyer just change their mind?",
                  a: "No. Returns are for a gadget that isn't as described. If the buyer is unhappy for another reason, they can report a problem, and a mediator decides on the evidence.",
                },
                {
                  q: "Who pays for return shipping if disputed?",
                  a: "Whoever was at fault: the seller if the gadget wasn't as described, the buyer if their claim fails.",
                },
              ].map((faq, i) => (
                <div key={i} className="p-6 space-y-2.5">
                  <div className="font-primary text-sm font-bold tracking-[-0.02em] text-ink flex items-start gap-2.5">
                    <HelpCircle className="h-4 w-4 text-accent-orange shrink-0 mt-0.5" />
                    <span>{faq.q}</span>
                  </div>
                  <p className="font-secondary text-xs text-ink/70 leading-relaxed pl-6">
                    {faq.a}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <Footer />
    </div>
  );
}

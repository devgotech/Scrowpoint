"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Search, ShieldCheck, Truck, Zap } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { HeroSection } from "@/components/marketing/HeroSection";
import { ValuePropGrid } from "@/components/marketing/ValuePropGrid";
import { Footer } from "@/components/Footer";

/**
 * Screen 1: Landing Page & Marketing — Design Variation 7
 * Route: app/(marketing)/page.tsx
 */

export interface LandingPageProps {
  onNavigateToPricing?: () => void;
  onNavigateToMarketplace?: () => void;
  onNavigateToEscrow?: (orderId?: string) => void;
}

export default function LandingPage({
  onNavigateToPricing,
  onNavigateToMarketplace,
}: LandingPageProps) {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-paper">
      {/* 1. Variation 7 Public Top Navigation */}
      <Navbar />

      {/* Main Content Container */}
      <main className="flex-1 w-full">
        {/* 2. Variation 7 Hero Section & 3 Core Cards */}
        <HeroSection onExploreClick={onNavigateToMarketplace} />

        {/* 3. 3-Step Escrow Execution Protocol */}
        <section
          aria-label="How Escrow Works"
          className="border-b border-ink-faint bg-paper py-20 sm:py-24"
        >
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between mb-14 gap-6">
              <div>
                <span className="label block mb-3">Escrow Execution Protocol</span>
                <h2 className="font-primary text-3xl sm:text-5xl font-bold tracking-[-0.04em] text-ink leading-none">
                  HOW SCROWPOINT PROTECTS EVERY TRADE.
                </h2>
              </div>
              <p className="font-secondary text-sm sm:text-base text-ink/70 max-w-md">
                Three steps, so a buyer doesn&apos;t pay for a phone that isn&apos;t as described, and a seller doesn&apos;t send one that hasn&apos;t been paid for.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {/* Step 1 */}
              <div className="v7-card flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="label">[STEP 01]</span>
                    <span className="label !opacity-100 text-accent-orange">Paid through Paystack</span>
                  </div>
                  <h3 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.04em] text-ink">
                    Pay into Escrow
                  </h3>
                  <p className="font-secondary text-sm text-ink/70 leading-relaxed">
                    You pay by card or bank through Paystack and Scrowpoint holds the payment for the order. The seller sees it&apos;s held before they send anything, so fake payment alerts don&apos;t work.
                  </p>
                </div>
                <div className="mt-8 pt-4 border-t border-ink-faint font-mono text-xs text-trust-strong flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-trust shrink-0" />
                  <span>Seller sees the payment is held</span>
                </div>
              </div>

              {/* Step 2 */}
              <div className="v7-card flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="label">[STEP 02]</span>
                    <span className="label !opacity-100">Courier, park or in person</span>
                  </div>
                  <h3 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.04em] text-ink">
                    Seller Sends It
                  </h3>
                  <p className="font-secondary text-sm text-ink/70 leading-relaxed">
                    The seller sends it by courier with a tracking number, through a motor park driver, or hands it over in person, and records the details in your escrow room.
                  </p>
                </div>
                <div className="mt-8 pt-4 border-t border-ink-faint font-mono text-xs text-ink/75 flex items-center gap-2 font-semibold">
                  <Truck className="h-4 w-4 text-ink shrink-0" />
                  <span>Delivery details in your escrow room</span>
                </div>
              </div>

              {/* Step 3 */}
              <div className="v7-card flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="label">[STEP 03]</span>
                    <span className="label !opacity-100 text-trust-strong">48 hours to check</span>
                  </div>
                  <h3 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.04em] text-ink">
                    Inspect &amp; Release
                  </h3>
                  <p className="font-secondary text-sm text-ink/70 leading-relaxed">
                    You get the gadget and have 48 hours to check the screen, battery health and that it isn&apos;t locked to someone else. Release the payment, or it&apos;s released when the 48 hours end.
                  </p>
                </div>
                <div className="mt-8 pt-4 border-t border-ink-faint font-mono text-xs text-trust-strong flex items-center gap-2 font-semibold">
                  <ShieldCheck className="h-4 w-4 text-trust shrink-0" />
                  <span>Report a problem and the payment stays held</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Value Propositions Grid */}
        <ValuePropGrid />

        {/* 5. Pricing / Fee Calculator Teaser Section */}
        <section
          aria-label="Pricing Teaser"
          className="border-t border-ink-faint bg-paper py-20"
        >
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8">
            <div className="v7-card flex flex-col lg:flex-row items-center justify-between gap-8">
              <div className="space-y-3 max-w-xl text-center lg:text-left">
                <span className="label block">Transparent Tiered Escrow Fees</span>
                <h3 className="font-primary text-3xl sm:text-4xl font-bold text-ink tracking-[-0.04em]">
                  CALCULATE YOUR PROTECTION FEE IN SECONDS.
                </h3>
                <p className="font-secondary text-sm sm:text-base text-ink/70 leading-relaxed">
                  The buyer pays the escrow fee: 5% up to ₦150,000, 2.5% up to ₦750,000 and 1.5% above. Sellers pay nothing. Try real prices before you start a trade.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-4 w-full lg:w-auto">
                <Link href="/pricing" className="w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={onNavigateToPricing}
                    className="btn-primary w-full sm:w-auto inline-flex items-center justify-center gap-2 text-sm"
                  >
                    <Zap className="h-4 w-4 text-accent-orange" />
                    <span>Open Fee Calculator</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </Link>
                <Link href="/marketplace" className="w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={onNavigateToMarketplace}
                    className="w-full sm:w-auto rounded-full border border-ink/20 bg-surface px-7 py-4 text-sm font-secondary font-semibold text-ink hover:border-ink transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Search className="h-4 w-4" />
                    <span>Explore Marketplace</span>
                  </button>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* 6. Authoritative Variation 7 Footer */}
      <Footer />
    </div>
  );
}

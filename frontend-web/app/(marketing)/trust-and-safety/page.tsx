"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { TrustPillarsGrid } from "@/components/marketing/TrustPillarsGrid";
import { PolicyAccordion } from "@/components/marketing/PolicyAccordion";
import { EscrowTimelineExplainer } from "@/components/marketing/EscrowTimelineExplainer";
import { ProtocolComparisonWidget } from "@/components/marketing/ProtocolComparisonWidget";

/**
 * Screen: Trust & Safety Hub (Phase 1 §3) — Design Variation 7
 * Route: app/(marketing)/trust-and-safety/page.tsx
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Components: ProtocolComparisonWidget, TrustPillarsGrid, EscrowTimelineExplainer, PolicyAccordion.
 * - Architecture Link: Static marketing page outlining 48-hour SLA, anti-fraud measures, and verification rules.
 */

export interface TrustAndSafetyPageProps {
  onNavigateHome?: () => void;
  onNavigateMarketplace?: () => void;
  onNavigatePricing?: () => void;
}

export default function TrustAndSafetyPage({
  onNavigateHome,
  onNavigateMarketplace,
  onNavigatePricing,
}: TrustAndSafetyPageProps) {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-paper">
      <Navbar />

      <main className="flex-1 w-full">
        {/* Header Breadcrumb & Editorial Hero */}
        <div className="bg-paper border-b border-ink-faint py-12 sm:py-20">
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8">
            <div className="flex items-center gap-2 mb-5">
              <Link
                href="/"
                onClick={onNavigateHome}
                className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-ink/60 hover:text-ink transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Home</span>
              </Link>
              <span className="text-ink/30 text-xs">/</span>
              <span className="font-mono text-xs uppercase tracking-wider font-bold text-ink">
                Trust &amp; Safety Hub
              </span>
            </div>

            <div className="max-w-3xl space-y-4">
              <div className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.15em] text-trust-strong font-bold">
                <ShieldCheck className="h-4 w-4 text-trust" />
                <span>How Scrowpoint protects a trade</span>
              </div>
              <h1 className="font-primary text-4xl sm:text-6xl font-bold tracking-[-0.04em] text-ink leading-[0.95] uppercase">
                TRUST &amp; SAFETY AT SCROWPOINT<span className="text-accent-orange">.</span>
              </h1>
              <p className="font-secondary text-base sm:text-lg text-ink/70 leading-relaxed max-w-2xl">
                Scrowpoint holds the buyer&apos;s payment until they&apos;ve received the gadget and had 48 hours to check it. Sellers verify their identity with Smile ID before they can list, and if something goes wrong, a mediator decides.
              </p>
            </div>
          </div>
        </div>

        {/* Section 1: Interactive comparison (paying a stranger directly vs. Scrowpoint escrow) */}
        <section
          aria-label="Paying directly vs Scrowpoint escrow"
          className="py-14 sm:py-20 border-b border-ink-faint bg-paper"
        >
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <span className="label block mb-2">Compare</span>
                <h2 className="font-primary text-2xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                  PAYING A STRANGER VS. PAYING THROUGH SCROWPOINT<span className="text-accent-orange">.</span>
                </h2>
              </div>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 max-w-md">
                Pick a stage of the trade to see what changes when the payment is held, compared with paying someone directly from WhatsApp or a classifieds site.
              </p>
            </div>

            <ProtocolComparisonWidget />
          </div>
        </section>

        {/* Section 2: 4 Core Pillars */}
        <section
          aria-label="Trust Pillars"
          className="py-14 sm:py-20 border-b border-ink-faint bg-paper"
        >
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8 space-y-8">
            <div className="max-w-xl space-y-2">
              <span className="label block">The four protections</span>
              <h2 className="font-primary text-2xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                HOW WE CUT THE RISK OF BEING SCAMMED<span className="text-accent-orange">.</span>
              </h2>
            </div>

            <TrustPillarsGrid />
          </div>
        </section>

        {/* Section 3: Escrow Timeline Explainer */}
        <section
          aria-label="Escrow Timeline"
          className="py-14 sm:py-20 bg-surface border-b border-ink-faint"
        >
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8">
            <EscrowTimelineExplainer />
          </div>
        </section>

        {/* Section 4: Detailed Policy Accordion */}
        <section aria-label="Policy Details" className="py-14 sm:py-20 bg-paper">
          <div className="mx-auto max-w-[1600px] px-4 sm:px-8 space-y-8">
            <div className="max-w-2xl">
              <span className="label block mb-2">The rules</span>
              <h2 className="font-primary text-2xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                COMMON QUESTIONS<span className="text-accent-orange">.</span>
              </h2>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-2">
                Transparent rules governing inspection claims, counterfeit devices, and payment releases.
              </p>
            </div>

            <PolicyAccordion />

            {/* Bottom CTA Banner */}
            <div className="mt-12 v7-card flex flex-col sm:flex-row items-center justify-between gap-6">
              <div>
                <span className="label block mb-1">Payment held until checked</span>
                <h3 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink">
                  Ready to buy or sell with escrow?
                </h3>
                <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                  Browse gadgets from ID-verified sellers, or work out the escrow fee for a price.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
                <Link href="/marketplace" className="w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={onNavigateMarketplace}
                    className="btn-primary w-full sm:w-auto text-xs uppercase tracking-wider inline-flex items-center justify-center gap-2"
                  >
                    <span>Browse Marketplace</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </Link>

                <Link href="/pricing" className="w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={onNavigatePricing}
                    className="w-full sm:w-auto rounded-full border border-ink/20 bg-surface px-6 py-3.5 text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors cursor-pointer"
                  >
                    <span>Fee Calculator</span>
                  </button>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}

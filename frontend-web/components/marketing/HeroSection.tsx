"use client";

import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Clock,
  CreditCard,
  Fingerprint,
  Lock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { GadgetVectorPattern } from "@/components/marketing/GadgetVectorPattern";

/**
 * HeroSection Component for Scrowpoint Landing Page — Design Variation 7 (Option 5 Minimalist).
 *
 * Implements Design Variation 7:
 * - Warm Editorial Paper background (`#F8F7F4`) and Deep Carbon Ink (`#111113`) with Vermilion (`#FF5A25`) accents.
 * - Seamless Monoline Gadget Vector Pattern Background (`GadgetVectorPattern`):
 *   Staggered line-art illustrations of iPhones, MacBooks, Game Console Controllers, iPads, Cameras,
 *   Headphones, Smartwatches, and Earbuds with subtle Vermilion & Trust Green micro-accents.
 * - Centered monumental header (`SECURE EXCHANGE.` / `VERIFIED TECH.`) + Pill Primary CTA.
 * - 3 Core Business Model Cards (`[01] Vault`, `[02] Verification`, `[03] Assurance`).
 * - Infinite Left-to-Right Trusted Partners Strip.
 */

// Services Scrowpoint really uses (see the privacy policy). Not endorsements.
const TRUSTED_PARTNERS = [
  {
    name: "Paystack",
    role: "Payments & payouts",
    icon: <CreditCard className="h-3.5 w-3.5 text-ink" />,
  },
  {
    name: "Smile ID",
    role: "Seller ID checks",
    icon: <Fingerprint className="h-3.5 w-3.5 text-accent-orange" />,
  },
];

export interface HeroSectionProps {
  className?: string;
  onExploreClick?: () => void;
}

export function HeroSection({ className, onExploreClick }: HeroSectionProps) {
  return (
    <section
      aria-label="Hero Section"
      className={cn(
        "relative overflow-hidden bg-paper pt-14 pb-20 sm:pt-20 sm:pb-28 border-b border-ink-faint",
        className
      )}
    >
      {/* Seamless Repeating Gadget Vector Pattern Background */}
      <GadgetVectorPattern idPrefix="sp-landing-hero" variant="centered" />

      <div className="relative z-10 mx-auto max-w-[1600px] px-4 sm:px-8">
        {/* =================================================================
            1. VARIATION 7 MONUMENTAL EDITORIAL HEADER
            ================================================================= */}
        <header className="text-center mb-20 sm:mb-28">
          <div className="inline-flex flex-wrap items-center justify-center gap-3 mb-4">
            <span className="label">P2P Escrow Engine v.2026</span>
            <span className="text-ink/25">•</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-label uppercase tracking-[0.15em] text-ink">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-orange opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-accent-orange" />
              </span>
              <span>Waitlist is Active</span>
            </span>
          </div>

          <h1 className="font-primary font-bold tracking-[-0.04em] text-ink text-5xl sm:text-7xl md:text-8xl lg:text-[7.25rem] xl:text-[8rem] leading-[0.9] my-6 uppercase">
            SECURE EXCHANGE.
            <br />
            VERIFIED SELLERS<span className="text-accent-orange">.</span>
          </h1>

          <p className="font-secondary text-base sm:text-xl text-ink/70 max-w-[600px] mx-auto mb-10 leading-relaxed">
            Buy and sell used gadgets in Nigeria with the payment held until the
            buyer has checked the gadget.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Link href="/marketplace">
              <button
                type="button"
                onClick={onExploreClick}
                className="btn-primary text-[1.05rem] sm:text-[1.1rem] inline-flex items-center gap-2.5 group"
              >
                <span>Start Secure Trade</span>
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
              </button>
            </Link>

            <Link href="/pricing">
              <button
                type="button"
                className="rounded-full border border-ink/20 bg-surface px-7 py-4 text-[0.95rem] font-secondary font-semibold text-ink hover:border-ink transition-colors cursor-pointer"
              >
                Calculate Escrow Fee
              </button>
            </Link>
          </div>
        </header>

        {/* =================================================================
            2. VARIATION 7 THREE CORE BUSINESS MODEL CARDS
            [01] Escrow — payment held through Paystack
            [02] Verification — SmileID KYC
            [03] Assurance — 48 hours to check
            ================================================================= */}
        <div
          aria-label="Core Business Model Metrics"
          className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8 text-left"
        >
          {/* Card 01: Vault */}
          <div className="v7-card flex flex-col justify-between transition-colors duration-200 hover:border-ink/40">
            <div>
              <div className="flex items-center justify-between">
                <span className="label">[01] Escrow</span>
                <span className="font-mono text-xs font-bold text-ink">
                  PAYMENT HELD
                </span>
              </div>
              <h3 className="font-primary text-[1.85rem] sm:text-[2rem] font-bold tracking-[-0.04em] text-ink my-4 leading-none">
                Held Until Checked
              </h3>
              <p className="font-secondary text-[0.95rem] text-ink/70 leading-relaxed">
                You pay through Paystack and Scrowpoint holds the payment. The
                seller is paid once you&apos;ve checked the gadget.
              </p>
            </div>
            <div className="mt-8 pt-4 border-t border-ink-faint flex items-center justify-between">
              <span className="label">Paid through Paystack</span>
              <Lock className="h-4 w-4 text-ink/60" />
            </div>
          </div>

          {/* Card 02: Verification */}
          <div className="v7-card flex flex-col justify-between transition-colors duration-200 hover:border-ink/40">
            <div>
              <div className="flex items-center justify-between">
                <span className="label">[02] Verification</span>
                <span className="font-mono text-xs font-bold text-accent-orange">
                  BIOMETRIC ID
                </span>
              </div>
              <h3 className="font-primary text-[1.85rem] sm:text-[2rem] font-bold tracking-[-0.04em] text-ink my-4 leading-none">
                SmileID KYC
              </h3>
              <p className="font-secondary text-[0.95rem] text-ink/70 leading-relaxed">
                Every seller verifies their identity with a government ID and a
                live selfie before they can list a gadget.
              </p>
            </div>
            <div className="mt-8 pt-4 border-t border-ink-faint flex items-center justify-between">
              <span className="label">ID + live selfie</span>
              <Fingerprint className="h-4 w-4 text-accent-orange" />
            </div>
          </div>

          {/* Card 03: Assurance */}
          <div className="v7-card flex flex-col justify-between transition-colors duration-200 hover:border-ink/40">
            <div>
              <div className="flex items-center justify-between">
                <span className="label">[03] Assurance</span>
                <span className="font-mono text-xs font-bold text-trust-strong">
                  48-HOUR WINDOW
                </span>
              </div>
              <h3 className="font-primary text-[1.85rem] sm:text-[2rem] font-bold tracking-[-0.04em] text-ink my-4 leading-none">
                48 Hours to Check
              </h3>
              <p className="font-secondary text-[0.95rem] text-ink/70 leading-relaxed">
                You have 48 hours after it arrives to check the gadget. If it
                isn&apos;t as described, report it and a mediator decides.
              </p>
            </div>
            <div className="mt-8 pt-4 border-t border-ink-faint flex items-center justify-between">
              <span className="label">Disputes go to a mediator</span>
              <Clock className="h-4 w-4 text-ink/60" />
            </div>
          </div>
        </div>

        {/* =================================================================
            3. INTEGRATED PARTNERS MARQUEE (Moves infinitely left to right)
            ================================================================= */}
        <div className="mt-12 pt-6 border-t border-ink-faint">
          <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-6">
            <span className="label shrink-0">Built with:</span>

            <div className="w-full">
              <div className="flex flex-wrap items-center gap-x-10 gap-y-3 py-1">
                {TRUSTED_PARTNERS.map(
                  (partner, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2.5 shrink-0 opacity-75 hover:opacity-100 transition-opacity"
                    >
                      {partner.icon}
                      <span className="font-primary text-xs font-bold tracking-[-0.02em] text-ink">
                        {partner.name}
                      </span>
                      <span className="label border border-ink-faint bg-surface px-2 py-0.5 rounded-card">
                        {partner.role}
                      </span>
                    </div>
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default HeroSection;

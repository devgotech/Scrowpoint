"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, Globe, HelpCircle, Lock } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Strategy 2: The Minimalist Footer (Clean & Distraction-Free)
 *
 * Applies to: Login/Signup pages, Onboarding Flows (KYC), Checkout, Post Gadget Wizard,
 * and High-Focus Admin Wizards (Arbitration Case Review).
 *
 * UX Strategy: Eliminate funnel leaks and unnecessary visual noise. Focus user 100% on
 * completing the auth/transaction step.
 *
 * Key Components:
 * - Single-row aligned layout with clean divider.
 * - Copyright notice.
 * - Compact legal links (Privacy, Terms, Escrow Rules).
 * - Language/locale selector with interactive currency & locale switcher.
 * - Help / Support quick link.
 * - Institutional security assurance (Paystack PCI-DSS • SmileID).
 */

export interface LocaleOption {
  code: string;
  label: string;
  flag: string;
  currency: string;
}

const SUPPORTED_LOCALES: LocaleOption[] = [
  { code: "en-NG", label: "English (Nigeria)", flag: "🇳🇬", currency: "₦ NGN" },
  { code: "en-GB", label: "English (UK)", flag: "🇬🇧", currency: "£ GBP" },
  { code: "en-US", label: "English (US)", flag: "🇺🇸", currency: "$ USD" },
  { code: "fr-AF", label: "Français (Afrique)", flag: "🇫🇷", currency: "CFA" },
];

export interface MinimalistAuthFooterProps {
  className?: string;
  onHelpClick?: () => void;
}

export function MinimalistAuthFooter({ className, onHelpClick }: MinimalistAuthFooterProps) {
  const [selectedLocale, setSelectedLocale] = useState<LocaleOption>(SUPPORTED_LOCALES[0]);
  const [isLocaleMenuOpen, setIsLocaleMenuOpen] = useState(false);
  const localeRef = useRef<HTMLDivElement>(null);

  // Close locale menu on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (localeRef.current && !localeRef.current.contains(e.target as Node)) {
        setIsLocaleMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleTriggerHelp = () => {
    if (onHelpClick) {
      onHelpClick();
      return;
    }
    // Dispatch event to open floating live chat widget if present
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("sp_open_live_chat"));
      window.dispatchEvent(new CustomEvent("sp_open_live_chat"));
    }
  };

  return (
    <footer
      className={cn(
        "w-full border-t border-ink-faint bg-paper text-ink/65 text-xs font-secondary py-4 px-4 sm:px-6 lg:px-8 transition-colors",
        className
      )}
    >
      <div className="mx-auto max-w-[1600px] flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-4">
        {/* Left: Brand Copyright & Trust Micro-Copy */}
        <div className="flex items-center gap-2 text-center sm:text-left">
          <span className="label">
            © {new Date().getFullYear()} Scrowpoint Technologies
          </span>
          <span className="hidden md:inline text-ink/25">•</span>
          <span className="hidden md:flex items-center gap-1 font-mono text-caption uppercase tracking-[0.1em] text-trust-strong">
            <Lock className="h-3 w-3 text-trust" />
            <span>256-Bit SSL Escrow Protected</span>
          </span>
        </div>

        {/* Center: Compact Legal Links */}
        <div className="flex items-center gap-4 sm:gap-6 label">
          <Link
            href="/legal/terms"
            className="hover:text-accent-orange hover:opacity-100 transition-colors duration-150"
          >
            Terms of Service
          </Link>
          <Link
            href="/legal/privacy"
            className="hover:text-accent-orange hover:opacity-100 transition-colors duration-150"
          >
            Privacy
          </Link>
          <Link
            href="/legal/buyer-protection"
            className="hover:text-accent-orange hover:opacity-100 transition-colors duration-150"
          >
            Escrow Rules
          </Link>
          <Link
            href="/support"
            className="hover:text-accent-orange hover:opacity-100 transition-colors duration-150"
          >
            Support
          </Link>
        </div>

        {/* Right: Language/Locale Selector & Help Trigger */}
        <div className="flex items-center gap-3">
          {/* Interactive Language/Locale Selector Dropdown */}
          <div className="relative" ref={localeRef}>
            <button
              type="button"
              onClick={() => setIsLocaleMenuOpen(!isLocaleMenuOpen)}
              className="flex items-center gap-1.5 h-7 px-2.5 border border-ink/15 bg-surface text-xs font-mono text-ink hover:border-ink/40 transition-colors rounded-ui"
              aria-label="Select Language and Currency"
              aria-expanded={isLocaleMenuOpen}
            >
              <Globe className="h-3.5 w-3.5 text-ink/60" />
              <span className="text-xs">{selectedLocale.flag}</span>
              <span className="hidden sm:inline text-meta">{selectedLocale.currency}</span>
              <ChevronDown className={cn("h-3 w-3 text-ink/60 transition-transform", isLocaleMenuOpen && "rotate-180")} />
            </button>

            {isLocaleMenuOpen && (
              <div className="absolute right-0 bottom-full mb-2 w-52 border border-ink/15 bg-surface p-1.5 shadow-lg z-50 text-ink animate-in fade-in zoom-in-95 duration-150 rounded-card">
                <div className="px-2 py-1 label border-b border-ink-faint mb-1">
                  Region &amp; Currency
                </div>
                {SUPPORTED_LOCALES.map((loc) => {
                  const isSelected = selectedLocale.code === loc.code;
                  return (
                    <button
                      key={loc.code}
                      type="button"
                      onClick={() => {
                        setSelectedLocale(loc);
                        setIsLocaleMenuOpen(false);
                      }}
                      className={cn(
                        "w-full flex items-center justify-between px-2.5 py-1.5 text-xs font-mono transition-colors text-left",
                        isSelected
                          ? "bg-ink text-white font-bold"
                          : "hover:bg-paper text-ink"
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <span>{loc.flag}</span>
                        <span className="text-meta">{loc.label}</span>
                      </div>
                      <span className={cn("text-caption", isSelected ? "text-trust" : "text-ink/60")}>
                        {loc.currency}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Help / Support Trigger */}
          <button
            type="button"
            onClick={handleTriggerHelp}
            className="flex items-center gap-1.5 h-7 px-2.5 border border-ink/15 bg-surface text-xs font-mono text-ink hover:border-ink/40 transition-colors rounded-ui"
            title="Chat with Support or read KYC FAQ"
          >
            <HelpCircle className="h-3.5 w-3.5 text-trust" />
            <span className="text-meta">Help</span>
          </button>
        </div>
      </div>
    </footer>
  );
}

export default MinimalistAuthFooter;

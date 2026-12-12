"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ChevronDown,
  Mail,
} from "lucide-react";
import {
  IconBrandInstagram,
  IconBrandLinkedin,
  IconBrandX,
} from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { LEGAL_TITLES } from "@/lib/legal-slugs";

/**
 * MarketingFatFooter: the large directory footer, kept for the sandbox (the
 * live pages use SiteFooter). Each label says what its link opens; legal links
 * use the documents' own titles from lib/legal-slugs.ts.
 */

interface FooterLink {
  label: string;
  href: string;
}

interface FooterColumn {
  title: string;
  links: FooterLink[];
}

const FAT_FOOTER_COLUMNS: FooterColumn[] = [
  {
    title: "Shop",
    links: [
      { label: "Browse all gadgets", href: "/marketplace" },
      { label: "Phones", href: "/marketplace?category=smartphone" },
      { label: "Laptops", href: "/marketplace?category=laptop" },
      { label: "Games consoles", href: "/marketplace?category=gaming" },
      { label: "Sell a gadget (no fee)", href: "/seller/post-gadget" },
    ],
  },
  {
    title: "Buying safely",
    links: [
      { label: "Trust and safety", href: "/trust-and-safety" },
      { label: LEGAL_TITLES["buyer-protection"], href: "/legal/buyer-protection" },
      { label: "Fees", href: "/pricing" },
      { label: "Verify your ID", href: "/verify-identity" },
    ],
  },
  {
    title: "Tools",
    links: [
      { label: "Fee calculator", href: "/pricing" },
      { label: "Avoiding scams", href: "/trust-and-safety" },
      { label: "Component sandbox", href: "/sandbox" },
    ],
  },
  {
    title: "Help and legal",
    links: [
      { label: "Help", href: "/support" },
      { label: LEGAL_TITLES.terms, href: "/legal/terms" },
      { label: LEGAL_TITLES.privacy, href: "/legal/privacy" },
      { label: "Cookie settings", href: "#cookie-settings" },
      { label: LEGAL_TITLES["buyer-protection"], href: "/legal/buyer-protection" },
    ],
  },
];

export interface MarketingFatFooterProps {
  className?: string;
  onNavigate?: (href: string) => void;
}

export function MarketingFatFooter({ className, onNavigate }: MarketingFatFooterProps) {
  const [openAccordion, setOpenAccordion] = useState<number | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [newsletterSubscribed, setNewsletterSubscribed] = useState(false);

  const toggleAccordion = (index: number) => {
    setOpenAccordion((prev) => (prev === index ? null : index));
  };

  const handleSubscribe = (e: React.FormEvent) => {
    e.preventDefault();
    if (emailInput.trim()) {
      setNewsletterSubscribed(true);
      setEmailInput("");
      setTimeout(() => setNewsletterSubscribed(false), 5000);
    }
  };

  return (
    <footer
      className={cn(
        "w-full border-t border-ink-faint bg-paper text-ink font-secondary antialiased",
        className
      )}
    >
      <div className="mx-auto max-w-[1600px] px-4 sm:px-8 pt-16 pb-10">
        {/* Directory & Newsletter Grid */}
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 pb-14 border-b border-ink-faint">
          {/* Left Column: Wordmark & Newsletter */}
          <div className="space-y-6 lg:col-span-4">
            <Link
              href="/"
              onClick={() => onNavigate?.("/")}
              className="font-primary text-2xl font-extrabold tracking-[-0.05em] text-ink inline-block"
            >
              SCROWPOINT<span className="text-accent-orange">.</span>
            </Link>

            <p className="font-secondary text-sm text-ink/70 leading-relaxed max-w-sm">
              Buy and sell used gadgets with the payment held until the buyer has checked the gadget.
            </p>

            {/* Newsletter */}
            <div className="v7-card !p-5 space-y-3">
              <span className="block font-primary text-sm font-semibold text-ink">Updates by email</span>
              {newsletterSubscribed ? (
                <div className="p-2.5 bg-surface-muted text-sm text-ink flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>You&apos;re subscribed.</span>
                </div>
              ) : (
                <form onSubmit={handleSubscribe} className="flex gap-2">
                  <input
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="Your email"
                    aria-label="Your email"
                    className="h-10 flex-1 border border-ink/15 bg-paper px-3 text-xs text-ink focus:outline-none focus:border-ink rounded-ui"
                  />
                  <button
                    type="submit"
                    className="btn-primary !py-2 !px-5 text-xs"
                  >
                    Subscribe
                  </button>
                </form>
              )}
            </div>

            {/* Social Icons */}
            <div className="flex items-center gap-3">
              <a
                href="https://twitter.com"
                target="_blank"
                rel="noreferrer"
                aria-label="Twitter / X"
                className="h-9 w-9 border border-ink/15 bg-surface flex items-center justify-center text-ink/70 hover:text-ink hover:border-ink transition-colors rounded-ui"
              >
                <IconBrandX className="h-4 w-4" />
              </a>
              <a
                href="https://linkedin.com"
                target="_blank"
                rel="noreferrer"
                aria-label="LinkedIn"
                className="h-9 w-9 border border-ink/15 bg-surface flex items-center justify-center text-ink/70 hover:text-ink hover:border-ink transition-colors rounded-ui"
              >
                <IconBrandLinkedin className="h-4 w-4" />
              </a>
              <a
                href="https://instagram.com"
                target="_blank"
                rel="noreferrer"
                aria-label="Instagram"
                className="h-9 w-9 border border-ink/15 bg-surface flex items-center justify-center text-ink/70 hover:text-ink hover:border-ink transition-colors rounded-ui"
              >
                <IconBrandInstagram className="h-4 w-4" />
              </a>
              <a
                href="mailto:compliance@scrowpoint.com"
                aria-label="Email Compliance"
                className="h-9 w-9 border border-ink/15 bg-surface flex items-center justify-center text-ink/70 hover:text-ink hover:border-ink transition-colors rounded-ui"
              >
                <Mail className="h-4 w-4" />
              </a>
            </div>
          </div>

          {/* Desktop 4 Columns Directory */}
          <div className="hidden md:grid md:grid-cols-4 gap-8 lg:col-span-8">
            {FAT_FOOTER_COLUMNS.map((column) => (
              <div key={column.title} className="space-y-4">
                <span className="block font-primary text-sm font-semibold text-ink">
                  {column.title}
                </span>
                <ul className="space-y-2.5 text-sm font-secondary">
                  {column.links.map((link) => (
                    <li key={link.label}>
                      <Link
                        href={link.href}
                        onClick={() => onNavigate?.(link.href)}
                        className="text-ink-medium hover:text-ink transition-colors inline-flex items-center"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* Mobile Accordion */}
          <div className="block md:hidden border-t border-ink-faint divide-y divide-ink-faint">
            {FAT_FOOTER_COLUMNS.map((column, index) => {
              const isOpen = openAccordion === index;
              return (
                <div key={column.title} className="py-3">
                  <button
                    type="button"
                    onClick={() => toggleAccordion(index)}
                    className="flex min-h-11 w-full items-center justify-between text-left font-primary text-sm font-semibold text-ink"
                    aria-expanded={isOpen}
                  >
                    <span>{column.title}</span>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 text-ink/60 transition-transform duration-200",
                        isOpen && "rotate-180 text-ink"
                      )}
                    />
                  </button>
                  {isOpen && (
                    <ul className="mt-1 pl-2 text-sm font-secondary">
                      {column.links.map((link) => (
                        <li key={link.label}>
                          <Link
                            href={link.href}
                            onClick={() => onNavigate?.(link.href)}
                            className="text-ink-medium hover:text-ink inline-flex min-h-11 items-center"
                          >
                            {link.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom bar */}
        <div className="pt-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-sm text-ink-medium">© 2026 Scrowpoint Technologies</p>
          <div className="flex flex-wrap items-center justify-center gap-x-6 text-sm text-ink-medium">
            <Link
              href="/legal/terms"
              onClick={() => onNavigate?.("/legal/terms")}
              className="inline-flex min-h-11 items-center hover:text-ink transition-colors"
            >
              {LEGAL_TITLES.terms}
            </Link>
            <Link
              href="/legal/buyer-protection"
              onClick={() => onNavigate?.("/legal/buyer-protection")}
              className="inline-flex min-h-11 items-center hover:text-ink transition-colors"
            >
              {LEGAL_TITLES["buyer-protection"]}
            </Link>
            <Link
              href="/trust-and-safety"
              onClick={() => onNavigate?.("/trust-and-safety")}
              className="inline-flex min-h-11 items-center hover:text-ink transition-colors"
            >
              Trust and safety
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

export default MarketingFatFooter;

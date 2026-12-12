"use client";

import React from "react";
import Link from "next/link";
import { HelpCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Quick links from the support chat to answers in the help centre (/support).
 * They open the answer instead of sending the question as a ticket.
 */

export interface FAQQuickLink {
  label: string;
  href: string;
}

export const SUPPORT_FAQ_LINKS: FAQQuickLink[] = [
  { label: "How does the 48-hour inspection work?", href: "/support#inspection" },
  { label: "When does the seller get paid?", href: "/support#payouts" },
  { label: "How do I report a problem with an order?", href: "/support#disputes" },
  { label: "Why do I need to verify my identity?", href: "/support#identity" },
];

export interface FAQQuickLinksProps {
  links?: FAQQuickLink[];
  className?: string;
}

export function FAQQuickLinks({ links = SUPPORT_FAQ_LINKS, className }: FAQQuickLinksProps) {
  return (
    <div className={cn("bg-paper border-b border-ink-faint p-3 space-y-2", className)}>
      <p className="flex items-center gap-1.5 font-secondary text-sm font-semibold text-ink">
        <HelpCircle aria-hidden="true" className="h-4 w-4 text-ink-medium" />
        <span>Quick answers</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {links.map((faq) => (
          <Link
            key={faq.href}
            href={faq.href}
            // The shared secondary (quiet) style: ink text on surface, a darker border and paper on hover.
            className="inline-flex min-h-11 items-center rounded-full border border-ink/15 bg-surface px-3.5 py-2 text-left font-secondary text-sm leading-snug text-ink transition-colors duration-150 hover:border-ink/40 hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            {faq.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

export default FAQQuickLinks;

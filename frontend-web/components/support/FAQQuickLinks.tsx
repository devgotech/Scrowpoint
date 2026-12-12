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
      <div className="flex items-center gap-1.5 label">
        <HelpCircle aria-hidden="true" className="h-3 w-3 text-ink-medium" />
        <span>Quick answers</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {links.map((faq) => (
          <Link
            key={faq.href}
            href={faq.href}
            className="text-meta font-secondary text-ink bg-surface border border-ink/15 hover:bg-ink hover:text-white px-2.5 py-1 rounded-full text-left transition-colors duration-150"
          >
            {faq.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

export default FAQQuickLinks;

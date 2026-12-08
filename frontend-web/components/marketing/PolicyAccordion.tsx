"use client";

import React, { useState } from "react";
import { ChevronDown, ChevronUp, FileText, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * PolicyAccordion Component (Phase 1 §3 - Trust & Safety Hub)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Collapsible policy accordion explaining 48h SLA, anti-fraud rules, and arbitration.
 * - Token Compliance: 8px container radius, 4px controls, Roboto headings, Geist body.
 */

export interface PolicyItem {
  id: string;
  title: string;
  category: string;
  summary: string;
  details: string[];
}

export const POLICIES: PolicyItem[] = [
  {
    id: "pol-inspection",
    title: "Your 48 hours to check the gadget",
    category: "Checking",
    summary:
      "Your 48 hours start when you tap \"I've received it\". The payment isn't released to the seller until you confirm, or the 48 hours end without a problem reported.",
    details: [
      "Check Face ID / Touch ID, the cameras and the buttons.",
      "Compare the battery health with what the listing says.",
      "Make sure it isn't locked to someone else's iCloud or Google account, or managed by a company (MDM).",
      "Test the whole screen to the touch, and make a call with your SIM.",
      "Found a problem? Tap \"Report a problem\" before your 48 hours end. That stops the timer and the payment stays held.",
    ],
  },
  {
    id: "pol-fraud",
    title: "Keep the trade on Scrowpoint",
    category: "Protection",
    summary:
      "The trade chat hides phone numbers, bank account numbers, emails and outside links, because moving a trade off the platform is how most scams start.",
    details: [
      "We can only hold and refund money paid through Scrowpoint. A payment made straight to the seller isn't covered.",
      "Be wary of anyone who asks you to move to WhatsApp or pay into their account directly.",
      "Keep everything about the trade in the escrow room chat, so a mediator can see it if there's a dispute.",
    ],
  },
  {
    id: "pol-blacklist",
    title: "Counterfeit, stolen and locked devices",
    category: "Rules",
    summary:
      "Listing a counterfeit, stolen or account-locked device isn't allowed.",
    details: [
      "Each listing records the device's IMEI or serial number.",
      "A seller who sends a counterfeit, stolen or account-locked device loses the dispute, and their account can be suspended.",
      "We may share information with the police when the law requires or allows it.",
    ],
  },
  {
    id: "pol-payout",
    title: "How sellers get paid",
    category: "Sellers",
    summary:
      "The buyer pays before you send anything, so you never have to trust a payment alert.",
    details: [
      "Send the gadget only when your escrow room says the payment is held.",
      "When the buyer releases the payment, or their 48 hours end with no problem reported, your payout goes to your bank account through Paystack automatically.",
      "Payouts only go to a bank account in your verified name, and can be held for safety reasons, for example for 72 hours after your account is recovered.",
    ],
  },
];

export interface PolicyAccordionProps {
  className?: string;
}

export function PolicyAccordion({ className }: PolicyAccordionProps) {
  const [openIds, setOpenIds] = useState<string[]>(["pol-inspection"]);

  const toggle = (id: string) => {
    setOpenIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <div className={cn("space-y-3", className)}>
      {POLICIES.map((policy) => {
        const isOpen = openIds.includes(policy.id);

        return (
          <div
            key={policy.id}
            className="border border-ink-faint bg-surface overflow-hidden transition-all duration-200 ease-out rounded-card"
          >
            <button
              type="button"
              onClick={() => toggle(policy.id)}
              className="w-full flex items-center justify-between p-5 text-left hover:bg-paper transition-colors"
            >
              <div className="flex items-center gap-3 pr-4">
                <div className="flex h-8 w-8 items-center justify-center bg-surface-muted text-ink shrink-0">
                  <FileText className="h-4 w-4" />
                </div>
                <div>
                  <span className="label block">
                    {policy.category}
                  </span>
                  <h4 className="font-primary text-sm font-bold tracking-[-0.02em] text-ink mt-0.5">
                    {policy.title}
                  </h4>
                </div>
              </div>

              {isOpen ? (
                <ChevronUp className="h-4 w-4 text-ink/60 shrink-0" />
              ) : (
                <ChevronDown className="h-4 w-4 text-ink/60 shrink-0" />
              )}
            </button>

            {isOpen && (
              <div className="px-5 pb-5 pt-3 border-t border-ink-faint bg-paper/60 space-y-3">
                <p className="font-secondary text-xs sm:text-sm text-ink font-medium leading-relaxed">
                  {policy.summary}
                </p>

                <ul className="space-y-2 pt-1 font-secondary text-xs text-ink/75">
                  {policy.details.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <ShieldCheck className="h-4 w-4 text-trust shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default PolicyAccordion;

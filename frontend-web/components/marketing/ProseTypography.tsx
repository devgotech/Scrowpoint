"use client";

import React from "react";
import { Lock, Printer, Shield, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { LEGAL_DOCUMENTS_CONTENT } from "@/lib/legalDocuments";

/**
 * ProseTypography Component (Phase 1 §3)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Roboto font (font-primary) for long-form legal readability.
 * - Strict contrast ratios (WCAG AAA compliant: #020617 on #ffffff / #f8fafc).
 * - Metadata header: Effective Date, Legal Jurisdiction, Document ID, Version.
 * - Highlighting of Escrow Custody, 48-Hour SLA, and Dispute Arbitration.
 */

export interface ProseTypographyProps {
  slug: string;
  className?: string;
}

export function ProseTypography({ slug, className }: ProseTypographyProps) {
  const doc = LEGAL_DOCUMENTS_CONTENT[slug] ?? LEGAL_DOCUMENTS_CONTENT["buyer-protection"];

  return (
    <article
      className={cn(
        "border border-ink-faint bg-surface p-6 sm:p-10 rounded-card",
        className
      )}
    >
      {/* Document Metadata Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-6 border-b border-ink-faint">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center bg-ink text-white">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <span className="font-mono text-xs font-bold text-ink">{doc.docId}</span>
        </div>

        <div className="flex items-center gap-4 label">
          <span>Effective: {doc.effectiveDate}</span>
          <span className="hidden sm:inline">•</span>
          <span className="hidden sm:inline">{doc.jurisdiction}</span>
        </div>
      </div>

      {/* Main Title & Executive Summary */}
      <div className="py-6 space-y-4">
        <h1 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.04em] text-ink leading-snug">
          {doc.title}
        </h1>

        <div className="border border-trust/30 bg-trust/10 p-4">
          <div className="flex items-start gap-2.5">
            <Lock className="h-4 w-4 text-trust shrink-0 mt-0.5" />
            <div>
              <span className="font-mono text-caption uppercase font-bold text-trust-strong tracking-[0.12em] block mb-1">
                Summary
              </span>
              <p className="font-secondary text-xs sm:text-sm text-ink leading-relaxed">
                {doc.summary}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Clauses */}
      <div className="space-y-8 pt-4">
        {doc.clauses.map((clause, idx) => (
          <div key={idx} className="space-y-3">
            <h2 className="font-primary text-base sm:text-lg font-bold tracking-[-0.03em] text-ink">
              {clause.title}
            </h2>
            {clause.body?.map((paragraph, i) => (
              <p key={i} className="font-secondary text-xs sm:text-sm text-ink/75 leading-relaxed">
                {paragraph}
              </p>
            ))}
            {clause.items && clause.items.length > 0 && (
              <ul className="list-disc space-y-1.5 pl-5 font-secondary text-xs sm:text-sm text-ink/75 leading-relaxed">
                {clause.items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            )}

            {clause.callout && (
              <div className="border border-state-warning/40 bg-state-warning/15 p-3.5 font-secondary text-xs text-state-warning-strong font-medium leading-relaxed">
                {clause.callout}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Document Footer Verification */}
      <div className="mt-12 pt-6 border-t border-ink-faint flex flex-col sm:flex-row items-center justify-between gap-4 label">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-trust" />
          <span>Questions? support@scrowpoint.com</span>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 hover:text-accent-orange hover:opacity-100 transition-colors"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Policy</span>
          </button>
        </div>
      </div>
    </article>
  );
}

export default ProseTypography;

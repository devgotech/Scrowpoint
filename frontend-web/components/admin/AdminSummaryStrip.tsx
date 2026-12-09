"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { adminApi, type AdminSummaryDTO, type EmailStatsDTO } from "@/lib/api";

const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(amount);

interface Tile {
  label: string;
  value: string;
  note?: string;
  href?: string;
  /** Needs someone's attention. */
  alert?: boolean;
}

/**
 * Admin-only: the platform at a glance. Money held and fees earned, open
 * orders and disputes, the identity, report and account queues, and email
 * problems this week. `refreshKey` reloads it when the page's queues change.
 */
export function AdminSummaryStrip({ refreshKey = 0 }: { refreshKey?: number }) {
  const [summary, setSummary] = useState<AdminSummaryDTO | null>(null);
  const [emails, setEmails] = useState<EmailStatsDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([adminApi.getSummary(), adminApi.getEmailStats(7)]).then(([s, e]) => {
      if (!active) return;
      if (s.ok && s.data) {
        setSummary(s.data);
        setError(null);
      } else {
        setError(s.error || "Could not load the summary.");
      }
      if (e.ok && e.data) setEmails(e.data);
    });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (error) {
    return (
      <p role="alert" className="text-xs text-state-error-strong">
        {error}
      </p>
    );
  }
  if (!summary) {
    return <div className="h-24 rounded-card border border-ink-faint bg-surface animate-pulse" aria-label="Loading the summary" />;
  }

  const t = emails?.totals ?? {};
  const emailProblems = (t.failed ?? 0) + (t.bounced ?? 0) + (t.complained ?? 0);
  const tiles: Tile[] = [
    { label: "Money held", value: naira(summary.totalEscrowHeld), note: `${summary.activeOrdersCount} orders in progress` },
    { label: "Fees earned", value: naira(summary.platformFeeEarned), note: "Completed orders" },
    { label: "Open disputes", value: String(summary.openDisputesCount), alert: summary.openDisputesCount > 0 },
    {
      label: "Identity checks",
      value: String(summary.pendingKycCount),
      note: "Waiting for review",
      alert: summary.pendingKycCount > 0,
    },
    { label: "Open reports", value: String(summary.activeReportsCount), href: "/admin/reports", alert: summary.activeReportsCount > 0 },
    { label: "Suspended accounts", value: String(summary.suspendedUsersCount), href: "/admin/users" },
    {
      label: "Email problems",
      value: emails ? String(emailProblems) : "–",
      note: emails
        ? `Last 7 days${emails.suppressed.length ? ` · ${emails.suppressed.length} blocked` : ""}`
        : "Not available",
      href: "/admin/emails",
      alert: emailProblems > 0,
    },
  ];

  return (
    <section aria-label="Platform summary" className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
      {tiles.map((tile) => {
        const body = (
          <>
            <span className="block font-mono text-caption uppercase tracking-wider text-ink/60">{tile.label}</span>
            <span
              className={`block font-primary text-lg font-bold tracking-[-0.03em] ${
                tile.alert ? "text-accent-orange" : "text-ink"
              }`}
            >
              {tile.value}
            </span>
            {tile.note && <span className="block text-meta text-ink/55">{tile.note}</span>}
          </>
        );
        const className = "block border border-ink-faint bg-surface rounded-card p-3 min-w-0";
        return tile.href ? (
          <Link key={tile.label} href={tile.href} className={`${className} hover:border-ink transition-colors`}>
            {body}
          </Link>
        ) : (
          <div key={tile.label} className={className}>
            {body}
          </div>
        );
      })}
    </section>
  );
}

export default AdminSummaryStrip;

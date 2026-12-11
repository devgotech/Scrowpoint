"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { MailWarning, Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { adminApi, type EmailResult, type EmailStatsDTO } from "@/lib/api";

const RANGES = [7, 30, 90];

const RESULT_LABELS: Record<EmailResult, string> = {
  sent: "Sent",
  preview: "Preview only",
  failed: "Failed to send",
  suppressed: "Not sent (blocked)",
  delivered: "Delivered",
  bounced: "Bounced",
  complained: "Marked as spam",
};

const PROBLEMS: EmailResult[] = ["failed", "bounced", "complained", "suppressed"];

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const label = (name: string) => (name === "unknown" ? "Unknown" : name.replace(/_/g, " "));

/** Admin-only: how our emails are doing, and the addresses we stopped emailing. */
export function EmailStatsScreen() {
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<EmailStatsDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The address waiting for "Email … again?".
  const [unblocking, setUnblocking] = useState<string | null>(null);

  const load = useCallback(async (range: number) => {
    const result = await adminApi.getEmailStats(range);
    if (result.ok && result.data) {
      setStats(result.data);
      setError(null);
    } else {
      setError(result.error || "Could not load email statistics.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    adminApi.getEmailStats(days).then((result) => {
      if (!active) return;
      if (result.ok && result.data) {
        setStats(result.data);
        setError(null);
      } else {
        setError(result.error || "Could not load email statistics.");
      }
    });
    return () => {
      active = false;
    };
  }, [days]);

  const templates = useMemo(() => {
    if (!stats) return [];
    return Object.entries(stats.byTemplate)
      .map(([name, counts]) => ({
        name,
        counts,
        total: Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0),
      }))
      .sort((a, b) => b.total - a.total);
  }, [stats]);

  const unblock = async (email: string) => {
    setBusy(email);
    const result = await adminApi.unblockEmail(email);
    setBusy(null);
    if (!result.ok) {
      setError(result.error || "Could not unblock the address.");
      return;
    }
    setNotice(`${email} will get our emails again.`);
    void load(days);
  };

  const t = stats?.totals ?? {};
  const sent = (t.sent ?? 0) + (t.preview ?? 0);
  const delivered = t.delivered ?? 0;
  const tracked = delivered + (t.bounced ?? 0) + (t.complained ?? 0) > 0;

  return (
    <div className="space-y-6">
      <AdminPageHeading
        title="Emails"
        description="What we sent, and what Resend says happened to it. An address that bounces stops getting any email; one whose owner marks us as spam only gets security emails (sign-in codes, password resets)."
        actions={
        <div className="flex gap-1" role="group" aria-label="Period">
          {RANGES.map((range) => (
            <button
              key={range}
              type="button"
              onClick={() => setDays(range)}
              aria-pressed={days === range}
              className={`px-3 py-1.5 text-xs font-semibold rounded-full border ${
                days === range ? "border-ink bg-ink text-white" : "border-ink/20 text-ink hover:border-ink"
              }`}
            >
              {range} days
            </button>
          ))}
        </div>
        }
      />

      {error && (
        <p role="alert" className="text-xs text-state-error-strong">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-trust-strong">
          {notice}
        </p>
      )}

      {stats && (
        <>
          <section className="grid grid-cols-2 sm:grid-cols-5 gap-2" aria-label="Totals">
            {[
              { label: "Sent", value: sent },
              { label: "Delivered", value: delivered, note: sent ? `${Math.round((delivered / sent) * 100)}% of sent` : undefined },
              { label: "Bounced", value: t.bounced ?? 0, alert: (t.bounced ?? 0) > 0 },
              { label: "Marked as spam", value: t.complained ?? 0, alert: (t.complained ?? 0) > 0 },
              { label: "Failed or blocked", value: (t.failed ?? 0) + (t.suppressed ?? 0), alert: (t.failed ?? 0) > 0 },
            ].map((tile) => (
              <div key={tile.label} className="border border-ink-faint bg-surface rounded-card p-3">
                <span className="block font-mono text-caption uppercase tracking-wider text-ink/60">{tile.label}</span>
                <span className={`block font-primary text-xl font-bold ${tile.alert ? "text-accent-orange" : "text-ink"}`}>
                  {tile.value.toLocaleString("en-NG")}
                </span>
                {tile.note && <span className="block text-meta text-ink/55">{tile.note}</span>}
              </div>
            ))}
          </section>
          {!tracked && sent > 0 && (
            <p className="text-xs text-ink/65 border border-ink-faint bg-paper rounded-card p-3">
              No delivery reports yet. Until the Resend webhook is set up, delivered, bounced and spam counts stay at
              zero.
            </p>
          )}

          <section className="border border-ink-faint bg-surface rounded-card p-5 space-y-3">
            <div className="flex items-center gap-2">
              <MailWarning className="h-4 w-4 text-ink" aria-hidden="true" />
              <h2 className="font-primary text-sm font-bold">Blocked addresses</h2>
            </div>
            {stats.suppressed.length === 0 ? (
              <p className="text-xs text-ink/60">None. Every address can get our emails.</p>
            ) : (
              <ul className="divide-y divide-ink-faint border border-ink-faint rounded-card">
                {stats.suppressed.map((s) => (
                  <li key={s.email} className="flex items-center justify-between gap-4 p-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-ink truncate">{s.email}</p>
                      <p className="text-meta text-ink/60">
                        {s.reason === "bounced" ? "Bounced: no emails" : "Marked as spam: security emails only"}
                        {s.template ? ` · after ${label(s.template)}` : ""} · {when(s.at)}
                        {s.detail ? ` · ${s.detail}` : ""}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy === s.email}
                      onClick={() => setUnblocking(s.email)}
                      className="gap-1.5 rounded-full shrink-0"
                    >
                      <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      Unblock
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="border border-ink-faint bg-surface rounded-card p-5 space-y-3">
            <h2 className="font-primary text-sm font-bold">By email</h2>
            {templates.length === 0 ? (
              <p className="text-xs text-ink/60">No emails in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left font-mono text-caption uppercase tracking-wider text-ink/60">
                      <th className="py-2 pr-3 font-normal">Email</th>
                      <th className="py-2 pr-3 font-normal text-right">Sent</th>
                      <th className="py-2 pr-3 font-normal text-right">Delivered</th>
                      <th className="py-2 pr-3 font-normal text-right">Bounced</th>
                      <th className="py-2 pr-3 font-normal text-right">Spam</th>
                      <th className="py-2 font-normal text-right">Failed / blocked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-faint">
                    {templates.map(({ name, counts }) => (
                      <tr key={name}>
                        <td className="py-2 pr-3 capitalize">{label(name)}</td>
                        <td className="py-2 pr-3 text-right font-mono">{(counts.sent ?? 0) + (counts.preview ?? 0)}</td>
                        <td className="py-2 pr-3 text-right font-mono">{counts.delivered ?? 0}</td>
                        <td className="py-2 pr-3 text-right font-mono">{counts.bounced ?? 0}</td>
                        <td className="py-2 pr-3 text-right font-mono">{counts.complained ?? 0}</td>
                        <td className="py-2 text-right font-mono">{(counts.failed ?? 0) + (counts.suppressed ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="border border-ink-faint bg-surface rounded-card p-5 space-y-3">
            <h2 className="font-primary text-sm font-bold">Latest problems</h2>
            {stats.recent.filter((e) => PROBLEMS.includes(e.result)).length === 0 ? (
              <p className="text-xs text-ink/60">No failures, bounces or spam reports recently.</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {stats.recent
                  .filter((e) => PROBLEMS.includes(e.result))
                  .map((e, i) => (
                    <li key={`${e.at}-${i}`} className="flex flex-wrap gap-x-3">
                      <span className="font-mono text-ink/55 w-28 shrink-0">{when(e.at)}</span>
                      <span className="font-semibold">{RESULT_LABELS[e.result] ?? e.result}</span>
                      <span className="capitalize">{label(e.template)}</span>
                      <span className="font-mono text-ink/70">{e.to}</span>
                      {e.error && <span className="text-ink/60">{e.error}</span>}
                    </li>
                  ))}
              </ul>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        open={unblocking !== null}
        onOpenChange={(open) => {
          if (!open) setUnblocking(null);
        }}
        title={`Email ${unblocking ?? "this address"} again?`}
        description="Only do this once they've confirmed the address works."
        confirmLabel="Email again"
        onConfirm={() => (unblocking ? unblock(unblocking) : undefined)}
      />
    </div>
  );
}

export default EmailStatsScreen;

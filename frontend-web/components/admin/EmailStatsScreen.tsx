"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { Segmented } from "@/components/admin/dashboard/parts";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { ListNotice } from "@/components/admin/list/parts";
import { formatWhen } from "@/components/admin/list/format";
import { adminApi, type EmailResult, type EmailStatsDTO, type EmailSuppressionDTO } from "@/lib/api";
import { cn } from "@/lib/utils";

const RANGES = ["7", "30", "90"] as const;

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

const label = (name: string) => (name === "unknown" ? "Unknown" : name.replace(/_/g, " "));
const count = (n: number) => n.toLocaleString("en-NG");

type Template = { name: string; counts: Partial<Record<EmailResult, number>>; total: number };

const TEMPLATE_COLUMNS: ListColumn<Template>[] = [
  { key: "name", header: "Email", className: "capitalize", cell: (t) => label(t.name) },
  ...(
    [
      ["sent", "Sent", (c) => (c.sent ?? 0) + (c.preview ?? 0)],
      ["delivered", "Delivered", (c) => c.delivered ?? 0],
      ["bounced", "Bounced", (c) => c.bounced ?? 0],
      ["spam", "Spam", (c) => c.complained ?? 0],
      ["failed", "Failed or blocked", (c) => (c.failed ?? 0) + (c.suppressed ?? 0)],
    ] as [string, string, (c: Template["counts"]) => number][]
  ).map(([key, header, get]) => ({
    key,
    header,
    align: "right" as const,
    className: "tabular-nums",
    cell: (t: Template) => count(get(t.counts)),
  })),
];

const why = (s: EmailSuppressionDTO) => (s.reason === "bounced" ? "Bounced: no emails" : "Marked as spam: security emails only");

/** Admin-only: how our emails are doing, and the addresses we stopped emailing. */
export function EmailStatsScreen() {
  const [days, setDays] = useState<(typeof RANGES)[number]>("30");
  const [stats, setStats] = useState<EmailStatsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // The address waiting for "Email … again?".
  const [unblocking, setUnblocking] = useState<string | null>(null);

  const load = useCallback(async (range: number) => {
    setLoading(true);
    const result = await adminApi.getEmailStats(range);
    setLoading(false);
    if (result.ok && result.data) {
      setStats(result.data);
      setError(null);
    } else {
      setError(result.error || "Could not load email statistics.");
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(Number(days)), 0);
    return () => window.clearTimeout(t);
  }, [days, reload, load]);

  const templates = useMemo<Template[] | null>(() => {
    if (!stats) return null;
    return Object.entries(stats.byTemplate)
      .map(([name, counts]) => ({ name, counts, total: Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0) }))
      .sort((a, b) => b.total - a.total);
  }, [stats]);

  const unblock = async (email: string) => {
    setBusy(email);
    const result = await adminApi.unblockEmail(email);
    setBusy(null);
    if (!result.ok) {
      setNotice({ ok: false, text: result.error || "Could not unblock the address." });
      return;
    }
    setNotice({ ok: true, text: `${email} will get our emails again.` });
    void load(Number(days));
  };

  const t = stats?.totals ?? {};
  const sent = (t.sent ?? 0) + (t.preview ?? 0);
  const delivered = t.delivered ?? 0;
  const tracked = delivered + (t.bounced ?? 0) + (t.complained ?? 0) > 0;
  const problems = stats?.recent.filter((e) => PROBLEMS.includes(e.result)) ?? [];
  const refreshing = loading && stats !== null;
  const retry = () => setReload((n) => n + 1);

  const tiles = [
    { label: "Sent", value: sent },
    { label: "Delivered", value: delivered, note: sent ? `${Math.round((delivered / sent) * 100)}% of sent` : undefined },
    { label: "Bounced", value: t.bounced ?? 0, alert: (t.bounced ?? 0) > 0 },
    { label: "Marked as spam", value: t.complained ?? 0, alert: (t.complained ?? 0) > 0 },
    { label: "Failed or blocked", value: (t.failed ?? 0) + (t.suppressed ?? 0), alert: (t.failed ?? 0) > 0 },
  ];

  const blockedColumns: ListColumn<EmailSuppressionDTO>[] = [
    { key: "email", header: "Address", className: "max-w-64 break-all", cell: (s) => s.email },
    { key: "why", header: "Why", cell: (s) => <span className="text-ink/80">{why(s)}{s.detail ? ` · ${s.detail}` : ""}</span> },
    { key: "after", header: "After", className: "capitalize", cell: (s) => (s.template ? label(s.template) : "—") },
    { key: "when", header: "When", className: "whitespace-nowrap tabular-nums text-ink/65", cell: (s) => formatWhen(s.at) },
    {
      key: "unblock",
      header: "Unblock",
      hideHeader: true,
      align: "right",
      interactive: true,
      cell: (s) => (
        <Button variant="secondary" size="sm" loading={busy === s.email} onClick={() => setUnblocking(s.email)} leadingIcon={<Unlock />}>
          Unblock
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <AdminPageHeading
        title="Emails"
        description="What we sent, and what Resend says happened to it. An address that bounces stops getting any email; one whose owner marks us as spam only gets security emails (sign-in codes, password resets)."
        actions={
          <Segmented
            label="Period"
            name="email-period"
            value={days}
            onChange={setDays}
            options={RANGES.map((r) => ({ value: r, label: `${r} days` }))}
          />
        }
      />

      {notice && (
        <ListNotice tone={notice.ok ? "ok" : "error"} onDismiss={() => setNotice(null)}>
          {notice.text}
        </ListNotice>
      )}

      {(stats || !error) && (
        <section aria-label="Totals" aria-busy={loading || undefined} className={cn("grid grid-cols-2 gap-2 transition-opacity sm:grid-cols-5", refreshing && "opacity-60")}>
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-card border border-ink-faint bg-surface p-3">
              <span className="block text-sm text-ink/65">{tile.label}</span>
              {stats ? (
                <span className={cn("block font-primary text-xl font-semibold tabular-nums", tile.alert ? "text-state-error-strong" : "text-ink")}>
                  {count(tile.value)}
                </span>
              ) : (
                <Skeleton className="mt-1 h-7 w-16" />
              )}
              {stats && tile.note && <span className="block text-xs text-ink/65">{tile.note}</span>}
            </div>
          ))}
        </section>
      )}
      {stats && !tracked && sent > 0 && (
        <p className="rounded-card border border-ink-faint bg-paper p-3 text-sm text-ink/65">
          No delivery reports yet. Until the Resend webhook is set up, delivered, bounced and spam counts stay at zero.
        </p>
      )}

      <AdminList
        label="Blocked addresses"
        title="Blocked addresses"
        total={stats?.suppressed.length}
        rows={stats ? stats.suppressed : null}
        refreshing={refreshing}
        error={error}
        onRetry={retry}
        rowKey={(s) => s.email}
        columns={blockedColumns}
        skeletonRows={2}
        empty="None. Every address can get our emails."
        card={(s) => (
          <>
            <span className="block break-all text-sm font-semibold text-ink">{s.email}</span>
            <span className="mt-0.5 block text-sm text-ink/80">
              {why(s)}
              {s.template ? ` · after ${label(s.template)}` : ""}
              {s.detail ? ` · ${s.detail}` : ""}
            </span>
            <span className="block text-xs tabular-nums text-ink/65">{formatWhen(s.at)}</span>
            <Button className="mt-3" variant="secondary" loading={busy === s.email} onClick={() => setUnblocking(s.email)} leadingIcon={<Unlock />}>
              Unblock
            </Button>
          </>
        )}
      />

      {(stats || !error) && (
        <AdminList
          label="By email"
          title="By email"
          rows={templates}
          refreshing={refreshing}
          rowKey={(tpl) => tpl.name}
          columns={TEMPLATE_COLUMNS}
          skeletonRows={4}
          empty="No emails in this period."
          card={(tpl) => (
            <>
              <span className="block font-semibold capitalize text-ink">{label(tpl.name)}</span>
              <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-sm">
                {TEMPLATE_COLUMNS.slice(1).map((col) => (
                  <div key={col.key}>
                    <dt className="text-xs text-ink/65">{col.header}</dt>
                    <dd className="tabular-nums text-ink">{col.cell(tpl)}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        />
      )}

      {stats && (
        <section aria-labelledby="email-problems" className="space-y-3 rounded-card border border-ink-faint bg-surface p-4 sm:p-5">
          <h2 id="email-problems" className="font-primary text-lg font-semibold tracking-[-0.02em] text-ink">
            Latest problems
          </h2>
          {problems.length === 0 ? (
            <p className="text-sm text-ink/65">No failures, bounces or spam reports recently.</p>
          ) : (
            <ul className="divide-y divide-ink-faint text-sm">
              {problems.map((e, i) => (
                <li key={`${e.at}-${i}`} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2">
                  <span className="w-28 shrink-0 tabular-nums text-ink/65">{formatWhen(e.at)}</span>
                  <span className="font-semibold">{RESULT_LABELS[e.result] ?? e.result}</span>
                  <span className="capitalize">{label(e.template)}</span>
                  <span className="text-ink/80">{e.to}</span>
                  {e.error && <span className="text-ink/65">{e.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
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

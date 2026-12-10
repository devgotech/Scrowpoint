"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, EyeOff, ShieldAlert, Trash2, UserX } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  adminApi,
  REPORT_CATEGORIES,
  type AdminReportDTO,
  type ReportAction,
  type ReportCountsDTO,
} from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/dialog";
import { splitQuestion } from "@/components/admin/confirm-text";

const field = "h-10 px-3 border border-ink/15 bg-surface text-xs text-ink focus:border-ink outline-none rounded-ui";
const pill = "h-9 px-4 rounded-full text-xs font-mono uppercase tracking-wider font-bold disabled:opacity-40";
const badge = "font-mono text-caption uppercase tracking-wider px-1.5 py-0.5";

const PAGE_SIZE = 25;
const MIN_NOTES = 10;

type Tab = "open" | "reviewed" | "dismissed";

const TABS: { value: Tab; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "reviewed", label: "Acted on" },
  { value: "dismissed", label: "Dismissed" },
];

const CATEGORY_LABELS = Object.fromEntries(REPORT_CATEGORIES.map((c) => [c.value, c.label])) as Record<string, string>;

const OUTCOME_LABELS: Record<string, string> = {
  dismissed: "Dismissed",
  listing_removed: "Listing taken down",
  user_suspended: "Account suspended",
  resolved: "Resolved",
  review_hidden: "Review hidden",
};

const TARGET_LABELS: Record<string, string> = { listing: "Listing", user: "Account", review: "Review" };

/** What each action does, shown before the admin confirms. */
const ACTIONS: Record<ReportAction, { label: string; confirm: (r: AdminReportDTO) => string }> = {
  dismiss: {
    label: "Dismiss",
    confirm: () => "Dismiss this report? The reporter is told it was reviewed.",
  },
  resolve: {
    label: "Mark resolved",
    confirm: () => "Mark this report resolved without taking anything down? The reporter is told it was reviewed.",
  },
  remove_listing: {
    label: "Take down listing",
    confirm: (r) =>
      `Take down "${r.targetName}"? It leaves the marketplace for good and ${r.targetUserName || "the seller"} is emailed your notes as the reason. Every open report on this listing closes.`,
  },
  hide_review: {
    label: "Hide review",
    confirm: (r) =>
      `Hide the comment on ${r.targetUserName || "the buyer"}'s review (and the seller's answer)? Its stars still count towards the seller's rating. Every open report on this review closes.`,
  },
  suspend_user: {
    label: "Suspend account",
    confirm: (r) =>
      r.targetUserSuspended
        ? `${r.targetUserName || "This account"} is already suspended. Close every open report about them?`
        : `Suspend ${r.targetUserName || "this account"}? They're signed out at once, their listings leave the marketplace, and they're emailed your notes as the reason. Every open report about them closes.`,
  },
};

function formatDate(value?: string) {
  if (!value) return "";
  return new Date(value).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

const LISTING_STATUS: Record<string, string> = {
  live: "On sale",
  locked: "In an open order",
  sold: "Sold",
  removed: "Off the marketplace",
  draft: "Draft",
};

function formatNaira(value?: number) {
  if (!value) return "";
  return `₦${Math.round(value).toLocaleString("en-NG")}`;
}

/**
 * Admin queue for user reports about listings and accounts: read each one,
 * then dismiss it, mark it resolved, take the listing down or suspend the
 * account. Open reports come oldest first.
 */
export function ReportsQueue() {
  const [tab, setTab] = useState<Tab>("open");
  const [reports, setReports] = useState<AdminReportDTO[]>([]);
  const [counts, setCounts] = useState<ReportCountsDTO>({ open: 0, reviewed: 0, dismissed: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The action waiting for "are you sure?".
  const [confirming, setConfirming] = useState<ReportAction | null>(null);

  useEffect(() => {
    let active = true;
    void adminApi.listReports({ status: tab, limit: PAGE_SIZE }).then((result) => {
      if (!active) return;
      setLoading(false);
      if (!result.ok || !result.data) {
        setListError(result.error || "Could not load reports.");
        return;
      }
      setListError(null);
      setReports(result.data.items ?? []);
      setTotal(result.data.total);
      setCounts(result.data.counts);
      setPage(1);
    });
    return () => {
      active = false;
    };
  }, [tab, reload]);

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setLoading(true);
    setSelectedId(null);
    setNotice(null);
    setTab(next);
  };

  const showMore = async () => {
    setLoading(true);
    const next = page + 1;
    const result = await adminApi.listReports({ status: tab, page: next, limit: PAGE_SIZE });
    setLoading(false);
    if (!result.ok || !result.data) {
      setListError(result.error || "Could not load more reports.");
      return;
    }
    const seen = new Set(reports.map((r) => r.id));
    setReports([...reports, ...(result.data.items ?? []).filter((r) => !seen.has(r.id))]);
    setTotal(result.data.total);
    setCounts(result.data.counts);
    setPage(next);
  };

  const detailRef = useRef<HTMLElement>(null);
  // On a phone the detail sits under the list: bring it into view when one is picked.
  const showDetail = () => {
    if (window.matchMedia("(max-width: 1023px)").matches) {
      window.requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  const select = (id: string) => {
    setSelectedId(id);
    showDetail();
    setNotes("");
    setActionError(null);
    setNotice(null);
  };

  const selected = reports.find((r) => r.id === selectedId) ?? null;
  const notesOk = notes.trim().length >= MIN_NOTES;

  const act = (action: ReportAction) => {
    if (!selected || !notesOk) return;
    setConfirming(action);
  };

  const carryOut = async (action: ReportAction) => {
    if (!selected || !notesOk) return;
    setBusy(true);
    setActionError(null);
    const result = await adminApi.resolveReport(selected.id, action, notes.trim());
    setBusy(false);
    if (!result.ok || !result.data) {
      setActionError(result.error || "Could not save that. Try again.");
      return;
    }
    const others = result.data.alsoResolved;
    setNotice(
      `${OUTCOME_LABELS[result.data.report.outcome ?? ""] ?? "Done"}.` +
        (others > 0 ? ` ${others} other open report${others === 1 ? "" : "s"} closed with it.` : "") +
        " The reporter has been told it was reviewed."
    );
    setSelectedId(null);
    setNotes("");
    setLoading(true);
    setReload((n) => n + 1);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px] items-start">
      <section className="border border-ink/15 bg-surface rounded-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-faint p-4">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => switchTab(t.value)}
              aria-pressed={tab === t.value}
              className={cn(
                pill,
                "inline-flex items-center gap-2",
                tab === t.value ? "bg-ink text-white" : "border border-ink/15 text-ink/70 hover:border-ink"
              )}
            >
              {t.label}
              <span
                className={cn(
                  "rounded-full px-1.5 text-caption",
                  tab === t.value ? "bg-white/20" : t.value === "open" && counts.open > 0 ? "bg-accent-orange/15 text-accent-orange" : "bg-surface-muted"
                )}
              >
                {counts[t.value]}
              </span>
            </button>
          ))}
        </div>

        {notice && (
          <p role="status" className="flex items-center gap-2 border-b border-ink-faint bg-trust/10 px-4 py-3 text-xs text-trust-strong">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {notice}
          </p>
        )}
        {listError && <p className="px-4 py-3 text-xs text-state-error-strong">{listError}</p>}

        {!loading && reports.length === 0 && !listError ? (
          <p className="px-4 py-12 text-center text-sm text-ink/60">
            {tab === "open" ? "No open reports. Nothing waiting." : "Nothing here yet."}
          </p>
        ) : (
          <ul className="divide-y divide-ink-faint">
            {reports.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => select(r.id)}
                  aria-current={r.id === selectedId}
                  className={cn(
                    "w-full text-left px-4 py-3 space-y-1 hover:bg-surface-muted transition-colors",
                    r.id === selectedId && "bg-surface-muted"
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn(badge, "bg-surface-muted text-ink/70")}>
                      {TARGET_LABELS[r.targetType] ?? "Report"}
                    </span>
                    <span className={cn(badge, "bg-state-error/10 text-state-error-strong")}>
                      {CATEGORY_LABELS[r.category ?? ""] ?? "Report"}
                    </span>
                    {r.status === "open" && r.openReportsOnUser > 1 && (
                      <span className={cn(badge, "bg-accent-orange/15 text-accent-orange")}>
                        {r.openReportsOnUser} open on this account
                      </span>
                    )}
                    {r.outcome && (
                      <span className={cn(badge, "bg-trust/15 text-trust-strong")}>{OUTCOME_LABELS[r.outcome]}</span>
                    )}
                  </div>
                  <p className="font-semibold text-sm text-ink truncate">
                    {r.targetName || "Unknown"}
                    {r.targetType === "listing" && r.targetUserName && (
                      <span className="font-normal text-ink/60"> · {r.targetUserName}</span>
                    )}
                  </p>
                  <p className="text-xs text-ink/70 line-clamp-2">{r.reason}</p>
                  <p className="text-meta text-ink/50">
                    {formatDate(r.createdAt)} · from {r.reporterName || "a user"}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}

        {reports.length < total && (
          <div className="border-t border-ink-faint p-4">
            <button type="button" onClick={() => void showMore()} disabled={loading} className={cn(pill, "border border-ink/15")}>
              Show more ({total - reports.length})
            </button>
          </div>
        )}
      </section>

      <section ref={detailRef} className="scroll-mt-20 border border-ink/15 bg-surface rounded-card p-5 space-y-5 lg:sticky lg:top-24">
        {!selected ? (
          <p className="text-sm text-ink/60">Pick a report to read it and decide what to do.</p>
        ) : (
          <>
            <div className="space-y-1">
              <span className="label block">
                {`Reported ${(TARGET_LABELS[selected.targetType] ?? "account").toLowerCase()}`}
              </span>
              <h2 className="font-primary text-lg font-bold tracking-[-0.02em] text-ink break-words">
                {selected.targetName || "Unknown"}
              </h2>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {selected.targetType === "listing" && (
                  <Link
                    href={`/gadget/${selected.targetId}`}
                    target="_blank"
                    className="inline-flex items-center gap-1 text-ink/70 hover:text-accent-orange"
                  >
                    View listing <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                )}
                {selected.targetUserId && (
                  <Link
                    href={`/admin/users?q=${encodeURIComponent(selected.targetUserId)}`}
                    className="inline-flex items-center gap-1 text-ink/70 hover:text-accent-orange"
                  >
                    Open account <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <Detail label="What's wrong" value={CATEGORY_LABELS[selected.category ?? ""] ?? "Not given"} />
              <Detail label="Reported" value={formatDate(selected.createdAt)} />
              <Detail label="From" value={`${selected.reporterName || "Unknown"}${selected.reporterEmail ? ` (${selected.reporterEmail})` : ""}`} />
              <Detail
                label={selected.targetType === "listing" ? "Seller" : selected.targetType === "review" ? "Written by" : "Account"}
                value={`${selected.targetUserName || "Unknown"}${selected.targetUserEmail ? ` (${selected.targetUserEmail})` : ""}`}
              />
              {selected.targetType === "listing" && (
                <Detail
                  label="Listing now"
                  value={
                    selected.listingTakenDown
                      ? "Taken down"
                      : `${LISTING_STATUS[selected.listingStatus ?? ""] ?? "Unknown"}${selected.listingPrice ? ` · ${formatNaira(selected.listingPrice)}` : ""}`
                  }
                />
              )}
              <Detail label="Account" value={selected.targetUserSuspended ? "Suspended" : "Active"} />
              <Detail label="Open reports on account" value={String(selected.openReportsOnUser)} />
            </dl>

            {selected.review && (
              <div className="space-y-1.5">
                <h3 className="label block">
                  The review{selected.reviewSellerName ? ` of ${selected.reviewSellerName}` : ""}
                </h3>
                <div className="border-l-2 border-ink/15 pl-3 space-y-1.5 text-sm text-ink">
                  <p className="font-mono text-xs">
                    {"★".repeat(selected.review.rating)}
                    {"☆".repeat(5 - selected.review.rating)} · {formatDate(selected.review.createdAt)}
                    {selected.review.item ? ` · ${selected.review.item}` : ""}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{selected.review.comment || <em className="text-ink/55">No comment</em>}</p>
                  {selected.review.reply && (
                    <p className="text-xs text-ink/75 whitespace-pre-wrap break-words">
                      <span className="font-bold">Seller&apos;s answer:</span> {selected.review.reply}
                    </p>
                  )}
                  {selected.review.hiddenAt && (
                    <p className="text-xs text-state-warning-strong">
                      Hidden {formatDate(selected.review.hiddenAt)}: {selected.review.hiddenReason}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div>
              <h3 className="label block mb-1.5">What they said</h3>
              <p className="text-sm text-ink whitespace-pre-wrap break-words border-l-2 border-ink/15 pl-3">{selected.reason}</p>
            </div>

            {selected.status !== "open" ? (
              <div className="border-t border-ink-faint pt-4 space-y-1 text-xs">
                <p>
                  <span className="font-bold text-ink">{OUTCOME_LABELS[selected.outcome ?? ""] ?? selected.status}</span>{" "}
                  <span className="text-ink/60">
                    {formatDate(selected.reviewedAt)} by {selected.reviewedByName || "an admin"}
                  </span>
                </p>
                {selected.resolutionNotes && <p className="text-ink/80">{selected.resolutionNotes}</p>}
              </div>
            ) : (
              <div className="border-t border-ink-faint pt-4 space-y-3">
                <h3 className="font-primary text-sm font-bold text-ink">Decide</h3>
                <p className="text-xs text-ink/65">
                  Your notes are kept with the report. If you take the listing down or suspend the account, its owner is
                  emailed them as the reason, so write them for that person to read. Hiding a review emails nobody. The
                  reporter only hears that their report was reviewed.
                </p>
                {selected.listingStatus === "locked" && (
                  <p className="flex gap-2 text-xs text-state-warning-strong">
                    <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      A buyer has an open order on this listing, so it can&apos;t be taken down yet. Settle the order from
                      the dispute desk, or suspend the account.
                    </span>
                  </p>
                )}
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  aria-label="Your notes"
                  placeholder="e.g. The IMEI in the photos is on the stolen-phone list."
                  className={cn(field, "w-full h-auto py-2")}
                />
                {!notesOk && <p className="text-meta text-ink/55">At least {MIN_NOTES} characters</p>}
                <div className="flex flex-wrap gap-2">
                  {selected.targetType === "review" && selected.review && !selected.review.hiddenAt && (
                    <button
                      type="button"
                      disabled={busy || !notesOk}
                      onClick={() => act("hide_review")}
                      className={cn(pill, "inline-flex items-center gap-1.5 bg-state-error-strong text-white")}
                    >
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      {ACTIONS.hide_review.label}
                    </button>
                  )}
                  {selected.targetType === "listing" && !selected.listingTakenDown && (
                    <button
                      type="button"
                      disabled={busy || !notesOk || selected.listingStatus === "locked" || selected.listingStatus === "sold"}
                      onClick={() => act("remove_listing")}
                      className={cn(pill, "inline-flex items-center gap-1.5 bg-state-error-strong text-white")}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {ACTIONS.remove_listing.label}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || !notesOk}
                    onClick={() => act("suspend_user")}
                    className={cn(pill, "inline-flex items-center gap-1.5 bg-state-error-strong text-white")}
                  >
                    <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                    {selected.targetUserSuspended ? "Close as suspended" : ACTIONS.suspend_user.label}
                  </button>
                  <button
                    type="button"
                    disabled={busy || !notesOk}
                    onClick={() => act("resolve")}
                    className={cn(pill, "inline-flex items-center gap-1.5 bg-ink text-white")}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {ACTIONS.resolve.label}
                  </button>
                  <button
                    type="button"
                    disabled={busy || !notesOk}
                    onClick={() => act("dismiss")}
                    className={cn(pill, "inline-flex items-center gap-1.5 border border-ink/15 text-ink")}
                  >
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    {ACTIONS.dismiss.label}
                  </button>
                </div>
                {actionError && (
                  <p role="alert" className="text-xs text-state-error-strong">
                    {actionError}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </section>
      {selected && confirming && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(null);
          }}
          {...splitQuestion(ACTIONS[confirming].confirm(selected))}
          confirmLabel={
            confirming === "suspend_user" && selected.targetUserSuspended ? "Close as suspended" : ACTIONS[confirming].label
          }
          tone={confirming === "dismiss" || confirming === "resolve" ? "default" : "danger"}
          onConfirm={() => carryOut(confirming)}
        />
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink/55">{label}</dt>
      <dd className="text-ink break-words">{value}</dd>
    </div>
  );
}

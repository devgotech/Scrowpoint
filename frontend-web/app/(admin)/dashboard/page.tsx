"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Banknote, BellRing, CheckCircle2, Flag, LifeBuoy, ListChecks, Mail, Scale, ScrollText, Users } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import {
  DisputeQueueDataTable,
  type DisputeQueueRecord,
} from "@/components/admin/DisputeQueueDataTable";
import {
  KYCManualApprovalQueue,
  type KYCDecision,
  type PendingKYCRecord,
} from "@/components/admin/KYCManualApprovalQueue";
import { adminApi, adminSupportApi } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";
import { MediatorInvitationPanel } from "@/components/admin/MediatorInvitationPanel";
import { StaffManagementPanel } from "@/components/admin/StaffManagementPanel";
import { AdminIdentityPanel } from "@/components/admin/AdminIdentityPanel";
import { AdminSummaryStrip } from "@/components/admin/AdminSummaryStrip";
import { useQueueWatch, type QueueChanges } from "@/components/admin/useQueueWatch";

/**
 * Screen: Dispute Triage & Pending KYC (Phase 6 §2)
 * Route: app/(admin)/dashboard/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 */

export interface AdminDashboardPageProps {
  onSelectCase?: (caseId: string) => void;
  onNavigateHome?: () => void;
}

export default function AdminDashboardPage({
  onSelectCase,
  onNavigateHome,
}: AdminDashboardPageProps) {
  const router = useRouter();
  const { isAdmin, isMediator, isSeniorMediator, user: me } = useAuth();
  const [kycActionNotice, setKycActionNotice] = useState<string | null>(null);
  const [disputeCases, setDisputeCases] = useState<DisputeQueueRecord[]>([]);
  const [pendingKyc, setPendingKyc] = useState<PendingKYCRecord[] | null>(null);
  const [openSupportTickets, setOpenSupportTickets] = useState<number | null>(null);
  const [moneyAttention, setMoneyAttention] = useState<number | null>(null);
  // Bumped after each invitation so the staff list reloads and shows it.
  const [staffRefresh, setStaffRefresh] = useState(0);

  // Set when a queue can't be loaded, so a failure never looks like an empty
  // queue. Admins must never see or act on placeholder records.
  const [disputesFailed, setDisputesFailed] = useState(false);
  const [kycFailed, setKycFailed] = useState(false);

  const loadDisputes = useCallback(async () => {
    const res = await adminApi.listDisputes({ status: "active", limit: 100 });
    const items = res.data?.items;
    if (!res.ok || !Array.isArray(items)) {
      setDisputesFailed(true);
      return;
    }
    setDisputesFailed(false);
    const mapped: DisputeQueueRecord[] = items.map((d) => ({
      id: d.id,
      orderId: d.orderId,
      gadget: d.summary?.gadget || "Gadget",
      issue: d.summary?.issue || d.issueType,
      buyerNotes: d.buyerNotes || undefined,
      buyerName: d.summary?.buyerName || "Buyer",
      sellerName: d.summary?.sellerName || "Seller",
      currency: d.summary?.currency || "NGN",
      amountHeld: d.summary?.amountHeld ?? 0,
      stage: d.summary?.stage || d.status,
      waitingOn: d.summary?.waitingOn,
      flags: d.summary?.flags,
      needsSenior: d.summary?.needsSenior,
      dueAt: d.summary?.dueAt,
      openedAt: d.createdAt || new Date(0).toISOString(),
      assigneeName: d.summary?.assigneeName,
    }));
    setDisputeCases(mapped);
  }, []);

  const loadSupportCount = useCallback(async () => {
    const res = await adminSupportApi.list("open");
    if (res.ok && res.data) setOpenSupportTickets(res.data.tickets?.length ?? 0);
  }, []);

  const loadMoneyCount = useCallback(async () => {
    const res = await adminApi.listMoney();
    if (res.ok && res.data) setMoneyAttention(res.data.counts.needsAttention);
  }, []);

  const loadKyc = useCallback(async () => {
    const res = await adminApi.listPendingKYC();
    if (!res.ok || !Array.isArray(res.data)) {
      setKycFailed(true);
      return;
    }
    setKycFailed(false);
    setPendingKyc(
      res.data.map((review) => ({
        id: review.id,
        userName: review.fullName || review.email,
        userEmail: review.email,
        docType: review.idType || "Identity document",
        submittedAt: new Date(review.submittedAt).toLocaleString("en-NG"),
        status: review.status,
        source: review.source,
        flagReason: review.reason,
        phone: review.phone,
        location: review.location,
        accountCreatedAt: review.accountCreatedAt
          ? new Date(review.accountCreatedAt).toLocaleDateString("en-NG", { dateStyle: "medium" })
          : undefined,
        legalName: review.legalName,
        recoveryCheck: review.recoveryCheck,
        smileJobId: review.smileJobId,
        verifiedName: review.verifiedName,
        dateOfBirth: review.dateOfBirth,
        idNumberLast4: review.idNumberLast4,
        documentUrl: review.documentUrl,
        selfieUrl: review.selfieUrl,
        previousAttempts: review.previousAttempts,
        previousRejections: review.previousRejections,
        isOwn: Boolean(me?.id) && review.userId === me?.id,
      }))
    );
  }, [me?.id]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadDisputes();
      if (isAdmin) {
        void loadSupportCount();
        void loadMoneyCount();
        void loadKyc();
      }
    }, 0);
    return () => window.clearTimeout(t);
  }, [isAdmin, loadDisputes, loadSupportCount, loadMoneyCount, loadKyc]);

  // Live updates: a cheap check every 15-60 s while the tab is open. Counts
  // update on their own; changed lists wait for "Show updates" so rows never
  // move under the admin's cursor.
  const [identityRefresh, setIdentityRefresh] = useState(0);
  // The summary reloads when staff or identity queues change on this page.
  const summaryRefresh = staffRefresh + identityRefresh;

  const reloadQueues = useCallback(
    (names: string[]) => {
      if (names.includes("disputes")) void loadDisputes();
      if (names.includes("kyc")) void loadKyc();
      if (names.includes("support")) void loadSupportCount();
      if (names.includes("money")) void loadMoneyCount();
      if (names.some((n) => IDENTITY_QUEUES.includes(n))) setIdentityRefresh((n) => n + 1);
    },
    [loadDisputes, loadKyc, loadSupportCount, loadMoneyCount]
  );

  // The support and payout counts are numbers, not lists: they update without asking.
  const { changes, paused, accept, resync } = useQueueWatch(isAdmin || isMediator, {
    quiet: ["support", "money"],
    onQuietChange: reloadQueues,
  });

  const pendingUpdates = describeChanges(changes);
  const showUpdates = () => reloadQueues(accept());

  // The queue removes a row only when this resolves ok; errors show on the row.
  const handleReviewKyc = async (id: string, decision: KYCDecision) => {
    const record = pendingKyc?.find((item) => item.id === id);
    const who = record?.userName ?? "this applicant";
    const result = await adminApi.reviewKYC(id, decision);
    if (!result.ok) {
      return { ok: false, error: `Not saved: ${result.error || "request failed"}` };
    }
    void resync(["kyc"]);
    setKycActionNotice(
      decision.approve
        ? `Approved identity verification for ${who}. They've been emailed.`
        : `Rejected identity verification for ${who}. They've been emailed the reason and can try again.`
    );
    return { ok: true };
  };

  const handleSelectCase = (caseId: string) => {
    if (onSelectCase) {
      onSelectCase(caseId);
      return;
    }
    router.push(`/admin/disputes/${encodeURIComponent(caseId)}`);
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-8">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-ink-faint">
            <div>
              <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-2">
                <Link
                  href="/marketplace"
                  onClick={onNavigateHome}
                  className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Marketplace</span>
                </Link>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="font-bold text-ink">
                  Admin Moderation
                </span>
              </div>
              <h1 className="font-primary text-3xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                {isSeniorMediator
                  ? "SENIOR MEDIATION DESK"
                  : isMediator
                  ? "MEDIATION DESK"
                  : "SENIOR MEDIATION & COMPLIANCE DESK"}
                <span className="text-accent-orange">.</span>
              </h1>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                {isSeniorMediator
                  ? "The whole dispute queue: assign cases, take escalated and flagged ones, approve big rulings and decide appeals."
                  : isMediator
                  ? "Review evidence and resolve assigned customer disputes."
                  : "Execute binding arbitration, review disputes, and clear manual SmileID identity verifications."}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 font-mono text-caption uppercase tracking-wider text-ink/70"
                title={
                  paused
                    ? "Live updates stopped. Reload the page to start them again."
                    : "New items are checked for every few seconds while this tab is open."
                }
              >
                <span
                  aria-hidden="true"
                  className={paused ? "h-2 w-2 rounded-full bg-ink/30" : "h-2 w-2 rounded-full bg-trust animate-pulse"}
                />
                {paused ? "Updates paused" : "Live"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ink text-white px-4 py-1.5 font-mono text-caption font-bold uppercase tracking-wider">
                <Scale className="h-3.5 w-3.5 text-trust" />
                <span>Arbitration Officers Active</span>
              </span>
            </div>
          </div>

          {pendingUpdates.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="sticky top-2 z-20 border border-accent-orange/40 bg-surface shadow-sm p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-card"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                <BellRing className="h-4 w-4 text-accent-orange shrink-0" />
                {pendingUpdates.join(" · ")}
              </span>
              <button
                type="button"
                onClick={showUpdates}
                className="self-start sm:self-auto rounded-full bg-ink text-white px-4 py-1.5 font-mono text-caption font-bold uppercase tracking-wider hover:bg-accent-orange transition-colors"
              >
                Show updates
              </button>
            </div>
          )}

          {kycActionNotice && (
            <div className="border border-trust-strong/30 bg-trust/10 p-4 flex items-center justify-between text-xs font-mono text-trust-strong font-bold">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-trust-strong" />
                <span>{kycActionNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setKycActionNotice(null)}
                className="uppercase tracking-wider underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {isAdmin && <AdminSummaryStrip refreshKey={summaryRefresh} />}

          {/* Dispute Queue */}
          {disputesFailed ? (
            <QueueError
              message="We couldn't load the dispute queue."
              onRetry={() => void loadDisputes()}
            />
          ) : (
            <DisputeQueueDataTable
              cases={disputeCases}
              onSelectCase={handleSelectCase}
            />
          )}

          {isAdmin && (
            <Link
              href="/admin/support"
              className="flex items-center justify-between gap-4 border border-ink/15 bg-surface rounded-card p-4 hover:border-ink transition-colors"
            >
              <span className="flex items-center gap-2 font-semibold text-sm">
                <LifeBuoy className="h-4 w-4 text-trust-strong" />
                Support inbox
                {openSupportTickets !== null && (
                  <span className="font-mono text-xs text-accent-orange">
                    {openSupportTickets} waiting on us
                  </span>
                )}
              </span>
              <span className="text-xs font-mono uppercase tracking-wider text-ink/60">Open →</span>
            </Link>
          )}

          {isAdmin && (
            <Link
              href="/admin/users"
              className="flex items-center justify-between gap-4 border border-ink/15 bg-surface rounded-card p-4 hover:border-ink transition-colors"
            >
              <span className="flex items-center gap-2 font-semibold text-sm">
                <Users className="h-4 w-4 text-trust-strong" />
                Users
                <span className="font-normal text-xs text-ink/60">Find, suspend and reinstate accounts</span>
              </span>
              <span className="text-xs font-mono uppercase tracking-wider text-ink/60">Open →</span>
            </Link>
          )}

          {isAdmin && (
            <Link
              href="/admin/reports"
              className="flex items-center justify-between gap-4 border border-ink/15 bg-surface rounded-card p-4 hover:border-ink transition-colors"
            >
              <span className="flex items-center gap-2 font-semibold text-sm">
                <Flag className="h-4 w-4 text-state-error" />
                Reports
                <span className="font-normal text-xs text-ink/60">Listings and accounts people reported</span>
              </span>
              <span className="text-xs font-mono uppercase tracking-wider text-ink/60">Open →</span>
            </Link>
          )}

          {isAdmin && (
            <Link
              href="/admin/payouts"
              className="flex items-center justify-between gap-4 border border-ink/15 bg-surface rounded-card p-4 hover:border-ink transition-colors"
            >
              <span className="flex items-center gap-2 font-semibold text-sm">
                <Banknote className="h-4 w-4 text-trust-strong" />
                Payouts &amp; refunds
                {moneyAttention !== null && (
                  <span className={moneyAttention > 0 ? "font-mono text-xs text-state-error-strong" : "font-mono text-xs text-ink/50"}>
                    {moneyAttention > 0 ? `${moneyAttention} need attention` : "all on track"}
                  </span>
                )}
              </span>
              <span className="text-xs font-mono uppercase tracking-wider text-ink/60">Open →</span>
            </Link>
          )}

          {isAdmin && (
            <Link
              href="/admin/waitlist"
              className="flex items-center justify-between gap-4 border border-ink/15 bg-surface rounded-card p-4 hover:border-ink transition-colors"
            >
              <span className="flex items-center gap-2 font-semibold text-sm">
                <ListChecks className="h-4 w-4 text-trust-strong" />
                Waitlist
              </span>
              <span className="text-xs font-mono uppercase tracking-wider text-ink/60">Open →</span>
            </Link>
          )}

          {isAdmin && (
            <Link
              href="/admin/emails"
              className="flex items-center justify-between gap-4 border border-ink/15 bg-surface rounded-card p-4 hover:border-ink transition-colors"
            >
              <span className="flex items-center gap-2 font-semibold text-sm">
                <Mail className="h-4 w-4 text-trust-strong" />
                Emails
                <span className="font-normal text-xs text-ink/60">Delivered, bounced and blocked addresses</span>
              </span>
              <span className="text-xs font-mono uppercase tracking-wider text-ink/60">Open →</span>
            </Link>
          )}

          {isAdmin && (
            <Link
              href="/admin/audit"
              className="flex items-center justify-between gap-4 border border-ink/15 bg-surface rounded-card p-4 hover:border-ink transition-colors"
            >
              <span className="flex items-center gap-2 font-semibold text-sm">
                <ScrollText className="h-4 w-4 text-trust-strong" />
                Audit log
                <span className="font-normal text-xs text-ink/60">Who did what with money and access</span>
              </span>
              <span className="text-xs font-mono uppercase tracking-wider text-ink/60">Open →</span>
            </Link>
          )}

          {isAdmin && <MediatorInvitationPanel onInvited={() => setStaffRefresh((n) => n + 1)} />}

          {isAdmin && <StaffManagementPanel refreshKey={staffRefresh} />}

          {isAdmin && kycFailed && (
            <QueueError
              message="We couldn't load the identity checks."
              onRetry={() => void loadKyc()}
            />
          )}

          {isAdmin && !kycFailed && (
            <KYCManualApprovalQueue
              key={pendingKyc === null ? "loading" : "loaded"}
              items={pendingKyc ?? NO_KYC}
              onDecide={handleReviewKyc}
            />
          )}

          {isAdmin && (
            <AdminIdentityPanel
              refreshKey={identityRefresh}
              onChanged={() => void resync(IDENTITY_QUEUES)}
            />
          )}
        </div>
      </main>

      {/* Strategy 3: Compact Utility Bar for Admin Operations */}
      <DashboardUtilityBar />
    </div>
  );
}

const NO_KYC: PendingKYCRecord[] = [];

/** Shown in place of a queue that failed to load. Never sample rows. */
function QueueError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="border border-state-error/30 bg-state-error/10 rounded-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <span className="text-sm font-semibold text-state-error-strong">
        {message} Check your connection and try again.
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="self-start sm:self-auto rounded-full bg-ink text-white px-4 py-1.5 font-mono text-caption font-bold uppercase tracking-wider hover:bg-accent-orange transition-colors"
      >
        Try again
      </button>
    </div>
  );
}

/** Queues shown in the identity panel (payout accounts, businesses, recoveries). */
const IDENTITY_QUEUES = ["payoutAccounts", "businesses", "recoveries"];

const QUEUE_LABELS: Record<string, [string, string]> = {
  disputes: ["dispute", "disputes"],
  kyc: ["identity check", "identity checks"],
  payoutAccounts: ["payout account to review", "payout accounts to review"],
  businesses: ["business check", "business checks"],
  recoveries: ["recovery request", "recovery requests"],
};

/** "2 new disputes", or "Identity checks updated" when items left or changed. */
function describeChanges(changes: QueueChanges): string[] {
  const out: string[] = [];
  for (const [name, [one, many]] of Object.entries(QUEUE_LABELS)) {
    const change = changes[name];
    if (!change) continue;
    const added = change.now - change.before;
    if (added > 0) {
      out.push(`${added} new ${added === 1 ? one : many}`);
    } else {
      out.push(`${many.charAt(0).toUpperCase()}${many.slice(1)} updated`);
    }
  }
  return out;
}

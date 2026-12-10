"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { adminApi, type AuditEntryDTO, type AuditQuery, type StaffMemberDTO } from "@/lib/api";

/** Each action in words. */
export const ACTION_LABELS: Record<string, string> = {
  "dispute.ruled": "Ruled on a dispute",
  "dispute.ruling_proposed": "Proposed a ruling for a senior to approve",
  "dispute.ruling_approved": "Approved a proposed ruling",
  "dispute.ruling_sent_back": "Sent a proposed ruling back",
  "appeal.upheld": "Turned down an appeal (ruling stands)",
  "appeal.overturned": "Accepted an appeal (new ruling)",
  "return_cost.decided": "Decided a return-cost claim",
  "return_cost.waived": "Waived a return cost",
  "payout.retried": "Retried a payout",
  "refund.retried": "Retried a refund",
  "credit.granted": "Gave an account credit",
  "credit.cancelled": "Cancelled an account credit",
  "identity.reviewed": "Reviewed an identity check",
  "identity.reverify_requested": "Asked for an identity check again",
  "payout_account.reviewed": "Reviewed a payout bank account",
  "business.reviewed": "Reviewed a business verification",
  "recovery.reviewed": "Reviewed an account recovery request",
  "account.suspended": "Suspended an account",
  "account.reinstated": "Reinstated an account",
  "staff.invited": "Invited a staff member",
  "staff.invitation_revoked": "Cancelled a staff invitation",
  "staff.deactivated": "Deactivated a staff member",
  "staff.reactivated": "Reactivated a staff member",
  "staff.ruling_limit_set": "Changed a mediator's ruling limit",
  "report.resolved": "Acted on a report",
  "report.dismissed": "Dismissed a report",
  "email.unblocked": "Unblocked an email address",
};

const GROUPS: { value: string; label: string }[] = [
  { value: "", label: "Everything" },
  { value: "dispute", label: "Rulings" },
  { value: "appeal", label: "Appeals" },
  { value: "payout", label: "Payouts" },
  { value: "refund", label: "Refunds" },
  { value: "return_cost", label: "Return costs" },
  { value: "credit", label: "Credits" },
  { value: "identity", label: "Identity checks" },
  { value: "payout_account", label: "Bank accounts" },
  { value: "account", label: "Suspensions" },
  { value: "staff", label: "Staff" },
  { value: "report", label: "Reports" },
];

const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  senior_mediator: "Senior mediator",
  mediator: "Mediator",
  support: "Support",
};

/** Detail field names in words; anything else is shown as sent. */
const FIELD_LABELS: Record<string, string> = {
  outcome: "Outcome",
  notes: "Notes",
  note: "Note",
  reason: "Reason",
  refundAmount: "Refund",
  refundFee: "Refund our fee",
  amount: "Amount",
  approve: "Approved",
  uphold: "Ruling kept",
  role: "Role",
  rulingLimit: "Ruling limit",
  email: "Email",
  assigneeId: "Assigned to",
  decision: "Decision",
  status: "Status",
};

const MONEY_FIELDS = new Set(["refundAmount", "amount", "rulingLimit"]);

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

function showValue(key: string, value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    return MONEY_FIELDS.has(key)
      ? new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(value)
      : value.toLocaleString("en-NG");
  }
  if (Array.isArray(value)) return value.map((v) => String(v)).join(", ");
  return String(value ?? "").replace(/_/g, " ");
}

/** Where to look at the record an entry is about, when it has a page. */
function targetLink(e: AuditEntryDTO): string | null {
  if (!e.targetId) return null;
  if (e.targetType === "dispute") return `/admin/disputes/${e.targetId}`;
  return null;
}

/** Admin-only: who did what with money and access. */
export function AuditLogScreen() {
  const [filters, setFilters] = useState<AuditQuery>({});
  const [entries, setEntries] = useState<AuditEntryDTO[]>([]);
  const [nextBefore, setNextBefore] = useState<string | undefined>();
  const [staff, setStaff] = useState<StaffMemberDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi.listStaff().then((result) => {
      if (result.ok && result.data) setStaff(result.data.staff);
    });
  }, []);

  useEffect(() => {
    let active = true;
    adminApi.listAudit({ ...filters, limit: 50 }).then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.ok && result.data) {
        setEntries(result.data.entries);
        setNextBefore(result.data.nextBefore);
        setError(null);
      } else {
        setError(result.error || "Could not load the audit log.");
      }
    });
    return () => {
      active = false;
    };
  }, [filters]);

  const loadMore = useCallback(async () => {
    if (!nextBefore) return;
    setLoading(true);
    const result = await adminApi.listAudit({ ...filters, before: nextBefore, limit: 50 });
    setLoading(false);
    if (result.ok && result.data) {
      setEntries((current) => [...current, ...result.data!.entries]);
      setNextBefore(result.data.nextBefore);
    } else {
      setError(result.error || "Could not load more.");
    }
  }, [filters, nextBefore]);

  const setFilter = (key: keyof AuditQuery, value: string) => {
    setLoading(true);
    setFilters((current) => ({ ...current, [key]: value || undefined }));
  };

  const field = "h-9 border border-ink/15 bg-surface px-2 text-xs text-ink rounded-ui focus:border-ink focus:outline-none";

  return (
    <div className="space-y-5">
      <AdminPageHeading
        title="Audit log"
        description="Who did what with money and access, and what they entered. Entries can't be edited or deleted."
      />
      <p className="text-sm text-ink-medium">
        Covers every ruling, appeal decision, payout and refund retry, credit, identity and bank-account review,
        suspension, staff change and report outcome. Support chats and case steps have their own history on the ticket
        and the case.
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block font-mono text-caption uppercase tracking-wider text-ink/60">What</span>
          <select className={field} value={filters.action ?? ""} onChange={(e) => setFilter("action", e.target.value)}>
            {GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block font-mono text-caption uppercase tracking-wider text-ink/60">Who</span>
          <select className={field} value={filters.actor ?? ""} onChange={(e) => setFilter("actor", e.target.value)}>
            <option value="">Anyone</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({ROLE_LABELS[s.role] ?? s.role})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block font-mono text-caption uppercase tracking-wider text-ink/60">From</span>
          <input type="date" className={field} value={filters.from ?? ""} onChange={(e) => setFilter("from", e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="block font-mono text-caption uppercase tracking-wider text-ink/60">To</span>
          <input type="date" className={field} value={filters.to ?? ""} onChange={(e) => setFilter("to", e.target.value)} />
        </label>
        <label className="space-y-1 flex-1 min-w-48">
          <span className="block font-mono text-caption uppercase tracking-wider text-ink/60">Record ID or email</span>
          <input
            className={`${field} w-full`}
            placeholder="A dispute, payout or user ID, or an email"
            defaultValue={filters.target ?? ""}
            onKeyDown={(e) => {
              if (e.key === "Enter") setFilter("target", (e.target as HTMLInputElement).value.trim());
            }}
            onBlur={(e) => {
              if (e.target.value.trim() !== (filters.target ?? "")) setFilter("target", e.target.value.trim());
            }}
          />
        </label>
      </div>

      {error && (
        <p role="alert" className="text-xs text-state-error-strong">
          {error}
        </p>
      )}

      <ul className="divide-y divide-ink-faint border border-ink-faint bg-surface rounded-card">
        {!loading && entries.length === 0 && !error && (
          <li className="p-4 text-xs text-ink/60">Nothing recorded for these filters yet.</li>
        )}
        {entries.map((e) => {
          const link = targetLink(e);
          const details = Object.entries(e.details ?? {});
          return (
            <li key={e.id} className="p-4 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-mono text-xs text-ink/55 w-40 shrink-0">{when(e.at)}</span>
                <span className="text-sm font-semibold text-ink">{ACTION_LABELS[e.action] ?? e.action}</span>
                <span className="text-xs text-ink/70">
                  by {e.actorName || "Unknown"} ({ROLE_LABELS[e.actorRole] ?? e.actorRole})
                </span>
              </div>
              {e.targetId && (
                <p className="text-xs text-ink/65 sm:pl-[10.75rem]">
                  {link ? (
                    <Link href={link} className="font-mono underline hover:text-ink">
                      {e.targetType} {e.targetId.slice(0, 8)}
                    </Link>
                  ) : (
                    <span className="font-mono">
                      {e.targetType?.replace(/_/g, " ")} {e.targetId.includes("@") ? e.targetId : e.targetId.slice(0, 8)}
                    </span>
                  )}
                </p>
              )}
              {details.length > 0 && (
                <dl className="text-xs text-ink/75 sm:pl-[10.75rem] grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  {details.map(([key, value]) => (
                    <React.Fragment key={key}>
                      <dt className="text-ink/55">{FIELD_LABELS[key] ?? key}</dt>
                      <dd className="break-words">{showValue(key, value)}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
            </li>
          );
        })}
        {loading && (
          <li className="p-4 text-xs text-ink/60 flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Loading…
          </li>
        )}
      </ul>

      {nextBefore && !loading && (
        <Button variant="outline" onClick={() => void loadMore()}>
          Load older entries
        </Button>
      )}
    </div>
  );
}

export default AuditLogScreen;

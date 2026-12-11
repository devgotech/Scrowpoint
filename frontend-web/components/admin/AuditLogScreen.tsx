"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { ShowMore } from "@/components/admin/list/parts";
import { formatMoney, formatWhen } from "@/components/admin/list/format";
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

function showValue(key: string, value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") {
    return MONEY_FIELDS.has(key)
      ? formatMoney(value)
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

const who = (e: AuditEntryDTO) => `${e.actorName || "Unknown"} (${ROLE_LABELS[e.actorRole] ?? e.actorRole})`;

function RecordLink({ e }: { e: AuditEntryDTO }) {
  if (!e.targetId) return <span className="text-ink/65">—</span>;
  const link = targetLink(e);
  if (link) {
    return (
      <Link href={link} className="font-mono text-xs text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink">
        {e.targetType} {e.targetId.slice(0, 8)}
      </Link>
    );
  }
  return (
    <span className="font-mono text-xs text-ink/80">
      {e.targetType?.replace(/_/g, " ")} {e.targetId.includes("@") ? e.targetId : e.targetId.slice(0, 8)}
    </span>
  );
}

/** The action in words, with what the staff member entered under it. */
function Action({ e }: { e: AuditEntryDTO }) {
  const details = Object.entries(e.details ?? {});
  return (
    <>
      <span className="block font-semibold text-ink">{ACTION_LABELS[e.action] ?? e.action}</span>
      {details.length > 0 && (
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-ink/80">
          {details.map(([key, value]) => (
            <React.Fragment key={key}>
              <dt className="text-ink/65">{FIELD_LABELS[key] ?? key}</dt>
              <dd className="break-words">{showValue(key, value)}</dd>
            </React.Fragment>
          ))}
        </dl>
      )}
    </>
  );
}

const COLUMNS: ListColumn<AuditEntryDTO>[] = [
  { key: "time", header: "Time", className: "whitespace-nowrap tabular-nums text-ink/65", cell: (e) => formatWhen(e.at) },
  { key: "action", header: "Action", className: "min-w-64", cell: (e) => <Action e={e} /> },
  { key: "who", header: "Who", cell: who },
  { key: "record", header: "Record", interactive: true, className: "whitespace-nowrap", cell: (e) => <RecordLink e={e} /> },
];

/** Admin-only: who did what with money and access. */
export function AuditLogScreen() {
  const [filters, setFilters] = useState<AuditQuery>({});
  const [entries, setEntries] = useState<AuditEntryDTO[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | undefined>();
  const [staff, setStaff] = useState<StaffMemberDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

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
  }, [filters, reload]);

  const loadMore = useCallback(async () => {
    if (!nextBefore) return;
    setLoading(true);
    const result = await adminApi.listAudit({ ...filters, before: nextBefore, limit: 50 });
    setLoading(false);
    if (result.ok && result.data) {
      setEntries((current) => [...(current ?? []), ...result.data!.entries]);
      setNextBefore(result.data.nextBefore);
    } else {
      setError(result.error || "Could not load more.");
    }
  }, [filters, nextBefore]);

  const setFilter = (key: keyof AuditQuery, value: string) => {
    setLoading(true);
    setFilters((current) => ({ ...current, [key]: value || undefined }));
  };

  return (
    <div className="space-y-5">
      <AdminPageHeading
        title="Audit log"
        description="Who did what with money and access, and what they entered. Entries can't be edited or deleted."
      />
      <p className="text-sm text-ink/65">
        Covers every ruling, appeal decision, payout and refund retry, credit, identity and bank-account review,
        suspension, staff change and report outcome. Support chats and case steps have their own history on the ticket
        and the case.
      </p>

      <AdminList
        label="Audit log entries"
        filters={
          <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.5fr)]">
            <Field label="What">
              <Select value={filters.action ?? ""} onChange={(e) => setFilter("action", e.target.value)}>
                {GROUPS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Who">
              <Select value={filters.actor ?? ""} onChange={(e) => setFilter("actor", e.target.value)}>
                <option value="">Anyone</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({ROLE_LABELS[s.role] ?? s.role})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="From">
              <Input type="date" value={filters.from ?? ""} onChange={(e) => setFilter("from", e.target.value)} />
            </Field>
            <Field label="To">
              <Input type="date" value={filters.to ?? ""} onChange={(e) => setFilter("to", e.target.value)} />
            </Field>
            <Field label="Record ID or email" className="sm:col-span-2 lg:col-span-1">
              <Input
                placeholder="A dispute, payout or user ID, or an email"
                defaultValue={filters.target ?? ""}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setFilter("target", (e.target as HTMLInputElement).value.trim());
                }}
                onBlur={(e) => {
                  if (e.target.value.trim() !== (filters.target ?? "")) setFilter("target", e.target.value.trim());
                }}
              />
            </Field>
          </div>
        }
        rows={entries}
        loading={loading && entries === null}
        refreshing={loading && entries !== null}
        error={error}
        onRetry={() => {
          setLoading(true);
          setReload((n) => n + 1);
        }}
        rowKey={(e) => e.id}
        columns={COLUMNS}
        empty="Nothing recorded for these filters yet."
        footer={nextBefore ? <ShowMore label="Load older entries" loading={loading} onClick={() => void loadMore()} /> : null}
        card={(e) => (
          <>
            <Action e={e} />
            <span className="mt-1 block text-sm text-ink/80">by {who(e)}</span>
            <span className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs tabular-nums text-ink/65">{formatWhen(e.at)}</span>
              <RecordLink e={e} />
            </span>
          </>
        )}
      />
    </div>
  );
}

export default AuditLogScreen;

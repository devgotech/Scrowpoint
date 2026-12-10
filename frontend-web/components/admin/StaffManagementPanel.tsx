"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, UserX, UserCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  adminApi,
  type PendingStaffInvitationDTO,
  type StaffMemberDTO,
} from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";

const STAFF_ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  mediator: "Mediator",
  senior_mediator: "Senior mediator",
  support: "Support agent",
};

const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(amount);

/** A mediator's ruling limit, with a small form to change it. */
function RulingLimit({ member, onSaved }: { member: StaffMemberDTO; onSaved: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(member.rulingLimit ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    const amount = Number(value.replace(/[^0-9.]/g, "")) || 0;
    const result = await adminApi.setRulingLimit(member.id, amount);
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error || "Could not save the limit.");
      return;
    }
    setEditing(false);
    onSaved(`${member.name} can now rule on cases up to ${naira(result.data.staff.rulingLimit ?? amount)}.`);
  };
  if (!editing) {
    return (
      <p className="text-meta text-ink/60">
        Rules up to {naira(member.rulingLimit ?? 0)} ·{" "}
        <button type="button" onClick={() => setEditing(true)} className="underline hover:text-ink">
          Change
        </button>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <label className="sr-only" htmlFor={`limit-${member.id}`}>
        Ruling limit for {member.name}
      </label>
      <input
        id={`limit-${member.id}`}
        inputMode="numeric"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        className="w-32 border border-ink/20 px-2 py-1 text-xs outline-none focus:border-accent-orange"
      />
      <Button size="sm" disabled={busy} onClick={() => void save()}>
        Save
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
        Cancel
      </Button>
      <span className="text-meta text-ink/55 w-full">0 restores the default (₦500,000).</span>
      {error && <span role="alert" className="text-meta text-state-error-strong w-full">{error}</span>}
    </div>
  );
}

/**
 * Admin-only list of staff (admins, mediators, support agents). Deactivating someone signs them out
 * everywhere at once and returns their open cases to the unassigned queue.
 */
export function StaffManagementPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const { user } = useAuth();
  const [staff, setStaff] = useState<StaffMemberDTO[]>([]);
  const [pending, setPending] = useState<PendingStaffInvitationDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The staff member waiting for "Deactivate …?".
  const [deactivating, setDeactivating] = useState<StaffMemberDTO | null>(null);

  const applyResult = useCallback(
    (result: Awaited<ReturnType<typeof adminApi.listStaff>>) => {
      if (!result.ok || !result.data) {
        setError(result.error || "Could not load staff.");
        return;
      }
      setError(null);
      setStaff(result.data.staff);
      setPending(result.data.pendingInvitations);
    },
    []
  );

  const load = useCallback(() => adminApi.listStaff().then(applyResult), [applyResult]);

  // Initial load, and reload whenever a new invitation is created.
  useEffect(() => {
    let active = true;
    adminApi.listStaff().then((result) => {
      if (active) applyResult(result);
    });
    return () => {
      active = false;
    };
  }, [applyResult, refreshKey]);

  const toggleActive = (member: StaffMemberDTO) => {
    if (member.isActive) setDeactivating(member);
    else void setActive(member);
  };

  const setActive = async (member: StaffMemberDTO) => {
    const deactivating = member.isActive;
    setBusyId(member.id);
    setNotice(null);
    const result = await adminApi.setStaffActive(member.id, !deactivating);
    setBusyId(null);
    if (!result.ok || !result.data) {
      setError(result.error || "Could not update this staff member.");
      return;
    }
    setError(null);
    setNotice(
      deactivating
        ? `${member.name} deactivated. ${result.data.casesUnassigned} open case(s) returned to the queue.`
        : `${member.name} reactivated.`
    );
    void load();
  };

  const revokeInvitation = async (email: string) => {
    setBusyId(email);
    const result = await adminApi.revokeMediatorInvitation(email);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error || "Could not cancel the invitation.");
      return;
    }
    setNotice(`Invitation for ${email} cancelled.`);
    void load();
  };

  return (
    <section className="border border-ink-faint bg-surface p-5 space-y-4 rounded-card">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-primary text-base font-bold tracking-[-0.03em]">Staff access</h2>
          <p className="mt-1 text-xs text-ink/65">
            Admins, senior mediators, mediators and support agents. Deactivating someone signs them out
            everywhere and returns any open dispute cases to the queue.
          </p>
        </div>
        <ShieldCheck className="h-5 w-5 shrink-0 text-trust" aria-hidden="true" />
      </div>

      {error && <p role="alert" className="text-xs text-state-error-strong">{error}</p>}
      {notice && <p role="status" className="text-xs text-trust-strong">{notice}</p>}

      <ul className="divide-y divide-ink-faint border border-ink-faint rounded-card">
        {staff.length === 0 && !error && (
          <li className="p-4 text-xs text-ink/60">Loading staff…</li>
        )}
        {staff.map((member) => {
          const isSelf = member.id === user?.id;
          return (
            <li key={member.id} className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-primary text-sm font-bold text-ink truncate">{member.name}</span>
                  <span className="font-mono text-caption uppercase tracking-wider bg-surface-muted text-ink/70 px-1.5 py-0.5">
                    {STAFF_ROLE_LABELS[member.role] ?? member.role}
                  </span>
                  {!member.isActive && (
                    <span className="font-mono text-caption uppercase tracking-wider bg-state-error/15 text-state-error-strong px-1.5 py-0.5">
                      Deactivated
                    </span>
                  )}
                </div>
                <p className="font-mono text-xs text-ink/65 truncate">{member.email}</p>
                {member.role === "mediator" && (
                  <RulingLimit
                    member={member}
                    onSaved={(message) => {
                      setNotice(message);
                      void load();
                    }}
                  />
                )}
              </div>
              {!isSelf && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyId === member.id}
                  onClick={() => toggleActive(member)}
                  className={cn(
                    "gap-1.5 rounded-full",
                    member.isActive && "text-state-error-strong border-state-error/40"
                  )}
                >
                  {member.isActive ? (
                    <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{member.isActive ? "Deactivate" : "Reactivate"}</span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      {pending.length > 0 && (
        <div className="space-y-2">
          <span className="label block">Pending invitations</span>
          <ul className="divide-y divide-ink-faint border border-ink-faint rounded-card">
            {pending.map((inv) => (
              <li key={inv.email} className="flex items-center justify-between gap-4 p-3">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-ink truncate">{inv.email}</p>
                  <p className="text-meta text-ink/60">
                    {STAFF_ROLE_LABELS[inv.role] ?? "Mediator"}
                    {inv.rulingLimit ? ` · rules up to ${naira(inv.rulingLimit)}` : ""} · Expires{" "}
                    {new Date(inv.expiresAt).toLocaleString("en-NG")}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busyId === inv.email}
                  onClick={() => void revokeInvitation(inv.email)}
                  className="gap-1 text-xs"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {deactivating && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeactivating(null);
          }}
          title={`Deactivate ${deactivating.name}?`}
          description="They will be signed out immediately and their open cases returned to the queue."
          confirmLabel="Deactivate"
          tone="danger"
          onConfirm={() => setActive(deactivating)}
        />
      )}
    </section>
  );
}

export default StaffManagementPanel;

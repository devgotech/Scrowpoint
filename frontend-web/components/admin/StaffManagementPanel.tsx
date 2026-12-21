"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { UserCheck, UserX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { adminApi, type PendingStaffInvitationDTO, type StaffMemberDTO } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { ListNotice, type ListChip } from "@/components/admin/list/parts";
import { formatMoney, formatWhen, pillClass } from "@/components/admin/list/format";
import { RoleChange } from "@/components/admin/staff/RoleChange";
import { RulingLimit } from "@/components/admin/staff/RulingLimit";

const STAFF_ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  mediator: "Mediator",
  senior_mediator: "Senior mediator",
  support: "Support agent",
};

type Chip = "active" | "deactivated" | "invitations";
type Row = { kind: "member"; member: StaffMemberDTO } | { kind: "invite"; invite: PendingStaffInvitationDTO };

const rowKey = (row: Row) => (row.kind === "member" ? row.member.id : `invite-${row.invite.email}`);

/**
 * Admin-only list of staff (admins, mediators, support agents) and the
 * invitations waiting to be accepted. Deactivating someone signs them out
 * everywhere at once and returns their open cases to the unassigned queue.
 */
export function StaffManagementPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const { user } = useAuth();
  const [staff, setStaff] = useState<StaffMemberDTO[] | null>(null);
  const [pending, setPending] = useState<PendingStaffInvitationDTO[]>([]);
  const [chip, setChip] = useState<Chip>("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The staff member waiting for "Deactivate …?".
  const [deactivating, setDeactivating] = useState<StaffMemberDTO | null>(null);

  const applyResult = useCallback((result: Awaited<ReturnType<typeof adminApi.listStaff>>) => {
    setLoading(false);
    if (!result.ok || !result.data) {
      setError(result.error || "Could not load staff.");
      return;
    }
    setError(null);
    setStaff(result.data.staff);
    setPending(result.data.pendingInvitations);
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    return adminApi.listStaff().then(applyResult);
  }, [applyResult]);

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

  const setActive = async (member: StaffMemberDTO) => {
    const deactivate = member.isActive;
    setBusyId(member.id);
    setNotice(null);
    const result = await adminApi.setStaffActive(member.id, !deactivate);
    setBusyId(null);
    if (!result.ok || !result.data) {
      setNotice({ ok: false, text: result.error || "Could not update this staff member." });
      return;
    }
    setNotice({
      ok: true,
      text: deactivate
        ? `${member.name} deactivated. ${result.data.casesUnassigned} open case(s) returned to the queue.`
        : `${member.name} reactivated.`,
    });
    void load();
  };

  const revokeInvitation = async (email: string) => {
    setBusyId(email);
    const result = await adminApi.revokeMediatorInvitation(email);
    setBusyId(null);
    if (!result.ok) {
      setNotice({ ok: false, text: result.error || "Could not cancel the invitation." });
      return;
    }
    setNotice({ ok: true, text: `Invitation for ${email} cancelled.` });
    void load();
  };

  const limitSaved = (text: string) => {
    setNotice({ ok: true, text });
    void load();
  };

  const rows = useMemo<Row[] | null>(() => {
    if (!staff) return null;
    if (chip === "invitations") return pending.map((invite) => ({ kind: "invite", invite }));
    return staff.filter((m) => m.isActive === (chip === "active")).map((member) => ({ kind: "member", member }));
  }, [staff, pending, chip]);

  const chips: ListChip<Chip>[] = [
    { key: "active", label: "Active", count: staff ? staff.filter((m) => m.isActive).length : undefined },
    { key: "deactivated", label: "Deactivated", count: staff ? staff.filter((m) => !m.isActive).length : undefined },
    { key: "invitations", label: "Invitations", count: staff ? pending.length : undefined },
  ];

  const name = (row: Row) =>
    row.kind === "member" ? (
      <>
        <span className="block font-semibold text-ink">
          {row.member.name}
          {row.member.id === user?.id && <span className="font-normal text-ink/65"> (you)</span>}
        </span>
        <span className="block break-all text-xs text-ink/65">{row.member.email}</span>
      </>
    ) : (
      <span className="block break-all font-semibold text-ink">{row.invite.email}</span>
    );

  const roleName = (row: Row) => STAFF_ROLE_LABELS[row.kind === "member" ? row.member.role : row.invite.role] ?? "Mediator";

  const role = (row: Row) => {
    const canChange = row.kind === "member" && row.member.isActive && row.member.role !== "admin" && row.member.id !== user?.id;
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <span>{roleName(row)}</span>
        {canChange && <RoleChange member={row.member} onSaved={limitSaved} />}
      </span>
    );
  };

  const limit = (row: Row) => {
    if (row.kind === "invite") return row.invite.rulingLimit ? `Up to ${formatMoney(row.invite.rulingLimit)}` : "—";
    // Support agents don't rule on cases.
    if (row.member.role === "support") return "—";
    if (row.member.role !== "mediator") return <span className="text-ink/65">No limit</span>;
    return <RulingLimit member={row.member} onSaved={limitSaved} />;
  };

  const status = (row: Row) =>
    row.kind === "invite" ? (
      <span className="text-ink/80">Invited · expires {formatWhen(row.invite.expiresAt)}</span>
    ) : row.member.isActive ? (
      <span className="text-ink/65">Active</span>
    ) : (
      <span className={pillClass("bad")}>Deactivated</span>
    );

  const action = (row: Row) => {
    if (row.kind === "invite") {
      return (
        <Button variant="ghost" loading={busyId === row.invite.email} onClick={() => void revokeInvitation(row.invite.email)} leadingIcon={<X />}>
          Cancel invitation
        </Button>
      );
    }
    const m = row.member;
    if (m.id === user?.id) return null;
    return (
      <Button
        variant="secondary"
        loading={busyId === m.id}
        onClick={() => (m.isActive ? setDeactivating(m) : void setActive(m))}
        leadingIcon={m.isActive ? <UserX /> : <UserCheck />}
        className={m.isActive ? "text-state-error-strong" : undefined}
      >
        {m.isActive ? "Deactivate" : "Reactivate"}
      </Button>
    );
  };

  const columns: ListColumn<Row>[] = [
    { key: "name", header: "Name", className: "max-w-64", cell: name },
    { key: "role", header: "Role", interactive: true, cell: role },
    { key: "limit", header: "Ruling limit", interactive: true, cell: limit },
    { key: "status", header: "Status", cell: status },
    { key: "action", header: "Actions", hideHeader: true, align: "right", interactive: true, cell: action },
  ];

  const empty =
    chip === "invitations" ? "No invitations waiting." : chip === "deactivated" ? "No one is deactivated." : "No active staff.";

  return (
    <>
      <AdminList
        label="Staff"
        title="Staff access"
        description="Admins, senior mediators, mediators and support agents. Deactivating someone signs them out everywhere and returns any open dispute cases to the queue."
        chips={chips}
        activeChip={chip}
        onChip={setChip}
        above={
          notice && (
            <ListNotice tone={notice.ok ? "ok" : "error"} onDismiss={() => setNotice(null)}>
              {notice.text}
            </ListNotice>
          )
        }
        rows={rows}
        refreshing={loading && staff !== null}
        error={error}
        onRetry={load}
        rowKey={rowKey}
        columns={columns}
        skeletonRows={3}
        empty={empty}
        card={(row) => (
          <>
            {name(row)}
            <span className="mt-1 block text-sm text-ink/80">{role(row)}</span>
            <span className="mt-1 block text-sm">{status(row)}</span>
            {(row.kind === "invite" || row.member.role === "mediator") && <span className="mt-1 block text-sm">{limit(row)}</span>}
            <span className="mt-2 block">{action(row)}</span>
          </>
        )}
      />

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
    </>
  );
}

export default StaffManagementPanel;

"use client";

import { useEffect, useState } from "react";
import { adminApi, type AdminUserDetailDTO, type AdminUserSummaryDTO } from "@/lib/api";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { DetailSkeleton, MasterDetail } from "@/components/admin/list/MasterDetail";
import { ShowMore, type ListChip } from "@/components/admin/list/parts";
import { useMasterDetail } from "@/components/admin/list/useMasterDetail";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { UserDetail } from "@/components/admin/users/UserDetail";
import { IdBadge, StatusBadge, UserBadges, roleLabel } from "@/components/admin/users/userParts";

const PAGE_SIZE = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Chip = "all" | "seller" | "buyer";
type Status = "" | "active" | "suspended";

// The server counts only the filter asked for, so the chips carry no counts.
// Role is the chips and status a separate choice, so the two combine
// ("suspended sellers").
const CHIPS: ListChip<Chip>[] = [
  { key: "all", label: "All" },
  { key: "seller", label: "Sellers" },
  { key: "buyer", label: "Buyers" },
];

const params = (chip: Chip, status: Status) => ({
  role: chip === "all" ? undefined : chip,
  status: status || undefined,
});

const person = (u: AdminUserSummaryDTO) => (
  <>
    <span className="block truncate font-semibold text-ink">{u.name || "No name"}</span>
    <span className="block truncate text-xs text-ink/65">
      {u.email}
      {u.storeName ? ` · ${u.storeName}` : ""}
    </span>
  </>
);

const COLUMNS: ListColumn<AdminUserSummaryDTO>[] = [
  { key: "person", header: "Person", className: "max-w-64", cell: person },
  { key: "role", header: "Role", cell: (u) => roleLabel(u.role) },
  { key: "id", header: "ID", cell: (u) => <IdBadge status={u.kycStatus} /> },
  // No "Joined" column: beside the open account the list has room for four,
  // and the join date is in the account's details.
  { key: "status", header: "Status", className: "whitespace-nowrap", cell: (u) => <StatusBadge user={u} /> },
];

/**
 * Admin page for customer accounts: find someone by name, email, phone, store
 * or account ID, see what they're involved in, and suspend or reinstate them
 * with a reason the user is emailed. Staff accounts live in the staff panel.
 */
export function UserManagement() {
  // /admin/users?q=<account ID> (from the reports queue) searches for and opens that account.
  const [query, setQuery] = useState(() =>
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("q") ?? ""
  );
  const [chip, setChip] = useState<Chip>("all");
  const [status, setStatus] = useState<Status>("");
  const [users, setUsers] = useState<AdminUserSummaryDTO[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const { selectedId, open, close, detailRef } = useMasterDetail({
    fromLink: (p) => p.get("id") ?? (UUID.test(p.get("q") ?? "") ? p.get("q") : null),
  });
  const [detail, setDetail] = useState<{ id: string; user?: AdminUserDetailDTO; error?: string } | null>(null);

  // Search again (from page 1) a moment after the filters stop changing.
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void adminApi.listUsers({ q: query, ...params(chip, status), limit: PAGE_SIZE }).then((result) => {
        if (!active) return;
        setLoading(false);
        if (!result.ok || !result.data) {
          setListError(result.error || "Could not load accounts.");
          return;
        }
        setListError(null);
        setUsers(result.data.items ?? []);
        setTotal(result.data.total);
        setPage(1);
      });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, chip, status, reload]);

  const showMore = async () => {
    setLoading(true);
    const next = page + 1;
    const result = await adminApi.listUsers({ q: query, ...params(chip, status), page: next, limit: PAGE_SIZE });
    setLoading(false);
    if (!result.ok || !result.data) {
      setListError(result.error || "Could not load more accounts.");
      return;
    }
    const list = users ?? [];
    const seen = new Set(list.map((u) => u.id));
    setUsers([...list, ...(result.data.items ?? []).filter((u) => !seen.has(u.id))]);
    setTotal(result.data.total);
    setPage(next);
  };

  // The open account, loaded whenever another one opens.
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    void adminApi.getUser(selectedId).then((result) => {
      if (!active) return;
      setDetail(
        result.ok && result.data
          ? { id: selectedId, user: result.data }
          : { id: selectedId, error: result.error || "Could not load this account." }
      );
    });
    return () => {
      active = false;
    };
  }, [selectedId]);
  const current = detail && detail.id === selectedId ? detail : null;

  const changed = (updated: AdminUserDetailDTO) => {
    setDetail({ id: updated.id, user: updated });
    const matchesFilter = status === "" || (status === "suspended") === updated.isSuspended;
    setUsers((list) =>
      list && (matchesFilter ? list.map((u) => (u.id === updated.id ? updated : u)) : list.filter((u) => u.id !== updated.id))
    );
    if (!matchesFilter) setTotal((n) => Math.max(0, n - 1));
  };

  const list = (
    <AdminList
      label="Customer accounts"
      title="Customer accounts"
      total={users ? total : undefined}
      description="Find a buyer or seller by name, email, phone, store name or account ID. Staff accounts are under Staff."
      chips={CHIPS}
      activeChip={chip}
      onChip={setChip}
      search={{ value: query, onChange: setQuery, label: "Search accounts", placeholder: "Name, email, phone, store or ID" }}
      filters={
        <Field label="Status" className="sm:w-48">
          <Select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </Select>
        </Field>
      }
      rows={users}
      loading={loading && users === null}
      refreshing={loading && users !== null}
      error={listError}
      onRetry={() => setReload((n) => n + 1)}
      rowKey={(u) => u.id}
      columns={COLUMNS}
      onSelect={(u) => open(u.id)}
      selectedKey={selectedId}
      rowLabel={(u) => u.name || u.email}
      tableFrom="xl"
      empty={query.trim() || chip !== "all" || status ? "No accounts match." : "No customer accounts yet."}
      footer={
        users && users.length < total ? (
          <ShowMore label={`Show more (${total - users.length} left)`} loading={loading} onClick={() => void showMore()} />
        ) : null
      }
      card={(u) => (
        <>
          {person(u)}
          <span className="mt-2 flex flex-wrap gap-1.5">
            <UserBadges user={u} />
          </span>
          {u.isSuspended && u.suspensionReason && <span className="mt-1 block truncate text-xs text-state-error-strong">{u.suspensionReason}</span>}
        </>
      )}
    />
  );

  return (
    <MasterDetail
      open={Boolean(selectedId)}
      list={list}
      detailRef={detailRef}
      detailLabel="Account"
      backLabel="All users"
      onBack={close}
      columns="lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
      detail={
        !selectedId ? (
          <p className="text-sm text-ink/65">Choose an account to see its details and suspend or reinstate it.</p>
        ) : current?.error ? (
          <p role="alert" className="text-sm text-state-error-strong">
            {current.error}
          </p>
        ) : current?.user ? (
          <UserDetail key={current.user.id} user={current.user} onChanged={changed} />
        ) : (
          <DetailSkeleton />
        )
      }
    />
  );
}

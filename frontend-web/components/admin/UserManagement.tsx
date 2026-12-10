"use client";

import { useEffect, useState, useRef } from "react";
import { Search, ShieldAlert, UserCheck, UserX } from "lucide-react";
import { cn } from "@/lib/utils";
import { adminApi, type AdminUserDetailDTO, type AdminUserSummaryDTO } from "@/lib/api";
import { ConfirmDialog } from "@/components/ui/dialog";

const field = "h-10 px-3 border border-ink/15 bg-surface text-xs text-ink focus:border-ink outline-none rounded-ui";
const pill = "h-9 px-4 rounded-full text-xs font-mono uppercase tracking-wider font-bold disabled:opacity-40";
const badge = "font-mono text-caption uppercase tracking-wider px-1.5 py-0.5";

const PAGE_SIZE = 25;
const MIN_REASON = 10;

const KYC_LABELS: Record<string, string> = {
  approved: "ID verified",
  pending: "ID check pending",
  manual_review_required: "ID in review",
  rejected: "ID rejected",
};

type StatusFilter = "" | "active" | "suspended";
type RoleFilter = "" | "buyer" | "seller";

function formatDate(value?: string) {
  if (!value) return "";
  return new Date(value).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

function StatusBadges({ user }: { user: AdminUserSummaryDTO }) {
  return (
    <>
      <span className={cn(badge, "bg-surface-muted text-ink/70")}>{user.role}</span>
      {user.kycStatus === "approved" && (
        <span className={cn(badge, "bg-trust/15 text-trust-strong")}>ID verified</span>
      )}
      {user.isSuspended && (
        <span className={cn(badge, "bg-state-error/15 text-state-error-strong")}>Suspended</span>
      )}
    </>
  );
}

/**
 * Admin page for customer accounts: find someone by name, email, phone, store
 * or account ID, see what they're involved in, and suspend or reinstate them
 * with a reason the user is emailed. Staff accounts live in the staff panel.
 */
export function UserManagement() {
  // /admin/users?q=<account ID> (from the reports queue) opens that account.
  const [query, setQuery] = useState(() =>
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("q") ?? ""
  );
  const [status, setStatus] = useState<StatusFilter>("");
  const [role, setRole] = useState<RoleFilter>("");
  const [users, setUsers] = useState<AdminUserSummaryDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selected, setSelected] = useState<AdminUserDetailDTO | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState(false);

  // Search again (from page 1) a moment after the filters stop changing.
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void adminApi
        .listUsers({ q: query, status: status || undefined, role: role || undefined, limit: PAGE_SIZE })
        .then((result) => {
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
  }, [query, status, role]);

  const showMore = async () => {
    setLoading(true);
    const next = page + 1;
    const result = await adminApi.listUsers({
      q: query,
      status: status || undefined,
      role: role || undefined,
      page: next,
      limit: PAGE_SIZE,
    });
    setLoading(false);
    if (!result.ok || !result.data) {
      setListError(result.error || "Could not load more accounts.");
      return;
    }
    const seen = new Set(users.map((u) => u.id));
    setUsers([...users, ...(result.data.items ?? []).filter((u) => !seen.has(u.id))]);
    setTotal(result.data.total);
    setPage(next);
  };

  const detailRef = useRef<HTMLElement>(null);
  // On a phone the detail sits under the list: bring it into view when one is picked.
  const showDetail = () => {
    if (window.matchMedia("(max-width: 1023px)").matches) {
      window.requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  const openUser = async (id: string) => {
    setDetailError(null);
    setNotice(null);
    setReason("");
    const result = await adminApi.getUser(id);
    if (!result.ok || !result.data) {
      setDetailError(result.error || "Could not load this account.");
      showDetail();
      return;
    }
    setSelected(result.data);
    showDetail();
  };

  useEffect(() => {
    const linked = new URLSearchParams(window.location.search).get("q") ?? "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linked)) return;
    const timer = window.setTimeout(() => void openUser(linked), 0);
    return () => window.clearTimeout(timer);
    // Only the link the page was opened with.
  }, []);

  const act = () => {
    if (!selected) return;
    if (!selected.isSuspended) setConfirmSuspend(true);
    else void carryOut();
  };

  const carryOut = async () => {
    if (!selected) return;
    const suspending = !selected.isSuspended;
    setBusy(true);
    setDetailError(null);
    const result = suspending
      ? await adminApi.suspendUser(selected.id, reason.trim())
      : await adminApi.reinstateUser(selected.id, reason.trim());
    setBusy(false);
    if (!result.ok || !result.data) {
      setDetailError(result.error || "Could not update this account.");
      return;
    }
    const updated = result.data;
    setSelected(updated);
    setReason("");
    setNotice(suspending ? `${updated.name} is suspended and has been emailed.` : `${updated.name} is active again and has been emailed.`);
    const matchesFilter = !status || (status === "suspended") === updated.isSuspended;
    setUsers((list) =>
      matchesFilter ? list.map((u) => (u.id === updated.id ? updated : u)) : list.filter((u) => u.id !== updated.id)
    );
    if (!matchesFilter) setTotal((n) => Math.max(0, n - 1));
  };

  const reasonOk = reason.trim().length >= MIN_REASON;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-start">
      <section className="border border-ink-faint bg-surface p-5 space-y-4 rounded-card">
        <div>
          <h2 className="font-primary text-xl font-bold tracking-[-0.03em]">Customer accounts</h2>
          <p className="mt-1 text-xs text-ink/65">
            Find a buyer or seller by name, email, phone, store name or account ID. Staff accounts are under Staff.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Search accounts</span>
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink/45" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, email, phone, store or ID"
              className={cn(field, "w-full pl-8")}
            />
          </label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
            aria-label="Account status"
            className={field}
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as RoleFilter)}
            aria-label="Account type"
            className={field}
          >
            <option value="">Buyers and sellers</option>
            <option value="buyer">Buyers</option>
            <option value="seller">Sellers</option>
          </select>
        </div>

        {listError && <p role="alert" className="text-xs text-state-error-strong">{listError}</p>}
        <p className="text-meta text-ink/60" aria-live="polite">
          {loading && users.length === 0 ? "Loading accounts…" : `Showing ${users.length} of ${total} account${total === 1 ? "" : "s"}`}
        </p>

        <ul className={cn("divide-y divide-ink-faint border border-ink-faint rounded-card", loading && "opacity-60")}>
          {!loading && users.length === 0 && !listError && (
            <li className="p-4 text-xs text-ink/60">No accounts match.</li>
          )}
          {users.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                onClick={() => void openUser(u.id)}
                aria-current={selected?.id === u.id ? "true" : undefined}
                className={cn(
                  "w-full text-left p-4 space-y-0.5 hover:bg-surface-muted transition-colors",
                  selected?.id === u.id && "bg-surface-muted"
                )}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-primary text-sm font-bold text-ink truncate">{u.name || "No name"}</span>
                  <StatusBadges user={u} />
                </span>
                <span className="block font-mono text-xs text-ink/65 truncate">
                  {u.email}
                  {u.storeName ? ` · ${u.storeName}` : ""}
                </span>
                {u.isSuspended && u.suspensionReason && (
                  <span className="block text-xs text-state-error-strong truncate">{u.suspensionReason}</span>
                )}
              </button>
            </li>
          ))}
        </ul>

        {users.length < total && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void showMore()}
            className={cn(pill, "border border-ink/20 text-ink")}
          >
            Show more ({total - users.length} left)
          </button>
        )}
      </section>

      <section ref={detailRef} className="scroll-mt-20 border border-ink-faint bg-surface p-5 space-y-5 rounded-card lg:sticky lg:top-4">
        {!selected && !detailError && (
          <p className="text-xs text-ink/60">Choose an account to see its details and suspend or reinstate it.</p>
        )}
        {detailError && <p role="alert" className="text-xs text-state-error-strong">{detailError}</p>}

        {selected && (
          <>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-primary text-lg font-bold tracking-[-0.03em]">{selected.name || "No name"}</h2>
                <StatusBadges user={selected} />
              </div>
              <p className="font-mono text-xs text-ink/65 break-all">{selected.email}</p>
            </div>

            {selected.isSuspended && (
              <div className="border border-state-error/40 bg-state-error/10 p-3 text-xs text-state-error-strong space-y-1">
                <p className="font-bold">Suspended {formatDate(selected.suspendedAt)}</p>
                {selected.suspensionReason && <p>{selected.suspensionReason}</p>}
              </div>
            )}

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <Detail label="Account ID" value={selected.id} mono />
              <Detail label="Joined" value={formatDate(selected.createdAt)} />
              <Detail label="Phone" value={selected.phone || "None"} />
              <Detail label="Store name" value={selected.storeName || "None"} />
              <Detail label="Legal name (from ID)" value={selected.legalName || "Not verified"} />
              <Detail label="Identity" value={KYC_LABELS[selected.kycStatus] ?? "Not verified"} />
              <Detail label="Email confirmed" value={selected.emailVerified ? "Yes" : "No"} />
              <Detail label="Two-step sign-in" value={selected.twoFactorEnabled ? "On" : "Off"} />
              {selected.foundingMember && <Detail label="Founding member" value="Yes" />}
            </dl>

            <div>
              <h3 className="label block mb-2">Activity</h3>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <Count label="Bought" value={selected.activity.ordersAsBuyer} />
                <Count label="Sold" value={selected.activity.ordersAsSeller} />
                <Count label="Open orders" value={selected.activity.openOrders} warn />
                <Count label="Live listings" value={selected.activity.liveListings} />
                <Count label="Open disputes" value={selected.activity.openDisputes} warn />
                <Count label="Open reports" value={selected.activity.openReports} warn />
              </dl>
            </div>

            <div className="border-t border-ink-faint pt-4 space-y-2">
              <h3 className="font-primary text-sm font-bold text-ink">
                {selected.isSuspended ? "Reinstate this account" : "Suspend this account"}
              </h3>
              <p className="text-xs text-ink/65">
                {selected.isSuspended
                  ? "They can sign in, buy and sell again, and their live listings return to the marketplace."
                  : "They're signed out at once and can't sign in, buy or sell. Their listings leave the marketplace until you reinstate them."}{" "}
                Your reason is saved in their history and emailed to them, so write it for them to read.
              </p>
              {!selected.isSuspended && selected.activity.openOrders > 0 && (
                <p className="flex gap-2 text-xs text-state-warning-strong">
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {selected.activity.openOrders} paid order{selected.activity.openOrders === 1 ? " is" : "s are"} still
                    open. Suspending doesn&apos;t stop or refund {selected.activity.openOrders === 1 ? "it" : "them"}:
                    settle each one from the dispute desk.
                  </span>
                </p>
              )}
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                aria-label={selected.isSuspended ? "Reason for reinstating" : "Reason for suspending"}
                placeholder={
                  selected.isSuspended
                    ? "e.g. We checked the photos with the buyer and they were genuine."
                    : "e.g. Three buyers reported phones that didn't match the listing photos."
                }
                className={cn(field, "w-full h-auto py-2")}
              />
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={busy || !reasonOk}
                  onClick={act}
                  className={cn(
                    pill,
                    "inline-flex items-center gap-1.5 text-white",
                    selected.isSuspended ? "bg-trust-strong" : "bg-state-error-strong"
                  )}
                >
                  {selected.isSuspended ? (
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {selected.isSuspended ? "Reinstate" : "Suspend"}
                </button>
                {!reasonOk && (
                  <span className="text-meta text-ink/55">At least {MIN_REASON} characters</span>
                )}
              </div>
              {notice && <p role="status" className="text-xs text-trust-strong">{notice}</p>}
              <ConfirmDialog
                open={confirmSuspend}
                onOpenChange={setConfirmSuspend}
                title={`Suspend ${selected.name}?`}
                description="They'll be signed out at once and emailed your reason."
                confirmLabel="Suspend"
                tone="danger"
                onConfirm={carryOut}
              />
            </div>

            <div className="border-t border-ink-faint pt-4">
              <h3 className="label block mb-2">History</h3>
              {selected.history.length === 0 ? (
                <p className="text-xs text-ink/60">Never suspended.</p>
              ) : (
                <ol className="space-y-3">
                  {selected.history.map((h) => (
                    <li key={h.id} className="text-xs space-y-0.5">
                      <p>
                        <span
                          className={cn(
                            "font-bold",
                            h.kind === "suspended" ? "text-state-error-strong" : "text-trust-strong"
                          )}
                        >
                          {h.kind === "suspended" ? "Suspended" : "Reinstated"}
                        </span>{" "}
                        <span className="text-ink/60">
                          {formatDate(h.createdAt)} by {h.adminName || "an admin"}
                        </span>
                      </p>
                      <p className="text-ink/80">{h.reason}</p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink/55">{label}</dt>
      <dd className={cn("text-ink break-words", mono && "font-mono text-meta")}>{value}</dd>
    </div>
  );
}

function Count({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="border border-ink-faint rounded-ui p-2">
      <dt className="text-meta text-ink/55">{label}</dt>
      <dd className={cn("font-primary text-lg font-bold", warn && value > 0 ? "text-accent-orange" : "text-ink")}>
        {value}
      </dd>
    </div>
  );
}

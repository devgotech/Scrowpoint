"use client";

import { useState } from "react";
import { ShieldAlert, UserCheck, UserX } from "lucide-react";
import { adminApi, type AdminUserDetailDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { DetailItem } from "@/components/admin/list/MasterDetail";
import { ListNotice } from "@/components/admin/list/parts";
import { formatWhen } from "@/components/admin/list/format";
import { cn } from "@/lib/utils";
import { KYC_LABELS, UserBadges } from "./userParts";
import { UserStrikes } from "./UserStrikes";

const MIN_REASON = 10;

/**
 * One customer account in the detail pane: who they are, what they're
 * involved in, their suspension history, and suspend or reinstate with a
 * reason they're emailed.
 */
export function UserDetail({ user, onChanged }: { user: AdminUserDetailDTO; onChanged: (updated: AdminUserDetailDTO) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const reasonOk = reason.trim().length >= MIN_REASON;

  const act = () => {
    if (!user.isSuspended) setConfirmSuspend(true);
    else void carryOut();
  };

  const carryOut = async () => {
    const suspending = !user.isSuspended;
    setBusy(true);
    setError(null);
    const result = suspending ? await adminApi.suspendUser(user.id, reason.trim()) : await adminApi.reinstateUser(user.id, reason.trim());
    setBusy(false);
    if (!result.ok || !result.data) {
      setError(result.error || "Could not update this account.");
      return;
    }
    const updated = result.data;
    setReason("");
    setNotice(suspending ? `${updated.name} is suspended and has been emailed.` : `${updated.name} is active again and has been emailed.`);
    onChanged(updated);
  };

  const a = user.activity;
  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <h2 className="break-words font-primary text-xl font-semibold tracking-[-0.02em] text-ink">{user.name || "No name"}</h2>
        <p className="break-all text-sm text-ink/65">{user.email}</p>
        <div className="flex flex-wrap gap-1.5">
          <UserBadges user={user} />
        </div>
      </div>

      {user.isSuspended && (
        <div className="space-y-1 rounded-card border border-state-error-strong/35 bg-state-error/10 p-3 text-sm text-state-error-strong">
          <p className="font-semibold">Suspended {formatWhen(user.suspendedAt)}</p>
          {user.suspensionReason && <p>{user.suspensionReason}</p>}
        </div>
      )}

      <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <DetailItem label="Account ID" value={user.id} mono />
        <DetailItem label="Joined" value={formatWhen(user.createdAt)} />
        <DetailItem label="Phone" value={user.phone || "None"} />
        <DetailItem label="Store name" value={user.storeName || "None"} />
        <DetailItem label="Legal name (from ID)" value={user.legalName || "Not verified"} />
        <DetailItem label="Identity" value={KYC_LABELS[user.kycStatus] ?? "Not verified"} />
        <DetailItem label="Email confirmed" value={user.emailVerified ? "Yes" : "No"} />
        <DetailItem label="Two-step sign-in" value={user.twoFactorEnabled ? "On" : "Off"} />
        {user.foundingMember && <DetailItem label="Founding member" value="Yes" />}
      </dl>

      <div>
        <h3 className="mb-2 text-sm font-semibold text-ink">Activity</h3>
        <dl className="grid grid-cols-3 gap-2 text-center">
          <Count label="Bought" value={a.ordersAsBuyer} />
          <Count label="Sold" value={a.ordersAsSeller} />
          <Count label="Open orders" value={a.openOrders} warn />
          <Count label="Live listings" value={a.liveListings} />
          <Count label="Open disputes" value={a.openDisputes} warn />
          <Count label="Open reports" value={a.openReports} warn />
        </dl>
      </div>

      <div className="space-y-3 border-t border-ink-faint pt-4">
        <h3 className="font-primary text-base font-semibold text-ink">{user.isSuspended ? "Reinstate this account" : "Suspend this account"}</h3>
        <p className="text-sm text-ink/65">
          {user.isSuspended
            ? "They can sign in, buy and sell again, and their live listings return to the marketplace."
            : "They're signed out at once and can't sign in, buy or sell. Their listings leave the marketplace until you reinstate them."}{" "}
          Your reason is saved in their history and emailed to them, so write it for them to read.
        </p>
        {!user.isSuspended && a.openOrders > 0 && (
          <p className="flex gap-2 text-sm text-state-warning-strong">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {a.openOrders} paid order{a.openOrders === 1 ? " is" : "s are"} still open. Suspending doesn&apos;t stop or refund{" "}
              {a.openOrders === 1 ? "it" : "them"}: settle each one from the dispute desk.
            </span>
          </p>
        )}
        <Field label={user.isSuspended ? "Reason for reinstating" : "Reason for suspending"} hint={`At least ${MIN_REASON} characters`}>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder={
              user.isSuspended
                ? "e.g. We checked the photos with the buyer and they were genuine."
                : "e.g. Three buyers reported phones that didn't match the listing photos."
            }
          />
        </Field>
        <Button
          variant={user.isSuspended ? "primary" : "danger"}
          disabled={!reasonOk}
          loading={busy}
          onClick={act}
          leadingIcon={user.isSuspended ? <UserCheck /> : <UserX />}
        >
          {user.isSuspended ? "Reinstate" : "Suspend"}
        </Button>
        {notice && <ListNotice tone="ok">{notice}</ListNotice>}
        {error && <ListNotice tone="error">{error}</ListNotice>}
        <ConfirmDialog
          open={confirmSuspend}
          onOpenChange={setConfirmSuspend}
          title={`Suspend ${user.name}?`}
          description="They'll be signed out at once and emailed your reason."
          confirmLabel="Suspend"
          tone="danger"
          onConfirm={carryOut}
        />
      </div>

      <UserStrikes key={user.id} userId={user.id} />

      <div className="border-t border-ink-faint pt-4">
        <h3 className="mb-2 text-sm font-semibold text-ink">History</h3>
        {user.history.length === 0 ? (
          <p className="text-sm text-ink/65">Never suspended.</p>
        ) : (
          <ol className="space-y-3">
            {user.history.map((h) => (
              <li key={h.id} className="space-y-0.5 text-sm">
                <p>
                  <span className={cn("font-semibold", h.kind === "suspended" ? "text-state-error-strong" : "text-trust-strong")}>
                    {h.kind === "suspended" ? "Suspended" : "Reinstated"}
                  </span>{" "}
                  <span className="text-ink/65">
                    {formatWhen(h.createdAt)} by {h.adminName || "an admin"}
                  </span>
                </p>
                <p className="text-ink/80">{h.reason}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function Count({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="rounded-ui border border-ink-faint p-2">
      <dt className="text-xs text-ink/65">{label}</dt>
      <dd className={cn("font-primary text-lg font-semibold tabular-nums", warn && value > 0 ? "text-state-error-strong" : "text-ink")}>{value}</dd>
    </div>
  );
}

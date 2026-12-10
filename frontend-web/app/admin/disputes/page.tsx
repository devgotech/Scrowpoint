"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { DisputeQueueDataTable, type DisputeQueueRecord } from "@/components/admin/DisputeQueueDataTable";
import { LiveBadge } from "@/components/admin/LiveBadge";
import { QueueError, UpdatesBanner, describeChanges } from "@/components/admin/QueueUpdates";
import { useQueueWatch } from "@/components/admin/useQueueWatch";
import { useAuth } from "@/components/providers/AuthContext";
import { ListSkeleton } from "@/components/ui/states";
import { adminApi } from "@/lib/api";

const WATCHED = ["disputes"];

/**
 * Route: /admin/disputes — the dispute queue. Admins and senior mediators see
 * every case; mediators see the cases assigned to them (the API decides).
 */
export default function AdminDisputesPage() {
  const router = useRouter();
  const { isAdmin, isMediator, isSeniorMediator } = useAuth();
  // null until the first load, so loading never looks like an empty queue.
  const [cases, setCases] = useState<DisputeQueueRecord[] | null>(null);
  const [failed, setFailed] = useState(false);

  const loadDisputes = useCallback(async () => {
    const res = await adminApi.listDisputes({ status: "active", limit: 100 });
    const items = res.data?.items;
    if (!res.ok || !Array.isArray(items)) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setCases(
      items.map((d) => ({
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
      }))
    );
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void loadDisputes(), 0);
    return () => window.clearTimeout(t);
  }, [loadDisputes]);

  // Live updates: a cheap check every 15-60 s while the tab is open. A changed
  // list waits for "Show updates" so rows never move under the cursor.
  const { changes, paused, accept } = useQueueWatch(isAdmin || isMediator);
  const updates = describeChanges(changes, WATCHED);
  const showUpdates = () => {
    if (accept(WATCHED).includes("disputes")) void loadDisputes();
  };

  return (
    <div className="space-y-6">
      <AdminPageHeading
        title="Disputes"
        description={
          isAdmin
            ? "Every open dispute, across all mediators."
            : isSeniorMediator
              ? "The whole queue: assign cases, take escalated and flagged ones, approve big rulings and decide appeals."
              : "Your cases. Review the evidence and make a ruling."
        }
        actions={<LiveBadge paused={paused} />}
      />

      <UpdatesBanner updates={updates} onShow={showUpdates} />

      {failed ? (
        <QueueError message="We couldn't load the dispute queue" onRetry={() => void loadDisputes()} />
      ) : cases === null ? (
        <ListSkeleton rows={4} />
      ) : (
        <DisputeQueueDataTable
          cases={cases}
          onSelectCase={(caseId) => router.push(`/admin/disputes/${encodeURIComponent(caseId)}`)}
        />
      )}
    </div>
  );
}

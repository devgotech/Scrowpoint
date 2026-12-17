"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Banknote, RotateCcw, Truck, Undo2 } from "lucide-react";
import { adminApi, type MoneyQueueDTO, type MoneyQueueItemDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useQueueWatch } from "@/components/admin/useQueueWatch";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { LiveBadge } from "@/components/admin/LiveBadge";
import { UpdatesBanner } from "@/components/admin/QueueUpdates";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { ListNotice } from "@/components/admin/list/parts";
import { formatMoney, formatWhen, pillClass, shortId, type PillTone } from "@/components/admin/list/format";

/**
 * The admin payout queue: payouts to sellers and refunds to buyers.
 * Failed and held ones come first with the reason; an admin can send a
 * failed or held one again once the cause is fixed. Updates appear without
 * a reload (see useQueueWatch). A row opens in place to show the details.
 */

type Filter = "attention" | "inFlight" | "completed" | "all";

const ATTENTION = new Set(["failed", "held"]);
const IN_FLIGHT = new Set(["pending", "processing"]);

function inFilter(item: MoneyQueueItemDTO, filter: Filter) {
  if (filter === "attention") return ATTENTION.has(item.status);
  if (filter === "inFlight") return IN_FLIGHT.has(item.status);
  if (filter === "completed") return item.status === "completed";
  return true;
}

function statusLabel(item: MoneyQueueItemDTO) {
  switch (item.status) {
    case "pending":
      return "Queued";
    case "processing":
      return "Sending";
    case "completed":
      return item.kind === "payout" ? "Paid" : "Refunded";
    case "failed":
      return "Failed";
    case "held":
      return "Held";
  }
}

const STATUS_TONE: Record<string, PillTone> = {
  failed: "bad",
  held: "warn",
  pending: "muted",
  processing: "muted",
  completed: "good",
};

const KIND = {
  refund: { label: "Refund to buyer", Icon: Undo2 },
  return_cost: { label: "Return cost to buyer", Icon: Truck },
  payout: { label: "Payout to seller", Icon: Banknote },
} as const;

const money = (item: MoneyQueueItemDTO, amount = item.amount) => formatMoney(amount, item.currency, { kobo: true });
const rowKey = (item: MoneyQueueItemDTO) => `${item.kind}-${item.id}`;

function Kind({ item }: { item: MoneyQueueItemDTO }) {
  const { label, Icon } = KIND[item.kind];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink">
      <Icon className="size-4 shrink-0 text-ink/65" aria-hidden="true" />
      {label}
    </span>
  );
}

const Status = ({ item }: { item: MoneyQueueItemDTO }) => <span className={pillClass(STATUS_TONE[item.status])}>{statusLabel(item)}</span>;

export function PayoutQueue() {
  const [data, setData] = useState<MoneyQueueDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Shown above the list: a retried row may move to another tab.
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.listMoney();
    if (!res.ok || !res.data) {
      setLoadError(res.error || "Couldn't load payouts.");
      return;
    }
    setLoadError(null);
    setData(res.data);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const { changes, paused, accept, resync } = useQueueWatch(true);
  const showUpdates = () => {
    setNotice(null);
    if (accept(["money"]).length > 0) void load();
  };

  // Until the admin picks a tab: problems if there are any, otherwise everything.
  const active: Filter = filter ?? (data && data.counts.needsAttention > 0 ? "attention" : "all");
  const items = useMemo(() => (data ? data.items.filter((i) => inFilter(i, active)) : null), [data, active]);

  const retry = async (item: MoneyQueueItemDTO) => {
    setBusy(item.id);
    setNotice(null);
    const res = await adminApi.retryMoney(item.kind === "refund" ? "refunds" : "payouts", item.id);
    setBusy(null);
    setConfirming(null);
    if (!res.ok) {
      setNotice({ ok: false, text: `${item.personName}: ${res.error || "couldn't retry it."}` });
      return;
    }
    setNotice({
      ok: true,
      text: `${money(item)} ${item.kind === "refund" ? "refund to" : "payout to"} ${item.personName} is queued. It goes to Paystack within a minute, with a new reference; follow it under "On the way".`,
    });
    await load();
    void resync(["money"]);
  };

  const chips: Array<{ key: Filter; label: string; count?: number }> = [
    { key: "attention", label: "Needs attention", count: data?.counts.needsAttention },
    { key: "inFlight", label: "On the way", count: data?.counts.inFlight },
    { key: "completed", label: "Paid", count: data?.counts.completed },
    { key: "all", label: "All" },
  ];

  const columns: ListColumn<MoneyQueueItemDTO>[] = [
    { key: "kind", header: "Kind", cell: (item) => <Kind item={item} /> },
    {
      key: "to",
      header: "To",
      className: "max-w-56",
      cell: (item) => (
        <>
          <span className="block truncate font-medium">{item.personName}</span>
          {item.personEmail && <span className="block truncate text-xs text-ink/65">{item.personEmail}</span>}
        </>
      ),
    },
    { key: "amount", header: "Amount", align: "right", className: "whitespace-nowrap font-semibold tabular-nums", cell: (item) => money(item) },
    { key: "order", header: "Order", className: "whitespace-nowrap tabular-nums", cell: (item) => shortId(item.orderId) },
    {
      key: "status",
      header: "Status",
      cell: (item) => (
        <>
          <Status item={item} />
          {item.failureReason && ATTENTION.has(item.status) && (
            <span className="mt-1 block max-w-56 truncate text-xs text-state-error-strong" title={item.failureReason}>
              {item.failureReason}
            </span>
          )}
        </>
      ),
    },
    { key: "created", header: "Created", className: "whitespace-nowrap tabular-nums text-ink/65", cell: (item) => formatWhen(item.createdAt) },
  ];

  const detail = (item: MoneyQueueItemDTO) => {
    const canRetry = ATTENTION.has(item.status);
    const isRefund = item.kind === "refund";
    return (
      <div className="flex flex-col gap-4 text-sm lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <p className="text-ink/80">
            {item.gadget ? `${item.gadget}, ` : ""}order {shortId(item.orderId)}
            {isRefund ? ` · back to their card or bank${item.includesFee ? ", fees included" : ""}` : item.account ? ` · ${item.account}` : ""}
          </p>
          {item.deducted ? (
            <p className="text-ink/80">
              {money(item, item.deducted)} of {money(item, item.gross || item.amount + item.deducted)} kept for a return delivery cost or courier cost the seller owed.
            </p>
          ) : null}
          {item.failureReason && canRetry && (
            <p className="flex items-start gap-1.5 text-state-error-strong">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{item.failureReason}</span>
            </p>
          )}
          <p className="text-xs tabular-nums text-ink/65">
            Created {formatWhen(item.createdAt)}
            {item.doneAt && ` · ${isRefund ? "refunded" : "paid"} ${formatWhen(item.doneAt)}`}
            {item.attempts > 0 && ` · ${item.attempts} ${item.attempts === 1 ? "attempt" : "attempts"}`}
            {item.retriedAt && ` · retried by ${item.retriedByName || "an admin"} ${formatWhen(item.retriedAt)}`}
            {item.reference && ` · ${item.reference}`}
          </p>
        </div>

        {canRetry && (
          <div className="shrink-0 lg:w-80">
            {confirming === item.id ? (
              <div className="space-y-3 rounded-card border border-ink/20 bg-surface p-3">
                <p className="text-ink">
                  Send {money(item)} {isRefund ? "back to" : "to"} {item.personName}
                  {!isRefund && item.account ? ` (${item.account})` : ""} again?
                </p>
                <p className="text-xs text-ink/65">
                  Only after the cause is fixed (Paystack balance topped up, transfer OTP off, account corrected).
                  {item.status === "held" && " Held ones are sent on their own once Scrowpoint sees the fix."}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button loading={busy === item.id} onClick={() => void retry(item)}>
                    Yes, send again
                  </Button>
                  <Button variant="secondary" onClick={() => setConfirming(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="secondary"
                leadingIcon={<RotateCcw />}
                onClick={() => {
                  setNotice(null);
                  setConfirming(item.id);
                }}
              >
                Retry
              </Button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <AdminPageHeading
        title="Payouts and refunds"
        description="Money leaving Scrowpoint: payouts to sellers when an order is released and refunds to buyers. They go out on their own. Failed or held ones need you once the cause is fixed."
        actions={<LiveBadge paused={paused} />}
      />

      <UpdatesBanner updates={changes.money ? ["Payouts or refunds changed"] : []} onShow={showUpdates} />

      <AdminList
        tableFrom="xl"
        label="Payouts and refunds"
        chips={chips}
        activeChip={active}
        onChip={(key) => {
          setFilter(key);
          setOpenKey(null);
        }}
        above={
          <>
            {active === "completed" && <p className="text-sm text-ink/65">The 50 most recent.</p>}
            {notice && (
              <ListNotice tone={notice.ok ? "ok" : "error"} onDismiss={() => setNotice(null)}>
                {notice.text}
              </ListNotice>
            )}
          </>
        }
        rows={items}
        error={loadError}
        onRetry={load}
        rowKey={rowKey}
        columns={columns}
        selectedKey={openKey}
        onSelect={(item) => {
          setConfirming(null);
          setOpenKey((current) => (current === rowKey(item) ? null : rowKey(item)));
        }}
        renderExpanded={detail}
        rowLabel={(item) => `${KIND[item.kind].label}, ${money(item)} to ${item.personName}`}
        empty={active === "attention" ? "Nothing needs attention. Every payout and refund is on its way or done." : "Nothing here."}
        card={(item) => (
          <>
            <span className="flex flex-wrap items-center gap-2 text-sm">
              <Kind item={item} />
              <Status item={item} />
            </span>
            <span className="mt-2 block font-primary text-lg font-semibold tracking-[-0.02em] text-ink tabular-nums">
              {money(item)}
              <span className="font-secondary text-sm font-normal text-ink/65"> to {item.personName}</span>
            </span>
            {item.failureReason && ATTENTION.has(item.status) && (
              <span className="mt-1 block text-sm text-state-error-strong">{item.failureReason}</span>
            )}
            <span className="mt-1 block text-xs tabular-nums text-ink/65">
              Order {shortId(item.orderId)} · {formatWhen(item.createdAt)}
            </span>
          </>
        )}
      />
    </div>
  );
}

export default PayoutQueue;

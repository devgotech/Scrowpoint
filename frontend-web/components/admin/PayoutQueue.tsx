"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, BellRing, Banknote, RotateCcw, Undo2 } from "lucide-react";
import { adminApi, type MoneyQueueDTO, type MoneyQueueItemDTO } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useQueueWatch } from "@/components/admin/useQueueWatch";

/**
 * The admin payout queue: payouts to sellers and refunds to buyers.
 * Failed and held ones come first with the reason; an admin can send a
 * failed or held one again once the cause is fixed. Updates appear without
 * a reload (see useQueueWatch).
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

const STATUS_TONE: Record<string, string> = {
  failed: "bg-state-error/15 text-state-error-strong border-state-error/30",
  held: "bg-state-warning/20 text-state-warning-strong border-state-warning/40",
  pending: "bg-paper text-ink/75 border-ink-faint",
  processing: "bg-paper text-ink/75 border-ink-faint",
  completed: "bg-trust/10 text-trust-strong border-trust-strong/30",
};

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: currency || "NGN",
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString("en-NG")}`;
  }
}

function when(iso?: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}

function shortId(id: string) {
  return id.slice(0, 8).toUpperCase();
}

export function PayoutQueue() {
  const [data, setData] = useState<MoneyQueueDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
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
  const moneyChanged = Boolean(changes.money);
  const showUpdates = () => {
    setNotice(null);
    if (accept(["money"]).length > 0) void load();
  };

  // Until the admin picks a tab: problems if there are any, otherwise everything.
  const active: Filter = filter ?? (data && data.counts.needsAttention > 0 ? "attention" : "all");
  const items = useMemo(() => (data?.items ?? []).filter((i) => inFilter(i, active)), [data, active]);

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
      text: `${money(item.amount, item.currency)} ${item.kind === "refund" ? "refund to" : "payout to"} ${item.personName} is queued. It goes to Paystack within a minute, with a new reference; follow it under "On the way".`,
    });
    await load();
    void resync(["money"]);
  };

  const tabs: Array<{ key: Filter; label: string; count?: number }> = [
    { key: "attention", label: "Needs attention", count: data?.counts.needsAttention },
    { key: "inFlight", label: "On the way", count: data?.counts.inFlight },
    { key: "completed", label: "Paid", count: data?.counts.completed },
    { key: "all", label: "All" },
  ];

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-primary text-2xl sm:text-3xl font-bold tracking-[-0.04em] text-ink">
            Payouts &amp; refunds<span className="text-accent-orange">.</span>
          </h1>
          <p className="text-sm text-ink/70 mt-1 max-w-2xl">
            Money leaving Scrowpoint: payouts to sellers when an order is released and refunds to buyers. They go out
            on their own. Failed or held ones need you once the cause is fixed.
          </p>
        </div>
        <span
          className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-full border border-ink/15 px-3 py-1.5 font-mono text-caption uppercase tracking-wider text-ink/70"
          title={paused ? "Live updates stopped. Reload the page to start them again." : "Checked every few seconds while this tab is open."}
        >
          <span
            aria-hidden="true"
            className={paused ? "h-2 w-2 rounded-full bg-ink/30" : "h-2 w-2 rounded-full bg-trust animate-pulse"}
          />
          {paused ? "Updates paused" : "Live"}
        </span>
      </div>

      {moneyChanged && (
        <div
          role="status"
          aria-live="polite"
          className="sticky top-2 z-20 border border-accent-orange/40 bg-surface shadow-sm p-3 flex items-center justify-between gap-3 rounded-card"
        >
          <span className="flex items-center gap-2 text-sm font-semibold text-ink">
            <BellRing className="h-4 w-4 text-accent-orange shrink-0" />
            Payouts or refunds changed
          </span>
          <button
            type="button"
            onClick={showUpdates}
            className="rounded-full bg-ink text-white px-4 py-1.5 font-mono text-caption font-bold uppercase tracking-wider hover:bg-accent-orange transition-colors"
          >
            Show updates
          </button>
        </div>
      )}

      <div role="tablist" aria-label="Filter payouts" className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active === tab.key}
            onClick={() => setFilter(tab.key)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider transition-colors",
              active === tab.key ? "bg-ink text-white border-ink" : "bg-surface text-ink/70 border-ink/15 hover:border-ink"
            )}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className={cn("ml-1.5", tab.key === "attention" && tab.count > 0 && active !== tab.key && "text-state-error-strong")}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>
      {active === "completed" && (
        <p className="text-xs text-ink/60">The 50 most recent.</p>
      )}

      {notice && (
        <div
          role="status"
          className={cn(
            "flex items-start justify-between gap-3 border p-3 rounded-card text-sm",
            notice.ok ? "border-trust-strong/30 bg-trust/10 text-trust-strong" : "border-state-error/30 bg-state-error/10 text-state-error-strong"
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {loadError && (
        <p className="text-sm text-state-error-strong flex items-center gap-2">
          <AlertTriangle className="h-4 w-4" /> {loadError}
        </p>
      )}

      {data && items.length === 0 && (
        <div className="border border-dashed border-ink-faint rounded-card p-8 text-center text-sm text-ink/60">
          {active === "attention" ? "Nothing needs attention. Every payout and refund is on its way or done." : "Nothing here."}
        </div>
      )}

      <ul className="space-y-3">
        {items.map((item) => {
          const canRetry = ATTENTION.has(item.status);
          const isRefund = item.kind === "refund";
          const isReturnCost = item.kind === "return_cost";
          return (
            <li key={`${item.kind}-${item.id}`} className="border border-ink-faint bg-surface rounded-card p-4 sm:p-5">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-mono text-caption uppercase tracking-wider text-ink/60">
                      {isRefund ? <Undo2 className="h-3.5 w-3.5" /> : <Banknote className="h-3.5 w-3.5" />}
                      {isRefund ? "Refund to buyer" : isReturnCost ? "Return cost to buyer" : "Payout to seller"}
                    </span>
                    <span
                      className={cn(
                        "font-mono text-caption font-bold uppercase tracking-wider px-2 py-0.5 border",
                        STATUS_TONE[item.status]
                      )}
                    >
                      {statusLabel(item)}
                    </span>
                  </div>
                  <p className="font-primary text-lg font-bold text-ink tracking-[-0.02em]">
                    {money(item.amount, item.currency)}
                    <span className="font-secondary text-sm font-normal text-ink/70">
                      {" "}
                      to {item.personName}
                    </span>
                  </p>
                  <p className="text-xs text-ink/65">
                    {item.personEmail && <span>{item.personEmail} · </span>}
                    {item.gadget ? `${item.gadget}, ` : ""}order {shortId(item.orderId)}
                    {isRefund
                      ? ` · back to their card or bank${item.includesFee ? ", fees included" : ""}`
                      : item.account
                        ? ` · ${item.account}`
                        : ""}
                  </p>
                  {item.deducted ? (
                    <p className="text-xs text-ink/65">
                      {money(item.deducted, item.currency)} of {money(item.gross || item.amount + item.deducted, item.currency)}{" "}
                      kept for a return delivery cost the seller owed.
                    </p>
                  ) : null}
                  {item.failureReason && canRetry && (
                    <p className="text-sm text-state-error-strong flex items-start gap-1.5">
                      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                      <span>{item.failureReason}</span>
                    </p>
                  )}
                  <p className="font-mono text-caption text-ink/50">
                    Created {when(item.createdAt)}
                    {item.doneAt && ` · ${isRefund ? "refunded" : "paid"} ${when(item.doneAt)}`}
                    {item.attempts > 0 && ` · ${item.attempts} ${item.attempts === 1 ? "attempt" : "attempts"}`}
                    {item.retriedAt && ` · retried by ${item.retriedByName || "an admin"} ${when(item.retriedAt)}`}
                    {item.reference && ` · ${item.reference}`}
                  </p>
                </div>

                {canRetry && (
                  <div className="lg:w-72 shrink-0 space-y-2">
                    {confirming === item.id ? (
                      <div className="border border-ink/15 rounded-card p-3 space-y-2 bg-paper">
                        <p className="text-xs text-ink">
                          Send {money(item.amount, item.currency)} {isRefund ? "back to" : "to"} {item.personName}
                          {!isRefund && item.account ? ` (${item.account})` : ""} again?
                        </p>
                        <p className="text-caption text-ink/60">
                          Only after the cause is fixed (Paystack balance topped up, transfer OTP off, account
                          corrected).
                          {item.status === "held" && " Held ones are sent on their own once Scrowpoint sees the fix."}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy === item.id}
                            onClick={() => void retry(item)}
                            className="rounded-full bg-ink text-white px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider hover:bg-accent-orange disabled:opacity-50"
                          >
                            {busy === item.id ? "Sending…" : "Yes, send again"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirming(null)}
                            className="rounded-full border border-ink/20 px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider text-ink/70 hover:border-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setNotice(null);
                          setConfirming(item.id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full border border-ink px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider text-ink hover:bg-ink hover:text-white transition-colors"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Retry
                      </button>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default PayoutQueue;

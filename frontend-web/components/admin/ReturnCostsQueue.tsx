"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { adminApi, type AdminReturnCostDTO, type ReturnCostStatus } from "@/lib/api";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { ListNotice, type ListChip } from "@/components/admin/list/parts";
import { formatMoney, formatWhen, pillClass, shortId, type PillTone } from "@/components/admin/list/format";
import { ReturnCostDetail } from "@/components/admin/ReturnCostDetail";

/**
 * Return delivery costs on the admin Payouts page. When a dispute ends with
 * the buyer refunded (the seller at fault), the buyer can claim what they
 * paid to send the device back, with a receipt. Staff approve it (up to the
 * claim) or decline it. An approved cost is taken from the seller's next
 * payouts and then sent to the buyer's bank account; until then it shows
 * here as owed. A row opens in place with the receipt and the decision.
 */

export const RETURN_COST_STATUS: Record<ReturnCostStatus, { label: string; tone: PillTone }> = {
  claimed: { label: "To decide", tone: "warn" },
  owed: { label: "Owed by seller", tone: "muted" },
  collected: { label: "Sending to buyer", tone: "muted" },
  repaid: { label: "Paid to buyer", tone: "good" },
  declined: { label: "Declined", tone: "muted" },
  waived: { label: "Waived", tone: "muted" },
};

type Filter = "claimed" | "owed" | "repaid" | "declined" | "waived" | "all";

const IN_FILTER: Record<Filter, (s: ReturnCostStatus) => boolean> = {
  claimed: (s) => s === "claimed",
  owed: (s) => s === "owed" || s === "collected",
  repaid: (s) => s === "repaid",
  declined: (s) => s === "declined",
  waived: (s) => s === "waived",
  all: () => true,
};

/** What the row's amount means: the claim until it's decided, then what was approved. */
const shownAmount = (item: AdminReturnCostDTO) =>
  formatMoney(item.status === "claimed" || item.status === "declined" ? item.claimedAmount : item.amount, item.currency, { kobo: true });

const Status = ({ item }: { item: AdminReturnCostDTO }) => (
  <span className={pillClass(RETURN_COST_STATUS[item.status].tone)}>{RETURN_COST_STATUS[item.status].label}</span>
);

export function ReturnCostsQueue({ canWaive }: { canWaive: boolean }) {
  const [items, setItems] = useState<AdminReturnCostDTO[] | null>(null);
  const [counts, setCounts] = useState<{ toDecide: number; owed: number; owedAmount: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.listReturnCosts();
    if (!res.ok || !res.data) {
      setLoadError(res.error || "Couldn't load return costs.");
      return;
    }
    setLoadError(null);
    setItems(res.data.items);
    setCounts(res.data.counts);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const done = async (text: string) => {
    setNotice({ ok: true, text });
    setOpenId(null);
    await load();
  };

  // Counted from the full list, which the server sends whole.
  const tally = useMemo(() => {
    const out = {} as Record<Filter, number>;
    for (const key of Object.keys(IN_FILTER) as Filter[]) out[key] = (items ?? []).filter((i) => IN_FILTER[key](i.status)).length;
    return out;
  }, [items]);

  // Until the admin picks a chip: claims to decide if there are any, otherwise everything.
  const active: Filter = filter ?? (tally.claimed > 0 ? "claimed" : "all");
  const shown = useMemo(() => (items ? items.filter((i) => IN_FILTER[active](i.status)) : null), [items, active]);

  const chips: ListChip<Filter>[] = [
    { key: "claimed", label: "To decide", count: items ? tally.claimed : undefined },
    { key: "owed", label: "Owed", count: items ? tally.owed : undefined },
    { key: "repaid", label: "Paid", count: items ? tally.repaid : undefined },
    { key: "declined", label: "Declined", count: items ? tally.declined : undefined },
    ...(tally.waived > 0 || active === "waived" ? [{ key: "waived" as const, label: "Waived", count: tally.waived }] : []),
    { key: "all", label: "All", count: items ? items.length : undefined },
  ];

  const columns: ListColumn<AdminReturnCostDTO>[] = [
    {
      key: "order",
      header: "Order",
      className: "max-w-64",
      cell: (item) => (
        <>
          <span className="block truncate font-medium">{item.gadget || "Gadget"}</span>
          <span className="block text-xs tabular-nums text-ink/65">
            Order {shortId(item.orderId)} · {formatWhen(item.createdAt)}
          </span>
        </>
      ),
    },
    {
      key: "sides",
      header: "Buyer → seller",
      cell: (item) => (
        <>
          <span className="block">{item.buyerName}</span>
          <span className="block text-ink/65">
            <span className="sr-only">paid by </span>
            <span aria-hidden="true">→ </span>
            {item.sellerName}
          </span>
        </>
      ),
    },
    { key: "amount", header: "Amount", align: "right", className: "whitespace-nowrap font-semibold tabular-nums", cell: shownAmount },
    { key: "status", header: "Status", cell: (item) => <Status item={item} /> },
  ];

  return (
    <AdminList
      tableFrom="xl"
      label="Return delivery costs"
      title="Return delivery costs"
      description="When the seller was at fault, the buyer gets back what they paid to send the device back. Check the receipt and approve it, or decline it. An approved cost comes out of the seller's next payouts and is then sent to the buyer's bank account."
      chips={chips}
      activeChip={active}
      onChip={(key) => {
        setFilter(key);
        setOpenId(null);
      }}
      above={
        <>
          {counts && (
            <p className="text-sm text-ink/65">
              {counts.toDecide} to decide · {counts.owed} owed by sellers
              {counts.owed > 0 ? ` (${formatMoney(counts.owedAmount, "NGN")} still to collect)` : ""}
            </p>
          )}
          {notice && (
            <ListNotice tone={notice.ok ? "ok" : "error"} onDismiss={() => setNotice(null)}>
              {notice.text}
            </ListNotice>
          )}
        </>
      }
      rows={shown}
      error={loadError}
      onRetry={load}
      rowKey={(item) => item.id}
      columns={columns}
      selectedKey={openId}
      onSelect={(item) => setOpenId((current) => (current === item.id ? null : item.id))}
      rowLabel={(item) => `${item.buyerName}'s return cost, ${shownAmount(item)}`}
      renderExpanded={(item) => (
        <ReturnCostDetail item={item} canWaive={canWaive} onDone={done} onError={(text) => setNotice({ ok: false, text })} />
      )}
      empty={items && items.length === 0 ? "No return delivery costs yet." : "None here."}
      card={(item) => (
        <>
          <Status item={item} />
          <span className="mt-2 block font-primary text-lg font-semibold tracking-[-0.02em] tabular-nums text-ink">
            {shownAmount(item)}
            <span className="font-secondary text-sm font-normal text-ink/65">
              {" "}
              {item.status === "claimed" ? "claimed by" : "for"} {item.buyerName}, from {item.sellerName}
            </span>
          </span>
          <span className="mt-1 block text-xs tabular-nums text-ink/65">
            {item.gadget ? `${item.gadget}, ` : ""}order {shortId(item.orderId)} · {formatWhen(item.createdAt)}
          </span>
        </>
      )}
    />
  );
}

export default ReturnCostsQueue;

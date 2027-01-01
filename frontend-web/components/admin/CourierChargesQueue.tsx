"use client";

import React, { useCallback, useEffect, useState } from "react";
import { adminApi, type AdminCourierChargeDTO } from "@/lib/api";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { formatMoney, formatWhen, pillClass, shortId } from "@/components/admin/list/format";

/**
 * Courier costs charged to sellers on the admin Payouts page. When a
 * dispute ends with the buyer refunded after a courier Scrowpoint booked had
 * collected the item, the courier cost (what Scrowpoint paid) is taken from
 * the seller's next payouts. Until all of it is taken it shows here as owed.
 * Read only: a mediator can waive it in the ruling.
 */

const owedOf = (c: AdminCourierChargeDTO) => Math.max(0, c.amount - (c.collected ?? 0));

const columns: ListColumn<AdminCourierChargeDTO>[] = [
  {
    key: "order",
    header: "Order",
    className: "max-w-64",
    cell: (c) => (
      <>
        <span className="block truncate font-medium">{c.gadget || "Gadget"}</span>
        <span className="block text-xs tabular-nums text-ink/65">
          Order {shortId(c.orderId)} · {formatWhen(c.createdAt)}
        </span>
      </>
    ),
  },
  { key: "seller", header: "Seller", cell: (c) => c.sellerName },
  {
    key: "amount",
    header: "Courier cost",
    align: "right",
    className: "whitespace-nowrap font-semibold tabular-nums",
    cell: (c) => formatMoney(c.amount, c.currency, { kobo: true }),
  },
  {
    key: "taken",
    header: "Taken so far",
    align: "right",
    className: "whitespace-nowrap tabular-nums",
    cell: (c) => formatMoney(c.collected ?? 0, c.currency, { kobo: true }),
  },
  {
    key: "status",
    header: "Status",
    cell: (c) => (
      <span className={pillClass(c.status === "collected" ? "good" : "warn")}>
        {c.status === "collected" ? "Taken" : `Owed: ${formatMoney(owedOf(c), c.currency, { kobo: true })}`}
      </span>
    ),
  },
];

export function CourierChargesQueue() {
  const [items, setItems] = useState<AdminCourierChargeDTO[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.listReturnCosts();
    if (!res.ok || !res.data) {
      setLoadError(res.error || "Couldn't load courier costs.");
      return;
    }
    setLoadError(null);
    setItems(res.data.courierCharges ?? []);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const owed = (items ?? []).filter((c) => c.status === "owed");
  const stillToTake = owed.reduce((sum, c) => sum + owedOf(c), 0);

  return (
    <AdminList
      tableFrom="xl"
      label="Courier costs charged to sellers"
      title="Courier costs charged to sellers"
      description="When a courier we booked had collected the item and the buyer was refunded because of the seller, the courier cost comes out of the seller's next payouts. What can't be taken yet stays owed. A mediator can waive it in the ruling."
      above={
        owed.length > 0 ? (
          <p className="text-sm text-ink/65">
            {owed.length} owed by sellers ({formatMoney(stillToTake, "NGN", { kobo: true })} still to take)
          </p>
        ) : undefined
      }
      rows={items}
      error={loadError}
      onRetry={load}
      rowKey={(c) => c.id}
      columns={columns}
      empty="No courier costs charged yet."
      card={(c) => (
        <>
          <span className={pillClass(c.status === "collected" ? "good" : "warn")}>
            {c.status === "collected" ? "Taken" : `Owed: ${formatMoney(owedOf(c), c.currency, { kobo: true })}`}
          </span>
          <span className="mt-2 block font-primary text-lg font-semibold tracking-[-0.02em] tabular-nums text-ink">
            {formatMoney(c.amount, c.currency, { kobo: true })}
            <span className="font-secondary text-sm font-normal text-ink/65"> from {c.sellerName}</span>
          </span>
          <span className="mt-1 block text-xs tabular-nums text-ink/65">
            {c.gadget ? `${c.gadget}, ` : ""}order {shortId(c.orderId)} · {formatWhen(c.createdAt)}
          </span>
        </>
      )}
    />
  );
}

export default CourierChargesQueue;

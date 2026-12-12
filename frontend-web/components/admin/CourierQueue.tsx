"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { adminApi, couriersApi, type AdminCourierIssueDTO, type CourierOrderViewDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { AdminPageHeading } from "@/components/admin/AdminPageHeading";
import { AdminList, type ListColumn } from "@/components/admin/list/AdminList";
import { ListNotice, focusRing } from "@/components/admin/list/parts";
import { formatMoney, formatWhen, shortId } from "@/components/admin/list/format";
import { ago } from "@/components/admin/dashboard/format";
import { useNow } from "@/components/admin/dashboard/useAdminOverview";
import { cn } from "@/lib/utils";

/**
 * The admin courier problems list: courier deliveries the system can't settle
 * itself (a failed booking, a label not cancelled after a refund, a returned
 * parcel, a failed pickup, a cancelled courier, a parcel collected or
 * delivered after a cancel). A row opens in place to show the tracking, read
 * from the order's courier view when it opens; "Mark dealt with" takes it off
 * the list.
 */

type Detail = { status: "loading" } | { status: "error" } | { status: "ok"; view: CourierOrderViewDTO };

const rowKey = (item: AdminCourierIssueDTO) => item.orderId;
// Naira rounded to kobo: ₦1,250.75 stays ₦1,250.75.
const naira = (amount: number) => formatMoney(amount, "NGN", { kobo: true });

/** The backend's answer while courier delivery isn't set up (404 "Courier delivery isn't set up"). */
const notSetUp = (error?: string) => /isn.t set up/i.test(error ?? "");

/** "funds_held" → "Funds held", "cancel_failed" → "Cancel failed". */
function words(value?: string) {
  if (!value) return "Not known";
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Newest first; problems without a time go last. */
function newestFirst(items: AdminCourierIssueDTO[]) {
  const at = (item: AdminCourierIssueDTO) => (item.alertAt ? Date.parse(item.alertAt) || 0 : 0);
  return [...items].sort((a, b) => at(b) - at(a));
}

/** Only web addresses: the tracking link comes from the courier company. */
const safeUrl = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : undefined);

const linkClass = cn("rounded-ui font-medium text-ink underline decoration-ink/25 underline-offset-4 hover:decoration-ink", focusRing);

/** 44px tall below xl, where the expanded row is the phone and tablet layout; the table look at xl. */
const tallBelowXl = "inline-flex min-h-11 items-center xl:min-h-0";

function OrderLink({ orderId, tall }: { orderId: string; tall?: boolean }) {
  return (
    <Link
      href={`/escrow/${encodeURIComponent(orderId)}`}
      className={cn(linkClass, "whitespace-nowrap tabular-nums", tall && tallBelowXl)}
      aria-label={`Order ${shortId(orderId)}`}
    >
      {shortId(orderId)}
    </Link>
  );
}

function When({ item, now }: { item: AdminCourierIssueDTO; now: number | null }) {
  if (!item.alertAt) return <span className="text-ink/65">Not recorded</span>;
  return (
    <time dateTime={item.alertAt} title={formatWhen(item.alertAt)}>
      {now ? ago(item.alertAt, now) : formatWhen(item.alertAt)}
    </time>
  );
}

function Fees({ item }: { item: AdminCourierIssueDTO }) {
  return (
    <>
      <span className="block">{naira(item.deliveryFee)}</span>
      <span className="block text-xs text-ink/65">courier {naira(item.courierCost)}</span>
    </>
  );
}

export function CourierQueue() {
  const [items, setItems] = useState<AdminCourierIssueDTO[] | null>(null);
  const [off, setOff] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, Detail>>({});
  const [confirming, setConfirming] = useState<AdminCourierIssueDTO | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const now = useNow();
  // Only the newest list load and the newest courier view per order may land.
  const loadSeq = useRef(0);
  const detailSeq = useRef<Record<string, number>>({});
  const detailInFlight = useRef<Set<string>>(new Set());
  const detailTokens = useRef(0);
  // The open row, for load() to reload its courier view after a list reload.
  const openRef = useRef<string | null>(null);
  // Order ID → the newest list load started before it was resolved; that load and older ones leave it out.
  const resolvedAt = useRef<Record<string, number>>({});

  const open = (key: string | null) => {
    openRef.current = key;
    setOpenKey(key);
  };

  /** Loads an order's courier view, unless a load for it is already on its way. A view already shown stays while it reloads. */
  const loadDetail = useCallback(async (orderId: string) => {
    if (detailInFlight.current.has(orderId)) return;
    detailInFlight.current.add(orderId);
    // One counter for every order, so each token stays unique after a list reload clears them.
    const token = ++detailTokens.current;
    detailSeq.current[orderId] = token;
    setDetails((d) => (d[orderId]?.status === "ok" ? d : { ...d, [orderId]: { status: "loading" } }));
    const res = await couriersApi.forOrder(orderId);
    // A newer load for this order, or a list reload, has started since.
    if (detailSeq.current[orderId] !== token) return;
    detailInFlight.current.delete(orderId);
    setDetails((d) => ({ ...d, [orderId]: res.ok && res.data ? { status: "ok", view: res.data } : { status: "error" } }));
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const res = await adminApi.listCouriers();
    if (seq !== loadSeq.current) return;
    // 404: courier delivery isn't set up on this server.
    const switchedOff = res.status === 404 || (res.ok && res.data && !res.data.enabled);
    if (!switchedOff && (!res.ok || !res.data)) {
      // Rows and courier views on screen stay as they are.
      setLoadError(res.error || "Couldn't load courier problems.");
      return;
    }
    // A fresh list: tracking may have moved on, so courier views load again.
    detailSeq.current = {};
    detailInFlight.current.clear();
    setDetails({});
    setLoadError(null);
    if (switchedOff) {
      openRef.current = null;
      setOpenKey(null);
      setOff(true);
      setItems([]);
      return;
    }
    const fresh = newestFirst((res.data?.items ?? []).filter((i) => !(resolvedAt.current[i.orderId] >= seq)));
    setOff(false);
    setItems(fresh);
    const openId = openRef.current;
    if (openId && fresh.some((i) => i.orderId === openId)) void loadDetail(openId);
    else if (openId) {
      openRef.current = null;
      setOpenKey(null);
    }
  }, [loadDetail]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const toggle = (item: AdminCourierIssueDTO) => {
    const key = rowKey(item);
    const opening = openKey !== key;
    open(opening ? key : null);
    if (opening) void loadDetail(item.orderId);
  };

  /** Off the list now, and out of any list load already on its way. */
  const dropItem = (orderId: string) => {
    resolvedAt.current[orderId] = loadSeq.current;
    setItems((current) => (current ? current.filter((i) => i.orderId !== orderId) : current));
  };

  const resolve = async (item: AdminCourierIssueDTO) => {
    setNotice(null);
    const res = await adminApi.resolveCourier(item.orderId);
    if (res.status === 404 && notSetUp(res.error)) {
      // Courier delivery was switched off meanwhile.
      loadSeq.current++;
      open(null);
      setLoadError(null);
      setOff(true);
      setItems([]);
      return;
    }
    if (res.status === 404) {
      // No open problem on that order: someone else closed it.
      dropItem(item.orderId);
      open(null);
      setNotice({ ok: false, text: `The problem on order ${shortId(item.orderId)} was already closed. The list is up to date.` });
      await load();
      return;
    }
    // Shown inside the dialog, which stays open.
    if (!res.ok) throw new Error(res.error || "Couldn't mark it as dealt with. Try again.");
    dropItem(item.orderId);
    open(null);
    setNotice({ ok: true, text: `The courier problem on order ${shortId(item.orderId)} is marked as dealt with.` });
  };

  const columns: ListColumn<AdminCourierIssueDTO>[] = useMemo(
    () => [
      { key: "alert", header: "Problem", className: "min-w-64", cell: (item) => <span className="block font-medium">{item.alert}</span> },
      { key: "order", header: "Order", interactive: true, cell: (item) => <OrderLink orderId={item.orderId} /> },
      {
        key: "courier",
        header: "Courier",
        className: "max-w-52",
        cell: (item) => (
          <>
            <span className="block truncate">{item.courier || "Not known"}</span>
            {item.shipmentId && <span className="block truncate text-xs tabular-nums text-ink/65">{item.shipmentId}</span>}
          </>
        ),
      },
      { key: "when", header: "Raised", className: "whitespace-nowrap tabular-nums text-ink/80", cell: (item) => <When item={item} now={now} /> },
      {
        key: "fees",
        header: "Fee / courier cost",
        align: "right",
        className: "whitespace-nowrap tabular-nums",
        cell: (item) => <Fees item={item} />,
      },
    ],
    [now]
  );

  const detail = (item: AdminCourierIssueDTO) => {
    const d = details[item.orderId];
    const view = d?.status === "ok" ? d.view : null;
    const trackingUrl = safeUrl(view?.trackingUrl);
    return (
      <div className="flex flex-col gap-4 text-sm lg:flex-row lg:items-start lg:justify-between">
        <dl className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1.5">
          <dt className="text-ink/65">Tracking</dt>
          <dd className="min-w-0">
            {!d || d.status === "loading" ? (
              <span className="text-ink/65">Loading…</span>
            ) : d.status === "error" ? (
              <span className="flex flex-wrap items-center gap-x-3">
                <span className="text-state-error-strong">Couldn&apos;t load the tracking.</span>
                <Button variant="link" size="sm" className="min-h-11 xl:min-h-0" onClick={() => void loadDetail(item.orderId)}>
                  Try again
                </Button>
              </span>
            ) : view?.trackingNumber ? (
              <span className="flex flex-wrap items-center gap-x-3">
                <span className="tabular-nums">{view.trackingNumber}</span>
                {trackingUrl && (
                  <a href={trackingUrl} target="_blank" rel="noopener noreferrer" className={cn(linkClass, tallBelowXl, "gap-1")}>
                    Track it
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                )}
              </span>
            ) : (
              <span className="text-ink/65">No tracking number yet.</span>
            )}
          </dd>
          <dt className="text-ink/65">Booking</dt>
          <dd>{words(view?.bookingStatus || item.bookingStatus)}</dd>
          <dt className="text-ink/65">Escrow</dt>
          <dd>{words(item.escrowState)}</dd>
          <dt className="text-ink/65">Order</dt>
          <dd>
            <OrderLink orderId={item.orderId} tall />
          </dd>
        </dl>

        <div className="shrink-0">
          <Button
            variant="secondary"
            leadingIcon={<CheckCircle2 />}
            onClick={() => {
              setNotice(null);
              setConfirming(item);
            }}
          >
            Mark dealt with
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <AdminPageHeading
        title="Courier problems"
        description="Courier deliveries the system can't settle itself: failed bookings, labels not cancelled after a refund, returned parcels, failed pickups and cancelled couriers. Mark one dealt with once you've sorted it."
      />

      <AdminList
        tableFrom="xl"
        label="Courier problems"
        above={
          notice && (
            <ListNotice tone={notice.ok ? "ok" : "error"} onDismiss={() => setNotice(null)}>
              {notice.text}
            </ListNotice>
          )
        }
        rows={items}
        error={loadError}
        onRetry={load}
        rowKey={rowKey}
        columns={columns}
        selectedKey={openKey}
        onSelect={toggle}
        renderExpanded={detail}
        rowLabel={(item) => `Order ${shortId(item.orderId)}: ${item.alert}`}
        empty={off ? "Courier delivery is switched off." : "No courier problems."}
        card={(item) => (
          <>
            <span className="block font-medium text-ink">{item.alert}</span>
            <span className="mt-1 block text-sm text-ink/80">
              {item.courier || "Courier not known"}
              {item.shipmentId && <span className="tabular-nums text-ink/65"> · {item.shipmentId}</span>}
            </span>
            <span className="mt-1 block text-xs tabular-nums text-ink/65">
              Order {shortId(item.orderId)} · <When item={item} now={now} /> · fee {naira(item.deliveryFee)}, courier {naira(item.courierCost)}
            </span>
          </>
        )}
      />

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        title="Mark this courier problem as dealt with?"
        description="It leaves this list."
        confirmLabel="Mark dealt with"
        onConfirm={() => (confirming ? resolve(confirming) : undefined)}
      />
    </div>
  );
}

export default CourierQueue;

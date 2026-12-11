"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink, Printer, RefreshCw, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { couriersApi, type CourierOrderViewDTO } from "@/lib/api";

/**
 * The courier Scrowpoint booked for this order (card D6): who, the tracking
 * link and the courier's timeline. The seller also gets the label to print;
 * the buyer sees where it's going. Shown only on courier orders.
 */

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

function headline(v: CourierOrderViewDTO, isSeller: boolean): { title: string; body: string } {
  if (v.returnedAt) return { title: "Returned to the seller", body: "The courier says it went back to the seller. No money has moved; our team will contact you." };
  if (v.deliveredAt) return { title: "Delivered", body: isSeller ? "The buyer has 48 hours to check it." : "Check it now. You have 48 hours to report a problem." };
  if (v.pickedUpAt) return { title: "On its way", body: `${v.courier} collected it${v.deliveryTime ? ` and usually delivers in ${v.deliveryTime}` : ""}.` };
  switch (v.bookingStatus) {
    case "booked":
      return isSeller
        ? { title: "Courier booked", body: `${v.courier} will collect it from your pickup address. Pack it well and print the label if you can.` }
        : { title: "Courier booked", body: `${v.courier} will collect it from the seller and bring it to you.` };
    case "failed":
      return isSeller
        ? { title: "Please send it yourself", body: "We couldn't book the courier. Send it the usual way and add the courier and tracking number here. The delivery fee is paid to you." }
        : { title: "The seller will send it", body: "We couldn't book the courier, so the seller will send it themselves. Your payment stays held." };
    case "cancelled":
    case "cancelling":
    case "cancel_failed":
      return { title: "Courier cancelled", body: isSeller ? "Send it the usual way and add the tracking here." : "The courier booking was cancelled." };
    case "booking":
      return { title: "Booking the courier", body: "This usually takes a minute." };
    default:
      return { title: `${v.courier} chosen`, body: "We book the courier as soon as the payment is confirmed." };
  }
}

export function CourierPanel({ orderId, isSeller, refreshKey }: { orderId: string; isSeller: boolean; refreshKey?: string }) {
  const [view, setView] = useState<CourierOrderViewDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [reloads, setReloads] = useState(0);

  // refresh=1 asks the provider for the latest tracking (the button only).
  useEffect(() => {
    let active = true;
    couriersApi
      .forOrder(orderId, reloads > 0)
      .then((res) => {
        if (!active) return;
        if (res.ok && res.data) {
          setView(res.data);
          setFailed(false);
        } else {
          setFailed(true);
        }
      })
      .catch(() => active && setFailed(true))
      .finally(() => active && setRefreshing(false));
    return () => {
      active = false;
    };
  }, [orderId, refreshKey, reloads]);

  if (!view) {
    return failed ? null : (
      <p role="status" className="text-sm text-ink-medium">
        Loading the courier…
      </p>
    );
  }

  const { title, body } = headline(view, isSeller);
  const tracking = view.bookedAt && view.bookingStatus === "booked";
  const events = [...view.events].reverse();
  const address = view.deliveryAddress;

  return (
    <section aria-labelledby="courier-title" className="space-y-4 rounded-card border border-ink/15 bg-surface p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <Truck className="mt-0.5 size-5 shrink-0 text-ink-medium" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <h2 id="courier-title" className="font-primary text-lg font-semibold tracking-[-0.02em]">
            {title}
          </h2>
          <p className="text-sm text-ink-medium">{body}</p>
        </div>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-ink-medium">Courier</dt>
        <dd className="font-medium">{view.courier}</dd>
        {view.trackingNumber && (
          <>
            <dt className="text-ink-medium">Tracking</dt>
            <dd className="font-medium tabular-nums">{view.trackingNumber}</dd>
          </>
        )}
        {address ? (
          <>
            <dt className="text-ink-medium">Delivering to</dt>
            <dd>
              {address.name}, {address.street}, {address.city}, {address.state}
            </dd>
          </>
        ) : view.deliveryCity || view.deliveryState ? (
          <>
            <dt className="text-ink-medium">Delivering to</dt>
            <dd>{[view.deliveryCity, view.deliveryState].filter(Boolean).join(", ")}</dd>
          </>
        ) : null}
      </dl>

      <div className="flex flex-wrap gap-2">
        {tracking && view.trackingUrl && (
          <a
            href={view.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-ink/45 px-4 text-sm font-medium text-ink hover:bg-paper"
          >
            Track it <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        )}
        {isSeller && view.labelUrl && !view.pickedUpAt && (
          <a
            href={view.labelUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-ink/45 px-4 text-sm font-medium text-ink hover:bg-paper"
          >
            <Printer className="size-3.5" aria-hidden="true" /> Print the label
          </a>
        )}
        {tracking && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            loading={refreshing}
            leadingIcon={<RefreshCw aria-hidden="true" />}
            onClick={() => {
              setRefreshing(true);
              setReloads((n) => n + 1);
            }}
          >
            Check for updates
          </Button>
        )}
      </div>

      {events.length > 0 && (
        <ol aria-label="Courier updates" className="space-y-2 border-t border-ink/10 pt-4 text-sm">
          {events.map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex gap-3">
              <span className="w-28 shrink-0 tabular-nums text-ink-medium">{when(e.at)}</span>
              <span>
                {e.description || e.status}
                {e.location ? <span className="text-ink-medium"> · {e.location}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

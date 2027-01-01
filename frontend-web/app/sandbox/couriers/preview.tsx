"use client";

import { useEffect, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { CourierQueue, type CourierQueueApi } from "@/components/admin/CourierQueue";
import type { AdminCourierIssueDTO, CourierOrderViewDTO } from "@/lib/api";

/** Made-up problems: one per kind, with the backend's own sentences. Times are relative to now. */
function fixtures(): AdminCourierIssueDTO[] {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const base = { courier: "GIG Logistics", bookingStatus: "booked", deliveryFee: 4500, courierCost: 3850 };
  return [
    {
      ...base,
      orderId: "7d1f2c9a-4b3e-4f61-9a2d-1c0e5b8a7f01",
      escrowState: "funds_held",
      bookingStatus: "failed",
      courierCost: 0,
      alert:
        "Courier booking failed: The courier provider refused the booking (for example the wallet balance or the rate). The seller was told to send it the usual way.",
      alertAt: ago(12),
    },
    {
      ...base,
      orderId: "2a8e6b41-9c0d-4e72-b3f5-6d1a0c9e8b22",
      escrowState: "refunded",
      courier: "DHL Express",
      shipmentId: "SH-7Q2K9W4R",
      trackingNumber: "4410298837",
      trackingUrl: "https://example.com/track/4410298837",
      bookingStatus: "cancel_failed",
      deliveryFee: 6200,
      courierCost: 5980,
      alert: "The order was refunded but the courier label couldn't be cancelled. Cancel it in the provider's dashboard so the wallet is refunded.",
      alertAt: ago(95),
    },
    {
      ...base,
      orderId: "c4b9e0d2-1f7a-4a38-8e6c-5b2d9f0a1e33",
      escrowState: "in_transit",
      shipmentId: "SH-3M8P1X6T",
      trackingNumber: "GIG-55810374",
      trackingUrl: "https://example.com/track/GIG-55810374",
      alert: "The courier says the parcel was returned to the seller. No money has moved; check with both sides.",
      alertAt: ago(60 * 5),
    },
    {
      ...base,
      orderId: "9e3a7c15-6d2b-4b90-a4f8-0c7e1d5b9a44",
      escrowState: "funds_held",
      courier: "Kwik Delivery",
      shipmentId: "SH-8T4N2V7L",
      alert: "The courier's pickup failed (next step: reattempt). No money has moved.",
      alertAt: ago(60 * 26),
    },
    {
      ...base,
      orderId: "5b0d8f2e-3a9c-4c17-b6e1-7f4a2c0d8e55",
      escrowState: "funds_held",
      courier: "Kwik Delivery",
      shipmentId: "SH-1R6Y3B9C",
      alert: "No rider is coming: the seller must drop the parcel at the courier's hub.",
      alertAt: ago(60 * 30),
    },
    {
      ...base,
      orderId: "e1c6a3b8-7d4f-4e05-9b2a-8d3c1f6e0a66",
      escrowState: "funds_held",
      bookingStatus: "cancelled",
      shipmentId: "SH-6W9D4K2F",
      alert: "The courier cancelled the shipment. The seller was told to send it the usual way.",
      alertAt: ago(60 * 50),
    },
    {
      ...base,
      orderId: "0f9b2d7c-8e1a-4d63-a5c4-9e2b0d7f1a77",
      escrowState: "refunded",
      courier: "Sendbox",
      shipmentId: "SH-2H7J5Q8Z",
      trackingNumber: "SBX009174552",
      deliveryFee: 3250.5,
      courierCost: 2990.75,
      alert: "The courier collected the parcel of an order that was already refunded. Arrange its return with the seller.",
      alertAt: ago(60 * 24 * 4),
    },
  ];
}

function view(item: AdminCourierIssueDTO): CourierOrderViewDTO {
  const at = item.alertAt ?? new Date().toISOString();
  const failed = item.bookingStatus === "failed";
  return {
    provider: "terminal",
    courier: item.courier,
    bookingStatus: item.bookingStatus,
    trackingNumber: item.trackingNumber,
    trackingUrl: item.trackingUrl,
    labelUrl: failed ? undefined : "https://example.com/label.pdf",
    events: failed
      ? []
      : [
          { at: new Date(Date.parse(at) - 3 * 3600_000).toISOString(), status: "confirmed", description: "Shipment booked" },
          { at, status: "pickup_failed", description: "Rider couldn't reach the seller", location: "Lekki, Lagos" },
        ],
    staff: {
      shipmentId: item.shipmentId,
      courierCost: item.courierCost,
      deliveryFee: item.deliveryFee,
      bookingError: failed ? "insufficient wallet balance to complete this shipment" : undefined,
      alert: item.alert,
      alertAt: item.alertAt,
    },
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = <T,>(data: T) => ({ ok: true, status: 200, data }) as never;
const fail = (status: number, error: string) => ({ ok: false, status, error }) as never;

export function CourierQueuePreview() {
  const params = useSearchParams();
  const state = params.get("state") ?? "on";
  const openFirst = params.get("open") === "1";
  const confirm = params.get("confirm") === "1";

  const api = useMemo<CourierQueueApi>(() => {
    const items = fixtures();
    return {
      list: async () => {
        if (state === "loading") return new Promise(() => {});
        await wait(150);
        if (state === "error") return fail(500, "Couldn't load courier problems.");
        if (state === "off") return ok({ enabled: false, configured: false, switchOn: true, items: [] });
        if (state === "paused") {
          return ok({ enabled: false, configured: true, switchOn: false, changedBy: "Ada Obi", changedAt: new Date(Date.now() - 3600_000).toISOString(), items });
        }
        return ok({ enabled: true, configured: true, switchOn: true, items: state === "empty" ? [] : items });
      },
      setSwitch: async (on) => {
        await wait(300);
        if (state === "switch-error") return fail(500, "Couldn't change the switch. Try again.");
        return ok({ enabled: on, configured: true, switchOn: on, changedBy: "Ada Obi", changedAt: new Date().toISOString() });
      },
      resolve: async () => {
        await wait(300);
        if (state === "resolve-error") return fail(500, "Couldn't mark it as dealt with. Try again.");
        return ok({ resolved: true });
      },
      forOrder: async (orderId) => {
        await wait(200);
        const item = items.find((i) => i.orderId === orderId);
        return item ? ok(view(item)) : fail(404, "Not found");
      },
    };
  }, [state]);

  // For screenshots: open the first row, then its "Mark dealt with".
  useEffect(() => {
    if (!openFirst) return;
    const t = window.setTimeout(() => {
      const row = document.querySelector<HTMLElement>("[aria-expanded='false']");
      row?.click();
      if (confirm)
        window.setTimeout(() => {
          const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Mark dealt with");
          button?.click();
        }, 600);
    }, 600);
    return () => window.clearTimeout(t);
  }, [openFirst, confirm]);

  return (
    <main className="min-h-screen bg-paper font-secondary text-ink antialiased">
      <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-8 sm:py-8">
        <CourierQueue api={api} />
      </div>
    </main>
  );
}

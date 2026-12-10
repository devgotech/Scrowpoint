import React from "react";
import { Handshake, MapPin, Truck } from "lucide-react";
import type { DeliveryMethod } from "@/lib/api";
import type { Shipment } from "@/components/escrow/useEscrowOrder";

/** How it's travelling: courier and tracking, the park and driver, or in person. */
export function ShipmentDetails({
  shipment,
  method,
  payOnCollection,
  viewer,
}: {
  shipment: Shipment;
  method: DeliveryMethod;
  payOnCollection?: boolean;
  viewer: "buyer" | "seller";
}) {
  const { park, waybill, courier } = shipment;
  if (park) {
    return (
      <div className="space-y-3 rounded-card bg-paper p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <MapPin className="size-4" aria-hidden="true" />
          Sent through a park
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-medium">From</dt>
          <dd className="font-medium">{park.departPark}</dd>
          <dt className="text-ink-medium">Collect at</dt>
          <dd className="font-medium">{park.arrivalPark}</dd>
          <dt className="text-ink-medium">Driver</dt>
          <dd className="font-medium">{park.driverName}</dd>
          <dt className="text-ink-medium">Driver&apos;s phone</dt>
          <dd>
            <a href={`tel:${park.driverPhone}`} className="font-medium underline underline-offset-4">
              {park.driverPhone}
            </a>
          </dd>
          {waybill && (
            <>
              <dt className="text-ink-medium">Waybill</dt>
              <dd className="break-all font-mono">{waybill}</dd>
            </>
          )}
        </dl>
        {payOnCollection && viewer === "buyer" && (
          <p className="text-sm text-ink-medium">Pay the driver or park for delivery when you collect it.</p>
        )}
      </div>
    );
  }
  if (method === "local_handoff") {
    return (
      <div className="flex items-start gap-2 rounded-card bg-paper p-4 text-sm">
        <Handshake className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          {viewer === "buyer"
            ? "The seller says they've handed it over in person. Only confirm if it's in your hands."
            : "You recorded handing it over in person."}
        </p>
      </div>
    );
  }
  if (!waybill) return null;
  return (
    <div className="space-y-1 rounded-card bg-paper p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <Truck className="size-4" aria-hidden="true" />
        Sent with {courier || "a courier"}
      </p>
      <p className="text-ink-medium">
        Tracking number <span className="break-all font-mono text-ink">{waybill}</span>
      </p>
    </div>
  );
}

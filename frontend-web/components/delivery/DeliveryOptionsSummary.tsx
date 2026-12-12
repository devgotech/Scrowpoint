import React from "react";
import { Truck } from "lucide-react";
import { DELIVERY_METHOD_LABELS } from "@/lib/api";
import type { GadgetDelivery } from "@/components/GadgetListingCard";
import { cn } from "@/lib/utils";

function ngn(kobo: number): string {
  return `₦${Math.round(kobo / 100).toLocaleString("en-NG")}`;
}

/** What delivery costs for a listing, in one line. */
export function deliveryCostText(delivery: GadgetDelivery): string {
  const onlyInPerson = delivery.methods.every((m) => m === "local_handoff");
  if (onlyInPerson) return "Meet the seller in person: no delivery fee.";
  if (delivery.feeMode === "on_collection") {
    const to = [
      delivery.methods.includes("shipping") ? "the courier" : null,
      delivery.methods.includes("park") ? "the driver or park" : null,
    ]
      .filter(Boolean)
      .join(" or ");
    return `You pay ${to || "for delivery"} when it reaches you.`;
  }
  if (delivery.feeMode === "courier")
    return "Courier booked by Scrowpoint, with tracking. You see the price for your address at checkout; it's held in escrow.";
  if (delivery.feeMode !== "checkout") return "Agree delivery with the seller in the trade chat.";
  const { feeSameStateKobo: same, feeOtherStateKobo: other, fromState } = delivery;
  if (same === 0 && other === 0) return "Free delivery.";
  if (same === other) return `${ngn(same)}, paid with your order and held in escrow.`;
  return `${ngn(same)} within ${fromState ?? "the seller's state"}, ${ngn(other)} to other states. Paid with your order and held in escrow.`;
}

/** The delivery methods a listing offers and what delivery costs. */
export function DeliveryOptionsSummary({ delivery, className }: { delivery: GadgetDelivery; className?: string }) {
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <Truck className="mt-0.5 size-5 shrink-0 text-ink-medium" aria-hidden="true" />
      <div className="space-y-0.5">
        <p className="text-base font-medium">{delivery.methods.map((m) => DELIVERY_METHOD_LABELS[m]).join(" · ")}</p>
        <p className="text-sm text-ink-medium">{deliveryCostText(delivery)}</p>
      </div>
    </div>
  );
}

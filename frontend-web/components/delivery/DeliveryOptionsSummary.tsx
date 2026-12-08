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
  if (delivery.feeMode === "on_collection") return "You pay the driver or park when you collect it.";
  if (delivery.feeMode !== "checkout") return "Agree delivery with the seller in the trade chat.";
  const { feeSameStateKobo: same, feeOtherStateKobo: other, fromState } = delivery;
  if (same === 0 && other === 0) return "Free delivery.";
  if (same === other) return `${ngn(same)}, paid with your order and held in escrow.`;
  return `${ngn(same)} within ${fromState ?? "the seller's state"}, ${ngn(other)} to other states. Paid with your order and held in escrow.`;
}

/** The delivery methods a listing offers and what delivery costs. */
export function DeliveryOptionsSummary({ delivery, className }: { delivery: GadgetDelivery; className?: string }) {
  return (
    <div className={cn("space-y-1.5 font-secondary text-xs", className)}>
      <div className="flex items-center gap-1.5 font-mono text-meta font-bold uppercase tracking-wider text-ink">
        <Truck className="h-3.5 w-3.5 text-accent-orange" />
        <span>Delivery</span>
      </div>
      <p className="text-ink/75">{delivery.methods.map((m) => DELIVERY_METHOD_LABELS[m]).join(" · ")}</p>
      <p className="text-ink/65 leading-relaxed">{deliveryCostText(delivery)}</p>
    </div>
  );
}

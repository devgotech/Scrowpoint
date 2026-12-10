"use client";

import React from "react";
import { ButtonLink } from "@/components/ui/button";
import type { EscrowState } from "@/components/EscrowTrackerStepper";
import type { DeliveryMethod, DeviceCheckDTO, ParkDeliveryDTO } from "@/lib/api";
import type { Shipment } from "@/components/escrow/useEscrowOrder";
import { ShipmentDetails } from "@/components/escrow/ShipmentDetails";
import { ShipOrderForm } from "@/components/escrow/ShipOrderForm";
import { DisputeSteps } from "@/components/escrow/dispute/DisputeSteps";

export interface SellerNextStepProps {
  orderId: string;
  state: EscrowState;
  method: DeliveryMethod;
  shipment: Shipment;
  imeiLast4?: string;
  check: DeviceCheckDTO | null;
  onShipped: (shipment: { carrier: string; trackingNumber: string; park?: ParkDeliveryDTO }) => void;
  onDisputeChanged: () => void;
}

/** The seller's actions for each stage, under the Next step title. */
export function SellerNextStep(props: SellerNextStepProps) {
  switch (props.state) {
    case "funds_held":
      return (
        <ShipOrderForm orderId={props.orderId} method={props.method} listingImeiLast4={props.imeiLast4} onShipped={props.onShipped} />
      );
    case "in_transit":
    case "inspection_period":
      return <ShipmentDetails shipment={props.shipment} method={props.method} viewer="seller" />;
    case "disputed":
      return props.check ? (
        <DisputeSteps check={props.check} orderId={props.orderId} onDone={props.onDisputeChanged} />
      ) : (
        <p className="text-sm text-ink-medium">Loading the dispute…</p>
      );
    case "completed":
    case "released_manual":
      return (
        <div>
          <ButtonLink href="/seller/wallet" variant="secondary">
            Wallet and payouts
          </ButtonLink>
        </div>
      );
    case "cancelled":
      return (
        <div>
          <ButtonLink href="/seller/listings" variant="secondary">
            Your listings
          </ButtonLink>
        </div>
      );
    default:
      return null;
  }
}

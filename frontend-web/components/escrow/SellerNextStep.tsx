"use client";

import React from "react";
import { ButtonLink } from "@/components/ui/button";
import type { EscrowState } from "@/components/EscrowTrackerStepper";
import type {
  BackendOrderDTO,
  DeliveryMethod,
  DeviceCheckDTO,
  ParkDeliveryDTO,
  SellerCancelResultDTO,
  ShipCancelDTO,
  ShipExtensionDTO,
} from "@/lib/api";
import { useNow, type Shipment } from "@/components/escrow/useEscrowOrder";
import { SellerShipExtension, SellerShipObjection } from "@/components/escrow/ShipDeadline";
import { ShipmentDetails } from "@/components/escrow/ShipmentDetails";
import { ShipOrderForm } from "@/components/escrow/ShipOrderForm";
import { SellerCancelOrder } from "@/components/escrow/SellerCancelOrder";
import { CancelRequestPanel } from "@/components/escrow/CancelRequestPanel";
import { DisputeSteps } from "@/components/escrow/dispute/DisputeSteps";
import { DeliveryAddress } from "@/components/escrow/DeliveryAddress";

export interface SellerNextStepProps {
  orderId: string;
  state: EscrowState;
  method: DeliveryMethod;
  shipment: Shipment;
  imeiLast4?: string;
  check: DeviceCheckDTO | null;
  onShipped: (shipment: { carrier: string; trackingNumber: string; park?: ParkDeliveryDTO }) => void;
  onDisputeChanged: () => void;
  /** Everything the buyer paid (what they get back if the seller cancels). */
  total: number;
  onCancelled: (result: SellerCancelResultDTO) => void;
  /** The buyer's name, for the cancel request wording. */
  buyerName: string;
  /** The buyer accepted a cancel request: the order is refunded. */
  onMutualCancelled: (order: BackendOrderDTO) => void;
  /** A cancel request ended because the order moved on. */
  onMoved: () => void;
  /** The deadline to send it, the one request for more time, and a missed-deadline cancel. */
  shipBy?: string;
  shipExtension?: ShipExtensionDTO;
  shipCancel?: ShipCancelDTO;
  /** A ship-by step changed the order. */
  onOrder: (order: BackendOrderDTO) => void;
  /** The seller books the courier themselves: show where to send it. */
  sellerCourier?: boolean;
  /** The payout is waiting for a bank account. */
  addBankNeeded?: boolean;
  /** The courier Scrowpoint booked: it collects the parcel, so there is nothing to send by hand. */
  courier?: { name: string; bookingStatus?: string; pickupFailed?: boolean } | null;
}

/** The seller's actions for each stage, under the Next step title. */
export function SellerNextStep(props: SellerNextStepProps) {
  const now = useNow();
  switch (props.state) {
    case "funds_held": {
      const beforeDeadline = Boolean(props.shipBy && Date.parse(props.shipBy) > now);
      return (
        <div className="space-y-6">
          {(props.sellerCourier || (props.courier && (["failed", "cancelled"].includes(props.courier.bookingStatus ?? "") || props.courier.pickupFailed))) && (
            <DeliveryAddress
              orderId={props.orderId}
              title="Send it to"
              note="Use this address and phone number only for this order. They disappear from here 14 days after the order ends."
            />
          )}
          {(props.courier?.bookingStatus === "booked" || props.courier?.bookingStatus === "booking") && !props.courier.pickupFailed ? (
            <div className="space-y-2 text-sm text-ink-medium">
              <p>
                Pack it well, with anything you listed with it, and keep it ready at your pickup address for {props.courier.name}.
              </p>
              <p>You don&apos;t need to add a tracking number. We mark it sent as soon as the courier has it, and tell the buyer.</p>
            </div>
          ) : (
            <ShipOrderForm orderId={props.orderId} method={props.method} listingImeiLast4={props.imeiLast4} onShipped={props.onShipped} />
          )}
          {(props.shipExtension || beforeDeadline) && (
            <SellerShipExtension
              orderId={props.orderId}
              shipBy={beforeDeadline ? props.shipBy : undefined}
              extension={props.shipExtension}
              onOrder={props.onOrder}
            />
          )}
          <CancelRequestPanel
            orderId={props.orderId}
            role="seller"
            total={props.total}
            otherName={props.buyerName}
            onCancelled={props.onMutualCancelled}
            onMoved={props.onMoved}
          />
          <SellerCancelOrder orderId={props.orderId} total={props.total} onCancelled={props.onCancelled} />
        </div>
      );
    }
    case "cancel_pending":
      return props.shipCancel && Date.parse(props.shipCancel.objectBy) > now ? (
        <SellerShipObjection
          orderId={props.orderId}
          startedAt={props.shipCancel.startedAt}
          objectBy={props.shipCancel.objectBy}
          onOrder={props.onOrder}
        />
      ) : (
        <p className="text-sm text-ink-medium">The 24 hours to show proof have ended. The buyer is being refunded.</p>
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
          {props.addBankNeeded ? (
            <ButtonLink href="/seller/wallet?add=bank">Add bank account</ButtonLink>
          ) : (
            <ButtonLink href="/seller/wallet" variant="secondary">
              Wallet and payouts
            </ButtonLink>
          )}
        </div>
      );
    case "refunded":
      return (
        <div>
          <ButtonLink href="/seller/listings" variant="secondary">
            Your listings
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

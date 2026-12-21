"use client";

import React, { useState } from "react";
import { knownFaults } from "@/components/listing/ListingDetails";
import { AlertCircle, CheckCircle2, CreditCard, RefreshCw } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { EscrowState } from "@/components/EscrowTrackerStepper";
import type { BackendOrderDTO, DeliveryMethod, DeviceCheckDTO, ShipCancelDTO, ShipExtensionDTO } from "@/lib/api";
import { useNow, type Shipment } from "@/components/escrow/useEscrowOrder";
import {
  BuyerKeepShipCancelledOrder,
  BuyerShipCancel,
  BuyerShipExtensionAnswer,
  BuyerShipProofDispute,
} from "@/components/escrow/ShipDeadline";
import type { usePaystackPayment } from "@/components/escrow/usePaystackPayment";
import { ShipmentDetails } from "@/components/escrow/ShipmentDetails";
import { CancelRequestPanel } from "@/components/escrow/CancelRequestPanel";
import { DisputeSteps } from "@/components/escrow/dispute/DisputeSteps";

const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;

export interface BuyerNextStepProps {
  orderId: string;
  state: EscrowState;
  method: DeliveryMethod;
  shipment: Shipment;
  payOnCollection: boolean;
  payment: ReturnType<typeof usePaystackPayment>;
  total: number;
  gatewayFee: number;
  /** What the seller gets: the item price plus any delivery fee paid with the order. */
  releaseAmount: number;
  sellerName: string;
  listingId: string;
  /** What the listing says it is, for the checklist. */
  itemName: string;
  imeiLast4?: string;
  /** The faults on the listing, as ordered. */
  faults?: string[];
  check: DeviceCheckDTO | null;
  busy: boolean;
  error: string | null;
  onMarkReceived: () => void;
  /** Throws with a message if the release didn't go through. */
  onRelease: () => Promise<void>;
  onReport: (mode: "problem" | "not_received") => void;
  onDisputeChanged: () => void;
  /** The seller accepted a cancel request: the order is refunded. */
  onMutualCancelled: (order: BackendOrderDTO) => void;
  /** A cancel request ended because the order moved on. */
  onMoved: () => void;
  /** The seller's deadline to send it, their one request for more time, and a missed-deadline cancel. */
  shipBy?: string;
  shipExtension?: ShipExtensionDTO;
  shipCancel?: ShipCancelDTO;
  /** A ship-by step changed the order. */
  onOrder: (order: BackendOrderDTO) => void;
}

/** The buyer's actions for each stage, under the Next step title. */
export function BuyerNextStep(props: BuyerNextStepProps) {
  const { state, payment } = props;
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const now = useNow();

  const error = props.error ? (
    <p role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{props.error}</span>
    </p>
  ) : null;

  if (state === "pending_payment") {
    const working = payment.step !== "idle";
    return (
      <>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button
            size="lg"
            onClick={() => void payment.pay()}
            disabled={working}
            loading={payment.step === "redirecting"}
            leadingIcon={payment.step === "redirecting" ? undefined : <CreditCard aria-hidden="true" />}
          >
            {payment.step === "redirecting" ? "Opening Paystack" : `Pay ${naira(props.total)} on Paystack`}
          </Button>
          <Button
            variant="ghost"
            onClick={payment.check}
            disabled={working}
            leadingIcon={<RefreshCw className={cn(payment.step === "checking" && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />}
          >
            {payment.step === "checking" ? "Checking with Paystack" : "I've paid, check again"}
          </Button>
        </div>
        {props.gatewayFee > 0 && (
          <p className="text-sm text-ink-medium">This includes Paystack&apos;s {naira(props.gatewayFee)} processing fee.</p>
        )}
        <div aria-live="polite">
          {payment.note && (
            <p className="flex items-start gap-1.5 text-sm text-state-warning-strong">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{payment.note}</span>
            </p>
          )}
        </div>
        <p className="border-t border-ink/10 pt-4 text-sm text-ink-medium">
          Changed your mind?{" "}
          <button
            type="button"
            onClick={() => setConfirmingCancel(true)}
            disabled={working}
            className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4 hover:decoration-2 disabled:opacity-45"
          >
            Cancel this order
          </button>
        </p>
        <ConfirmDialog
          open={confirmingCancel}
          onOpenChange={setConfirmingCancel}
          title="Cancel this order?"
          description="You won't be charged, and the gadget goes back on sale. We check with Paystack first: if a payment has already gone through, the order stays and your money is held."
          confirmLabel="Cancel the order"
          cancelLabel="Keep the order"
          tone="danger"
          onConfirm={payment.cancel}
        />
      </>
    );
  }

  if (state === "in_transit") {
    const label =
      props.method === "park" ? "I've collected it" : props.method === "local_handoff" ? "I have it" : "It's arrived";
    return (
      <>
        <ShipmentDetails shipment={props.shipment} method={props.method} payOnCollection={props.payOnCollection} viewer="buyer" />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button size="lg" onClick={props.onMarkReceived} loading={props.busy} disabled={props.busy} leadingIcon={props.busy ? undefined : <CheckCircle2 aria-hidden="true" />}>
            {props.busy ? "Saving" : label}
          </Button>
          {props.shipCancel?.outcome === "seller_shipped" && !props.shipCancel.disputed ? (
            <BuyerShipProofDispute orderId={props.orderId} onDone={props.onDisputeChanged} />
          ) : (
            <Button variant="ghost" onClick={() => props.onReport("not_received")}>
              It hasn&apos;t arrived
            </Button>
          )}
        </div>
        {error}
      </>
    );
  }

  if (state === "inspection_period") {
    return <InspectionChecklist {...props} errorNode={error} />;
  }

  if (state === "disputed") {
    return (
      <>
        {props.check ? (
          <DisputeSteps check={props.check} orderId={props.orderId} onDone={props.onDisputeChanged} />
        ) : (
          <p className="text-sm text-ink-medium">Loading the dispute…</p>
        )}
      </>
    );
  }

  if (state === "funds_held") {
    const late = Boolean(props.shipBy && Date.parse(props.shipBy) <= now);
    return (
      <div className="space-y-6">
        <ShipmentDetails shipment={props.shipment} method={props.method} viewer="buyer" />
        {props.shipExtension?.status === "pending" ? (
          <BuyerShipExtensionAnswer orderId={props.orderId} onOrder={props.onOrder} />
        ) : late ? (
          <BuyerShipCancel orderId={props.orderId} total={props.total} onOrder={props.onOrder} />
        ) : null}
        {/* Past the deadline the buyer can cancel on their own, so asking the
            seller to agree is left out; a request already open still shows. */}
        <CancelRequestPanel
          orderId={props.orderId}
          role="buyer"
          total={props.total}
          otherName={props.sellerName}
          onCancelled={props.onMutualCancelled}
          onMoved={props.onMoved}
          allowAsk={!late}
        />
      </div>
    );
  }

  if (state === "cancel_pending") {
    return <BuyerKeepShipCancelledOrder orderId={props.orderId} onOrder={props.onOrder} />;
  }

  if (state === "cancelled" && props.listingId) {
    return (
      <div>
        <ButtonLink href={`/gadget/${encodeURIComponent(props.listingId)}`} variant="secondary">
          See the gadget
        </ButtonLink>
      </div>
    );
  }

  if (state === "completed" || state === "refunded") {
    return (
      <div>
        <ButtonLink href="/marketplace" variant="secondary">
          Browse the marketplace
        </ButtonLink>
      </div>
    );
  }
  return null;
}

/**
 * The 48-hour check: tick each check before the release button works, so
 * nobody pays out without looking at the IMEI and the gadget first.
 */
function InspectionChecklist(props: BuyerNextStepProps & { errorNode: React.ReactNode }) {
  const faults = knownFaults(props.faults);
  const checks = [
    {
      id: "imei",
      title: props.imeiLast4 ? `The IMEI or serial ends in ${props.imeiLast4}` : "The IMEI or serial matches the listing",
      hint: "Dial *#06# on a phone, or read the label or the About screen in settings.",
    },
    { id: "model", title: `It's the ${props.itemName} on the listing`, hint: "Same model, storage and colour." },
    faults.length > 0
      ? {
          id: "works",
          title: "Nothing is wrong apart from the known faults",
          hint: `The seller listed: ${faults.join(", ")}. Anything else that doesn't work is a problem to report.`,
        }
      : { id: "works", title: "Everything works", hint: "It turns on and charges; the screen, buttons, cameras and sound work." },
    { id: "account", title: "It isn't signed in to someone else's account", hint: "No iCloud, Google or other account lock." },
  ];
  const [ticked, setTicked] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const allTicked = ticked.length === checks.length;

  return (
    <>
      <ShipmentDetails shipment={props.shipment} method={props.method} viewer="buyer" />
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Before you release the payment</legend>
        {checks.map((item) => {
          const on = ticked.includes(item.id);
          return (
            <label
              key={item.id}
              className={cn(
                "flex min-h-12 cursor-pointer items-start gap-3 rounded-ui border px-4 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink has-[:focus-visible]:ring-offset-2",
                on ? "border-ink bg-paper" : "border-ink/25 hover:border-ink/60"
              )}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={(e) =>
                  setTicked((current) => (e.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id)))
                }
                className="mt-0.5 size-4.5 shrink-0 cursor-pointer accent-ink"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-base font-medium">{item.title}</span>
                <span className="text-sm text-ink-medium">{item.hint}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          size="lg"
          onClick={() => setConfirming(true)}
          disabled={!allTicked}
          aria-describedby={allTicked ? undefined : "release-hint"}
          leadingIcon={<CheckCircle2 aria-hidden="true" />}
        >
          Release {naira(props.releaseAmount)} to the seller
        </Button>
        <Button variant="secondary" onClick={() => props.onReport("problem")}>
          Report a problem
        </Button>
      </div>
      {!allTicked && (
        <p id="release-hint" className="text-sm text-ink-medium">
          Tick each check to release the payment. If one fails, report a problem: it pauses the timer and keeps your
          money held.
        </p>
      )}
      {props.errorNode}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Release ${naira(props.releaseAmount)} to ${props.sellerName}?`}
        description="This can't be undone, and you won't be able to report a problem afterwards."
        confirmLabel="Release the payment"
        cancelLabel="Not yet"
        onConfirm={props.onRelease}
      />
    </>
  );
}


"use client";

import React from "react";
import { Check, Truck } from "lucide-react";
import { DELIVERY_METHOD_LABELS, type DeliveryFeeMode, type DeliveryMethod } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useCourierEnabled } from "@/components/delivery/courier";
import { CourierPickupAddress } from "@/components/seller/CourierPickupAddress";

/** The order delivery methods are shown and saved in. */
export const DELIVERY_METHOD_ORDER: DeliveryMethod[] = ["shipping", "park", "local_handoff"];

/** methods with `method` switched on or off, kept in display order. */
export function toggleDeliveryMethod(methods: DeliveryMethod[], method: DeliveryMethod): DeliveryMethod[] {
  return methods.includes(method)
    ? methods.filter((m) => m !== method)
    : DELIVERY_METHOD_ORDER.filter((m) => m === method || methods.includes(m));
}

/**
 * A listing's delivery settings (context_docs/16_delivery_methods.md): the
 * methods the seller accepts and how the buyer pays for delivery. Used when
 * posting a gadget and when editing one.
 */
export function DeliverySettingsFields({
  methods,
  onToggleMethod,
  feeMode,
  onFeeModeChange,
  feeSameState,
  onFeeSameStateChange,
  feeOtherState,
  onFeeOtherStateChange,
  stateName,
}: {
  methods: DeliveryMethod[];
  onToggleMethod: (method: DeliveryMethod) => void;
  feeMode: DeliveryFeeMode | "";
  onFeeModeChange: (mode: DeliveryFeeMode) => void;
  /** Naira. */
  feeSameState: number;
  onFeeSameStateChange: (naira: number) => void;
  feeOtherState: number;
  onFeeOtherStateChange: (naira: number) => void;
  /** The state the gadget ships from. */
  stateName: string;
}) {
  const needsPayment = methods.some((m) => m !== "local_handoff");
  // Courier via Scrowpoint (D6) is offered only while it's switched on; a
  // listing already set to it keeps showing it so the seller can change it.
  const courierOn = useCourierEnabled();
  const offerCourier = courierOn === true || feeMode === "courier";
  // Who the buyer pays when delivery is paid on arrival: depends on the ways chosen.
  const paidOnArrivalTo = [
    methods.includes("shipping") ? "the courier" : null,
    methods.includes("park") ? "the driver or park" : null,
  ]
    .filter(Boolean)
    .join(" or ");
  return (
    <>
      {/* Delivery methods */}
      <div className="space-y-5">
        <div className="flex items-center gap-2">
          <Truck className="h-4 w-4 text-accent-orange" />
          <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
            How can the buyer get it?
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 border border-ink-faint bg-surface divide-y sm:divide-y-0 sm:divide-x divide-ink-faint rounded-card">
          {(
            [
              { id: "shipping", hint: "GIG, DHL or any courier with a tracking number" },
              { id: "park", hint: "A driver from a motor park; the buyer collects it at the arrival park" },
              { id: "local_handoff", hint: "You meet the buyer and hand it over" },
            ] as { id: DeliveryMethod; hint: string }[]
          ).map((item) => {
            const isSelected = methods.includes(item.id);
            return (
              <button
                key={item.id}
                id={`delivery-method-${item.id}`}
                type="button"
                role="checkbox"
                aria-checked={isSelected}
                onClick={() => onToggleMethod(item.id)}
                className={cn(
                  "p-4 text-left transition-colors",
                  isSelected ? "bg-ink text-primary-foreground" : "bg-surface text-ink hover:bg-paper"
                )}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <span
                    className={cn(
                      "flex h-4 w-4 items-center justify-center border",
                      isSelected ? "border-accent-orange bg-accent-orange" : "border-ink/30"
                    )}
                  >
                    {isSelected && <Check className="h-3 w-3 text-on-accent" aria-hidden="true" />}
                  </span>
                  {DELIVERY_METHOD_LABELS[item.id]}
                </div>
                <div className={cn("text-sm font-secondary mt-1", isSelected ? "text-primary-foreground/80" : "text-ink-medium")}>
                  {item.hint}
                </div>
              </button>
            );
          })}
        </div>

        {methods.includes("park") && (
          <div className="border border-state-warning/40 bg-state-warning/15 p-4 font-secondary text-xs text-state-warning-strong leading-relaxed rounded-card">
            Use a reliable courier or driver. Scrowpoint holds the buyer&apos;s payment until the gadget
            arrives and is checked, but we aren&apos;t responsible for a gadget that is lost or damaged on
            the way. If a gadget goes missing in delivery, the buyer is refunded and you&apos;ll need to
            take it up with the driver or courier.
          </div>
        )}
      </div>

      {/* Who pays for delivery */}
      {needsPayment && (
        <div className="space-y-4">
          <h3 className="font-primary text-base font-bold tracking-[-0.02em] text-ink">
            How does the buyer pay for delivery?
          </h3>
          <div
            className={cn("grid grid-cols-1 gap-3", offerCourier ? "sm:grid-cols-3" : "sm:grid-cols-2")}
            role="radiogroup"
            aria-label="How the buyer pays for delivery"
          >
            {(
              [
                {
                  id: "checkout",
                  title: "With the order",
                  hint: "You set the fee. It's held in escrow and paid to you with the gadget. Set ₦0 for free delivery.",
                },
                {
                  id: "on_collection",
                  title: methods.includes("shipping") ? "When it arrives" : "When collecting it",
                  hint: `The buyer pays ${paidOnArrivalTo || "for delivery"} directly. No delivery money goes through Scrowpoint.`,
                },
                ...(offerCourier
                  ? [
                      {
                        id: "courier",
                        title: "Courier via Scrowpoint",
                        hint: "The buyer pays the courier's price at checkout. We book the courier to collect it from you, with tracking.",
                      },
                    ]
                  : []),
              ] as { id: DeliveryFeeMode; title: string; hint: string }[]
            ).map((item) => {
              const isSelected = feeMode === item.id;
              return (
                <button
                  key={item.id}
                  id={`delivery-fee-${item.id}`}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => onFeeModeChange(item.id)}
                  className={cn(
                    "p-4 text-left border rounded-card transition-colors",
                    isSelected ? "border-ink bg-ink text-primary-foreground" : "border-ink-faint bg-surface text-ink hover:border-ink/40"
                  )}
                >
                  <div className="text-sm font-semibold">{item.title}</div>
                  <div className={cn("text-sm font-secondary mt-1", isSelected ? "text-primary-foreground/80" : "text-ink-medium")}>
                    {item.hint}
                  </div>
                </button>
              );
            })}
          </div>

          {feeMode === "courier" && (
            <div className="space-y-3">
              {!methods.includes("shipping") && (
                <p role="alert" className="text-sm text-state-error-strong">
                  Courier via Scrowpoint needs Courier as one of the ways to get it.
                </p>
              )}
              {courierOn === false && (
                <p role="alert" className="text-sm text-state-error-strong">
                  Courier via Scrowpoint isn&apos;t available right now. Choose another way for the buyer to pay for delivery.
                </p>
              )}
              <p className="text-sm text-ink-medium">
                The delivery fee pays for the courier, so it isn&apos;t paid to you. Park and in-person delivery, if you
                offer them, are paid when collecting.
              </p>
              <CourierPickupAddress />
            </div>
          )}

          {feeMode === "checkout" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {(
                [
                  { id: "fee-same", label: `Delivery fee within ${stateName || "your state"}`, value: feeSameState, set: onFeeSameStateChange },
                  { id: "fee-other", label: "Delivery fee to other states", value: feeOtherState, set: onFeeOtherStateChange },
                ] as const
              ).map((field) => (
                <div key={field.id} className="space-y-2">
                  <label htmlFor={field.id} className="block text-sm font-medium text-ink">
                    {field.label}
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm font-bold text-ink/60">₦</span>
                    <input
                      id={field.id}
                      type="number"
                      min={0}
                      max={100000}
                      step={500}
                      value={field.value}
                      onChange={(e) => field.set(Math.min(100000, Math.max(0, Math.round(Number(e.target.value) || 0))))}
                      className="h-11 w-full rounded-ui border border-ink/15 bg-surface pl-8 pr-3.5 font-mono text-sm text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

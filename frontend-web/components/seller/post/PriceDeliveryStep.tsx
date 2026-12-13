"use client";

import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DeliverySettingsFields, toggleDeliveryMethod } from "@/components/seller/DeliverySettingsFields";
import { DELIVERY_METHOD_LABELS, NIGERIAN_STATES } from "@/lib/api";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";
import { formatKoboToNgn, type PostGadgetForm } from "./usePostGadget";

/**
 * Step 4: the price, where it ships from and how it's delivered, what the
 * seller gets, then a last check of every step before publishing.
 */
export function PriceDeliveryStep({ form }: { form: PostGadgetForm }) {
  const {
    askingPriceKobo,
    setAskingPriceKobo,
    stateRegion,
    setStateRegion,
    pickupCity,
    setPickupCity,
    deliveryMethods,
    setDeliveryMethods,
    deliveryFeeMode,
    setDeliveryFeeMode,
    feeSameStateNaira,
    setFeeSameStateNaira,
    feeOtherStateNaira,
    setFeeOtherStateNaira,
    needsDeliveryPayment,
    feesAtCheckout,
    feeRateBps,
    escrowFeeKobo,
    sameStateFeeKobo,
    otherStateFeeKobo,
    sellerNetPayoutKobo,
  } = form;

  return (
    <>
      <Field label="Your price" hint="All of it is paid to you. The buyer pays the escrow fee on top." id="sell-price" required>
        <Input
          type="number"
          inputMode="numeric"
          min={0}
          step={1000}
          leading="₦"
          value={askingPriceKobo > 0 ? Math.round(askingPriceKobo / 100) : ""}
          onChange={(e) => {
            const nairaVal = Math.max(0, Number(e.target.value));
            setAskingPriceKobo(Math.round(nairaVal * 100));
          }}
          className="font-semibold tabular-nums"
        />
      </Field>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Field label="State it ships from" id="ship-state" required>
          <Select value={stateRegion} onChange={(e) => setStateRegion(e.target.value)} placeholder="Choose a state">
            {NIGERIAN_STATES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="City or area" hint="e.g. Ikeja" id="ship-city" required>
          <Input value={pickupCity} onChange={(e) => setPickupCity(e.target.value)} autoComplete="address-level2" />
        </Field>
      </div>

      <DeliverySettingsFields
        methods={deliveryMethods}
        onToggleMethod={(m) => setDeliveryMethods((current) => toggleDeliveryMethod(current, m))}
        feeMode={deliveryFeeMode}
        onFeeModeChange={setDeliveryFeeMode}
        feeSameState={feeSameStateNaira}
        onFeeSameStateChange={setFeeSameStateNaira}
        feeOtherState={feeOtherStateNaira}
        onFeeOtherStateChange={setFeeOtherStateNaira}
        stateName={stateRegion}
      />

      <section aria-labelledby="sell-money-heading" className="rounded-card border border-ink/15 text-sm">
        <h3 id="sell-money-heading" className="rounded-t-card border-b border-ink/10 bg-paper px-5 py-3.5 font-semibold">
          What you get and what the buyer pays
        </h3>
        <dl className="divide-y divide-ink/10">
          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <dt className="text-ink-medium">Your asking price</dt>
            <dd className="shrink-0 whitespace-nowrap tabular-nums">{formatKoboToNgn(askingPriceKobo)}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <dt className="text-ink-medium">Escrow fee, paid by the buyer ({feeRateBps / 100}%)</dt>
            <dd className="shrink-0 whitespace-nowrap tabular-nums text-ink-medium">+{formatKoboToNgn(escrowFeeKobo)}</dd>
          </div>
          {feesAtCheckout && (
            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
              <dt className="text-ink-medium">Delivery (within {stateRegion || "your state"} / other states)</dt>
              <dd className="shrink-0 whitespace-nowrap text-right tabular-nums text-ink-medium">
                +{formatKoboToNgn(sameStateFeeKobo)} / +{formatKoboToNgn(otherStateFeeKobo)}
              </dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-4 px-5 py-3.5">
            <dt className="text-ink-medium">Buyer pays{feesAtCheckout ? ` (within ${stateRegion || "your state"})` : ""}</dt>
            <dd className="shrink-0 whitespace-nowrap tabular-nums text-ink-medium">{formatKoboToNgn(askingPriceKobo + escrowFeeKobo + sameStateFeeKobo)}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-4 text-base font-semibold">
            <dt>You get{feesAtCheckout ? " (plus the delivery fee)" : ""}</dt>
            <dd className="shrink-0 whitespace-nowrap tabular-nums text-trust-strong">{formatKoboToNgn(sellerNetPayoutKobo)}</dd>
          </div>
        </dl>
        <p className="border-t border-ink/10 px-5 py-3 text-xs text-ink-medium">
          Plus Paystack&apos;s payment processing fee, shown to the buyer at checkout.
          {needsDeliveryPayment && deliveryFeeMode === "on_collection"
            ? " The buyer pays for delivery separately when collecting it."
            : needsDeliveryPayment && deliveryFeeMode === "courier"
              ? " The buyer also pays the courier's price at checkout; it pays for the courier we book."
              : ""}
        </p>
      </section>

      <CheckAndPublish form={form} />
    </>
  );
}

/** One line per step with its main answers, and a way back to change them. */
function CheckAndPublish({ form }: { form: PostGadgetForm }) {
  const { brand, model, storage, cat, condition, batteryNumber, photos, video, askingPriceKobo, deliveryMethods, pickupCity, stateRegion, goToStep } =
    form;

  const conditionTitle = LISTING_CONDITIONS.find((item) => item.id === condition)?.title;
  const missing = "Not added yet";
  const rows: { step: number; label: string; value: string; focusId?: string }[] = [
    {
      step: 1,
      label: "Details",
      value: [brand, model.trim(), storage].filter(Boolean).join(" · ") || missing,
    },
    {
      step: 2,
      label: "Condition",
      value: conditionTitle
        ? `${conditionTitle}${cat.hasBattery && batteryNumber !== null ? ` · battery ${batteryNumber}%` : ""}`
        : missing,
    },
    {
      step: 3,
      label: "Photos",
      value:
        photos.length === 0
          ? missing
          : `${photos.length} ${photos.length === 1 ? "photo" : "photos"}${video ? " and a video" : ""}`,
    },
    {
      step: 4,
      label: "Price and delivery",
      value:
        [
          askingPriceKobo > 0 ? formatKoboToNgn(askingPriceKobo) : "",
          deliveryMethods.map((m) => DELIVERY_METHOD_LABELS[m]).join(", "),
          [pickupCity.trim(), stateRegion].filter(Boolean).join(", "),
        ]
          .filter(Boolean)
          .join(" · ") || missing,
      focusId: "sell-price",
    },
  ];

  return (
    <section aria-labelledby="sell-check-heading" className="space-y-3">
      <h3 id="sell-check-heading" className="font-primary text-lg font-semibold tracking-[-0.02em]">
        Check and publish
      </h3>
      <ul className="divide-y divide-ink/10 rounded-card border border-ink/15">
        {rows.map((row) => (
          <li key={row.step} className="flex items-center justify-between gap-3 px-4 py-2 sm:px-5">
            <div className="min-w-0 py-1.5">
              <p className="text-sm font-medium">{row.label}</p>
              <p className="break-words text-sm text-ink-medium">{row.value}</p>
            </div>
            <Button
              variant="link"
              onClick={() => goToStep(row.step, row.focusId)}
              aria-label={`Change ${row.label.toLowerCase()}`}
              className="min-h-11 shrink-0 px-1"
            >
              Change
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

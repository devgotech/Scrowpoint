"use client";

import React, { useState } from "react";
import { Check, Loader2, Truck } from "lucide-react";
import { ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import {
  ordersApi,
  type DeliveryMethod,
  type ParkDeliveryDTO,
  SHIP_CARRIER_MAX_LENGTH,
  SHIP_TRACKING_MAX_LENGTH,
  SHIP_TRACKING_PATTERN,
} from "@/lib/api";

export interface ShipOrderFormProps {
  orderId: string;
  /** Last 4 of the IMEI or serial on the listing, to check against the box. */
  listingImeiLast4?: string;
  /** How the buyer chose to get it: courier (default), park, or in person. */
  method?: DeliveryMethod;
  /** Called with what was saved once the order is on its way. */
  onShipped: (shipment: { carrier: string; trackingNumber: string; park?: ParkDeliveryDTO }) => void;
}

const collapse = (value: string) => value.trim().replace(/\s+/g, " ");

/** A Nigerian mobile number, as the server accepts it. */
const NG_MOBILE = /^(?:\+?234|0)[789]\d{9}$/;

/**
 * Seller-only form in the escrow room: the seller enters the courier and
 * tracking number once the buyer's payment is held, which moves the order to
 * in transit and emails the buyer the tracking.
 */
export function ShipOrderForm({ orderId, listingImeiLast4, method = "shipping", onShipped }: ShipOrderFormProps) {
  const isPark = method === "park";
  const isInPerson = method === "local_handoff";
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [park, setPark] = useState<ParkDeliveryDTO>({ departPark: "", arrivalPark: "", driverName: "", driverPhone: "" });
  const setParkField = (field: keyof ParkDeliveryDTO) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setPark((current) => ({ ...current, [field]: e.target.value }));
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [photosUploading, setPhotosUploading] = useState(false);
  const [imeiLast4, setImeiLast4] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanCarrier = isPark || isInPerson ? "" : collapse(carrier);
    const cleanTracking = isInPerson ? "" : collapse(trackingNumber);
    const cleanPark: ParkDeliveryDTO = {
      departPark: collapse(park.departPark),
      arrivalPark: collapse(park.arrivalPark),
      driverName: collapse(park.driverName),
      driverPhone: park.driverPhone.replace(/[\s()-]/g, ""),
    };
    if (isPark) {
      if (!cleanPark.departPark || !cleanPark.arrivalPark || !cleanPark.driverName) {
        setError("Enter the departure park, the arrival park and the driver's name.");
        return;
      }
      if (!NG_MOBILE.test(cleanPark.driverPhone)) {
        setError("Enter the driver's phone number, like 08031234567.");
        return;
      }
    } else if (!isInPerson && (!cleanCarrier || !cleanTracking)) {
      setError("Enter the courier and the tracking number.");
      return;
    }
    if (cleanTracking && !SHIP_TRACKING_PATTERN.test(cleanTracking)) {
      setError("The tracking number may only contain letters, digits, spaces and - _ / .");
      return;
    }

    if (photosUploading) {
      setError("Wait for the photos to finish uploading.");
      return;
    }
    if (photos.length === 0) {
      setError("Add at least one photo of the gadget showing its IMEI or serial (step 1).");
      return;
    }
    const last4 = imeiLast4.trim().toUpperCase();
    if (listingImeiLast4 && last4.length !== 4) {
      setError("Enter the last 4 digits of the IMEI or serial of the device you're sending.");
      return;
    }
    if (listingImeiLast4 && last4 !== listingImeiLast4.toUpperCase()) {
      setError(
        "Those digits don't match the gadget you listed. Check you're sending the right one, and read the IMEI again (dial *#06# on a phone)."
      );
      return;
    }

    setIsSubmitting(true);
    setError(null);
    const res = await ordersApi.ship(orderId, {
      carrier: cleanCarrier,
      trackingNumber: cleanTracking,
      packingPhotoKeys: photos.map((photo) => photo.key),
      imeiLast4: last4,
      ...(isPark ? { park: cleanPark } : {}),
    });
    setIsSubmitting(false);
    if (!res.ok) {
      setError(res.error || "We couldn't save the shipment. Please try again.");
      return;
    }
    onShipped({
      carrier: res.data?.trackingCarrier || cleanCarrier,
      trackingNumber: res.data?.trackingNumber || cleanTracking,
      park: res.data?.park ?? (isPark ? cleanPark : undefined),
    });
  };

  const inputClass =
    "h-12 w-full rounded-ui border border-ink/30 bg-surface px-4 text-base text-ink placeholder:text-ink/50 focus:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink";
  const labelClass = "block text-sm font-medium text-ink";

  // Numbered so the seller can see how many steps there are and where they are.
  let n = 0;
  const step = () => ++n;

  return (
    <form onSubmit={handleSubmit} className="space-y-6" noValidate>
      <ShipStep
        number={step()}
        title={isInPerson ? "Take photos before you meet" : "Take photos before you seal the box"}
        why="These photos protect you. If the buyer says it's faulty, or sends back a different gadget, a mediator compares them with what you sent. Only the buyer and a mediator can see them."
      >
        <ul className="space-y-1.5 text-sm text-ink">
          <li className="flex gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
            <span>
              The gadget switched on, showing its IMEI. On a phone, dial <span className="font-mono">*#06#</span>; on
              anything else, photograph the serial label.
            </span>
          </li>
          <li className="flex gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
            <span>{isInPerson ? "The front and back, so its condition is on record." : "The gadget in the box, before you close it."}</span>
          </li>
          {isPark && (
            <li className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
              <span>The sealed parcel with the driver, and the waybill if you got one.</span>
            </li>
          )}
        </ul>
        <ProofPhotoPicker
          referenceId={orderId}
          photos={photos}
          onChange={setPhotos}
          onBusyChange={setPhotosUploading}
          label="Your photos"
          hint="At least one is needed: the one showing the IMEI or serial."
        />
      </ShipStep>

      {listingImeiLast4 && (
        <ShipStep
          number={step()}
          title="Confirm it's the gadget you listed"
          why="Read the IMEI or serial off the gadget in your hand and type its last 4 characters. We check them against your listing, so the buyer knows it's the same gadget."
        >
          <div>
            <label htmlFor="ship-imei-last4" className={`${labelClass} mb-2`}>
              Last 4 of the IMEI or serial
            </label>
            <input
              id="ship-imei-last4"
              name="imeiLast4"
              type="text"
              inputMode="text"
              required
              autoComplete="off"
              spellCheck={false}
              maxLength={4}
              placeholder="7518"
              value={imeiLast4}
              onChange={(e) => setImeiLast4(e.target.value.replace(/[^0-9A-Za-z]/g, ""))}
              className={`${inputClass.replace("w-full", "w-40")} font-mono tracking-[0.3em]`}
            />
          </div>
        </ShipStep>
      )}

      {isPark && (
        <ShipStep
          number={step()}
          title="Add the park and driver"
          why="The buyer needs these to collect it. Use a driver you trust: if it's lost on the way, the buyer is refunded and you'd have to take it up with the driver or park."
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {(
              [
                { field: "departPark", label: "Park you're sending from", placeholder: "e.g. Jibowu, Lagos", type: "text" },
                { field: "arrivalPark", label: "Park the buyer collects from", placeholder: "e.g. Iwo Road, Ibadan", type: "text" },
                { field: "driverName", label: "Driver's name", placeholder: "e.g. Musa Bello", type: "text" },
                { field: "driverPhone", label: "Driver's phone", placeholder: "e.g. 08031234567", type: "tel" },
              ] as const
            ).map((item) => (
              <div key={item.field}>
                <label htmlFor={`ship-${item.field}`} className={`${labelClass} mb-2`}>
                  {item.label}
                </label>
                <input
                  id={`ship-${item.field}`}
                  type={item.type}
                  required
                  autoComplete="off"
                  maxLength={80}
                  placeholder={item.placeholder}
                  value={park[item.field]}
                  onChange={setParkField(item.field)}
                  className={inputClass}
                />
              </div>
            ))}
            <div className="sm:col-span-2">
              <label htmlFor="ship-tracking" className={`${labelClass} mb-2`}>
                Waybill number <span className="font-normal text-ink-medium">(if you got one)</span>
              </label>
              <input
                id="ship-tracking"
                name="trackingNumber"
                type="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={SHIP_TRACKING_MAX_LENGTH}
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
        </ShipStep>
      )}

      {!isPark && !isInPerson && (
        <ShipStep
          number={step()}
          title="Add the courier and tracking number"
          why="You'll find both on the courier's receipt. We send them to the buyer so they can follow the parcel."
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ship-carrier" className={`${labelClass} mb-2`}>
                Courier
              </label>
              <input
                id="ship-carrier"
                name="carrier"
                type="text"
                required
                autoComplete="off"
                maxLength={SHIP_CARRIER_MAX_LENGTH}
                placeholder="e.g. GIG Logistics"
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ship-tracking" className={`${labelClass} mb-2`}>
                Tracking number
              </label>
              <input
                id="ship-tracking"
                name="trackingNumber"
                type="text"
                required
                autoComplete="off"
                spellCheck={false}
                maxLength={SHIP_TRACKING_MAX_LENGTH}
                placeholder="e.g. GIG-48213377"
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
        </ShipStep>
      )}

      <div className="space-y-3 border-t border-ink/10 pt-5">
        {error && (
          <p role="alert" className="text-sm text-state-error-strong">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={isSubmitting || photosUploading}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-surface transition-colors hover:bg-ink/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:opacity-45"
        >
          {isSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Truck className="size-4" aria-hidden="true" />}
          <span>
            {isSubmitting ? "Saving…" : photosUploading ? "Waiting for photos to upload…" : isInPerson ? "I've handed it over" : "I've sent it"}
          </span>
        </button>
        <p className="text-center text-sm text-ink-medium">
          {isInPerson
            ? "The buyer then confirms they have it and gets 48 hours to check it."
            : "We tell the buyer it's on the way. Once it arrives, they have 48 hours to check it."}
        </p>
      </div>
    </form>
  );
}

/** One numbered step of sending the order: what to do, and why it matters. */
function ShipStep({ number, title, why, children }: { number: number; title: string; why: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`ship-step-${number}`} className="flex gap-3 sm:gap-4">
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-semibold tabular-nums text-surface"
      >
        {number}
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div>
          <h3 id={`ship-step-${number}`} className="text-base font-semibold text-ink">
            <span className="sr-only">Step {number}: </span>
            {title}
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-medium">{why}</p>
        </div>
        {children}
      </div>
    </section>
  );
}

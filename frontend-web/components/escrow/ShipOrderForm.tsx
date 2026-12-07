"use client";

import React, { useState } from "react";
import { Loader2, Truck } from "lucide-react";
import { ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import {
  ordersApi,
  SHIP_CARRIER_MAX_LENGTH,
  SHIP_TRACKING_MAX_LENGTH,
  SHIP_TRACKING_PATTERN,
} from "@/lib/api";

export interface ShipOrderFormProps {
  orderId: string;
  /** Last 4 of the IMEI or serial on the listing, to check against the box. */
  listingImeiLast4?: string;
  /** Called with the saved courier and tracking once the order is in transit. */
  onShipped: (shipment: { carrier: string; trackingNumber: string }) => void;
}

const collapse = (value: string) => value.trim().replace(/\s+/g, " ");

/**
 * Seller-only form in the escrow room: the seller enters the courier and
 * tracking number once the buyer's payment is held, which moves the order to
 * in transit and emails the buyer the tracking.
 */
export function ShipOrderForm({ orderId, listingImeiLast4, onShipped }: ShipOrderFormProps) {
  const [carrier, setCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [photosUploading, setPhotosUploading] = useState(false);
  const [imeiLast4, setImeiLast4] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanCarrier = collapse(carrier);
    const cleanTracking = collapse(trackingNumber);
    if (!cleanCarrier || !cleanTracking) {
      setError("Enter the courier and the tracking number.");
      return;
    }
    if (!SHIP_TRACKING_PATTERN.test(cleanTracking)) {
      setError("The tracking number may only contain letters, digits, spaces and - _ / .");
      return;
    }

    if (photosUploading) {
      setError("Wait for the photos to finish uploading.");
      return;
    }
    if (photos.length === 0) {
      setError("Add a photo of the device packed, showing its IMEI label or *#06# screen.");
      return;
    }
    const last4 = imeiLast4.trim().toUpperCase();
    if (listingImeiLast4 && last4.length !== 4) {
      setError("Enter the last 4 digits of the IMEI or serial of the device you're sending.");
      return;
    }
    if (listingImeiLast4 && last4 !== listingImeiLast4.toUpperCase()) {
      setError(
        `Those digits don't match your listing, which ends ${listingImeiLast4}. Check you're packing the right device.`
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
    });
    setIsSubmitting(false);
    if (!res.ok) {
      setError(res.error || "We couldn't save the shipment. Please try again.");
      return;
    }
    onShipped({
      carrier: res.data?.trackingCarrier || cleanCarrier,
      trackingNumber: res.data?.trackingNumber || cleanTracking,
    });
  };

  const inputClass =
    "w-full h-11 border border-ink-faint bg-paper px-3 text-sm text-ink placeholder:text-ink/40 focus:outline-none focus:border-ink rounded-ui";

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <p className="font-secondary text-xs text-ink/75 leading-relaxed">
        The buyer&apos;s payment is held in escrow. Before you seal the box,
        photograph the device with its IMEI label or <span className="font-mono">*#06#</span>{" "}
        screen showing. If it ever comes back, you&apos;ll check the return against it.
      </p>

      <ProofPhotoPicker
        referenceId={orderId}
        photos={photos}
        onChange={setPhotos}
        onBusyChange={setPhotosUploading}
        label="Packing photos"
        hint="At least one, showing the device and its IMEI or serial. Only the buyer and a mediator see them."
      />

      {listingImeiLast4 && (
        <div className="space-y-1.5">
          <label
            htmlFor="ship-imei-last4"
            className="font-mono text-caption uppercase tracking-wider font-bold text-ink/70"
          >
            Last 4 of the IMEI or serial in the box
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
            placeholder="e.g. 7518"
            value={imeiLast4}
            onChange={(e) => setImeiLast4(e.target.value.replace(/[^0-9A-Za-z]/g, ""))}
            className={`${inputClass.replace("w-full", "w-32")} font-mono tracking-[0.3em]`}
          />
          <p className="font-secondary text-meta text-ink/65">
            Dial <span className="font-mono">*#06#</span> on the phone, or read the label. It must match
            your listing.
          </p>
        </div>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor="ship-carrier"
          className="font-mono text-caption uppercase tracking-wider font-bold text-ink/70"
        >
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

      <div className="space-y-1.5">
        <label
          htmlFor="ship-tracking"
          className="font-mono text-caption uppercase tracking-wider font-bold text-ink/70"
        >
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

      {error && (
        <p role="alert" className="font-secondary text-xs text-state-error-strong">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={isSubmitting || photosUploading}
        className="btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-60 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2"
      >
        {isSubmitting ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Truck className="h-4 w-4 text-accent-orange" />
        )}
        <span>{isSubmitting ? "Saving…" : "Mark as Shipped"}</span>
      </button>
    </form>
  );
}

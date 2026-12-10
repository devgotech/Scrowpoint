"use client";

import React, { useState } from "react";
import {
  Loader2,
  PackageCheck,
  ScanLine,
} from "lucide-react";
import {
  ProofPhotoPicker,
  type ProofPhoto,
} from "@/components/escrow/ProofPhotoPicker";
import {
  disputesApi,
  SHIP_CARRIER_MAX_LENGTH,
  SHIP_TRACKING_MAX_LENGTH,
  SHIP_TRACKING_PATTERN,
} from "@/lib/api";
import {
  Ending,
  ErrorText,
  collapse,
  inputClass,
  labelClass,
  primaryButton,
  when,
} from "@/components/escrow/dispute/parts";

/** Buyer: send the device back with courier, tracking and a photo. */
export function ReturnShipForm({
  orderId,
  disputeId,
  listingImeiLast4,
  deadline,
  onDone,
}: {
  orderId: string;
  disputeId: string;
  listingImeiLast4?: string;
  deadline?: string;
  onDone: () => void;
}) {
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanCarrier = collapse(carrier);
    const cleanTracking = collapse(tracking);
    if (!cleanCarrier || !cleanTracking) {
      setError("Enter the courier and the tracking number.");
      return;
    }
    if (!SHIP_TRACKING_PATTERN.test(cleanTracking)) {
      setError("The tracking number may only contain letters, digits, spaces and - _ / .");
      return;
    }
    if (uploading) {
      setError("Wait for the photos to finish uploading.");
      return;
    }
    if (photos.length === 0) {
      setError("Add a photo of the device packed for return.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await disputesApi.returnShipped(disputeId, {
      carrier: cleanCarrier,
      trackingNumber: cleanTracking,
      photoKeys: photos.map((photo) => photo.key),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "We couldn't save the return. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-ink/80 leading-relaxed">
        The seller accepted a return. Send the device back
        {deadline ? (
          <>
            {" "}by <span className="font-bold text-ink">{when(deadline)}</span>
          </>
        ) : null}
        . The seller checks that it&apos;s the same device
        {listingImeiLast4 ? (
          <>
            {" "}(IMEI or serial ending <Ending last4={listingImeiLast4} />)
          </>
        ) : null}{" "}
        before you&apos;re refunded.
      </p>
      <ProofPhotoPicker
        referenceId={orderId}
        photos={photos}
        onChange={setPhotos}
        onBusyChange={setUploading}
        label="Photos of the return"
        hint="Before you seal the box: the device with its IMEI label or *#06# screen showing."
      />
      <div className="space-y-1.5">
        <label htmlFor="return-carrier" className={labelClass}>
          Courier
        </label>
        <input
          id="return-carrier"
          type="text"
          autoComplete="off"
          maxLength={SHIP_CARRIER_MAX_LENGTH}
          placeholder="e.g. GIG Logistics"
          value={carrier}
          onChange={(e) => setCarrier(e.target.value)}
          className={inputClass}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="return-tracking" className={labelClass}>
          Tracking number
        </label>
        <input
          id="return-tracking"
          type="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={SHIP_TRACKING_MAX_LENGTH}
          placeholder="e.g. GIG-48213377"
          value={tracking}
          onChange={(e) => setTracking(e.target.value)}
          className={`${inputClass} font-mono`}
        />
      </div>
      <ErrorText error={error} />
      <button type="submit" disabled={busy || uploading} className={primaryButton}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4 text-accent-orange" />}
        <span>{busy ? "Saving…" : "I've Sent It Back"}</span>
      </button>
    </form>
  );
}

/** Seller: check the returned device against the listing. */
export function CheckReturnForm({
  orderId,
  disputeId,
  listingImeiLast4,
  onDone,
}: {
  orderId: string;
  disputeId: string;
  listingImeiLast4?: string;
  onDone: () => void;
}) {
  const [imei, setImei] = useState("");
  const [conditionOk, setConditionOk] = useState<boolean | null>(null);
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanImei = imei.replace(/[\s-]/g, "").toUpperCase();
  const endingDiffers =
    Boolean(listingImeiLast4) && cleanImei.length >= 4 && !cleanImei.endsWith(listingImeiLast4!.toUpperCase());
  const problem = conditionOk === false || endingDiffers;

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (cleanImei.length < 8) {
      setError("Enter the full IMEI (dial *#06#) or serial number of the device that came back.");
      return;
    }
    if (conditionOk === null) {
      setError("Say whether it came back in the condition you sent it.");
      return;
    }
    if (problem && !notes.trim()) {
      setError("Say what's wrong with the device that came back.");
      return;
    }
    if (uploading) {
      setError("Wait for the photos to finish uploading.");
      return;
    }
    if (problem && photos.length === 0) {
      setError("Add at least one photo of the device that came back.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await disputesApi.checkReturn(disputeId, {
      imei: cleanImei,
      conditionOk,
      notes: notes.trim() || undefined,
      photoKeys: photos.map((photo) => photo.key),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "We couldn't save your check. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-ink/80 leading-relaxed">
        When the parcel arrives, check it&apos;s the device you sent
        {listingImeiLast4 ? (
          <>
            {" "}(IMEI or serial ending <Ending last4={listingImeiLast4} />)
          </>
        ) : null}
        . If it is, and it&apos;s in the same condition, the buyer is refunded. If not, a mediator
        decides and the money stays held.
      </p>
      <div className="space-y-1.5">
        <label htmlFor="check-imei" className={labelClass}>
          IMEI or serial on the returned device
        </label>
        <input
          id="check-imei"
          type="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={24}
          placeholder="Dial *#06# or read the label"
          value={imei}
          onChange={(e) => setImei(e.target.value)}
          className={`${inputClass} font-mono`}
        />
        {endingDiffers && (
          <p className="text-sm text-state-warning-strong">
            That doesn&apos;t end in {listingImeiLast4}, so it may not be the device you sent. Add
            photos and say what you found.
          </p>
        )}
      </div>
      <fieldset className="space-y-2">
        <legend className={labelClass}>Condition</legend>
        <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
          <input
            type="radio"
            name="return-condition"
            checked={conditionOk === true}
            onChange={() => setConditionOk(true)}
            className="mt-0.5 accent-ink"
          />
          <span>Same condition as when I sent it</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
          <input
            type="radio"
            name="return-condition"
            checked={conditionOk === false}
            onChange={() => setConditionOk(false)}
            className="mt-0.5 accent-ink"
          />
          <span>Damaged, parts missing, or not as I sent it</span>
        </label>
      </fieldset>
      {problem && (
        <>
          <div className="space-y-1.5">
            <label htmlFor="check-notes" className={labelClass}>
              What&apos;s wrong
            </label>
            <textarea
              id="check-notes"
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full border border-ink-faint bg-paper p-3 text-sm text-ink focus:outline-none focus:border-ink rounded-ui"
            />
          </div>
          <ProofPhotoPicker
            referenceId={orderId}
            photos={photos}
            onChange={setPhotos}
            onBusyChange={setUploading}
            label="Photos of what came back"
            hint="Show the IMEI label or *#06# screen, and any damage."
          />
        </>
      )}
      <ErrorText error={error} />
      <button type="submit" disabled={busy || uploading} className={primaryButton}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4 text-accent-orange" />}
        <span>{busy ? "Saving…" : problem ? "Report a Problem" : "Confirm & Refund Buyer"}</span>
      </button>
    </form>
  );
}

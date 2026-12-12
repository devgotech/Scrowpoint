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
  ruled,
  onDone,
}: {
  orderId: string;
  disputeId: string;
  listingImeiLast4?: string;
  deadline?: string;
  /** A mediator's final ruling asked for it back (not the seller accepting a return). */
  ruled?: boolean;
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
        {ruled
          ? "The mediator's ruling is final: you get your refund once the device is back with the seller. Ask the seller for their address in the trade chat, then send it back"
          : "The seller accepted a return. Send the device back"}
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
        {ruled ? " If you don't send it in time, the seller is paid instead." : ""}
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
        <span>{busy ? "Saving…" : "I've sent it back"}</span>
      </button>
    </form>
  );
}

/** Seller: check the returned device against the listing. */
export function CheckReturnForm({
  orderId,
  disputeId,
  listingImeiLast4,
  checkBy,
  onDone,
}: {
  orderId: string;
  disputeId: string;
  listingImeiLast4?: string;
  /** A ruling's return: record the check by then, or the buyer is refunded. */
  checkBy?: string;
  onDone: () => void;
}) {
  const [imei, setImei] = useState("");
  const [conditionOk, setConditionOk] = useState<boolean | null>(null);
  // A ruling's return only: the parcel never reached the seller.
  const [notArrived, setNotArrived] = useState(false);
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanImei = imei.replace(/[\s-]/g, "").toUpperCase();
  const endingDiffers =
    Boolean(listingImeiLast4) && cleanImei.length >= 4 && !cleanImei.endsWith(listingImeiLast4!.toUpperCase());
  const problem = !notArrived && (conditionOk === false || endingDiffers);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (notArrived) {
      setBusy(true);
      setError(null);
      const res = await disputesApi.checkReturn(disputeId, { notArrived: true, notes: notes.trim() || undefined });
      setBusy(false);
      if (!res.ok) {
        setError(res.error || "We couldn't save that. Please try again.");
        return;
      }
      onDone();
      return;
    }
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
        {checkBy ? (
          <>
            {" "}Record what you found, or tell us it hasn&apos;t arrived, by{" "}
            <span className="font-bold text-ink">{when(checkBy)}</span>. If you don&apos;t, it counts as arrived
            as sent and the buyer is refunded.
          </>
        ) : null}
      </p>
      {!notArrived && (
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
      )}
      <fieldset className="space-y-2">
        <legend className={labelClass}>{checkBy ? "What happened" : "Condition"}</legend>
        <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
          <input
            type="radio"
            name="return-condition"
            checked={!notArrived && conditionOk === true}
            onChange={() => {
              setNotArrived(false);
              setConditionOk(true);
            }}
            className="mt-0.5 accent-ink"
          />
          <span>Same condition as when I sent it</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
          <input
            type="radio"
            name="return-condition"
            checked={!notArrived && conditionOk === false}
            onChange={() => {
              setNotArrived(false);
              setConditionOk(false);
            }}
            className="mt-0.5 accent-ink"
          />
          <span>Damaged, parts missing, or not as I sent it</span>
        </label>
        {checkBy && (
          <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
            <input
              type="radio"
              name="return-condition"
              checked={notArrived}
              onChange={() => setNotArrived(true)}
              className="mt-0.5 accent-ink"
            />
            <span>It hasn&apos;t arrived</span>
          </label>
        )}
      </fieldset>
      {notArrived && (
        <div className="space-y-1.5">
          <p className="text-sm text-ink/80 leading-relaxed">
            A mediator checks the tracking and decides. The money stays held, and the buyer isn&apos;t refunded
            meanwhile.
          </p>
          <label htmlFor="check-missing-notes" className={labelClass}>
            Anything the mediator should know (optional)
          </label>
          <textarea
            id="check-missing-notes"
            rows={3}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full border border-ink-faint bg-paper p-3 text-sm text-ink focus:outline-none focus:border-ink rounded-ui"
          />
        </div>
      )}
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
        <span>
          {busy ? "Saving…" : notArrived ? "It hasn't arrived" : problem ? "Report a problem" : "Confirm and refund the buyer"}
        </span>
      </button>
    </form>
  );
}

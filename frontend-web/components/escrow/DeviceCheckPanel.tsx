"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, PackageCheck, RotateCcw, ScanLine, ShieldAlert } from "lucide-react";
import { ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import {
  disputesApi,
  ordersApi,
  SHIP_CARRIER_MAX_LENGTH,
  SHIP_TRACKING_MAX_LENGTH,
  SHIP_TRACKING_PATTERN,
  type DeviceCheckDTO,
  type ProofPhotoDTO,
} from "@/lib/api";

export interface DeviceCheckPanelProps {
  orderId: string;
  /** Changes when the order changes, so the panel reloads. */
  refreshKey?: string;
  /** Called after a step that may have changed the order (e.g. a refund). */
  onOrderChanged?: () => void;
}

const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-NG", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })
    : "";

const collapse = (value: string) => value.trim().replace(/\s+/g, " ");

const inputClass =
  "w-full h-11 border border-ink-faint bg-paper px-3 text-sm text-ink placeholder:text-ink/40 focus:outline-none focus:border-ink rounded-ui";
const labelClass = "font-mono text-caption uppercase tracking-wider font-bold text-ink/70";
const primaryButton =
  "btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange disabled:opacity-60 text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2";
const secondaryButton =
  "w-full h-11 rounded-full border border-ink-faint bg-surface hover:bg-paper disabled:opacity-60 text-ink text-xs font-mono uppercase tracking-wider font-bold transition-colors";

function Ending({ last4 }: { last4?: string }) {
  if (!last4) return <span className="text-ink/55">not recorded</span>;
  return (
    <span className="font-mono font-bold text-ink tracking-wider">
      ••••&thinsp;{last4}
    </span>
  );
}

/** Thumbnails of proof photos; each opens full size in a new tab. */
export function ProofPhotos({ photos, label }: { photos: ProofPhotoDTO[]; label: string }) {
  if (photos.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2" aria-label={label}>
      {photos.map((photo, index) =>
        photo.url ? (
          <a
            key={photo.key}
            href={photo.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block h-16 w-16 overflow-hidden border border-ink-faint rounded-ui bg-paper hover:border-ink"
          >
            {/* Short-lived private storage link. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt={`${label} ${index + 1}`} className="h-full w-full object-cover" />
          </a>
        ) : (
          <div
            key={photo.key}
            className="flex h-16 w-16 items-center justify-center border border-dashed border-ink-faint rounded-ui bg-paper font-mono text-caption text-ink/50 text-center px-1"
          >
            Photo {index + 1}
          </div>
        )
      )}
    </div>
  );
}

function Note({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "good" | "warn" }) {
  const toneClass =
    tone === "good"
      ? "border-trust-strong/30 bg-trust/10"
      : tone === "warn"
      ? "border-state-warning/50 bg-state-warning/10"
      : "border-ink-faint bg-paper";
  return <div className={`border p-3 space-y-2 rounded-card ${toneClass}`}>{children}</div>;
}

function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="font-secondary text-xs text-state-error-strong">
      {error}
    </p>
  );
}

/** Seller: accept a return or contest the claim. */
function RespondForm({ disputeId, onDone }: { disputeId: string; onDone: () => void }) {
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<"accept_fault" | "contest" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (decision: "accept_fault" | "contest") => {
    if (decision === "contest" && !notes.trim()) {
      setError("Say why you disagree, so the mediator can weigh it.");
      return;
    }
    setBusy(decision);
    setError(null);
    const res = await disputesApi.respond(disputeId, { decision, notes: notes.trim() });
    setBusy(null);
    if (!res.ok) {
      setError(res.error || "That didn't go through. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <div className="space-y-3">
      <p className="font-secondary text-xs text-ink/80 leading-relaxed">
        The buyer reported a problem. Accept a return and they send the device back to you; you
        check it&apos;s the same one before they&apos;re refunded. Or contest it, and a mediator
        decides.
      </p>
      <div className="space-y-1.5">
        <label htmlFor="respond-notes" className={labelClass}>
          Your response
        </label>
        <textarea
          id="respond-notes"
          rows={3}
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional when accepting a return"
          className="w-full border border-ink-faint bg-paper p-3 text-sm text-ink placeholder:text-ink/40 focus:outline-none focus:border-ink rounded-ui"
        />
      </div>
      <ErrorText error={error} />
      <div className="flex flex-col sm:flex-row gap-2">
        <button type="button" disabled={busy !== null} onClick={() => send("accept_fault")} className={primaryButton}>
          {busy === "accept_fault" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4 text-accent-orange" />}
          <span>Accept a return</span>
        </button>
        <button type="button" disabled={busy !== null} onClick={() => send("contest")} className={secondaryButton}>
          {busy === "contest" ? "Sending…" : "Contest the claim"}
        </button>
      </div>
    </div>
  );
}

/** Buyer: send the device back with courier, tracking and a photo. */
function ReturnShipForm({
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
      <p className="font-secondary text-xs text-ink/80 leading-relaxed">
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
function CheckReturnForm({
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
      <p className="font-secondary text-xs text-ink/80 leading-relaxed">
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
          <p className="font-secondary text-meta text-state-warning-strong">
            That doesn&apos;t end in {listingImeiLast4}, so it may not be the device you sent. Add
            photos and say what you found.
          </p>
        )}
      </div>
      <fieldset className="space-y-2">
        <legend className={labelClass}>Condition</legend>
        <label className="flex items-start gap-2 text-xs text-ink cursor-pointer">
          <input
            type="radio"
            name="return-condition"
            checked={conditionOk === true}
            onChange={() => setConditionOk(true)}
            className="mt-0.5 accent-ink"
          />
          <span>Same condition as when I sent it</span>
        </label>
        <label className="flex items-start gap-2 text-xs text-ink cursor-pointer">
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

/**
 * The device check in the escrow room: the IMEI or serial recorded at
 * listing and when packing, the packing photos, and the return steps when
 * there is a dispute.
 */
export function DeviceCheckPanel({ orderId, refreshKey, onOrderChanged }: DeviceCheckPanelProps) {
  const [check, setCheck] = useState<DeviceCheckDTO | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!orderId) return;
    let mounted = true;
    ordersApi.deviceCheck(orderId).then((res) => {
      if (mounted) setCheck(res.ok && res.data ? res.data : null);
    });
    return () => {
      mounted = false;
    };
  }, [orderId, refreshKey, reload]);

  const afterStep = useCallback(() => {
    setReload((n) => n + 1);
    onOrderChanged?.();
  }, [onOrderChanged]);

  if (!check) return null;
  const dispute = check.dispute;
  const shipped = Boolean(check.shippedAt || check.packingPhotos.length > 0);
  if (!shipped && !dispute) return null;

  const role = check.viewerRole;
  const stage = dispute?.returnStage;
  const returnCheck = dispute?.returnCheck;

  return (
    <div className="border border-ink-faint bg-surface p-6 space-y-5 rounded-card">
      <div className="flex items-center gap-2.5 pb-3.5 border-b border-ink-faint">
        <div className="flex h-8 w-8 items-center justify-center bg-ink text-white">
          <ScanLine className="h-4 w-4 text-accent-orange" />
        </div>
        <div>
          <span className="font-primary text-sm font-bold tracking-[-0.02em] text-ink block">
            Device Check
          </span>
          <span className="font-mono text-caption uppercase tracking-wider text-ink/60">
            IMEI or serial &amp; packing photos
          </span>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <dt className="font-mono text-caption uppercase tracking-wider text-ink/60">On the listing</dt>
          <dd className="mt-0.5">
            <Ending last4={check.listingImeiLast4} />
          </dd>
        </div>
        <div>
          <dt className="font-mono text-caption uppercase tracking-wider text-ink/60">Packed &amp; sent</dt>
          <dd className="mt-0.5">
            {shipped ? <Ending last4={check.shippedImeiLast4} /> : <span className="text-ink/55">not yet</span>}
          </dd>
        </div>
      </dl>

      {check.packingPhotos.length > 0 && (
        <div className="space-y-1.5">
          <p className="font-mono text-caption uppercase tracking-wider text-ink/60">
            Packing photos{check.shippedAt ? ` · ${when(check.shippedAt)}` : ""}
          </p>
          <ProofPhotos photos={check.packingPhotos} label="Packing photo" />
        </div>
      )}

      {role === "buyer" && !dispute && check.listingImeiLast4 && (
        <p className="font-secondary text-xs text-ink/75 leading-relaxed">
          When it arrives, dial <span className="font-mono">*#06#</span> (or check the label) and make
          sure the IMEI or serial ends in <Ending last4={check.listingImeiLast4} />. If it
          doesn&apos;t, report a problem before you release the payment.
        </p>
      )}

      {dispute && (
        <div className="space-y-3 pt-3 border-t border-ink/10">
          <p className="font-mono text-caption uppercase tracking-wider font-bold text-ink/70">Return</p>

          {dispute.status === "open" || dispute.status === "evidence_collection" ? (
            <Note>
              <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                {role === "buyer"
                  ? "Finish adding your evidence so the seller can respond."
                  : "The buyer is adding evidence. You'll be asked to respond next."}
              </p>
            </Note>
          ) : dispute.status === "seller_review" ? (
            role === "seller" ? (
              <RespondForm disputeId={dispute.id} onDone={afterStep} />
            ) : (
              <Note>
                <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                  Waiting for the seller to respond
                  {dispute.sellerResponseDeadline ? ` by ${when(dispute.sellerResponseDeadline)}` : ""}.
                  They can accept a return or ask a mediator to decide.
                </p>
              </Note>
            )
          ) : stage === "awaiting_return" ? (
            role === "buyer" ? (
              <ReturnShipForm
                orderId={orderId}
                disputeId={dispute.id}
                listingImeiLast4={check.listingImeiLast4}
                deadline={dispute.returnDeadline}
                onDone={afterStep}
              />
            ) : (
              <Note>
                <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                  Return accepted. Waiting for the buyer to send the device back
                  {dispute.returnDeadline ? ` by ${when(dispute.returnDeadline)}` : ""}.
                </p>
              </Note>
            )
          ) : stage === "shipped" ? (
            <>
              <Note>
                <div className="flex items-center gap-2 text-xs font-bold text-ink">
                  <PackageCheck className="h-4 w-4" />
                  <span>Sent back with {dispute.returnCarrier || "a courier"}</span>
                </div>
                {dispute.returnTrackingNumber && (
                  <p className="font-secondary text-xs text-ink/75">
                    Tracking{" "}
                    <span className="font-mono font-bold text-ink break-all">{dispute.returnTrackingNumber}</span>
                  </p>
                )}
                <ProofPhotos photos={check.returnPhotos} label="Return photo" />
              </Note>
              {role === "seller" ? (
                <CheckReturnForm
                  orderId={orderId}
                  disputeId={dispute.id}
                  listingImeiLast4={check.listingImeiLast4}
                  onDone={afterStep}
                />
              ) : (
                <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                  The seller checks the device when it arrives. If it&apos;s the same one, in the same
                  condition, you&apos;re refunded.
                </p>
              )}
            </>
          ) : stage === "accepted" ? (
            <Note tone="good">
              <div className="flex items-center gap-2 text-xs font-bold text-trust-strong">
                <CheckCircle2 className="h-4 w-4" />
                <span>Return checked: same device, same condition</span>
              </div>
              <p className="font-secondary text-xs text-ink/80">
                {role === "buyer" ? "You've been refunded." : "The buyer has been refunded."}
              </p>
            </Note>
          ) : stage === "rejected" && returnCheck ? (
            <Note tone="warn">
              <div className="flex items-center gap-2 text-xs font-bold text-state-warning-strong">
                <ShieldAlert className="h-4 w-4" />
                <span>The seller reported a problem with the return</span>
              </div>
              <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                Returned device ends <Ending last4={returnCheck.imeiFoundLast4} />
                {returnCheck.imeiMatches ? " (matches the listing)" : " (doesn't match the listing)"}
                {returnCheck.conditionOk ? "" : "; not in the condition it was sent"}.
              </p>
              {returnCheck.notes && (
                <p className="font-secondary text-xs text-ink/80 leading-relaxed">&ldquo;{returnCheck.notes}&rdquo;</p>
              )}
              <ProofPhotos photos={check.returnCheckPhotos} label="Seller's photo of the return" />
              <p className="font-secondary text-xs text-ink/80">
                A mediator will look at the photos from both sides and decide. The money stays held until then.
              </p>
            </Note>
          ) : dispute.status === "resolved" ? (
            <Note>
              <p className="font-secondary text-xs text-ink/80">This dispute has been decided.</p>
            </Note>
          ) : (
            <Note>
              <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                {role === "seller" ? "You contested the claim." : "The seller contested the claim."} A mediator
                will review the evidence and decide. The money stays held until then.
              </p>
            </Note>
          )}
        </div>
      )}
    </div>
  );
}

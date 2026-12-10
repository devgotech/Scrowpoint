"use client";

import React, { useState } from "react";
import {
  Loader2,
  RotateCcw,
} from "lucide-react";
import {
  ProofPhotoPicker,
  type ProofPhoto,
} from "@/components/escrow/ProofPhotoPicker";
import {
  OfferForm,
} from "@/components/escrow/OfferPanels";
import { EvidenceInputs } from "@/components/escrow/dispute/EvidenceInputs";
import {
  disputesApi,
} from "@/lib/api";
import {
  ErrorText,
  MIN_CONTEST_LENGTH,
  labelClass,
  primaryButton,
  secondaryButton,
  when,
} from "@/components/escrow/dispute/parts";

/** Seller: make another offer while a mediator has the case. */
export function OfferAgain({ disputeId, itemPrice, onDone }: { disputeId: string; itemPrice: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  if (open) {
    return <OfferForm disputeId={disputeId} itemPrice={itemPrice} onCancel={() => setOpen(false)} onDone={onDone} />;
  }
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className={secondaryButton}
    >
      Make another offer
    </button>
  );
}

export function RespondForm({
  orderId,
  disputeId,
  deadline,
  notReceived,
  offerItemPrice,
  onDone,
}: {
  orderId: string;
  disputeId: string;
  deadline?: string;
  notReceived: boolean;
  /** Set when the seller may offer part of the price back instead (D5). */
  offerItemPrice?: number;
  onDone: () => void;
}) {
  const [offering, setOffering] = useState(false);
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [videos, setVideos] = useState<string[]>([]);
  // Proof of delivery for "never arrived": a waybill, courier receipt or tracking page.
  const [trackingPhotos, setTrackingPhotos] = useState<ProofPhoto[]>([]);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [trackingUploading, setTrackingUploading] = useState(false);
  const uploading = mediaUploading || trackingUploading;
  const [confirming, setConfirming] = useState<"accept_fault" | "contest" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = (decision: "accept_fault" | "contest") => {
    setError(null);
    if (uploading) {
      setError("Wait for the uploads to finish.");
      return;
    }
    if (decision === "contest" && notes.trim().length < MIN_CONTEST_LENGTH) {
      setError("Say why you disagree (at least 10 characters), so the mediator can weigh it.");
      return;
    }
    setConfirming(decision);
  };

  const send = async () => {
    if (!confirming) return;
    setBusy(true);
    setError(null);
    const res = await disputesApi.respond(disputeId, {
      decision: confirming,
      notes: notes.trim(),
      photoKeys: photos.map((photo) => photo.key),
      videoKeys: videos,
      trackingPhotoKeys: trackingPhotos.map((photo) => photo.key),
    });
    setBusy(false);
    if (!res.ok) {
      setConfirming(null);
      setError(res.error || "That didn't go through. Please try again.");
      return;
    }
    onDone();
  };

  if (offering && offerItemPrice) {
    return (
      <OfferForm disputeId={disputeId} itemPrice={offerItemPrice} onCancel={() => setOffering(false)} onDone={onDone} />
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink/80 leading-relaxed">
        {deadline ? (
          <>
            Respond by <span className="font-bold text-ink">{when(deadline)}</span>. If you
            don&apos;t, a mediator decides without your side.
          </>
        ) : (
          "Respond so a mediator doesn't decide without your side."
        )}
      </p>
      <ul className="text-sm text-ink/80 leading-relaxed list-disc pl-4 space-y-1">
        {notReceived ? (
          <li>
            <span className="font-bold text-ink">Refund the buyer:</span> if it never reached them,
            they get their money back now, including the escrow fee.
          </li>
        ) : (
          <li>
            <span className="font-bold text-ink">Accept a return:</span> the buyer sends the device
            back within 72 hours. You check it&apos;s the same one, in the same condition, and then
            they&apos;re refunded.
          </li>
        )}
        {offerItemPrice ? (
          <li>
            <span className="font-bold text-ink">Offer part of the money back:</span> the buyer keeps
            the device if they accept. If not, a mediator decides.
          </li>
        ) : null}
        <li>
          <span className="font-bold text-ink">{notReceived ? "I delivered it:" : "Contest the claim:"}</span>{" "}
          {notReceived ? "show your proof of delivery and a mediator decides." : "a mediator looks at both sides and decides."}{" "}
          The money stays held until then.
        </li>
      </ul>
      <div className="space-y-1.5">
        <label htmlFor="respond-notes" className={labelClass}>
          Your side
        </label>
        <textarea
          id="respond-notes"
          rows={4}
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={
            notReceived
              ? "Where and when it was delivered, and who received it"
              : "What the device was like when you sent it. Optional when accepting a return."
          }
          className="w-full border border-ink-faint bg-paper p-3 text-sm text-ink placeholder:text-ink/40 focus:outline-none focus:border-ink rounded-ui"
        />
        <p className="font-mono text-caption text-ink/50 text-right">{notes.length}/1000</p>
      </div>
      {notReceived && (
        <ProofPhotoPicker
          referenceId={orderId}
          photos={trackingPhotos}
          onChange={setTrackingPhotos}
          onBusyChange={setTrackingUploading}
          label="Proof of delivery"
          hint="A photo of the signed waybill, the courier's receipt or the tracking page showing it was delivered. This is what the mediator looks at first."
        />
      )}
      <EvidenceInputs
        referenceId={orderId}
        photos={photos}
        onPhotosChange={setPhotos}
        onVideoUploaded={(keys) => setVideos((existing) => [...existing, ...keys])}
        onVideoRemoved={(key) => setVideos((existing) => existing.filter((k) => k !== key))}
        onBusyChange={setMediaUploading}
        onError={setError}
        photoLabel={notReceived ? "Other photos (optional)" : "Your photos (optional)"}
        photoHint={
          notReceived
            ? "A chat with the courier, or the parcel when you handed it over."
            : "The device working before you sent it, its IMEI or *#06# screen, the box."
        }
        videoLabel={notReceived ? "A video (optional)" : "A video (optional): the device working before you sent it"}
      />
      <ErrorText error={error} />
      {confirming ? (
        <div className="border border-ink p-3 space-y-3 rounded-card bg-surface" role="group" aria-label="Confirm your response">
          <p className="text-sm text-ink leading-relaxed">
            {confirming === "accept_fault"
              ? notReceived
                ? "Refund the buyer? They get their money back now, including the escrow fee, and you aren't paid for this order. You can't change this later."
                : "Accept a return? The buyer sends the device back, and once you confirm it's the same one they're refunded. You can't change this later."
              : notReceived
                ? "Contest it with your proof of delivery? A mediator decides using both sides' evidence. You can't change this later."
                : "Contest the claim? A mediator decides using both sides' evidence. You can't change this later."}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button type="button" disabled={busy} onClick={() => void send()} className={primaryButton}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>
                {confirming === "accept_fault"
                  ? notReceived
                    ? "Yes, refund the buyer"
                    : "Yes, accept a return"
                  : "Yes, contest it"}
              </span>
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(null)} className={secondaryButton}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row gap-2">
          <button type="button" disabled={uploading} onClick={() => ask("accept_fault")} className={primaryButton}>
            <RotateCcw className="h-4 w-4 text-accent-orange" />
            <span>{notReceived ? "Refund the buyer" : "Accept a return"}</span>
          </button>
          {offerItemPrice ? (
            <button
              type="button"
              disabled={uploading}
              onClick={() => {
                setError(null);
                setOffering(true);
              }}
              className={secondaryButton}
            >
              Offer part back
            </button>
          ) : null}
          <button type="button" disabled={uploading} onClick={() => ask("contest")} className={secondaryButton}>
            {notReceived ? "I delivered it: contest with proof" : "Contest the claim"}
          </button>
        </div>
      )}
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  PackageCheck,
  RotateCcw,
  ScanLine,
  Scale,
  ShieldAlert,
  Video,
} from "lucide-react";
import { ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { ReturnCostPanel } from "@/components/escrow/ReturnCostPanel";
import { OfferAnswer, OfferForm } from "@/components/escrow/OfferPanels";
import {
  disputesApi,
  ordersApi,
  SHIP_CARRIER_MAX_LENGTH,
  SHIP_TRACKING_MAX_LENGTH,
  SHIP_TRACKING_PATTERN,
  type DeviceCheckDTO,
  type PartialRefundOfferDTO,
  type DisputeEvidenceItemDTO,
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

const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 2 }).format(amount);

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

/** How a dispute's issue type reads to a person (same as the API's). */
export const ISSUE_LABELS: Record<string, string> = {
  not_as_described: "Not as described",
  dead_on_arrival: "Doesn't turn on",
  hardware_defect: "Hardware fault",
  transit_damage: "Damaged in delivery",
  counterfeit: "Counterfeit, locked or blacklisted",
  not_received: "Never arrived",
};

/** Shortest reason a seller can give for contesting (the API's rule). */
const MIN_CONTEST_LENGTH = 10;

/** One side's evidence: links that open in a new tab. */
function EvidenceLinks({ items, label }: { items: DisputeEvidenceItemDTO[]; label: string }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {items.map((item, index) => {
        const kind = item.evidenceType === "video" ? "Video" : "Photo";
        const name = `${kind} ${index + 1}`;
        return (
          <li key={`${item.createdAt}-${index}`}>
            {item.url ? (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 border border-ink-faint bg-surface hover:border-ink rounded-ui font-mono text-caption uppercase tracking-wider font-bold text-ink"
              >
                {item.evidenceType === "video" ? <Video className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
                {name}
              </a>
            ) : (
              <span className="inline-flex items-center h-8 px-3 border border-dashed border-ink-faint rounded-ui font-mono text-caption uppercase tracking-wider text-ink/50">
                {name}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What the buyer reported, what they sent, and the seller's answer. */
function ClaimSummary({
  dispute,
  evidence,
  role,
}: {
  dispute: NonNullable<DeviceCheckDTO["dispute"]>;
  evidence: DisputeEvidenceItemDTO[];
  role: DeviceCheckDTO["viewerRole"];
}) {
  const buyerEvidence = evidence.filter((item) => item.party === "buyer");
  const sellerEvidence = evidence.filter((item) => item.party === "seller");
  const issue = ISSUE_LABELS[dispute.issueType] || "A problem with the order";
  return (
    <div className="space-y-3">
      <Note>
        <p className={labelClass}>{role === "buyer" ? "Your report" : "The buyer's report"}</p>
        <p className="font-primary text-sm font-bold text-ink">{issue}</p>
        {dispute.buyerNotes && (
          <p className="font-secondary text-xs text-ink/80 leading-relaxed whitespace-pre-line">
            &ldquo;{dispute.buyerNotes}&rdquo;
          </p>
        )}
        {buyerEvidence.length > 0 ? (
          <EvidenceLinks items={buyerEvidence} label="The buyer's evidence" />
        ) : (
          dispute.issueType === "not_received" && (
            <p className="font-secondary text-xs text-ink/65">
              Nothing to film for a parcel that never came. Proof of delivery answers it.
            </p>
          )
        )}
      </Note>
      {(dispute.sellerResponseNotes || sellerEvidence.length > 0) && (
        <Note>
          <p className={labelClass}>{role === "seller" ? "Your response" : "The seller's response"}</p>
          {dispute.sellerResponseNotes && (
            <p className="font-secondary text-xs text-ink/80 leading-relaxed whitespace-pre-line">
              &ldquo;{dispute.sellerResponseNotes}&rdquo;
            </p>
          )}
          <EvidenceLinks items={sellerEvidence} label="The seller's evidence" />
        </Note>
      )}
    </div>
  );
}

/** Seller: accept a return or contest the claim, with photos. */
/** "The buyer declined the seller's offer of ₦40,000", from the viewer's side. */
function offerEndedText(offer: PartialRefundOfferDTO, role: string): string {
  const what = `${offer.from === "mediator" ? "the mediator's suggestion" : "the seller's offer"} of ${naira(offer.amount)}`;
  if (offer.status === "expired") return `Nobody settled ${what} in 48 hours`;
  const who = offer.declinedBy === role ? "You" : `The ${offer.declinedBy || "buyer"}`;
  return `${who} declined ${what}`;
}

/** A ruling for one side, in words. */
function rulingInWords(outcome: string | undefined, amount: number, fee: boolean, role: string): string {
  const buyer = role === "buyer";
  switch (outcome) {
    case "refund_buyer":
      return buyer
        ? `Full refund to you${fee ? ", including our fee" : ""}`
        : `Full refund to the buyer${fee ? ", including our fee" : ""}`;
    case "release_to_seller":
      return buyer ? "The payment is released to the seller" : "The payment is released to you";
    case "split":
      return buyer
        ? `${naira(amount)} back to you; you keep the device`
        : `${naira(amount)} back to the buyer, who keeps the device; you get the rest`;
  }
  return "Decided";
}

type DisputeView = NonNullable<DeviceCheckDTO["dispute"]>;

/**
 * A mediator's ruling: what was decided and why, when the money moves, and
 * the appeal (once per case, within 24 hours; the money stays held until
 * it's decided, and that decision is final).
 */
function RulingPanel({
  dispute,
  role,
  orderId,
  appealPhotos,
  onDone,
}: {
  dispute: DisputeView;
  role: string;
  orderId: string;
  appealPhotos: ProofPhotoDTO[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appeal = dispute.appeal;
  const party = role === "buyer" || role === "seller" ? role : "";
  const outcome = rulingInWords(dispute.mediationOutcome, dispute.rulingRefundAmount ?? 0, !!dispute.rulingRefundFee, party);
  const trimmed = reason.trim();

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await disputesApi.appeal(dispute.id, { reason: trimmed, photoKeys: photos.map((p) => p.key) });
    setBusy(false);
    if (!res.ok) {
      setConfirming(false);
      setError(res.error || "That didn't go through. Please try again.");
      return;
    }
    onDone();
  };

  return (
    <div className="space-y-3">
      <Note tone={dispute.rulingSettledAt ? "good" : "plain"}>
        <div className="flex items-center gap-2 text-xs font-bold text-ink">
          <Scale className="h-4 w-4" />
          <span>{appeal && appeal.status !== "pending" ? "Decided on appeal" : "The mediator has decided"}</span>
        </div>
        <p className="font-secondary text-sm font-bold text-ink">{outcome}</p>
        {dispute.mediatorNotes && (
          <p className="font-secondary text-xs text-ink/80 leading-relaxed">&ldquo;{dispute.mediatorNotes}&rdquo;</p>
        )}
        <p className="font-secondary text-xs text-ink/70">
          {dispute.rulingSettledAt
            ? `Carried out on ${when(dispute.rulingSettledAt)}.`
            : appeal?.status === "pending"
              ? "The money stays held until the appeal is decided."
              : appeal
                ? "The money is being moved now."
                : dispute.rulingSettlesAt
                ? `The money moves on ${when(dispute.rulingSettlesAt)} unless either side appeals.`
                : "The money is being moved."}
        </p>
      </Note>

      {appeal && (
        <Note tone={appeal.status === "pending" ? "warn" : "plain"}>
          <p className="font-secondary text-xs font-bold text-ink">
            {appeal.party === party ? "Your appeal" : `The ${appeal.party}'s appeal`} · {when(appeal.createdAt)}
          </p>
          <p className="font-secondary text-xs text-ink/80 leading-relaxed">&ldquo;{appeal.reason}&rdquo;</p>
          <ProofPhotos photos={appealPhotos} label="Appeal photo" />
          {appeal.status === "pending" ? (
            <p className="font-secondary text-xs text-ink/70">
              Someone who didn&apos;t make the ruling is reviewing it
              {appeal.decideBy ? `, aiming to decide by ${when(appeal.decideBy)}` : ""}. Their decision is final.
            </p>
          ) : (
            <p className="font-secondary text-xs text-ink/80 leading-relaxed">
              <span className="font-bold text-ink">
                {appeal.status === "upheld" ? "Turned down: the ruling stands." : "Accepted: the ruling was changed."}
              </span>
              {appeal.notes && appeal.notes !== dispute.mediatorNotes ? ` “${appeal.notes}”` : ""} This is final.
            </p>
          )}
        </Note>
      )}

      {dispute.canAppeal && !appeal && (
        open ? (
          <div className="border border-ink-faint bg-paper p-3 space-y-3 rounded-card">
            <p className="font-secondary text-xs text-ink/80 leading-relaxed">
              Tell us what the mediator got wrong, and add anything new: photos, a receipt, the courier&apos;s
              report. You can appeal once. Someone who didn&apos;t make the ruling reviews it and their decision is
              final. The money stays held until then.
            </p>
            <label className="block space-y-1.5">
              <span className={labelClass}>Why you&apos;re appealing</span>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value.slice(0, 2000))}
                rows={4}
                className="w-full border border-ink-faint bg-surface p-3 text-sm text-ink focus:outline-none focus:border-ink rounded-ui"
              />
              <span className="font-secondary text-meta text-ink/55">At least 20 characters ({trimmed.length}/2000).</span>
            </label>
            <ProofPhotoPicker
              referenceId={orderId}
              photos={photos}
              onChange={setPhotos}
              onBusyChange={setUploading}
              label="New photos (optional)"
              hint="Anything the mediator didn't see."
            />
            <ErrorText error={error} />
            {confirming ? (
              <div className="border border-ink p-3 space-y-3 rounded-card bg-surface" role="group" aria-label="Confirm your appeal">
                <p className="font-secondary text-xs text-ink leading-relaxed">
                  Send your appeal? You can&apos;t appeal this case again, and the decision on it is final.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <button type="button" disabled={busy} onClick={() => void send()} className={primaryButton}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    <span>Yes, send the appeal</span>
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={secondaryButton}>
                    Go back
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={uploading || trimmed.length < 20}
                  onClick={() => setConfirming(true)}
                  className={primaryButton}
                >
                  Send appeal
                </button>
                <button type="button" onClick={() => setOpen(false)} className={secondaryButton}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className={secondaryButton}>
            Appeal this decision
          </button>
        )
      )}
    </div>
  );
}

/** Seller: make another offer while a mediator has the case. */
function OfferAgain({ disputeId, itemPrice, onDone }: { disputeId: string; itemPrice: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  if (open) {
    return <OfferForm disputeId={disputeId} itemPrice={itemPrice} onCancel={() => setOpen(false)} onDone={onDone} />;
  }
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="w-full h-11 rounded-full border border-ink-faint bg-surface hover:bg-paper text-ink text-xs font-mono uppercase tracking-wider font-bold transition-colors"
    >
      Make another offer
    </button>
  );
}

function RespondForm({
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
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState<"accept_fault" | "contest" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = (decision: "accept_fault" | "contest") => {
    setError(null);
    if (uploading) {
      setError("Wait for the photos to finish uploading.");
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
      <p className="font-secondary text-xs text-ink/80 leading-relaxed">
        {deadline ? (
          <>
            Respond by <span className="font-bold text-ink">{when(deadline)}</span>. If you
            don&apos;t, a mediator decides without your side.
          </>
        ) : (
          "Respond so a mediator doesn't decide without your side."
        )}
      </p>
      <ul className="font-secondary text-xs text-ink/80 leading-relaxed list-disc pl-4 space-y-1">
        <li>
          <span className="font-bold text-ink">Accept a return:</span> the buyer sends the device
          back within 72 hours. You check it&apos;s the same one, in the same condition, and then
          they&apos;re refunded.
        </li>
        {offerItemPrice ? (
          <li>
            <span className="font-bold text-ink">Offer part of the money back:</span> the buyer keeps
            the device if they accept. If not, a mediator decides.
          </li>
        ) : null}
        <li>
          <span className="font-bold text-ink">Contest the claim:</span> a mediator looks at both
          sides and decides. The money stays held until then.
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
      <ProofPhotoPicker
        referenceId={orderId}
        photos={photos}
        onChange={setPhotos}
        onBusyChange={setUploading}
        label="Your photos (optional)"
        hint={
          notReceived
            ? "A delivery receipt, a signed waybill or a chat with the courier."
            : "The device working before you sent it, its IMEI or *#06# screen, the box."
        }
      />
      <ErrorText error={error} />
      {confirming ? (
        <div className="border border-ink p-3 space-y-3 rounded-card bg-surface" role="group" aria-label="Confirm your response">
          <p className="font-secondary text-xs text-ink leading-relaxed">
            {confirming === "accept_fault"
              ? "Accept a return? The buyer sends the device back, and once you confirm it's the same one they're refunded. You can't change this later."
              : "Contest the claim? A mediator decides using both sides' evidence. You can't change this later."}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <button type="button" disabled={busy} onClick={() => void send()} className={primaryButton}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>{confirming === "accept_fault" ? "Yes, accept a return" : "Yes, contest it"}</span>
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
            <span>Accept a return</span>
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
            Contest the claim
          </button>
        </div>
      )}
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
          <p className="font-mono text-caption uppercase tracking-wider font-bold text-ink/70">Dispute</p>

          {dispute.status !== "open" && dispute.status !== "evidence_collection" && (
            <ClaimSummary dispute={dispute} evidence={check.evidence || []} role={role} />
          )}

          {dispute.rulingSettlesAt && dispute.mediationOutcome ? (
            <RulingPanel
              dispute={dispute}
              role={role}
              orderId={orderId}
              appealPhotos={check.appealPhotos ?? []}
              onDone={afterStep}
            />
          ) : dispute.status === "open" || dispute.status === "evidence_collection" ? (
            <Note>
              <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                {role === "buyer"
                  ? "Finish adding your evidence so the seller can respond."
                  : "The buyer is adding evidence. You'll be asked to respond next."}
              </p>
            </Note>
          ) : dispute.offer?.status === "pending" && !dispute.mediationOutcome ? (
            (role === "buyer" && !dispute.offer.buyerAcceptedAt) ||
            (role === "seller" && dispute.offer.from === "mediator" && !dispute.offer.sellerAcceptedAt) ? (
              <OfferAnswer disputeId={dispute.id} offer={dispute.offer} role={role} onDone={afterStep} />
            ) : (
              <Note>
                <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                  {dispute.offer.from === "mediator" ? (
                    <>
                      You accepted the mediator&apos;s suggestion of{" "}
                      <span className="font-bold text-ink">{naira(dispute.offer.amount)}</span> back to the buyer.
                      Waiting for {role === "buyer" ? "the seller" : "the buyer"} to answer by{" "}
                      {when(dispute.offer.expiresAt)}; if they don&apos;t, the mediator decides.
                    </>
                  ) : (
                    <>
                      You offered <span className="font-bold text-ink">{naira(dispute.offer.amount)}</span> back if
                      the buyer keeps it. Waiting for them to answer by {when(dispute.offer.expiresAt)}; if they
                      don&apos;t, a mediator decides.
                    </>
                  )}
                </p>
              </Note>
            )
          ) : dispute.status === "seller_review" ? (
            role === "seller" ? (
              <RespondForm
                orderId={orderId}
                disputeId={dispute.id}
                deadline={dispute.sellerResponseDeadline}
                notReceived={dispute.issueType === "not_received"}
                offerItemPrice={dispute.offerAllowed && dispute.itemPrice ? dispute.itemPrice : undefined}
                onDone={afterStep}
              />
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
          ) : dispute.mediationOutcome === "partial_refund" && dispute.offer ? (
            <Note tone="good">
              <div className="flex items-center gap-2 text-xs font-bold text-trust-strong">
                <CheckCircle2 className="h-4 w-4" />
                <span>Settled by agreement: the buyer kept the device</span>
              </div>
              <p className="font-secondary text-xs text-ink/80">
                {role === "buyer"
                  ? `${naira(dispute.offer.amount)} is on its way back to you.`
                  : `The buyer got ${naira(dispute.offer.amount)} back. The rest of the price is paid out to you.`}
              </p>
            </Note>
          ) : dispute.status === "resolved" ? (
            <Note>
              <p className="font-secondary text-xs text-ink/80">This dispute has been decided.</p>
            </Note>
          ) : dispute.offer && (dispute.offer.status === "declined" || dispute.offer.status === "expired") ? (
            <>
              <Note>
                <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                  {offerEndedText(dispute.offer, role)}, so a mediator decides with the evidence. The money stays held
                  until then.
                </p>
              </Note>
              {role === "seller" && dispute.offerAllowed && dispute.itemPrice ? (
                <OfferAgain disputeId={dispute.id} itemPrice={dispute.itemPrice} onDone={afterStep} />
              ) : null}
            </>
          ) : dispute.sellerResponseMissedAt ? (
            <Note tone="warn">
              <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                {role === "seller"
                  ? "You didn't respond within 24 hours, so a mediator will decide with the evidence they have."
                  : "The seller didn't respond within 24 hours, so a mediator will decide with the evidence they have."}{" "}
                The money stays held until then.
              </p>
            </Note>
          ) : (
            <Note>
              <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                {role === "seller" ? "You contested the claim." : "The seller contested the claim."} A mediator
                will review the evidence and decide. The money stays held until then.
              </p>
            </Note>
          )}

          {(stage === "shipped" || stage === "accepted" || stage === "rejected") && (
            <ReturnCostPanel orderId={orderId} disputeId={dispute.id} role={role} />
          )}
        </div>
      )}
    </div>
  );
}

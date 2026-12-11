"use client";

import React, { useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { ProofPhotoPicker, type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { deadlineDate } from "@/components/escrow/NextStepCard";
import {
  ordersApi,
  SHIP_CARRIER_MAX_LENGTH,
  SHIP_TRACKING_MAX_LENGTH,
  type BackendOrderDTO,
  type ShipExtensionDTO,
  type ShipExtensionReason,
} from "@/lib/api";

/**
 * The ship-by deadline in the escrow room (M10 step 3): the seller's one
 * request for 2 more days and the buyer's answer, the buyer's "Cancel and
 * refund" once the deadline has passed, and the 24 hours after a cancel when
 * the seller can show proof it was sent and the buyer can say it arrived.
 * The server decides each step; these only ask.
 */

const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;
const collapse = (value: string) => value.trim().replace(/\s+/g, " ");

const NOTE_MIN = 5;
const NOTE_MAX = 300;

const REASONS: { value: ShipExtensionReason; title: string }[] = [
  { value: "holiday", title: "A public holiday" },
  { value: "courier_closed", title: "The courier is closed" },
  { value: "waiting_on_stock", title: "I'm waiting on stock" },
  { value: "other", title: "Something else" },
];

function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm text-state-error-strong">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

/** The seller asks once, before the deadline, for 2 more days. */
export function SellerShipExtension({
  orderId,
  shipBy,
  extension,
  onOrder,
}: {
  orderId: string;
  shipBy?: string;
  extension?: ShipExtensionDTO;
  onOrder: (order: BackendOrderDTO) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ShipExtensionReason | null>(null);
  const [note, setNote] = useState("");

  if (extension) {
    const text =
      extension.status === "pending"
        ? `You asked the buyer for 2 more days. They have until ${deadlineDate(extension.answerBy)} to answer.`
        : extension.status === "declined"
        ? `The buyer said no to 2 more days. Send it by ${deadlineDate(extension.oldShipBy)}.`
        : `You have 2 more days. Send it by ${deadlineDate(extension.newShipBy)}.`;
    return <p className="border-t border-ink/10 pt-4 text-sm text-ink-medium">{text}</p>;
  }
  // Asked once, and only before the deadline. The server checks both too.
  if (!shipBy) return null;

  const confirm = async () => {
    if (!reason) throw new Error("Choose why you need more time.");
    const words = collapse(note);
    if (reason === "other" && (words.length < NOTE_MIN || words.length > NOTE_MAX)) {
      throw new Error(`Tell the buyer why in ${NOTE_MIN} to ${NOTE_MAX} characters.`);
    }
    const res = await ordersApi.requestShipExtension(orderId, { reason, note: reason === "other" ? words : undefined });
    if (!res.ok || !res.data) throw new Error(res.error || "Your request wasn't sent. Try again.");
    onOrder(res.data);
  };

  return (
    <div className="border-t border-ink/10 pt-4">
      <p className="text-sm text-ink-medium">Need a little longer? You can ask once.</p>
      <Button variant="secondary" size="sm" className="mt-2" onClick={() => setOpen(true)}>
        Ask for 2 more days
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setReason(null);
            setNote("");
          }
        }}
        title="Ask the buyer for 2 more days?"
        description="The buyer can accept or decline. If they don't answer in 12 hours, you get the 2 days. Until then, your deadline stays the same."
        confirmLabel="Send the request"
        cancelLabel="Go back"
        onConfirm={confirm}
      >
        <ChoiceGroup legend="Why do you need more time?">
          {REASONS.map((r) => (
            <Choice
              key={r.value}
              name="ship-extension-reason"
              value={r.value}
              checked={reason === r.value}
              onChange={() => setReason(r.value)}
              title={r.title}
            />
          ))}
        </ChoiceGroup>
        {reason === "other" && (
          <Field label="What should the buyer know?" hint={`${NOTE_MIN} to ${NOTE_MAX} characters. The buyer sees this.`}>
            <Textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** The buyer answers the seller's request for 2 more days in one tap. */
export function BuyerShipExtensionAnswer({
  orderId,
  onOrder,
}: {
  orderId: string;
  onOrder: (order: BackendOrderDTO) => void;
}) {
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (accept: boolean) => {
    setBusy(accept ? "accept" : "decline");
    setError(null);
    const res = await ordersApi.answerShipExtension(orderId, accept);
    setBusy(null);
    if (!res.ok || !res.data) {
      setError(res.error || "Your answer wasn't saved. Try again.");
      return;
    }
    onOrder(res.data);
  };

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          size="lg"
          onClick={() => void answer(true)}
          loading={busy === "accept"}
          disabled={busy !== null}
          leadingIcon={busy === "accept" ? undefined : <CheckCircle2 aria-hidden="true" />}
        >
          Give them 2 more days
        </Button>
        <Button variant="secondary" onClick={() => void answer(false)} loading={busy === "decline"} disabled={busy !== null}>
          No, keep the deadline
        </Button>
      </div>
      <ErrorLine message={error} />
    </>
  );
}

/** Once the deadline has passed with nothing sent, the buyer can cancel. */
export function BuyerShipCancel({
  orderId,
  total,
  onOrder,
}: {
  orderId: string;
  total: number;
  onOrder: (order: BackendOrderDTO) => void;
}) {
  const [open, setOpen] = useState(false);
  const confirm = async () => {
    const res = await ordersApi.shipCancel(orderId);
    if (!res.ok || !res.data) throw new Error(res.error || "The order wasn't cancelled. Try again.");
    onOrder(res.data);
  };
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button size="lg" variant="secondary" onClick={() => setOpen(true)}>
          Cancel and refund
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Cancel and get your money back?"
        description={`You get ${naira(total)} back, our fee included. We hold it for 24 hours first, in case the seller shows it was sent before now. If it then arrives, you can still keep the order.`}
        confirmLabel="Cancel and refund"
        cancelLabel="Keep waiting"
        tone="danger"
        onConfirm={confirm}
      />
    </>
  );
}

/** During the 24 hours after a cancel: the gadget arrived after all. */
export function BuyerKeepShipCancelledOrder({
  orderId,
  onOrder,
}: {
  orderId: string;
  onOrder: (order: BackendOrderDTO) => void;
}) {
  const [open, setOpen] = useState(false);
  const confirm = async () => {
    const res = await ordersApi.keepShipCancelledOrder(orderId);
    if (!res.ok || !res.data) throw new Error(res.error || "That didn't go through. Try again.");
    onOrder(res.data);
  };
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button size="lg" variant="secondary" onClick={() => setOpen(true)} leadingIcon={<CheckCircle2 aria-hidden="true" />}>
          I got it, keep the order
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Keep the order?"
        description="The cancel stops, and your 48 hours to check the gadget start now. Your money stays held until you're happy with it."
        confirmLabel="Keep the order"
        cancelLabel="Go back"
        onConfirm={confirm}
      />
    </>
  );
}

/** After the seller's proof was accepted: the buyer says it isn't right. */
export function BuyerShipProofDispute({ orderId, onDone }: { orderId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const confirm = async () => {
    const res = await ordersApi.disputeShipProof(orderId, collapse(note) || undefined);
    if (!res.ok) throw new Error(res.error || "The problem wasn't reported. Try again.");
    onDone();
  };
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        This isn&apos;t right
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setNote("");
        }}
        title="Report the seller's proof?"
        description="A mediator looks at the waybill and the tracking. Your money stays held until they decide."
        confirmLabel="Report it"
        cancelLabel="Go back"
        tone="danger"
        onConfirm={confirm}
      >
        <Field label="What's wrong with it?" optional hint="For example, the tracking shows nothing, or the date isn't right.">
          <Textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </ConfirmDialog>
    </>
  );
}

/** A datetime-local value ("2026-12-08T14:30") for a time, in local time. */
function localInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * During the 24 hours after a cancel: the seller shows the waybill or
 * courier receipt, dated before the cancel. Proof dated after it is refused.
 */
export function SellerShipObjection({
  orderId,
  startedAt,
  objectBy,
  onOrder,
}: {
  orderId: string;
  startedAt?: string;
  objectBy?: string;
  onOrder: (order: BackendOrderDTO) => void;
}) {
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sentAt, setSentAt] = useState("");
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = startedAt ? localInputValue(Date.parse(startedAt)) : undefined;

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (photos.length === 0) {
      setError("Add a photo of the waybill or courier receipt.");
      return;
    }
    const when = Date.parse(sentAt);
    if (!sentAt || Number.isNaN(when)) {
      setError("Enter the date and time on the waybill.");
      return;
    }
    if (startedAt && when >= Date.parse(startedAt)) {
      setError("The waybill has to be dated before the order was cancelled. If you sent it after, the refund stands.");
      return;
    }
    setBusy(true);
    const res = await ordersApi.objectToShipCancel(orderId, {
      photoKeys: photos.map((p) => p.key),
      courierDate: new Date(when).toISOString(),
      carrier: collapse(carrier) || undefined,
      trackingNumber: collapse(tracking) || undefined,
    });
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error || "Your proof wasn't sent. Try again.");
      return;
    }
    onOrder(res.data);
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-5" noValidate>
      <p className="text-sm text-ink-medium">
        {startedAt ? `Cancelled ${deadlineDate(startedAt)}. ` : ""}
        {objectBy ? `Show proof by ${deadlineDate(objectBy)}.` : ""} If you haven&apos;t sent it, don&apos;t send it now.
      </p>
      <ProofPhotoPicker
        referenceId={orderId}
        photos={photos}
        onChange={setPhotos}
        onBusyChange={setUploading}
        label="The waybill or courier receipt"
        hint="A clear photo showing the date it was sent. Only the buyer and a mediator can see it."
      />
      <Field label="Date and time on the waybill" required hint="It must be before the order was cancelled.">
        <Input type="datetime-local" value={sentAt} max={latest} onChange={(e) => setSentAt(e.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Courier" optional>
          <Input value={carrier} maxLength={SHIP_CARRIER_MAX_LENGTH} onChange={(e) => setCarrier(e.target.value)} />
        </Field>
        <Field label="Tracking number" optional>
          <Input
            value={tracking}
            maxLength={SHIP_TRACKING_MAX_LENGTH}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setTracking(e.target.value)}
          />
        </Field>
      </div>
      <ErrorLine message={error} />
      <Button type="submit" size="lg" loading={busy} disabled={busy || uploading}>
        {uploading ? "Uploading photos" : "Send my proof"}
      </Button>
    </form>
  );
}

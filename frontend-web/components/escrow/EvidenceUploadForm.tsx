"use client";

import React, { useId, useState } from "react";
import { AlertCircle, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { disputesApi } from "@/lib/api";
import { type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { EvidenceInputs, evidenceHint } from "@/components/escrow/dispute/EvidenceInputs";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";

/**
 * The buyer's "Report a problem" (or "It hasn't arrived") dialog in the
 * escrow room. A problem needs a description and at least one photo or
 * video; "not received" needs only the description. Submit stays enabled:
 * pressing it with something missing marks each field that needs it and
 * moves focus to the first. Sending opens the dispute, attaches the
 * uploads and submits it, with the button saying which step it's on.
 */

export interface EvidenceUploadFormProps {
  orderId: string;
  orderAmount: number;
  isOpen: boolean;
  onClose: () => void;
  onSubmitDispute: (data: {
    category: string;
    description: string;
    evidenceCount: number;
  }) => void;
  /**
   * "problem": the item arrived with a fault (a photo or video is required).
   * "not_received": the item never came; there's nothing to film, so the
   * seller is asked for proof of delivery instead.
   */
  mode?: "problem" | "not_received";
}

export function EvidenceUploadForm({
  orderId,
  orderAmount,
  isOpen,
  onClose,
  onSubmitDispute,
  mode = "problem",
}: EvidenceUploadFormProps) {
  const notReceived = mode === "not_received";
  const [chosenCategory, setCategory] = useState("not_as_described");
  const category = notReceived ? "not_received" : chosenCategory;
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [videos, setVideos] = useState<string[]>([]);
  const [pendingDisputeId, setPendingDisputeId] = useState<string | null>(null);
  const [linkedEvidenceKeys, setLinkedEvidenceKeys] = useState<string[]>([]);
  const [isEvidenceUploading, setIsEvidenceUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sendingStep, setSendingStep] = useState<"opening" | "attaching" | "sending">("opening");
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Field errors show once Submit has been pressed, then update as the buyer fixes them.
  const [triedSubmit, setTriedSubmit] = useState(false);
  const ids = useId();
  const descriptionId = `${ids}-description`;
  const evidenceErrorId = `${ids}-evidence-error`;
  const photoButtonId = `${ids}-add-photo`;

  const categories = [
    { id: "not_as_described", label: "It's not as described", desc: "Different model, storage or colour, or worse condition than the listing said." },
    { id: "dead_on_arrival", label: "It doesn't turn on", desc: "Won't power on, or keeps restarting." },
    { id: "hardware_defect", label: "Something doesn't work", desc: "For example Face ID, the battery, the speakers or a camera." },
    { id: "transit_damage", label: "It was damaged on the way", desc: "A crushed box, or a cracked screen when you opened it." },
    { id: "counterfeit", label: "It's fake or locked", desc: "Signed in to someone else's account, a blocked IMEI, or a copy." },
  ];

  const evidenceCount = photos.length + videos.length;
  const descriptionError =
    triedSubmit && !description.trim()
      ? notReceived
        ? "Say what happened, so the seller and a mediator know."
        : "Describe the problem, so the seller and a mediator know what to look for."
      : undefined;
  const evidenceError =
    triedSubmit && !notReceived && evidenceCount === 0 ? "Add at least one photo or a video of the problem." : undefined;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setTriedSubmit(true);
    setSubmitError(null);
    if (isEvidenceUploading) {
      setSubmitError("Wait for the upload to finish, then press Submit.");
      return;
    }
    const missingDescription = !description.trim();
    const missingEvidence = !notReceived && evidenceCount === 0;
    if (missingDescription || missingEvidence) {
      // Focus the first field that needs something once its error has rendered, so the error is read with it.
      const first = missingDescription ? descriptionId : photoButtonId;
      window.setTimeout(() => document.getElementById(first)?.focus(), 0);
      return;
    }

    setIsSubmitting(true);
    setSendingStep("opening");
    try {
      let disputeId = pendingDisputeId;
      if (!disputeId) {
        const created = await disputesApi.create({
          orderId,
          issueType: category,
          notes: description.trim(),
        });
        if (!created.ok || !created.data?.id) {
          throw new Error(created.error || "Could not open the dispute. Please try again.");
        }
        disputeId = created.data.id;
        setPendingDisputeId(disputeId);
      }

      setSendingStep("attaching");
      const linkedKeys = new Set(linkedEvidenceKeys);
      const items = [
        ...photos.map((photo) => ({ mediaUrl: photo.key, evidenceType: "photo" as const })),
        ...videos.map((mediaUrl) => ({ mediaUrl, evidenceType: "video" as const })),
      ];
      for (const item of items) {
        if (linkedKeys.has(item.mediaUrl)) continue;
        const added = await disputesApi.addEvidence(disputeId, {
          ...item,
          description: description.trim(),
        });
        if (!added.ok) {
          throw new Error(
            added.error ||
              `Your dispute is open, but a ${item.evidenceType} didn't attach. Press Submit again, or add it from the order page within 24 hours.`
          );
        }
        linkedKeys.add(item.mediaUrl);
        setLinkedEvidenceKeys(Array.from(linkedKeys));
      }

      setSendingStep("sending");
      const finalized = await disputesApi.finalizeEvidence(disputeId);
      if (!finalized.ok) {
        throw new Error(
          finalized.error ||
            "Your dispute is open, but it wasn't submitted. Press Submit again, or submit it from the order page within 24 hours."
        );
      }

      onSubmitDispute({
        category,
        description,
        evidenceCount: items.length,
      });
      onClose();
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : "Could not submit the dispute. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const naira = `₦${Math.round(orderAmount).toLocaleString("en-NG")}`;
  const sendingLabel =
    sendingStep === "opening"
      ? "Opening your dispute…"
      : sendingStep === "attaching" && evidenceCount > 0
        ? evidenceCount === 1
          ? "Adding your photo or video…"
          : `Adding your ${evidenceCount} photos and videos…`
        : "Sending to the seller…";

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <div className="space-y-2 pe-8">
          <DialogTitle className="font-primary text-2xl font-semibold leading-tight tracking-[-0.03em]">
            {notReceived ? "It hasn't arrived" : "Report a problem"}
          </DialogTitle>
          <DialogDescription className="text-base text-ink-medium">
            {notReceived
              ? "Tell us what happened and press Submit; no photos needed. The seller then has 24 hours to show it was delivered, and a mediator decides."
              : "Tell us what's wrong, add at least one photo or a video of it, and press Submit. The seller can respond, and a mediator decides if you don't agree."}
          </DialogDescription>
        </div>

        <div className="flex items-start gap-2.5 rounded-ui bg-paper px-4 py-3 text-sm text-ink">
          <Lock className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
          <div className="space-y-1.5">
            <p>
              Your {naira} stays held while this is sorted out. The 48-hour timer stops, and nothing is paid to the
              seller until it&apos;s decided.
            </p>
            <p>
              {notReceived
                ? "If the seller agrees it never arrived, you get back everything you paid. If a mediator refunds you, you get the item price and delivery back; the escrow and processing fees are refunded only if the mediator decides so."
                : "If this ends in a refund, you get the item price and delivery back. The escrow and processing fees are refunded only if the mediator decides so."}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6" noValidate>
          {!notReceived && (
            <ChoiceGroup legend="What's wrong?">
              {categories.map((cat) => (
                <Choice
                  key={cat.id}
                  name="dispute-category"
                  value={cat.id}
                  checked={category === cat.id}
                  onChange={(value) => setCategory(value)}
                  title={cat.label}
                  description={cat.desc}
                />
              ))}
            </ChoiceGroup>
          )}

          <Field
            label={notReceived ? "What happened?" : "Describe the problem"}
            hint={
              notReceived
                ? "For example: the tracking hasn't moved since Monday, and the courier has no record of it."
                : "For example: the battery health is 78%, not the 97% on the listing."
            }
            error={descriptionError}
            id={descriptionId}
            required
          >
            <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>

          {!notReceived && (
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium text-ink">Photos or a video of the problem</legend>
              <p className="rounded-ui bg-paper px-3 py-2.5 text-sm text-ink">{evidenceHint(category)}</p>
              <EvidenceInputs
                referenceId={orderId}
                photos={photos}
                onPhotosChange={setPhotos}
                onVideoUploaded={(keys) => setVideos((existing) => [...existing, ...keys])}
                onVideoRemoved={(key) => setVideos((existing) => existing.filter((k) => k !== key))}
                onBusyChange={setIsEvidenceUploading}
                onError={setSubmitError}
                photoLabel="Photos or screenshots"
                photoHint="Only the seller and a mediator see them."
                errorId={evidenceError ? evidenceErrorId : undefined}
                photoButtonId={photoButtonId}
              />
              {evidenceError && (
                <p id={evidenceErrorId} className="flex items-start gap-1.5 text-sm text-state-error-strong">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{evidenceError}</span>
                </p>
              )}
            </fieldset>
          )}

          {submitError && (
            <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
              {submitError}
            </p>
          )}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
              Go back
            </Button>
            <Button type="submit" variant="danger" loading={isSubmitting}>
              {isSubmitting ? sendingLabel : isEvidenceUploading ? "Waiting for the upload…" : "Submit"}
            </Button>
          </div>
          <p className="sr-only" role="status" aria-live="polite">
            {isSubmitting ? sendingLabel : ""}
          </p>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default EvidenceUploadForm;

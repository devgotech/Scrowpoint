"use client";

import React, { useState } from "react";
import { Clock, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { disputesApi } from "@/lib/api";
import { type ProofPhoto } from "@/components/escrow/ProofPhotoPicker";
import { EvidenceInputs, evidenceHint } from "@/components/escrow/dispute/EvidenceInputs";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";

/**
 * EvidenceUploadForm Component (Phase 3 §3)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Sub-modal / Action drawer inside the Escrow Room.
 * - Sub-case types: Not As Described (NAD), Dead on Arrival (DOA), Transit Damage, Counterfeit.
 * - Photos and/or videos of the problem (at least one; none for "not received"),
 *   uploaded privately and attached to the dispute before it's submitted.
 * - Triggers state change in Postgres (DISPUTED), locks funds, pushes to Admin Dispute Queue.
 * - Token Compliance: 8px modal radius, 4px controls, Warning Amber (#ecc94b) and Destructive (#f56565).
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
  const [submitError, setSubmitError] = useState<string | null>(null);

  const categories = [
    { id: "not_as_described", label: "It's not as described", desc: "Different model, storage or colour, or worse condition than the listing said." },
    { id: "dead_on_arrival", label: "It doesn't turn on", desc: "Won't power on, or keeps restarting." },
    { id: "hardware_defect", label: "Something doesn't work", desc: "For example Face ID, the battery, the speakers or a camera." },
    { id: "transit_damage", label: "It was damaged on the way", desc: "A crushed box, or a cracked screen when you opened it." },
    { id: "counterfeit", label: "It's fake or locked", desc: "Signed in to someone else's account, a blocked IMEI, or a copy." },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || isEvidenceUploading) return;
    if (!notReceived && photos.length + videos.length === 0) {
      setSubmitError("Add at least one photo or video of the problem first.");
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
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

      const linkedKeys = new Set(linkedEvidenceKeys);
      const items = [
        ...photos.map((photo) => ({ mediaUrl: photo.key, evidenceType: "photo" as const })),
        ...videos.map((mediaUrl) => ({ mediaUrl, evidenceType: "video" as const })),
      ];
      for (const item of items) {
        if (linkedKeys.has(item.mediaUrl)) continue;
        const added = await disputesApi.addEvidence(disputeId, {
          ...item,
          description: `${category}: ${description.trim()}`,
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
  const evidenceCount = photos.length + videos.length;
  const canSubmit = !isSubmitting && !isEvidenceUploading && description.trim().length > 0 && (notReceived || evidenceCount > 0);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <div className="space-y-2 pe-8">
          <DialogTitle className="font-primary text-2xl font-semibold leading-tight tracking-[-0.03em]">
            {notReceived ? "It hasn't arrived" : "Report a problem"}
          </DialogTitle>
          <DialogDescription className="text-base text-ink-medium">
            {notReceived
              ? "Tell us what's happened. The seller then has 24 hours to show it was delivered, and a mediator decides."
              : "Tell us what's wrong and add photos or a short video of it. The seller can respond, and a mediator decides if you don't agree."}
          </DialogDescription>
        </div>

        <div className="flex items-start gap-2.5 rounded-ui border border-state-warning/50 bg-state-warning/10 px-4 py-3 text-sm text-ink">
          <Clock className="mt-0.5 size-4 shrink-0 text-state-warning-strong" aria-hidden="true" />
          {notReceived ? (
            <p>
              <span className="font-semibold">No photos needed.</span> Tell us what happened and press Submit. The seller
              then has 24 hours to show it was delivered.
            </p>
          ) : (
            <p>
              <span className="font-semibold">Add photos or a video, then press Submit.</span> Once a dispute is open you
              have 24 hours to send them. If you add nothing, the dispute closes and the seller is paid.
            </p>
          )}
        </div>

        <p className="flex items-start gap-2.5 rounded-ui bg-paper px-4 py-3 text-sm text-ink">
          <Lock className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
          <span>
            Your {naira} stays held while this is sorted out. The 48-hour timer stops, and nothing is paid to the seller
            until it&apos;s decided.
          </span>
        </p>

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
                photoHint="At least one photo or a video. Only the seller and a mediator see them."
              />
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
            <Button type="submit" variant="danger" loading={isSubmitting} disabled={!canSubmit}>
              {isSubmitting ? "Sending" : isEvidenceUploading ? "Waiting for the upload…" : "Submit"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default EvidenceUploadForm;

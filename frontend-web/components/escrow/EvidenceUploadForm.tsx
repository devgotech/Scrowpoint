"use client";

import React, { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FileUploader } from "@/components/FileUploader";
import { disputesApi } from "@/lib/api";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";

/**
 * EvidenceUploadForm Component (Phase 3 §3)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Sub-modal / Action drawer inside the Escrow Room.
 * - Sub-case types: Not As Described (NAD), Dead on Arrival (DOA), Transit Damage, Counterfeit.
 * - Private direct-to-storage upload for device inspection video evidence.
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
   * "problem": the item arrived with a fault (a video is required).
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
  const [evidenceFiles, setEvidenceFiles] = useState<string[]>([]);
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
    if (!notReceived && evidenceFiles.length === 0) {
      setSubmitError("Add a video of the problem first.");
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
      for (const mediaUrl of evidenceFiles) {
        if (linkedKeys.has(mediaUrl)) continue;
        const added = await disputesApi.addEvidence(disputeId, {
          mediaUrl,
          evidenceType: "video",
          description: `${category}: ${description.trim()}`,
        });
        if (!added.ok) {
          throw new Error(added.error || "Could not attach the uploaded video to the dispute.");
        }
        linkedKeys.add(mediaUrl);
        setLinkedEvidenceKeys(Array.from(linkedKeys));
      }

      const finalized = await disputesApi.finalizeEvidence(disputeId);
      if (!finalized.ok) {
        throw new Error(finalized.error || "Could not finalize the dispute evidence.");
      }

      onSubmitDispute({
        category,
        description,
        evidenceCount: evidenceFiles.length,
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
  const canSubmit = !isSubmitting && !isEvidenceUploading && description.trim().length > 0 && (notReceived || evidenceFiles.length > 0);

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
              : "Tell us what's wrong and add a short video of it. The seller can respond, and a mediator decides if you don't agree."}
          </DialogDescription>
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
            <div className="space-y-2">
              <p className="text-sm font-medium text-ink">A video of the problem</p>
              <p className="text-sm text-ink-medium">
                Up to 60 seconds and 100 MB. Show the gadget&apos;s IMEI, then the fault. Only the seller and a mediator see it.
              </p>
              <FileUploader
                referenceId={orderId}
                accept="video/mp4,video/quicktime,video/webm"
                maxFiles={2}
                multiple
                onUploadStateChange={setIsEvidenceUploading}
                onUploadComplete={(results) =>
                  setEvidenceFiles((existing) => [...existing, ...results.map((result) => result.s3Key)])
                }
                onError={(error) => setSubmitError(error.message)}
              />
            </div>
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
              {isSubmitting ? "Sending" : isEvidenceUploading ? "Waiting for the video…" : "Send the report"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default EvidenceUploadForm;

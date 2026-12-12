"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, ChevronDown, IdCard, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * KYCManualApprovalQueue (Phase 6 §2): identity checks waiting for a person.
 *
 * Each row opens to show who the person is, what Smile ID said (or the ID and
 * selfie they uploaded when Smile ID couldn't be used), and their earlier
 * attempts. Approving can record the legal name printed on the ID; rejecting
 * needs a reason, which the person sees. A row leaves the queue only after the
 * decision is saved.
 */

export interface PendingKYCRecord {
  id: string;
  userName: string;
  userEmail: string;
  docType: string;
  /** Display string for when the check was submitted. */
  submittedAt: string;
  /** "manual_review_required", or "pending" while Smile ID's result is awaited. */
  status?: string;
  /** "smile_id" or "manual_upload". */
  source?: string;
  /** Why it needs a person: Smile ID's result, or why it was held. */
  flagReason?: string;
  phone?: string;
  location?: string;
  accountCreatedAt?: string;
  /** Name already verified on the account. */
  legalName?: string;
  /** Recovered account: the ID must match legalName. */
  recoveryCheck?: boolean;
  smileJobId?: string;
  verifiedName?: string;
  dateOfBirth?: string;
  idNumberLast4?: string;
  /** Short-lived links to the uploaded photos (manual checks). */
  documentUrl?: string;
  selfieUrl?: string;
  previousAttempts?: number;
  previousRejections?: number;
  /** The check belongs to the staff member looking at it: another admin must decide. */
  isOwn?: boolean;
}

export interface KYCDecision {
  approve: boolean;
  reason?: string;
  legalName?: string;
}

const NO_ITEMS: PendingKYCRecord[] = [];

/** Component sandbox only. Never used as a fallback for real data. */
export const SAMPLE_PENDING_KYC: PendingKYCRecord[] = [
  {
    id: "kyc-01",
    userName: "Babatunde Alabi",
    userEmail: "babatunde.a@gmail.com",
    docType: "NIN_V2",
    status: "manual_review_required",
    source: "smile_id",
    flagReason: "Selfie and ID photo could not be compared with confidence",
    phone: "+234 803 000 0001",
    location: "Lagos",
    smileJobId: "job_000231",
    verifiedName: "Babatunde Olumide Alabi",
    idNumberLast4: "0482",
    submittedAt: "10 mins ago",
    previousAttempts: 1,
    previousRejections: 1,
  },
  {
    id: "kyc-02",
    userName: "Ngozi Eze",
    userEmail: "ngozi.eze@techhub.ng",
    docType: "Driver's licence",
    status: "manual_review_required",
    source: "manual_upload",
    flagReason: "Smile ID couldn't be used, so the person uploaded their ID and a selfie.",
    idNumberLast4: "1920",
    submittedAt: "25 mins ago",
  },
];

/** Starter reasons an admin can pick and then edit. */
const REJECT_REASONS = [
  "The ID photo is blurry or cut off. Please retake it in good light with the whole ID in the frame.",
  "The selfie doesn't clearly match the photo on the ID.",
  "The ID has expired. Please use a current government ID.",
  "The name on the ID doesn't match the name on this account.",
];

export interface KYCManualApprovalQueueProps {
  items?: PendingKYCRecord[];
  /** Saves a decision. The row is removed only when it resolves ok. */
  onDecide?: (id: string, decision: KYCDecision) => Promise<{ ok: boolean; error?: string }>;
  className?: string;
}

export function KYCManualApprovalQueue({
  items = NO_ITEMS,
  onDecide,
  className,
}: KYCManualApprovalQueueProps) {
  const [queue, setQueue] = useState<PendingKYCRecord[]>(items);
  const [openId, setOpenId] = useState<string | null>(null);
  // A fresh list from the page (after "Show updates") replaces the queue.
  // Rows keep their key, so an open row and a typed reason stay as they were.
  const [shownItems, setShownItems] = useState(items);
  if (items !== shownItems) {
    setShownItems(items);
    setQueue(items);
  }

  const decide = async (id: string, decision: KYCDecision) => {
    const result = onDecide ? await onDecide(id, decision) : { ok: true };
    if (result.ok) {
      setQueue((prev) => prev.filter((item) => item.id !== id));
      setOpenId((current) => (current === id ? null : current));
    }
    return result;
  };

  return (
    <div className={cn("border border-ink-faint bg-surface overflow-hidden rounded-card", className)}>
      <div className="flex items-center justify-between p-5 border-b border-ink-faint">
        <div>
          <div className="flex items-center gap-2">
            <IdCard className="h-4 w-4 text-ink" />
            <h2 className="font-primary text-base font-bold text-ink tracking-[-0.03em]">
              Identity checks to review
            </h2>
          </div>
          <p className="font-secondary text-xs text-ink/65 mt-0.5">
            Checks Smile ID couldn&apos;t decide, and ID uploads from people who couldn&apos;t use Smile ID.
          </p>
        </div>

        <span className="font-mono text-meta uppercase tracking-[0.12em] bg-paper border border-ink-faint px-2.5 py-1 font-bold text-ink rounded-card">
          {queue.length} Pending
        </span>
      </div>

      <div className="divide-y divide-ink-faint">
        {queue.length === 0 ? (
          <div className="p-8 text-center text-xs font-secondary text-ink/60">
            All identity submissions cleared.
          </div>
        ) : (
          queue.map((item) => (
            <ReviewRow
              key={item.id}
              item={item}
              open={openId === item.id}
              onToggle={() => setOpenId((current) => (current === item.id ? null : item.id))}
              onDecide={(decision) => decide(item.id, decision)}
            />
          ))
        )}
      </div>
    </div>
  );
}

function ReviewRow({
  item,
  open,
  onToggle,
  onDecide,
}: {
  item: PendingKYCRecord;
  open: boolean;
  onToggle: () => void;
  onDecide: (decision: KYCDecision) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [reason, setReason] = useState("");
  const [legalName, setLegalName] = useState(item.verifiedName || item.legalName || "");
  const [saving, setSaving] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The decision waiting for "are you sure?".
  const [confirming, setConfirming] = useState<"approve" | "reject" | null>(null);
  const waitingForSmileId = item.status === "pending";
  const manual = item.source === "manual_upload";

  const submit = (approve: boolean) => {
    setError(null);
    if (!approve && reason.trim().length < 5) {
      setError("Write the reason the person will see before rejecting.");
      return;
    }
    setConfirming(approve ? "approve" : "reject");
  };

  // Runs from the dialog. A failure throws, so the dialog stays open and shows it.
  const save = async (approve: boolean) => {
    setSaving(approve ? "approve" : "reject");
    const result = await onDecide({
      approve,
      reason: approve ? undefined : reason.trim(),
      legalName: approve && legalName.trim() ? legalName.trim() : undefined,
    });
    setSaving(null);
    if (!result.ok) throw new Error(result.error || "The decision wasn't saved. Try again.");
  };

  return (
    <div className="p-4 space-y-4">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left"
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-primary font-bold text-xs text-ink">{item.userName}</span>
            <span className="font-mono text-caption uppercase tracking-wider bg-surface-muted text-ink/70 px-1.5 py-0.5">
              {item.docType}
            </span>
            <span className="font-mono text-caption uppercase tracking-wider border border-ink-faint text-ink/70 px-1.5 py-0.5">
              {manual ? "ID upload" : waitingForSmileId ? "Waiting for Smile ID" : "Smile ID"}
            </span>
            {item.recoveryCheck && (
              <span className="font-mono text-caption uppercase tracking-wider bg-state-warning/20 text-state-warning-strong px-1.5 py-0.5">
                Recovered account
              </span>
            )}
          </div>
          <div className="font-mono text-xs text-ink/65">
            {item.userEmail} • {item.submittedAt}
          </div>
          {item.flagReason && (
            <div className="font-secondary text-meta text-state-warning-strong bg-state-warning/15 px-2 py-0.5 inline-block">
              {item.flagReason}
            </div>
          )}
        </div>
        <span className="inline-flex items-center gap-1 font-mono text-caption uppercase tracking-wider text-ink/70 shrink-0">
          {open ? "Close" : "Review"}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
        </span>
      </button>

      {open && (
        <div className="grid gap-4 lg:grid-cols-2">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs border border-ink-faint bg-paper p-3 rounded-card">
            <Fact label="Phone" value={item.phone} />
            <Fact label="Location" value={item.location} />
            <Fact label="Account opened" value={item.accountCreatedAt} />
            <Fact label="Verified name on account" value={item.legalName} />
            <Fact label="Name on ID record" value={item.verifiedName} />
            <Fact label="Date of birth" value={item.dateOfBirth} />
            <Fact label="ID number" value={item.idNumberLast4 ? `•••• ${item.idNumberLast4}` : undefined} />
            <Fact label="Smile ID job" value={item.smileJobId} mono />
            <Fact
              label="Earlier checks"
              value={
                item.previousAttempts
                  ? `${item.previousAttempts} (${item.previousRejections ?? 0} rejected)`
                  : "None"
              }
            />
          </dl>

          {manual ? (
            <div className="grid grid-cols-2 gap-3">
              <Photo label="ID" url={item.documentUrl} />
              <Photo label="Selfie" url={item.selfieUrl} />
            </div>
          ) : (
            <p className="text-xs text-ink/70 border border-ink-faint bg-paper p-3 rounded-card">
              The selfie and ID images are kept by Smile ID. Open the job in the Smile ID portal to
              compare them{item.smileJobId ? ` (job ${item.smileJobId})` : ""}.
            </p>
          )}

          {item.recoveryCheck && (
            <p className="lg:col-span-2 flex items-start gap-2 text-xs text-state-warning-strong bg-state-warning/15 p-3 rounded-card">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              This account was recovered. Approve only if the ID is for the same person as the
              verified name on the account ({item.legalName || "not recorded"}).
            </p>
          )}

          <div className="lg:col-span-2 grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-mono text-caption font-bold uppercase tracking-wider text-ink/70">
                Legal name as printed on the ID (when approving)
              </span>
              <input
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                placeholder="e.g. Ngozi Adaeze Eze"
                className="w-full h-10 px-3 border border-ink/15 bg-surface rounded-ui text-sm text-ink"
              />
              <span className="block text-xs text-ink/60">Payout bank accounts must be in this name.</span>
            </label>
            <label className="block space-y-1">
              <span className="font-mono text-caption font-bold uppercase tracking-wider text-ink/70">
                Reason the person will see (when rejecting)
              </span>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-ink/15 bg-surface rounded-ui text-sm text-ink"
              />
              <span className="flex flex-wrap gap-1.5">
                {REJECT_REASONS.map((text) => (
                  <button
                    key={text}
                    type="button"
                    onClick={() => setReason(text)}
                    className="text-caption font-mono border border-ink-faint px-1.5 py-0.5 rounded-ui text-ink/70 hover:border-ink"
                  >
                    {text.split(".")[0]}
                  </button>
                ))}
              </span>
            </label>
          </div>

          {item.isOwn && (
            <p className="lg:col-span-2 text-sm text-ink/70">
              This is your own identity check. Another admin has to review it.
            </p>
          )}

          {error && (
            <p role="alert" className="lg:col-span-2 text-sm text-state-error-strong">
              {error}
            </p>
          )}

          <div className="lg:col-span-2 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving !== null || item.isOwn}
              onClick={() => submit(false)}
              className="h-9 px-3.5 rounded-full text-xs font-mono border-state-error/40 text-state-error-strong hover:bg-state-error/10 gap-1"
            >
              <X className="h-3.5 w-3.5" />
              <span>{saving === "reject" ? "Rejecting..." : "Reject"}</span>
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={saving !== null || item.isOwn}
              onClick={() => submit(true)}
              className="h-9 px-3.5 rounded-full text-xs font-mono font-bold bg-trust-strong hover:bg-state-success-strong text-surface gap-1"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{saving === "approve" ? "Approving..." : "Approve"}</span>
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        title={
          confirming === "reject"
            ? `Reject ${item.userName}'s identity check?`
            : `Approve ${item.userName}'s identity check?`
        }
        description={
          confirming === "reject"
            ? "They'll be emailed your reason and asked to try again."
            : legalName.trim()
              ? `They'll be emailed that they're verified. Their legal name is saved as ${legalName.trim()}, and payout bank accounts must be in that name.`
              : "They'll be emailed that they're verified."
        }
        confirmLabel={confirming === "reject" ? "Reject" : "Approve"}
        tone={confirming === "reject" ? "danger" : "default"}
        onConfirm={() => save(confirming !== "reject")}
      >
        {confirming === "reject" && (
          <blockquote className="rounded-ui border border-ink-faint bg-paper px-4 py-3 text-sm text-ink">
            {reason.trim()}
          </blockquote>
        )}
      </ConfirmDialog>
    </div>
  );
}

function Fact({ label, value, mono }: { label: string; value?: string; mono?: boolean }) {
  return (
    <>
      <dt className="text-ink/60">{label}</dt>
      <dd className={cn("text-ink font-bold break-words", mono && "font-mono")}>{value || "—"}</dd>
    </>
  );
}

function Photo({ label, url }: { label: string; url?: string }) {
  return (
    <figure className="space-y-1">
      <figcaption className="font-mono text-caption font-bold uppercase tracking-wider text-ink/70">
        {label}
      </figcaption>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer noopener" className="block">
          {/* Short-lived private link; next/image can't optimise it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={`${label} photo`} className="w-full h-40 object-cover border border-ink-faint rounded-card" />
        </a>
      ) : (
        <div className="h-40 flex items-center justify-center border border-dashed border-ink-faint text-xs text-ink/60 rounded-card p-2 text-center">
          Photo unavailable (storage link couldn&apos;t be made)
        </div>
      )}
    </figure>
  );
}

export default KYCManualApprovalQueue;

"use client";

import React, { useId, useState } from "react";
import { ArrowUpCircle, ChevronDown, Flag, Stamp } from "lucide-react";
import {
  adminApi,
  ESCALATION_REASON_LABELS,
  SENIOR_FLAG_LABELS,
  type DisputeStaffStateDTO,
  type EscalationReason,
  type SeniorFlag,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(amount);

const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";

const heading = "flex items-center gap-2 font-primary text-base font-semibold tracking-[-0.02em] text-ink";
const errorBox = "rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong";

function ruling(outcome: string, amount?: number, fee?: boolean): string {
  switch (outcome) {
    case "refund_buyer":
      return fee ? "Full refund to the buyer, with our fee" : "Full refund to the buyer";
    case "release_to_seller":
      return "Release the payment to the seller";
    case "split":
      return `${naira(amount ?? 0)} back to the buyer, who keeps the device`;
  }
  return outcome;
}

/** Why a case is with senior mediators: the flags and the escalation note. */
export function SeniorFlagsBanner({
  flags,
  staff,
  canActAsSenior,
}: {
  flags: SeniorFlag[];
  staff?: DisputeStaffStateDTO;
  canActAsSenior: boolean;
}) {
  if (flags.length === 0) return null;
  return (
    <div className="space-y-2 rounded-ui border border-state-warning-strong/30 bg-state-warning/15 px-4 py-3">
      <h3 className={heading}>
        <Flag className="size-4 shrink-0" aria-hidden="true" />
        This case needs a senior mediator
      </h3>
      <ul className="flex flex-wrap gap-1.5">
        {flags.map((flag) => (
          <li key={flag} className="rounded-full border border-ink-faint bg-surface px-2.5 py-0.5 text-xs font-medium text-ink">
            {SENIOR_FLAG_LABELS[flag] ?? flag}
          </li>
        ))}
      </ul>
      {staff?.escalatedAt && (
        <p className="break-words text-sm leading-relaxed text-ink">
          Escalated {when(staff.escalatedAt)}
          {staff.escalationReason ? ` (${ESCALATION_REASON_LABELS[staff.escalationReason].toLowerCase()})` : ""}
          {staff.escalationNote ? `: “${staff.escalationNote}”` : "."}
        </p>
      )}
      <p className="text-sm leading-relaxed text-ink">
        {canActAsSenior
          ? "Only a senior mediator or an admin can rule on it or decide its appeal."
          : "A senior mediator or an admin rules on it and decides any appeal. You can still read the case."}
      </p>
    </div>
  );
}

/** A mediator hands the case (or its appeal) to a senior mediator. Folded away until asked for. */
export function EscalatePanel({ caseId, onDone }: { caseId: string; onDone: () => void }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<EscalationReason>("complex");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    const result = await adminApi.escalateDispute(caseId, { reason, note: note.trim() || undefined });
    setBusy(false);
    if (!result.ok) {
      setError(result.error || "The case couldn't be escalated.");
      return;
    }
    onDone();
  };

  return (
    <div className="space-y-3">
      <Button
        variant="secondary"
        block
        aria-expanded={open}
        aria-controls={`${uid}-form`}
        onClick={() => setOpen((v) => !v)}
        leadingIcon={<ArrowUpCircle aria-hidden="true" />}
        trailingIcon={<ChevronDown aria-hidden="true" className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} />}
      >
        Ask a senior mediator
      </Button>
      <div id={`${uid}-form`} hidden={!open} className="space-y-3 rounded-ui border border-ink-faint p-4">
        <p className="text-sm leading-relaxed text-ink-medium">
          The case goes back to the queue for a senior mediator, and you stop working on it. Do this when it&apos;s more
          than you should decide alone.
        </p>
        <ChoiceGroup legend="Why">
          {(Object.keys(ESCALATION_REASON_LABELS) as EscalationReason[]).map((value) => (
            <Choice
              key={value}
              name={`escalate-${caseId}`}
              value={value}
              checked={reason === value}
              onChange={() => setReason(value)}
              title={ESCALATION_REASON_LABELS[value]}
            />
          ))}
        </ChoiceGroup>
        <Field
          label={reason === "other" ? "Say why" : "Anything the senior should know"}
          optional={reason !== "other"}
          required={reason === "other"}
        >
          <Textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 1000))} rows={3} />
        </Field>
        {error && (
          <p role="alert" className={errorBox}>
            {error}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button block disabled={reason === "other" && !note.trim()} loading={busy} onClick={() => void send()}>
            Escalate the case
          </Button>
          <Button variant="ghost" block disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A mediator's ruling above their limit. A senior (who didn't propose it)
 * approves it or sends it back with a note; anyone else sees that it's
 * waiting.
 */
export function ProposedRulingPanel({
  caseId,
  staff,
  canReview,
  onDone,
}: {
  caseId: string;
  staff: DisputeStaffStateDTO;
  canReview: boolean;
  onDone: (message: string) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "back" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const p = staff.proposedRuling;
  if (!p) return null;

  const review = async (approve: boolean) => {
    setBusy(approve ? "approve" : "back");
    setError(null);
    const result = await adminApi.reviewRuling(caseId, { approve, note: note.trim() || undefined });
    setBusy(null);
    if (!result.ok) {
      setError(
        result.status === 403 ? "You proposed this ruling, so another senior mediator approves it." : result.error || "That didn't go through."
      );
      return;
    }
    onDone(
      approve
        ? "Ruling approved. Both sides are told now; the money moves in 24 hours unless either side appeals."
        : "Sent back to the mediator with your note."
    );
  };

  return (
    <div className="space-y-3 rounded-ui border border-ink/40 bg-surface px-4 py-3">
      <h3 className={heading}>
        <Stamp className="size-4 shrink-0" aria-hidden="true" />
        Ruling waiting for a senior&apos;s approval
      </h3>
      <p className="text-base font-semibold text-ink tabular-nums">{ruling(p.outcome, p.refundAmount, p.refundFee)}</p>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">&ldquo;{p.notes}&rdquo;</p>
      {p.courierWaiveReason && (
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
          Courier cost waived: {p.courierWaiveReason}
        </p>
      )}
      <p className="text-sm text-ink-medium tabular-nums">Proposed {when(p.at)}. The buyer and seller haven&apos;t been told yet.</p>
      {canReview ? (
        <>
          <Field label="A note for the mediator" hint="Needed to send it back.">
            <Textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 1000))} rows={3} />
          </Field>
          {error && (
            <p role="alert" className={errorBox}>
              {error}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <Button block disabled={busy !== null} loading={busy === "approve"} onClick={() => void review(true)}>
              Approve the ruling
            </Button>
            <Button
              variant="secondary"
              block
              disabled={busy !== null || !note.trim()}
              loading={busy === "back"}
              onClick={() => void review(false)}
            >
              Send it back
            </Button>
          </div>
        </>
      ) : (
        <p className="text-sm leading-relaxed text-ink-medium">A senior mediator approves it or sends it back with a note.</p>
      )}
    </div>
  );
}

/** The senior's note when they sent a proposed ruling back. */
export function SentBackNote({ staff }: { staff?: DisputeStaffStateDTO }) {
  if (!staff?.sentBackNote || staff.proposedRuling) return null;
  return (
    <div className="space-y-1 rounded-ui border border-state-warning-strong/30 bg-state-warning/15 px-4 py-3">
      <h3 className="font-primary text-base font-semibold tracking-[-0.02em] text-ink tabular-nums">
        A senior mediator sent your ruling back {when(staff.sentBackAt)}
      </h3>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">&ldquo;{staff.sentBackNote}&rdquo;</p>
      <p className="text-sm text-ink-medium">Rule again below.</p>
    </div>
  );
}

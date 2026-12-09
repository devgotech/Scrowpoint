"use client";

import React, { useState } from "react";
import { ArrowUpCircle, Flag, Loader2, Stamp } from "lucide-react";
import {
  adminApi,
  ESCALATION_REASON_LABELS,
  SENIOR_FLAG_LABELS,
  type DisputeStaffStateDTO,
  type EscalationReason,
  type SeniorFlag,
} from "@/lib/api";

const naira = (amount: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(amount);

const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";

const primary =
  "h-10 px-5 rounded-full bg-ink text-white text-xs font-mono uppercase tracking-wider font-bold flex items-center justify-center gap-2 disabled:opacity-60";
const secondary =
  "h-10 px-5 rounded-full border border-ink-faint text-ink text-xs font-mono uppercase tracking-wider font-bold disabled:opacity-60";
const textarea =
  "w-full border border-ink-faint bg-paper p-3 font-secondary text-xs text-ink rounded-card focus:outline-none focus:border-ink";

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
    <div className="border border-accent-orange/40 bg-accent-orange/10 p-4 rounded-card space-y-2">
      <div className="flex items-center gap-2">
        <Flag className="h-4 w-4 text-ink" aria-hidden="true" />
        <h2 className="font-primary text-sm font-bold text-ink">This case needs a senior mediator</h2>
      </div>
      <ul className="flex flex-wrap gap-1.5">
        {flags.map((flag) => (
          <li
            key={flag}
            className="font-mono text-caption uppercase tracking-wider bg-surface border border-ink-faint px-2 py-0.5 rounded-ui"
          >
            {SENIOR_FLAG_LABELS[flag] ?? flag}
          </li>
        ))}
      </ul>
      {staff?.escalatedAt && (
        <p className="font-secondary text-xs text-ink/80">
          Escalated {when(staff.escalatedAt)}
          {staff.escalationReason ? ` (${ESCALATION_REASON_LABELS[staff.escalationReason].toLowerCase()})` : ""}
          {staff.escalationNote ? `: “${staff.escalationNote}”` : "."}
        </p>
      )}
      <p className="font-secondary text-xs text-ink/70">
        {canActAsSenior
          ? "Only a senior mediator or an admin can rule on it or decide its appeal."
          : "A senior mediator or an admin rules on it and decides any appeal. You can still read the case."}
      </p>
    </div>
  );
}

/** A mediator hands the case (or its appeal) to a senior mediator. */
export function EscalatePanel({ caseId, onDone }: { caseId: string; onDone: () => void }) {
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

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${secondary} w-full flex items-center justify-center gap-2`}>
        <ArrowUpCircle className="h-4 w-4" aria-hidden="true" />
        Escalate to a senior mediator
      </button>
    );
  }
  return (
    <div className="border border-ink-faint bg-surface p-5 rounded-card space-y-3">
      <h3 className="font-primary text-sm font-bold text-ink">Escalate to a senior mediator</h3>
      <p className="font-secondary text-xs text-ink/70">
        The case goes back to the queue for a senior mediator, and you stop working on it. Do this when it&apos;s more
        than you should decide alone.
      </p>
      <fieldset className="space-y-1.5">
        <legend className="font-primary text-xs font-bold text-ink">Why</legend>
        {(Object.keys(ESCALATION_REASON_LABELS) as EscalationReason[]).map((value) => (
          <label key={value} className="flex items-center gap-2 text-xs text-ink">
            <input type="radio" name={`escalate-${caseId}`} checked={reason === value} onChange={() => setReason(value)} />
            {ESCALATION_REASON_LABELS[value]}
          </label>
        ))}
      </fieldset>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value.slice(0, 1000))}
        rows={3}
        placeholder={reason === "other" ? "Say why (required)." : "Anything the senior should know (optional)."}
        className={textarea}
      />
      {error && (
        <p role="alert" className="font-secondary text-xs text-state-error-strong">
          {error}
        </p>
      )}
      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          disabled={busy || (reason === "other" && !note.trim())}
          onClick={() => void send()}
          className={primary}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Escalate
        </button>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className={secondary}>
          Cancel
        </button>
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
    <div className="border border-ink bg-surface p-5 rounded-card space-y-3">
      <div className="flex items-center gap-2">
        <Stamp className="h-4 w-4 text-ink" aria-hidden="true" />
        <h2 className="font-primary text-sm font-bold text-ink">Ruling waiting for a senior&apos;s approval</h2>
      </div>
      <p className="font-secondary text-sm font-bold text-ink">{ruling(p.outcome, p.refundAmount, p.refundFee)}</p>
      <p className="font-secondary text-xs text-ink/80">&ldquo;{p.notes}&rdquo;</p>
      <p className="font-mono text-meta text-ink/60">Proposed {when(p.at)}. The buyer and seller haven&apos;t been told yet.</p>
      {canReview ? (
        <>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 1000))}
            rows={3}
            placeholder="A note for the mediator (required to send it back)."
            className={textarea}
          />
          {error && (
            <p role="alert" className="font-secondary text-xs text-state-error-strong">
              {error}
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <button type="button" disabled={busy !== null} onClick={() => void review(true)} className={primary}>
              {busy === "approve" && <Loader2 className="h-4 w-4 animate-spin" />}
              Approve the ruling
            </button>
            <button
              type="button"
              disabled={busy !== null || !note.trim()}
              onClick={() => void review(false)}
              className={secondary}
            >
              Send it back
            </button>
          </div>
        </>
      ) : (
        <p className="font-secondary text-xs text-ink/70">A senior mediator approves it or sends it back with a note.</p>
      )}
    </div>
  );
}

/** The senior's note when they sent a proposed ruling back. */
export function SentBackNote({ staff }: { staff?: DisputeStaffStateDTO }) {
  if (!staff?.sentBackNote || staff.proposedRuling) return null;
  return (
    <div className="border border-state-warning/50 bg-state-warning/10 p-4 rounded-card space-y-1">
      <p className="font-primary text-xs font-bold text-ink">A senior mediator sent your ruling back {when(staff.sentBackAt)}</p>
      <p className="font-secondary text-xs text-ink/80">&ldquo;{staff.sentBackNote}&rdquo;</p>
      <p className="font-secondary text-xs text-ink/70">Rule again below.</p>
    </div>
  );
}

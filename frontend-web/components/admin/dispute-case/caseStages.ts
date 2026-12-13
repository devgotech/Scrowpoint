import type { AdminDisputeCaseDTO } from "@/lib/api";
import { formatWhen, span } from "./caseFormat";

/**
 * Where a case is, worked out from the case data alone: the six steps of the
 * stage strip and the one deadline that matters most right now. Nothing here
 * invents a deadline: a step with no deadline in the data gets no countdown.
 */

export type StageState = "done" | "current" | "todo" | "skipped";

export interface CaseStage {
  key: string;
  label: string;
  state: StageState;
  /** A few words under the label: why a step was skipped, or what it waits for. */
  note?: string;
  /** What the case is doing while this step is current ("waiting for the seller's reply"); the heading reads "Now: ...". */
  doing?: string;
  /** The word under the label while this step is current, when "Now" would say more than is true. */
  stateWord?: string;
}

const SELLER_ANSWERS = ["ACCEPTED_FAULT", "ACCEPTED_NOT_RECEIVED", "DENIED_FAULT", "PARTIAL_REFUND_OFFERED"];

/** Whether a mediator's ruling stands on the case (not an agreement, a missed deadline or an accepted return). */
export function hasRuling(c: AdminDisputeCaseDTO): boolean {
  const decided = Boolean(c.mediationOutcome) || c.status === "resolved" || c.status === "appealed";
  return (
    decided &&
    c.mediationOutcome !== "partial_refund" &&
    Boolean(c.verdictIssuedBy || c.rulingSettlesAt || c.rulingSettledAt || c.appeal)
  );
}

export function caseStages(c: AdminDisputeCaseDTO, sellerResponseNotes?: string): CaseStage[] {
  const happened = (action: string) => c.timeline.some((t) => t.action === action);
  const collecting = c.status === "open" || c.status === "evidence_collection";
  const ended = c.status === "resolved" || c.status === "appealed";
  const ruling = hasRuling(c);
  const appealPending = c.appeal?.status === "pending";
  const appealDecided = Boolean(c.appeal) && !appealPending;
  // A final refund ruling waiting for the item to come back.
  const returning = Boolean(c.rulingReturn && c.status === "admin_mediation" && c.mediationOutcome);
  const moved =
    !returning &&
    (Boolean(c.rulingSettledAt) ||
      appealDecided ||
      (c.status === "resolved" && !c.rulingSettleError && (!ruling || !c.rulingSettlesAt)));

  const evidence: CaseStage = collecting
    ? { key: "evidence", label: "Evidence in", state: "current", doing: "waiting for the buyer's evidence", stateWord: "Waiting for the buyer" }
    : happened("EVIDENCE_MISSED")
      ? { key: "evidence", label: "Evidence in", state: "skipped", note: "None sent" }
      : { key: "evidence", label: "Evidence in", state: "done" };

  let seller: CaseStage;
  if (collecting) seller = { key: "seller", label: "Seller replied", state: "todo" };
  else if (c.status === "seller_review") seller = {
      key: "seller",
      label: "Seller replied",
      state: "current",
      doing: c.offer?.status === "pending" ? "waiting for the seller's answer to the offer" : "waiting for the seller's reply",
      stateWord: "Waiting for the seller",
    };
  else if (!happened("SELLER_NO_RESPONSE") && (sellerResponseNotes || SELLER_ANSWERS.some(happened)))
    seller = { key: "seller", label: "Seller replied", state: "done" };
  else seller = { key: "seller", label: "Seller replied", state: "skipped", note: "No reply" };

  let rule: CaseStage;
  if (ruling) rule = { key: "ruling", label: "Ruling", state: "done" };
  else if (c.status === "admin_mediation")
    rule = {
      key: "ruling",
      label: "Ruling",
      state: "current",
      doing: c.staff?.proposedRuling ? "waiting for a senior to approve the ruling" : "waiting for a ruling",
      stateWord: c.staff?.proposedRuling ? "Waiting" : "Waiting for a ruling",
      note: c.staff?.proposedRuling
        ? "Waiting for approval"
        : c.rulingReturn && c.returnStage === "rejected"
          ? c.returnNotArrived
            ? "Return not arrived: rule again"
            : "Return disputed: rule again"
          : undefined,
    };
  else if (ended) rule = { key: "ruling", label: "Ruling", state: "skipped", note: "Not needed" };
  else rule = { key: "ruling", label: "Ruling", state: "todo" };

  let appeal: CaseStage;
  if (!ruling) appeal = { key: "appeal", label: "Appeal window", state: ended ? "skipped" : "todo", note: ended ? "Not needed" : undefined };
  else if (appealPending) appeal = { key: "appeal", label: "Appeal window", state: "current", note: "Appeal filed", doing: "an appeal is waiting to be decided", stateWord: "Waiting for a decision" };
  else if (returning) appeal = { key: "appeal", label: "Appeal window", state: "done", note: "Final" };
  else if (moved || c.rulingSettleError)
    appeal = { key: "appeal", label: "Appeal window", state: "done", note: appealDecided ? "Appeal decided" : undefined };
  else appeal = { key: "appeal", label: "Appeal window", state: "current", doing: "appeal window open", stateWord: "Open" };

  const money: CaseStage = returning
    ? {
        key: "money",
        label: "Money moves",
        state: "current",
        note: c.returnStage === "shipped" ? "Item on its way back" : "Waiting for the return",
      }
    : moved
    ? { key: "money", label: "Money moves", state: "done" }
    : c.rulingSettleError
      ? { key: "money", label: "Money moves", state: "current", note: "Failed, retrying" }
      : { key: "money", label: "Money moves", state: "todo" };

  return [{ key: "opened", label: "Opened", state: "done" }, evidence, seller, rule, appeal, money];
}

export interface Countdown {
  text: string;
  /** neutral: no hurry. soon: under 4 hours. late: past the deadline, or failed. */
  tone: "neutral" | "soon" | "late";
  /** The exact time, for a tooltip. */
  detail?: string;
}

const SOON = 4 * 3_600_000;

function until(at: string | undefined, now: number, ahead: string, past: string): Countdown | null {
  const ms = at ? Date.parse(at) : NaN;
  if (Number.isNaN(ms)) return null;
  const left = ms - now;
  if (left <= 0) return { text: `${past} past its deadline`, tone: "late", detail: `Was due ${formatWhen(at)}` };
  return { text: `${ahead} in ${span(left)}`, tone: left < SOON ? "soon" : "neutral", detail: `Due ${formatWhen(at)}` };
}

/**
 * The most urgent deadline of the step the case is on, following the same
 * order as the queue (DisputeService.stageOf on the server).
 */
export function caseCountdown(c: AdminDisputeCaseDTO, now: number): Countdown | null {
  if (c.staff?.proposedRuling && !c.mediationOutcome) {
    return { text: "Waiting for a senior's approval", tone: "neutral" };
  }
  const offerOpen = c.offer?.status === "pending" ? c.offer : null;
  switch (c.status) {
    case "open":
    case "evidence_collection":
      return until(c.evidenceDeadline, now, "Buyer's evidence due", "Buyer's evidence is");
    case "seller_review":
      if (offerOpen) return until(offerOpen.expiresAt, now, "Offer answer due", "The offer is");
      return until(c.sellerResponseDeadline, now, "Seller to reply", "Seller's reply is");
    case "admin_mediation":
      if (offerOpen) return until(offerOpen.expiresAt, now, "Offer answer due", "The offer is");
      if (c.returnStage === "awaiting_return" && c.returnAddressDueAt && !c.hasReturnAddress && !c.returnDeadline)
        return until(c.returnAddressDueAt, now, "Return address due", "The return address is");
      if (c.returnStage === "awaiting_return") return until(c.returnDeadline, now, "Return due", "The return is");
      if (c.returnStage === "shipped")
        return (
          until(c.returnCheckDueAt, now, "Seller's check due", "The seller's check is") ?? {
            text: "Seller checking the return",
            tone: "neutral",
          }
        );
      // rulingDueAt is the moment the server flags the case overdue (7 days
      // after it opened). Older API answers lack it; fall back to the flag.
      return (
        until(c.rulingDueAt, now, "Ruling due", "Ruling is") ??
        (c.flags?.includes("overdue")
          ? { text: "Ruling is past its deadline", tone: "late" }
          : { text: "Needs a ruling", tone: "neutral" })
      );
    case "appealed":
      return (
        until(c.appeal?.decideBy, now, "Appeal decision due", "Appeal decision is") ?? {
          text: "Appeal to decide",
          tone: "neutral",
        }
      );
    case "resolved": {
      if (c.rulingSettleError) return { text: "Payment failed, retrying", tone: "late" };
      if (c.rulingSettlesAt && !c.rulingSettledAt) {
        const ms = Date.parse(c.rulingSettlesAt);
        if (!Number.isNaN(ms) && ms <= now) return { text: "Money is moving", tone: "neutral" };
        return until(c.rulingSettlesAt, now, "Money moves", "The payment is");
      }
      return null;
    }
  }
  return null;
}

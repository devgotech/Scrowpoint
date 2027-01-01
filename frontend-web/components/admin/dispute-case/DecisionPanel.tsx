"use client";

import { useEffect, useRef, useState } from "react";
import { adminApi, type AdminDisputeCaseDTO, type ProofPhotoDTO, type StaffMemberDTO } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { AppealPanel } from "@/components/admin/AppealPanel";
import { CaseAssignmentPanel } from "@/components/admin/CaseAssignmentPanel";
import { EscalatePanel, ProposedRulingPanel, SeniorFlagsBanner, SentBackNote } from "@/components/admin/SeniorPanels";
import { SuggestOfferPanel } from "@/components/admin/SuggestOfferPanel";
import { VerdictActionGroup, type VerdictOptions, type VerdictType } from "@/components/admin/VerdictActionGroup";
import { AskForMorePanel } from "./AskForMorePanel";
import { formatNaira, STATUS_LABELS } from "./caseFormat";
import { Notice } from "./Notice";

export interface DecisionPanelProps {
  caseId: string;
  /** Missing only when the order behind the dispute can't be found. */
  dispute?: AdminDisputeCaseDTO;
  /** Admin or senior mediator. */
  canActAsSenior: boolean;
  userId?: string;
  ruled: boolean;
  /** The item price is above the viewer's ruling limit. */
  overLimit: boolean;
  limit: number;
  /** Why the viewer can't rule; null when they can. */
  disabledReason: string | null;
  /** Admins and mediators: may take a case nobody holds. */
  canTake?: boolean;
  /** Heading of the ruling part: "Your ruling" only when the viewer made it. */
  rulingTitle?: string;
  /** The seller can still reply: a warning shown before the ruling can be recorded. */
  earlyRulingWarning?: string;
  /** Why the viewer can't decide the appeal; null when they can. */
  appealBlockedReason: string | null;
  appealPhotos?: ProofPhotoDTO[];
  /** Staff who can take a case, for "Reassign"; seniors and admins only. */
  staffList?: StaffMemberDTO[];
  /** What the last action did, and what went wrong with it. */
  message: string | null;
  error: string | null;
  onExecuteVerdict: (type: VerdictType, options: VerdictOptions) => Promise<void> | void;
  /** A full refund first needs the item back (it arrived, and it isn't back with the seller already). */
  returnNeeded?: boolean;
  onProposalReviewed: (message: string) => void;
  onReload: () => void | Promise<void>;
}

/** Which of the panel's parts the viewer can see and use; the phone bar reads the same answers. */
export function decisionState(p: DecisionPanelProps) {
  const c = p.dispute;
  const flags = c?.flags ?? [];
  const proposal = c?.staff?.proposedRuling;
  const offerPending = c?.offer?.status === "pending";
  const canSuggest = Boolean(c && !p.ruled && c.status === "admin_mediation" && !c.returnStage);
  const showOffer = Boolean(c && !p.ruled && (c.offer || canSuggest));
  // "Ask for more" needs a case with a mediator that isn't ruled on; the list of what was asked stays after.
  const canAsk = Boolean(c && !p.ruled && c.status === "admin_mediation");
  const showAsk = canAsk || (c?.evidenceRequests?.length ?? 0) > 0;
  const showEscalate = Boolean(
    c &&
      !p.canActAsSenior &&
      !c.staff?.escalatedAt &&
      flags.length === 0 &&
      (p.ruled ? c.appeal?.status === "pending" && !c.appealNeedsSenior : true)
  );
  const showAssign = p.canActAsSenior && (!p.ruled || c?.appeal?.status === "pending");
  const canReview = Boolean(proposal && p.canActAsSenior && proposal.by !== p.userId);
  const canDecideAppeal = c?.appeal?.status === "pending" && !p.appealBlockedReason;
  const canRule = !p.disabledReason;
  const hasOther = (canSuggest && !offerPending) || canAsk || showEscalate || showAssign;

  /** The one thing the phone bar's button offers; null when there's nothing to do. */
  const action: "review" | "appeal" | "rule" | "other" | null = canReview
    ? "review"
    : canDecideAppeal
      ? "appeal"
      : canRule
        ? "rule"
        : hasOther
          ? "other"
          : null;

  return { flags, proposal, canSuggest, showOffer, canAsk, showAsk, showEscalate, showAssign, canReview, action };
}

export const ACTION_LABEL: Record<NonNullable<ReturnType<typeof decisionState>["action"]>, string> = {
  review: "Review the proposed ruling",
  appeal: "Decide the appeal",
  rule: "Make a ruling",
  other: "Case actions",
};

/** One line for the phone bar: where the case stands and how much is held. */
export function decisionSummary(p: DecisionPanelProps): string {
  const c = p.dispute;
  if (!c) return "The order couldn't be found";
  const held = `${formatNaira(c.itemPrice + c.deliveryFee)} held`;
  if (c.staff?.proposedRuling && !p.ruled) return `Ruling waiting for approval · ${held}`;
  return `${STATUS_LABELS[c.status] ?? c.status} · ${held}`;
}

/** "Take this case" for a case nobody holds. The server says no when someone got there first. */
function TakeCase({ caseId, onTaken }: { caseId: string; onTaken: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const take = async () => {
    setBusy(true);
    setError(null);
    const result = await adminApi.claimDispute(caseId);
    if (!result.ok) setError(result.error || "Could not take this case.");
    await onTaken();
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink">Nobody has this case yet.</p>
      <Button block loading={busy} onClick={() => void take()}>
        Take this case
      </Button>
      {error && (
        <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The decision panel: what blocks or changes the decision first, then the
 * money held, the ruling, and the quieter actions. On a computer it stays in
 * view beside the case; on a phone it opens as a sheet from the bottom bar.
 */
export function DecisionPanel(props: DecisionPanelProps) {
  const { caseId, dispute: c, canActAsSenior, overLimit, limit, disabledReason, message, error } = props;
  const state = decisionState(props);
  const noticeRef = useRef<HTMLDivElement>(null);

  // Bring the result of an action into view: the panel may be scrolled, or have just moved.
  useEffect(() => {
    if (!message && !error) return;
    const node = noticeRef.current;
    if (!node) return;
    node.scrollIntoView({ block: "nearest" });
    node.focus({ preventScroll: true });
  }, [message, error]);

  const aboveLimit = overLimit && !canActAsSenior;
  const hasSecondary = state.showOffer || state.showAsk || state.showEscalate || state.showAssign;

  return (
    <div className="space-y-5">
      {(message || error) && (
        <div ref={noticeRef} tabIndex={-1} className="space-y-2 outline-none">
          {message && <Notice tone="ok">{message}</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      )}

      {c && props.canTake && !c.assignedAdminId && c.status !== "resolved" && (
        <TakeCase caseId={caseId} onTaken={props.onReload} />
      )}

      {/* Anything that blocks or changes the decision comes first. */}
      {c && <SeniorFlagsBanner flags={state.flags} staff={c.staff} canActAsSenior={canActAsSenior} />}
      {c?.staff?.proposedRuling && (
        <ProposedRulingPanel caseId={caseId} staff={c.staff} canReview={state.canReview} onDone={props.onProposalReviewed} />
      )}
      {!canActAsSenior && <SentBackNote staff={c?.staff} />}
      {c?.appeal && (
        <AppealPanel
          appeal={c.appeal}
          itemPrice={c.itemPrice}
          deliveryFee={c.deliveryFee}
          fees={c.fees}
          courierCost={c.courierCost?.amount}
          caseId={caseId}
          blockedReason={props.appealBlockedReason}
          photos={props.appealPhotos}
          onDone={() => void props.onReload()}
        />
      )}
      {aboveLimit && !disabledReason && (
        <p className="rounded-ui border border-state-warning-strong/30 bg-state-warning/15 px-4 py-3 text-sm leading-relaxed text-ink tabular-nums">
          This case is above your ruling limit ({formatNaira(limit)}), so your ruling goes to a senior mediator to approve
          before the buyer and seller are told.
        </p>
      )}

      {c?.courierCost && (
        <p className="text-sm leading-relaxed text-ink tabular-nums">
          {c.courierCost.waived
            ? `Courier cost waived: ${c.courierCost.waiveReason ?? ""}`
            : `Courier cost ${formatNaira(c.courierCost.amount)} is charged to the seller on a full refund.`}
        </p>
      )}

      {c && (
        <section aria-labelledby="case-money-title">
          <h3 id="case-money-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
            Money held
          </h3>
          <dl className="mt-2 space-y-1.5 text-sm tabular-nums">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-medium">Item price</dt>
              <dd className="text-ink">{formatNaira(c.itemPrice)}</dd>
            </div>
            {c.deliveryFee > 0 && (
              <div className="flex justify-between gap-4">
                <dt className="text-ink-medium">Delivery</dt>
                <dd className="text-ink">{formatNaira(c.deliveryFee)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-4">
              <dt className="text-ink-medium">Buyer&apos;s escrow and payment fees</dt>
              <dd className="text-ink">{formatNaira(c.fees)}</dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-ink-faint pt-2 text-base font-semibold text-ink">
              <dt>Buyer paid</dt>
              <dd>{formatNaira(c.totalAmount)}</dd>
            </div>
          </dl>
        </section>
      )}

      <div className="border-t border-ink-faint pt-5">
        <VerdictActionGroup
          intro={
            aboveLimit
              ? "After a senior mediator approves it, the money moves in 24 hours unless either side appeals."
              : undefined
          }
          itemPrice={c?.itemPrice ?? 0}
          deliveryFee={c?.deliveryFee ?? 0}
          fees={c?.fees ?? 0}
          courierCost={c?.courierCost?.amount}
          caseId={caseId}
          disabledReason={disabledReason}
          title={props.rulingTitle}
          earlyWarning={props.earlyRulingWarning}
          returnNeeded={props.returnNeeded}
          onExecuteVerdict={props.onExecuteVerdict}
        />
      </div>

      {hasSecondary && (
        <section aria-labelledby="case-other-title" className="space-y-3 border-t border-ink-faint pt-5">
          <h3 id="case-other-title" className="font-primary text-base font-semibold tracking-[-0.02em] text-ink">
            Other actions
          </h3>
          {c && state.showOffer && (
            <SuggestOfferPanel
              caseId={caseId}
              itemPrice={c.itemPrice}
              offer={c.offer}
              canSuggest={state.canSuggest}
              onDone={props.onReload}
            />
          )}
          {c && state.showAsk && (
            <AskForMorePanel
              caseId={caseId}
              requests={c.evidenceRequests ?? []}
              canAsk={state.canAsk}
              onDone={props.onReload}
            />
          )}
          {state.showEscalate && <EscalatePanel caseId={caseId} onDone={() => void props.onReload()} />}
          {state.showAssign && (
            <CaseAssignmentPanel
              caseId={caseId}
              staff={props.staffList}
              label={c && !c.assignedAdminId ? "Assign" : "Reassign"}
              onAssigned={() => void props.onReload()}
            />
          )}
        </section>
      )}
    </div>
  );
}

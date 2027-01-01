"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ReadonlyChatTranscript, type TranscriptMessage } from "@/components/admin/ReadonlyChatTranscript";
import type { VerdictOptions, VerdictType } from "@/components/admin/VerdictActionGroup";
import { CaseHeader } from "@/components/admin/dispute-case/CaseHeader";
import { CaseHistory } from "@/components/admin/dispute-case/CaseHistory";
import { CaseReturnAddress } from "@/components/admin/dispute-case/CaseReturnAddress";
import { CaseSkeleton } from "@/components/admin/dispute-case/CaseSkeleton";
import {
  ACTION_LABEL,
  DecisionPanel,
  decisionState,
  decisionSummary,
  type DecisionPanelProps,
} from "@/components/admin/dispute-case/DecisionPanel";
import { EvidenceGallery } from "@/components/admin/dispute-case/EvidenceGallery";
import { ListingVsFound } from "@/components/admin/dispute-case/ListingVsFound";
import { MobileDecisionBar } from "@/components/admin/dispute-case/MobileDecisionBar";
import { SidesSay } from "@/components/admin/dispute-case/SidesSay";
import { StageStrip } from "@/components/admin/dispute-case/StageStrip";
import {
  ago,
  caseCard,
  formatNaira,
  formatWhen,
  OUTCOME_LABELS,
  STATUS_LABELS,
  useMediaQuery,
  useNow,
} from "@/components/admin/dispute-case/caseFormat";
import { caseCountdown, caseStages } from "@/components/admin/dispute-case/caseStages";
import { ISSUE_LABELS } from "@/components/escrow/dispute/parts";
import { LoadError } from "@/components/ui/states";
import {
  adminApi,
  type AdminDisputeCaseDTO,
  type AdminDisputeEvidenceResponseDTO,
  type StaffMemberDTO,
} from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";
import { cn } from "@/lib/utils";

/**
 * The mediator's view of one dispute. The story is on the left: what each
 * side says, the evidence, the listing against what was found, the chat and
 * the case history. The decision is on the right and stays in view: what
 * blocks it, the money held, the ruling and the quieter actions. On phones
 * the decision opens from a bar at the bottom. Everything comes from
 * GET /api/admin/disputes/{id}/evidence.
 */

function transcriptFrom(c: AdminDisputeCaseDTO): TranscriptMessage[] {
  return c.chat.map((m) => {
    if (m.isMilestone) {
      return {
        id: m.id,
        sender: "system",
        senderName: "Scrowpoint",
        text: [m.milestoneTitle, m.milestoneDescription].filter(Boolean).join(": ") || m.text,
        timestamp: formatWhen(m.createdAt),
      };
    }
    const side = m.sender === "buyer" || m.sender === "seller" ? m.sender : "system";
    const who =
      side === "buyer" ? `${c.buyerName} (buyer)` : side === "seller" ? `${c.sellerName} (seller)` : "Scrowpoint staff";
    return {
      id: m.id,
      sender: side,
      senderName: who,
      text: m.text,
      timestamp: formatWhen(m.createdAt),
      hasMaskedContent: m.sanitized,
      attachment: m.attachmentUrl ? { url: m.attachmentUrl, caption: m.attachmentCaption } : undefined,
    };
  });
}

interface CaseState {
  caseId: string;
  data: AdminDisputeEvidenceResponseDTO | null;
  error: string | null;
}

async function fetchCase(caseId: string): Promise<CaseState> {
  const result = await adminApi.getDisputeEvidence(caseId);
  if (result.ok && result.data) return { caseId, data: result.data, error: null };
  return {
    caseId,
    data: null,
    error:
      result.status === 403
        ? "This case isn't assigned to you. Mediators can only open their own cases."
        : result.status === 404
        ? "There's no dispute with this ID."
        : result.error || "Could not load this dispute.",
  };
}

const RULING_ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  mediator: "Mediator",
  senior_mediator: "Senior mediator",
  support: "Support",
};

export interface ArbitrationRoomPageProps {
  caseId?: string;
}

/** Route: /admin/disputes/[case_id] — one dispute. */
export default function ArbitrationRoomPage({ caseId: providedCaseId }: ArbitrationRoomPageProps = {}) {
  const routeParams = useParams<{ case_id?: string }>();
  const caseId = providedCaseId ?? routeParams.case_id ?? "";
  const { isAdmin, isMediator, isSeniorMediator, user } = useAuth();
  const canActAsSenior = isAdmin || isSeniorMediator;
  const [verdictMessage, setVerdictMessage] = useState<string | null>(null);
  const [verdictError, setVerdictError] = useState<string | null>(null);
  const [state, setState] = useState<CaseState>({ caseId: "", data: null, error: null });
  const [staffList, setStaffList] = useState<StaffMemberDTO[] | undefined>(undefined);
  const now = useNow();
  // From 1024px the decision panel sits beside the case; below that it opens from the bottom bar.
  const wide = useMediaQuery("(min-width: 1024px)");

  const load = useCallback(async () => {
    setState(await fetchCase(caseId));
  }, [caseId]);

  useEffect(() => {
    let active = true;
    fetchCase(caseId).then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, [caseId]);

  // Seniors and admins can reassign, so they get the staff list; it also names who has the case.
  useEffect(() => {
    if (!canActAsSenior) return;
    let active = true;
    adminApi.listAssignableStaff().then((result) => {
      if (active && result.ok && result.data) setStaffList(result.data.staff.filter((member) => member.isActive));
    });
    return () => {
      active = false;
    };
  }, [canActAsSenior]);

  const isLoading = state.caseId !== caseId;
  const loadError = state.caseId === caseId ? state.error : null;
  const dispute = state.caseId === caseId ? state.data : null;
  const c = dispute?.case;

  const handleExecuteVerdict = async (type: VerdictType, options: VerdictOptions) => {
    const outcomeMap = {
      refund_buyer: "refund_buyer" as const,
      release_seller: "release_to_seller" as const,
      split: "split" as const,
    };

    setVerdictError(null);
    const proposing = Boolean(c && overLimit && !canActAsSenior);
    const result = await adminApi.resolveDispute(caseId, {
      outcome: outcomeMap[type],
      notes: options.notes,
      refundFee: type === "refund_buyer" && options.refundFee,
      ...(type === "split" ? { refundAmount: options.refundAmount } : {}),
      ...(type === "refund_buyer" && options.noReturn ? { noReturn: true, noReturnReason: options.noReturnReason } : {}),
      ...(type === "refund_buyer" && options.waiveCourierCost
        ? { waiveCourierCost: true, courierWaiveReason: options.courierWaiveReason }
        : {}),
    });
    if (!result.ok) {
      setVerdictMessage(null);
      setVerdictError(
        result.status === 403
          ? flags.length > 0
            ? "This case needs a senior mediator, so only a senior mediator or an admin can rule on it."
            : "You can only rule on cases assigned to you, and never on a trade you are part of."
          : result.error || "The ruling could not be recorded."
      );
      return;
    }

    if (proposing) {
      setVerdictMessage(
        "Ruling sent to a senior mediator for approval. The buyer and seller are told once it's approved."
      );
      await load();
      return;
    }
    const after = " in 24 hours, unless the buyer or seller appeals first.";
    if (type === "refund_buyer") {
      const what = options.refundFee ? "everything they paid" : "the item price";
      setVerdictMessage(
        returnNeeded && !options.noReturn
          ? `Ruling recorded: the buyer is refunded ${what} once the item is back. It's final in 24 hours unless either side appeals; then the buyer has 72 hours to send it back.`
          : `Ruling recorded: the buyer is refunded ${what}` + after
      );
    } else if (type === "release_seller") {
      setVerdictMessage("Ruling recorded: the money is paid to the seller's bank account" + after);
    } else {
      setVerdictMessage(
        `Ruling recorded: ₦${(options.refundAmount ?? 0).toLocaleString("en-NG")} goes back to the buyer, who keeps the device, and the rest to the seller` +
          after
      );
    }
    await load();
  };

  const ruled = Boolean(c?.mediationOutcome) || c?.status === "resolved";
  // A full refund needs the item back first, unless it never arrived or it's
  // already back with the seller (the server decides the same way).
  const returnNeeded =
    dispute?.issueType !== "not_received" && !["shipped", "accepted", "rejected"].includes(c?.returnStage ?? "");
  const returning = Boolean(c?.rulingReturn && c.status === "admin_mediation" && c.mediationOutcome);
  const flags = c?.flags ?? [];
  const limit = c?.viewerRulingLimit ?? 0;
  const overLimit = Boolean(c && limit > 0 && c.itemPrice > limit);
  const proposal = c?.staff?.proposedRuling;
  // The server decides: not the person who made or approved the ruling, unless they're an admin and no one else could.
  const ownRuling = c?.canDecideAppeal === false;
  const appealBlockedReason = ownRuling
    ? "Someone who didn't make the ruling has to decide this appeal."
    : !canActAsSenior && (c?.appealNeedsSenior || flags.length > 0)
      ? "This appeal is for a senior mediator or an admin."
      : null;
  const disabledReason = !c
    ? "The order behind this dispute couldn't be found, so it can't be ruled on here."
    : !ruled && !canActAsSenior && flags.length > 0
    ? "This case needs a senior mediator, so a senior mediator or an admin rules on it."
    : !ruled && !canActAsSenior && proposal
    ? "Your ruling is waiting for a senior mediator's approval."
    : ruled
    ? `This case has been ruled on${c.mediationOutcome ? `: ${OUTCOME_LABELS[c.mediationOutcome]}` : ""}.${
        c.rulingSettleError
          ? ` Moving the money failed (${c.rulingSettleError}); it's retried automatically.`
          : returning
            ? c.returnStage === "shipped"
              ? ` The item is on its way back; the refund follows once the seller checks it${c.returnCheckDueAt ? ` (or ${formatWhen(c.returnCheckDueAt)} passes)` : ""}.`
              : c.returnAddressDueAt && !c.hasReturnAddress && !c.returnDeadline
                ? ` The ruling is final. The seller has until ${formatWhen(c.returnAddressDueAt)} to give the return address; the buyer's 72 hours start once it's in. The money stays held.`
                : ` The ruling is final. The buyer has${c.returnDeadline ? ` until ${formatWhen(c.returnDeadline)}` : " 72 hours"} to send the item back; the money stays held.`
          : c.returnAddressMissedAt
            ? ` The seller didn't give a return address in time, so the buyer is refunded and keeps the gadget.${c.rulingSettledAt ? ` Carried out ${formatWhen(c.rulingSettledAt)}.` : ""}`
          : c.returnMissedAt
            ? ` The buyer didn't send the item back in time, so the money went to the seller.`
          : c.rulingNoReturnReason
            ? ` No return needed: ${c.rulingNoReturnReason}.${c.rulingSettledAt ? ` Carried out ${formatWhen(c.rulingSettledAt)}.` : ""}`
          : c.rulingSettledAt
            ? ` Carried out ${formatWhen(c.rulingSettledAt)}.`
            : c.appeal?.status === "pending"
              ? " Appealed: the money is held until the appeal is decided."
              : c.rulingSettlesAt
                ? c.mediationOutcome === "refund_buyer" && returnNeeded
                  ? ` Final ${formatWhen(c.rulingSettlesAt)} unless either side appeals; then the buyer has 72 hours to send the item back.`
                  : ` The money moves ${formatWhen(c.rulingSettlesAt)} unless either side appeals.`
                : ""
      }`
    : null;

  // Older disputes kept the buyer's words only in mediatorNotes, which the
  // ruling replaces.
  const complaint = dispute?.buyerNotes || (!ruled ? dispute?.mediatorNotes : "");
  const issueLabel = dispute ? (ISSUE_LABELS[dispute.issueType] ?? dispute.issueType) : "";

  const assignee = !c
    ? undefined
    : !c.assignedAdminId
      ? "nobody yet"
      : c.assignedAdminId === user?.id
        ? "you"
        : (staffList?.find((member) => member.id === c.assignedAdminId)?.name ?? "another mediator");

  const countdown = c ? caseCountdown(c, now) : null;

  // "Your ruling" only when the viewer made or approved it; otherwise say whose it is.
  const rulerId = c?.verdictIssuedBy;
  const approverId = c?.staff?.rulingApprovedBy;
  const rulingRole = c?.staff?.rulingByRole;
  const rulerName = rulerId ? staffList?.find((member) => member.id === rulerId)?.name : undefined;
  const rulerRole = rulingRole ? RULING_ROLE_LABELS[rulingRole] : undefined;
  const rulingTitle = !ruled
    ? undefined
    : (rulerId && rulerId === user?.id) || (approverId && approverId === user?.id)
      ? "Your ruling"
      : rulerName
        ? `The ruling, by ${rulerName}${rulerRole ? ` (${rulerRole})` : ""}`
        : rulerRole
          ? `The ruling, by a ${rulerRole.toLowerCase()}`
          : "The ruling";

  // The server takes a ruling at any time, so while the seller still has time to reply this is a warning and a confirm.
  const sellerDeadline = c?.sellerResponseDeadline ? Date.parse(c.sellerResponseDeadline) : NaN;
  const sellerStillCanReply = Boolean(
    c && !ruled && c.status === "seller_review" && !Number.isNaN(sellerDeadline) && sellerDeadline > now
  );
  const earlyRulingWarning = sellerStillCanReply
    ? `The seller has until ${formatWhen(c?.sellerResponseDeadline)} to reply. A ruling now means their side isn't heard.`
    : undefined;

  const panelProps: DecisionPanelProps = {
    caseId,
    dispute: c,
    canActAsSenior,
    canTake: isAdmin || isMediator,
    userId: user?.id,
    ruled,
    overLimit,
    limit,
    disabledReason,
    rulingTitle,
    earlyRulingWarning,
    appealBlockedReason,
    appealPhotos: dispute?.deviceCheck?.appealPhotos,
    staffList,
    message: verdictMessage,
    error: verdictError,
    onExecuteVerdict: handleExecuteVerdict,
    returnNeeded,
    onProposalReviewed: (message) => {
      setVerdictMessage(message);
      void load();
    },
    onReload: load,
  };
  const action = decisionState(panelProps).action;
  const panel = dispute ? (
    <section aria-labelledby="case-decision-title" className={cn(caseCard, "p-4 sm:p-5")}>
      <h2 id="case-decision-title" className="mb-4 font-primary text-base font-semibold tracking-[-0.02em] text-ink">
        Decision
      </h2>
      <DecisionPanel {...panelProps} />
    </section>
  ) : null;
  // Phones with something to do: the panel lives in the sheet, opened from the bar.
  const inSheet = !wide && action !== null;

  return (
    <div className="space-y-6">
      <CaseHeader
        title={isLoading ? "Loading dispute" : c && dispute ? `${c.gadget} · ${issueLabel}` : dispute ? `Dispute · ${issueLabel}` : "Dispute"}
        orderRef={dispute ? dispute.orderId.slice(0, 8).toUpperCase() : undefined}
        buyerName={c?.buyerName}
        sellerName={c?.sellerName}
        opened={c ? ago(c.openedAt, now) : undefined}
        openedExact={c ? formatWhen(c.openedAt) : undefined}
        assignee={assignee}
        held={c ? formatNaira(c.itemPrice + c.deliveryFee) : undefined}
        statusLabel={c ? (STATUS_LABELS[c.status] ?? c.status) : undefined}
        ruled={ruled}
        countdown={countdown}
      />

      {isLoading && <CaseSkeleton />}

      {loadError && (
        <div className={caseCard}>
          <LoadError title="We couldn't open this dispute" description={loadError} onRetry={load} />
        </div>
      )}

      {dispute && (
        <>
          {c && <StageStrip stages={caseStages(c, dispute.sellerResponseNotes)} countdown={countdown} />}

          {/* Phones with nothing to do: the panel is read-only, so it sits on the page. */}
          {!wide && !inSheet && panel}

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22.5rem]">
            <div className="min-w-0 space-y-6">
              <SidesSay
                dispute={c}
                issueLabel={issueLabel}
                complaint={complaint || undefined}
                sellerResponseNotes={dispute.sellerResponseNotes}
                rulingReason={ruled ? dispute.mediatorNotes : undefined}
                now={now}
              />
              <CaseReturnAddress caseId={caseId} dispute={c} onChanged={() => void load()} />
              <EvidenceGallery evidence={dispute.evidence ?? []} dispute={c} issueType={dispute.issueType} now={now} />
              <ListingVsFound
                orderId={dispute.orderId}
                listingId={c?.listingId}
                snapshot={c?.listingSnapshot}
                videos={c?.listingVideos}
                check={dispute.deviceCheck}
                issueLabel={issueLabel}
                buyerEvidenceCount={(dispute.evidence ?? []).filter((item) => item.party === "buyer").length}
              />
              <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
                <ReadonlyChatTranscript messages={c ? transcriptFrom(c) : []} />
                <CaseHistory timeline={c?.timeline ?? []} />
              </div>
            </div>

            {/* Stays in view under the 64px top bar while the story scrolls. */}
            {wide && (
              <aside className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain rounded-xl">
                {panel}
              </aside>
            )}
          </div>

          {inSheet && action && (
            <MobileDecisionBar summary={decisionSummary(panelProps)} actionLabel={ACTION_LABEL[action]}>
              <DecisionPanel {...panelProps} />
            </MobileDecisionBar>
          )}
        </>
      )}
    </div>
  );
}

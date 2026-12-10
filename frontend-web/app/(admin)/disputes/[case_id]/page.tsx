"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, Clock, Loader2, ShieldAlert } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MinimalistAuthFooter } from "@/components/footers";
import {
  ReadonlyChatTranscript,
  type TranscriptMessage,
} from "@/components/admin/ReadonlyChatTranscript";
import { EvidenceViewer, type EvidenceAsset } from "@/components/admin/EvidenceViewer";
import { SellerDeclaration } from "@/components/admin/SellerDeclaration";
import { DeviceCheckSummary } from "@/components/admin/DeviceCheckSummary";
import { VerdictActionGroup, type VerdictType } from "@/components/admin/VerdictActionGroup";
import { CaseAssignmentPanel } from "@/components/admin/CaseAssignmentPanel";
import { SuggestOfferPanel } from "@/components/admin/SuggestOfferPanel";
import { AppealPanel } from "@/components/admin/AppealPanel";
import { EscalatePanel, ProposedRulingPanel, SeniorFlagsBanner, SentBackNote } from "@/components/admin/SeniorPanels";
import {
  adminApi,
  type AdminDisputeCaseDTO,
  type AdminDisputeEvidenceResponseDTO,
} from "@/lib/api";
import { useAuth } from "@/components/providers/AuthContext";

/**
 * The mediator's view of one dispute: the trade (gadget, money held, buyer
 * and seller), the buyer's complaint, the trade chat, the evidence, the
 * device check and the ruling. Everything comes from
 * GET /api/admin/disputes/{id}/evidence.
 */

const ISSUE_LABELS: Record<string, string> = {
  not_as_described: "Not as described",
  dead_on_arrival: "Dead on arrival",
  hardware_defect: "Hardware defect",
  transit_damage: "Damaged in delivery",
  counterfeit: "Counterfeit or locked",
  not_received: "Not received",
};

const STATUS_LABELS: Record<AdminDisputeCaseDTO["status"], string> = {
  open: "Open",
  evidence_collection: "Collecting evidence",
  seller_review: "Waiting for the seller",
  admin_mediation: "Ready for a ruling",
  resolved: "Ruled",
  appealed: "Appealed",
};

const OUTCOME_LABELS: Record<NonNullable<AdminDisputeCaseDTO["mediationOutcome"]>, string> = {
  refund_buyer: "refund the buyer",
  release_to_seller: "release to the seller",
  split: "partial refund (the buyer kept the gadget)",
  partial_refund: "both sides agreed a partial refund and the buyer kept the gadget",
};

/** Plain wording for the case history; anything else shows the server's text. */
const TIMELINE_LABELS: Record<string, string> = {
  DISPUTE_OPENED: "The buyer opened the dispute. The payment is on hold.",
  EVIDENCE_FINALIZED: "The buyer finished adding evidence.",
  EVIDENCE_WINDOW_ENDED: "The 24 hours for evidence ended; the buyer's evidence went to the seller.",
  EVIDENCE_MISSED: "The buyer added no evidence in 24 hours; the dispute was closed for the seller.",
  ACCEPTED_FAULT: "The seller accepted the claim; the buyer sends the gadget back.",
  ACCEPTED_NOT_RECEIVED: "The seller agreed it never arrived; the buyer is refunded in full.",
  RETURN_MISSED: "The buyer didn't send the gadget back in 72 hours; the dispute was closed for the seller.",
  RELEASE_FAILED: "Paying the seller failed; the dispute stays open and it's tried again.",
  DENIED_FAULT: "The seller disputed the claim; it goes to a mediator.",
  SELLER_NO_RESPONSE: "The seller didn't respond within 24 hours; it goes to a mediator.",
  RETURN_SHIPPED: "The buyer sent the gadget back.",
  RETURN_ACCEPTED: "The seller confirmed the returned gadget; the buyer is refunded.",
  RETURN_REJECTED: "The seller rejected the returned gadget; it goes to a mediator.",
  CASE_ASSIGNED: "Case assigned to a mediator.",
  CASE_UNASSIGNED: "Case unassigned.",
  CASE_ESCALATED: "Escalated to a senior mediator.",
  RULING_PROPOSED: "A ruling was proposed, waiting for a senior mediator's approval.",
  RULING_SENT_BACK: "A senior mediator sent the proposed ruling back.",
  RULING_APPROVED: "A senior mediator approved the ruling.",
  VERDICT_ISSUED: "Ruling recorded. The money moves in 24 hours unless either side appeals.",
  RULING_SETTLED: "The ruling was carried out: the money moved.",
  SETTLEMENT_FAILED: "Moving the ruling's money failed; it's retried automatically.",
  VERDICT_ROLLED_BACK: "The ruling's payment failed, so it was undone. The case can be ruled on again.",
  APPEAL_FILED: "An appeal was filed.",
  APPEAL_UPHELD: "The appeal was turned down; the ruling stands.",
  APPEAL_OVERTURNED: "The appeal was accepted; the ruling was overturned.",
  REFUND_FAILED: "A refund failed and needs attention.",
  PARTIAL_REFUND_OFFERED: "The seller offered part of the price back if the buyer keeps the gadget.",
  PARTIAL_REFUND_SUGGESTED: "The mediator suggested part of the price back; both sides were asked to accept.",
  PARTIAL_REFUND_ACCEPTED_BY_ONE: "One side accepted the suggestion; waiting for the other.",
  PARTIAL_REFUND_ACCEPTED: "Both sides accepted; the buyer keeps the gadget and the agreed amount is refunded.",
  PARTIAL_REFUND_DECLINED: "The offer was declined, so a mediator decides.",
  PARTIAL_REFUND_EXPIRED: "Nobody settled the offer in 48 hours, so a mediator decides.",
};

const formatNaira = (val: number) =>
  new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  }).format(val);

const formatWhen = (iso?: string) => {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Date(ms).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
};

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
    const text = m.attachmentUrl
      ? `${m.text}${m.text ? "\n" : ""}[Photo${m.attachmentCaption ? `: ${m.attachmentCaption}` : ""}]`
      : m.text;
    return {
      id: m.id,
      sender: side,
      senderName: who,
      text,
      timestamp: formatWhen(m.createdAt),
      hasMaskedContent: m.sanitized,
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

export interface ArbitrationRoomPageProps {
  caseId?: string;
  onBackToDashboard?: () => void;
}

export default function ArbitrationRoomPage({
  caseId: providedCaseId,
  onBackToDashboard,
}: ArbitrationRoomPageProps = {}) {
  const routeParams = useParams<{ case_id?: string }>();
  const caseId = providedCaseId ?? routeParams.case_id ?? "";
  const { isAdmin, isSeniorMediator, user } = useAuth();
  const canActAsSenior = isAdmin || isSeniorMediator;
  const [verdictMessage, setVerdictMessage] = useState<string | null>(null);
  const [verdictError, setVerdictError] = useState<string | null>(null);
  const [state, setState] = useState<CaseState>({ caseId: "", data: null, error: null });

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

  const isLoading = state.caseId !== caseId;
  const loadError = state.caseId === caseId ? state.error : null;
  const dispute = state.caseId === caseId ? state.data : null;
  const c = dispute?.case;

  const evidenceAssets: EvidenceAsset[] = (dispute?.evidence ?? []).map((item, index) => {
    const source = item.party === "buyer" || item.party === "seller" ? item.party : "staff";
    return {
      id: item.id,
      title: `${source === "staff" ? "Staff" : source === "buyer" ? "Buyer" : "Seller"} ${item.evidenceType} ${index + 1}`,
      source,
      type: item.evidenceType === "video" ? "video" : "photo",
      // Videos play from the smaller 720p copy once it's made; the original
      // stays one click away.
      url: item.unavailable ? "" : item.playbackUrl || item.downloadUrl || "",
      poster: item.posterUrl,
      originalUrl: item.playbackUrl ? item.downloadUrl : undefined,
      notes: item.description || "No description.",
      unavailableReason: item.unavailable || !item.downloadUrl
        ? item.unavailableReason || "This file couldn't be opened."
        : undefined,
    };
  });

  const handleExecuteVerdict = async (
    type: VerdictType,
    options: { refundFee: boolean; notes: string; refundAmount?: number }
  ) => {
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
      setVerdictMessage(
        options.refundFee
          ? "Ruling recorded: the buyer is refunded everything they paid" + after
          : "Ruling recorded: the buyer is refunded the item price" + after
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
  const flags = c?.flags ?? [];
  const limit = c?.viewerRulingLimit ?? 0;
  const overLimit = Boolean(c && limit > 0 && c.itemPrice > limit);
  const proposal = c?.staff?.proposedRuling;
  const ownRuling =
    !isAdmin && !!user && (c?.verdictIssuedBy === user.id || c?.staff?.rulingApprovedBy === user.id);
  const appealBlockedReason = ownRuling
    ? "You made or approved this ruling, so someone else decides the appeal."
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
          : c.rulingSettledAt
            ? ` Carried out ${formatWhen(c.rulingSettledAt)}.`
            : c.appeal?.status === "pending"
              ? " Appealed: the money is held until the appeal is decided."
              : c.rulingSettlesAt
                ? ` The money moves ${formatWhen(c.rulingSettlesAt)} unless either side appeals.`
                : ""
      }`
    : null;

  // Older disputes kept the buyer's words only in mediatorNotes, which the
  // ruling replaces.
  const complaint = dispute?.buyerNotes || (!ruled ? dispute?.mediatorNotes : "");

  const deadlines = c
    ? [
        { label: "Evidence due", at: c.evidenceDeadline },
        { label: "Seller to respond by", at: c.sellerResponseDeadline },
        { label: "Return due", at: c.returnDeadline },
      ].filter((d) => d.at)
    : [];

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-ink-faint">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-2">
                <Link
                  href="/admin/dashboard"
                  onClick={onBackToDashboard}
                  className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Dispute queue</span>
                </Link>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="font-bold text-ink truncate">Case {caseId.slice(0, 8)}</span>
              </div>
              <h1 className="font-primary text-3xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                {isLoading ? "Loading dispute" : c ? `Dispute: ${c.gadget}` : "Dispute"}
                <span className="text-accent-orange">.</span>
              </h1>
              {c && dispute && (
                <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                  Order{" "}
                  <span className="font-mono font-bold text-ink">{dispute.orderId.slice(0, 8)}</span> •
                  Buyer: {c.buyerName} • Seller: {c.sellerName} • Held:{" "}
                  <span className="font-mono font-bold text-ink">
                    {formatNaira(c.itemPrice + c.deliveryFee)}
                  </span>{" "}
                  • Opened {formatWhen(c.openedAt)}
                </p>
              )}
            </div>

            {c && (
              <span
                className={
                  ruled
                    ? "inline-flex items-center gap-1.5 rounded-full bg-trust/15 border border-trust/30 text-trust-strong px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider"
                    : "inline-flex items-center gap-1.5 rounded-full bg-state-error/15 border border-state-error/30 text-state-error-strong px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider"
                }
              >
                {ruled ? <CheckCircle2 className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                <span>{STATUS_LABELS[c.status] ?? c.status}</span>
              </span>
            )}
          </div>

          {isLoading && (
            <div className="flex items-center gap-2 text-xs font-mono text-ink/60">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the case…
            </div>
          )}

          {loadError && (
            <div role="alert" className="p-4 border border-state-error/40 bg-state-error/10 text-state-error-strong font-mono text-xs font-bold flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-state-error-strong" />
              <span>{loadError}</span>
            </div>
          )}

          {verdictMessage && (
            <div className="p-4 border border-trust-strong/40 bg-trust/10 text-trust-strong font-mono text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-trust-strong" />
              <span>{verdictMessage}</span>
            </div>
          )}
          {verdictError && (
            <div role="alert" className="p-4 border border-state-error/40 bg-state-error/10 text-state-error-strong font-mono text-xs font-bold flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-state-error-strong" />
              <span>{verdictError}</span>
            </div>
          )}

          {dispute && (
            <>
              {c && <SeniorFlagsBanner flags={flags} staff={c.staff} canActAsSenior={canActAsSenior} />}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 border border-ink-faint bg-surface p-5 rounded-card space-y-2">
                  <h2 className="font-primary text-sm font-bold text-ink">
                    The buyer&apos;s complaint: {ISSUE_LABELS[dispute.issueType] ?? dispute.issueType}
                  </h2>
                  {complaint && (
                    <p className="font-secondary text-xs text-ink/80 leading-relaxed whitespace-pre-wrap">
                      {complaint}
                    </p>
                  )}
                  {dispute.sellerResponseNotes && (
                    <div className="pt-2 border-t border-ink-faint">
                      <h3 className="font-primary text-xs font-bold text-ink">The seller&apos;s response</h3>
                      <p className="font-secondary text-xs text-ink/80 leading-relaxed whitespace-pre-wrap">
                        {dispute.sellerResponseNotes}
                      </p>
                    </div>
                  )}
                  {ruled && dispute.mediatorNotes && (
                    <div className="pt-2 border-t border-ink-faint">
                      <h3 className="font-primary text-xs font-bold text-ink">Reason for the ruling</h3>
                      <p className="font-secondary text-xs text-ink/80 leading-relaxed whitespace-pre-wrap">
                        {dispute.mediatorNotes}
                      </p>
                    </div>
                  )}
                </div>

                {c && (
                  <div className="border border-ink-faint bg-surface p-5 rounded-card space-y-2 text-xs">
                    <h2 className="font-primary text-sm font-bold text-ink">Money</h2>
                    <dl className="space-y-1 font-mono">
                      <div className="flex justify-between"><dt className="text-ink/65">Item price</dt><dd>{formatNaira(c.itemPrice)}</dd></div>
                      {c.deliveryFee > 0 && (
                        <div className="flex justify-between"><dt className="text-ink/65">Delivery fee</dt><dd>{formatNaira(c.deliveryFee)}</dd></div>
                      )}
                      <div className="flex justify-between"><dt className="text-ink/65">Fees paid</dt><dd>{formatNaira(c.fees)}</dd></div>
                      <div className="flex justify-between font-bold border-t border-ink-faint pt-1"><dt>Buyer paid</dt><dd>{formatNaira(c.totalAmount)}</dd></div>
                    </dl>
                    {deadlines.length > 0 && !ruled && (
                      <ul className="pt-2 border-t border-ink-faint space-y-1">
                        {deadlines.map((d) => (
                          <li key={d.label} className="flex items-center gap-1.5 text-ink/75">
                            <Clock className="h-3.5 w-3.5" />
                            {d.label}: {formatWhen(d.at)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                <div className="lg:col-span-6 space-y-6">
                  <ReadonlyChatTranscript messages={c ? transcriptFrom(c) : []} />
                  {c && c.timeline.length > 0 && (
                    <div className="border border-ink-faint bg-surface p-5 rounded-card space-y-2">
                      <h2 className="font-primary text-sm font-bold text-ink">Case history</h2>
                      <ol className="space-y-1.5 text-xs">
                        {c.timeline.map((t, i) => (
                          <li key={`${t.timestamp}-${i}`} className="flex gap-3">
                            <span className="font-mono text-ink/55 shrink-0 w-28">{formatWhen(t.timestamp)}</span>
                            <span className="text-ink/80">{TIMELINE_LABELS[t.action] ?? t.description}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {canActAsSenior && (!ruled || c?.appeal?.status === "pending") && (
                    <CaseAssignmentPanel caseId={caseId} onAssigned={load} />
                  )}
                </div>

                <div className="lg:col-span-6 space-y-6">
                  <SellerDeclaration listingId={c?.listingId} snapshot={c?.listingSnapshot} />
                  <EvidenceViewer evidence={evidenceAssets} />
                  {dispute.deviceCheck && <DeviceCheckSummary check={dispute.deviceCheck} />}
                </div>
              </div>

              {c && !ruled && (
                <SuggestOfferPanel
                  caseId={caseId}
                  itemPrice={c.itemPrice}
                  offer={c.offer}
                  canSuggest={c.status === "admin_mediation" && !c.returnStage}
                  onDone={load}
                />
              )}

              {c?.appeal && (
                <AppealPanel
                  appeal={c.appeal}
                  itemPrice={c.itemPrice}
                  deliveryFee={c.deliveryFee}
                  fees={c.fees}
                  caseId={caseId}
                  blockedReason={appealBlockedReason}
                  photos={dispute.deviceCheck?.appealPhotos}
                  onDone={load}
                />
              )}

              {c?.staff?.proposedRuling && (
                <ProposedRulingPanel
                  caseId={caseId}
                  staff={c.staff}
                  canReview={canActAsSenior && c.staff.proposedRuling.by !== user?.id}
                  onDone={(message) => {
                    setVerdictMessage(message);
                    void load();
                  }}
                />
              )}
              {!canActAsSenior && <SentBackNote staff={c?.staff} />}

              <VerdictActionGroup
                intro={
                  overLimit && !canActAsSenior
                    ? `This case is above your ruling limit (₦${limit.toLocaleString("en-NG")}), so your ruling goes to a senior mediator to approve before the buyer and seller are told. After approval the money moves in 24 hours unless either side appeals.`
                    : undefined
                }
                itemPrice={c?.itemPrice ?? 0}
                deliveryFee={c?.deliveryFee ?? 0}
                fees={c?.fees ?? 0}
                caseId={caseId}
                disabledReason={disabledReason}
                onExecuteVerdict={handleExecuteVerdict}
              />

              {c &&
                !canActAsSenior &&
                !c.staff?.escalatedAt &&
                flags.length === 0 &&
                (ruled ? c.appeal?.status === "pending" && !c.appealNeedsSenior : true) && (
                <EscalatePanel caseId={caseId} onDone={() => void load()} />
              )}
            </>
          )}
        </div>
      </main>

      <MinimalistAuthFooter />
    </div>
  );
}

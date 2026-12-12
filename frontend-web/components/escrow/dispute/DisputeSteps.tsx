"use client";

import React from "react";
import {
  CheckCircle2,
  PackageCheck,
  ShieldAlert,
} from "lucide-react";
import {
  ReturnCostPanel,
} from "@/components/escrow/ReturnCostPanel";
import {
  OfferAnswer,
} from "@/components/escrow/OfferPanels";
import {
  type DeviceCheckDTO,
} from "@/lib/api";
import {
  Ending,
  Note,
  ProofPhotos,
  naira,
  offerEndedText,
  when,
} from "@/components/escrow/dispute/parts";
import {
  RulingPanel,
} from "@/components/escrow/dispute/RulingPanel";
import {
  OfferAgain,
  RespondForm,
} from "@/components/escrow/dispute/RespondForm";
import {
  CheckReturnForm,
  ReturnShipForm,
} from "@/components/escrow/dispute/ReturnForms";
import { SellerReturnAddress } from "@/components/escrow/dispute/ReturnAddress";
import { BuyerEvidenceForm } from "@/components/escrow/dispute/BuyerEvidenceForm";
import { EvidenceRequestForm } from "@/components/escrow/dispute/EvidenceRequestForm";

/**
 * The dispute's current step for this viewer: the form they need to fill
 * in, or what they're waiting for. Shown inside the order's Next step card.
 */
export function DisputeSteps({
  check,
  orderId,
  onDone,
}: {
  check: DeviceCheckDTO;
  orderId: string;
  onDone: () => void;
}) {
  const dispute = check.dispute;
  if (!dispute) return null;
  const role = check.viewerRole;
  const stage = dispute.returnStage;
  const returnCheck = dispute.returnCheck;
  const afterStep = onDone;
  // A final refund ruling asked for the item back: show the ruling, then the return steps.
  const ruledReturn = Boolean(dispute.rulingReturn && dispute.status === "admin_mediation" && dispute.mediationOutcome);
  return (
    <div className="space-y-4">

          {/* A mediator asked this viewer for more: the request and an upload box, whatever else is going on. */}
          {dispute.evidenceRequest && !(dispute.rulingSettlesAt && dispute.mediationOutcome) && (
            <EvidenceRequestForm
              orderId={orderId}
              disputeId={dispute.id}
              request={dispute.evidenceRequest}
              evidence={(check.evidence ?? []).filter((item) => item.party === role)}
              left={dispute.evidenceLeft}
              onDone={afterStep}
            />
          )}

          {ruledReturn && (
            <RulingPanel
              dispute={dispute}
              role={role}
              orderId={orderId}
              appealPhotos={check.appealPhotos ?? []}
              onDone={afterStep}
            />
          )}

          {dispute.rulingSettlesAt && dispute.mediationOutcome && !ruledReturn ? (
            <RulingPanel
              dispute={dispute}
              role={role}
              orderId={orderId}
              appealPhotos={check.appealPhotos ?? []}
              onDone={afterStep}
            />
          ) : dispute.status === "open" || dispute.status === "evidence_collection" ? (
            role === "buyer" ? (
              <BuyerEvidenceForm
                orderId={orderId}
                disputeId={dispute.id}
                issueType={dispute.issueType}
                deadline={dispute.evidenceDeadline}
                evidence={(check.evidence ?? []).filter((item) => item.party === "buyer")}
                left={dispute.evidenceLeft}
                onDone={afterStep}
              />
            ) : (
              <Note>
                <p className="text-sm text-ink/80 leading-relaxed">
                  The buyer is adding evidence
                  {dispute.evidenceDeadline ? ` until ${when(dispute.evidenceDeadline)}` : ""}. You&apos;ll be asked to
                  respond next.
                </p>
              </Note>
            )
          ) : dispute.offer?.status === "pending" && !dispute.mediationOutcome ? (
            (role === "buyer" && !dispute.offer.buyerAcceptedAt) ||
            (role === "seller" && dispute.offer.from === "mediator" && !dispute.offer.sellerAcceptedAt) ? (
              <OfferAnswer disputeId={dispute.id} offer={dispute.offer} role={role} onDone={afterStep} />
            ) : (
              <Note>
                <p className="text-sm text-ink/80 leading-relaxed">
                  {dispute.offer.from === "mediator" ? (
                    <>
                      You accepted the mediator&apos;s suggestion of{" "}
                      <span className="font-bold text-ink">{naira(dispute.offer.amount)}</span> back to the buyer.
                      Waiting for {role === "buyer" ? "the seller" : "the buyer"} to answer by{" "}
                      {when(dispute.offer.expiresAt)}; if they don&apos;t, the mediator decides.
                    </>
                  ) : (
                    <>
                      You offered <span className="font-bold text-ink">{naira(dispute.offer.amount)}</span> back if
                      the buyer keeps it. Waiting for them to answer by {when(dispute.offer.expiresAt)}; if they
                      don&apos;t, a mediator decides.
                    </>
                  )}
                </p>
              </Note>
            )
          ) : dispute.status === "seller_review" ? (
            role === "seller" ? (
              <RespondForm
                orderId={orderId}
                disputeId={dispute.id}
                notReceived={dispute.issueType === "not_received"}
                offerItemPrice={dispute.offerAllowed && dispute.itemPrice ? dispute.itemPrice : undefined}
                onDone={afterStep}
              />
            ) : // The Next step card above already says who we're waiting on, their options and the deadline.
            null
          ) : stage === "awaiting_return" ? (
            role === "buyer" ? (
              <ReturnShipForm
                orderId={orderId}
                disputeId={dispute.id}
                listingImeiLast4={check.listingImeiLast4}
                deadline={dispute.returnDeadline}
                ruled={ruledReturn}
                addressDueAt={dispute.returnAddressDueAt}
                hasAddress={dispute.hasReturnAddress}
                onDone={afterStep}
              />
            ) : role === "seller" ? (
              <div className="space-y-3">
                <SellerReturnAddress
                  disputeId={dispute.id}
                  dueAt={dispute.returnAddressDueAt}
                  hasAddress={Boolean(dispute.hasReturnAddress)}
                  onDone={afterStep}
                />
                {(dispute.hasReturnAddress || !dispute.returnAddressDueAt) && (
                  <Note>
                    <p className="text-sm text-ink/80 leading-relaxed">
                      {ruledReturn ? "The buyer is sending the device back" : "Return accepted. Waiting for the buyer to send the device back"}
                      {dispute.returnDeadline ? ` by ${when(dispute.returnDeadline)}` : ""}.
                      {ruledReturn ? " If they don't send it in time, you're paid." : ""}
                    </p>
                  </Note>
                )}
              </div>
            ) : (
              <Note>
                <p className="text-sm text-ink/80 leading-relaxed">
                  {dispute.returnAddressDueAt && !dispute.hasReturnAddress
                    ? `Waiting for the seller's return address, due by ${when(dispute.returnAddressDueAt)}.`
                    : `Waiting for the buyer to send the device back${dispute.returnDeadline ? ` by ${when(dispute.returnDeadline)}` : ""}.`}
                </p>
              </Note>
            )
          ) : stage === "shipped" ? (
            <>
              <Note>
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <PackageCheck className="h-4 w-4" />
                  <span>Sent back with {dispute.returnCarrier || "a courier"}</span>
                </div>
                {dispute.returnTrackingNumber && (
                  <p className="text-sm text-ink/75">
                    Tracking{" "}
                    <span className="font-mono font-bold text-ink break-all">{dispute.returnTrackingNumber}</span>
                  </p>
                )}
                <ProofPhotos photos={check.returnPhotos} label="Return photo" />
              </Note>
              {role === "seller" ? (
                <CheckReturnForm
                  orderId={orderId}
                  disputeId={dispute.id}
                  listingImeiLast4={check.listingImeiLast4}
                  checkBy={ruledReturn ? dispute.returnCheckDueAt : undefined}
                  onDone={afterStep}
                />
              ) : (
                <p className="text-sm text-ink/75 leading-relaxed">
                  The seller checks the device when it arrives. If it&apos;s the same one, in the same
                  condition, you&apos;re refunded.
                  {ruledReturn && dispute.returnCheckDueAt
                    ? ` If they haven't recorded a check by ${when(dispute.returnCheckDueAt)}, you're refunded anyway.`
                    : ""}
                </p>
              )}
            </>
          ) : stage === "accepted" ? (
            <Note tone="good">
              <div className="flex items-center gap-2 text-sm font-semibold text-trust-strong">
                <CheckCircle2 className="h-4 w-4" />
                <span>Return checked: same device, same condition</span>
              </div>
              <p className="text-sm text-ink/80">
                {role === "buyer" ? "You've been refunded." : "The buyer has been refunded."}
              </p>
            </Note>
          ) : stage === "rejected" && returnCheck?.notArrived ? (
            <Note tone="warn">
              <div className="flex items-center gap-2 text-sm font-semibold text-state-warning-strong">
                <ShieldAlert className="h-4 w-4" />
                <span>The seller says the return hasn&apos;t arrived</span>
              </div>
              {returnCheck.notes && (
                <p className="text-sm text-ink/80 leading-relaxed">&ldquo;{returnCheck.notes}&rdquo;</p>
              )}
            </Note>
          ) : stage === "rejected" && returnCheck ? (
            <Note tone="warn">
              <div className="flex items-center gap-2 text-sm font-semibold text-state-warning-strong">
                <ShieldAlert className="h-4 w-4" />
                <span>The seller reported a problem with the return</span>
              </div>
              <p className="text-sm text-ink/80 leading-relaxed">
                Returned device ends <Ending last4={returnCheck.imeiFoundLast4} />
                {returnCheck.imeiMatches ? " (matches the listing)" : " (doesn't match the listing)"}
                {returnCheck.conditionOk ? "" : "; not in the condition it was sent"}.
              </p>
              {returnCheck.notes && (
                <p className="text-sm text-ink/80 leading-relaxed">&ldquo;{returnCheck.notes}&rdquo;</p>
              )}
              <ProofPhotos photos={check.returnCheckPhotos} label="Seller's photo of the return" />
            </Note>
          ) : dispute.mediationOutcome === "partial_refund" && dispute.offer ? (
            <Note tone="good">
              <div className="flex items-center gap-2 text-sm font-semibold text-trust-strong">
                <CheckCircle2 className="h-4 w-4" />
                <span>Settled by agreement: the buyer kept the device</span>
              </div>
              <p className="text-sm text-ink/80">
                {role === "buyer"
                  ? `${naira(dispute.offer.amount)} is on its way back to you.`
                  : `The buyer got ${naira(dispute.offer.amount)} back. The rest of the price is paid out to you.`}
              </p>
            </Note>
          ) : dispute.status === "resolved" ? (
            <Note>
              <p className="text-sm text-ink/80">This dispute has been decided.</p>
            </Note>
          ) : dispute.offer && (dispute.offer.status === "declined" || dispute.offer.status === "expired") ? (
            <>
              <Note>
                <p className="text-sm text-ink/80 leading-relaxed">
                  {offerEndedText(dispute.offer, role)}, so a mediator decides with the evidence.
                </p>
              </Note>
              {role === "seller" && dispute.offerAllowed && dispute.itemPrice ? (
                <OfferAgain disputeId={dispute.id} itemPrice={dispute.itemPrice} onDone={afterStep} />
              ) : null}
            </>
          ) : dispute.sellerResponseMissedAt ? (
            <Note tone="warn">
              <p className="text-sm text-ink/80 leading-relaxed">
                {role === "seller"
                  ? "You didn't respond within 24 hours, so a mediator will decide with the evidence they have."
                  : "The seller didn't respond within 24 hours, so a mediator will decide with the evidence they have."}
              </p>
            </Note>
          ) : (
            <Note>
              <p className="text-sm text-ink/80 leading-relaxed">
                {role === "seller"
                  ? "You contested the claim, so a mediator decides."
                  : "The seller contested the claim, so a mediator decides."}
              </p>
            </Note>
          )}

          {(stage === "shipped" || stage === "accepted" || stage === "rejected") && (
            <ReturnCostPanel orderId={orderId} disputeId={dispute.id} role={role} />
          )}
    </div>
  );
}

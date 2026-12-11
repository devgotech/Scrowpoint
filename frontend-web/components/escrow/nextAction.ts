import type { EscrowState } from "@/components/EscrowTrackerStepper";
import type { DeliveryMethod, DeviceCheckDTO } from "@/lib/api";

/**
 * What the escrow room's Next step card says: one title, one line of why,
 * and the deadline if there is one. The actions under it are drawn by
 * BuyerNextStep and SellerNextStep, so words and buttons stay in step.
 */

export type NextTone = "action" | "wait" | "done" | "problem";

export interface NextAction {
  tone: NextTone;
  title: string;
  reason: string;
  /** "Pay by", "Check by", "Answer by"... with an ISO time. */
  deadline?: { label: string; at: string };
  /** Who the order is waiting on, when it isn't the viewer. */
  waitingOn?: string;
}

export interface NextActionContext {
  role: "buyer" | "seller";
  state: EscrowState;
  method: DeliveryMethod;
  sellerName: string;
  buyerName: string;
  /** Item price and the buyer's total, in naira. */
  itemPrice: number;
  total: number;
  /** What the seller is paid: item price plus any delivery fee paid with the order. */
  sellerAmount: number;
  paymentDeadline?: string | null;
  inspectionEnds?: string | null;
  cancelledByBuyer?: boolean;
  /** The seller cancelled the paid order before sending it, and why. */
  sellerCancel?: {
    reason?: string;
    note?: string;
    /** What the buyer gets back (everything, our fee included). */
    refund: number;
    /** Known right after the seller cancels in this visit. */
    strikes?: { active: number; limit: number; paused: boolean };
  };
  /** Both sides agreed to cancel the paid order before it was sent. */
  mutualCancel?: { refund: number };
  /** A payment that arrived after the order was cancelled, being refunded. */
  lateRefund?: number;
  payoutNote?: string;
  dispute?: DeviceCheckDTO["dispute"];
}

const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;

export function nextAction(ctx: NextActionContext): NextAction {
  const buyer = ctx.role === "buyer";
  const seller = buyer ? ctx.sellerName : "the buyer";
  switch (ctx.state) {
    case "pending_payment":
      return buyer
        ? {
            tone: "action",
            title: "Pay for your order",
            reason: `Pay ${naira(ctx.total)} with Paystack. We hold it until you've had the gadget for 48 hours, and the seller ships only once it's held.`,
            deadline: ctx.paymentDeadline ? { label: "Pay by", at: ctx.paymentDeadline } : undefined,
          }
        : {
            tone: "wait",
            title: "Waiting for the buyer to pay",
            reason: "Don't send anything yet. If they don't pay in time, the order is cancelled and your listing goes back on sale.",
            deadline: ctx.paymentDeadline ? { label: "Cancelled if unpaid by", at: ctx.paymentDeadline } : undefined,
            waitingOn: "the buyer",
          };

    case "funds_held":
      if (buyer) {
        return {
          tone: "wait",
          title: "Paid. Waiting for the seller to send it",
          reason:
            ctx.method === "park"
              ? "Your money is held. You'll see the arrival park and the driver's name and number here, and by email, once it's sent."
              : ctx.method === "local_handoff"
              ? "Your money is held. Agree where to meet in the chat, and only confirm you have it once it's in your hands."
              : "Your money is held. You'll see the courier and tracking number here, and by email, once it ships.",
          waitingOn: seller,
        };
      }
      return {
        tone: "action",
        title: ctx.method === "local_handoff" ? "Hand it over" : "Pack it and send it",
        reason:
          ctx.method === "local_handoff"
            ? `The buyer has paid and we're holding the money. Follow the steps below when you meet. You get ${naira(ctx.sellerAmount)} once they've checked it.`
            : `The buyer has paid and we're holding the money. Follow the steps below as you pack. You get ${naira(ctx.sellerAmount)} once they've checked it.`,
      };

    case "in_transit":
      return buyer
        ? {
            tone: "action",
            title:
              ctx.method === "park"
                ? "Tell us when you've collected it"
                : ctx.method === "local_handoff"
                ? "Tell us when you have it"
                : "Tell us when it arrives",
            reason: "That starts your 48 hours to check it. Your money stays held until you're happy with it.",
          }
        : {
            tone: "wait",
            title: "On its way to the buyer",
            reason: "You're paid once they've checked it, or when their 48 hours end with no problem reported.",
            waitingOn: "the buyer",
          };

    case "inspection_period":
      return buyer
        ? {
            tone: "action",
            title: "Check it, then release the payment",
            reason: `Go through each check below. If something's wrong, report it before the time runs out; if you do nothing, ${ctx.sellerName} is paid.`,
            deadline: ctx.inspectionEnds ? { label: "Check by", at: ctx.inspectionEnds } : undefined,
          }
        : {
            tone: "wait",
            title: "The buyer is checking it",
            reason: "If they don't report a problem in time, you're paid automatically.",
            deadline: ctx.inspectionEnds ? { label: "Paid to you on", at: ctx.inspectionEnds } : undefined,
            waitingOn: "the buyer",
          };

    case "disputed":
      return disputeAction(ctx);

    case "completed":
    case "released_manual":
      return buyer
        ? { tone: "done", title: "Done. The seller has been paid", reason: "The trade is finished, and your check is over. If you haven't yet, leave the seller a review below." }
        : { tone: "done", title: "Done. You've been paid", reason: ctx.payoutNote ?? "The trade is finished." };

    case "refunded":
      if (ctx.sellerCancel) return sellerCancelAction(ctx, ctx.sellerCancel);
      if (ctx.mutualCancel) {
        return buyer
          ? {
              tone: "done",
              title: "Cancelled by agreement",
              reason: `You and ${ctx.sellerName} agreed to cancel. You'll get ${naira(ctx.mutualCancel.refund)} back, including our fee. It goes back to the card or account you paid with; card refunds can take 5 to 10 working days to show.`,
            }
          : {
              tone: "done",
              title: "Cancelled by agreement",
              reason: "You and the buyer agreed to cancel. They're refunded in full, you get no strike, and your listing is back on sale.",
            };
      }
      return buyer
        ? { tone: "done", title: "Refunded", reason: "Your money went back to the card or account you paid with. Card refunds can take 5 to 10 working days to show." }
        : { tone: "done", title: "The buyer was refunded", reason: "This trade ended with a refund, so there's no payout for it." };

    case "cancelled": {
      const why = ctx.cancelledByBuyer
        ? buyer
          ? "You cancelled it before paying."
          : "The buyer cancelled it before paying."
        : buyer
        ? "We didn't receive a payment within 24 hours."
        : "The buyer didn't pay within 24 hours.";
      const money =
        buyer && (ctx.lateRefund ?? 0) > 0
          ? ` A payment of ${naira(ctx.lateRefund ?? 0)} reached us afterwards, so we're refunding all of it.`
          : buyer
          ? " Nothing was charged."
          : " Nothing was paid and there's nothing to send. Your listing is back on sale.";
      return { tone: "done", title: "This order was cancelled", reason: why + money };
    }
  }
  return { tone: "wait", title: "Loading", reason: "" };
}

/** The seller's reason in plain words for the buyer; mirrors the email. */
export function sellerCancelReasonText(reason?: string, note?: string): string {
  switch (reason) {
    case "sold_elsewhere":
      return "it was sold elsewhere";
    case "damaged_or_faulty":
      return "it's damaged or faulty";
    case "cant_ship":
      return "they can't send it";
  }
  return note?.trim() || "they can't complete the order";
}

/** A paid order the seller cancelled before sending it. */
function sellerCancelAction(ctx: NextActionContext, cancel: NonNullable<NextActionContext["sellerCancel"]>): NextAction {
  if (ctx.role === "buyer") {
    return {
      tone: "done",
      title: "The seller cancelled this order",
      reason: `${ctx.sellerName} cancelled it: ${sellerCancelReasonText(cancel.reason, cancel.note)}. You'll get ${naira(cancel.refund)} back, including our fee. It goes back to the card or account you paid with; card refunds can take 5 to 10 working days to show.`,
    };
  }
  const s = cancel.strikes;
  const strike = s
    ? s.paused
      ? ` This is strike ${s.active} of ${s.limit} in 90 days, so your listings are paused until our team reviews your account.`
      : ` This is strike ${s.active} of ${s.limit} in 90 days.`
    : " Cancelling counts as a strike. 3 strikes in 90 days pauses your listings.";
  return {
    tone: "done",
    title: "You cancelled this order",
    reason: `The buyer gets everything they paid back, ${naira(cancel.refund)} including our fee.${strike}`,
  };
}

/** The dispute's step, from the viewer's side. Mirrors DisputeSteps. */
function disputeAction(ctx: NextActionContext): NextAction {
  const buyer = ctx.role === "buyer";
  const d = ctx.dispute;
  const mediator = "Scrowpoint's mediator";
  if (!d) {
    return { tone: "problem", title: "Problem reported", reason: "The money stays held while the problem is sorted out." };
  }
  const stage = d.returnStage;
  // A final refund ruling asked for the item back; the return steps below apply.
  const ruledReturn = Boolean(d.rulingReturn && d.status === "admin_mediation" && d.mediationOutcome);
  if (d.returnMissedAt && d.mediationOutcome) {
    return {
      tone: "done",
      title: buyer ? "The item wasn't sent back in time" : "The buyer didn't send it back. You've been paid",
      reason: buyer
        ? "The ruling's refund needed the item back within 72 hours, so the money went to the seller."
        : "The ruling's refund needed the item back within 72 hours. It wasn't sent, so the money was released to you.",
    };
  }
  if (d.rulingSettlesAt && d.mediationOutcome && !ruledReturn) {
    const returnFirst =
      d.mediationOutcome === "refund_buyer" &&
      !d.rulingNoReturnReason &&
      d.issueType !== "not_received" &&
      !d.returnStage &&
      !d.rulingSettledAt;
    const settled = Boolean(d.rulingSettledAt);
    const appealPending = d.appeal?.status === "pending";
    return {
      tone: settled ? "done" : "problem",
      title: d.appeal && !appealPending ? "Decided on appeal" : "The mediator has decided",
      reason: settled
        ? "The decision has been carried out."
        : appealPending
        ? "An appeal is being reviewed. The money stays held until it's decided."
        : d.canAppeal && !d.appeal
        ? returnFirst
          ? "Read the decision below. You can appeal once before it's final. Then the buyer has 72 hours to send the item back, and the refund follows once it's back."
          : "Read the decision below. If you think it's wrong, you can appeal once before the money moves."
        : returnFirst
        ? "Once this is final, the buyer has 72 hours to send the item back."
        : "The money moves when the time below ends.",
      deadline:
        !settled && !appealPending
          ? { label: returnFirst ? "Final on" : "Money moves on", at: d.rulingSettlesAt }
          : undefined,
    };
  }
  if (d.evidenceRequest) {
    return {
      tone: "action",
      title: "The mediator asked for more",
      reason: `They asked for: "${d.evidenceRequest.request}". Add it below. If nothing comes in time, they decide with what they have.`,
      deadline: { label: "Add it by", at: d.evidenceRequest.dueAt },
    };
  }
  if (d.status === "open" || d.status === "evidence_collection") {
    const due = d.evidenceDeadline;
    if (!buyer) {
      return {
        tone: "wait",
        title: "The buyer reported a problem",
        reason: "They're adding their evidence. You'll be asked to respond next.",
        waitingOn: "the buyer",
        deadline: due ? { label: "Evidence due", at: due } : undefined,
      };
    }
    return d.issueType === "not_received"
      ? {
          tone: "action",
          title: "Submit your report",
          reason: "No photos needed. Press Submit to send it to the seller, who then has 24 hours to show it was delivered.",
          deadline: due ? { label: "Goes to the seller on", at: due } : undefined,
        }
      : {
          tone: "action",
          title: "Add your photos or video",
          reason: "Add photos or a video within 24 hours, then press Submit. If you add nothing, the dispute closes and the seller is paid.",
          deadline: due ? { label: "Add them by", at: due } : undefined,
        };
  }
  if (d.offer?.status === "pending" && !d.mediationOutcome) {
    const mustAnswer =
      (buyer && !d.offer.buyerAcceptedAt) || (!buyer && d.offer.from === "mediator" && !d.offer.sellerAcceptedAt);
    const what = d.offer.from === "mediator" ? "the mediator's suggestion" : "the seller's offer";
    return mustAnswer
      ? {
          tone: "action",
          title: d.offer.from === "mediator" ? "Answer the mediator's suggestion" : "Answer the seller's offer",
          reason: `Keep the gadget and get ${naira(d.offer.amount)} back, or say no and a mediator decides.`,
          deadline: { label: "Answer by", at: d.offer.expiresAt },
        }
      : {
          tone: "wait",
          title: "Waiting for an answer",
          reason: `${buyer ? "The seller" : "The buyer"} is deciding on ${what} of ${naira(d.offer.amount)}. If they don't answer, a mediator decides.`,
          deadline: { label: "Answer due by", at: d.offer.expiresAt },
          waitingOn: buyer ? "the seller" : "the buyer",
        };
  }
  if (d.status === "seller_review") {
    return buyer
      ? {
          tone: "wait",
          title: "Waiting for the seller to respond",
          reason: "They can accept a return, offer part of the price back, or ask a mediator to decide. Your money stays held.",
          deadline: d.sellerResponseDeadline ? { label: "They must respond by", at: d.sellerResponseDeadline } : undefined,
          waitingOn: "the seller",
        }
      : {
          tone: "action",
          title: d.issueType === "not_received" ? "The buyer says it hasn't arrived" : "Respond to the buyer's report",
          reason: "Accept a return, or explain why you disagree with photos. If you don't respond in time, a mediator decides.",
          deadline: d.sellerResponseDeadline ? { label: "Respond by", at: d.sellerResponseDeadline } : undefined,
        };
  }
  if (stage === "awaiting_return") {
    return buyer
      ? {
          tone: "action",
          title: "Send it back",
          reason: ruledReturn
            ? "The mediator ruled you get a full refund once it's back with the seller. Ask the seller for the address in the chat, send it with tracking and a photo of it packed. If you don't send it in time, the seller is paid."
            : "The seller accepted a return. Send it with tracking and a photo of it packed, and you're refunded once they've checked it.",
          deadline: d.returnDeadline ? { label: "Send by", at: d.returnDeadline } : undefined,
        }
      : {
          tone: "wait",
          title: "Waiting for the buyer to send it back",
          reason: ruledReturn
            ? "The mediator ruled a refund once the item is back with you. You'll see the tracking here once it's sent. If they don't send it in time, you're paid."
            : "You'll see the tracking here once it's sent.",
          deadline: d.returnDeadline ? { label: "Due to be sent by", at: d.returnDeadline } : undefined,
          waitingOn: "the buyer",
        };
  }
  if (stage === "shipped") {
    const checkBy = ruledReturn ? d.returnCheckDueAt : undefined;
    return buyer
      ? {
          tone: "wait",
          title: "The seller is checking the return",
          reason: checkBy
            ? "If it's the same gadget in the same condition, you're refunded. If they don't record a check by the time below, you're refunded anyway."
            : "If it's the same gadget in the same condition, you're refunded.",
          deadline: checkBy ? { label: "Seller checks by", at: checkBy } : undefined,
          waitingOn: "the seller",
        }
      : {
          tone: "action",
          title: "Check the returned gadget",
          reason: checkBy
            ? "Make sure it's the one you sent, in the same condition, then record what you found. If you don't by the time below, the buyer is refunded."
            : "Make sure it's the one you sent, in the same condition, then record what you found.",
          deadline: checkBy ? { label: "Check by", at: checkBy } : undefined,
        };
  }
  if (stage === "accepted") {
    return { tone: "done", title: buyer ? "Return checked. You've been refunded" : "Return checked. The buyer was refunded", reason: "Same gadget, same condition." };
  }
  if (stage === "rejected" && d.returnCheck?.notArrived) {
    return {
      tone: "problem",
      title: "A mediator will decide",
      reason: `The seller says the return hasn't arrived. ${mediator} will check the tracking. The money stays held until then.`,
    };
  }
  if (stage === "rejected") {
    return { tone: "problem", title: "A mediator will decide", reason: `The seller reported a problem with the return. ${mediator} will look at both sides' photos. The money stays held until then.` };
  }
  if (d.mediationOutcome === "partial_refund" && d.offer) {
    return {
      tone: "done",
      title: "Settled by agreement",
      reason: buyer
        ? `You kept the gadget, and ${naira(d.offer.amount)} is on its way back to you.`
        : `The buyer kept the gadget and got ${naira(d.offer.amount)} back. The rest is paid out to you.`,
    };
  }
  if (d.status === "resolved") {
    return { tone: "done", title: "This dispute has been decided", reason: "See the decision below." };
  }
  return {
    tone: "problem",
    title: "A mediator is deciding",
    reason: `${mediator} is reviewing what both sides sent. The money stays held until they decide.`,
    waitingOn: "the mediator",
  };
}

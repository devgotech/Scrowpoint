import type { EscrowState } from "@/components/EscrowTrackerStepper";
import type { DeliveryMethod, DeviceCheckDTO, ShipCancelDTO, ShipExtensionDTO, ShipExtensionReason } from "@/lib/api";
import { lagosDateTime } from "@/lib/lagosTime";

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
  /** The payout can't go until the seller adds a bank account. */
  addBankNeeded?: boolean;
  dispute?: DeviceCheckDTO["dispute"];
  /** The seller's deadline to send a paid order (paid + 3 days, or later after an extension). */
  shipBy?: string | null;
  shipExtension?: ShipExtensionDTO | null;
  /** A cancel for a missed deadline, while it's held (cancel_pending) and how it ended. */
  shipCancel?: ShipCancelDTO | null;
  /** What the buyer gets back after a missed-deadline cancel (everything, our fee included). */
  shipCancelRefund?: number;
  /** The courier Scrowpoint booked (courier orders): who, and how the booking stands. */
  courier?: { name: string; bookingStatus?: string; pickupFailed?: boolean } | null;
  /** The time now in ms; defaults to the clock. */
  now?: number;
}

/** How long after the deadline the cancel starts on its own (day 5). */
export const SHIP_CANCEL_AUTO_AFTER_MS = 48 * 3_600_000;

/** When a paid order that hasn't been sent is cancelled on its own. */
export function autoCancelAt(shipBy: string): string {
  return new Date(Date.parse(shipBy) + SHIP_CANCEL_AUTO_AFTER_MS).toISOString();
}

/** The seller's reason for more time in plain words; mirrors the email. */
export function shipExtensionReasonText(reason?: ShipExtensionReason, note?: string): string {
  switch (reason) {
    case "holiday":
      return "a public holiday";
    case "courier_closed":
      return "the courier is closed";
    case "waiting_on_stock":
      return "they're waiting on stock";
  }
  return note?.trim() || "they need a little more time";
}

const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;

/** Scrowpoint has booked (or is booking) the courier: nobody sends it by hand. */
function courierBooked(ctx: NextActionContext): boolean {
  const status = ctx.courier?.bookingStatus;
  return (status === "booked" || status === "booking") && !ctx.courier?.pickupFailed;
}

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

    case "funds_held": {
      const shipping = shipByAction(ctx);
      if (shipping) return shipping;
      const sendBy = ctx.shipBy ? { label: buyer ? "Seller sends it by" : "Send it by", at: ctx.shipBy } : undefined;
      if (buyer) {
        return {
          tone: "wait",
          title: "Paid. Waiting for the seller to send it",
          reason:
            ctx.method === "park"
              ? "Your money is held. You'll see the arrival park and the driver's name and number here, and by email, once it's sent."
              : ctx.method === "local_handoff"
              ? "Your money is held. Agree where to meet in the chat, and only confirm you have it once it's in your hands."
              : courierBooked(ctx)
              ? `Your money is held. ${ctx.courier?.name} is booked to collect it from the seller. Follow it with the tracking below.`
              : "Your money is held. You'll see the courier and tracking number here, and by email, once it ships.",
          deadline: sendBy,
          waitingOn: seller,
        };
      }
      if (courierBooked(ctx)) {
        return {
          tone: "action",
          title: "Pack it for the courier",
          reason: `The buyer has paid and we're holding the money. ${ctx.courier?.name} will collect it from your pickup address, and the order moves on by itself once they have it. You get ${naira(ctx.sellerAmount)} once the buyer has checked it.`,
          deadline: sendBy,
        };
      }
      return {
        tone: "action",
        title: ctx.method === "local_handoff" ? "Hand it over" : "Pack it and send it",
        reason:
          ctx.method === "local_handoff"
            ? `The buyer has paid and we're holding the money. Follow the steps below when you meet. You get ${naira(ctx.sellerAmount)} once they've checked it.`
            : `The buyer has paid and we're holding the money. Follow the steps below as you pack. You get ${naira(ctx.sellerAmount)} once they've checked it.`,
        deadline: sendBy,
      };
    }

    case "cancel_pending":
      return shipCancelPendingAction(ctx);

    case "in_transit":
      if (ctx.shipCancel?.outcome === "seller_shipped" && !ctx.shipCancel.disputed) {
        return buyer
          ? {
              tone: "action",
              title: "The seller says they sent it in time",
              reason: `${ctx.sellerName} showed a waybill dated before the cancel, so the order is back on its way and your money stays held. Tell us when it arrives. If the proof isn't right, say so and a mediator looks at it.`,
            }
          : {
              tone: "wait",
              title: "Your proof was accepted. On its way to the buyer",
              reason: "The cancel is off and there's no strike. You're paid once the buyer has checked it, or when their 48 hours end with no problem reported.",
              waitingOn: "the buyer",
            };
      }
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
        : ctx.addBankNeeded
          ? { tone: "action", title: "Add a bank account to get paid", reason: ctx.payoutNote ?? "Your payout is waiting for a bank account." }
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
      if (ctx.shipCancel?.outcome === "refunded") return shipCancelRefundedAction(ctx);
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

/**
 * A paid order that isn't sent yet, when the deadline matters: the seller
 * asked for more time, or the deadline has passed. Undefined otherwise.
 */
function shipByAction(ctx: NextActionContext): NextAction | undefined {
  const buyer = ctx.role === "buyer";
  const now = ctx.now ?? Date.now();
  const ext = ctx.shipExtension;
  if (ext?.status === "pending") {
    const why = shipExtensionReasonText(ext.reason, ext.note);
    return buyer
      ? {
          tone: "action",
          title: "The seller asked for 2 more days",
          reason: `Their reason: ${why}. Accept or decline below. If you don't answer in time, they get the 2 days.`,
          deadline: { label: "Answer by", at: ext.answerBy },
        }
      : {
          tone: "action",
          title: "Pack it and send it",
          reason: "You asked the buyer for 2 more days. Until they answer, your deadline stays the same. If they don't answer in 12 hours, you get the 2 days.",
          deadline: ctx.shipBy ? { label: "Send it by", at: ctx.shipBy } : undefined,
        };
  }
  if (!ctx.shipBy || Date.parse(ctx.shipBy) > now) return undefined;
  const auto = { label: "Cancelled on its own on", at: autoCancelAt(ctx.shipBy) };
  return buyer
    ? {
        tone: "action",
        title: "The seller didn't send it in time",
        reason: `You can cancel and get ${naira(ctx.total)} back, our fee included, or keep waiting. If it still isn't sent, we cancel it for you.`,
        deadline: auto,
      }
    : {
        tone: "problem",
        title: "Your time to send it has run out",
        reason: "Send it now and add the details below. The buyer can cancel at any time, and if it still isn't sent it's cancelled for you. A cancel for not sending counts as a strike.",
        deadline: auto,
      };
}

/** A missed-deadline cancel while the money is held for 24 hours. */
function shipCancelPendingAction(ctx: NextActionContext): NextAction {
  const c = ctx.shipCancel;
  const refund = ctx.shipCancelRefund ?? ctx.total;
  if (ctx.role === "buyer") {
    return {
      tone: "wait",
      title: "Cancelled. Your refund follows in 24 hours",
      reason: `${c?.automatic ? "It wasn't sent in time, so we cancelled it. " : ""}We hold your money for 24 hours in case ${ctx.sellerName} shows it was sent before the cancel. Then you get ${naira(refund)} back, our fee included. If the gadget turns up, tell us below.`,
      deadline: c?.objectBy ? { label: "Refunded on", at: c.objectBy } : undefined,
      waitingOn: ctx.sellerName,
    };
  }
  return {
    tone: "action",
    title: "Order cancelled: shipping time ran out",
    reason: "If you already sent it, show proof within 24h. If you haven't, don't send it. With no proof, the buyer is refunded, the listing comes off sale and you get a strike.",
    deadline: c?.objectBy ? { label: "Show proof by", at: c.objectBy } : undefined,
  };
}

/** A missed-deadline cancel that ended in a refund. */
function shipCancelRefundedAction(ctx: NextActionContext): NextAction {
  const refund = ctx.shipCancelRefund ?? ctx.total;
  return ctx.role === "buyer"
    ? {
        tone: "done",
        title: "Refunded: it wasn't sent in time",
        reason: `You get ${naira(refund)} back, including our fee. It goes back to the card or account you paid with; card refunds can take 5 to 10 working days to show.`,
      }
    : {
        tone: "done",
        title: "Cancelled: it wasn't sent in time",
        reason: `The buyer got everything back, ${naira(refund)} including our fee. The listing came off sale, and this counts as a strike. 3 strikes in 90 days pauses your listings.`,
      };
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

/**
 * A case waiting on a mediator's decision: the date both sides are told (the
 * same one staff see), or, once it has passed, an honest note. Overdue cases
 * are flagged for a senior mediator on the server, so that's what we say.
 */
function decisionWait(d: NonNullable<NextActionContext["dispute"]>, now: number): Pick<NextAction, "deadline"> & { late: string } {
  const due = d.rulingDueAt;
  if (!due || Number.isNaN(Date.parse(due))) return { late: "" };
  if (Date.parse(due) > now) return { deadline: { label: "A decision is due by", at: due }, late: "" };
  return { late: " The decision is taking longer than planned. We've flagged it for a senior mediator." };
}

/** The dispute's step, from the viewer's side. Mirrors DisputeSteps. */
function disputeAction(ctx: NextActionContext): NextAction {
  const buyer = ctx.role === "buyer";
  const d = ctx.dispute;
  const mediator = "Scrowpoint's mediator";
  const wait = d ? decisionWait(d, ctx.now ?? Date.now()) : { late: "" };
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
  if (d.returnAddressMissedAt && d.mediationOutcome) {
    return {
      tone: "done",
      title: buyer ? "Refunded without a return" : "The buyer is refunded",
      reason: buyer
        ? "The seller didn't give a return address in time, so you're refunded and keep the gadget."
        : "You didn't give a return address in time, so the buyer is refunded and keeps the gadget.",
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
          reason:
            d.issueType === "not_received"
              ? "They can refund you, or show proof it was delivered and a mediator decides. Your money stays held."
              : `They can accept a return${d.offerAllowed ? ", offer part of the price back," : ""} or ask a mediator to decide. Your money stays held.`,
          deadline: d.sellerResponseDeadline ? { label: "They must respond by", at: d.sellerResponseDeadline } : undefined,
          waitingOn: "the seller",
        }
      : {
          tone: "action",
          title: d.issueType === "not_received" ? "The buyer says it hasn't arrived" : "Respond to the buyer's report",
          reason:
            d.issueType === "not_received"
              ? "Refund the buyer, or show proof it was delivered. If you don't respond in time, a mediator decides without your side."
              : "Accept a return, or explain why you disagree with photos. If you don't respond in time, a mediator decides without your side.",
          deadline: d.sellerResponseDeadline ? { label: "Respond by", at: d.sellerResponseDeadline } : undefined,
        };
  }
  // The return waits for the seller's address; the buyer's 72 hours haven't started.
  if (stage === "awaiting_return" && d.returnAddressDueAt && !d.hasReturnAddress && !d.returnDeadline) {
    return buyer
      ? {
          tone: "wait",
          title: "Waiting for the return address",
          reason:
            "The seller gives the address to send it back to. Your 72 hours start once it's here. If they don't give it in time, you're refunded and keep the gadget.",
          deadline: { label: "Address due by", at: d.returnAddressDueAt },
          waitingOn: "the seller",
        }
      : {
          tone: "action",
          title: "Give the return address",
          reason:
            `Say where the buyer should send it back. Their 72 hours start once you do. If we don't get a return address by ${lagosDateTime(d.returnAddressDueAt)}, the buyer is refunded and keeps the gadget.`,
          deadline: { label: "Give it by", at: d.returnAddressDueAt },
        };
  }
  if (stage === "awaiting_return") {
    return buyer
      ? {
          tone: "action",
          title: "Send it back",
          reason: ruledReturn
            ? "The mediator ruled you get a full refund once it's back with the seller. Send it to the seller's return address below, with tracking and a photo of it packed. If you don't send it in time, the seller is paid."
            : "The seller accepted a return. Send it to their return address below, with tracking and a photo of it packed, and you're refunded once they've checked it.",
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
      reason: `The seller says the return hasn't arrived. ${mediator} will check the tracking. The money stays held until then.${wait.late}`,
      deadline: wait.deadline,
    };
  }
  if (stage === "rejected") {
    return { tone: "problem", title: "A mediator will decide", reason: `The seller reported a problem with the return. ${mediator} will look at both sides' photos. The money stays held until then.${wait.late}`, deadline: wait.deadline };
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
    reason: `${mediator} is reviewing what both sides sent. The money stays held until they decide.${wait.late}`,
    deadline: wait.deadline,
    waitingOn: "the mediator",
  };
}

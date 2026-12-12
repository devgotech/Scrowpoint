import { nextAction } from "@/components/escrow/nextAction";
import { escrowStateOf } from "@/components/escrow/useEscrowOrder";
import type { BackendOrderDTO, SellerMoneyDTO } from "@/lib/api";
import { lagosDateTime } from "@/lib/lagosTime";

/**
 * What one of the seller's orders means for their money, and whether it
 * needs them, for the seller dashboard. Both come from the escrow state and
 * the dispute and its ruling (the server's sellerMoney and the case it sends
 * with a disputed order), never from the order total alone.
 */

export interface SellerOrderMoney {
  /** What the seller gets or got, in naira; null when nothing is promised yet. */
  amount: number | null;
  /** Shown instead of an amount when there is none. */
  amountNote?: string;
  /** "You get" while it's on its way, "You were paid" once it's paid. */
  amountLabel: string;
  /** A status chip label replacing the state's own, when the money says more. */
  label?: string;
  /** "You can appeal until Tue, 15 Dec, 10:00 am WAT", while the seller can. */
  appealNote?: string;
}

/** A deadline, in Lagos time ("Tue, 15 Dec, 5:56 am WAT"). */
const when = (iso: string) => lagosDateTime(iso);

/** The server's money stage, or one worked out from the state for older responses. */
function moneyOf(o: BackendOrderDTO): SellerMoneyDTO {
  if (o.sellerMoney) return o.sellerMoney;
  const owed = (o.itemPrice ?? (o.amount_kobo ? o.amount_kobo / 100 : 0)) + (o.deliveryFee ?? 0);
  switch (escrowStateOf(o.escrowState || o.status || "")) {
    case "pending_payment":
      return { stage: "awaiting_payment", amount: owed };
    case "funds_held":
    case "in_transit":
    case "inspection_period":
      return { stage: "held", amount: owed };
    case "cancel_pending":
      return { stage: "cancel_pending", amount: 0 };
    case "completed":
    case "released_manual":
      return { stage: "paid", amount: o.sellerPayoutAmount || owed };
    case "refunded":
      return { stage: "refunded", amount: 0 };
    case "cancelled":
      return { stage: "cancelled", amount: 0 };
  }
  return { stage: "in_dispute", amount: 0 };
}

export function sellerOrderMoney(o: BackendOrderDTO): SellerOrderMoney {
  const m = moneyOf(o);
  const appealNote = m.appealUntil ? `You can appeal until ${when(m.appealUntil)}` : undefined;
  switch (m.stage) {
    case "awaiting_payment":
    case "held":
      return { amount: m.amount, amountLabel: "You get" };
    case "release_ruled":
      return { amount: m.amount, amountLabel: "You get", label: "Ruled for you" };
    case "split_ruled":
      return { amount: m.amount, amountLabel: "You get", label: "Part refund to the buyer", appealNote };
    case "paid":
      return { amount: m.amount, amountLabel: "You were paid" };
    case "split":
      return { amount: m.amount, amountLabel: "You were paid", label: "Completed · part refunded" };
    case "in_dispute":
      return { amount: null, amountNote: "Waiting on the decision", amountLabel: "You get" };
    case "returning":
      return { amount: null, amountNote: "Being returned", amountLabel: "You get", label: "Return accepted" };
    case "refund_ruled":
      return { amount: 0, amountLabel: "You get", label: "Refund ruled", appealNote };
    case "refunded":
      return { amount: 0, amountLabel: "You get", label: "Refunded to the buyer" };
    case "cancel_pending":
      return { amount: null, amountNote: "On hold", amountLabel: "You get" };
  }
  return { amount: null, amountNote: "Nothing to pay", amountLabel: "You get" };
}

/**
 * What a disputed order needs from the seller, in the words of the order's
 * Next step card (nextAction): only when it's their turn, or while they can
 * still appeal a ruling. Undefined when it's someone else's move.
 */
export function disputeNeedsSeller(o: BackendOrderDTO): string | undefined {
  const d = o.dispute;
  // An older response without the case: send them to the order.
  if (!d) return "The buyer reported a problem. Open the order to see what's next";
  const action = nextAction({
    role: "seller",
    state: "disputed",
    method: o.fulfillmentMethod ?? "shipping",
    sellerName: "you",
    buyerName: o.buyerName || "the buyer",
    itemPrice: o.itemPrice ?? 0,
    total: o.totalAmount ?? 0,
    sellerAmount: (o.itemPrice ?? 0) + (o.deliveryFee ?? 0),
    dispute: d,
  });
  if (action.tone === "action") {
    return action.deadline ? `${action.title}. ${action.deadline.label} ${when(action.deadline.at)}` : action.title;
  }
  const until = o.sellerMoney?.appealUntil;
  if (d.canAppeal && until) {
    const ruling =
      d.mediationOutcome === "refund_buyer"
        ? "Refund ruled"
        : d.mediationOutcome === "split"
          ? "Part refund ruled"
          : "The mediator has decided";
    return `${ruling}. You can appeal until ${when(until)}`;
  }
  return undefined;
}

import type React from "react";
import { AlertTriangle, CheckCircle2, Clock, Hand } from "lucide-react";
import type { ChipTone } from "@/components/ui/status-chip";
import type { EscrowTrade } from "@/components/providers/useAccountActivity";
import { nextAction, type NextAction } from "@/components/escrow/nextAction";
import { escrowStateOf } from "@/components/escrow/useEscrowOrder";

/**
 * What happens next on a trade from the account's trade list, in the same
 * words as that order's Next step card. Used by the orders list and the
 * notifications page.
 */
export function tradeAction(t: EscrowTrade, now?: number): NextAction {
  const buying = t.side === "buying";
  const createdAt = t.createdAt;
  return nextAction({
    role: buying ? "buyer" : "seller",
    state: escrowStateOf(t.escrowState),
    method: t.fulfillmentMethod ?? "shipping",
    sellerName: t.listing?.seller?.displayName || "the seller",
    buyerName: t.buyerName || "the buyer",
    itemPrice: t.itemPrice ?? 0,
    total: t.totalAmount,
    sellerAmount: (t.itemPrice ?? 0) + (t.deliveryFee ?? 0),
    // An unpaid order is cancelled 24 hours after it was placed.
    paymentDeadline: createdAt ? new Date(Date.parse(createdAt) + 24 * 3_600_000).toISOString() : null,
    inspectionEnds: t.inspectionExpiresAt ?? null,
    cancelledByBuyer: t.cancelReason === "buyer_cancelled",
    sellerCancel:
      t.cancelReason === "seller_cancelled"
        ? { reason: t.sellerCancelReason, note: t.sellerCancelNote, refund: t.buyerRefundAmount ?? t.totalAmount }
        : undefined,
    mutualCancel: t.cancelReason === "mutual" ? { refund: t.buyerRefundAmount ?? t.totalAmount } : undefined,
    shipBy: t.shipBy,
    shipExtension: t.shipExtension,
    shipCancel: t.shipCancel,
    shipCancelRefund: t.cancelReason === "ship_deadline_missed" ? t.buyerRefundAmount ?? t.totalAmount : undefined,
    // The list sends a disputed order's case, so the step is the case's real one.
    dispute: t.dispute,
    courier: t.courier
      ? { name: t.courier.courierName, bookingStatus: t.courier.bookingStatus, pickupFailed: Boolean(t.courier.pickupFailedAt) }
      : null,
    now,
  });
}

/** True when the next move on the trade is the user's, or something went wrong. */
export function needsYou(action: NextAction): boolean {
  return action.tone === "action" || action.tone === "problem";
}

/** "Apple iPhone 13 Pro 256GB", or "Your gadget" when the listing is missing. */
export function tradeName(t: EscrowTrade): string {
  return [t.listing?.brand, t.listing?.model, t.listing?.storage].filter(Boolean).join(" ") || "Your gadget";
}

/** The listing's first photo, if it has one. */
export function tradePhoto(t: EscrowTrade): string | undefined {
  return [...(t.listing?.media ?? [])]
    .filter((m) => (m.mediaType ?? "photo") === "photo")
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0]?.mediaUrl;
}

const CHIP: Record<NextAction["tone"], { tone: ChipTone; icon: React.ComponentType<{ className?: string }> }> = {
  action: { tone: "amber", icon: Hand },
  problem: { tone: "red", icon: AlertTriangle },
  wait: { tone: "slate", icon: Clock },
  done: { tone: "green", icon: CheckCircle2 },
};

/** The status chip for a trade: "Your turn", "Problem", "Waiting on Ada", "Finished". */
export function actionChip(action: NextAction) {
  const label =
    action.tone === "action"
      ? "Your turn"
      : action.tone === "problem"
        ? "Problem"
        : action.tone === "done"
          ? "Finished"
          : action.waitingOn
            ? `Waiting on ${action.waitingOn}`
            : "In progress";
  return { ...CHIP[action.tone], label };
}

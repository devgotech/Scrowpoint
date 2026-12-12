"use client";

import React, { useId, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Copy, CreditCard, Lock, RotateCcw, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { cn } from "@/lib/utils";

/**
 * OrderSummaryCard Component (Phase 3 §1)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Displays active trade snapshot in the Escrow Room.
 * - Device spec, agreed price, segregated vault balance, courier tracking number.
 * - Mobile responsive: compact collapsed summary by default with expandable ledger breakdown.
 * - Token Compliance: 8px card radius, 4px controls, Roboto headings, Geist Mono metrics.
 */

export interface EscrowOrderData {
  orderId: string;
  gadgetId: string;
  gadgetTitle: string;
  gadgetImage: string;
  condition: string;
  amount: number;
  /** The escrow fee the buyer pays, after any discount and fee credit. */
  escrowFee: number;
  /** The escrow fee before rewards, when a discount or credit applies. */
  feeBeforeDiscount?: number;
  feeDiscount?: number;
  feeDiscountKind?: "founding" | "referral";
  feeCreditUsed?: number;
  /** The card or transfer processing fee (0 when none). */
  logisticsFee: number;
  /** Delivery fee paid with the order and held in escrow (0 or unset when none). */
  deliveryFee?: number;
  totalDeposit: number;
  buyerName: string;
  sellerName: string;
  status: "PENDING_PAYMENT" | "FUNDED" | "SHIPPED" | "DELIVERED" | "DISPUTED" | "SETTLED" | "REFUNDED" | "CANCELLED";
  courierWaybill?: string;
  courierPartner?: string;
  inspectionRemainingSeconds?: number;
  /** Who is looking, so a finished trade can say "to you". */
  viewerRole?: "buyer" | "seller" | "staff";
  /** Paid to the seller when escrow ended (falls back to the item price). */
  sellerPayoutAmount?: number;
  /** Refunded to the buyer when escrow ended (falls back to the deposit on a refund). */
  buyerRefundAmount?: number;
}

interface SettlementLine {
  kind: "released" | "refunded";
  label: string;
  amount: number;
}

/** Where the money went once escrow ended: one line per payment out (two after a split). */
function settlementLines(order: EscrowOrderData): SettlementLine[] {
  const payout = order.sellerPayoutAmount ?? 0;
  const refund = order.buyerRefundAmount ?? 0;
  const lines: SettlementLine[] = [];
  if (order.status === "SETTLED" || payout > 0) {
    lines.push({
      kind: "released",
      label: order.viewerRole === "seller" ? "Released to you" : "Released to the seller",
      amount: payout > 0 ? payout : order.amount,
    });
  }
  if (order.status === "REFUNDED" || refund > 0) {
    lines.push({
      kind: "refunded",
      label: order.viewerRole === "buyer" ? "Refunded to you" : "Refunded to the buyer",
      amount: refund > 0 ? refund : order.totalDeposit,
    });
  }
  return lines;
}

export interface OrderSummaryCardProps {
  order: EscrowOrderData;
  className?: string;
  /** Open the fee breakdown at first (e.g. to show a discount at checkout). */
  defaultExpanded?: boolean;
}

export function OrderSummaryCard({ order, className, defaultExpanded = false }: OrderSummaryCardProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const breakdownId = useId();
  const [copied, setCopied] = useState(false);

  const handleCopyOrderId = () => {
    navigator.clipboard.writeText(order.orderId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface p-5 space-y-4 rounded-card",
        className
      )}
    >
      {/* Top Strip: Order ID & Status Badge */}
      <div className="flex items-center justify-between pb-3 border-b border-ink-faint">
        <div className="flex items-center gap-2">
          {order.orderId ? (
            <>
              <span className="font-mono text-xs font-bold text-ink">
                {order.orderId}
              </span>
              <button
                type="button"
                onClick={handleCopyOrderId}
                className="text-ink/60 hover:text-ink p-1 transition-colors"
                title="Copy Order ID"
              >
                <Copy className="h-3 w-3" />
              </button>
              {copied && (
                <span className="font-mono text-caption text-trust-strong">Copied!</span>
              )}
            </>
          ) : (
            <span className="font-mono text-xs font-bold text-ink">Your order</span>
          )}
        </div>

        <Badge
          variant={
            order.status === "PENDING_PAYMENT"
              ? "warning"
              : order.status === "DISPUTED"
              ? "destructive"
              : order.status === "SETTLED"
              ? "trust"
              : order.status === "REFUNDED"
              ? "secondary"
              : order.status === "CANCELLED"
              ? "secondary"
              : "outline"
          }
          className="text-caption font-mono tracking-wider"
        >
          {order.status === "DISPUTED"
            ? "DISPUTE: PAYMENT HELD"
            : order.status === "CANCELLED"
            ? "CANCELLED, NOT PAID"
            : `ESCROW ${order.status}`}
        </Badge>
      </div>

      {/* Gadget Snippet */}
      <div className="flex items-center gap-3">
        {order.gadgetImage ? (
          <MediaPhoto
            src={order.gadgetImage}
            widths={[128, 256]}
            sizes="64px"
            alt={order.gadgetTitle}
            className="h-16 w-16 object-cover border border-ink-faint bg-surface-muted rounded-ui"
          />
        ) : (
          <div aria-hidden="true" className="h-16 w-16 shrink-0 border border-ink-faint bg-surface-muted rounded-ui" />
        )}
        <div className="min-w-0 flex-1">
          <span className="label block">
            {order.condition} Grade
          </span>
          <h3 className="font-primary text-sm font-bold tracking-[-0.02em] text-ink truncate mt-0.5">
            {order.gadgetTitle}
          </h3>
          <div className="font-mono text-sm font-bold text-ink mt-0.5">
            ₦{(order.amount).toLocaleString()}
          </div>
        </div>
      </div>

      {/* Primary Vault Balance Callout */}
      {order.status === "CANCELLED" ? (
        <div className="border border-ink-faint bg-surface-muted p-3 flex items-center justify-between">
          <span className="font-primary text-xs font-bold text-ink/75">Cancelled before payment</span>
          <span className="font-mono text-xs font-extrabold text-ink/60 line-through">
            ₦{order.totalDeposit.toLocaleString()}
          </span>
        </div>
      ) : order.status === "SETTLED" || order.status === "REFUNDED" ? (
        <div className="border border-trust/30 bg-trust/10 p-3 space-y-2">
          {settlementLines(order).map((line) => (
            <div key={line.kind} className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {line.kind === "released" ? (
                  <CheckCircle2 className="h-4 w-4 text-trust" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-4 w-4 text-trust" aria-hidden="true" />
                )}
                <span className="font-primary text-xs font-bold text-trust-strong">{line.label}</span>
              </div>
              <span className="font-mono text-xs font-extrabold text-trust-strong">
                ₦{line.amount.toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      ) : (
      <div
        className={cn(
          "border p-3 flex items-center justify-between",
          order.status === "PENDING_PAYMENT"
            ? "border-state-warning/40 bg-state-warning/10"
            : "border-trust/30 bg-trust/10"
        )}
      >
        <div className="flex items-center gap-2">
          {order.status === "PENDING_PAYMENT" ? (
            <CreditCard className="h-4 w-4 text-state-warning-strong" />
          ) : (
            <Lock className="h-4 w-4 text-trust" />
          )}
          <span
            className={cn(
              "font-primary text-xs font-bold",
              order.status === "PENDING_PAYMENT" ? "text-state-warning-strong" : "text-trust-strong"
            )}
          >
            {order.status === "PENDING_PAYMENT" ? "Awaiting Payment" : "Held in Escrow"}
          </span>
        </div>
        <span
          className={cn(
            "font-mono text-xs font-extrabold",
            order.status === "PENDING_PAYMENT" ? "text-state-warning-strong" : "text-trust-strong"
          )}
        >
          ₦{(order.totalDeposit).toLocaleString()}
        </span>
      </div>
      )}

      {/* Logistics Tracking Strip if Shipped */}
      {order.courierWaybill && (
        <div className="border border-ink-faint bg-paper p-3 text-xs flex items-center justify-between rounded-card">
          <div className="flex items-center gap-2 text-ink">
            <Truck className="h-4 w-4 text-ink" />
            <span className="font-medium">{order.courierPartner || "Courier not set yet"}</span>
          </div>
          <span className="font-mono font-bold text-ink">
            {order.courierWaybill}
          </span>
        </div>
      )}

      {/* The payment breakdown, folded away */}
      <div className="pt-1">
        <button
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          aria-expanded={isExpanded}
          aria-controls={breakdownId}
          className="flex min-h-11 w-full items-center justify-between text-sm text-ink-medium hover:text-ink"
        >
          <span>{isExpanded ? "Hide the breakdown" : "Show the payment breakdown"}</span>
          {isExpanded ? <ChevronUp className="size-4" aria-hidden="true" /> : <ChevronDown className="size-4" aria-hidden="true" />}
        </button>

        {isExpanded && (
          <div id={breakdownId} className="mt-3 pt-3 border-t border-ink-faint space-y-2 text-xs font-secondary">
            <div className="flex justify-between text-ink/65">
              <span>Item price</span>
              <span className="font-mono text-ink">₦{(order.amount).toLocaleString()}</span>
            </div>
            <div className="flex justify-between text-ink/65">
              <span>Escrow fee</span>
              <span className="font-mono text-ink">
                ₦{(order.feeBeforeDiscount ?? order.escrowFee).toLocaleString()}
              </span>
            </div>
            {(order.feeDiscount ?? 0) > 0 && (
              <div className="flex justify-between text-trust-strong">
                <span>{order.feeDiscountKind === "founding" ? "Founding member discount" : "Friend discount"}</span>
                <span className="font-mono">−₦{(order.feeDiscount ?? 0).toLocaleString()}</span>
              </div>
            )}
            {(order.feeCreditUsed ?? 0) > 0 && (
              <div className="flex justify-between text-trust-strong">
                <span>Fee credit</span>
                <span className="font-mono">−₦{(order.feeCreditUsed ?? 0).toLocaleString()}</span>
              </div>
            )}
            {(order.deliveryFee ?? 0) > 0 && (
              <div className="flex justify-between text-ink/65">
                <span>Delivery (held in escrow)</span>
                <span className="font-mono text-ink">₦{(order.deliveryFee ?? 0).toLocaleString()}</span>
              </div>
            )}
            {order.logisticsFee > 0 && (
              <div className="flex justify-between text-ink/65">
                <span>Payment processing (Paystack)</span>
                <span className="font-mono text-ink">₦{(order.logisticsFee).toLocaleString()}</span>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-ink-faint font-bold text-ink">
              <span>{order.viewerRole === "buyer" ? "You paid" : "The buyer paid"}</span>
              <span className="font-mono">₦{(order.totalDeposit).toLocaleString()}</span>
            </div>
            <div className="flex justify-between text-meta font-mono text-trust-strong">
              <span>{order.viewerRole === "seller" ? "You get" : "The seller gets"}</span>
              <span>₦{(order.amount).toLocaleString()}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default OrderSummaryCard;

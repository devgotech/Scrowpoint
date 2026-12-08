"use client";

import React from "react";
import { ArrowRight, Ban, Clock, CreditCard, Lock, RotateCcw, ShieldAlert, ShieldCheck, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { StateFigure } from "@/components/empty-states/StateFigure";

/**
 * RecentOrdersTable Component (Phase 3 §1 - Seller Dashboard)
 *
 * Requirements (5_screen_flows.md & 4_ui_system.md):
 * - Displays seller's recent transactions with active escrow states.
 * - Responsive: Full table on desktop (>= md), stacked cards on mobile (< md).
 * - Token Compliance: 8px container radius, 4px controls, Geist Mono currency and order IDs.
 */

export interface SellerOrderRecord {
  id: string;
  orderNumber: string;
  gadgetTitle: string;
  condition: string;
  buyerName: string;
  /** Shown under the buyer's name when known. */
  buyerCity?: string;
  amountNaira: number;
  status: "PENDING_PAYMENT" | "FUNDED" | "SHIPPED" | "INSPECTION" | "SETTLED" | "DISPUTED" | "REFUNDED" | "CANCELLED";
  timeRemaining?: string;
  trackingNumber?: string;
  createdAt: string;
}

/** Made-up orders for the /sandbox design gallery only. */
export const SAMPLE_SELLER_ORDERS: SellerOrderRecord[] = [
  {
    id: "ord-01",
    orderNumber: "SP-ORD-9421",
    gadgetTitle: "iPhone 14 Pro Max 256GB Deep Purple",
    condition: "Mint",
    buyerName: "Adeola Fashola",
    buyerCity: "Ikeja, Lagos",
    amountNaira: 850000,
    status: "INSPECTION",
    timeRemaining: "14h 20m left",
    trackingNumber: "GIG-948102-LOS",
    createdAt: "Yesterday",
  },
  {
    id: "ord-02",
    orderNumber: "SP-ORD-9104",
    gadgetTitle: "MacBook Air M2 512GB Space Gray",
    condition: "Good",
    buyerName: "Emeka Okafor",
    buyerCity: "Yaba, Lagos",
    amountNaira: 680000,
    status: "SHIPPED",
    trackingNumber: "DHL-NG-884102",
    createdAt: "2 days ago",
  },
  {
    id: "ord-03",
    orderNumber: "SP-ORD-8812",
    gadgetTitle: "Samsung Galaxy S23 Ultra 512GB",
    condition: "Fair",
    buyerName: "Fatima Bello",
    buyerCity: "Garki, Abuja",
    amountNaira: 490000,
    status: "FUNDED",
    createdAt: "3 days ago",
  },
  {
    id: "ord-04",
    orderNumber: "SP-ORD-8210",
    gadgetTitle: "Google Pixel 7 Pro 128GB Obsidian",
    condition: "Mint",
    buyerName: "Tunde Bakare",
    buyerCity: "Lekki, Lagos",
    amountNaira: 320000,
    status: "SETTLED",
    createdAt: "1 week ago",
  },
];

export interface RecentOrdersTableProps {
  orders: SellerOrderRecord[];
  /** Called with the order's id. */
  onSelectOrder?: (orderId: string) => void;
  /** Shown instead of the rows when there are no orders. */
  emptyMessage?: React.ReactNode;
  className?: string;
}

export function RecentOrdersTable({
  orders,
  onSelectOrder,
  emptyMessage,
  className,
}: RecentOrdersTableProps) {
  const formatNaira = (val: number) => {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0,
    }).format(val);
  };

  const getStatusBadge = (status: SellerOrderRecord["status"], time?: string) => {
    switch (status) {
      case "PENDING_PAYMENT":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-surface-muted text-ink/70 border border-ink-faint px-2 py-0.5 uppercase tracking-wider rounded-card">
            <CreditCard className="h-3 w-3 text-ink/50" />
            <span>AWAITING PAYMENT</span>
          </span>
        );
      case "CANCELLED":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-surface-muted text-ink/60 border border-ink-faint px-2 py-0.5 uppercase tracking-wider rounded-card">
            <Ban className="h-3 w-3 text-ink/45" />
            <span>CANCELLED</span>
          </span>
        );
      case "REFUNDED":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-surface-muted text-ink/70 border border-ink-faint px-2 py-0.5 uppercase tracking-wider rounded-card">
            <RotateCcw className="h-3 w-3 text-ink/50" />
            <span>REFUNDED</span>
          </span>
        );
      case "FUNDED":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-trust/15 text-trust-strong border border-trust/30 px-2 py-0.5 uppercase tracking-wider">
            <Lock className="h-3 w-3 text-trust" />
            <span>FUNDS HELD</span>
          </span>
        );
      case "SHIPPED":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-surface-muted text-ink border border-ink-faint px-2 py-0.5 uppercase tracking-wider rounded-card">
            <Truck className="h-3 w-3 text-ink/60" />
            <span>IN TRANSIT</span>
          </span>
        );
      case "INSPECTION":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-state-warning/20 text-state-warning-strong border border-state-warning/40 px-2 py-0.5 uppercase tracking-wider">
            <Clock className="h-3 w-3 text-state-warning" />
            <span>{time || "INSPECTING"}</span>
          </span>
        );
      case "SETTLED":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-trust/15 text-trust-strong border border-trust/30 px-2 py-0.5 uppercase tracking-wider">
            <ShieldCheck className="h-3 w-3 text-trust" />
            <span>SETTLED</span>
          </span>
        );
      case "DISPUTED":
        return (
          <span className="inline-flex items-center gap-1 font-mono text-caption font-bold bg-state-error/15 text-state-error-strong border border-state-error/30 px-2 py-0.5 uppercase tracking-wider">
            <ShieldAlert className="h-3 w-3 text-state-error" />
            <span>DISPUTED</span>
          </span>
        );
    }
  };

  return (
    <div
      className={cn(
        "border border-ink-faint bg-surface overflow-hidden rounded-card",
        className
      )}
    >
      <div className="flex items-center justify-between p-5 border-b border-ink-faint">
        <div>
          <h3 className="font-primary text-base font-bold text-ink tracking-[-0.03em]">
            Your Orders
          </h3>
          <p className="font-secondary text-xs text-ink/65 mt-0.5">
            Orders for your gadgets, newest first: waiting to ship, in transit, being checked, or settled.
          </p>
        </div>

        <span className="font-mono text-meta uppercase tracking-[0.12em] bg-paper border border-ink-faint px-2.5 py-1 font-bold text-ink rounded-card">
          {orders.length} {orders.length === 1 ? "Order" : "Orders"}
        </span>
      </div>

      {orders.length === 0 && (
        <div className="flex flex-col items-center gap-2 p-8 text-center font-secondary text-xs text-ink/65">
          <StateFigure kind="no-orders" />
          <p className="max-w-sm">{emptyMessage ?? "No orders yet."}</p>
        </div>
      )}

      {/* Desktop Table View */}
      <div className={cn("hidden overflow-x-auto", orders.length > 0 && "md:block")}>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-ink-faint bg-paper font-mono text-caption uppercase tracking-[0.15em] font-bold text-ink/60">
              <th className="p-3.5">Order ID</th>
              <th className="p-3.5">Gadget Item</th>
              <th className="p-3.5">Buyer</th>
              <th className="p-3.5">Sale Price</th>
              <th className="p-3.5">Status</th>
              <th className="p-3.5 text-right">Escrow Room</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-faint">
            {orders.map((ord) => (
              <tr key={ord.id} className="hover:bg-paper transition-colors">
                <td className="p-3.5 font-mono font-bold text-ink">
                  {ord.orderNumber}
                  <span className="block font-secondary text-caption text-ink/60 font-normal">
                    {ord.createdAt}
                  </span>
                </td>

                <td className="p-3.5">
                  <span className="font-primary font-bold text-ink tracking-[-0.02em] block">
                    {ord.gadgetTitle}
                  </span>
                  <span className="font-mono text-caption text-ink/60">
                    {[ord.condition, ord.trackingNumber].filter(Boolean).join(" • ")}
                  </span>
                </td>

                <td className="p-3.5">
                  <span className="font-medium text-ink block">{ord.buyerName}</span>
                  {ord.buyerCity && (
                    <span className="font-secondary text-meta text-ink/60">{ord.buyerCity}</span>
                  )}
                </td>

                <td className="p-3.5 font-mono font-bold text-ink text-sm">
                  {formatNaira(ord.amountNaira)}
                </td>

                <td className="p-3.5">
                  {getStatusBadge(ord.status, ord.timeRemaining)}
                </td>

                <td className="p-3.5 text-right">
                  <button
                    type="button"
                    onClick={() => onSelectOrder?.(ord.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ink text-white hover:bg-accent-orange font-mono text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <span>Open Room</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Stacked Cards View */}
      <div className="md:hidden divide-y divide-ink-faint">
        {orders.map((ord) => (
          <div key={ord.id} className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-mono font-bold text-xs text-ink">
                {ord.orderNumber}
              </span>
              {getStatusBadge(ord.status, ord.timeRemaining)}
            </div>

            <div>
              <h4 className="font-primary text-sm font-bold text-ink tracking-[-0.02em]">
                {ord.gadgetTitle}
              </h4>
              <p className="font-secondary text-xs text-ink/65">
                Buyer: {ord.buyerName}
                {ord.buyerCity ? ` (${ord.buyerCity})` : ""}
              </p>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-ink-faint">
              <span className="font-mono font-bold text-sm text-ink">
                {formatNaira(ord.amountNaira)}
              </span>

              <button
                type="button"
                onClick={() => onSelectOrder?.(ord.id)}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-ink text-white hover:bg-accent-orange text-xs font-mono font-semibold transition-colors cursor-pointer"
              >
                <span>Escrow Room</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default RecentOrdersTable;

"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, LayoutList, ShieldCheck, Wallet } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import {
  SellerStatsOverview,
  type SellerStatsData,
} from "@/components/seller/SellerStatsOverview";
import {
  RecentOrdersTable,
  type SellerOrderRecord,
} from "@/components/seller/RecentOrdersTable";
import { QuickActionBanner } from "@/components/seller/QuickActionBanner";
import { useAuth } from "@/components/providers/AuthContext";
import { OPEN_ESCROW_STATES, ordersApi, paymentsApi, type BackendOrderDTO } from "@/lib/api";

/**
 * Screen: Seller Dashboard (Phase 3 §1)
 * Route: app/(protected)/seller/dashboard/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 * - Sharp 0px architectural cards (border-ink-faint) paired with 999px pill primary CTAs
 */

export interface SellerDashboardPageProps {
  onNavigateHome?: () => void;
  onNavigateEscrowRoom?: (orderNumber: string) => void;
  onNavigateWallet?: () => void;
}

export default function SellerDashboardPage({
  onNavigateHome,
  onNavigateEscrowRoom,
  onNavigateWallet,
}: SellerDashboardPageProps) {
  const router = useRouter();
  const { isKYCVerified } = useAuth();
  const [orders, setOrders] = useState<BackendOrderDTO[] | null>(null);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [money, setMoney] = useState({ inEscrow: 0, onItsWay: 0, paidOut: 0 });

  useEffect(() => {
    let mounted = true;
    paymentsApi.getEarningsSummary().then((res) => {
      if (!mounted || !res.ok || !res.data) return;
      setMoney({
        inEscrow: res.data.pendingBalance ?? 0,
        onItsWay: res.data.availableBalance ?? 0,
        paidOut: res.data.totalPaidOut ?? 0,
      });
    });

    ordersApi.list("seller").then((res) => {
      if (!mounted) return;
      if (!res.ok || !res.data) {
        setOrdersError(res.error || "We couldn't load your orders. Please refresh to try again.");
        setOrders([]);
        return;
      }
      setOrdersError(null);
      setOrders(res.data.items ?? []);
    });

    return () => {
      mounted = false;
    };
  }, []);

  const sellerOrders: SellerOrderRecord[] = (orders ?? []).map(toSellerOrderRecord);
  const stats: SellerStatsData = {
    inEscrowNaira: money.inEscrow,
    onItsWayNaira: money.onItsWay,
    paidOutNaira: money.paidOut,
    // "created" is a checkout the buyer hasn't paid yet: still open.
    openOrders: (orders ?? []).filter((o) => ["created", ...OPEN_ESCROW_STATES].includes(stateOf(o))).length,
    completedOrders: (orders ?? []).filter((o) => ["completed", "released_manual"].includes(stateOf(o))).length,
  };

  const handleNavigateWallet = () => {
    if (onNavigateWallet) {
      onNavigateWallet();
      return;
    }
    router.push("/seller/wallet");
  };

  const handleNavigateEscrow = (orderNumber: string) => {
    if (onNavigateEscrowRoom) {
      onNavigateEscrowRoom(orderNumber);
      return;
    }
    router.push(`/escrow/${encodeURIComponent(orderNumber)}`);
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-8">
          {/* Top Bar */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-ink-faint">
            <div>
              <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em] mb-2">
                <Link
                  href="/marketplace"
                  onClick={onNavigateHome}
                  className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Marketplace</span>
                </Link>
                <span aria-hidden="true" className="text-ink/25">
                  /
                </span>
                <span className="font-bold text-ink">Merchant Desk</span>
              </div>
              <h1 className="font-primary text-3xl sm:text-4xl font-bold tracking-[-0.04em] text-ink uppercase">
                MERCHANT ESCROW CONSOLE<span className="text-accent-orange">.</span>
              </h1>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                Ship paid orders, follow buyers&apos; 48-hour checks, and see
                your payouts.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/seller/listings"
                className="h-10 px-4 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors inline-flex items-center gap-2 rounded-ui"
              >
                <LayoutList className="h-4 w-4 text-accent-orange" />
                <span>My listings</span>
              </Link>
              <button
                type="button"
                onClick={handleNavigateWallet}
                className="h-10 px-4 border border-ink/15 bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:border-ink transition-colors inline-flex items-center gap-2 rounded-ui"
              >
                <Wallet className="h-4 w-4 text-accent-orange" />
                <span>Wallet &amp; Payouts</span>
              </button>

              {isKYCVerified && (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3.5 py-1.5 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
                  <ShieldCheck className="h-3.5 w-3.5 text-trust" />
                  <span>ID Verified Seller</span>
                </div>
              )}
            </div>
          </div>

          {/* Quick Action Banner */}
          <QuickActionBanner
            onNewListing={() => router.push("/seller/post-gadget")}
            onOpenWallet={handleNavigateWallet}
          />

          {/* Stats Overview */}
          <SellerStatsOverview stats={stats} />

          {/* Orders */}
          {ordersError && (
            <div role="alert" className="border border-state-error/40 bg-state-error/10 p-4 text-xs text-state-error-strong rounded-card">
              {ordersError}
            </div>
          )}
          {orders === null ? (
            <p className="font-mono text-xs uppercase tracking-wider text-ink/55">Loading your orders…</p>
          ) : (
            <RecentOrdersTable
              orders={sellerOrders}
              onSelectOrder={handleNavigateEscrow}
              emptyMessage={
                <>
                  No orders yet. When someone buys one of your gadgets, it shows up here.{" "}
                  <Link href="/seller/post-gadget" className="font-bold text-ink underline">
                    Post a gadget
                  </Link>
                </>
              }
            />
          )}
        </div>
      </main>

      {/* Strategy 3: Compact Utility Bar for Dashboards */}
      <DashboardUtilityBar />
    </div>
  );
}

function stateOf(o: BackendOrderDTO): string {
  return (o.escrowState || o.status || "").toLowerCase();
}

const STATUS_OF: Record<string, SellerOrderRecord["status"]> = {
  created: "PENDING_PAYMENT",
  pending_payment: "PENDING_PAYMENT",
  funds_held: "FUNDED",
  in_transit: "SHIPPED",
  inspection_period: "INSPECTION",
  disputed: "DISPUTED",
  completed: "SETTLED",
  released_manual: "SETTLED",
  refunded: "REFUNDED",
  cancelled: "CANCELLED",
};

/** One of the seller's orders as a row of the orders table. */
function toSellerOrderRecord(o: BackendOrderDTO): SellerOrderRecord {
  const listing = o.listing;
  const status = STATUS_OF[stateOf(o)] ?? "PENDING_PAYMENT";
  const created = o.createdAt || o.created_at;
  const inspectionEnds = o.inspectionExpiresAt || o.inspection_expires_at;
  return {
    id: o.id,
    orderNumber: o.id.slice(0, 8).toUpperCase(),
    gadgetTitle:
      [listing?.brand, listing?.model, listing?.storage].filter(Boolean).join(" ") ||
      o.listing_title ||
      "Gadget",
    condition: listing?.condition ?? "",
    buyerName: o.buyerName || "Buyer",
    amountNaira: Math.round(o.itemPrice ?? (o.amount_kobo ? o.amount_kobo / 100 : 0)),
    status,
    timeRemaining: status === "INSPECTION" && inspectionEnds ? timeLeft(inspectionEnds) : undefined,
    trackingNumber: o.trackingNumber || o.tracking_number || undefined,
    createdAt: created
      ? new Date(created).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })
      : "",
  };
}

/** "14h 20m left" until the inspection window closes. */
function timeLeft(iso: string): string | undefined {
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms)) return undefined;
  if (ms <= 0) return "CHECK ENDED";
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return `${hours}h ${minutes}m left`;
}

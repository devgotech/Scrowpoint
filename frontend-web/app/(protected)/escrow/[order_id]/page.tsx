"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Truck,
  XCircle,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { EscrowStatusBar } from "@/components/EscrowStatusBar";
import {
  EscrowTrackerStepper,
  type EscrowState,
} from "@/components/EscrowTrackerStepper";
import {
  OrderSummaryCard,
  type EscrowOrderData,
} from "@/components/escrow/OrderSummaryCard";
import { ChatMessageList } from "@/components/escrow/ChatMessageList";
import { EvidenceUploadForm } from "@/components/escrow/EvidenceUploadForm";
import { ShipOrderForm } from "@/components/escrow/ShipOrderForm";
import { DeviceCheckPanel } from "@/components/escrow/DeviceCheckPanel";
import { OrderReviewPanel } from "@/components/reviews/Reviews";
import { useAuth } from "@/components/providers/AuthContext";
import { paymentsApi } from "@/lib/api";
import { ordersApi, type BackendOrderDTO, type DeliveryMethod, type ParkDeliveryDTO } from "@/lib/api";

/**
 * Screen 7: The Active Escrow Room & P2P Ledger (Phase 3 §1, §2, §3)
 * Route: app/(protected)/escrow/[order_id]/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4) canvas, Deep Carbon Ink (#111113), Vermilion Orange (#FF5A25)
 * - Sharp 0px architectural cards (border-ink-faint bg-surface)
 * - 999px pill primary CTAs (.btn-primary / rounded-full)
 * - Friendly, welcoming Trade Conversation & Milestone stream
 */

export interface EscrowRoomPageProps {
  orderId?: string;
  onNavigateHome?: () => void;
  onNavigateDisputes?: () => void;
}

export default function EscrowRoomPage({
  orderId: providedOrderId,
  onNavigateHome,
  onNavigateDisputes,
}: EscrowRoomPageProps) {
  const routeParams = useParams<{ order_id?: string }>();
  const orderId = providedOrderId ?? routeParams.order_id ?? "";
  const [order, setOrder] = useState<BackendOrderDTO | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currentState, setCurrentState] = useState<EscrowState>("pending_payment");
  const [isDisputeModalOpen, setIsDisputeModalOpen] = useState(false);
  const [disputeMode, setDisputeMode] = useState<"problem" | "not_received">("problem");
  const [isSettledModalOpen, setIsSettledModalOpen] = useState(false);
  const [confirmingRelease, setConfirmingRelease] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [liveWaybill, setLiveWaybill] = useState<string>("");
  const [liveCourier, setLiveCourier] = useState<string>("");
  const [livePark, setLivePark] = useState<ParkDeliveryDTO | null>(null);
  const deliveryMethod: DeliveryMethod = order?.fulfillmentMethod ?? "shipping";
  const { userId } = useAuth();
  const sellerId = order?.listing?.sellerId ?? order?.seller_id ?? null;
  // Only the listing's seller ships; everyone else sees the buyer's desk.
  const isSeller = Boolean(userId && sellerId && userId === sellerId);

  const applyOrder = (next: BackendOrderDTO) => {
    setOrder(next);
    // A loaded order shows only its own tracking (none until it ships).
    setLiveWaybill(next.trackingNumber || next.tracking_number || "");
    setLiveCourier(next.trackingCarrier || next.courier_name || "");
    setLivePark(next.park ?? null);
    setCurrentState(escrowStateOf(next.escrowState || next.status || ""));
  };

  // Bumped to reload the order after a step elsewhere on the page.
  const [orderVersion, setOrderVersion] = useState(0);

  // Paying: the buyer's way to pay (or pay again) for an unpaid order, and to
  // ask Paystack about a payment it hasn't told us about yet.
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnedFromPaystack = searchParams.get("payment") === "complete";
  const [paymentStep, setPaymentStep] = useState<"idle" | "checking" | "redirecting">(
    returnedFromPaystack ? "checking" : "idle"
  );
  const [paymentNote, setPaymentNote] = useState<string | null>(null);

  const checkPayment = () => {
    setPaymentStep("checking");
    setPaymentNote(null);
    void verifyPayment(1);
  };

  // Sets state only after Paystack answers, so the return effect can call it.
  const verifyPayment = async (attempts: number) => {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const res = await paymentsApi.verifyPaystack({ order_id: orderId });
      if (res.ok) {
        setPaymentStep("idle");
        setOrderVersion((v) => v + 1);
        return;
      }
      if (res.status !== 409) {
        setPaymentStep("idle");
        setPaymentNote(res.error || "We couldn't reach Paystack to check your payment. Please try again.");
        return;
      }
      // Card payments confirm in seconds; transfers can take a little longer.
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 4000));
    }
    setPaymentStep("idle");
    setPaymentNote(
      "Paystack hasn't confirmed a payment for this order yet. If you paid by bank transfer it can take a few minutes; check again shortly. If you didn't finish paying, pay now."
    );
  };

  const payNow = async () => {
    setPaymentStep("redirecting");
    setPaymentNote(null);
    const res = await paymentsApi.initializePaystack({ order_id: orderId });
    if (!res.ok || !res.data?.authorization_url) {
      setPaymentStep("idle");
      if (res.status === 409) setOrderVersion((v) => v + 1);
      setPaymentNote(
        res.status !== 409
          ? res.error || "We couldn't open Paystack. Nothing has been charged; please try again."
          : res.error?.includes("cancelled")
          ? "This order was cancelled, so it can't be paid. Go back to the gadget to start a new order."
          : res.error?.includes("already been paid")
          ? "This order has already been paid."
          : "This checkout has expired. Go back to the gadget and start a new checkout."
      );
      return;
    }
    window.location.assign(res.data.authorization_url);
  };

  // Cancelling: the buyer can drop an order they haven't paid for, which puts
  // the listing back on sale. The server asks Paystack first, so a payment
  // that's on its way funds the order instead of being lost.
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelOrder = async () => {
    setCancelling(true);
    setPaymentNote(null);
    const res = await ordersApi.cancel(orderId);
    setCancelling(false);
    setConfirmingCancel(false);
    if (res.ok && res.data) {
      applyOrder({ ...order, ...res.data, listing: res.data.listing ?? order?.listing } as BackendOrderDTO);
      return;
    }
    // 409: it was paid after all (now funded) or has already ended.
    if (res.status === 409) setOrderVersion((v) => v + 1);
    setPaymentNote(res.error || "We couldn't cancel this order. Please try again.");
  };

  // Paystack sends the buyer back here with ?payment=complete. Ask Paystack
  // straight away rather than waiting for its webhook, then drop the flag so a
  // reload doesn't check again.
  useEffect(() => {
    if (!orderId || !returnedFromPaystack) return;
    router.replace(`/escrow/${encodeURIComponent(orderId)}`, { scroll: false });
    void verifyPayment(4);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, returnedFromPaystack]);

  useEffect(() => {
    if (!orderId) return;
    let mounted = true;
    ordersApi.getById(orderId).then((res) => {
      if (!mounted) return;
      if (!res.ok || !res.data) {
        setLoadError(res.error || "We couldn't find this trade.");
        return;
      }
      setLoadError(null);
      applyOrder(res.data);
    });
    return () => {
      mounted = false;
    };
  }, [orderId, orderVersion]);

  const listing = order?.listing;
  const amount = order?.itemPrice ?? 0;
  const sellerName = listing?.seller?.displayName || "the seller";
  const naira = (value: number) => `₦${value.toLocaleString("en-NG")}`;
  const inspectionEnds = order?.inspectionExpiresAt ?? null;
  const inspectionEndsLabel = inspectionEnds
    ? new Date(inspectionEnds).toLocaleString("en-NG", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })
    : "";

  // Paid steps have no recorded time of their own, so they show none.
  const stepTimes = useMemo(
    () => ({
      shipped: order?.shippedAt,
      delivered: order?.deliveredAt,
      completed: order?.completedAt,
    }),
    [order?.shippedAt, order?.deliveredAt, order?.completedAt]
  );
  // Once settled, say what really happened to the seller's money: the payout
  // may still be waiting for a bank account, or on its way. Only the seller
  // sees their own payout; the buyer is told it's the seller's to receive.
  const settled = currentState === "completed" || currentState === "released_manual";
  const [payoutNote, setPayoutNote] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!settled || !isSeller || !orderId) return;
    let mounted = true;
    paymentsApi.listPayouts().then((res) => {
      if (!mounted || !res.ok || !Array.isArray(res.data)) return;
      const payout = res.data.find((p) => p.orderId === orderId);
      if (!payout) {
        setPayoutNote("The order is complete. Your payout is being prepared.");
        return;
      }
      const to = payout.account ? ` to ${payout.account}` : " to your bank account";
      switch (payout.status) {
        case "completed":
          setPayoutNote(`The order is complete. Your payout was sent${to}.`);
          break;
        case "processing":
          setPayoutNote(`The order is complete. Your payout is on its way${to}.`);
          break;
        case "held":
        case "failed":
          setPayoutNote(
            `The order is complete, but your payout hasn't been sent. ${
              payout.failureReason || "See your wallet for what to do."
            }`
          );
          break;
        default:
          setPayoutNote(`The order is complete. Your payout will be sent${to} shortly.`);
      }
    });
    return () => {
      mounted = false;
    };
  }, [settled, isSeller, orderId, orderVersion]);
  const settledNote = settled
    ? isSeller
      ? payoutNote
      : "You confirmed receipt. The seller is paid from escrow."
    : undefined;

  // An unpaid order is cancelled 24 hours after it was placed.
  const createdAt = order?.createdAt ?? order?.created_at;
  const paymentDeadline = createdAt
    ? new Date(Date.parse(createdAt) + 24 * 60 * 60 * 1000).toISOString()
    : null;
  const cancelledByBuyer = order?.cancelReason === "buyer_cancelled";
  const lateRefund = order?.buyerRefundAmount ?? 0;
  const listingId = order?.listingId ?? order?.listing_id ?? "";

  const orderData: EscrowOrderData = {
    orderId: orderId.slice(0, 8).toUpperCase(),
    gadgetId: listingId,
    gadgetTitle:
      [listing?.brand, listing?.model, listing?.storage].filter(Boolean).join(" ") ||
      order?.listing_title ||
      "Your gadget",
    gadgetImage: listing?.media?.find((m) => m.mediaType !== "video")?.mediaUrl ?? "",
    condition: listing?.condition ?? "",
    amount,
    escrowFee: order?.platformFee ?? 0,
    feeBeforeDiscount: order?.feeBeforeDiscount,
    feeDiscount: order?.feeDiscount,
    feeDiscountKind: order?.feeDiscountKind,
    feeCreditUsed: order?.feeCreditUsed,
    logisticsFee: order?.gatewayFee ?? 0,
    deliveryFee: order?.deliveryFee ?? 0,
    totalDeposit: order?.totalAmount ?? 0,
    buyerName: order?.buyerName || "Buyer",
    sellerName: listing?.seller?.displayName || "Seller",
    status:
      currentState === "disputed"
        ? "DISPUTED"
        : currentState === "completed" || currentState === "released_manual"
        ? "SETTLED"
        : currentState === "refunded"
        ? "REFUNDED"
        : currentState === "in_transit"
        ? "SHIPPED"
        : currentState === "funds_held"
        ? "FUNDED"
        : currentState === "pending_payment"
        ? "PENDING_PAYMENT"
        : currentState === "cancelled"
        ? "CANCELLED"
        : "DELIVERED",
    courierWaybill: liveWaybill || undefined,
    courierPartner: liveCourier || undefined,
    viewerRole: isSeller ? "seller" : "buyer",
    sellerPayoutAmount: order?.sellerPayoutAmount,
    buyerRefundAmount: order?.buyerRefundAmount,
  };

  const runBuyerStep = async (
    step: (id: string) => ReturnType<typeof ordersApi.markReceived>,
    after?: () => void
  ) => {
    setBusy(true);
    setActionError(null);
    const res = await step(orderId);
    setBusy(false);
    if (!res.ok || !res.data) {
      setActionError(res.error || "That didn't go through. Please try again.");
      return;
    }
    // Keep the listing details from the first load; the step returns the order alone.
    applyOrder({ ...order, ...res.data, listing: res.data.listing ?? order?.listing } as BackendOrderDTO);
    after?.();
  };

  const handleMarkReceived = () => runBuyerStep(ordersApi.markReceived);

  const handleReleaseFunds = () =>
    runBuyerStep(ordersApi.release, () => {
      setConfirmingRelease(false);
      setIsSettledModalOpen(true);
    });

  const openDispute = (mode: "problem" | "not_received") => {
    setDisputeMode(mode);
    setIsDisputeModalOpen(true);
  };

  const handleDisputeSubmitted = () => {
    setCurrentState("disputed");
  };

  const handleShipped = (shipment: { carrier: string; trackingNumber: string; park?: ParkDeliveryDTO }) => {
    setLiveCourier(shipment.carrier);
    setLiveWaybill(shipment.trackingNumber);
    setLivePark(shipment.park ?? null);
    setCurrentState("in_transit");
  };

  const payOnCollection = order?.deliveryFeeMode === "on_collection";
  const shipmentDetails = livePark ? (
    <div className="border border-ink-faint bg-paper p-3 space-y-1.5 rounded-card">
      <div className="flex items-center gap-2 text-xs font-bold text-ink">
        <Truck className="h-4 w-4 text-ink" />
        <span>Sent through a park</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-secondary text-xs text-ink/75">
        <dt>From</dt>
        <dd className="font-bold text-ink">{livePark.departPark}</dd>
        <dt>Collect at</dt>
        <dd className="font-bold text-ink">{livePark.arrivalPark}</dd>
        <dt>Driver</dt>
        <dd className="font-bold text-ink">{livePark.driverName}</dd>
        <dt>Driver&apos;s phone</dt>
        <dd>
          <a href={`tel:${livePark.driverPhone}`} className="font-mono font-bold text-ink underline underline-offset-2">
            {livePark.driverPhone}
          </a>
        </dd>
        {liveWaybill && (
          <>
            <dt>Waybill</dt>
            <dd className="font-mono font-bold text-ink break-all">{liveWaybill}</dd>
          </>
        )}
      </dl>
      {payOnCollection && !isSeller && (
        <p className="font-secondary text-meta text-ink/65">Pay the driver or park for delivery when you collect it.</p>
      )}
    </div>
  ) : deliveryMethod === "local_handoff" && currentState !== "funds_held" && currentState !== "pending_payment" ? (
    <div className="border border-ink-faint bg-paper p-3 space-y-1 rounded-card">
      <div className="flex items-center gap-2 text-xs font-bold text-ink">
        <Truck className="h-4 w-4 text-ink" />
        <span>The seller says they&apos;ve handed it over in person</span>
      </div>
      <p className="font-secondary text-xs text-ink/75">Only confirm below if you&apos;re holding the phone.</p>
    </div>
  ) : liveWaybill ? (
    <div className="border border-ink-faint bg-paper p-3 space-y-1 rounded-card">
      <div className="flex items-center gap-2 text-xs font-bold text-ink">
        <Truck className="h-4 w-4 text-ink" />
        <span>Shipped with {liveCourier || "the courier"}</span>
      </div>
      <p className="font-secondary text-xs text-ink/75">
        Tracking number{" "}
        <span className="font-mono font-bold text-ink break-all">{liveWaybill}</span>
      </p>
    </div>
  ) : null;

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      {/* 1. Global Navbar */}
      <Navbar />

      {/* 2. Micro Escrow Status Bar Locked to Viewport Top */}
      <EscrowStatusBar
        orderId={orderId}
        orderShortId={orderData.orderId}
        state={
          currentState === "disputed"
            ? "DISPUTED"
            : currentState === "funds_held"
            ? "FUNDS_HELD"
            : currentState === "in_transit"
            ? "IN_TRANSIT"
            : currentState === "pending_payment"
            ? "PENDING_PAYMENT"
            : currentState === "cancelled"
            ? "CANCELLED"
            : currentState === "completed" || currentState === "released_manual"
            ? "COMPLETED"
            : currentState === "refunded"
            ? "REFUNDED"
            : "INSPECTION_PERIOD"
        }
        deadline={
          currentState === "inspection_period"
            ? inspectionEnds
            : currentState === "pending_payment"
            ? paymentDeadline
            : null
        }
        itemTitle={orderData.gadgetTitle}
      />

      <main className="flex-1 w-full pb-8 pt-16 sm:pb-10 sm:pt-20">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-8">
          {/* Top Breadcrumb & Interactive Stage Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-ink-faint">
            <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em]">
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
              <span className="font-bold text-ink">
                Active Escrow Room ({orderData.orderId})
              </span>
            </div>
          </div>

          {loadError ? (
            <div role="alert" className="border border-state-error/40 bg-state-error/10 p-4 text-xs text-state-error-strong rounded-card">
              {loadError}
            </div>
          ) : !order ? (
            <p className="font-mono text-xs uppercase tracking-wider text-ink/55">Loading your trade…</p>
          ) : (
          <>
          {/* 3. Escrow Tracker Stepper (5-step timeline); none for a cancelled order */}
          {currentState !== "cancelled" && (
          <EscrowTrackerStepper
            currentState={currentState}
            trackingNumber={orderData.courierWaybill}
            courierName={orderData.courierPartner}
            orderNumber={orderData.orderId}
            times={stepTimes}
            settledNote={settledNote}
          />
          )}

          {/* 4. Active Escrow Room Workspace: Dual Columns */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* ===============================================================
                LEFT COLUMN: ORDER SNAPSHOT & ACTION ENGINE (5 Cols)
                =============================================================== */}
            <div className="lg:col-span-5 space-y-6">
              {/* Order Summary Card */}
              <OrderSummaryCard order={orderData} />

              {/* Rating the seller once the trade has ended */}
              <OrderReviewPanel orderId={orderId} isSeller={isSeller} refreshKey={currentState} />

              {/* Seller Shipping Desk: add courier & tracking once paid */}
              {isSeller && (
                <div className="border border-ink-faint bg-surface p-6 space-y-5 rounded-card">
                  <div className="flex items-center gap-2.5 pb-3.5 border-b border-ink-faint">
                    <div className="flex h-8 w-8 items-center justify-center bg-ink text-white">
                      <Truck className="h-4 w-4 text-accent-orange" />
                    </div>
                    <div>
                      <span className="font-primary text-sm font-bold tracking-[-0.02em] text-ink block">
                        Seller Shipping Desk
                      </span>
                      <span className="font-mono text-caption uppercase tracking-wider text-ink/60">
                        Courier &amp; Tracking
                      </span>
                    </div>
                  </div>
                  {currentState === "funds_held" ? (
                    <ShipOrderForm
                      orderId={orderId}
                      method={deliveryMethod}
                      listingImeiLast4={listing?.imeiLast4}
                      onShipped={handleShipped}
                    />
                  ) : currentState === "pending_payment" ? (
                    <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                      Wait for the buyer&apos;s payment to be held in escrow before
                      you send the gadget. If they don&apos;t pay within 24 hours of
                      ordering, the order is cancelled and your listing goes back on sale.
                    </p>
                  ) : currentState === "cancelled" ? (
                    <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                      {cancelledByBuyer
                        ? "The buyer cancelled this order before paying."
                        : "The buyer didn't pay within 24 hours, so this order was cancelled."}{" "}
                      Nothing was paid and there&apos;s nothing to ship. Your listing is back on sale.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {shipmentDetails}
                      <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                        {currentState === "in_transit"
                          ? "The buyer has the tracking. Your payout is released once they confirm the gadget arrived and passes inspection."
                          : currentState === "completed"
                          ? `This trade is settled. Your payout is sent to your bank automatically; follow it on your wallet.`
                          : currentState === "disputed"
                          ? "The buyer reported a problem. Respond and follow the return under Device Check below."
                          : `The buyer has the gadget and is checking it. If they don't report a problem by ${inspectionEndsLabel}, you're paid automatically.`}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Action Engine: Release Funds or Report Issue */}
              {!isSeller && (
              <div className="border border-ink-faint bg-surface p-6 space-y-5 rounded-card">
                <div className="flex items-center justify-between pb-3.5 border-b border-ink-faint">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center bg-ink text-white">
                      <Scale className="h-4 w-4 text-accent-orange" />
                    </div>
                    <div>
                      <span className="font-primary text-sm font-bold tracking-[-0.02em] text-ink block">
                        Buyer Decision Desk
                      </span>
                      <span className="font-mono text-caption uppercase tracking-wider text-ink/60">
                        48-Hour Home Inspection Decision
                      </span>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-trust-strong/10 px-2.5 py-0.5 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
                    <ShieldCheck className="h-3 w-3 text-trust" />
                    <span>Protected</span>
                  </span>
                </div>

                {currentState === "completed" ? (
                  <div className="border border-trust-strong/30 bg-trust/10 p-4 text-center space-y-2">
                    <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-trust-strong">
                      <CheckCircle2 className="h-4 w-4 text-trust-strong" />
                      <span>Escrow Trade Successfully Settled</span>
                    </div>
                    <p className="font-secondary text-xs text-ink/80">
                      <span className="font-mono font-bold">{naira(amount)}</span>{" "}
                      has been released to {sellerName}.
                    </p>
                  </div>
                ) : currentState === "disputed" ? (
                  <div className="border border-state-error/40 bg-state-error/10 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-state-error-strong">
                      <ShieldAlert className="h-4 w-4 text-state-error-strong" />
                      <span>Dispute open: the payment stays held</span>
                    </div>
                    <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                      Your <span className="font-mono font-bold">{naira(order?.totalAmount ?? 0)}</span>{" "}
                      payment stays held by Scrowpoint while a mediator reviews
                      the evidence. Nothing is released or refunded until they decide.
                    </p>
                    <button
                      type="button"
                        onClick={() => {
                          if (onNavigateDisputes) {
                            onNavigateDisputes();
                            return;
                          }
                          window.dispatchEvent(new CustomEvent("sp_open_live_chat"));
                        }}
                      className="w-full h-10 border border-state-error-strong bg-surface text-xs font-mono uppercase tracking-wider font-bold text-state-error-strong hover:bg-state-error-strong hover:text-white transition-colors rounded-ui"
                    >
                      {onNavigateDisputes
                        ? "View Arbitration Case File"
                        : "Contact Support About Case"}
                    </button>
                  </div>
                ) : currentState === "pending_payment" ? (
                  <div className="border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
                    <div className="flex items-center gap-2 text-xs font-bold text-ink">
                      <CreditCard className="h-4 w-4 text-ink" />
                      <span>
                        {paymentStep === "checking" ? "Checking your payment with Paystack…" : "Waiting for your payment"}
                      </span>
                    </div>
                    <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                      Nothing is held for this order yet, and the seller won&apos;t ship until it is.
                      Pay {order?.totalAmount ? naira(order.totalAmount) : "the total"} with Paystack
                      {(order?.gatewayFee ?? 0) > 0
                        ? ` (this includes the ${naira(order?.gatewayFee ?? 0)} Paystack processing fee)`
                        : ""}
                      ; we hold it until you&apos;ve received and inspected the gadget.
                    </p>
                    {paymentNote && (
                      <p role="status" className="font-secondary text-xs text-state-warning-strong leading-relaxed">
                        {paymentNote}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={payNow}
                        disabled={paymentStep !== "idle"}
                        className="btn-primary inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold disabled:opacity-50"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        {paymentStep === "redirecting" ? "Opening Paystack…" : "Pay now"}
                      </button>
                      <button
                        type="button"
                        onClick={checkPayment}
                        disabled={paymentStep !== "idle"}
                        className="inline-flex items-center gap-2 rounded-full border border-ink px-4 py-2 text-xs font-bold text-ink disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${paymentStep === "checking" ? "animate-spin" : ""}`} />
                        I&apos;ve paid, check again
                      </button>
                    </div>
                    <div className="border-t border-ink-faint pt-3">
                      {confirmingCancel ? (
                        <div className="space-y-2">
                          <p className="font-secondary text-xs text-ink/80 leading-relaxed">
                            Cancel this order? You won&apos;t be charged, and the gadget goes back on
                            sale for anyone to buy. We check with Paystack first: if a payment has
                            already gone through, the order stays and your money is held in escrow.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={cancelOrder}
                              disabled={cancelling}
                              className="inline-flex items-center gap-2 rounded-full border border-state-error-strong px-4 py-2 text-xs font-bold text-state-error-strong hover:bg-state-error-strong hover:text-white transition-colors disabled:opacity-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              {cancelling ? "Cancelling…" : "Yes, cancel order"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingCancel(false)}
                              disabled={cancelling}
                              className="inline-flex items-center rounded-full px-4 py-2 text-xs font-bold text-ink/75 hover:text-ink disabled:opacity-50"
                            >
                              Keep order
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="font-secondary text-xs text-ink/65 leading-relaxed">
                          Changed your mind?{" "}
                          <button
                            type="button"
                            onClick={() => setConfirmingCancel(true)}
                            disabled={paymentStep !== "idle"}
                            className="font-bold text-ink underline underline-offset-2 hover:text-state-error-strong disabled:opacity-50"
                          >
                            Cancel this order
                          </button>
                          . Unpaid orders are cancelled automatically after 24 hours.
                        </p>
                      )}
                    </div>
                  </div>
                ) : currentState === "cancelled" ? (
                  <div className="border border-ink-faint bg-paper p-4 space-y-3 rounded-card">
                    <div className="flex items-center gap-2 text-xs font-bold text-ink">
                      <XCircle className="h-4 w-4 text-ink/70" />
                      <span>This order was cancelled</span>
                    </div>
                    <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                      {cancelledByBuyer
                        ? "You cancelled it before paying."
                        : "We didn't receive a payment within 24 hours, so we cancelled it."}{" "}
                      {lateRefund > 0
                        ? `A payment of ${naira(lateRefund)} reached us after it was cancelled, so we're refunding all of it to the card or account you paid with. Card refunds can take 5 to 10 working days to show.`
                        : "Nothing was charged."}
                    </p>
                    {listingId && (
                      <Link
                        href={`/gadget/${encodeURIComponent(listingId)}`}
                        className="inline-flex items-center gap-2 rounded-full border border-ink px-4 py-2 text-xs font-bold text-ink"
                      >
                        View the gadget
                      </Link>
                    )}
                  </div>
                ) : currentState === "funds_held" ? (
                  <div className="border border-ink-faint bg-paper p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-ink">
                      <Truck className="h-4 w-4 text-ink" />
                      <span>Waiting for the seller to ship</span>
                    </div>
                    <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                      {deliveryMethod === "park"
                        ? "Your payment is held safely in escrow. You'll see the arrival park and the driver's name and phone number here, and by email, as soon as the seller sends it."
                        : deliveryMethod === "local_handoff"
                        ? "Your payment is held safely in escrow. Arrange where to meet in the trade chat, and only confirm you have it once you're holding the phone."
                        : "Your payment is held safely in escrow. You'll see the courier and tracking number here, and by email, as soon as the seller ships."}
                    </p>
                  </div>
                ) : currentState === "in_transit" ? (
                  <div className="space-y-4">
                    {shipmentDetails}
                    <div>
                      <button
                        type="button"
                        onClick={handleMarkReceived}
                        disabled={busy}
                        className="btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4 text-trust" />
                        <span>
                          {busy
                            ? "Saving…"
                            : deliveryMethod === "park"
                            ? "I've Collected It"
                            : deliveryMethod === "local_handoff"
                            ? "I Have It"
                            : "I've Received It"}
                        </span>
                      </button>
                      <p className="font-secondary text-meta text-ink/65 text-center mt-2">
                        Starts your 48 hours to check it. Your money stays
                        locked until you&apos;re happy.
                      </p>
                    </div>
                    <div className="pt-2 border-t border-ink/10">
                      <button
                        type="button"
                        onClick={() => openDispute("not_received")}
                        className="w-full h-11 border border-ink-faint bg-surface hover:bg-paper text-ink text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2"
                      >
                        <AlertTriangle className="h-4 w-4 text-state-warning-strong" />
                        <span>It Hasn&apos;t Arrived</span>
                      </button>
                      <p className="font-secondary text-meta text-ink/60 text-center mt-1.5">
                        Keeps the payment held and asks the seller for proof of
                        delivery.
                      </p>
                    </div>
                  </div>
                ) : currentState === "refunded" ? (
                  <div className="border border-ink-faint bg-paper p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-ink">
                      <CheckCircle2 className="h-4 w-4 text-ink" />
                      <span>Refunded</span>
                    </div>
                    <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                      This trade was refunded to you.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {shipmentDetails}
                    {inspectionEndsLabel && (
                      <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                        Check it by{" "}
                        <span className="font-bold text-ink">{inspectionEndsLabel}</span>.
                        If you don&apos;t report a problem by then, {sellerName}{" "}
                        is paid automatically.
                      </p>
                    )}
                    {/* Primary Pill CTA: Approve & Release Funds */}
                    {confirmingRelease ? (
                      <div className="border border-ink bg-paper p-4 space-y-3 rounded-card">
                        <p className="font-secondary text-xs text-ink leading-relaxed">
                          Release{" "}
                          <span className="font-mono font-bold">{naira(amount)}</span>{" "}
                          to {sellerName}? This can&apos;t be undone, and you
                          won&apos;t be able to report a problem afterwards.
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmingRelease(false)}
                            disabled={busy}
                            className="flex-1 h-11 rounded-full border border-ink-faint bg-surface text-xs font-mono uppercase tracking-wider font-bold text-ink hover:bg-paper transition-colors"
                          >
                            Not Yet
                          </button>
                          <button
                            type="button"
                            onClick={handleReleaseFunds}
                            disabled={busy}
                            className="flex-1 h-11 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors disabled:opacity-60"
                          >
                            {busy ? "Releasing…" : "Yes, Release"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <button
                          type="button"
                          onClick={() => setConfirmingRelease(true)}
                          className="btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2"
                        >
                          <CheckCircle2 className="h-4 w-4 text-trust" />
                          <span>Everything Works — Release Payment</span>
                        </button>
                        <p className="font-secondary text-meta text-ink/65 text-center mt-2">
                          Pays{" "}
                          <span className="font-mono font-bold text-ink">{naira(amount)}</span>{" "}
                          to {sellerName} now.
                        </p>
                      </div>
                    )}

                    {/* Secondary Warning Button: Report Hardware Issue */}
                    <div className="pt-2 border-t border-ink/10">
                      <button
                        type="button"
                        onClick={() => openDispute("problem")}
                        className="w-full h-11 border border-state-warning bg-state-warning/15 hover:bg-state-warning/25 text-state-warning-strong text-xs font-mono uppercase tracking-wider font-bold transition-colors flex items-center justify-center gap-2"
                      >
                        <AlertTriangle className="h-4 w-4 text-state-warning-strong" />
                        <span>Something&apos;s Wrong — Pause &amp; Report</span>
                      </button>
                      <p className="font-secondary text-meta text-ink/60 text-center mt-1.5">
                        Pauses the 48-hour timer and keeps your money locked
                        until resolved.
                      </p>
                    </div>
                  </div>
                )}
                {actionError && (
                  <p role="alert" className="text-xs text-state-error-strong">
                    {actionError}
                  </p>
                )}
              </div>
              )}

              {/* Device check: IMEI at listing and packing, photos, and returns */}
              <DeviceCheckPanel
                orderId={orderId}
                refreshKey={`${currentState}:${liveWaybill}`}
                onOrderChanged={() => setOrderVersion((n) => n + 1)}
              />
            </div>

            {/* ===============================================================
                RIGHT COLUMN: FRIENDLY P2P TRADE CONVERSATION (7 Cols)
                =============================================================== */}
            <div className="lg:col-span-7">
              <ChatMessageList
                orderId={orderId}
                orderLabel={orderData.orderId}
                isDisputed={currentState === "disputed"}
                buyerName={orderData.buyerName}
                sellerName={orderData.sellerName}
                viewerRole={isSeller ? "seller" : "buyer"}
                viewerId={userId}
                heldAmountLabel={order?.totalAmount ? naira(order.totalAmount) : undefined}
                onOpenEvidenceModal={() => openDispute("problem")}
              />
            </div>
          </div>
          </>
          )}
        </div>
      </main>

      {/* Dispute Modal */}
      <EvidenceUploadForm
        orderId={orderId}
        orderAmount={orderData.totalDeposit}
        isOpen={isDisputeModalOpen}
        onClose={() => setIsDisputeModalOpen(false)}
        onSubmitDispute={handleDisputeSubmitted}
        mode={disputeMode}
      />

      {/* Success Payout Modal */}
      {isSettledModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/75 backdrop-blur-xs animate-in fade-in"
        >
          <div className="w-full max-w-md border border-ink bg-surface p-6 sm:p-8 text-center space-y-5 rounded-card">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-trust-strong/10 border border-trust-strong/25 text-trust-strong">
              <CheckCircle2 className="h-6 w-6 text-trust-strong" />
            </div>
            <div className="space-y-1.5">
              <span className="inline-flex items-center rounded-full bg-trust-strong/10 px-3 py-0.5 font-mono text-caption font-bold uppercase tracking-widest text-trust-strong">
                Escrow Settlement Complete
              </span>
              <h3 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                Payment Released<span className="text-accent-orange">.</span>
              </h3>
            </div>
            <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed">
              You confirmed the gadget passed your inspection.{" "}
              <span className="font-mono font-bold text-ink">
                {naira(amount)}
              </span>{" "}
              has been released to {sellerName}. Your receipt is on its way
              to your email.
            </p>
            <button
              type="button"
              onClick={() => setIsSettledModalOpen(false)}
              className="btn-primary w-full h-11 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Strategy 3: Compact Utility Bar for Active Escrow Workspace */}
      <DashboardUtilityBar />
    </div>
  );
}

/** Maps the API's escrow state to the room's stage. */
function escrowStateOf(raw: string): EscrowState {
  switch (raw.toLowerCase()) {
    case "funds_held":
    case "funded":
      return "funds_held";
    case "in_transit":
    case "shipped":
      return "in_transit";
    case "inspection_period":
    case "delivered":
      return "inspection_period";
    case "disputed":
      return "disputed";
    case "completed":
    case "settled":
    case "released_manual":
      return "completed";
    case "refunded":
      return "refunded";
    case "cancelled":
      return "cancelled";
    default:
      return "pending_payment";
  }
}

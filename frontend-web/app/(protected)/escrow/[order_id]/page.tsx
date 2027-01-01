"use client";

import { cn } from "@/lib/utils";
import { HIDE_ON_SCROLL, useHideOnScroll } from "@/lib/useHideOnScroll";
import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ChevronDown, MessagesSquare } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { DashboardUtilityBar } from "@/components/footers";
import { EscrowStatusBar } from "@/components/EscrowStatusBar";
import { EscrowTrackerStepper } from "@/components/EscrowTrackerStepper";
import { OrderSummaryCard, type EscrowOrderData } from "@/components/escrow/OrderSummaryCard";
import { ChatMessageList } from "@/components/escrow/ChatMessageList";
import { EvidenceUploadForm } from "@/components/escrow/EvidenceUploadForm";
import { DeviceCheckDetails } from "@/components/escrow/DeviceCheckDetails";
import { ListingSnapshot } from "@/components/escrow/ListingSnapshot";
import { NextStepCard } from "@/components/escrow/NextStepCard";
import { BuyerNextStep } from "@/components/escrow/BuyerNextStep";
import { SellerNextStep } from "@/components/escrow/SellerNextStep";
import { CourierPanel } from "@/components/escrow/CourierPanel";
import { DeliveryAddress } from "@/components/escrow/DeliveryAddress";
import { StaffOrderCard } from "@/components/escrow/StaffOrderCard";
import { nextAction } from "@/components/escrow/nextAction";
import { statusBarStateOf, useDeviceCheck, useEscrowOrder, useNow } from "@/components/escrow/useEscrowOrder";
import { usePaystackPayment } from "@/components/escrow/usePaystackPayment";
import { OrderReviewPanel } from "@/components/reviews/Reviews";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { LoadError } from "@/components/ui/states";
import { announceActivityChanged } from "@/components/providers/AccountActivityProvider";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ordersApi,
  type BackendOrderDTO,
  type DeliveryMethod,
  type ParkDeliveryDTO,
  type SellerCancelResultDTO,
} from "@/lib/api";

const naira = (amount: number) => `₦${amount.toLocaleString("en-NG")}`;

/** What the held money is made of, in words; only parts above zero, never a negative. */
function heldBreakdown(order?: BackendOrderDTO | null): string | undefined {
  if (!order?.totalAmount || !order.itemPrice) return undefined;
  const delivery = Math.max(0, order.deliveryFee ?? 0);
  const fees = Math.max(0, order.totalAmount - order.itemPrice - delivery);
  const parts = [`${naira(order.itemPrice)} for the item`];
  if (delivery > 0) parts.push(`${naira(delivery)} delivery`);
  if (fees > 0) parts.push(`${naira(fees)} fees`);
  return parts.length > 1 ? parts.join(", ") : undefined;
}

/**
 * The escrow room for one order. One Next step card says what happens now
 * and holds the only actions; the progress line, the order, the device
 * record and the chat sit around it.
 */

export interface EscrowRoomPageProps {
  orderId?: string;
  onNavigateHome?: () => void;
  onNavigateDisputes?: () => void;
}

export default function EscrowRoomPage({ orderId: providedOrderId }: EscrowRoomPageProps) {
  const routeParams = useParams<{ order_id?: string }>();
  const orderId = providedOrderId ?? routeParams.order_id ?? "";
  const room = useEscrowOrder(orderId);
  const { order, state, shipment, isSeller, viewer } = room;
  // Staff reading an order they aren't part of: nothing here changes it.
  const isStaff = viewer === "staff";
  const { check, reload: reloadCheck } = useDeviceCheck(orderId, `${state}:${shipment.waybill}:${room.version}`);
  const payment = usePaystackPayment(orderId, {
    onChanged: () => {
      room.reload();
      announceActivityChanged();
    },
    onOrder: (next) => {
      room.mergeOrder(next);
      announceActivityChanged();
    },
  });

  const [disputeMode, setDisputeMode] = useState<"problem" | "not_received" | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancelResult, setCancelResult] = useState<SellerCancelResultDTO | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isDesktop = useIsDesktop();
  const pillAway = useHideOnScroll();
  const now = useNow();
  const [chatOpen, setChatOpen] = useState(false);

  const listing = order?.listing;
  const method: DeliveryMethod = order?.fulfillmentMethod ?? "shipping";
  // The seller books the courier themselves (not courier via Scrowpoint), so
  // the buyer gave a delivery address for them.
  const sellerCourier = Boolean(order) && method === "shipping" && order?.deliveryFeeMode !== "courier";
  const shortId = orderId.slice(0, 8).toUpperCase();
  const itemName =
    [listing?.brand, listing?.model, listing?.storage].filter(Boolean).join(" ") || order?.listing_title || (isStaff ? "The gadget" : "Your gadget");
  const photo = listing?.media?.find((m) => m.mediaType !== "video")?.mediaUrl ?? "";
  const sellerName = listing?.seller?.displayName || "the seller";
  const buyerName = order?.buyerName || "the buyer";
  const createdAt = order?.createdAt ?? order?.created_at;
  // An unpaid order is cancelled 24 hours after it was placed.
  const paymentDeadline = createdAt ? new Date(Date.parse(createdAt) + 24 * 3_600_000).toISOString() : null;
  const inspectionEnds = order?.inspectionExpiresAt ?? null;
  const listingId = order?.listingId ?? order?.listing_id ?? "";
  const releaseAmount = order?.sellerPayoutAmount ?? (order?.itemPrice ?? 0) + (order?.deliveryFee ?? 0);

  // The courier Scrowpoint booked, for the Next step wording and the seller's steps.
  const courierStep = order?.courier
    ? { name: order.courier.courierName, bookingStatus: order.courier.bookingStatus, pickupFailed: Boolean(order.courier.pickupFailedAt) }
    : null;
  const action = nextAction({
    role: isSeller ? "seller" : "buyer",
    state,
    method,
    sellerName,
    buyerName,
    itemPrice: order?.itemPrice ?? 0,
    total: order?.totalAmount ?? 0,
    sellerAmount: releaseAmount,
    paymentDeadline,
    inspectionEnds,
    cancelledByBuyer: order?.cancelReason === "buyer_cancelled",
    sellerCancel:
      order?.cancelReason === "seller_cancelled"
        ? {
            reason: order.sellerCancelReason,
            note: order.sellerCancelNote,
            refund: order.buyerRefundAmount ?? order.totalAmount ?? 0,
            strikes: cancelResult
              ? { active: cancelResult.activeStrikes, limit: cancelResult.strikesToPause, paused: cancelResult.listingsPaused }
              : undefined,
          }
        : undefined,
    mutualCancel: order?.cancelReason === "mutual" ? { refund: order.buyerRefundAmount ?? order.totalAmount ?? 0 } : undefined,
    lateRefund: order?.buyerRefundAmount ?? 0,
    payoutNote: room.payoutNote,
    addBankNeeded: room.addBankNeeded,
    dispute: check?.dispute,
    shipBy: order?.shipBy,
    shipExtension: order?.shipExtension,
    shipCancel: order?.shipCancel,
    shipCancelRefund:
      order?.cancelReason === "ship_deadline_missed" ? order.buyerRefundAmount ?? order.totalAmount : undefined,
    courier: courierStep,
    now,
  });

  const stepTimes = useMemo(
    () => ({ shipped: order?.shippedAt, delivered: order?.deliveredAt, completed: order?.completedAt }),
    [order?.shippedAt, order?.deliveredAt, order?.completedAt]
  );

  const orderData: EscrowOrderData = {
    orderId: shortId,
    gadgetId: listingId,
    gadgetTitle: itemName,
    gadgetImage: photo,
    condition: listing?.condition ?? "",
    amount: order?.itemPrice ?? 0,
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
      state === "disputed"
        ? "DISPUTED"
        : state === "completed" || state === "released_manual"
        ? "SETTLED"
        : state === "refunded"
        ? "REFUNDED"
        : state === "in_transit"
        ? "SHIPPED"
        : state === "funds_held" || state === "cancel_pending"
        ? "FUNDED"
        : state === "pending_payment"
        ? "PENDING_PAYMENT"
        : state === "cancelled"
        ? "CANCELLED"
        : "DELIVERED",
    courierWaybill: shipment.waybill || undefined,
    courierPartner: shipment.courier || undefined,
    viewerRole: viewer,
    sellerPayoutAmount: order?.sellerPayoutAmount,
    buyerRefundAmount: order?.buyerRefundAmount,
  };

  /** After a step changes the stage, move focus to the new Next step. */
  const focusNextStep = () => requestAnimationFrame(() => headingRef.current?.focus());

  const markReceived = async () => {
    setBusy(true);
    setActionError(null);
    const res = await ordersApi.markReceived(orderId);
    setBusy(false);
    if (!res.ok || !res.data) {
      setActionError(res.error || "That didn't go through. Try again.");
      return;
    }
    room.mergeOrder(res.data);
    announceActivityChanged();
    focusNextStep();
  };

  const release = async () => {
    const res = await ordersApi.release(orderId);
    if (!res.ok || !res.data) throw new Error(res.error || "The payment wasn't released. Try again.");
    room.mergeOrder(res.data);
    announceActivityChanged();
    focusNextStep();
  };

  const shipped = (next: { carrier: string; trackingNumber: string; park?: ParkDeliveryDTO }) => {
    room.setShipment({ courier: next.carrier, waybill: next.trackingNumber, park: next.park ?? null });
    room.setState("in_transit");
    announceActivityChanged();
    focusNextStep();
  };

  /** A ship-by step (more time, cancel, proof, keep) returned the order. */
  const shipStepDone = (next: BackendOrderDTO) => {
    room.mergeOrder(next);
    announceActivityChanged();
    focusNextStep();
  };

  const sellerCancelled = (result: SellerCancelResultDTO) => {
    setCancelResult(result);
    room.mergeOrder(result.order);
    announceActivityChanged();
    focusNextStep();
  };

  const mutualCancelled = (next: BackendOrderDTO) => {
    room.mergeOrder(next);
    announceActivityChanged();
    focusNextStep();
  };

  const counterpart = isSeller ? orderData.buyerName : orderData.sellerName;
  const staffDeadline =
    state === "pending_payment" && paymentDeadline
      ? { label: "Cancelled automatically on", at: paymentDeadline }
      : state === "funds_held" && order?.shipBy
      ? { label: "The seller must send it by", at: order.shipBy }
      : state === "cancel_pending" && order?.shipCancel?.objectBy
      ? { label: "The buyer can keep the order until", at: order.shipCancel.objectBy }
      : state === "inspection_period" && inspectionEnds
      ? { label: "The buyer can report a problem until", at: inspectionEnds }
      : null;
  const chat = (sheet = false) => (
    <ChatMessageList
      orderId={orderId}
      orderLabel={shortId}
      isDisputed={state === "disputed"}
      isPaused={state === "disputed" && order?.chatPaused === true}
      buyerName={orderData.buyerName}
      sellerName={orderData.sellerName}
      viewerRole={viewer}
      viewerId={room.userId}
      stage={
        state === "pending_payment"
          ? "unpaid"
          : state === "funds_held" || state === "cancel_pending"
          ? "paid"
          : state === "in_transit"
          ? "on_the_way"
          : state === "inspection_period"
          ? "checking"
          : "done"
      }
      deliveryMethod={method}
      heldAmountLabel={order?.totalAmount ? naira(order.totalAmount) : undefined}
      heldBreakdown={heldBreakdown(order)}
      onOpenEvidenceModal={
        viewer === "buyer" && state === "inspection_period"
          ? () => {
              setChatOpen(false);
              setDisputeMode("problem");
            }
          : undefined
      }
      sheet={sheet}
      onClose={sheet ? () => setChatOpen(false) : undefined}
    />
  );

  const disputeChanged = () => {
    reloadCheck();
    room.reload();
    announceActivityChanged();
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />
      {order && (
      <EscrowStatusBar
        orderId={orderId}
        orderShortId={shortId}
        state={statusBarStateOf(state)}
        deadline={
          state === "inspection_period"
            ? inspectionEnds
            : state === "pending_payment"
            ? paymentDeadline
            : state === "cancel_pending"
            ? order.shipCancel?.objectBy ?? null
            : null
        }
        itemTitle={itemName}
        courierBooked={order.courier?.bookingStatus === "booked"}
      />
      )}

      <main className="w-full flex-1 pb-12 pt-16 sm:pt-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-8">
          <Link
            href={isStaff ? "/admin" : isSeller ? "/seller/dashboard" : "/escrow"}
            className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-ui px-2 text-sm text-ink-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {isStaff ? "Admin" : isSeller ? "Selling" : "Your orders"}
          </Link>

          {room.loadError ? (
            <LoadError className="mt-6" title="We couldn't load this order" description={room.loadError} onRetry={room.reload} />
          ) : !order ? (
            <div className="mt-6 space-y-4" aria-busy="true" aria-label="Loading the order">
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-64 w-full" />
            </div>
          ) : (
            <>
              <header className="mt-3 flex items-center gap-4">
                {photo && (
                  <MediaPhoto src={photo} widths={[128, 256]} sizes="64px" alt="" className="size-14 shrink-0 rounded-ui border border-ink/10 object-cover sm:size-16" />
                )}
                <div className="min-w-0">
                  <h1 className="font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] sm:text-3xl">{itemName}</h1>
                  <p className="mt-1 text-sm text-ink-medium">
                    Order {shortId} ·{" "}
                    {isStaff ? `${buyerName} bought from ${sellerName}` : isSeller ? `bought by ${buyerName}` : `sold by ${sellerName}`}
                  </p>
                </div>
              </header>

              <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
                <div className="space-y-6 lg:col-span-7">
                  {isStaff ? (
                    <StaffOrderCard
                      state={state}
                      buyerName={buyerName}
                      sellerName={sellerName}
                      deadline={staffDeadline}
                      disputeId={check?.dispute?.id}
                    />
                  ) : (
                  <>
                  <NextStepCard ref={headingRef} action={action}>
                    {isSeller ? (
                      <SellerNextStep
                        orderId={orderId}
                        state={state}
                        method={method}
                        shipment={shipment}
                        imeiLast4={listing?.imeiLast4}
                        check={check}
                        onShipped={shipped}
                        onDisputeChanged={disputeChanged}
                        total={order.totalAmount ?? 0}
                        onCancelled={sellerCancelled}
                        buyerName={buyerName}
                        onMutualCancelled={mutualCancelled}
                        onMoved={room.reload}
                        shipBy={order.shipBy}
                        shipExtension={order.shipExtension}
                        shipCancel={order.shipCancel}
                        onOrder={shipStepDone}
                        sellerCourier={sellerCourier}
                        addBankNeeded={room.addBankNeeded}
                        courier={courierStep}
                      />
                    ) : (
                      <BuyerNextStep
                        orderId={orderId}
                        state={state}
                        method={method}
                        shipment={shipment}
                        payOnCollection={order.deliveryFeeMode === "on_collection"}
                        payment={payment}
                        total={order.totalAmount ?? 0}
                        gatewayFee={order.gatewayFee ?? 0}
                        releaseAmount={releaseAmount}
                        sellerName={sellerName}
                        listingId={listingId}
                        itemName={itemName}
                        imeiLast4={check?.listingImeiLast4 ?? listing?.imeiLast4}
                        faults={(order.listingSnapshot ?? listing)?.faults}
                        check={check}
                        busy={busy}
                        error={actionError}
                        onMarkReceived={() => void markReceived()}
                        onRelease={release}
                        onReport={setDisputeMode}
                        onDisputeChanged={disputeChanged}
                        onMutualCancelled={mutualCancelled}
                        onMoved={room.reload}
                        shipBy={order.shipBy}
                        shipExtension={order.shipExtension}
                        shipCancel={order.shipCancel}
                        onOrder={shipStepDone}
                      />
                    )}
                  </NextStepCard>

                  <OrderReviewPanel orderId={orderId} isSeller={isSeller} refreshKey={state} />
                  </>
                  )}

                  {sellerCourier && !isSeller && (
                    <DeliveryAddress
                      orderId={orderId}
                      refreshKey={state}
                      title={isStaff ? "The buyer's delivery address" : "Your delivery address"}
                      note={
                        isStaff
                          ? "Read only. The seller sees it once the order is paid."
                          : "The seller of this order sees it once you've paid, to send it; so can Scrowpoint staff. We delete it 14 days after the order ends."
                      }
                    />
                  )}

                  {order?.courier && (
                    <CourierPanel
                      orderId={orderId}
                      isSeller={isSeller}
                      refreshKey={state}
                      waitingToSend={state === "funds_held"}
                      staff={isStaff}
                      showLabel={Boolean(order.courier.pickupFailedAt)}
                    />
                  )}

                  {state !== "cancelled" && (
                    <EscrowTrackerStepper
                      currentState={state}
                      trackingNumber={orderData.courierWaybill}
                      courierName={orderData.courierPartner}
                      bookedCourier={order?.courier?.bookingStatus === "booked" ? order.courier.courierName : undefined}
                      orderNumber={shortId}
                      times={stepTimes}
                      settledNote={room.payoutNote}
                      dispute={check?.dispute}
                      hideHeadline
                    />
                  )}

                  <div className="divide-y divide-ink/10 rounded-card border border-ink/15 bg-surface">
                    {listing && (
                      <Fold
                        title={isStaff ? "The listing" : isSeller ? "Your listing" : order?.listingSnapshot ? "What you ordered" : "What you bought"}
                        defaultOpen={viewer === "buyer" && ["in_transit", "inspection_period", "disputed"].includes(room.state)}
                      >
                        <ListingSnapshot listing={listing} snapshot={order?.listingSnapshot} itemName={itemName} isSeller={isSeller} staff={isStaff} orderId={orderId} />
                      </Fold>
                    )}
                    <Fold title="Order and payment">
                      <OrderSummaryCard order={orderData} />
                    </Fold>
                    {check && (check.listingImeiLast4 || check.dispute || check.packingPhotos.length > 0 || (check.waybillPhotos?.length ?? 0) > 0) && (
                      <Fold title={check.dispute ? "The device and the evidence" : "The device"}>
                        <DeviceCheckDetails check={check} />
                      </Fold>
                    )}
                  </div>
                </div>

                {/* Laptop: the chat sits beside the order. Phone: it opens from a button. */}
                {isDesktop && <div className="lg:sticky lg:top-24 lg:col-span-5">{chat()}</div>}
              </div>
            </>
          )}
        </div>
      </main>

      {order && !isDesktop && (
        <>
          <button
            type="button"
            onClick={() => setChatOpen(true)}
            className={cn(
              "fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] start-4 z-30 inline-flex h-12 items-center gap-2 rounded-full bg-ink ps-4 pe-5 text-sm font-semibold text-surface shadow-soft-lg transition-[opacity,translate,scale] duration-200 motion-reduce:transition-none active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 md:bottom-6",
              pillAway && HIDE_ON_SCROLL,
            )}
          >
            <MessagesSquare className="size-5" aria-hidden="true" />
            {isStaff ? "Read the messages" : `Message ${counterpart}`}
          </button>
          <Dialog open={chatOpen} onOpenChange={setChatOpen}>
            <DialogContent
              showCloseButton={false}
              className="inset-0 top-0 h-[100dvh] max-h-none gap-0 rounded-none p-0 pb-0 sm:inset-0 sm:start-0 sm:top-0 sm:h-[100dvh] sm:max-w-none sm:translate-x-0 sm:translate-y-0 sm:rounded-none sm:p-0"
            >
              <DialogTitle className="sr-only">{isStaff ? "Messages between the buyer and the seller" : `Messages with ${counterpart}`}</DialogTitle>
              {chat(true)}
            </DialogContent>
          </Dialog>
        </>
      )}

      {!isStaff && (
      <EvidenceUploadForm
        orderId={orderId}
        orderAmount={orderData.totalDeposit}
        isOpen={disputeMode !== null}
        onClose={() => {
          setDisputeMode(null);
          // A dispute may have opened even if the report wasn't finished.
          disputeChanged();
        }}
        onSubmitDispute={() => {
          room.setState("disputed");
          disputeChanged();
          focusNextStep();
        }}
        mode={disputeMode ?? "problem"}
      />
      )}

      <DashboardUtilityBar />
      {/* Phones: room for the floating message button at the end of the page. */}
      {order && !isDesktop && <div aria-hidden="true" className="h-[calc(8.5rem+env(safe-area-inset-bottom))] shrink-0" />}
    </div>
  );
}

/** A section that folds away: native details/summary, so keyboard and screen readers just work. */
function Fold({ title, defaultOpen, children }: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
  return (
    <details className="group" open={defaultOpen}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 text-base font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-5 text-ink-medium transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="px-5 pb-5">{children}</div>
    </details>
  );
}

/** True on a laptop-width screen (lg and up), where the chat sits beside the order. */
function useIsDesktop() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(min-width: 1024px)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(min-width: 1024px)").matches,
    () => true
  );
}

"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MinimalistAuthFooter } from "@/components/footers";
import {
  OrderSummaryCard,
  type EscrowOrderData,
} from "@/components/escrow/OrderSummaryCard";
import { SecureCheckoutButton } from "@/components/escrow/SecureCheckoutButton";
import {
  DELIVERY_METHOD_LABELS,
  NIGERIAN_STATES,
  ordersApi,
  paymentsApi,
  type DeliveryMethod,
  type EscrowQuoteDTO,
} from "@/lib/api";
import { deliveryCostText } from "@/components/delivery/DeliveryOptionsSummary";
import { cn } from "@/lib/utils";
import { listingsApi } from "@/lib/api";
import { toGadgetListing } from "@/lib/listingView";
import type { GadgetListingData } from "@/components/GadgetListingCard";
import { useAuth } from "@/components/providers/AuthContext";

/**
 * Screen: Escrow Payment & Checkout (Phase 2 §2)
 * Route: app/(protected)/checkout/[order_id]/page.tsx
 *
 * Design System Compliance (4_ui_system.md — Design Variation 7):
 * - Warm Editorial Paper (#F8F7F4), Crisp Editorial White (#FFFFFF), Deep Carbon Ink (#111113)
 * - Sharp 0px architectural cards (border-ink-faint) paired with 999px pill primary CTAs
 */

export interface CheckoutPageProps {
  orderId?: string;
  /** Unused: Paystack returns the buyer to the escrow room, which confirms payment. */
  onPaymentSuccess?: (orderId: string) => void;
  onBackToGadget?: () => void;
}

export default function CheckoutPage({
  orderId: providedOrderId,
  onBackToGadget,
}: CheckoutPageProps) {
  const routeParams = useParams<{ order_id?: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  // No order exists until the buyer pays, so the route segment is only the
  // listing id (or, on an old Paystack return link, the real order id).
  const routeSegment = providedOrderId ?? routeParams.order_id ?? "";
  const requestedGadgetId = searchParams.get("gadget") ?? routeSegment;
  const [liveGadget, setLiveGadget] = useState<GadgetListingData | null>(null);
  const [failedListingId, setFailedListingId] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [quote, setQuote] = useState<{ key: string; data: EscrowQuoteDTO | null } | null>(null);
  const gadget = liveGadget?.id === requestedGadgetId ? liveGadget : null;
  // Delivery: the buyer picks one of the seller's methods, and their state
  // when the fee depends on it.
  const [chosenDelivery, setChosenDelivery] = useState<DeliveryMethod | null>(null);
  const [buyerState, setBuyerState] = useState("");
  const delivery = gadget?.delivery;
  const deliveryMethod: DeliveryMethod =
    chosenDelivery && delivery?.methods.includes(chosenDelivery) ? chosenDelivery : (delivery?.methods[0] ?? "shipping");
  const needsState = Boolean(
    delivery &&
      deliveryMethod !== "local_handoff" &&
      delivery.feeMode === "checkout" &&
      delivery.feeSameStateKobo !== delivery.feeOtherStateKobo
  );
  const quoteKey = `${requestedGadgetId}|${deliveryMethod}|${needsState ? buyerState : ""}`;
  const isListingLoading = !gadget && failedListingId !== requestedGadgetId;
  useEffect(() => {
    let active = true;
    const lookupTimeout = window.setTimeout(() => {
      if (active) setFailedListingId(requestedGadgetId);
    }, 8000);
    listingsApi.getById(requestedGadgetId).then((result) => {
      if (!active) return;
      window.clearTimeout(lookupTimeout);
      if (!result.ok || !result.data || result.data.status?.toLowerCase() !== "live") {
        setFailedListingId(requestedGadgetId);
        return;
      }

      setLiveGadget(toGadgetListing(result.data, { imageWidth: 640 }));
      setFailedListingId(null);
    }).catch(() => {
      if (active) {
        window.clearTimeout(lookupTimeout);
        setFailedListingId(requestedGadgetId);
      }
    });
    return () => {
      active = false;
      window.clearTimeout(lookupTimeout);
    };
  }, [requestedGadgetId]);

  // The fee comes from the server: it knows the fee band and this buyer's
  // founding or friend discount and fee credit.
  useEffect(() => {
    if (!gadget) return;
    let active = true;
    const key = `${requestedGadgetId}|${deliveryMethod}|${needsState ? buyerState : ""}`;
    ordersApi
      .quote(requestedGadgetId, { method: deliveryMethod, state: needsState ? buyerState : undefined })
      .then((result) => {
        if (active) setQuote({ key, data: result.ok && result.data ? result.data : null });
      })
      .catch(() => {
        if (active) setQuote({ key, data: null });
      });
    return () => {
      active = false;
    };
  }, [gadget, requestedGadgetId, deliveryMethod, needsState, buyerState]);

  // Paystack used to send buyers back here. It now returns them to the escrow
  // room, which checks the payment; send anyone on an old link there too.
  const returnedFromPaystack = searchParams.get("payment") === "complete";
  useEffect(() => {
    if (!returnedFromPaystack) return;
    router.replace(`/escrow/${encodeURIComponent(routeSegment)}?payment=complete`);
  }, [routeSegment, returnedFromPaystack, router]);

  if (returnedFromPaystack) {
    return (
      <div className="min-h-screen bg-paper text-ink flex items-center justify-center font-secondary">
        <p role="status" className="text-sm text-ink/70">Taking you to your escrow room…</p>
      </div>
    );
  }

  if (!gadget) {
    return (
      <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary">
        <Navbar />
        <main className="flex-1 w-full py-12">
          <div className="mx-auto max-w-xl px-4 sm:px-8 text-center">
            <h1 className="font-primary text-2xl font-bold text-ink">
              {isListingLoading ? "Loading selected gadget" : "Gadget listing unavailable"}
            </h1>
            <p role={isListingLoading ? "status" : "alert"} className="mt-3 text-sm text-ink/70">
              {isListingLoading
                ? "Confirming listing details before checkout."
                : "We couldn't confirm this listing, so checkout is unavailable."}
            </p>
            {!isListingLoading && (
              <Link href="/marketplace" className="mt-6 inline-flex underline underline-offset-4">
                Return to marketplace
              </Link>
            )}
          </div>
        </main>
        <MinimalistAuthFooter />
      </div>
    );
  }

  const stateMissing = needsState && !buyerState;
  const priced = !stateMissing && quote?.key === quoteKey ? quote.data : null;
  const isQuoteLoading = !stateMissing && quote?.key !== quoteKey;
  const orderData: EscrowOrderData = {
    orderId: "", // assigned when the buyer pays
    gadgetId: gadget.id,
    gadgetTitle: gadget.title,
    gadgetImage: gadget.images[0],
    condition: gadget.condition,
    amount: priced?.itemPrice ?? gadget.price / 100,
    escrowFee: priced?.platformFee ?? 0,
    feeBeforeDiscount: priced?.feeBeforeDiscount,
    feeDiscount: priced?.discount,
    feeDiscountKind: priced?.discountKind,
    feeCreditUsed: priced?.creditUsed,
    logisticsFee: priced?.gatewayFee ?? 0,
    deliveryFee: priced?.deliveryFee ?? 0,
    totalDeposit: priced?.totalDue ?? 0,
    buyerName: user?.name ?? "",
    sellerName: gadget.sellerName ?? "",
    status: "PENDING_PAYMENT",
  };
  const savings = (priced?.discount ?? 0) + (priced?.creditUsed ?? 0);

  const handlePay = async () => {
    setIsProcessing(true);
    setPaymentError(null);
    try {
      const created = await ordersApi.create({
        listingId: orderData.gadgetId,
        fulfillmentMethod: deliveryMethod,
        ...(needsState ? { deliveryState: buyerState } : {}),
      });
      if (!created.ok || !created.data?.id) {
        throw new Error(created.error || "Unable to create the escrow order.");
      }
      const resolvedOrderId = created.data.id;
      if (!user?.email) {
        throw new Error("Your account email is unavailable. Sign in again before paying.");
      }

      const paystackInit = await paymentsApi.initializePaystack({
        order_id: resolvedOrderId,
      });
      if (!paystackInit.ok || !paystackInit.data?.authorization_url) {
        throw new Error(paystackInit.error || "Unable to initialize Paystack checkout.");
      }
      window.location.assign(paystackInit.data.authorization_url);
    } catch (error) {
      setPaymentError(
        error instanceof Error
          ? `${error.message} No funds are held.`
          : "We couldn't start secure checkout. No funds are held; please try again shortly."
      );
      setIsProcessing(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col font-secondary antialiased selection:bg-accent-orange selection:text-white">
      <Navbar />

      <main className="flex-1 w-full py-8 sm:py-12">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-8 space-y-8">
          {/* Breadcrumb Header */}
          <div className="flex items-center justify-between pb-5 border-b border-ink-faint">
            <div className="flex items-center gap-2.5 text-xs font-mono uppercase tracking-[0.12em]">
              <Link
                href="/marketplace"
                onClick={onBackToGadget}
                className="inline-flex items-center gap-1.5 text-ink/65 hover:text-accent-orange transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Cancel &amp; Return</span>
              </Link>
              <span aria-hidden="true" className="text-ink/25">
                /
              </span>
              <span className="font-bold text-ink">
                Escrow Checkout
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3 py-1 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
              <ShieldCheck className="h-3.5 w-3.5 text-trust" />
              <span>Payment held until you&apos;ve checked it</span>
            </div>
          </div>

          {/* Two Column Checkout Form */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
            {/* Left Column: Payment Method Selector */}
            <div className="lg:col-span-7 space-y-6">
              <div className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-6 rounded-card">
                <div className="border-b border-ink-faint pb-4">
                  <span className="label block mb-1">
                    [01] Payment
                  </span>
                  <h1 className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                    How you&apos;ll pay<span className="text-accent-orange">.</span>
                  </h1>
                  <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                    You pay on Paystack&apos;s secure page, by card, bank transfer or another option Paystack
                    offers there. Scrowpoint never sees your card details.
                  </p>
                </div>

                <ul className="space-y-2.5 font-secondary text-xs sm:text-sm text-ink/75">
                  <li className="flex items-start gap-2">
                    <ShieldCheck className="h-4 w-4 text-trust shrink-0 mt-0.5" />
                    <span>Scrowpoint holds your payment for this order. The seller can&apos;t take it while the trade is in progress.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ShieldCheck className="h-4 w-4 text-trust shrink-0 mt-0.5" />
                    <span>When it arrives you have 48 hours to check it. Release the payment, or report a problem and it stays held while a mediator decides.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ShieldCheck className="h-4 w-4 text-trust shrink-0 mt-0.5" />
                    <span>If you&apos;re refunded, it goes back to the card or account you paid with.</span>
                  </li>
                </ul>
              </div>

              {delivery && (
                <div className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-5 rounded-card">
                  <div className="border-b border-ink-faint pb-4">
                    <span className="label block mb-1">[02] Delivery</span>
                    <h2 className="font-primary text-lg sm:text-xl font-bold tracking-[-0.03em] text-ink">
                      How do you want to get it?
                    </h2>
                    <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">{deliveryCostText(delivery)}</p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="Delivery method">
                    {delivery.methods.map((m) => {
                      const isSelected = m === deliveryMethod;
                      return (
                        <button
                          key={m}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => setChosenDelivery(m)}
                          className={cn(
                            "p-4 text-left border rounded-card font-mono text-xs font-bold uppercase tracking-wider transition-colors",
                            isSelected ? "border-ink bg-ink text-white" : "border-ink-faint bg-surface text-ink hover:border-ink/40"
                          )}
                        >
                          {DELIVERY_METHOD_LABELS[m]}
                        </button>
                      );
                    })}
                  </div>

                  {deliveryMethod === "park" && (
                    <p className="font-secondary text-xs text-ink/70 leading-relaxed">
                      The seller sends it with a driver from a motor park. You collect it at the arrival park; the
                      driver&apos;s name and phone number appear in your escrow room once it&apos;s on its way.
                      {delivery.feeMode === "on_collection" ? " Pay the driver or park when you collect it." : ""}
                    </p>
                  )}
                  {deliveryMethod === "local_handoff" && (
                    <p className="font-secondary text-xs text-ink/70 leading-relaxed">
                      Arrange where to meet in the trade chat. Only confirm you&apos;ve received it once you&apos;re
                      holding the phone.
                    </p>
                  )}

                  {needsState && (
                    <div className="space-y-2">
                      <label htmlFor="buyer-state" className="label block !opacity-100 text-ink font-bold">
                        Your state
                      </label>
                      <select
                        id="buyer-state"
                        value={buyerState}
                        onChange={(e) => setBuyerState(e.target.value)}
                        className="h-11 w-full rounded-ui border border-ink/15 bg-surface px-3.5 text-xs font-mono text-ink focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none"
                      >
                        <option value="">Choose your state</option>
                        {NIGERIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column: Order Summary & Checkout Trigger */}
            <div className="lg:col-span-5 space-y-6">
              {/* Open by default: the buyer sees every fee before paying. */}
              <OrderSummaryCard order={orderData} defaultExpanded />

              {/* Checkout Trigger */}
              <div className="border border-ink-faint bg-surface p-6 space-y-4 rounded-card">
                <div className="flex items-center justify-between pb-3.5 border-b border-ink-faint">
                  <span className="font-primary text-sm font-bold tracking-[-0.02em] text-ink">
                    Authorize Escrow Hold
                  </span>
                  <span className="font-mono text-base font-bold text-ink">
                    {priced ? `₦${orderData.totalDeposit.toLocaleString("en-NG")}` : "—"}
                  </span>
                </div>

                {priced && (
                  <p className="font-secondary text-xs text-ink/75 leading-relaxed">
                    {(priced.gatewayFee ?? 0) > 0
                      ? `Includes the ₦${priced.gatewayFee.toLocaleString("en-NG")} Paystack processing fee. `
                      : ""}
                    This is exactly what Paystack will charge you; nothing is added there.
                  </p>
                )}

                {savings > 0 && (
                  <p className="border border-trust/30 bg-trust/10 p-3 text-xs text-trust-strong">
                    {priced?.discountKind === "founding"
                      ? "Founding member perk: "
                      : priced?.discountKind === "referral"
                        ? "Friend discount: "
                        : "Fee credit: "}
                    you save ₦{savings.toLocaleString("en-NG")} on the escrow fee.
                  </p>
                )}

                {stateMissing && (
                  <p role="status" className="border border-ink-faint bg-paper p-3 text-xs text-ink/75">
                    Choose your state under Delivery to see your total.
                  </p>
                )}

                {!priced && !isQuoteLoading && !stateMissing && (
                  <p role="alert" className="border border-state-error/40 bg-state-error/10 p-3 text-xs text-state-error-strong">
                    We couldn&apos;t work out your total. Refresh the page to try again.
                  </p>
                )}

                {paymentError && (
                  <p role="alert" className="border border-state-error/40 bg-state-error/10 p-3 text-xs text-state-error-strong">
                    {paymentError}
                  </p>
                )}

                <SecureCheckoutButton
                  amount={orderData.totalDeposit}
                  isProcessing={isProcessing}
                  disabled={!priced}
                  onPay={handlePay}
                />

                <p className="font-secondary text-meta text-ink/65 text-center leading-relaxed">
                  By paying you agree to the{" "}
                  <Link href="/legal/escrow-agreement" className="underline">
                    Escrow Agreement
                  </Link>
                  . You have 48 hours after it arrives to check the gadget.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Strategy 2: Minimalist Checkout Footer */}
      <MinimalistAuthFooter />
    </div>
  );
}

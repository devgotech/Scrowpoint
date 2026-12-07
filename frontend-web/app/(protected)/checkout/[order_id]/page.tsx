"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, ShieldCheck } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { MinimalistAuthFooter } from "@/components/footers";
import {
  PaymentMethodSelector,
  type PaymentMethodId,
} from "@/components/PaymentMethodSelector";
import {
  OrderSummaryCard,
  type EscrowOrderData,
} from "@/components/escrow/OrderSummaryCard";
import { SecureCheckoutButton } from "@/components/escrow/SecureCheckoutButton";
import { ordersApi, paymentsApi, type EscrowQuoteDTO } from "@/lib/api";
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
  onPaymentSuccess?: (orderId: string) => void;
  onBackToGadget?: () => void;
}

export default function CheckoutPage({
  orderId: providedOrderId,
  onPaymentSuccess,
  onBackToGadget,
}: CheckoutPageProps) {
  const routeParams = useParams<{ order_id?: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  const orderId = providedOrderId ?? routeParams.order_id ?? "SP-ORD-9421";
  const requestedGadgetId = searchParams.get("gadget") ?? "g-001";
  const [liveGadget, setLiveGadget] = useState<GadgetListingData | null>(null);
  const [failedListingId, setFailedListingId] = useState<string | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodId>("bank");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [quote, setQuote] = useState<{ listingId: string; data: EscrowQuoteDTO | null } | null>(null);
  const gadget = liveGadget?.id === requestedGadgetId ? liveGadget : null;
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
    let active = true;
    ordersApi.quote(requestedGadgetId).then((result) => {
      if (active) setQuote({ listingId: requestedGadgetId, data: result.ok && result.data ? result.data : null });
    }).catch(() => {
      if (active) setQuote({ listingId: requestedGadgetId, data: null });
    });
    return () => {
      active = false;
    };
  }, [requestedGadgetId]);

  useEffect(() => {
    if (searchParams.get("payment") !== "complete") return;
    let active = true;
    ordersApi.getById(orderId).then((result) => {
      if (!active) return;
      const status = result.data?.status?.toUpperCase();
      if (result.ok && (status === "FUNDED" || status === "FUNDS_HELD")) {
        setIsSuccess(true);
      } else {
        setPaymentError("Payment is not confirmed yet. Check the order status or try again.");
      }
    });
    return () => {
      active = false;
    };
  }, [orderId, searchParams]);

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

  const priced = quote?.listingId === requestedGadgetId ? quote.data : null;
  const isQuoteLoading = quote?.listingId !== requestedGadgetId;
  const orderData: EscrowOrderData = {
    orderId,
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
    totalDeposit: priced?.totalDue ?? 0,
    buyerName: user?.name ?? "",
    sellerName: gadget.sellerName ?? "",
    status: "PENDING_PAYMENT",
  };
  const savings = (priced?.discount ?? 0) + (priced?.creditUsed ?? 0);

  const handlePaymentSuccess = (resolvedOrderId = orderId) => {
    if (onPaymentSuccess) {
      onPaymentSuccess(resolvedOrderId);
      return;
    }
    router.push(`/escrow/${encodeURIComponent(resolvedOrderId)}`);
  };

  const handlePay = async () => {
    setIsProcessing(true);
    setPaymentError(null);
    try {
      const created = await ordersApi.create({
        listingId: orderData.gadgetId,
        fulfillmentMethod: "shipping",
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
                Escrow Checkout ({orderId})
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full bg-trust-strong/10 px-3 py-1 font-mono text-caption font-bold uppercase tracking-wider text-trust-strong">
              <ShieldCheck className="h-3.5 w-3.5 text-trust" />
              <span>Paystack Custody Secured</span>
            </div>
          </div>

          {isSuccess ? (
            /* Success State Confirmation */
            <div className="max-w-md mx-auto border border-ink bg-surface p-8 text-center space-y-5 rounded-card">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-trust-strong/10 border border-trust-strong/25 text-trust-strong">
                <CheckCircle2 className="h-7 w-7 text-trust-strong" />
              </div>
              <div className="space-y-1.5">
                <span className="inline-flex items-center rounded-full bg-trust-strong/10 px-3 py-0.5 font-mono text-caption font-bold uppercase tracking-widest text-trust-strong">
                  Escrow Vault Funded
                </span>
                <h2 className="font-primary text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                  ₦{orderData.totalDeposit.toLocaleString("en-NG")} Locked in Escrow<span className="text-accent-orange">.</span>
                </h2>
              </div>
              <p className="font-secondary text-xs sm:text-sm text-ink/70 leading-relaxed">
                Your deposit has cleared into the segregated Paystack vault. The
                merchant has been notified to dispatch your gadget via insured
                courier.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => handlePaymentSuccess()}
                  className="btn-primary w-full h-12 rounded-full bg-ink hover:bg-accent-orange text-white text-xs font-mono uppercase tracking-wider font-bold transition-colors"
                >
                  Enter Active Escrow Room
                </button>
              </div>
            </div>
          ) : (
            /* Two Column Checkout Form */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              {/* Left Column: Payment Method Selector */}
              <div className="lg:col-span-7 space-y-6">
                <div className="border border-ink-faint bg-surface p-6 sm:p-8 space-y-6 rounded-card">
                  <div className="border-b border-ink-faint pb-4">
                    <span className="label block mb-1">
                      [01] Custodial Funding Rail
                    </span>
                    <h1 className="font-primary text-xl sm:text-2xl font-bold tracking-[-0.03em] text-ink uppercase">
                      Select Payment Method<span className="text-accent-orange">.</span>
                    </h1>
                    <p className="font-secondary text-xs sm:text-sm text-ink/70 mt-1">
                      Choose how you want to fund the segregated Paystack escrow
                      holding vault.
                    </p>
                  </div>

                  <PaymentMethodSelector
                    selectedMethodId={selectedMethod}
                    onSelectMethod={(methodId) => setSelectedMethod(methodId)}
                  />
                </div>
              </div>

              {/* Right Column: Order Summary & Checkout Trigger */}
              <div className="lg:col-span-5 space-y-6">
                <OrderSummaryCard order={orderData} defaultExpanded={savings > 0} />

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

                  {!priced && !isQuoteLoading && (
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
                    By locking funds in escrow, you are protected by the 48-Hour
                    Diagnostic SLA and Custodial Escrow Agreement.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Strategy 2: Minimalist Checkout Footer */}
      <MinimalistAuthFooter />
    </div>
  );
}

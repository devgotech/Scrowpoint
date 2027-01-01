"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Lock, RotateCcw, ShieldCheck, Smartphone, Truck } from "lucide-react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { MediaPhoto } from "@/components/ui/MediaPhoto";
import { MinimalistAuthFooter } from "@/components/footers";
import { EmptyState } from "@/components/EmptyState";
import { StateFigure } from "@/components/empty-states/StateFigure";
import { Button, ButtonLink } from "@/components/ui/button";
import { Choice, ChoiceGroup, Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { PageHeading } from "@/components/ui/page-heading";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError } from "@/components/ui/states";
import { nairaFromKobo } from "@/components/listing/BuyBox";
import type { GadgetDelivery, GadgetListingData } from "@/components/GadgetListingCard";
import { useAuth } from "@/components/providers/AuthContext";
import { useAccountActivity } from "@/components/providers/useAccountActivity";
import {
  DELIVERY_METHOD_LABELS,
  NIGERIAN_STATES,
  couriersApi,
  listingsApi,
  ordersApi,
  paymentsApi,
  type CourierAddressDTO,
  type CourierQuoteDTO,
  type DeliveryMethod,
  type EscrowQuoteDTO,
} from "@/lib/api";
import { CourierAddressFields, EMPTY_COURIER_ADDRESS, courierAddressErrors, useCourierEnabled } from "@/components/delivery/courier";
import { KnownFaults } from "@/components/listing/ListingDetails";
import { LISTING_CONDITIONS } from "@/lib/listingCategories";
import { toGadgetListing } from "@/lib/listingView";

/**
 * Route: /checkout/[listing id] (R11, context_docs/17_ui_redesign.md).
 *
 * Delivery, then the total, then one button: "Pay ₦X on Paystack". No order
 * exists until the buyer presses it, so nothing here shows an order number.
 * Every amount comes from the server's quote for this buyer.
 */

export interface CheckoutPageProps {
  orderId?: string;
  /** Unused: Paystack returns the buyer to the escrow room, which confirms payment. */
  onPaymentSuccess?: (orderId: string) => void;
  onBackToGadget?: () => void;
}

const naira = (amount: number) => `₦${Math.round(amount).toLocaleString("en-NG")}`;

/** Orders that exist but aren't paid yet: the buyer finishes paying in the escrow room. */
const UNPAID = ["created", "pending_payment"];

type Load = { id: string; gadget: GadgetListingData | null; status: string; faults?: string[] };

/** What one delivery method costs and how it works, for its choice. */
function methodNote(method: DeliveryMethod, d: GadgetDelivery, courierPaused = false): string {
  if (method === "local_handoff") return `Meet the seller${d.fromState ? ` in ${d.fromState}` : ""}. No delivery fee.`;
  const how = method === "park" ? "Collect it at the arrival park. " : "";
  if (d.feeMode === "courier") {
    // Courier via Scrowpoint (D6): the courier is booked by us; park delivery
    // on such a listing is paid to the driver.
    if (method === "shipping") {
      return courierPaused
        ? "Paused for now. Scrowpoint isn't booking couriers at the moment."
        : "We book the courier, with tracking. Enter your address to see prices.";
    }
    return `${how}Pay the driver or park when you collect it.`;
  }
  if (d.feeMode === "on_collection") return `${how}Pay the ${method === "park" ? "driver or park" : "courier"} when you collect it.`;
  if (d.feeMode !== "checkout") return `${how}Agree the cost with the seller in the trade chat.`;
  const { feeSameStateKobo: same, feeOtherStateKobo: other } = d;
  if (same === 0 && other === 0) return `${how}Free delivery.`;
  if (same === other) return `${how}${nairaFromKobo(same)}, paid now and held in escrow.`;
  return `${how}${nairaFromKobo(same)} within ${d.fromState ?? "the seller's state"}, ${nairaFromKobo(other)} to other states. Paid now and held in escrow.`;
}

/** The delivery address form's id prefix (field ids are `ship-to-phone` and so on). */
const SHIP_TO_ID = "ship-to";

/** The delivery address fields, in the order the form shows them, and what to call each. */
const SHIP_TO_FIELDS: [keyof CourierAddressDTO, string][] = [
  ["name", "the name"],
  ["phone", "the phone number"],
  ["street", "the street address"],
  ["city", "the city or town"],
  ["state", "the state"],
];

/**
 * What to say by Pay when the delivery address isn't ready: name the fields
 * that need fixing, or ask for the address when none of it is filled in.
 */
function shipToPayMessage(address: CourierAddressDTO, errors: Partial<Record<keyof CourierAddressDTO, string>>): string {
  const empty = !address.name.trim() && !address.phone.trim() && !address.street.trim() && !address.city.trim() && !address.state;
  if (empty) return "Add your delivery address under Delivery, then pay.";
  const names = SHIP_TO_FIELDS.filter(([key]) => errors[key]).map(([, label]) => label);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `Check ${list} under Delivery, then pay.`;
}

export default function CheckoutPage({ orderId: providedOrderId, onBackToGadget }: CheckoutPageProps) {
  const routeParams = useParams<{ order_id?: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  const activity = useAccountActivity();
  // The route segment is the listing id (or, on an old Paystack return link,
  // the real order id).
  const routeSegment = providedOrderId ?? routeParams.order_id ?? "";
  const listingId = searchParams.get("gadget") ?? routeSegment;

  const [load, setLoad] = useState<Load | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [chosenDelivery, setChosenDelivery] = useState<DeliveryMethod | null>(null);
  const [buyerState, setBuyerState] = useState("");
  const [quote, setQuote] = useState<{ key: string; data: EscrowQuoteDTO | null } | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  // Courier via Scrowpoint: the buyer's address, the live prices and their pick.
  const [courierAddress, setCourierAddress] = useState<CourierAddressDTO>(EMPTY_COURIER_ADDRESS);
  const [showAddressErrors, setShowAddressErrors] = useState(false);
  const [courierQuote, setCourierQuote] = useState<CourierQuoteDTO | null>(null);
  const [courierRateId, setCourierRateId] = useState<string | null>(null);
  const [courierLoading, setCourierLoading] = useState(false);
  const [courierError, setCourierError] = useState<string | null>(null);
  // The seller's own courier: where the seller sends it. Starts with the
  // name and phone on the buyer's account until they type.
  const [shipToDraft, setShipToDraft] = useState<CourierAddressDTO | null>(null);
  const [showShipToErrors, setShowShipToErrors] = useState(false);
  const shipTo: CourierAddressDTO = shipToDraft ?? { ...EMPTY_COURIER_ADDRESS, name: user?.name ?? "", phone: user?.phone ?? "" };

  const current = load?.id === listingId ? load : null;
  const gadget = current?.gadget ?? null;
  const delivery = gadget?.delivery;
  const method: DeliveryMethod =
    chosenDelivery && delivery?.methods.includes(chosenDelivery) ? chosenDelivery : (delivery?.methods[0] ?? "shipping");
  const needsState = Boolean(
    delivery && method !== "local_handoff" && delivery.feeMode === "checkout" && delivery.feeSameStateKobo !== delivery.feeOtherStateKobo,
  );
  const courierMode = delivery?.feeMode === "courier" && method === "shipping";
  // Admins can pause Courier via Scrowpoint; then say so before the buyer types an address.
  const courierPaused = useCourierEnabled() === false && delivery?.feeMode === "courier";
  // The seller books the courier themselves, so they need the full address.
  const sellerCourier = Boolean(delivery) && method === "shipping" && !courierMode;
  // For the seller's own courier, the address's state also prices delivery.
  const pricingState = sellerCourier ? shipTo.state : buyerState;
  const chosenRate = courierMode && courierQuote ? courierQuote.rates.find((r) => r.rateId === courierRateId) ?? null : null;
  const courierKey = chosenRate && courierQuote ? `${courierQuote.quoteId}:${chosenRate.rateId}` : "";
  const quoteKey = `${listingId}|${method}|${needsState ? pricingState : ""}|${courierKey}|${quoteAttempt}`;

  useEffect(() => {
    let active = true;
    listingsApi
      .getById(listingId)
      .then((res) => {
        if (!active) return;
        if (!res.ok || !res.data) {
          setLoad({ id: listingId, gadget: null, status: res.status === 404 ? "missing" : "failed" });
          return;
        }
        setLoad({ id: listingId, gadget: toGadgetListing(res.data, { imageWidth: 640 }), status: res.data.status?.toLowerCase() ?? "", faults: res.data.faults });
      })
      .catch(() => active && setLoad({ id: listingId, gadget: null, status: "failed" }));
    return () => {
      active = false;
    };
  }, [listingId, loadAttempt]);

  // The fee comes from the server: it knows the fee band and this buyer's
  // founding or friend discount and fee credit.
  const live = current?.status === "live";
  useEffect(() => {
    if (!live) return;
    let active = true;
    const key = `${listingId}|${method}|${needsState ? pricingState : ""}|${courierKey}|${quoteAttempt}`;
    if (needsState && !pricingState) return;
    if (courierMode && !courierKey) return;
    const [courierQuoteId, courierRate] = courierKey ? courierKey.split(":") : [undefined, undefined];
    ordersApi
      .quote(listingId, { method, state: needsState ? pricingState : undefined, courierQuote: courierQuoteId, courierRate })
      .then((res) => active && setQuote({ key, data: res.ok && res.data ? res.data : null }))
      .catch(() => active && setQuote({ key, data: null }));
    return () => {
      active = false;
    };
  }, [live, listingId, method, needsState, pricingState, courierMode, courierKey, quoteAttempt]);

  // Paystack used to send buyers back here. It now returns them to the escrow
  // room, which checks the payment; send anyone on an old link there too.
  const returnedFromPaystack = searchParams.get("payment") === "complete";
  useEffect(() => {
    if (returnedFromPaystack) router.replace(`/escrow/${encodeURIComponent(routeSegment)}?payment=complete`);
  }, [routeSegment, returnedFromPaystack, router]);

  const shell = (children: React.ReactNode) => (
    <div className="flex min-h-screen flex-col bg-paper font-secondary text-ink antialiased">
      <Navbar />
      <main className="w-full flex-1 py-8 sm:py-12">
        <div className="mx-auto max-w-5xl space-y-6 px-4 sm:px-8">{children}</div>
      </main>
      <MinimalistAuthFooter />
    </div>
  );

  if (returnedFromPaystack) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper font-secondary text-ink">
        <p role="status" className="text-base text-ink-medium">
          Taking you to your escrow room…
        </p>
      </div>
    );
  }

  const heading = (
    <PageHeading
      title="Checkout"
      description="Choose delivery, check your total, then pay on Paystack. Your payment is held until you've checked the gadget."
      back={{ href: `/gadget/${encodeURIComponent(listingId)}`, label: "Back to the listing" }}
    />
  );

  if (!current) {
    return shell(
      <>
        {heading}
        <div role="status" aria-busy="true" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <span className="sr-only">Loading checkout…</span>
          <div className="space-y-6 lg:col-span-7">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-56 w-full" />
          </div>
          <Skeleton className="h-80 w-full lg:col-span-5" />
        </div>
      </>,
    );
  }

  if (current.status === "failed") {
    return shell(
      <>
        {heading}
        <LoadError
          title="We couldn't load checkout"
          description="Nothing has been charged. Check your connection and try again."
          onRetry={() => setLoadAttempt((n) => n + 1)}
        />
      </>,
    );
  }

  if (!live || !gadget) {
    // Pressed Pay before and didn't finish: that order holds the gadget for
    // this buyer, and the escrow room can take the payment.
    const unpaid = activity.trades.find(
      (t) => t.side === "buying" && (t.listingId === listingId || t.listing?.id === listingId) && UNPAID.includes(t.escrowState),
    );
    return shell(
      <>
        {heading}
        {unpaid ? (
          <EmptyState
            figure={<StateFigure kind="empty-vault" />}
            title="You've already started paying for this"
            description="Your order is waiting for payment. Finish paying in your escrow room; nothing has been charged yet."
            actionLabel="Continue to payment"
            actionHref={`/escrow/${encodeURIComponent(unpaid.id)}`}
          />
        ) : (
          <EmptyState
            figure={<StateFigure kind="empty-shelf" />}
            title="This gadget can't be bought right now"
            description="It may have sold, be in someone else's escrow, or the seller took it down. Nothing has been charged."
            actionLabel="Browse the marketplace"
            actionHref="/marketplace"
          />
        )}
      </>,
    );
  }

  const stateMissing = (needsState && !pricingState) || (courierMode && (courierPaused || !chosenRate));
  const shipToErrors = sellerCourier ? courierAddressErrors(shipTo) : {};
  const priced = !stateMissing && quote?.key === quoteKey ? quote.data : null;
  const quoteLoading = !stateMissing && quote?.key !== quoteKey;
  const quoteFailed = !stateMissing && quote?.key === quoteKey && !quote.data;
  const savings = (priced?.discount ?? 0) + (priced?.creditUsed ?? 0);
  const condition = LISTING_CONDITIONS.find((c) => c.id === gadget.condition)?.title;
  const ownListing = Boolean(user?.id && gadget.sellerId === user.id);

  const deliveryLine = (() => {
    if (!priced) return null;
    if (priced.deliveryFee > 0) return naira(priced.deliveryFee);
    if (method === "local_handoff") return "None";
    if (delivery?.feeMode === "on_collection" || (delivery?.feeMode === "courier" && method === "park")) return "Paid when you collect";
    if (delivery?.feeMode === "checkout") return "Free";
    return "Agreed with the seller";
  })();

  const getCourierPrices = async () => {
    setShowAddressErrors(true);
    setCourierError(null);
    setPayError(null);
    if (Object.keys(courierAddressErrors(courierAddress)).length > 0) return;
    setCourierLoading(true);
    try {
      const res = await couriersApi.quotes(gadget.id, courierAddress);
      if (!res.ok || !res.data) throw new Error(res.error || "We couldn't get courier prices.");
      setCourierQuote(res.data);
      setCourierRateId(res.data.rates[0]?.rateId ?? null);
    } catch (error) {
      setCourierQuote(null);
      setCourierRateId(null);
      const message = error instanceof Error ? error.message : "We couldn't get courier prices.";
      setCourierError(`${message.charAt(0).toUpperCase()}${message.slice(1).replace(/\.?$/, ".")}`);
    } finally {
      setCourierLoading(false);
    }
  };

  const pay = async () => {
    if (courierMode && courierQuote && Date.now() >= new Date(courierQuote.expiresAt).getTime()) {
      setPayError("The courier prices have expired. Get new prices, then pay.");
      setCourierQuote(null);
      setCourierRateId(null);
      return;
    }
    if (sellerCourier && Object.keys(shipToErrors).length > 0) {
      setShowShipToErrors(true);
      setPayError(shipToPayMessage(shipTo, shipToErrors));
      const first = SHIP_TO_FIELDS.find(([key]) => shipToErrors[key]);
      if (first) document.getElementById(`${SHIP_TO_ID}-${first[0]}`)?.focus();
      return;
    }
    setPaying(true);
    setPayError(null);
    try {
      const created = await ordersApi.create({
        listingId: gadget.id,
        fulfillmentMethod: method,
        ...(needsState ? { deliveryState: pricingState } : {}),
        ...(courierMode && courierQuote && chosenRate ? { courierQuoteId: courierQuote.quoteId, courierRateId: chosenRate.rateId } : {}),
        ...(sellerCourier ? { deliveryAddress: shipTo } : {}),
      });
      if (!created.ok || !created.data?.id) throw new Error(created.error || "We couldn't start your order.");
      const started = await paymentsApi.initializePaystack({ order_id: created.data.id });
      if (!started.ok || !started.data?.authorization_url) throw new Error(started.error || "We couldn't open Paystack.");
      window.location.assign(started.data.authorization_url);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We couldn't open Paystack.";
      setPayError(`${message.charAt(0).toUpperCase()}${message.slice(1).replace(/\.?$/, ".")} Nothing was charged. Try again.`);
      setPaying(false);
    }
  };

  return shell(
    <>
      {heading}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="space-y-6 lg:col-span-7">
          {/* What they're buying */}
          <section aria-label="What you're buying" className="flex gap-4 rounded-card border border-ink/15 bg-surface p-4 sm:p-5">
            <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-ui border border-ink/10 bg-surface-muted sm:size-24">
              {gadget.images[0] ? (
                <MediaPhoto src={gadget.images[0]} widths={[192, 384]} sizes="96px" alt="" className="size-full object-cover" />
              ) : (
                <Smartphone className="size-8 text-ink/40" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-base font-semibold sm:text-lg">{gadget.title}</p>
              <p className="text-sm text-ink-medium">{[gadget.storage, condition].filter(Boolean).join(" · ")}</p>
              <KnownFaults faults={current?.faults} />
              {gadget.sellerName && (
                <p className="text-sm text-ink-medium">
                  From {gadget.sellerName}
                  {gadget.location ? `, ${gadget.location}` : ""}
                </p>
              )}
            </div>
          </section>

          {/* 1. Delivery */}
          {delivery && (
            <section aria-labelledby="delivery-title" className="space-y-5 rounded-card border border-ink/15 bg-surface p-5 sm:p-6">
              <h2 id="delivery-title" className="font-primary text-xl font-semibold tracking-[-0.02em]">
                1. Delivery
              </h2>
              <ChoiceGroup legend="How do you want to get it?">
                <div className="grid grid-cols-1 gap-2">
                  {delivery.methods.map((m) => (
                    <Choice
                      key={m}
                      name="delivery"
                      value={m}
                      checked={m === method}
                      onChange={() => {
                        setChosenDelivery(m);
                        setPayError(null);
                      }}
                      title={DELIVERY_METHOD_LABELS[m]}
                      description={methodNote(m, delivery, courierPaused)}
                    />
                  ))}
                </div>
              </ChoiceGroup>

              {method === "park" && (
                <p className="text-sm text-ink-medium">
                  The driver&apos;s name and phone number appear in your escrow room once it&apos;s on its way.
                </p>
              )}
              {method === "local_handoff" && (
                <p className="text-sm text-ink-medium">
                  Agree where to meet in the trade chat. Only confirm you&apos;ve received it once you&apos;re holding it.
                </p>
              )}

              {courierMode && courierPaused && (
                <p role="status" className="rounded-ui bg-state-warning/10 px-4 py-3 text-sm text-ink">
                  Courier via Scrowpoint is paused right now, so this listing can&apos;t be sent by courier.{" "}
                  {delivery.methods.length > 1
                    ? "Choose another way to get it above, or come back later."
                    : "Please check back later."}
                </p>
              )}

              {courierMode && !courierPaused && (
                <div className="space-y-4">
                  <CourierAddressFields
                    idPrefix="delivery"
                    value={courierAddress}
                    nameLabel="Name for the delivery"
                    onChange={(next) => {
                      setCourierAddress(next);
                      setCourierQuote(null);
                      setCourierRateId(null);
                      setPayError(null);
                    }}
                    errors={showAddressErrors ? courierAddressErrors(courierAddress) : {}}
                  />
                  <p className="text-sm text-ink-medium">
                    Only the courier and the seller&apos;s delivery label use your address. The seller sees your city on the order.
                  </p>
                  {!courierQuote && (
                    <Button type="button" variant="secondary" onClick={() => void getCourierPrices()} loading={courierLoading} leadingIcon={<Truck aria-hidden="true" />}>
                      {courierLoading ? "Getting prices…" : "Get courier prices"}
                    </Button>
                  )}
                  {courierError && (
                    <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
                      {courierError}
                    </p>
                  )}
                  {courierQuote && (
                    <ChoiceGroup legend="Choose a courier">
                      <div className="grid grid-cols-1 gap-2">
                        {courierQuote.rates.map((r) => (
                          <Choice
                            key={r.rateId}
                            name="courier-rate"
                            value={r.rateId}
                            checked={r.rateId === courierRateId}
                            onChange={() => {
                              setCourierRateId(r.rateId);
                              setPayError(null);
                            }}
                            title={`${r.courier} · ${naira(r.amount)}`}
                            description={r.deliveryTime ? `Usually ${r.deliveryTime}.` : "Delivery time not given."}
                          />
                        ))}
                      </div>
                      <p className="text-sm text-ink-medium">
                        Prices hold for about 15 minutes.{" "}
                        <button type="button" className="underline underline-offset-4" onClick={() => void getCourierPrices()}>
                          Get new prices
                        </button>
                      </p>
                    </ChoiceGroup>
                  )}
                </div>
              )}

              {sellerCourier && (
                <div className="space-y-4">
                  <CourierAddressFields
                    idPrefix={SHIP_TO_ID}
                    value={shipTo}
                    nameLabel="Name for the delivery"
                    onChange={(next) => {
                      setShipToDraft(next);
                      setPayError(null);
                    }}
                    errors={showShipToErrors ? shipToErrors : {}}
                  />
                  <p className="text-sm text-ink-medium">
                    The seller sees this only once you&apos;ve paid, to send it to you. We delete it 14 days after the order ends.
                  </p>
                </div>
              )}

              {needsState && !sellerCourier && (
                <Field label="Your state" id="buyer-state" hint="Delivery costs differ by state." required>
                  <Select
                    value={buyerState}
                    onChange={(e) => {
                      setBuyerState(e.target.value);
                      setPayError(null);
                    }}
                    placeholder="Choose your state"
                  >
                    {NIGERIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </section>
          )}
        </div>

        {/* 2. Total and pay */}
        <section
          aria-labelledby="total-title"
          className="space-y-5 rounded-card border border-ink/15 bg-surface p-5 sm:p-6 lg:sticky lg:top-24 lg:col-span-5"
        >
          <h2 id="total-title" className="font-primary text-xl font-semibold tracking-[-0.02em]">
            {delivery ? "2. Your total" : "Your total"}
          </h2>

          {stateMissing ? (
            <p role="status" className="text-sm text-ink-medium">
              {courierMode
                ? "Enter your address and choose a courier under Delivery to see your total."
                : sellerCourier
                ? "Choose your state in the delivery address to see your total."
                : "Choose your state under Delivery to see your total."}
            </p>
          ) : quoteFailed ? (
            <LoadError compact title="We couldn't work out your total" description="Nothing has been charged." onRetry={() => setQuoteAttempt((n) => n + 1)} />
          ) : quoteLoading || !priced ? (
            <div role="status" aria-busy="true" className="space-y-2">
              <span className="sr-only">Working out your total…</span>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="mt-3 h-6 w-full" />
            </div>
          ) : (
            <dl className="space-y-2 text-sm">
              <Row label="Price" value={naira(priced.itemPrice)} />
              <Row
                label={`Escrow fee (${Math.round(priced.feeTierRate * 1000) / 10}%)`}
                value={naira(priced.platformFee)}
                was={priced.platformFee < priced.feeBeforeDiscount ? naira(priced.feeBeforeDiscount) : undefined}
              />
              {priced.gatewayFee > 0 && <Row label="Payment processing (Paystack)" value={naira(priced.gatewayFee)} />}
              {deliveryLine && <Row label={chosenRate ? `Delivery (${chosenRate.courier})` : "Delivery"} value={deliveryLine} />}
              <div className="flex items-baseline justify-between gap-3 border-t border-ink/10 pt-3 text-lg font-semibold">
                <dt>You pay now</dt>
                <dd className="tabular-nums">{naira(priced.totalDue)}</dd>
              </div>
              {savings > 0 && (
                <p className="rounded-ui bg-trust/10 px-3 py-2 text-sm text-trust-strong">
                  {priced.discountKind === "founding" ? "Founding member perk" : priced.discountKind === "referral" ? "Friend discount" : "Fee credit"}: you
                  save {naira(savings)} on the escrow fee.
                </p>
              )}
              <p className="text-sm text-ink-medium">Paystack charges exactly this; nothing is added there.</p>
            </dl>
          )}

          {payError && (
            <p role="alert" className="rounded-ui bg-state-error/10 px-4 py-3 text-sm text-state-error-strong">
              {payError}
            </p>
          )}

          {ownListing ? (
            <p className="text-sm text-ink-medium">This is your listing, so you can&apos;t buy it.</p>
          ) : (
            <Button size="lg" className="w-full" onClick={() => void pay()} disabled={!priced} loading={paying} leadingIcon={<Lock aria-hidden="true" />}>
              {paying ? "Opening Paystack…" : priced ? `Pay ${naira(priced.totalDue)} on Paystack` : "Pay on Paystack"}
            </Button>
          )}

          <ul className="space-y-2.5 text-sm">
            <li className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-trust" aria-hidden="true" />
              <span>Held in escrow. The seller is paid once you accept it, or 48 hours after it arrives if you don&apos;t report a problem.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <RotateCcw className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
              <span>
                If the order is cancelled, you get back everything you paid. If a dispute ends in a refund, you get the
                item price and delivery back; the escrow and processing fees are refunded only if the mediator decides
                so. Refunds go to the card or account you paid with.
              </span>
            </li>
          </ul>

          <p className="border-t border-ink/10 pt-4 text-sm text-ink-medium">
            You pay on Paystack&apos;s page by card, transfer or USSD; Scrowpoint never sees your card. By paying you agree to the{" "}
            <Link href="/legal/escrow-agreement" className="underline underline-offset-4">
              Escrow Agreement
            </Link>
            .
          </p>

          {!ownListing && (
            <ButtonLink href={`/gadget/${encodeURIComponent(gadget.id)}`} variant="ghost" className="w-full" onClick={onBackToGadget}>
              Not now
            </ButtonLink>
          )}
        </section>
      </div>
    </>,
  );
}

function Row({ label, value, was }: { label: string; value: string; was?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-ink-medium">{label}</dt>
      <dd className="text-right tabular-nums">
        {was && (
          <>
            <span className="sr-only">was </span>
            <s className="me-1.5 text-ink-medium">{was}</s>
            <span className="sr-only">, now </span>
          </>
        )}
        {value}
      </dd>
    </div>
  );
}

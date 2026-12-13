"use client";

import React from "react";
import { Clock, Pencil, ShieldCheck } from "lucide-react";
import type { GadgetListingData } from "@/components/GadgetListingCard";
import { DeliveryOptionsSummary } from "@/components/delivery/DeliveryOptionsSummary";
import { Button, ButtonLink } from "@/components/ui/button";
import type { EscrowQuoteDTO } from "@/lib/api";

export const nairaFromKobo = (kobo: number) => `₦${Math.round(kobo / 100).toLocaleString("en-NG")}`;
const naira = (amount: number) => `₦${Math.round(amount).toLocaleString("en-NG")}`;

/**
 * Title, price, delivery, what this buyer pays (the server's quote, when
 * signed in) and the one action: Buy with escrow. Nothing is charged here;
 * the buyer pays at checkout.
 */
export function BuyBox({
  gadget,
  quote,
  status,
  ownListing,
  staff = false,
  onBuy,
}: {
  gadget: GadgetListingData;
  quote: EscrowQuoteDTO | null;
  status: "loading" | "available" | "unavailable";
  ownListing: boolean;
  /** Staff accounts moderate the marketplace, so they can't buy. */
  staff?: boolean;
  onBuy: () => void;
}) {
  const deliveryLater =
    gadget.delivery?.feeMode === "checkout" &&
    quote?.deliveryFee === 0 &&
    (gadget.delivery.feeSameStateKobo > 0 || gadget.delivery.feeOtherStateKobo > 0);

  return (
    <div className="space-y-5 rounded-card border border-ink/15 bg-surface p-5 sm:p-6">
      <div>
        {gadget.sellerVerified && (
          <p className="mb-2 flex items-center gap-1.5 text-sm text-trust-strong">
            <ShieldCheck className="size-4" aria-hidden="true" />
            From an ID-verified seller
          </p>
        )}
        <h1 className="font-primary text-2xl font-semibold leading-tight tracking-[-0.03em] sm:text-3xl">{gadget.title}</h1>
        <p className="mt-3 font-primary text-3xl font-semibold tracking-[-0.03em] tabular-nums">{nairaFromKobo(gadget.price)}</p>
        <p className="mt-1 text-sm text-ink-medium">Held in escrow until you&apos;ve checked it.</p>
      </div>

      {gadget.delivery && <DeliveryOptionsSummary delivery={gadget.delivery} className="border-t border-ink/10 pt-5" />}

      <div className="border-t border-ink/10 pt-5">
        {quote ? (
          <dl className="space-y-2 text-sm">
            <Row label="Price" value={naira(quote.itemPrice)} />
            <Row
              label={`Escrow fee (${Math.round(quote.feeTierRate * 1000) / 10}%)`}
              value={naira(quote.platformFee)}
              was={quote.platformFee < quote.feeBeforeDiscount ? naira(quote.feeBeforeDiscount) : undefined}
            />
            {quote.gatewayFee > 0 && <Row label="Payment processing" value={naira(quote.gatewayFee)} />}
            {quote.deliveryFee > 0 && <Row label="Delivery" value={naira(quote.deliveryFee)} />}
            <div className="flex items-baseline justify-between gap-3 border-t border-ink/10 pt-3 text-base font-semibold">
              <dt>{deliveryLater ? "You pay, plus delivery" : "You pay"}</dt>
              <dd className="tabular-nums">{naira(quote.totalDue)}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-ink-medium">The escrow fee and your total are shown at checkout, before you pay anything.</p>
        )}
      </div>

      {ownListing ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-medium">This is your listing, so you can&apos;t buy it.</p>
          <ButtonLink href={`/seller/listings/${encodeURIComponent(gadget.id)}/edit`} variant="secondary" className="w-full" leadingIcon={<Pencil aria-hidden="true" />}>
            Edit listing
          </ButtonLink>
        </div>
      ) : staff ? (
        <p className="rounded-ui bg-surface-muted p-4 text-sm text-ink-medium">
          Staff accounts can&apos;t buy. To buy a gadget, use a personal account.
        </p>
      ) : (
        <div className="space-y-2">
          <Button size="lg" className="w-full" onClick={onBuy} disabled={status !== "available"} loading={status === "loading"}>
            Buy with escrow
          </Button>
          <p className="text-center text-sm text-ink-medium" role={status === "unavailable" ? "alert" : undefined}>
            {status === "unavailable" ? "This gadget can't be bought right now." : "You pay at the next step; nothing is charged yet."}
          </p>
        </div>
      )}

      <div className="flex items-start gap-3 rounded-ui bg-surface-muted p-4 text-sm">
        <Clock className="mt-0.5 size-4 shrink-0 text-ink-medium" aria-hidden="true" />
        <p>
          <span className="font-semibold">You get 48 hours to check it.</span> The seller is only paid once it reaches you and you
          accept it, or 48 hours pass without you reporting a problem.
        </p>
      </div>
    </div>
  );
}

function Row({ label, value, was }: { label: string; value: string; was?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-ink-medium">{label}</dt>
      <dd className="tabular-nums">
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

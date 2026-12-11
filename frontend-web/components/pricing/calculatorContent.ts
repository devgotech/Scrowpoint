import { DELIVERY_MAX, PRICE_MAX, groupThousands, percent } from "@/lib/priceInput";

/**
 * Words for the pricing calculator, kept apart from pricingContent.ts so the
 * calculator (which runs in the browser) pulls in nothing from the home page's
 * copy. Imports only from lib/. Every amount and rate comes from
 * lib/escrowFees.ts or lib/priceInput.ts, never typed by hand.
 */

/** "₦1,200,000" */
export function naira(n: number): string {
  return `₦${groupThousands(n)}`;
}

export const PRICING = {
  hero: {
    title: "See what you'll pay before you buy",
    lead: "Type the price. You'll see the escrow fee, Paystack's fee and what the seller gets.",
  },
  calculator: {
    priceLabel: "Item price",
    /** Read after the label by screen readers only, so the field says its unit. */
    unitForScreenReaders: " in naira",
    priceError: `Enter a price up to ${naira(PRICE_MAX)}.`,
    deliveryToggle: "Seller charges delivery?",
    deliveryLabel: "Delivery fee",
    deliveryHint: `Up to ${naira(DELIVERY_MAX)}. The seller gets it with the price.`,
    deliveryError: `Enter a delivery fee up to ${naira(DELIVERY_MAX)}.`,
    resultHeading: "Your estimate",
    emptyHint: "Enter a price to see the fees.",
    fixHint: "Change the amount above to see the fees.",
    rows: {
      itemPrice: "Item price",
      delivery: "Delivery",
      escrowFee: (rate: number) => `Escrow fee (${percent(rate)})`,
      paymentFee: "Paystack payment fee",
      total: "Total you pay",
      seller: "The seller gets",
    },
    /** The one line read to screen readers once typing settles. */
    summary: (total: number, seller: number) => `You pay ${naira(total)}. The seller gets ${naira(seller)}.`,
    note: "Estimate. Checkout shows the exact amount before you pay.",
  },
} as const;

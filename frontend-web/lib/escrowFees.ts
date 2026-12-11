/**
 * The buyer's fees, as the server charges them (core-backend/internal/db/models.go:
 * CalculateEscrowQuote, PaystackFee, WithPaymentFee). Used for estimates on
 * marketing pages; checkout always shows the server's own quote.
 */

/**
 * The escrow fee bands, lowest first: the rate applies to item prices up to
 * and including `upTo` naira (the last band has no limit).
 */
export const ESCROW_FEE_BANDS: readonly { upTo: number | null; rate: number }[] = [
  { upTo: 150_000, rate: 0.05 },
  { upTo: 750_000, rate: 0.025 },
  { upTo: null, rate: 0.015 },
];

/** The escrow fee rate for an item price in naira: 5% up to ₦150,000, 2.5% up to ₦750,000, 1.5% above. */
export function escrowFeeRate(priceNaira: number): number {
  const band = ESCROW_FEE_BANDS.find((b) => b.upTo === null || priceNaira <= b.upTo);
  return band ? band.rate : ESCROW_FEE_BANDS[ESCROW_FEE_BANDS.length - 1].rate;
}

/**
 * Paystack's fee rule (naira): `rate` of the whole charge plus `flat`, the
 * flat part waived while the charge is under `flatWaivedUnder`, and the fee
 * never more than `cap`. paystackFee() and the pricing page's words both read
 * this, so they cannot drift apart.
 */
export const PAYSTACK_RULE = { rate: 0.015, flat: 100, flatWaivedUnder: 2_500, cap: 2_000 } as const;

/**
 * Paystack's fee added to an amount so the amount is left after Paystack
 * takes its cut (see PAYSTACK_RULE), rounded up.
 */
export function paystackFee(amountNaira: number): number {
  if (amountNaira <= 0) return 0;
  const { rate, flat, flatWaivedUnder, cap } = PAYSTACK_RULE;
  let charge = amountNaira / (1 - rate);
  if (charge >= flatWaivedUnder) charge = (amountNaira + flat) / (1 - rate);
  return Math.min(Math.ceil(charge - amountNaira - 1e-9), cap);
}

export interface EscrowEstimate {
  itemPrice: number;
  deliveryFee: number;
  feeRate: number;
  escrowFee: number;
  paymentFee: number;
  /** What the buyer pays. */
  buyerTotal: number;
  /** What the seller is paid: the price and any delivery fee. Sellers pay no fee. */
  sellerReceives: number;
}

const toCent = (v: number) => Math.round(v * 100) / 100;

/** The buyer's total and the seller's payout for a price and a delivery fee paid at checkout (naira). */
export function estimateEscrow(itemPrice: number, deliveryFee = 0): EscrowEstimate {
  if (itemPrice <= 0) {
    return { itemPrice: 0, deliveryFee: 0, feeRate: 0, escrowFee: 0, paymentFee: 0, buyerTotal: 0, sellerReceives: 0 };
  }
  const feeRate = escrowFeeRate(itemPrice);
  const escrowFee = toCent(itemPrice * feeRate);
  const paymentFee = paystackFee(toCent(itemPrice + deliveryFee + escrowFee));
  return {
    itemPrice,
    deliveryFee,
    feeRate,
    escrowFee,
    paymentFee,
    buyerTotal: toCent(itemPrice + deliveryFee + escrowFee + paymentFee),
    sellerReceives: toCent(itemPrice + deliveryFee),
  };
}

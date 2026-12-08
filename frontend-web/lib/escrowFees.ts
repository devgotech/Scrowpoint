/**
 * The buyer's fees, as the server charges them (core-backend/internal/db/models.go:
 * CalculateEscrowQuote, PaystackFee, WithPaymentFee). Used for estimates on
 * marketing pages; checkout always shows the server's own quote.
 */

/** The escrow fee rate for an item price in naira: 5% up to ₦150,000, 2.5% up to ₦750,000, 1.5% above. */
export function escrowFeeRate(priceNaira: number): number {
  if (priceNaira <= 150_000) return 0.05;
  if (priceNaira <= 750_000) return 0.025;
  return 0.015;
}

/**
 * Paystack's fee added to an amount so the amount is left after Paystack
 * takes its cut: 1.5% + ₦100 (₦100 waived under ₦2,500), on the whole
 * charge, rounded up, capped at ₦2,000.
 */
export function paystackFee(amountNaira: number): number {
  if (amountNaira <= 0) return 0;
  let charge = amountNaira / (1 - 0.015);
  if (charge >= 2500) charge = (amountNaira + 100) / (1 - 0.015);
  return Math.min(Math.ceil(charge - amountNaira - 1e-9), 2000);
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

import type { EscrowEstimate } from "./escrowFees";

/**
 * Naira amounts typed into a field: parsing, grouping and the pricing
 * calculator's limits. Plain functions so the check script
 * (scripts/check-price-input.ts) can run them under Node.
 */

/** The pricing calculator's starting price: the home page's worked example. */
export const START_PRICE = 300_000;
/** The highest item price the calculator accepts, in naira. */
export const PRICE_MAX = 50_000_000;
/** The highest delivery fee the calculator accepts, in naira. */
export const DELIVERY_MAX = 100_000;

/**
 * The whole naira in what someone typed or pasted: every digit kept, anything
 * else ("₦", commas, spaces, letters) dropped. Empty or no digits is 0.
 * "₦1,200,000" and "1 200 000" are both 1200000; "007" is 7.
 */
export function parseNairaInput(raw: string): number {
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits === "") return 0;
  // Far past any limit; keeps the number exact and finite for huge pastes.
  const n = Number(digits.slice(0, 15));
  return Number.isFinite(n) ? n : 0;
}

/** "150,000" (fixed format, so server and browser print the same). */
export function groupThousands(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** "2.5%" */
export function percent(rate: number): string {
  return `${Number((rate * 100).toFixed(2))}%`;
}

/** An estimate's rows in whole naira, as a page shows them. */
export interface WholeNairaRows {
  itemPrice: number;
  deliveryFee: number;
  escrowFee: number;
  paymentFee: number;
  buyerTotal: number;
  sellerReceives: number;
}

/**
 * An estimate (lib/escrowFees.ts) rounded for display so the column adds up:
 * the total is the true total rounded to the nearest naira, and the Paystack
 * fee row is whatever is left after the other rounded rows. The total stays
 * true; the fee row may differ from the exact fee by ₦1.
 */
export function wholeNairaRows(estimate: EscrowEstimate): WholeNairaRows {
  const itemPrice = Math.round(estimate.itemPrice);
  const deliveryFee = Math.round(estimate.deliveryFee);
  const escrowFee = Math.round(estimate.escrowFee);
  const buyerTotal = Math.round(estimate.buyerTotal);
  return {
    itemPrice,
    deliveryFee,
    escrowFee,
    paymentFee: buyerTotal - itemPrice - deliveryFee - escrowFee,
    buyerTotal,
    sellerReceives: itemPrice + deliveryFee,
  };
}

/**
 * A field's text regrouped after an edit, and where the caret goes so it
 * stays after the same digit it followed ("1,2|00" typed to "12,3|00" etc.).
 * Leading zeros are dropped; an amount of 0 typed as zeros shows as "0".
 */
export function regroupInput(raw: string, caret: number): { text: string; value: number; caret: number } {
  const value = parseNairaInput(raw);
  const allDigits = raw.replace(/\D/g, "");
  const text = value > 0 ? groupThousands(value) : allDigits !== "" ? "0" : "";
  if (value === 0) return { text, value, caret: text.length };

  const leadingZeros = allDigits.length - allDigits.replace(/^0+/, "").length;
  const digitsBefore = raw.slice(0, caret).replace(/\D/g, "").length;
  let keep = Math.max(0, digitsBefore - leadingZeros);
  let pos = 0;
  while (keep > 0 && pos < text.length) {
    if (/\d/.test(text[pos])) keep -= 1;
    pos += 1;
  }
  return { text, value, caret: pos };
}

/**
 * Backspace with the caret just after a separator (",") in grouped text:
 * deletes the digit before it instead of the separator, which would only
 * regroup straight back. Returns null when the character before the caret is
 * a digit (or there is none), so the browser's own Backspace runs.
 */
export function backspaceOverSeparator(
  text: string,
  caret: number,
): { text: string; value: number; caret: number } | null {
  if (caret <= 0 || /\d/.test(text[caret - 1])) return null;
  let j = caret - 1;
  while (j >= 0 && !/\d/.test(text[j])) j -= 1;
  if (j < 0) return null;
  return regroupInput(text.slice(0, j) + text.slice(j + 1), j);
}

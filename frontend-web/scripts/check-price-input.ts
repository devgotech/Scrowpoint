/**
 * Check for the pricing calculator's input parsing and fee band edges.
 * Not shipped. Run from frontend-web:
 *   node --experimental-strip-types scripts/check-price-input.ts
 */
import assert from "node:assert/strict";

// Node's type stripping needs the ".ts" extension, which the app's tsconfig
// doesn't allow in static imports; dynamic imports keep both happy and typed.
const priceInputPath = "../lib/priceInput.ts";
const escrowFeesPath = "../lib/escrowFees.ts";
const { DELIVERY_MAX, PRICE_MAX, START_PRICE, groupThousands, parseNairaInput, regroupInput, backspaceOverSeparator, wholeNairaRows, percent } = (await import(
  priceInputPath
)) as typeof import("../lib/priceInput");
const { estimateEscrow, paystackFee, PAYSTACK_RULE } = (await import(escrowFeesPath)) as typeof import("../lib/escrowFees");

assert.equal(parseNairaInput("₦1,200,000"), 1_200_000);
assert.equal(parseNairaInput("1 200 000"), 1_200_000);
assert.equal(parseNairaInput("abc"), 0);
assert.equal(parseNairaInput(""), 0);
assert.equal(parseNairaInput("007"), 7);

assert.equal(groupThousands(1_200_000), "1,200,000");
assert.equal(groupThousands(0), "0");
assert.equal(groupThousands(999), "999");

// Regrouping keeps the caret after the same digit.
assert.deepEqual(regroupInput("₦1,200,000", 10), { text: "1,200,000", value: 1_200_000, caret: 9 });
assert.deepEqual(regroupInput("1 200 000", 9), { text: "1,200,000", value: 1_200_000, caret: 9 });
assert.deepEqual(regroupInput("30,0000", 6), { text: "300,000", value: 300_000, caret: 6 }); // typed a 0 mid-number
assert.deepEqual(regroupInput("3,00,000", 1), { text: "300,000", value: 300_000, caret: 1 }); // typed a comma: ignored
assert.deepEqual(regroupInput("30,000", 1), { text: "30,000", value: 30_000, caret: 1 }); // deleted the first 0 of 300,000
assert.deepEqual(regroupInput("007", 3), { text: "7", value: 7, caret: 1 });
assert.deepEqual(regroupInput("abc", 3), { text: "", value: 0, caret: 0 });
assert.deepEqual(regroupInput("00", 2), { text: "0", value: 0, caret: 1 });

// Backspace just after a comma deletes the digit before it.
assert.deepEqual(backspaceOverSeparator("300,000", 4), { text: "30,000", value: 30_000, caret: 2 });
assert.deepEqual(backspaceOverSeparator("1,200,000", 2), { text: "200,000", value: 200_000, caret: 0 });
assert.equal(backspaceOverSeparator("300,000", 3), null); // after a digit: the browser's own Backspace
assert.equal(backspaceOverSeparator("300,000", 0), null);

assert.equal(percent(0.025), "2.5%");
assert.equal(percent(0.05), "5%");

// Displayed rows (whole naira) always add up to the displayed total, which is the true total rounded.
for (const [price, delivery] of [
  [150_001, 0], [150_001, 20_000], [1, 0], [2_499, 0], [99_999, 7_777], [333_333, 0],
  [750_001, 0], [1_234_567, 55_555], [49_999_999, 100_000], [300_000, 0],
]) {
  const e = estimateEscrow(price, delivery);
  const r = wholeNairaRows(e);
  assert.equal(r.itemPrice + r.deliveryFee + r.escrowFee + r.paymentFee, r.buyerTotal, `rows sum at ${price}+${delivery}`);
  assert.equal(r.buyerTotal, Math.round(e.buyerTotal), `true total at ${price}+${delivery}`);
  assert.ok(Math.abs(r.paymentFee - e.paymentFee) <= 1, `fee row within ₦1 at ${price}+${delivery}`);
  assert.equal(r.sellerReceives, price + delivery);
}
assert.deepEqual(wholeNairaRows(estimateEscrow(300_000)), {
  itemPrice: 300_000, deliveryFee: 0, escrowFee: 7_500, paymentFee: 2_000, buyerTotal: 309_500, sellerReceives: 300_000,
});

assert.equal(estimateEscrow(150_000).feeRate, 0.05);
assert.equal(estimateEscrow(150_001).feeRate, 0.025);
assert.equal(estimateEscrow(750_000).feeRate, 0.025);
assert.equal(estimateEscrow(750_001).feeRate, 0.015);

// paystackFee follows PAYSTACK_RULE (lib/escrowFees.ts), the same constant the
// pricing page's words are built from: rate on the whole charge plus the flat
// amount, the flat amount waived while the charge is under flatWaivedUnder,
// capped. gross() and the cases below are derived from that constant.
const { rate, flat, flatWaivedUnder, cap } = PAYSTACK_RULE;
const gross = (amount: number, flatAmount: number) => Math.ceil((amount + flatAmount) / (1 - rate) - amount - 1e-9);
// The largest amount whose charge (amount / (1 - rate)) is still under the waiver edge.
const waiverEdge = Math.ceil(flatWaivedUnder * (1 - rate)) - 1;
assert.ok(waiverEdge / (1 - rate) < flatWaivedUnder && (waiverEdge + 1) / (1 - rate) >= flatWaivedUnder, "waiver edge");
assert.equal(paystackFee(1_000), gross(1_000, 0)); // charge under the edge: rate only
assert.equal(paystackFee(waiverEdge), gross(waiverEdge, 0)); // just under: no flat amount
assert.equal(paystackFee(waiverEdge + 1), gross(waiverEdge + 1, flat)); // at the edge: flat amount added
assert.equal(paystackFee(100_000), gross(100_000, flat));
assert.equal(gross(PRICE_MAX, flat) > cap, true);
assert.equal(paystackFee(PRICE_MAX), cap); // the cap
// Spot values from before the rule moved into one constant (behaviour unchanged).
assert.deepEqual([1_000, 2_462, 2_463, 100_000, 300_000, 2_000_000].map(paystackFee), [16, 38, 140, 1_625, 2_000, 2_000]);

assert.equal(PRICE_MAX, 50_000_000);
assert.equal(DELIVERY_MAX, 100_000);
assert.equal(START_PRICE, 300_000);

console.log("ok");

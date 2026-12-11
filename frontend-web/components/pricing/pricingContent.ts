import { FEE_BANDS, feeSentence } from "@/components/home/homeContent";
import { PAYSTACK_RULE } from "@/lib/escrowFees";
import { percent } from "@/lib/priceInput";
import { PRICING, naira } from "./calculatorContent";

export { PRICING, naira };

/**
 * Words for the pricing page (R6), in the home page's voice
 * (components/home/homeContent.ts has the voice card). Every amount and rate
 * comes from lib/escrowFees.ts or lib/priceInput.ts, never typed by hand.
 */

/** "1.5% plus ₦100, with the ₦100 waived under ₦2,500, and never more than ₦2,000" */
const paystackWords = `${percent(PAYSTACK_RULE.rate)} plus ${naira(PAYSTACK_RULE.flat)}, with the ${naira(PAYSTACK_RULE.flat)} waived under ${naira(PAYSTACK_RULE.flatWaivedUnder)}, and never more than ${naira(PAYSTACK_RULE.cap)}`;

export const FEE_TABLE = {
  heading: "The escrow fee, by price",
  intro: "The buyer pays one escrow fee, set by the item price. It's added at checkout, on top of the price.",
  columns: { price: "Item price", rate: "Escrow fee" },
  /** The bands as the home page labels them (lib/escrowFees.ts ESCROW_FEE_BANDS). */
  bands: FEE_BANDS,
  sellers: { title: "Sellers pay no fee", body: "The seller is paid the full price, plus any delivery fee they charged." },
  paystack: {
    title: "Paystack's payment fee",
    body: `Paystack charges ${paystackWords}. It's added to what the buyer pays, so nothing comes off the seller's money.`,
  },
} as const;

/** The pricing page's questions: the visible list and the FAQPage JSON-LD both read this. */
export const PRICING_FAQS: { q: string; a: string }[] = [
  {
    q: "When is the seller paid?",
    a: "When the buyer confirms the device is fine, or automatically when their 48 hours to check it end without a problem reported. The money then goes to the seller's bank account through Paystack.",
  },
  {
    q: "Who pays the escrow fee, and why?",
    a: `The buyer, at checkout: ${feeSentence()}. It pays for Scrowpoint holding the money until the device is checked, and for a mediator if something goes wrong.`,
  },
  {
    q: "What is Paystack's fee?",
    a: `It's what Paystack charges to take the payment: ${paystackWords}. The buyer pays it with the escrow fee, so the seller still gets the full price.`,
  },
  {
    q: "What if the seller charges for delivery?",
    a: "The delivery fee is paid at checkout and held with the item price. The seller is paid it with the price. The escrow fee is worked out on the item price only.",
  },
  {
    q: "What happens to the fee if there's a problem?",
    a: "Report it within the 48 hours and the money stays held. A mediator decides: a refund, release to the seller, or a partial refund. A full refund gives back the item price and any delivery fee. The escrow fee and Paystack's fee are kept unless the mediator returns them, which they can do, for example when the seller never sent the device. Return shipping is paid by whoever was at fault.",
  },
  {
    q: "Does the seller pay anything?",
    a: "No. Sellers pay no fee. The seller is paid the full price, plus any delivery fee they charged.",
  },
];

export const PRICING_FAQ_HEADING = "Questions about fees";

export const PRICING_CLOSE = {
  heading: "Buy or sell your next gadget.",
  lead: "Sellers pay nothing. Buyers get 48 hours to check.",
} as const;

export const PRICING_META = {
  title: "Fees for buying and selling gadgets | Scrowpoint",
  description:
    "See the escrow fee and Paystack's fee before you buy a used phone or laptop in Nigeria. The buyer pays the fee; sellers pay nothing and get the full price.",
} as const;

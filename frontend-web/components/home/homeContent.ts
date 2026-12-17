import { ESCROW_FEE_BANDS, estimateEscrow } from "@/lib/escrowFees";
import { groupThousands, percent, wholeNairaRows } from "@/lib/priceInput";
import type { ListingCategory } from "@/lib/listingCategories";

/**
 * Words and facts for the home page (R5). The visible FAQ and its JSON-LD both
 * read FAQS, so they can't drift apart. Every fact here is one the spec allows
 * (docs/superpowers/specs/2026-12-11-home-page-design.md, "Facts the page may
 * state"); the fee bands come from lib/escrowFees.ts.
 *
 * Voice card (design-taste-frontend copy-voice.md):
 *   Voice: plain and practical, like the waitlist page; a trader explaining the rules at the stall
 *   Pairs: firm, not loud; specific, not technical
 *   Person: "you" for the reader (buyer or seller), "we" for Scrowpoint's part; Scrowpoint by name, never "the platform"
 *   Sentences: mostly 8 to 18 words; one longer one where a rule needs explaining
 *   Humour: none; money is at stake
 *   House words: hold / held, check, seller, buyer, mediator, ID, IMEI or serial number, Paystack
 *   Never: "escrow" as jargon in headings, "protocol", "enforced", "engine", ALL CAPS, virtue words,
 *          invented numbers, reviews or press
 */

export const SITE = {
  name: "Scrowpoint",
  url: "https://www.scrowpoint.com",
  title: "Buy and sell used phones and laptops in Nigeria | Scrowpoint",
  description:
    "Buy and sell used phones, laptops and gadgets in Nigeria, with escrow. We hold the payment until the buyer has checked the device, within 48 hours of delivery.",
} as const;

/** The hard facts for the hero's fact line, in order. */
export const FACTS = ["48 hours to check", "Sellers ID-verified", "Paid through Paystack"] as const;

export const HERO = {
  heading: "Buy and sell used phones and laptops in Nigeria",
  subline:
    "Pay through Paystack and Scrowpoint holds the money. The seller is paid once you've checked the device, and you have 48 hours from delivery to do it.",
  browse: { label: "Browse gadgets", href: "/marketplace" },
  sell: { label: "Sell a gadget", href: "/seller/post-gadget" },
} as const;

/** Words on the hero figure (Fig 1): its status line and its description for screen readers. */
export const HERO_FIGURE = {
  readout: "Held by Scrowpoint · 48 hours to check",
  label:
    "A stack of coins locked in a round cage on a plinth, its lid bolted down and an orange lamp lit beside it. A dial wired to the bolt is set to 48 hours. Next to it, a phone lies under a magnifier on a gantry: the money stays locked in while the buyer checks the phone.",
} as const;

/** Section headings, in page order. */
export const HEADINGS = {
  problem: "Someone has to go first.",
  moneyFlow: "Where's your money?",
  shop: "Gadgets for sale now",
  protection: "Rules that protect every trade",
  sellers: "Selling on Scrowpoint",
  fees: "One fee, paid by the buyer",
  faq: "Questions",
  close: "Buy or sell your next gadget.",
} as const;

/** What goes wrong today when strangers trade gadgets (the waitlist's words). */
export const PAINS = [
  { title: "Fake bank alerts", body: "The phone is gone before the money ever lands." },
  { title: "Not what was listed", body: "A different model, a cracked screen, an iCloud lock." },
  { title: "Nobody to call", body: "Once you're blocked, the money is gone." },
] as const;

export const PROTECTIONS = [
  {
    title: "48 hours to check the device",
    body: "Look it over after delivery. If you say nothing, the seller is paid when the 48 hours end.",
  },
  {
    title: "Sellers verify their ID",
    body: "Every seller verifies with a photo of their ID and a selfie before they can post a listing.",
  },
  {
    title: "IMEI or serial number on every listing",
    body: "Each listing records the device's IMEI or serial number, so you can match it when it arrives.",
  },
  {
    title: "A mediator reviews problems",
    body: "Report a problem within the 48 hours and the money stays held while a mediator reviews it.",
  },
  {
    title: "Rulings can be appealed",
    body: "If you disagree with the mediator's decision, you can appeal it.",
  },
] as const;

export const SELLER_POINTS = [
  {
    title: "See the money before you ship",
    body: "The buyer pays first and Scrowpoint holds it. You can see it's held before you send anything.",
  },
  {
    title: "No fake bank alerts",
    body: "Buyers pay through Paystack, so there's no alert to fake.",
  },
  {
    title: "Sellers pay no fee",
    body: "The buyer pays the escrow fee at checkout. You're paid the full price.",
  },
  {
    title: "Verify your ID once",
    body: "Verify with your ID and a selfie once and it covers every listing after.",
  },
] as const;

/** The buyer's escrow fee bands, from lib/escrowFees.ts. */
export const FEE_BANDS: { label: string; rate: string }[] = ESCROW_FEE_BANDS.map((band, i) => {
  const prev = i > 0 ? ESCROW_FEE_BANDS[i - 1].upTo : null;
  const label =
    band.upTo !== null
      ? `Up to ₦${groupThousands(band.upTo)}`
      : `Above ₦${groupThousands(prev ?? 0)}`;
  return { label, rate: percent(band.rate) };
});

/** "5% on items up to ₦150,000, 2.5% up to ₦750,000 and 1.5% above that" */
export function feeSentence(): string {
  const parts = ESCROW_FEE_BANDS.map((band, i) => {
    if (band.upTo === null) return `${percent(band.rate)} above that`;
    return i === 0
      ? `${percent(band.rate)} on items up to ₦${groupThousands(band.upTo)}`
      : `${percent(band.rate)} up to ₦${groupThousands(band.upTo)}`;
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
}

export const FAQS: { q: string; a: string }[] = [
  {
    q: "Is it safe to buy a phone online in Nigeria?",
    a: "It's safe when the seller can't get your money before you've seen the phone. On Scrowpoint you pay through Paystack and we hold the money. The seller isn't paid until you confirm the device is fine or your 48 hours to check it end. Every seller has verified their ID.",
  },
  {
    q: "How does escrow protect me?",
    a: "Escrow means a third party holds the money until the deal is done. You pay through Paystack, Scrowpoint holds it, and the seller can see it's held before sending the device. After delivery you have 48 hours to check it. If something is wrong, report it within the 48 hours and the money stays held while a mediator reviews it.",
  },
  {
    q: "What does it cost?",
    a: `Sellers pay nothing. Buyers pay an escrow fee added at checkout: ${feeSentence()}, plus Paystack's payment fee.`,
  },
  {
    q: "I sell gadgets. What do I need?",
    a: "Verify your ID once with your NIN or BVN, then list your gadget with its IMEI or serial number. You'll see the buyer's money is held before you send anything, so there are no fake alerts. Selling costs nothing.",
  },
  {
    q: "What if the phone isn't as described?",
    a: "Report it within 48 hours of delivery. The money stays held while a mediator reviews the case and decides, and the decision can be appealed.",
  },
  {
    q: "How is the gadget delivered?",
    a: "By courier with tracking, through a driver from a motor park, or in person. When it arrives, check that the IMEI or serial number matches the listing.",
  },
  {
    q: "Do buyers need to verify their ID?",
    a: "No. Only sellers verify their ID, with their NIN or BVN, before they can post a listing.",
  },
];

/** The grey second sentence of the problem heading (the waitlist's words). */
export const PROBLEM_LEAD = "That's where it goes wrong." as const;

/** Fig 2, the balance scale beside the problem: the story it tells (the waitlist's words). */
export const BALANCE_FIGURE = {
  label: "Balance scale: the beam tips toward whoever goes first, until escrow holds both sides level.",
  buyerFirst: { lead: "The buyer pays first", detail: "and carries the risk" },
  sellerFirst: { lead: "The seller ships first", detail: "and carries the risk" },
  stepsIn: { lead: "Escrow steps in", detail: "under both sides" },
  holdsBoth: { lead: "Escrow holds both", detail: "nobody has to go first" },
} as const;

/** The worked example's price (lib/escrowFees.ts), shared by the fees section and Fig 3. */
const EXAMPLE_PRICE = 300_000;
const FEE_EXAMPLE_PRICE = `₦${groupThousands(EXAMPLE_PRICE)}`;

export type MoneyStepId = "pay" | "held" | "delivered" | "check" | "released" | "dispute";
export type MoneyHolder = "buyer" | "scrowpoint" | "seller";
export interface MoneyStep {
  id: MoneyStepId;
  title: string;
  body: string;
  /** Who has the money while this step is shown. */
  holder: MoneyHolder;
}

/**
 * The money flow in plain steps, for the "Where's your money?" figure. Each
 * names who holds the money. The last is the branch: what happens instead of
 * "released" when something is wrong.
 */
export const MONEY_STEPS: readonly MoneyStep[] = [
  { id: "pay", title: "The buyer pays", body: "You pay by card or bank through Paystack. The seller doesn't get the money yet.", holder: "buyer" },
  { id: "held", title: "Scrowpoint holds it", body: "We hold the money. The seller can see it's held before sending anything.", holder: "scrowpoint" },
  { id: "delivered", title: "The seller sends the device", body: "By courier with tracking, a motor-park driver, or in person.", holder: "scrowpoint" },
  { id: "check", title: "You check it for 48 hours", body: "Match the IMEI or serial number to the listing and look the device over.", holder: "scrowpoint" },
  { id: "released", title: "The seller is paid", body: "Confirm it's fine and the seller is paid. If you say nothing, the money is released when the 48 hours end.", holder: "seller" },
  {
    id: "dispute",
    title: "If something's wrong",
    body: "Report it within the 48 hours. The money stays held while a mediator reviews it, and the ruling can be appealed.",
    holder: "scrowpoint",
  },
];

/** Words around the money-flow figure (Fig 3). */
export const MONEY_FLOW = {
  intro: `Follow one ${FEE_EXAMPLE_PRICE} phone from payment to payout, and see who has the money at every step.`,
  price: FEE_EXAMPLE_PRICE,
  /** Fig 3 described for screen readers. */
  label:
    "A bench that shows where the money is. On the back rail a shuttle carries the buyer's coins under a vault, where a pin locks them in place, and on to the seller; a lamp lights for whoever holds them. On the front rail a phone with a price tag travels from the seller to the buyer's 48-hour dial. A short spur from there leads to a mediator's lamp, where the phone goes if something is wrong while the coins stay locked in the vault.",
  holders: {
    buyer: "Money with the buyer",
    scrowpoint: "Money held by Scrowpoint",
    seller: "Money paid to the seller",
  } satisfies Record<MoneyHolder, string>,
  /** The divider before the branch step: it happens instead of "released", not after it. */
  branch: "Or, instead",
  review: "a mediator is reviewing",
  /** The legend under the figure, keyed to its lamps. */
  legend: [
    { key: "buyer", label: "With the buyer" },
    { key: "scrowpoint", label: "Held by Scrowpoint" },
    { key: "seller", label: "Paid to the seller" },
    { key: "review", label: "A mediator reviews" },
  ],
  legendLabel: "Lamp colours",
  hoursLeft: (hours: number) => `${hours} h left to check`,
  previous: "Previous step",
  next: "Next step",
  controls: "Step through where the money is",
  stepOf: (step: number, total: number) => `Step ${step} of ${total}`,
} as const;

/** Shop category links: the sell form's category ids, with the marketplace's plural labels. */
export const CATEGORY_LABELS: Record<ListingCategory, string> = {
  smartphone: "Phones",
  laptop: "Laptops",
  tablet: "Tablets",
  wearable: "Watches",
  gaming: "Consoles",
};

export const SHOP = {
  all: { label: "See all gadgets", href: "/marketplace" },
} as const;

export const PROTECTION = {
  intro: "The same rules cover every order, whoever you're buying from.",
  more: { label: "Read the trust and safety rules", href: "/trust-and-safety" },
} as const;

export const SELLERS = {
  intro: "List your gadget once your ID is verified. The buyer pays first, and you ship when you see the money held.",
} as const;

/** One worked example, computed with lib/escrowFees.ts the way the server charges it. */
const EXAMPLE_ESTIMATE = estimateEscrow(EXAMPLE_PRICE);
/** The example's rows in whole naira, adding up the way the pricing calculator's do. */
const EXAMPLE = { ...wholeNairaRows(EXAMPLE_ESTIMATE), feeRate: EXAMPLE_ESTIMATE.feeRate };
export const FEE_EXAMPLE = {
  intro: "Sellers pay nothing. The buyer's escrow fee depends on the price, and Paystack's payment fee is added at checkout.",
  heading: `A ₦${groupThousands(EXAMPLE.itemPrice)} phone`,
  rows: [
    { label: "Phone price", value: `₦${groupThousands(EXAMPLE.itemPrice)}` },
    { label: `Escrow fee (${percent(EXAMPLE.feeRate)})`, value: `₦${groupThousands(EXAMPLE.escrowFee)}` },
    { label: "Paystack payment fee", value: `₦${groupThousands(EXAMPLE.paymentFee)}` },
  ],
  total: { label: "The buyer pays", value: `₦${groupThousands(EXAMPLE.buyerTotal)}` },
  seller: { label: "The seller is paid", value: `₦${groupThousands(EXAMPLE.sellerReceives)}` },
  more: { label: "See the fee calculator", href: "/pricing" },
} as const;

export const FAQ_MORE = { lead: "Something else?", label: "Contact support", href: "/support" } as const;

export const CLOSE_LEAD = "The money is held until the device is checked." as const;

import { HERO, PAINS } from "@/components/home/homeContent";

/**
 * Words for the trust and safety page (R7), in the home page's voice
 * (components/home/homeContent.ts has the voice card). The visible rules and
 * the FAQPage JSON-LD both read TRUST_FAQS, so they can't drift apart.
 *
 * Every number here is the backend's (core-backend, read only); the task
 * report lists each with its file and line:
 *   48 hours to check            services/escrow_service.go InspectionWindow
 *   3 days to send, 2 more once  services/ship_deadline.go ShipByWindow, ShipExtensionTime
 *   12 hours to answer           services/ship_deadline.go ShipExtensionAnswerWindow
 *   cancels itself 2 days later  services/ship_deadline.go ShipCancelAutoAfter
 *   held 24 hours for proof      services/ship_deadline.go ShipCancelHold
 *   24-hour evidence windows     services/dispute_service.go, dispute_seller.go, dispute_evidence_requests.go
 *   24 hours to appeal           services/dispute_appeals.go AppealWindow
 *   72 hours to send it back     services/dispute_service.go ReturnWindow, dispute_ruling_return.go
 *   48 hours for return address  services/dispute_return_address.go ReturnAddressWindow
 *   3 strikes in 90 days         services/seller_cancel.go StrikesToPause, StrikeWindow
 *   payout through Paystack      services/payouts.go
 * Change a number there and here together.
 */

export const TRUST_META = {
  title: "How Scrowpoint keeps your money safe | Scrowpoint",
  description:
    "Scrowpoint holds your payment until you've checked the device, with 48 hours from delivery. The rules on sending, problems, strikes and payouts.",
} as const;

export const TRUST_HERO = {
  heading: "How Scrowpoint keeps your money safe",
  lead: "You pay through Paystack and we hold the money. The seller is paid once you've had the device and 48 hours to check it.",
  /** The caption under Fig 1, in order. */
  stepsLabel: "How a trade works",
  steps: [
    "You pay. Scrowpoint holds the money.",
    "The seller sends the device.",
    "You check it for 48 hours, then the seller is paid.",
  ],
} as const;

/** What Scrowpoint does about each of the home page's three problems, in the same order. */
const ANSWERS = [
  "You pay through Paystack, and the seller sees the money held by Scrowpoint before sending anything. There's no alert to fake.",
  "Each listing records the device's IMEI or serial number. You get 48 hours after delivery to match it and look the device over, and the money stays held while you do.",
  "Scrowpoint holds the money, and every seller has verified their ID. Report a problem and a mediator reviews it.",
] as const;

/** Trust-page bodies that replace home's, by index; the rest keep home's words. */
const BODIES: readonly ({ body: string } | undefined)[] = [undefined, undefined, { body: "Once you're blocked, there's no one to ask." }];

export const STRANGER = {
  heading: "Paying a stranger online",
  lead: "Here's what goes wrong.",
  /** The home page's three problems, with a calmer last line than home's ("the money is gone"). */
  problems: PAINS.map((pain, index) => ({ ...pain, ...BODIES[index], answer: ANSWERS[index] })),
} as const;

export const TRUST_FAQ_HEADING = "The rules";

/** The rules: the visible list and the FAQPage JSON-LD both read this. */
export const TRUST_FAQS: { q: string; a: string }[] = [
  {
    q: "How long do I have to check the device?",
    a: "48 hours from delivery. Match the IMEI or serial number to the listing, and check the screen, battery, camera and that it isn't locked to someone else's account. If it's fine, confirm it and the seller is paid. If something's wrong, report it in the order within the 48 hours and the money stays held. If you do neither, the seller is paid when the 48 hours end.",
  },
  {
    q: "How long does the seller have to send it?",
    a: "3 days from when you pay. Before that runs out, the seller can ask once for 2 more days and say why. You accept or decline, and if you don't answer within 12 hours, it's granted. Once the time to send has passed, you can cancel; if you don't, the order cancels itself 2 days later. The money stays held for 24 hours, so a seller who did send it in time can show the courier's receipt. Otherwise you get everything back, our fee included, and the seller gets a strike.",
  },
  {
    q: "Why keep the payment and the chat on Scrowpoint?",
    a: "We can only hold money you pay through Scrowpoint. If a seller asks you to pay them directly, the money goes straight to them and nothing is held. A mediator reads the order's chat when deciding a problem, so a deal made on WhatsApp leaves them nothing to go on. If someone asks you to pay or talk outside Scrowpoint, report the listing or the account and our team reviews it.",
  },
  {
    q: "What if the device is fake, stolen or locked?",
    a: "Report it within the 48 hours. A case about a fake, stolen or locked device goes to a senior mediator. They can refund you before the device is sent back. We can't yet check whether a device is reported stolen or locked before it's sold, so check it as soon as it arrives.",
  },
  {
    q: "How does a mediator decide a problem?",
    a: "When you report a problem, you have 24 hours to add photos or video. If you add none, the case closes and the seller is paid, unless the device never arrived. Then the seller has 24 hours to accept it or contest it with their own evidence; if they don't answer, a mediator decides with what they have. A mediator can ask either side for more, with 24 hours to reply. The ruling is a refund, release to the seller, or a partial refund. It waits 24 hours, and in that time either side can appeal once to someone who didn't make the ruling. Their decision is final. If the final ruling is a refund, the seller has 48 hours to give a return address in the escrow room, and you then have 72 hours to send the device back with tracking, unless the mediator says no return is needed. The refund is paid once the return is settled. If the seller gives no address in time, you're refunded without sending it back. If you send nothing back, the seller is paid.",
  },
  {
    q: "What are seller strikes?",
    a: "A seller gets a strike for cancelling a paid order, or for not sending it in time and showing no proof it was sent. 3 strikes in 90 days pauses all their listings until our staff remove one. If you and the seller both agree to cancel before it's sent, you get everything back and nobody gets a strike.",
  },
  {
    q: "When does the seller get paid?",
    a: "When you confirm the device is fine, or when your 48 hours end with no problem reported. The money goes to the seller's verified bank account through Paystack, per order, with no balance to withdraw. If a problem is reported, the money stays held until it's settled.",
  },
];

/** The line under the rules: help with an order. The page's one call to action is the closing button. */
export const TRUST_FAQ_MORE = { lead: "A problem with an order?", label: "Contact support", href: "/support" } as const;

export const TRUST_CLOSE = {
  heading: "Buy with the money held.",
  lead: "Until you've checked the device.",
  /** The page's one call to action: the home page's own "Browse gadgets". */
  browse: HERO.browse,
} as const;

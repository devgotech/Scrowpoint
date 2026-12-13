import { SUPPORT_EMAIL } from "@/components/support/chat-window/storage";

/**
 * Words for the help and support page (R8), in the home page's voice
 * (components/home/homeContent.ts has the voice card). The visible answers and
 * the FAQPage JSON-LD both read SUPPORT_FAQS, so they can't drift apart.
 *
 * Each answer's `id` is its address on the page: the support chat's quick
 * links (components/support/FAQQuickLinks.tsx) go to /support#inspection and
 * the others, so keep the ids as they are.
 *
 * Every number is the backend's: the trust page's (components/trust/trustContent.ts
 * lists where), plus the return windows (services/dispute_service.go ReturnWindow,
 * dispute_ruling_return.go ReturnTransitAllowance, ReturnCheckWindow) and the
 * hold after account recovery (services/account_recovery.go recoveryPayoutHold).
 * "Report a problem" is the one name for the dispute action, as on its button.
 */

export const SUPPORT_META = {
  title: "Help and support | Scrowpoint",
  description:
    "Answers about held payments, the 48 hours to check a device, payouts, problems with an order, ID checks and signing in. Chat with us or email the support team.",
} as const;

export const SUPPORT_HERO = {
  heading: "Help and support",
  lead: "Answers to common questions, and how to reach us. A real person reads every message.",
} as const;

export const SUPPORT_FAQ_HEADING = "Common questions";

export interface SupportFaq {
  id: string;
  q: string;
  a: string;
  link?: { label: string; href: string };
}

/** The six answers: the visible list and the FAQPage JSON-LD both read this. */
export const SUPPORT_FAQS: readonly SupportFaq[] = [
  {
    id: "how-escrow-works",
    q: "How does Scrowpoint hold my payment?",
    a: "You pay through Paystack and Scrowpoint holds the money; the seller doesn't get it yet. The seller sends the device, and you have 48 hours from delivery to check it. If it's fine, the seller is paid. If something's wrong, report a problem and the money stays held until a mediator decides.",
  },
  {
    id: "inspection",
    q: "How do the 48 hours to check work?",
    a: "They start when the device is delivered. Match the IMEI or serial number to the listing, and check the screen, battery, camera and accessories, and that it isn't locked to someone else's account. If it's fine, release the payment to the seller. If something's wrong, open the order and choose Report a problem before the 48 hours end. If you do neither, the seller is paid when the 48 hours end.",
    link: { label: "Read the buyer protection rules", href: "/legal/buyer-protection" },
  },
  {
    id: "payouts",
    q: "When does the seller get paid?",
    a: "When the buyer releases the payment, or when their 48 hours end with no problem reported. The money goes through Paystack to the bank account you added in Settings, which must be in your verified name. If a problem is reported, the money stays held until it's settled.",
  },
  {
    id: "disputes",
    q: "How do I report a problem with an order?",
    a: "Open the order and choose Report a problem within your 48 hours to check. The money stays held while the case is open. You have 24 hours to add photos or video, such as an unboxing video. If you add none, the case closes and the seller is paid, unless the device never arrived. Then the seller has 24 hours to answer. If they accept, you send the device back. If they reply with their own evidence or don't answer, a mediator decides. If the device has to go back, you have 72 hours to send it with tracking, or the seller is paid. The money stays held until the return is settled. After a mediator's refund, the seller has 48 hours to check it once it has had 3 days to arrive. If the device never arrived, choose It hasn't arrived instead.",
  },
  {
    id: "identity",
    q: "Why do I need to verify my ID?",
    a: "Sellers verify their ID with a NIN or BVN and a quick selfie before they can sell and get paid. The name on your ID becomes your verified name, and your payout bank account must match it. It keeps fraudsters off Scrowpoint.",
    link: { label: "Verify your ID", href: "/verify-identity" },
  },
  {
    id: "account",
    q: "I can't sign in, or I lost my authenticator",
    a: "Reset your password with Forgot password on the sign-in page. If you lost your authenticator app, sign in with one of the recovery codes you saved. If you lost those too, choose Lost your authenticator and recovery codes on the code screen to ask for account recovery. Our team reviews every request, and once your account is recovered, payouts and bank account changes are paused for 72 hours.",
    link: { label: "Reset your password", href: "/forgot-password" },
  },
];

export const SUPPORT_CONTACT = {
  heading: "Ways to reach us",
  chat: {
    title: "Chat with us",
    body: "Send a message and we'll reply in the chat and by email. You'll get a ticket number.",
    action: "Start a chat",
  },
  email: {
    title: "Email",
    address: SUPPORT_EMAIL,
    body: "Add your order number if it's about an order.",
  },
  order: {
    title: "Problem with an order?",
    body: "Open the order and choose Report a problem. The money stays held while we look into it.",
    link: { label: "Your orders", href: "/escrow" },
  },
  security: {
    title: "Security issue",
    body: "Found a weakness in Scrowpoint? Email us. Never share your password or codes with anyone, including us.",
    address: "security@scrowpoint.com",
  },
} as const;

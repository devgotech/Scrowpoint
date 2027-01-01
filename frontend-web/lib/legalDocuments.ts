/**
 * The text of the legal pages (/legal/[slug]), and the one list of their
 * titles: the page, its sidebar and phone menu all read LEGAL_SLUGS and the
 * titles here, in that order. The slugs and titles live in lib/legal-slugs.ts.
 *
 * Email addresses in the text become mailto links when the page renders
 * (components/legal/LegalDocumentView.tsx), so write them out plainly.
 *
 * Everything here must match what the product actually does. When a rule
 * changes in code (fees, deadlines, what we store, who we share it with),
 * change it here in the same pull request. Facts were checked against the code
 * on 8 Dec 2026; context_docs/16_delivery_methods.md has the delivery rules.
 *
 * These are drafts written from the product, not legal advice: have a Nigerian
 * lawyer review them before launch.
 */

import { isLegalSlug, LEGAL_SLUGS, LEGAL_TITLES, type LegalSlug } from "./legal-slugs";

export { LEGAL_SLUGS, LEGAL_TITLES, isLegalSlug, type LegalSlug };

export interface LegalClause {
  title: string;
  /** Paragraphs. */
  body?: string[];
  /** A bulleted list after the paragraphs. */
  items?: string[];
  callout?: string;
}

export interface LegalDocument {
  /** Sentence case; also the sidebar label and the page title. */
  title: string;
  /** Shown as "Last updated <date>". */
  effectiveDate: string;
  summary: string;
  clauses: LegalClause[];
}

const EFFECTIVE = "8 December 2026";

export const LEGAL_DOCUMENTS_CONTENT: Record<LegalSlug, LegalDocument> = {
  "buyer-protection": {
    title: LEGAL_TITLES["buyer-protection"],
    effectiveDate: EFFECTIVE,
    summary:
      "When you buy on Scrowpoint, your payment is held until you've received the gadget and had 48 hours to check it. The seller is only paid once you release it, or once the 48 hours pass without you reporting a problem.",
    clauses: [
      {
        title: "1. Your payment is held, not sent to the seller",
        body: [
          "You pay through Paystack. The seller can't touch the money while the order is in progress. It's paid to them only when the trade ends in their favour.",
        ],
      },
      {
        title: "2. 48 hours to check the gadget",
        body: [
          "Your 48 hours start when you tap \"I've received it\" (\"I've collected it\" for park delivery, \"I have it\" when you meet in person). Check the screen, cameras, buttons, battery health, network, and that the device isn't locked to someone else's account. Check that the IMEI or serial matches the last 4 digits shown in your escrow room.",
          "We email you 12 hours before your 48 hours end. If you're happy, tap \"Release payment\". If you do nothing, the payment is released to the seller when the 48 hours end.",
        ],
        callout: "Report any problem before your 48 hours end. After that, the payment is released and can't be taken back.",
      },
      {
        title: "3. If something is wrong",
        body: [
          "Tap \"Report a problem\" in your escrow room and add photos. That stops the timer and holds the payment until a mediator decides. If the gadget never arrives, tap \"It hasn't arrived\". See the Dispute Rules for how this works.",
        ],
      },
      {
        title: "4. What isn't covered",
        items: [
          "Payments made outside Scrowpoint, for example a bank transfer straight to the seller. We can't hold or refund money we never received.",
          "Problems reported after your 48 hours have ended.",
          "Changing your mind about a gadget that matches its listing.",
        ],
      },
    ],
  },

  "seller-guarantee": {
    title: LEGAL_TITLES["seller-guarantee"],
    effectiveDate: EFFECTIVE,
    summary:
      "The buyer pays before you send anything, so you never ship to someone who hasn't paid. You receive your full asking price (and any delivery fee the buyer paid at checkout) once the trade completes. We don't charge sellers a fee.",
    clauses: [
      {
        title: "1. Paid before you send",
        body: [
          "You're told to send the gadget only after the buyer's payment is confirmed by Paystack and held for the order. Never send a gadget because of a payment alert, screenshot or message: check that your escrow room says the payment is held.",
        ],
      },
      {
        title: "2. When you're paid",
        body: [
          "The order completes when the buyer releases the payment, or when their 48 hours to check it end without a problem being reported. We then send your payout to your bank account through Paystack automatically. Bank transfers usually arrive quickly, but timing depends on Paystack and the banks.",
        ],
      },
      {
        title: "3. When a payout is held",
        body: ["We hold a payout, and tell you why, when:"],
        items: [
          "your identity isn't verified yet;",
          "you haven't added a bank account in your own name or your verified business's name, or the name on the account doesn't match (we check it by hand);",
          "your account was recently recovered: payouts pause for 72 hours as a safety measure.",
        ],
      },
      {
        title: "4. Returns",
        body: [
          "If a buyer returns a gadget, you check that it's the same device you sent: the IMEI or serial must match what you recorded when packing it. If it doesn't match, or it's in a worse condition, a mediator decides using the photos from each step.",
        ],
      },
    ],
  },

  "dispute-resolution": {
    title: LEGAL_TITLES["dispute-resolution"],
    effectiveDate: EFFECTIVE,
    summary:
      "When a buyer reports a problem, the payment stays held while both sides show their evidence. A Scrowpoint mediator decides based on that evidence.",
    clauses: [
      {
        title: "1. Opening a dispute",
        body: [
          "A buyer can open a dispute while the gadget is on its way (if it hasn't arrived) or during their 48 hours to check it. Opening a dispute stops the timer: nothing is released or refunded while it's open.",
        ],
      },
      {
        title: "2. Deadlines",
        items: [
          "The buyer has 24 hours from opening the dispute to add their evidence: photos, video, and a description of the problem.",
          "The seller has 24 hours to respond with their side.",
          "If a return is agreed, the buyer has 72 hours to send the gadget back.",
          "If a side misses its deadline, the mediator decides on the evidence they have.",
        ],
      },
      {
        title: "3. Possible outcomes",
        items: [
          "Refund the buyer: the item price and any delivery fee paid at checkout. Whether our escrow fee is refunded too depends on the case; it's refunded when the seller never sent the gadget.",
          "Release the payment to the seller.",
          "A partial refund: the buyer keeps the gadget and gets part of the item price back, an amount the mediator sets; the seller gets the rest. Our escrow fee isn't refunded on a partial refund.",
        ],
      },
      {
        title: "3a. Appealing a mediator's decision",
        items: [
          "The money moves 24 hours after a mediator decides. Until then, the buyer or the seller can appeal once from the escrow room, saying what was missed and adding any new photos.",
          "An appeal keeps the payment held. Someone who didn't make the first decision reviews the case, where possible, aiming to decide within 48 hours. They either keep the decision or replace it, and that decision is final: the money then moves straight away.",
          "A settlement both sides accepted, and a refund after the seller has checked a returned gadget, can't be appealed.",
        ],
      },
      {
        title: "4. Damage or loss in delivery",
        body: [
          "If a gadget is lost on the way, the seller carries the loss: the buyer is refunded, and the seller takes it up with their courier or driver.",
          "If it arrives damaged, the mediator looks at the packing photos and the IMEI check to decide whether it was damaged before it was sent. The seller can offer part of the item price back while the buyer keeps the gadget, and a mediator can suggest an amount; if the other side (or, for a suggestion, both sides) accepts within 48 hours, the money is paid out straight away. Otherwise the mediator decides.",
        ],
      },
      {
        title: "5. Counterfeit or stolen devices",
        body: [
          "A seller who sends a counterfeit, stolen, or account-locked device loses the dispute, and their account can be suspended. We may share information with the police when the law requires or allows it.",
        ],
      },
    ],
  },

  "escrow-agreement": {
    title: LEGAL_TITLES["escrow-agreement"],
    effectiveDate: EFFECTIVE,
    summary:
      "Scrowpoint holds the buyer's payment for each order until the trade ends, then pays the seller or refunds the buyer. Payments, payouts and refunds go through Paystack.",
    clauses: [
      {
        title: "1. Who processes the money",
        body: [
          "Card and bank payments, payouts to sellers, and refunds to buyers are processed by Paystack. Scrowpoint is not a bank, and a payment held for an order doesn't earn interest.",
        ],
      },
      {
        title: "2. When held money moves",
        body: ["Money held for an order is only paid out:"],
        items: [
          "to the seller, when the buyer releases it or their 48 hours to check the gadget end without a problem reported;",
          "to the buyer, when an order is refunded, for example after a dispute or when the seller never sends the gadget;",
          "split between them, when buyer and seller agree on a partial refund or a mediator decides one.",
        ],
      },
      {
        title: "3. Refunds",
        body: [
          "Refunds go back through Paystack to the card or account you paid with. How long they take depends on Paystack and your bank.",
        ],
      },
    ],
  },

  "escrow-rules": {
    title: LEGAL_TITLES["escrow-rules"],
    effectiveDate: EFFECTIVE,
    summary: "A checklist for the 48 hours you have to check a used gadget before the payment is released.",
    clauses: [
      {
        title: "1. Phones and tablets",
        items: [
          "Dial *#06# and check the IMEI ends in the 4 digits shown in your escrow room.",
          "Check it isn't signed in to someone else's iCloud or Google account.",
          "Screen and touch, Face ID or fingerprint, every camera, speakers and microphone.",
          "Battery health, charging, and that your SIM works (it isn't network-locked).",
        ],
      },
      {
        title: "2. Laptops",
        items: [
          "Serial number matches the listing.",
          "Not locked by a company (MDM) or a BIOS password.",
          "Keyboard, trackpad, screen, ports and charging; battery cycle count.",
        ],
      },
      {
        title: "3. If something's wrong",
        body: ["Report it before your 48 hours end, with photos or a short video showing the problem."],
      },
    ],
  },

  "kyc-policy": {
    title: LEGAL_TITLES["kyc-policy"],
    effectiveDate: EFFECTIVE,
    summary:
      "Sellers must verify their identity before they can list a gadget or receive a payout. Verification is done by our partner Smile ID.",
    clauses: [
      {
        title: "1. What you're asked for",
        body: [
          "You choose a government ID that Smile ID can check (such as your NIN), enter its number, and take a live selfie, which Smile ID compares with the ID's photo. If the check can't run, you can upload a photo of your ID and a selfie for a Scrowpoint staff member to review.",
        ],
      },
      {
        title: "2. What we keep",
        body: [
          "We keep the result: your verified name, date of birth, the type of ID, and the last 4 digits of its number with a scrambled (hashed) copy we use to stop the same ID being used on two accounts. The full ID number and the selfie stay with Smile ID. Photos uploaded for a manual review are kept in private storage that only reviewing staff can open.",
        ],
      },
      {
        title: "3. Your name",
        body: [
          "Your verified name becomes the name on your account. Payouts only go to a bank account in that name.",
        ],
      },
    ],
  },

  "prohibited-items": {
    title: LEGAL_TITLES["prohibited-items"],
    effectiveDate: EFFECTIVE,
    summary: "Only list gadgets you own and have the right to sell, described honestly.",
    clauses: [
      {
        title: "1. Not allowed",
        items: [
          "Stolen devices, or devices reported lost.",
          "Devices locked to an iCloud, Google, or company (MDM) account, or with lock-bypass software.",
          "Counterfeit or copied devices sold as the real brand.",
          "Listings with photos that aren't of the actual device.",
        ],
      },
      {
        title: "2. IMEI and serial numbers",
        body: [
          "Every listing needs the device's IMEI or serial number. Buyers see only the last 4 digits until they buy. We check that an IMEI is correctly formed; we don't yet check it against a stolen-device register, so buyers should still check the device when it arrives.",
        ],
      },
      {
        title: "3. What happens",
        body: ["We can remove a listing that breaks these rules, and suspend the seller's account."],
      },
    ],
  },

  privacy: {
    title: LEGAL_TITLES.privacy,
    effectiveDate: EFFECTIVE,
    summary:
      "This explains what personal data Scrowpoint collects, why, who we share it with, how long we keep it, and your rights under the Nigeria Data Protection Act 2023.",
    clauses: [
      {
        title: "1. Who we are",
        body: [
          "Scrowpoint (\"we\") runs the Scrowpoint marketplace at scrowpoint.com, where people buy and sell used gadgets with the payment held until the buyer has checked the gadget. We decide how your personal data is used, so we are its controller under the Nigeria Data Protection Act 2023 (NDPA).",
          "For anything about your data, email compliance@scrowpoint.com.",
        ],
      },
      {
        title: "2. What we collect",
        items: [
          "Account: your name, email address, phone number, location, profile photo, password (stored only as a one-way hash), store name if you sell, and whether you've turned on two-step sign-in. If you sign in with Google or Facebook, we store the ID they give us for your account.",
          "Waitlist: your name, email, phone, city, role, the gadgets you're interested in, and referral details.",
          "Identity verification (sellers): see Identity Verification. We keep your verified name, date of birth, ID type, the last 4 digits of the ID number and a hashed copy; the full number and selfie stay with Smile ID. Photos for a manual review are kept in private storage.",
          "Bank account (sellers): bank name, the last 4 digits of the account number, and the account name the bank returns. The full number is sent to Paystack to set up payouts and isn't stored by us.",
          "Trades: listings (including the device's IMEI or serial), orders, prices and fees, delivery details (courier and tracking, the delivery address you enter at checkout, or the parks and the driver's name and phone number), photos taken when packing and returning a device, disputes and their evidence, and your trade chat.",
          "Trade chat: we hide phone numbers, email addresses, links and bank account numbers in messages before saving them, to protect you from scams. Only the hidden version is kept.",
          "Support: your messages and ratings when you contact support, and reports you make about other users.",
          "Security: the device and browser you sign in from, your IP address, and when you signed in, so you can see and end your sessions and we can stop misuse.",
        ],
      },
      {
        title: "3. Why we use it, and our legal basis",
        items: [
          "To run your account and your trades, hold and pay out money, deliver gadgets, and handle disputes: to perform our contract with you.",
          "To verify sellers' identities, prevent fraud, and keep financial records: to meet legal obligations and our legitimate interest in a safe marketplace.",
          "To send emails about your account, orders and payouts: to perform our contract. We don't send marketing emails without your consent.",
          "To improve the product, using our own records: our legitimate interests. We don't use advertising or analytics trackers.",
        ],
      },
      {
        title: "4. What other users see",
        body: [
          "Buyers see a seller's store name (or first name), whether they're verified, and when they joined. Sellers see the buyer's first name, and the delivery details below when they send it with their own courier. For park delivery, the buyer sees the driver's name and phone number. Neither side sees the other's email or bank details, or the phone number on their account.",
          "When the seller sends it with their own courier, or because the courier we book can't collect it, the name, phone number and delivery address you enter at checkout are shared with that seller only for that order, once you've paid: in the escrow room and in the email telling them to send it. We delete it 14 days after the order ends (later if a dispute is still open), and the seller stops seeing it then; we can't delete the seller's copy of that email.",
          "Reviews are public: when a buyer rates a seller, anyone can see the stars, the comment, the buyer's first name, the item and the date on the seller's listings, with the seller's answer.",
          "A listing's inspection video is public, with its sound. It's recorded in your browser, which doesn't add your location; don't show your face, your address or the IMEI, or say personal details, while recording.",
          "Listing photos are public too. The photo of the IMEI or serial screen you add when selling is private: only the buyer, once they've paid, and the staff handling that order see it, through links that expire after a few minutes. Don't show the IMEI or serial in your other listing photos.",
        ],
      },
      {
        title: "5. Who we share it with",
        body: ["We use these providers to run Scrowpoint. They may only use your data to provide their service to us:"],
        items: [
          "Paystack: payments, payouts, refunds, and bank account name checks.",
          "Smile ID: identity verification.",
          "Resend: sending our emails. Zoho: our email inboxes, when you write to us.",
          "Google and Facebook: only if you choose to sign in with them.",
          "Cloudflare: storing photos and running our domain.",
          "Neon: our database. Render: our servers. Vercel: our website.",
        ],
      },
      {
        title: "6. Data stored outside Nigeria",
        body: [
          "Some of these providers store data outside Nigeria. Our database is in the United Kingdom (London) and our servers are in Germany (Frankfurt); email and website providers are based in the United States. We use providers that commit to protecting personal data, and we transfer data only as the NDPA allows.",
        ],
      },
      {
        title: "7. How long we keep it",
        items: [
          "Account details: while your account is open.",
          "Reviews: while the seller's account is open. If you close your account, reviews you wrote stay but show \"A Scrowpoint buyer\" instead of your name.",
          "Trades, payments and payouts: as long as the law requires us to keep financial and transaction records, even after you close your account.",
          "Your delivery address for courier delivery, whether the seller or Scrowpoint books the courier: until 14 days after the order ends (longer while a dispute about it is open), or until you close your account.",
          "Backups: we keep hourly copies of our data for 7 days.",
          "When we no longer need data, we delete it or remove what identifies you.",
        ],
      },
      {
        title: "8. Your rights",
        body: ["Under the NDPA you can ask us to:"],
        items: [
          "give you a copy of your personal data;",
          "correct data that's wrong;",
          "delete your data, except what the law requires us to keep (you can delete your account yourself in Settings);",
          "stop or limit how we use it, or object to a use based on our legitimate interests;",
          "send your data to you or another service in a common format;",
          "withdraw a consent you gave, at any time.",
        ],
        callout:
          "Email compliance@scrowpoint.com from the address on your account. We'll reply within 30 days. If you're unhappy with our answer, you can complain to the Nigeria Data Protection Commission (NDPC).",
      },
      {
        title: "9. Cookies and browser storage",
        body: [
          "We only use what the site needs to work: a secure cookie that keeps you signed in (sp_token), a cookie that tells the site you're signed in (sp_session), and storage in your browser for your profile, referral code, support chats, and how you last signed in (email, Google or Facebook, so the sign-in page can point you to it). We don't use advertising or analytics cookies. Signing in with Google or Facebook, or verifying your identity with Smile ID, loads their scripts, which follow their own policies.",
        ],
      },
      {
        title: "10. Security",
        body: [
          "Passwords are hashed, the sign-in cookie can't be read by page scripts, private photos (ID, IMEI screen, packing, returns, dispute evidence) are kept in private storage behind short-lived links, and you can turn on two-step sign-in. No system is perfectly secure: if we learn of a breach that affects you, we'll tell you and the NDPC as the law requires.",
        ],
      },
      {
        title: "11. Children",
        body: ["Scrowpoint is for people aged 18 and over. We don't knowingly collect data from children."],
      },
      {
        title: "12. Changes",
        body: [
          "If we change this policy in a way that matters, we'll tell you by email or in the app before the change takes effect. The date at the top shows when it last changed.",
        ],
      },
    ],
  },

  terms: {
    title: LEGAL_TITLES.terms,
    effectiveDate: EFFECTIVE,
    summary:
      "These terms are the agreement between you and Scrowpoint when you use scrowpoint.com. By creating an account you agree to them, and to the policies they link to.",
    clauses: [
      {
        title: "1. Who can use Scrowpoint",
        items: [
          "You must be 18 or older and able to enter a binding contract.",
          "One account per person. Keep your sign-in details safe: you're responsible for what's done with your account.",
          "To sell or receive payouts you must verify your identity (see Identity Verification) and add a bank account in your own name or your verified business's name.",
        ],
      },
      {
        title: "2. What Scrowpoint does",
        body: [
          "Scrowpoint is a marketplace. Sellers list used gadgets, buyers buy them, and we hold the buyer's payment until the trade ends. We aren't the seller of any gadget and we don't inspect gadgets ourselves. Each seller is responsible for their listing being accurate and for having the right to sell the device.",
        ],
      },
      {
        title: "3. Fees",
        items: [
          "Buyers pay an escrow fee on the item price: 5% up to ₦150,000, 2.5% up to ₦750,000, and 1.5% above that.",
          "Buyers also pay Paystack's payment processing fee, shown as its own line at checkout: 1.5% plus ₦100 (the ₦100 is waived under ₦2,500), capped at ₦2,000.",
          "If the seller charges for delivery at checkout, that fee is added to the buyer's total. The escrow fee isn't charged on delivery.",
          "Sellers pay no fee: they receive their full asking price, plus any delivery fee the buyer paid at checkout.",
          "Founding members and invited friends may get a discount on the escrow fee, and referrers may earn fee credit, as shown in the app. Credit has no cash value and expires as stated when you earn it.",
        ],
      },
      {
        title: "4. How a trade works",
        items: [
          "The buyer pays through Paystack. The order is cancelled if it isn't paid within 24 hours.",
          "The seller sends the gadget only once the escrow room shows the payment is held, and should send it within 3 days. When sending, the seller records photos of the packed device and the last 4 digits of its IMEI or serial.",
          "The buyer confirms they've received it, which starts 48 hours to check it (see Buyer Protection).",
          "The buyer releases the payment, or it's released when the 48 hours end, unless the buyer reported a problem.",
        ],
      },
      {
        title: "5. Delivery",
        body: [
          "Sellers choose which delivery methods they accept: a courier with tracking, a driver through a motor park, or meeting in person. They also choose whether the buyer pays for delivery at checkout (held with the order and refunded with it) or directly to the driver or park when collecting.",
        ],
        callout:
          "Scrowpoint holds the buyer's payment until the gadget arrives and is checked, but we aren't responsible for a gadget that is lost or damaged in delivery. If it's lost, the buyer is refunded and the seller takes it up with their courier or driver. If it arrives damaged, it goes to a mediator, and buyer and seller can agree to split the item price 50/50.",
      },
      {
        title: "6. Returns and disputes",
        body: [
          "Disputes follow the Dispute Rules. When a gadget is returned, whoever was at fault pays for the return: the seller if the gadget wasn't as described, the buyer if their claim fails. We don't accept returns because a buyer changed their mind about a gadget that matches its listing.",
        ],
      },
      {
        title: "7. Keep trades on Scrowpoint",
        body: [
          "Don't pay or ask for payment outside Scrowpoint for a gadget you found here, and don't use the trade chat to swap contact details to get around escrow. We can't protect a payment we never held, and we hide contact details in the chat for that reason.",
        ],
      },
      {
        title: "8. Things you mustn't do",
        items: [
          "List stolen, counterfeit, or account-locked devices (see What You Can't Sell).",
          "Give false information, use someone else's identity or bank account, or open accounts to get around a suspension.",
          "Make false claims in a dispute, or swap a device before returning it.",
          "Harass other users, or try to break into or overload our systems.",
          "Write a review that's untrue or not about the trade, or that includes insults, threats or anyone's private details. We can hide a review's comment and the seller's answer; its stars still count.",
        ],
      },
      {
        title: "9. Suspension and closing your account",
        body: [
          "We can remove listings and suspend accounts that break these terms or that we reasonably believe are involved in fraud. Money held for an order still goes where the trade's outcome says. You can close your account by emailing support@scrowpoint.com; we keep the records the law requires (see the Privacy Policy).",
        ],
      },
      {
        title: "10. Our responsibility",
        body: [
          "We work to keep Scrowpoint available and correct, but we provide it as it is. To the extent the law allows, we aren't liable for indirect losses, or for losses caused by other users, couriers, drivers, banks, or Paystack. Nothing in these terms limits rights you have under Nigerian consumer protection law that can't be limited.",
        ],
      },
      {
        title: "11. Changes to these terms",
        body: [
          "If we change these terms in a way that matters, we'll tell you before the change takes effect. If you keep using Scrowpoint after that, the new terms apply to you.",
        ],
      },
      {
        title: "12. Law and contact",
        body: [
          "These terms are governed by the laws of the Federal Republic of Nigeria. Questions: support@scrowpoint.com. Disputes about a trade: disputes@scrowpoint.com.",
        ],
      },
    ],
  },
};

/** The document for a slug, or null for an address that isn't one (the page 404s). */
export function getLegalDocument(slug: string): LegalDocument | null {
  return isLegalSlug(slug) ? LEGAL_DOCUMENTS_CONTENT[slug] : null;
}

/** The sidebar and phone menu list: slug and title, in LEGAL_SLUGS order. */
export const LEGAL_NAV = LEGAL_SLUGS.map((slug) => ({ slug, title: LEGAL_DOCUMENTS_CONTENT[slug].title }));

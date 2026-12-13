# UI redesign plan (R0–R20)

This audit was done on 9 Dec 2026. I read the code of every page in `frontend-web/app` and the components each one uses. I also ran the app locally against the staging API and opened the public pages. Each page is scored against the waitlist page (W5, `12_waitlist_redesign.md`), which is the standard: 5 means it matches the waitlist, 1 means it is far from it.

The goal: **no page should confuse anyone.** Each screen has one clear next step, uses plain words, and only makes claims that are true.

## The standard every page follows

1. **One job per screen.** There is one main button (a pill). At most one quiet secondary action sits beside it.
2. **Say it once.** A page explains a promise once. Where we can, we show it with a picture (the `components/iso` figures) instead of describing it.
3. **Plain words.** Headings are in sentence case, with an optional grey second line. They are not all-caps, have no "[01]" codes and don't use mono-font labels for normal text. Don't use jargon in user copy: KYC, protocol, SLA, merchant, token, NIMC, "Lock funds", "Arbitration", "Desk".
4. **Honest proof only.** No made-up numbers, badges, sample data or claims the product doesn't back up. Every fact matches the backend.
5. **Every state is designed.** Each page has a loading skeleton, an empty state, and an error with a "Try again" button. A failed load must never look like ₦0 or "no items".
6. **Shared parts.** Pages use one `Button` (primary pill, secondary outline, ghost), one `Field` (sentence-case label, 16px input, error under the field), one `Dialog`/`ConfirmDialog` (focus trap, Escape, labelled) and design tokens only. No raw `white`/`red-700`/`emerald-500`/hex values.
7. **Works on a phone.** Tap targets are at least 44px. Inputs use 16px text, so iOS doesn't zoom in. Tables become cards on small screens.
8. **Accessible.** Every input has a linked label. There are no buttons inside links and only one `<main>` per page. Accordions and nav use `aria-expanded` and `aria-current`.

## Page scores

| Area | Page | Score | Card |
|---|---|---|---|
| Shell | Navbar, bottom nav, footer, cookie modal, toast | 2 | R2 |
| Marketing | Home | 2 | R5 |
| | Pricing | 2 | R6 |
| | Trust & safety | 2 | R7 |
| | Legal | 3 | R8 |
| | Support | 4 | R8 |
| Auth | Login | 4 | R3 |
| | Register | 3 | R3 |
| | Forgot password | 1 | R3 |
| | Staff invite | 2 | R3 |
| Onboarding | Verify identity | 2 | R4 |
| | KYC handoff | 4 | R4 |
| Buyer | Marketplace | 3 | R9 |
| | Listing page | 2.5 | R10 |
| | Checkout | 3 | R11 |
| | Escrow room | 2 | R12 |
| | Orders list | 3.5 | R13 |
| | Notifications | 3 | R13 |
| | Saved | 4 | R13 |
| | Settings / profile | 2.5 | R14 |
| Seller | Post a gadget | 2 | R15 |
| | Dashboard | 3 | R16 |
| | My listings | 4 | R16 |
| | Edit listing | 4 | R16 |
| | Wallet | 3 | R17 |
| Admin | Dashboard | 2 | R18, R19 |
| | Dispute case | 3 | R19 |
| | Sub-pages (users, payouts, reports, support, waitlist, emails, audit) | 3 | R20 |

## Cards, in order

### R0 · Foundations: shared Button, Field, Dialog and page states
Every later card depends on this one.
- **`components/ui/button`.** Primary pill, secondary outline and ghost, each 44px tall, plus a loading state. Links that look like buttons use `asChild`, so no button sits inside a link.
- **`components/ui/field`.** Built from the waitlist's `Field`: a sentence-case label linked to its input, 16px text, an error under the field with `aria-invalid`, and the right `type`/`inputMode`/`autoComplete`.
- **`Dialog` and `ConfirmDialog`.** Focus trap, Escape and `aria-labelledby`. ConfirmDialog says what will happen and whether it can be undone.
- **Page states.** `PageSkeleton` and `ErrorState` (message plus "Try again"), alongside the existing `EmptyState`.
- **Heading style.** A sentence-case heading component with an optional grey second line, matching the waitlist.

### R1 · Honesty fixes (quick, before anything else ships)
- **Forgot password:** it says payouts pause for "24h". The real pause is **72 hours** (`core-backend/internal/emails/payments.go`). Remove "Zero-Knowledge Password Recovery Protocol" and the "PASSWORD_HASH_ROTATED // 200 OK" text.
- **Listing card:** rename the "Video inspected" badge (`GadgetListingCard.tsx:198`, `ListingVideoField.tsx:96`) to "Has video", because we don't review the video.
- **Post a gadget:** the "SmileID Biometric Verified" and "SmileID KYC" badges show for every seller (`post-gadget/page.tsx:389-395, 1422`). Remove them, and the "Merchant Fee 0.00%" strip.
- **Admin dashboard:** when the API can't be reached it shows sample disputes and ID checks with working Approve/Reject buttons (`(admin)/dashboard/page.tsx:62, 99`, plus `DisputeQueueDataTable`, `KYCManualApprovalQueue`, `EvidenceViewer`, `ReadonlyChatTranscript`). Show "Offline, try again" instead.
- **Checkout:** remove the invented `SP-ORD-${Date.now()}` order id (`gadget/[id]/page.tsx:241`), the mock fallbacks `SP-ORD-9421`/`g-001` (`checkout/[order_id]/page.tsx:53`), the mock defaults in `EscrowStatusBar.tsx:59-63` and the "GIG Logistics" courier fallback (`OrderSummaryCard.tsx:236`).
- **Escrow status bar:** completed and refunded orders show "48-Hour Inspection Active" (`escrow/[order_id]/page.tsx:422-435`).
- **Marketplace:** hidden default filters (`minPrice: 50000`, `kycOnly: true`, `marketplace/page.tsx:47-49`) can hide real listings behind "No gadgets listed yet". Remove them.
- **Notifications:** a failed load looks like an empty inbox (`notifications/page.tsx:74`).
- **Referral card:** check that the 50% fee discount, the ₦2,000 credit and the free founding purchase match what the backend actually pays.

### R2 · Global shell
- **Before launch**, guests see only the logo, "Sign in" and "Join waitlist". Hide the links that bounce them and the bottom nav.
- **Navbar:** one waitlist link instead of two, no buttons inside links, tokens instead of `bg-white`, 44px targets, and a 64px header like the waitlist.
- **Bottom nav:** a marketplace icon for "Market" (not a home icon), `aria-current`, and bottom padding so it doesn't cover the footer.
- **Layout:** only one `<main>` (the root layout wraps pages that render their own).
- **Cookie modal:** remove the full-screen modal. We only set necessary cookies, so keep a "Cookie settings" link in the footer.
- **Toast:** mount one provider, or delete it. **Footer:** bigger links.

### R3 · Auth: login, register, forgot password, staff invite
- **Login and register:** use the shared `Field`. Errors appear next to their field. Show only the real password rule ("8+ characters"). Drop the optional phone field. Offer Buy / Sell / Both like the waitlist. Fix the "verify your ID before you buy" copy: only sellers verify.
- **Forgot password:** three screens: email → "Check your email" → new password + confirm, inside the AuthForm frame.
- **Staff invite:** use the same header and fields. Show which email is being activated, add a show-password toggle, and check the 12-character rule as the person types.

### R4 · Verify identity and KYC handoff
- **Layout:** a focused page (AuthHeader, no full navbar). Heading "Verify your ID", one line of copy and one button.
- **Status screens:** plain pending and failed screens. Drop the spinning clock and the "Check Status Refresh" button; the page already polls.
- **Next step by role.** After success, buyers go back to what they were doing. Only sellers go on to post a gadget.
- **Copy:** remove the vendor errors and jargon (Biometric Protocol, NIMC, merchant).
- **Handoff page:** add a "Try again" button and the logo, and show different messages for an expired link and a network error.

### R5 · Home page on the waitlist pattern (needed at launch)
- **Structure:** a two-line headline and one pill, "Browse gadgets". Below it, Fig 1 (the escrow bench), then Fig 2 (the balance scale) with the three pains, then the FAQ, then a closing call to action.
- **Remove:** ValuePropGrid, the step cards, "P2P Escrow Engine v.2026" and the "ENFORCED" stamps.
- **Fee:** shown once, in one line.

### R6 · Pricing
- **Calculator first:** one price input (`inputMode="numeric"`), the result, and a three-row fee table.
- **Remove** the SaaS-style tier cards and the "Most common" badge.
- **FAQ:** the waitlist-style accordion.

### R7 · Trust & safety
- **Show the mechanism once:** Fig 1 with a three-step caption, Fig 2 beside "paying a stranger" problems, then the rules as an accordion with `aria-expanded`.
- **One call to action.** Remove the scare copy ("100% Loss of Device & Cash").

### R8 · Legal and support
- **Legal:**
  - The document title is the only `h1`, and the body text is 16px.
  - Unknown slugs show a 404 instead of Buyer Protection.
  - Remove the document IDs and the Paystack badge.
  - The support email is a `mailto` link.
- **Support:**
  - The shared button.
  - One name for the dispute action ("Report a problem").
  - Neutral icons; trust green is only for escrow.

### R9 · Marketplace and listing card
- **Headline:** sentence-case, without the bullet subline.
- **Search:** one labelled search component (reuse or remove `SearchBar`).
- **Escrow promise:** said once in the header. Remove the "Escrow Active" badge from every card.
- **Card:** fix the heart button nested inside the card link, and make it 44px.

### R10 · Listing page
- **Buy button:** "Buy with escrow", with the line "You pay at the next step; nothing is charged yet." Remove "Lock funds", "Agreed Marketplace Price" and "Price in Escrow".
- **Split the 880-line file** into `ListingGallery`, `ListingFacts` and `BuyBox`.
- **Fixes:**
  - The photo counter (currently reads "010").
  - Alt text on photos.
  - 44px Share, Save and video controls.
  - Tokens instead of `bg-white/95`.

### R11 · Checkout
- **Order of steps:** Delivery → review the total → one pill, "Pay ₦X on Paystack".
- **Trust lines:** two lines beside the button.
- **Order id:** no order id until the order exists.
- **Inputs and errors:** native radio inputs, and a retry button instead of "refresh the page".

### R12 · Escrow room: one "Next step" card
- **Next step card:** at the top, driven by a single `nextAction(state, role)` map. It shows the title, a one-line reason, the deadline as a date plus a countdown, one pill and at most one quiet link.
- **Before Release:** the IMEI and condition checklist comes *before* "Release payment".
- **Disputes:** dispute actions (respond, ship the return, accept an offer, appeal) move into that card.
- **Below the card:** the stepper, summary and evidence fold into collapsible details.
- **Remove** the "Desk" headers.
- **Split the 978-line file:** `useEscrowOrder` and `usePaystackPayment` hooks, plus `BuyerNextStep`, `SellerNextStep` and `ShipmentDetails`. Also split `DeviceCheckPanel` (1138 lines).

### R13 · Orders list, notifications and saved
- **Orders:** each row shows the next action and deadline ("Check by Thu 4pm", "Waiting for seller"). "You need to act" is pinned first. Dates and money use en-NG formatting.
- **Notifications:** the heading is "Notifications". There is an error state, and items are grouped by trade, with "Needs your action" first.
- **Saved:** a "Sold" or "Locked" overlay on the card image, and loading uses `GadgetListingSkeleton`.

### R14 · Settings / profile
- **Sections:** Profile, Verification, Sign-in & security, Invite friends, Delete account. Use tabs or anchors.
- **Copy:** remove "NUBAN settlements" and "merchant".

### R15 · Post a gadget
- **Real steps:**
  - Save the draft on every "Continue", with a "Saved" note.
  - Check each step before moving on, with errors next to their fields.
  - A step can only be revisited once it's done.
- **No guessed defaults** (Apple, 256GB, mint, 97% battery).
- **Photos:** a checklist of thumbnails to fill: front, back, screen on, IMEI screen, ports.
- **Labels:** linked to their inputs. Add "For parts" to match the edit page.
- **Split the 1562-line file:** four step components and a shared hook.

### R16 · Seller dashboard, my listings and edit listing
- **Dashboard:** a "Needs you" list at the top ("Ship order X by …"). Money appears as one line linking to the wallet. One "Post a gadget" pill replaces the dark banner and the triple wallet link. Add loading and error states.
- **My listings:** 44px targets and a skeleton list.
- **Edit listing:** photos can be added and removed (the IMEI stays fixed), and it shares fields with post-a-gadget.

### R17 · Seller wallet
- **Top line:** one sentence, "Next payout: ₦X to GTB ••1234", then the balance card, then the payouts list.
- **States:** balance skeletons and an error with retry. A failed request must not show ₦0.
- **Bank accounts:**
  - A component of their own, with "Make default" and "Remove".
  - No preselected bank.
  - The business check moves to its own step.
- **Jargon:** remove "NIBSS NIP Automated Rails".

### R18 · Admin: one layout and one route group
- **One route group:** move the `(admin)` pages into `app/admin/`, delete the `(admin)` group, and redirect `/dashboard` and `/disputes/*`. Update `lib/app-chrome.ts` and `lib/protected-routes.ts`.
- **Layout:** one `app/admin/layout.tsx` with a left nav (tabs on mobile) that shows counts: Disputes, Identity, Payouts, Support, Reports, Users, Waitlist, Emails, Audit, Staff. The copied shell comes out of each sub-page, and every page uses one width.
- **Confirmations:** use `ConfirmDialog` everywhere instead of `window.confirm`, including identity approve/reject, which has no confirmation today.

### R19 · Admin dashboard and dispute case
- **Dashboard:** a short "needs action" overview (`AdminSummaryStrip`) and nothing else. Remove the "Arbitration Officers Active" badge and the decorative copy.
- **Dispute case:** two columns, with case facts and evidence on the left and a sticky decision panel on the right (status, money held, actions). The transcript and history move into tabs.
- **Dispute queue:** filter chips, search, and cards on mobile.

### R20 · Admin sub-pages and support inbox
- **One table component** with filter chips and mobile cards, used across users, payouts, reports, waitlist, emails and audit.
- **Support inbox:** on mobile there is a "Back to list" from a ticket. Split `SupportInbox` (502 lines) and `SupportChatWindow` (628 lines).
- **Tokens:** remove the hard-coded `accent-[#FF5A25]` (admin waitlist).

### R21 · Clean-up
- **Delete dead components:** `AdminDisputeRow`, `ActionRequiredCard` (or reuse it in R12), `StackedCard`, `BankAccList` and `TransactionHistoryLedger`. Most are only used by `app/sandbox`.
- **One uploader:** merge `FileUploader` with the post-a-gadget photo grid.
- **Stale headers:** delete the file-header comments that describe an old design ("0px sharp cards", hex lists).

## Facts that must say the same thing everywhere
- **Who verifies ID:** sellers, before listing and before payouts. Buyers don't.
- **How long the ID check takes:** say one figure, and only once Smile ID's real timing is confirmed.
- **The dispute action:** called "Report a problem".
- **Payout pause after a password or security change:** 72 hours.
- **The inspection window:** 48 hours after delivery.
- **The buyer fee:** 5% up to ₦150,000, 2.5% up to ₦750,000, 1.5% above, plus Paystack's fee. Sellers pay nothing.

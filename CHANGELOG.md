# Changelog — Scrowpoint Workspace (`scrowpoint_workspace`)

All notable changes to the **Scrowpoint** full-stack workspace (`core-backend`, `media-service`, `frontend-web`, CI, and Render/Vercel deployment configuration) are documented here. Newest first.

---

## [Unreleased]
- **Fixes from testing on staging: trade chat, payout status and bank name check**:
  - **The trade chat updates by itself.** It loaded messages once, so the other side's replies only showed after a reload; it now checks every 5 seconds while the page is open. Your own message shows "Sending…" until it's saved, and "Not sent" if it wasn't (it said "Delivered" straight away). Times show in your own time zone; they were the server's (UTC).
  - **The other side is told about a new message**: an in-app notice for each message (it opens the escrow room), and an email at most once every 30 minutes per order (`order_message`). The bell checks for new notices every minute, and its notices open what they're about.
  - **The notifications page shows your real notifications.** It showed sample alerts (an iPhone 14 Pro Max, "SP-ORD-9421") to everyone. "Mark all read" now saves.
  - **Fix: digits in a tracking number were hidden as a phone number or bank account.** Only a phone number or 10-digit account number on its own is hidden now, not digits inside a longer code (`GIG-08031234567-NG`). The heads-up names only what was hidden; it listed "a phone number, bank account, email, or external link" every time.
  - **Fix: a completed order said "Seller payout credited to bank account"** even while the payout was waiting for a bank account. The seller now sees the payout's real state (sent, on its way, or waiting and why); the buyer sees that the seller is paid from escrow.
  - **Fix: a made-up account showed "CHIDI TECH ENTERPRISES".** When Paystack couldn't find an account, the name check showed a sample business name (while saving correctly refused it). It now uses the same lookup as saving: an account Paystack can't find says so.
- **Data is safe across deploys and restarts (M9)**: data lives in memory and is saved to Neon after each change. See `context_docs/15_data_storage.md`.
  - **Fix: a deploy could overwrite newer data.** Render runs the old and new server side by side during a deploy, and both saved; the old one's last save could undo changes made on the new one. A starting server now takes over saving before it loads (`application_writer`), and saves from the older server are refused. The older server stops its background jobs and answers 503 "the server is being updated" (with `Retry-After`) until Render stops it.
  - **Fix: a restart could refund a buyer twice.** Refunds were sent to Paystack before being saved, with no reference, so a crash between the two sent the refund again (twice the money on a 50/50 split). Refunds and payouts are now saved as "being sent" before the Paystack call, and not sent at all if that save fails. Refunds carry their own reference (`SP-RF-…`); when Paystack says it already has one, or never answered, the server looks it up by that reference instead of sending another.
  - **Earlier copies of each section are kept for 7 days**, one an hour (`application_service_state_history`), so one section can be put back after a bad save. The steps are in the new doc.
  - **`/health` reports saving:** the last successful save, whether saves are failing and since when, and whether a newer server has taken over. It always answers 200 and never saves, so it keeps answering while the database is unreachable.
- **The buyer sees Paystack's processing fee before paying, and pays exactly that total**: our checkout said ₦205,000 and Paystack then asked for ₦207,000.
  - **A "Payment processing (Paystack)" line.** Each naira order now adds Paystack's fee (1.5% + ₦100, no ₦100 under ₦2,500, capped at ₦2,000, worked out so it covers itself) to the total, after any discount or fee credit. Checkout opens the breakdown and says the total is exactly what Paystack charges; the escrow room's pay card and the receipt email show the fee too. "Pass fees to customers" is now off in the Paystack dashboard, so Paystack adds nothing. Funding records it as a `gateway_fee` ledger entry, so escrow holds the item price. Like the escrow fee, it's only refunded when a mediator refunds the fee too.
  - **Fix: a payment with Paystack's fee added on top was refused**, leaving the order at "Waiting for your payment" with the money taken. A charge now pays for the order when Paystack's `requested_amount` is the order total and the buyer paid at least that (webhooks without that field are checked with Paystack's verify API), and the API logs a warning to turn fee-passing off. A charge for any other amount is still refused; the buyer sees a plain message (don't pay again, contact support) instead of the raw error, and the order can't be cancelled, so the money isn't lost.
- **The escrow room, seller dashboard and marketplace show only real data (M5, M6, M7)**:
  - **Privacy fix: sellers could see the buyer's account.** Orders carried the buyer's full user record (email, phone, legal name) to the seller in `GET /api/orders/{id}` and the order list, until the next restart. Orders no longer keep it; the seller sees only `buyerName`, the buyer's first name.
  - **Escrow room chat (M5).** The server still added a made-up conversation to every order's chat (an iPhone 14 Pro Max, "Adeola", "Chidi Gadgets", ₦850,000 "safely locked"); it now starts empty, and demo messages saved on older orders are dropped when the chat is read. Each message records whether its sender is this order's buyer or seller (it used their account type, so a seller account buying showed as the seller), with their first name. The website loaded and sent messages under the short order code, so no real message ever showed; it now uses the order's id, shows "You" for your own messages, names the other party, and has replies for each side. The demo "Share Photo" button (a stock photo), "Seller Online", "replies in 2 mins" and the ₦850,000 dispute note are gone.
  - **Escrow room timeline.** Steps showed fixed dates (15 and 16 Oct 2026); they now show when the order shipped, was delivered and completed, and "Done" or "Now" for steps without a recorded time. The seller's settled note now says the payout goes to their bank automatically.
  - **Seller dashboard (M6).** It always showed four sample orders (the API's paged response wasn't read) and made-up totals (₦1,530,000 in escrow, "+14% MoM", "42 escrows"). It now lists the seller's real orders with the buyer's first name, sale price, status (including awaiting payment and refunded) and inspection time left, and shows money in escrow, on its way and paid out from the earnings summary. "ID verified" shows only for verified sellers; an empty account gets a prompt to post a gadget.
  - **Marketplace and gadget page (M7).** Six sample gadgets were mixed into the marketplace, and an unknown or loading listing showed a sample iPhone. The marketplace now shows only listings from the API, with loading, error and "nothing listed yet" states. The gadget page shows "This gadget isn't available" for a listing that doesn't exist or isn't live. The price breakdown used a fixed 2.5% fee and ₦4,500 courier; it now shows the server's quote for a signed-in buyer (fee tier, discount, Paystack charge, total), and says the total is worked out at checkout otherwise. The seller card's made-up rating and trade counts are gone.
  - **Fix: listings over ₦1,500,000 were hidden.** The price filter's top stop now means "any price".
- **Unpaid orders can be cancelled, and lapse after 24 hours (P6)**: starting checkout locks the listing, and an order nobody paid for kept it locked forever.
  - **The buyer can cancel.** The escrow room's "Waiting for your payment" card has "Cancel this order" with a confirm step (`POST /api/orders/{id}/cancel`). The order becomes `cancelled`, the listing is live again, and the seller is emailed that it's back on sale (`order_cancelled`).
  - **Unpaid orders lapse after 24 hours.** The 30-second payment sweep cancels them the same way and emails the buyer and the seller. The escrow status bar counts down the time left to pay.
  - **A payment on its way is never lost.** Before cancelling, the API asks Paystack about the order's checkouts: if one was paid, the order is funded instead and the buyer is told. If Paystack can't be reached, nothing is cancelled and the sweep tries again. A charge that still arrives after cancelling (a Paystack tab left open) is refunded in full and never enters escrow.
  - A cancelled order can't be paid; its fee discount and fee credit are freed for the buyer's next order. The escrow room shows the cancelled order with why, and "View the gadget". The trades list shows "Cancelled", and unpaid `created` orders now count as open.
  - `openapi.json` is regenerated from `openapi.yaml`; it was missing the payout, refund and admin money endpoints.
- **Paying works end to end, even when Paystack's webhook is late or missing**:
  - **Back from Paystack to the escrow room.** Paystack returned buyers to `/checkout/{id}?payment=complete`, which lost the gadget and showed "listing unavailable". It now returns them to the escrow room, which asks Paystack about the payment (`POST /api/payments/paystack/verify`) and shows "Funds held" as soon as it's confirmed. Old return links are forwarded there.
  - **The order is funded by Paystack's answer, not only the webhook.** The new check looks up this order's own checkouts with Paystack, and only funds escrow if the amount and currency match; it shares the webhook's code, so a late webhook is a no-op, not a second deposit.
  - **Unpaid orders have a way forward.** The buyer's escrow room said "Your payment is held safely in escrow" on unpaid orders, with no button. It now says nothing is held yet, with "Pay now" (a new Paystack checkout for the same order) and "I've paid, check again".
  - **Pressing Pay again carries on with the same order.** Starting checkout locked the listing, so a second try failed with "listing is not available" on the buyer's own order. It now reuses their unpaid order.
  - **No "order placed" email before paying.** The first order email is now "payment received", once Paystack confirms it.
  - **The escrow chat no longer starts with a demo conversation** that said ₦850,000 was "safely locked" on every order, paid or not.
- **Sellers are paid and buyers refunded for real, through Paystack (M3 + M4)**: payouts were marked "Completed" with a made-up reference and refunds only updated the ledger; no money moved.
  - **Each released order is paid out automatically.** When an order is released (by the buyer, the 48-hour timer or a mediator), its item price is sent to the seller's default bank account by Paystack transfer. There is no balance to withdraw: `POST /api/payouts` now returns 410, and `GET /api/payouts` lists one payout per order with its status, account, reference and, when held or failed, the reason in plain words. A sweep every 30 seconds sends them, checks transfers Paystack hasn't answered within 10 minutes, and resends one Paystack never received. The `transfer.success`, `transfer.failed` and `transfer.reversed` webhooks finish them.
  - **Payouts wait, not fail, when the seller has something to do:** verify their identity, wait out an account-recovery hold, add a bank account in their name (or wait for its name review), or add again an account saved before this change (Paystack needs a transfer recipient, now created when an account is added). The seller gets an email saying what to do, and the payout goes out once it's fixed. A refused transfer is marked failed, emailed, and tried again when the seller changes their account; admins can resend it.
  - **Refunds go back to the buyer's card or bank** through Paystack's refund API, for a refund ruling or the buyer's half of a split. By default the buyer gets the item price back and we keep our fee; the mediator can tick "Refund our fee too" (`refundFee` on the verdict). The refund email says how much, whether the fee is included and that it takes 5 to 10 working days. `GET /api/orders/{id}/refund` shows the buyer its status; the `refund.*` webhooks and a 10-minute check finish it.
  - **Fix: a 50/50 split left the order in dispute.** It now settles it: half the item price to the buyer (plus the fee if ticked), the rest to the seller, and the listing is marked sold.
  - **Admins:** `GET /api/admin/payouts` lists every payout and refund; `POST /api/admin/payouts/{id}/retry` and `/api/admin/refunds/{id}/retry` resend a failed one. No admin screen yet.
  - **Website:** the seller wallet shows money in escrow, on its way and paid out, and a real list of payouts with a note when one needs the seller's attention. The Withdraw button and the sample transaction list are gone. The mediator's verdict console has the "Refund our fee too" box and honest result messages.
  - **Testing without Paystack:** with no live key, `ENV` not production and `ALLOW_DEV_MOCK_PAYMENTS=true`, payouts and refunds complete at once with `TEST_` references. Without that flag and without a key, payouts wait with "not switched on yet" and nothing is sent.
- **IMEI checks at shipping, and returns the seller checks against them**: buyer-side fraud (a swapped device sent back, a false "not as described") had nothing to check against, and no return could be done from the website. Rules: `context_docs/13_delivery_and_release.md`.
  - **Security fix: anyone could act on a dispute.** The return, response, evidence, sub-case and appeal endpoints didn't check who was calling, so a buyer could "confirm" their own return and be refunded without sending anything back, and anyone signed in could read any dispute. Now each step is for the buyer or the seller only, at the right stage, and a dispute can only be read by its buyer and seller, an admin or the assigned mediator (others get 404). A resolved dispute can't be acted on again.
  - **Packing proof when shipping.** Marking an order shipped now needs at least one photo of the device packed, showing its IMEI label or `*#06#` screen, and the last 4 of the IMEI or serial in the box, which must match the listing. Photos are resized and stripped of location data in the browser, checked again by the API, and kept private (new upload purpose `shipping_proof`). The "order shipped" email tells the buyer which 4 digits to check.
  - **Device check in the escrow room.** Buyer and seller see the IMEI or serial ending recorded at listing and at packing, and the packing photos (`GET /api/orders/{id}/device-check`; never the full number).
  - **Returns.** The seller can accept a return or contest the claim. On a return, the buyer has 72 hours to send it back with courier, tracking and a photo. The seller then enters the IMEI or serial of what came back: the same device in the same condition refunds the buyer; a different device or damage needs notes and photos, opens a `return_mismatch` sub-case and holds the refund for a mediator. The mediator's case page shows the IMEI at each step side by side, with the photos.
  - The fake return-label URL is gone; no labels are issued yet. The website's unused call to a `return-shipment` endpoint that never existed is removed.
- **Founding and friend discounts, fee credit and referral rewards (W6, part 2)**: rules in `context_docs/14_referral_rewards.md`.
  - **One discount on the first purchase.** A founding member's first purchase in their first 90 days is fee-free, up to ₦3,000. Otherwise a referred buyer's first purchase is 50% off the fee, up to ₦3,000. Never both. Then any fee credit comes off what's left, and the fee never goes below zero. The breakdown is fixed on the order (`feeBeforeDiscount`, `feeDiscount`, `feeDiscountKind`, `feeCreditUsed`; `platformFee` is what's charged). Orders are priced under the order lock, so two checkouts at once can't both get the discount or spend the same credit.
  - **Unpaid checkouts hold the discount and credit for 24 hours.** After that, payment is refused (409, "start a new checkout") and the credit comes back. Refunded orders also return their credit and don't use up the first purchase.
  - **Fee credit ledger.** Earn, spend, return, expire and cancel entries, each with a reason; the balance is their sum. Credit is used soonest expiry first and expires 6 months after it's earned. `GET /api/credits/me` returns the balance, next expiry and entries. Admins: `GET /api/admin/users/{id}/credits`, `POST /api/admin/users/{id}/credits/cancel` (reason required) and `GET /api/admin/rewards/summary?month=YYYY-MM` (rewards against fees, flagged above 30%).
  - **Referrers earn ₦2,000 credit when a friend's first purchase completes**, for up to 10 friends. A sweep every 30 seconds pays it once the friend is verified, and not if the referrer is suspended or sold the friend the item, or they share a phone number, email, payout bank account or ID number (ID numbers are now kept as a keyed hash on each check to compare). The referrer gets the `ReferralReward` email (now about the friend's purchase, with the expiry date) and an in-app notice.
  - **Receipts** (email and `GET /api/orders/{id}/receipt`) show the fee, the discount and the credit used.
  - **Website:** checkout now uses the server's quote, so it shows the real fee (it showed 2.5% on everything plus a made-up ₦4,500 logistics fee), with the discount and credit lines and what you save. The escrow room shows them too. The profile page's invite card shows your fee credit, when it expires and how many friends have earned you credit. The waitlist FAQ explains the referral reward.
- **Identity checks no longer leave people stuck or uninformed (T2–T4)**:
  - **Upload your ID instead (T2).** When Smile ID can't start (not loaded, an error, or no ID types enabled), `/verify-identity` offers "Upload my ID instead": ID type (NIN slip, driver's licence, passport, voter's card), ID number and photos of the ID and a selfie. Photos go to the private bucket through `POST /api/media/presign` with the new purpose `identity_document` (JPEG, PNG, WebP or HEIC, up to 12 MB). `POST /api/kyc/submit` now needs both photos, refuses photos from another account's folder (403) and verified users (409), and keeps only the last 4 characters of the ID number. The page then says a person is reviewing it within 24 to 48 hours.
  - **Admins see what they're deciding (T3).** Each check in the admin review queue opens to show the person's phone, location, account date and verified name, Smile ID's reason, job ID, the name on the ID record, date of birth and last 4 of the ID number, earlier attempts, and for uploads the ID and selfie photos (5-minute links). Only each person's latest finished check is listed; unfinished Smile ID sessions no longer appear. Rejecting needs a reason the person sees (with starter reasons to edit), approving can record the legal name as printed on the ID, and a row leaves the queue only when the decision is saved; errors show on the row. Deciding an older check than the person's latest returns 409.
  - **People are told their result (T4).** The five identity emails are now sent: check started, needs a closer look, verified, didn't pass (with the reason) and verify again. Each also posts an in-app notice. They go once per status change, so a Smile ID result arriving by both webhook and the background check emails once. When a check needs a person, an alert goes to `COMPLIANCE_INBOX_EMAIL` (default: the support inbox).
  - **Fix:** a Smile ID approval found by the background check (instead of the webhook) skipped the account-recovery name check; both paths now apply it.
- **Signing out always goes to the sign-in page.** It only did on private pages, so signing out from the top menu on a public page (usually on desktop and tablet) left you where you were.
- **Invite-only before launch, cleaner sign-in, and chat history**:
  - **Invite-only sign-ups.** A new account needs an unused founding invite: the code from the invite link, or an invite sent to the email it signs up with. This applies to email, Google and Facebook sign-ups; existing accounts sign in as normal. The API refuses others with 403 and a pointer to the waitlist. On by default outside development; `SIGNUP_MODE=open` lifts it at launch (`invite_only` forces it on).
  - **Signed-out visitors see the waitlist.** Before launch, the home page, marketplace, gadget pages, pricing and trust pages redirect signed-out visitors to `/waitlist` (keeping `?ref=`). Sign-in, sign-up, password reset, legal, support and the KYC hand-off stay open, and anyone signed in browses as normal. The logos and "Register" link point to the waitlist. `NEXT_PUBLIC_LAUNCH_MODE=open` lifts it (on by default in production builds, off in `next dev`).
  - **Fix: a founding invite could go to the wrong account.** Opening someone's invite link while signed in (an admin checking it, say) gave that account their founding place, and the admin list showed them as signed up. Now an account that existed before the invite was sent, under another email, is refused, and the invite stays free for the person it was sent to.
  - **Sign-in and sign-up are simpler.** Removed the quick-fill test accounts, the offline demo sign-in, the trading-hub dropdown and the technical copy. Sign-up asks for buy or sell, full name, optional phone, email and password. "By creating an account, you agree to the Terms and Privacy Policy" replaces the checkbox, so the Google button works straight away instead of staying greyed out. Google and Facebook only show where they're set up.
  - **One footer.** Public, sign-in and single-task pages use the waitlist's footer (copyright, social links, Support, Privacy, Terms, Home), replacing the large marketing footer and the one with the made-up currency picker.
  - **Support chat keeps earlier chats.** "Your chats" lists a customer's chats with their status and last message (an account's from any device, a guest's from this device, via `GET /api/support/conversations`). Starting a new chat no longer ends the current one, so an unfinished chat can be reopened, and unsent text is kept per chat.
- **Buyers confirm delivery and release payment (M1 + M2, part 1)**: once an order shipped, nothing could start the 48-hour check or pay the seller with a ledger entry, and the escrow room ran on sample data. Rules and research: `context_docs/13_delivery_and_release.md`.
  - **Received starts the 48 hours.** `POST /api/orders/{id}/received` (buyer only, while in transit) moves the order to `inspection_period` and sets `inspectionExpiresAt` to 48 hours later.
  - **Release pays the seller once.** `POST /api/orders/{id}/release` (buyer only, during the 48 hours) completes the order, writes the release to the escrow ledger and marks the listing sold. Buyer releases and the automatic release at 48 hours both go through one path that claims the order before paying, so two at once can't pay twice. Wrong person gets 403, wrong time 409. `confirm-receipt` still works as the older one-step path.
  - **"It hasn't arrived"** opens a dispute that needs no video from the buyer; the seller has 24 hours to show proof of delivery.
  - **Escrow room uses the real order:** real item, amounts, seller name, tracking and the real 48-hour deadline. The sample data and the stage switcher are gone. The chat and stepper times are still sample data.
  - **Security fix:** `POST /api/escrow/fund` let a buyer mark their own order paid without paying. The route is removed; only a verified Paystack payment (the webhook, which checks amount and currency) funds escrow.
- **Founding invites and invite links (W6, part 1)**: admins can invite people from the waitlist, and accounts are linked to their founding place and to whoever referred them. Rules: `context_docs/14_referral_rewards.md`.
  - **Admin invites:** `/admin/waitlist` has "Invite next N" (by queue place) and "Invite selected", plus a founding-invite column (waiting, invited, account created) and two new CSV columns. `POST /api/admin/waitlist/invite` marks people invited and emails each one the founding invite with a `/register?invite=CODE` link, about two a second. People already invited are skipped.
  - **Linking accounts:** the website keeps `?invite=` and `?ref=` from the link someone arrives on and, once they're signed in, sends them to `POST /api/referrals/claim`. A founding invite works once; an invited waitlist email is also linked without the link (so Google sign-ups count). The referrer is set once, in the account's first 7 days, and can't be the account itself.
  - **Invite link for everyone:** `GET /api/referrals/me` gives each account its own code (founding members keep their waitlist code). The profile page shows the link, a founding member badge and the fee-free deadline.
  - **Founding invite email** now states the perk: first purchase fee-free, up to ₦3,000, within 90 days. The fee waiver itself, friend discount and referrer credit are not built yet (part 2).
- **Waitlist is honest, private and emails people**: the page and API showed made-up numbers and let anyone look up a sign-up's details. Now:
  - **Real numbers only.** The list starts at 0 of 500 instead of a hard-coded 384 (the page showed 412), and the invented "recent sign-ups" feed and the seeded "Chidi Tech Hub" entry are gone. Saved data is cleaned when the API starts: the seeded entry is dropped and places are renumbered by join order. Until 50 people have joined, the page says "500 founding places" instead of showing a count. Missing answers are left empty instead of filled with a fake phone number, city and gadgets.
  - **Privacy fix:** `GET /api/waitlist/status?email=` returned that person's name, phone, city and referral code to anyone, and joining again with someone's email did the same. Status now takes only `?code=` and returns first name, place and invite count; a repeat sign-up returns `alreadyJoined` with no details.
  - **Confirmation email:** joining sends "You're on the Scrowpoint waitlist" with a link to the person's place and invite link (`/waitlist?code=…`). A repeat sign-up re-sends it at most once a day. Sign-ups are limited to 20 per hour per IP address, and fields have length limits.
  - **The page no longer fakes success:** if the sign-up fails it shows the error instead of a made-up place and referral code. The placeholder WhatsApp number is removed.
  - **Admin waitlist:** `/admin/waitlist` lists everyone with search and a CSV download (`GET /api/admin/waitlist`, `GET /api/admin/waitlist/export`, admins only). CSV cells that start like a formula are escaped.
- **Sellers can mark an order as shipped**: nothing could move a paid order to in transit, so the buyer never got tracking, the shipped email never sent and the buyer couldn't confirm receipt. Now:
  - `POST /api/orders/{id}/ship` with `{carrier, trackingNumber}` moves an order from `funds_held` to `in_transit` and emails the buyer the `order_shipped` template. Only the listing's seller can call it (403 otherwise, 409 if the order isn't waiting for shipment). The courier is up to 60 characters and the tracking number up to 64 letters, digits, spaces and `- _ / .`.
  - In the escrow room the seller gets a shipping desk with a courier and tracking form while the order is paid; afterwards both sides see the courier and tracking number. Buyers see "waiting for the seller to ship" instead of the payout buttons until then.
- **Sellers can publish real listings with real photos**: the sell page used sample stock photos and sent a form the API ignored, so nothing could be published, and the marketplace, gadget page and checkout read fields the API never returned and fell back to sample data. Now:
  - Photos are resized (max 1600 px) and re-saved as JPEG on the seller's phone, which removes GPS and other camera metadata, then uploaded straight to the public R2 bucket. The API reads each photo back and deletes any that isn't a JPEG of 200–4096 px or still carries EXIF/XMP data. A listing takes 1–10 photos, and only photos the seller uploaded this way (no stock or third-party images).
  - The sell page saves details to the seller's draft (resumed on return, photos included) and publishes it. It needs the model, IMEI or serial, a price, the city it ships from and at least one photo, and starts empty instead of pre-filled with a sample iPhone. Failures are shown instead of a made-up listing number.
  - Listings store storage, colour, battery health, IMEI (with a check-digit test), city and state. The marketplace, gadget page and checkout show the real title, price, photos, location, battery health and the seller's notes; the gadget page hides the video tab when a listing has no video.
  - **Privacy fix**: public listing responses included the seller's full account (email, phone, legal name). They now show only a public profile (store name or first name, verified, rating, member since) and the last 4 characters of the IMEI.
  - New settings on the core API: `S3_PUBLIC_BUCKET_NAME`, `CDN_BASE_URL`, `MAX_PHOTO_UPLOAD_MB` (3). `POST /api/media/presign` and `/complete` take `purpose: "listing_photo"`.
  - Plan for Cloudflare image resizing (`NEXT_PUBLIC_IMAGE_RESIZING=cloudflare`, already wired, off by default) and for the Python media service as a background worker: [context_docs/10_media_pipeline.md](context_docs/10_media_pipeline.md).
- **Support chat works like a proper help desk**:
  - **Each person has their own chat.** The chat used to be tied to the browser, so whoever signed in next saw the previous person's conversation. Now each account (and guests) has its own conversation on a device, and the API only returns a signed-in customer's chat to that account.
  - **New chat and End chat** in the chat header. An ended chat takes no more messages; the customer can rate it (1–5 stars and a comment) and start a new one. Staff can still reopen it.
  - **One agent per customer.** A ticket is assigned to the first agent who replies (or who clicks "Assign to me"); others can't reply until they take it over, which is recorded in the ticket's activity. The inbox shows who has each ticket and filters by Mine / Unassigned.
  - **Agent ratings.** Ratings count for the assigned agent. Admins see every agent's average and recent comments in the support inbox; support agents see their own.
  - New endpoints: `POST /api/support/conversation/end`, `POST /api/support/rating`, `POST /api/admin/support/tickets/{n}/assign`, `GET /api/admin/support/ratings`.
- **Staff list shows new invitations straight away**: after inviting a support agent or mediator, the admin dashboard's staff list reloads, so the pending invitation appears without refreshing the page.
- **Render docs match the Frankfurt services**: `render.yaml`, the README, the setup and release guides named the old Oregon services (`scrowpoint-core-backend`, `-oxlt`), and the old Blueprint kept deploying them while suspended. They now name `scrowpoint-api-staging` and `scrowpoint-api`; `render.yaml` is a reference for their settings, not a Blueprint. Steps to stop the old Blueprint and delete the Oregon services are in `context_docs/8_render_region_move.md`.
- **Smile ID identity checks use the right Nigerian ID types**:
  - The ID step offered only "National ID (older format)", a 10-digit number. Smile ID's Biometric KYC for Nigeria takes the 11-digit NIN, BVN or NIN slip, or the 16-character virtual NIN, so the 10-digit type is gone. Which of these appear still depends on what Smile ID has enabled on the account.
  - In Smile ID's sandbox, testers pick a test identity on the verify page (verified, manual check, face mismatch, ID not found, spoof, high risk, errors), and the sandbox returns that identity's result. Before, staging used a fixed setting that was empty, so sandbox checks failed. `POST /api/kyc/smile/session` takes an optional `sandboxOutcome`; `GET /api/kyc/status` lists `sandboxOutcomes` in sandbox only. Production ignores both.
  - All 14 Smile ID Biometric KYC test identities are supported, with clear messages for `internal_error` and `age_requirement_not_met`.

### Designed email templates

- **Every email now has a designed layout**: emails used to be single paragraphs of plain text written inside the handlers. They now use one layout in Scrowpoint's design system, in the style of Headspace's emails: the wordmark, an illustration, a big heading, short copy, one black pill button, a help line and footer links. Each email also has a plain-text version.
- **One illustration per kind of email**, drawn as isometric objects: a key in a lock for security emails, a parcel on a conveyor for orders, coin stacks for payments, an ID card under a camera for verification, a balance scale for disputes, a counter bell for support, a mailbox for welcome emails and a warning beacon for staff alerts. They're attached as images inside the email, so they show without "load remote images".
- **Moved onto the templates**: email verification, password reset, email change codes and alerts, account recovery code, approval and decline, the support receipt, staff replies and the support team alerts. Subjects and template names are unchanged.
- **Order and payout emails are now sent**: buyers are emailed when they place an order, when their payment is held, when the gadget ships, when their 48-hour inspection starts, 12 hours before it ends, and a receipt when the sale completes (or a refund notice after a dispute). Sellers are emailed when it's time to ship, when funds are released, when a withdrawal is paid out, and when a payout account is held, approved or rejected. Emails show the order as "#3F2A9C1B", as the app does.
- **Templates ready for emails the app doesn't send yet**: identity checks, disputes, onboarding, sign-in and password alerts, failed or requested payouts, payout freezes, and the other staff alerts in `context_docs/7_email_architecture.md`.
- For developers: templates live in `core-backend/internal/emails`; `go run ./cmd/emailpreview -out ../email-previews` writes every one with sample data to open in a browser. Illustrations are rebuilt from `tools/email-art`.

---

## [2.11.0] — 2026-12-05
### Customer support desk, support agents and faster email

- **Customer support reaches real people**: the support chat used to answer with canned replies ("A Senior Escrow Officer has received your inquiry… under 3 minutes") while no one was told about the ticket. Now:
  - Each new ticket emails the support inbox (`SUPPORT_INBOX_EMAIL`, default `support@scrowpoint.com`), and follow-ups do too, at most every 10 minutes per ticket. The customer gets a "we've received your message" email with the ticket number.
  - Admins read and answer tickets in the new **Support inbox** (`/admin/support`, linked from the admin dashboard and from each alert email). Replies appear in the customer's chat and are emailed to them; tickets can be closed and reopened.
  - The chat sends one honest acknowledgement per ticket and no automatic answers, checks for staff replies while open, lets guests leave an email for replies, and no longer shows invented replies when sending fails.
  - Signed-in customers' tickets use their account's name and email; guests can't claim a user id, and receipts never repeat a guest's message (so the form can't be used to send text from our domain). New tickets, messages and receipts are rate-limited.
  - Conversation keys are now random (they were the time in milliseconds, so other people's chats could be guessed and read), and reading a conversation no longer stores anything.
  - New staff endpoints: `GET /api/admin/support/tickets`, `GET /api/admin/support/tickets/{n}`, `POST …/{n}/reply`, `POST …/{n}/status`.
- **Support chat is fast, and email works on Render's free plan**: opening a ticket took 15–31 s because the API sent the team alert and the customer's receipt before answering, and on Render's free plan (which blocks outgoing SMTP on ports 25, 465 and 587) each send waited for the 15-second timeout and failed. Support emails now go out in the background, so the chat answers in milliseconds. When `SMTP_HOST` is `smtp.resend.com`, every email (sign-up codes, resets, support) is sent through Resend's HTTPS API with the same key (`SMTP_PASSWORD`), which isn't blocked and is quicker. The chat checks for replies every 4 s (was 15 s) and the staff inbox refreshes the open ticket every 4 s and the list every 10 s (were 15 s and 30 s), only while the tab is visible. The chat window now fits short screens, keeping its header and message box on screen.
- **Support agents and staff permissions**: admins can invite **support agents** as well as mediators (Admin dashboard → Invite staff). Support agents land on a **Support desk** (`/admin/support`) and can only read, answer, close and reopen tickets; every other admin page and API returns them to the desk or 403. Admin routes now ask for a permission (`admin`, `disputes`, `support`) that each role grants, instead of listing roles, so new staff roles are a one-line change (see [context_docs/9_staff_roles.md](context_docs/9_staff_roles.md)). Each ticket records which staff member replied, closed or reopened it ("Staff activity", never shown to customers). New: `POST /api/admin/staff/invitations {email, role}` (`/api/admin/mediators/invitations` still works); invitations saved earlier stay mediator invitations.
- **Help centre at `/support`**: common questions (escrow, the 48-hour inspection, payouts, disputes, identity checks, sign-in problems), "Start a chat", email, and security contact. Linked from every footer and from the chat, whose quick links now open these answers instead of sending them as tickets.
- **Dependency security updates**: `golang.org/x/crypto` 0.31.0 → 0.59.0 (fixes 16 advisories in its `ssh` packages, 7 critical), `minimatch` 11.0.10, the weekly Go and frontend minor/patch updates, GitHub Actions `checkout`/`setup-*` v7, and higher minimum versions for `uvicorn`, `pillow`, `python-multipart`, `python-dotenv` and `PyJWT` in the media service.
- **Go 1.27 and Python 3.15**: the API image builds on `golang:1.27-alpine` and the media service on `python:3.15-slim`; CI (Quality Gates and CodeQL) now tests with the same versions, so production never runs a version CI skipped.
- **API services move to Frankfurt**: `render.yaml` sets `region: frankfurt` (next to the Neon database in London and closer to users in Nigeria); see [context_docs/8_render_region_move.md](context_docs/8_render_region_move.md).

---

## [2.10.1] — 2026-12-05
### Faster API responses and issue templates

- **API responses no longer wait seconds on a database save**: after every request (even `/health`) the API rewrote every section of the saved state to Postgres in a ~15-statement transaction, one request at a time. With the database in another region that took 3–6 s per request, so the website's health check (5 s limit) showed the API as unavailable and sign-in timed out. The API now writes only the sections that changed, in a single statement; requests that change nothing make no database call.
- **GitHub issue templates**: bug report and feature request forms (environment, area, steps, priority); blank issues are off and security reports point to `security@scrowpoint.com`.
- **Release steps** documented in `BRANCHING_AND_RELEASES.md`.

---

## [2.10.0] — 2026-12-05
### Resumable sign-ups, per-category email, Swagger docs and safer deploys

- **An unfinished sign-up can be started again**: someone who left at the email-code step (for example after a refresh) can sign up again with the same email instead of being told the account exists. The new details and password replace the old ones and any earlier session is ended. This only applies while the email is unverified and the account has no verified identity, legal name, 2FA, Google/Facebook link or admin/mediator role; otherwise the email stays taken.
- **Signing in to an unverified account goes to the email-code step**: password and 2FA sign-ins send a fresh code and finish at the code screen, then continue into the app.
- **Password reset no longer shows a fake "verified" account**: the success button used a demo sign-in that made a local, verified-looking user until the next refresh. It now goes to the sign-in page with the email filled in. Completing a reset from the emailed link marks the email as verified and signs out every other session. The frontend also no longer keeps a stale "verified" flag when the server says the email is unverified.

- **Deploys no longer fail on a state-save collision**: during a Render deploy the old and new instances can save at the same time; each save wrote the service sections in random order, so Postgres could cancel one as a deadlock and the new instance exited ("Initial PostgreSQL application state save failed"). Sections are now saved in a fixed order, the start-up save retries up to 5 times with increasing pauses, and database errors now include Postgres's own message.

- **Email architecture** ([context_docs/7_email_architecture.md](context_docs/7_email_architecture.md)): the plan for inboxes on `scrowpoint.com` (Workspace/Zoho) and automated senders on `mail.scrowpoint.com` (Resend).
- **Per-category email senders with Reply-To**: each email has a category (`security`, `orders`, `payments`, `verification`, `disputes`, `support`, `onboarding`, `internal`) that picks its From (`SMTP_FROM_<CATEGORY>`) and Reply-To (`SMTP_REPLY_TO_<CATEGORY>`), falling back to `SMTP_FROM_EMAIL`. All existing emails (verification codes, password reset, email change, account recovery) are tagged `security`. Reply-To addresses must be bare addresses.
- **Email log and statistics**: every send is recorded (category, template, result, masked recipient) and persisted; per-day counts and the latest sends are at `GET /api/admin/email-stats?days=30` (admin). Each send also logs one `[EMAIL]` line.
- **`security.txt`** at `/.well-known/security.txt` on the website, pointing to `security@scrowpoint.com`.

- **Trade chat and account-name lookup work with the sign-in cookie**: both routes only looked for an `Authorization` header, so browser users (who now sign in with the `sp_token` cookie) got 401 in the escrow chat and the anonymous account lookup without the legal-name match. The cookie now counts as signed in.
- **Trade chat is limited to the order's parties**: a real order's chat can only be read or posted to by its buyer, its seller, and admins/mediators (others get 403). Chat without signing in is only available when `ENV=development`; demo rooms such as `ORD-90210` still work there.

- **`render.yaml` matches the code**: lists exactly the variables each service reads (core backend: database, sessions, website URLs, first admin, Paystack, Smile ID, Google/Facebook, SMTP, R2/S3, `MAX_VIDEO_UPLOAD_MB`; media service: storage and image settings). Secrets and per-environment values use `sync: false`, so a Blueprint sync never overwrites dashboard values, and `ENV` is no longer hard-coded to `production`. Removed keys the code never reads (`MEDIA_SERVICE_URL`, `JWT_EXPIRATION_HOURS`, `PAYSTACK_PUBLIC_KEY`).
- **Swagger docs now served**: `/docs` (Swagger UI), `/openapi.json` and `/openapi.yaml` on every API. The handler existed but was never registered, so these returned 401. The spec moves to 2.9.0: 121 paths / 130 operations (51 new: two-step sign-in and recovery, Google/Facebook, Smile ID v3 and phone hand-off, email change, payout accounts, evidence uploads, waitlist, support, admin identity and staff tools), corrected admin paths, removed dead routes, and documents both Bearer and `sp_token` cookie sign-in. "Try it out" defaults to the API serving the page.
- **Docs**: README, `BRANCHING_AND_RELEASES.md` and `api_tests.http` updated for the API domains (`api.scrowpoint.com`, `api-staging.scrowpoint.com`), Vercel hosting, merge-commit promotions and the current API.

---

## [2.9.0] — 2026-12-03
### Security hardening: httpOnly sessions, CodeQL fixes and conflict-free promotions

- **Session token in an httpOnly cookie**: sign-in responses set `sp_token` (`HttpOnly`, `SameSite=Lax`, `Secure` outside development), so page scripts can no longer read it. The auth middleware accepts the cookie when there is no `Authorization` header; cookie-authenticated `POST`/`PUT`/`DELETE` requests must also send `X-Scrowpoint-Client` (CSRF protection). Logout and rejected sessions clear the cookie. The frontend stopped storing the token or raw sign-in responses in `localStorage` and keeps only a non-secret `sp_session` flag. Bearer tokens still work for API clients.
- **CodeQL fixes**: recipients must be a bare, validated address and the `To:` header is built from it only; email subjects reject control characters and body line endings are normalised (`go/email-injection`). Smile ID webhook and status values are stripped of line breaks before logging (`go/log-injection`). Video previews only use same-origin `blob:` URLs for `video/*` files (`js/xss-through-dom`).
- **Clearer 2FA errors**: a correct but already-used authenticator code now says "already used; wait for the next code" instead of "invalid", and doesn't count toward the 5-try limit. Wrong codes show a hint to set the phone's clock to automatic.
- **Promotions use merge commits**: the dev → staging promotion merges with `--merge` instead of `--squash`, which had made every promotion conflict. CodeQL now also runs on `main`, which its ruleset requires.
- **Dependencies**: refreshed vulnerable frontend packages (including the `cross-spawn` audit failure), added the `font-heading` token and `tw-animate-css` import; Dependabot bumps for `golang-jwt/jwt` 5.2.2, `pgx` 5.9.2, `x/crypto` 0.52.0 and the AWS S3 SDK.
- **`.env` files are no longer tracked** in git (`core-backend/.env`, `media-service/.env*`).

## [2.8.0] — 2026-11-30
### Two-step sign-in, account recovery, payout safety and admin identity tools

- **Two-step sign-in (TOTP)**: set up from Settings → Security with a QR code, confirm with a code, and get 10 one-time recovery codes. Password, Google and Facebook sign-ins then return a short-lived challenge token that can only finish sign-in, log out or start recovery (`POST /api/auth/login/2fa`).
- **Lost-authenticator recovery**: from the code screen, explain what happened and confirm a code emailed to the account; an admin reviews the request. Approval removes 2FA, signs out every session, freezes withdrawals and payout-account changes for 72 hours, and makes verified sellers pass a fresh ID check whose name must match the one on file. Signing in with the authenticator cancels an open request.
- **Payout accounts in the verified legal name**: bank accounts are resolved through Paystack and must match the KYC legal name; mismatches wait for admin review. Withdrawals need approved KYC and, with 2FA on, an authenticator code.
- **Email change** confirmed by codes sent to both the old and the new address (and the authenticator code when 2FA is on).
- **Optional inactivity sign-out** after 30 minutes.
- **Admin identity panel**: look up a user's verification history, request re-verification, review held payout accounts and account-recovery requests.
- **Fixes**: logout now revokes the session on the server and leaves private pages; the mobile escrow badge and the notification bell use live data (none for guests); new `/escrow` trades page with an empty state; unconfigured Google/Facebook buttons show "coming soon" instead of a demo account picker; avatar icons collapsed behind a "use an icon instead" option; Paystack keys read from the root `.env` in Docker Compose.

## [2.7.0] — 2026-11-29
### Verified social sign-in and Smile ID v3 identity checks

- **Google and Facebook sign-in** verify the provider's token on the backend (Google ID token, Facebook Graph API) instead of trusting the browser.
- **Smile ID v3 / web SDK v12** biometric KYC with dynamic ID types per country, a signed webhook as the source of truth, and reconciliation of jobs whose webhook never arrived.
- **Continue on your phone**: a QR code hands a desktop KYC session to a phone with a 30-minute, KYC-only session.
- **Verified legal names**: the name on the ID becomes the account's legal name, locked until an admin requests re-verification.
- Navigation bar configuration updates.

## [2.6.0] — 2026-11-20
### Token-driven design system, staff access control and session fixes

- **Design tokens**: every colour, radius and small font size lives in one `@theme` in `globals.css`, with a responsive base radius (8/6/4 px).
- **Next.js 16.4.6** security upgrade.
- **`npm run dev:local` / `dev:staging`** point the local frontend at the local or the staging API (production is blocked unless explicitly allowed).
- **Sessions validated on every request**: logout, suspension and role changes take effect immediately; sign-up creates a real session.
- **Mediators** only see and rule on disputes assigned to them; sellers need approved KYC.
- **Fixes**: password hashes now survive restarts (they were dropped from saved state, locking everyone out), admin assign/suspend/dismiss routes match the frontend, and the KYC review queue works.
- **Cookie consent modal** (NDPR) component and sandbox demo.
- CodeQL code scanning gate documented as a branch ruleset.

## [2.5.0] — 2026-11-08
### Storage choices, Neon, CI and registration consent

- **S3 or Cloudflare R2** storage; dispute videos upload straight to storage through signed URLs instead of through the API, with larger size and duration limits.
- **Neon Postgres** configuration and persisted service state.
- **Tests** with over 80% statement coverage on the backend.
- **GitHub workflows** for `dev`, `staging` and `main` pull-request checks.
- **Mediators join by admin invitation only.**
- **Sandbox integrations and registration consent flow** (Terms and Privacy acceptance at sign-up), plus auth fixes.
- Renamed the remaining "Buyer's High" references to Scrowpoint; fixed broken links, interactions, storage and deploy routes; health status in the UI.

---

## [2.4.0] — 2026-10-27
### Complete Authentication Flow, Interactive Gadget Vector Spotlight & Render Blueprints

- **Third-Party OAuth Integration (`POST /api/auth/oauth/{provider}`)**:
  - Connected `google` (default in `core-backend/internal/api/handlers/auth_handler.go`) and `apple` OAuth providers to the Login and Register screens with an iframe-safe account chooser and automatic `emailVerifiedAt` verification.
- **Manual Registration + 6-Digit Email OTP + SmileID KYC Handoff**:
  - Wired `POST /api/auth/register`, `POST /api/auth/verify-email` (with 6-digit OTP boxes and Demo Code `492810`), and `POST /api/auth/resend-verification` into a 3-stage registration flow leading into SmileID KYC (`/verify-identity`).
- **3-Stage Forgot & Reset Password Screen (`/forgot-password`)**:
  - Wired `POST /api/auth/request-password-reset` and `POST /api/auth/reset-password` (with 6-digit recovery OTP boxes, Demo Code `842915`, live 4-checkpoint password strength validation, and session revocation confirmation).
- **Interactive Circular Cursor-Spotlight Gadget Vector Pattern (`GadgetVectorPattern.tsx`)**:
  - Added a repeating monoline hardware vector background (iPhones, MacBooks, Console Controllers, iPads, Cameras, Headphones, Smartwatches, Earbuds) at `5%` resting opacity with a `220px` cursor-tracking circular spotlight (`24%–28%` ink opacity and `30%` Vermilion `#FF5A25` accents).
- **Navigation Bar Refinement (`Navbar.tsx`)**:
  - Removed the redundant global search input so marketplace filtering remains consolidated in the dedicated Marketplace `SearchBar`.
- **Render Cloud Deployment Readiness**:
  - Added `/render.yaml` and `/scrowpoint_workspace/render.yaml` Blueprints, updated `media-service/Dockerfile` for dynamic `${PORT:-8000}` binding on Render, and rebranded all container/env templates to `scrowpoint`.

---

## [2.3.0] — 2026-10-27
### Design Variation 7 Overhaul, Kobo Math & Friendly Escrow Room Chat

- **Friendly Trade Chat & Live Milestones (`/escrow/[order_id]`)**:
  - Upgraded the Escrow Room communication ledger with buyer/seller avatars, online response status, plain-English milestone explanations, 1-tap quick reply chips, and unboxing photo uploads.
- **Full-App Design Variation 7 Compliance**:
  - Unified all screens under Warm Editorial Paper (`#F8F7F4`), Deep Carbon Ink (`#111113`), Vermilion Orange (`#FF5A25`), `0px` architectural cards, `999px` pill primary buttons, and integer kobo math in the Post Gadget wizard (`/seller/post-gadget`).

---

## [2.2.0] — 2026-10-27
### Founding Waitlist & Minimalist Hero Architecture

- **Streamlined Waitlist Hero (`/waitlist`)**:
  - Introduced the compact 4-metric value bar (`0% FEE`, `₦125K`, `INSTANT`, `TIER 01`), interactive Cohort Priority Pass generator, and the **Unprotected P2P Channels vs. Scrowpoint Custodial Protocol** comparison widget.

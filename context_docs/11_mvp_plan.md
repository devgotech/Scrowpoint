# Scrowpoint MVP plan

Agreed 6 Dec 2026. Progress is tracked on the private GitHub Project board
(https://github.com/users/devgotech/projects/3), one card per line below, grouped
by the "MVP stage" field. The cards are private drafts rather than repo issues
because this repository is public. The board is the live status; this file is
the starting audit of the frontend and the Go API.

Status: **Done** = built and wired end to end · **Partial** = built, but a piece
is missing or fake · **Missing** = not built.

## Milestone 0: Waitlist launch (now)

Goal: a page we can share publicly, with honest numbers and a confirmation email.

| # | Item | Status | Why |
|---|---|---|---|
| W1 | Remove made-up waitlist numbers | Done | Production shows 384 of 500 places taken and four invented "recent sign-ups" (Tunde A., Chiamaka O., ...). They're hard-coded in `waitlist_service.go`, plus a seeded "Chidi Tech Hub" entry. |
| W2 | Stop the public lookup of anyone's waitlist entry | Done | `GET /api/waitlist/status?email=` returns that person's name, phone, city and referral code to anyone. |
| W3 | Send the "You're on the waitlist" email | Done | The template exists; nothing sends it. |
| W4 | Admin view and CSV export of the waitlist | Done | No way to see who signed up. |
| W5 | Redesign the waitlist page: less text, anatomy illustrations | Done | Hero, problem, FAQ and call to action with two animated figures. Plan: `12_waitlist_redesign.md`. |
| W6 | Referral and founding-cohort rewards and emails | Built (not live) | Part 1 (invites, invite links) on dev. Part 2 (discounts, fee credit, referral reward and email) on `feat/w6-rewards`. Rules: `14_referral_rewards.md`. Ship before inviting the first group. |

## Milestone 1: The money flow works for real

Goal: a buyer can pay, receive, confirm, and the seller actually gets paid.

| # | Item | Status | Why |
|---|---|---|---|
| M1 | Buyer confirms receipt | Built | The escrow room's release button calls `/api/orders/{id}/release`; auto-release runs when the inspection window ends. |
| M2 | Mark delivered so the inspection window starts | Built | The buyer's "I've received it" calls `/api/orders/{id}/received`, which starts the inspection window. |
| M3 | Real payouts to sellers (Paystack transfers) | Built (not live) | Each released order is sent to the seller's verified bank account automatically, on `feat/m3-m4-money`. Needs the live Paystack setup below before real money moves. |
| M4 | Real refunds to buyers (Paystack refunds) | Built (not live) | Refunds and partial refunds go back to the buyer through Paystack; the mediator chooses whether our fee is refunded too. On `feat/m3-m4-money`. |

Paystack setup before M3 and M4 go live: settle payments to the Paystack balance (not straight to our bank), so there is money to transfer from; ask Paystack to enable transfers through the API; turn off the OTP for transfers (Settings > Preferences), or every payout waits for a code; point the live webhook at `/api/webhooks/paystack` (it now also handles `transfer.*` and `refund.*`). Sellers who added a bank account before this change must add it again so Paystack has a transfer recipient for it.
| M5 | Escrow room shows the real order | Built | Real order, names, timeline times and chat (demo chat removed on the server too; the buyer's account no longer reaches the seller). |
| M6 | Seller dashboard shows real orders | Built | Real orders and money in escrow, on its way and paid out; no sample orders or figures. |
| M7 | Marketplace and listing page show only real listings | Built | API listings only; unknown ids show "not available"; price breakdown from the server's quote. |
| M8 | Search and filters use the API | Built | Search, filters and paging run on the server. |
| M9 | Check production data storage | Built | One server saves at a time (deploys can't overwrite newer data); money is saved before it's sent; hourly copies kept 7 days; `/health` reports saving. See `15_data_storage.md`. |
| D1 | Remove the made-up delivery fee and courier picker from the listing form | Done | The form adds a fixed ₦4,500 "Insured Waybill" line and a GIG / DHL / Kwik picker; neither is saved or charged. See `16_delivery_methods.md`. |
| D2 | Delivery methods and delivery fee at checkout | Built | No delivery fee on orders. Seller sets within-state and other-state fees (held in escrow), or the buyer pays on collection. |
| D3 | Park / driver delivery | Built | Park and driver details instead of a tracking number, "I've collected it", seller warning. |
| D4 | Return costs | Built | The buyer uploads the return receipt in the escrow room; an admin or mediator approves it once the seller is found at fault (or declines it). It comes out of the seller's next payouts, then goes to the buyer's bank account. Unpaid costs stay owed and show on the admin Payouts page. |
| D5 | Damage in delivery | Built | Decided 9 Dec 2026: no fixed 50/50. The seller can answer a dispute with an offer of part of the price back; the buyer keeps the device if they accept; if they decline or don't answer in 48 hours, a mediator decides. A mediator can suggest an amount both sides accept, or rule a partial refund of an amount they set. See `16_delivery_methods.md`. |

## Milestone 2: Trust, identity and admin

| # | Item | Status | Why |
|---|---|---|---|
| T1 | Smile ID Document Verification and SmartSelfie enabled for Nigeria, and the wallet funded | Waiting on the owner | Smile ID can't enable NIN or BVN lookups for a sole proprietorship (17 Dec 2026), so the automatic check is a photo of an ID document (passport, driver's licence, voter's card) plus a selfie. Enable it in the Smile ID portal for sandbox and production. |
| T2 | Manual-review fallback when Smile ID can't start | Built | "Upload my ID instead" on `/verify-identity` when Smile ID fails; photos to the private bucket. Needs S3 set up to test uploads end to end. |
| T3 | Admin KYC review shows the person's details and Smile ID result | Built | Details, Smile ID result, photos and history; reason required to reject; legal name on approve; row stays if saving fails. |
| T4 | Tell users their identity result (email + in-app) | Built | All five identity emails plus in-app notices, once per status change; staff alert to `COMPLIANCE_INBOX_EMAIL`. |
| T5 | Admin user management (find, suspend, reinstate) | Built | `/admin/users`: search by name, email, phone, store or ID; see orders, listings, disputes and reports; suspend or reinstate with a reason the user is emailed, kept in a history. A suspended seller's listings leave the marketplace. |
| T6 | Handle user reports | Built | "Report this listing / the seller" on listings, with a category and details. `/admin/reports`: open reports oldest first; take the listing down (the seller can't relist it), suspend the account, resolve or dismiss with notes the seller is emailed. Reporters hear it was reviewed, never what was done. |
| T7 | Real device checks (IMEI blacklist, iCloud lock) | Done for MVP | Guesses removed: the listing form checks only the IMEI check digit and duplicates, and says stolen / iCloud status isn't checked; a seller who says the device is still locked can't publish. A real provider comes after launch (below). |
| T8 | Payout queue for admins | Built | `/admin/payouts`: payouts and refunds, failed and held first with the reason, who it's for and which order; retry with a confirmation (records who retried); updates without reloading; the dashboard shows how many need attention. |
| T9 | Seller can respond to a dispute | Built | Seller is emailed and notified, sees the claim and evidence in the escrow room, accepts a return or contests with photos; no answer in 24 hours sends it to a mediator. |

## Milestone 3: Account basics and polish

| # | Item | Status | Why |
|---|---|---|---|
| P1 | Notifications page uses real data, read state updates | Built | Every trade and payout update shows; reading one lowers the bell count at once. |
| P2 | Avatar change saves | Built | Photo (cropped, location data removed) or icon saved to the account. |
| P3 | Change password screen + "password changed" / "new sign-in" emails | Built | Settings → Security; other devices signed out; both emails sent. |
| P4 | Seller "My listings": edit, unpublish, delete | Built | `/seller/listings`: edit (price, condition, details, location, delivery), unpublish / relist, delete. Photos and the device itself can't be edited. |
| P5 | Saved items | Built | Hearts and Save save to the account; `/saved` lists them (account menu). Own listings, drafts and removed ones can't be saved. |
| P6 | Cancel an unpaid order | Done | Buyer cancels from the escrow room; unpaid orders lapse after 24 hours. Both free the listing. |
| P7 | Welcome email | Built | Sent once when a new account confirms its sign-up code, or when a Google/Facebook sign-in creates it. |
| P8 | Full privacy policy and terms (Nigeria data-protection rules) | Drafted | Rewritten from the code (`frontend-web/lib/legalDocuments.ts`). Needs a lawyer and the company's legal name and address. Account deletion is built (Settings > Delete my account). |
| P9 | Production email check (Resend) | Check | DNS checked (DKIM, SPF and DMARC on mail.scrowpoint.com are in place; add `rua` to its DMARC record). The API now warns at startup if email is off. No bounce or complaint handling yet. Delivery still to be tested on staging. |

## Launch checklist

| # | Item | Status |
|---|---|---|
| L1 | Paystack live keys and webhook on production | Done |
| L2 | Smile ID production keys, callback URL, `SMILE_ID_ENVIRONMENT=production` | Done |
| L3 | Photo variables on `scrowpoint-api` (production) | Done |
| L4 | One real end-to-end trade on production (pay → ship → confirm → payout) | Missing |

## After launch (not MVP)

- Return shipments in the website
- ~~Dispute appeals and sub-cases in the website~~ Appeals done (24-hour hold, one appeal, final decision by someone else); sub-cases dropped: a failed return check goes back to the same case
- Media service photo checks (stock or reused photos, blank or very dark images), HEIC conversion
- Courier partner: delivery quotes at checkout and automatic tracking (D6 in `16_delivery_methods.md`)
- Device-check provider (IMEI blacklist, iCloud / Find My, Samsung Knox), checked when a listing is published. Options found Dec 2026: Sickw (blacklist $0.04, Find My free, iPhone bundle $0.10, iCloud clean/lost $0.17, Knox $0.30) or IMEICheck.com (Find My and basic blacklist $0.01, blacklist pro $0.06, Knox $0.10, MDM $0.25), both with APIs; about $10–25 a month at 100 checks and $100–250 at 1,000. Apple has no public Activation Lock API, so iCloud results are unofficial: a pre-screen, with the buyer's inspection still the real check. Later: GSMA Device Check (vetted businesses only) and NCC's Device Checker (*315#, no API yet). Avoid vendors that also sell iCloud removal.

## Already done (for the record)

- Video processing: the media service makes a poster image and a smaller 720p copy of every listing and dispute video, without metadata, and measures its real length; pages use them once ready (9 Dec 2026).
- Listing inspection video: optional, 30 to 90 seconds, recorded on the sell or edit page with guided prompts and a stamped listing code and date; shown on the listing page with a "Video inspected" badge on cards (9 Dec 2026).
- Admin dashboard summary (money held, fees earned, open disputes, identity checks, reports, suspended accounts, email problems), an Emails page (delivered, bounced, spam complaints by email, blocked addresses with Unblock, from Resend's webhook) and a staff audit log of everything done with money and access (9 Dec 2026).
- Emailed staff invitations, senior mediators, ruling limits and escalation (9 Dec 2026).
- Seller ratings and reviews: once a paid trade ends, the buyer rates the seller once (1 to 5 stars, optional comment) for 60 days; the seller can answer once; ratings, star counts and reviews show on listings; reviews can be reported and an admin can hide the comment (the stars still count) (9 Dec 2026).
- Settings > Security lists signed-in devices (sign one out, or all others) and links a Google account to sign in with; linking emails the account. Google and Facebook sign-ups can set a password with an emailed code. The sign-in page marks the method last used on that browser (9 Dec 2026).

Email sign-up and sign-in, email verification, password reset, Google and
Facebook sign-in, two-step sign-in, account recovery, continue-on-phone for
identity checks, profile details, email change, sell flow with photo upload to
R2, Paystack checkout and payment webhook, escrow ledger and state machine,
auto-release worker, seller marks shipped, buyer–seller chat, disputes with
video evidence, admin dispute verdicts, payout bank accounts, staff roles and
invites, support chat and help desk, email templates.

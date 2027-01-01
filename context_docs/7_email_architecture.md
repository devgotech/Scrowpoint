# 7_email_architecture.md: Email Architecture (inboxes, senders, analytics)

Status as of 3 Dec 2026. "Built" items are in the code; "Planned" items are agreed but not written yet.

## 1. Two jobs, two tools

| | **Resend** (sending) | **Google Workspace or Zoho Mail** (inboxes) |
|---|---|---|
| Job | The app **sends** automated emails | People **read and reply** |
| Domain | `mail.scrowpoint.com` (verified in Resend; DNS in Cloudflare) | `scrowpoint.com` (MX records in Cloudflare) |
| Receives replies | No | Yes |

Rules:
- The app **always sends from `@mail.scrowpoint.com`** and sets a **Reply-To** on `@scrowpoint.com`, so replies reach a person. No `no-reply` addresses.
- Keeping automated mail on the `mail.` subdomain protects the main domain's reputation: if app mail is ever marked as spam, staff email on `scrowpoint.com` is unaffected.
- **Marketing** (newsletters, promotions) will use its **own subdomain** later (`news.scrowpoint.com`), only with consent and an unsubscribe link, so promotions can never hurt delivery of codes and receipts.
- **Staging** sends through **Mailtrap** (caught, never delivered). If staging ever needs real delivery, use the same `mail.scrowpoint.com` with a separate, revocable Resend API key named "staging". No separate staging domain is needed.

### Resend DNS (`mail.scrowpoint.com`, checked 3 Dec 2026)
- DKIM: `resend._domainkey.mail` (TXT, public key)
- Bounces and SPF: `send.mail` CNAME to Resend's sending infrastructure (EU region)
- DMARC: `_dmarc.mail` → `v=DMARC1; p=none;` (monitor; tighten to `quarantine` once reports look clean)

### Root domain DNS (`scrowpoint.com`), when Workspace or Zoho is set up
- Replace the Namecheap email-forwarding MX records with the provider's MX records.
- Keep **one** SPF record at the root, containing the provider's include (e.g. `v=spf1 include:_spf.google.com ~all`).
- Add the provider's DKIM record and its domain-verification TXT record.
- Add root DMARC: `_dmarc.scrowpoint.com` → `v=DMARC1; p=none; rua=mailto:dmarc@scrowpoint.com`.

## 2. Inboxes on `scrowpoint.com` (Workspace / Zoho)

Start with one paid user; everything else is a free alias or group. Turn an alias into a shared group when there is a team.

**Set up (4 Dec 2026): Zoho Mail Lite, one user `james@scrowpoint.com`.**
- Aliases on that user: `hello`, `support`, `disputes`, `payments`, `security`, `legal`, `privacy`, `admin`, `dmarc` (display names "Scrowpoint …").
- `postmaster@` and `abuse@` are reserved by Zoho as user aliases, so they are **groups** ("Everyone" can send, James as member).
- DNS in Cloudflare (checked): MX `mx/mx2/mx3.zoho.com` (10/20/50), SPF `v=spf1 include:zohomail.com ~all` (the only SPF record), DKIM `zmail._domainkey`, DMARC `v=DMARC1; p=none; rua=mailto:dmarc@scrowpoint.com`, Zoho verification TXT. The old Namecheap forwarding MX records are removed.
- Sending and receiving tested, including mail to the `hello@` alias.

| Inbox | Purpose | Owner | Phase |
|---|---|---|---|
| `hello@` | General enquiries; replies to welcome and waitlist emails | Founder / ops | 1 |
| `support@` | Customer care for buyers and sellers; replies to account-security and order emails | Support | 1 |
| `disputes@` | Dispute cases, evidence, mediator correspondence, appeals | Mediators | 1 |
| `payments@` | Payouts, refunds, held payout accounts, Paystack | Finance | 1 |
| `security@` | Vulnerability reports (published in `security.txt`), security incidents | Founder / tech lead | 1 |
| `legal@` | Terms, contracts, law-enforcement and court requests | Founder / lawyer | 1 |
| `privacy@` | Nigeria Data Protection Act requests (access, correction, deletion); data-protection contact | Founder / DPO | 1 |
| `admin@` | Logins for Render, Vercel, Cloudflare, Neon, Resend, Paystack, Smile ID. **Never published** | Founder | 1 |
| `trust@` | Fraud and scam reports, stolen devices (IMEI), suspicious sellers | Trust & safety | 2 |
| `verification@` | Identity check problems, legal-name changes, re-verification | KYC reviewers | 2 |
| `sellers@` | Seller onboarding and success | Ops | 2 |
| `partners@` | Couriers, logistics, business partnerships | Founder | 2 |
| `compliance@` | Regulators (CBN, AML); can live inside `legal@` at first | Founder / lawyer | 2 |
| `press@` | Media | Founder | 3 |
| `careers@` | Hiring | Founder | 3 |

Technical addresses, all delivered to `admin@`: `postmaster@`, `abuse@` (expected by other mail servers) and `dmarc@` (DMARC reports).

## 3. Automated senders on `mail.scrowpoint.com` (Resend)

Every email the app sends has a **category** (which sender and Reply-To it uses, and how it's counted) and a **template** name. Every email below has a designed template in `core-backend/internal/emails` (section 3a). **Built** means the app sends it today; **Template ready** means the template exists but nothing sends it yet.

| Category | From | Reply-To | Emails | Status |
|---|---|---|---|---|
| `security` | `Scrowpoint Security <security@mail.scrowpoint.com>` | `support@scrowpoint.com` | `email_verification`, `password_reset`, `email_change_current`, `email_change_new`, `email_changed_alert`, `account_recovery_code`, `account_recovery_approved`, `account_recovery_declined`, `account_suspended`, `account_reinstated`, `account_deletion_code`, `account_deleted`, `google_linked`, `password_set_code`, `signin_attempts_alert` (to the owner once per run of failed sign-ins, at 10), `password_change_attempts_alert` (to the owner once per run of wrong current passwords when changing the password in Settings, at 3), `payout_account_changed` (a payout bank account added, removed or made the default, with a bell notice), `payout_account_confirm_code` (lifts the 24-hour hold on a new payout account), `staff_role_changed` (an admin changed the staff member's role, with a bell notice) | **Built** |
| | | | `new_signin_alert`, `two_factor_changed`, `password_changed` | Template ready |
| `orders` | `Scrowpoint Orders <orders@mail.scrowpoint.com>` | `support@scrowpoint.com` | order placed, funds held, ship now (seller), shipped + tracking, delivered / 48-hour inspection started, inspection ending in 12 h, funds released, receipt, unpaid order cancelled, seller cancelled a paid order, ship-by reminders, extension and late-shipping cancel, new chat message | **Built** (`order_cancelled`, `order_seller_cancelled`, `order_cancel_confirmed`, `order_ship_by_reminder`, `order_ship_extension_requested`, `order_ship_extension_answered`, `order_ship_cancel_started`, `order_ship_cancel_objected`, `order_ship_cancel_kept`, `order_ship_cancel_refunded`, `order_message`, `order_funds_held`, `order_ship_now`, `order_shipped`, `order_delivered`, `order_inspection_ending`, `order_funds_released`, `order_receipt`). Template ready: `order_placed` (not sent: before payment it read as if the buyer had paid); `order_shipped` waits for a way for sellers to add tracking |
| `payments` | `Scrowpoint Payments <payments@mail.scrowpoint.com>` | `payments@scrowpoint.com` | payout requested / sent / failed, refund issued, payout account held / approved, 72-hour payout freeze | **Built**: `payout_sent`, `refund_issued`, `payout_account_held`, `payout_account_approved`, `payout_account_rejected`, `return_cost_approved`, `return_cost_declined`, `return_cost_charged`, `courier_cost_charged`, `return_cost_repaid`. Template ready: `payout_requested`, `payout_failed`, `payout_freeze` |
| `verification` | `Scrowpoint Verification <verify@mail.scrowpoint.com>` | `support@scrowpoint.com` (→ `verification@` in phase 2) | identity check started / approved / needs review / rejected, re-verification required | Template ready |
| `disputes` | `Scrowpoint Resolution <disputes@mail.scrowpoint.com>` | `disputes@scrowpoint.com` | dispute opened, evidence requested, mediator assigned, sent to a mediator, verdict, appeal received / decided, return to send and return sent, seller's partial refund offer and the buyer's answer | **Built**: `dispute_opened` (seller), `dispute_offer_made`, `dispute_offer_answered`. Others template ready |
| `support` | `Scrowpoint Support <support@mail.scrowpoint.com>` | `support@scrowpoint.com` | `support_ticket_received` (receipt, never repeats the customer's text), `support_reply` (staff reply), `report_reviewed` (tells a reporter their report was reviewed, never what was done), `listing_taken_down` (tells a seller a listing was removed after a report, with the reason). Team alerts (`support_ticket_new`, `support_customer_message`) go to `SUPPORT_INBOX_EMAIL` under `internal` | **Built** |
| `onboarding` | `Scrowpoint <hello@mail.scrowpoint.com>` | `hello@scrowpoint.com` | welcome, waitlist confirmation, founding-cohort place, referral rewards | Template ready |
| `internal` | `Scrowpoint Team <alerts@mail.scrowpoint.com>` | (none) | **To staff, not customers:** new recovery request, payout account held, identity check needs manual review, dispute escalated / overdue, a dispute unassigned for 4 hours (`internal_dispute_unassigned`, to the staff who could take it, once per spell), failed Paystack or Smile ID webhooks | Template ready (support alerts built) |
| `marketing` | `news@news.scrowpoint.com` | `hello@scrowpoint.com` | newsletters, promotions (consent + unsubscribe) | Later |

Why security emails reply to `support@` and not `security@`: a user answering "I didn't request this" needs front-line help, while `security@` stays clean for vulnerability reports.

## 3a. Templates (built)

Emails are designed, not typed into handlers. Each one is a small Go type in `core-backend/internal/emails` (`security.go`, `orders.go`, `payments.go`, `verification.go`, `disputes.go`, `support.go`, `onboarding.go`, `internal.go`) that fills a `Content`: preheader, heading, greeting, paragraphs, a code box, numbered steps, a details table, a quoted message, one pill button, closing lines and a small note. Two shared layouts turn that into the email:

- `layout.html`: table-based HTML that works in Gmail, Outlook and Apple Mail. It follows the Headspace pattern (wordmark, illustration, big centred heading, short copy, one button, help line, footer links, legal line) in Scrowpoint's design system: paper `#F8F7F4` background, white card, ink `#111113` text and buttons, the orange `#FF5A25` full stop and eyebrow, Space Grotesk headings and Plus Jakarta Sans body text (with system-font fallbacks, since many clients ignore web fonts). All values are escaped by `html/template`, so a customer's text can't add markup.
- `layout.txt`: the plain-text version, sent alongside the HTML.

**Social links.** Customer emails end with a "Follow us" line linking to Scrowpoint's social profiles (Instagram, X, TikTok, Facebook, LinkedIn), as plain text links in the HTML (no icons, so nothing depends on images loading) and as `Name: URL` lines in the text version. Staff alerts leave it out. The list lives in one place, `socials` in `internal/emails/social.go`: edit it to change a handle or add or remove a network. The handles are placeholders (`scrowpoint` everywhere) until the real profiles are confirmed.

**Illustrations.** Each category has its own isometric illustration, so the type of email is clear at a glance: a key in a pin-tumbler lock (security), a parcel on a conveyor under a scanner (orders), coin stacks in a counting tray (payments), an ID card under a document camera (verification), a balance scale (disputes), a counter bell and ticket spike (support), a mailbox with its flag up (onboarding) and a warning beacon (internal). They are drawn as SVG with the anatomy kit in `tools/email-art` and rasterised to 2× PNG, because Gmail and Outlook don't show SVG. The PNG is attached inline (`Content-ID`) and the HTML points at it with `cid:`, so it shows without loading remote images.

**Sending.** `emails.New(FRONTEND_BASE_URL).Message(to, template)` returns a `services.EmailMessage` with `Body` (text), `HTML` and `Inline`. Over SMTP it goes as `multipart/alternative` (text, then `multipart/related` with the HTML and image); over Resend's HTTPS API as `html`, `text` and `attachments` with `content_id`. Messages without HTML still go as plain text.

**Order and payout emails.** The order, escrow and payment services report events (`services.Events`: order placed, funded, shipped, delivered, inspection ending, released, refunded, cancelled; payout sent; payout account held, approved, rejected). `internal/notify` listens, looks up the buyer and seller, and sends the matching templates in the background, recording each send in the email log. Who gets what:

| Event | Buyer | Seller |
|---|---|---|
| Order placed | nothing (the first email is `order_funds_held`) | |
| Unpaid order cancelled by the buyer | | `order_cancelled` (listing back on sale) |
| Trade chat message from the other side | `order_message` (at most one every 30 minutes per order; an in-app notice for every message) | `order_message` (same) |
| Unpaid order cancelled after 24 hours (payment sweep) | `order_cancelled` | `order_cancelled` |
| Payment held in escrow | `order_funds_held` | `order_ship_now` |
| Shipped (tracking added) | `order_shipped` | |
| Delivery confirmed, inspection starts | `order_delivered` | |
| 12 hours of inspection left (escrow worker, once per order) | `order_inspection_ending` | |
| Funds released | `order_receipt` (only when the sale completed normally, not after a dispute) | `order_funds_released` |
| Dispute: the seller contests, or misses the 24 hours to respond | `dispute_sent_to_mediator` | `dispute_sent_to_mediator` |
| Dispute: the seller accepts a return | `dispute_return` (the seller gives the return address by a date; your 72 hours start once it's in; no address in time means a refund without sending it back) | |
| Dispute: a final "refund the buyer" ruling needs the item back | `dispute_return` (ruling wording, same as above: refund once it's back; the seller gives the address first) | bell only (give the return address by a date) |
| Dispute: the seller gives or changes the return address | `dispute_return_address_ready` (the address is ready in the escrow room, send it back by a date; never the address itself) | |
| Dispute: the return address is due within 24 hours | | `dispute_return_address_due` (seller, once per deadline: "If we don't get a return address by <deadline>, the buyer is refunded and keeps the gadget.") |
| Dispute: staff give the seller more time for the return address | `dispute_return_address_extended` (the new deadline; your 72 hours start once the address is in) | `dispute_return_address_extended` (the new deadline, the only extension, and the same consequence line) |
| Dispute: the seller gave no return address in time | `dispute_return_address_missed` (refunded and you keep the item) | `dispute_return_address_missed` (the buyer is refunded and keeps the item) |
| Dispute: the buyer sends the return | | `dispute_return_shipped` (courier and tracking; after a ruling, the date to check it by, or the buyer is refunded) |
| Dispute: a ruling's return check is due within 24 hours | | `dispute_return_check_due` (seller, once: confirm it, or say it hasn't arrived or isn't as sent, or the buyer is refunded) |
| Refunded after a dispute | `refund_issued` (item price; the escrow fee isn't refunded) | |
| Seller cancelled a paid order before sending it | `order_seller_cancelled` (the reason, and everything back including our fee) | `order_cancel_confirmed` (the strike count; says when 3 in 90 days paused their listings) |
| Someone asked to cancel a paid order before it was sent | `order_cancel_requested` to the other side (note, answer-by time) | the same, to the other side |
| A cancel request was declined, lapsed or withdrawn | `order_cancel_request_answered` to the asker (declined, lapsed) or the other side (withdrawn) | the same |
| A cancel request was accepted | `order_mutual_cancelled` (everything back including our fee) | `order_mutual_cancelled` (no strike, listing back on sale) |
| Staff removed a strike | n/a | `seller_strike_removed` (strikes left; "your listings are live again" when it unpaused them) |
| Ship-by deadline: 24 hours and 6 hours left (escrow worker, once each per deadline) | | `order_ship_by_reminder` |
| Seller asks once for 2 more days | `order_ship_extension_requested` (accept or decline; no answer in 12 hours grants it) | bell only |
| Buyer answers, or 12 hours pass | `order_ship_extension_answered` (only when granted without an answer) | `order_ship_extension_answered` |
| Cancel for late shipping (buyer after the deadline, or automatic 2 days later) | `order_ship_cancel_started` (refund on the date 24 hours on; "I got it, keep the order") | `order_ship_cancel_started` ("If you already sent it, show proof within 24h. If you haven't, don't send it.") |
| Seller shows a waybill dated before the cancel | `order_ship_cancel_objected` (on its way again; "This isn't right" opens a dispute) | bell only |
| Buyer got it after the cancel and keeps it | `order_delivered` (inspection starts) | `order_ship_cancel_kept` (no strike) |
| 24 hours pass with no valid proof | `order_ship_cancel_refunded` (everything back, fee included) | `order_ship_cancel_refunded` (strike count; listing off sale) |
| Withdrawal paid out | | `payout_sent` |
| Payout account held / approved / rejected | | `payout_account_held` / `_approved` / `_rejected` |

Emails show the order as `#` and the first 8 characters of its ID, as the app does, and link to `/escrow/{order id}`. Buyers see the total they paid; sellers see the item price, which is what they're paid.

**Adding an email.** Add a type with `Name()`, `Category()` (embed the category's marker type) and `Build(links)`, add a sample to `catalog.go`, then send it with `renderEmail` (handlers) or `emails.New(...).Message`. The tests render every sample, check the text version, the button link, the code and the inline image, and check escaping.

**Previewing.** `go run ./cmd/emailpreview -out ../email-previews` (from `core-backend`) writes every template with sample data, as HTML and text, plus an `index.html` showing them all. Nothing is sent.

**Changing an illustration.** Edit `tools/email-art/build.mjs`, then run `node tools/email-art/build.mjs` and `node tools/email-art/render.mjs` (needs Chrome or Edge) to rewrite the PNGs in `core-backend/internal/emails/art`.

## 4. Configuration (core backend)

Per category `X` (`SECURITY`, `ORDERS`, `PAYMENTS`, `VERIFICATION`, `DISPUTES`, `SUPPORT`, `ONBOARDING`, `INTERNAL`):

| Variable | Example | If unset |
|---|---|---|
| `SMTP_FROM_X` | `Scrowpoint Security <security@mail.scrowpoint.com>` | `SMTP_FROM_EMAIL` |
| `SMTP_REPLY_TO_X` | `support@scrowpoint.com` | no Reply-To |

| Variable | What it does | If unset |
|---|---|---|
| `RESEND_WEBHOOK_SECRET` | Signing secret (`whsec_…`) of the Resend webhook below | Delivery reports are refused (503); bounces and complaints aren't tracked |

`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM_EMAIL` are unchanged, so nothing breaks before the new variables are added. Reply-To must be a bare address (no display name); From may include a display name and must be on the domain verified in Resend.

## 5. Organising and analytics

- **Email log (built):** every send is recorded with category, template, result (`sent`, `preview` in development, `failed`), time and a **masked** recipient (`j***@example.com`; full addresses are never stored in the log). The backend keeps per-day counts by category, template and result, plus the most recent 500 sends, and logs a one-line `[EMAIL]` entry to Render's logs.
- **Admin endpoint (built):** `GET /api/admin/email-stats?days=30` returns totals, per-day counts, recent sends and problems, and the blocked addresses. The admin **Emails** page (`/admin/emails`, linked from the dashboard) shows them for 7, 30 or 90 days; the dashboard's summary counts email problems in the last 7 days.
- **Delivery reports (built):** every email sent through Resend carries `category` and `template` tags. Resend calls `POST /api/email/webhooks/resend` for `email.delivered`, `email.bounced` and `email.complained`; the report is checked against `RESEND_WEBHOOK_SECRET` (Svix signature, at most 5 minutes old, a retried report counted once) and counted as `delivered`, `bounced` or `complained` under the email it was about. Other events are ignored.
- **Block list (built):** a **hard bounce** (the address doesn't exist) stops every email to that address; a **spam complaint** stops all but security emails (sign-in codes, password resets, new sign-in alerts). A temporary bounce (full mailbox) blocks nothing. A blocked email is counted as `suppressed` and not sent; a staff invitation to a blocked address shows the reason. An admin can **Unblock** an address on the Emails page once the person confirms it works (recorded in the audit log). The list is kept with the rest of the email log.
- **Setting up the webhook:** in Resend, Webhooks > Add endpoint, URL `https://<api host>/api/email/webhooks/resend`, events `email.delivered`, `email.bounced`, `email.complained`; copy its signing secret into `RESEND_WEBHOOK_SECRET` on the API service in Render (staging and production each have their own endpoint and secret).
- **Resend dashboard:** separate From addresses let you filter delivery, bounces and spam complaints per category.
- **Inboxes:** label each alias (Support, Disputes, Payments…). A shared helpdesk (Zoho Desk, Freshdesk, Help Scout) can sit on `support@` and `disputes@` later for ticket numbers and response times.

## 6. `security.txt` (built)

`https://www.scrowpoint.com/.well-known/security.txt` (RFC 9116) points researchers to `security@scrowpoint.com`. Renew its `Expires` date before it passes (it must be under a year ahead).

## 7. Rollout checklist

1. ✅ Resend: `mail.scrowpoint.com` shows **Verified** (4 Dec 2026).
2. ✅ Zoho Mail: phase-1 inboxes and aliases created; DNS records in Cloudflare; send and receive tested; two-factor sign-in on for the super administrator (4 Dec 2026).
3. Render (production): set `SMTP_*` to Resend, then the per-category `SMTP_FROM_*` / `SMTP_REPLY_TO_*` values from section 3.
4. Render (staging): keep Mailtrap; per-category variables are optional there.
5. Build the planned emails category by category, starting with `orders` and `payments`.

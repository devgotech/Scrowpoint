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

Every email the app sends has a **category** (which sender and Reply-To it uses, and how it's counted) and a **template** name.

| Category | From | Reply-To | Emails | Status |
|---|---|---|---|---|
| `security` | `Scrowpoint Security <security@mail.scrowpoint.com>` | `support@scrowpoint.com` | `email_verification`, `password_reset`, `email_change_current`, `email_change_new`, `email_changed_alert`, `account_recovery_code`, `account_recovery_approved`, `account_recovery_declined` | **Built** |
| | | | `new_signin_alert`, `two_factor_changed`, `password_changed` | Planned |
| `orders` | `Scrowpoint Orders <orders@mail.scrowpoint.com>` | `support@scrowpoint.com` | order placed, funds held, ship now (seller), shipped + tracking, delivered / 48-hour inspection started, inspection ending in 12 h, funds released, receipt | Planned |
| `payments` | `Scrowpoint Payments <payments@mail.scrowpoint.com>` | `payments@scrowpoint.com` | payout requested / sent / failed, refund issued, payout account held / approved, 72-hour payout freeze | Planned |
| `verification` | `Scrowpoint Verification <verify@mail.scrowpoint.com>` | `support@scrowpoint.com` (→ `verification@` in phase 2) | identity check started / approved / needs review / rejected, re-verification required | Planned |
| `disputes` | `Scrowpoint Resolution <disputes@mail.scrowpoint.com>` | `disputes@scrowpoint.com` | dispute opened, evidence requested, mediator assigned, verdict, appeal received / decided, return label and deadlines | Planned |
| `support` | `Scrowpoint Support <support@mail.scrowpoint.com>` | `support@scrowpoint.com` | `support_ticket_received` (receipt, never repeats the customer's text), `support_reply` (staff reply). Team alerts (`support_ticket_new`, `support_customer_message`) go to `SUPPORT_INBOX_EMAIL` under `internal` | **Built** |
| `onboarding` | `Scrowpoint <hello@mail.scrowpoint.com>` | `hello@scrowpoint.com` | welcome, waitlist confirmation, founding-cohort place, referral rewards | Planned |
| `internal` | `Scrowpoint Team <alerts@mail.scrowpoint.com>` | (none) | **To staff, not customers:** new recovery request, payout account held, identity check needs manual review, dispute escalated / overdue, failed Paystack or Smile ID webhooks | Planned |
| `marketing` | `news@news.scrowpoint.com` | `hello@scrowpoint.com` | newsletters, promotions (consent + unsubscribe) | Later |

Why security emails reply to `support@` and not `security@`: a user answering "I didn't request this" needs front-line help, while `security@` stays clean for vulnerability reports.

## 4. Configuration (core backend)

Per category `X` (`SECURITY`, `ORDERS`, `PAYMENTS`, `VERIFICATION`, `DISPUTES`, `SUPPORT`, `ONBOARDING`, `INTERNAL`):

| Variable | Example | If unset |
|---|---|---|
| `SMTP_FROM_X` | `Scrowpoint Security <security@mail.scrowpoint.com>` | `SMTP_FROM_EMAIL` |
| `SMTP_REPLY_TO_X` | `support@scrowpoint.com` | no Reply-To |

`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM_EMAIL` are unchanged, so nothing breaks before the new variables are added. Reply-To must be a bare address (no display name); From may include a display name and must be on the domain verified in Resend.

## 5. Organising and analytics

- **Email log (built):** every send is recorded with category, template, result (`sent`, `preview` in development, `failed`), time and a **masked** recipient (`j***@example.com`; full addresses are never stored in the log). The backend keeps per-day counts by category, template and result, plus the most recent 500 sends, and logs a one-line `[EMAIL]` entry to Render's logs.
- **Admin endpoint (built):** `GET /api/admin/email-stats?days=30` returns totals, per-day counts and recent sends.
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

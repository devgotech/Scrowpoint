# Staff roles and permissions

Scrowpoint staff are **invited**, never self-registered (public sign-up only
creates buyers and sellers). Each person gets their own account; nobody signs in
as someone else.

## Roles

| Role | Who | Can | Lands on |
|---|---|---|---|
| `admin` | Founders / operations leads (the first admin is bootstrapped) | Everything: users, identity checks, staff, payouts, reports, disputes, support | `/admin/dashboard` |
| `senior_mediator` | Experienced mediators | Everything a mediator does with no ruling limit, plus: see the whole queue, assign cases, take escalated and flagged cases, approve or send back rulings above a mediator's limit, decide appeals of senior rulings | `/admin/dashboard` (senior mediation desk) |
| `mediator` | Dispute mediators | Work the dispute cases assigned to them (evidence, rulings, appeals) up to their ruling limit; escalate a case to a senior | `/admin/dashboard` (mediation desk) |
| `support` | Customer support agents | Read and answer support tickets, claim and take over tickets, close and reopen them, see their own ratings | `/admin/support` (support desk) |

Admins invite senior mediators, mediators and support agents from **Admin
dashboard → Invite staff**. The single-use link (valid 24 hours) is emailed to
them (`staff_invitation`, security category) and also shown to the admin to
copy, in case the email doesn't arrive. A mediator's invitation carries their
**ruling limit**. The link opens `/mediator-invite`
(the path name is historical; the token decides the role). Admins deactivate or
reactivate staff in **Staff access**; deactivating signs the person out
everywhere at once.

## How access is decided

Routes never check roles directly. Each `/api/admin/...` route needs one
**permission** (`adminRoutePermission` in `core-backend/internal/api/router.go`),
and each role grants a set of permissions
(`core-backend/internal/api/middleware/permissions.go`):

| Permission | Covers | Granted to |
|---|---|---|
| `admin` | Everything under `/api/admin` not listed below | admin |
| `disputes` | Dispute list, evidence, verdicts, appeal decisions, escalating, reviewing a proposed ruling | admin, senior_mediator, mediator |
| `case_routing` | Assigning cases (`POST .../assign`), `GET /api/admin/mediators` | admin, senior_mediator |
| `support` | `/api/admin/support/...` | admin, support |

The frontend mirrors this to decide what to show (`AdminRouteGuard` keeps
support agents on the support desk), but the API is what enforces it.

### Adding a staff role

1. Add the role in `core-backend/internal/db/models.go` and to `IsStaffRole`.
2. Give it permissions in `rolePermissions` (add a new permission and route
   mapping only if it needs a new area).
3. Allow it in `InvitableStaffRole` (`auth_service.go`) so admins can invite it.
4. Frontend: `UserRole`/`normalizeRole` (`AuthContext.tsx`), `StaffRole`
   (`lib/api.ts`), the invite panel's role options, `AdminRouteGuard` and the
   sign-in landing page (`AuthForm.tsx`).
5. Add router tests: allowed routes return 2xx/4xx-from-handler, everything else 403.

## Mediator seniority

Most cases are small and an ordinary mediator decides them alone. Seniors only
get what needs them, so their queue stays short.

- **Ruling limit.** Each mediator has one (item price; ₦500,000 unless the admin
  sets another, up to ₦100,000,000), set on the invitation and changed in
  **Staff access**. Seniors and admins have none.
- **Over the limit, the ruling is a proposal.** It's saved on the case
  (`staff.proposedRuling`) and nobody is told. A senior who didn't propose it
  **approves** it (it becomes the ruling: both sides are told and the usual
  24-hour appeal window starts) or **sends it back** with a note the mediator
  sees, and the mediator rules again.
- **Escalate.** A mediator can hand any undecided case, or one under appeal, to
  a senior with a reason (too complex, suspected fraud, police or a lawyer
  involved, other). They give the case up; it goes back to the queue.
- **Automatic flags** put a case with seniors: `counterfeit` (the buyer reported
  a fake, locked or blacklisted device), `imei_mismatch` (the returned device's
  IMEI isn't the one the seller packed), `repeat_party` (the buyer or seller has
  3 or more disputes in 90 days), `overdue` (an appeal past its decide-by time,
  or a case still with a mediator 7 days after it opened), and `escalated`.
  A mediator can read a flagged case but can't rule on it.
- **Appeals.** Whoever made or approved a ruling never decides its appeal, and
  on appeal the case is unassigned from them. The one exception (owner's
  decision, 12 Dec 2026: "someone else, unless only one admin"): an admin may
  decide the appeal of their own ruling only when no other active admin or senior
  mediator exists. The appeal then records `selfDecided: true`, the audit entry
  for the decision carries `selfDecided`, and the case shows "Decided by the same
  person who ruled (no one else could)". Otherwise the decision is refused with
  403 "Someone who didn't make the ruling has to decide this appeal."; the case
  gives the viewer `canDecideAppeal`. Buyers and sellers are told someone who
  didn't make the ruling reviews it "where possible".
  A small mediator ruling is appealed to another mediator. An appeal of a ruling
  a senior or admin made or approved, or of an escalated or flagged case, goes
  to a senior.
- **The queue** marks cases that need a senior (`needsSenior`, `flags`), and a
  proposed ruling shows as "Ruling waiting for a senior's approval".

Staff-only case details live in `Dispute.Staff` and are removed from what the
buyer and seller get. Code: `core-backend/internal/services/dispute_seniority.go`.

## Accountability

Every action on a support ticket (assigned, took over, released, replied,
closed, reopened, and the customer ending or rating the chat) is recorded on
the ticket with who did it and when ("Activity" in the ticket view). Customers
never see it. Replies show the agent's first name ("Ada · Scrowpoint Support").

## One agent per conversation

A ticket belongs to one agent at a time (`assignedTo`). Replying to an
unassigned ticket, or clicking **Assign to me**, assigns it to you; nobody else
can reply until they **Take over** (logged) or you **Release** it. So a
customer is never answered by two people at once.

## Ending and rating chats

Customers can end a chat or start a new one from the chat header. An ended chat
takes no more messages (staff can reopen it). The customer can then rate it
1–5 with a comment; the rating counts for the assigned agent, or the last agent
who replied. Admins see every agent's average and recent comments in the
support inbox; support agents see only their own. Ratings are for coaching,
not shown publicly.

A chat belongs to the account that started it (or to guests): on a shared
device, signing in as someone else shows a fresh chat, and the API refuses
access to another account's conversation.

## Email

New-ticket alerts go to one address, `SUPPORT_INBOX_EMAIL`. Make it a Zoho
**group** that delivers to each agent's own mailbox, rather than sharing a
mailbox password; removing someone from the group stops their alerts. Agents
reply in the app: the reply appears in the customer's chat and is emailed to
them automatically.

## Audit log

Everything staff do with money and access is recorded in its own table
(`staff_audit_log`), which is only ever added to: entries are never changed or
deleted. The admin **Audit log** page (`/admin/audit`, admins only) lists it
newest first, filtered by kind of action, person, dates or record ID.

Recorded: rulings (and proposed rulings, their approval or sending back),
appeal decisions, return-cost decisions and waivers, payout and refund retries,
account credits, identity, bank-account, business and account-recovery reviews,
re-verification requests, suspensions and reinstatements, staff invitations and
their cancellation, deactivation, reactivation and ruling limits, report
outcomes (including listing takedowns), and email unblocks.

Each entry has who did it (name and role at the time), what, which record, the
fields they entered (outcome, amounts, reasons; passwords, codes and account
numbers are never stored) and their IP address. Only actions that succeeded are
recorded. It's written in one place, the admin routes in `api/audit.go`: a new
admin action that changes money or access needs a line there (the test
`TestAuditCoversMoneyAndAccessRoutesOnly` lists them).

Not recorded here: support-chat steps (on the ticket's Activity) and case
routing, suggestions and escalations (on the case's timeline).

## Deliberately left for later

These add on top of the current design without reworking it:

- **Ticket assignment** ("assigned to Ada"), once two or more agents answer at once.
- **Read-only order lookup** for agents (status and timeline, no payout or identity details).
- **More than one role per person** (e.g. support + finance): store a list of
  roles per user; permissions already combine per role.
- **Email replies into the ticket**, canned answers, response-time targets, or a
  help-desk tool (Freshdesk, Zendesk) at higher volume.

# Staff roles and permissions

Scrowpoint staff are **invited**, never self-registered (public sign-up only
creates buyers and sellers). Each person gets their own account; nobody signs in
as someone else.

## Roles

| Role | Who | Can | Lands on |
|---|---|---|---|
| `admin` | Founders / operations leads (the first admin is bootstrapped) | Everything: users, identity checks, staff, payouts, reports, disputes, support | `/admin/dashboard` |
| `senior_mediator` | Experienced mediators | Everything a mediator does with no ruling limit, plus: see the whole queue, assign cases, take escalated and flagged cases, approve or send back rulings above a mediator's limit, decide appeals of senior rulings | `/admin/dashboard` (senior mediation desk) |
| `mediator` | Dispute mediators | Take unassigned cases that don't need a senior; work the cases assigned to them (evidence, rulings, appeals) up to their ruling limit; escalate a case to a senior | `/admin/dashboard` (mediation desk) |
| `support` | Customer support agents | Read and answer support tickets, claim and take over tickets, close and reopen them, see their own ratings | `/admin/support` (support desk) |

Admins invite senior mediators, mediators and support agents from **Admin
dashboard → Invite staff**. The single-use link (valid 24 hours) is emailed to
them (`staff_invitation`, security category) and also shown to the admin to
copy, in case the email doesn't arrive. A mediator's invitation carries their
**ruling limit**. The link opens `/mediator-invite`
(the path name is historical; the token decides the role). Admins deactivate or
reactivate staff in **Staff access**; deactivating signs the person out
everywhere at once. Admins also change a staff member's role there (see
[Changing a staff role](#changing-a-staff-role)).

## How access is decided

Routes never check roles directly. Each `/api/admin/...` route needs one
**permission** (`adminRoutePermission` in `core-backend/internal/api/router.go`),
and each role grants a set of permissions
(`core-backend/internal/api/middleware/permissions.go`):

| Permission | Covers | Granted to |
|---|---|---|
| `admin` | Everything under `/api/admin` not listed below (including staff: invitations, deactivation, ruling limits, `POST /api/admin/staff/{id}/role`) | admin |
| `disputes` | Dispute list, evidence, verdicts, appeal decisions, escalating, reviewing a proposed ruling, taking a case (`POST .../claim`) | admin, senior_mediator, mediator |
| `case_routing` | Assigning cases (`POST .../assign`), `GET /api/admin/mediators` | admin, senior_mediator |
| `support` | `/api/admin/support/...` | admin, support |

The frontend mirrors this to decide what to show (`AdminRouteGuard` keeps
support agents on the support desk), but the API is what enforces it.

The role is read from the account on every request (`ValidateSession`), not
from the sign-in token, so a role change applies from the person's next
request without signing them out.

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

## Who holds a case

Code: `core-backend/internal/services/dispute_staffing.go`. One definition of
"needs a senior" is used everywhere (the queue's `needsSenior`, the list,
taking and assigning): the case has a flag, a proposed ruling waits for
approval, or it's under an appeal that goes to a senior.

- **The queue.** Admins and senior mediators see every case. A mediator sees
  the cases assigned to them, plus every **unassigned, undecided** case they
  could take: not one that needs a senior, not one about their own trade, not
  the appeal of a ruling they made or approved. Seeing the row isn't access:
  the case itself (evidence, chat, acting on it) opens only once it's theirs.
- **Taking a case** (`POST /api/admin/disputes/{id}/claim`, no body, any
  dispute staff): only an unassigned, undecided case. A mediator only one
  that doesn't need a senior; a senior mediator or admin any. Nobody takes a
  case about their own trade, or the appeal of their own ruling (the appeals
  rule's one exception applies: an admin when no other active admin or senior
  mediator exists). Already held by someone else: 409 "Someone else has
  already taken this case."; decided: 409; needs a senior: 403 "This case
  needs a senior mediator or an admin."; own ruling's appeal: 403. Taking a
  case already yours is a no-op. The history says "Case taken by Ada" (first
  name: the buyer and seller can read the case history). A decided case open
  for appeal needs nobody to take it; once appealed it's unassigned from
  whoever ruled and can be taken like any other.
- **Assigning** (`POST .../assign`, admins and senior mediators) hands a case
  to someone, or from one person to another. Refused: a case that needs a
  senior to an ordinary mediator (403, same message), an appeal to whoever
  made or approved the ruling (403, same exception), support, non-staff,
  deactivated staff, and the buyer or seller on the order. The history says
  "Case assigned to Ada".
- **Appeal window.** The `active` filter (`GET /api/admin/disputes?status=active`)
  lists every undecided case plus decided ones whose ruling isn't carried out
  yet: still open for appeal, or the payout failed and is being retried.
  `status=appeal_window` lists just those decided ones.
- **Unassigned alert.** When a case is waiting on staff (a decision, a ruling
  to approve, an appeal) with nobody assigned, its clock starts
  (`staff.unassignedSince`; the queue row has `summary.unassignedSince` for
  "Unassigned for 5 h"). After **4 hours** (`UnassignedAlertAfter`) the dispute
  sweep (every minute) alerts, once per spell, the active staff who could take
  it: senior mediators and admins for a case that needs a senior, otherwise
  mediators, senior mediators and admins; never someone on the order, nor
  someone who can't decide its appeal. Each gets an in-app notice and an email
  (`internal_dispute_unassigned`), both pointing to the dispute queue. Taking
  or assigning the case, or it moving on to the buyer or seller, clears the
  clock; it starts again the next time it's left unassigned.

## Changing a staff role

`POST /api/admin/staff/{id}/role {"role": "mediator" | "senior_mediator" | "support"}`,
admins only. An admin can't change their own role (403), and an admin's role
isn't changed here (403); the person must be staff (404 otherwise); giving
the role they already have is refused (400 "They already have that role.").
Leaving the mediator role clears the ruling limit; becoming a mediator sets
the default ₦500,000 unless a limit is stored. The person is emailed
(`staff_role_changed`, security) and gets an in-app notice.

Open cases the new role can't hold go back to the queue, with "Returned to
the queue: the assigned staff member's role changed" in their history, and
their unassigned clock starts (so the alert above follows):

- to **support**: every undecided case assigned to them;
- to **mediator** (from senior): the ones that need a senior; ordinary ones stay;
- to **senior mediator**: nothing changes.

A ruling they proposed stays on the case for a senior to decide. The answer
is `{"staff": {...}, "oldRole", "newRole", "casesReturned"}`.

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
their cancellation, deactivation, reactivation, ruling limits and role changes
(`staff.role_set` with `oldRole`, `newRole`, `casesReturned`), who holds a case
(`dispute.assigned`, `dispute.reassigned`, `dispute.claimed`, with `assigneeId`
and `previousAssigneeId`), report outcomes (including listing takedowns), and
email unblocks.

Each entry has who did it (name and role at the time), what, which record, the
fields they entered (outcome, amounts, reasons; passwords, codes and account
numbers are never stored) and their IP address. Only actions that succeeded are
recorded. It's written in one place, the admin routes in `api/audit.go`: a new
admin action that changes money or access needs a line there (the test
`TestAuditCoversMoneyAndAccessRoutesOnly` lists them).

Not recorded here: support-chat steps (on the ticket's Activity) and case
suggestions and escalations (on the case's timeline).

## Deliberately left for later

These add on top of the current design without reworking it:

- **Ticket assignment** ("assigned to Ada"), once two or more agents answer at once.
- **Read-only order lookup** for agents (status and timeline, no payout or identity details).
- **More than one role per person** (e.g. support + finance): store a list of
  roles per user; permissions already combine per role.
- **Email replies into the ticket**, canned answers, response-time targets, or a
  help-desk tool (Freshdesk, Zendesk) at higher volume.

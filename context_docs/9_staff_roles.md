# Staff roles and permissions

Scrowpoint staff are **invited**, never self-registered (public sign-up only
creates buyers and sellers). Each person gets their own account; nobody signs in
as someone else.

## Roles

| Role | Who | Can | Lands on |
|---|---|---|---|
| `admin` | Founders / operations leads (the first admin is bootstrapped) | Everything: users, identity checks, staff, payouts, reports, disputes, support | `/admin/dashboard` |
| `mediator` | Dispute mediators | Work the dispute cases assigned to them (evidence, verdicts, appeals) | `/admin/dashboard` (mediation desk) |
| `support` | Customer support agents | Read and answer support tickets, claim and take over tickets, close and reopen them, see their own ratings | `/admin/support` (support desk) |

Admins invite mediators and support agents from **Admin dashboard → Invite
staff** (single-use link, valid 24 hours). The link opens `/mediator-invite`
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
| `disputes` | Dispute list, evidence, verdicts, appeal decisions | admin, mediator |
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

## Deliberately left for later

These add on top of the current design without reworking it:

- **Ticket assignment** ("assigned to Ada"), once two or more agents answer at once.
- **Read-only order lookup** for agents (status and timeline, no payout or identity details).
- **More than one role per person** (e.g. support + finance): store a list of
  roles per user; permissions already combine per role.
- **A platform-wide staff audit log** (identity reviews, suspensions, payouts),
  extending the ticket activity idea to every admin action.
- **Email replies into the ticket**, canned answers, response-time targets, or a
  help-desk tool (Freshdesk, Zendesk) at higher volume.

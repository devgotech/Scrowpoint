# Moving the Render API services to Frankfurt

**Status (6 Dec 2026): done.** `scrowpoint-api-staging` and `scrowpoint-api` serve
`api-staging` and `api.scrowpoint.com` from Frankfurt. Left to do in Render:

- **Stop the old Blueprint.** It was set up with the Oregon services and still
  deploys them on every push to `staging` or `main`, even while suspended.
  Render → **Blueprints** → the Scrowpoint Blueprint(s) → turn off auto-sync,
  or disconnect the Blueprint (check it keeps, not deletes, the services). The
  Frankfurt services aren't part of it, so this doesn't affect them.
- **Delete the Oregon services** (`scrowpoint-core-backend`,
  `scrowpoint-core-backend-oxlt`) and the Oregon media services if they still
  exist. Until then, set Auto-Deploy to Off on each.

`render.yaml` now describes the Frankfurt services and is not used as a
Blueprint.

**Why:** the Render services were created in **Oregon**, but the Neon database is
in **London (AWS eu-west-2)**. Every database call crossed the Atlantic (~140 ms).
Frankfurt is ~15 ms from London and much closer to users in Nigeria.

Render cannot change a service's region, so each API service is re-created in
Frankfurt and the domain is moved to it. Only the two **core API** services
move. The media services (`scrowpoint-media-service`, `-oxlt`) are not called
by the website or the API (videos go straight to R2), so their region does not
affect speed.

| | Old (Oregon) | New (Frankfurt) | Domain |
|---|---|---|---|
| Staging | `scrowpoint-core-backend` | `scrowpoint-api-staging` | `api-staging.scrowpoint.com` |
| Production | `scrowpoint-core-backend-oxlt` | `scrowpoint-api` | `api.scrowpoint.com` |

## The one rule: never run two backends on the same database

The API keeps its data in memory and saves it to Neon. Two instances on one
database overwrite each other's changes. The backend refuses to start without
`DATABASE_URL`, so the new service is created **without** the database
variables (it builds, then fails to start; that is expected) and only gets them
after the old service is suspended. Downtime is about a minute.

## What changes and what doesn't

- Changes: one Cloudflare DNS record per environment (`api-staging`, `api`),
  the Render service, and its `*.onrender.com` address.
- Does not change: the data (it is in Neon), the API domains, Vercel's
  `CORE_BACKEND_URL`, Paystack / Smile ID webhooks and Google / Facebook
  settings (they all use the API domains), email (Zoho, Resend), R2.
- Copy every value from the **old service's Environment page in Render**, which
  is what is running today. Do not copy the production database lines from
  `.env.all-services`: that block still holds the staging database.
- Keep `JWT_SECRET` identical, so people stay signed in.

## Steps (staging first, then production at a quiet hour)

1. **Create the new service** — Render → **New → Web Service** → the
   `devgotech/Scrowpoint` repository:
   - Name: `scrowpoint-api-staging` (production: `scrowpoint-api`)
   - **Region: Frankfurt (EU Central)**
   - Branch: `staging` (production: `main`)
   - Root directory: `core-backend`; Runtime: Docker; Dockerfile path:
     `./Dockerfile`
   - Instance type: Starter (same as now)
   - Health check path: `/health` (Advanced)
   - Environment: add **every** variable from the old service **except
     `DATABASE_URL` and `DATABASE_URL_UNPOOLED`**. (Old service → Environment
     → copy each value; or use "Add from .env" and paste.)
   - Create. The build succeeds and the start fails with
     `DATABASE_URL is required` — expected.
2. **Check outside allow-lists**: if Paystack (Settings → API Keys & Webhooks →
   IP whitelist) or Neon (IP Allow) restricts IP addresses, add the new
   service's outbound IPs (new service → Connect → Outbound). Skip if neither
   uses an allow-list.
3. **Suspend the old service** — old service → Settings → **Suspend**. The API
   is down from here.
4. **Give the new service the database** — new service → Environment → add
   `DATABASE_URL` and `DATABASE_URL_UNPOOLED` (same values as the old service)
   → **Save and deploy**. Wait for "Live", then check
   `https://<new-name>.onrender.com/health` returns `healthy`.
5. **Move the domain** —
   1. Old service → Settings → Custom Domains → delete `api-staging.scrowpoint.com`.
   2. New service → Settings → Custom Domains → add `api-staging.scrowpoint.com`.
   3. Cloudflare → DNS → `api-staging` CNAME → target
      `<new-name>.onrender.com` (DNS only, grey cloud) → Save.
   4. Wait for Render to show the domain as verified with a certificate
      (usually a few minutes).
6. **Check** — `https://api-staging.scrowpoint.com/health` is healthy and fast,
   then sign in on `staging.scrowpoint.com`. Vercel needs no change.
7. **Keep the old service suspended for a few days**, then delete it.

**Rollback** (before deleting): suspend the new service, resume the old one,
and point the CNAME and custom domain back.

After both moves, update the service names and `onrender.com` addresses in
`.env.all-services`, `.env.deploy-guide.md` and `BRANCHING_AND_RELEASES.md`.

# Scrowpoint — website (`frontend-web`)

The Next.js 16 / React 19 website for Scrowpoint, deployed on **Vercel**:
production at https://www.scrowpoint.com (from `main`) and staging at
https://staging.scrowpoint.com (a Preview of `staging`).

> This Next.js version has breaking changes from older releases. Before changing
> framework code, read the matching guide in `node_modules/next/dist/docs/`
> (see [AGENTS.md](AGENTS.md)).

## Running it

```bash
npm install
cp .env.example .env.local     # once; fill in STAGING_CORE_BACKEND_URL if you use dev:staging
npm run dev:local              # http://localhost:3000 against the local Go API (localhost:8080)
npm run dev:staging            # http://localhost:3000 against the staging API, with staging data
npm run lint
npm run build
```

- `npm run dev` also works and uses `CORE_BACKEND_URL` (default `http://localhost:8080`).
- `dev:staging` checks the API's `/health` first and refuses to point at the production API unless `ALLOW_PRODUCTION_BACKEND=1` is set.
- Start the local API with `docker compose up -d` from the repository root.

## How it talks to the API

The browser never calls the API's domain directly. Every request goes to the
website's own `/api/*`, and the rewrite in [`next.config.ts`](next.config.ts)
forwards it to `CORE_BACKEND_URL`. Because the API is same-origin from the
browser's point of view:

- **Sessions use an httpOnly cookie (`sp_token`)** set by the API. Page scripts can't read it, and the token is never stored in `localStorage`. A non-secret `sp_session` cookie only tells the UI that someone is signed in.
- **Cookie-authenticated `POST`/`PUT`/`DELETE` requests must send `X-Scrowpoint-Client: web`** (CSRF protection). `apiFetch` in [`lib/api.ts`](lib/api.ts) adds it automatically; for a raw `fetch`, spread `CLIENT_HEADERS` from `lib/api.ts` into the headers.
- **No CORS setup is needed** for the website.

`CORE_BACKEND_URL` is read at **build time**. On Vercel, set it per environment and redeploy after changing it:

| Vercel environment | `CORE_BACKEND_URL` |
|---|---|
| Production | `https://api.scrowpoint.com` |
| Preview (branch `staging`, and other branches) | `https://api-staging.scrowpoint.com` |

No trailing slash and no `/api`. Vercel login protection is on for staging previews: testers must be signed in to Vercel, including on a phone for the KYC "continue on your phone" link.

## Where things are

| Path | What it is |
|---|---|
| `app/` | Routes (App Router). Groups: `(marketing)`, `(public)`, `(auth)`, `(onboarding)`, `(protected)`, `(admin)`; plus `kyc-handoff` for the phone KYC link |
| `proxy.ts` + `lib/protected-routes.ts` | Route guard: anonymous visitors to protected paths go to `/login`. Signing out on a protected page also returns there |
| `lib/api.ts` | Typed API client (`apiFetch`) and every API call the site makes |
| `components/providers/AuthContext.tsx` | Signed-in user, sign-in/sign-out, 2FA step |
| `components/` | UI: auth (sign-in, 2FA, account recovery), settings (security, email change), admin panels, escrow, KYC |
| `app/globals.css`, `app/tokens.css` | Design tokens: colours, radius, font sizes in one `@theme` |

## Environment variables

| Key | Where | Purpose |
|---|---|---|
| `CORE_BACKEND_URL` | Vercel and `.env.local` | API the `/api/*` rewrite forwards to |
| `LOCAL_CORE_BACKEND_URL` | `.env.local` only | API for `npm run dev:local` (default `http://localhost:8080`) |
| `STAGING_CORE_BACKEND_URL` | `.env.local` only | API for `npm run dev:staging` (`https://api-staging.scrowpoint.com`) |
| `ALLOW_PRODUCTION_BACKEND` | shell only | Set to `1` to let local dev use the production API (avoid) |

Never commit `.env.local`.

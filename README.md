# Scrowpoint workspace

**Scrowpoint** is Nigeria's custodial P2P gadget escrow platform: a buyer's payment is held until they confirm the device arrived as described, then it is released to the seller. This repository holds the whole stack: the Go escrow API, the Python media service, the Next.js website, CI, and the deployment configuration.

| | Staging | Production |
|---|---|---|
| Website (Vercel) | https://staging.scrowpoint.com | https://www.scrowpoint.com |
| API (Render) | https://api-staging.scrowpoint.com | https://api.scrowpoint.com |
| Media files (Cloudflare R2) | https://media-staging.scrowpoint.com | https://media.scrowpoint.com |

Release flow (`dev` → `staging` → `main`), CI and branch rules: see [BRANCHING_AND_RELEASES.md](BRANCHING_AND_RELEASES.md). Local setup: [LOCAL_SETUP_GUIDE.md](LOCAL_SETUP_GUIDE.md). Changes: [CHANGELOG.md](CHANGELOG.md).

---

## 1. Repository layout

```text
scrowpoint_workspace/
├── core-backend/                 # Go 1.27 escrow & state-machine API (:8080)
│   ├── cmd/api/main.go           # Server entrypoint, background workers, admin bootstrap
│   ├── internal/api/router.go    # Routes, auth middleware, CORS
│   ├── internal/api/handlers/    # Auth, 2FA, recovery, KYC, listings, orders, payments, admin…
│   ├── internal/services/        # Business logic (persisted to Postgres as JSON state)
│   ├── internal/db/init.sql      # Schema
│   └── Dockerfile
├── media-service/                # Python 3.15 FastAPI image service (:8000)
│   └── app/                      # EXIF stripping, WebP compression, S3/R2 storage
├── frontend-web/                 # Next.js 16 website (Vercel)
├── .github/workflows/            # Quality Gates, CodeQL, dev → staging promotion
├── api_tests.http                # REST Client requests for every API area
├── docker-compose.yml            # Local Postgres + API + media service
├── render.yaml                   # Render service settings: every env var each service reads
├── context_docs/                 # Product, domain, UI and API specifications
├── BRANCHING_AND_RELEASES.md
├── LOCAL_SETUP_GUIDE.md
└── CHANGELOG.md
```

---

## 2. How it works

### A. Accounts, sign-in and identity
1. **Sign-up** with email and password (Terms and Privacy acceptance required) and a 6-digit email code, or with **Google / Facebook**. Social sign-in verifies the provider's token on the backend; a provider that isn't configured shows a disabled "coming soon" button.
2. **Sessions** live in an **httpOnly `sp_token` cookie** (7 days) that page scripts can't read. The browser calls the API through the website's own `/api/*` path, which Vercel forwards to the API. Cookie-authenticated `POST`/`PUT`/`DELETE` requests must carry the `X-Scrowpoint-Client` header (CSRF protection). API clients can use `Authorization: Bearer <token>` instead.
3. **Two-step sign-in (optional)** with an authenticator app and 10 one-time recovery codes. If both are lost, **account recovery** confirms the account email and goes to admin review; approval removes 2FA, signs out every device and freezes payouts for 72 hours.
4. **Optional inactivity sign-out** after 30 minutes; **email change** needs codes from both addresses.
5. **Smile ID Document Verification** (a photo of an ID document and a selfie; v3, web SDK v12), with an option to continue on a phone via QR code. The signed Smile ID webhook (`/api/kyc/smile/webhook`) is the source of truth, so it must be publicly reachable over HTTPS. The verified name becomes the account's locked legal name.

### B. Listings, payment and payouts
1. **Sellers post a gadget** with specs, IMEI/serial checks, photos and an inspection video. Sellers pay no fee.
2. **Buyers pay through Paystack's hosted checkout.** The buyer fee is tiered (`5.0%` up to ₦150k, `2.5%` up to ₦750k, `1.5%` above). Planned: Founding Cohort 01 members get their first purchase fee-free up to ₦3,000, and referred friends get 50% off their first fee (see `context_docs/14_referral_rewards.md`). Paystack's signed webhook (`/api/payments/paystack/webhook`) moves the order to `funds_held`.
3. **Payout bank accounts must match the seller's verified legal name** (checked through Paystack); mismatches wait for admin review. Withdrawals need approved KYC and, with 2FA on, an authenticator code.

### C. Delivery, inspection and disputes
1. The seller ships with tracking (`in_transit`).
2. On delivery the order enters `inspection_period` with a **48-hour** window.
3. Buyer and seller talk in the escrow room chat.
4. The buyer **approves and releases** the funds (or the 48-hour window completes automatically) → `completed`, or **reports an issue** → `disputed`, handled by an assigned mediator or admin.

---

## 3. Deployment

- **API → Render** (Frankfurt). Production is `scrowpoint-api`, deployed from `main`; staging is `scrowpoint-api-staging`, deployed from `staging`. Both were created by hand, not from a Blueprint. [`render.yaml`](render.yaml) lists their settings and every variable they read; set the values on each service's **Environment** page. The media service isn't running yet (see [context_docs/10_media_pipeline.md](context_docs/10_media_pipeline.md)).
- **Website → Vercel** (`frontend-web`). Its only variable is `CORE_BACKEND_URL`: `https://api.scrowpoint.com` for Production, `https://api-staging.scrowpoint.com` for the `staging` Preview. Redeploy after changing it; it's read at build time.
- **Database → Neon** (separate staging and production branches). **Files → Cloudflare R2** (separate buckets). **Email → Resend** in production (sending from `mail.scrowpoint.com`), Mailtrap on staging. Each email category has its own sender and Reply-To; inboxes live on `scrowpoint.com`. See [context_docs/7_email_architecture.md](context_docs/7_email_architecture.md).
- **DNS → Cloudflare.** `api` and `api-staging` are CNAMEs to the Render services and must stay **DNS only** (grey cloud).
- **Provider dashboards**: the Smile ID callback and the Paystack webhook point at the API domain for each environment (`/api/kyc/smile/webhook`, `/api/payments/paystack/webhook`). Add both website origins to the Google OAuth client's authorized JavaScript origins.
- Use Paystack **test** keys and Smile ID **sandbox** on staging; live keys and Smile ID production only on `main`.

Required keys at a glance (full list in `render.yaml`): `ENV` (`staging`/`production`), `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `JWT_SECRET` (shared with that environment's media service), `FRONTEND_BASE_URL`, `CORS_ALLOWED_ORIGIN` (no trailing `/`), `PAYSTACK_SECRET_KEY`, `SMILE_ID_*`, `SMTP_*` (sign-up fails without email outside development), `S3_*` / `AWS_*` for R2. Optional: `TRUSTED_PROXY_HOPS` (default `1`, right for Render) says which `X-Forwarded-For` entry rate limits trust; see the comment in `render.yaml` before changing it.

---

## 4. Running locally

```bash
docker compose up -d                       # Postgres + Go API (:8080) + media service (:8000)
npm --prefix frontend-web install
npm --prefix frontend-web run dev:local    # website on :3000 against the local API
npm --prefix frontend-web run dev:staging  # website on :3000 against the staging API
```

Docker Compose reads its `${VAR}` values from the **root `.env`** (git-ignored); copy the keys you need from `core-backend/.env.example`. Never commit `.env` files.

- **Without SMTP** in development, the API returns email codes as a preview in the response so you can test without an inbox. Never enable this outside development.
- **Smile ID and Paystack webhooks** need a public HTTPS address; use a tunnel (e.g. Cloudflare Tunnel) and point `SMILE_ID_CALLBACK_URL` at `<tunnel>/api/kyc/smile/webhook`.
- **API docs (Swagger UI)**: `/docs` on any API: http://localhost:8080/docs, https://api-staging.scrowpoint.com/docs, https://api.scrowpoint.com/docs. The raw spec is at `/openapi.json` and `/openapi.yaml` (source: `core-backend/internal/api/docs/`). Click **Authorize** and paste `data.token` from a sign-in to try protected endpoints.
- **Requests**: open [`api_tests.http`](api_tests.http) with the VS Code REST Client extension.
- **Tests**: `go test ./...` in `core-backend`, `npm run lint && npm run build` in `frontend-web`, `python -m unittest discover -s tests -v` in `media-service`. The same checks run in CI.

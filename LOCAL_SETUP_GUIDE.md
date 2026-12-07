# Scrowpoint — Local Development & Cloud Deployment Guide

This guide explains how to run the full **Scrowpoint P2P Hardware Escrow** stack locally in VS Code and how to deploy it to **Render** once pushed to GitHub.

---

## 1. Prerequisites for Local Development

1. **Visual Studio Code**: [Download VS Code](https://code.visualstudio.com/)
2. **Node.js** (v18 or v20+ with npm): `node --version`
3. **Go** (v1.26 or later): `go version`
4. **Python** (v3.11 or later; production runs 3.15): `python3 --version`
5. **PostgreSQL** (v16+) or **Docker Desktop** (recommended for 1-command database & microservice startup).

---

## 2. Recommended VS Code Extensions

Open VS Code, press `Ctrl+P` (or `Cmd+P` on macOS), and run `ext install`:
- **REST Client** (`humao.rest-client`) — Execute any API test in `scrowpoint_workspace/api_tests.http` with one click.
- **Go** (`golang.Go`) — Go language server and debugger.
- **Python** (`ms-python.python`) — FastAPI virtual environment and linting.
- **Tailwind CSS IntelliSense** (`bradlc.vscode-tailwindcss`)

---

## 3. Running Locally (Frontend + Go Backend + Python Media + Postgres)

### Step A: Start Backend Services (`scrowpoint_workspace/`)
Using Docker Compose:
```bash
cd scrowpoint_workspace
docker compose up -d
```
Or run natively in separate terminals:
```bash
# Terminal 1: Core Go Backend (Port 8080)
cd scrowpoint_workspace/core-backend
cp .env.example .env
go mod tidy
go run cmd/api/main.go

# Terminal 2: Python Media Microservice (Port 8000)
cd scrowpoint_workspace/media-service
cp .env.example .env
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### Step B: Start Frontend Application (Port 3000)
From the workspace root:
```bash
cd frontend-web
npm ci
npm run dev
```
Open `http://localhost:3000` in your browser.

### Media privacy and manual KYC review

- Local uploads are stored under `LOCAL_STORAGE_DIR`. Only `listing_media` is served as a public static path; KYC documents and dispute evidence are not.
- The production media service verifies admin JWTs using the same `JWT_SECRET` as the Go backend. Use `GET /private/{storageKey}` with an `Authorization: Bearer <admin-token>` header to retrieve private files.
- Upload evidence videos directly from the browser to the private S3/R2 bucket through a 10-minute signed URL. The default limits are 100 MB and 60 seconds; the Go API verifies actual uploaded size and content type. The original video is kept as-is—no server-side transcoding—while the existing image service continues to handle image optimization.
- For a smaller recording without re-encoding artifacts, ask users to record at 1080p/30fps (or 720p/30fps on slower connections), keep the phone steady, and frame the device details clearly. Lowering resolution or bitrate reduces size but always trades off some detail; the app preserves the submitted original for review.
- On Render, create a private evidence bucket and configure `S3_PRIVATE_BUCKET_NAME`, access credentials, `S3_REGION`, `S3_ENDPOINT_URL` (R2 only), and `MAX_VIDEO_UPLOAD_MB` on the Go backend. For R2, use the account endpoint and `S3_REGION=auto`. Configure bucket CORS to permit `PUT` from the exact frontend origin with `Content-Type`; keep the bucket private.
- SmileID verification failures still enter `manual_review_required` in the Go backend. When that workflow stores a media service `storageKey` with the verification record, an admin can use the private-file endpoint to inspect the submitted ID; this does not change SmileID's automated verification behavior.

---

## 4. Deploying to Render

The live API services were created by hand in Frankfurt, one per environment:
`scrowpoint-api-staging` (branch `staging`) and `scrowpoint-api` (branch `main`).
They are not connected to a Render Blueprint. [`render.yaml`](render.yaml) is the
reference for their settings and every variable they read.

### Option A: Set up a new environment by hand
1. In the [Render Dashboard](https://dashboard.render.com/), click **New +** → **Web Service** and pick the GitHub repository.
2. Region **Frankfurt**, branch `staging` or `main`, root directory `core-backend`, runtime Docker, Dockerfile `./Dockerfile`, health check `/health`.
3. Add every variable listed for the API in `render.yaml` on the service's **Environment** page. Use Paystack test keys and Smile ID sandbox on staging. For R2, set the endpoint URL, region `auto`, the private bucket (evidence videos) and the public bucket with `CDN_BASE_URL` (listing photos). Both buckets need a CORS rule that lets the website `PUT`.
4. Never point two API services at the same database: see [context_docs/8_render_region_move.md](context_docs/8_render_region_move.md).

Don't create a Blueprint from `render.yaml` while the live services exist: Render would create and deploy a second set of services.

### Option B: Deploy the Next.js Frontend on Render
Deploy `frontend-web` as a Node web service; Next.js must run as a server because its `/api/*` rewrites forward requests to the Go backend.
1. In Render Dashboard, click **New +** → **Web Service**.
2. Connect your GitHub repository.
3. Set the **Root Directory** to `frontend-web`, the **Build Command** to `npm ci && npm run build`, and the **Start Command** to `npm run start`.
4. Add `CORE_BACKEND_URL` with the API domain (`https://api-staging.scrowpoint.com` or `https://api.scrowpoint.com`).
5. Click **Create Web Service**.

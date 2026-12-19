# Media pipeline: listing photos, dispute videos, and what comes next

## Today

| Media | Path | Bucket | Who sees it |
|---|---|---|---|
| **Listing photos** | Browser resizes (≤1600 px) and re-saves as JPEG → uploads straight to R2 with a 10-minute signed URL → Go API reads it back and checks it → attached to the seller's draft | Public (`S3_PUBLIC_BUCKET_NAME`, served from `CDN_BASE_URL`) | Everyone |
| **IMEI / serial photo** (sell page, 4th slot "IMEI screen (private)"; laptops "Serial / About screen (private)", gaming "Serial sticker (private)", wearables "About screen (private)") | Same browser preparation as listing photos → uploads with purpose `imei_photo` → same API checks (seller's folder `imei_photo/<seller id>/<uuid>.jpg`, JPEG, size, 200–4096 px, no EXIF/XMP) → put on the draft with `PUT /api/listings/draft/imei-photo`. Kept apart from the listing (`ListingService.imeiPhotos`, saved with the listings), at most one per listing, never in `media` | Private (`S3_PRIVATE_BUCKET_NAME`) | The seller; the buyer once paid; admins and the mediator handling a dispute on the order (or a senior mediator), via 5-minute links (`GET /api/orders/{id}/imei-photo`, `GET /api/listings/{id}/imei-photo`) |
| **Dispute videos** | Browser uploads the original straight to R2 with a signed URL → Go API checks size and type | Private (`S3_PRIVATE_BUCKET_NAME`) | Buyer, seller, staff, via 5-minute links |
| **ID documents** | Handled by Smile ID | Smile ID | Smile ID |

### Why photos are prepared in the browser
- **Speed on mobile data.** A 4–8 MB phone photo becomes about 200–600 KB before it leaves the phone, so only the small file is uploaded. Server-side processing (in Go or Python) would first need the full original uploaded.
- **Privacy.** Phone photos carry GPS coordinates, the phone model and sometimes serial numbers. Redrawing the photo on a canvas and saving it as JPEG keeps only the pixels.
- **No extra service** in the upload path, and nothing to wake up on a free plan.

### What the API enforces (`core-backend/internal/api/handlers/media_handler.go`)
A seller could skip the website and upload an original, so after each listing photo upload the API:
1. checks the storage key is in that seller's folder (`listing_photos/<seller id>/<uuid>.jpg`);
2. checks size (≤ `MAX_PHOTO_UPLOAD_MB`, 3 MB) and type (`image/jpeg` only);
3. downloads the photo and checks it is a real JPEG of 200–4096 px per side with **no EXIF or XMP segment**;
4. deletes it and returns 422 if any check fails.

The listing service then accepts only photo URLs under `CDN_BASE_URL/listing_photos/<seller id>/` (no stock or third-party images), at most 10 per listing. Publishing needs at least 4 photos, the private IMEI or serial photo, brand, model, price, IMEI or serial, the city it ships from, and an approved identity check.

Public listing responses never include the full IMEI (only `imeiLast4`), the private IMEI photo or a link to it, or the seller's account details: buyers see `seller.displayName` (store name or first name), `verified`, rating and member-since.

### Known limits
- **iPhone HEIC photos** open in Safari but not in most other browsers. Sellers there get a message to use Safari or set the camera to "Most Compatible". The Python service (below) can convert HEIC on the server once it's in the path.
- **Listing videos are recorded, not uploaded.** The sell and edit pages record 30 to 90 seconds in the browser (`components/listing/InspectionVideoRecorder.tsx`): the camera is drawn onto a canvas with a stamp (listing code and date) and the canvas is recorded with MediaRecorder, MP4 where supported, else WebM, at about 2.5 Mbit/s (about 30 MB for 90 seconds). Browser recordings have no location. The API reads each upload back (`api/handlers/listing_video.go`): it must be a valid MP4 or WebM, and an MP4's metadata (`moov`) must not mention a location. It can't check a WebM's length, so the 30 to 90 seconds rule relies on the length the browser reports; the media service (below) measures the real length afterwards.
- **Abandoned uploads** (photos uploaded but never attached, or removed from a draft) stay in the bucket. Add an R2 lifecycle rule, or have the cleanup worker described below delete unattached photos older than a day.

## Setup for each environment (Render + Cloudflare R2)
1. **Public bucket** (for example `staging-public` / `production-public`), connected to a custom domain: `media-staging.scrowpoint.com` / `media.scrowpoint.com`.
2. **CORS on the public bucket:** allow `PUT` from the website origin(s) with the `Content-Type` header (same as the private bucket).
3. **R2 API token** used by the core API: object read, write and delete on **both** buckets.
4. **Render, core API service:** `S3_PUBLIC_BUCKET_NAME`, `CDN_BASE_URL` (the custom domain, no trailing `/`), optionally `MAX_PHOTO_UPLOAD_MB`.

## Next: Cloudflare image resizing (option D)
Serve each photo at the size the screen needs, in WebP/AVIF, from Cloudflare's edge.

- **Turn on (do this first):** in Cloudflare, enable Images → Transformations for the zone that serves the media domain. Restrict allowed origins to the media domains (`media.scrowpoint.com`, `media-staging.scrowpoint.com`). Until this is on, every `/cdn-cgi/image/…` address returns 404.
- **Website (only after the step above):** set `NEXT_PUBLIC_IMAGE_RESIZING=cloudflare` on Vercel. `lib/mediaUrl.ts` then rewrites photo URLs on our two media hosts (and only those; avatars, Google images, signed private links and blob: previews are never touched) to `/cdn-cgi/image/width=…,format=auto,quality=82,metadata=none,fit=scale-down/…`. Turning the variable off just serves the originals again.
- **Responsive sizes:** public listing photos render through `components/ui/MediaPhoto.tsx`, which sets a `srcset` and `sizes` so each screen downloads about the size it shows. Listing cards: 320/480/640 w (two across on phones, then 3, 4, 5). Gadget page gallery: main photo 640/960/1200/1600 w, thumbnails 160/320 w. Other thumbnails (escrow, checkout, notifications, seller pages): about 2x their size.
- **Fallback:** if a resized copy fails to load, `MediaPhoto` swaps once to the original photo (no srcset), including when the failure happened before the page's scripts loaded. A photo never goes blank, but if Transformations is not enabled each photo costs one failed request first, so enable it before setting the variable.
- **Cost:** Cloudflare's free allowance of unique transformations, then a per-use charge; check current pricing before turning it on.
- **Why it's safe:** originals already have no metadata, and `metadata=none` strips anything Cloudflare would otherwise keep.

## Video processing (built): the Python media service
`media-service/` (FastAPI, Pillow, ffmpeg) processes videos **after upload**, never in the upload itself, so uploads stay fast and a slow or stopped media service never blocks anyone.

1. When a listing video is attached (sell page, edit page) or a video is submitted as dispute evidence, the core API queues a **job** (`services/media_jobs.go`, saved with the rest of the state).
2. The media service asks for work every 10 seconds (`POST /api/internal/media-jobs/claim`, bearer `MEDIA_SERVICE_TOKEN`), so the API never needs to reach it.
3. It downloads the video from the job's bucket and runs ffmpeg (`app/video.py`):
   - a **poster** JPEG from about a second in;
   - a **smaller copy**: H.264/AAC MP4 at most 1280×720 (720×1280 upright), CRF 28, starting before it has fully loaded;
   - the **real length**, reading WebM files through when their header has none.
   Both outputs have all metadata removed (location, device). They are written next to the original: `<name>-poster.jpg` and `<name>-720.mp4`, in the same bucket.
4. It reports back (`/complete` with the keys and length, or `/fail`). The API checks the keys are the ones it handed out and puts them on the listing video (`posterUrl`, `playbackUrl`, measured `durationSec`) or the evidence (`posterKey`, `playbackKey`, signed as 5-minute links for staff).

Pages use the smaller copy and poster once they exist; until then, and if processing fails, they play the original (with the first listing photo as the poster). Staff can still open the original evidence file. A failed job is retried up to 3 times; a job not finished within 15 minutes is handed out again (the service may have restarted). A result for a video that has since been replaced is ignored. Originals are kept.

**Setup per environment (Render):**
- Core API: `MEDIA_SERVICE_TOKEN` (at least 32 characters; `render.yaml` generates it).
- Media service (Docker, Frankfurt, **Starter plan or above**: a free instance sleeps and would stop taking jobs): `CORE_API_URL` (the API's address, e.g. `https://api-staging.scrowpoint.com`), `MEDIA_SERVICE_TOKEN` (the API's), `STORAGE_BACKEND=s3`, both bucket names, `S3_ENDPOINT_URL`, `S3_REGION=auto`, and an R2 token with read and write on **both** buckets, plus `CDN_BASE_URL`. `/health` shows `"videoWorker": true` when it is taking jobs.

## Next for the media service
1. **Photo checks:** detect stock or reused photos (perceptual hashes compared across listings), and blank or very dark images.
3. **HEIC conversion** for sellers whose browser can't open iPhone photos.
4. **Reading an IMEI from a photo** of the Settings screen, to compare with the typed one.
5. **Cleanup** of unattached uploads.

Suggested shape: the core API records a job (`media_jobs` state, or a queue) when an upload completes; the Python worker picks it up with its own R2 token, writes results (thumbnail key, hash, flags) back through an internal API, and the core API decides what to show. Its Render services can stay suspended until the first of these ships.

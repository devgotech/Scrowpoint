# Media pipeline: listing photos, dispute videos, and what comes next

## Today

| Media | Path | Bucket | Who sees it |
|---|---|---|---|
| **Listing photos** | Browser resizes (≤1600 px) and re-saves as JPEG → uploads straight to R2 with a 10-minute signed URL → Go API reads it back and checks it → attached to the seller's draft | Public (`S3_PUBLIC_BUCKET_NAME`, served from `CDN_BASE_URL`) | Everyone |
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

The listing service then accepts only photo URLs under `CDN_BASE_URL/listing_photos/<seller id>/` (no stock or third-party images), at most 10 per listing. Publishing needs at least one photo, brand, model, price, IMEI or serial, the city it ships from, and an approved identity check.

Public listing responses never include the full IMEI (only `imeiLast4`) or the seller's account details: buyers see `seller.displayName` (store name or first name), `verified`, rating and member-since.

### Known limits
- **iPhone HEIC photos** open in Safari but not in most other browsers. Sellers there get a message to use Safari or set the camera to "Most Compatible". The Python service (below) can convert HEIC on the server once it's in the path.
- **Listing videos are recorded, not uploaded.** The sell and edit pages record 30 to 90 seconds in the browser (`components/listing/InspectionVideoRecorder.tsx`): the camera is drawn onto a canvas with a stamp (listing code and date) and the canvas is recorded with MediaRecorder, MP4 where supported, else WebM, at about 2.5 Mbit/s (about 30 MB for 90 seconds). Browser recordings have no location. The API reads each upload back (`api/handlers/listing_video.go`): it must be a valid MP4 or WebM, and an MP4's metadata (`moov`) must not mention a location. It can't check a WebM's length, so the 30 to 90 seconds rule relies on the length the browser reports. There is no thumbnail or compression yet; the player shows the first listing photo as its poster. Those are jobs for the Python service below.
- **Abandoned uploads** (photos uploaded but never attached, or removed from a draft) stay in the bucket. Add an R2 lifecycle rule, or have the cleanup worker described below delete unattached photos older than a day.

## Setup for each environment (Render + Cloudflare R2)
1. **Public bucket** (for example `staging-public` / `production-public`), connected to a custom domain: `media-staging.scrowpoint.com` / `media.scrowpoint.com`.
2. **CORS on the public bucket:** allow `PUT` from the website origin(s) with the `Content-Type` header (same as the private bucket).
3. **R2 API token** used by the core API: object read, write and delete on **both** buckets.
4. **Render, core API service:** `S3_PUBLIC_BUCKET_NAME`, `CDN_BASE_URL` (the custom domain, no trailing `/`), optionally `MAX_PHOTO_UPLOAD_MB`.

## Next: Cloudflare image resizing (option D)
Serve each photo at the size the screen needs, in WebP/AVIF, from Cloudflare's edge.

- **Turn on:** in Cloudflare, enable Images → Transformations for the zone that serves the media domain. Restrict allowed origins to the media domain.
- **Website:** set `NEXT_PUBLIC_IMAGE_RESIZING=cloudflare` on Vercel. `lib/mediaUrl.ts` then rewrites photo URLs to `/cdn-cgi/image/width=…,format=auto,metadata=none/…`. Cards ask for 640 px, the gadget page 1200 px. Nothing else changes, and turning it off just serves the originals again.
- **Cost:** Cloudflare's free allowance of unique transformations, then a per-use charge; check current pricing before turning it on.
- **Why it's safe:** originals already have no metadata, and `metadata=none` strips anything Cloudflare would otherwise keep.

## Next: the Python media service in the MVP
`media-service/` (FastAPI, Pillow) stays in the repo for work that is heavier than resizing. It should run as a **background worker after upload**, never in the seller's upload path, so uploads stay fast and its wake-up time never blocks anyone.

Planned uses, roughly in order of value:
1. **Video thumbnails and compression** for dispute and (later) listing videos, with `ffmpeg`: a poster image, a smaller copy for mobile viewers, and removal of location metadata from listing videos before they go public.
2. **Photo checks:** detect stock or reused photos (perceptual hashes compared across listings), and blank or very dark images.
3. **HEIC conversion** for sellers whose browser can't open iPhone photos.
4. **Reading an IMEI from a photo** of the Settings screen, to compare with the typed one.
5. **Cleanup** of unattached uploads.

Suggested shape: the core API records a job (`media_jobs` state, or a queue) when an upload completes; the Python worker picks it up with its own R2 token, writes results (thumbnail key, hash, flags) back through an internal API, and the core API decides what to show. Its Render services can stay suspended until the first of these ships.

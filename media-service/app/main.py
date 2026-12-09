"""
Buyer's High Media Microservice
FastAPI entry point for secure image compression, EXIF metadata stripping,
and secure object storage upload across listings, KYC documents, and dispute evidence.
Production and test ready with local directory serving and S3 cloud storage.
"""

import os
from pathlib import Path
from typing import List, Optional
from dotenv import load_dotenv

# Load .env file automatically when starting
load_dotenv()

from contextlib import asynccontextmanager

from fastapi import FastAPI, UploadFile, File, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
import jwt
from pydantic import BaseModel, Field

from .processor import (
    process_and_strip_exif,
    ImageProcessingError,
    ALLOWED_IMAGE_TYPES,
    MAX_FILE_SIZE_BYTES,
    MAX_UPLOAD_SIZE_MB,
    DEFAULT_MAX_DIMENSION,
    COMPRESSION_QUALITY,
    STRIP_EXIF_ENABLED
)
from .storage import StorageService
from .jobs import start_worker

storage = StorageService()
video_worker = None


@asynccontextmanager
async def lifespan(_app):
    # Video jobs (poster, smaller copy) come from the core API; see app/jobs.py.
    global video_worker
    video_worker = start_worker(storage)
    yield
    if video_worker is not None:
        video_worker.set()


app = FastAPI(
    lifespan=lifespan,
    title="Buyer's High Media Microservice",
    description="Sanitizes, compresses, strips EXIF privacy data, and hosts gadget photos, KYC documents, and dispute evidence.",
    version="1.0.0"
)

raw_cors = os.getenv("CORS_ALLOWED_ORIGIN") or os.getenv("ALLOWED_ORIGINS") or "*"
if raw_cors == "*":
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    allowed_origins = [o.strip() for o in raw_cors.split(",") if o.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )


# Only public listing media is mounted. KYC documents and dispute evidence are never
# exposed through a static-file route.
if storage.backend == "local":
    local_path = Path(storage.local_dir)
    (local_path / "listing_media").mkdir(parents=True, exist_ok=True)
    app.mount("/media/listing_media", StaticFiles(directory=str(local_path / "listing_media")), name="listing_media")


# ============================================================================
# RESPONSE SCHEMAS
# ============================================================================

class MediaUploadResponse(BaseModel):
    mediaUrl: Optional[str] = Field(None, description="Public CDN URL; null for private files")
    storageKey: str = Field(..., description="Storage key; private files are accessible only to admins")
    mediaType: str = Field(..., description="Category partition: listing_media, kyc_document, or dispute_evidence")
    originalFilename: str = Field(..., description="Original client-supplied filename")
    sanitized: bool = Field(True, description="True when EXIF and private metadata were purged")
    sizeBytes: int = Field(..., description="Final optimized file size in bytes")
    sha256Checksum: str = Field(..., description="SHA-256 cryptographic hash of the saved asset")
    width: int = Field(..., description="Pixel width of optimized image")
    height: int = Field(..., description="Pixel height of optimized image")


class BatchUploadResponse(BaseModel):
    totalUploaded: int
    items: List[MediaUploadResponse]


# ============================================================================
# HEALTH & READINESS PROBES
# ============================================================================

@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "buyers_high_media_microservice",
        "version": "1.0.0",
        "environment": os.getenv("ENVIRONMENT", "development"),
        "storageBackend": storage.backend,
        "maxUploadSizeMb": MAX_UPLOAD_SIZE_MB,
        "maxDimensionPx": DEFAULT_MAX_DIMENSION,
        "compressionQuality": COMPRESSION_QUALITY,
        "stripExif": STRIP_EXIF_ENABLED,
        "videoWorker": video_worker is not None,
        "allowedMimeTypes": sorted(list(ALLOWED_IMAGE_TYPES))
    }


@app.get("/private/{storage_key:path}", include_in_schema=False)
def get_private_file(storage_key: str, request: Request):
    authorization = request.headers.get("Authorization", "")
    scheme, separator, token = authorization.partition(" ")
    if not separator or scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Admin authentication required")

    jwt_secret = os.getenv("JWT_SECRET")
    if not jwt_secret:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Media authentication is not configured")

    try:
        claims = jwt.decode(
            token,
            jwt_secret,
            algorithms=["HS256"],
            issuer="scrowpoint-escrow",
            options={"require": ["exp", "iss", "userId", "role"]},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    if claims.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin role required")

    if storage.backend == "s3":
        return RedirectResponse(
            storage.create_private_download_url(storage_key),
            status_code=status.HTTP_307_TEMPORARY_REDIRECT,
            headers={"Cache-Control": "no-store"},
        )

    try:
        file_path = storage.get_private_file_path(storage_key)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Private file not found")
    if not file_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Private file not found")
    return FileResponse(
        file_path,
        media_type="application/octet-stream",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


# ============================================================================
# REUSABLE SANITIZATION & PERSISTENCE HELPER
# ============================================================================

async def _process_and_store(
    file: UploadFile,
    folder: str,
    max_dimension: int,
    media_type_label: str
) -> MediaUploadResponse:
    # 1. MIME type validation
    if file.content_type and file.content_type.lower() not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported media type '{file.content_type}'. Allowed: {sorted(list(ALLOWED_IMAGE_TYPES))}"
        )

    # 2. Read bytes into memory
    content = await file.read()
    if len(content) == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty."
        )

    if len(content) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum allowed upload size of {MAX_UPLOAD_SIZE_MB}MB."
        )

    # 3. Process, normalize orientation, and strip EXIF
    try:
        sanitized_bytes, _, width, height = process_and_strip_exif(
            content,
            max_dimension=max_dimension,
            output_format="WEBP"
        )
    except ImageProcessingError as err:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(err)
        )

    # 4. Store in segregated storage (Local partition or S3 bucket)
    record = storage.store_file(
        file_bytes=sanitized_bytes,
        folder=folder,
        extension="webp"
    )

    return MediaUploadResponse(
        mediaUrl=record["mediaUrl"],
        storageKey=record["storageKey"],
        mediaType=media_type_label,
        originalFilename=file.filename or "uploaded_media.jpg",
        sanitized=True,
        sizeBytes=record["sizeBytes"],
        sha256Checksum=record["sha256Checksum"],
        width=width,
        height=height
    )


# ============================================================================
# MEDIA UPLOAD ENDPOINTS
# ============================================================================

@app.post(
    "/upload/listing-media",
    response_model=MediaUploadResponse,
    summary="Upload and sanitize gadget listing photo"
)
@app.post(
    "/upload/gadget-photo",
    response_model=MediaUploadResponse,
    include_in_schema=False
)
async def upload_listing_media(file: UploadFile = File(...)):
    """
    Sanitizes gadget listing photo, removes EXIF location data,
    resizes to max dimension, converts to WebP, and returns public URL.
    """
    return await _process_and_store(
        file=file,
        folder="listing_media",
        max_dimension=DEFAULT_MAX_DIMENSION,
        media_type_label="listing_media"
    )


@app.post(
    "/upload/id-document",
    response_model=MediaUploadResponse,
    summary="Upload and archive KYC government ID / biometric selfie"
)
@app.post(
    "/upload/kyc-doc",
    response_model=MediaUploadResponse,
    include_in_schema=False
)
async def upload_id_document(file: UploadFile = File(...)):
    """
    Processes sensitive government ID document or biometric selfie.
    Strips EXIF, compresses, and archives in segregated encrypted vault partition.
    """
    return await _process_and_store(
        file=file,
        folder="kyc_vault",
        max_dimension=min(DEFAULT_MAX_DIMENSION, 1920),
        media_type_label="kyc_document"
    )


@app.post(
    "/upload/dispute-evidence",
    response_model=MediaUploadResponse,
    summary="Upload diagnostic or physical proof for dispute resolution"
)
async def upload_dispute_evidence(file: UploadFile = File(...)):
    """
    Uploads buyer diagnostic proof (e.g. battery health, IMEI, display faults)
    or seller packaging/serial proof. Strips EXIF and returns immutable evidence URL.
    """
    return await _process_and_store(
        file=file,
        folder="dispute_evidence",
        max_dimension=DEFAULT_MAX_DIMENSION,
        media_type_label="dispute_evidence"
    )


@app.post(
    "/upload/batch",
    response_model=BatchUploadResponse,
    summary="Batch upload multiple media items (e.g. gadget listing photo gallery)"
)
async def upload_batch(files: List[UploadFile] = File(...)):
    """
    Batch upload up to 8 photos at once for a listing draft.
    Returns array of processed and sanitized media records.
    """
    if len(files) > 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Maximum 8 media items can be uploaded in a single batch."
        )

    results: List[MediaUploadResponse] = []
    for f in files:
        res = await _process_and_store(
            file=f,
            folder="listing_media",
            max_dimension=DEFAULT_MAX_DIMENSION,
            media_type_label="listing_media"
        )
        results.append(res)

    return BatchUploadResponse(
        totalUploaded=len(results),
        items=results
    )


# Entry point for direct execution: python -m app.main
if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", "8000"))
    host = os.getenv("HOST", "0.0.0.0")
    uvicorn.run("app.main:app", host=host, port=port, reload=True)

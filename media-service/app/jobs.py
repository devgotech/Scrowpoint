"""
Video jobs from the core API. The worker asks for the next job
(POST /api/internal/media-jobs/claim), downloads the video from the bucket,
makes the poster and smaller copy (app/video.py), uploads them where the job
says, and reports back (complete or fail). It runs in a background thread
when CORE_API_URL and MEDIA_SERVICE_TOKEN are set.
"""

import json
import logging
import os
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path, PurePosixPath
from typing import Callable, Optional

from .video import VideoError, process_video

logger = logging.getLogger("scrowpoint_media.jobs")

POLL_SECONDS = float(os.getenv("MEDIA_JOB_POLL_SECONDS", "10"))
# Keys the core API hands out: the source video and its outputs, in the
# listing video or dispute evidence folders only.
ALLOWED_PREFIXES = ("listing_videos/", "dispute_evidence/")


def _safe_key(key: str) -> str:
    path = PurePosixPath(key or "")
    if (
        not key
        or path.is_absolute()
        or "\\" in key
        or "\x00" in key
        or any(part in {"", ".", ".."} for part in path.parts)
        or not key.startswith(ALLOWED_PREFIXES)
    ):
        raise VideoError(f"refused storage key {key!r}", permanent=True)
    return key


class Buckets:
    """Reads and writes the job's files in the public or private bucket."""

    def __init__(self, storage):
        self.storage = storage

    def _bucket(self, label: str) -> str:
        if label == "public":
            return self.storage.public_bucket
        if label == "private":
            return self.storage.private_bucket
        raise VideoError(f"unknown bucket {label!r}", permanent=True)

    def download(self, label: str, key: str, target: Path) -> None:
        key = _safe_key(key)
        if self.storage.backend == "s3":
            self.storage.s3_client.download_file(self._bucket(label), key, str(target))
            return
        source = Path(self.storage.local_dir) / label / key
        if not source.is_file():
            raise VideoError("the video isn't in storage", permanent=True)
        target.write_bytes(source.read_bytes())

    def upload(self, label: str, key: str, source: Path, content_type: str) -> None:
        key = _safe_key(key)
        public = label == "public"
        if self.storage.backend == "s3":
            self.storage.s3_client.upload_file(
                str(source), self._bucket(label), key,
                ExtraArgs={
                    "ContentType": content_type,
                    "CacheControl": "public, max-age=31536000, immutable" if public else "private, no-store",
                },
            )
            return
        target = Path(self.storage.local_dir) / label / key
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source.read_bytes())


class CoreAPI:
    """The core API's /api/internal/media-jobs routes."""

    def __init__(self, base_url: str, token: str, timeout: float = 30):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout

    def _post(self, path: str, body: Optional[dict] = None):
        data = json.dumps(body or {}).encode()
        request = urllib.request.Request(
            f"{self.base_url}/api/internal/media-jobs/{path}",
            data=data,
            method="POST",
            headers={
                "Authorization": f"Bearer {self.token}",
                "Content-Type": "application/json",
                "X-Scrowpoint-Client": "media-service",
            },
        )
        with urllib.request.urlopen(request, timeout=self.timeout) as response:
            if response.status == 204:
                return None
            payload = json.loads(response.read() or b"{}")
            return payload.get("data")

    def claim(self) -> Optional[dict]:
        return self._post("claim")

    def complete(self, job_id: str, result: dict) -> None:
        self._post(f"{job_id}/complete", result)

    def fail(self, job_id: str, error: str, permanent: bool) -> None:
        self._post(f"{job_id}/fail", {"error": error[:500], "permanent": permanent})


def run_job(job: dict, buckets: Buckets, api: CoreAPI, processor: Callable = process_video) -> bool:
    """Processes one claimed job and reports it. Returns True when it worked."""
    job_id = job["id"]
    try:
        with tempfile.TemporaryDirectory(prefix="media-job-") as tmp:
            folder = Path(tmp)
            suffix = PurePosixPath(job["sourceKey"]).suffix or ".bin"
            source = folder / f"source{suffix}"
            poster = folder / "poster.jpg"
            playback = folder / "playback.mp4"
            buckets.download(job["bucket"], job["sourceKey"], source)
            result = processor(source, poster, playback)
            buckets.upload(job["bucket"], job["posterKey"], poster, "image/jpeg")
            buckets.upload(job["bucket"], job["playbackKey"], playback, "video/mp4")
        api.complete(job_id, {
            "posterKey": job["posterKey"],
            "playbackKey": job["playbackKey"],
            "durationSec": result.duration_sec,
            "width": result.width,
            "height": result.height,
            "sizeBytes": result.size_bytes,
        })
        logger.info("[MEDIA] processed %s %s", job.get("kind"), job_id)
        return True
    except VideoError as err:
        logger.warning("[MEDIA] job %s failed: %s", job_id, err)
        _report_failure(api, job_id, str(err), err.permanent)
    except Exception as err:  # storage or network trouble: try again later
        logger.exception("[MEDIA] job %s failed", job_id)
        _report_failure(api, job_id, f"{type(err).__name__}: {err}", False)
    return False


def _report_failure(api: CoreAPI, job_id: str, error: str, permanent: bool) -> None:
    try:
        api.fail(job_id, error, permanent)
    except Exception:
        # The core API hands the job out again after its claim times out.
        logger.exception("[MEDIA] couldn't report job %s", job_id)


def work_once(buckets: Buckets, api: CoreAPI) -> bool:
    """Claims and runs one job. Returns False when there was nothing to do."""
    job = api.claim()
    if not job:
        return False
    run_job(job, buckets, api)
    return True


def start_worker(storage) -> Optional[threading.Event]:
    """Starts the job loop in a thread, if the core API is configured."""
    base_url = os.getenv("CORE_API_URL", "").strip()
    token = os.getenv("MEDIA_SERVICE_TOKEN", "").strip()
    if not base_url or not token:
        logger.warning("[MEDIA] CORE_API_URL or MEDIA_SERVICE_TOKEN is not set; video jobs are not processed")
        return None
    if storage.backend == "s3" and (not storage.public_bucket or not storage.private_bucket):
        logger.warning("[MEDIA] both buckets are needed for video jobs")
        return None
    stop = threading.Event()
    buckets, api = Buckets(storage), CoreAPI(base_url, token)

    def loop():
        logger.info("[MEDIA] video worker started")
        while not stop.is_set():
            try:
                busy = work_once(buckets, api)
            except (urllib.error.URLError, TimeoutError, OSError) as err:
                logger.warning("[MEDIA] core API unreachable: %s", err)
                busy = False
            except Exception:
                logger.exception("[MEDIA] worker error")
                busy = False
            if not busy:
                stop.wait(POLL_SECONDS)

    threading.Thread(target=loop, name="video-jobs", daemon=True).start()
    return stop

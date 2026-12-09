"""
Video processing with ffmpeg: a poster image, a smaller 720p MP4 for phones
on mobile data, and the real length. Every output is written without
metadata (no location, no device details).
"""

import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

# A 90-second listing video or a few minutes of dispute evidence takes well
# under a minute on one CPU; anything slower is stuck.
FFMPEG_TIMEOUT_SECONDS = 600
# The longer side of the smaller copy and of the poster.
MAX_LONG_SIDE = 1280
MAX_SHORT_SIDE = 720


class VideoError(Exception):
    """The file couldn't be processed. permanent means retrying won't help."""

    def __init__(self, message: str, permanent: bool = False):
        super().__init__(message)
        self.permanent = permanent


@dataclass
class VideoResult:
    duration_sec: float
    width: int
    height: int
    size_bytes: int


def _run(args, timeout=FFMPEG_TIMEOUT_SECONDS) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired as err:
        raise VideoError("ffmpeg took too long") from err
    except FileNotFoundError as err:
        raise VideoError("ffmpeg is not installed") from err


def probe(source: Path) -> dict:
    """Reads the container and the first video stream with ffprobe."""
    result = _run([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration:stream=codec_type,width,height,duration",
        "-of", "json", str(source),
    ], timeout=120)
    if result.returncode != 0:
        raise VideoError("not a video file", permanent=True)
    info = json.loads(result.stdout or "{}")
    streams = [s for s in info.get("streams", []) if s.get("codec_type") == "video"]
    if not streams:
        raise VideoError("the file has no video", permanent=True)
    return {"format": info.get("format", {}), "video": streams[0]}


_TIME = re.compile(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)")


def measure_duration(source: Path, info: dict) -> float:
    """
    The length in seconds. Browser (MediaRecorder) WebM files often have no
    length in their header, so those are read through to the end.
    """
    for value in (info["format"].get("duration"), info["video"].get("duration")):
        try:
            seconds = float(value)
            if seconds > 0:
                return seconds
        except (TypeError, ValueError):
            pass
    result = _run(["ffmpeg", "-v", "info", "-nostdin", "-i", str(source), "-map", "0:v:0", "-f", "null", "-"])
    matches = _TIME.findall(result.stderr or "")
    if not matches:
        raise VideoError("couldn't measure the video's length", permanent=True)
    hours, minutes, seconds = matches[-1]
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)


# Fits the picture inside 1280x720 (or 720x1280 upright), never enlarging,
# with even sides as H.264 needs.
_SCALE = (
    f"scale='if(gte(iw,ih),min({MAX_LONG_SIDE},iw),-2)':'if(gte(iw,ih),-2,min({MAX_LONG_SIDE},ih))',"
    f"scale='if(gte(iw,ih),-2,min({MAX_SHORT_SIDE},iw))':'if(gte(iw,ih),min({MAX_SHORT_SIDE},ih),-2)'"
)


def make_poster(source: Path, poster: Path, duration: float) -> None:
    """A JPEG of a frame a second in (or halfway through a shorter clip)."""
    at = 1.0 if duration >= 2 else duration / 2
    result = _run([
        "ffmpeg", "-v", "error", "-nostdin", "-y",
        "-ss", f"{at:.2f}", "-i", str(source),
        "-frames:v", "1", "-vf", _SCALE, "-q:v", "4",
        "-map_metadata", "-1",
        str(poster),
    ])
    if result.returncode != 0 or not poster.is_file() or poster.stat().st_size == 0:
        raise VideoError(f"couldn't make the poster: {_last_line(result.stderr)}")


def make_playback_copy(source: Path, target: Path) -> None:
    """A 720p H.264/AAC MP4 that starts playing before it has fully loaded."""
    result = _run([
        "ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(source),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", _SCALE,
        # CRF 28 keeps quality steady; the cap keeps a busy picture from
        # coming out bigger than a phone recording (about 1.3 Mbit/s at most).
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p",
        "-maxrate", "1200k", "-bufsize", "2400k",
        "-c:a", "aac", "-b:a", "96k",
        "-map_metadata", "-1", "-map_chapters", "-1",
        "-movflags", "+faststart",
        str(target),
    ])
    if result.returncode != 0 or not target.is_file() or target.stat().st_size == 0:
        raise VideoError(f"couldn't make the smaller copy: {_last_line(result.stderr)}")


def process_video(source: Path, poster: Path, playback: Path) -> VideoResult:
    info = probe(source)
    duration = measure_duration(source, info)
    make_poster(source, poster, duration)
    make_playback_copy(source, playback)
    out = probe(playback)["video"]
    return VideoResult(
        duration_sec=round(duration, 2),
        width=int(out.get("width") or 0),
        height=int(out.get("height") or 0),
        size_bytes=playback.stat().st_size,
    )


def _last_line(text: str) -> str:
    lines = [line for line in (text or "").splitlines() if line.strip()]
    return lines[-1][:300] if lines else "ffmpeg failed"

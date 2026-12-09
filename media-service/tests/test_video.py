import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from app import video

HAVE_FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None


def ffprobe(path: Path) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    )
    return json.loads(out.stdout)


@unittest.skipUnless(HAVE_FFMPEG, "ffmpeg is not installed")
class VideoProcessingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def make(self, name, size, seconds, extra=(), pipe=False):
        target = self.tmp / name
        args = [
            "ffmpeg", "-v", "error", "-y",
            "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=30:duration={seconds}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
            *extra,
        ]
        if pipe:
            # Written to a pipe, like a browser recording: no length in the header.
            with open(target, "wb") as handle:
                subprocess.run(args + ["-c:v", "libvpx", "-b:v", "1M", "-c:a", "libopus", "-f", "webm", "pipe:1"],
                               stdout=handle, check=True)
        else:
            subprocess.run(args + [str(target)], check=True)
        return target

    def test_phone_video_with_location_becomes_small_clean_copy(self):
        source = self.make(
            "phone.mp4", "1920x1080", 4,
            extra=["-metadata", "location=+06.5244+003.3792/", "-metadata", "com.apple.quicktime.make=Apple",
                   "-c:v", "libx264", "-preset", "ultrafast"],
        )
        self.assertIn("location", json.dumps(ffprobe(source)))
        poster, playback = self.tmp / "poster.jpg", self.tmp / "playback.mp4"

        result = video.process_video(source, poster, playback)

        self.assertAlmostEqual(result.duration_sec, 4, delta=0.2)
        self.assertEqual((result.width, result.height), (1280, 720))
        info = ffprobe(playback)
        streams = {s["codec_type"]: s for s in info["streams"]}
        self.assertEqual(streams["video"]["codec_name"], "h264")
        self.assertEqual(streams["audio"]["codec_name"], "aac")
        # Only the container's and streams' metadata tags carry a location or
        # device ("chroma_location" elsewhere is a pixel format detail).
        tags = json.dumps([info["format"].get("tags", {})] + [s.get("tags", {}) for s in info["streams"]]).lower()
        self.assertNotIn("location", tags)
        self.assertNotIn("apple", tags)
        self.assertEqual(poster.read_bytes()[:2], b"\xff\xd8")
        poster_video = ffprobe(poster)["streams"][0]
        self.assertEqual((poster_video["width"], poster_video["height"]), (1280, 720))

    def test_upright_browser_recording_without_length_header(self):
        source = self.make("recording.webm", "720x1280", 3, pipe=True)
        poster, playback = self.tmp / "poster.jpg", self.tmp / "playback.mp4"

        result = video.process_video(source, poster, playback)

        self.assertAlmostEqual(result.duration_sec, 3, delta=0.3)
        self.assertEqual((result.width, result.height), (720, 1280))

    def test_small_video_is_not_enlarged(self):
        source = self.make("small.mp4", "640x360", 1, extra=["-c:v", "libx264", "-preset", "ultrafast"])
        result = video.process_video(source, self.tmp / "p.jpg", self.tmp / "v.mp4")
        self.assertEqual((result.width, result.height), (640, 360))

    def test_not_a_video_fails_for_good(self):
        source = self.tmp / "fake.mp4"
        source.write_bytes(b"this is not a video")
        with self.assertRaises(video.VideoError) as caught:
            video.process_video(source, self.tmp / "p.jpg", self.tmp / "v.mp4")
        self.assertTrue(caught.exception.permanent)


if __name__ == "__main__":
    unittest.main()

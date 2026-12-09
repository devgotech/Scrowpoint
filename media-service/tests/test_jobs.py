import shutil
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from app import jobs
from app.video import VideoError, VideoResult


class FakeAPI:
    def __init__(self):
        self.completed, self.failed = [], []

    def complete(self, job_id, result):
        self.completed.append((job_id, result))

    def fail(self, job_id, error, permanent):
        self.failed.append((job_id, error, permanent))


def fake_processor(source, poster, playback):
    poster.write_bytes(b"\xff\xd8poster")
    playback.write_bytes(b"small copy of " + source.read_bytes())
    return VideoResult(duration_sec=45.2, width=1280, height=720, size_bytes=playback.stat().st_size)


class JobTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.storage = SimpleNamespace(backend="local", local_dir=str(self.dir), public_bucket="", private_bucket="")
        self.buckets = jobs.Buckets(self.storage)
        source = self.dir / "public" / "listing_videos" / "seller" / "video.webm"
        source.parent.mkdir(parents=True)
        source.write_bytes(b"recording")
        self.job = {
            "id": "job-1", "kind": "listing_video", "bucket": "public",
            "sourceKey": "listing_videos/seller/video.webm",
            "posterKey": "listing_videos/seller/video-poster.jpg",
            "playbackKey": "listing_videos/seller/video-720.mp4",
        }

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_outputs_go_where_the_job_says_and_are_reported(self):
        api = FakeAPI()
        self.assertTrue(jobs.run_job(self.job, self.buckets, api, processor=fake_processor))
        self.assertEqual((self.dir / "public" / self.job["playbackKey"]).read_bytes(), b"small copy of recording")
        self.assertTrue((self.dir / "public" / self.job["posterKey"]).is_file())
        job_id, result = api.completed[0]
        self.assertEqual(job_id, "job-1")
        self.assertEqual(result["posterKey"], self.job["posterKey"])
        self.assertEqual(result["durationSec"], 45.2)
        self.assertEqual(api.failed, [])

    def test_a_key_outside_the_video_folders_is_refused(self):
        for key in ("kyc_vault/a.jpg", "listing_videos/../kyc_vault/a.jpg", "/etc/passwd", ""):
            api = FakeAPI()
            job = dict(self.job, posterKey=key)
            self.assertFalse(jobs.run_job(job, self.buckets, api, processor=fake_processor))
            self.assertTrue(api.failed[0][2], key)  # permanent

    def test_processing_errors_are_reported(self):
        def broken(*_):
            raise VideoError("couldn't make the poster")

        def crashing(*_):
            raise OSError("disk full")

        api = FakeAPI()
        jobs.run_job(self.job, self.buckets, api, processor=broken)
        jobs.run_job(self.job, self.buckets, api, processor=crashing)
        self.assertEqual([f[2] for f in api.failed], [False, False])
        self.assertIn("disk full", api.failed[1][1])
        self.assertEqual(api.completed, [])

    def test_worker_stays_off_without_settings(self):
        self.assertIsNone(jobs.start_worker(self.storage))


if __name__ == "__main__":
    unittest.main()

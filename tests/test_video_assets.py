import os
import tempfile
import unittest

import _env  # noqa: F401
import video_assets


class TestVideoAssets(unittest.TestCase):
    def test_import_mp4_without_ffmpeg_and_resolve(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("BIAZZITECH_VIDEO_ASSETS")
            os.environ["BIAZZITECH_VIDEO_ASSETS"] = tmp
            try:
                fake_mp4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"
                res = video_assets.import_video_bytes(fake_mp4, "cena_teste.mp4", separate_audio=True)
                self.assertTrue(res["ok"])
                self.assertEqual(res["ext"], ".mp4")
                self.assertTrue(res["video_url"].startswith("/api/video/asset/vid_"))
                fname = res["video_url"].rsplit("/", 1)[-1]
                resolved = video_assets.resolve_video_asset(fname)
                self.assertIsNotNone(resolved)
                self.assertTrue(os.path.isfile(resolved))
                self.assertIsNone(video_assets.resolve_video_asset("../secret.txt"))
            finally:
                if old is None:
                    os.environ.pop("BIAZZITECH_VIDEO_ASSETS", None)
                else:
                    os.environ["BIAZZITECH_VIDEO_ASSETS"] = old

    def test_unsupported_ext_raises(self):
        with self.assertRaises(ValueError):
            video_assets.import_video_bytes(b"123", "arquivo.exe")


if __name__ == "__main__":
    unittest.main()

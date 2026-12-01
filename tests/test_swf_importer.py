import os
import struct
import tempfile
import unittest
import zlib

import _env  # noqa: F401
import swf_importer


def _pack_tag(code, payload):
    n = len(payload)
    if n < 0x3F:
        return struct.pack("<H", (code << 6) | n) + payload
    return struct.pack("<HI", (code << 6) | 0x3F, n) + payload


class TestSwfImporter(unittest.TestCase):
    def test_parse_cws_swf_and_save_components(self):
        # RECT simple: nbits=15 (max 16000 twips = 800px, 12000 twips = 600px)
        # 5 bits (15) + 4*15 bits = 65 bits -> 9 bytes
        bits = f"{15:05b}" + f"{0:015b}" + f"{16000:015b}" + f"{0:015b}" + f"{12000:015b}"
        bits += "0" * ((8 - len(bits) % 8) % 8)
        rect_bytes = int(bits, 2).to_bytes(len(bits) // 8, "big")

        # FPS 12.0 (frac=0, int=12), 24 frames
        hdr_rest = struct.pack("<BBH", 0, 12, 24)
        # Tag 21: DefineBitsJPEG2 (cid=1 + fake jpg)
        tag_jpg = _pack_tag(21, struct.pack("<H", 1) + b"\xff\xd8\xff\xe0FAKEJPG\xff\xd9")
        # Tag 14: DefineSound PCM (cid=2, flags=0x0E -> fmt=0, rate=3(44100), 16bit, mono)
        tag_snd = _pack_tag(14, struct.pack("<HBI", 2, 0x0E, 4) + b"\x00\x00" * 4)
        # Tag 1: ShowFrame + Tag 0: End
        body = rect_bytes + hdr_rest + tag_jpg + tag_snd + _pack_tag(1, b"") + _pack_tag(0, b"")
        comp = zlib.compress(body)
        swf_bytes = b"CWS" + bytes([6]) + struct.pack("<I", 8 + len(body)) + comp

        parsed = swf_importer.parse_swf(swf_bytes)
        self.assertEqual(parsed["version"], 6)
        self.assertEqual(parsed["compressed"], "CWS")
        self.assertEqual((parsed["width"], parsed["height"]), (800, 600))
        self.assertEqual(parsed["fps"], 12.0)
        self.assertEqual(len(parsed["images"]), 1)
        self.assertEqual(len(parsed["sounds"]), 1)
        self.assertTrue(parsed["sounds"][0]["data_url"].startswith("data:audio/wav;base64,"))

        with tempfile.TemporaryDirectory() as tmp:
            saved = swf_importer.save_swf_components(parsed, tmp)
            self.assertEqual(len(saved), 2)
            self.assertTrue(all(os.path.isfile(p) for p in saved))


if __name__ == "__main__":
    unittest.main()

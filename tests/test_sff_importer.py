import base64
import struct
import unittest

from _env import ROOT  # noqa: F401
import sff_importer


def _make_pcx_8bit(w, h, pixels, palette_rgb):
    """Monta um PCX 8-bit RLE simples para testar SFF v1."""
    hdr = bytearray(128)
    hdr[0] = 0x0A  # manufacturer
    hdr[1] = 5     # version
    hdr[2] = 1     # RLE
    hdr[3] = 8     # bpp
    struct.pack_into("<HHHH", hdr, 4, 0, 0, w - 1, h - 1)
    hdr[65] = 1    # planes
    struct.pack_into("<H", hdr, 66, w)  # bytes per line
    # RLE simples (sem runs, escapando >= 0xC0)
    body = bytearray()
    for p in pixels:
        if p >= 0xC0:
            body.extend((0xC1, p))
        else:
            body.append(p)
    pal_block = b"\x0c" + bytes(palette_rgb)
    return bytes(hdr) + bytes(body) + pal_block


def _make_sff_v1(sprites_spec):
    """Monta um SFF v1 em memória: [(group, img, ax, ay, pcx_bytes), ...]."""
    hdr = bytearray(512)
    hdr[0:12] = sff_importer.SFF_SIG
    hdr[12:16] = bytes((0, 1, 0, 1))  # v1.0.1.0 -> ver_major=1
    first_off = 512
    struct.pack_into("<IIIIB", hdr, 16, len(sprites_spec), len(sprites_spec), first_off, 32, 0)

    out = bytearray(hdr)
    for idx, (grp, img, ax, ay, pcx) in enumerate(sprites_spec):
        cur_off = len(out)
        next_off = cur_off + 32 + len(pcx) if idx + 1 < len(sprites_spec) else 0
        sub = struct.pack("<IIhhHHHB", next_off, len(pcx), ax, ay, grp, img, 0, 0)
        sub += b"\x00" * (32 - len(sub))
        out.extend(sub)
        out.extend(pcx)
    return bytes(out)


def _make_sff_v2_png(group, item, ax, ay, png_bytes):
    """Monta um SFF v2 mínimo com 1 sprite PNG embutido (fmt=10)."""
    hdr = bytearray(68)
    hdr[0:12] = sff_importer.SFF_SIG
    hdr[12:16] = bytes((0, 0, 0, 2))  # ver_major=2
    spr_off = 68
    pal_off = spr_off + 28
    ldata_off = pal_off
    struct.pack_into("<IIIIIIII", hdr, 36, spr_off, 1, pal_off, 0, ldata_off, len(png_bytes), ldata_off + len(png_bytes), 0)
    node = struct.pack("<HHHHhhHBBIIHH", group, item, 2, 2, ax, ay, 0, 10, 32, 0, len(png_bytes), 0, 0)
    return bytes(hdr) + node + png_bytes


class SFFImporterTests(unittest.TestCase):
    def test_rejects_invalid_signature(self):
        with self.assertRaises(sff_importer.SFFError):
            sff_importer.parse_sff(b"NOT_AN_SFF_FILE_AT_ALL_1234567890")

    def test_parses_sff_v1_pcx_and_transparency(self):
        pal = bytearray(768)
        pal[3:6] = bytes((255, 0, 0))  # índice 1 = vermelho
        pcx = _make_pcx_8bit(2, 2, [0, 1, 1, 0], pal)
        sff = _make_sff_v1([(0, 0, 1, 2, pcx)])
        res = sff_importer.parse_sff(sff)
        self.assertEqual(res["version"], "1.0")
        self.assertEqual(res["count"], 1)
        sp = res["sprites"][0]
        self.assertEqual((sp["group"], sp["image"], sp["axis_x"], sp["axis_y"]), (0, 0, 1, 2))
        self.assertEqual((sp["width"], sp["height"]), (2, 2))
        self.assertTrue(sp["png_b64"].startswith("data:image/png;base64,"))

    def test_parses_sff_v2_embedded_png(self):
        rgba = bytes([0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255])
        png = sff_importer.encode_rgba_png(2, 2, rgba)
        sff = _make_sff_v2_png(20, 3, 10, 20, png)
        res = sff_importer.parse_sff(sff)
        self.assertEqual(res["version"], "2.0")
        self.assertEqual(res["count"], 1)
        sp = res["sprites"][0]
        self.assertEqual((sp["group"], sp["image"], sp["axis_x"], sp["axis_y"]), (20, 3, 10, 20))
        decoded_png = base64.b64decode(sp["png_b64"].split(",", 1)[1])
        self.assertEqual(decoded_png[:8], b"\x89PNG\r\n\x1a\n")


if __name__ == "__main__":
    unittest.main()

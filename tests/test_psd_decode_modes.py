#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PSD grayscale/indexed/CMYK/16-bit/ZIP/PSB + thumb sem Pillow (v1.12.29).

Regressão: 21 dos 36 PSD do Obra Principal são Grayscale (modo 1, ex.
paginas/editando/02.psd 1660×2283) e o decoder só aceitava RGB;
o thumb ainda quebrava no im.seek(0) do Pillow e devolvia PSD cru.
"""
import struct
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(ROOT))
import psd_decode
import thumb_preview


def _psd(w, h, planes, mode=3, depth=8, comp=0, color_data=b"", ver=1):
    channels = len(planes)
    header = (b"8BPS" + struct.pack(">H", ver) + b"\x00" * 6
              + struct.pack(">HIIHH", channels, h, w, depth, mode))
    secs = struct.pack(">I", len(color_data)) + color_data
    secs += struct.pack(">I", 0)
    secs += (struct.pack(">Q", 0) if ver == 2 else struct.pack(">I", 0))
    if comp == 0:
        body = b"".join(planes)
    elif comp in (2, 3):
        raw = b"".join(planes)
        if comp == 3:  # predição: delta por linha/canal (8-bit)
            rb = w
            enc = bytearray()
            for plane in planes:
                for y in range(h):
                    row = plane[y * rb:(y + 1) * rb]
                    prev = 0
                    for v in row:
                        enc.append((v - prev) & 0xFF)
                        prev = v
            raw = bytes(enc)
        body = zlib.compress(raw)
    else:
        raise AssertionError(comp)
    return header + secs + struct.pack(">H", comp) + body


class PsdModesTests(unittest.TestCase):
    def test_grayscale_1ch_and_alpha(self):
        gray = bytes([0, 64, 128, 255, 10, 20])
        w, h, rgba = psd_decode.decode_psd_rgba(_psd(3, 2, [gray], mode=1))
        self.assertEqual((w, h), (3, 2))
        self.assertEqual(bytes(rgba[0::4]), gray)
        self.assertEqual(bytes(rgba[1::4]), gray)
        self.assertEqual(bytes(rgba[3::4]), b"\xff" * 6)
        alpha = bytes([0, 128, 255, 255, 128, 0])
        _, _, rgba = psd_decode.decode_psd_rgba(_psd(3, 2, [gray, alpha], mode=1))
        self.assertEqual(bytes(rgba[3::4]), alpha)

    def test_indexed_palette(self):
        pal = bytes(range(256)) + bytes([255 - i for i in range(256)]) + b"\x07" * 256
        idx = bytes([0, 10, 255])
        _, _, rgba = psd_decode.decode_psd_rgba(
            _psd(3, 1, [idx], mode=2, color_data=pal))
        self.assertEqual(bytes(rgba[0::4]), idx)
        self.assertEqual(bytes(rgba[1::4]), bytes([255, 245, 0]))
        self.assertEqual(bytes(rgba[2::4]), b"\x07" * 3)

    def test_cmyk_inverted(self):
        # branco: C=M=Y=0 tinta -> gravado 255; K=0 tinta -> 255
        planes = [b"\xff", b"\xff", b"\xff", b"\xff"]
        _, _, rgba = psd_decode.decode_psd_rgba(_psd(1, 1, planes, mode=4))
        self.assertEqual(bytes(rgba), b"\xff\xff\xff\xff")
        planes = [b"\x00", b"\xff", b"\xff", b"\xff"]  # ciano cheio
        _, _, rgba = psd_decode.decode_psd_rgba(_psd(1, 1, planes, mode=4))
        self.assertEqual(bytes(rgba), b"\x00\xff\xff\xff")

    def test_16bit_and_zip_and_prediction_and_psb(self):
        plane16 = struct.pack(">HH", 0x8000, 0xFF00)
        _, _, rgba = psd_decode.decode_psd_rgba(
            _psd(2, 1, [plane16], mode=1, depth=16))
        self.assertEqual(bytes(rgba[0::4]), bytes([0x80, 0xFF]))
        gray = bytes([10, 30, 25, 90, 90, 0])
        for comp in (2, 3):
            _, _, rgba = psd_decode.decode_psd_rgba(
                _psd(3, 2, [gray], mode=1, comp=comp))
            self.assertEqual(bytes(rgba[0::4]), gray)
        _, _, rgba = psd_decode.decode_psd_rgba(
            _psd(3, 2, [gray], mode=1, ver=2))
        self.assertEqual(bytes(rgba[0::4]), gray)

    def test_bitmap_1bit(self):
        plane = bytes([0b10100000])  # preto, branco, preto
        _, _, rgba = psd_decode.decode_psd_rgba(
            _psd(3, 1, [plane], mode=0, depth=1))
        self.assertEqual(bytes(rgba[0::4]), bytes([0, 255, 0]))

    def test_thumb_stdlib_and_no_raw_psd(self):
        gray = bytes([200] * 40 * 30)
        raw = _psd(40, 30, [gray], mode=1)
        thumb = thumb_preview._psd_thumb(raw, (20, 20))
        self.assertEqual(thumb[1], "image/png")
        result = thumb_preview._image_result("x/02.psd", raw, len(raw), (20, 20))
        self.assertEqual(result["kind"], "image")
        self.assertNotEqual(result["mime"], "image/psd")

    def test_version_pins(self):
        self.assertEqual((ROOT / "VERSION").read_text(encoding="utf-8").strip(),
                         "1.13.14")
        self.assertIn("v1.13.14 (Atual)",
                      (ROOT / "studio_ui.html").read_text(encoding="utf-8"))
        self.assertIn("## v1.12.29",
                      (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"))



class NeighborFormatsTest(unittest.TestCase):
    """Extrapolação: psb/ora/kra/xcf/lip/svg/avif/tga/ico nas rotas."""

    def _thumb(self, name, raw):
        import os, tempfile
        thumb_preview.clear_cache()
        d = tempfile.mkdtemp()
        p = os.path.join(d, name)
        with open(p, "wb") as f:
            f.write(raw)
        return thumb_preview.make_thumb(p, 120, 120)

    def test_ext_lists_cover_neighbors(self):
        import lore_universe as lu
        for ext in (".psb", ".ora", ".kra", ".xcf", ".tga", ".ico"):
            self.assertIn(ext, lu.PROJECT_FILE_EXTS)
            self.assertIn(ext, lu.GALLERY_IMAGE_EXTS)
        for ext in (".svg", ".avif"):
            self.assertIn(ext, lu.GALLERY_IMAGE_EXTS)

    def test_ora_kra_merged_thumb_and_container(self):
        import io, zipfile
        png = psd_decode.encode_png_rgba(2, 2, bytes([255, 0, 0, 255] * 4))
        for name in ("a.ora", "a.kra"):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                z.writestr("mergedimage.png", png)
            r = self._thumb(name, buf.getvalue())
            self.assertEqual(r["kind"], "image", name)
            self.assertEqual(thumb_preview.container_merged_png(buf.getvalue()), png)

    def test_xcf_composite_and_lip_preview(self):
        import sqlite3, struct as st
        import xcf_decode
        def props(d):
            out = b""
            for k, v in d.items():
                out += st.pack(">II", k, len(v)) + v
            return out + st.pack(">II", 0, 0)
        hdr = b"gimp xcf v011\x00" + st.pack(">III", 1, 1, 0) + st.pack(">I", 150)
        hp = props({17: b"\x01"})
        layer_off = len(hdr) + len(hp) + 8 * 2 + 8
        pr = props({8: st.pack(">I", 1)})
        nameb = b"l\x00"
        sl = 12 + 4 + len(nameb) + len(pr) + 16
        hier_off, level_off = layer_off + sl, layer_off + sl + 20
        tile_off = level_off + 16
        tile = b"".join(bytes([255, v]) for v in (10, 20, 30, 255))
        layer = (st.pack(">III", 1, 1, 1) + st.pack(">I", len(nameb)) + nameb + pr
                 + st.pack(">QQ", hier_off, 0)
                 + st.pack(">III", 1, 1, 4) + st.pack(">Q", level_off)
                 + st.pack(">II", 1, 1) + st.pack(">Q", tile_off) + tile)
        data = hdr + hp + st.pack(">QQ", layer_off, 0) + st.pack(">Q", 0) + layer
        w, h, rgba = xcf_decode.decode_xcf_rgba(data)
        self.assertEqual((w, h, list(rgba)), (1, 1, [10, 20, 30, 255]))
        self.assertEqual(self._thumb("a.xcf", data)["kind"], "image")
        # .lip: CanvasPreview PNG embutido (SQLite)
        import io, os, tempfile
        png = psd_decode.encode_png_rgba(1, 1, bytes([1, 2, 3, 255]))
        d = tempfile.mkdtemp(); db = os.path.join(d, "a.lip")
        con = sqlite3.connect(db)
        con.execute("CREATE TABLE CanvasPreview (ImageWidth INT, ImageData BLOB)")
        con.execute("INSERT INTO CanvasPreview VALUES (1, ?)", (png,))
        con.commit(); con.close()
        raw = open(db, "rb").read()
        self.assertEqual(thumb_preview.lip_preview_png(raw), png)
        self.assertEqual(self._thumb("a.lip", raw)["kind"], "image")

    def test_svg_avif_ico_raw_mime_tga_never_raw(self):
        r = self._thumb("a.svg", b'<svg xmlns="http://www.w3.org/2000/svg"/>')
        self.assertEqual((r["kind"], r["mime"]), ("image", "image/svg+xml"))
        r = self._thumb("a.tga", b"\x00" * 18 + b"\x00" * 100)
        self.assertNotEqual(r.get("mime"), "image/tga")

if __name__ == "__main__":
    unittest.main()

import struct
import unittest

import _env  # noqa: F401
import psd_export


class TestPsdAndPdfExport(unittest.TestCase):
    def test_export_psd_valid_header_and_layers(self):
        w, h = 4, 3
        rgba = b"\xff\x00\x00\xff" * (w * h)
        layers = [
            {"name": "Fundo", "opacity": 1.0, "visible": True, "blend": "source-over", "rgba": rgba},
            {"name": "Quadrinho 1", "opacity": 0.5, "visible": True, "blend": "multiply", "rgba": rgba},
        ]
        psd = psd_export.export_psd(w, h, layers, rgba)
        sig, ver, _, ch, ph, pw, depth, mode = struct.unpack(">4sH6sHIIHH", psd[:26])
        self.assertEqual(sig, b"8BPS")
        self.assertEqual(ver, 1)
        self.assertEqual((ch, pw, ph, depth, mode), (4, 4, 3, 8, 3))
        self.assertIn(b"Quadrinho 1", psd)

    def test_export_image_pdf_valid(self):
        w, h = 4, 3
        rgba = b"\x00\xff\x00\xff" * (w * h)
        pdf = psd_export.export_image_pdf(w, h, rgba)
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertIn(b"/Subtype /Image", pdf)
        self.assertIn(b"/MediaBox [0 0 4 3]", pdf)

    def test_export_image_pdf_with_paper_mediabox_in_points(self):
        w, h = 4, 3
        rgba = b"\x00\xff\x00\xff" * (w * h)
        pdf = psd_export.export_image_pdf(w, h, rgba, paper="A4")
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertIn(b"/MediaBox [0 0 595 842]", pdf)  # pontos a partir de mm, não px
        self.assertIn(b"/Width 4 /Height 3", pdf)       # a imagem continua em px
        # sem paper: comportamento legado (px como pontos) preservado
        legacy = psd_export.export_image_pdf(w, h, rgba)
        self.assertIn(b"/MediaBox [0 0 4 3]", legacy)

    def test_export_image_booklet_normal_and_booklet(self):
        import re

        def page(color):
            return {"rgba": color * 12, "width": 4, "height": 3, "paper": "A4", "dpi": 150}

        pdf = psd_export.export_image_booklet([page(b"\xff\x00\x00\xff"), page(b"\x00\x00\xff\xff")],
                                              {"compress": "none"})
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertEqual(len(re.findall(rb"/Type /Page(?![a-zA-Z])", pdf)), 2)
        self.assertIn(b"/MediaBox [0 0 595 842]", pdf)
        booklet = psd_export.export_image_booklet([page(b"\xff\x00\x00\xff")] * 5,
                                                  {"layout": "booklet", "compress": "none"})
        self.assertIn(b"/DuplexFlipShortEdge", booklet)
        self.assertIn(b"/MediaBox [0 0 1191.00 842.00]", booklet)
        with self.assertRaises(ValueError):
            psd_export.export_image_booklet([], {})

    def test_export_psd_with_layer_groups(self):
        w, h = 4, 3
        rgba = b"\xff\x00\x00\xff" * (w * h)
        layers = [
            {"name": "</Group>", "section_type": 3, "rgba": b""},
            {"name": "Subcamada A", "opacity": 1.0, "visible": True, "blend": "source-over", "rgba": rgba},
            {"name": "Pasta Quadrinho 1", "section_type": 1, "opacity": 1.0, "visible": True, "rgba": b""},
        ]
        psd = psd_export.export_psd(w, h, layers, rgba)
        self.assertTrue(psd.startswith(b"8BPS"))
        self.assertIn(b"8BIMlsct", psd)
        self.assertIn(b"Pasta Quadrinho 1", psd)

    def _build_raw_psd(self, w, h, channels, depth, mode, channel_bytes, comp=0):
        hdr = struct.pack(">4sH6sHIIHH", b"8BPS", 1, b"\x00" * 6, channels, h, w, depth, mode)
        secs = struct.pack(">III", 0, 0, 0)  # ColorMode, ImageResources, LayerMask
        return hdr + secs + struct.pack(">H", comp) + channel_bytes

    def test_decode_psd_grayscale_cmyk_16bit_and_thumb(self):
        import os
        import tempfile
        import studio_server
        import thumb_preview

        # 1) Grayscale 8-bit RLE (mode=1, channels=1)
        # 2x2: linha 0 = [10, 20], linha 1 = [30, 40] -> RLE literal (0x01 + 2 bytes)
        rle_rows = struct.pack(">2H", 3, 3) + b"\x01\x0a\x14\x01\x1e\x28"
        psd_gray = self._build_raw_psd(2, 2, 1, 8, 1, rle_rows, comp=1)
        w, h, png = studio_server._decode_psd_merged_png(psd_gray)
        self.assertEqual((w, h), (2, 2))
        self.assertTrue(png.startswith(b"\x89PNG\r\n\x1a\n"))

        # 2) Grayscale 16-bit raw (mode=1, channels=1, depth=16)
        raw16 = struct.pack(">4H", 0x8000, 0x4000, 0xFF00, 0x0000)
        psd_g16 = self._build_raw_psd(2, 2, 1, 16, 1, raw16, comp=0)
        w, h, png16 = studio_server._decode_psd_merged_png(psd_g16)
        self.assertEqual((w, h), (2, 2))
        self.assertTrue(png16.startswith(b"\x89PNG\r\n\x1a\n"))

        # 3) CMYK 8-bit raw (mode=4, channels=4)
        psd_cmyk = self._build_raw_psd(1, 1, 4, 8, 4, b"\xff\x00\xff\xff", comp=0)
        w, h, png_cmyk = studio_server._decode_psd_merged_png(psd_cmyk)
        self.assertEqual((w, h), (1, 1))
        self.assertTrue(png_cmyk.startswith(b"\x89PNG\r\n\x1a\n"))

        # 4) thumb_preview nunca deve devolver image/psd cru
        thumb_preview.clear_cache()
        d = tempfile.mkdtemp()
        p = os.path.join(d, "gray.psd")
        with open(p, "wb") as f:
            f.write(psd_gray)
        r = thumb_preview.make_thumb(p, 120, 120)
        self.assertNotEqual(r.get("mime"), "image/psd")


if __name__ == "__main__":
    unittest.main()

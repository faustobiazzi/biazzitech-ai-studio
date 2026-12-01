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


if __name__ == "__main__":
    unittest.main()

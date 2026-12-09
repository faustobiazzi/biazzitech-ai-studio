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


if __name__ == "__main__":
    unittest.main()

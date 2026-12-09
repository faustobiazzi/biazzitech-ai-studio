import re
import unittest
import zlib

from _env import ROOT  # noqa: F401
import doc_editor
import psd_export


def _rgba_page(color, w=4, h=3, **kw):
    pg = {"rgba": color * (w * h), "width": w, "height": h}
    pg.update(kw)
    return pg


def _page_count(pdf):
    # páginas de verdade (/Type /Page seguido de espaço), sem contar /Type /Pages
    return len(re.findall(rb"/Type /Page(?![a-zA-Z])", pdf))


def _media_boxes(pdf):
    return re.findall(rb"/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]", pdf)


def _image_rgbs_in_order(pdf):
    """RGB dos XObjects /Image na ordem em que aparecem no arquivo (1º pixel de cada)."""
    rgbs = []
    for m in re.finditer(rb"/Subtype /Image.*?stream\r?\n(.*?)endstream", pdf, re.S):
        try:
            raw = zlib.decompress(m.group(1).strip(b"\r\n"))
            rgbs.append(tuple(raw[:3]))
        except zlib.error:
            pass
    return rgbs


class ImagePdfBookletTests(unittest.TestCase):
    def test_booklet_order(self):
        self.assertEqual(doc_editor.booklet_order(1), (4, [(4, 1), (2, 3)]))
        self.assertEqual(doc_editor.booklet_order(2), (4, [(4, 1), (2, 3)]))
        self.assertEqual(doc_editor.booklet_order(5), (8, [(8, 1), (2, 7), (6, 3), (4, 5)]))
        self.assertEqual(doc_editor.booklet_order(8), (8, [(8, 1), (2, 7), (6, 3), (4, 5)]))

    def test_mediabox_in_points_from_mm(self):
        # A4 em pontos é 595x842 — nunca 2480x3508 (que são px a 300 dpi)
        rgba = b"\xff\x00\x00\xff" * 12
        pdf = psd_export.export_image_pdf(2480, 3508, rgba, paper="A4")
        self.assertIn(b"/MediaBox [0 0 595 842]", pdf)
        self.assertNotIn(b"2480", pdf.split(b"/MediaBox")[1].split(b"]")[0])
        pdf2 = psd_export.export_image_booklet(
            [_rgba_page(b"\xff\x00\x00\xff", paper="A4", dpi=150)], {"compress": "none"})
        self.assertIn(b"/MediaBox [0 0 595 842]", pdf2)

    def test_booklet_pdf_sheets_and_duplex(self):
        pages = [_rgba_page(b"\x00\xff\x00\xff", paper="A4", dpi=150) for _ in range(5)]
        pdf = psd_export.export_image_booklet(
            pages, {"layout": "booklet", "gutter_mm": 4, "fold_marks": True, "compress": "none"})
        # 5 páginas -> 8 lógicas -> 4 folhas (lados) A3 deitada
        self.assertEqual(_page_count(pdf), 4)
        self.assertIn(b"/MediaBox [0 0 1191.00 842.00]", pdf)  # A3 deitada (PDF_SHEETS)
        self.assertIn(b"/Duplex /DuplexFlipShortEdge", pdf)
        self.assertIn(b"/PrintScaling /None", pdf)
        self.assertIn(b"[3 3] 0 d", pdf)  # marcas de dobra
        # gutter muda o posicionamento (sem gutter o conteúdo é diferente)
        pdf_nogutter = psd_export.export_image_booklet(
            pages, {"layout": "booklet", "gutter_mm": 0, "fold_marks": True, "compress": "none"})
        self.assertNotEqual(pdf, pdf_nogutter)

    def test_nup2_two_per_sheet_in_sequence(self):
        pages = [_rgba_page(bytes([i * 40, 0, 0, 255]), paper="A5", dpi=150) for i in range(3)]
        pdf = psd_export.export_image_booklet(pages, {"layout": "nup2", "compress": "none"})
        self.assertEqual(_page_count(pdf), 2)  # 3 lógicas -> 2 folhas
        self.assertIn(b"/MediaBox [0 0 842.00 595.00]", pdf)  # A4 deitada p/ A5
        self.assertNotIn(b"/Duplex", pdf)

    def test_covers_first_last_with_blanks_before_back(self):
        red = _rgba_page(b"\xff\x00\x00\xff", paper="A4", dpi=150)
        blue = _rgba_page(b"\x00\x00\xff\xff", paper="A4", dpi=150)
        green = _rgba_page(b"\x00\xff\x00\xff", paper="A4", dpi=150)
        miolo = [dict(green) for _ in range(5)]
        ordered = psd_export._order_image_pages(
            miolo, {"layout": "booklet", "covers": {"front": red, "back": blue}})
        # capa + verso em branco, miolo, verso em branco, brancos p/ múltiplo de 4, contracapa
        self.assertEqual(len(ordered), 12)
        self.assertFalse(ordered[0].get("blank"))   # capa primeiro
        self.assertTrue(ordered[1].get("blank"))    # verso da capa em branco
        self.assertTrue(ordered[-2].get("blank"))   # branco antes da contracapa
        self.assertFalse(ordered[-1].get("blank"))  # contracapa por último
        self.assertEqual(len([p for p in ordered if p.get("blank")]), 5)

        pdf = psd_export.export_image_booklet(
            miolo, {"layout": "normal", "covers": {"front": red, "back": blue}, "compress": "none"})
        # layout normal: capa + branco + 5 miolo + branco + contracapa = 9 páginas
        self.assertEqual(_page_count(pdf), 9)
        rgbs = _image_rgbs_in_order(pdf)
        # ordem das imagens no PDF: capa (vermelho) primeiro, contracapa (azul) por último
        self.assertEqual(rgbs[0], (255, 0, 0))
        self.assertEqual(rgbs[-1], (0, 0, 255))
        self.assertEqual(len(rgbs), 7)  # capa + 5 miolo + contracapa (brancos não têm imagem)

        # em brochura, as mesmas 12 lógicas viram 6 folhas (12/4 = 3 cadernos de 4)
        pdf_booklet = psd_export.export_image_booklet(
            miolo, {"layout": "booklet", "covers": {"front": red, "back": blue}, "compress": "none"})
        self.assertEqual(_page_count(pdf_booklet), 6)

    def test_include_marks_off_by_default(self):
        pages = [_rgba_page(b"\x00\xff\x00\xff", paper="A4", dpi=150, bleed_mm=3)]
        pdf = psd_export.export_image_booklet(pages, {"compress": "none"})
        self.assertNotIn(b"0.5 w 0 G", pdf)  # nenhum comando de marcação no conteúdo
        pdf_marks = psd_export.export_image_booklet(
            pages, {"include_marks": True, "compress": "none"})
        self.assertIn(b"0.5 w 0 G", pdf_marks)  # só com a opção de prova

    def test_pdf_sheets_table_unchanged(self):
        self.assertEqual(doc_editor.PDF_SHEETS,
                         {"A4": (842, 595), "A3": (1191, 842), "Letter": (792, 612),
                          "A5": (595, 420), "Tabloid": (1224, 792)})


if __name__ == "__main__":
    unittest.main()

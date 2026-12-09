import unittest

from _env import ROOT  # noqa: F401
import doc_editor


class PaperPresetTests(unittest.TestCase):
    def test_paper_presets_mm(self):
        self.assertEqual(doc_editor.PAPER_PRESETS, {
            "A3": (297, 420), "A4": (210, 297), "A5": (148, 210), "Oficio": (216, 330)})

    def test_mm_to_px_table(self):
        # mm é o mestre: px = round(mm/25.4*dpi)
        cases = {
            ("A4", 72): (595, 842), ("A4", 150): (1240, 1754), ("A4", 300): (2480, 3508),
            ("A3", 72): (842, 1191), ("A3", 150): (1754, 2480), ("A3", 300): (3508, 4961),
            ("A5", 72): (420, 595), ("A5", 150): (874, 1240), ("A5", 300): (1748, 2480),
            ("Oficio", 72): (612, 935), ("Oficio", 150): (1276, 1949), ("Oficio", 300): (2551, 3898),
        }
        for (paper, dpi), expected in cases.items():
            with self.subTest(paper=paper, dpi=dpi):
                self.assertEqual(doc_editor.paper_px(paper, dpi), expected)

    def test_paper_points_a4(self):
        self.assertEqual(doc_editor.paper_points("A4"), (595, 842))
        self.assertEqual(doc_editor.paper_points("A3"), (842, 1191))

    def test_defaults(self):
        self.assertEqual(doc_editor.WORK_DPI_DEFAULT, 150)
        self.assertEqual(doc_editor.DPI_OPTIONS, (72, 150, 300))
        self.assertEqual(doc_editor.BLEED_MM_DEFAULT, 3)
        self.assertEqual(doc_editor.BLEED_MM_OPTIONS, (3, 5))

    def test_bleed_adds_twice_on_each_dimension(self):
        # sangria soma 2*b em cada dimensão (b de cada lado), com b em px arredondado
        import btpic

        for bleed in (3, 5):
            for paper in ("A3", "A4", "A5", "Oficio"):
                for dpi in (72, 150, 300):
                    with self.subTest(paper=paper, dpi=dpi, bleed=bleed):
                        b = doc_editor.mm_to_px(bleed, dpi)
                        g = btpic.bleed_geometry(paper, dpi, bleed)
                        self.assertEqual(g["bleed_px"], b)
                        self.assertEqual(g["bleed"]["w"], g["trim"]["w"] + 2 * b)
                        self.assertEqual(g["bleed"]["h"], g["trim"]["h"] + 2 * b)
                        self.assertEqual((g["trim"]["w"], g["trim"]["h"]),
                                         doc_editor.paper_px(paper, dpi))

    def test_a3_300dpi_exceeds_canvas_ceiling(self):
        # Documenta o limite: A3 a 300 dpi (3508x4961) passa do teto de canvas 4096 px
        # no maior lado. O teste só documenta — não exige mudança de comportamento.
        w, h = doc_editor.paper_px("A3", 300)
        self.assertGreater(max(w, h), doc_editor.CANVAS_MAX_PX)
        # ...enquanto A4 a 300 dpi e A3 a 150 dpi cabem no teto.
        self.assertLessEqual(max(doc_editor.paper_px("A4", 300)), doc_editor.CANVAS_MAX_PX)
        self.assertLessEqual(max(doc_editor.paper_px("A3", 150)), doc_editor.CANVAS_MAX_PX)


if __name__ == "__main__":
    unittest.main()

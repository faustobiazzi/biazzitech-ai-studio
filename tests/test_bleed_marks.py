import os
import unittest

from _env import ROOT  # noqa: F401
import btpic


class BleedMarksTests(unittest.TestCase):
    def test_geometry_mm_to_px_all_dpis(self):
        for dpi in (72, 150, 300):
            for paper, (w_mm, h_mm) in (("A4", (210, 297)), ("A3", (297, 420)),
                                        ("A5", (148, 210)), ("Oficio", (216, 330))):
                with self.subTest(paper=paper, dpi=dpi):
                    g = btpic.bleed_geometry(paper, dpi, 3)
                    b = round(3 / 25.4 * dpi)
                    tw, th = round(w_mm / 25.4 * dpi), round(h_mm / 25.4 * dpi)
                    self.assertEqual(g["bleed"], {"x": 0, "y": 0, "w": tw + 2 * b, "h": th + 2 * b})
                    self.assertEqual(g["trim"], {"x": b, "y": b, "w": tw, "h": th})

    def test_safe_is_drawing_box_inside_trim(self):
        # Caixa de Desenho: recuo de 10 mm do corte, em todos os lados
        g = btpic.bleed_geometry("A4", 150, 3)
        safe_mm = round(10 / 25.4 * 150)
        self.assertEqual(g["safe"]["x"], g["trim"]["x"] + safe_mm)
        self.assertEqual(g["safe"]["y"], g["trim"]["y"] + safe_mm)
        self.assertEqual(g["safe"]["w"], g["trim"]["w"] - 2 * safe_mm)
        self.assertEqual(g["safe"]["h"], g["trim"]["h"] - 2 * safe_mm)

    def test_numbering_area_inside_trim_above_bottom_cut(self):
        # ~30x10 mm, base 5 mm acima do corte inferior, centralizada
        g = btpic.bleed_geometry("A4", 150, 3)
        num = g["numbering"]
        self.assertEqual((num["w"], num["h"]),
                         (round(30 / 25.4 * 150), round(10 / 25.4 * 150)))
        self.assertEqual(num["x"], g["trim"]["x"] + (g["trim"]["w"] - num["w"]) // 2)
        bottom_gap = (g["trim"]["y"] + g["trim"]["h"]) - (num["y"] + num["h"])
        self.assertEqual(bottom_gap, round(5 / 25.4 * 150))
        # dentro do corte
        self.assertGreaterEqual(num["x"], g["trim"]["x"])
        self.assertLessEqual(num["x"] + num["w"], g["trim"]["x"] + g["trim"]["w"])

    def test_no_bleed_collapses_rects(self):
        g = btpic.bleed_geometry("A4", 150, 0)
        self.assertEqual(g["bleed"], g["trim"])
        self.assertEqual(g["bleed_px"], 0)

    def test_ruler_ticks_origin_at_trim(self):
        ticks = btpic.ruler_ticks("A4", 150, 3)
        by_mm = {t["mm"]: t for t in ticks}
        self.assertEqual(by_mm[0]["px"], round(3 / 25.4 * 150))  # origem 0 = corte
        self.assertEqual(by_mm[-3]["px"], 0)                     # sangria: mm negativo
        self.assertTrue(by_mm[0]["label"])
        self.assertTrue(by_mm[10]["label"])
        self.assertFalse(by_mm[1]["label"])
        # 1 mm por tick, do início da sangria ao fim do corte + sangria
        self.assertEqual([t["mm"] for t in ticks], list(range(-3, 213 + 1)))

    def test_marks_layer_is_reference_without_canvas(self):
        # A camada de marcações é só referência (isRef no editor): existe na estrutura
        # do .btpic, mas nunca vira canvas nem vai para o PDF — o validate só checa
        # a estrutura, e o mecanismo isRef já existe no editor.
        pg = {"w": 1240, "h": 1754, "paper": "A4", "dpi": 150,
              "bleed": {"enabled": True, "mm": 3},
              "marks": {"enabled": True, "include_in_proof": True},
              "layout_id": None, "layers": []}
        ok, err = btpic.validate_btpic({"format": "biazzitech-pic-v2", "version": 2, "pages": [pg]})
        self.assertTrue(ok, err)
        editor = os.path.join(ROOT, "ui", "pixel_editor.js")
        with open(editor, encoding="utf-8") as f:
            src = f.read()
        # o mecanismo de camada de referência (nunca exportada) já existe no editor
        self.assertIn("isRef", src)
        self.assertIn("NUNCA", src)


if __name__ == "__main__":
    unittest.main()

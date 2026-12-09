"""Ajustar modelo de quadrinhos à Caixa de Desenho (1.11.0).

Os helpers abaixo espelham exatamente a matemática de
``importLayoutAsLayers`` em ``ui/pixel_editor.js`` (e de ``marksGeom()``):
a Caixa de Desenho é o corte menos o recuo de 10 mm, em px de tela.
Com "Ajustar modelo à Caixa de Desenho" marcado, o corte do modelo é
dimensionado com escala uniforme para dentro da Caixa, centralizado nela;
quadros com sangria continuam vazando até a borda da sangria (borda da
tela). Sem a opção, o comportamento é o de antes: o modelo é mapeado
para a página cheia, com escala uniforme e centralizado na tela.
"""
import json
import math
import os
import re
import unittest

from _env import ROOT  # noqa: F401
import comic_layouts

SAFE_INSET_MM = 10


def _mm_to_px(mm, dpi):
    return mm / 25.4 * dpi


def _marks_geom(state_w, state_h, dpi, bleed_mm):
    """Espelho de marksGeom() em ui/pixel_editor.js."""
    bleed_px = _mm_to_px(bleed_mm, dpi)
    cut = {"x": bleed_px, "y": bleed_px,
           "w": max(0, state_w - 2 * bleed_px), "h": max(0, state_h - 2 * bleed_px)}
    safe_px = _mm_to_px(SAFE_INSET_MM, dpi)
    safe = {"x": cut["x"] + safe_px, "y": cut["y"] + safe_px,
            "w": max(0, cut["w"] - 2 * safe_px), "h": max(0, cut["h"] - 2 * safe_px)}
    return {"bleed_px": bleed_px, "cut": cut, "safe": safe}


def _map_normal(page, state_w, state_h):
    """Mapeamento atual (opção desmarcada): página cheia -> tela, escala uniforme."""
    s = min(state_w / page["width"], state_h / page["height"])
    ox = (state_w - page["width"] * s) / 2
    oy = (state_h - page["height"] * s) / 2
    return s, lambda x, y: (round(ox + x * s), round(oy + y * s))


def _map_fit_safe(page, state_w, state_h, dpi, bleed_mm):
    """Mapeamento com 'Ajustar modelo à Caixa de Desenho': corte -> Caixa.

    Devolve (s, map_pt, map_bleed_pt), espelhando importLayoutAsLayers.
    """
    g = _marks_geom(state_w, state_h, dpi, bleed_mm)
    safe = g["safe"]
    trim_w = page.get("trim_width_px") or page["width"]
    trim_h = page.get("trim_height_px") or page["height"]
    bleed_px_page = max(0, (page["width"] - trim_w) / 2)
    s = min(safe["w"] / trim_w, safe["h"] / trim_h)
    ox = safe["x"] + (safe["w"] - trim_w * s) / 2
    oy = safe["y"] + (safe["h"] - trim_h * s) / 2

    def map_pt(x, y):
        return (round(ox + (x - bleed_px_page) * s),
                round(oy + (y - bleed_px_page) * s))

    def map_bleed_pt(x, y):
        if bleed_px_page <= 0:
            return map_pt(x, y)
        mx = 0 if x <= 0 else (state_w if x >= page["width"]
                               else round(ox + (x - bleed_px_page) * s))
        my = 0 if y <= 0 else (state_h if y >= page["height"]
                               else round(oy + (y - bleed_px_page) * s))
        return (mx, my)

    return s, map_pt, map_bleed_pt


def _bbox(poly):
    xs = [x for x, _ in poly]
    ys = [y for _, y in poly]
    return min(xs), min(ys), max(xs), max(ys)


class ComicFitSafeTests(unittest.TestCase):
    def tearDown(self):
        p = comic_layouts._custom_file()
        if os.path.isfile(p):
            os.remove(p)

    def test_fit_safe_grade_2x2_inside_safe_box(self):
        # Caso do print do Fausto: A4 Retrato, 150 dpi, sangria 3 mm.
        res = comic_layouts.layouts(paper="A4", dpi=150, bleed_mm=3)
        pg = res["page"]
        state_w, state_h = pg["width"], pg["height"]
        g = _marks_geom(state_w, state_h, 150, 3)
        safe = g["safe"]
        self.assertGreater(safe["w"], 0)
        self.assertGreater(safe["h"], 0)
        lay = [l for l in res["layouts"] if l["id"] == "grade_4"][0]
        self.assertEqual(len(lay["panels"]), 4)
        s, map_pt, _ = _map_fit_safe(pg, state_w, state_h, 150, 3)
        for p in lay["panels"]:
            self.assertFalse(p["bleed_panel"])
            mapped = [map_pt(x, y) for x, y in p["poly"]]
            x0, y0, x1, y1 = _bbox(mapped)
            # grade inteira dentro da Caixa, sem vazar para a sangria
            self.assertGreaterEqual(x0, safe["x"], p["n"])
            self.assertGreaterEqual(y0, safe["y"], p["n"])
            self.assertLessEqual(x1, safe["x"] + safe["w"], p["n"])
            self.assertLessEqual(y1, safe["y"] + safe["h"], p["n"])
            # escala uniforme: proporção do quadro preservada (a menos de 1 px)
            ow = max(x for x, _ in p["poly"]) - min(x for x, _ in p["poly"])
            oh = max(y for _, y in p["poly"]) - min(y for _, y in p["poly"])
            self.assertAlmostEqual((x1 - x0) / max(1, y1 - y0), ow / oh, delta=0.02)
        # a grade ocupa a Caixa, não só um cantinho dela
        all_mapped = [map_pt(x, y) for p in lay["panels"] for x, y in p["poly"]]
        x0, y0, x1, y1 = _bbox(all_mapped)
        self.assertGreater((x1 - x0) / safe["w"], 0.9)
        self.assertGreater((y1 - y0) / safe["h"], 0.9)

    def test_fit_safe_off_unchanged_grade_spans_trim(self):
        # Com a opção desmarcada, o comportamento é o de antes: a grade
        # ocupa o corte inteiro (até a margem), não só a Caixa.
        res = comic_layouts.layouts(paper="A4", dpi=150, bleed_mm=3)
        pg = res["page"]
        state_w, state_h = pg["width"], pg["height"]
        g = _marks_geom(state_w, state_h, 150, 3)
        lay = [l for l in res["layouts"] if l["id"] == "grade_4"][0]
        _, map_pt = _map_normal(pg, state_w, state_h)
        all_mapped = [map_pt(x, y) for p in lay["panels"] for x, y in p["poly"]]
        x0, y0, x1, y1 = _bbox(all_mapped)
        # primeiro quadro começa na margem (fora da Caixa, que recua 10 mm)
        self.assertLess(x0, g["safe"]["x"])
        self.assertLess(y0, g["safe"]["y"])
        self.assertGreater(x1, g["safe"]["x"] + g["safe"]["w"])
        self.assertGreater(y1, g["safe"]["y"] + g["safe"]["h"])

    def test_fit_safe_bleed_panel_still_reaches_bleed_edge(self):
        # Quadro com sangria segue a regra já existente: vaza até a borda
        # da sangria (borda da tela), mesmo com "Ajustar à Caixa" marcado.
        item = {"layouts": [{
            "id": "custom_sangria", "name": "★ Sangria", "description": "x", "count": 1,
            "panels": [{"n": 1, "poly": [[48, 48], [1552, 48], [1552, 2352], [48, 2352]],
                        "aspect": "3:4", "bleed_panel": True}]}]}
        with open(comic_layouts._custom_file(), "w", encoding="utf-8") as f:
            json.dump(item, f)
        res = comic_layouts.layouts(paper="A4", dpi=150, bleed_mm=3)
        pg = res["page"]
        state_w, state_h = pg["width"], pg["height"]
        custom = [l for l in res["layouts"] if l["id"] == "custom_sangria"][0]
        p = custom["panels"][0]
        self.assertTrue(p["bleed_panel"])
        _, _, map_bleed_pt = _map_fit_safe(pg, state_w, state_h, 150, 3)
        mapped = [map_bleed_pt(x, y) for x, y in p["poly"]]
        x0, y0, x1, y1 = _bbox(mapped)
        self.assertEqual((x0, x1), (0, state_w))
        self.assertEqual((y0, y1), (0, state_h))

    def test_fit_safe_all_papers_inside_safe_box(self):
        for paper in ("A4", "A3", "A5", "Oficio"):
            for dpi in (150, 300):
                for bleed in (3, 5):
                    with self.subTest(paper=paper, dpi=dpi, bleed=bleed):
                        res = comic_layouts.layouts(paper=paper, dpi=dpi, bleed_mm=bleed)
                        pg = res["page"]
                        state_w, state_h = pg["width"], pg["height"]
                        g = _marks_geom(state_w, state_h, dpi, bleed)
                        safe = g["safe"]
                        _, map_pt, _ = _map_fit_safe(pg, state_w, state_h, dpi, bleed)
                        for lay in res["layouts"]:
                            for p in lay["panels"]:
                                if p["bleed_panel"]:
                                    continue
                                mapped = [map_pt(x, y) for x, y in p["poly"]]
                                x0, y0, x1, y1 = _bbox(mapped)
                                self.assertGreaterEqual(x0, safe["x"])
                                self.assertGreaterEqual(y0, safe["y"])
                                self.assertLessEqual(x1, safe["x"] + safe["w"])
                                self.assertLessEqual(y1, safe["y"] + safe["h"])

    def test_resize_unchecked_and_fit_safe_unchecked_by_default(self):
        # "Ajustar tamanho da tela..." passa a vir DESMARCADO por padrão.
        with open(os.path.join(ROOT, "studio_ui.html"), encoding="utf-8") as f:
            html = f.read()
        m = re.search(r'<input id="ed-comic-resize"[^>]*>', html)
        self.assertIsNotNone(m, "checkbox ed-comic-resize não encontrado no modal")
        self.assertNotIn("checked", m.group(0),
                         "ed-comic-resize ainda vem marcado por padrão")
        m2 = re.search(r'<input id="ed-comic-fit-safe"[^>]*>', html)
        self.assertIsNotNone(m2, "checkbox ed-comic-fit-safe não encontrado no modal")
        self.assertNotIn("checked", m2.group(0),
                         "ed-comic-fit-safe tem que vir desmarcado por padrão")
        self.assertIn("Ajustar modelo à Caixa de Desenho", html)

    def test_fit_safe_checkbox_wired_and_gated_on_marks(self):
        # O JS só habilita a opção com Marcações (Caixa de Desenho) ligadas:
        # comicSafeBoxAvailable() exige marks.enabled e área segura > 0,
        # e o modal desabilita o checkbox quando a Caixa não está ativa.
        with open(os.path.join(ROOT, "ui", "pixel_editor.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn("comicSafeBoxAvailable", js)
        self.assertIn("m.marks && m.marks.enabled", js)
        self.assertIn("ed-comic-fit-safe", js)
        self.assertIn("fs.disabled = !comicSafeBoxAvailable()", js)
        self.assertIn("Ajustar modelo à Caixa de Desenho", js)
        # importLayoutAsLayers usa o mapa da Caixa quando a opção está marcada
        self.assertIn("fitSafe", js)
        self.assertIn("trim_width_px", js)


if __name__ == "__main__":
    unittest.main()

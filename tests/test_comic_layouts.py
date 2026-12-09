import json
import os
import struct
import unittest
import zlib

from _env import DATA  # noqa: F401
import comic_layouts


def _make_bw_png(w, h, blocks):
    """PNG RGB 8 bits: fundo branco, blocos pretos preenchidos (quadros)."""
    raw = b"".join(b"\x00" + b"".join(
        b"\x00\x00\x00" if any(x0 <= x < x1 and y0 <= y < y1 for x0, y0, x1, y1 in blocks) else b"\xff\xff\xff"
        for x in range(w)) for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


class ComicLayoutTests(unittest.TestCase):
    def tearDown(self):
        p = comic_layouts._custom_file()
        if os.path.isfile(p):
            os.remove(p)

    def test_all_defs_inside_trim_box_for_all_papers(self):
        for paper in ("A4", "A3", "A5", "Oficio"):
            for dpi in (150, 300):
                for bleed in (0, 3):
                    with self.subTest(paper=paper, dpi=dpi, bleed=bleed):
                        res = comic_layouts.layouts(paper=paper, dpi=dpi, bleed_mm=bleed)
                        pg = res["page"]
                        self.assertEqual(len(res["layouts"]), 20)
                        self.assertEqual((pg["trim_width_px"], pg["trim_height_px"]),
                                         comic_layouts._paper_px(paper, dpi))
                        b = (pg["width_px"] - pg["trim_width_px"]) // 2
                        for lay in res["layouts"]:
                            for p in lay["panels"]:
                                for x, y in p["poly"]:
                                    self.assertGreaterEqual(x, b)
                                    self.assertLessEqual(x, b + pg["trim_width_px"])
                                    self.assertGreaterEqual(y, b)
                                    self.assertLessEqual(y, b + pg["trim_height_px"])

    def test_polygons_target_preserves_fractional_geometry(self):
        # sem distorção: o quadro ocupa as mesmas frações da página no legado e no
        # alvo (a proporção absoluta muda porque A4 1:1,414 não é 1600:2400 1:1,5,
        # mas a grade relativa é a mesma — o poly é o mapeamento das frações)
        for lid, _name, _desc, rows in comic_layouts._DEFS:
            legacy = comic_layouts._polygons(rows)
            target = comic_layouts._polygons(rows, 2480, 3508, 74, 43)
            self.assertEqual(len(legacy), len(target))
            for lp, tp in zip(legacy, target):
                ln = comic_layouts._poly_to_norm(lp, 1600, 2400)
                tn = comic_layouts._poly_to_norm(tp, 2480, 3508)
                for (lfx, lfy), (tfx, tfy) in zip(ln, tn):
                    self.assertAlmostEqual(lfx, tfx, delta=0.002)
                    self.assertAlmostEqual(lfy, tfy, delta=0.002)

    def test_margin_gutter_proportional_and_legacy(self):
        # _polygons com a página-alvo legada bate com o legado
        rows = comic_layouts._DEFS[0][3]
        self.assertEqual(comic_layouts._polygons(rows),
                         comic_layouts._polygons(rows, 1600, 2400, 48, 28))
        # A4 300 dpi: margem ~74 px, sarjeta ~43 px
        res = comic_layouts.layouts(paper="A4", dpi=300, bleed_mm=0)
        self.assertEqual((res["page"]["margin_px"], res["page"]["gutter_px"]), (74, 43))
        self.assertEqual((res["page"]["width_px"], res["page"]["height_px"]), (2480, 3508))
        # proporcional: margem = round(48/1600 * largura)
        for paper, dpi in (("A3", 150), ("A5", 300), ("Oficio", 72)):
            r = comic_layouts.layouts(paper=paper, dpi=dpi, bleed_mm=0)
            w = r["page"]["trim_width_px"]
            self.assertEqual(r["page"]["margin_px"], round(48 / 1600 * w))
            self.assertEqual(r["page"]["gutter_px"], round(28 / 1600 * w))

    def test_legacy_layouts_response_unchanged(self):
        res = comic_layouts.layouts()
        self.assertEqual(res["page"], {"width": 1600, "height": 2400, "margin": 48})
        self.assertEqual(len(res["layouts"]), 20)
        self.assertEqual(res["layouts"][0]["id"], "grade_4")
        self.assertEqual(len(res["layouts"][0]["panels"]), 4)

    def test_parse_bw_image_fractions_roundtrip(self):
        png = _make_bw_png(160, 240, [(10, 10, 70, 110), (90, 130, 150, 230)])
        panels = comic_layouts.parse_bw_image(png)
        self.assertEqual(len(panels), 2)
        for p in panels:
            self.assertIn("poly_norm", p)
            back = comic_layouts._norm_to_poly(p["poly_norm"], 1600, 2400)
            self.assertEqual(back, p["poly"])

    def test_old_custom_model_opens_and_rescales(self):
        # modelo personalizado antigo: poly em px 1600x2400, sem version/poly_norm
        old = {"layouts": [{
            "id": "custom_antigo", "name": "★ Antigo", "description": "legado", "count": 2,
            "panels": [
                {"n": 1, "poly": [[48, 48], [776, 48], [776, 1176], [48, 1176]], "aspect": "3:4"},
                {"n": 2, "poly": [[824, 48], [1552, 48], [1552, 1176], [824, 1176]], "aspect": "3:4"},
            ]}]}
        with open(comic_layouts._custom_file(), "w", encoding="utf-8") as f:
            json.dump(old, f)
        items = comic_layouts.list_custom()
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["version"], 2)
        # frações: o quadro 1 vai de 48/1600 a 776/1600 em x
        self.assertAlmostEqual(items[0]["panels"][0]["poly_norm"][0][0], 48 / 1600)
        self.assertAlmostEqual(items[0]["panels"][0]["poly_norm"][1][0], 776 / 1600)
        # re-escala para A4 150 dpi sem mudar a grade (mesmas frações)
        res = comic_layouts.layouts(paper="A4", dpi=150, bleed_mm=0)
        custom = [l for l in res["layouts"] if l["id"] == "custom_antigo"]
        self.assertEqual(len(custom), 1)
        self.assertEqual(custom[0]["panels"][0]["poly_norm"], items[0]["panels"][0]["poly_norm"])
        w, h = comic_layouts._paper_px("A4", 150)
        self.assertEqual(custom[0]["panels"][0]["poly"][0],
                         [round(48 / 1600 * w), round(48 / 2400 * h)])
        # o arquivo no disco não foi reescrito pela leitura
        with open(comic_layouts._custom_file(), encoding="utf-8") as f:
            on_disk = json.load(f)["layouts"][0]
        self.assertNotIn("version", on_disk)
        self.assertNotIn("poly_norm", on_disk["panels"][0])

    def test_bleed_panel_extends_to_bleed_edge(self):
        item = {"layouts": [{
            "id": "custom_sangria", "name": "★ Sangria", "description": "x", "count": 1,
            "panels": [{"n": 1, "poly": [[48, 48], [1552, 48], [1552, 2352], [48, 2352]],
                        "aspect": "3:4", "bleed_panel": True}]}]}
        with open(comic_layouts._custom_file(), "w", encoding="utf-8") as f:
            json.dump(item, f)
        res = comic_layouts.layouts(paper="A4", dpi=150, bleed_mm=3)
        pg = res["page"]
        custom = [l for l in res["layouts"] if l["id"] == "custom_sangria"][0]
        xs = [x for x, _ in custom["panels"][0]["poly"]]
        ys = [y for _, y in custom["panels"][0]["poly"]]
        # quadro com sangria vaza até a borda da página cheia (0 / width_px)
        self.assertEqual((min(xs), max(xs)), (0, pg["width_px"]))
        self.assertEqual((min(ys), max(ys)), (0, pg["height_px"]))
        # sem sangria, o mesmo quadro fica dentro do corte
        res2 = comic_layouts.layouts(paper="A4", dpi=150, bleed_mm=0)
        custom2 = [l for l in res2["layouts"] if l["id"] == "custom_sangria"][0]
        xs2 = [x for x, _ in custom2["panels"][0]["poly"]]
        self.assertEqual((min(xs2), max(xs2)),
                         (round(48 / 1600 * 1240), round(1552 / 1600 * 1240)))

    def test_paper_layouts_page_has_width_height_aliases(self):
        # Regressão do preview em branco (1.11.0): a branch com papel devolvia
        # só width_px/height_px, mas o modal (edOpenImportLayoutModal) e o
        # studio.js fazem k = 64 / data.page.width — 64/undefined = NaN em JS,
        # e nenhum quadro era desenhado. O contrato agora devolve os dois nomes.
        for paper in ("A4", "A3", "A5", "Oficio"):
            for dpi in (72, 150, 300):
                for bleed in (0, 3, 5):
                    with self.subTest(paper=paper, dpi=dpi, bleed=bleed):
                        pg = comic_layouts.layouts(paper=paper, dpi=dpi, bleed_mm=bleed)["page"]
                        self.assertEqual(pg["width"], pg["width_px"])
                        self.assertEqual(pg["height"], pg["height_px"])
                        self.assertGreater(pg["width"], 0)
                        self.assertGreater(pg["height"], 0)

    def test_thumbnail_preview_renders_all_builtin_models(self):
        # Simula exatamente a matemática da miniatura 64x96 do modal:
        # k = 64 / data.page.width, poly escalado por k, fill #d6e4f5 + stroke.
        # Antes do fix, k era NaN (page.width ausente) e a área escalada era 0.
        import math
        for paper, dpi, bleed in (("A4", 150, 3), ("A3", 150, 0), ("A5", 300, 0),
                                  ("Oficio", 150, 5), ("A4", 300, 0)):
            with self.subTest(paper=paper, dpi=dpi, bleed=bleed):
                res = comic_layouts.layouts(paper=paper, dpi=dpi, bleed_mm=bleed)
                pg = res["page"]
                self.assertEqual(len(res["layouts"]), 20)
                k = 64 / pg["width"]
                self.assertTrue(math.isfinite(k))
                self.assertGreater(k, 0)
                for lay in res["layouts"]:
                    self.assertGreater(len(lay["panels"]), 0)
                    seen = set()
                    for p in lay["panels"]:
                        self.assertGreaterEqual(len(p["poly"]), 3)
                        xs = [x * k for x, _ in p["poly"]]
                        ys = [y * k for _, y in p["poly"]]
                        w, h = max(xs) - min(xs), max(ys) - min(ys)
                        # quadro visível dentro do canvas 64x96, com borda
                        self.assertGreater(w, 2, lay["id"])
                        self.assertGreater(h, 2, lay["id"])
                        self.assertLessEqual(max(xs), 64)
                        self.assertLessEqual(max(ys), 96)
                        self.assertGreaterEqual(min(xs), 0)
                        self.assertGreaterEqual(min(ys), 0)
                        seen.add((round(min(xs), 1), round(min(ys), 1),
                                  round(w, 1), round(h, 1)))
                    # a grade tem quadros em posições distintas, não um borrão só
                    # (exceto pagina_inteira, que é 1 quadro só por definição)
                    if len(lay["panels"]) > 1:
                        self.assertGreater(len(seen), 1, lay["id"])

    def test_import_bw_layout_writes_v2_fractions(self):
        png = _make_bw_png(160, 240, [(10, 10, 70, 110), (90, 130, 150, 230)])
        import base64

        entry = comic_layouts.import_bw_layout("Teste", "data:image/png;base64," + base64.b64encode(png).decode())
        self.assertEqual(entry["version"], 2)
        self.assertEqual(entry["page"], {"width": 1600, "height": 2400})
        self.assertTrue(all("poly_norm" in p for p in entry["panels"]))
        with open(comic_layouts._custom_file(), encoding="utf-8") as f:
            on_disk = json.load(f)["layouts"][0]
        self.assertEqual(on_disk["version"], 2)


if __name__ == "__main__":
    unittest.main()

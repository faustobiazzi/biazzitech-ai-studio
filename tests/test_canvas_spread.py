"""Testes do bug do canvas zoado + página dupla (spread) do Editor de Imagens.

Regressão do lote multipágina: a grade do palco (.ed-stage-wrap) tinha só
22px/1fr no template e as réguas inferior/direita e a faixa de páginas
(criadas no lote, com grid-row/col explícitos) criavam trilhas implícitas.
O auto-placement jogava a régua esquerda para (1,3) e o viewport para (2,1),
uma tira de 22 px: a página aparecia como faixa fina na borda esquerda,
com a linha amarela da borda, e o usuário não conseguia dar zoom, ajustar
nem arrastar — os eventos estão no viewport, não no fundo do palco.

Cobertura:
- CSS: cada filho do palco tem posição explícita na grade 3×4, e o viewport
  é (coluna 2, linha 2), com largura real — não 22 px.
- computeFit (puro, extraído de ui/pixel_editor.js e rodado no node):
  A4 1240×1754 cabe centralizado num palco 1200×600; palco colapsado
  (22 px de largura) devolve null em vez de inventar um fit.
- spreadLayout (puro, idem): 1 página, 2 páginas lado a lado com dobra,
  3 páginas com a última sozinha (sem inventar página em branco), alturas
  diferentes centralizadas na vertical.
- Estático: edApplyPaperPreset redimensiona de fato a página ativa (antes
  só mudava os inputs), edFitView usa computeFit + tamanho do spread,
  trocar de página com outro tamanho refaz o fit, botão ⧉ Dupla existe
  na faixa de Páginas e edToggleSpread existe no JS, e a exportação
  continua por página (flattenToCanvas não conhece spread).
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _extract_fn(js, start_marker):
    start = js.index(start_marker)
    brace = js.index("{", start)
    depth = 0
    for i in range(brace, len(js)):
        if js[i] == "{":
            depth += 1
        elif js[i] == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(f"não consegui extrair função a partir de {start_marker!r}")


def _load_js():
    with open(os.path.join(ROOT, "ui", "pixel_editor.js"), encoding="utf-8") as f:
        return f.read()


def _load_css():
    with open(os.path.join(ROOT, "ui", "studio.css"), encoding="utf-8") as f:
        return f.read()


def _load_html():
    with open(os.path.join(ROOT, "studio_ui.html"), encoding="utf-8") as f:
        return f.read()


class TestStageGridRegression(unittest.TestCase):
    def test_viewport_has_explicit_grid_cell(self):
        css = _load_css()
        self.assertIn("grid-template-columns: 22px 1fr 22px", css)
        # Grade 3×5: linha 1 (26 px) é o rótulo da página exibida, acima das
        # réguas; réguas/viewport/faixa deslocados 1 linha para baixo.
        self.assertIn("grid-template-rows: 26px 22px 1fr 22px auto", css)
        self.assertIn("#ed-current-page-label { grid-column: 1 / -1; grid-row: 1;", css)
        self.assertIn(".ed-canvas-viewport { grid-column: 2; grid-row: 3;", css)
        self.assertIn(".ed-ruler-left { grid-column: 1; grid-row: 3;", css)
        self.assertIn(".ed-ruler-top { grid-column: 2; grid-row: 2;", css)
        self.assertIn(".ed-ruler-bottom { grid-column: 2; grid-row: 4; }", css)
        self.assertIn(".ed-ruler-right { grid-column: 3; grid-row: 3; }", css)
        self.assertIn("#ed-pages-strip { grid-column: 1 / -1; grid-row: 5; }", css)

    def test_no_ruler_variant_keeps_strip_and_hides_all_rulers(self):
        css = _load_css()
        # Sem régua some tudo menos o rótulo (linha 1, 26 px) e a faixa.
        self.assertIn(".ed-stage-wrap.no-ruler { grid-template-columns: 0 1fr 0; grid-template-rows: 26px 0 1fr 0 auto; }", css)
        for sel in (".ed-ruler-corner", ".ed-ruler-top", ".ed-ruler-left",
                    ".ed-ruler-bottom", ".ed-ruler-right"):
            self.assertIn(f".ed-stage-wrap.no-ruler {sel}", css)


class TestComputeFitSmoke(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test de fit/spread")
        js = _load_js()
        # Constantes que computeFit/spreadLayout usam (definidas fora das funções).
        consts = []
        for name in ("FIT_PAD", "SPREAD_GAP"):
            m = re.search(r"const\s+" + name + r"\s*=\s*[^;]+;", js)
            self.assertIsNotNone(m, f"constante {name} não encontrada em pixel_editor.js")
            consts.append(m.group(0))
        fns = "\n".join((
            _extract_fn(js, "function computeFit("),
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function spreadLayout("),
        ))
        harness = "%s\n%s\nconsole.log(JSON.stringify(%s));\n" % ("\n".join(consts), fns, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_a4_fits_centered_in_stage(self):
        out = self._run("computeFit(1200, 600, 1240, 1754)")
        self.assertIsNotNone(out, "fit devolveu null para palco normal")
        zoom, pan_x, pan_y = out["zoom"], out["panX"], out["panY"]
        self.assertGreater(zoom, 0.25)
        self.assertLess(zoom, 0.5)
        # Página inteira dentro do palco, centralizada (folga dos dois lados).
        self.assertGreaterEqual(pan_x, 0)
        self.assertGreaterEqual(pan_y, 0)
        self.assertLessEqual(pan_x + 1240 * zoom, 1200)
        self.assertLessEqual(pan_y + 1754 * zoom, 600)
        self.assertGreater(pan_x, 100)  # não colada na borda esquerda

    def test_collapsed_stage_returns_null_instead_of_bogus_fit(self):
        # Regressão direta do bug: viewport de 22 px (tira da grade) não pode
        # gerar zoom/pan que jogam a página para fora da tela.
        out = self._run("computeFit(22, 600, 1240, 1754)")
        self.assertIsNone(out)
        out = self._run("computeFit(1200, 0, 1240, 1754)")
        self.assertIsNone(out)

    def test_small_canvas_keeps_integer_zoom(self):
        out = self._run("computeFit(800, 600, 32, 32)")
        self.assertIsNotNone(out)
        self.assertEqual(out["zoom"], 17)  # min((800-28)/32, (600-28)/32)=17,8 -> floor 17

    def test_spread_two_a4_pages_side_by_side(self):
        out = self._run("spreadLayout([{w:1240,h:1754},{w:1240,h:1754}], 0, true)")
        self.assertEqual(out["w"], 1240 + 12 + 1240)
        self.assertEqual(out["h"], 1754)
        self.assertEqual(len(out["items"]), 2)
        self.assertEqual(out["items"][0], {"index": 0, "x": 0, "y": 0, "w": 1240, "h": 1754})
        self.assertEqual(out["items"][1], {"index": 1, "x": 1252, "y": 0, "w": 1240, "h": 1754})
        self.assertEqual(out["foldX"], 1246)

    def test_spread_off_is_single_page(self):
        out = self._run("spreadLayout([{w:1240,h:1754},{w:1240,h:1754}], 0, false)")
        self.assertEqual(len(out["items"]), 1)
        self.assertIsNone(out["foldX"])
        self.assertEqual((out["w"], out["h"]), (1240, 1754))

    def test_spread_last_page_alone_with_odd_count(self):
        # 3 páginas, ativa é a última: fica sozinha, sem inventar página em branco.
        out = self._run("spreadLayout([{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}], 2, true)")
        self.assertEqual(len(out["items"]), 1)
        self.assertEqual(out["items"][0]["index"], 2)
        self.assertIsNone(out["foldX"])
        # Ativa no meio: spread com a seguinte (2–3).
        out = self._run("spreadLayout([{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}], 1, true)")
        self.assertEqual([i["index"] for i in out["items"]], [1, 2])

    def test_spread_different_heights_centered_vertically(self):
        out = self._run("spreadLayout([{w:1240,h:1754},{w:874,h:1240}], 0, true)")
        self.assertEqual(out["h"], 1754)
        self.assertEqual(out["items"][0]["y"], 0)
        self.assertEqual(out["items"][1]["y"], (1754 - 1240) // 2)
        self.assertEqual(out["w"], 1240 + 12 + 874)

    def test_spread_fit_both_pages_together(self):
        out = self._run("(()=>{const l=spreadLayout([{w:1240,h:1754},{w:1240,h:1754}],0,true); return computeFit(2500, 900, l.w, l.h);})()")
        self.assertIsNotNone(out)
        self.assertLessEqual(out["panX"] + 2492 * out["zoom"], 2500)
        self.assertLessEqual(out["panY"] + 1754 * out["zoom"], 900)


class TestCanvasFixWiring(unittest.TestCase):
    def test_paper_preset_actually_resizes_active_page(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edApplyPaperPreset = function")
        self.assertIn("resizeCanvasTo(dims.w, dims.h, 0, 0, true)", fn)

    def test_fit_view_uses_compute_fit_and_spread_size(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edFitView = function")
        self.assertIn("computeFit(", fn)
        self.assertIn("spreadContentSize()", fn)

    def test_page_switch_refits_when_size_changes(self):
        js = _load_js()
        fn = _extract_fn(js, "async function loadPageEntry(")
        self.assertIn("prevW", fn)
        self.assertIn("edFitView()", fn)

    def test_spread_toggle_exists_in_html_and_js(self):
        html = _load_html()
        self.assertIn('id="ed-spread-toggle"', html)
        self.assertIn('onclick="edToggleSpread()"', html)
        self.assertIn("Página dupla", html)
        js = _load_js()
        self.assertIn("window.edToggleSpread = function", js)
        self.assertIn("drawSpreadPartner(", js)
        self.assertIn("flattenPayloadToCanvas(", js)

    def test_export_stays_per_page_spread_is_view_only(self):
        js = _load_js()
        flat = _extract_fn(js, "function flattenToCanvas(")
        self.assertNotIn("spread", flat)
        self.assertIn("buildBtpicDoc", js)


if __name__ == "__main__":
    unittest.main()

"""Smoke tests da simetria do Editor de Imagens (pincel/borracha/linha/forma).

A lógica pura de transformação — `symmetryPoints(x, y, mode, cx, cy, angle)`
de ui/pixel_editor.js — é extraída e rodada no node, sem DOM, no molde do
teste de toggle de tests/test_manual_editor_imagens.py. Sem node, o smoke
test é pulado (as checagens estáticas de test_ui_integrity.py continuam
cobrindo estrutura, metadados por página e exportação).

Casos: 1 eixo espelha em torno do eixo/centro; 2 eixos geram 4 cópias;
radial gera 8 cópias (8 setores de 45°); centro movido desloca o
espelhamento; ponto sobre um eixo não duplica cópias; desligado devolve
só o ponto original.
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
    """Extrai um `function ... { ... }` balanceando chaves a partir do marcador."""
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


class TestSymmetryPointsSmoke(unittest.TestCase):
    def _run_harness(self, cases):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test de simetria")
        with open(os.path.join(ROOT, "ui", "pixel_editor.js"), encoding="utf-8") as f:
            js = f.read()
        fns = "\n".join((
            _extract_fn(js, "function symmetryOps("),
            _extract_fn(js, "function symmetryAxisAngles("),
            _extract_fn(js, "function applySymOp("),
            _extract_fn(js, "function symmetryPoints("),
        ))
        harness = """
%s
const cases = %s;
const out = cases.map(([x, y, mode, cx, cy, angle]) => ({
  pts: symmetryPoints(x, y, mode, cx, cy, angle),
  nOps: symmetryOps(mode, angle).length,
  nAxes: symmetryAxisAngles(mode, angle).length,
}));
console.log(JSON.stringify(out));
""" % (fns, json.dumps(cases))
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_one_axis_mirrors_around_axis_and_center(self):
        out = self._run_harness([
            [10, 20, "vertical", 50, 50, 45],
            [10, 20, "horizontal", 50, 50, 45],
            [60, 50, "angle", 50, 50, 45],
            [10, 20, "off", 50, 50, 45],
        ])
        self.assertEqual(sorted(map(tuple, out[0]["pts"])), [(10, 20), (90, 20)])
        self.assertEqual(out[0]["nOps"], 2)
        self.assertEqual(sorted(map(tuple, out[1]["pts"])), [(10, 20), (10, 80)])
        self.assertEqual(out[1]["nOps"], 2)
        # Reflexão na diagonal de 45°: (60,50) vira (50,60)
        self.assertEqual(sorted(map(tuple, out[2]["pts"])), [(50, 60), (60, 50)])
        self.assertEqual(out[2]["nOps"], 2)
        self.assertEqual(out[3]["pts"], [[10, 20]])
        self.assertEqual(out[3]["nOps"], 1)

    def test_two_axes_generate_four_copies(self):
        out = self._run_harness([[10, 20, "2", 50, 50, 45]])
        self.assertEqual(out[0]["nOps"], 4)
        self.assertEqual(out[0]["nAxes"], 2)
        self.assertEqual(sorted(map(tuple, out[0]["pts"])),
                         [(10, 20), (10, 80), (90, 20), (90, 80)])

    def test_radial_generates_eight_copies_in_eight_45deg_sectors(self):
        out = self._run_harness([[70, 60, "radial", 50, 50, 45]])
        self.assertEqual(out[0]["nOps"], 8)
        self.assertEqual(out[0]["nAxes"], 4)
        pts = [tuple(p) for p in out[0]["pts"]]
        self.assertEqual(len(set(pts)), 8, f"radial devolveu pontos repetidos: {pts}")
        self.assertEqual(sorted(set(pts)), [
            (30, 40), (30, 60), (40, 30), (40, 70),
            (60, 30), (60, 70), (70, 40), (70, 60),
        ])
        # Todas as cópias à mesma distância do centro (o espelhamento preserva o raio)
        for (x, y) in set(pts):
            self.assertEqual((x - 50) ** 2 + (y - 50) ** 2, 500)

    def test_point_on_axis_does_not_duplicate_copies(self):
        # (60,50) está sobre o eixo horizontal: a órbita radial tem só 4 pontos distintos
        out = self._run_harness([[60, 50, "radial", 50, 50, 45]])
        pts = {tuple(p) for p in out[0]["pts"]}
        self.assertEqual(sorted(pts), [(40, 50), (50, 40), (50, 60), (60, 50)])

    def test_moved_center_shifts_mirroring(self):
        out = self._run_harness([
            [10, 20, "vertical", 100, 100, 45],
            [10, 20, "2", 100, 100, 45],
            [70, 60, "radial", 100, 100, 45],
        ])
        self.assertEqual(sorted(map(tuple, out[0]["pts"])), [(10, 20), (190, 20)])
        self.assertEqual(sorted(map(tuple, out[1]["pts"])),
                         [(10, 20), (10, 180), (190, 20), (190, 180)])
        pts = {tuple(p) for p in out[2]["pts"]}
        self.assertEqual(len(pts), 8)
        # (70,60) em torno de (100,100): raio² = 30² + 40² = 2500
        for (x, y) in pts:
            self.assertEqual((x - 100) ** 2 + (y - 100) ** 2, 2500)


class TestSymmetryStatic(unittest.TestCase):
    """Checagens estáticas que não precisam de node nem de DOM."""

    def _read(self, rel):
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            return f.read()

    def test_normalize_symmetry_meta_defaults_to_off(self):
        js = self._read("ui/pixel_editor.js")
        self.assertIn("function normalizeSymmetryMeta", js)
        # Ausente/inválido => desligado; modo desconhecido => desligado
        self.assertIn("return { mode: 'off', center: null, guides: true", js)
        self.assertIn("SYMMETRY_MODES.includes(s.mode) ? s.mode : 'off'", js)

    def test_page_symmetry_serialized_in_v2_only(self):
        js = self._read("ui/pixel_editor.js")
        # v2: buildBtpicPage serializa page.symmetry
        self.assertIn("symmetry: normalizeSymmetryMeta(meta.symmetry)", js)
        # v1: o payload legado não tem o campo
        v1 = js[js.index("function buildBtpicPayloadV1"):js.index("window.edUndo")]
        self.assertNotIn("symmetry", v1)
        # v1 aberto sem simetria continua desligado (defaultPageMeta)
        self.assertIn("symmetry: { mode: 'off', center: null, guides: true, angle: 45 }", js)

    def test_symmetry_synced_on_page_switch_and_saved_on_change(self):
        js = self._read("ui/pixel_editor.js")
        self.assertIn("syncSymmetryFromPage();", js)
        for fn in ("edSetSymAxis", "edSetSymAngle", "edSetSymGuides", "edResetSymAxis"):
            body = js[js.index(f"window.{fn} = function"):js.index("window.edSetTool")]
            self.assertIn("saveSymmetryToPage()", body, f"{fn} não salva na página")
        # Troca de página / abertura carrega a simetria da página nova
        self.assertIn("syncSymmetryFromPage();\n    renderLayersList();", js)

    def test_guides_never_reach_flatten(self):
        js = self._read("ui/pixel_editor.js")
        flat = js[js.index("function flattenToCanvas"):js.index("function flattenToCanvas") + 4000]
        self.assertIn("if (rp.isRef && !(opts && opts.previewRaster", flat)  # limpo pula ref; miniatura=preview
        self.assertNotIn("drawSymmetryGuides", flat)
        self.assertNotIn("symmetry", flat)
        # As guias só são desenhadas no overlay do palco (renderAll)
        render = js[js.index("function drawSymmetryGuides"):]
        self.assertIn("drawSymmetryGuides(ctx, ox, oy, vpW, vpH);", render)


if __name__ == "__main__":
    unittest.main()

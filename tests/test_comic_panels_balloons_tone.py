#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 3.1: quadros/painéis, balões e retícula (editor de imagens).

Lógica pura no node (polígono do quadro + corte diagonal, balão
normalização/quebra de texto medida/overflow sem cortar, geometria
do rabinho, retícula procedural, SVG caminho/padrão), fiação do
editor (criar/editar pelo menu de contexto e ações da camada,
painéis sob demanda sem toolbar nova, arrastar vértice/corpo/
rabinho/canto, persistência .btpic com fallback raster, máscara/
clipping/quadro pelo cache raster, mesclar/PSD com aviso, guardas
raster) e validação .btpic no servidor.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests"))
import _env  # noqa: F401
import btpic


def load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def extract_fn(js, marker):
    start = js.index(marker)
    brace = js.index("{", start)
    depth = 0
    for i in range(brace, len(js)):
        if js[i] == "{":
            depth += 1
        elif js[i] == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(marker)


def run_node(js_body):
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node ausente")
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False,
                                     encoding="utf-8") as f:
        f.write(js_body)
        path = f.name
    try:
        out = subprocess.run([node, path], capture_output=True, text=True,
                             encoding="utf-8", timeout=30)
        if out.returncode != 0:
            raise AssertionError(out.stderr)
        return json.loads(out.stdout)
    finally:
        os.unlink(path)


PURE_FNS = (
    "function clampNum", "function normalizeHexColor",
    "function isBalloonLayer", "function isToneLayer",
    "function isComicLayer", "function comicRound",
    "function normalizePanelPoly(", "function normalizePanelFrame(",
    "function panelFrameOf", "function panelPolyArea",
    "function panelPolyCentroid", "function panelClipHalfPlane",
    "function panelSplitDiagonal", "function panelHitVertex",
    "function panelHitEdge", "function panelPointInPoly",
    "function normalizeBalloonText", "function normalizeBalloon(",
    "function balloonDefaults", "function balloonInnerBox",
    "function balloonWrapText", "function balloonTextLayout",
    "function balloonShapePoints", "function balloonTailGeometry",
    "function balloonBounds", "function normalizeToneCustom",
    "function normalizeTone(",
    "function toneDefaults", "function toneGeometry",
    "function escXml", "function vecRound",
)
CONSTS = (
    "const BALLOON_SHAPES", "const TONE_PATTERNS",
    "const TONE_TILE_MAX_SIDE", "const TONE_TILE_MAX_BYTES",
    "const PANEL_MAX_POINTS",
)


def pure_js():
    js = load("ui/pixel_editor.js")
    parts = []
    for marker in CONSTS:
        start = js.index(marker)
        parts.append(js[start:js.index(";", start) + 1])
    for marker in PURE_FNS:
        parts.append(extract_fn(js, marker))
    return "\n".join(parts)


class ComicPureTest(unittest.TestCase):
    def test_panel_polygon_and_diagonal_cut(self):
        out = run_node(pure_js() + """
const rect = [[0,0],[400,0],[400,300],[0,300]];
const down = panelSplitDiagonal(rect, 'down', 10);
const up = panelSplitDiagonal(rect, 'up', 10);
console.log(JSON.stringify({
  norm: normalizePanelPoly([[0,0],[10,0],[10,10],[0,0]]),
  bad: normalizePanelPoly([[0,0],[1,1]]),
  downAreas: down.map(p => Math.round(Math.abs(panelPolyArea(p)))),
  upAreas: up.map(p => Math.round(Math.abs(panelPolyArea(p)))),
  downPts: down.map(p => p.length),
  tiny: panelSplitDiagonal([[0,0],[4,0],[4,4],[0,4]], 'down', 2),
  vertex: panelHitVertex(rect, 398, 2, 10),
  edge: panelHitEdge(rect, 200, 3, 10),
  inside: panelPointInPoly(rect, 200, 150),
  outside: panelPointInPoly(rect, 500, 150),
  frame: normalizePanelFrame({width: 99, color: '#ABC'}),
  frameFuture: normalizePanelFrame({version: 9, width: 2}),
}));
""")
        self.assertEqual(out["norm"], [[0, 0], [10, 0], [10, 10]])
        self.assertIsNone(out["bad"])
        # Corte diagonal: duas metades complementares com respiro.
        for areas in (out["downAreas"], out["upAreas"]):
            self.assertEqual(len(areas), 2)
            self.assertTrue(all(40000 < a < 60000 for a in areas), areas)
            self.assertLess(sum(areas), 400 * 300)
        self.assertTrue(all(n >= 3 for n in out["downPts"]))
        self.assertIsNone(out["tiny"])
        self.assertEqual(out["vertex"], 1)
        self.assertEqual(out["edge"]["edge"], 0)
        self.assertTrue(out["inside"])
        self.assertFalse(out["outside"])
        self.assertEqual(out["frame"]["width"], 64)
        self.assertEqual(out["frame"]["color"], "#aabbcc")
        self.assertIsNone(out["frameFuture"])

    def test_balloon_text_never_cuts_silently(self):
        out = run_node(pure_js() + """
const measure = (t, size) => t.length * size * 0.5;
const b = balloonDefaults(800, 600);
const fit = balloonTextLayout(
  {...b, textData: {...b.textData, text: 'Oi tudo bem?', size: 28}}, measure);
const shrink = balloonTextLayout(
  {...b, rx: 90, ry: 50,
   textData: {...b.textData, text: 'Uma frase bem longa para o balao', size: 40}},
  measure);
const over = balloonTextLayout(
  {...b, rx: 40, ry: 24,
   textData: {...b.textData,
     text: 'palavra '.repeat(30).trim(), size: 40}}, measure);
const longWord = balloonWrapText('x'.repeat(50), 40, 10, measure);
console.log(JSON.stringify({
  fitOverflow: fit.overflow, fitSize: fit.size,
  shrinkOverflow: shrink.overflow, shrinkSize: shrink.size,
  overOverflow: over.overflow, overLines: over.lines.length,
  overKeepsAll: over.lines.join(' ').split(' ').length,
  longWordLines: longWord.length,
  longWordKeeps: longWord.join('').length,
  shapes: BALLOON_SHAPES.map(shape =>
    balloonShapePoints({...b, shape}, 36).length),
  tail: balloonTailGeometry(b),
  bounds: balloonBounds(b),
  normFuture: normalizeBalloon({version: 9}),
  normClamp: normalizeBalloon({shape: 'x', rx: 1, tail: {curve: 9}}),
}));
""")
        self.assertFalse(out["fitOverflow"])
        self.assertFalse(out["shrinkOverflow"])
        self.assertLess(out["shrinkSize"], 40)  # encolheu para caber
        self.assertTrue(out["overOverflow"])    # avisa, não corta
        self.assertEqual(out["overKeepsAll"], 30)
        self.assertGreater(out["longWordLines"], 1)
        self.assertEqual(out["longWordKeeps"], 50)
        self.assertTrue(all(n >= 8 for n in out["shapes"]))
        self.assertIn("tip", out["tail"])
        self.assertGreater(out["bounds"]["w"], 0)
        self.assertIsNone(out["normFuture"])
        self.assertEqual(out["normClamp"]["shape"], "ellipse")
        self.assertEqual(out["normClamp"]["rx"], 8)
        self.assertEqual(out["normClamp"]["tail"]["curve"], 1)

    def test_tone_procedural_geometry(self):
        out = run_node(pure_js() + """
console.log(JSON.stringify({
  dots: toneGeometry({pattern:'dots', spacing:10, density:25, angle:45}),
  dotsDense: toneGeometry({pattern:'dots', spacing:10, density:80, angle:45}),
  lines: toneGeometry({pattern:'lines', spacing:10, density:30, angle:0}),
  grid: toneGeometry({pattern:'grid', spacing:10, density:30, angle:0}),
  norm: normalizeTone({pattern:'x', spacing:1, density:999, angle:999}),
  normFuture: normalizeTone({version: 9}),
  defaults: toneDefaults(),
}));
""")
        self.assertLess(out["dots"]["dotR"], out["dotsDense"]["dotR"])
        self.assertAlmostEqual(out["lines"]["lineW"], 3.0, places=1)
        self.assertLess(out["grid"]["lineW"], out["lines"]["lineW"])
        self.assertEqual(out["norm"]["pattern"], "dots")
        self.assertEqual(out["norm"]["spacing"], 3)
        self.assertEqual(out["norm"]["density"], 100)
        self.assertIsNone(out["normFuture"])
        self.assertEqual(out["defaults"]["pattern"], "dots")


class ComicWiringTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")

    def test_create_edit_entry_points(self):
        for needle in ("window.edAddPanel", "window.edEditPanel",
                       "window.edSplitPanelDiagonal", "window.edAddBalloon",
                       "window.edEditBalloon", "window.edAddTone",
                       "window.edEditTone", "window.edRasterizeComicLayer",
                       "openComicDialog", "drawComicHandles",
                       "syncComicPanels"):
            self.assertIn(needle, self.js)
        for item in ("panel-add", "balloon-add", "tone-add",
                     "panel-split-down", "panel-split-up",
                     "balloon-edit", "tone-edit", "comic-rasterize"):
            self.assertIn(item, self.js)
        # Painéis sob demanda no palco, sem toolbar nova.
        self.assertIn('id="ed-panel-bar"', self.html)
        self.assertIn('id="ed-balloon-bar"', self.html)
        self.assertIn("edPanelAction('split-down')", self.html)
        self.assertIn("edBalloonAction('edit')", self.html)

    def test_persistence_fallback_and_exports(self):
        # .btpic: parâmetros + raster de fallback; antigo abre igual.
        self.assertIn("balloon: isBalloonLayer(l) ? normalizeBalloon(l.balloon) : null",
                      self.js)
        self.assertIn("tone: isToneLayer(l) ? normalizeTone(l.tone) : null",
                      self.js)
        self.assertIn("panelFrame: l.panelFrame ? normalizePanelFrame(l.panelFrame) : null",
                      self.js)
        self.assertIn("layerStyleFallbackUrls(l).dataUrl", self.js)
        self.assertIn("ensureComicRaster(l); ensureVectorRaster(l); ensureLinkedRaster(l);", self.js)
        self.assertIn("const _bal =", self.js)
        self.assertIn("const _tone =", self.js)
        # Cache raster alimenta máscara/clipping/compositor/achatado.
        self.assertIn("if (l && isComicLayer(l)) ensureComicRaster(l);", self.js)
        # PSD rasteriza com aviso; SVG caminho/padrão real.
        self.assertIn("balão rasterizado", self.js)
        self.assertIn("retícula rasterizada", self.js)
        self.assertIn("balloonSvg(l)", self.js)
        self.assertIn("toneSvg(l, l.id)", self.js)
        # Overflow do balão avisa (nunca corta calado).
        self.assertIn("nada foi cortado", self.js)
        self.assertIn("_balloonOverflow", self.js)

    def test_guards_and_undo(self):
        self.assertIn("isComicLayer(l) && !editingMask(l)", self.js)
        self.assertIn("state.comicDrag", self.js)
        self.assertIn("'panel-vertex'", self.js)
        self.assertIn("'balloon-tail'", self.js)
        self.assertIn("'balloon-resize'", self.js)
        # Snapshot de undo e duplicar carregam os parâmetros.
        self.assertGreaterEqual(self.js.count("copy.balloon = JSON.parse"), 2)
        self.assertGreaterEqual(self.js.count("copy.tone = JSON.parse"), 2)


class ComicBtpicTest(unittest.TestCase):
    def test_normalize_mirror(self):
        bal = btpic.normalize_balloon(
            {"shape": "cloud", "rx": 1, "textData": {"text": "oi"}})
        self.assertEqual(bal["shape"], "cloud")
        self.assertEqual(bal["rx"], 8)
        self.assertEqual(bal["textData"]["text"], "oi")
        self.assertIsNone(btpic.normalize_balloon({"version": 9}))
        self.assertIsNone(btpic.normalize_tone({"version": 9}))
        tone = btpic.normalize_tone({"pattern": "grid", "density": 999})
        self.assertEqual(tone["density"], 100)
        self.assertEqual(btpic.normalize_panel_poly(
            [[0, 0], [10, 0], [10, 10], [0, 0]]),
            [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0]])
        self.assertIsNone(btpic.normalize_panel_frame({"version": 9}))

    def _doc(self, layer):
        return {"format": "biazzitech-pic-v2", "pages": [{
            "w": 100, "h": 100, "layers": [layer]}]}

    def test_validate(self):
        ok = self._doc({"name": "Balão", "kind": "balloon",
                        "balloon": btpic.normalize_balloon({}),
                        "data_url": "data:image/png;base64,x"})
        self.assertEqual(btpic.validate_btpic(ok), (True, ""))
        ok_tone = self._doc({"name": "Retícula", "kind": "tone",
                             "tone": btpic.normalize_tone({})})
        self.assertEqual(btpic.validate_btpic(ok_tone), (True, ""))
        ok_panel = self._doc({"name": "Quadro", "isGroup": True,
                              "panelPoly": [[0, 0], [90, 0], [90, 90]],
                              "panelFrame": {"version": 1, "width": 3,
                                             "color": "#000000"}})
        self.assertEqual(btpic.validate_btpic(ok_panel), (True, ""))
        # Arquivo antigo sem as chaves abre igual.
        self.assertEqual(btpic.validate_btpic(
            self._doc({"name": "Camada"})), (True, ""))
        bad = self._doc({"name": "Balão", "kind": "balloon",
                         "balloon": {"version": 9}})
        self.assertIn("balloon.version", btpic.validate_btpic(bad)[1])
        bad_shape = self._doc({"name": "Balão",
                               "balloon": {"shape": "estrela"}})
        self.assertIn("balloon.shape", btpic.validate_btpic(bad_shape)[1])
        bad_poly = self._doc({"name": "Quadro",
                              "panelPoly": [[0, 0], [1, 1]]})
        self.assertIn("panelPoly", btpic.validate_btpic(bad_poly)[1])


if __name__ == "__main__":
    unittest.main()

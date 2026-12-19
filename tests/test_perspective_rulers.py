#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 2.3: réguas de perspectiva e guias de desenho (editor de imagens).

Lógica pura no node (normalização/tetos, candidatos 1/2/3 fugas +
paralela/concêntrica, projeção do traço com lock de direção, força/
tolerância, desligar = traço normal, sugestão da Guia 3D, transformar
com a página, alças/horizonte), fiação do editor (pincel/lápis/
borracha/vetor/arte/linha guiados, overlay só no palco, painel sob
demanda, persistência .btpic por página) e validação no servidor.
Régua não exporta: flattenToCanvas nem conhece o campo.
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
    "function rulerNum", "function rulerPt",
    "function normalizeRulersMeta", "function defaultRuler",
    "function rulerCandidates", "function rulerAngleDiffDeg",
    "function rulerStrokeBegin", "function rulerStrokePoint",
    "function rulerLineEnd", "function rulerSuggestFromGuide3D",
    "function rulerTransformMeta", "function rulerActiveItem",
    "function rulerHorizonSegment", "function rulerHitHandle",
    "function rulerMoveHandle",
)


class TestRulerPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        fns = "\n".join(extract_fn(cls.js, m) for m in PURE_FNS)
        cls.r = run_node(fns + """
const meta = (items, extra) => Object.assign(
  {version: 1, enabled: true, show: true, strength: 100, tolerance: 30,
   activeId: items.length ? items[0].id : null, items}, extra || {});
const persp2 = {id: 'p2', kind: 'perspective', name: 'P2', enabled: true,
  visible: true, points: [{x: -350, y: 210}, {x: 1350, y: 210}],
  center: null, angle: -30};
const persp1 = {id: 'p1', kind: 'perspective', points: [{x: 500, y: 210}]};
const persp3 = {id: 'p3', kind: 'perspective',
  points: [{x: -350, y: 210}, {x: 1350, y: 210}, {x: 500, y: -450}]};
const par = {id: 'par', kind: 'parallel', center: {x: 500, y: 250}, angle: -30};
const conc = {id: 'conc', kind: 'concentric', center: {x: 500, y: 250}};

// Normalização: ausente/futura/inválida, tetos, clamps, activeId.
const normAbsent = normalizeRulersMeta(null);
const normFuture = normalizeRulersMeta({version: 99, items: [persp2]});
const normBad = normalizeRulersMeta({version: 1, strength: 500,
  tolerance: 0, activeId: 'nada', items: [
    {kind: 'banana'}, {kind: 'perspective', points: []},
    {id: 'x', kind: 'perspective',
     points: [{x: 1, y: 2}, {x: 3, y: 4}, {x: 5, y: 6}, {x: 7, y: 8}]},
    null]});
const many = normalizeRulersMeta({version: 1, items: Array.from(
  {length: 15}, (_, i) => ({id: 'm' + i, kind: 'parallel', angle: 0}))});

// Geometria inicial por tamanho de página.
const d1 = defaultRuler('perspective', 1, 1000, 500);
const d2 = defaultRuler('perspective', 2, 1000, 500);
const d3 = defaultRuler('perspective', 3, 1000, 500);

// Candidatos por tipo e desligamentos.
const cand = m => rulerCandidates(m, {x: 100, y: 300}, {x: 500, y: 250})
  .map(c => c.label);
const cand1 = cand(meta([persp1]));
const cand2 = cand(meta([persp2]));
const cand3 = cand(meta([persp3]));
const candPar = cand(meta([par]));
const candConc = cand(meta([conc]));
const candOff = cand(meta([persp2], {enabled: false}));
const candRulerOff = cand(meta([{...persp2, enabled: false}]));
const candStrength0 = cand(meta([persp2], {strength: 0}));

// Traço 2 pontos: gesto rumo à fuga direita (fora da reta) projeta nela.
const sRight = rulerStrokeBegin(meta([persp2]), {x: 100, y: 300},
  {threshold: 4});
const early = rulerStrokePoint(sRight, {x: 102, y: 299});
const guidedRight = rulerStrokePoint(sRight, {x: 400, y: 260});
const guidedRight2 = rulerStrokePoint(sRight, {x: 700, y: 200});
// Vertical em 2 pontos trava na vertical (parede).
const sVert = rulerStrokeBegin(meta([persp2]), {x: 100, y: 300},
  {threshold: 4});
const guidedVert = rulerStrokePoint(sVert, {x: 108, y: 180});
// Diagonal fora da tolerância: traço livre, ponto cru intacto.
const sFree = rulerStrokeBegin(meta([persp2]), {x: 100, y: 300},
  {threshold: 4});
const freePt = rulerStrokePoint(sFree, {x: 200, y: 400});
const freePt2 = rulerStrokePoint(sFree, {x: 400, y: 260});
// 1 ponto: horizontal trava no y inicial.
const sHoriz = rulerStrokeBegin(meta([persp1]), {x: 100, y: 300},
  {threshold: 4});
const guidedHoriz = rulerStrokePoint(sHoriz, {x: 300, y: 315});
// Força 50 mistura cru e projetado; força 0 / snap off = normal.
const sHalf = rulerStrokeBegin(meta([persp2], {strength: 50}),
  {x: 100, y: 300}, {threshold: 4});
const halfPt = rulerStrokePoint(sHalf, {x: 400, y: 260});
const sZero = rulerStrokeBegin(meta([persp2], {strength: 0}),
  {x: 100, y: 300}, {threshold: 4});
const zeroPt = rulerStrokePoint(sZero, {x: 400, y: 260});
const sOff = rulerStrokeBegin(meta([persp2], {enabled: false}),
  {x: 100, y: 300}, {threshold: 4});
const offPt = rulerStrokePoint(sOff, {x: 400, y: 260});
// Tolerância menor rejeita o mesmo gesto que a maior aceita.
const sTolSmall = rulerStrokeBegin(meta([persp2], {tolerance: 2}),
  {x: 100, y: 300}, {threshold: 4});
const tolSmallPt = rulerStrokePoint(sTolSmall, {x: 400, y: 260});
// Paralela -30 graus: direção do trecho guiado.
const sPar = rulerStrokeBegin(meta([par]), {x: 100, y: 300}, {threshold: 4});
const parPt = rulerStrokePoint(sPar, {x: 300, y: 190});
// Concêntrica: raio preservado em volta do centro.
const sConc = rulerStrokeBegin(meta([conc]), {x: 600, y: 250},
  {threshold: 4, fallbackCenter: {x: 500, y: 250}});
const concPt = rulerStrokePoint(sConc, {x: 560, y: 340});
// Linha reta (ferramenta): ponta projetada de uma vez.
const lineEnd = rulerLineEnd(meta([persp2]), {x: 100, y: 300},
  {x: 400, y: 260}, {x: 500, y: 250});

// Sugestão da Guia 3D.
const sug = rulerSuggestFromGuide3D(
  {yaw: 32, pitch: 20, fov: 45, panX: 0, panY: 0,
   projection: 'perspective'}, 1000, 500);
const sugFlat = rulerSuggestFromGuide3D(
  {yaw: 32, pitch: 0, fov: 45, projection: 'perspective'}, 1000, 500);
const sugOrtho = rulerSuggestFromGuide3D(
  {yaw: 32, pitch: 20, fov: 45, projection: 'orthographic'}, 1000, 500);
const sugFront = rulerSuggestFromGuide3D(
  {yaw: 0, pitch: 0, fov: 45, projection: 'perspective'}, 1000, 500);

// Transformar com a página: escala e giro da paralela.
const scaled = rulerTransformMeta(meta([persp2, par]),
  (x, y) => [x * 2, y * 2]);
const rotated = rulerTransformMeta(meta([par]), (x, y) => [500 - y, x]);

// Alças: fuga, horizonte (sobe inteiro), centro.
const hitVp = rulerHitHandle(meta([persp2]), {x: -348, y: 212}, 12,
  {x: 500, y: 250});
const hitHorizon = rulerHitHandle(meta([persp2]), {x: 500, y: 214}, 12,
  {x: 500, y: 250});
const movedHorizon = rulerMoveHandle(meta([persp3]),
  {...hitHorizon, rulerId: 'p3', orig: persp3.points.map(p => ({...p}))},
  {x: 500, y: 260});
const movedVp = rulerMoveHandle(meta([persp2]), hitVp, {x: -200, y: 150});
const hitCenter = rulerHitHandle(meta([conc]), {x: 504, y: 248}, 12,
  {x: 500, y: 250});
const hitMiss = rulerHitHandle(meta([persp2]), {x: 500, y: 400}, 12,
  {x: 500, y: 250});

console.log(JSON.stringify({
  normAbsent, normFuture, normBad, manyCount: many.items.length,
  d1, d2, d3, cand1, cand2, cand3, candPar, candConc,
  candOff, candRulerOff, candStrength0,
  early, guidedRight, guidedRight2, lockRight: sRight.locked,
  guidedVert, lockVert: sVert.locked, freePt, freePt2, freeFlag: sFree.free,
  guidedHoriz, halfPt, zeroPt, offPt, tolSmallPt, tolFree: sTolSmall.free,
  parPt, concPt, lineEnd, sug, sugFlat, sugOrtho, sugFront,
  scaled, rotated, hitVp, hitHorizon, movedHorizon, movedVp,
  hitCenter, hitMiss,
}));
""")

    def test_normalize(self):
        r = self.r
        self.assertEqual(r["normAbsent"]["items"], [])
        self.assertEqual(r["normFuture"]["items"], [])
        bad = r["normBad"]
        self.assertEqual(len(bad["items"]), 1)
        self.assertEqual(len(bad["items"][0]["points"]), 3)
        self.assertEqual(bad["strength"], 100)
        self.assertEqual(bad["tolerance"], 2)
        self.assertEqual(bad["activeId"], "x")
        self.assertEqual(r["manyCount"], 12)

    def test_default_geometry(self):
        r = self.r
        self.assertEqual(len(r["d1"]["points"]), 1)
        self.assertEqual(r["d1"]["points"][0], {"x": 500, "y": 210})
        self.assertEqual([p["x"] for p in r["d2"]["points"]], [-350, 1350])
        self.assertEqual(len(r["d3"]["points"]), 3)
        self.assertLess(r["d3"]["points"][2]["y"], 0)

    def test_candidates(self):
        r = self.r
        self.assertEqual(r["cand1"], ["fuga 1", "horizontal", "vertical"])
        self.assertEqual(r["cand2"], ["fuga 1", "fuga 2", "vertical"])
        self.assertEqual(r["cand3"], ["fuga 1", "fuga 2", "fuga 3"])
        self.assertEqual(r["candPar"], ["paralela"])
        self.assertEqual(r["candConc"], ["concêntrica"])
        self.assertEqual(r["candOff"], [])
        self.assertEqual(r["candRulerOff"], [])
        self.assertEqual(r["candStrength0"], [])

    def test_stroke_follows_vanishing_point(self):
        r = self.r
        self.assertEqual(r["early"], {"x": 102, "y": 299})
        self.assertEqual(r["lockRight"]["label"], "fuga 2")
        # Colinear com início (100,300) e fuga (1350,210): produto vetorial ~0.
        for pt in (r["guidedRight"], r["guidedRight2"]):
            cross = ((pt["x"] - 100) * (210 - 300)
                     - (pt["y"] - 300) * (1350 - 100))
            self.assertAlmostEqual(cross, 0, delta=1.0)
        self.assertEqual(r["lockVert"]["label"], "vertical")
        self.assertAlmostEqual(r["guidedVert"]["x"], 100, delta=0.01)
        self.assertAlmostEqual(r["guidedHoriz"]["y"], 300, delta=0.01)
        # Ponta da linha reta cai na mesma reta da fuga.
        cross = ((r["lineEnd"]["x"] - 100) * (210 - 300)
                 - (r["lineEnd"]["y"] - 300) * (1350 - 100))
        self.assertAlmostEqual(cross, 0, delta=1.0)

    def test_free_and_disabled_are_normal(self):
        r = self.r
        self.assertTrue(r["freeFlag"])
        self.assertEqual(r["freePt"], {"x": 200, "y": 400})
        self.assertEqual(r["freePt2"], {"x": 400, "y": 260})
        self.assertEqual(r["zeroPt"], {"x": 400, "y": 260})
        self.assertEqual(r["offPt"], {"x": 400, "y": 260})
        self.assertTrue(r["tolFree"])
        self.assertEqual(r["tolSmallPt"], {"x": 400, "y": 260})

    def test_strength_blends(self):
        r = self.r
        half, full = r["halfPt"], r["guidedRight"]
        self.assertAlmostEqual(half["x"], (400 + full["x"]) / 2, delta=0.01)
        self.assertAlmostEqual(half["y"], (260 + full["y"]) / 2, delta=0.01)

    def test_parallel_and_concentric(self):
        import math
        r = self.r
        dx = r["parPt"]["x"] - 100
        dy = r["parPt"]["y"] - 300
        self.assertAlmostEqual(math.degrees(math.atan2(dy, dx)), -30,
                               delta=0.5)
        dist = math.hypot(r["concPt"]["x"] - 500, r["concPt"]["y"] - 250)
        self.assertAlmostEqual(dist, 100, delta=0.01)

    def test_suggest_from_guide3d(self):
        r = self.r
        self.assertEqual(len(r["sug"]["points"]), 3)
        # Fugas do horizonte compartilham o mesmo y (linha do horizonte).
        self.assertAlmostEqual(r["sug"]["points"][0]["y"],
                               r["sug"]["points"][1]["y"], delta=1.0)
        self.assertLess(r["sug"]["points"][0]["x"],
                        r["sug"]["points"][1]["x"])
        self.assertEqual(len(r["sugFlat"]["points"]), 2)
        self.assertIsNone(r["sugOrtho"])
        self.assertEqual(len(r["sugFront"]["points"]), 1)
        self.assertAlmostEqual(r["sugFront"]["points"][0]["x"], 500,
                               delta=1.0)

    def test_transform_and_handles(self):
        r = self.r
        self.assertEqual(r["scaled"]["items"][0]["points"][1],
                         {"x": 2700, "y": 420})
        self.assertAlmostEqual(r["rotated"]["items"][0]["angle"], 60,
                               delta=0.5)
        self.assertEqual(r["hitVp"]["handle"], "point")
        self.assertEqual(r["hitVp"]["index"], 0)
        self.assertEqual(r["hitHorizon"]["handle"], "horizon")
        pts = r["movedHorizon"]["items"][0]["points"]
        self.assertEqual([p["y"] for p in pts[:2]], [256, 256])
        self.assertEqual(pts[2]["y"], -450)  # 3ª fuga não acompanha
        self.assertEqual(r["movedVp"]["items"][0]["points"][0],
                         {"x": -200, "y": 150})
        self.assertEqual(r["hitCenter"]["handle"], "center")
        self.assertIsNone(r["hitMiss"])


class TestRulerWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")

    def test_panel_on_demand(self):
        for marker in ('id="ed-btn-rulers"', 'id="ed-ruler-bar"',
                       'id="ed-ruler-sel"', 'id="ed-ruler-strength"',
                       'id="ed-ruler-tolerance"', "edAddRuler(",
                       "edRulerFromGuide3D()", "Perspectiva 3 pontos"):
            self.assertIn(marker, self.html)
        self.assertIn("Réguas de Perspectiva", self.js)  # menu de contexto

    def test_stroke_paths_guided(self):
        # vetor, borracha vetorial, arte e raster passam pela guia;
        # Shift reto continua sem régua.
        self.assertGreaterEqual(self.js.count("rulerGuidePoint("), 8)
        self.assertGreaterEqual(self.js.count("rulerBeginStroke("), 4)
        self.assertIn("rulerLineEnd(state.rulers, state.shapeStart",
                      self.js)
        self.assertIn("drawRulerGuides(ctx, ox, oy, vpW, vpH)", self.js)

    def test_rulers_never_export(self):
        flat = extract_fn(self.js, "function flattenToCanvas")
        self.assertNotIn("ruler", flat.lower())
        thumb = extract_fn(self.js, "function pageThumbDataUrl")
        self.assertNotIn("ruler", thumb.lower())

    def test_persistence_wiring(self):
        self.assertIn("rulers: normalizeRulersMeta(p.rulers)", self.js)
        self.assertIn("normalizeRulersMeta(meta.rulers).items.length",
                      self.js)
        self.assertIn("syncRulersFromPage();", self.js)


class TestRulerBtpic(unittest.TestCase):
    def page(self, rulers=None):
        p = {"w": 100, "h": 80, "paper": "custom",
             "layers": [{"name": "Camada 1", "data_url": ""}]}
        if rulers is not None:
            p["rulers"] = rulers
        return {"format": "biazzitech-pic-v2", "version": 2, "pages": [p]}

    def test_old_file_without_rulers_opens(self):
        ok, err = btpic.validate_btpic(self.page())
        self.assertTrue(ok, err)
        self.assertEqual(btpic.normalize_rulers(None)["items"], [])

    def test_round_trip_normalize(self):
        raw = {"version": 1, "enabled": True, "show": False,
               "strength": 80, "tolerance": 25, "activeId": "p2",
               "items": [{"id": "p2", "kind": "perspective",
                          "points": [{"x": -35, "y": 42},
                                     {"x": 135, "y": 42}]},
                         {"id": "c", "kind": "concentric",
                          "center": {"x": 50, "y": 40}}]}
        norm = btpic.normalize_rulers(raw)
        self.assertEqual(norm["strength"], 80)
        self.assertFalse(norm["show"])
        self.assertEqual(norm["activeId"], "p2")
        self.assertEqual(norm["items"][0]["name"], "Perspectiva 2 pontos")
        ok, err = btpic.validate_btpic(self.page(norm))
        self.assertTrue(ok, err)

    def test_future_version_ignored_but_validation_flags(self):
        future = {"version": 99, "items": []}
        self.assertEqual(btpic.normalize_rulers(future)["items"], [])
        ok, err = btpic.validate_btpic(self.page(future))
        self.assertFalse(ok)
        self.assertIn("rulers.version", err)

    def test_invalid_rulers_rejected(self):
        for rulers in (
                {"version": 1, "items": [{"kind": "banana"}]},
                {"version": 1, "items": [{"kind": "perspective",
                                          "points": []}]},
                {"version": 1, "strength": 500, "items": []},
                {"version": 1, "items": [{"kind": "parallel"}] * 13}):
            ok, err = btpic.validate_btpic(self.page(rulers))
            self.assertFalse(ok, rulers)
            self.assertIn("ruler", err)


if __name__ == "__main__":
    unittest.main()

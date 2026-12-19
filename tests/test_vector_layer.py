#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 2.2: camada vetorial / Bézier editável (editor de imagens).

Lógica pura no node (normalização/tetos, amostragem Catmull-Rom ->
Bézier, contorno de largura variável, apagar trecho partindo o
traço, mover ponto, largura ponto/traço, recorte Junta/crop, SVG
com caminho real, menu de contexto, cache versionado), fiação do
editor (captura pincel/lápis/borracha com pressão/estabilizador/
simetria, persistência .btpic com fallback raster, máscara/
clipping/ajuste pelo cache raster, mesclar/PSD com aviso, guardas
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
    "function clampNum", "function normalizeHexColor", "function hexToRgb",
    "function isVectorLayer", "function vecRound",
    "function normalizeVectorPoint", "function normalizeVectorStroke",
    "function normalizeVector(", "function vectorPointCount",
    "function vectorStrokeBounds", "function vectorBounds",
    "function vecLerpColor", "function vecInterpPoint",
    "function vectorSampleStroke", "function vectorStrokeOutline",
    "function vectorCacheStale", "function vecDistToSegment",
    "function vectorHitPoint", "function vectorHitStroke",
    "function vectorEraseAt", "function vectorMovePoint",
    "function vectorScaleWidths", "function vectorDeletePoint",
    "function vectorTransformStrokes", "function vectorClipStrokes",
    "function escXml", "function vectorOutlineSvgPath",
    "function vectorStrokeSvg", "function vectorLayerSvg",
    "function layerContextMenuItems",
)


class TestVectorPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        consts = (
            "const VECTOR_MAX_STROKES = 2000;\n"
            "const VECTOR_MAX_POINTS = 200000;\n"
            "const VECTOR_MAX_POINTS_PER_STROKE = 20000;\n"
            "const state = { w: 200, h: 100 };\n"
        )
        fns = "\n".join(extract_fn(cls.js, m) for m in PURE_FNS)
        cls.r = run_node(consts + fns + """
const pt = (x, y, w, p, c, a) => [x, y, w == null ? 4 : w,
  p == null ? 1 : p, c || '#112233', a == null ? 1 : a];
const stroke = (points, extra) => Object.assign(
  {id: 's1', tool: 'pencil', smooth: true, color: '#112233', points}, extra || {});

// Normalização: objeto/array, limites, versão futura, tetos.
const norm = normalizeVector({version: 1, strokes: [
  {id: 'a', tool: 'brush', points: [
    {x: 1, y: 2, width: 9999, pressure: 5, color: '#ABC', alpha: -1},
    [10, 10, 4, 0.5, '#ff0000', 0.5],
    [10, 10, 4, 0.5, '#ff0000', 0.5],
    ['x', 1], null]},
  {points: []}, null, {points: [[5, 5]]}]});
const normFuture = normalizeVector({version: 99, strokes: []});
const normOld = normalizeVector(null);
const many = normalizeVector({version: 1, strokes: Array.from(
  {length: 2005}, (_, i) => ({id: 'm' + i, points: [[i, i, 2, 1, '#000000', 1]]}))});

// Amostragem Bézier: passa pelos nós, curva sai da polilinha.
const curve = stroke([pt(0, 50), pt(50, 50), pt(100, 0), pt(150, 50)]);
const sampled = vectorSampleStroke(curve, 2);
const straight = vectorSampleStroke(
  stroke([pt(0, 50), pt(50, 50), pt(100, 0)], {smooth: false}), 2);
const widthRamp = vectorSampleStroke(
  stroke([pt(0, 0, 2), pt(100, 0, 10)]), 10);
const colorRamp = vectorSampleStroke(
  stroke([pt(0, 0, 4, 1, '#000000'), pt(100, 0, 4, 1, '#ffffff')]), 50);

// Contorno: largura variável, ponto único vira disco.
const outline = vectorStrokeOutline(stroke([pt(10, 10, 4), pt(60, 10, 12)]));
const dot = vectorStrokeOutline(stroke([pt(20, 20, 10)]));

// Apagar trecho: parte o traço, não apaga inteiro; fora não muda.
const line = [stroke([pt(0, 50), pt(50, 50), pt(100, 50), pt(150, 50)])];
const erased = vectorEraseAt(line, 75, 50, 10);
const erasedMiss = vectorEraseAt(line, 75, 5, 3);
const erasedAll = vectorEraseAt(line, 75, 50, 500);

// Mover ponto / largura ponto e traço / apagar ponto.
const editable = [stroke([pt(0, 0, 4), pt(50, 0, 4), pt(100, 0, 4)])];
const moved = vectorMovePoint(editable, 0, 1, 50, 30);
const widePoint = vectorScaleWidths(editable, 0, 1, 2);
const wideStroke = vectorScaleWidths(editable, 0, null, 0.5);
const afterDelete = vectorDeletePoint(editable, 0, 1);
const afterDeleteLast = vectorDeletePoint([stroke([pt(1, 1)])], 0, 0);

// Hit test ponto/traço.
const hitPt = vectorHitPoint(editable, 51, 29, 5);
const hitStroke = vectorHitStroke(line, 75, 53, 5);
const hitMiss = vectorHitStroke(line, 75, 90, 5);

// Transformar (virar/escalar) e recortar (Junta/crop).
const flipped = vectorTransformStrokes(line, (x, y) => [200 - x, y], 1);
const scaled = vectorTransformStrokes(line, (x, y) => [x * 2, y * 2], 2);
const clippedLeft = vectorClipStrokes(line, {x: 0, y: 0, w: 100, h: 100});
const clippedRight = vectorClipStrokes(line, {x: 100, y: 0, w: 100, h: 100});
const clippedOut = vectorClipStrokes(line, {x: 300, y: 0, w: 50, h: 50});

// SVG: caminho Bézier preenchido, cor por ponto, escape.
const svg = vectorLayerSvg([curve]);
const svgVarying = vectorStrokeSvg(stroke(
  [pt(0, 0, 4, 1, '#000000', 1), pt(50, 0, 8, 1, '#ff0000', 0.5)]));
const svgDot = vectorStrokeSvg(stroke([pt(10, 10, 6)]));
const escaped = escXml('<a href="x">&');

// Cache versionado: válido não re-renderiza; versão/tamanho mudam.
const layer = {kind: 'vector', vector: {version: 1, strokes: []},
  canvas: {width: 200, height: 100}, _vecVer: 3, _vecCacheVer: 3};
const cacheFresh = vectorCacheStale(layer);
layer._vecVer = 4;
const cacheStale = vectorCacheStale(layer);
layer._vecCacheVer = 4; layer.canvas.width = 50;
const cacheResized = vectorCacheStale(layer);

// Menu de contexto: vetor tem editar/rasterizar; raster oferece criar.
const menuVec = layerContextMenuItems({idx: 1, count: 3, kind: 'vector',
  visible: true, canMask: true, canMergeDown: true, visibleCount: 3});
const menuRaster = layerContextMenuItems({idx: 0, count: 1, kind: 'raster',
  visible: true, canMask: true, visibleCount: 1});

console.log(JSON.stringify({
  norm, normFuture, normOld, manyCount: many.strokes.length,
  sampledCount: sampled.length,
  sampledFirst: sampled[0], sampledLast: sampled[sampled.length - 1],
  sampledHasNode: sampled.some(q => q.x === 100 && q.y === 0),
  sampledCurves: sampled.some(q => q.x > 50 && q.x < 100 && q.y > 1 && q.y < 49),
  straightOnLine: straight.every(q => q.x <= 50 ? q.y === 50 : true),
  widthRamp: widthRamp.map(q => Math.round(q.w * 10) / 10),
  colorMid: colorRamp[1] && colorRamp[1].c,
  outlineBounds: vectorBounds([stroke([pt(10, 10, 4), pt(60, 10, 12)])]),
  outlinePoints: outline.points.length,
  dotPoints: dot.points.length,
  erased: {changed: erased.changed, strokes: erased.strokes.length,
    ids: erased.strokes.map(s => s.id),
    ranges: erased.strokes.map(s => [s.points[0][0],
      s.points[s.points.length - 1][0]])},
  erasedMiss: {changed: erasedMiss.changed, strokes: erasedMiss.strokes.length},
  erasedAll: {changed: erasedAll.changed, strokes: erasedAll.strokes.length},
  moved, movedPoint: editable[0].points[1],
  widePoint, wideStroke,
  widths: editable[0].points.map(p => p[2]),
  afterDeletePoints: afterDelete[0].points.length,
  afterDeleteLast: afterDeleteLast.length,
  hitPt, hitStroke, hitMiss,
  flippedFirst: flipped[0].points[0],
  scaledFirst: scaled[0].points[0], scaledWidth: scaled[0].points[0][2],
  clippedLeft: clippedLeft.map(s => [s.points[0][0],
    s.points[s.points.length - 1][0]]),
  clippedRight: clippedRight.map(s => [s.points[0][0],
    s.points[s.points.length - 1][0]]),
  clippedOut: clippedOut.length,
  svgHasPath: svg.includes('<path'), svgHasBezier: svg.includes('C'),
  svgFill: svg.includes('fill="#112233"'),
  svgVaryingPaths: (svgVarying.match(/<path/g) || []).length,
  svgVaryingOpacity: svgVarying.includes('fill-opacity'),
  svgDotPath: svgDot.includes('<path'),
  escaped,
  cacheFresh, cacheStale, cacheResized,
  menuVec: menuVec.filter(i => i.id).map(i => i.id),
  menuRaster: menuRaster.filter(i => i.id).map(i => i.id),
  pointCount: vectorPointCount(line),
}));
""")

    def test_normalize_limits_and_future(self):
        r = self.r
        self.assertEqual(len(r["norm"]["strokes"]), 2)
        first = r["norm"]["strokes"][0]
        self.assertEqual(first["tool"], "brush")
        self.assertEqual(first["points"][0],
                         [1, 2, 512, 1, "#aabbcc", 0])
        # duplicado exato some; inválidos somem
        self.assertEqual(len(first["points"]), 2)
        self.assertIsNone(r["normFuture"])  # versão futura: fallback raster
        self.assertIsNone(r["normOld"])     # arquivo antigo sem vector
        self.assertEqual(r["manyCount"], 2000)  # teto de traços

    def test_bezier_sampling(self):
        r = self.r
        self.assertGreater(r["sampledCount"], 20)
        self.assertEqual((r["sampledFirst"]["x"], r["sampledFirst"]["y"]), (0, 50))
        self.assertEqual((r["sampledLast"]["x"], r["sampledLast"]["y"]), (150, 50))
        self.assertTrue(r["sampledHasNode"])   # curva passa pelos nós
        self.assertTrue(r["sampledCurves"])    # e suaviza entre eles
        self.assertTrue(r["straightOnLine"])  # smooth=false: polilinha
        self.assertEqual(r["widthRamp"][0], 2)
        self.assertEqual(r["widthRamp"][-1], 10)  # largura interpola
        self.assertIn(r["colorMid"], ("#7f7f7f", "#808080"))  # cor por ponto

    def test_outline_variable_width(self):
        r = self.r
        self.assertGreater(r["outlinePoints"], 10)
        self.assertEqual(r["dotPoints"], 16)
        b = r["outlineBounds"]
        self.assertLessEqual(b["x0"], 8)    # tampa esquerda (10 - 4/2 - 1)
        self.assertGreaterEqual(b["x1"], 67)  # tampa direita larga (60 + 12/2 + 1)

    def test_erase_segment_splits(self):
        r = self.r
        self.assertTrue(r["erased"]["changed"])
        self.assertEqual(r["erased"]["strokes"], 2)  # trecho fora, dois lados ficam
        left, right = r["erased"]["ranges"]
        self.assertEqual(left[0], 0)
        self.assertLess(left[1], 75)
        self.assertGreater(right[0], 75)
        self.assertEqual(right[1], 150)
        self.assertNotEqual(r["erased"]["ids"][0], r["erased"]["ids"][1])
        self.assertFalse(r["erasedMiss"]["changed"])
        self.assertEqual(r["erasedMiss"]["strokes"], 1)
        self.assertTrue(r["erasedAll"]["changed"])
        self.assertEqual(r["erasedAll"]["strokes"], 0)

    def test_move_width_delete_hit(self):
        r = self.r
        self.assertTrue(r["moved"])
        self.assertEqual(r["movedPoint"][:2], [50, 30])
        self.assertTrue(r["widePoint"])
        self.assertTrue(r["wideStroke"])
        # ponto 4 -> x2 = 8 -> traço x0.5 = 4; vizinhos 4 -> 2
        self.assertEqual(r["widths"], [2, 4, 2])
        self.assertEqual(r["afterDeletePoints"], 2)
        self.assertEqual(r["afterDeleteLast"], 0)
        self.assertEqual(r["hitPt"]["pointIdx"], 1)
        self.assertIsNotNone(r["hitStroke"])
        self.assertIsNone(r["hitMiss"])

    def test_transform_and_clip(self):
        r = self.r
        self.assertEqual(r["flippedFirst"][:2], [200, 50])
        self.assertEqual(r["scaledFirst"][:2], [0, 100])
        self.assertEqual(r["scaledWidth"], 8)
        self.assertEqual(r["clippedLeft"], [[0, 100]])   # corta na dobra
        self.assertEqual(r["clippedRight"], [[0, 50]])   # deslocado p/ página
        self.assertEqual(r["clippedOut"], 0)

    def test_svg_paths(self):
        r = self.r
        self.assertTrue(r["svgHasPath"])
        self.assertTrue(r["svgHasBezier"])  # C = Bézier cúbica
        self.assertTrue(r["svgFill"])
        self.assertGreater(r["svgVaryingPaths"], 1)  # cor por ponto: segmentos
        self.assertTrue(r["svgVaryingOpacity"])
        self.assertTrue(r["svgDotPath"])
        self.assertEqual(r["escaped"], "&lt;a href=&quot;x&quot;&gt;&amp;")

    def test_cache_versioned(self):
        self.assertFalse(self.r["cacheFresh"])   # cache válido: não re-renderiza
        self.assertTrue(self.r["cacheStale"])    # traço mudou
        self.assertTrue(self.r["cacheResized"])  # tamanho mudou

    def test_context_menu_items(self):
        self.assertIn("vector-edit", self.r["menuVec"])
        self.assertIn("vector-rasterize", self.r["menuVec"])
        self.assertIn("vector-add", self.r["menuVec"])
        self.assertIn("mask-add-white", self.r["menuVec"])  # máscara coerente
        self.assertIn("clip-toggle", self.r["menuVec"])     # clipping coerente
        self.assertIn("vector-add", self.r["menuRaster"])
        self.assertNotIn("vector-edit", self.r["menuRaster"])


class TestVectorWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")

    def test_capture_pressure_stabilizer_symmetry(self):
        js = self.js
        # captura com pressão mapeada + estabilizador + simetria + Shift
        self.assertIn("vecCapturePoint(sp0, state.tool)", js)
        self.assertIn("brushOpts(tool, state.size, col)", js)
        self.assertIn("sample.pointerType === 'pen'", js)
        self.assertIn("stabFinishPoints(state.lastPt)", js)
        self.assertIn("vecSymmetryPaths(state.vecStroke.points)", js)
        self.assertIn("commitVectorStroke()", js)
        self.assertIn("vecEraseAtPoint(l, sp0)", js)
        # guarda: ferramenta raster não dessincroniza o vetor
        self.assertIn("não viram vetor", js)
        # painel sob demanda, sem botão novo na toolbar de ferramentas
        self.assertIn('id="ed-vector-bar"', self.html)
        self.assertIn("edVectorPanelAction('point-wide')", self.html)
        self.assertNotIn('data-tool="vector"', self.html)

    def test_persistence_fallback_raster(self):
        js = self.js
        self.assertIn("vector: isVectorLayer(l) ? normalizeVector(l.vector) : null", js)
        self.assertIn("ensureVectorRaster(l), ensureLinkedRaster(l), l.canvas.toDataURL('image/png')", js)
        self.assertIn("const _vec = (!_adj && !nl.isGroup) ? normalizeVector(ld.vector) : null", js)
        self.assertIn("if (ld.data_url) nl._vecCacheVer = 1", js)  # lazy
        self.assertIn("isVectorLayer(l) || l.mask", js)  # needsBtpic

    def test_mask_clip_adjustment_via_raster_cache(self):
        js = self.js
        # maskedCanvas garante o cache antes de máscara/clipping/compositor
        self.assertIn("if (l && isVectorLayer(l)) ensureVectorRaster(l);", js)
        # aplicar máscara bloqueado com explicação (dessincronizaria)
        self.assertIn("Aplicar a máscara queimaria o alfa", js)
        # ajuste acima compõe sobre o canvas-cache (composeLayersToCanvas)
        self.assertIn("maskedCanvas(l)", js)

    def test_merge_psd_svg_warnings(self):
        js = self.js
        self.assertIn("Mesclar rasteriza a camada vetorial", js)
        self.assertIn("Mesclar rasteriza a(s) camada(s) vetorial(is)", js)
        self.assertIn("(vetor rasterizado)", js)
        self.assertIn("buildVectorDocumentSvg", js)
        self.assertIn("caminhos vetoriais reais", js)
        self.assertIn('id="ed-vec-mode-vector"', self.html)

    def test_undo_snapshot_and_transforms(self):
        js = self.js
        self.assertIn("copy.vector = JSON.parse(JSON.stringify(l.vector))", js)
        self.assertIn("vectorClipStrokes(jl.vector.strokes, box)", js)  # Junta
        self.assertIn("vectorTransformStrokes(l.vector.strokes", js)    # virar/resize
        self.assertIn("cancelVectorStroke()", js)                       # Esc/toque


class TestVectorBtpic(unittest.TestCase):
    def _doc(self, layer):
        return {"format": "biazzitech-pic-v2", "version": 2, "pages": [
            {"w": 100, "h": 80, "paper": "custom", "layers": [layer]}]}

    def test_validate_and_normalize_round_trip(self):
        layer = {"name": "Vetor 1", "kind": "vector",
                 "data_url": "data:image/png;base64,AAAA",
                 "vector": {"version": 1, "strokes": [
                     {"id": "a", "tool": "brush", "smooth": True,
                      "color": "#112233",
                      "points": [[1, 2, 4, 0.5, "#112233", 1],
                                 [50, 20, 8, 1, "#ff0000", 0.5]]}]}}
        ok, err = btpic.validate_btpic(self._doc(layer))
        self.assertTrue(ok, err)
        norm = btpic.normalize_vector(layer["vector"])
        self.assertEqual(norm["version"], 1)
        self.assertEqual(norm["strokes"][0]["points"][1],
                         [50.0, 20.0, 8.0, 1.0, "#ff0000", 0.5])

    def test_old_file_and_future_version(self):
        # arquivo antigo sem vector abre igual
        ok, err = btpic.validate_btpic(self._doc(
            {"name": "Camada 1", "data_url": "data:image/png;base64,AAAA"}))
        self.assertTrue(ok, err)
        self.assertIsNone(btpic.normalize_vector(None))
        # versão futura: validação aponta; normalize devolve None
        # (editor mantém o raster do data_url)
        future = {"version": 99, "strokes": []}
        ok, err = btpic.validate_btpic(self._doc(
            {"name": "Vetor", "kind": "vector", "vector": future}))
        self.assertFalse(ok)
        self.assertIn("vector.version", err)
        self.assertIsNone(btpic.normalize_vector(future))

    def test_caps(self):
        big = {"version": 1, "strokes": [
            {"points": [[1, 1, 2, 1, "#000000", 1]] * 20001}]}
        ok, err = btpic.validate_btpic(self._doc(
            {"name": "Vetor", "kind": "vector", "vector": big}))
        self.assertFalse(ok)
        norm = btpic.normalize_vector({"version": 1, "strokes": [
            {"points": [[i, i % 50, 2, 1, "#000000", 1]
                        for i in range(25000)]}]})
        self.assertLessEqual(len(norm["strokes"][0]["points"]),
                             btpic.VECTOR_MAX_POINTS_PER_STROKE)


if __name__ == "__main__":
    unittest.main()

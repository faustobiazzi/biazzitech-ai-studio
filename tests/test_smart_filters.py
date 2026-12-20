#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 5.1: filtros e efeitos + filtro inteligente (editor de imagens).

Lógica pura no node (gaussiano separável confere com convolução 2D de
referência, cancelar não grava nem muta a entrada, prévia reduzida
fiel com parâmetros escalados, força = opacidade x máscara x recorte
x seleção, os 11 filtros procedurais), validação/normalização .btpic
com parâmetros + raster de reserva (arquivo antigo abre igual,
inválido/futuro cai para o raster) e fiação do editor (galeria sob
demanda sem toolbar nova, compositor sobre vinculada/ajuste,
mesclar/Junta/PSD/SVG, ações/macros).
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
                             encoding="utf-8", timeout=60)
        if out.returncode != 0:
            raise AssertionError(out.stderr)
        return json.loads(out.stdout)
    finally:
        os.unlink(path)


PURE_FNS = (
    "function maskValue", "function clampNum", "function normalizeHexColor",
    "function hexToRgb", "function rgbToHsl", "function hslToRgb",
    "function luminance255", "function blendAdjustmentPixel",
    "function posterizeLut", "function adjustmentPreviewScale",
    "function isSmartFilterLayer", "function normalizeSmartFilter",
    "function filterDefaults", "function scaledSmartFilter",
    "function filterPreviewScale", "function gaussianKernel",
    "function filterNoiseHash", "function transformSmartFilterParams",
    "function createFilterJob", "function applyFilterRgba",
    "function layerContextMenuItems",
)


class TestFilterPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        start = cls.js.index("const FILTER_TYPES")
        end = cls.js.index("function isSmartFilterLayer")
        consts = cls.js[start:end]
        blend_consts = cls.js[cls.js.index("const BLEND_MODES"):
                              cls.js.index("function layerNeedsPixelComposite")]
        fns = blend_consts + "\n" + "\n".join(
            extract_fn(cls.js, m) for m in PURE_FNS +
            ("function dissolveHash", "function blendModePixel"))
        cls.r = run_node(consts + fns + r"""
const F = (type, params) => ({type, params: params || {}});
const mk = (w, h, fn) => {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const [r, g, b, al] = fn(x, y);
    a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = al;
  }
  return a;
};
// Impulso branco: alfa espalha como kernel^2 (separável), soma ~255.
const W = 21, H = 21;
const impulse = mk(W, H, (x, y) =>
  x === 10 && y === 10 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
const g1 = applyFilterRgba(impulse, W, H, F('gaussian', {radius: 1}));
const ci = (10 * W + 10) * 4;
let alphaSum = 0;
for (let i = 3; i < g1.length; i += 4) alphaSum += g1[i];
const kern = gaussianKernel(1);
// Referência: convolução 2D ingênua em imagem opaca pseudoaleatória.
const RW = 17, RH = 13;
const rnd = mk(RW, RH, (x, y) => [
  Math.round(filterNoiseHash(x, y, 7, 0) * 255),
  Math.round(filterNoiseHash(x, y, 7, 1) * 255),
  Math.round(filterNoiseHash(x, y, 7, 2) * 255), 255]);
const sep = applyFilterRgba(rnd, RW, RH, F('gaussian', {radius: 1.6}));
const k2 = gaussianKernel(1.6);
let maxDiff = 0;
for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
  for (let c = 0; c < 3; c++) {
    let acc = 0;
    for (let dy = -k2.radius; dy <= k2.radius; dy++) {
      for (let dx = -k2.radius; dx <= k2.radius; dx++) {
        const xx = Math.max(0, Math.min(RW - 1, x + dx));
        const yy = Math.max(0, Math.min(RH - 1, y + dy));
        acc += rnd[(yy * RW + xx) * 4 + c] *
          k2.weights[dx + k2.radius] * k2.weights[dy + k2.radius];
      }
    }
    maxDiff = Math.max(maxDiff,
      Math.abs(acc - sep[(y * RW + x) * 4 + c]));
  }
}
// Constante opaca não muda; preto transparente não vaza no vermelho.
const flat = applyFilterRgba(mk(9, 9, () => [80, 120, 160, 255]),
  9, 9, F('gaussian', {radius: 3}));
const half = applyFilterRgba(
  mk(20, 5, x => x < 10 ? [255, 0, 0, 255] : [0, 0, 0, 0]),
  20, 5, F('gaussian', {radius: 2}));
const edgePx = (2 * 20 + 10) * 4;
// Cancelar: job parcial e onProgress=false não gravam nem mutam.
const srcCopy = new Uint8ClampedArray(rnd);
const bigJobSrc = mk(800, 600, x => [x % 256, 80, 160, 255]);
const job = createFilterJob(bigJobSrc, 800, 600, F('gaussian', {radius: 2}));
const stepsBefore = job.totalSteps;
job.step();
const progMid = job.progress;
job.cancel();
const cancelResult = job.result();
const progCancel = applyFilterRgba(rnd, RW, RH,
  F('oil', {radius: 4}), {onProgress: () => false});
const inputIntact = rnd.every((v, i) => v === srcCopy[i]);
const progresses = [];
applyFilterRgba(rnd, RW, RH, F('gaussian', {radius: 2}),
  {onProgress: p => { progresses.push(p); return true; }});
// Força: seleção/máscara/recorte zerados = original exato; opacidade 0 idem.
const grad = mk(16, 16, x => [x * 16, 40, 200, 255]);
const selHalf = new Uint8Array(16 * 16);
for (let y = 0; y < 16; y++) for (let x = 8; x < 16; x++) selHalf[y * 16 + x] = 255;
const selOut = applyFilterRgba(grad, 16, 16, F('gaussian', {radius: 3}),
  {selectionAlpha: selHalf});
let outsideIntact = true;
for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) {
  const i = (y * 16 + x) * 4;
  if (selOut[i] !== grad[i] || selOut[i + 2] !== grad[i + 2]) outsideIntact = false;
}
const maskZero = new Uint8ClampedArray(16 * 16 * 4);
for (let i = 3; i < maskZero.length; i += 4) maskZero[i] = 255;
const maskOut = applyFilterRgba(grad, 16, 16, F('posterize', {levels: 2}),
  {maskRgba: maskZero});
const clipOut = applyFilterRgba(grad, 16, 16, F('posterize', {levels: 2}),
  {clipAlpha: new Uint8Array(16 * 16)});
const op0 = applyFilterRgba(grad, 16, 16, F('posterize', {levels: 2}),
  {opacity: 0});
const sameAsGrad = a => a.every((v, i) => v === grad[i]);
// Prévia fiel: filtrar em 64 e reduzir ~ filtrar reduzido com escala.
const big = mk(64, 64, (x, y) => {
  const d = Math.hypot(x - 32, y - 32);
  return d < 18 ? [230, 60, 40, 255] : [30, 60, 140, 255];
});
const down = (a, w, h, f) => {
  const ow = w / f, oh = h / f;
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) {
        acc += a[((y * f + dy) * w + x * f + dx) * 4 + c];
      }
      out[(y * ow + x) * 4 + c] = acc / (f * f);
    }
  }
  return out;
};
const fullThenDown = down(
  applyFilterRgba(big, 64, 64, F('gaussian', {radius: 4})), 64, 64, 4);
const downThenPreview = applyFilterRgba(down(big, 64, 64, 4), 16, 16,
  F('gaussian', {radius: 4}), {scale: 0.25});
let previewDiff = 0;
for (let i = 0; i < fullThenDown.length; i++) {
  previewDiff += Math.abs(fullThenDown[i] - downThenPreview[i]);
}
previewDiff /= fullThenDown.length;
// Os demais filtros: comportamento mínimo de cada um.
const step = mk(24, 8, x => x < 12 ? [40, 40, 40, 255] : [210, 210, 210, 255]);
const sharp = applyFilterRgba(step, 24, 8, F('sharpen', {amount: 150, radius: 2}));
const motion = applyFilterRgba(
  mk(31, 7, (x, y) => x === 15 && y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 255]),
  31, 7, F('motion', {distance: 20, angle: 0}));
const radial = applyFilterRgba(big, 64, 64,
  F('radial', {amount: 24, mode: 'zoom', centerX: 50, centerY: 50}));
const noiseA = applyFilterRgba(mk(16, 16, () => [128, 128, 128, 255]),
  16, 16, F('noise', {amount: 40, mono: true, seed: 3}));
const noiseB = applyFilterRgba(mk(16, 16, () => [128, 128, 128, 255]),
  16, 16, F('noise', {amount: 40, mono: true, seed: 3}));
const noiseC = applyFilterRgba(mk(16, 16, () => [128, 128, 128, 255]),
  16, 16, F('noise', {amount: 40, mono: true, seed: 4}));
const pix = applyFilterRgba(mk(8, 8, x => [x * 30, 0, 0, 255]),
  8, 8, F('pixelate', {size: 4}));
const flare = applyFilterRgba(mk(40, 40, () => [0, 0, 0, 0]),
  40, 40, F('lens-flare', {x: 50, y: 50, intensity: 120, size: 100}));
const water = applyFilterRgba(big, 64, 64, F('watercolor', {}));
const oil = applyFilterRgba(big, 64, 64, F('oil', {}));
const post = applyFilterRgba(mk(4, 1, x => [x * 80, x * 80, x * 80, 255]),
  4, 1, F('posterize', {levels: 2}));
const halfWhite = applyFilterRgba(mk(20, 20, () => [255, 255, 255, 255]),
  20, 20, F('halftone', {size: 8, angle: 15}));
const halfGray = applyFilterRgba(mk(40, 40, () => [128, 128, 128, 255]),
  40, 40, F('halftone', {size: 8, angle: 15}));
let halfMin = 255, halfMax = 0;
for (let i = 0; i < halfGray.length; i += 4) {
  halfMin = Math.min(halfMin, halfGray[i]);
  halfMax = Math.max(halfMax, halfGray[i]);
}
const menuSmart = layerContextMenuItems(
  {idx: 1, count: 3, kind: 'smartfilter', visible: true}).map(i => i.id);
const menuRaster = layerContextMenuItems(
  {idx: 0, count: 2, kind: 'raster', visible: true}).map(i => i.id);
console.log(JSON.stringify({
  types: Object.keys(FILTER_TYPES),
  kernelSum: kern.weights.reduce((a, b) => a + b, 0),
  centerAlpha: g1[ci + 3],
  centerExpected: Math.round(255 * kern.weights[3] * kern.weights[3]),
  rightAlpha: g1[ci + 4 + 3],
  diagAlpha: g1[ci + 4 * W + 4 + 3],
  alphaSum, maxDiff,
  flatPx: [...flat.slice(0, 4)],
  edgeR: half[edgePx], edgeG: half[edgePx + 1], edgeA: half[edgePx + 3],
  stepsBefore, progMid, cancelResult, progCancel, inputIntact,
  progLast: progresses[progresses.length - 1],
  progMono: progresses.every((p, i) => i === 0 || p >= progresses[i - 1]),
  outsideIntact,
  insideChanged: selOut[(8 * 16 + 12) * 4] !== grad[(8 * 16 + 12) * 4],
  maskSame: sameAsGrad(maskOut), clipSame: sameAsGrad(clipOut),
  op0Same: sameAsGrad(op0), previewDiff,
  scaledRadius: scaledSmartFilter(F('gaussian', {radius: 20}), 0.25).params.radius,
  previewScaleSmall: filterPreviewScale(4000, 3000),
  sharpDark: sharp[(4 * 24 + 11) * 4], sharpLight: sharp[(4 * 24 + 12) * 4],
  motionSpread: motion[(3 * 31 + 8) * 4], motionFar: motion[(3 * 31 + 1) * 4],
  radialChanged: radial.some((v, i) => v !== big[i]),
  noiseDeterministic: noiseA.every((v, i) => v === noiseB[i]),
  noiseSeedDiff: noiseA.some((v, i) => v !== noiseC[i]),
  noiseMono: noiseA[0] === noiseA[1] && noiseA[1] === noiseA[2],
  noiseAlpha: noiseA[3],
  pixBlock: [pix[0], pix[3 * 4], pix[4 * 4]],
  flareCenter: [...flare.slice((20 * 40 + 20) * 4, (20 * 40 + 20) * 4 + 4)],
  waterChanged: water.some((v, i) => v !== big[i]),
  oilChanged: oil.some((v, i) => v !== big[i]),
  postVals: [post[0], post[4], post[8], post[12]],
  halfWhiteMin: Math.min(...[...halfWhite].filter((_, i) => i % 4 === 0)),
  halfMin, halfMax,
  normClamp: normalizeSmartFilter(F('gaussian', {radius: 999})).params.radius,
  normUnknown: normalizeSmartFilter(F('nope', {})),
  normFuture: normalizeSmartFilter({version: 2, type: 'gaussian', params: {}}),
  normDefaults: filterDefaults('lens-flare'),
  flipMotion: transformSmartFilterParams(
    F('motion', {distance: 10, angle: 30}), 'flip-h').params.angle,
  rotateFlare: transformSmartFilterParams(
    F('lens-flare', {x: 70, y: 30}), 'rotate-cw').params,
  cropRadial: transformSmartFilterParams(
    F('radial', {centerX: 50, centerY: 50}), 'crop',
    {w: 100, h: 100, x: 25, y: 0, nw: 50, nh: 100}).params,
  isSmart: isSmartFilterLayer({kind: 'smartfilter',
    smartFilter: {type: 'oil', params: {}}}),
  menuSmart, menuRaster,
}));
""")

    def test_gaussian_reference(self):
        r = self.r
        self.assertAlmostEqual(r["kernelSum"], 1.0, places=6)
        self.assertLessEqual(abs(r["centerAlpha"] - r["centerExpected"]), 1)
        self.assertGreater(r["centerAlpha"], r["rightAlpha"])
        self.assertGreater(r["rightAlpha"], r["diagAlpha"])
        self.assertGreater(r["alphaSum"], 240)
        self.assertLessEqual(r["alphaSum"], 255)
        # Separável confere com a convolução 2D ingênua (arredondamento).
        self.assertLessEqual(r["maxDiff"], 2)
        self.assertEqual(r["flatPx"], [80, 120, 160, 255])
        # Premultiplicado: borda do vermelho não escurece com o preto
        # transparente vizinho.
        self.assertGreater(r["edgeR"], 240)
        self.assertEqual(r["edgeG"], 0)
        self.assertTrue(0 < r["edgeA"] < 255)

    def test_cancel_and_progress(self):
        r = self.r
        self.assertGreater(r["stepsBefore"], 1)
        self.assertTrue(0 < r["progMid"] < 1)
        self.assertIsNone(r["cancelResult"])
        self.assertIsNone(r["progCancel"])
        self.assertTrue(r["inputIntact"])  # cancelar não grava/muta
        self.assertEqual(r["progLast"], 1)
        self.assertTrue(r["progMono"])

    def test_strength_mask_clip_selection(self):
        r = self.r
        self.assertTrue(r["outsideIntact"])  # fora da seleção: exato
        self.assertTrue(r["insideChanged"])
        self.assertTrue(r["maskSame"])
        self.assertTrue(r["clipSame"])
        self.assertTrue(r["op0Same"])

    def test_preview_faithful_and_scaled(self):
        r = self.r
        self.assertEqual(r["scaledRadius"], 5)
        self.assertLess(r["previewScaleSmall"], 0.25)
        # Prévia reduzida com parâmetro escalado aproxima o resultado
        # cheio reduzido (erro médio pequeno por canal).
        self.assertLess(r["previewDiff"], 10)

    def test_each_filter(self):
        r = self.r
        self.assertEqual(r["types"], [
            "gaussian", "motion", "radial", "sharpen", "noise",
            "pixelate", "lens-flare", "watercolor", "oil",
            "posterize", "halftone"])
        self.assertLess(r["sharpDark"], 40)      # overshoot escuro
        self.assertGreater(r["sharpLight"], 210)  # overshoot claro
        self.assertGreater(r["motionSpread"], 0)
        self.assertEqual(r["motionFar"], 0)
        self.assertTrue(r["radialChanged"])
        self.assertTrue(r["noiseDeterministic"])
        self.assertTrue(r["noiseSeedDiff"])
        self.assertTrue(r["noiseMono"])
        self.assertEqual(r["noiseAlpha"], 255)
        self.assertEqual(r["pixBlock"][0], r["pixBlock"][1])  # bloco igual
        self.assertNotEqual(r["pixBlock"][1], r["pixBlock"][2])
        self.assertGreater(r["flareCenter"][0], 150)
        self.assertGreater(r["flareCenter"][3], 150)  # pinta no transparente
        self.assertTrue(r["waterChanged"])
        self.assertTrue(r["oilChanged"])
        self.assertEqual(r["postVals"], [0, 0, 255, 255])
        self.assertGreater(r["halfWhiteMin"], 240)  # branco continua branco
        self.assertLess(r["halfMin"], 60)           # cinza vira ponto
        self.assertGreater(r["halfMax"], 200)

    def test_normalize_transform_menu(self):
        r = self.r
        self.assertEqual(r["normClamp"], 100)
        self.assertIsNone(r["normUnknown"])
        self.assertIsNone(r["normFuture"])
        self.assertEqual(r["normDefaults"]["color"], "#fff2cc")
        self.assertEqual(r["flipMotion"], 150)
        self.assertEqual(r["rotateFlare"]["x"], 70)
        self.assertEqual(r["rotateFlare"]["y"], 70)
        self.assertEqual(r["cropRadial"]["centerX"], 50)
        self.assertTrue(r["isSmart"])
        self.assertIn("edit-smartfilter", r["menuSmart"])
        self.assertIn("filter-gallery", r["menuSmart"])
        self.assertIn("filter-gallery", r["menuRaster"])


class TestSmartFilterBtpic(unittest.TestCase):
    def test_normalize_mirror_defaults(self):
        for ftype in btpic.SMART_FILTER_TYPES:
            norm = btpic.normalize_smart_filter({"type": ftype, "params": {}})
            self.assertEqual(norm["version"], 1)
            self.assertEqual(norm["type"], ftype)
        self.assertEqual(
            btpic.normalize_smart_filter(
                {"type": "gaussian", "params": {"radius": 999}})["params"],
            {"radius": 100})
        self.assertIsNone(btpic.normalize_smart_filter({"type": "nope"}))
        self.assertIsNone(btpic.normalize_smart_filter(
            {"version": 2, "type": "gaussian", "params": {}}))
        self.assertIsNone(btpic.normalize_smart_filter(None))
        flare = btpic.normalize_smart_filter(
            {"type": "lens-flare", "params": {"color": "lixo"}})
        self.assertEqual(flare["params"]["color"], "#fff2cc")

    def test_validate_roundtrip_and_old_file(self):
        doc = {"format": "biazzitech-pic-v2", "version": 2, "pages": [{
            "w": 8, "h": 8, "layers": [
                {"name": "Base", "data_url": "data:image/png;base64,x"},
                {"name": "Gaussiano 1", "kind": "smartfilter",
                 "smartFilter": {"version": 1, "type": "gaussian",
                                 "params": {"radius": 4}},
                 "clipToBelow": True, "maskEnabled": True,
                 "mask_data_url": "data:image/png;base64,y",
                 "data_url": "data:image/png;base64,reserva"},
            ]}]}
        ok, err = btpic.validate_btpic(doc)
        self.assertTrue(ok, err)
        # Arquivo antigo sem smartFilter abre igual.
        old = {"format": "biazzitech-pic-v1", "w": 4, "h": 4,
               "layers": [{"name": "Camada 1", "data_url": ""}]}
        self.assertEqual(btpic.validate_btpic(old), (True, ""))
        for bad in ({"version": 2, "type": "gaussian", "params": {}},
                    {"version": 1, "type": "desconhecido", "params": {}},
                    {"version": 1, "type": "gaussian", "params": []},
                    "texto"):
            doc["pages"][0]["layers"][1]["smartFilter"] = bad
            ok, err = btpic.validate_btpic(doc)
            self.assertFalse(ok, bad)
            self.assertIn("smartFilter", err)


class TestSmartFilterWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.css = load("ui/studio.css")

    def test_compositor_and_persistence(self):
        js = self.js
        # Compositor transforma o composto abaixo (vinculada/ajuste
        # inclusos) e o trecho recortado sem vazar o fundo.
        self.assertIn("if (isSmartFilterLayer(l)) {", js)
        self.assertIn("Delta premultiplicado do trecho", js)
        self.assertIn("stackHasAdjustment", js)
        self.assertIn("isSmartFilterLayer(layers[end - 1])", js)
        # .btpic: parâmetros + raster de reserva atualizado ao salvar.
        self.assertIn("smartFilter: isSmartFilterLayer(l)", js)
        self.assertIn("refreshSmartFilterFallbacks(layers, w, h)", js)
        self.assertIn("l.kind = 'smartfilter';", js)
        # Carga: válido vira reeditável; inválido/futuro segue raster.
        self.assertIn("normalizeSmartFilter(ld.smartFilter)", js)
        self.assertIn("segue\n      // como raster do data_url", js)
        # Snapshot/duplicar/redimensionar preservam parâmetros.
        self.assertIn("copy.smartFilter = JSON.parse", js)
        self.assertIn("nl.smartFilter = normalizeSmartFilter(nl.smartFilter)", js)

    def test_gallery_ui_no_new_toolbar(self):
        js, html, css = self.js, self.html, self.css
        self.assertIn("window.edOpenFilterGallery", js)
        self.assertIn("window.edEditSmartFilter", js)
        self.assertIn("FILTER_THUMB_CACHE_MAX = 32", js)  # cache com teto
        self.assertIn("Aplicação do filtro cancelada — nada foi gravado", js)
        self.assertIn("progressLabel.textContent = 'Aplicando '", js)
        self.assertIn("Filtro inteligente reeditável acima", js)
        self.assertIn("Só dentro da seleção (alfa/feather respeitado)", js)
        self.assertIn("Limitar pela máscara da camada", js)
        self.assertIn("add(criar, '🪄+ Filtro'", js)  # ações da camada
        self.assertIn("case 'filter-gallery':", js)  # menu de contexto
        # Entrada no modal Filtros & Cores existente, sem botão novo
        # na ribbon: a galeria só é chamada de dentro do overlay.
        overlay = html[html.index('id="ed-filters-overlay"'):]
        overlay = overlay[:overlay.index("<!-- SUB-ABA")]
        self.assertIn("edOpenFilterGallery()", overlay)
        ribbon = html[html.index('id="ed-rib-colors"'):]
        ribbon = ribbon[:ribbon.index('id="ed-rib-transform"')]
        self.assertNotIn("edOpenFilterGallery", ribbon)
        self.assertIn(".ed-filter-grid", css)
        self.assertIn(".ed-filter-progress-fill", css)

    def test_guards_merge_junta_exports_actions(self):
        js = self.js
        self.assertIn("Mesclar com a de baixo não vale para ajuste/filtro inteligente", js)
        self.assertIn("Junta ainda não atravessa filtro inteligente", js)
        self.assertIn("psdSmartFilterPayload", js)
        self.assertIn("(filtro inteligente rasterizado)", js)
        self.assertIn("rasterized.push(l.name + ' (filtro inteligente)')", js)
        self.assertIn("filter_effect: { label: 'Filtro e efeito 🪄 (galeria)'", js)
        self.assertIn("case 'filter_effect': {", js)
        self.assertIn("actRecord('filter_effect'", js)
        # Pintar/inverter/remover fundo recusam com explicação.
        self.assertIn("Filtro inteligente não tem pixels próprios", js)
        self.assertIn("use ajuste ◐ Inverter acima dele", js)
        # Virar/girar/recortar levam os parâmetros junto.
        self.assertIn("transformSmartFilterParams(\n        sl.smartFilter", js)
        self.assertIn("'rotate-cw' : 'rotate-ccw'", js)
        self.assertIn("transformSmartFilterParams(l.smartFilter, 'crop'", js)


if __name__ == "__main__":
    unittest.main()

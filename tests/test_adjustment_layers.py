#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 1.2: camadas de ajuste não destrutivas (editor de imagens).

Lógica pura no node (LUTs de referência, máscara/clipping/opacidade/
blend na aplicação, histograma, chave de trecho do cache, menu),
fiação do editor (persistência .btpic, compositor no palco/achatado/
spread, diálogo com prévia reduzida, mesclar/Junta), validação .btpic
e PSD (importar Inverter/Posterizar editáveis; demais pelo raster
cacheado; exportar rasterizado com aviso no cliente).
"""
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests"))
import _env  # noqa: F401
import btpic
import psd_decode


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
    "function maskValue", "function maskCacheEvictions",
    "function isAdjustmentLayer", "function clampNum",
    "function normalizeCurvePoints", "function normalizeLevelsChannel",
    "function normalizeHexColor", "function normalizeAdjustment",
    "function adjustmentDefaults", "function curveLut",
    "function levelsLut", "function posterizeLut",
    "function composeLuts", "function buildAdjustmentLuts",
    "function hexToRgb", "function gradientMapLut",
    "function rgbToHsl", "function hslToRgb",
    "function luminance255", "function adjustmentPixel",
    "function blendAdjustmentPixel", "function applyAdjustmentRgba",
    "function histogramRgba", "function adjustmentPreviewScale",
    "function adjustmentSegmentKey", "function layerContextMenuItems",
    "function isSmartFilterLayer", "function normalizeSmartFilter",
)


class TestAdjustmentPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        start = cls.js.index("const ADJUSTMENT_TYPES")
        end = cls.js.index("function isAdjustmentLayer")
        consts = cls.js[start:end]
        # Fase 5.1: a chave do trecho também cobre filtro inteligente.
        fstart = cls.js.index("const FILTER_TYPES")
        fend = cls.js.index("function isSmartFilterLayer")
        consts += "\n" + cls.js[fstart:fend]
        blend_consts = cls.js[cls.js.index("const BLEND_MODES"):
                              cls.js.index("function layerNeedsPixelComposite")]
        fns = blend_consts + "\n" + "\n".join(
            extract_fn(cls.js, m) for m in PURE_FNS +
            ("function dissolveHash", "function blendModePixel"))
        cls.r = run_node(consts + fns + """
const adj = (type, params) => ({type, params: params || {}});
const lutOf = a => { const l = buildAdjustmentLuts(a);
  return l ? {r: [...l.r], g: [...l.g], b: [...l.b]} : null; };
const inv = lutOf(adj('invert'));
const post = lutOf(adj('posterize', {levels: 4}));
const lev = lutOf(adj('levels', {channels: {rgb:
  {inBlack: 50, inWhite: 200, gamma: 1, outBlack: 0, outWhite: 255}}}));
const levGamma = levelsLut({inBlack: 0, inWhite: 255, gamma: 2,
  outBlack: 0, outWhite: 255});
const curveId = curveLut([[0,0],[255,255]]);
const curveMid = curveLut([[0,0],[128,192],[255,255]]);
let curveMono = true;
for (let i = 1; i < 256; i++) if (curveMid[i] < curveMid[i-1]) curveMono = false;
const curveChan = lutOf(adj('curves', {points:
  {rgb: [[0,0],[255,255]], r: [[0,255],[255,0]]}}));
const px = (a, r, g, b) => adjustmentPixel(a, r, g, b, null, null);
const rgba = () => new Uint8ClampedArray(
  [10,20,30,255, 200,100,50,255, 0,0,0,0]);
const invFull = applyAdjustmentRgba(rgba(), adj('invert'));
const invHalf = applyAdjustmentRgba(rgba(), adj('invert'), {opacity: 0.5});
const maskBW = new Uint8ClampedArray(
  [0,0,0,255, 255,255,255,255, 255,255,255,255]);
const invMask = applyAdjustmentRgba(rgba(), adj('invert'), {maskRgba: maskBW});
const invClip = applyAdjustmentRgba(rgba(), adj('invert'),
  {clipAlpha: new Uint8Array([0, 255, 255])});
const invClipHalf = applyAdjustmentRgba(rgba(), adj('invert'),
  {clipAlpha: new Uint8Array([128, 0, 0])});
const mulBlend = applyAdjustmentRgba(
  new Uint8ClampedArray([128,128,128,255]), adj('invert'), {blend: 'multiply'});
const hist = histogramRgba(new Uint8ClampedArray(
  [255,0,0,255, 255,0,0,255, 0,0,255,0]));
const layers = [
  {id: 'a', visible: true, opacity: 1, _pixVer: 3},
  {id: 'b', kind: 'adjustment', visible: true, opacity: 1,
   adjustment: adj('posterize', {levels: 4})},
  {id: 'c', visible: true, opacity: 1}];
const key1 = adjustmentSegmentKey(layers, 2, 10, 10, 'stage');
const keySame = adjustmentSegmentKey(layers, 2, 10, 10, 'stage');
layers[1].adjustment.params.levels = 8;
const keyParam = adjustmentSegmentKey(layers, 2, 10, 10, 'stage');
layers[0]._pixVer = 4;
const keyPix = adjustmentSegmentKey(layers, 2, 10, 10, 'stage');
const evict = maskCacheEvictions(
  [{key:'a',px:30},{key:'b',px:30},{key:'c',px:30}], 40, 8, 'c');
const base = {idx:1,count:3,kind:'adjustment',visible:true,
  canMergeDown:false, mergeDownHint:'x', visibleCount:3, linkedCount:0,
  canMask:true, hasSelection:false, canClip:true};
const ids = items => items.filter(i => !i.sep).map(i => i.id);
const adjMenu = layerContextMenuItems(base);
const rasterMenu = layerContextMenuItems({...base, kind:'raster',
  canMergeDown:true});
console.log(JSON.stringify({
  types: Object.keys(ADJUSTMENT_TYPES),
  inv: [inv.r[0], inv.r[10], inv.r[255]],
  post: [0,42,43,128,255].map(i => post.r[i]),
  lev: [0,50,125,200,255].map(i => lev.r[i]),
  levGamma64: levGamma[64],
  curveId: [curveId[0], curveId[77], curveId[255]],
  curveMid: [curveMid[0], curveMid[128], curveMid[255]],
  curveMono,
  curveChan: [curveChan.r[0], curveChan.r[255], curveChan.g[0], curveChan.g[255]],
  hueShift: px(adj('hue-saturation', {hue: 120}), 255, 0, 0),
  desat: px(adj('hue-saturation', {saturation: -100}), 255, 0, 0),
  colorize: px(adj('hue-saturation',
    {hue: 120, saturation: 100, colorize: true}), 128, 128, 128),
  bwRed: px(adj('black-white'), 255, 0, 0),
  bwRedHot: px(adj('black-white', {reds: 300}), 255, 0, 0),
  bwGray: px(adj('black-white', {reds: 300, blues: -200}), 100, 100, 100),
  balance: px(adj('color-balance',
    {midtones: [100,0,0], preserveLuminosity: false}), 128, 128, 128),
  balancePreserve: px(adj('color-balance',
    {midtones: [100,0,0], preserveLuminosity: true}), 128, 128, 128),
  grad: [px(adj('gradient-map'), 0,0,0), px(adj('gradient-map'), 255,255,255),
         px(adj('gradient-map', {reverse: true}), 0,0,0),
         px(adj('gradient-map', {stops: [[0,'#ff0000'],[1,'#0000ff']]}),
            255,255,255)],
  invFull: [...invFull], invHalf: [...invHalf],
  invMask: [...invMask], invClip: [...invClip],
  invClipHalf: [...invClipHalf], mulBlend: [...mulBlend],
  hist: {r255: hist.r[255], b255: hist.b[255], total: hist.total,
         lum54: hist.lum[54]},
  scaleBig: adjustmentPreviewScale(4000, 3000),
  scaleSmall: adjustmentPreviewScale(100, 100),
  keySame: key1 === keySame, keyParamDiff: key1 !== keyParam,
  keyPixDiff: keyParam !== keyPix, evict,
  unknown: normalizeAdjustment({type: 'nope', params: {}}),
  clamped: normalizeAdjustment(adj('posterize', {levels: 999})).params.levels,
  curveNorm: normalizeCurvePoints([[128,200],[128,100],[300,-5]]),
  adjMenu: ids(adjMenu), rasterMenu: ids(rasterMenu),
  mergeDownDisabled: adjMenu.find(i => i.id === 'merge-down').disabled,
}));
""")

    def test_types_and_lut_reference(self):
        r = self.r
        self.assertEqual(r["types"], ["curves", "levels", "hue-saturation",
                                      "color-balance", "black-white",
                                      "gradient-map", "invert", "posterize"])
        self.assertEqual(r["inv"], [255, 245, 0])
        self.assertEqual(r["post"], [0, 0, 85, 170, 255])
        self.assertEqual(r["lev"], [0, 0, 128, 255, 255])
        self.assertTrue(126 <= r["levGamma64"] <= 130)  # gama 2 clareia o meio
        self.assertEqual(r["curveId"], [0, 77, 255])
        self.assertEqual(r["curveMid"], [0, 192, 255])
        self.assertTrue(r["curveMono"])
        # curva só no canal R: G fica identidade
        self.assertEqual(r["curveChan"], [255, 0, 0, 255])

    def test_pixel_types(self):
        r = self.r
        self.assertEqual(r["hueShift"], [0, 255, 0])
        self.assertEqual(r["desat"], [128, 128, 128])
        self.assertEqual(r["colorize"][1], 255)  # verde dominante
        self.assertEqual(r["bwRed"], [49, 49, 49])
        self.assertGreater(r["bwRedHot"][0], r["bwRed"][0])
        self.assertEqual(r["bwGray"], [100, 100, 100])  # cinza não muda
        self.assertEqual(r["balance"], [224, 128, 128])
        lum = lambda p: 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]
        self.assertAlmostEqual(lum(r["balancePreserve"]), 128, delta=2)
        self.assertEqual(r["grad"][0], [0, 0, 0])
        self.assertEqual(r["grad"][1], [255, 255, 255])
        self.assertEqual(r["grad"][2], [255, 255, 255])  # reverse
        self.assertEqual(r["grad"][3], [0, 0, 255])

    def test_mask_clip_opacity_blend_alpha(self):
        r = self.r
        self.assertEqual(r["invFull"][:4], [245, 235, 225, 255])
        self.assertEqual(r["invFull"][8:12], [255, 255, 255, 0])  # alfa intacto
        self.assertEqual(r["invHalf"][:3], [128, 128, 128])  # meio caminho
        self.assertEqual(r["invMask"][:4], [10, 20, 30, 255])  # máscara preta
        self.assertEqual(r["invMask"][4:8], [55, 155, 205, 255])  # branca
        self.assertEqual(r["invClip"][:4], [10, 20, 30, 255])  # fora do recorte
        self.assertEqual(r["invClip"][4:8], [55, 155, 205, 255])
        self.assertTrue(126 <= r["invClipHalf"][0] <= 130)  # alfa parcial
        # multiply do invertido (127) sobre 128: ~64
        self.assertTrue(62 <= r["mulBlend"][0] <= 66)

    def test_histogram_scale_cache_key_normalize(self):
        r = self.r
        self.assertEqual(r["hist"]["r255"], 2)
        self.assertEqual(r["hist"]["b255"], 0)  # transparente fora
        self.assertEqual(r["hist"]["total"], 2)
        self.assertEqual(r["hist"]["lum54"], 2)
        self.assertLess(r["scaleBig"], 0.35)
        self.assertEqual(r["scaleSmall"], 1)
        self.assertTrue(r["keySame"])
        self.assertTrue(r["keyParamDiff"])  # parâmetro invalida o trecho
        self.assertTrue(r["keyPixDiff"])  # pixel abaixo invalida
        self.assertEqual(r["evict"], ["a", "b"])  # teto do cache
        self.assertIsNone(r["unknown"])
        self.assertEqual(r["clamped"], 255)
        self.assertEqual(r["curveNorm"], [[0, 100], [128, 100], [255, 0]])

    def test_menu_items(self):
        self.assertIn("edit-adjustment", self.r["adjMenu"])
        self.assertIn("adjust-add", self.r["adjMenu"])
        self.assertIn("adjust-add", self.r["rasterMenu"])
        self.assertNotIn("edit-adjustment", self.r["rasterMenu"])
        self.assertTrue(self.r["mergeDownDisabled"])


class TestEditorWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.css = load("ui/studio.css")

    def test_persistence_roundtrip(self):
        # parâmetros, não pixels; arquivo antigo sem os campos abre igual
        self.assertIn("kind: isAdjustmentLayer(l) ? 'adjustment'", self.js)
        self.assertIn("adjustment: isAdjustmentLayer(l) ? normalizeAdjustment(l.adjustment) : null",
                      self.js)
        self.assertIn("data_url: (l.isGroup || isAdjustmentLayer(l)) ? ''",
                      self.js)
        self.assertIn("const _adj = normalizeAdjustment(ld.adjustment)", self.js)
        self.assertIn("if (_adj && !nl.isGroup) { nl.kind = 'adjustment'; nl.adjustment = _adj; }",
                      self.js)

    def test_undo_duplicate_reorder_delete(self):
        # snapshot (undo) e duplicar copiam kind+adjustment (deep)
        self.assertIn("if (l.adjustment) copy.adjustment = JSON.parse(JSON.stringify(l.adjustment))",
                      self.js)
        self.assertIn("if (src.adjustment) copy.adjustment = JSON.parse(JSON.stringify(src.adjustment))",
                      self.js)
        # reordenar/excluir usam o caminho comum de camadas
        self.assertIn("case 'edit-adjustment': window.edEditAdjustment(idx)",
                      self.js)
        self.assertIn("case 'adjust-add': window.edOpenAdjustmentPicker(idx)",
                      self.js)

    def test_compositor_stage_flatten_payload(self):
        self.assertIn("stackHasAdjustment(state.layers, _adjIncluded)", self.js)
        self.assertIn("adjustmentPreviewScale(state.w, state.h)", self.js)
        self.assertIn("cacheFinal: _scale === 1", self.js)
        self.assertIn("if (stackHasAdjustment(state.layers, included))", self.js)
        self.assertIn("layers.some(ld => normalizeAdjustment(ld.adjustment) ||",
                      self.js)
        self.assertIn("background: (opts && opts.transparent) ? '' : '#ffffff'", self.js)
        # cache de trecho com teto
        self.assertIn("ADJ_CACHE_MAX_PX = 40000000", self.js)
        self.assertIn("ADJ_CACHE_MAX_ENTRIES = 8", self.js)
        self.assertIn("registerAdjCache(", self.js)

    def test_dialog_live_histogram_advanced(self):
        self.assertIn("window.edOpenAdjustmentPicker", self.js)
        self.assertIn("window.edAddAdjustmentLayer", self.js)
        self.assertIn("window.edEditAdjustment", self.js)
        self.assertIn("histogramRgba(data, 1)", self.js)
        self.assertIn("state._adjPreviewReduced = !!reduced", self.js)
        self.assertIn("Avançado (camada, histograma)", self.js)
        self.assertIn("ed-adj-curve", self.js)
        self.assertIn(".ed-adj-box", self.css)
        # cancelar restaura e retira o undo da primeira mudança
        self.assertIn("state.undoStack.pop(); // o undo da 1ª mudança sai junto",
                      self.js)

    def test_guards_merge_junta(self):
        self.assertIn("Camada de ajuste não tem pixels", self.js)
        self.assertIn("Mesclar com a de baixo não vale para ajuste/filtro inteligente",
                      self.js)
        self.assertIn("a Junta ainda não atravessa ajuste", self.js)
        self.assertIn("belowOutside0", self.js)

    def test_psd_rasterized_with_warning(self):
        self.assertIn("ajuste rasterizado", self.js)
        self.assertIn("No PSD elas vão RASTERIZADAS", self.js)
        self.assertIn("adjustmentRasterRgbaB64", self.js)


class TestBtpicValidateAdjustment(unittest.TestCase):
    def test_old_new_invalid(self):
        old = {"format": "biazzitech-pic-v1", "w": 2, "h": 2,
               "layers": [{"name": "A", "data_url": ""}]}
        self.assertEqual(btpic.validate_btpic(old), (True, ""))
        new = {"format": "biazzitech-pic-v2", "version": 2, "pages": [
            {"w": 2, "h": 2, "paper": "custom", "layers": [
                {"name": "Base", "data_url": "x"},
                {"name": "Curvas 1", "kind": "adjustment",
                 "adjustment": {"type": "curves", "params": {
                     "channel": "rgb",
                     "points": {"rgb": [[0, 0], [128, 192], [255, 255]]}}},
                 "clipToBelow": True, "mask_data_url": None,
                 "data_url": ""}]}]}
        self.assertEqual(btpic.validate_btpic(new), (True, ""))
        bad = {"format": "biazzitech-pic-v1", "w": 2, "h": 2, "layers": [
            {"name": "X", "adjustment": {"type": "nope", "params": {}}}]}
        ok, err = btpic.validate_btpic(bad)
        self.assertFalse(ok)
        self.assertIn("adjustment.type", err)
        bad2 = {"format": "biazzitech-pic-v1", "w": 2, "h": 2, "layers": [
            {"name": "X", "adjustment": {"type": "invert",
                                         "params": {"x": float("nan")}}}]}
        self.assertFalse(btpic.validate_btpic(bad2)[0])


class TestPsdAdjustmentImport(unittest.TestCase):
    def _doc(self, addl, name="Ajuste"):
        import test_psd_layers_search as H
        w, h = 2, 2
        red = bytes([255, 0, 0, 255] * (w * h))
        base = H._rgb_layer("Base", (0, 0, h, w), red)
        top = H._rgb_layer(name, (0, 0, h, w), red, addl=addl, clipping=1)
        return psd_decode.decode_psd_layers(H._psd(w, h, [base, top]))

    def test_invert_and_posterize_editable(self):
        doc = self._doc([(b"nvrt", b"")], "Inverter")
        top = doc["layers"][1]
        self.assertEqual(top["adjustment"], {"type": "invert", "params": {}})
        self.assertTrue(top["clip_to_below"])
        self.assertTrue(any("editável" in w for w in doc["warnings"]))

        doc = self._doc([(b"post", struct.pack(">H", 6))], "Posterizar")
        self.assertEqual(doc["layers"][1]["adjustment"],
                         {"type": "posterize", "params": {"levels": 6}})

    def test_other_adjustment_keeps_cached_raster(self):
        doc = self._doc([(b"curv", b"\x00\x01\x00\x00")], "Curvas")
        top = doc["layers"][1]
        self.assertIsNone(top["adjustment"])
        self.assertIsNotNone(top["rgba"])  # raster cacheado mantido
        self.assertTrue(any("raster cacheado" in w for w in doc["warnings"]))

    def test_server_btpic_carries_adjustment(self):
        import test_psd_layers_search as H
        import studio_server as srv
        w, h = 2, 2
        red = bytes([255, 0, 0, 255] * (w * h))
        base = H._rgb_layer("Base", (0, 0, h, w), red)
        top = H._rgb_layer("Inverter", (0, 0, h, w), red,
                           addl=[(b"nvrt", b"")])
        doc, warnings = srv._psd_layered_btpic(H._psd(w, h, [base, top]))
        self.assertIsNotNone(doc)
        lyr = doc["layers"][1]
        self.assertEqual(lyr["kind"], "adjustment")
        self.assertEqual(lyr["adjustment"], {"type": "invert", "params": {}})
        self.assertEqual(lyr["data_url"], "")  # sem raster p/ não dobrar
        self.assertIsNone(doc["layers"][0]["adjustment"])


if __name__ == "__main__":
    unittest.main()

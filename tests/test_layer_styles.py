#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 5.3: estilos de camada (editor de imagens).

Lógica pura no node (contorno fora/centro/dentro, sombra na direção
do ângulo, brilho externo/interno, relevo luz/sombra, sobreposições
de cor/gradiente/padrão, liga/desliga geral e por efeito, camada
vazia não inventa pixel, entrada não muta, prévia escalada,
virar/girar ângulos, menu de contexto), espelho .btpic em Python
(normalize/validação/round-trip) e fiação do editor (painel sob
demanda sem toolbar nova, um undo por edição, cancelar restaura,
fallback raster + fonte sem estilo, PSD raster com aviso).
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
import btpic  # noqa: E402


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
    "function clampNum", "function normalizeHexColor",
    "function hexToRgb", "function layerStyleDefaults",
    "function normalizeLayerStyle", "function layerStyleActive",
    "function scaledLayerStyle", "function transformLayerStyle",
    "function blurAlphaPlane", "function styleDistancePlane",
    "function normalizeFillOpacity",
    "function applyLayerStyleRgba", "function layerContextMenuItems",
)


class TestLayerStylePureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        start = cls.js.index("const LAYER_STYLE_ORDER")
        end = cls.js.index("function layerStyleDefaults")
        consts = cls.js[start:end]
        fns = "\n".join(extract_fn(cls.js, m) for m in PURE_FNS)
        cls.r = run_node(consts + fns + r"""
const W = 80, H = 80;
const mk = () => {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let y = 25; y < 55; y++) for (let x = 25; x < 55; x++) {
    const i = (y * W + x) * 4;
    a[i] = 200; a[i + 3] = 255;
  }
  return a;
};
const px = (a, x, y) => [...a.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
const style = (name, params) => {
  const s = layerStyleDefaults();
  s.effects[name] = {...s.effects[name], enabled: true, ...(params || {})};
  return s;
};
const src = mk();
const srcCopy = [...src];

// Contorno fora: anel azul fora, centro intacto, longe transparente.
let out = applyLayerStyleRgba(src, W, H,
  style('stroke', {size: 4, color: '#0000ff'}));
const strokeOut = {near: px(out, 23, 40), far: px(out, 17, 40),
                   center: px(out, 40, 40)};
// Contorno dentro e centro.
out = applyLayerStyleRgba(src, W, H,
  style('stroke', {size: 4, color: '#0000ff', position: 'inside'}));
const strokeIn = {edge: px(out, 26, 40), center: px(out, 40, 40),
                  outside: px(out, 23, 40)};
out = applyLayerStyleRgba(src, W, H,
  style('stroke', {size: 6, color: '#0000ff', position: 'center'}));
const strokeCenter = {outside: px(out, 23, 40), inside: px(out, 26, 40)};
// Sombra cai na direção do ângulo (45 = sudeste), não no oposto.
out = applyLayerStyleRgba(src, W, H,
  style('shadow', {distance: 10, angle: 45, size: 4, opacity: 100}));
const shadow = {se: px(out, 60, 60), nw: px(out, 20, 20)};
// Brilho externo decai com a distância; interno mora na borda.
out = applyLayerStyleRgba(src, W, H,
  style('outerGlow', {size: 12, color: '#00ff00', opacity: 100}));
const outerGlow = {near: px(out, 20, 40), far: px(out, 5, 40)};
out = applyLayerStyleRgba(src, W, H,
  style('innerGlow', {size: 12, color: '#ffffff', opacity: 100}));
const innerGlow = {edge: px(out, 27, 40), center: px(out, 40, 40)};
// Relevo: luz de cima-esquerda clareia a borda de cima, escurece a
// de baixo, centro intacto.
out = applyLayerStyleRgba(src, W, H, style('bevel', {size: 8, depth: 150}));
const bevel = {top: px(out, 40, 27), bottom: px(out, 40, 52),
               center: px(out, 40, 40), outside: px(out, 40, 20)};
// Sobreposições.
out = applyLayerStyleRgba(src, W, H,
  style('colorOverlay', {color: '#00ff00', opacity: 50}));
const colorOverlay = px(out, 40, 40);
out = applyLayerStyleRgba(src, W, H,
  style('gradientOverlay', {angle: 90, from: '#000000', to: '#ffffff'}));
const gradient = {top: px(out, 40, 26), bottom: px(out, 40, 53)};
out = applyLayerStyleRgba(src, W, H,
  style('patternOverlay', {pattern: 'checker', size: 10}));
const pattern = {a: px(out, 40, 40), b: px(out, 50, 40)};
// Liga/desliga: geral, por efeito, tamanho zero.
const masterOff = style('stroke', {}); masterOff.enabled = false;
const fxOff = layerStyleDefaults();
const sizeZero = style('stroke', {size: 0});
const identity = px(applyLayerStyleRgba(src, W, H, masterOff), 23, 40);
// Camada vazia não inventa pixel; entrada não muta.
const empty = px(applyLayerStyleRgba(
  new Uint8ClampedArray(W * H * 4), W, H, style('shadow', {})), 40, 40);
// Prévia escalada: parâmetros em px acompanham.
const scaled = scaledLayerStyle(
  style('shadow', {distance: 20, size: 10}), 0.5);
// Virar/girar: ângulos acompanham a arte.
const flipped = transformLayerStyle(style('shadow', {angle: 45}), 'flip-h');
const rotated = transformLayerStyle(style('shadow', {angle: 45}), 'rotate-cw');
// Normalização: futuro/inválido -> null; fora da faixa limita.
const future = normalizeLayerStyle({version: 99, effects: {}});
const clamped = normalizeLayerStyle({version: 1, effects: {
  stroke: {enabled: true, size: 999, color: '#f00', position: 'x'},
  desconhecido: {enabled: true}}});
// Menu de contexto: estilo entra, toggle só com estilo, ajuste não.
const menuRaster = layerContextMenuItems(
  {count: 2, idx: 1, kind: 'raster', canStyle: true, hasStyle: false});
const menuStyled = layerContextMenuItems(
  {count: 2, idx: 1, kind: 'raster', canStyle: true, hasStyle: true,
   styleEnabled: true});
const menuAdj = layerContextMenuItems(
  {count: 2, idx: 1, kind: 'adjustment', canStyle: false});
const ids = items => items.filter(i => i.id).map(i => i.id);
const styleItem = items => items.find(i => i.id === 'layer-style');

console.log(JSON.stringify({
  strokeOut, strokeIn, strokeCenter, shadow, outerGlow, innerGlow,
  bevel, colorOverlay, gradient, pattern, identity, empty,
  inputIntact: [...src].every((v, i) => v === srcCopy[i]),
  active: {masterOff: layerStyleActive(masterOff),
           fxOff: layerStyleActive(fxOff),
           sizeZero: layerStyleActive(sizeZero),
           stroke: layerStyleActive(style('stroke', {}))},
  scaled: {distance: scaled.effects.shadow.distance,
           size: scaled.effects.shadow.size},
  flippedAngle: flipped.effects.shadow.angle,
  rotatedAngle: rotated.effects.shadow.angle,
  future, clampedStroke: clamped.effects.stroke,
  clampedHasUnknown: 'desconhecido' in clamped.effects,
  menu: {raster: ids(menuRaster), styled: ids(menuStyled),
         adjDisabled: !!(styleItem(menuAdj) || {}).disabled},
}));
""")

    def test_stroke_positions(self):
        r = self.r
        self.assertEqual(r["strokeOut"]["near"], [0, 0, 255, 255])
        self.assertEqual(r["strokeOut"]["far"][3], 0)
        self.assertEqual(r["strokeOut"]["center"], [200, 0, 0, 255])
        self.assertEqual(r["strokeIn"]["edge"], [0, 0, 255, 255])
        self.assertEqual(r["strokeIn"]["center"], [200, 0, 0, 255])
        self.assertEqual(r["strokeIn"]["outside"][3], 0)
        self.assertEqual(r["strokeCenter"]["outside"][:3], [0, 0, 255])
        self.assertEqual(r["strokeCenter"]["inside"][:3], [0, 0, 255])

    def test_shadow_and_glows(self):
        r = self.r
        self.assertGreater(r["shadow"]["se"][3], 60)
        self.assertEqual(r["shadow"]["nw"][3], 0)
        self.assertEqual(r["outerGlow"]["near"][1], 255)
        self.assertGreater(r["outerGlow"]["near"][3], 20)
        self.assertEqual(r["outerGlow"]["far"][3], 0)
        self.assertGreater(r["innerGlow"]["edge"][1],
                           r["innerGlow"]["center"][1] + 30)

    def test_bevel_light(self):
        r = self.r
        self.assertGreater(r["bevel"]["top"][0], 220)
        self.assertLess(r["bevel"]["bottom"][0], 120)
        self.assertEqual(r["bevel"]["center"], [200, 0, 0, 255])
        self.assertEqual(r["bevel"]["outside"][3], 0)

    def test_overlays(self):
        r = self.r
        self.assertEqual(r["colorOverlay"], [100, 128, 0, 255])
        self.assertLess(r["gradient"]["top"][0], 60)
        self.assertGreater(r["gradient"]["bottom"][0], 200)
        self.assertEqual(r["pattern"]["a"][:3], [0, 0, 0])
        self.assertEqual(r["pattern"]["b"][:3], [255, 255, 255])

    def test_toggle_empty_and_input(self):
        r = self.r
        self.assertEqual(r["identity"][3], 0)
        self.assertEqual(r["empty"], [0, 0, 0, 0])
        self.assertTrue(r["inputIntact"])
        self.assertEqual(r["active"], {"masterOff": False, "fxOff": False,
                                       "sizeZero": False, "stroke": True})

    def test_scale_transform_normalize_menu(self):
        r = self.r
        self.assertEqual(r["scaled"], {"distance": 10, "size": 5})
        self.assertEqual(r["flippedAngle"], 135)
        self.assertEqual(r["rotatedAngle"], 135)
        self.assertIsNone(r["future"])
        self.assertEqual(r["clampedStroke"]["size"], 64)
        self.assertEqual(r["clampedStroke"]["color"], "#ff0000")
        self.assertEqual(r["clampedStroke"]["position"], "outside")
        self.assertFalse(r["clampedHasUnknown"])
        self.assertIn("layer-style", r["menu"]["raster"])
        self.assertNotIn("layer-style-toggle", r["menu"]["raster"])
        self.assertIn("layer-style-toggle", r["menu"]["styled"])
        self.assertTrue(r["menu"]["adjDisabled"])


class TestLayerStyleBtpic(unittest.TestCase):
    def test_normalize_mirror(self):
        out = btpic.normalize_layer_style({
            "version": 1, "enabled": False,
            "effects": {"stroke": {"enabled": True, "size": 999,
                                   "color": "#f00", "position": "x"},
                        "desconhecido": {"enabled": True}}})
        self.assertFalse(out["enabled"])
        self.assertEqual(out["effects"]["stroke"]["size"], 64)
        self.assertEqual(out["effects"]["stroke"]["color"], "#ff0000")
        self.assertEqual(out["effects"]["stroke"]["position"], "outside")
        self.assertNotIn("desconhecido", out["effects"])
        self.assertIsNone(btpic.normalize_layer_style({"version": 99}))
        self.assertIsNone(btpic.normalize_layer_style(None))

    def test_validate_round_trip(self):
        style = btpic.normalize_layer_style({
            "version": 1,
            "effects": {"shadow": {"enabled": True, "distance": 20}}})
        doc = {"format": "biazzitech-pic-v2", "version": 2,
               "pages": [{"w": 10, "h": 10, "layers": [{
                   "name": "A", "data_url": "data:image/png;base64,x",
                   "layerStyle": style,
                   "style_source_data_url":
                       "data:image/png;base64,y"}]}]}
        self.assertEqual(btpic.validate_btpic(doc), (True, ""))
        bad = json.loads(json.dumps(doc))
        bad["pages"][0]["layers"][0]["layerStyle"] = {"version": 99}
        self.assertIn("layerStyle.version", btpic.validate_btpic(bad)[1])
        bad2 = json.loads(json.dumps(doc))
        bad2["pages"][0]["layers"][0]["style_source_data_url"] = 42
        self.assertIn("style_source_data_url",
                      btpic.validate_btpic(bad2)[1])


class TestLayerStyleWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.css = load("ui/studio.css")

    def test_entry_points_no_new_toolbar(self):
        self.assertIn("add(efeitos, 'fx Estilo'", self.js)
        self.assertIn("item('layer-style', 'fx'", self.js)
        self.assertIn("edOpenLayerStyle()", self.html)
        self.assertIn("ed-layer-fx", self.js)
        self.assertIn(".ed-style-box", self.css)

    def test_render_paths_use_styled_canvas(self):
        # Compositor (ajuste/filtro acima enxergam o estilo), palco,
        # achatado e mescla passam pelo canvas estilizado cacheado.
        self.assertGreaterEqual(self.js.count("styledCanvas(l,"), 4)
        self.assertIn("registerMaskCache('s:' + l.id", self.js)
        self.assertIn("l.layerStyle ? JSON.stringify(l.layerStyle)", self.js)

    def test_persistence_fallback_and_source(self):
        self.assertIn("layerStyle: (layerCanStyle(l) && hasLayerStyle(l))",
                      self.js)
        self.assertIn("style_source_data_url", self.js)
        self.assertIn("layerStyleFallbackUrls(l).dataUrl", self.js)
        self.assertIn("const _style = normalizeLayerStyle(ld.layerStyle)",
                      self.js)

    def test_psd_raster_with_warning(self):
        self.assertIn("'estilo rasterizado'", self.js)
        self.assertIn("fx Este documento tem", self.js)
        self.assertIn("styledRawCanvas(l)", self.js)

    def test_dialog_one_undo_cancel_restores(self):
        start = self.js.index("window.edOpenLayerStyle = function")
        end = self.js.index("window.edToggleLayerStyle = function")
        dialog = self.js[start:end]
        self.assertIn("state.undoStack.pop()", dialog)
        self.assertIn("delete l.layerStyle", dialog)
        self.assertIn("renderPreview", dialog)
        # Um pushUndo só, via ensureUndo da primeira mudança.
        self.assertEqual(dialog.count("pushUndo()"), 1)


if __name__ == "__main__":
    unittest.main()

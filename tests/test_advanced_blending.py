#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 5.4: mesclagem avançada (editor de imagens).

Lógica pura no node (cada modo novo confere em par de cores
conhecido, blend-if suave/monótono, dissolve determinístico,
compositor por pixel com alfa W3C, fill com/sem estilo, grupo
pass-through x isolado), espelho .btpic em Python
(normalize/validação), PSD (mapa completo, iOpa, blending ranges,
pass-through) e fiação do editor (painel sob demanda sem toolbar
nova, sanduíches intactos, compositor coerente).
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
import psd_decode  # noqa: E402
import psd_export  # noqa: E402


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
    "function hexToRgb", "function rgbToHsl", "function hslToRgb",
    "function luminance255", "function dissolveHash",
    "function blendModePixel", "function compositeBlendRgba",
    "function layerNeedsPixelComposite",
    "function layerStyleDefaults", "function normalizeLayerStyle",
    "function layerStyleActive", "function scaledLayerStyle",
    "function blurAlphaPlane", "function styleDistancePlane",
    "function applyLayerStyleRgba", "function layerContextMenuItems",
)


class TestAdvancedBlendingPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        blend_consts = cls.js[cls.js.index("const BLEND_MODES"):
                              cls.js.index("function layerNeedsPixelComposite")]
        style_start = cls.js.index("const LAYER_STYLE_ORDER")
        style_end = cls.js.index("function layerStyleDefaults")
        consts = blend_consts + cls.js[style_start:style_end]
        fns = "\n".join(extract_fn(cls.js, m) for m in PURE_FNS)
        cls.r = run_node(consts + fns + r"""
const base = [200, 100, 50], src = [80, 160, 220];
const modes = {};
BLEND_MODES.forEach(m => { modes[m] = blendModePixel(m, base, src); });
const gray = [128, 128, 128];
const neutral = {
  multiplyWhite: blendModePixel('multiply', base, [255, 255, 255]),
  screenBlack: blendModePixel('screen', base, [0, 0, 0]),
  overlayGray: blendModePixel('overlay', base, gray),
  linearBurnWhite: blendModePixel('linear-burn', base, [255, 255, 255]),
  subtractBlack: blendModePixel('subtract', base, [0, 0, 0]),
  divideWhite: blendModePixel('divide', base, [255, 255, 255]),
  divideBlack: blendModePixel('divide', base, [0, 0, 0]),
  hardMixGray: blendModePixel('hard-mix', gray, gray),
  darker: blendModePixel('darker-color', base, src),
  lighter: blendModePixel('lighter-color', base, src),
  darkerTie: blendModePixel('darker-color', [10, 20, 30], [30, 20, 10]),
};
// Blend-if: rampa suave, monótona, extremos exatos, corte seco.
const bi = {version: 1, thisBlack: [50, 150], thisWhite: [200, 250],
            underBlack: [0, 0], underWhite: [255, 255]};
const ramp = [0, 50, 75, 100, 125, 150, 175, 200, 225, 250, 255]
  .map(lum => Math.round(blendIfWeight(bi, lum, 128) * 1000) / 1000);
const hard = [49, 50, 51].map(lum => blendIfWeight(
  {thisBlack: [50, 50]}, lum, 128));
const under = [0, 100, 200].map(lum => blendIfWeight(
  {underWhite: [100, 200]}, 128, lum));
const normalized = {
  swapped: normalizeBlendIf({thisBlack: [200, 50], thisWhite: [999, -5]}),
  future: normalizeBlendIf({version: 2, thisBlack: [1, 2]}),
  activeDefault: blendIfActive(blendIfDefaults()),
  activeSet: blendIfActive({underBlack: [10, 10]}),
  fill: [normalizeFillOpacity(2), normalizeFillOpacity(-1),
         normalizeFillOpacity('x'), normalizeFillOpacity(0.4567)],
  group: [normalizeGroupMode('isolated'), normalizeGroupMode('x'),
          groupIsIsolated({isGroup: true, groupMode: 'pass-through'}),
          groupIsIsolated({isGroup: true, blend: 'multiply'}),
          groupIsIsolated({isGroup: true, blendIf: {thisBlack: [9, 9]}}),
          groupIsIsolated({isGroup: false, groupMode: 'isolated'})],
  mode: [normalizeBlendMode('vivid-light'), normalizeBlendMode('lixo')],
  needsPixel: [layerNeedsPixelComposite({blend: 'multiply'}),
               layerNeedsPixelComposite({blend: 'pin-light'}),
               layerNeedsPixelComposite({blend: 'multiply',
                                         blendIf: {thisBlack: [9, 9]}})],
};
// Compositor por pixel: opaco, semitransparente, transparente,
// blend-if, dissolve determinístico, cobertura.
const px = a => new Uint8ClampedArray(a);
const comp = (dst, srcPx, opts) => {
  const d = px(dst);
  compositeBlendRgba(d, px(srcPx), 1, 1, opts || {});
  return [...d];
};
const composite = {
  opaqueVivid: comp([200, 100, 50, 255], [80, 160, 220, 255],
                    {blend: 'vivid-light'}),
  halfNormal: comp([0, 0, 0, 255], [255, 255, 255, 255],
                   {blend: 'source-over', alphaScale: 0.5}),
  overTransparent: comp([0, 0, 0, 0], [80, 160, 220, 128],
                        {blend: 'multiply'}),
  blendIfHidden: comp([200, 200, 200, 255], [10, 10, 10, 255],
                      {blend: 'source-over',
                       blendIf: {thisBlack: [50, 150]}}),
  blendIfUnder: comp([10, 10, 10, 255], [250, 250, 250, 255],
                     {blend: 'source-over',
                      blendIf: {underBlack: [50, 150]}}),
  coverageHalf: (() => {
    const d = px([0, 0, 0, 255]);
    compositeBlendRgba(d, px([255, 255, 255, 255]), 1, 1,
                       {coverage: new Uint8Array([128])});
    return [...d];
  })(),
  lighterPlus: comp([200, 100, 50, 255], [100, 100, 100, 255],
                    {blend: 'lighter'}),
};
const dissolve = (() => {
  const run = () => {
    const d = new Uint8ClampedArray(16 * 16 * 4);
    const s = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < s.length; i += 4) {
      s[i] = 255; s[i + 3] = 255;
      d[i + 3] = 255;
    }
    compositeBlendRgba(d, s, 16, 16,
                       {blend: 'dissolve', alphaScale: 0.5});
    let on = 0, alphas = new Set();
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] === 255) on++;
      alphas.add(d[i + 3]);
    }
    return {on, alphas: [...alphas], data: [...d]};
  };
  const a = run(), b = run();
  return {on: a.on, alphas: a.alphas,
          deterministic: JSON.stringify(a.data) === JSON.stringify(b.data)};
})();
// Fill x estilo: conteúdo escala, sombra/contorno/sobreposição ficam.
const W = 80, H = 80;
const mk = () => {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let y = 25; y < 55; y++) for (let x = 25; x < 55; x++) {
    const i = (y * W + x) * 4;
    a[i] = 200; a[i + 3] = 255;
  }
  return a;
};
const at = (a, x, y) => [...a.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
const style = (name, params) => {
  const s = layerStyleDefaults();
  s.effects[name] = {...s.effects[name], enabled: true, ...(params || {})};
  return s;
};
const fillStyle = {
  shadowFill0Center: at(applyLayerStyleRgba(mk(), W, H,
    style('shadow', {distance: 30, angle: 45, size: 2, opacity: 100}),
    {fillOpacity: 0}), 40, 40),
  shadowFill0Shadow: at(applyLayerStyleRgba(mk(), W, H,
    style('shadow', {distance: 30, angle: 45, size: 2, opacity: 100}),
    {fillOpacity: 0}), 60, 60),
  strokeFill0: at(applyLayerStyleRgba(mk(), W, H,
    style('stroke', {size: 4, color: '#0000ff'}), {fillOpacity: 0}),
    23, 40),
  overlayFill0: at(applyLayerStyleRgba(mk(), W, H,
    style('colorOverlay', {color: '#0000ff', opacity: 100}),
    {fillOpacity: 0}), 40, 40),
  contentFillHalf: at(applyLayerStyleRgba(mk(), W, H,
    style('shadow', {distance: 30, angle: 45, size: 2, opacity: 100}),
    {fillOpacity: 0.5}), 40, 40),
};
const menu = layerContextMenuItems({idx: 1, count: 3, kind: 'group',
  visible: true, childCount: 1, visibleCount: 2})
  .filter(i => !i.sep).map(i => i.id);
console.log(JSON.stringify({modes, neutral, ramp, hard, under,
  normalized, composite, dissolve, fillStyle, menu,
  modeCount: BLEND_MODES.length}));
""")

    def test_new_modes_known_pairs(self):
        m = self.r["modes"]
        self.assertEqual(self.r["modeCount"], 27)
        self.assertEqual(m["linear-burn"], [25, 5, 15])
        self.assertEqual(m["vivid-light"], [167, 134, 182])
        self.assertEqual(m["linear-light"], [105, 165, 235])
        self.assertEqual(m["pin-light"], [160, 100, 185])
        self.assertEqual(m["hard-mix"], [255, 255, 255])
        self.assertEqual(m["subtract"], [120, 0, 0])
        self.assertEqual(m["divide"], [255, 159, 58])
        self.assertEqual(m["darker-color"], [200, 100, 50])
        self.assertEqual(m["lighter-color"], [80, 160, 220])
        self.assertEqual(m["dissolve"], [80, 160, 220])

    def test_neutral_colors(self):
        n = self.r["neutral"]
        base = [200, 100, 50]
        self.assertEqual(n["multiplyWhite"], base)
        self.assertEqual(n["screenBlack"], base)
        self.assertEqual(n["overlayGray"], base)
        self.assertEqual(n["linearBurnWhite"], base)
        self.assertEqual(n["subtractBlack"], base)
        self.assertEqual(n["divideWhite"], base)
        self.assertEqual(n["divideBlack"], [255, 255, 255])
        self.assertIn(n["hardMixGray"], ([0, 0, 0], [255, 255, 255]))
        self.assertEqual(n["darkerTie"], [10, 20, 30])

    def test_blend_if_smooth_ramp(self):
        ramp = self.r["ramp"]
        self.assertEqual(ramp[0], 0)
        self.assertEqual(ramp[1], 0)
        self.assertAlmostEqual(ramp[3], 0.5, places=3)
        self.assertEqual(ramp[5], 1)
        self.assertEqual(ramp[7], 1)
        self.assertAlmostEqual(ramp[8], 0.5, places=3)
        self.assertEqual(ramp[9], 0)
        self.assertEqual(ramp, sorted(ramp[:6]) + ramp[6:])
        self.assertTrue(all(0 <= v <= 1 for v in ramp))
        self.assertEqual(self.r["hard"], [0, 1, 1])
        self.assertEqual(self.r["under"], [1, 1, 0])

    def test_normalize(self):
        n = self.r["normalized"]
        self.assertEqual(n["swapped"]["thisBlack"], [50, 200])
        self.assertEqual(n["swapped"]["thisWhite"], [0, 255])
        self.assertIsNone(n["future"])
        self.assertFalse(n["activeDefault"])
        self.assertTrue(n["activeSet"])
        self.assertEqual(n["fill"], [1, 0, 1, 0.457])
        self.assertEqual(n["group"], ["isolated", "pass-through",
                                      False, True, True, False])
        self.assertEqual(n["mode"], ["vivid-light", "source-over"])
        self.assertEqual(n["needsPixel"], [False, True, True])

    def test_composite_pixel(self):
        c = self.r["composite"]
        self.assertEqual(c["opaqueVivid"], [167, 134, 182, 255])
        self.assertEqual(c["halfNormal"], [128, 128, 128, 255])
        # Multiply sobre transparente = cor da camada, alfa dela.
        self.assertEqual(c["overTransparent"], [80, 160, 220, 128])
        self.assertEqual(c["blendIfHidden"], [200, 200, 200, 255])
        self.assertEqual(c["blendIfUnder"], [10, 10, 10, 255])
        self.assertEqual(c["coverageHalf"], [128, 128, 128, 255])
        self.assertEqual(c["lighterPlus"], [255, 200, 150, 255])

    def test_dissolve_deterministic(self):
        d = self.r["dissolve"]
        self.assertTrue(d["deterministic"])
        self.assertEqual(d["alphas"], [255])
        self.assertTrue(80 < d["on"] < 176)  # ~metade de 256

    def test_fill_vs_style(self):
        f = self.r["fillStyle"]
        self.assertEqual(f["shadowFill0Center"][3], 0)
        self.assertGreater(f["shadowFill0Shadow"][3], 200)
        self.assertEqual(f["strokeFill0"], [0, 0, 255, 255])
        self.assertEqual(f["overlayFill0"], [0, 0, 255, 255])
        self.assertEqual(f["contentFillHalf"], [200, 0, 0, 128])

    def test_context_menu_item(self):
        self.assertIn("blend-options", self.r["menu"])


class TestAdvancedBlendingBtpic(unittest.TestCase):
    def test_normalize_mirror(self):
        self.assertEqual(btpic.normalize_blend_mode("hard-mix"), "hard-mix")
        self.assertEqual(btpic.normalize_blend_mode("lixo"), "source-over")
        self.assertEqual(btpic.normalize_fill_opacity(2), 1)
        self.assertEqual(btpic.normalize_group_mode("isolated"), "isolated")
        norm = btpic.normalize_blend_if({"thisBlack": [200, 50]})
        self.assertEqual(norm["thisBlack"], [50, 200])
        self.assertIsNone(btpic.normalize_blend_if({"version": 2}))
        self.assertFalse(btpic.blend_if_active({"thisBlack": [0, 0]}))
        self.assertTrue(btpic.blend_if_active({"underWhite": [10, 20]}))

    def _doc(self, layer):
        return {"format": "biazzitech-pic-v2", "version": 2,
                "pages": [{"w": 4, "h": 4, "layers": [layer]}]}

    def test_validate_ok_and_bad(self):
        ok, err = btpic.validate_btpic(self._doc({
            "name": "a", "blend": "vivid-light", "fillOpacity": 0.5,
            "blendIf": {"version": 1, "thisBlack": [10, 90]},
            "groupMode": "isolated", "data_url": ""}))
        self.assertTrue(ok, err)
        for bad in ({"blend": "inventado"}, {"fillOpacity": 2},
                    {"fillOpacity": True}, {"groupMode": "x"},
                    {"blendIf": {"version": 9}},
                    {"blendIf": {"thisBlack": [0, 999]}},
                    {"blendIf": {"thisBlack": [0]}}):
            ok, err = btpic.validate_btpic(self._doc(
                {"name": "a", "data_url": "", **bad}))
            self.assertFalse(ok, bad)
        # Arquivo antigo sem as chaves continua válido.
        ok, err = btpic.validate_btpic(self._doc(
            {"name": "a", "blend": "multiply", "data_url": ""}))
        self.assertTrue(ok, err)


class TestAdvancedBlendingPsd(unittest.TestCase):
    def _roundtrip(self, layers):
        rgba = bytes([200, 100, 50, 255] * 4)
        psd = psd_export.export_psd(2, 2, layers, rgba)
        return psd_decode.decode_psd_layers(psd)

    def test_all_modes_roundtrip(self):
        rgba = bytes([10, 20, 30, 255] * 4)
        for mode in btpic.BLEND_MODES:
            doc = self._roundtrip([{
                "name": mode, "opacity": 1, "visible": True,
                "blend": mode, "rgba": rgba}])
            self.assertEqual(doc["layers"][0]["blend"], mode, mode)

    def test_fill_blendif_group_roundtrip(self):
        rgba = bytes([10, 20, 30, 255] * 4)
        doc = self._roundtrip([
            {"name": "</Group>", "opacity": 1, "visible": True,
             "blend": "source-over", "section_type": 3, "rgba": b""},
            {"name": "filha", "opacity": 0.8, "visible": True,
             "blend": "vivid-light", "rgba": rgba, "fill_opacity": 0.5,
             "blend_if": {"version": 1, "thisBlack": [10, 90],
                          "thisWhite": [200, 255],
                          "underBlack": [5, 5],
                          "underWhite": [255, 255]}},
            {"name": "pasta", "opacity": 0.9, "visible": True,
             "blend": "pass-through", "section_type": 1, "rgba": b""},
            {"name": "</Group>", "opacity": 1, "visible": True,
             "blend": "source-over", "section_type": 3, "rgba": b""},
            {"name": "filha2", "opacity": 1, "visible": True,
             "blend": "source-over", "rgba": rgba},
            {"name": "isolada", "opacity": 1, "visible": True,
             "blend": "multiply", "section_type": 1, "rgba": b"",
             "fill_opacity": 0.25},
        ])
        by_name = {l["name"]: l for l in doc["layers"]}
        filha = by_name["filha"]
        self.assertEqual(filha["blend"], "vivid-light")
        self.assertAlmostEqual(filha["opacity"], 0.8, places=2)
        self.assertAlmostEqual(filha["fill_opacity"], 0.5, places=2)
        self.assertEqual(filha["blend_if"]["thisBlack"], [10, 90])
        self.assertEqual(filha["blend_if"]["underBlack"], [5, 5])
        self.assertEqual(by_name["pasta"]["group_mode"], "pass-through")
        self.assertEqual(by_name["isolada"]["group_mode"], "isolated")
        self.assertEqual(by_name["isolada"]["blend"], "multiply")
        self.assertAlmostEqual(by_name["isolada"]["fill_opacity"], 0.25,
                               places=2)

    def test_channel_ranges_warn(self):
        raw = bytes([0, 0, 255, 255] * 2 + [10, 20, 255, 255] * 2)
        blend_if, channel = psd_decode._parse_blending_ranges(raw)
        self.assertIsNone(blend_if)
        self.assertTrue(channel)


class TestAdvancedBlendingWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.server = load("studio_server.py")

    def test_blend_select_complete(self):
        for mode in btpic.BLEND_MODES:
            self.assertIn('value="%s"' % mode, self.html)
        self.assertIn('id="ed-fill"', self.html)
        self.assertIn("edSetLayerFill", self.html)

    def test_panel_on_demand_no_toolbar(self):
        self.assertIn("window.edOpenBlendOptions", self.js)
        self.assertIn("add(efeitos, '◑ Mesclagem'", self.js)
        self.assertIn("case 'blend-options': window.edOpenBlendOptions(idx);",
                      self.js)
        # Sanduíches intactos: nenhum botão novo de ribbon/toolbar.
        self.assertNotIn("ed-blend-toolbar", self.html)
        self.assertIn("Blend-if (mesclar por luminância)", self.js)
        self.assertIn("Pass-through (atravessa)", self.js)

    def test_compositor_coherence(self):
        for marker in ("function compositeBlendRgba",
                       "groupIsIsolated(l)",
                       "_isolatedRootId",
                       "flattenIsolated: false",
                       "opacity: rp.opacity * layerFillOpacity(l)",
                       "blendIf: l.blendIf",
                       "fillOpacity: fill",
                       "layerNeedsPixelComposite(l)"):
            self.assertIn(marker, self.js)
        # Serialização .btpic com fallback (ausente = padrão).
        self.assertIn("{ fillOpacity: layerFillOpacity(l) }", self.js)
        self.assertIn("{ blendIf: normalizeBlendIf(l.blendIf) }", self.js)
        self.assertIn("{ groupMode: normalizeGroupMode(l.groupMode) }",
                      self.js)
        self.assertIn("copyBlendProps(ld, nl)", self.js)

    def test_psd_payload_and_server(self):
        self.assertIn("'pass-through'", self.js)
        self.assertIn("fillOpacity: styled ? 1 : layerFillOpacity(l)",
                      self.js)
        self.assertIn('"fill_opacity": lyr.get("fillOpacity", 1)',
                      self.server)
        self.assertIn('"blend_if": lyr.get("blendIf")', self.server)
        self.assertIn('lyr["fill_opacity"]', self.server)
        self.assertIn('lyr["blend_if"]', self.server)
        self.assertIn('lyr["group_mode"]', self.server)

    def test_actions_fill(self):
        self.assertIn("layer_fill:", self.js)
        self.assertIn("case 'layer_fill':", self.js)
        self.assertIn("const ACT_BLENDS = BLEND_MODES.slice();", self.js)


if __name__ == "__main__":
    unittest.main()

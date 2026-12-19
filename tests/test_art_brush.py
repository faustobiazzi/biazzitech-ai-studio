"""Pincel de arte (Art Brush) nos editores de Imagens e Animação (v1.13.2).

Esquema do Illustrator: um recorte (dedo, corda, trança) vira pincel que
estica ao longo do caminho desenhado; entre as guias o miolo estica/comprime
e a base/ponta fora das guias não deformam. Formato .btbrush v2 com
cfg.kind='art'; pacotes v1 (máscaras) seguem importando como antes.
"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest

from _env import ROOT  # noqa: F401

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(*parts):
    with open(os.path.join(ROOT_DIR, *parts), encoding="utf-8") as f:
        return f.read()


NODE_HARNESS = r"""
const fs = require('fs');
const store = {};
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
};
const fakeCtx = () => new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })),
  set: (t, k, v) => { t[k] = v; return true; },
});
global.document = {
  readyState: 'complete',
  createElement: () => ({ width: 0, height: 0, style: {}, getContext: fakeCtx }),
  querySelectorAll: () => [],
  addEventListener() {},
};
global.window = global;
global.CustomEvent = class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } };
global.dispatchEvent = () => true;
eval(fs.readFileSync(process.argv[2], 'utf8'));
const B = global.BtBrush;
const out = {};
// cfg: normalização e legado (sem kind não é arte)
out.legacy = B.isArtTip({ cfg: { spacing: 10 } });
out.art = B.isArtTip({ cfg: { kind: 'art' } });
out.cfgClamp = B.normalizeArtCfg({ dir: 'diagonal', mode: 'x', guideStart: 0.9, guideEnd: 0.1, width: 9999 });
out.dimsRight = B.artDims(200, 50, { dir: 'right' });
out.dimsDown = B.artDims(50, 200, { dir: 'down' });
out.natural = B.artNaturalLength(200, 50, { dir: 'right' }, 25);
// guias: recorte natural 100, guias 25%-75%, caminho 300 (miolo estica 50->250)
const g = { kind: 'art', mode: 'guides', guideStart: 0.25, guideEnd: 0.75 };
out.uBase = B.artSourceU(12.5, 300, 100, g);          // meio da base: 0.125
out.uGuideStart = B.artSourceU(25, 300, 100, g);      // 0.25
out.uMid = B.artSourceU(150, 300, 100, g);            // meio do caminho: 0.5
out.uGuideEnd = B.artSourceU(275, 300, 100, g);       // 0.75
out.uTip = B.artSourceU(287.5, 300, 100, g);          // meio da ponta: 0.875
out.uEnd = B.artSourceU(300, 300, 100, g);            // 1
// caminho curto (30 < base+ponta=50): comprime tudo proporcional
out.uShort = B.artSourceU(15, 30, 100, g);
// esticar tudo e repetir
out.uStretch = B.artSourceU(75, 300, 100, { mode: 'stretch' });
out.uRepeat = B.artSourceU(230, 300, 100, { mode: 'repeat' });
out.uRepeatEnd = B.artSourceU(300, 300, 100, { mode: 'repeat' });
// reamostragem por arco: L de 100+100, passo 50
const rs = B.resamplePath([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 50);
out.resample = rs.map(p => [p.x, p.y, p.s]);
// plano de fatias: reta horizontal, guias preservam pontas
const plan = B.artSlicePlan([{ x: 0, y: 0 }, { x: 300, y: 0 }], 200, 50,
  { kind: 'art', dir: 'right', mode: 'guides', guideStart: 0.25, guideEnd: 0.75 },
  { width: 25, opacity: 1 });
out.planTotal = plan.total;
out.planNatural = plan.natural;
out.planSlices = plan.slices.length;
out.planFirstU = [plan.slices[0].u0, plan.slices[0].u1];
out.planLastU = [plan.slices[plan.slices.length - 1].u0, plan.slices[plan.slices.length - 1].u1];
out.planAngles = [...new Set(plan.slices.map(s => Math.round(s.angle * 1000)))];
// curva: ângulos variam seguindo a tangente, sem buracos de arco
const curve = [];
for (let i = 0; i <= 40; i++) {
  const a = (i / 40) * Math.PI;
  curve.push({ x: 200 + Math.cos(a) * 150, y: 200 + Math.sin(a) * 150 });
}
const cplan = B.artSlicePlan(curve, 200, 50, g, { width: 40, opacity: 0.8 });
out.curveSlices = cplan.slices.length;
out.curveAngleSpan = Math.max(...cplan.slices.map(s => s.angle)) - Math.min(...cplan.slices.map(s => s.angle));
let gap = 0;
for (let i = 1; i < cplan.slices.length; i++) gap = Math.max(gap, Math.abs(cplan.slices[i].s0 - cplan.slices[i - 1].s1));
out.curveMaxGap = gap;
// pressão da caneta modula largura/opacidade da fatia (toggles existentes)
B.setPenPrefs({ size: true, opacity: true, gamma: 1, min: 10, max: 100 });
const penPlan = B.artSlicePlan(
  [{ x: 0, y: 0, pointerType: 'pen', pressure: 0.1 }, { x: 200, y: 0, pointerType: 'pen', pressure: 1 }],
  200, 50, g, { width: 40, opacity: 1 });
out.penFirstWidth = penPlan.slices[0].width;
out.penLastWidth = penPlan.slices[penPlan.slices.length - 1].width;
const mousePlan = B.artSlicePlan(
  [{ x: 0, y: 0, pointerType: 'mouse', pressure: 0.5 }, { x: 200, y: 0, pointerType: 'mouse', pressure: 0.5 }],
  200, 50, g, { width: 40, opacity: 1 });
out.mouseWidth = mousePlan.slices[0].width;
// clique sem arrastar carimba no tamanho natural
const click = B.artSlicePlan([{ x: 10, y: 10 }], 200, 50, g, { width: 25, opacity: 1 });
out.clickTotal = click.total;
out.clickSlices = click.slices.length;
// teto de fatias em caminho gigante (hardware modesto)
const huge = B.artSlicePlan([{ x: 0, y: 0 }, { x: 100000, y: 0 }], 200, 50, g, { width: 20, opacity: 1 });
out.hugeSlices = huge.slices.length;
console.log(JSON.stringify(out));
"""


class ArtBrushGeometryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        node = shutil.which("node")
        if not node:
            raise unittest.SkipTest("node indisponível")
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as f:
            f.write(NODE_HARNESS)
            harness = f.name
        try:
            r = subprocess.run(
                [node, harness, os.path.join(ROOT_DIR, "ui", "brush_engine.js")],
                capture_output=True, text=True, encoding="utf-8", timeout=60,
            )
        finally:
            os.unlink(harness)
        if r.returncode != 0:
            raise AssertionError(f"harness falhou: {r.stderr[-2000:]}")
        cls.out = json.loads(r.stdout.strip().splitlines()[-1])

    def test_legacy_tip_is_not_art(self):
        self.assertFalse(self.out["legacy"])
        self.assertTrue(self.out["art"])

    def test_cfg_normalization(self):
        cfg = self.out["cfgClamp"]
        self.assertEqual(cfg["kind"], "art")
        self.assertEqual(cfg["v"], 2)
        self.assertEqual(cfg["dir"], "right")
        self.assertEqual(cfg["mode"], "guides")
        self.assertGreater(cfg["guideEnd"], cfg["guideStart"])
        self.assertLessEqual(cfg["width"], 600)

    def test_dims_and_natural_length(self):
        self.assertEqual(self.out["dimsRight"], {"len": 200, "cross": 50})
        self.assertEqual(self.out["dimsDown"], {"len": 200, "cross": 50})
        self.assertEqual(self.out["natural"], 100)

    def test_guides_preserve_ends(self):
        o = self.out
        self.assertAlmostEqual(o["uBase"], 0.125)
        self.assertAlmostEqual(o["uGuideStart"], 0.25)
        self.assertAlmostEqual(o["uMid"], 0.5)
        self.assertAlmostEqual(o["uGuideEnd"], 0.75)
        self.assertAlmostEqual(o["uTip"], 0.875)
        self.assertAlmostEqual(o["uEnd"], 1.0)

    def test_short_path_compresses(self):
        self.assertAlmostEqual(self.out["uShort"], 0.5)

    def test_stretch_and_repeat_modes(self):
        self.assertAlmostEqual(self.out["uStretch"], 0.25)
        self.assertAlmostEqual(self.out["uRepeat"], 0.3)
        self.assertAlmostEqual(self.out["uRepeatEnd"], 1.0)

    def test_resample_by_arc(self):
        self.assertEqual(
            self.out["resample"],
            [[0, 0, 0], [50, 0, 50], [100, 0, 100], [100, 50, 150], [100, 100, 200]],
        )

    def test_slice_plan_straight(self):
        o = self.out
        self.assertEqual(o["planTotal"], 300)
        self.assertEqual(o["planNatural"], 100)
        self.assertGreater(o["planSlices"], 20)
        self.assertAlmostEqual(o["planFirstU"][0], 0.0)
        self.assertAlmostEqual(o["planLastU"][1], 1.0)
        self.assertEqual(o["planAngles"], [0])

    def test_slice_plan_curve_follows_tangent_without_gaps(self):
        o = self.out
        self.assertGreater(o["curveSlices"], 20)
        self.assertGreater(o["curveAngleSpan"], 2.5)  # ~180 graus de tangente
        self.assertLess(o["curveMaxGap"], 0.001)

    def test_pen_pressure_modulates_slice(self):
        o = self.out
        self.assertLess(o["penFirstWidth"], o["penLastWidth"])
        self.assertEqual(o["mouseWidth"], 40)

    def test_click_stamps_natural_size(self):
        self.assertEqual(self.out["clickTotal"], 75)  # min(natural=100, largura*3)
        self.assertGreater(self.out["clickSlices"], 0)

    def test_slice_cap_for_modest_hardware(self):
        self.assertLessEqual(self.out["hugeSlices"], 1200)


class ArtBrushWiringTest(unittest.TestCase):
    def test_engine_format_versioning(self):
        js = load("ui", "brush_engine.js")
        self.assertIn("version: 2, brushes: mine", js)
        # import: arte preserva cor, legado vira máscara
        self.assertIn("b.cfg.kind === 'art'", js)
        self.assertIn("addArtBrushFromCanvas(c, b.name || b.id, b.cfg)", js)
        self.assertIn("addTipFromCanvas(c, b.name || b.id, b.cfg)", js)
        # biblioteca: selo, editar guias, duplicar
        self.assertIn("badge.textContent = 'Arte'", js)
        self.assertIn("Editar guias", js)
        self.assertIn("duplicateTip", js)
        # diálogo com guias/modos/espelhos/tingir
        for token in ("guideStart", "guideEnd", "flipAlong", "flipAcross", "tint",
                      "Esticar entre as guias", "Esticar tudo", "Repetir ao longo"):
            self.assertIn(token, js)
        # limite de tamanho com aviso
        self.assertIn("ART_MAX_SIDE = 1024", js)

    def test_tools_in_both_editors(self):
        html = load("studio_ui.html")
        self.assertIn('data-tool="artbrush"', html)
        self.assertIn('data-vtool="artbrush"', html)
        self.assertIn("edCreateArtBrush('selection')", html)
        self.assertIn("edCreateArtBrush('layer')", html)
        self.assertIn("vidCreateArtBrush('selection')", html)
        self.assertIn("vidCreateArtBrush('layer')", html)
        self.assertIn('data-tool-opt="art"', html)

    def test_image_editor_flow(self):
        js = load("ui", "pixel_editor.js")
        self.assertIn("state.artStroke", js)
        self.assertIn("renderArtPreview", js)          # prévia sem gravar
        self.assertIn("cancelArtStroke", js)           # Esc cancela
        self.assertIn("artSymmetryPaths", js)          # simetria no caminho inteiro
        self.assertIn("drawArtPath", js)
        # um undo por traço: pushUndo no início, commit no soltar
        self.assertIn("state.tool === 'artbrush'", js)

    def test_video_editor_flow(self):
        js = load("ui", "video_studio.js")
        self.assertIn("vidState.artStroke", js)
        self.assertIn("drawVidArtStroke", js)
        self.assertIn("cancelVidArtStroke", js)
        self.assertIn("vidArtPaths", js)
        self.assertIn("drawArtPath", js)

    def test_3d_disabled_with_reason(self):
        js = load("ui", "model3d_studio.js")
        self.assertIn("isArtTip(t)", js)
        self.assertIn("costuras do mapa", js)

    def test_readme_example(self):
        readme = load("README.md")
        self.assertIn("docs/img/pincel-arte.svg", readme)
        self.assertTrue(os.path.exists(os.path.join(ROOT_DIR, "docs", "img", "pincel-arte.svg")))


if __name__ == "__main__":
    unittest.main()

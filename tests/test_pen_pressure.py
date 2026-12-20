"""Pressão da caneta (mesa digitalizadora) nos três editores (v1.13.2).

XP-Pen G450S: o Editor de Imagens ignorava PointerEvent.pressure e o de
Vídeo só modulava opacidade. Agora o motor compartilhado lê a caneta,
aplica curva ajustável a tamanho/opacidade e mouse/toque não encolhem.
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
// curva: extremos e gama
out.f0 = B.pressureFactor(0);
out.f1 = B.pressureFactor(1);
out.fMid = B.pressureFactor(0.5);
out.fSoft = B.pressureFactor(0.5, { gamma: 0.5, min: 10, max: 100 });
out.fHard = B.pressureFactor(0.5, { gamma: 2, min: 10, max: 100 });
out.fMinMax = B.pressureFactor(1, { gamma: 1, min: 20, max: 60 });
// mapeamento: caneta modula, mouse/toque não
out.penLight = B.mapPressure({ size: 20, opacity: 1 }, { pointerType: 'pen', pressure: 0.1 });
out.penFull = B.mapPressure({ size: 20, opacity: 0.8 }, { pointerType: 'pen', pressure: 1 });
out.mouse = B.mapPressure({ size: 20, opacity: 1 }, { pointerType: 'mouse', pressure: 0.5 });
out.mouseFull = B.mapPressure({ size: 20, opacity: 1 }, { pointerType: 'mouse', pressure: 1 });
out.touch = B.mapPressure({ size: 20, opacity: 1 }, { pointerType: 'touch', pressure: 0.3 });
out.penZero = B.mapPressure({ size: 20, opacity: 1 }, { pointerType: 'pen', pressure: 0 });
out.noSample = B.mapPressure({ size: 20, opacity: 1 }, null);
// toggles independentes
B.setPenPrefs({ size: false, opacity: true });
out.onlyOpacity = B.mapPressure({ size: 20, opacity: 1 }, { pointerType: 'pen', pressure: 0.1 });
B.setPenPrefs({ size: true, opacity: false });
out.onlySize = B.mapPressure({ size: 20, opacity: 1 }, { pointerType: 'pen', pressure: 0.1 });
out.persisted = JSON.parse(store.bt_pen_pressure);
// suavização leve no traço
B.setPenPrefs({ size: true, opacity: true, gamma: 1, min: 10, max: 100 });
const st = B.newStroke();
out.smooth1 = B.sampleEvent({ pointerType: 'pen', pressure: 0.2, tiltX: 10, tiltY: -5 }, st).pressure;
out.smooth2 = B.sampleEvent({ pointerType: 'pen', pressure: 1, tiltX: 10, tiltY: -5 }, st).pressure;
out.mouseSample = B.sampleEvent({ pointerType: 'mouse', pressure: 0.5 }, B.newStroke());
// coalesced: usa a lista quando existe, cai para o evento quando não
const evs = [{ pointerType: 'pen', pressure: 0.2 }, { pointerType: 'pen', pressure: 0.4 }];
out.coalesced = B.coalesced({ getCoalescedEvents: () => evs }).length;
out.coalescedFallback = B.coalesced({ pointerType: 'pen', pressure: 0.3 }).length;
out.coalescedEmpty = B.coalesced({ getCoalescedEvents: () => [] }).length;
console.log(JSON.stringify(out));
"""


@unittest.skipUnless(shutil.which("node"), "node ausente")
class TestPenPressureEngine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.NamedTemporaryFile(
                "w", suffix=".js", delete=False, encoding="utf-8") as f:
            f.write(NODE_HARNESS)
            cls.harness = f.name
        r = subprocess.run(
            ["node", cls.harness, os.path.join(ROOT_DIR, "ui", "brush_engine.js")],
            capture_output=True, text=True, encoding="utf-8", timeout=60)
        if r.returncode != 0:
            raise AssertionError(f"node falhou: {r.stderr[-2000:]}")
        cls.out = json.loads(r.stdout.strip().splitlines()[-1])

    def test_curve_endpoints_and_gamma(self):
        o = self.out
        self.assertAlmostEqual(o["f0"], 0.10)   # mínimo padrão 10%
        self.assertAlmostEqual(o["f1"], 1.00)   # máximo padrão 100%
        self.assertAlmostEqual(o["fMid"], 0.55)
        self.assertGreater(o["fSoft"], o["fMid"])  # gama < 1: forte com pouca força
        self.assertLess(o["fHard"], o["fMid"])     # gama > 1: exige apertar
        self.assertAlmostEqual(o["fMinMax"], 0.60)

    def test_pen_modulates_mouse_and_touch_do_not(self):
        o = self.out
        self.assertLess(o["penLight"]["size"], 20)
        self.assertLess(o["penLight"]["opacity"], 1)
        self.assertAlmostEqual(o["penFull"]["size"], 20)
        self.assertAlmostEqual(o["penFull"]["opacity"], 0.8)
        for key in ("mouse", "mouseFull", "touch", "penZero", "noSample"):
            self.assertEqual(o[key]["size"], 20, key)
            self.assertEqual(o[key]["opacity"], 1, key)
            self.assertFalse(o[key]["pen"], key)

    def test_independent_toggles_and_persistence(self):
        o = self.out
        self.assertEqual(o["onlyOpacity"]["size"], 20)
        self.assertLess(o["onlyOpacity"]["opacity"], 1)
        self.assertLess(o["onlySize"]["size"], 20)
        self.assertEqual(o["onlySize"]["opacity"], 1)
        self.assertTrue(o["persisted"]["size"])
        self.assertFalse(o["persisted"]["opacity"])

    def test_smoothing_and_coalesced(self):
        o = self.out
        self.assertAlmostEqual(o["smooth1"], 0.2)
        self.assertGreater(o["smooth2"], 0.2)
        self.assertLess(o["smooth2"], 1)  # EMA: aproxima sem pular
        self.assertEqual(o["mouseSample"]["pointerType"], "mouse")
        self.assertEqual(o["coalesced"], 2)
        self.assertEqual(o["coalescedFallback"], 1)
        self.assertEqual(o["coalescedEmpty"], 1)


class TestPenPressureWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = load("studio_ui.html")
        cls.engine = load("ui", "brush_engine.js")
        cls.pixel = load("ui", "pixel_editor.js")
        cls.video = load("ui", "video_studio.js")
        cls.m3d = load("ui", "model3d_studio.js")

    def test_controls_in_three_editors(self):
        # imagens + vídeo (data-tool-opt pressure) e pintura 3D
        self.assertEqual(self.html.count('class="bt-pen-controls"'), 3)
        for token in ("Caneta → tamanho", "Caneta → opacidade",
                      "Curva caneta", "bt-pen-diag", "bt_pen_pressure"):
            self.assertIn(token, self.engine)

    def test_opacity_slider_renamed(self):
        self.assertIn('Opacidade: <strong id="ed-brush-op-lbl">', self.html)
        self.assertIn('Opacidade: <strong id="vid-brush-op-lbl">', self.html)
        self.assertNotIn('Pressão: <strong id="ed-brush-op-lbl">', self.html)

    def test_image_editor_samples_pen(self):
        self.assertIn("mapPressure", self.pixel)
        self.assertIn("sampleEvent(e, state.brushStroke)", self.pixel)
        self.assertIn("coalesced(e)", self.pixel)
        self.assertIn("state.penSample = null", self.pixel)

    def test_video_editor_samples_pen(self):
        self.assertIn("mapPressure", self.video)
        self.assertIn("sampleEvent(ev, vidState.brushStroke)", self.video)
        self.assertIn("coalesced(e)", self.video)
        # o caminho antigo (só opacidade crua) saiu
        self.assertNotIn("ptrPressure", self.video)

    def test_3d_paint_samples_pen(self):
        self.assertIn("penMap3d", self.m3d)
        self.assertIn("sampleEvent(e, st.brushStroke)", self.m3d)
        self.assertIn("tr.sizes", self.m3d)    # traços 3D por ponto
        self.assertIn("tr.alphas", self.m3d)

    def test_version_pins(self):
        self.assertEqual(load("VERSION").strip(), "1.13.13")
        self.assertIn("v1.13.13 (Atual)", self.html)
        self.assertIn("## v1.13.4", load("CHANGELOG.md"))


if __name__ == "__main__":
    unittest.main()

"""Estabilizador de traço (Fase 2.1 do plano do editor profissional).

Motor compartilhado: corda (pull-string) com média móvel curta ou média
móvel ponderada, força 0-100 persistida, teto de atraso, compensação ao
soltar e prévia real vs desenhado. Desligado (0) e pixel art = idêntico
ao traço cru. Consumidores: Imagens (incl. máscara/máscara rápida/arte),
Animação/Vídeo e Pintura 3D (UV + traços).
"""
import json
import math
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
out.defaults = B.stabPrefs();
// traço sintético tremido: reta com zigzag +-3
function run(amount, mode, extra) {
  const st = B.newStroke();
  const ys = []; let maxLag = 0; const pts = [];
  for (let i = 0; i <= 60; i++) {
    const x = i * 4, y = 100 + (i % 2 ? 3 : -3);
    const p = B.stabilizePoint(st, x, y, { amount, mode, ...(extra || {}) });
    ys.push(p.y); pts.push([p.x, p.y]); maxLag = Math.max(maxLag, p.lag);
  }
  const mean = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sd = Math.sqrt(ys.reduce((a, b) => a + (b - mean) ** 2, 0) / ys.length);
  const fin = B.finishStabilizer(st, { x: 240, y: 103 });
  return { sd, maxLag, pts, finLen: fin.length, finLast: fin[fin.length - 1] || null };
}
out.off = run(0, 'pull');
out.pull25 = run(25, 'pull');
out.pull60 = run(60, 'pull');
out.pull100 = run(100, 'pull');
out.avg60 = run(60, 'average');
out.avg100 = run(100, 'average');
out.pixelArt = run(80, 'pull', { pixelArt: true });
// primeiro ponto nasce no real (clique sem atraso) e prévia da corda
const st2 = B.newStroke();
out.first = B.stabilizePoint(st2, 10, 20, { amount: 80 });
for (let i = 1; i <= 10; i++) B.stabilizePoint(st2, 10 + i * 6, 20, { amount: 80 });
out.preview = B.stabilizerPreview(st2);
out.finish2 = B.finishStabilizer(st2, { x: 70, y: 20 });
out.previewAfterFinish = B.stabilizerPreview(st2);
// persistência + normalização (teto 0-100, modo inválido cai para corda)
B.setStabPrefs({ amount: 140, mode: 'average', preview: false });
out.persisted = JSON.parse(store.bt_stroke_stabilizer);
out.normalized = B.normalizeStabPrefs({ amount: -5, mode: 'xyz' });
// escala (zoom): corda em px de tela — scale 2 dobra o atraso em px do canvas
out.scaled = run(60, 'pull', { scale: 2 });
console.log(JSON.stringify(out));
"""


@unittest.skipUnless(shutil.which("node"), "node ausente")
class TestStabilizerEngine(unittest.TestCase):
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

    def test_defaults(self):
        self.assertEqual(self.out["defaults"],
                         {"amount": 25, "mode": "pull", "preview": True})

    def test_off_is_identical_to_raw(self):
        off = self.out["off"]
        self.assertAlmostEqual(off["sd"], 3.0, places=2)
        self.assertEqual(off["maxLag"], 0)
        self.assertEqual(off["finLen"], 0)  # já está no ponto real
        for i, (x, y) in enumerate(off["pts"]):
            self.assertEqual((x, y), (i * 4, 100 + (3 if i % 2 else -3)))

    def test_pixel_art_ignores_stabilizer(self):
        pa = self.out["pixelArt"]
        self.assertAlmostEqual(pa["sd"], 3.0, places=2)
        self.assertEqual(pa["maxLag"], 0)

    def test_tremor_is_smoothed_both_modes(self):
        for key in ("pull25", "pull60", "pull100", "avg60", "avg100"):
            self.assertLess(self.out[key]["sd"], 1.6, key)  # cru: 3.0
        self.assertLess(self.out["avg60"]["sd"], self.out["pull60"]["sd"])

    def test_lag_is_capped(self):
        # teto duro ~1,35 x corda máxima (32px de tela) + 1
        self.assertLessEqual(self.out["pull100"]["maxLag"], 45)
        self.assertLessEqual(self.out["avg100"]["maxLag"], 45)
        self.assertLess(self.out["pull25"]["maxLag"], self.out["pull100"]["maxLag"])

    def test_finish_reaches_real_point(self):
        for key in ("pull25", "pull60", "pull100", "avg60"):
            last = self.out[key]["finLast"]
            self.assertEqual((last["x"], last["y"]), (240, 103), key)
            self.assertGreater(self.out[key]["finLen"], 0, key)
            self.assertLessEqual(self.out[key]["finLen"], 32, key)  # teto de passos

    def test_first_point_and_preview(self):
        self.assertEqual((self.out["first"]["x"], self.out["first"]["y"]), (10, 20))
        pv = self.out["preview"]
        self.assertIsNotNone(pv)
        self.assertLess(pv["drawn"]["x"], pv["raw"]["x"])  # desenhado atrás do real
        self.assertIsNone(self.out["previewAfterFinish"])
        self.assertEqual(self.out["finish2"][-1], {"x": 70, "y": 20})

    def test_persistence_and_normalization(self):
        self.assertEqual(self.out["persisted"],
                         {"amount": 100, "mode": "average", "preview": False})
        self.assertEqual(self.out["normalized"]["amount"], 0)
        self.assertEqual(self.out["normalized"]["mode"], "pull")

    def test_scale_keeps_screen_cord(self):
        self.assertGreater(self.out["scaled"]["maxLag"], self.out["pull60"]["maxLag"])


class TestStabilizerWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = load("ui", "brush_engine.js")
        cls.pixel = load("ui", "pixel_editor.js")
        cls.video = load("ui", "video_studio.js")
        cls.m3d = load("ui", "model3d_studio.js")

    def test_ui_in_shared_pen_controls(self):
        # mesmo bloco sob demanda das opções do pincel, nos três editores
        for token in ("Estabilizador:", "data-stab=\"amount\"", "data-stab=\"mode\"",
                      "Corda (pull-string)", "Média móvel", "Prévia da corda",
                      "bt_stroke_stabilizer"):
            self.assertIn(token, self.engine)

    def test_image_editor_consumers(self):
        # pincel/lápis/borracha/spray/clone + máscara/quick mask pelo mesmo
        # paintStrokePoint; arte estabiliza o caminho; fim compensa
        for token in ("stabPixelArt", "stabPoint(pt)", "stabFinishPoints(state.lastPt)",
                      "stabilizerPreview(state.brushStroke)",
                      "['pencil', 'brush', 'eraser', 'spray', 'clone']"):
            self.assertIn(token, self.pixel)

    def test_video_consumers(self):
        for token in ("stabPoint(pt)", "stabFinish(vidState.lastPt)",
                      "vidState.stabPreview", "Math.max(vidState.w, vidState.h) <= 320"):
            self.assertIn(token, self.video)

    def test_3d_consumers(self):
        for token in ("stabScreen(sx, sy)", "finishStabilizer(st.brushStroke, drag.stabRaw)",
                      "st.stabPreview", "applyPaintHit"):
            self.assertIn(token, self.m3d)


if __name__ == "__main__":
    unittest.main()

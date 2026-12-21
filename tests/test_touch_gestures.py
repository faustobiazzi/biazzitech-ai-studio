"""Multi-touch configurável (Toque & Gestos) nos três editores (v1.13.2).

Máquina de gestos pura no motor compartilhado: 1 dedo desenha ou move,
2 dedos pinça/pan/gira, toque rápido 2/3 dedos, toque longo, rejeição de
palma, cancelamento do traço ao entrar o 2º dedo e config persistida.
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
const T = global.BtTouch;
const out = {};
const ev = (type, id, x, y, t, pointerType) =>
  ({ type, id, x, y, t, pointerType: pointerType || 'touch' });
function rig(prefs) {
  const log = { transforms: [], pans: [], actions: [], cancels: 0 };
  const m = T.createGestureMachine({
    prefs: () => prefs || T.prefs(),
    onTransform: tr => log.transforms.push(tr),
    onPan: (dx, dy) => log.pans.push([dx, dy]),
    onAction: (a, pt) => log.actions.push(a),
    onCancelStroke: () => { log.cancels++; },
  });
  return { m, log };
}
// config: padrão, normalização e persistência
out.defaults = T.prefs();
T.setPrefs({ oneFinger: 'pan', twoTap: 'off', floatButtons: ['undo', 'bogus', 'undo'], floatSide: 'x' });
out.saved = JSON.parse(store.bt_touch_gestures);
T.setPrefs({ ...T.DEFAULTS });
// mouse e caneta passam direto
{
  const { m, log } = rig();
  out.mousePass = m.handle(ev('down', 1, 0, 0, 0, 'mouse'));
  out.penPass = m.handle(ev('down', 2, 0, 0, 10, 'pen'));
  out.mouseCancels = log.cancels;
}
// 1 dedo desenha (passa) e 2º dedo cancela o traço e vira gesto
{
  const { m, log } = rig();
  out.oneDown = m.handle(ev('down', 1, 100, 100, 0));
  out.oneMove = m.handle(ev('move', 1, 110, 100, 16));
  out.twoDown = m.handle(ev('down', 2, 200, 100, 32));
  out.cancelsOnSecond = log.cancels;
  // pinça: afasta os dedos (dist 90 -> 140), centro anda +15
  m.handle(ev('move', 2, 250, 100, 48));
  out.pinch = log.transforms[log.transforms.length - 1];
  // girar: dedo 2 vai para baixo do dedo 1 (ângulo ~90 graus)
  m.handle(ev('move', 2, 110, 240, 64));
  out.rotate = log.transforms[log.transforms.length - 1];
  out.upOne = m.handle(ev('up', 2, 110, 240, 80));
  out.moveAfterGesture = m.handle(ev('move', 1, 130, 100, 96)); // não desenha
  out.upLast = m.handle(ev('up', 1, 130, 100, 112));
  out.actionsAfterPinch = log.actions; // gesto longo/movido não vira tap
}
// toggles desligados zeram o transform
{
  const { m, log } = rig({ ...T.DEFAULTS, pinch: false, pan: false, rotate: false });
  m.handle(ev('down', 1, 0, 0, 0));
  m.handle(ev('down', 2, 100, 0, 10));
  m.handle(ev('move', 2, 200, 50, 20));
  out.disabledTransform = log.transforms[0];
}
// 1 dedo = mover a tela
{
  const { m, log } = rig({ ...T.DEFAULTS, oneFinger: 'pan' });
  out.panDown = m.handle(ev('down', 1, 50, 50, 0));
  m.handle(ev('move', 1, 70, 65, 16));
  out.pans = log.pans;
  out.panUp = m.handle(ev('up', 1, 70, 65, 32));
}
// toque rápido 2 dedos = desfazer; 3 dedos = refazer
{
  const { m, log } = rig();
  m.handle(ev('down', 1, 100, 100, 0));
  m.handle(ev('down', 2, 200, 100, 40));
  m.handle(ev('up', 2, 200, 100, 120));
  m.handle(ev('up', 1, 100, 100, 140));
  out.twoTap = log.actions;
  out.twoTapCancels = log.cancels;
}
{
  const { m, log } = rig();
  m.handle(ev('down', 1, 100, 100, 0));
  m.handle(ev('down', 2, 200, 100, 30));
  m.handle(ev('down', 3, 300, 100, 60));
  m.handle(ev('up', 3, 300, 100, 120));
  m.handle(ev('up', 2, 200, 100, 130));
  m.handle(ev('up', 1, 100, 100, 140));
  out.threeTap = log.actions;
}
// toque longo parado dispara e cancela; movendo não dispara
{
  const { m, log } = rig();
  m.handle(ev('down', 1, 100, 100, 0));
  out.longEarly = m.checkLongPress(300);
  out.longFired = m.checkLongPress(600);
  out.longActions = log.actions;
  out.longCancels = log.cancels;
  out.moveAfterLong = m.handle(ev('move', 1, 105, 100, 650));
}
{
  const { m, log } = rig();
  m.handle(ev('down', 1, 100, 100, 0));
  m.handle(ev('move', 1, 160, 100, 100));
  out.longMoved = m.checkLongPress(700);
  out.longMovedActions = log.actions;
}
// rejeição de palma: caneta recente => toque não desenha; desligada desenha
{
  const { m, log } = rig();
  m.handle(ev('move', 9, 0, 0, 0, 'pen')); // hover da caneta
  out.palmDown = m.handle(ev('down', 1, 100, 100, 500));
  out.palmMove = m.handle(ev('move', 1, 120, 100, 550));
  out.palmCancels = log.cancels;
  m.handle(ev('up', 1, 120, 100, 600));
  out.afterPalmDown = m.handle(ev('down', 2, 100, 100, 5000)); // caneta longe: desenha
}
{
  const { m } = rig({ ...T.DEFAULTS, palm: false });
  m.handle(ev('move', 9, 0, 0, 0, 'pen'));
  out.noPalmDown = m.handle(ev('down', 1, 100, 100, 500));
}
// pointercancel limpa sem ação
{
  const { m, log } = rig();
  m.handle(ev('down', 1, 100, 100, 0));
  m.handle(ev('down', 2, 200, 100, 40));
  m.handle(ev('cancel', 2, 200, 100, 100));
  m.handle(ev('cancel', 1, 100, 100, 110));
  out.cancelActions = log.actions;
  out.afterCancelDown = m.handle(ev('down', 3, 0, 0, 200));
}
console.log(JSON.stringify(out));
"""


@unittest.skipUnless(shutil.which("node"), "node ausente")
class TestTouchGestureMachine(unittest.TestCase):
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

    def test_config_defaults_normalize_persist(self):
        o = self.out
        self.assertEqual(o["defaults"]["oneFinger"], "draw")
        self.assertEqual(o["defaults"]["twoTap"], "undo")
        self.assertEqual(o["defaults"]["threeTap"], "redo")
        self.assertEqual(o["defaults"]["longPress"], "eyedropper")
        self.assertTrue(o["defaults"]["palm"])
        self.assertEqual(o["saved"]["oneFinger"], "pan")
        self.assertEqual(o["saved"]["twoTap"], "off")
        self.assertEqual(o["saved"]["floatButtons"], ["undo"])  # bogus/duplicado fora
        self.assertEqual(o["saved"]["floatSide"], "right")       # inválido volta ao padrão

    def test_mouse_and_pen_pass_through(self):
        o = self.out
        self.assertEqual(o["mousePass"], "pass")
        self.assertEqual(o["penPass"], "pass")
        self.assertEqual(o["mouseCancels"], 0)

    def test_pinch_pan_rotate_and_stroke_cancel(self):
        o = self.out
        self.assertEqual(o["oneDown"], "pass")
        self.assertEqual(o["oneMove"], "pass")
        self.assertEqual(o["twoDown"], "consume")
        self.assertEqual(o["cancelsOnSecond"], 1)  # rollback do traço
        self.assertAlmostEqual(o["pinch"]["scale"], 140 / 90, places=3)
        self.assertAlmostEqual(o["pinch"]["dx"], 25, places=3)
        self.assertGreater(o["rotate"]["rotDeg"], 45)
        self.assertEqual(o["moveAfterGesture"], "consume")  # dedo restante não desenha
        self.assertEqual(o["actionsAfterPinch"], [])

    def test_transform_toggles_off(self):
        tr = self.out["disabledTransform"]
        self.assertEqual(tr["scale"], 1)
        self.assertEqual(tr["dx"], 0)
        self.assertEqual(tr["dy"], 0)
        self.assertEqual(tr["rotDeg"], 0)

    def test_one_finger_pan(self):
        o = self.out
        self.assertEqual(o["panDown"], "consume")
        self.assertEqual(o["pans"], [[20, 15]])
        self.assertEqual(o["panUp"], "consume")

    def test_two_and_three_finger_tap(self):
        self.assertEqual(self.out["twoTap"], ["undo"])
        self.assertEqual(self.out["twoTapCancels"], 1)
        self.assertEqual(self.out["threeTap"], ["redo"])

    def test_long_press(self):
        o = self.out
        self.assertFalse(o["longEarly"])
        self.assertTrue(o["longFired"])
        self.assertEqual(o["longActions"], ["eyedropper"])
        self.assertEqual(o["longCancels"], 1)
        self.assertEqual(o["moveAfterLong"], "consume")
        self.assertFalse(o["longMoved"])
        self.assertEqual(o["longMovedActions"], [])

    def test_palm_rejection(self):
        o = self.out
        self.assertEqual(o["palmDown"], "consume")
        self.assertEqual(o["palmMove"], "consume")
        self.assertEqual(o["palmCancels"], 0)  # palma não cancela traço da caneta
        self.assertEqual(o["afterPalmDown"], "pass")
        self.assertEqual(o["noPalmDown"], "pass")

    def test_pointercancel_no_action(self):
        o = self.out
        self.assertEqual(o["cancelActions"], [])
        self.assertEqual(o["afterCancelDown"], "pass")


class TestTouchWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = load("studio_ui.html")
        cls.engine = load("ui", "brush_engine.js")
        cls.css = load("ui", "studio.css")
        cls.pixel = load("ui", "pixel_editor.js")
        cls.video = load("ui", "video_studio.js")
        cls.m3d = load("ui", "model3d_studio.js")

    def test_settings_window_and_button(self):
        for token in ("Toque &amp; Gestos", "bt_touch_gestures", "openTouchSettings",
                      "Rejeição de palma", "Botões flutuantes", 'role="dialog"'):
            self.assertIn(token, self.engine)
        self.assertIn("data-pen-touch", self.engine)  # botão nas opções do pincel (3 editores)

    def test_attach_three_editors(self):
        self.assertIn("BtTouch.attach(vp", self.pixel)
        self.assertIn("BtTouch.attach(stage", self.video)
        self.assertIn("BtTouch.attach(targetEl", self.m3d)
        for src in (self.pixel, self.video, self.m3d):
            self.assertIn("mountFloating", src)
            self.assertIn("onCancelStroke", src)

    def test_view_rotation_image_and_video(self):
        self.assertIn("state.viewRot", self.pixel)
        self.assertIn("vidState.viewRot", self.video)
        # enquadrar endireita a vista
        self.assertIn("state.viewRot = 0", self.pixel)

    def test_pointercancel_and_touch_action(self):
        self.assertIn("pointercancel", self.pixel)
        self.assertIn("pointercancel", self.video)
        self.assertIn("touchAction = 'none'", self.engine)
        self.assertIn(".bt-touch-float-btn", self.css)
        self.assertIn("44px", self.css)

    def test_version_pins(self):
        self.assertEqual(load("VERSION").strip(), "1.13.14")
        self.assertIn("Multi-touch configurável", self.html)
        self.assertIn("Multi-touch configurável", load("CHANGELOG.md"))


if __name__ == "__main__":
    unittest.main()

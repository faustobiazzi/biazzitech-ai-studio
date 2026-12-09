"""Testes do mockup de máscara VTuber (patch v1.10.32).

Cobertura sem webcam/internet:
- modelo pré-definido como rig compatível com o Rig 2D existente
  (bones/parent/len/angle/part, pose e computeWorldPose reaproveitados);
- adaptador face mesh -> parâmetros com landmarks/blendshapes falsos;
- clamps, calibração de neutro, sensibilidade e suavização;
- importação de parte/imagem única via .btmask v1 sanitizado;
- render transparente em canvas (clearRect, sem fundo pintado);
- rotas localhost OBS/rastreamento/estado, CSP global intacta e exceção
  mínima só na página de rastreamento;
- UI acessível/mobile e docs do lote.
"""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from _env import ROOT, clear_data, write_env

import studio_server

HARNESS = r"""
global.window = global;
global.addEventListener = () => {};
global.localStorage = { getItem: () => null, setItem: () => {} };
global.document = {
  body: { dataset: {} },
  readyState: 'complete',
  getElementById: () => null,
  querySelectorAll: () => [],
  querySelector: () => null,
  addEventListener: () => {},
};
global.Image = class {
  constructor() { this.naturalWidth = 200; this.naturalHeight = 200; }
  set src(v) { this._src = v; if (this.onload) this.onload(); }
  get src() { return this._src; }
};
require(process.argv[2]); // ui/video_rig2d.js
require(process.argv[3]); // ui/vtuber_mask.js
const M = window.BtVtuberMask;
const rig = M.createMaskRig();
const neutralPose = M.rigPose(rig, {});
const movedPose = M.rigPose(rig, { headX: 1, headY: -1, roll: 1, brow: 1 });
const neutralWorld = window.VidRig2D.computeWorldPose(rig, neutralPose);
const interp = window.VidRig2D.interpolatePose(rig, neutralPose, movedPose, 0.5);

function fakeResult() {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const set = (i, x, y) => { lm[i] = { x, y, z: 0 }; };
  set(1, 0.56, 0.50);      // nariz deslocado
  set(10, 0.50, 0.18);     // testa
  set(152, 0.50, 0.82);    // queixo
  set(33, 0.36, 0.42);     // olho A externo
  set(133, 0.46, 0.42);
  set(159, 0.41, 0.39); set(145, 0.41, 0.45);
  set(263, 0.64, 0.44);    // olho B externo (roll)
  set(362, 0.54, 0.44);
  set(386, 0.59, 0.41); set(374, 0.59, 0.47);
  set(468, 0.43, 0.42);    // íris A
  set(473, 0.61, 0.44);    // íris B
  set(61, 0.42, 0.68); set(291, 0.58, 0.68);
  set(13, 0.50, 0.66); set(14, 0.50, 0.72);
  const cats = [
    ['eyeBlinkLeft', 0.8], ['eyeBlinkRight', 0.2],
    ['jawOpen', 0.65], ['mouthSmileLeft', 0.7], ['mouthSmileRight', 0.5],
    ['browInnerUp', 0.6], ['browDownLeft', 0.1], ['browDownRight', 0.1],
    ['eyeLookInLeft', 0.4], ['eyeLookOutRight', 0.4],
    ['eyeLookOutLeft', 0], ['eyeLookInRight', 0],
    ['eyeLookUpLeft', 0.1], ['eyeLookUpRight', 0.1],
    ['eyeLookDownLeft', 0.3], ['eyeLookDownRight', 0.3],
  ].map(([categoryName, score]) => ({ categoryName, score }));
  return { faceLandmarks: [lm], faceBlendshapes: [{ categories: cats }] };
}

const calls = { clearRect: [], drawImage: 0, fill: 0, stroke: 0 };
function mockCtx() {
  return {
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
    transform() {}, beginPath() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, closePath() {}, arc() {},
    ellipse() {}, clip() {}, setLineDash() {}, strokeRect() {}, fillRect() {},
    clearRect(...a) { calls.clearRect.push(a); },
    drawImage() { calls.drawImage++; },
    fill() { calls.fill++; }, stroke() { calls.stroke++; },
  };
}
M.renderMask(mockCtx(), rig, { mouthOpen: 0.7, blinkL: 0.5 }, 640, 640, {});

const importedRig = M.createMaskRig();
const cfgIn = {
  format: 'biazzitech-mask', version: 1, sensitivity: 99, smoothing: -1,
  mirror: false, neutral: { headX: 5, blinkL: -2 },
  parts: {
    face: { dataUrl: 'data:image/png;base64,AAAA', w: 99999, h: 10,
            scale: 99, offsetX: 9999, rotOffset: 999, flipH: true,
            sourceRect: [0.8, 0.8, 0.9, 0.9] },
    mouth: { dataUrl: 'data:text/html;base64,AAAA' },
    desconhecida: { dataUrl: 'data:image/png;base64,AAAA' },
  },
};
const cfg = M.applyConfigToRig(importedRig, cfgIn);
const roundTrip = M.configFromRig(importedRig, cfg);
const beforeImported = calls.drawImage;
M.renderMask(mockCtx(), importedRig, {}, 320, 320, {});

console.log(JSON.stringify({
  partIds: M.PART_DEFS.map(p => p.id),
  boneIds: rig.bones.map(b => b.id),
  bones: rig.bones,
  template: rig.template,
  neutralPose, movedPose, interp,
  anchors: Object.fromEntries(Object.entries(neutralWorld)
    .map(([k, v]) => [k, { x1: v.x1, y1: v.y1, x2: v.x2, y2: v.y2 }])),
  clamped: M.normalizeParams({ headX: 99, blinkL: -3, mouthOpen: 4, lixo: 1 }),
  trackedMirror: M.paramsFromFaceMesh(fakeResult(), { mirror: true }),
  trackedPlain: M.paramsFromFaceMesh(fakeResult(), { mirror: false }),
  trackedEmpty: M.paramsFromFaceMesh({}, {}),
  calibrated: M.applyCalibration(
    { headX: 0.6, blinkL: 0.2, mouthOpen: 0.8 },
    { headX: 0.1, blinkL: 0.5, mouthOpen: 0.3 }, 2),
  smoothed: M.smoothParams({ headX: 0 }, { headX: 1 }, 0.5),
  cfg, roundTrip,
  render: { clearRect: calls.clearRect, drawImage: calls.drawImage,
            importedDraws: calls.drawImage - beforeImported,
            fill: calls.fill, stroke: calls.stroke },
  mediapipe: M.MEDIAPIPE,
}));
"""


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _run_node():
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node não disponível")
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as tf:
        tf.write(HARNESS)
        tmp = tf.name
    try:
        res = subprocess.run(
            [node, tmp, os.path.join(ROOT, "ui", "video_rig2d.js"),
             os.path.join(ROOT, "ui", "vtuber_mask.js")],
            capture_output=True, text=True, timeout=60,
        )
    finally:
        os.unlink(tmp)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


class TestVtuberMaskNode(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = _run_node()

    def test_predefined_mask_reuses_rig2d_bones_and_parts(self):
        self.assertEqual(self.r["template"], "vtuber-mask-v1")
        self.assertEqual(
            self.r["partIds"],
            ["hairBack", "face", "eyeL", "eyeR", "browL", "browR",
             "mouth", "hairFront", "accessory"],
        )
        self.assertEqual(self.r["boneIds"][:2], ["root", "head"])
        for bone in self.r["bones"][2:]:
            self.assertEqual(bone["parent"], "head")
            self.assertIn("len", bone)
            self.assertIn("angle", bone)
            self.assertIn("part", bone)
            self.assertIn("meshBind", bone)

    def test_anchors_and_pose_interpolation(self):
        anchors = self.r["anchors"]
        self.assertAlmostEqual(anchors["head"]["x2"], 320)
        self.assertLess(anchors["eyeL"]["x2"], anchors["face"]["x2"])
        self.assertGreater(anchors["eyeR"]["x2"], anchors["face"]["x2"])
        self.assertGreater(anchors["mouth"]["y2"], anchors["eyeL"]["y2"])
        self.assertGreater(self.r["movedPose"]["rootX"],
                           self.r["neutralPose"]["rootX"])
        self.assertLess(self.r["movedPose"]["rootY"],
                        self.r["neutralPose"]["rootY"])
        self.assertGreater(self.r["interp"]["rootX"],
                           self.r["neutralPose"]["rootX"])
        self.assertLess(self.r["interp"]["rootX"],
                        self.r["movedPose"]["rootX"])

    def test_params_clamped(self):
        self.assertEqual(self.r["clamped"]["headX"], 1)
        self.assertEqual(self.r["clamped"]["blinkL"], 0)
        self.assertEqual(self.r["clamped"]["mouthOpen"], 1)
        self.assertNotIn("lixo", self.r["clamped"])

    def test_fake_landmarks_and_blendshapes_map_to_params(self):
        tracked = self.r["trackedMirror"]
        self.assertIsNotNone(tracked)
        # Espelhado: blink esquerdo da máscara vem do olho direito do usuário.
        self.assertAlmostEqual(tracked["blinkL"], 0.2)
        self.assertAlmostEqual(tracked["blinkR"], 0.8)
        self.assertAlmostEqual(tracked["mouthOpen"], 0.65)
        self.assertAlmostEqual(tracked["smile"], 0.6)
        self.assertGreater(tracked["brow"], 0)
        self.assertNotEqual(tracked["headX"], 0)
        self.assertNotEqual(tracked["yaw"], 0)
        plain = self.r["trackedPlain"]
        self.assertAlmostEqual(plain["blinkL"], 0.8)
        self.assertAlmostEqual(plain["headX"], -tracked["headX"])
        self.assertIsNone(self.r["trackedEmpty"])

    def test_calibration_sensitivity_and_smoothing(self):
        calibrated = self.r["calibrated"]
        self.assertAlmostEqual(calibrated["headX"], 1)  # (0.6-0.1)*2, clamp
        self.assertEqual(calibrated["blinkL"], 0)       # abaixo do neutro
        self.assertAlmostEqual(calibrated["mouthOpen"], 1)
        self.assertAlmostEqual(self.r["smoothed"]["headX"], 0.5)

    def test_btmask_sanitizes_and_roundtrips_imported_part(self):
        cfg = self.r["cfg"]
        self.assertEqual(cfg["format"], "biazzitech-mask")
        self.assertEqual(cfg["version"], 1)
        self.assertEqual(cfg["sensitivity"], 2.5)
        self.assertEqual(cfg["smoothing"], 0)
        self.assertFalse(cfg["mirror"])
        self.assertEqual(sorted(cfg["parts"]), ["face"])
        face = cfg["parts"]["face"]
        self.assertEqual(face["w"], 4096)
        self.assertEqual(face["scale"], 4)
        self.assertEqual(face["offsetX"], 640)
        self.assertEqual(face["rotOffset"], 180)
        self.assertTrue(face["flipH"])
        self.assertAlmostEqual(face["sourceRect"][2], 0.2)
        self.assertEqual(self.r["roundTrip"]["parts"]["face"]["dataUrl"],
                         "data:image/png;base64,AAAA")
        self.assertGreaterEqual(self.r["render"]["importedDraws"], 1)

    def test_render_is_transparent_canvas(self):
        self.assertIn([0, 0, 640, 640], self.r["render"]["clearRect"])
        self.assertGreater(self.r["render"]["fill"], 5)
        self.assertGreater(self.r["render"]["stroke"], 5)

    def test_mediapipe_is_pinned_optional_external(self):
        mp = self.r["mediapipe"]
        self.assertIn("@mediapipe/tasks-vision@", mp["bundle"])
        self.assertTrue(mp["bundle"].startswith("https://cdn.jsdelivr.net/"))
        self.assertTrue(mp["model"].startswith("https://storage.googleapis.com/"))


class TestVtuberMaskServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0),
                                        studio_server.StudioHandler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_port}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        clear_data()
        write_env()
        with studio_server._VTUBER_LOCK:
            studio_server._VTUBER_STATE.clear()
            studio_server._VTUBER_STATE.update(
                {"source": "simulated", "params": {}, "config": None,
                 "configRev": 0, "updatedAt": 0})

    def call(self, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            self.base + path, data=data,
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def test_obs_page_transparent_with_global_csp(self):
        status, headers, body = self.call("/vtuber-obs.html")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("Content-Security-Policy"),
                         studio_server.StudioHandler.CSP)
        self.assertNotIn("cdn.jsdelivr.net",
                         headers.get("Content-Security-Policy", ""))
        text = body.decode("utf-8")
        self.assertIn("background:transparent", text)
        self.assertIn('id="vtuber-obs-canvas"', text)
        self.assertIn('/ui/vtuber_mask.js', text)

    def test_tracking_page_warns_and_has_isolated_csp(self):
        status, headers, body = self.call("/vtuber-track.html")
        self.assertEqual(status, 200)
        csp = headers.get("Content-Security-Policy", "")
        self.assertEqual(csp, studio_server.StudioHandler.VTUBER_TRACK_CSP)
        self.assertIn("https://cdn.jsdelivr.net", csp)
        self.assertIn("https://storage.googleapis.com", csp)
        self.assertNotIn("unsafe-eval'", csp.replace("wasm-unsafe-eval", ""))
        text = body.decode("utf-8")
        self.assertIn("Módulo opcional externo", text)
        self.assertIn("nenhum frame é enviado ou gravado", text)
        self.assertIn('id="vtuber-track-start"', text)
        self.assertIn('id="vtuber-track-stop"', text)

    def test_state_clamps_params_and_sanitizes_config(self):
        cfg = {
            "format": "biazzitech-mask", "version": 1, "sensitivity": 99,
            "parts": {
                "face": {"dataUrl": "data:image/png;base64,AAAA", "w": 99999},
                "mouth": {"dataUrl": "data:text/html;base64,AAAA"},
                "lixo": {"dataUrl": "data:image/png;base64,AAAA"},
            },
        }
        status, _, body = self.call("/api/vtuber/state", {
            "source": "tracking",
            "params": {"headX": 99, "blinkL": -2, "frame": "nao-vai"},
            "config": cfg,
        })
        self.assertEqual(status, 200, body)
        status, _, body = self.call("/api/vtuber/state")
        data = json.loads(body)
        self.assertEqual(data["source"], "tracking")
        self.assertEqual(data["params"]["headX"], 1)
        self.assertEqual(data["params"]["blinkL"], 0)
        self.assertNotIn("frame", data["params"])
        self.assertEqual(sorted(data["config"]["parts"]), ["face"])
        self.assertEqual(data["config"]["sensitivity"], 2.5)
        self.assertEqual(data["configRev"], 1)
        # Polling do OBS com a revisão conhecida não reenvia imagens.
        _, _, body = self.call("/api/vtuber/state?configRev=1")
        self.assertIsNone(json.loads(body)["config"])
        _, _, body = self.call("/api/vtuber/state?paramsOnly=1")
        self.assertIsNone(json.loads(body)["config"])

    def test_non_local_client_is_refused(self):
        handler = studio_server.StudioHandler.__new__(
            studio_server.StudioHandler)
        handler.client_address = ("192.168.0.50", 12345)
        sent = {}
        handler._send_json = lambda code, payload: sent.update(
            {"code": code, "payload": payload})
        handler._send_vtuber_page(b"<html></html>")
        self.assertEqual(sent["code"], 403)
        self.assertFalse(handler._is_local())


class TestVtuberMaskStatic(unittest.TestCase):
    def test_ui_entry_modal_sliders_and_imports(self):
        html = _load("studio_ui.html")
        self.assertIn('id="vid-vtuber-btn"', html)
        self.assertIn("Máscara VTuber (mockup)", html)
        self.assertIn('id="vtuber-overlay"', html)
        self.assertIn('role="dialog"', html)
        for param in ("headX", "headY", "roll", "yaw", "pitch", "blinkL",
                      "blinkR", "gazeX", "gazeY", "brow", "mouthOpen", "smile"):
            self.assertIn(f'data-vtuber-param="{param}"', html)
        for cid in ("vtuber-canvas", "vtuber-reset", "vtuber-calibrate",
                    "vtuber-sensitivity", "vtuber-smoothing", "vtuber-mirror",
                    "vtuber-guides", "vtuber-part-select", "vtuber-part-pick",
                    "vtuber-single-pick", "vtuber-export", "vtuber-import-pick",
                    "vtuber-track-open", "vtuber-obs-open", "vtuber-status"):
            self.assertIn(f'id="{cid}"', html)
        self.assertIn("Gravar p/ timeline (futuro)", html)
        self.assertLess(html.index('/ui/video_rig2d.js'),
                        html.index('/ui/vtuber_mask.js'))
        self.assertIn("vtuber_mask.js", studio_server.UI_FILES)

    def test_example_is_code_drawn_gecko_without_photo_asset(self):
        js = _load("ui/vtuber_mask.js")
        self.assertIn("Exemplo lagartixa/gecko (v1.10.35)", js)
        self.assertIn("sem usar a foto como textura/asset", js)
        self.assertIn("sem tronco nem patas", js)
        self.assertIn("crista/cílios discretos", js)
        self.assertIn("Lagartixa de exemplo restaurada", js)
        # Arte antiga (menina de cabelo roxo) saiu do exemplo.
        self.assertNotIn("#5b3a8e", js)
        self.assertNotIn("#6d45a8", js)
        # Formato/âncoras não mudam: mesmas partes .btmask v1.
        for part in ("hairBack", "face", "eyeL", "eyeR", "browL", "browR",
                     "mouth", "hairFront", "accessory"):
            self.assertIn(f"id: '{part}'", js)

    def test_webcam_only_after_click_limited_and_stopped(self):
        js = _load("ui/vtuber_mask.js")
        self.assertNotIn("cv2", js)
        self.assertIn("await import(MEDIAPIPE_BUNDLE)", js)
        self.assertLess(js.index("async function start()"),
                        js.index("await import(MEDIAPIPE_BUNDLE)"))
        self.assertLess(js.index("await import(MEDIAPIPE_BUNDLE)"),
                        js.index("navigator.mediaDevices.getUserMedia"))
        self.assertIn("width: { ideal: 320, max: 640 }", js)
        self.assertIn("frameRate: { ideal: 15, max: 15 }", js)
        self.assertIn("audio: false", js)
        self.assertIn("getTracks().forEach", js)
        self.assertIn("t.stop()", js)
        self.assertIn("pagehide", js)
        self.assertIn("outputFaceBlendshapes: true", js)
        self.assertIn("runningMode: 'VIDEO'", js)

    def test_css_mobile_and_transparent_preview(self):
        css = _load("ui/studio.css")
        self.assertIn(".vtuber-modal", css)
        self.assertIn("@media (max-width: 860px)", css)
        self.assertIn("@media (max-width: 560px)", css)
        self.assertIn("#vtuber-canvas", css)

    def test_docs_of_the_patch(self):
        for path in ("CHANGELOG.md", "docs/release_notes/v1.11.0.md",
                     "studio_ui.html", "docs/MANUAL_3D_E_EDICAO.md"):
            src = _load(path)
            self.assertIn("v1.10.32", src, path)
            self.assertIn("VTuber", src, path)
            self.assertIn("mockup", src.lower(), path)
        manual = _load("docs/MANUAL_3D_E_EDICAO.md")
        for kw in ("Rig 2D", ".btmask", "MediaPipe", "Apache-2.0",
                   "OBS", "Browser Source", "64-mascara-vtuber-mockup.png"):
            self.assertIn(kw, manual)


if __name__ == "__main__":
    unittest.main()

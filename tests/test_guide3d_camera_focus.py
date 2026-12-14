"""Testes da câmera da Guia 3D: projeções e foco (patch v1.10.31).

Pedido do Fausto (2026-12-07): opções de câmera na Guia 3D de referência
dos editores de Imagens e Vídeo, com tipos de câmera/projeção (ex.:
fisheye) e efeitos de foco pré-definidos.

Cobertura (node + estática, sem navegador):
- Retrocompatibilidade: câmera antiga sem os campos novos abre em
  perspectiva + sem foco; valores inválidos são clampados.
- Projeções: perspectiva inalterada, ortográfica na mesma escala no
  plano do alvo e sem convergência, fisheye (0% = perspectiva, borda
  comprimida, subdivisão de faces/grade), panorâmica cilíndrica.
- Foco: presets Retrato/Macro/Paisagem/Tilt-shift, desfoque pela
  profundidade real, buckets com blur no render, handles fora do efeito.
- Vídeo: interpolateScene interpola numéricos e troca discretos no
  ponto médio (rack focus via focusDist).
- UI/docs: controles iguais nos dois editores, sync, setters aceitando
  string, persistência JSON da cena, bake/export pelo mesmo render,
  CHANGELOG/release notes/Datalog/manual do lote.
"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


HARNESS = r"""
global.window = global;
global.addEventListener = () => {};
const calls = { fill: 0, stroke: 0, drawImage: 0, filters: [] };
function mockCtx() {
  return {
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
    closePath() {}, arc() {}, setLineDash() {}, clearRect() {}, scale() {},
    fillRect() {}, createLinearGradient() { return { addColorStop() {} }; },
    fill() { calls.fill++; }, stroke() { calls.stroke++; },
    drawImage() { calls.drawImage++; calls.filters.push(this.filter); },
    filter: 'none',
  };
}
global.document = {
  createElement() { return { width: 0, height: 0, getContext: () => mockCtx() }; },
};
require(process.argv[2]);
const G = window.EdGuide3D;
const base = { yaw: 0, pitch: 0, dist: 6.2, fov: 45, panX: 0, panY: 0 };
function proj(cam, pt) {
  const c = G.normalizeCamera(cam);
  return G.projectPt(pt || [1, 1, 0], c, G.getCameraBasis(c), 800, 600);
}
function renderScene(cam) {
  calls.fill = 0; calls.stroke = 0; calls.drawImage = 0; calls.filters = [];
  const sc = G.createDefaultScene();
  sc.camera = { ...sc.camera, ...cam, yaw: 32, pitch: 20 };
  sc.objects = [G.makeCubeObj(1), G.makeMannequinObj(1)];
  sc.selectedObjId = sc.objects[0].id;
  G.render(mockCtx(), sc, 800, 600, {});
  return {
    fill: calls.fill, stroke: calls.stroke, drawImage: calls.drawImage,
    filters: calls.filters.slice(), faces: sc._lastFaces.length,
    joints: sc._lastJoints.length,
    hitObject: !!G.hitTestObject(sc, 400, 300),
    hitSurface: !!G.hitTestSurface(sc, 400, 300),
    cameraJson: JSON.parse(JSON.stringify(sc.camera)),
  };
}
const a = G.createDefaultScene();
a.camera = { ...a.camera, projection: 'perspective', focusPreset: 'portrait',
             focusDist: 4, focusAmount: 20, distortion: 10 };
const b = G.createDefaultScene();
b.camera = { ...b.camera, projection: 'fisheye', focusPreset: 'macro',
             focusDist: 8, focusAmount: 80, distortion: 90 };
const out = {
  oldCamera: G.normalizeCamera({ yaw: 32, pitch: 20, dist: 6.2, fov: 45 }),
  clamped: G.normalizeCamera({ projection: 'x', focusPreset: 'y', distortion: 999,
                               focusAmount: -5, focusDist: 999, fov: 999 }),
  persp: proj(base),
  orthoTarget: proj({ ...base, projection: 'orthographic' }),
  orthoNear: proj({ ...base, projection: 'orthographic' }, [1, 1, 2]),
  orthoFar: proj({ ...base, projection: 'orthographic' }, [1, 1, -2]),
  perspFar: proj(base, [1, 1, -2]),
  fish0: proj({ ...base, projection: 'fisheye', distortion: 0 }),
  fishEdge: proj({ ...base, projection: 'fisheye', distortion: 100 }, [4, 0, 0]),
  perspEdge: proj(base, [4, 0, 0]),
  fishMid: proj({ ...base, projection: 'fisheye', distortion: 50 }, [4, 0, 0]),
  pano: proj({ ...base, projection: 'panoramic', distortion: 65 }, [4, 1, 0]),
  pano0: proj({ ...base, projection: 'panoramic', distortion: 0 }, [4, 1, 0]),
  perspSamePt: proj(base, [4, 1, 0]),
  presets: {
    portrait: G.applyFocusPreset(base, 'portrait'),
    macro: G.applyFocusPreset(base, 'macro'),
    landscape: G.applyFocusPreset(base, 'landscape'),
    tiltshift: G.applyFocusPreset(base, 'tiltshift'),
    none: G.applyFocusPreset({ ...base, focusAmount: 90 }, 'none'),
  },
  blurAtFocus: G.focusBlurForDepth({ ...base, focusPreset: 'macro', focusDist: 6.2, focusAmount: 85 }, 6.2),
  blurMacroFar: G.focusBlurForDepth({ ...base, focusPreset: 'macro', focusDist: 6.2, focusAmount: 85 }, 9),
  blurLandscapeFar: G.focusBlurForDepth({ ...base, focusPreset: 'landscape', focusDist: 10.54, focusAmount: 25 }, 9),
  blurNone: G.focusBlurForDepth({ ...base, focusPreset: 'none', focusAmount: 90 }, 20),
  setString: G.setCameraValue(base, 'projection', 'fisheye'),
  setFocusString: G.setCameraValue(base, 'focusPreset', 'macro'),
  renderPersp: renderScene(base),
  renderFish: renderScene({ ...base, projection: 'fisheye', distortion: 80 }),
  renderPortrait: renderScene({ ...base, focusPreset: 'portrait', focusDist: 6.2, focusAmount: 55 }),
  renderTilt: renderScene({ ...base, focusPreset: 'tiltshift', focusAmount: 70 }),
  interp25: G.interpolateScene(a, b, 0.25).camera,
  interp75: G.interpolateScene(a, b, 0.75).camera,
  subdivideQuad: G.subdividePolygon([[0,0,0],[2,0,0],[2,2,0],[0,2,0]], 4).length,
};
console.log(JSON.stringify(out));
"""


def _run_node():
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node não disponível")
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
        tf.write(HARNESS)
        tmp = tf.name
    try:
        res = subprocess.run(
            [node, tmp, os.path.join(ROOT, "ui", "guide_3d.js")],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
        )
    finally:
        os.unlink(tmp)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


class TestGuide3DCameraFocusNode(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = _run_node()

    def test_old_camera_defaults_perspective_no_focus(self):
        c = self.r["oldCamera"]
        self.assertEqual(c["projection"], "perspective")
        self.assertEqual(c["focusPreset"], "none")
        self.assertEqual(c["focusAmount"], 0)
        self.assertEqual(c["distortion"], 65)

    def test_invalid_values_clamped(self):
        c = self.r["clamped"]
        self.assertEqual(c["projection"], "perspective")
        self.assertEqual(c["focusPreset"], "none")
        self.assertEqual(c["distortion"], 100)
        self.assertEqual(c["focusAmount"], 0)
        self.assertEqual(c["focusDist"], 16)
        self.assertEqual(c["fov"], 110)

    def test_orthographic_same_scale_at_target_no_convergence(self):
        self.assertAlmostEqual(self.r["orthoTarget"]["x"], self.r["persp"]["x"], places=6)
        self.assertAlmostEqual(self.r["orthoTarget"]["y"], self.r["persp"]["y"], places=6)
        self.assertAlmostEqual(self.r["orthoNear"]["x"], self.r["orthoFar"]["x"], places=6)
        self.assertNotAlmostEqual(self.r["perspFar"]["x"], self.r["persp"]["x"], places=3)

    def test_fisheye_zero_is_perspective_and_edge_compresses(self):
        self.assertAlmostEqual(self.r["fish0"]["x"], self.r["persp"]["x"], places=6)
        self.assertLess(abs(self.r["fishEdge"]["x"] - 400),
                        abs(self.r["perspEdge"]["x"] - 400))
        self.assertLess(abs(self.r["fishEdge"]["x"] - 400),
                        abs(self.r["fishMid"]["x"] - 400))

    def test_panoramic_zero_is_perspective_and_curves(self):
        self.assertAlmostEqual(self.r["pano0"]["x"], self.r["perspSamePt"]["x"], places=6)
        self.assertNotAlmostEqual(self.r["pano"]["x"], self.r["perspSamePt"]["x"], places=3)

    def test_focus_presets_and_depth_blur(self):
        p = self.r["presets"]
        self.assertEqual((p["portrait"]["focusDist"], p["portrait"]["focusAmount"]), (6.2, 55))
        self.assertEqual((p["macro"]["focusDist"], p["macro"]["focusAmount"]), (6.2, 85))
        self.assertGreater(p["landscape"]["focusDist"], 6.2)
        self.assertEqual(p["tiltshift"]["focusAmount"], 70)
        self.assertEqual(p["none"]["focusAmount"], 0)
        self.assertEqual(self.r["blurAtFocus"], 0)
        self.assertGreater(self.r["blurMacroFar"], self.r["blurLandscapeFar"])
        self.assertEqual(self.r["blurNone"], 0)

    def test_set_camera_value_accepts_strings(self):
        self.assertEqual(self.r["setString"]["projection"], "fisheye")
        self.assertEqual(self.r["setFocusString"]["focusPreset"], "macro")
        self.assertEqual(self.r["setFocusString"]["focusAmount"], 85)

    def test_render_subdivides_and_focus_uses_blur_buckets(self):
        self.assertGreater(self.r["renderFish"]["faces"], self.r["renderPersp"]["faces"])
        self.assertGreater(self.r["renderFish"]["stroke"], self.r["renderPersp"]["stroke"])
        self.assertEqual(self.r["renderPersp"]["drawImage"], 0)
        self.assertGreater(self.r["renderPortrait"]["drawImage"], 0)
        self.assertTrue(any("blur" in f for f in self.r["renderPortrait"]["filters"]))
        self.assertGreaterEqual(self.r["renderTilt"]["drawImage"], 2)
        # Handles/hit-test continuam vivos em fisheye e com foco.
        for key in ("renderFish", "renderPortrait", "renderTilt"):
            self.assertGreater(self.r[key]["joints"], 0, key)
            self.assertTrue(self.r[key]["hitObject"], key)
            self.assertTrue(self.r[key]["hitSurface"], key)

    def test_video_interpolation_discrete_midpoint_and_rack_focus(self):
        i25, i75 = self.r["interp25"], self.r["interp75"]
        self.assertEqual((i25["projection"], i25["focusPreset"]), ("perspective", "portrait"))
        self.assertEqual((i75["projection"], i75["focusPreset"]), ("fisheye", "macro"))
        self.assertEqual(i25["focusDist"], 5)
        self.assertEqual(i75["focusDist"], 7)
        self.assertEqual(i25["distortion"], 30)
        self.assertEqual(i75["focusAmount"], 65)

    def test_subdivide_quad_and_json_persistence(self):
        self.assertEqual(self.r["subdivideQuad"], 16)
        cam = self.r["renderFish"]["cameraJson"]
        self.assertEqual(cam["projection"], "fisheye")
        self.assertEqual(cam["distortion"], 80)


class TestGuide3DCameraFocusStatic(unittest.TestCase):
    def test_controls_in_both_editors(self):
        html = _load("studio_ui.html")
        for prefix, setter in (("g3d", "edG3dSetCam"), ("vg3d", "vidG3dSetCam")):
            for suffix in ("cam-projection", "cam-distortion", "cam-focus-preset",
                           "cam-focus-dist", "cam-focus-amount"):
                self.assertIn(f'id="{prefix}-{suffix}"', html)
            for value in ("perspective", "orthographic", "fisheye", "panoramic",
                          "none", "portrait", "macro", "landscape", "tiltshift"):
                self.assertIn(f'value="{value}"', html)
            self.assertIn(f"{setter}('projection', this.value)", html)
            self.assertIn(f"{setter}('focusPreset', this.value)", html)
        for label in ("Perspectiva", "Ortográfica", "Fisheye", "Panorâmica",
                      "Sem foco", "Retrato", "Macro", "Paisagem", "Tilt-shift"):
            self.assertGreaterEqual(html.count(label), 2, label)

    def test_sync_and_setters_both_editors(self):
        pixel = _load("ui/pixel_editor.js")
        video = _load("ui/video_studio.js")
        self.assertIn("EdGuide3D.setCameraValue(l.guide3d.camera, k, v)", pixel)
        self.assertIn("EdGuide3D.setCameraValue(kf.guide3d.camera, k, v)", video)
        for src, prefix in ((pixel, "g3d"), (video, "vg3d")):
            self.assertIn("normalizeCamera(sc.camera)", src)
            for suffix in ("cam-projection", "cam-distortion", "cam-focus-preset",
                           "cam-focus-dist", "cam-focus-amount"):
                self.assertIn(f"{prefix}-{suffix}", src)

    def test_persistence_and_same_render_for_bake_export(self):
        pixel = _load("ui/pixel_editor.js")
        video = _load("ui/video_studio.js")
        # A cena inteira (com a câmera nova) viaja em JSON nos dois formatos.
        self.assertIn("guide3d: l.guide3d || null", pixel)
        self.assertIn("JSON.parse(JSON.stringify(kf.guide3d))", video)
        # Bake e exportação exportável usam o mesmo EdGuide3D.render.
        self.assertGreaterEqual(pixel.count("EdGuide3D.render("), 3)
        self.assertGreaterEqual(video.count("EdGuide3D.render("), 2)
        self.assertIn("hideHandles: true", pixel)
        self.assertIn("hideHandles: true", video)

    def test_docs_of_the_patch(self):
        for path in ("CHANGELOG.md", "docs/release_notes/v1.11.0.md",
                     "studio_ui.html", "docs/MANUAL_3D_E_EDICAO.md"):
            src = _load(path)
            self.assertIn("v1.10.31", src, path)
            if "changelog-publico-resumido" in src:
                continue  # resumo publico nao traz o detalhe do patch
            self.assertIn("Fisheye", src, path)
            self.assertIn("Tilt-shift", src, path)


if __name__ == "__main__":
    unittest.main()

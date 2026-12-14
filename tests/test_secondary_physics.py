"""Física secundária/soft-body genérica no Rig 2D (pós-1.11.0).

Nome neutro no produto; serve para qualquer parte mole/pendente. A
simulação é função pura da sequência de poses base + fps + parâmetros:
preview, scrub, loop, bake e exportação calculam o mesmo resultado.
"""
import json
import os
import shutil
import subprocess
import unittest

from _env import ROOT

HARNESS = r"""
global.window = global;
global.localStorage = { getItem: () => null, setItem: () => {} };
global.document = { getElementById: () => null };
global.Image = class {};
require(process.argv[2]); // ui/video_rig2d.js
const R = window.VidRig2D;

function movingPoses(rig, n) {
  const poses = [];
  for (let f = 1; f <= n; f++) {
    const p = R.createDefaultPose(rig);
    p.rootX = 400 + Math.sin((f - 1) / 5) * 90;
    p.rootY = 300 + Math.sin((f - 1) / 4) * 40;
    if (p.angles.body != null) p.angles.body = -90 + Math.sin((f - 1) / 6) * 18;
    poses.push(p);
  }
  return poses;
}

const demo = R.createRigFromTemplate('secondary_demo', 800, 600);
const poses = movingPoses(demo, 36);
const simA = R.simulateSecondaryPhysics(demo, poses, 12);
const simB = R.simulateSecondaryPhysics(demo, poses, 12);
const baked = R.bakeSecondaryPhysics(demo, poses, 12);
const earOffsets = simA.map((p, i) => p.angles.ear - poses[i].angles.ear);

const presetMax = {};
for (const key of ['discreto', 'cartoon', 'exagerado']) {
  const rig = R.createRigFromTemplate('secondary_demo', 800, 600);
  rig.bones.forEach(b => { if (b.physics) b.physics = R.secondaryPhysicsPreset(key); });
  const out = R.simulateSecondaryPhysics(rig, movingPoses(rig, 36), 12);
  presetMax[key] = Math.max(...out.map((p, i) => Math.abs(p.angles.ear - poses[i].angles.ear)));
}

// Arquivo antigo: rig sem campo physics abre e anima exatamente como antes.
const oldRig = R.createRigFromTemplate('humanoid', 800, 600);
oldRig.bones.forEach(b => { delete b.physics; });
const oldPoses = [R.createDefaultPose(oldRig), R.createDefaultPose(oldRig)];
oldPoses[1].rootX += 80;
const oldOut = R.simulateSecondaryPhysics(oldRig, oldPoses, 12);

// Persistência: JSON do rig (como vai no .btvideo) preserva os parâmetros.
const roundTrip = JSON.parse(JSON.stringify(demo));
R.normalizeRigPhysics(roundTrip);
const rtOut = R.simulateSecondaryPhysics(roundTrip, poses, 12);

const extreme = R.createRigFromTemplate('secondary_demo', 800, 600);
extreme.bones.forEach(b => {
  if (b.physics) b.physics = { enabled: true, preset: 'personalizado', stiffness: 0, damping: 0, gravity: 100, amplitude: 60 };
});
const extremeOut = R.simulateSecondaryPhysics(extreme, movingPoses(extreme, 240), 60);

console.log(JSON.stringify({
  demoPhysics: demo.bones.filter(b => b.physics && b.physics.enabled).map(b => b.id),
  deterministic: JSON.stringify(simA) === JSON.stringify(simB),
  bakeEqualsSim: JSON.stringify(baked) === JSON.stringify(simA),
  inputUnchanged: poses.every((p, i) => p.angles.ear === -38),
  earMax: Math.max(...earOffsets.map(Math.abs)),
  earFinite: earOffsets.every(Number.isFinite),
  presetMax,
  oldUnchanged: JSON.stringify(oldOut) === JSON.stringify(oldPoses),
  oldHasPhysics: R.hasSecondaryPhysics(oldRig),
  roundTripSame: JSON.stringify(rtOut) === JSON.stringify(simA),
  clamp: R.normalizeSecondaryPhysics({ enabled: true, preset: 'x', stiffness: 999, damping: -5, gravity: 999, amplitude: 999 }),
  disabled: R.normalizeSecondaryPhysics({ enabled: false, preset: 'discreto' }),
  extremeFinite: extremeOut.every(p => Object.values(p.angles).every(Number.isFinite)),
  extremeBounded: extremeOut.every((p, i) => Math.abs(p.angles.ear - (-38)) <= 60.0001),
  ikStillWorks: (() => {
    const rig = R.createRigFromTemplate('humanoid', 800, 600);
    const pose = R.createDefaultPose(rig);
    return R.solveTwoBoneIK(rig, pose, 'l_fore', pose.rootX + 40, pose.rootY - 40);
  })(),
}));
"""


def run_harness():
    script = os.path.join(ROOT, "tests", "_secondary_physics_harness.js")
    with open(script, "w", encoding="utf-8") as fh:
        fh.write(HARNESS)
    try:
        out = subprocess.run(
            ["node", script, os.path.join(ROOT, "ui", "video_rig2d.js")],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60, check=True,
        )
    finally:
        os.unlink(script)
    return json.loads(out.stdout.strip().splitlines()[-1])


@unittest.skipUnless(shutil.which("node"), "node não disponível")
class SecondaryPhysicsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = run_harness()
        with open(os.path.join(ROOT, "ui", "video_rig2d.js"), encoding="utf-8") as fh:
            cls.rig_js = fh.read()
        with open(os.path.join(ROOT, "ui", "video_studio.js"), encoding="utf-8") as fh:
            cls.video_js = fh.read()

    def test_demo_template_has_physics_bones(self):
        self.assertEqual(self.data["demoPhysics"], ["ear", "tail", "tail_tip"])

    def test_deterministic_and_bake_equals_preview(self):
        self.assertTrue(self.data["deterministic"])
        self.assertTrue(self.data["bakeEqualsSim"])
        self.assertTrue(self.data["inputUnchanged"])

    def test_effect_is_visible_and_finite(self):
        self.assertGreater(self.data["earMax"], 3)
        self.assertTrue(self.data["earFinite"])

    def test_presets_increase_response(self):
        p = self.data["presetMax"]
        self.assertLess(p["discreto"], p["cartoon"])
        self.assertLess(p["cartoon"], p["exagerado"])
        self.assertLessEqual(p["exagerado"], 42.0001)

    def test_old_rig_without_physics_unchanged(self):
        self.assertTrue(self.data["oldUnchanged"])
        self.assertFalse(self.data["oldHasPhysics"])

    def test_persistence_round_trip(self):
        self.assertTrue(self.data["roundTripSame"])

    def test_clamps_and_disabled_default(self):
        self.assertEqual(self.data["clamp"]["stiffness"], 100)
        self.assertEqual(self.data["clamp"]["damping"], 0)
        self.assertEqual(self.data["clamp"]["gravity"], 100)
        self.assertEqual(self.data["clamp"]["amplitude"], 60)
        self.assertFalse(self.data["disabled"]["enabled"])

    def test_extreme_parameters_do_not_explode(self):
        self.assertTrue(self.data["extremeFinite"])
        self.assertTrue(self.data["extremeBounded"])

    def test_ik_still_works(self):
        self.assertTrue(self.data["ikStillWorks"])

    def test_ui_neutral_and_accessible(self):
        for text in ("Física secundária", "Discreto", "Cartoon", "Exagerado",
                     "Rigidez", "Amortecimento", "Gravidade", "Amplitude",
                     "aria-label", "Determinística por quadro/fps"):
            self.assertIn(text, self.rig_js)
        self.assertNotIn("tits", self.rig_js.lower())
        self.assertNotIn("bounce physics", self.rig_js.lower())

    def test_video_integration_same_render_path(self):
        for text in ("resolveRigPoseForFrame", "bakeSecondaryPhysics",
                     "handlePose: basePose", "normalizeRigPhysics"):
            self.assertIn(text, self.video_js)

    def test_spritesheet_route_uses_same_physics_render(self):
        # Rota existente: Vídeo -> 🎞️ → Spritesheet (vidRigToSpritesheet).
        # Ela renderiza quadro a quadro pelo mesmo getRenderStateForFrame +
        # drawLayerTransformed do preview/exportação, onde a pose com
        # física é resolvida; logo os recortes incluem a física igual.
        start = self.video_js.index("window.vidRigToSpritesheet")
        end = self.video_js.index("window.vidOpenImageUrl", start)
        route = self.video_js[start:end]
        self.assertIn("getRenderStateForFrame(ly, f)", route)
        self.assertIn("drawLayerTransformed(sctx, rs", route)
        self.assertIn("resolveRigPoseForFrame(rs.layer, frame, 0)", self.video_js)
        self.assertTrue(self.data["bakeEqualsSim"])

    def test_docs_registered(self):
        for rel in ("CHANGELOG.md", "docs/release_notes/v1.11.0.md",
                    "docs/MANUAL_3D_E_EDICAO.md", "studio_ui.html"):
            with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
                self.assertIn("Física secundária", fh.read(), rel)


if __name__ == "__main__":
    unittest.main()

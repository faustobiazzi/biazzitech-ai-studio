"""Sincronismo de boca por amplitude (v1.12.8)."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from _env import ROOT as _ROOT
ROOT = Path(_ROOT)

HARNESS = r"""
global.window = global;
global.addEventListener = () => {};
global.localStorage = { getItem: () => null, setItem: () => {} };
global.document = { body: { dataset: {} }, readyState: 'complete',
  getElementById: () => null, querySelectorAll: () => [],
  querySelector: () => null, addEventListener: () => {} };
global.Image = class { constructor() { this.naturalWidth = 200; this.naturalHeight = 200; }
  set src(v) { this._src = v; if (this.onload) this.onload(); } get src() { return this._src; } };
require(process.argv[2]);
require(process.argv[3]);
require(process.argv[4]);
const M = window.BtVtuberMask;
// 1s a 8000 Hz, 10 fps: silêncio, tom forte, silêncio, tom fraco.
const sr = 8000, samples = new Float32Array(sr);
for (let i = 1600; i < 4800; i++) samples[i] = 0.8 * Math.sin(i / 10);
for (let i = 6400; i < 8000; i++) samples[i] = 0.15 * Math.sin(i / 10);
const env = M.mouthEnvelopeFromSamples([samples], sr, 10, {});
const envSens = M.mouthEnvelopeFromSamples([samples], sr, 10, { sensitivity: 2 });
const envSmooth = M.mouthEnvelopeFromSamples([samples], sr, 10, { smoothing: 0.9 });
const silence = M.mouthEnvelopeFromSamples([new Float32Array(800)], sr, 10, {});
const cfg = { format: 'biazzitech-mask', version: 1, example: 'lizandra', parts: {} };
const manual = [
  { frame: 1, vtuber: { params: { headX: -0.5, mouthOpen: 0.1, smile: 0.4 },
      config: cfg, holdFrames: 30, transitionFrames: 0 } },
  { frame: 31, vtuber: { params: { headX: 0.5, mouthOpen: 0.2 },
      config: cfg, holdFrames: 30, transitionFrames: 0 } },
];
const values = Array.from({ length: 20 }, (_, i) => i < 5 ? 0 : (i < 15 ? 0.9 : 0));
const applied = M.applyLipSyncToEntries(manual, 5, values);
const poseMid = M.vtuberPoseAtFrame(applied, 12);
const poseBefore = M.vtuberPoseAtFrame(applied, 2);
const poseAfter = M.vtuberPoseAtFrame(applied, 40);
// Refazer com outros valores: manuais intactos, gerados substituídos.
const redone = M.applyLipSyncToEntries(applied, 5, values.map(() => 0.3));
const laid = M.layoutVtuberKeyframes(redone, 1);
const roundTrip = redone.map(e => ({ frame: e.frame,
  vtuber: M.sanitizeVtuberKeyframe(JSON.parse(JSON.stringify(e.vtuber))) }));
console.log(JSON.stringify({ env, envSens, envSmooth, silence,
  applied: applied.map(e => ({ frame: e.frame, lipSync: !!e.vtuber.lipSync,
    lipSyncMouth: e.vtuber.lipSyncMouth, headX: e.vtuber.params.headX,
    config: e.vtuber.config })),
  poseMid, poseBefore, poseAfter,
  redoneManual: redone.filter(e => !e.vtuber.lipSync)
    .map(e => ({ frame: e.frame, headX: e.vtuber.params.headX,
                 lipSyncMouth: e.vtuber.lipSyncMouth })),
  redoneGenerated: redone.filter(e => e.vtuber.lipSync).length,
  laidFrames: laid.map(e => e.frame),
  roundTripMouth: M.vtuberPoseAtFrame(roundTrip, 12).params.mouthOpen }));
"""


def _load(name):
    return (ROOT / name).read_text(encoding="utf-8", errors="ignore")


@unittest.skipUnless(shutil.which("node"), "node ausente")
class LipSyncMathTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as td:
            script = Path(td) / "harness.js"
            script.write_text(HARNESS, encoding="utf-8")
            out = subprocess.run(
                ["node", str(script), str(ROOT / "ui/video_rig2d.js"),
                 str(ROOT / "ui/lizandra_png.js"),
                 str(ROOT / "ui/vtuber_mask.js")],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
        if out.returncode != 0:
            raise AssertionError(out.stderr)
        cls.data = json.loads(out.stdout)

    def test_envelope_silence_and_voice(self):
        env = self.data["env"]
        self.assertEqual(len(env), 10)
        self.assertEqual(env[0], 0)
        self.assertGreater(max(env[2:6]), 0.6)
        self.assertTrue(all(0 <= v <= 1 for v in env))
        self.assertEqual(self.data["silence"], [0])

    def test_sensitivity_and_smoothing(self):
        self.assertGreaterEqual(max(self.data["envSens"]),
                                max(self.data["env"]))
        self.assertLess(self.data["envSmooth"][2], self.data["env"][2] + 0.01)

    def test_generated_marked_and_manual_preserved(self):
        applied = self.data["applied"]
        generated = [e for e in applied if e["lipSync"]]
        self.assertTrue(generated)
        self.assertTrue(all(e["config"] is None for e in generated))
        manual = [e for e in applied if not e["lipSync"]]
        self.assertEqual([e["headX"] for e in manual], [-0.5, 0.5])
        # Decimação: bem menos que um keyframe por quadro.
        self.assertLess(len(generated), 20)

    def test_pose_mouth_override_only(self):
        self.assertGreater(self.data["poseMid"]["params"]["mouthOpen"], 0.7)
        self.assertEqual(self.data["poseMid"]["params"]["headX"], -0.5)
        self.assertEqual(self.data["poseMid"]["params"]["smile"], 0.4)
        self.assertEqual(self.data["poseBefore"]["params"]["mouthOpen"], 0.1)
        self.assertEqual(self.data["poseAfter"]["params"]["mouthOpen"], 0.2)

    def test_redo_replaces_only_generated(self):
        self.assertEqual([e["headX"] for e in self.data["redoneManual"]],
                         [-0.5, 0.5])
        self.assertGreater(self.data["redoneGenerated"], 0)
        self.assertAlmostEqual(self.data["roundTripMouth"], 0.3, places=2)


class LipSyncWiringTest(unittest.TestCase):
    def test_ui_and_docs(self):
        html = _load("studio_ui.html")
        video = _load("ui/video_studio.js")
        self.assertIn("Sincronizar boca com o áudio", html)
        self.assertIn("vid-lipsync-sens", html)
        self.assertIn("vid-lipsync-smooth", html)
        self.assertIn("vidSyncMouthWithAudio", video)
        self.assertIn("decodeAudioData", video)
        self.assertIn("pushVtuberLayerUndo", video)
        self.assertIn("Sem camada VTuber", video)
        self.assertIn("Sem áudio na timeline", video)
        self.assertNotIn("sem lip-sync automático", html)
        self.assertEqual(_load("VERSION").strip(), "1.12.11")
        self.assertIn("## v1.12.6", _load("CHANGELOG.md"))
        self.assertIn("v1.12.11 (Atual)", html)
        self.assertIn("amplitude", _load("docs/release_notes/v1.12.6.md"))


if __name__ == "__main__":
    unittest.main()

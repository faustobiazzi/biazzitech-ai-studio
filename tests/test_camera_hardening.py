"""Câmera endurecida p/ hardware modesto (v1.12.5).

Relato: crash da máquina pessoal antiga ao abrir a câmera. Causas
plausíveis tratadas: delegate GPU do MediaPipe em iGPU antiga,
aberturas concorrentes (clique duplo, liga/desliga rápido, fechar
durante a permissão deixando câmera zumbi), inferência sem throttle
e segunda câmera simultânea (captura × rastreamento).
"""
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


class VtuberTrackingHardeningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/vtuber_mask.js")

    def test_cpu_delegate_first_gpu_only_fallback(self):
        self.assertIn("delegate: 'CPU'", self.js)
        cpu = self.js.index("delegate: 'CPU'")
        gpu = self.js.index("options.baseOptions.delegate = 'GPU'")
        self.assertLess(cpu, gpu)
        self.assertNotIn("delegate: 'GPU'", self.js)

    def test_single_open_lock_and_generation(self):
        self.assertIn("if (running || starting) return;", self.js)
        self.assertIn("var gen = ++startGen;", self.js)
        self.assertIn("function cancelled()", self.js)
        # stop() invalida abertura em andamento
        self.assertIn("startGen++;  // invalida abertura em andamento",
                      self.js)
        # PiP: trava anti liga/desliga rápido
        self.assertIn("cameraPipBusyUntil", self.js)

    def test_timeouts_with_late_cleanup(self):
        self.assertIn("function withTimeout(", self.js)
        self.assertIn("TimeoutError", self.js)
        # stream que chega depois do timeout é parado
        self.assertIn("60000, 'Permissão da webcam', stopStreamTracks",
                      self.js)
        self.assertIn("cleanupLocal()", self.js)

    def test_low_constraints_and_inference_throttle(self):
        self.assertIn("width: { ideal: 320, max: 640 }", self.js)
        self.assertIn("frameRate: { ideal: 15, max: 15 }", self.js)
        self.assertIn("now - lastDetect >= 100", self.js)
        self.assertIn("!document.hidden", self.js)
        # falhas repetidas desligam com aviso
        self.assertIn("detectErrors >= 30", self.js)

    def test_no_second_camera_and_heartbeat(self):
        self.assertIn("biazzitech.camera.active", self.js)
        self.assertIn("otherCameraActive('vtuber')", self.js)
        self.assertIn("Já há uma câmera ativa (captura de vídeo)",
                      self.js)
        self.assertIn("clearCameraActive()", self.js)

    def test_recording_lock_and_vp8_first(self):
        self.assertIn("if (recStarting) return;", self.js)
        self.assertIn("now - recLastDraw >= 42", self.js)
        vp8 = self.js.index("vp8,opus")
        vp9 = self.js.index("vp9,opus")
        self.assertLess(vp8, vp9)


class VideoCaptureHardeningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/video_studio.js")

    def test_single_open_lock_and_generation(self):
        self.assertIn("if (_capStarting) return;", self.js)
        self.assertIn("const gen = ++_capGen;", self.js)
        self.assertIn("_capGen++;  // invalida abertura em andamento",
                      self.js)
        self.assertIn("if (gen !== _capGen)", self.js)

    def test_no_second_camera(self):
        self.assertIn("capOtherCameraActive()", self.js)
        self.assertIn("vtuber-camera-toggle", self.js)
        self.assertIn("Já há uma câmera ativa (rastreamento VTuber)",
                      self.js)
        self.assertIn("biazzitech.camera.active", self.js)

    def test_webcam_constraints_capped_quality_kept(self):
        self.assertIn("width: { ideal: 1280, max: 1280 }", self.js)
        self.assertIn("height: { ideal: 720, max: 720 }", self.js)
        self.assertIn("frameRate: { ideal: 30, max: 30 }", self.js)

    def test_timeouts_and_vp8_first(self):
        self.assertIn("function capWithTimeout(", self.js)
        self.assertIn("60000, 'Permissão da webcam', capStopStreamTracks",
                      self.js)
        vp8 = self.js.index("vp8,opus")
        vp9 = self.js.index("vp9,opus")
        self.assertLess(vp8, vp9)


class Docs1125Tests(unittest.TestCase):
    def test_version_and_docs(self):
        self.assertEqual(_load("VERSION").strip(), "1.13.14")
        self.assertIn("## v1.12.5", _load("CHANGELOG.md"))
        self.assertIn("v1.13.14 (Atual)", _load("studio_ui.html"))
        self.assertIn("delegate **CPU**",
                      _load("docs/release_notes/v1.12.5.md"))
        self.assertIn("delegate CPU do MediaPipe",
                      _load("docs/MANUAL_3D_E_EDICAO.md"))


if __name__ == "__main__":
    unittest.main()

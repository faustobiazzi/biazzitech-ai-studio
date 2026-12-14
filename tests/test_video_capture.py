"""Captura de vídeo na ribbon (v1.12.3): fiação, limites e envio à trilha."""
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


class VideoCaptureTests(unittest.TestCase):
    def test_ribbon_button_and_panel(self):
        html = _load("studio_ui.html")
        self.assertIn('id="vid-capture-btn"', html)
        self.assertIn("🎥 Capturar vídeo", html)
        self.assertIn("vidOpenCapturePanel()", html)
        self.assertIn('id="vid-capture-modal"', html)
        self.assertIn('id="vid-capture-src-screen"', html)
        self.assertIn('id="vid-capture-src-webcam"', html)
        # Texto dos checkboxes sempre visível (regra da ribbon).
        self.assertIn("🎙 Incluir microfone", html)
        self.assertIn("🔊 Incluir áudio da tela/aba (se o navegador oferecer)", html)
        self.assertIn('id="vid-capture-preview"', html)
        self.assertIn('id="vid-capture-timer"', html)
        self.assertIn("⏹ Parar e enviar p/ trilha", html)
        self.assertIn('id="vid-capture-dl"', html)
        self.assertIn('aria-live="polite"', html)

    def test_capture_logic_and_limits(self):
        js = _load("ui/video_studio.js")
        self.assertIn("window.vidOpenCapturePanel", js)
        self.assertIn("window.vidCaptureStart", js)
        self.assertIn("window.vidCaptureStop", js)
        self.assertIn("window.vidCloseCapturePanel", js)
        self.assertIn("getDisplayMedia", js)
        self.assertIn("getUserMedia", js)
        self.assertIn("isSecureContext", js)
        self.assertIn("contexto seguro (localhost ou HTTPS)", js)
        self.assertIn("APK/WebView", js)
        self.assertIn("NotAllowedError", js)
        # Mesmo caminho testado da gravação VTuber: import + trilha.
        self.assertIn("/api/video/import-video", js)
        self.assertIn("vidImportRecordedVtuberVideo({", js)
        # Fechar/Esc cancela e para as tracks.
        self.assertIn("_capDiscard = true", js)
        self.assertIn("capStopTracks()", js)
        self.assertIn("ev.key !== 'Escape'", js)
        # Parar o compartilhamento pelo navegador encerra e envia.
        self.assertIn("addEventListener('ended'", js)

    def test_limits_explained_in_ui(self):
        html = _load("studio_ui.html")
        self.assertIn("contexto seguro (localhost ou HTTPS)", html)
        self.assertIn("sempre pede para você escolher a tela/janela/aba", html)
        self.assertIn("acesso remoto pelo navegador", html)
        self.assertIn("getDisplayMedia", html)

    def test_vtuber_broadcast_channel_name_aligned(self):
        mask = _load("ui/vtuber_mask.js")
        video = _load("ui/video_studio.js")
        self.assertIn("var CHANNEL = 'bt-vtuber-mask';", mask)
        self.assertIn("new BroadcastChannel('bt-vtuber-mask')", video)
        self.assertNotIn("biazzitech-vtuber-mask-v1", video)

    def test_docs_1123(self):
        self.assertEqual(_load("VERSION").strip(), "1.12.11")
        self.assertIn("## v1.12.3", _load("CHANGELOG.md"))
        self.assertIn("v1.12.11 (Atual)", _load("studio_ui.html"))
        self.assertIn("Capturar vídeo", _load("docs/MANUAL_3D_E_EDICAO.md"))
        self.assertIn("v1.12.3", _load("docs/release_notes/v1.12.3.md"))


if __name__ == "__main__":
    unittest.main()

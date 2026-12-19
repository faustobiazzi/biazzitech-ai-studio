"""Regressao 2026-12-19: APK standalone com barra de status sobre
logo/Compacto/Menu e rodape sob a navegacao (print do Fausto).

Causa: targetSdk 35 desenha edge-to-edge e, dentro do WebView do
Android, env(safe-area-inset-*) vale 0 -- o CSS sozinho nao afasta
nada (no navegador ele funciona, por isso la estava ok). A correcao
e padding NATIVO na raiz da MainActivity com os WindowInsets reais
(systemBars + displayCutout + IME), re-disparado em resume/foco/
rotacao/pageFinished e com fallback lendo os insets do decor, para
um disparo perdido nao deixar o app sobreposto a sessao toda.
Padding nativo (e nao var de CSS injetada) porque encolhe a WebView
inteira: header, rodape, composer e position:fixed (modais,
lightbox) nascem fora das barras, sem contagem dupla com o env().
"""
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
KT = (ROOT / "android/app/src/main/java/br/com/biazzitech/studio"
      "/MainActivity.kt")
MANIFEST = ROOT / "android/app/src/main/AndroidManifest.xml"


@unittest.skipUnless(KT.exists(), "android/ fica so no privado")
class AndroidEdgeToEdgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.kt = KT.read_text(encoding="utf-8")
        cls.manifest = MANIFEST.read_text(encoding="utf-8")
        cls.css = (ROOT / "ui/studio.css").read_text(encoding="utf-8")

    def test_edge_to_edge_explicito_e_padding_nativo_na_raiz(self):
        self.assertIn(
            "WindowCompat.setDecorFitsSystemWindows(window, false)", self.kt)
        self.assertIn("setOnApplyWindowInsetsListener(root)", self.kt)
        self.assertIn("rootView.setPadding(", self.kt)

    def test_insets_reais_barras_cutout_e_teclado(self):
        self.assertIn("WindowInsetsCompat.Type.systemBars()", self.kt)
        self.assertIn("WindowInsetsCompat.Type.displayCutout()", self.kt)
        # Teclado sobe o conteudo (adjustResize manual via IME).
        self.assertIn("WindowInsetsCompat.Type.ime()", self.kt)
        self.assertIn("maxOf(bars.bottom, ime.bottom)", self.kt)

    def test_redisparo_em_resume_foco_rotacao_e_pagina(self):
        # So registrar o listener nao bastou (print 2026-12-19):
        # pede os insets na montagem e a cada volta/rotacao.
        self.assertIn("ViewCompat.requestApplyInsets(rootView)", self.kt)
        for hook in ("override fun onResume()",
                     "override fun onWindowFocusChanged",
                     "override fun onConfigurationChanged",
                     "override fun onPageFinished"):
            self.assertIn(hook, self.kt)
        self.assertGreaterEqual(self.kt.count("requestInsets()"), 5)

    def test_fallback_sem_depender_do_listener(self):
        # Se o disparo nao chegar a raiz, le do decor; em ultimo
        # caso (API 30+), do WindowManager.
        self.assertIn(
            "ViewCompat.getRootWindowInsets(window.decorView)", self.kt)
        self.assertIn("currentWindowMetrics.windowInsets", self.kt)
        self.assertIn("getInsetsIgnoringVisibility", self.kt)
        self.assertIn("Build.VERSION_CODES.R", self.kt)

    def test_manifesto_rotacao_sem_recriar_e_teclado(self):
        self.assertIn('android:windowSoftInputMode="adjustResize"',
                      self.manifest)
        for change in ("orientation", "screenSize", "smallestScreenSize",
                       "screenLayout", "keyboardHidden"):
            self.assertIn(change, self.manifest)

    def test_css_mantem_env_para_navegador_sem_contagem_dupla(self):
        # Navegador/PWA: env() real continua valendo no header/rodape.
        self.assertIn("env(safe-area-inset-top", self.css)
        self.assertIn("env(safe-area-inset-bottom", self.css)
        # Nada de var injetada somando com o padding nativo no APK.
        self.assertNotIn("--bt-safe-", self.css)
        self.assertNotIn("--bt-safe-", self.kt)


if __name__ == "__main__":
    unittest.main()

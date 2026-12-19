"""Ribbon auto-ocultar + Tela & Visão larga (v1.10.34, Fausto).

Auto-ocultar: checkbox com texto em todas as ribbons, desligado por
padrão, preferência bt_rib_autohide; ligado, recolhe para faixa fina e
mostra em overlay no hover/foco/toque sem empurrar o palco.
Tela & Visão expandida larga: grupos distribuídos, Zoom sem margin-left
automático só nesse breakpoint; compacta/mobile/release intactos.
"""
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


class TestAutoHideStatic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui", "studio.js")
        cls.css = load("ui", "studio.css")
        cls.html = load("studio_ui.html")

    def test_all_four_ribbon_consumers_exist(self):
        for rid in ("ed-ribbon", "doc-ribbon", "vid-ribbon", "m3d-ribbon"):
            self.assertIn(f'id="{rid}"', self.html)
        # Um mecanismo só, aplicado a todas as .doc-ribbon.
        self.assertIn("document.querySelectorAll('.doc-ribbon')", self.js)
        self.assertIn("ribInitAutoHide(rib, tabs)", self.js)

    def test_checkbox_with_visible_text_and_aria(self):
        self.assertIn("Auto-ocultar ribbon", self.js)
        self.assertIn("rib-autohide-check", self.js)
        self.assertIn("check.type = 'checkbox'", self.js)
        self.assertIn("aria-label', 'Auto-ocultar ribbon'", self.js)
        self.assertIn("label.title", self.js)

    def test_preference_key_default_off(self):
        self.assertIn("bt_rib_autohide", self.js)
        self.assertIn("function ribAutoHideSaved(saved) { return saved === '1'; }", self.js)
        self.assertIn("localStorage.setItem(RIB_AUTOHIDE_KEY", self.js)

    def test_hover_focus_touch_and_menu_keep_visible(self):
        for token in ("pointerenter", "pointerleave", "pointerType === 'touch'",
                      "focusin", "focusout", "rib-autohide-open",
                      "rib-overflow-menu", "aria-expanded"):
            self.assertIn(token, self.js)
        for token in ("rib-autohide-hover", "rib-autohide-open",
                      "rib-autohide-focus", ":focus-within",
                      'rib-overflow-menu[style*="flex"]'):
            self.assertIn(token, self.css)

    def test_overlay_does_not_push_stage(self):
        self.assertIn("body.rib-autohide .rib-autohide-panel {", self.css)
        panel = self.css[self.css.index("body.rib-autohide .rib-autohide-panel {"):]
        panel = panel[:panel.index("}")]
        self.assertIn("position: absolute", panel)
        self.assertIn("top: 100%", panel)
        self.assertIn("visibility: hidden", panel)
        self.assertIn("height: 18px", self.css)  # faixa fina reservada

    def test_video_play_bar_never_under_autohide_overlay(self):
        # Regressão v1.11.3: no vídeo, o painel auto-ocultar revelado
        # volta ao fluxo (position:static) em vez de overlay absoluto,
        # senão cobre a barra Controles/Play/Frame/Trecho/zoom, que é o
        # primeiro item abaixo da ribbon. Oculto, sai do fluxo.
        self.assertIn("@media (min-width: 769px) and (min-height: 521px)", self.css)
        self.assertIn(
            "body.rib-autohide #ed-pane-video .rib-autohide-panel {\n"
            "    position: static; display: none;", self.css)
        for token in ("rib-autohide-hover", "rib-autohide-open",
                      "rib-autohide-focus", ":focus-within"):
            self.assertIn(
                f"#ed-pane-video .doc-ribbon.{token} .rib-autohide-panel"
                if token != ":focus-within" else
                "#ed-pane-video .doc-ribbon:focus-within .rib-autohide-panel",
                self.css)
        # A barra de controles vive dentro do pane de vídeo: ao trocar
        # de editor ela some com o pane, não vaza para outros editores.
        video = self.html[self.html.index('id="ed-pane-video"'):]
        self.assertIn('id="vid-play-bar"', video[:video.index('id="ed-pane-model3d"')])

    def test_mobile_drawer_not_broken(self):
        mobile = self.css[self.css.index("body.rib-autohide .rib-autohide-handle { display: none; }") - 200:]
        self.assertIn("body.rib-autohide .rib-autohide-handle { display: none; }", mobile)
        self.assertIn("position: static", mobile)

    def test_compact_only_and_release_flag_kept(self):
        # Fase 0: sem densidade; a chave antiga só é limpa na migração e
        # a flag de release continua disponível (btIsReleaseBuild).
        self.assertIn("localStorage.removeItem('bt_rib_density')", self.js)
        self.assertNotIn("ribDensityForRelease", self.js)
        self.assertNotIn("rib-density-btn", self.js)
        self.assertIn("window.btIsReleaseBuild", self.js)


class TestModalAboveRibbon(unittest.TestCase):
    """Regressão 1.13.1: ribbon auto-ocultar sobre Universos & Coerência.

    Causa: .overlay tinha z-index 50 e a ribbon 80/90. Modal aberto
    também não pode revelar a ribbon por hover/foco/toque/menu.
    """

    @classmethod
    def setUpClass(cls):
        cls.js = load("ui", "studio.js")
        cls.css = load("ui", "studio.css")
        cls.html = load("studio_ui.html")
        cls.lore = load("ui", "lore_studio.js")
        cls.m3d = load("ui", "model3d_studio.js")

    def _z(self, name):
        import re
        m = re.search(rf"--{name}: (\d+);", self.css)
        self.assertIsNotNone(m, name)
        return int(m.group(1))

    def test_z_scale_modal_above_ribbon_below_context_menu(self):
        self.assertLess(self._z("z-ribbon"), self._z("z-ribbon-panel"))
        self.assertLess(self._z("z-ribbon-panel"), self._z("z-hover-preview"))
        self.assertLess(self._z("z-hover-preview"), self._z("z-modal"))
        self.assertLess(self._z("z-modal"), self._z("z-context-menu"))
        self.assertIn("z-index: var(--z-modal)", self.css)
        self.assertIn("z-index: var(--z-ribbon)", self.css)
        self.assertIn("z-index: var(--z-ribbon-panel)", self.css)
        self.assertIn("z-index: var(--z-hover-preview)", self.css)
        # Universos usa .overlay sem z inline: herda a escala.
        lore = self.html[self.html.index('id="lore-overlay"'):]
        self.assertNotIn("z-index", lore[:lore.index(">")])

    def test_modal_open_state_blocks_reveal_all_ribbons(self):
        for token in ("BT_MODAL_SELECTOR", "btAnyModalOpen",
                      "btSyncModalOpenState", "btInitModalOpenWatch",
                      "bt-modal-open", "MutationObserver"):
            self.assertIn(token, self.js)
        for sel in (".overlay", ".lore-dialog-overlay", ".bt-modal-overlay",
                    "#ed-print-preview-overlay"):
            self.assertIn(sel, self.js)
        # Overlays dinâmicos sem .overlay ganham a marca de modal.
        self.assertIn("overlay.className = 'bt-modal-overlay'", self.lore)
        self.assertIn("ov.className = 'bt-modal-overlay'", self.m3d)
        # Hover, toque/alça, foco e ligar auto-ocultar consultam o estado.
        self.assertGreaterEqual(self.js.count("btSyncModalOpenState()"), 5)
        self.assertIn("if (btModalOpenState || document.body.classList.contains('bt-modal-open')) return false;",
                      self.js)
        # CSS vence hover/foco/menu e o painel em fluxo do vídeo.
        self.assertIn("body.bt-modal-open.rib-autohide .rib-autohide-panel {", self.css)
        self.assertIn("visibility: hidden !important", self.css)
        self.assertIn("body.bt-modal-open.rib-autohide #ed-pane-video .rib-autohide-panel { display: none !important; }",
                      self.css)
        self.assertIn("body.bt-modal-open.rib-autohide .rib-autohide-handle { pointer-events: none; }",
                      self.css)

    def test_modal_visibility_pure(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        start = self.js.index("function btIsModalOverlayVisible")
        fn = self.js[start:self.js.index("\n}\n", start) + 3]
        harness = fn + (
            "console.log([btIsModalOverlayVisible('flex','visible',1),"
            "btIsModalOverlayVisible('none','visible',1),"
            "btIsModalOverlayVisible('flex','hidden',1),"
            "btIsModalOverlayVisible('flex','visible',0)].join(','));\n")
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True,
                                 encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout.strip(), "true,false,false,false")


class TestWideCanvasTabCompactOnly(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.css = load("ui", "studio.css")
        cls.js = load("ui", "studio.js")

    def test_no_wide_expanded_layout_anymore(self):
        # Fase 0: o layout largo da Tela & Visão expandida saiu junto.
        self.assertNotIn("body:not(.rib-compact) #ed-rib-canvas", self.css)
        self.assertNotIn("rib-group-paper-tela", self.css)
        self.assertNotIn("rib-group-paper-tela", self.js)
        self.assertNotIn("rib-cap", self.css)
        # Regra base do zoom continua existindo.
        self.assertIn(".rib-group-zoom { margin-left: auto; }", self.css)


if __name__ == "__main__":
    unittest.main()

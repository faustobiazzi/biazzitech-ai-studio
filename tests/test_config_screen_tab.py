"""Aba Tela nas Configurações (v1.13.14): opções de tela fora das outras abas."""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
HTML = (ROOT / "studio_ui.html").read_text(encoding="utf-8")
JS = (ROOT / "ui" / "studio.js").read_text(encoding="utf-8")


def pane(html, pane_id, next_id):
    start = html.index(f'id="{pane_id}"')
    end = html.index(f'id="{next_id}"', start)
    return html[start:end]


class ConfigScreenTabTest(unittest.TestCase):
    def test_tab_button_exists(self):
        self.assertIn('id="cfg-tab-screen"', HTML)
        self.assertIn("switchConfigTab('screen')", HTML)
        self.assertIn("🖥️ Tela", HTML)

    def test_screen_options_inside_screen_pane(self):
        screen = pane(HTML, "cfg-pane-screen", "cfg-pane-providers")
        for marker in ("cfg-theme-btn", "cfg-compact-btn", "cfg-start-bar",
                       "cfg-layout-mode", "cfg-fullscreen-btn",
                       "cfg-start-tab", "cfg-3d-engine"):
            self.assertIn(marker, screen, marker)

    def test_screen_options_not_in_other_panes(self):
        for pane_id, next_id in (("cfg-pane-providers", "cfg-pane-access"),
                                 ("cfg-pane-access", "cfg-pane-about")):
            other = pane(HTML, pane_id, next_id)
            self.assertNotIn("cfg-layout-mode", other)
            self.assertNotIn("cfg-start-bar", other)

    def test_theme_button_not_in_tab_bar(self):
        bar = pane(HTML, "view-config", "cfg-pane-screen")
        self.assertNotIn("cfg-theme-btn", bar)

    def test_access_tab_renamed(self):
        self.assertIn("🔒 Acesso</button>", HTML)

    def test_compact_button_synced_and_deep_link(self):
        self.assertIn("'cfg-compact-btn'", JS)
        self.assertIn("want === 'screen'", JS)
        self.assertIn("cfg-tab-screen", JS)  # esconde p/ anônimo

    def test_version_bumped(self):
        self.assertEqual((ROOT / "VERSION").read_text().strip(), "1.13.14")
        self.assertIn("v1.13.14 (Atual)", HTML)


if __name__ == "__main__":
    unittest.main()

"""Menu de contexto da camada na timeline do vídeo (v1.11.4)."""
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


class TestTimelineLayerContextMenu(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/video_studio.js")
        cls.css = load("ui/studio.css")

    def test_rename_always_and_edit_text_only_for_text_layers(self):
        self.assertIn("function vidLayerContextItems", self.js)
        self.assertIn("label: '✏️ Renomear camada'", self.js)
        self.assertIn("if (l.textData)", self.js)
        self.assertIn("label: '🅣 Editar texto'", self.js)
        self.assertIn("window.vidEditTextLayer()", self.js)

    def test_label_and_cell_menus_share_layer_items(self):
        self.assertGreaterEqual(self.js.count("vidLayerContextItems(l, i, nm, del)"), 3)

    def test_double_click_still_renames(self):
        self.assertIn("nm.ondblclick = e => { e.stopPropagation(); startRenameLayer(l, nm); };", self.js)

    def test_keyboard_menu(self):
        self.assertIn("nm.tabIndex = i === vidState.activeLayer ? 0 : -1", self.js)
        self.assertIn("e.key === 'ContextMenu'", self.js)
        self.assertIn("e.shiftKey && e.key === 'F10'", self.js)
        self.assertIn("m.setAttribute('role', 'menu')", self.js)
        self.assertIn("b.setAttribute('role', 'menuitem')", self.js)
        for key in ("ArrowDown", "ArrowUp", "Home", "End", "Escape"):
            self.assertIn(f"e.key === '{key}'", self.js)
        self.assertIn(".vid-ctx-menu button:focus-visible", self.css)
        self.assertIn(".vid-ctx-menu button:disabled", self.css)

    def test_locked_items_are_present_but_disabled(self):
        self.assertIn("const locked = !!l.locked;", self.js)
        self.assertIn("disabled: locked", self.js)
        self.assertNotIn("lbl.oncontextmenu = e => {\n        if (l.locked) return;", self.js)


if __name__ == "__main__":
    unittest.main()

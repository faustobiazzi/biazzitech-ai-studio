"""Botão Cancelar nos carregamentos longos (v1.12.29)."""
import pathlib, unittest
ROOT = pathlib.Path(__file__).resolve().parent.parent
def load(p): return (ROOT/p).read_text(encoding="utf-8")
class LoaderCancel(unittest.TestCase):
    def test_progress_cancel_button_and_abort(self):
        js = load("ui/progress.js")
        self.assertIn("btp-cancel", js); self.assertIn(">Cancelar</button>", js)
        self.assertIn("new AbortController()", js); self.assertIn("ac.abort()", js)
        self.assertIn("reader.abort()", js); self.assertIn("Cancelado pelo usuário", js)
        self.assertIn("origFetch.call(this, input, init)", js)
    def test_open_file_cancel(self):
        js = load("ui/project_ide.js")
        self.assertIn("showLoading('Abrindo arquivo do projeto...', 35, filePath, onCancel)", js)
        self.assertIn("signal: ac ? ac.signal : undefined", js)
        self.assertIn("e.name === 'AbortError'", js); self.assertIn("Abertura cancelada.", js)
    def test_version(self):
        self.assertEqual(load("VERSION").strip(), "1.13.13")
        self.assertIn("v1.13.13 (Atual)", load("studio_ui.html"))
        self.assertIn("## v1.12.29", load("CHANGELOG.md"))
if __name__ == "__main__": unittest.main()

class TreeStatePreserved(unittest.TestCase):
    def test_project_tree_collapsed_and_scroll(self):
        js = load("ui/project_ide.js")
        self.assertIn("treeCollapsed", js); self.assertIn("projToggleScope", js)
        self.assertIn("box.scrollTop = _scrollTop", js)
        self.assertIn("projState.treeCollapsed[key] ? ' collapsed' : ''", js)
    def test_gallery_tree_open_and_scroll(self):
        js = load("ui/studio.js")
        self.assertIn("galleryTreeOpen", js)
        self.assertIn("nav.scrollTop = _st", js)

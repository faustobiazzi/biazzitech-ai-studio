"""Menu de contexto organizado da arvore (v1.12.21): submenus, revelar,
imprimir, compartilhar/copiar/propriedades/duplicar/baixar."""
import os
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


class TestReveal(unittest.TestCase):
    def test_platforms(self):
        import lore_universe as lu
        cases = [
            ("win32", ["explorer", "/select,", os.path.normpath("/tmp/a/b.png")]),
            ("darwin", ["open", "-R", "/tmp/a/b.png"]),
            ("linux", ["xdg-open", "/tmp/a"]),
        ]
        for plat, cmd in cases:
            with mock.patch.object(lu.subprocess, "run") as run:
                r = lu.reveal_in_file_manager("/tmp/a/b.png", platform=plat)
            self.assertEqual(run.call_args[0][0], cmd)
            self.assertEqual(r["folder"], "/tmp/a")


class TestMenuWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui", "project_ide.js")
        cls.css = load("ui", "studio.css")
        cls.server = load("studio_server.py")

    def test_submenus_and_separators(self):
        for label in ("Mover para", "Vincular em (sem duplicar)", "Copiar para",
                      "Enviar para impressão", "Compartilhar", "Duplicar aqui",
                      "Baixar", "Propriedades", "Revelar no Explorer"):
            self.assertIn(label, self.js)
        self.assertIn("vid-ctx-sep", self.js)
        self.assertIn("aria-haspopup", self.js)
        self.assertIn("ArrowRight", self.js)
        self.assertIn("ArrowLeft", self.js)
        self.assertIn(".vid-ctx-sub", self.css)

    def test_share_copy_print(self):
        self.assertIn("navigator.canShare", self.js)
        self.assertIn("navigator.share", self.js)
        self.assertIn("Caminho completo", self.js)
        self.assertIn("Nome do arquivo", self.js)
        self.assertIn("edOpenPrintPreview", self.js)
        self.assertIn("docExportPdf", self.js)
        self.assertIn("edOpenExportModal", self.js)

    def test_reveal_local_only(self):
        self.assertIn('act in ("open_system", "reveal")', self.server)

    def test_version(self):
        self.assertEqual(load("VERSION").strip(), "1.13.14")
        self.assertIn("v1.13.14 (Atual)", load("studio_ui.html"))
        self.assertIn("## v1.12.29", load("CHANGELOG.md"))


if __name__ == "__main__":
    unittest.main()

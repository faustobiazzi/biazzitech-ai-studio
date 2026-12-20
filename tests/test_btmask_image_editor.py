"""Editor de imagens abre/exporta .btmask em camadas/páginas (v1.11.7)."""
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


def _load(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class BtmaskImageEditorTests(unittest.TestCase):
    def test_open_and_export_wired(self):
        html = _load("studio_ui.html")
        js = _load("ui/pixel_editor.js")
        self.assertIn("🎭 Abrir .btmask", html)
        self.assertIn('accept="image/*,.btmask,.psd,.psb,.ora,.kra,.xcf,.lip"', html)
        self.assertIn('value="btmask"', html)
        self.assertIn("edOpenBtmaskFile", js)
        self.assertIn("data.format === 'biazzitech-mask'", js)
        self.assertIn("window.edSaveBtmask", js)
        self.assertIn("fmt === 'btmask'", js)

    def test_pages_layers_and_roundtrip(self):
        js = _load("ui/pixel_editor.js")
        for needle in (
            "Base / Neutra",
            "Expressão — ",
            "Base — ",
            "btmaskLayerSpecs",
            "edBuildBtmaskFromEditor",
            "btmaskCropLayer",
            "btmask_source",
            "Lizandra padrão: as PNGs embutidas foram materializadas",
            "Lizandra (editada)",
            "Arquivo .btmask inválido ou incompatível.",
            "export: false",
        ):
            self.assertIn(needle, js, needle)
        mask = _load("ui/vtuber_mask.js")
        for needle in ("sanitizeImagePart", "neutralAnchors", "lizandraStageRect"):
            self.assertIn(needle, mask, needle)

    def test_version_and_docs(self):
        self.assertEqual(_load("VERSION").strip(), "1.13.13")
        for path in ("CHANGELOG.md", "docs/release_notes/v1.11.0.md",
                     "studio_ui.html", "docs/MANUAL_3D_E_EDICAO.md"):
            self.assertIn("v1.11.7", _load(path), path)


if __name__ == "__main__":
    unittest.main()

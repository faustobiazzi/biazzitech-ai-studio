"""Testes do seletor de cor com estilos alternáveis (v1.12.10).

Pedido: na seleção de cor do Editor de Vídeo, do Editor de Imagens e da
barra de ferramentas, alternar o tipo de seleção (gradiente, roda de
cor/color wheel e outros), com troca rápida e a seleção persistida.
Cores personalizadas também persistidas: no arquivo de preferências do
usuário (_preferencias.json) E no arquivo do projeto/documento
(.btpic/.btvideo, custom_colors), com round-trip salvar/reabrir.

Cobertura:
- Puro (node): conversões hex/RGB/HSV, normalizeStyle/Hex/CustomColors,
  mergeCustomColors sem duplicar e com teto.
- Estático: inputs marcados nos dois editores + toolbar de texto, botão
  ◐ de troca, script carregado, CSS do popover, servidor registrando o
  módulo e o endpoint de preferências.
- Servidor: sanitize_color_prefs (válido/inválido) e round-trip no
  _preferencias.json via conversations.set_prefs/get_prefs.
- Documento: btpic normalize/validate/wrap v1→v2 preservando a paleta e
  round-trip JSON salvar→reabrir→salvar; fiação custom_colors nos dois
  editores (buildBtpicDoc/v1, loadBtpicData, vidSaveProject/vidLoadProject).
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)


def _load(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


class TestColorPickerPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        harness = (
            "const cp = require(%s);\nconsole.log(JSON.stringify(%s));\n"
            % (json.dumps(os.path.join(ROOT, "ui", "color_picker.js")), expr)
        )
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_styles_and_normalize(self):
        self.assertEqual(
            self._run("cp.STYLES"),
            ["gradient", "wheel", "sliders", "swatches", "native"])
        self.assertEqual(self._run("cp.normalizeStyle('wheel')"), "wheel")
        self.assertEqual(self._run("cp.normalizeStyle('lixo')"), "gradient")
        self.assertEqual(self._run("cp.normalizeStyle(null)"), "gradient")

    def test_hex_normalize(self):
        self.assertEqual(self._run("cp.normalizeHex('#FF00AA')"), "#ff00aa")
        self.assertEqual(self._run("cp.normalizeHex('#f0a')"), "#ff00aa")
        self.assertEqual(self._run("cp.normalizeHex('29adff')"), "#29adff")
        self.assertIsNone(self._run("cp.normalizeHex('vermelho')"))
        self.assertIsNone(self._run("cp.normalizeHex(42)"))

    def test_custom_colors_normalize_merge(self):
        self.assertEqual(
            self._run("cp.normalizeCustomColors(['#FF0000','#ff0000','lixo','#0f0',7])"),
            ["#ff0000", "#00ff00"])
        self.assertEqual(self._run("cp.normalizeCustomColors('nada')"), [])
        # Mescla do documento na paleta de trabalho: sem duplicar, ordem da base.
        self.assertEqual(
            self._run("cp.mergeCustomColors(['#111111','#222222'], ['#222222','#333333'])"),
            ["#111111", "#222222", "#333333"])
        self.assertEqual(
            self._run("cp.mergeCustomColors([], Array.from({length:80},(_,i)=>'#'+String(i).padStart(6,'0'))).length"),
            60)

    def test_conversions_round_trip(self):
        for hexv in ("#000000", "#ffffff", "#ff0000", "#29adff", "#d49b38", "#123456"):
            out = self._run(
                "(()=>{const hsv=cp.hexToHsv(%s);return cp.hsvToHex(hsv.h,hsv.s,hsv.v)})()"
                % json.dumps(hexv))
            self.assertEqual(out, hexv)
        self.assertEqual(self._run("cp.hexToRgb('#29adff')"), {"r": 41, "g": 173, "b": 255})
        self.assertEqual(self._run("cp.rgbToHex(41,173,255)"), "#29adff")
        self.assertEqual(self._run("cp.rgbToHex(999,-1,0)"), "#ff0000")


class TestColorPickerWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = _load("studio_ui.html")
        cls.css = _load("ui", "studio.css")
        cls.js = _load("ui", "color_picker.js")
        cls.pixel = _load("ui", "pixel_editor.js")
        cls.video = _load("ui", "video_studio.js")
        cls.server = _load("studio_server.py")

    def test_inputs_marked_in_both_editors_and_toolbar(self):
        for input_id in ("ed-color", "ed-color2", "ed-transp-color", "ed-txt-color",
                         "vid-color", "vid-color2", "vid-txt-color", "vid-txt-bg",
                         "doc-txt-color", "doc-hl-color"):
            self.assertIn(f'id="{input_id}" data-bt-color-picker', self.html, input_id)

    def test_quick_switch_buttons_and_script(self):
        self.assertIn('data-target="ed-color"', self.html)
        self.assertIn('data-target="vid-color"', self.html)
        self.assertIn("btOpenColorPickerStyle(this)", self.html)
        # Lazy load: o picker não vai mais no HTML inicial; ele entra nos
        # pacotes de imagem/vídeo, antes do editor (paletas delegam nele).
        self.assertNotIn('<script src="/ui/color_picker.js"></script>', self.html)
        lazy = _load("ui", "lazy_editors.js")
        self.assertLess(lazy.index("color_picker.js"),
                        lazy.index("pixel_editor.js"))
        self.assertLess(lazy.index("color_picker.js"),
                        lazy.index("video_studio.js"))
        self.assertIn("vidAddCustomColor()", self.html)

    def test_popover_styles_and_persistence_keys(self):
        for cls in (".bt-cp-pop", ".bt-cp-tabs", ".bt-cp-sv", ".bt-cp-wheel",
                    ".bt-cp-swatches", ".bt-color-style-btn"):
            self.assertIn(cls, self.css)
        self.assertIn("bt_color_picker_style", self.js)
        self.assertIn("bt_ed_custom_palette", self.js)
        self.assertIn("/api/auth/prefs", self.js)
        for label in ("Gradiente", "Roda", "Controles", "Amostras", "Sistema"):
            self.assertIn(label, self.js)

    def test_server_registers_module_and_endpoint(self):
        self.assertIn('"color_picker.js"', self.server)
        self.assertIn("def sanitize_color_prefs(req):", self.server)
        self.assertIn('parsed_path == "/api/auth/prefs"', self.server)

    def test_document_round_trip_wiring(self):
        # .btpic v2 + v1 gravam; abrir mescla.
        self.assertIn("custom_colors: loadCustomPalette()", self.pixel)
        self.assertIn("mergeDocumentColors(data.custom_colors)", self.pixel)
        # .btvideo grava; abrir mescla; paleta do vídeo mostra personalizadas.
        self.assertIn("custom_colors: window.BTColorPicker.getCustomColors()", self.video)
        self.assertIn("mergeDocumentColors(data.custom_colors)", self.video)
        self.assertIn("window.vidBuildPalette = vidBuildPalette", self.video)
        self.assertIn("window.edBuildPalette = buildPalette", self.pixel)


class TestColorPrefsServer(unittest.TestCase):
    def test_sanitize_valid_and_invalid(self):
        import studio_server as srv

        values, err = srv.sanitize_color_prefs(
            {"color_picker_style": "wheel", "custom_colors": ["#FF0000", "#ff0000", "#00ff00"]})
        self.assertEqual(err, "")
        self.assertEqual(values, {"color_picker_style": "wheel",
                                  "custom_colors": ["#ff0000", "#00ff00"]})
        self.assertEqual(srv.sanitize_color_prefs({}), ({}, ""))
        self.assertEqual(srv.sanitize_color_prefs({"custom_colors": []}),
                         ({"custom_colors": []}, ""))
        for bad in ({"color_picker_style": "arco-iris"},
                    {"custom_colors": "vermelho"},
                    {"custom_colors": ["vermelho"]},
                    {"custom_colors": ["#ff00"]},
                    {"custom_colors": ["#%06d" % i for i in range(61)]}):
            values, err = srv.sanitize_color_prefs(bad)
            self.assertEqual(values, {})
            self.assertTrue(err, bad)

    def test_preferences_json_round_trip(self):
        import conversations

        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("BIAZZITECH_HOME")
            os.environ["BIAZZITECH_HOME"] = tmp
            try:
                conversations.set_prefs(
                    "local", color_picker_style="wheel",
                    custom_colors=["#123456", "#d49b38"])
                prefs = conversations.get_prefs("local")
                self.assertEqual(prefs["color_picker_style"], "wheel")
                self.assertEqual(prefs["custom_colors"], ["#123456", "#d49b38"])
                path = os.path.join(tmp, "conversas", "_preferencias.json")
                with open(path, encoding="utf-8") as f:
                    on_disk = json.load(f)
                self.assertEqual(on_disk["local"]["custom_colors"],
                                 ["#123456", "#d49b38"])
                # Limpar a paleta também persiste (lista vazia não é None).
                conversations.set_prefs("local", custom_colors=[])
                self.assertEqual(conversations.get_prefs("local")["custom_colors"], [])
            finally:
                if old is None:
                    os.environ.pop("BIAZZITECH_HOME", None)
                else:
                    os.environ["BIAZZITECH_HOME"] = old


class TestBtpicCustomColors(unittest.TestCase):
    def test_normalize_and_validate(self):
        import btpic

        self.assertEqual(
            btpic.normalize_custom_colors(["#FF0000", "#ff0000", "lixo", "#0f0", 7]),
            ["#ff0000", "#00ff00"])
        self.assertEqual(btpic.normalize_custom_colors(None), [])
        doc = {"format": "biazzitech-pic-v2", "version": 2,
               "custom_colors": ["#123456"],
               "pages": [{"w": 8, "h": 8, "layers": []}]}
        self.assertEqual(btpic.validate_btpic(doc), (True, ""))
        for bad in (["vermelho"], ["#12345"], ["#123456", "#123456"], "azul",
                    ["#%06d" % i for i in range(61)]):
            doc["custom_colors"] = bad
            ok, err = btpic.validate_btpic(doc)
            self.assertFalse(ok, bad)
            self.assertIn("custom_colors", err)
        # Arquivo antigo sem a chave abre igual.
        del doc["custom_colors"]
        self.assertEqual(btpic.validate_btpic(doc), (True, ""))

    def test_document_json_round_trip(self):
        import btpic

        # Salvar -> JSON -> reabrir -> salvar: paleta idêntica.
        doc = {"format": "biazzitech-pic-v2", "version": 2, "title": "hq",
               "custom_colors": ["#123456", "#d49b38"],
               "pages": [{"w": 8, "h": 8, "layers": []}]}
        reopened = json.loads(json.dumps(doc))
        self.assertEqual(btpic.validate_btpic(reopened), (True, ""))
        self.assertEqual(btpic.normalize_custom_colors(reopened["custom_colors"]),
                         ["#123456", "#d49b38"])
        resaved = dict(reopened)
        resaved["custom_colors"] = btpic.normalize_custom_colors(reopened["custom_colors"])
        self.assertEqual(json.loads(json.dumps(resaved))["custom_colors"],
                         ["#123456", "#d49b38"])

    def test_wrap_v1_preserves_palette(self):
        import btpic

        v2 = btpic.wrap_v1_to_v2({"w": 8, "h": 8, "layers": [],
                                  "custom_colors": ["#ABCDEF", "#abcdef"]})
        self.assertEqual(v2["custom_colors"], ["#abcdef"])
        self.assertEqual(btpic.validate_btpic(v2), (True, ""))


class TestDocsVersion(unittest.TestCase):
    def test_version_and_docs(self):
        self.assertEqual(_load("VERSION").strip(), "1.13.14")
        self.assertIn("v1.13.14 (Atual)", _load("studio_ui.html"))
        self.assertIn("## v1.12.10", _load("CHANGELOG.md"))
        self.assertIn("seletor de cor com estilos", _load("README.md"))


if __name__ == "__main__":
    unittest.main()

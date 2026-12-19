"""Lazy load dos editores (v1.13.3): casca leve, editor sob demanda.

Cobertura:
- HTML inicial só com os scripts da casca (nenhum editor/VTuber/Lizandra);
- manifesto de pacotes (node): arquivos existem, ordem de dependência
  preservada, Lizandra/VTuber fora dos pacotes de imagem/vídeo;
- fiação: switchTab/switchEditorTab/deep-link/hash/start_tab pedem o
  pacote, stubs de entrada enfileiram, erro tem retry acessível;
- servidor: ETag + revalidação 304 nos arquivos da UI (cache coerente);
- orçamento: JS inicial bem abaixo do total dos editores.
"""
import os
import re
import shutil
import subprocess
import unittest

import _env  # noqa: F401 - garante sys.path / ambiente de testes
import studio_server

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


EAGER = ["progress.js", "a11y_focus.js", "lore_studio.js", "project_ide.js",
         "project_transfer.js", "lazy_editors.js", "studio.js",
         "icon_pack.js", "updater.js"]
LAZY_ONLY = ["pixel_editor.js", "doc_editor.js", "video_studio.js",
             "model3d_studio.js", "vtuber_mask.js", "lizandra_png.js",
             "brush_engine.js", "guide_3d.js", "color_picker.js",
             "spritesheet_studio.js", "video_rig2d.js", "video_morph.js",
             "text_art.js", "fonts.js", "srt_tools.js", "mesh_tools.js"]


class TestLazyHtml(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = _load("studio_ui.html")
        cls.lazy = _load("ui", "lazy_editors.js")
        cls.studio = _load("ui", "studio.js")

    def test_initial_scripts_are_shell_only(self):
        scripts = re.findall(r'<script\s+src="/ui/([^"]+)"', self.html)
        self.assertEqual(scripts, EAGER)
        for fn in LAZY_ONLY:
            self.assertNotIn(f'<script src="/ui/{fn}">', self.html, fn)

    def test_initial_js_budget(self):
        eager = sum(os.path.getsize(os.path.join(ROOT, "ui", fn)) for fn in EAGER)
        lazy = sum(os.path.getsize(os.path.join(ROOT, "ui", fn)) for fn in LAZY_ONLY)
        # Antes: tudo no load (~3,2 MB). A casca tem que ficar numa
        # fração pequena do total, senão o lazy load regrediu.
        self.assertLess(eager, 600_000)
        self.assertLess(eager, lazy // 3)

    def test_vtuber_button_uses_lazy_entry(self):
        self.assertIn('onclick="btOpenVtuberMask()"', self.html)
        self.assertNotIn('onclick="BtVtuberMask.open()"', self.html)

    def test_tab_switching_loads_on_demand(self):
        self.assertIn("btScheduleEditorLoad", self.studio)
        self.assertIn("btLoadEditor(sub, init)", self.studio)
        # deep-link ?view= (incl. model3d) e hash #editors:video
        self.assertIn("'doc', 'image', 'video', 'model3d'", self.studio)
        self.assertIn("hashchange", self.studio)
        # restauração de sessão (start_tab) continua pelo clique + sub-aba
        self.assertIn("me.start_tab.startsWith('editors:')", self.studio)

    def test_loader_error_is_recoverable_and_accessible(self):
        for token in ("role', 'alert'", "aria-live", "Tentar de novo",
                      "aria-busy", "_btLazyStub", "async = false"):
            self.assertIn(token, self.lazy, token)
        css = _load("ui", "studio.css")
        self.assertIn(".bt-lazy-loading", css)


class TestEditorInitRecovery(unittest.TestCase):
    """Canvas preto no mobile (print do Fausto, 1.13.4 dev): página
    invisível, HUD inicial 'X: 0, Y: 0 | 32×32', sem aviso. Os caminhos
    silenciosos não podem voltar:
    - lazy_editors.js não baixou -> casca busca o loader de novo e, se
      nem assim, avisa na barra de status (nunca preto em silêncio);
    - init do editor explode -> aviso com 'Tentar de novo' que roda o
      init outra vez, e edInitOnce não fica 'inicializado' pela metade;
    - editor inicializa com a aba escondida (fit impossível) -> ao
      aparecer, o palco enquadra (fit) em vez de ficar no zoom/pan
      padrão ou com o canvas encolhido."""

    @classmethod
    def setUpClass(cls):
        cls.lazy = _load("ui", "lazy_editors.js")
        cls.studio = _load("ui", "studio.js")
        cls.pixel = _load("ui", "pixel_editor.js")

    def test_shell_reloads_missing_lazy_loader(self):
        self.assertIn("btEnsureLazyLoader", self.studio)
        self.assertIn("s.src = '/ui/lazy_editors.js'", self.studio)
        # falha definitiva avisa, não some
        self.assertIn("lazy_editors.js não respondeu", self.studio)
        self.assertIn("baixou mas não inicializou", self.studio)

    def test_init_exception_surfaces_with_retry(self):
        # flushWaiters não engole mais a exceção do init
        self.assertNotIn("catch (e) { /* init do editor */ }", self.lazy)
        self.assertIn("showError(name, BUNDLES[name].label)", self.lazy)
        # retry com pacote já baixado roda o init de novo
        self.assertIn("st.status === 'loaded' && st.onReady", self.lazy)
        self.assertIn("st.onReady = onReady", self.lazy)

    def test_image_init_is_recoverable(self):
        seg = self.pixel[self.pixel.index("window.edInitOnce"):]
        seg = seg[:seg.index("\n  };")]
        self.assertIn("state.inited = false", seg)
        self.assertIn("throw e", seg)
        self.assertIn("_initBindsDone", seg)
        # reabrir sem fit enquadra, não só repinta
        self.assertIn("if (!state.lastFit) window.edFitView()", seg)

    def test_first_real_viewport_size_fits(self):
        seg = self.pixel[self.pixel.index("function onViewportResize"):]
        seg = seg[:seg.index("\n  }")]
        self.assertIn("if (!prev) {", seg)
        self.assertIn("window.edFitView()", seg)
        # fit guarda o tamanho do palco para comparar na 1ª medida
        self.assertIn("vpW: rect.width, vpH: rect.height", self.pixel)

    def test_hidden_stage_does_not_shrink_canvas(self):
        seg = self.pixel[self.pixel.index("function renderAll()"):]
        seg = seg[:1200]
        self.assertIn("if (rect.width < 1 || rect.height < 1) return;", seg)
        # resize da janela olha a view certa (era 'view-editor', id inexistente)
        self.assertIn("$('view-editors')?.classList.contains('active')", self.pixel)
        self.assertNotIn("$('view-editor')", self.pixel)


class TestLazyManifest(unittest.TestCase):
    def _bundles(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node indisponível")
        code = ("const m=require(process.argv[1]);"
                "console.log(JSON.stringify(m.BUNDLES))")
        r = subprocess.run([node, "-e", code,
                            os.path.join(ROOT, "ui", "lazy_editors.js")],
                           capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        import json
        return json.loads(r.stdout)

    def test_bundles_exist_and_files_on_disk(self):
        bundles = self._bundles()
        self.assertEqual(sorted(bundles),
                         ["doc", "image", "model3d", "video", "vtuber"])
        for name, bundle in bundles.items():
            self.assertTrue(bundle["scripts"], name)
            for src in bundle["scripts"]:
                path = os.path.join(ROOT, src.lstrip("/"))
                self.assertTrue(os.path.isfile(path), f"{name}: {src}")
                rel = src[len("/ui/"):]
                self.assertTrue(
                    rel in studio_server.UI_FILES or "/" in rel,
                    f"{src} fora de UI_FILES")

    def test_dependency_order_preserved(self):
        bundles = self._bundles()
        def before(bundle, a, b):
            scripts = bundles[bundle]["scripts"]
            self.assertLess(scripts.index(a), scripts.index(b),
                            f"{bundle}: {a} antes de {b}")
        # guia 3D/modelos e pincel antes de quem os usa
        before("image", "/ui/guide_3d.js", "/ui/pixel_editor.js")
        before("image", "/ui/brush_engine.js", "/ui/pixel_editor.js")
        before("image", "/ui/color_picker.js", "/ui/pixel_editor.js")
        before("image", "/ui/pixel_editor.js", "/ui/spritesheet_studio.js")
        before("doc", "/ui/fonts.js", "/ui/doc_editor.js")
        before("doc", "/ui/srt_tools.js", "/ui/doc_editor.js")
        before("video", "/ui/video_rig2d.js", "/ui/video_studio.js")
        before("video", "/ui/video_morph.js", "/ui/video_studio.js")
        before("model3d", "/ui/guide_3d.js", "/ui/model3d_studio.js")
        before("vtuber", "/ui/lizandra_png.js", "/ui/vtuber_mask.js")

    def test_heavy_vtuber_out_of_editor_bundles(self):
        bundles = self._bundles()
        for name in ("image", "doc", "video", "model3d"):
            self.assertNotIn("/ui/lizandra_png.js", bundles[name]["scripts"])
            self.assertNotIn("/ui/vtuber_mask.js", bundles[name]["scripts"])
        self.assertIn("/ui/lizandra_png.js", bundles["vtuber"]["scripts"])


class TestUiEtag(unittest.TestCase):
    """Revalidação barata: no-cache + ETag -> 304 sem corpo."""

    def test_send_ui_bytes_etag_roundtrip(self):
        import io

        class FakeHandler:
            headers = {}
            def __init__(self):
                self.wfile = io.BytesIO()
                self.sent = []
            def send_response(self, code):
                self.code = code
            def _security_headers(self, csp=None):
                pass
            def send_header(self, k, v):
                self.sent.append((k, v))
            def end_headers(self):
                pass

        data = b"x" * 1234
        h = FakeHandler()
        studio_server.StudioHandler._send_ui_bytes(h, data, "text/javascript")
        self.assertEqual(h.code, 200)
        self.assertEqual(h.wfile.getvalue(), data)
        etag = dict(h.sent)["ETag"]
        self.assertEqual(dict(h.sent)["Cache-Control"], "no-cache")

        h2 = FakeHandler()
        h2.headers = {"If-None-Match": etag}
        studio_server.StudioHandler._send_ui_bytes(h2, data, "text/javascript")
        self.assertEqual(h2.code, 304)
        self.assertEqual(h2.wfile.getvalue(), b"")


if __name__ == "__main__":
    unittest.main()

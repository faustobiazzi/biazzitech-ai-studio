"""Visualizador lightbox/blackbox da Galeria (v1.13.2).

Escopo selecionados vs lista filtrada, navegacao parando nas pontas,
teclado/foco, exclusao avancando, blur adulto e fiacao dos formatos
pela previa grande existente.
"""
import json
import os
import shutil
import subprocess
import unittest

from _env import ROOT  # noqa: F401

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(*parts):
    with open(os.path.join(ROOT_DIR, *parts), encoding="utf-8") as f:
        return f.read()


@unittest.skipUnless(shutil.which("node"), "node indisponivel")
class LightboxPureTest(unittest.TestCase):
    def run_js(self, body):
        js = load("ui", "studio.js")
        start = js.index("window.btLbPickScope")
        end = js.index("let _lbLastSelected")
        harness = "global.window = global;\n" + js[start:end] + body
        r = subprocess.run(["node", "-e", harness], capture_output=True,
                           text=True, encoding="utf-8", timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_scope_selected_vs_filtered(self):
        out = self.run_js("""
const vis = ['a','b','c','d'];
console.log(JSON.stringify({
  selected: btLbPickScope(vis, ['d','b'], 'b'),
  outside: btLbPickScope(vis, ['b','d'], 'a'),
  single: btLbPickScope(vis, ['b'], 'b'),
  none: btLbPickScope(vis, [], 'c'),
}));
""")
        # selecionados na ordem da grade, nao na ordem do clique
        self.assertEqual(out["selected"], {"ids": ["b", "d"], "scope": "selected"})
        self.assertEqual(out["outside"]["scope"], "filtered")
        self.assertEqual(out["outside"]["ids"], ["a", "b", "c", "d"])
        self.assertEqual(out["single"]["scope"], "filtered")
        self.assertEqual(out["none"]["ids"], ["a", "b", "c", "d"])

    def test_navigation_stops_at_ends(self):
        out = self.run_js("""
console.log(JSON.stringify([
  btLbNextIndex(0, -1, 3), btLbNextIndex(0, 1, 3),
  btLbNextIndex(2, 1, 3), btLbNextIndex(2, -1, 3),
  btLbNextIndex(0, 1, 0), btLbNextIndex(0, 1, 1),
]));
""")
        self.assertEqual(out, [0, 1, 2, 1, -1, 0])


class LightboxWiringTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui", "studio.js")
        cls.html = load("studio_ui.html")
        cls.css = load("ui", "studio.css")

    def test_entry_points_and_selection(self):
        for token in ("openGalleryLightbox", "openGalleryLightboxSelected",
                      "attachGallerySelection", "bt-card-selected",
                      "Visualizar selecionados", "clearGallerySelection"):
            self.assertIn(token, self.js + self.html)
        self.assertIn("dblclick", self.js)
        self.assertIn("e.key === 'Enter'", self.js)
        self.assertIn("e.shiftKey && _lbLastSelected", self.js)
        self.assertIn("{ label: '⛶ Visualizar'", self.js)
        self.assertEqual(self.js.count("attachGallerySelection(card);"), 2)

    def test_keyboard_focus_and_position(self):
        for token in ("ArrowRight", "ArrowLeft", "Home", "End", "Escape",
                      "aria-live", "aria-modal", "_lb.returnFocus.focus()",
                      "bt-modal-open"):
            self.assertIn(token, self.js)
        self.assertIn("disabled = _lb.index <= 0", self.js)
        self.assertIn("de ' + _lb.cards.length", self.js)

    def test_zoom_pan_swipe_background(self):
        for token in ("pinch0", "lbZoom", "lbFit", "swipeX",
                      "bt-lb-bg-checker", "bt-lb-bg-black", "bt-lb-bg-white",
                      "safe-area-inset"):
            self.assertIn(token, self.js + self.css)

    def test_actions_delete_and_adult_blur(self):
        for token in ("data-lb=\"editor\"", "data-lb=\"reference\"",
                      "data-lb=\"download\"", "data-lb=\"reveal\"",
                      "data-lb=\"adult\"", "data-lb=\"delete\"",
                      "btAdultBlurEnabled()", "btAdultRevealed.add",
                      "_lb.cards = _lb.cards.filter"):
            self.assertIn(token, self.js)
        # excluir devolve sucesso/falha nos dois tipos de cartao
        self.assertIn("return false;", self.js)
        self.assertIn("delete: deleteIt", self.js)
        self.assertIn("delete: deleteProjectIt", self.js)

    def test_formats_via_existing_preview(self):
        # projeto: dado completo (btpic composto) ou previa grande do thumb
        self.assertIn("fetchProjectImageData(im)", self.js)
        self.assertIn("/api/project/thumb?w=1600&h=1600", self.js)
        # gif anima no <img>; video reproduz; pdf avisa honestamente
        self.assertIn("mp4|webm|mov", self.js)
        self.assertIn("PDF: prévia da primeira página indisponível", self.js)
        # vizinhos pre-carregados e troca rapida cancelada por token
        self.assertIn("lbPreload", self.js)
        self.assertIn("token !== _lb.token", self.js)
        # erro por item sem fechar
        self.assertIn("Não deu para carregar a prévia", self.js)

    def test_scope_label_and_docs(self):
        self.assertIn("galleryScopeLabel", self.js)
        self.assertIn("Visualizador da Galeria (lightbox)",
                      load("CHANGELOG.md") + self.html)


if __name__ == "__main__":
    unittest.main()

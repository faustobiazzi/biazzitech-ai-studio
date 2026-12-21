"""P0 acessibilidade v1.12.14: seleção por teclado + foco pós-rerender.

Estático + node (helper puro/DOM mínimo simulado).
"""
import os
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return f.read()


class TestHelperNode(unittest.TestCase):
    def test_next_index_e_restore(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        src = """
global.window = {};
const els = [];
function mk(key){ const el={dataset:{},_key:key,focused:false,
  getAttribute(n){return n==='data-a11y-focus-key'?this._key:null;},
  focus(){this.focused=true;},closest(){return this;}}; els.push(el); return el; }
const a=mk('a'), b=mk('b');
const box={dataset:{},contains(el){return els.includes(el);},
  querySelectorAll(){return els;}, querySelector(){return a;}};
global.document={activeElement:b};
""" + _load("ui/a11y_focus.js") + """
const out=[window.btA11yNextIndex('ArrowDown',0,3,true),window.btA11yNextIndex('ArrowDown',2,3,true),
 window.btA11yNextIndex('ArrowUp',0,3,true),window.btA11yNextIndex('Home',2,3,true),
 window.btA11yNextIndex('End',0,3,false),window.btA11yNextIndex('x',0,3,true),
 window.btA11yCaptureFocus(box)];
window.btA11yRestoreFocus(box,'b'); out.push(b.focused);
window.btA11yPendFocus(box,'a'); window.btA11yRestoreFocus(box,'b'); out.push(a.focused);
console.log(JSON.stringify(out));
"""
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as f:
            f.write(src); tmp = f.name
        try:
            r = subprocess.run([node, tmp], capture_output=True, text=True,
                               encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), '[1,2,0,0,2,-1,"b",true,true]')


class TestFiacao(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pixel = _load("ui/pixel_editor.js")
        cls.video = _load("ui/video_studio.js")
        cls.tree = _load("ui/project_ide.js")
        cls.html = _load("studio_ui.html")
        cls.css = _load("ui/studio.css")

    def test_script_antes_dos_editores(self):
        # Lazy load: a11y_focus vai na casca inicial; o editor de imagens
        # só baixa ao abrir a aba, então o helper já está presente.
        self.assertIn('<script src="/ui/a11y_focus.js"></script>', self.html)
        self.assertNotIn('<script src="/ui/pixel_editor.js"></script>', self.html)
        self.assertIn("pixel_editor.js", _load("ui/lazy_editors.js"))

    def test_camadas_imagem(self):
        for t in ("role', 'listbox'", "layer-main-", "aria-selected",
                  "btA11yCaptureFocus(list)", "btA11yRestoreFocus(list, _fk"):
            self.assertIn(t, self.pixel)

    def test_timeline_celulas_clips(self):
        for t in ("tl-tick-", "tl-cell-", "tl-layer-", "tl-clip-video-",
                  "tl-clip-audio-", "role', 'gridcell'", "e.altKey",
                  "btA11yRestoreFocus(rowsEl, _fkRows",
                  "btA11yRestoreFocus(ruler, _fkRuler"):
            self.assertIn(t, self.video)

    def test_assets_e_arvore(self):
        for t in ("asset-main-", "btA11yRestoreFocus(box, _fk"):
            self.assertIn(t, self.video)
        for t in ("tree-file-", "aria-expanded", "aria-current",
                  "btA11yRestoreFocus(box, _fk"):
            self.assertIn(t, self.tree)

    def test_foco_visivel_e_versao(self):
        self.assertIn(".vid-tl-cell:focus-visible", self.css)
        self.assertEqual(_load("VERSION").strip(), "1.13.14")
        self.assertIn("v1.13.14 (Atual)", self.html)
        self.assertIn("## v1.12.14", _load("CHANGELOG.md"))


if __name__ == "__main__":
    unittest.main()

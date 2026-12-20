"""Scrollbars + organizacao da arvore do projeto/universo (v1.12.14).

Arvore com centenas de arquivos nao mostrava scrollbar: .proj-exp-tree
era item flex sem min-height:0, crescia alem do explorador e o shell
cortava. Seletor persistido organiza por origem/nome/tipo/data/tamanho.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from _env import clear_data

import lore_universe as lore

ROOT = Path(__file__).resolve().parent.parent


def load(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def rule_block(css, selector):
    m = re.search(re.escape(selector) + r"\s*\{([^}]*)\}", css)
    return m.group(1) if m else ""


class TreeScrollSortTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.css = load("ui/studio.css")
        cls.html = load("studio_ui.html")
        cls.js = load("ui/project_ide.js")

    def test_tree_scrolls_both_axes(self):
        block = rule_block(self.css, ".proj-exp-tree")
        for frag in ("min-height: 0", "min-width: 0", "overflow: auto",
                     "scrollbar-gutter: stable"):
            self.assertIn(frag, block)
        # scopes nao encolhem comprimindo o conteudo em vez de rolar
        self.assertIn("flex: 0 0 auto", rule_block(self.css, ".proj-scope"))
        # scrollbar tematica global continua valendo (visivel, nao none)
        self.assertIn("*::-webkit-scrollbar { width: 10px; height: 10px; }",
                      self.css)
        self.assertNotIn(".proj-exp-tree::-webkit-scrollbar", self.css)

    def test_sort_selector_persisted_and_accessible(self):
        self.assertIn('id="proj-exp-sort"', self.html)
        self.assertIn('for="proj-exp-sort"', self.html)
        self.assertIn('aria-label="Organizar arquivos da árvore"', self.html)
        for mode in ("origin", "name-asc", "name-desc", "type",
                     "mtime-desc", "mtime-asc", "size-desc", "size-asc"):
            self.assertIn(f'value="{mode}"', self.html)
            self.assertIn(f"'{mode}'", self.js)
        self.assertIn("bt_proj_tree_sort", self.js)
        self.assertIn("localStorage.setItem(PROJ_SORT_KEY", self.js)
        self.assertIn("projSetTreeSort", self.html)

    @unittest.skipUnless(shutil.which("node"), "node ausente")
    def test_sort_pure_in_node(self):
        harness = """
global.window = {};
global.document = { getElementById: () => null,
  querySelector: () => null, addEventListener: () => {} };
global.localStorage = { getItem: () => null, setItem: () => {} };
require(%s);
const files = [
  {name:'b.jpg', ext:'.jpg', size:10, mtime:100, path:'/b.jpg'},
  {name:'A.md', ext:'.md', size:30, mtime:300, path:'/A.md'},
  {name:'c10.png', ext:'.png', size:20, mtime:200, path:'/c10.png'},
  {name:'c2.png', ext:'.png', size:40, mtime:50, path:'/c2.png'},
];
const names = m => window.btProjSortFiles(files, m).map(f => f.name);
console.log(JSON.stringify({
  origin: names('origin'), asc: names('name-asc'), desc: names('name-desc'),
  type: names('type'), mdesc: names('mtime-desc'), masc: names('mtime-asc'),
  sdesc: names('size-desc'), sasc: names('size-asc'),
}));
""" % json.dumps(str(ROOT / "ui" / "project_ide.js"))
        with tempfile.NamedTemporaryFile(
                "w", suffix=".js", delete=False, encoding="utf-8") as fh:
            fh.write(harness)
            tmp = fh.name
        try:
            out = subprocess.run(["node", tmp], capture_output=True,
                                 text=True, encoding="utf-8", errors="replace")
        finally:
            os.unlink(tmp)
        self.assertEqual(out.returncode, 0, out.stderr)
        got = json.loads(out.stdout.strip().splitlines()[-1])
        self.assertEqual(got["origin"], ["b.jpg", "A.md", "c10.png", "c2.png"])
        self.assertEqual(got["asc"], ["A.md", "b.jpg", "c2.png", "c10.png"])
        self.assertEqual(got["desc"], ["c10.png", "c2.png", "b.jpg", "A.md"])
        self.assertEqual(got["type"], ["b.jpg", "A.md", "c2.png", "c10.png"])
        self.assertEqual(got["mdesc"], ["A.md", "c10.png", "b.jpg", "c2.png"])
        self.assertEqual(got["masc"], ["c2.png", "b.jpg", "c10.png", "A.md"])
        self.assertEqual(got["sdesc"], ["c2.png", "A.md", "c10.png", "b.jpg"])
        self.assertEqual(got["sasc"], ["b.jpg", "c10.png", "A.md", "c2.png"])

    def test_tree_payload_has_size_and_mtime(self):
        clear_data()
        root = tempfile.mkdtemp()
        path = os.path.join(root, "cap1.md")
        with open(path, "w", encoding="utf-8") as f:
            f.write("# Capitulo 1\n")
        u = lore.create_universe("Universo Exemplo", owner="ana", as_folder=False)
        lore.link_path(u["id"], root, owner="ana")
        tree = lore.list_project_tree(u["id"], owner="ana")
        files = [f for sc in tree["scopes"] for f in sc["files"]]
        self.assertEqual(len(files), 1)
        self.assertGreater(files[0]["size"], 0)
        self.assertGreater(files[0]["mtime"], 0)

    def test_version(self):
        self.assertEqual(load("VERSION").strip(), "1.13.13")
        self.assertIn("v1.13.13 (Atual)", self.html)
        self.assertIn("## v1.12.14", load("CHANGELOG.md"))
        self.assertIn("## v1.12.12", load("CHANGELOG.md"))


if __name__ == "__main__":
    unittest.main()

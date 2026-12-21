"""Truncamento da arvore (v1.12.21): limite POR OBRA, contador real,
renderizacao preguicosa. O teto global de 400 zerava obras seguintes."""
import os, pathlib, tempfile, unittest
import lore_universe as lu
ROOT = pathlib.Path(__file__).resolve().parents[1]
def load(p): return (ROOT/p).read_text(encoding="utf-8")

class T(unittest.TestCase):
    def _tree(self, works, limit=400):
        orig = lu._load
        lu._load = lambda: {"universes": [{"id": "u", "name": "Universo Exemplo",
            "project_dir": "", "linked_paths": [], "works": works, "events": []}]}
        try:
            return lu.list_project_tree("u", limit_files=limit)
        finally:
            lu._load = orig

    def test_per_scope_limit_and_real_counter_over_400(self):
        with tempfile.TemporaryDirectory() as d:
            dirs = {}
            for name, n in (("obra principal", 450), ("cronicas", 30)):
                p = os.path.join(d, name); os.makedirs(p); dirs[name] = p
                for i in range(n):
                    pathlib.Path(p, f"f{i:04d}.md").write_text("x")
            works = [
                {"id": "g", "title": "obra principal", "order": 1, "linked_paths": [dirs["obra principal"]]},
                {"id": "c", "title": "cronicas", "order": 2, "linked_paths": [dirs["cronicas"]]},
            ]
            tree = self._tree(works)
            by = {s["title"]: s for s in tree["scopes"]}
            # obra grande: coleta 400, contador real 450, truncada
            self.assertEqual(len(by["obra principal"]["files"]), 400)
            self.assertEqual(by["obra principal"]["total_count"], 450)
            self.assertTrue(by["obra principal"]["truncated"])
            # obra seguinte NAO zera (bug do teto global)
            self.assertEqual(len(by["cronicas"]["files"]), 30)
            self.assertEqual(by["cronicas"]["total_count"], 30)
            self.assertFalse(by["cronicas"]["truncated"])
            self.assertEqual(tree["total_count"], 480)
            self.assertEqual(tree["total_files"], 430)
            self.assertTrue(tree["truncated"])
            self.assertEqual(tree["limit_per_scope"], 400)

    def test_ui_lazy_show_more_and_counter(self):
        js = load("ui/project_ide.js")
        self.assertIn("projTreeShowMore", js)
        self.assertIn("Mostrar mais", js)
        self.assertIn("total_count", js)
        self.assertIn("PROJ_TREE_PAGE = 150", js)

    def test_version(self):
        self.assertEqual(load("VERSION").strip(), "1.13.14")
        self.assertIn("v1.13.14 (Atual)", load("studio_ui.html"))
        self.assertIn("## v1.12.29", load("CHANGELOG.md"))

if __name__ == "__main__":
    unittest.main()

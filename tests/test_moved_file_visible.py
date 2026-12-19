import os, pathlib, tempfile, unittest
import lore_universe as lu
ROOT = pathlib.Path(__file__).resolve().parents[1]
class T(unittest.TestCase):
    def test_fallback_dest_visible_in_tree(self):
        # Obra so com arquivo vinculado (Obra-Filha/designdoc): mover cai
        # em <project_dir>/arquivos/<obra> e tem que aparecer na arvore.
        with tempfile.TemporaryDirectory() as d:
            pdir = os.path.join(d, "projetos", "Universo-Exemplo"); os.makedirs(pdir)
            dest = os.path.join(pdir, "arquivos", "Obra-Filha"); os.makedirs(dest)
            pathlib.Path(dest, "gamedesign.md").write_text("x")
            design = os.path.join(d, "roteiro.md"); pathlib.Path(design).write_text("y")
            orig = lu._load
            lu._load = lambda: {"universes": [{"id": "u", "name": "Universo-Exemplo",
                "project_dir": pdir, "linked_paths": [],
                "works": [{"id": "n", "title": "Obra-Filha", "order": 1,
                           "linked_paths": [design]}], "events": []}]}
            try:
                tree = lu.list_project_tree("u")
            finally:
                lu._load = orig
            scope = next(s for s in tree["scopes"] if s["title"] == "Obra-Filha")
            self.assertIn("gamedesign.md", [f["name"] for f in scope["files"]])
    def test_version(self):
        self.assertEqual((ROOT / "VERSION").read_text(encoding="utf-8").strip(), "1.13.2")
if __name__ == "__main__":
    unittest.main()

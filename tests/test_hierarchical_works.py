import pathlib,tempfile,unittest,os
import lore_universe as lu
ROOT=pathlib.Path(__file__).resolve().parents[1]
class T(unittest.TestCase):
    def test_sort_depth_orphan_cycle(self):
        ws=[{"id":"h","title":"ObraAlfa","order":2},{"id":"b","title":"ObraGama","order":2,"parent_id":"h"},{"id":"n","title":"ObraBeta","order":1,"parent_id":"h"},{"id":"o","title":"Orfa","order":3,"parent_id":"zzz"}]
        out=lu._sorted_works(ws)
        self.assertEqual([w["title"] for w in out],["ObraAlfa","ObraBeta","ObraGama","Orfa"])
        self.assertEqual([w["depth"] for w in out],[0,1,1,0])
    def test_tree_child_files_before_parent(self):
        with tempfile.TemporaryDirectory() as d:
            child=os.path.join(d,"obragama");os.makedirs(child)
            pathlib.Path(child,"a.md").write_text("x");pathlib.Path(d,"root.md").write_text("y")
            orig=lu._load; lu._load=lambda:{"universes":[{"id":"u","name":"UniversoExemplo","linked_paths":[],"works":[{"id":"h","title":"ObraAlfa","order":1,"linked_paths":[d]},{"id":"b","title":"ObraGama","order":1,"parent_id":"h","linked_paths":[child]}],"events":[]}]}
            try: tree=lu.list_project_tree("u")
            finally: lu._load=orig
            scopes={s["title"]:s for s in tree["scopes"]}
            self.assertEqual([f["name"] for f in scopes["ObraGama"]["files"]],["a.md"])
            self.assertEqual([f["name"] for f in scopes["ObraAlfa"]["files"]],["root.md"])
            self.assertEqual(scopes["ObraGama"]["depth"],1)
    def test_ui_and_version(self):
        self.assertIn("data-depth",(ROOT/"ui/project_ide.js").read_text(encoding="utf-8"))
        self.assertIn("lw-parent",(ROOT/"ui/lore_studio.js").read_text(encoding="utf-8"))
        self.assertEqual((ROOT/"VERSION").read_text(encoding="utf-8").strip(),"1.15.0")
if __name__=="__main__":unittest.main()

import pathlib, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
def load(n): return (ROOT/n).read_text(encoding="utf-8")
class T(unittest.TestCase):
    def test_dirty_wins_old_thumb(self):
        js=load("ui/pixel_editor.js")
        i=js.index("Dirty vence thumb antigo")
        seg=js[i:i+400]
        self.assertIn("state._thumbDirty",seg)
        self.assertLess(seg.index("e.thumb = pageThumbDataUrl()"), seg.index("if (e.thumb) thumb.src"))
        self.assertNotIn("else if (i === state.activePage && state._thumbDirty",js)
    def test_open_image_invalidates(self):
        js=load("ui/pixel_editor.js")
        i=js.index("function loadImageUrlIntoEditor")
        seg=js[i:i+1800]
        self.assertIn("entry.thumb = ''",seg)
        self.assertIn("state._thumbDirty = true",seg)
        self.assertIn("renderPagesStrip()",seg)
    def test_version(self):
        self.assertEqual(load("VERSION").strip(),"1.13.14")
        self.assertIn("v1.13.14 (Atual)",load("studio_ui.html"))
        self.assertIn("## v1.12.29",load("CHANGELOG.md"))
if __name__=="__main__": unittest.main()

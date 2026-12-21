import pathlib, unittest
ROOT = pathlib.Path(__file__).resolve().parents[1]
def load(rel): return (ROOT/rel).read_text(encoding='utf-8')
class FrameCompactTests(unittest.TestCase):
    def test_toggle_persistido_e_uma_linha(self):
        html, css, js = load('studio_ui.html'), load('ui/studio.css'), load('ui/studio.js')
        self.assertIn('id="frame-compact-btn"', html)
        self.assertIn('aria-pressed="false"', html)
        self.assertIn('btToggleFrameCompact()', html)
        self.assertIn("localStorage.getItem('bt_frame_compact')", js)
        self.assertIn("localStorage.setItem('bt_frame_compact'", js)
        self.assertIn('window.btApplyFrameCompact();', js)
        self.assertIn('body.frame-compact header { flex-wrap: nowrap;', css)
        self.assertIn('body.frame-compact header .tabs { display: none; }', css)
        self.assertIn('body.frame-compact #mob-nav-btn { display: inline-flex;', css)
        self.assertIn('body.frame-compact.mob-nav-open header .tabs', css)
    def test_ribbons_editores_intactos(self):
        css = load('ui/studio.css')
        for sel in ('.doc-ribbon', '.ed-tools', '.ed-ribbon'):
            for line in css.splitlines():
                if 'frame-compact' in line:
                    self.assertNotIn(sel, line)
    def test_version(self):
        self.assertEqual(load('VERSION').strip(), '1.13.14')
        self.assertIn('v1.13.14 (Atual)', load('studio_ui.html'))
if __name__ == '__main__':
    unittest.main()

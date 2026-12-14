"""Testes da Timeline redimensionável (Animação / Vídeo 2D), patch v1.10.22.

Pedido do Fausto (print da Timeline embaixo, Camada 1, frames 1 a 60):
- Permitir redimensionar o painel da Timeline, até determinada altura.
- Abaixo de 30 px de altura, colapsa.

Cobertura (estática + node, sem navegador):
- Puro (node): vidTimelineResizeHeight — arrastar para cima aumenta,
  para baixo diminui; teto em 70% da janela; 30 px não colapsa, 29 px
  colapsa; valores inválidos caem no padrão sem quebrar.
- Estático: alça #vid-tl-resize no HTML antes da toolbar, com título e
  aria; CSS com cursor ns-resize e altura da alça; JS com pointerdown /
  pointermove / pointerup, colapso via btToggleBar, altura lembrada em
  localStorage ('vid_tl_height_px') e duplo clique voltando a 236 px.
- Manual: docs/MANUAL_SCRIPT_ANIMACAO.md documenta o redimensionar,
  o colapso e o print 52.
"""
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _extract_fn(js, start_marker):
    start = js.index(start_marker)
    brace = js.index("{", start)
    depth = 0
    for i in range(brace, len(js)):
        if js[i] == "{":
            depth += 1
        elif js[i] == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(f"não consegui extrair função a partir de {start_marker!r}")


def _run_node(fn_src, expr):
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node não disponível")
    harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fn_src, expr)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
        tf.write(harness)
        tmp = tf.name
    try:
        res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
    finally:
        os.unlink(tmp)
    assert res.returncode == 0, res.stderr
    import json
    return json.loads(res.stdout)


class TestTimelineResizePure(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/video_studio.js")
        cls.fn = _extract_fn(cls.js, "function vidTimelineResizeHeight")

    def r(self, start, dy, maxh):
        return _run_node(self.fn, f"vidTimelineResizeHeight({start}, {dy}, {maxh})")

    def test_drag_up_increases_height(self):
        # borda para cima (dy negativo) = painel mais alto
        self.assertEqual(self.r(236, -64, 700), {"height": 300, "collapsed": False})

    def test_drag_down_decreases_height(self):
        self.assertEqual(self.r(236, 100, 700), {"height": 136, "collapsed": False})

    def test_max_is_capped(self):
        # 70% de uma janela de 1000 px = 700; arrastar além não passa do teto
        self.assertEqual(self.r(236, -1000, 700), {"height": 700, "collapsed": False})

    def test_exactly_30_does_not_collapse(self):
        self.assertEqual(self.r(236, 206, 700), {"height": 30, "collapsed": False})

    def test_29_collapses(self):
        self.assertEqual(self.r(236, 207, 700), {"height": None, "collapsed": True})

    def test_below_zero_collapses(self):
        self.assertEqual(self.r(236, 500, 700), {"height": None, "collapsed": True})

    def test_invalid_inputs_fall_back_to_default(self):
        r = self.r("'x'", "'y'", 700)
        self.assertEqual(r, {"height": 236, "collapsed": False})


class TestTimelineResizeStatic(unittest.TestCase):
    def test_handle_in_html_before_toolbar(self):
        html = _load("studio_ui.html")
        i_handle = html.index('id="vid-tl-resize"')
        i_toolbar = html.index('class="vid-tl-toolbar"', i_handle)
        i_wrap = html.rindex('id="vid-timeline-wrap"', 0, i_handle)
        self.assertTrue(i_wrap < i_handle < i_toolbar)
        handle = html[i_handle:i_toolbar]
        self.assertIn("30 px", handle)
        self.assertIn("Redimensionar a Timeline", handle)

    def test_css_handle(self):
        css = _load("ui/studio.css")
        m = re.search(r"\.vid-tl-resize \{([^}]*)\}", css)
        self.assertIsNotNone(m, "falta .vid-tl-resize no CSS")
        self.assertIn("ns-resize", m.group(1))
        self.assertIn("height: 8px", m.group(1))
        # recolhida, a alça some junto (só a toolbar fica)
        self.assertIn(".vid-timeline-wrap.bar-collapsed > *:not(.vid-tl-toolbar)", css)

    def test_js_wiring(self):
        js = _load("ui/video_studio.js")
        self.assertIn("vidInitTimelineResize", js)
        self.assertIn("getElementById('vid-tl-resize')", js)
        self.assertIn("pointerdown", js)
        self.assertIn("pointermove", js)
        self.assertIn("pointerup", js)
        self.assertIn("setPointerCapture", js)
        self.assertIn("btToggleBar('vid-timeline-wrap'", js)
        self.assertIn("vid_tl_height_px", js)
        self.assertIn("dblclick", js)
        self.assertIn("VID_TL_DEFAULT_H", js)

    def test_default_height_unchanged(self):
        css = _load("ui/studio.css")
        m = re.search(r"\.vid-timeline-wrap \{([^}]*)\}", css)
        self.assertIsNotNone(m, "falta .vid-timeline-wrap no CSS")
        rule = m.group(1)
        self.assertIn("--vid-frame-w: 18px", rule)
        self.assertIn("--vid-label-w: 176px", rule)
        self.assertIn("height: 236px", rule)

    def test_manual_documents_resize(self):
        md = _load("docs/MANUAL_SCRIPT_ANIMACAO.md")
        self.assertIn("redimensionar", md.lower())
        self.assertIn("30 px", md)
        self.assertIn("56-timeline-redimensionar.png", md)


if __name__ == "__main__":
    unittest.main()


"""Testes do hambúrguer de overflow da ribbon e checkbox sempre com texto.

Regra do Fausto (v1.10.19, mantida na Fase 0/v1.13.3): checkbox NUNCA
perde o texto; se a aba não couber, os grupos que não couberem vão
inteiros para um menu hambúrguer (☰), em vez de serem escondidos ou
cortados. "Edição & Cores" dividida em Cores/Transformar. A expandida
(empilhamentos de Tela & Visão/Formatação, legendas de grupo) saiu na
Fase 0 — estes testes travam a ausência dela e a presença do ☰.

Cobertura (estática + node, sem navegador):
- Puro (node): ribOverflowSplit; ribIconOnlyHtml/ribSplitIconText com
  checkbox (texto nunca cortado).
- Estático: skip universal de checkbox em btApplyRibbonCompact; CSS do
  hambúrguer e do checkbox visível; overflow chamado na carga, na troca
  de aba, no auto-ocultar e no resize; Sangria numa linha só; abas
  Cores/Transformar com os botões certos; sem RIB_GROUP_CAPS nem
  empilhamento da expandida.
- Manual: seção 15 documenta a regra, o hambúrguer e a divisão.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOID_TAGS = {'input', 'br', 'img', 'hr', 'meta', 'link', 'area', 'base',
             'col', 'embed', 'source', 'track', 'wbr'}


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
    assert res.returncode == 0, f"harness node falhou: {res.stderr}"
    return json.loads(res.stdout.strip())


class TestRibOverflowSplitPure(unittest.TestCase):
    def _run(self, expr):
        return _run_node(_extract_fn(_load("ui/studio.js"),
                                     "function ribOverflowSplit("), expr)

    def test_nothing_overflows_when_it_fits(self):
        self.assertEqual(self._run("ribOverflowSplit([100, 200, 150], 500)"),
                         {"visible": [0, 1, 2], "overflow": []})

    def test_moves_trailing_groups_until_it_fits(self):
        # 4×200 = 800, cabem 500: tirar só o último deixa 600, ainda não
        # cabe — vão os dois últimos, ficam 400.
        out = self._run("ribOverflowSplit([200, 200, 200, 200], 500)")
        self.assertEqual(out["overflow"], [2, 3])
        self.assertEqual(out["visible"], [0, 1])

    def test_moves_more_than_one_group_when_needed(self):
        out = self._run("ribOverflowSplit([300, 300, 300], 400)")
        self.assertEqual(out["overflow"], [1, 2])
        self.assertEqual(out["visible"], [0])

    def test_always_keeps_at_least_one_group_visible(self):
        out = self._run("ribOverflowSplit([500, 500], 100)")
        self.assertEqual(out["visible"], [0])
        self.assertEqual(out["overflow"], [1])

    def test_empty_is_safe(self):
        self.assertEqual(self._run("ribOverflowSplit([], 500)"),
                         {"visible": [], "overflow": []})


class TestCheckboxNeverLosesText(unittest.TestCase):
    def test_icon_only_keeps_checkbox_label_whole(self):
        fn = _extract_fn(_load("ui/studio.js"), "function ribIconOnlyHtml(")
        html = '<input type="checkbox" id="ed-marks"> Marcações'
        self.assertEqual(_run_node(fn, f"ribIconOnlyHtml({json.dumps(html)})"), html)
        html2 = '<input type="checkbox" id="ed-bleed"> Sangria'
        self.assertEqual(_run_node(fn, f"ribIconOnlyHtml({json.dumps(html2)})"), html2)

    def test_split_keeps_checkbox_text(self):
        fn = _extract_fn(_load("ui/studio.js"), "function ribSplitIconText(")
        out = _run_node(fn, "ribSplitIconText('<input type=\"checkbox\" id=\"ed-marks\"> Marcações')")
        self.assertEqual(out["text"], "Marcações")
        self.assertIn("<input", out["inputs"])

    def test_compact_skips_every_checkbox_label(self):
        js = _load("ui/studio.js")
        # Skip universal: qualquer rótulo com checkbox fica fora da
        # transformação, em todas as ribbons.
        self.assertIn("el.querySelector('input[type=\"checkbox\"]')", js)
        # O skip antigo, só #doc-rib-view, não pode mais existir.
        self.assertNotIn("el.closest('#doc-rib-view') && el.classList.contains('ed-chk')", js)
        # O botão do hambúrguer também fica fora da transformação.
        self.assertIn("rib-overflow-btn", js)

    def test_compact_css_keeps_checkbox_text(self):
        css = _load("ui/studio.css")
        self.assertIn("body.rib-compact .doc-ribbon-pane label.ed-chk", css)
        self.assertIn("label:has(> input[type=\"checkbox\"])", css)


class TestOverflowWiring(unittest.TestCase):
    def test_overflow_functions_exist_and_are_called(self):
        js = _load("ui/studio.js")
        for name in ("function ribOverflowSplit(", "function ribInitOverflow(",
                     "function ribApplyOverflow(", "function ribApplyOverflowAll("):
            self.assertIn(name, js, f"falta {name}")
        self.assertIn("ribApplyOverflowAll()", js)
        # Na carga (init), na troca de aba e no auto-ocultar.
        self.assertIn("setTimeout(ribApplyOverflowAll, 50)", js)
        self.assertIn("setTimeout(ribApplyOverflowAll, 30)", js)
        self.assertIn("ribApplyOverflowAll(); window.dispatchEvent", js)
        # Reage ao redimensionar (debounce).
        self.assertIn("addEventListener('resize'", js)
        self.assertIn("_ribOverflowResizeT", js)

    def test_overflow_css(self):
        css = _load("ui/studio.css")
        self.assertIn(".rib-overflow-btn", css)
        self.assertIn(".rib-overflow-menu", css)
        self.assertIn("position: absolute", css)
        # A aba é o referencial do menu e pode quebrar de linha.
        self.assertIn(".doc-ribbon-pane { border-bottom: none !important; padding: 6px 10px !important; position: relative; flex-wrap: wrap;", css)


class TestCanvasLayoutCompactOnly(unittest.TestCase):
    def test_bleed_rows_one_line(self):
        # v1.10.20, refinamento do Fausto: a Sangria empilhava em 2 linhas
        # no v1.10.19 (Sangria em cima, Marcações embaixo) e o print dele
        # mostrava 4 linhas sem sentido — agora os três itens vão numa
        # linha só, Sangria [3] mm Marcações, também no mobile.
        html = _load("studio_ui.html")
        self.assertIn('class="ed-bleed-rows"', html)
        css = _load("ui/studio.css")
        self.assertIn("#ed-sec-bleed .ed-bleed-rows { display: flex; flex-direction: row; align-items: center; gap: 6px; padding: 4px 0; flex-wrap: nowrap; white-space: nowrap; }", css)

    def test_no_expanded_paper_tela_stacking(self):
        js = _load("ui/studio.js")
        self.assertNotIn("rib-group-paper-tela", js)
        css = _load("ui/studio.css")
        self.assertNotIn("body:not(.rib-compact)", css)
        self.assertIn(".rib-group { display: flex; flex-direction: column; justify-content: flex-start;", css)


class _PaneParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.panes = {}

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        cls = d.get("class", "")
        if tag == "div" and "doc-ribbon-pane" in cls.split():
            self.panes[d.get("id")] = {"children": [], "text": ""}
            self.stack.append(("pane", d.get("id")))
            return
        if self.stack and self.stack[-1][0] == "pane":
            self.panes[self.stack[-1][1]]["children"].append((tag, cls))
        if tag not in VOID_TAGS:
            self.stack.append((tag, d.get("id")))

    def handle_endtag(self, tag):
        if self.stack:
            self.stack.pop()

    def handle_data(self, data):
        if self.stack and self.stack[-1][0] == "pane":
            self.panes[self.stack[-1][1]]["text"] += data

    def group_counts(self):
        out = {}
        for pid, pane in self.panes.items():
            n = 1
            for tag, cls in pane["children"]:
                if "ed-sep" in cls.split():
                    n += 1
            out[pid] = n
        return out


class TestEditColorsSplit(unittest.TestCase):
    def test_old_tab_and_pane_are_gone(self):
        html = _load("studio_ui.html")
        self.assertNotIn("edSwitchRibbon('edit'", html)
        self.assertNotIn('id="ed-rib-edit"', html)
        # (O Datalog histórico da v1.7.0 ainda cita "Edição & Cores" como
        # era na época — isso é história, não a aba atual.)

    def test_two_new_tabs_and_panes(self):
        html = _load("studio_ui.html")
        self.assertIn("edSwitchRibbon('colors'", html)
        self.assertIn("edSwitchRibbon('transform'", html)
        self.assertIn('id="ed-rib-colors"', html)
        self.assertIn('id="ed-rib-transform"', html)
        # Cores: Fundo (Remover fundo, Limpar Fundo, Limpar Trecho IA) +
        # Cores (Inverter Cores, Inverter Seleção, Filtros & Cores).
        colors = html[html.index('id="ed-rib-colors"'):html.index('id="ed-rib-transform"')]
        for label in ("Remover fundo", "Limpar Fundo (Seleção)", "Limpar Trecho (IA)",
                      "Inverter Cores (Ctrl+I)", "Inverter Seleção", "Filtros &amp; Cores"):
            self.assertIn(label, colors, f"falta {label!r} na aba Cores")
        # Transformar: Espelhar H/V, Girar, Recortar, Copiar, Cortar,
        # Colar, Transformar (Ctrl+T) + Vetor (Vetorizar .SVG).
        transform = html[html.index('id="ed-rib-transform"'):html.index('id="ed-rib-comics"')]
        for label in ("Espelhar Horizontal", "Espelhar Vertical", "Girar 90°",
                      "Recortar Tela", "Copiar (Ctrl+C)", "Cortar (Ctrl+X)",
                      "Colar (Ctrl+V)", "Transformar (Ctrl+T)", "Vetorizar (.SVG)"):
            self.assertIn(label, transform, f"falta {label!r} na aba Transformar")

    def test_no_group_caps_new_panes_still_grouped(self):
        js = _load("ui/studio.js")
        self.assertNotIn("RIB_GROUP_CAPS", js)
        parser = _PaneParser()
        parser.feed(_load("studio_ui.html"))
        counts = parser.group_counts()
        self.assertGreaterEqual(counts["ed-rib-colors"], 1)
        self.assertGreaterEqual(counts["ed-rib-transform"], 1)
        self.assertNotIn("ed-rib-edit", counts)


class TestNoFormatStackingExpanded(unittest.TestCase):
    def test_style_and_align_groups_not_marked_anymore(self):
        js = _load("ui/studio.js")
        self.assertNotIn("rib-group-estilo", js)
        self.assertNotIn("rib-group-alinhamento", js)
        # Os comandos continuam no HTML (inventário).
        html = _load("studio_ui.html")
        self.assertIn("docToggleFormat('bold')", html)
        self.assertIn("docSetAlign", html)

    def test_no_stacked_css(self):
        css = _load("ui/studio.css")
        self.assertNotIn("rib-group-estilo", css)
        self.assertNotIn("rib-group-alinhamento", css)


class TestManualDocumentsLot(unittest.TestCase):
    def test_manual_documents_checkbox_overflow_split_and_stack(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        for needle in ("checkbox nunca perde o texto", "hambúrguer",
                       "50-ribbon-checkbox-hamburger.png",
                       "51-edicao-cores-dividida.png",
                       "Cores", "Transformar", "N, I, S"):
            self.assertIn(needle, manual, f"manual sem {needle!r}")


if __name__ == "__main__":
    unittest.main()

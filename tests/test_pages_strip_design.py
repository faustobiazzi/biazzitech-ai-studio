"""Testes do design da faixa de Páginas e do rótulo da página no palco.

1. Faixa de Páginas em duas linhas: os botões de ação (▾ Páginas, ⧉ Dupla,
   ⧉ Marcar como página dupla, 🖨 Visualizar impressão) ficam centralizados
   ACIMA das miniaturas, numa linha própria (#ed-pages-strip-tools); embaixo,
   a linha das miniaturas com + Página / ⧉ Duplicar / 🗑 Apagar e o contador.
   Antes, os botões ficavam na mesma linha das miniaturas, ocupando espaço
   desnecessário ao lado.
   (v1.10.16: páginas e ferramentas passaram a ser divs SEPARADAS —
   #ed-pages-strip-tools com TODAS as ferramentas, #ed-pages-strip-pages
   só com as miniaturas e rolando sozinha; ver test_pages_strip_split.py.)
2. Rótulo da página exibida (#ed-current-page-label), no cabeçalho da área de
   visualização (linha 1 da grade do palco, acima das réguas, sem cobrir o
   palco): "Página 2" na página única, "Páginas 2 e 3" no modo Dupla ou com
   par marcado, "Capa" / "Contracapa" quando for o caso. Atualiza a cada
   troca de página, Dupla liga/desliga, marcar/desmarcar dupla fixa,
   reordenar, duplicar e apagar — tudo passa por renderPagesStrip().

Cobertura:
- Puro (node): currentPageLabel com página única, dupla, última ímpar
  sozinha, par marcado com a ativa sendo a da direita, dupla desligada com
  par marcado, capa e contracapa, lista vazia.
- Estático: rótulo no HTML antes do viewport e dentro do palco, faixa com
  linha de ações contendo os 4 botões, grade do palco com a linha do rótulo
  (26 px) e réguas/viewport/faixa deslocados, updateCurrentPageLabel chamado
  no fim de renderPagesStrip, manual documentando.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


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


def _load_js():
    with open(os.path.join(ROOT, "ui", "pixel_editor.js"), encoding="utf-8") as f:
        return f.read()


def _load_html():
    with open(os.path.join(ROOT, "studio_ui.html"), encoding="utf-8") as f:
        return f.read()


def _load_css():
    with open(os.path.join(ROOT, "ui", "studio.css"), encoding="utf-8") as f:
        return f.read()


def _load_manual():
    with open(os.path.join(ROOT, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"), encoding="utf-8") as f:
        return f.read()


def _metas_expr(n=4, overrides=None):
    """Metas em JS, com overrides {idx: {...}} (só is_cover importa aqui)."""
    overrides = overrides or {}
    metas = []
    for i in range(n):
        m = {"paper": "A4", "orientation": "portrait", "dpi": 150}
        m.update(overrides.get(i, {}))
        metas.append(m)
    return json.dumps(metas)


class TestCurrentPageLabelPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test do rótulo")
        js = _load_js()
        fns = "\n".join((
            _extract_fn(js, "function pageDisplayName("),
            _extract_fn(js, "function currentPageLabel("),
        ))
        harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fns, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_single_page_shows_page_number(self):
        out = self._run(f"currentPageLabel({_metas_expr(4)}, 1, false, null)")
        self.assertEqual(out, "Página 2")

    def test_spread_shows_both_pages(self):
        out = self._run(f"currentPageLabel({_metas_expr(4)}, 1, true, null)")
        self.assertEqual(out, "Páginas 2 e 3")

    def test_last_odd_page_alone_in_spread(self):
        # Última ímpar com a dupla ligada fica sozinha, sem inventar página.
        out = self._run(f"currentPageLabel({_metas_expr(4)}, 3, true, null)")
        self.assertEqual(out, "Página 4")

    def test_marked_pair_with_active_on_the_right(self):
        # Par marcado (1,2), ativa sendo a da direita: mostra as duas.
        out = self._run(
            f"currentPageLabel({_metas_expr(4)}, 2, true, {{left: 1, right: 2}})")
        self.assertEqual(out, "Páginas 2 e 3")

    def test_marked_pair_ignored_when_spread_off(self):
        # Dupla desligada: par marcado não vale, mostra só a ativa.
        out = self._run(
            f"currentPageLabel({_metas_expr(4)}, 2, false, {{left: 1, right: 2}})")
        self.assertEqual(out, "Página 3")

    def test_spread_with_active_outside_marked_pair(self):
        # Ativa 0, par marcado (2,3): a dupla mostra a ativa e a seguinte.
        out = self._run(
            f"currentPageLabel({_metas_expr(4)}, 0, true, {{left: 2, right: 3}})")
        self.assertEqual(out, "Páginas 1 e 2")

    def test_cover_and_back_cover(self):
        metas = json.loads(_metas_expr(5))
        metas[0]["is_cover_front"] = True
        metas[4]["is_cover_back"] = True
        out = self._run(f"currentPageLabel({json.dumps(metas)}, 0, false, null)")
        self.assertEqual(out, "Capa")
        out = self._run(f"currentPageLabel({json.dumps(metas)}, 4, false, null)")
        self.assertEqual(out, "Contracapa")

    def test_empty_document(self):
        out = self._run("currentPageLabel([], 0, false, null)")
        self.assertEqual(out, "")


class TestPagesStripDesignStatic(unittest.TestCase):
    def test_label_element_above_viewport_inside_stage(self):
        html = _load_html()
        stage = html.index('id="ed-stage-wrap"')
        label = html.index('id="ed-current-page-label"')
        viewport = html.index('id="ed-viewport"')
        self.assertGreater(label, stage, "rótulo fora do palco")
        self.assertLess(label, viewport, "rótulo tem que ficar acima do viewport")
        self.assertIn('aria-live="polite"', html[label:label + 200])

    def test_strip_actions_row_has_all_four_buttons(self):
        html = _load_html()
        start = html.index('id="ed-pages-strip-tools"')
        end = html.index('id="ed-pages-strip-pages"', start)
        actions = html[start:end]
        for btn in ("ed-pages-strip-toggle", "ed-spread-toggle",
                    "ed-mark-spread-btn", "ed-print-preview-btn"):
            self.assertIn(f'id="{btn}"', actions, f"botão {btn} fora da linha de ações")
        # A faixa é coluna: ferramentas em cima, miniaturas embaixo.
        strip = html[html.index('id="ed-pages-strip"'):html.index('id="ed-pages-strip"') + 300]
        self.assertIn("flex-direction:column", strip)
        self.assertIn("grid-row:5", strip)

    def test_strip_tools_have_page_buttons_and_pages_div_only_tabs(self):
        html = _load_html()
        tools = html[html.index('id="ed-pages-strip-tools"'):html.index('id="ed-pages-strip-pages"')]
        self.assertIn("edAddPage()", tools)
        self.assertIn("edDuplicatePage()", tools)
        self.assertIn("edDeletePage()", tools)
        self.assertIn('id="ed-pages-count"', tools)
        pages = html[html.index('id="ed-pages-strip-pages"'):html.index('id="ed-pages-strip-pages"') + 400]
        self.assertIn('id="ed-pages-tabs"', pages)
        self.assertNotIn("<button", pages, "botão dentro da div de páginas")

    def test_stage_grid_has_label_row_and_shifted_children(self):
        css = _load_css()
        self.assertIn("grid-template-rows: 26px 22px 1fr 22px auto", css)
        self.assertIn("grid-template-rows: 26px 0 1fr 0 auto", css)
        for rule, row in (
            (".ed-ruler-corner", 2), (".ed-ruler-top", 2),
            (".ed-ruler-left", 3), (".ed-ruler-bottom", 4),
            (".ed-ruler-right", 3), (".ed-canvas-viewport", 3),
            ("#ed-pages-strip", 5),
        ):
            m = re.search(re.escape(rule) + r"\s*\{[^}]*grid-row:\s*(\d+)", css)
            self.assertIsNotNone(m, f"regra {rule} sem grid-row")
            self.assertEqual(int(m.group(1)), row, f"{rule} na linha errada")
        self.assertIn("#ed-current-page-label", css)
        self.assertIn("#ed-pages-strip-tools", css)
        # Barras absolutas dentro do palco descem 26 px (a linha do rótulo).
        m = re.search(r"\.ed-anchor-bar\s*\{[^}]*top:\s*(\d+)px", css)
        self.assertIsNotNone(m)
        self.assertEqual(int(m.group(1)), 54)

    def test_hud_moved_below_label_and_ruler(self):
        html = _load_html()
        m = re.search(r'id="ed-hud"[^>]*style="top:(\d+)px', html)
        self.assertIsNotNone(m)
        self.assertEqual(int(m.group(1)), 56)
        # Réguas com posição inline também deslocadas (régua 26 px abaixo).
        self.assertIn('id="ed-ruler-bottom" style="grid-column:2;grid-row:4;', html)
        self.assertIn('id="ed-ruler-right" style="grid-column:3;grid-row:3;', html)

    def test_label_updated_on_every_strip_render(self):
        js = _load_js()
        fn = _extract_fn(js, "function renderPagesStrip()")
        self.assertIn("updateCurrentPageLabel()", fn)
        upd = _extract_fn(js, "function updateCurrentPageLabel()")
        self.assertIn("currentPageLabel(", upd)
        self.assertIn("markedPairOfActive()", upd)
        # Os gatilhos passam por renderPagesStrip: trocar de página, Dupla,
        # marcar/desmarcar, reordenar, adicionar, duplicar, apagar.
        for caller in ("edToggleSpread", "edSelectPageTab", "edMovePage",
                       "edToggleMarkedSpread"):
            body = _extract_fn(js, "window." + caller + " = function")
            self.assertIn("renderPagesStrip()", body, caller)
        body = _extract_fn(js, "async function loadPageEntry(")
        self.assertIn("renderPagesStrip()", body, "loadPageEntry")

    def test_manual_documents_label_and_strip_layout(self):
        manual = _load_manual()
        self.assertIn("Páginas 2 e 3", manual)
        self.assertIn("ed-current-page-label", manual)
        self.assertIn("33-faixa-paginas-rotulo.png", manual)


class TestJsSyntax(unittest.TestCase):
    def test_node_check(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        res = subprocess.run([node, "--check", os.path.join(ROOT, "ui", "pixel_editor.js")],
                             capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        self.assertEqual(res.returncode, 0, res.stderr)


if __name__ == "__main__":
    unittest.main()

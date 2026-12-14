"""Testes da separação páginas / ferramentas na faixa de Páginas (v1.10.16).

Antes, as miniaturas e as ferramentas (+ Página / Duplicar / Apagar)
ficavam na MESMA div (#ed-pages-strip-body): com muitas páginas, as
ferramentas eram empurradas para o fim da linha e cortadas — era preciso
rolar a faixa até o fim para achar o + Página. Agora são divs SEPARADAS:

- #ed-pages-strip-tools: TODAS as ferramentas (▾ Páginas, ⧉ Dupla,
  ⧉ Marcar como página dupla, 🖨 Visualizar impressão, ⧉ Unir pela
  sangria central, Direção, ⚠ Página de alerta, + Página, ⧉ Duplicar,
  🗑 Apagar e o contador) — não rola, fica sempre visível e acessível.
- #ed-pages-strip-pages: SÓ as miniaturas (#ed-pages-tabs) — é a única
  parte que rola (overflow-x: auto).

Colapsada (▸ Páginas), as ferramentas E as miniaturas somem; só o botão
▾/▸ Páginas fica visível (classe `collapsed` na faixa, não mais
`style.display` no corpo — o comportamento antigo escondia só o corpo e
deixava a linha de botões visível).

Cobertura:
- Estático: divs irmãs na ordem certa (ferramentas antes das páginas),
  ferramentas completas na div de ferramentas e NENHUM botão na div de
  páginas, CSS com a rolagem só nas páginas e as regras de colapsado.
- Smoke (node): edTogglePagesStrip alterna a classe `collapsed`, o texto
  ▾/▸ e o aria-expanded.
- Manual documentando a separação e o print novo.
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


def _load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


class TestStripSplitStatic(unittest.TestCase):
    def test_tools_and_pages_are_separate_sibling_divs(self):
        html = _load("studio_ui.html")
        strip = html.index('id="ed-pages-strip"')
        tools = html.index('id="ed-pages-strip-tools"', strip)
        pages = html.index('id="ed-pages-strip-pages"', strip)
        self.assertLess(tools, pages, "ferramentas têm que vir antes das páginas")
        # As duas são filhas diretas da faixa: a div de ferramentas fecha
        # antes da div de páginas abrir (nada de páginas dentro de ferramentas).
        tools_close = html.index("</div>", tools)
        self.assertLess(tools_close, pages, "páginas dentro da div de ferramentas")
        # A faixa em si não rola mais: a rolagem é só da div de páginas.
        outer = html[strip:strip + 300]
        self.assertNotIn("overflow-x:auto", outer,
                         "a faixa inteira não pode rolar — só a div de páginas")

    def test_tools_div_has_every_page_tool(self):
        html = _load("studio_ui.html")
        start = html.index('id="ed-pages-strip-tools"')
        end = html.index('id="ed-pages-strip-pages"', start)
        tools = html[start:end]
        for btn in ("ed-pages-strip-toggle", "ed-spread-toggle",
                    "ed-mark-spread-btn", "ed-print-preview-btn",
                    "ed-join-spread-btn", "ed-reading-direction",
                    "ed-alert-page-btn", "ed-pages-count"):
            self.assertIn(f'id="{btn}"', tools, f"ferramenta {btn} fora da div de ferramentas")
        for call in ("edAddPage()", "edDuplicatePage()", "edDeletePage()"):
            self.assertIn(call, tools, f"{call} fora da div de ferramentas")
        self.assertIn('id="ed-pages-page-tools"', tools)

    def test_pages_div_has_only_the_tabs(self):
        html = _load("studio_ui.html")
        start = html.index('id="ed-pages-strip-pages"')
        # A div de páginas vai até o fechamento da faixa (duas </div> seguidas).
        pages = html[start:start + 400]
        self.assertIn('id="ed-pages-tabs"', pages)
        self.assertNotIn("<button", pages, "botão dentro da div de páginas")
        self.assertNotIn("edAddPage()", pages)
        self.assertNotIn("ed-pages-count", pages)

    def test_css_scroll_only_on_pages_and_collapsed_hides_both(self):
        css = _load("ui/studio.css")
        m = re.search(r"#ed-pages-strip-pages\s*\{[^}]*\}", css)
        self.assertIsNotNone(m, "sem regra #ed-pages-strip-pages")
        self.assertIn("overflow-x: auto", m.group(0))
        self.assertIn("#ed-pages-strip-tools", css)
        # Colapsada: miniaturas somem e ferramentas somem, menos o toggle.
        self.assertIn("#ed-pages-strip.collapsed #ed-pages-strip-pages", css)
        self.assertIn(
            "#ed-pages-strip.collapsed #ed-pages-strip-tools > :not(#ed-pages-strip-toggle)",
            css)
        # A rolagem automática do arrastar usa a div de páginas, não a faixa.
        js = _load("ui/pixel_editor.js")
        self.assertIn("$('ed-pages-strip-pages')", js)
        self.assertNotIn("ed-pages-strip-body", js)
        self.assertNotIn("ed-pages-strip-actions", js)

    def test_manual_documents_split_and_print(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("ed-pages-strip-tools", manual)
        self.assertIn("ed-pages-strip-pages", manual)
        self.assertIn("46-faixa-paginas-divs-separadas.png", manual)


class TestStripToggleSmoke(unittest.TestCase):
    def test_toggle_collapses_both_divs_and_expands_back(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test do toggle")
        js = _load("ui/pixel_editor.js")
        dollar = _extract_fn(js, "function $(id)")
        toggle = _extract_fn(js, "window.edTogglePagesStrip = function ()")
        harness = """
const window = {};
function makeClassList() {
  const s = new Set();
  return { toggle(c) { if (s.has(c)) { s.delete(c); return false; } s.add(c); return true; },
           contains(c) { return s.has(c); }, add(c) { s.add(c); }, remove(c) { s.delete(c); } };
}
const elements = {
  'ed-pages-strip': { classList: makeClassList() },
  'ed-pages-strip-toggle': { textContent: '\\u25be P\\u00e1ginas',
    setAttribute(k, v) { this[k] = v; } },
};
const document = { getElementById: (id) => elements[id] || null };
%s
%s
const out = [];
window.edTogglePagesStrip();
out.push([elements['ed-pages-strip'].classList.contains('collapsed'),
          elements['ed-pages-strip-toggle'].textContent,
          elements['ed-pages-strip-toggle']['aria-expanded']]);
window.edTogglePagesStrip();
out.push([elements['ed-pages-strip'].classList.contains('collapsed'),
          elements['ed-pages-strip-toggle'].textContent,
          elements['ed-pages-strip-toggle']['aria-expanded']]);
console.log(JSON.stringify(out));
""" % (dollar, toggle)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        states = json.loads(res.stdout.strip())
        # 1º clique: recolhe (classe collapsed, botão vira ▸, aria-expanded=false)
        self.assertEqual(states[0], [True, "▸ Páginas", "false"])
        # 2º clique: expande de volta
        self.assertEqual(states[1], [False, "▾ Páginas", "true"])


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

"""Testes da ribbon só compacta (Fase 0, v1.13.3).

A expandida e o toggle de densidade saíram: todas as ribbons (texto,
imagens, vídeo e 3D) ficam só com os ícones, nome no tooltip/aria-label,
rótulo no foco por teclado e busca Ctrl+K (test_ribbon_fase0.py).
Checkbox nunca perde o texto (v1.10.19) e botão só de texto mantém o
rótulo inteiro.

Cobertura:
- Puro (node): ribIconOnlyHtml — emoji, <span>/<svg>/<strong>, input de
  arquivo/cor preservado, checkbox inteiro, só texto, vazio/nulo.
- Estático: sem toggle/densidade (bt_rib_density só na limpeza da
  migração), btApplyRibbonCompact idempotente, title/aria-label/
  data-rib-label preenchidos, CSS compacto, manual documentando.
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
    with open(os.path.join(ROOT, "ui", "studio.js"), encoding="utf-8") as f:
        return f.read()


def _load_css():
    with open(os.path.join(ROOT, "ui", "studio.css"), encoding="utf-8") as f:
        return f.read()


def _load_html():
    with open(os.path.join(ROOT, "studio_ui.html"), encoding="utf-8") as f:
        return f.read()


def _load_manual():
    with open(os.path.join(ROOT, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"), encoding="utf-8") as f:
        return f.read()


class TestRibIconOnlyHtmlPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da ribbon")
        js = _load_js()
        fn = _extract_fn(js, "function ribIconOnlyHtml(")
        harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fn, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_emoji_plus_label_keeps_emoji_only(self):
        self.assertEqual(self._run("ribIconOnlyHtml('📄 Novo')"), "📄")
        self.assertEqual(self._run("ribIconOnlyHtml('💾 Salvar (.DOCX + .JSON)')"), "💾")
        self.assertEqual(self._run("ribIconOnlyHtml('— Travessão')"), "—")
        self.assertEqual(self._run("ribIconOnlyHtml('• Lista')"), "•")

    def test_icon_only_button_is_unchanged(self):
        self.assertEqual(self._run("ribIconOnlyHtml('↩')"), "↩")
        self.assertEqual(self._run("ribIconOnlyHtml('▯▯')"), "▯")

    def test_span_icon_button_keeps_span(self):
        out = self._run("ribIconOnlyHtml('<span>📖</span>Modo de<br>Leitura')")
        self.assertEqual(out, "<span>📖</span>")

    def test_svg_button_keeps_svg(self):
        svg = '<svg viewBox="0 0 16 14"><path d="M1 2h14"/></svg>'
        self.assertEqual(self._run(f"ribIconOnlyHtml({json.dumps(svg)})"), svg)

    def test_bold_italic_buttons_keep_markup(self):
        self.assertEqual(self._run("ribIconOnlyHtml('<strong>N</strong>')"), "<strong>N</strong>")
        self.assertEqual(self._run("ribIconOnlyHtml('<em>I</em>')"), "<em>I</em>")

    def test_file_label_keeps_hidden_input(self):
        # O <input type=file> é a ação do rótulo: não pode sumir na compacta.
        html = '📂 Abrir<input type="file" accept="image/*" style="display:none">'
        out = self._run(f"ribIconOnlyHtml({json.dumps(html)})")
        self.assertEqual(out, '📂<input type="file" accept="image/*" style="display:none">')

    def test_color_label_keeps_input(self):
        html = 'A <input type="color" value="#1a1d24">'
        out = self._run(f"ribIconOnlyHtml({json.dumps(html)})")
        self.assertIn("<input", out)
        self.assertTrue(out.startswith("A"))

    def test_checkbox_label_keeps_full_text(self):
        # REGRA v1.10.19 (Fausto): checkbox nunca perde o texto, em nenhuma
        # ribbon e em nenhum modo — antes voltava só o input e o rótulo
        # ("Painel lateral", "Marcações") sumia na compacta.
        html = '<input type="checkbox" id="doc-view-side" checked> Painel lateral'
        out = self._run(f"ribIconOnlyHtml({json.dumps(html)})")
        self.assertEqual(out, html)
        html2 = '<input type="checkbox" id="ed-marks"> Marcações'
        self.assertEqual(self._run(f"ribIconOnlyHtml({json.dumps(html2)})"), html2)

    def test_plain_text_button_keeps_first_letter(self):
        # Função pura isolada: 1ª letra. No uso real, btApplyRibbonCompact
        # NÃO aplica isso a botão só de texto — o rótulo inteiro fica.
        self.assertEqual(self._run("ribIconOnlyHtml('Novo')"), "N")
        self.assertEqual(self._run("ribIconOnlyHtml('Ajustar')"), "A")

    def test_empty_and_none_are_safe(self):
        self.assertEqual(self._run("ribIconOnlyHtml('')"), "")
        self.assertEqual(self._run("ribIconOnlyHtml(null)"), None)


class TestRibbonCompactOnlyStatic(unittest.TestCase):
    def test_no_density_toggle_or_preference(self):
        js = _load_js()
        self.assertNotIn("rib-density-btn", js)
        self.assertNotIn("btToggleRibbonDensity", js)
        self.assertNotIn("btSetRibbonDensity", js)
        self.assertNotIn("RIB_DENSITY_KEY", js)
        self.assertNotIn("▤ Compacta", js)
        self.assertNotIn("▤ Expandida", js)
        # A chave antiga só aparece na limpeza da migração.
        self.assertIn("localStorage.removeItem('bt_rib_density')", js)
        self.assertNotIn("localStorage.setItem(RIB_DENSITY_KEY", js)
        self.assertNotIn("localStorage.getItem(RIB_DENSITY_KEY)", js)

    def test_compact_applied_once_in_init(self):
        js = _load_js()
        self.assertIn("function btApplyRibbonCompact(", js)
        self.assertIn("document.body.classList.add('rib-compact')", js)
        init = js[js.index("function btInitCollapsibles("):]
        self.assertLess(init.index("ribGroupRibbonPanes()"),
                        init.index("btApplyRibbonCompact();"))
        # Recolher ▴ continua (não é o toggle de densidade).
        self.assertIn("rib-collapse-btn", js)

    def test_tooltip_aria_and_focus_label_filled(self):
        js = _load_js()
        self.assertIn("el.dataset.ribLabel = name", js)
        self.assertIn("el.setAttribute('aria-label'", js)
        self.assertIn("el.setAttribute('title'", js)
        self.assertIn("ribShortcutFromTitle(title)", js)
        # Botão só de texto mantém o rótulo inteiro.
        self.assertIn("if (!split.icon && split.text) return;", js)
        # Checkbox fora da transformação, texto visível.
        self.assertIn("el.querySelector('input[type=\"checkbox\"]')", js)

    def test_compact_css_hides_labels_and_shrinks_view_buttons(self):
        css = _load_css()
        self.assertIn("body.rib-compact .doc-view-cap", css)
        self.assertIn("body.rib-compact .doc-ribbon-quick span.ref-name", css)
        self.assertIn("body.rib-compact .doc-view-big", css)
        self.assertIn("body.rib-compact .doc-ribbon-pane", css)
        self.assertNotIn(".rib-density-btn", css)
        self.assertNotIn("body:not(.rib-compact)", css)

    def test_all_ribbons_share_compact(self):
        html = _load_html()
        self.assertGreaterEqual(html.count('class="doc-ribbon"'), 4,
                               "esperava ao menos as ribbons de texto, imagens, vídeo e 3D")

    def test_manual_documents_compact_only(self):
        manual = _load_manual()
        self.assertIn("Ribbon só compacta", manual)
        self.assertIn("Ctrl+K", manual)
        self.assertIn("38-ribbon-compacta.png", manual)


if __name__ == "__main__":
    unittest.main()

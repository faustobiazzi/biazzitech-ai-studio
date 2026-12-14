"""Testes do modo compacto / expandido da toolbar/ribbon.

Dois padrões (Fausto, 1.11.0, patch v1.10.10), com os prints que ele mandou:
- Expandida (padrão, print 1): ícones + rótulos — "📄 Novo", "Modo de
  Leitura", "Layout de Impressão", "Lado a Lado", "Livreto (brochura)".
- Compacta (print 2): só os ícones, sem rótulo visível — "📄", "💾", "↩" —
  e o nome de cada botão no mouseover (title) e no aria-label.

Cobertura:
- Puro (node): ribIconOnlyHtml — botão texto+emoji, botão com <span> de
  ícone, botão com <svg>, botão com <strong>/<em>, rótulo com <input> de
  arquivo/cor (o input não pode sumir), rótulo de checkbox (nunca perde
  o texto, v1.10.19 — antes voltava só o input),
  botão só de texto, botão só de ícone.
- Estático: toggle ▤ Compacta/Expandida criado em btInitCollapsibles para
  cada .doc-ribbon (sem duplicar), persistência em localStorage
  'bt_rib_density' (padrão expandida), classe body.rib-compact, restauração
  do HTML original (data-rib-full), title/aria-label preenchidos quando
  faltam, CSS compacto (legendas e status escondidos, botões de Exibição
  encolhidos), manual documentando.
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
        # Botão sem ícone ("Novo", "Ajustar"): fica a 1ª letra, com o nome
        # completo no title/aria-label que o btApplyRibbonDensity preenche.
        self.assertEqual(self._run("ribIconOnlyHtml('Novo')"), "N")
        self.assertEqual(self._run("ribIconOnlyHtml('Ajustar')"), "A")

    def test_empty_and_none_are_safe(self):
        self.assertEqual(self._run("ribIconOnlyHtml('')"), "")
        self.assertEqual(self._run("ribIconOnlyHtml(null)"), None)


class TestRibbonDensityStatic(unittest.TestCase):
    def test_density_toggle_created_once_per_ribbon(self):
        js = _load_js()
        # Um toggle por ribbon, criado junto com o botão de recolher — o
        # guard (rib-collapse-btn já existe) impede duplicar os dois.
        self.assertIn("rib-density-btn", js)
        self.assertIn("▤ Compacta", js)
        self.assertIn("▤ Expandida", js)
        self.assertIn("btToggleRibbonDensity", js)
        self.assertIn("tabs.querySelector('.rib-collapse-btn')", js)
        init = js[js.index("function btInitCollapsibles("):]
        self.assertLess(init.index("rib-density-btn"), init.index("bt_tools_col_"),
                        "toggle tem que ser criado dentro de btInitCollapsibles")

    def test_persistence_key_and_default_expanded(self):
        js = _load_js()
        self.assertIn("bt_rib_density", js)
        self.assertIn("window.btSetRibbonDensity", js)
        self.assertIn("localStorage.setItem(RIB_DENSITY_KEY", js)
        self.assertIn("localStorage.getItem(RIB_DENSITY_KEY)", js)
        # Padrão: expandida, o visual atual (print 1) — fora do release.
        # (v1.10.21: a densidade inicial passa por ribDensityForRelease,
        # que força 'compact' no release; em dev continua 'expanded'.)
        self.assertIn("let dens = 'expanded'", js)
        self.assertIn("window.btSetRibbonDensity(ribDensityForRelease(dens, window.btIsReleaseBuild()), false)", js)

    def test_body_class_and_restore_of_original_html(self):
        js = _load_js()
        self.assertIn("body.classList.toggle('rib-compact'", js)
        self.assertIn("document.body.classList.contains('rib-compact')", js)
        # Compacta guarda o HTML original e a expandida restaura — nenhum
        # botão é duplicado nem perdido ao alternar.
        self.assertIn("el.dataset.ribFull = el.innerHTML", js)
        self.assertIn("el.innerHTML = ribIconOnlyHtml(el.dataset.ribFull)", js)
        self.assertIn("el.innerHTML = el.dataset.ribFull", js)
        self.assertIn("delete el.dataset.ribFull", js)
        # O toggle e o recolher ficam fora da transformação (mantêm texto).
        self.assertIn("rib-density-btn", js)
        self.assertIn("rib-collapse-btn", js)

    def test_tooltip_and_aria_label_filled_when_missing(self):
        js = _load_js()
        # Na compacta, só os ícones: o nome vai para title (mouseover) e
        # aria-label, preenchidos a partir do title ou do texto do botão.
        self.assertIn("el.setAttribute('aria-label', label)", js)
        self.assertIn("el.setAttribute('title', label)", js)
        self.assertIn("aria-pressed", js)

    def test_compact_css_hides_labels_and_shrinks_view_buttons(self):
        css = _load_css()
        self.assertIn("body.rib-compact .doc-view-cap", css)
        self.assertIn("body.rib-compact .doc-ribbon-quick span.ref-name", css)
        self.assertIn("body.rib-compact .doc-view-big", css)
        self.assertIn("body.rib-compact .doc-ribbon-pane", css)
        self.assertIn('.rib-density-btn[aria-pressed="true"]', css)

    def test_all_ribbons_share_the_same_density(self):
        # Uma escolha só, aplicada no body: texto, imagens, vídeo e 3D.
        html = _load_html()
        self.assertGreaterEqual(html.count('class="doc-ribbon"'), 4,
                               "esperava ao menos as ribbons de texto, imagens, vídeo e 3D")
        js = _load_js()
        self.assertIn("document.body.classList.toggle('rib-compact'", js)

    def test_manual_documents_both_modes(self):
        manual = _load_manual()
        self.assertIn("Ribbon compacta", manual)
        self.assertIn("Expandida", manual)
        self.assertIn("bt_rib_density", manual)
        self.assertIn("38-ribbon-compacta.png", manual)


if __name__ == "__main__":
    unittest.main()

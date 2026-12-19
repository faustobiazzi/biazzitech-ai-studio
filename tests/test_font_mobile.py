"""Testes do patch v1.10.20: fontes padronizadas e modo mobile.

Pedido do Fausto, com prints do Android (192.168.0.241:9090, Studio
aberto no celular, 360-430 px de largura):
- "Padroniza o tamanho das fontes." Antes havia 10,5 / 11,5 / 12,5 /
  13,5 px espalhados, com fonte gigante num lugar e minúscula noutro.
- "E modo mobile tá pavoroso." A ribbon Tela & Visão estourava a tela,
  a página ficava fora da tela e a faixa de Páginas ficava espremida.

Cobertura (estática, sem navegador):
- Escala tipográfica única em :root (--fs-xs..--fs-3xl, --fs-ico-sm,
  --fs-ico, --fs-display), em ordem crescente, e nenhum font-size
  literal em px na UI de ui/studio.css nem nos estilos inline de
  studio_ui.html — só o conteúdo do documento (folha, sumário,
  prévia, miniaturas de página) e os tamanhos relativos em em ficam
  literais, porque ali o tamanho é proporcional à folha.
- Toda variável --fs-* usada está definida em :root.
- Mobile (360-430 px, nos dois modos): gaveta da ribbon sem grupo
  passando da largura; menu ☰ como folha inferior fixa; faixa de
  Páginas com as ferramentas numa linha só que rola; palco sem
  réguas, com a página cabendo; editor de texto com uma folha por
  linha; barra de busca dentro da tela; botões tocáveis (dock 40 px).
- JS: ao abrir a gaveta da ribbon no celular, o overflow (☰) é
  recalculado com a gaveta visível — antes ele só era medido com a
  ribbon escondida (largura 0) e os grupos estouravam a gaveta.
- Sangria & Marcações numa linha só (refinamento do Fausto no mesmo
  lote): Sangria [3] mm Marcações, nos dois modos e no mobile — o
  teste antigo que afirmava o empilhamento em 2 linhas foi atualizado.
- Manual: seção 18 documenta a escala e o mobile, prints 52/53,
  total 35.
"""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Conteúdo de documento / miniatura de página: o tamanho é proporcional
# à folha, não é texto de UI — pode ficar literal em px (ou em em).
CSS_LITERAL_OK = (
    "doc-sheet-hdr", "doc-sheet-footnotes", "doc-sheet-ftr",
    "doc-toc-block", "doc-prop-paper", "doc-bk-blank", "doc-pdf-pg",
)

EXPECTED_SCALE = {
    "--fs-xs": "10px",
    "--fs-sm": "11px",
    "--fs-md": "12px",
    "--fs-lg": "13px",
    "--fs-xl": "14px",
    "--fs-2xl": "16px",
    "--fs-3xl": "18px",
    "--fs-ico-sm": "14px",
    "--fs-ico": "20px",
    "--fs-display": "30px",
}


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _media_block(css, marker):
    start = css.index(marker)
    brace = css.index("{", css.index("@media", start))
    depth = 0
    for i in range(brace, len(css)):
        if css[i] == "{":
            depth += 1
        elif css[i] == "}":
            depth -= 1
            if depth == 0:
                return css[start:i + 1]
    raise AssertionError(f"bloco @media depois de {marker!r} sem fechar")


class TestFontScale(unittest.TestCase):
    def test_root_defines_scale_in_order(self):
        css = _load("ui/studio.css")
        root = css[css.index(":root {"):css.index("}", css.index(":root {"))]
        values = {}
        for name, val in EXPECTED_SCALE.items():
            m = re.search(re.escape(name) + r":\s*([^;]+);", root)
            self.assertIsNotNone(m, f"{name} não definido em :root")
            self.assertEqual(m.group(1).strip(), val, name)
            values[name] = float(val.replace("px", ""))
        text_steps = ["--fs-xs", "--fs-sm", "--fs-md", "--fs-lg",
                      "--fs-xl", "--fs-2xl", "--fs-3xl"]
        ordered = [values[n] for n in text_steps]
        self.assertEqual(ordered, sorted(ordered),
                         "passos de texto têm que crescer: xs<sm<md<lg<xl<2xl<3xl")
        self.assertLess(values["--fs-ico-sm"], values["--fs-ico"])
        self.assertLess(values["--fs-ico"], values["--fs-display"])

    def test_no_literal_px_font_size_in_css_ui(self):
        css = _load("ui/studio.css")
        bad = []
        for line in css.splitlines():
            for m in re.finditer(r"font-size:\s*(\d+(?:\.\d+)?px)", line):
                if not any(ok in line for ok in CSS_LITERAL_OK):
                    bad.append(line.strip()[:120])
        self.assertEqual(bad, [],
                         "font-size literal em px na UI (fora do conteúdo "
                         "de documento): " + "; ".join(bad[:5]))

    def test_no_literal_px_font_size_in_html(self):
        html = _load("studio_ui.html")
        bad = [l.strip()[:120] for l in html.splitlines()
               if re.search(r"font-size:\s*\d", l)]
        self.assertEqual(bad, [],
                         "font-size literal em px no HTML: " + "; ".join(bad[:5]))
        uses = html.count("font-size:var(--fs-")
        self.assertGreaterEqual(uses, 100,
                                f"esperava 100+ usos da escala no HTML, achei {uses}")

    def test_every_fs_var_used_is_defined(self):
        css = _load("ui/studio.css")
        html = _load("studio_ui.html")
        defined = set(re.findall(r"(--fs-[a-z0-9-]+):", css))
        used = set(re.findall(r"var\((--fs-[a-z0-9-]+)\)", css + html))
        self.assertEqual(used - defined, set(),
                         f"variável usada sem definir em :root: {used - defined}")
        self.assertEqual(used, set(EXPECTED_SCALE),
                         "a escala tem variável sem uso ou uso fora da escala")

    def test_compact_only_and_checkbox_rule_survive(self):
        # Fase 0: sem toggle de densidade; checkbox com texto e ☰ ficam.
        html = _load("studio_ui.html")
        css = _load("ui/studio.css")
        js = _load("ui/studio.js")
        self.assertNotIn("rib-density-btn", html + css + js)
        self.assertIn("btApplyRibbonCompact", js)
        self.assertIn("rib-overflow-btn", css)
        self.assertIn('label:has(> input[type="checkbox"])', css)


class TestMobileLayout(unittest.TestCase):
    def setUp(self):
        self.css = _load("ui/studio.css")
        self.mob = _media_block(
            self.css, "MODO MOBILE — FONTES E LAYOUT (v1.10.20)")

    def test_mobile_bumps_small_steps_one_notch(self):
        self.assertIn(":root { --fs-xs: 11px; --fs-sm: 12px; --fs-md: 13px; }",
                      self.mob)

    def test_ribbon_drawer_groups_fit(self):
        self.assertIn(".doc-ribbon-pane .rib-group { min-width: 0; width: 100%;",
                      self.mob)
        self.assertIn("details.ed-sec,", self.mob)
        self.assertIn("#ed-sec-bleed { max-width: none !important; width: 100%; }",
                      self.mob)
        self.assertNotIn("rib-group-paper-tela", self.mob)  # Fase 0: expandida saiu
        self.assertIn("details.ed-sec,",
                      self.mob)
        self.assertIn(".doc-ribbon { overflow-x: hidden; }", self.mob)

    def test_overflow_menu_is_bottom_sheet(self):
        self.assertIn(".rib-overflow-menu { position: fixed; left: 8px; right: 8px;",
                      self.mob)
        self.assertIn("bottom: 76px;", self.mob)

    def test_pages_strip_tools_single_scrolling_row(self):
        self.assertIn("#ed-pages-strip-tools { flex-wrap: nowrap; overflow-x: auto;",
                      self.mob)
        self.assertIn("#ed-pages-strip-tools > * { flex-shrink: 0; }", self.mob)
        # As miniaturas continuam rolando na div própria, fora da linha.
        self.assertIn("#ed-pages-strip-pages { overflow-x: auto;", self.css)

    def test_stage_rulers_off_and_page_fits(self):
        self.assertIn(".ed-stage-wrap { grid-template-columns: 0 1fr 0;",
                      self.mob)
        self.assertIn(".ed-stage-wrap .ed-ruler-corner", self.mob)
        self.assertIn("display: none !important; }", self.mob)

    def test_doc_editor_single_column(self):
        self.assertIn(".doc-pages.view-side, .doc-pages.view-booklet "
                      "{ grid-template-columns: 1fr;", self.mob)

    def test_find_bar_inside_screen(self):
        self.assertIn(".doc-find-bar { left: 8px; right: 8px;", self.mob)
        self.assertIn("min-width: 0; }", self.mob)

    def test_touch_targets(self):
        self.assertIn("#mob-ed-dock .mini-btn { flex: 1 1 0; min-height: 40px;",
                      self.mob)
        self.assertIn("#ed-pages-strip-tools .mini-btn, "
                      "#ed-pages-strip-tools select { min-height: 36px; }",
                      self.mob)
        self.assertIn(".doc-rib-tab { min-height: 36px; }", self.mob)

    def test_mobile_block_covers_phone_widths(self):
        head = self.mob[:self.mob.index("{")]
        self.assertIn("max-width: 768px", head,
                      "o bloco mobile tem que cobrir 360-430 px")


class TestBleedOneLine(unittest.TestCase):
    """Sangria & Marcações numa linha só (refinamento do Fausto no
    mesmo lote): Sangria [3] mm Marcações, nos dois modos e no mobile,
    sem empilhar os três itens."""

    def test_bleed_rows_is_a_single_row(self):
        css = _load("ui/studio.css")
        m = re.search(r"#ed-sec-bleed \.ed-bleed-rows \{([^}]+)\}", css)
        self.assertIsNotNone(m, "regra #ed-sec-bleed .ed-bleed-rows sumiu")
        rule = m.group(1)
        self.assertIn("flex-direction: row", rule)
        self.assertIn("flex-wrap: nowrap", rule)
        self.assertNotIn("column", rule,
                         "a Sangria não pode empilhar: os três itens vão "
                         "numa linha só")

    def test_bleed_rows_stays_a_row_on_mobile(self):
        css = _load("ui/studio.css")
        mob = _media_block(css, "MODO MOBILE — FONTES E LAYOUT (v1.10.20)")
        self.assertIn("#ed-sec-bleed .ed-bleed-rows { flex-direction: row; "
                      "flex-wrap: nowrap; }", mob)

    def test_html_has_the_three_items_in_order_in_one_div(self):
        html = _load("studio_ui.html")
        start = html.index('id="ed-sec-bleed"')
        block = html[start:html.index("</details>", start)]
        rows = block[block.index("ed-bleed-rows"):]
        self.assertLess(rows.index("Sangria"), rows.index("ed-bleed-mm"))
        self.assertLess(rows.index("ed-bleed-mm"), rows.index("Marcações"))
        between = rows[rows.index("ed-bleed-mm"):rows.index("Marcações")]
        self.assertIn("mm", between)
        self.assertIn('type="checkbox"', rows,
                      "os dois checkboxes continuam na linha, com texto")

    def test_manual_documents_one_line(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        sec18 = manual[manual.index("## 18. Fontes padronizadas e modo mobile"):]
        sec18 = sec18[:sec18.index("## Prints pendentes")]
        self.assertIn("Sangria [3] mm Marcações", sec18)
        self.assertIn("numa linha só", sec18)


class TestMobileJs(unittest.TestCase):
    def test_opening_ribbon_drawer_reapplies_overflow(self):
        js = _load("ui/studio.js")
        fn = js[js.index("window.btToggleMobPane"):]
        fn = fn[:fn.index("};") + 2]
        self.assertIn("if (which === 'ribbon') setTimeout(ribApplyOverflowAll, 30);",
                      fn,
                      "abrir a gaveta da ribbon tem que recalcular o ☰ "
                      "com a gaveta visível")
        self.assertIn("ribApplyOverflowAll", js)


class TestManual(unittest.TestCase):
    def test_section_18_and_prints_52_53(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("## 18. Fontes padronizadas e modo mobile", manual)
        sec18 = manual[manual.index("## 18. Fontes padronizadas e modo mobile"):]
        sec18 = sec18[:sec18.index("## Prints pendentes")]
        self.assertIn("--fs-", sec18)
        self.assertIn("360", sec18)
        self.assertIn("52", sec18)
        self.assertIn("53", sec18)
        self.assertIn("| 34 | Fontes padronizadas |", manual)
        self.assertIn("| 35 | Modo mobile no celular |", manual)
        self.assertIn("52-fontes-padronizadas.png", manual)
        self.assertIn("53-modo-mobile.png", manual)
        self.assertIn("## Prints pendentes (recapturar no Windows)", manual)
        self.assertIn("`52-fontes-padronizadas.png`", manual)
        self.assertIn("`53-modo-mobile.png`", manual)


if __name__ == "__main__":
    unittest.main()

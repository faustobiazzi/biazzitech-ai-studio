"""Testes da otimização da ribbon (v1.10.14): Tela & Visão do Editor de
Imagens e separação de Formatação / Página no Editor de Texto.

Pedido do Fausto (prints), resumindo: otimizar a visualização e deixar
padronizado nos dois modos, compacto e expandido.

Editor de Imagens, aba Tela & Visão, modo expandido:
- Novo e Redim. vão para baixo, numa linha inferior do grupo Tela, não
  na mesma linha do seletor de tamanho.
- Zoom e Ajustar seguem no formato compacto, alinhados sempre à direita.
- Régua, Retícula, Grade e Fundo ficam sempre compactados (só o ícone),
  mesmo no modo expandido.

Editor de Texto:
- Formatação de texto e páginas em telas diferentes: a aba Formatação
  fica só com texto e surge a aba Página (tamanho, orientação, estilo,
  Repaginar).
- Carregar fontes do sistema e Importar fonte empilhados (um em cima do
  outro), em vez de lado a lado.
- O info "218 fontes do sistema" sai da barra e vai para o mouseover
  (tooltip) do "Carregar fontes do sistema".

Cobertura (estática + node, sem navegador):
- HTML: caixa .ed-tela-box de 2 linhas com Novo/Redim. na 2ª linha;
  wrap .ed-zoom-wrap com os controles de zoom; data-rib-always-compact
  nos 4 botões de Visão; aba Página com os controles de página e a
  Formatação sem eles.
- JS: RIB_GROUP_CAPS com doc-rib-page (1 grupo) e doc-rib-format com 6
  grupos, batendo com os grupos que os .ed-sep delimitam no HTML;
  ribWrapRibbonButton marca .rib-always-compact; ribGroupRibbonPanes
  marca .rib-group-zoom no grupo do zoom.
- CSS: .ed-tela-box em coluna, .rib-group-zoom com margin-left:auto,
  .rib-always-compact sem rótulo e em linha.
- ui/fonts.js: controles empilhados (flex-direction:column), contagem
  só no title do switch, info escondido no estado normal.
- Manual: seção 15 documenta a otimização e os prints 42/43.
"""
import json
import os
import re
import unittest
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOID_TAGS = {'input', 'br', 'img', 'hr', 'meta', 'link', 'area', 'base',
             'col', 'embed', 'source', 'track', 'wbr'}


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _load_caps_map(js):
    m = re.search(r"const RIB_GROUP_CAPS = (\{.*?\n\});", js, re.S)
    assert m, "RIB_GROUP_CAPS não encontrado em ui/studio.js"
    return json.loads(m.group(1))


class _PaneParser(HTMLParser):
    """Conta os grupos de cada aba da ribbon: trechos entre .ed-sep
    entre os filhos diretos da aba (mesma regra do JS)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.panes = {}

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        cls = d.get("class", "")
        if tag == "div" and "doc-ribbon-pane" in cls.split():
            self.panes[d.get("id")] = {"children": []}
            self.stack.append(("pane", d.get("id")))
            return
        if self.stack and self.stack[-1][0] == "pane":
            self.panes[self.stack[-1][1]]["children"].append((tag, cls))
        if tag not in VOID_TAGS:
            self.stack.append((tag, d.get("id")))

    def handle_endtag(self, tag):
        if self.stack and self.stack[-1][0] == tag:
            self.stack.pop()
        elif self.stack and self.stack[-1][0] == "pane" and tag == "div":
            self.stack.pop()

    def group_counts(self):
        out = {}
        for pid, info in self.panes.items():
            runs, cur = [], []
            for tag, cls in info["children"]:
                if cls == "ed-sep":
                    if cur:
                        runs.append(cur)
                    cur = []
                else:
                    cur.append((tag, cls))
            if cur:
                runs.append(cur)
            groups = []
            for run in runs:
                if (len(run) == 1 and "ref-name" in run[0][1].split()
                        and groups):
                    continue
                groups.append(run)
            out[pid] = len(groups)
        return out


class TestTelaVisaoStatic(unittest.TestCase):
    def test_novo_e_redim_na_linha_de_baixo_da_tela(self):
        html = _load("studio_ui.html")
        # A caixa da Tela fica dentro da aba Tela & Visão, antes da
        # seção de Sangria.
        box = html[html.index('ed-tela-box'):html.index('ed-sec-bleed')]
        self.assertEqual(box.count('ed-tela-row'), 2,
                         "a Tela tem que ter 2 linhas: seletor em cima, botões embaixo")
        first_row = box[box.index('ed-tela-row'):box.index('ed-tela-row', box.index('ed-tela-row') + 1)]
        self.assertIn('ed-preset', first_row, "1ª linha: seletor de tamanho")
        self.assertIn('id="ed-w"', first_row)
        self.assertIn('id="ed-h"', first_row)
        second_row = box[box.index('ed-tela-row', box.index('ed-tela-row') + 1):]
        self.assertIn('>Novo<', second_row, "2ª linha: botão Novo")
        self.assertIn('>Redim.<', second_row, "2ª linha: botão Redim.")
        self.assertNotIn('ed-preset', second_row)

    def test_zoom_no_wrap_compacto_a_direita(self):
        html = _load("studio_ui.html")
        self.assertIn('class="ed-zoom-wrap"', html)
        wrap = html[html.index('ed-zoom-wrap'):html.index('ed-return-kf-btn2')]
        self.assertIn('edZoomBy(0.8)', wrap)
        self.assertIn('edZoomBy(1.25)', wrap)
        self.assertIn('ed-zoom-lbl', wrap)
        self.assertIn('edFitView()', wrap, "Ajustar fica dentro do wrap do zoom")
        js = _load("ui/studio.js")
        self.assertIn("g.querySelector('.ed-zoom-wrap')", js)
        self.assertIn("rib-group-zoom", js)
        css = _load("ui/studio.css")
        self.assertIn(".rib-group-zoom { margin-left: auto; }", css)
        self.assertIn(".ed-zoom-wrap { display: flex;", css)

    def test_visao_sempre_compacta(self):
        html = _load("studio_ui.html")
        for bid in ("ed-btn-grid", "ed-btn-ruler", "ed-btn-reticle", "ed-btn-checker"):
            m = re.search(r'<button[^>]*id="%s"[^>]*>' % bid, html)
            self.assertIsNotNone(m, f"botão {bid} não encontrado")
            self.assertIn('data-rib-always-compact="1"', m.group(0),
                          f"{bid} tem que ser sempre compacto")
        js = _load("ui/studio.js")
        self.assertIn("el.dataset.ribAlwaysCompact", js)
        self.assertIn("rib-always-compact", js)
        css = _load("ui/studio.css")
        self.assertIn(".rib-always-compact .rib-txt { display: none; }", css)
        self.assertIn(".rib-always-compact .rib-ico { font-size: var(--fs-ico-sm); }", css)

    def test_tela_box_css_e_coluna(self):
        css = _load("ui/studio.css")
        self.assertIn(".ed-tela-box { display: flex; flex-direction: column;", css)
        self.assertIn(".ed-tela-row { display: flex;", css)


class TestDocFormatPageSplitStatic(unittest.TestCase):
    def test_aba_pagina_existe_e_tem_os_controles_de_pagina(self):
        html = _load("studio_ui.html")
        self.assertIn('data-rib="page"', html)
        self.assertIn("docSwitchRibbon('page', this)", html)
        self.assertIn('id="doc-rib-page"', html)
        pane = html[html.index('id="doc-rib-page"'):html.index('id="doc-rib-insert"')]
        self.assertIn('id="doc-page-size"', pane)
        self.assertIn('id="doc-orient"', pane)
        self.assertIn('id="doc-theme"', pane)
        self.assertIn('docRepaginate()', pane, "Repaginar vai para a aba Página")

    def test_formatacao_fica_so_com_texto(self):
        html = _load("studio_ui.html")
        fmt = html[html.index('id="doc-rib-format"'):html.index('id="doc-rib-page"')]
        self.assertNotIn('id="doc-page-size"', fmt)
        self.assertNotIn('id="doc-orient"', fmt)
        self.assertNotIn('id="doc-theme"', fmt)
        self.assertNotIn('docRepaginate()', fmt)
        self.assertIn('id="doc-font"', fmt, "a fonte continua na Formatação")
        self.assertIn("docToggleFormat('bold')", fmt)

    def test_caps_batem_com_os_grupos_do_html(self):
        js = _load("ui/studio.js")
        caps = _load_caps_map(js)
        parser = _PaneParser()
        parser.feed(_load("studio_ui.html"))
        counts = parser.group_counts()
        self.assertIn("doc-rib-page", caps)
        self.assertEqual(caps["doc-rib-page"], ["Página"])
        self.assertEqual(len(caps["doc-rib-page"]), counts["doc-rib-page"])
        self.assertEqual(len(caps["doc-rib-format"]), counts["doc-rib-format"],
                         "Formatação: mapa tem que bater com os grupos do HTML")
        self.assertEqual(len(caps["doc-rib-format"]), 6)
        self.assertEqual(caps["doc-rib-format"][0], "Fonte")

    def test_switch_ribbon_e_generico_por_id(self):
        js = _load("ui/doc_editor.js")
        self.assertIn("const pane = $('doc-rib-' + tab);", js,
                      "docSwitchRibbon abre qualquer aba pelo id, incluindo 'page'")


class TestFontsStackedStatic(unittest.TestCase):
    def test_controles_empilhados(self):
        fonts = _load("ui/fonts.js")
        self.assertIn("flex-direction:column", fonts,
                      "Carregar fontes em cima, Importar fonte embaixo")

    def test_contagem_so_no_tooltip_e_nao_na_barra(self):
        fonts = _load("ui/fonts.js")
        # A contagem não pode mais ser escrita no <span> info visível.
        self.assertNotIn("info.textContent = chk.checked ? `${systemFonts.length} fontes do sistema`", fonts)
        self.assertNotIn("info.textContent = `${systemFonts.length} fontes do sistema`", fonts)
        # Ela vai para o title do switch.
        self.assertIn("updateSysTitle", fonts)
        self.assertIn("systemFonts.length + ' fontes do sistema)'", fonts)
        # O info começa escondido e só mostra mensagens transitórias.
        self.assertIn("display:none", fonts)
        self.assertIn("const setInfo", fonts)

    def test_info_ainda_mostra_status_transitorio(self):
        fonts = _load("ui/fonts.js")
        self.assertIn("'carregando lista…'", fonts)
        self.assertIn("setInfo('importando…')", fonts)
        self.assertIn("reinicie o Studio para listar as fontes do sistema", fonts)


class TestManualDocumentsOptimization(unittest.TestCase):
    def test_manual_documents_optimization_and_prints(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("42-ribbon-tela-visao.png", manual)
        self.assertIn("43-doc-format-pagina.png", manual)
        self.assertIn("Novo", manual)
        self.assertIn("Redim.", manual)
        self.assertIn("sempre compact", manual.lower())
        self.assertIn("📄 Página", manual)

    def test_manual_section_13_simplification_guarded(self):
        # Guarda: a seção 13 já documenta a simplificação do v1.10.13
        # ("A ordem do clique não importa", botão some com 3+) — um
        # push paralelo já perdeu essa edição uma vez e o teste do
        # v1.10.13 passou a falhar no head; este teste trava o texto.
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("A ordem do clique não importa", manual)
        self.assertIn("Marcar como página dupla some", manual)
        self.assertIn("moldura âmbar", manual)


if __name__ == "__main__":
    unittest.main()

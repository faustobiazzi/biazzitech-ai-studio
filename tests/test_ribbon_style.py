"""Testes do estilo da ribbon expandida (ícone em cima / rótulo embaixo)
e do refinamento da compacta na aba Exibição do editor de documento.

Estilo alvo (Fausto, 1.11.0, patch v1.10.12), com os prints que ele mandou:
- Expandida (print 1): botões com ícone em cima e rótulo embaixo,
  centralizados, agrupados com o nome do grupo embaixo (ex.: "Modos de
  Exibição", "Páginas") — como já era a aba Exibição do editor de texto.
- Antes, a maior parte das abas estava no estilo do print 2: botões
  horizontais, ícone à esquerda e rótulo à direita.
- Compacta não muda, exceto o refinamento: só no editor de documento,
  aba Exibição, a barra fica mais baixa e uniforme (como no print 2) e
  as caixas de seleção / toggles mantêm o texto visível.

Cobertura:
- Puro (node): ribSplitIconText — botão texto+emoji, só texto, só ícone,
  <span> de ícone, <svg>, <strong>/<em> de letra, rótulo com <input> de
  arquivo/cor, rótulo de checkbox (nunca perde o texto, v1.10.19),
  travessão, vazio/nulo.
- Estático: mapa RIB_GROUP_CAPS cobre todas as abas (menos a Exibição,
  que já tem .doc-view-group/.doc-view-cap) e o nº de legendas bate com
  o nº de grupos que os .ed-sep delimitam no HTML; ribGroupRibbonPanes
  chamado no início de btInitCollapsibles, antes de aplicar a densidade
  salva; CSS expandido (ícone 20 px em cima, rótulo embaixo, grupo com
  divisor e legenda) e CSS da compacta da Exibição (altura 26 px,
  grupos em linha, checkboxes com texto); o skip UNIVERSAL dos
  checkboxes em btApplyRibbonDensity (v1.10.19 — antes era só a
  Exibição, e os demais perdiam o texto na compacta).
- Manual: seção da ribbon documenta o estilo novo e o refinamento.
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
    with open(os.path.join(ROOT, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"),
              encoding="utf-8") as f:
        return f.read()


def _load_caps_map(js):
    m = re.search(r"const RIB_GROUP_CAPS = (\{.*?\n\});", js, re.S)
    assert m, "RIB_GROUP_CAPS não encontrado em ui/studio.js"
    return json.loads(m.group(1))


class _PaneParser(HTMLParser):
    """Conta os grupos de cada aba da ribbon: trechos entre .ed-sep
    entre os filhos diretos da aba, com trechos só de .ref-name
    fundidos no grupo anterior (mesma regra do JS)."""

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
            runs = []
            cur = []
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


class TestRibSplitIconTextPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da ribbon")
        js = _load_js()
        fns = "\n".join([
            _extract_fn(js, "function _ribFirstGrapheme("),
            _extract_fn(js, "function _ribIsIconChar("),
            _extract_fn(js, "function ribSplitIconText("),
        ])
        harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fns, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True,
                                 text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0,
                         f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_emoji_plus_label_splits_icon_and_text(self):
        out = self._run("ribSplitIconText('📄 Novo')")
        self.assertEqual(out, {"icon": "📄", "text": "Novo", "inputs": ""})
        out = self._run("ribSplitIconText('💾 Salvar (.DOCX + .JSON)')")
        self.assertEqual(out["icon"], "💾")
        self.assertEqual(out["text"], "Salvar (.DOCX + .JSON)")

    def test_plain_text_button_has_no_icon(self):
        # Botão só de texto ("Novo", "Ajustar"): o texto inteiro é o
        # rótulo, sem ícone em cima — não pode virar "N" + "ovo".
        out = self._run("ribSplitIconText('Novo')")
        self.assertEqual(out, {"icon": "", "text": "Novo", "inputs": ""})
        out = self._run("ribSplitIconText('Ajustar')")
        self.assertEqual(out["text"], "Ajustar")
        self.assertEqual(out["icon"], "")

    def test_icon_only_button_has_no_text(self):
        out = self._run("ribSplitIconText('↩')")
        self.assertEqual(out, {"icon": "↩", "text": "", "inputs": ""})

    def test_span_icon_button_splits(self):
        out = self._run(
            "ribSplitIconText('<span>📖</span>Modo de<br>Leitura')")
        self.assertEqual(out["icon"], "<span>📖</span>")
        self.assertEqual(out["text"], "Modo de Leitura")

    def test_svg_button_keeps_svg_as_icon(self):
        svg = '<svg viewBox="0 0 16 14"><path d="M1 2h14"/></svg>'
        out = self._run(f"ribSplitIconText({json.dumps(svg)})")
        self.assertEqual(out["icon"], svg)
        self.assertEqual(out["text"], "")

    def test_bold_italic_letters_are_text_not_icon(self):
        out = self._run("ribSplitIconText('<strong>N</strong>')")
        self.assertEqual(out["icon"], "")
        self.assertEqual(out["text"], "N")
        out = self._run("ribSplitIconText('<em>I</em>')")
        self.assertEqual(out["text"], "I")

    def test_file_label_keeps_hidden_input(self):
        html = '📂 Abrir<input type="file" accept="image/*" style="display:none">'
        out = self._run(f"ribSplitIconText({json.dumps(html)})")
        self.assertEqual(out["icon"], "📂")
        self.assertEqual(out["text"], "Abrir")
        self.assertIn("<input", out["inputs"])

    def test_color_label_keeps_input(self):
        html = 'A <input type="color" value="#1a1d24">'
        out = self._run(f"ribSplitIconText({json.dumps(html)})")
        self.assertEqual(out["icon"], "")
        self.assertEqual(out["text"], "A")
        self.assertIn("<input", out["inputs"])

    def test_checkbox_label_keeps_text(self):
        # REGRA v1.10.19: rótulo de checkbox é controle, não botão
        # vertical — o texto nunca é cortado (antes voltava text: '').
        html = '<input type="checkbox" id="doc-view-side" checked> Painel lateral'
        out = self._run(f"ribSplitIconText({json.dumps(html)})")
        self.assertEqual(out["icon"], "")
        self.assertEqual(out["text"], "Painel lateral")
        self.assertIn("<input", out["inputs"])

    def test_dash_and_bullet_are_icons(self):
        out = self._run("ribSplitIconText('— Travessão')")
        self.assertEqual(out["icon"], "—")
        self.assertEqual(out["text"], "Travessão")
        out = self._run("ribSplitIconText('• Lista')")
        self.assertEqual(out["icon"], "•")

    def test_empty_and_none_are_safe(self):
        self.assertEqual(self._run("ribSplitIconText('')"),
                         {"icon": "", "text": "", "inputs": ""})
        self.assertEqual(self._run("ribSplitIconText(null)"),
                         {"icon": "", "text": "", "inputs": ""})


class TestRibbonStyleStatic(unittest.TestCase):
    def test_group_caps_cover_all_panes_and_match_html(self):
        js = _load_js()
        caps = _load_caps_map(js)
        parser = _PaneParser()
        parser.feed(_load_html())
        counts = parser.group_counts()
        # Todas as abas, menos a Exibição (já tem .doc-view-group/.doc-view-cap).
        for pid, n in counts.items():
            if pid == "doc-rib-view":
                self.assertNotIn(pid, caps,
                                 "Exibição não entra no mapa: já é agrupada no HTML")
                continue
            self.assertIn(pid, caps, f"aba {pid} sem legenda no RIB_GROUP_CAPS")
            self.assertEqual(len(caps[pid]), n,
                             f"aba {pid}: mapa tem {len(caps[pid])} legendas, "
                             f"mas o HTML tem {n} grupos entre .ed-sep")
            for cap in caps[pid]:
                self.assertTrue(cap.strip(), f"aba {pid} com legenda vazia")

    def test_grouping_runs_before_density_and_is_idempotent(self):
        js = _load_js()
        self.assertIn("function ribGroupRibbonPanes(", js)
        self.assertIn("function ribWrapRibbonButton(", js)
        self.assertIn("pane.dataset.ribGrouped", js)
        self.assertIn("el.dataset.ribStyled", js)
        init = js[js.index("function btInitCollapsibles("):]
        # (v1.10.21: a densidade inicial passa por ribDensityForRelease,
        # que força 'compact' no release; a ordem não muda.)
        self.assertLess(init.index("ribGroupRibbonPanes()"),
                        init.index("btSetRibbonDensity(ribDensityForRelease(dens, window.btIsReleaseBuild()), false)"),
                        "agrupar tem que acontecer antes de aplicar a densidade salva, "
                        "para a compacta guardar o HTML já estilizado em data-rib-full")
        self.assertIn("rib-ico", js)
        self.assertIn("rib-txt", js)
        self.assertIn("rib-cap", js)
        self.assertIn("rib-group", js)

    def test_expanded_css_is_vertical_icon_on_top(self):
        css = _load_css()
        self.assertIn("body:not(.rib-compact) .doc-ribbon-pane .mini-btn.rib-v", css)
        self.assertIn("flex-direction: column", css)
        self.assertIn(".rib-ico { display: block; font-size: var(--fs-ico);", css)
        self.assertIn(".rib-cap {", css)
        self.assertIn(".rib-group {", css)
        self.assertIn("border-right: 1px solid var(--border)", css)

    def test_compact_view_tab_is_low_and_uniform(self):
        css = _load_css()
        # Só #doc-rib-view, só na compacta: botões baixos de ícone só.
        self.assertIn("body.rib-compact #doc-rib-view .doc-view-big", css)
        self.assertIn("height: 26px", css)
        # Grupos de Zoom e Mostrar viram uma linha só (o style inline
        # column é sobrescrito).
        self.assertIn("body.rib-compact #doc-rib-view .doc-view-group .doc-view-btns", css)
        self.assertIn("flex-direction: row !important", css)
        # Checkboxes com texto, lado a lado.
        self.assertIn("body.rib-compact #doc-rib-view .ed-chk", css)
        self.assertIn("white-space: nowrap", css)
        # A regra é só para a Exibição do documento: nenhum outro editor
        # ganha altura fixa na compacta.
        self.assertNotIn("body.rib-compact #ed-rib-", css)
        self.assertNotIn("body.rib-compact #vid-rib-", css)
        self.assertNotIn("body.rib-compact #m3d-rib-", css)

    def test_view_checkboxes_keep_text_in_compact(self):
        js = _load_js()
        # REGRA v1.10.19: o skip é UNIVERSAL — qualquer rótulo com
        # <input type="checkbox"> fica fora da transformação, em todas
        # as ribbons e nos dois modos. O skip antigo, só #doc-rib-view,
        # não pode mais existir.
        self.assertNotIn("el.closest('#doc-rib-view') && el.classList.contains('ed-chk')", js)
        self.assertIn("el.querySelector('input[type=\"checkbox\"]')", js)
        self.assertIn("label.doc-cover-chk", js)
        self.assertIn("label.ed-chk", js)

    def test_compact_still_icon_only_elsewhere(self):
        css = _load_css()
        self.assertIn("body.rib-compact .rib-cap, body.rib-compact .rib-txt:not(.rib-txt-only) { display: none; }", css)
        self.assertIn("body.rib-compact .rib-ico { font-size: var(--fs-ico-sm); }", css)

    def test_manual_documents_new_style(self):
        manual = _load_manual()
        self.assertIn("40-ribbon-expandida-estilo.png", manual)
        self.assertIn("41-ribbon-compacta-exibicao.png", manual)
        self.assertIn("ícone em cima", manual)
        self.assertIn("altura", manual.lower())


if __name__ == "__main__":
    unittest.main()

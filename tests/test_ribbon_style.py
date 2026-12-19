"""Testes do ícone × rótulo da ribbon compacta e da aba Exibição.

Fase 0 (v1.13.3): a expandida (ícone em cima/rótulo embaixo/legenda de
grupo) saiu. ribSplitIconText continua sendo a base da compacta e da
descoberta (nome do tooltip/foco/Ctrl+K, botão só de texto); o
agrupamento por .ed-sep continua como unidade do menu ☰ de overflow,
sem legendas de grupo (RIB_GROUP_CAPS removido).

Cobertura:
- Puro (node): ribSplitIconText — texto+emoji, só texto, só ícone,
  <span>/<svg>/<strong>, input arquivo/cor, checkbox (texto inteiro),
  travessão, vazio/nulo.
- Estático: agrupamento antes da compacta e idempotente, sem caps nem
  CSS da expandida, CSS da Exibição baixa/uniforme, skip universal de
  checkbox em btApplyRibbonCompact.
- Manual: seção da ribbon documenta a Fase 0 e o histórico.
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
    def test_no_group_caps_anymore_but_panes_grouped(self):
        js = _load_js()
        self.assertNotIn("RIB_GROUP_CAPS", js)
        self.assertNotIn("rib-cap", js)
        parser = _PaneParser()
        parser.feed(_load_html())
        counts = parser.group_counts()
        # As abas continuam existindo e agrupáveis (unidade do ☰).
        self.assertGreaterEqual(len(counts), 20)
        self.assertIn("doc-rib-view", counts)
        for pid, n in counts.items():
            self.assertGreaterEqual(n, 1, pid)

    def test_grouping_runs_before_compact_and_is_idempotent(self):
        js = _load_js()
        self.assertIn("function ribGroupRibbonPanes(", js)
        self.assertIn("function ribWrapRibbonButton(", js)
        self.assertIn("pane.dataset.ribGrouped", js)
        self.assertIn("el.dataset.ribStyled", js)
        init = js[js.index("function btInitCollapsibles("):]
        self.assertLess(init.index("ribGroupRibbonPanes()"),
                        init.index("btApplyRibbonCompact();"),
                        "agrupar/separar ícone-rótulo antes da compacta, "
                        "para o nome do comando sair do rótulo original")
        self.assertIn("rib-ico", js)
        self.assertIn("rib-txt", js)
        self.assertIn("rib-group", js)

    def test_no_expanded_css_left(self):
        css = _load_css()
        self.assertNotIn("body:not(.rib-compact)", css)
        self.assertNotIn(".rib-cap", css)
        self.assertIn(".rib-group {", css)
        self.assertIn(".rib-ico { display: block; font-size: var(--fs-ico-sm);", css)
        self.assertIn(".rib-txt { display: none; }", css)
        self.assertIn(".rib-txt-only { display: block;", css)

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
        # as ribbons. O skip antigo, só #doc-rib-view,
        # não pode mais existir.
        self.assertNotIn("el.closest('#doc-rib-view') && el.classList.contains('ed-chk')", js)
        self.assertIn("el.querySelector('input[type=\"checkbox\"]')", js)
        self.assertIn("label.doc-cover-chk", js)
        self.assertIn("label.ed-chk", js)

    def test_compact_still_icon_only_elsewhere(self):
        css = _load_css()
        self.assertIn(".rib-txt { display: none; }", css)
        self.assertIn("body.rib-compact .doc-ribbon-pane .mini-btn.rib-v", css)

    def test_manual_documents_new_style(self):
        manual = _load_manual()
        self.assertIn("40-ribbon-expandida-estilo.png", manual)
        self.assertIn("41-ribbon-compacta-exibicao.png", manual)
        self.assertIn("ícone em cima", manual)
        self.assertIn("altura", manual.lower())


if __name__ == "__main__":
    unittest.main()

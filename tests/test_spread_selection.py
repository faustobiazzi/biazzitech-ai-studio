"""Testes da seleção para "Marcar como página dupla" (dupla fixa).

Bug do Fausto (2026-12-05, com prints): ele selecionou duas páginas com
Ctrl+clique e o botão "Marcar como página dupla" não apareceu; clicou numa
terceira e aí apareceu proibitivo (moldura vermelha de par inválido).

Causa raiz, duas:
1. O "come-clique" do arrastar páginas (startPageDrag) engolia o clique
   de qualquer arraste com >= 5 px de movimento — inclusive um Ctrl+clique
   com o mouse tremendo, que nunca chegava ao edSelectPageTab. A seleção
   ficava com 1 página só e o botão nunca aparecia; o clique seguinte
   (simples, numa terceira) completava o par pela regra "1 selecionada +
   clique simples noutra" e, se o par fosse inválido, vinha a moldura
   vermelha. Agora o clique só é comido quando o arraste vai soltar de
   fato (drop != null); sem soltar, o clique passa.
2. A seleção era cortada em silêncio para 2 (slice(0, 2) no Ctrl+clique
   e no renderPagesStrip), então selecionar 3 não dava nenhum feedback.

Regra nova do Fausto: selecionou 2 itens, o botão aparece; selecionou
3 ou mais, moldura e não linka — e o botão SOME (reforço do Fausto:
clicou num terceiro, some a opção de linkar; não fica desabilitado
visível, a moldura âmbar é o aviso).

Cobertura:
- Puro (node): nextPageSelection — Ctrl+clique soma 1ª, 2ª e 3ª sem
  cortar, Ctrl+clique numa selecionada tira da seleção, clique simples
  com 1 selecionada completa o par, clique simples com 2 ou com 3
  limpa a seleção e troca de página, clique simples na mesma página
  troca (sem completar); markSpreadButtonState — 0/1 some, 2 aparece
  habilitado, 3+ some.
- Estático: o come-clique do arrastar só quando há drop, a seleção sem
  slice(0, 2), a moldura âmbar (#dd6b20) com 3+ e o botão sumindo, o
  edToggleMarkedSpread avisando quando não são 2, e o manual
  documentando.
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


def _load_manual():
    with open(os.path.join(ROOT, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"), encoding="utf-8") as f:
        return f.read()


class TestSpreadSelectionPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da seleção")
        js = _load_js()
        fns = "\n".join((
            _extract_fn(js, "function nextPageSelection("),
            _extract_fn(js, "function markSpreadButtonState("),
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

    def test_ctrl_click_adds_first_page(self):
        out = self._run("nextPageSelection([], 0, true)")
        self.assertEqual(out, {"sel": [0], "action": "toggle"})

    def test_ctrl_click_adds_second_page_and_button_state(self):
        # O caso do bug: 2 Ctrl+cliques têm que deixar as 2 selecionadas.
        out = self._run("nextPageSelection([0], 1, true)")
        self.assertEqual(out, {"sel": [0, 1], "action": "toggle"})
        out = self._run("markSpreadButtonState(2)")
        self.assertEqual(out, {"visible": True, "disabled": False})

    def test_ctrl_click_third_page_is_not_silently_cut(self):
        # Regra nova (reforço do Fausto): com 3 selecionadas não corta em
        # silêncio — a faixa mostra a moldura âmbar e o botão SOME.
        out = self._run("nextPageSelection([0, 1], 2, true)")
        self.assertEqual(out, {"sel": [0, 1, 2], "action": "toggle"})
        out = self._run("markSpreadButtonState(3)")
        self.assertEqual(out, {"visible": False, "disabled": False})
        out = self._run("markSpreadButtonState(5)")
        self.assertEqual(out, {"visible": False, "disabled": False})

    def test_ctrl_click_on_selected_page_removes_it(self):
        out = self._run("nextPageSelection([0, 1, 2], 1, true)")
        self.assertEqual(out, {"sel": [0, 2], "action": "toggle"})
        # Tirando uma, volta a 2 e o botão volta a ficar habilitado.
        out = self._run("markSpreadButtonState(2)")
        self.assertEqual(out, {"visible": True, "disabled": False})

    def test_plain_click_with_one_selected_completes_pair(self):
        out = self._run("nextPageSelection([0], 1, false)")
        self.assertEqual(out, {"sel": [0, 1], "action": "complete"})

    def test_plain_click_with_two_selected_clears_and_switches(self):
        out = self._run("nextPageSelection([0, 1], 2, false)")
        self.assertEqual(out, {"sel": [], "action": "switch"})

    def test_plain_click_with_three_selected_clears_and_switches(self):
        out = self._run("nextPageSelection([0, 1, 2], 3, false)")
        self.assertEqual(out, {"sel": [], "action": "switch"})

    def test_plain_click_on_same_page_switches(self):
        out = self._run("nextPageSelection([1], 1, false)")
        self.assertEqual(out, {"sel": [], "action": "switch"})
        out = self._run("nextPageSelection([], 2, false)")
        self.assertEqual(out, {"sel": [], "action": "switch"})

    def test_button_hidden_with_zero_or_one_selected(self):
        self.assertEqual(self._run("markSpreadButtonState(0)"), {"visible": False, "disabled": False})
        self.assertEqual(self._run("markSpreadButtonState(1)"), {"visible": False, "disabled": False})


class TestSpreadSelectionWiring(unittest.TestCase):
    def test_click_eater_only_when_drop_exists(self):
        # Causa raiz do bug: o come-clique do arrastar engolia o Ctrl+clique
        # com o mouse tremendo (>= 5 px). Agora ele só entra quando o
        # arraste vai soltar de fato (drop != null).
        js = _load_js()
        fn = _extract_fn(js, "function startPageDrag(")
        self.assertIn("if (!drop) return;", fn)
        self.assertIn("window.edMovePage(from, drop.t", fn)
        # O come-clique continua existindo para o arraste com soltar.
        self.assertIn("addEventListener('click', eat", fn)

    def test_selection_not_truncated_to_two(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edSelectPageTab = function")
        self.assertNotIn("slice(0, 2)", fn)
        self.assertIn("nextPageSelection", fn)
        fn = _extract_fn(js, "function renderPagesStrip(")
        self.assertNotIn("slice(0, 2)", fn)
        self.assertIn("markSpreadButtonState", fn)

    def test_too_many_selected_gets_amber_frame_and_hidden_button(self):
        js = _load_js()
        fn = _extract_fn(js, "function renderPagesStrip(")
        self.assertIn("#dd6b20", fn)  # moldura âmbar das selecionadas com 3+
        self.assertIn("tooMany", fn)
        # Com 3+, o botão SOME — não fica desabilitado visível.
        self.assertIn("markBtn.style.display = 'none'", fn)
        self.assertNotIn("Só dá para marcar 2 páginas por vez como dupla", fn)

    def test_toggle_spread_warns_when_not_two_selected(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edToggleMarkedSpread = function")
        self.assertIn("exatamente 2 páginas selecionadas", fn)
        self.assertIn("setStatus", fn)

    def test_manual_documents_selection_rules(self):
        manual = _load_manual()
        self.assertIn("3 ou mais", manual)
        self.assertIn("só dá para marcar 2 por vez", manual)
        self.assertIn("Ctrl+clique", manual)


if __name__ == "__main__":
    unittest.main()

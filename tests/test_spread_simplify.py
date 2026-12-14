"""Testes da simplificação do "Marcar como página dupla" (patch v1.10.13).

Bug do Fausto (2026-12-05, com prints): o botão de linkar não
funcionava — ao clicar nas duas páginas, vinha o alerta "Não dá para
marcar como dupla: Ordem invertida — a página da direita foi clicada
antes da esquerda; ... Segunda página em ordem ímpar — na impressão
ela sairia sozinha em outra página."

Regra nova do Fausto, simplificar: selecionou dois itens, independente
da ordem permite linkar. A visualização vai respeitar o estilo
(ocidental/mangá). Ou seja:
- "Ordem invertida" deixa de ser motivo de bloqueio: o par é ordenado
  pela ordem do documento, não pela ordem do clique.
- A paridade continua valendo: um par válido na ordem do documento
  marca; um par com a segunda em ordem errada continua inválido, mas
  só pelo motivo da paridade (aviso por escrito na exportação/prévia;
  a moldura vermelha é só na tentativa de arrastar — ver
  test_spread_junta), sem citar a ordem do clique.
- Reforço do Fausto sobre a seleção: com exatamente 2 selecionados o
  botão aparece; ao clicar num terceiro, a opção de linkar SOME (não
  fica desabilitada visível) — a moldura âmbar nas 3+ é o aviso.

Cobertura:
- Puro (node): validação com o clique invertido em par válido nos dois
  modos, clique invertido em par inválido só com o motivo da paridade,
  nenhum motivo de "ordem invertida" para nenhum par, botão some com
  0/1 e com 3+, aparece com 2; spreadLayout com par marcado respeitando
  o estilo (ocidental/mangá) quando a ativa é a segunda do par.
- Estático: nenhuma ocorrência de "Ordem invertida" no JS, o
  edToggleMarkedSpread ordenando o par pela ordem do documento, e o
  manual documentando a simplificação.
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


def _metas_expr(n=4, overrides=None):
    """Metas A4 retrato 150 dpi em JS, com overrides {idx: {...}}."""
    overrides = overrides or {}
    metas = []
    for i in range(n):
        m = {"paper": "A4", "orientation": "portrait", "dpi": 150}
        m.update(overrides.get(i, {}))
        metas.append(m)
    return json.dumps(metas)


class TestSpreadSimplifyPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da dupla")
        js = _load_js()
        consts = []
        for name in ("SPREAD_GAP",):
            m = re.search(r"const\s+" + name + r"\s*=\s*[^;]+;", js)
            self.assertIsNotNone(m, f"constante {name} não encontrada em pixel_editor.js")
            consts.append(m.group(0))
        fns = "\n".join((
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function mioloIndices("),
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function spreadLayout("),
            _extract_fn(js, "function markSpreadButtonState("),
        ))
        harness = "%s\n%s\nconsole.log(JSON.stringify(%s));\n" % ("\n".join(consts), fns, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_reversed_click_valid_pair_ocidental(self):
        # O caso do bug: miolo (1,2) clicado como (2,1) — marca.
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 1, 0, 'ocidental')")
        self.assertTrue(out["valid"], out["reasons"])
        self.assertEqual(out["reasons"], [])

    def test_reversed_click_valid_pair_ocidental_third_fourth(self):
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 3, 2, 'ocidental')")
        self.assertTrue(out["valid"], out["reasons"])

    def test_reversed_click_valid_pair_manga(self):
        # Miolo (2,3) é o par válido no mangá, clicado como (3,2) — marca.
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 2, 1, 'manga')")
        self.assertTrue(out["valid"], out["reasons"])

    def test_reversed_click_invalid_pair_keeps_only_parity_reason_ocidental(self):
        # Miolo (2,3) no ocidental continua inválido, mas só pela
        # paridade — sem citar a ordem do clique.
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 2, 1, 'ocidental')")
        self.assertFalse(out["valid"])
        self.assertTrue(any("ordem ímpar" in r for r in out["reasons"]), out["reasons"])
        self.assertFalse(any("invertida" in r.lower() for r in out["reasons"]), out["reasons"])

    def test_reversed_click_invalid_pair_keeps_only_parity_reason_manga(self):
        # Miolo (1,2) no mangá continua inválido, mas só pela paridade.
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 1, 0, 'manga')")
        self.assertFalse(out["valid"])
        self.assertTrue(any("ordem par" in r for r in out["reasons"]), out["reasons"])
        self.assertFalse(any("invertida" in r.lower() for r in out["reasons"]), out["reasons"])

    def test_no_inverted_order_reason_for_any_pair(self):
        # Nenhum par, em nenhuma ordem de clique, pode ser recusado por
        # "ordem invertida" — o motivo não existe mais.
        for direction in ("ocidental", "manga"):
            for i in range(4):
                for j in range(4):
                    if i == j:
                        continue
                    out = self._run(f"spreadPairValidation({_metas_expr(4)}, {i}, {j}, '{direction}')")
                    self.assertFalse(any("invertida" in r.lower() for r in out["reasons"]),
                                     (direction, i, j, out["reasons"]))

    def test_button_hidden_with_zero_one_and_three_or_more(self):
        self.assertEqual(self._run("markSpreadButtonState(0)"), {"visible": False, "disabled": False})
        self.assertEqual(self._run("markSpreadButtonState(1)"), {"visible": False, "disabled": False})
        self.assertEqual(self._run("markSpreadButtonState(3)"), {"visible": False, "disabled": False})
        self.assertEqual(self._run("markSpreadButtonState(5)"), {"visible": False, "disabled": False})

    def test_button_visible_enabled_with_exactly_two(self):
        self.assertEqual(self._run("markSpreadButtonState(2)"), {"visible": True, "disabled": False})

    def test_marked_pair_spread_respects_style_manga(self):
        # Par marcado (2,3), ativa é a segunda do par (índice 3): no
        # mangá a primeira lida (2) fica à direita e a 3 à esquerda.
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        lay = self._run(f"spreadLayout({pages}, 3, true, {{left: 2, right: 3}}, 'manga')")
        self.assertEqual([i["index"] for i in lay["items"]], [2, 3])
        by_idx = {i["index"]: i for i in lay["items"]}
        self.assertGreater(by_idx[2]["x"], by_idx[3]["x"])

    def test_marked_pair_spread_respects_style_ocidental(self):
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        lay = self._run(f"spreadLayout({pages}, 3, true, {{left: 2, right: 3}}, 'ocidental')")
        self.assertEqual([i["index"] for i in lay["items"]], [2, 3])
        by_idx = {i["index"]: i for i in lay["items"]}
        self.assertLess(by_idx[2]["x"], by_idx[3]["x"])


class TestSpreadSimplifyWiring(unittest.TestCase):
    def test_no_inverted_order_string_in_js(self):
        js = _load_js()
        self.assertNotIn("Ordem invertida", js)
        self.assertNotIn("ordem invertida", js.lower())

    def test_toggle_sorts_pair_by_document_order(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edToggleMarkedSpread = function")
        self.assertIn("Math.min(sel[0], sel[1])", fn)
        self.assertIn("Math.max(sel[0], sel[1])", fn)

    def test_manual_documents_simplification(self):
        manual = _load_manual()
        self.assertIn("A ordem do clique não importa", manual)
        self.assertIn("Marcar como página dupla some", manual)
        self.assertIn("moldura âmbar", manual)


if __name__ == "__main__":
    unittest.main()

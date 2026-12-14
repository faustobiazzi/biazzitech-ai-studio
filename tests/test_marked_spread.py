"""Testes de "Marcar como página dupla" (dupla fixa) do Editor de Imagens.

Duas páginas selecionadas na faixa de Páginas (Ctrl+clique, ou clique na
primeira e depois na segunda) podem ser marcadas como um spread fixo, gravado
no .btpic v2 como page.spread_id compartilhado. Página única continua o
padrão; a dupla é opção; capa separada.

Validação (spreadPairValidation), com a paridade como caso principal
(Fausto): contando só o miolo (1-based), um spread válido é (1,2), (3,4),
(5,6)... — a segunda página está numa posição PAR. Se a segunda estiver
numa posição ÍMPAR (ex.: miolo 2 e 3), ela sairia sozinha em outra página
na impressão — o par é avisado por escrito na exportação e na prévia.
A moldura vermelha só aparece na TENTATIVA de arrastar o par para uma
posição que quebraria ele (ver test_page_drag e test_spread_junta):
na faixa, parado, não há moldura vermelha permanente. Casos
secundários: não consecutivas, papel/orientação/DPI diferentes, já
marcada com outra página, capa com miolo (a ordem do clique não
importa mais — ver test_spread_simplify).

Cobertura:
- Puro (node): validação com par válido e par com segunda em ordem ímpar,
  demais casos inválidos, pares marcados e avisos, previewSpreads honrando
  a dupla marcada no modo normal, spreadLayout com o par marcado quando a
  ativa é a da direita.
- Estático: spread_id no defaultPageMeta/buildBtpicPage/loadBtpicData,
  duplicar não herda a dupla, apagar desfaz a dupla da parceira, botão
  "Marcar como página dupla" na faixa, seleção por Ctrl+clique, aviso
  na exportação e na prévia, manual documentando; a faixa NÃO pinta
  moldura vermelha permanente (o vermelho é só na tentativa de arraste).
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


class TestMarkedSpreadPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da dupla marcada")
        js = _load_js()
        consts = []
        for name in ("SPREAD_GAP",):
            m = re.search(r"const\s+" + name + r"\s*=\s*[^;]+;", js)
            self.assertIsNotNone(m, f"constante {name} não encontrada em pixel_editor.js")
            consts.append(m.group(0))
        fns = "\n".join((
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function bookletOrder("),
            _extract_fn(js, "function mioloIndices("),
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function wouldBreakMarkedSpread("),
            _extract_fn(js, "function markedSpreadWarnings("),
            _extract_fn(js, "function previewSpreads("),
            _extract_fn(js, "function spreadLayout("),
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

    def test_valid_pair_first_two_pages(self):
        # Miolo (1,2): segunda em posição par — válido.
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 0, 1)")
        self.assertTrue(out["valid"], out["reasons"])
        self.assertEqual(out["reasons"], [])

    def test_valid_pair_third_and_fourth_pages(self):
        # Miolo (3,4): segunda em posição par — válido.
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 2, 3)")
        self.assertTrue(out["valid"], out["reasons"])

    def test_second_page_in_odd_order_is_main_invalid_case(self):
        # Caso principal do Fausto: miolo (2,3) — a segunda está em posição
        # ímpar (3) e sairia sozinha em outra página na impressão.
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 1, 2)")
        self.assertFalse(out["valid"])
        self.assertTrue(any("ordem ímpar" in r for r in out["reasons"]), out["reasons"])
        self.assertTrue(any("sozinha" in r for r in out["reasons"]), out["reasons"])

    def test_non_consecutive_pages_invalid(self):
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 0, 2)")
        self.assertFalse(out["valid"])
        self.assertTrue(any("não consecutivas" in r for r in out["reasons"]), out["reasons"])

    def test_inverted_click_order_is_not_invalid(self):
        # Clicou na da direita antes da da esquerda: a ordem do clique
        # não importa — o par é ordenado pela ordem do documento (regra
        # da simplificação, ver test_spread_simplify).
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 1, 0)")
        self.assertTrue(out["valid"], out["reasons"])
        self.assertEqual(out["reasons"], [])

    def test_different_paper_dpi_orientation_invalid(self):
        out = self._run(f"spreadPairValidation({_metas_expr(4, {1: {'paper': 'A3'}})}, 0, 1)")
        self.assertFalse(out["valid"])
        self.assertTrue(any("Papel" in r for r in out["reasons"]), out["reasons"])
        out = self._run(f"spreadPairValidation({_metas_expr(4, {1: {'dpi': 300}})}, 0, 1)")
        self.assertFalse(out["valid"])
        out = self._run(f"spreadPairValidation({_metas_expr(4, {1: {'orientation': 'landscape'}})}, 0, 1)")
        self.assertFalse(out["valid"])

    def test_already_marked_with_another_page_invalid(self):
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_a"
        metas[1]["spread_id"] = "sp_a"
        out = self._run(f"spreadPairValidation({json.dumps(metas)}, 0, 2)")
        self.assertFalse(out["valid"])
        self.assertTrue(any("já está marcada" in r for r in out["reasons"]), out["reasons"])

    def test_cover_with_miolo_invalid(self):
        metas = json.loads(_metas_expr(4))
        metas[0]["is_cover_front"] = True
        out = self._run(f"spreadPairValidation({json.dumps(metas)}, 0, 1)")
        self.assertFalse(out["valid"])
        self.assertTrue(any("Capa" in r for r in out["reasons"]), out["reasons"])

    def test_same_page_invalid(self):
        out = self._run(f"spreadPairValidation({_metas_expr(4)}, 1, 1)")
        self.assertFalse(out["valid"])

    def test_cover_alone_does_not_shift_miolo_parity(self):
        # Capa na posição 0 do documento: o miolo começa depois dela, e o
        # par (doc 1, doc 2) é o miolo (1,2) — segunda em posição par, válido.
        metas = json.loads(_metas_expr(5))
        metas[0]["is_cover_front"] = True
        out = self._run(f"spreadPairValidation({json.dumps(metas)}, 1, 2)")
        self.assertTrue(out["valid"], out["reasons"])
        # Miolo (2,3) = doc (2,3): segunda em posição ímpar — inválido.
        out = self._run(f"spreadPairValidation({json.dumps(metas)}, 2, 3)")
        self.assertFalse(out["valid"])
        self.assertTrue(any("ordem ímpar" in r for r in out["reasons"]), out["reasons"])

    def test_marked_pairs_and_warnings(self):
        metas = json.loads(_metas_expr(4))
        metas[1]["spread_id"] = "sp_1"
        metas[2]["spread_id"] = "sp_1"
        out = self._run(f"markedSpreadPairs({json.dumps(metas)})")
        self.assertEqual(out, [{"left": 1, "right": 2, "spread_id": "sp_1"}])
        out = self._run(f"markedSpreadWarnings({json.dumps(metas)})")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["left"], 1)
        self.assertEqual(out[0]["right"], 2)
        self.assertTrue(any("ordem ímpar" in r for r in out[0]["reasons"]), out[0]["reasons"])
        # Par válido marcado não gera aviso.
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        metas[1]["spread_id"] = "sp_1"
        out = self._run(f"markedSpreadWarnings({json.dumps(metas)})")
        self.assertEqual(out, [])

    def test_orphan_spread_id_is_not_a_pair(self):
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        out = self._run(f"markedSpreadPairs({json.dumps(metas)})")
        self.assertEqual(out, [])

    def test_preview_spreads_honours_marked_pair(self):
        # 4 páginas, dupla marcada no miolo (2,3): a página 1 fica sozinha,
        # (2,3) juntas, a 4 sozinha — em vez do emparelhamento (1,2),(3,4).
        metas = json.loads(_metas_expr(4))
        metas[1]["spread_id"] = "sp_1"
        metas[2]["spread_id"] = "sp_1"
        out = self._run(f"previewSpreads({json.dumps(metas)}, 'normal')")
        self.assertEqual(out["spreads"], [
            {"left": 0, "right": None},
            {"left": 1, "right": 2},
            {"left": 3, "right": None},
        ])
        # Sem marcação, o emparelhamento consecutivo de sempre.
        out = self._run(f"previewSpreads({_metas_expr(4)}, 'normal')")
        self.assertEqual(out["spreads"], [{"left": 0, "right": 1}, {"left": 2, "right": 3}])

    def test_preview_spreads_booklet_still_uses_imposition(self):
        # Na brochura, a imposição manda: 4 páginas -> lados (4,1) e (2,3).
        out = self._run(f"previewSpreads({_metas_expr(4)}, 'booklet')")
        self.assertEqual(out["spreads"], [{"left": 3, "right": 0}, {"left": 1, "right": 2}])

    def test_spread_layout_with_marked_pair_when_active_is_right_page(self):
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        # Ativa é a da direita do par (1,2): o palco mostra o par, não só ela.
        out = self._run(f"spreadLayout({pages}, 2, true, {{left:1,right:2}})")
        self.assertEqual([i["index"] for i in out["items"]], [1, 2])
        self.assertIsNotNone(out["foldX"])
        # Sem o par, a ativa 2 ficaria sozinha (última).
        out = self._run(f"spreadLayout({pages}, 2, true)")
        self.assertEqual([i["index"] for i in out["items"]], [2])


class TestMarkedSpreadWiring(unittest.TestCase):
    def test_spread_id_persisted_in_btpic_v2(self):
        js = _load_js()
        self.assertIn("spread_id: null", _extract_fn(js, "function defaultPageMeta("))
        self.assertIn("spread_id: meta.spread_id", _extract_fn(js, "function buildBtpicPage("))
        self.assertIn("spread_id: p.spread_id", _extract_fn(js, "async function loadBtpicData("))

    def test_duplicate_does_not_inherit_spread(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edDuplicatePage = async function")
        self.assertIn("meta.spread_id = null", fn)

    def test_delete_clears_partner_spread(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edDeletePage = async function")
        self.assertIn("spreadPairPartner", fn)
        self.assertIn("spread_id = null", fn)

    def test_selection_and_mark_button(self):
        js = _load_js()
        html = _load_html()
        self.assertIn('id="ed-mark-spread-btn"', html)
        self.assertIn("Marcar como página dupla", html)
        self.assertIn("edToggleMarkedSpread", js)
        self.assertIn("edSelectPageTab", js)
        fn = _extract_fn(js, "window.edSelectPageTab = function")
        self.assertIn("ctrlKey", fn)
        self.assertIn("metaKey", fn)
        fn = _extract_fn(js, "window.edToggleMarkedSpread = function")
        self.assertIn("spreadPairValidation", fn)
        self.assertIn("spread_id", fn)
        self.assertIn("alert(", fn)
        fn = _extract_fn(js, "function renderPagesStrip(")
        self.assertIn("ed-mark-spread-btn", fn)
        # Sem moldura vermelha permanente na faixa: o vermelho é só na
        # tentativa de arrastar (startPageDrag, classe invalid-drop).
        self.assertNotIn("#e53e3e", fn)
        drag = _extract_fn(js, "function startPageDrag(")
        self.assertIn("ed-page-tab-invalid-drop", drag)
        self.assertIn("wouldBreakMarkedSpread", drag)

    def test_export_warns_about_invalid_marked_spread(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edExportPdf = async function")
        self.assertIn("markedSpreadWarnings", fn)
        self.assertIn("confirm(", fn)

    def test_print_preview_warns_about_invalid_marked_spread(self):
        js = _load_js()
        fn = _extract_fn(js, "async function buildPrintPreviewData(")
        self.assertIn("spreadWarnings", fn)
        self.assertIn("markedSpreadWarnings", fn)
        fn = _extract_fn(js, "function buildPrintPreviewHtml(")
        self.assertIn("spreadWarnings", fn)
        self.assertIn("disposição inválida", fn)

    def test_manual_documents_marked_spread(self):
        manual = _load_manual()
        self.assertIn("Marcar como página dupla", manual)
        self.assertIn("dupla fixa", manual)
        self.assertIn("ordem ímpar", manual)
        self.assertIn("sozinha em outra página", manual)


if __name__ == "__main__":
    unittest.main()

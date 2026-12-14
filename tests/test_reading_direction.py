"""Testes da direção de leitura Ocidental / Mangá do Editor de Imagens.

A ordem ARMAZENADA é sempre a ordem de leitura (a página 1 do miolo é a
primeira que se lê, nos dois modos). A direção muda como as páginas se
encontram na impressão: spreads, imposição da brochura, validação da
dupla marcada e a posição da página de alerta. Capa e contracapa ficam
nas pontas, na ordem de leitura, nos dois modos; a numeração "Página X
de Y" conta só o miolo, fora capa/contracapa/alerta.

Cobertura:
- Puro (Python, reading_direction.py): normalização/padrão ocidental,
  spreads ocidental vs mangá, brochura espelhada, paridade da dupla
  marcada invertida no mangá, numeração com capa/alerta, posição do
  alerta (primeira no ocidental, última no mangá).
- Puro (node, espelho em ui/pixel_editor.js): as mesmas regras no JS —
  previewSpreads, bookletOrder, spreadLayout (primeira lida à direita),
  spreadPairValidation, pageNumberLabel, alertInsertIndex, currentPageLabel.
- Integração: doc_editor.booklet_order(..., "manga"), btpic.validate_btpic
  com reading_direction/is_alert, e psd_export.export_image_booklet com
  reading_direction="manga" gerando um PDF válido e diferente do ocidental.
- Estático: seletor de direção e botão da página de alerta na faixa de
  Páginas, edSetReadingDirection/edToggleAlertPage, modelo do alerta
  ("STOP! / VOCÊ ESTÁ LENDO DO LADO ERRADO!") como camadas de texto
  editáveis, e manual documentando (seção 14).
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

from _env import ROOT  # noqa: F401
import btpic
import doc_editor
import psd_export
import reading_direction as rd


def _metas(n=4, overrides=None):
    overrides = overrides or {}
    metas = []
    for i in range(n):
        m = {"paper": "A4", "orientation": "portrait", "dpi": 150}
        m.update(overrides.get(i, {}))
        metas.append(m)
    return metas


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


class TestReadingDirectionPython(unittest.TestCase):
    def test_default_is_ocidental(self):
        self.assertEqual(rd.normalize_reading_direction(None), "ocidental")
        self.assertEqual(rd.normalize_reading_direction(""), "ocidental")
        self.assertEqual(rd.normalize_reading_direction("ocidental"), "ocidental")
        self.assertEqual(rd.normalize_reading_direction("Manga"), "manga")
        self.assertEqual(rd.normalize_reading_direction("qualquer-coisa"), "ocidental")

    def test_reading_spreads_ocidental(self):
        self.assertEqual(rd.reading_spreads(0, "ocidental"), [])
        self.assertEqual(rd.reading_spreads(1, "ocidental"), [(0, None)])
        self.assertEqual(rd.reading_spreads(4, "ocidental"), [(0, 1), (2, 3)])
        self.assertEqual(rd.reading_spreads(5, "ocidental"), [(0, 1), (2, 3), (4, None)])

    def test_reading_spreads_manga(self):
        # Primeira sozinha à direita (verso da capa); pares (2,3), (4,5)...
        # com a posterior à esquerda e a anterior à direita.
        self.assertEqual(rd.reading_spreads(0, "manga"), [])
        self.assertEqual(rd.reading_spreads(1, "manga"), [(None, 0)])
        self.assertEqual(rd.reading_spreads(4, "manga"), [(None, 0), (2, 1), (None, 3)])
        self.assertEqual(rd.reading_spreads(5, "manga"), [(None, 0), (2, 1), (4, 3)])

    def test_booklet_sides_manga_mirrors_each_side(self):
        total_o, sides_o = rd.booklet_sides(8, "ocidental")
        total_m, sides_m = rd.booklet_sides(8, "manga")
        self.assertEqual(total_o, total_m)
        self.assertEqual(sides_o, [(8, 1), (2, 7), (6, 3), (4, 5)])
        self.assertEqual(sides_m, [(1, 8), (7, 2), (3, 6), (5, 4)])

    def test_doc_editor_booklet_order_manga(self):
        self.assertEqual(doc_editor.booklet_order(8), (8, [(8, 1), (2, 7), (6, 3), (4, 5)]))
        self.assertEqual(doc_editor.booklet_order(8, "manga"), (8, [(1, 8), (7, 2), (3, 6), (5, 4)]))
        # Padrão continua ocidental, sem quebrar quem já chamava sem direção.
        self.assertEqual(doc_editor.booklet_order(8, "ocidental"), doc_editor.booklet_order(8))

    def test_parity_flips_in_manga(self):
        metas = _metas(4)
        # Ocidental: (1,2) válido, (2,3) inválido (segunda em ordem ímpar).
        self.assertTrue(rd.spread_pair_validation(metas, 0, 1, "ocidental")["valid"])
        bad = rd.spread_pair_validation(metas, 1, 2, "ocidental")
        self.assertFalse(bad["valid"])
        self.assertIn("ordem ímpar", bad["reasons"][0])
        # Mangá: inverte — (1,2) inválido, (2,3) válido; (3,4) inválido.
        bad_m = rd.spread_pair_validation(metas, 0, 1, "manga")
        self.assertFalse(bad_m["valid"])
        self.assertIn("mangá", bad_m["reasons"][0].lower())
        self.assertTrue(rd.spread_pair_validation(metas, 1, 2, "manga")["valid"])
        self.assertFalse(rd.spread_pair_validation(metas, 2, 3, "manga")["valid"])
        self.assertTrue(rd.spread_pair_validation(metas, 2, 3, "ocidental")["valid"])

    def test_basic_validation_blocks_cover_and_alert(self):
        metas = _metas(4, {0: {"is_cover_front": True}, 3: {"is_alert": True}})
        self.assertFalse(rd.spread_pair_validation(metas, 0, 1, "ocidental")["valid"])
        self.assertFalse(rd.spread_pair_validation(metas, 2, 3, "ocidental")["valid"])
        self.assertFalse(rd.spread_pair_validation(metas, 2, 3, "manga")["valid"])

    def test_page_number_excludes_cover_back_and_alert(self):
        metas = _metas(6, {0: {"is_cover_front": True}, 1: {"is_alert": True}, 5: {"is_cover_back": True}})
        self.assertIsNone(rd.page_number(metas, 0, "ocidental"))
        self.assertIsNone(rd.page_number(metas, 1, "manga"))
        self.assertIsNone(rd.page_number(metas, 5, "ocidental"))
        self.assertEqual(rd.page_number(metas, 2, "ocidental"), (1, 3))
        self.assertEqual(rd.page_number(metas, 4, "manga"), (3, 3))
        self.assertEqual(rd.page_number_label(metas, 3, "manga"), "Página 2 de 3")
        self.assertEqual(rd.page_number_label(metas, 1, "ocidental"), "")

    def test_alert_target_position(self):
        self.assertEqual(rd.alert_target_miolo_pos(4, "ocidental"), 0)
        self.assertEqual(rd.alert_target_miolo_pos(4, "manga"), 3)
        self.assertIsNone(rd.alert_target_miolo_pos(0, "manga"))

    def test_alert_template_text(self):
        self.assertEqual(rd.ALERT_TITLE, "STOP!")
        self.assertIn("LADO ERRADO", rd.ALERT_SUBTITLE)
        self.assertIn("direita para a esquerda", rd.ALERT_BODY)
        self.assertIn("superior direito", rd.ALERT_BODY)

    def test_btpic_validate_direction_and_alert(self):
        doc = {"format": "biazzitech-pic-v2", "version": 2, "reading_direction": "manga",
               "pages": [{"w": 10, "h": 10, "layers": [], "is_alert": True},
                         {"w": 10, "h": 10, "layers": []}]}
        self.assertTrue(btpic.validate_btpic(doc)[0])
        bad = dict(doc, reading_direction="japonês")
        self.assertFalse(btpic.validate_btpic(bad)[0])
        two = dict(doc, pages=[dict(p) for p in doc["pages"]])
        two["pages"].append({"w": 10, "h": 10, "layers": [], "is_alert": True})
        self.assertFalse(btpic.validate_btpic(two)[0])
        old = {"format": "biazzitech-pic-v2", "version": 2,
               "pages": [{"w": 10, "h": 10, "layers": []}]}
        self.assertTrue(btpic.validate_btpic(old)[0])  # sem direção: ocidental por padrão

    def test_booklet_pdf_manga_is_valid_and_different(self):
        def page(color):
            return {"rgba": color * 12, "width": 4, "height": 3, "paper": "A4", "dpi": 150}
        pages = [page(bytes([i * 30, 0, 0, 255])) for i in range(8)]
        pdf_o = psd_export.export_image_booklet(pages, {"layout": "booklet", "compress": "none"})
        pdf_m = psd_export.export_image_booklet(
            pages, {"layout": "booklet", "compress": "none", "reading_direction": "manga"})
        self.assertTrue(pdf_o.startswith(b"%PDF"))
        self.assertTrue(pdf_m.startswith(b"%PDF"))
        self.assertEqual(len(re.findall(rb"/Type /Page(?![a-zA-Z])", pdf_o)),
                         len(re.findall(rb"/Type /Page(?![a-zA-Z])", pdf_m)))
        self.assertNotEqual(pdf_o, pdf_m)  # lados espelhados mudam os comandos da folha


class TestReadingDirectionJS(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da direção de leitura")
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
            _extract_fn(js, "function alertPageIndex("),
            _extract_fn(js, "function alertInsertIndex("),
            _extract_fn(js, "function pageDisplayName("),
            _extract_fn(js, "function pageNumberLabel("),
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function markedSpreadWarnings("),
            _extract_fn(js, "function previewSpreads("),
            _extract_fn(js, "function spreadLayout("),
            _extract_fn(js, "function currentPageLabel("),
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

    def _metas_expr(self, n=4, overrides=None):
        overrides = overrides or {}
        metas = []
        for i in range(n):
            m = {"paper": "A4", "orientation": "portrait", "dpi": 150}
            m.update(overrides.get(i, {}))
            metas.append(m)
        return json.dumps(metas)

    def test_js_booklet_order_manga(self):
        out = self._run("bookletOrder(8, 'manga')")
        self.assertEqual(out, {"total": 8, "sides": [[1, 8], [7, 2], [3, 6], [5, 4]]})
        out = self._run("bookletOrder(8)")
        self.assertEqual(out, {"total": 8, "sides": [[8, 1], [2, 7], [6, 3], [4, 5]]})

    def test_js_preview_spreads_manga(self):
        # 4 páginas, sem marcação: 1ª sozinha à direita, depois (3,2) com a
        # posterior à esquerda; a 4ª sozinha à esquerda (última lida).
        out = self._run(f"previewSpreads({self._metas_expr(4)}, 'normal', 'manga')")
        self.assertEqual(out["spreads"], [
            {"left": None, "right": 0},
            {"left": 2, "right": 1},
            {"left": None, "right": 3},
        ])
        out = self._run(f"previewSpreads({self._metas_expr(4)}, 'normal', 'ocidental')")
        self.assertEqual(out["spreads"], [{"left": 0, "right": 1}, {"left": 2, "right": 3}])

    def test_js_preview_spreads_manga_booklet_mirrors(self):
        out = self._run(f"previewSpreads({self._metas_expr(4)}, 'booklet', 'manga')")
        self.assertEqual(out["spreads"], [{"left": 0, "right": 3}, {"left": 2, "right": 1}])

    def test_js_preview_spreads_manga_marked_pair(self):
        # Dupla marcada válida no mangá (2,3): aparece como {esquerda 3, direita 2}.
        metas = json.loads(self._metas_expr(4))
        metas[1]["spread_id"] = "sp_1"
        metas[2]["spread_id"] = "sp_1"
        out = self._run(f"previewSpreads({json.dumps(metas)}, 'normal', 'manga')")
        self.assertEqual(out["spreads"], [
            {"left": None, "right": 0},
            {"left": 2, "right": 1},
            {"left": None, "right": 3},
        ])

    def test_js_parity_flips_in_manga(self):
        self.assertTrue(self._run(f"spreadPairValidation({self._metas_expr(4)}, 0, 1, 'ocidental')")["valid"])
        self.assertFalse(self._run(f"spreadPairValidation({self._metas_expr(4)}, 1, 2, 'ocidental')")["valid"])
        self.assertFalse(self._run(f"spreadPairValidation({self._metas_expr(4)}, 0, 1, 'manga')")["valid"])
        self.assertTrue(self._run(f"spreadPairValidation({self._metas_expr(4)}, 1, 2, 'manga')")["valid"])
        self.assertFalse(self._run(f"spreadPairValidation({self._metas_expr(4)}, 2, 3, 'manga')")["valid"])

    def test_js_page_number_label_excludes_alert(self):
        metas = self._metas_expr(5, {0: {"is_cover_front": True}, 1: {"is_alert": True}, 4: {"is_cover_back": True}})
        self.assertEqual(self._run(f"pageNumberLabel({metas}, 2)"), "Página 1 de 2")
        self.assertEqual(self._run(f"pageNumberLabel({metas}, 3)"), "Página 2 de 2")
        self.assertEqual(self._run(f"pageNumberLabel({metas}, 1)"), "")
        self.assertEqual(self._run(f"pageNumberLabel({metas}, 0)"), "")

    def test_js_alert_insert_index(self):
        metas = self._metas_expr(4, {0: {"is_cover_front": True}})
        # Capa no 0, miolo 1..3: ocidental entra no 1, mangá no 4 (fim do miolo).
        self.assertEqual(self._run(f"alertInsertIndex({metas}, 'ocidental')"), 1)
        self.assertEqual(self._run(f"alertInsertIndex({metas}, 'manga')"), 4)

    def test_js_preview_alert_first_ocidental_last_manga(self):
        metas = json.loads(self._metas_expr(4))
        metas.insert(0, {"paper": "A4", "orientation": "portrait", "dpi": 150, "is_alert": True})
        out = self._run(f"previewSpreads({json.dumps(metas)}, 'normal', 'ocidental')")
        self.assertTrue(out["spreads"][0].get("alert"))
        self.assertEqual(out["spreads"][0]["left"], 0)
        metas_m = json.loads(self._metas_expr(4))
        metas_m.append({"paper": "A4", "orientation": "portrait", "dpi": 150, "is_alert": True})
        out = self._run(f"previewSpreads({json.dumps(metas_m)}, 'normal', 'manga')")
        self.assertTrue(out["spreads"][-1].get("alert"))
        self.assertEqual(out["spreads"][-1]["left"], 4)

    def test_js_spread_layout_manga_swaps_sides(self):
        pages = "[{w:1240,h:1754},{w:1240,h:1754}]"
        out = self._run(f"spreadLayout({pages}, 0, true, null, 'manga')")
        items = {i["index"]: i for i in out["items"]}
        # A primeira lida (índice 0) fica à DIREITA (x maior) no mangá.
        self.assertGreater(items[0]["x"], items[1]["x"])
        out = self._run(f"spreadLayout({pages}, 0, true, null, 'ocidental')")
        items = {i["index"]: i for i in out["items"]}
        self.assertLess(items[0]["x"], items[1]["x"])

    def test_js_spread_layout_alert_never_pairs(self):
        pages = "[{w:1240,h:1754,is_alert:true},{w:1240,h:1754},{w:1240,h:1754}]"
        out = self._run(f"spreadLayout({pages}, 0, true, null, 'ocidental')")
        self.assertEqual(len(out["items"]), 1)
        # A vizinha do alerta também não faz dupla com ele (ativa antes do alerta).
        pages2 = "[{w:1240,h:1754},{w:1240,h:1754,is_alert:true},{w:1240,h:1754}]"
        out = self._run(f"spreadLayout({pages2}, 0, true, null, 'ocidental')")
        self.assertEqual(len(out["items"]), 1)


class TestReadingDirectionStatic(unittest.TestCase):
    def test_ui_has_direction_select_and_alert_button(self):
        html = _load_html()
        self.assertIn('id="ed-reading-direction"', html)
        self.assertIn('value="manga"', html)
        self.assertIn('id="ed-alert-page-btn"', html)
        self.assertIn("edSetReadingDirection(this.value)", html)
        self.assertIn("edToggleAlertPage()", html)

    def test_js_direction_functions_and_alert_template(self):
        js = _load_js()
        for marker in ("window.edSetReadingDirection = function",
                       "window.edToggleAlertPage = async function",
                       "function addAlertTemplateText(",
                       "reading_direction: state.readingDirection",
                       "normalizeReadingDirection(data.reading_direction)",
                       "is_alert: !!meta.is_alert",
                       "is_alert: !!p.is_alert",
                       "reading_direction: state.readingDirection"):
            self.assertIn(marker, js)
        for text in ("STOP!", "VOCÊ ESTÁ LENDO DO LADO ERRADO!",
                     "direita para a esquerda", "superior direito"):
            self.assertIn(text, js)
        # A exportação manda a direção ao servidor (brochura espelhada no PDF).
        self.assertIn("reading_direction: state.readingDirection", js)
        # A prévia recebe a direção e mostra no cabeçalho.
        self.assertIn("direction: state.readingDirection", js)
        self.assertIn("Direção de leitura:", js)

    def test_btpic_v2_keeps_direction_and_alert(self):
        js = _load_js()
        self.assertIn("reading_direction: state.readingDirection",
                      _extract_fn(js, "function buildBtpicDoc("))
        self.assertIn("is_alert: !!meta.is_alert",
                      _extract_fn(js, "function buildBtpicPage("))
        self.assertIn("normalizeReadingDirection(data.reading_direction)",
                      _extract_fn(js, "async function loadBtpicData("))

    def test_manual_documents_direction_and_alert(self):
        manual = _load_manual()
        self.assertIn("Direção de leitura", manual)
        self.assertIn("Mangá", manual)
        self.assertIn("Página de alerta", manual)
        self.assertIn("STOP!", manual)
        self.assertIn("35-selecao-3-paginas.png", manual)
        self.assertIn("36-direcao-leitura.png", manual)
        self.assertIn("37-pagina-alerta.png", manual)


if __name__ == "__main__":
    unittest.main()

"""Testes de várias páginas duplas marcadas numa mesma publicação (patch v1.10.17).

Bug do Fausto (2026-12-05, com print): a página dupla funcionou, mas ele
só conseguiu montar UMA página dupla — uma publicação pode ter várias.

Causas encontradas (nenhuma era um "só 1 par" explícito no código de
marcação — a validação pura já aceitava o 2º par, e é por isso que o bug
passava despercebido):
1. A pré-visualização IGNORAVA todas as duplas marcadas:
   buildPrintPreviewData() montava os metas sem spread_id (e sem
   paper/orientação/DPI), então previewSpreads() não via nenhum par fixo
   e markedSpreadWarnings() não avisava nenhum — a prévia só mostrava o
   pareamento consecutivo padrão, como se só existisse uma dupla.
2. O PDF 2-por-folha também ignorava a marcação: o servidor pareava só
   páginas consecutivas (e, no mangá, com o pareamento errado) — as
   duplas marcadas se desfaziam na exportação. O editor agora envia
   options["spreads"] e o servidor monta as folhas com _nup2_sides().
3. O espelho Python da validação (reading_direction.py) ainda tinha a
   regra antiga "Ordem invertida" que o JS já tinha removido (v1.10.13).

Regras que continuam valendo, por par, independente dos outros:
- 2 páginas, ordenadas pela ordem do documento (a ordem do clique não
  importa); paridade por direção (moldura vermelha); capa/contracapa e
  alerta fora; papel/orientação/DPI iguais; uma página só faz parte de um
  par. Desmarcar um par não afeta os outros; duplicar não herda a dupla;
  apagar desfaz só a dupla da parceira; arrastar um par puxa as duas
  juntas sem separar os outros pares. Brochura segue a imposição, não a
  marcação (decisão documentada) — por isso o PDF brochura não muda aqui.

Cobertura:
- Puro (node): previewSpreads com 2 e 3 pares marcados (ocidental e
  mangá); par inválido no meio de pares válidos continua junto, com
  aviso; palco (spreadLayout) mostra o par da página ativa em cada par.
- Fluxo real (node, edToggleMarkedSpread com stubs): marcar 3 pares no
  mesmo documento, desmarcar o do meio sem afetar os outros, e o botão
  reaparecendo para o próximo par depois de cada marcação.
- Python: _nup2_sides (ocidental/mangá, par com paridade inválida junto,
  vizinhas sozinhas, pares inválidos ignorados) e export_image_booklet
  nup2 com spreads (folhas e páginas por folha); brochura inalterada.
- Espelho Python: clique invertido válido nos dois modos, sem "Ordem
  invertida" em reading_direction.py.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

from _env import ROOT  # noqa: F401
import psd_export
import reading_direction as rd

JS = os.path.join(ROOT, "ui", "pixel_editor.js")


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
    with open(JS, encoding="utf-8") as f:
        return f.read()


def _metas(n, pairs=(), **kw):
    out = []
    for i in range(n):
        m = {"paper": "A4", "orientation": "retrato", "dpi": 150,
             "spread_id": None, "is_cover_front": False,
             "is_cover_back": False, "is_alert": False}
        m.update(kw)
        out.append(m)
    for k, (a, b) in enumerate(pairs):
        out[a]["spread_id"] = f"sp_{k}"
        out[b]["spread_id"] = f"sp_{k}"
    return out


class TestMultiSpreadPreview(unittest.TestCase):
    """previewSpreads honra TODOS os pares marcados, não só o primeiro."""

    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        js = _load_js()
        fns = "\n".join((
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function bookletOrder("),
            _extract_fn(js, "function mioloIndices("),
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function markedSpreadWarnings("),
            _extract_fn(js, "function spreadLayout("),
            _extract_fn(js, "function previewSpreads("),
        ))
        harness = "var SPREAD_GAP = 12;\n%s\nconsole.log(JSON.stringify(%s));\n" % (fns, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_two_marked_pairs_ocidental(self):
        metas = _metas(6, pairs=[(0, 1), (2, 3)])
        out = self._run(f"previewSpreads({json.dumps(metas)}, 'normal', 'ocidental')")
        self.assertEqual(out["spreads"], [
            {"left": 0, "right": 1},
            {"left": 2, "right": 3},
            {"left": 4, "right": 5},
        ])

    def test_three_marked_pairs_ocidental(self):
        metas = _metas(6, pairs=[(0, 1), (2, 3), (4, 5)])
        out = self._run(f"previewSpreads({json.dumps(metas)}, 'normal', 'ocidental')")
        self.assertEqual(out["spreads"], [
            {"left": 0, "right": 1},
            {"left": 2, "right": 3},
            {"left": 4, "right": 5},
        ])

    def test_two_marked_pairs_manga(self):
        metas = _metas(6, pairs=[(1, 2), (3, 4)])
        out = self._run(f"previewSpreads({json.dumps(metas)}, 'normal', 'manga')")
        self.assertEqual(out["spreads"], [
            {"left": None, "right": 0},
            {"left": 2, "right": 1},
            {"left": 4, "right": 3},
            {"left": None, "right": 5},
        ])

    def test_invalid_pair_among_valid_ones_stays_together_with_warning(self):
        # (1,2) no ocidental é inválido por paridade, mas básico-válido:
        # continua junto na prévia, com o aviso; o par válido (4,5) não some.
        metas = _metas(6, pairs=[(1, 2), (4, 5)])
        out = self._run(f"previewSpreads({json.dumps(metas)}, 'normal', 'ocidental')")
        self.assertEqual(out["spreads"], [
            {"left": 0, "right": None},
            {"left": 1, "right": 2},
            {"left": 3, "right": None},
            {"left": 4, "right": 5},
        ])
        warns = self._run(
            f"markedSpreadWarnings({json.dumps(metas)}, 'ocidental')")
        self.assertEqual(len(warns), 1)
        self.assertEqual((warns[0]["left"], warns[0]["right"]), (1, 2))
        self.assertFalse(warns[0]["valid"])

    def test_stage_shows_each_marked_pair_for_its_active_page(self):
        metas = _metas(6, pairs=[(0, 1), (2, 3), (4, 5)])
        dims = [{"w": 100, "h": 140} for _ in range(6)]
        for active, (l, r) in ((0, (0, 1)), (3, (2, 3)), (4, (4, 5))):
            out = self._run(
                f"spreadLayout({json.dumps(dims)}, {active}, true, "
                f"{{left: {l}, right: {r}}}, 'ocidental')")
            self.assertEqual([it["index"] for it in out["items"]], [l, r])

    def test_preview_data_keeps_spread_id_in_metas(self):
        # Regressão da causa 1: buildPrintPreviewData montava os metas sem
        # spread_id/paper/orientação/DPI e a prévia ignorava as duplas.
        with open(JS, encoding="utf-8") as f:
            js = f.read()
        i = js.index("const metas = state.pages.map((e, i) => {", js.index("async function buildPrintPreviewData"))
        j = js.index("const order = previewSpreads(metas", i)
        block = js[i:j]
        for field in ("spread_id", "paper", "orientation", "dpi"):
            self.assertIn(field, block)


class TestMultiSpreadMarkFlow(unittest.TestCase):
    """O fluxo real de marcar: 3 pares no mesmo documento, um a um."""

    def _run_flow(self, direction="ocidental", marks=((0, 1), (2, 3), (4, 5)), unmark=None):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        js = _load_js()
        fns = "\n".join((
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function mioloIndices("),
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function markedSpreadWarnings("),
            _extract_fn(js, "function nextPageSelection("),
            _extract_fn(js, "function markSpreadButtonState("),
        ))
        toggle = _extract_fn(js, "window.edToggleMarkedSpread = function ()")
        harness = """
var window = globalThis;
var statusLog = []; var alerts = [];
window.setStatus = function (m) { statusLog.push(m); };
function alert(m) { alerts.push(m); }
function ensureDefaultPage() {}
function renderPagesStrip() {}
var state = { pages: [], selectedPages: [], readingDirection: '%s' };
for (var i = 0; i < 6; i++) state.pages.push({ meta: { paper: 'A4', orientation: 'retrato', dpi: 150, spread_id: null } });
%s
%s
function pairs() { return markedSpreadPairs(state.pages.map(function (e) { return e.meta; })); }
function mark(a, b) {
  state.selectedPages = [a, b];
  window.edToggleMarkedSpread();
  return { pairs: pairs(), selected: state.selectedPages.slice(), alerts: alerts.slice() };
}
var out = {};
var marks = %s;
out.marked = marks.map(function (p) { return mark(p[0], p[1]); });
out.buttonAfterFirst = markSpreadButtonState(2);
%s
console.log(JSON.stringify(out));
""" % (direction, fns, toggle, json.dumps(marks),
        ("out.unmark = mark(%d, %d);\nout.afterUnmark = pairs();" % unmark) if unmark else "out.afterUnmark = pairs();")
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    def test_mark_three_pairs_then_unmark_middle(self):
        out = self._run_flow("ocidental", marks=((0, 1), (2, 3), (4, 5)), unmark=(2, 3))
        marked = out["marked"]
        self.assertEqual(len(marked[0]["pairs"]), 1)
        self.assertEqual(marked[0]["pairs"][0]["left"], 0)
        self.assertTrue(out["buttonAfterFirst"]["visible"])
        self.assertEqual(len(marked[1]["pairs"]), 2)
        self.assertEqual(len(marked[2]["pairs"]), 3)
        self.assertEqual([(p["left"], p["right"]) for p in marked[2]["pairs"]],
                         [(0, 1), (2, 3), (4, 5)])
        self.assertEqual(marked[2]["alerts"], [])
        # Desmarcar o do meio: sobram (0,1) e (4,5), cada um com seu id.
        self.assertEqual([(p["left"], p["right"]) for p in out["afterUnmark"]],
                         [(0, 1), (4, 5)])
        self.assertNotEqual(out["afterUnmark"][0]["spread_id"],
                            out["afterUnmark"][1]["spread_id"])
        # Remarcar invertido (3 antes de 2) marca o par (2,3) normalmente.
        out2 = self._run_flow("ocidental", marks=((0, 1), (3, 2)))
        self.assertEqual([(p["left"], p["right"]) for p in out2["marked"][-1]["pairs"]],
                         [(0, 1), (2, 3)])

    def test_mark_two_pairs_manga(self):
        # No mangá os pares válidos são (2,3) e (4,5) em 1-based: índices
        # 1-2 e 3-4. Marcar (0,1) primeiro falha (paridade), sem travar
        # os outros pares.
        out = self._run_flow("manga", marks=((0, 1), (1, 2), (3, 4)))
        marked = out["marked"]
        self.assertEqual(len(marked[0]["pairs"]), 0)
        self.assertEqual(marked[0]["alerts"], [
            "Não dá para marcar como dupla:\n\n• No modo mangá, a dupla válida é (2,3), (4,5)... — a segunda página em ordem par sairia sozinha em outra página."])
        self.assertEqual(len(marked[1]["pairs"]), 1)
        self.assertEqual(len(marked[2]["pairs"]), 2)
        self.assertEqual([(p["left"], p["right"]) for p in marked[2]["pairs"]],
                         [(1, 2), (3, 4)])


def _rgba_page(color, w=4, h=3, **kw):
    pg = {"rgba": color * (w * h), "width": w, "height": h}
    pg.update(kw)
    return pg


def _page_count(pdf):
    return len(re.findall(rb"/Type /Page(?![a-zA-Z])", pdf))


def _sheet_pages(pdf):
    """Páginas (0-based) de cada folha, na ordem dos fluxos de conteúdo."""
    sheets = []
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        refs = [int(r) for r in re.findall(rb"/P(\d+) Do", m.group(1))]
        if refs:
            sheets.append(refs)
    return sheets


class TestMultiSpreadPdf(unittest.TestCase):
    """PDF 2-por-folha honra as duplas marcadas (psd_export._nup2_sides)."""

    def test_nup2_sides_ocidental_two_pairs(self):
        self.assertEqual(
            psd_export._nup2_sides(6, [{"left": 0, "right": 1}, {"left": 2, "right": 3}], "ocidental"),
            [(1, 2), (3, 4), (5, 6)])

    def test_nup2_sides_manga_two_pairs(self):
        self.assertEqual(
            psd_export._nup2_sides(6, [{"left": 1, "right": 2}, {"left": 3, "right": 4}], "manga"),
            [(None, 1), (3, 2), (5, 4), (None, 6)])

    def test_nup2_sides_parity_invalid_pair_stays_together(self):
        # (1,2) no ocidental é inválido por paridade, mas básico-válido:
        # continua junto na folha; as vizinhas ficam sozinhas.
        self.assertEqual(
            psd_export._nup2_sides(6, [{"left": 1, "right": 2}], "ocidental"),
            [(1, None), (2, 3), (4, 5), (6, None)])

    def test_nup2_sides_ignores_invalid_spreads(self):
        self.assertEqual(
            psd_export._nup2_sides(6, [{"left": 0, "right": 0}, {"left": 5, "right": 9},
                                       {"left": 1, "right": 2}, {"left": 2, "right": 3}], "ocidental"),
            [(1, None), (2, 3), (4, 5), (6, None)])
        self.assertEqual(psd_export._nup2_sides(3, None, "ocidental"), [(1, 2), (3, None)])
        self.assertEqual(psd_export._nup2_sides(0, [{"left": 0, "right": 1}]), [])

    def test_nup2_pdf_keeps_marked_pair_on_one_sheet(self):
        pages = [_rgba_page(bytes([i * 40, 0, 0, 255]), paper="A5", dpi=150) for i in range(6)]
        pdf = psd_export.export_image_booklet(
            pages, {"layout": "nup2", "compress": "none",
                    "spreads": [{"left": 1, "right": 2}]})
        self.assertEqual(_page_count(pdf), 4)  # 6 págs -> 4 folhas (não 3)
        self.assertEqual(_sheet_pages(pdf), [[0], [1, 2], [3, 4], [5]])

    def test_nup2_pdf_manga_pairs(self):
        pages = [_rgba_page(bytes([i * 40, 0, 0, 255]), paper="A5", dpi=150) for i in range(6)]
        pdf = psd_export.export_image_booklet(
            pages, {"layout": "nup2", "compress": "none", "reading_direction": "manga",
                    "spreads": [{"left": 1, "right": 2}, {"left": 3, "right": 4}]})
        self.assertEqual(_sheet_pages(pdf), [[0], [2, 1], [4, 3], [5]])

    def test_nup2_pdf_without_spreads_unchanged(self):
        pages = [_rgba_page(bytes([i * 40, 0, 0, 255]), paper="A5", dpi=150) for i in range(3)]
        pdf = psd_export.export_image_booklet(pages, {"layout": "nup2", "compress": "none"})
        self.assertEqual(_page_count(pdf), 2)
        self.assertEqual(_sheet_pages(pdf), [[0, 1], [2]])

    def test_booklet_ignores_marked_spreads(self):
        # Brochura segue a imposição, não a marcação (decisão documentada):
        # os mesmos spreads não mudam o número de folhas nem a ordem.
        pages = [_rgba_page(b"\x00\xff\x00\xff", paper="A4", dpi=150) for _ in range(5)]
        plain = psd_export.export_image_booklet(
            pages, {"layout": "booklet", "compress": "none"})
        marked = psd_export.export_image_booklet(
            pages, {"layout": "booklet", "compress": "none",
                    "spreads": [{"left": 0, "right": 1}, {"left": 2, "right": 3}]})
        self.assertEqual(_page_count(plain), _page_count(marked))
        self.assertEqual(_sheet_pages(plain), _sheet_pages(marked))

    def test_editor_sends_spreads_to_export(self):
        # Estático: edExportPdf envia options.spreads (pares básicos-válidos).
        with open(JS, encoding="utf-8") as f:
            js = f.read()
        i = js.index("window.edExportPdf = async function")
        block = js[i:i + 4000]
        self.assertIn("markedSpreadPairs", block)
        self.assertIn("spreads", block)
        self.assertIn("spreadPairBasicValidation", block)


class TestPythonMirrorInvertedClick(unittest.TestCase):
    """Espelho Python sem a regra antiga de 'Ordem invertida'."""

    def test_inverted_click_valid_in_both_directions(self):
        metas = [{"paper": "A4", "orientation": "retrato", "dpi": 150} for _ in range(4)]
        self.assertTrue(rd.spread_pair_validation(metas, 1, 0, "ocidental")["valid"])
        self.assertTrue(rd.spread_pair_validation(metas, 2, 1, "manga")["valid"])

    def test_no_order_inverted_rule_left(self):
        with open(os.path.join(ROOT, "reading_direction.py"), encoding="utf-8") as f:
            self.assertNotIn("Ordem invertida", f.read())


class TestMultiSpreadManual(unittest.TestCase):
    def test_manual_documents_multiple_pairs(self):
        with open(os.path.join(ROOT, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"),
                  encoding="utf-8") as f:
            manual = f.read()
        self.assertIn("várias duplas", manual)
        self.assertIn("47-varias-duplas-previa.png", manual)


if __name__ == "__main__":
    unittest.main()

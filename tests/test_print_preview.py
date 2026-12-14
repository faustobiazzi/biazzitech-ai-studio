"""Testes da "Visualizar impressão" do Editor de Imagens.

Pré-visualização de impressão do documento inteiro, só leitura, sempre em
tela cheia dentro do próprio Studio (overlay #ed-print-preview-overlay),
com botão ✕ Fechar. Decisão do Fausto (1.11.0): sem nova janela/aba — a
versão anterior abria window.open('', '_blank') e a guia ficava em
about:blank vazia enquanto a prévia caía no overlay como se tivesse sido
bloqueada. Ordem do livro (capa separada primeiro, miolo em duplas,
contracapa no fim), reaproveitando booklet_order() para o layout brochura.
Dois formatos: Digital (duplas emendadas, sem vão nem dobra) e Impresso
(faixa da dobra no meio + linha de dobra + área de segurança, com aviso
visual quando a arte cruza o centro).

Cobertura:
- previewSpreads (puro, no node): capa/contracapa sozinhas, miolo em duplas,
  última sozinha se ímpar, brochura com a imposição (brancos da folha = null,
  nunca inventados no arquivo).
- centreBandInk (puro, no node): 0 com página branca, 0 com tinta só nas
  bordas, alto com tinta na faixa central.
- printPreviewInitialMode (puro, no node): brochura ou prova = impresso,
  o resto = digital.
- Estático: abertura sempre no overlay, sem window.open; fechar esconde o
  overlay e limpa o iframe sem perder a página ativa; HTML da prévia com os
  dois modos e o aviso de dobra, botão na faixa de Páginas, botão no
  diálogo de exportação apontado para o layout/prova/DPI escolhidos sem
  mudar o diálogo, e exportar depois da prévia continua lendo os mesmos
  parâmetros do diálogo.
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


class TestPrintPreviewPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da pré-visualização")
        js = _load_js()
        fns = "\n".join((
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function bookletOrder("),
            _extract_fn(js, "function printPreviewInitialMode("),
            _extract_fn(js, "function centreBandInk("),
            # previewSpreads honra duplas fixas marcadas (modo normal).
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function mioloIndices("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function previewSpreads("),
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

    def test_normal_pairs_consecutive_pages(self):
        out = self._run("previewSpreads([{},{},{},{}], 'normal')")
        self.assertIsNone(out["cover"])
        self.assertIsNone(out["back"])
        self.assertEqual(out["spreads"], [{"left": 0, "right": 1}, {"left": 2, "right": 3}])

    def test_odd_last_page_alone_no_blank_invented(self):
        out = self._run("previewSpreads([{},{},{}], 'normal')")
        self.assertEqual(out["spreads"], [{"left": 0, "right": 1}, {"left": 2, "right": None}])
        # nup2 emparelha igual ao normal.
        out = self._run("previewSpreads([{},{},{}], 'nup2')")
        self.assertEqual(out["spreads"], [{"left": 0, "right": 1}, {"left": 2, "right": None}])

    def test_cover_and_back_cover_stand_alone(self):
        metas = "[{is_cover_front:true},{},{},{is_cover_back:true}]"
        out = self._run(f"previewSpreads({metas}, 'normal')")
        self.assertEqual(out["cover"], 0)
        self.assertEqual(out["back"], 3)
        # Miolo é só [1, 2]: uma dupla, sem capa nem contracapa no meio.
        self.assertEqual(out["spreads"], [{"left": 1, "right": 2}])

    def test_booklet_uses_imposition_order(self):
        # 4 páginas de miolo: lados (4,1) e (2,3) da imposição.
        out = self._run("previewSpreads([{},{},{},{}], 'booklet')")
        self.assertEqual(out["spreads"], [{"left": 3, "right": 0}, {"left": 1, "right": 2}])

    def test_booklet_blanks_are_null_not_invented_pages(self):
        # 5 páginas de miolo: total 8, lados (8,1),(2,7),(6,3),(4,5).
        # Os lados com número > 5 são brancos da folha: null na visualização.
        out = self._run("previewSpreads([{},{},{},{},{}], 'booklet')")
        self.assertEqual(out["spreads"], [
            {"left": None, "right": 0},
            {"left": 1, "right": None},
            {"left": None, "right": 2},
            {"left": 3, "right": 4},
        ])

    def test_initial_mode_from_export(self):
        self.assertEqual(self._run("printPreviewInitialMode('booklet', false)"), "print")
        self.assertEqual(self._run("printPreviewInitialMode('normal', true)"), "print")
        self.assertEqual(self._run("printPreviewInitialMode('normal', false)"), "digital")
        self.assertEqual(self._run("printPreviewInitialMode('nup2', false)"), "digital")

    def test_centre_band_ink_white_page(self):
        # Página 100×10 toda branca: 0 de tinta na faixa central.
        data = "Array(100*10*4).fill(255)"
        self.assertEqual(self._run(f"centreBandInk({data}, 100, 10, 10)"), 0)

    def test_centre_band_ink_ignores_edges(self):
        # Tinta só nas bordas (x < 10): a faixa central (x 45..54) fica limpa.
        expr = ("(()=>{const d=Array(100*10*4).fill(255);"
                "for(let y=0;y<10;y++)for(let x=0;x<10;x++){const i=(y*100+x)*4;d[i]=0;d[i+1]=0;d[i+2]=0;}"
                "return centreBandInk(d,100,10,10);})()")
        self.assertEqual(self._run(expr), 0)

    def test_centre_band_ink_full_centre(self):
        # Faixa central toda preta: 1.0.
        expr = ("(()=>{const d=Array(100*10*4).fill(255);"
                "for(let y=0;y<10;y++)for(let x=45;x<55;x++){const i=(y*100+x)*4;d[i]=0;d[i+1]=0;d[i+2]=0;}"
                "return centreBandInk(d,100,10,10);})()")
        self.assertEqual(self._run(expr), 1)


class TestPrintPreviewWiring(unittest.TestCase):
    def test_open_always_shows_overlay_and_never_opens_window(self):
        # Decisão do Fausto (1.11.0): a prévia é sempre no overlay dentro do
        # Studio — nenhum window.open, nenhuma guia about:blank para trás,
        # nenhuma detecção de bloqueio/fallback.
        js = _load_js()
        fn = _extract_fn(js, "window.edOpenPrintPreview = async function")
        self.assertNotIn("window.open", fn)
        self.assertNotIn("_blank", fn)
        self.assertNotIn("noopener", fn)
        self.assertNotIn("fallback", fn)
        self.assertIn("ed-print-preview-overlay", fn)
        self.assertIn("ed-print-preview-frame", fn)
        self.assertIn("srcdoc", fn)
        self.assertIn("display", fn)
        self.assertIn("buildPrintPreviewData(", fn)
        self.assertIn("buildPrintPreviewHtml(", fn)

    def test_close_hides_overlay_clears_frame_and_keeps_active_page(self):
        # Fechar esconde o overlay e limpa o iframe; não toca em
        # state.pages/activePage — voltar ao editor não perde a página ativa.
        js = _load_js()
        fn = _extract_fn(js, "window.edClosePrintPreview = function")
        self.assertIn("ed-print-preview-overlay", fn)
        self.assertIn("display", fn)
        self.assertIn("none", fn)
        self.assertIn("ed-print-preview-frame", fn)
        self.assertIn("srcdoc", fn)
        self.assertNotIn("activePage", fn)
        self.assertNotIn("state.pages", fn)
        # O overlay não fala mais em janela bloqueada: ele é a prévia, não o
        # fallback de uma abertura que falhou.
        html = _load_html()
        self.assertNotIn("Abertura em nova janela bloqueada", html)
        self.assertIn("✕ Fechar", html)

    def test_preview_html_has_both_modes_and_fold_warning(self):
        js = _load_js()
        fn = _extract_fn(js, "function buildPrintPreviewHtml(")
        self.assertIn("mode-digital", fn)
        self.assertIn("mode-print", fn)
        self.assertIn('data-mode="digital"', fn)
        self.assertIn('data-mode="print"', fn)
        self.assertIn("pv-fold", fn)
        self.assertIn("pv-warn", fn)
        self.assertIn("Arte cruza a dobra", fn)
        self.assertIn("Capa", fn)
        self.assertIn("Contracapa", fn)

    def test_preview_data_reuses_multipage_flatten(self):
        js = _load_js()
        fn = _extract_fn(js, "async function buildPrintPreviewData(")
        self.assertIn("flattenAllPages(", fn)
        self.assertIn("previewSpreads(", fn)
        self.assertIn("centreBandInk(", fn)

    def test_strip_button_and_export_button_exist(self):
        html = _load_html()
        self.assertIn('id="ed-print-preview-btn"', html)
        self.assertIn('onclick="edOpenPrintPreview()"', html)
        self.assertIn('id="ed-exp-preview-wrap"', html)
        self.assertIn('onclick="edOpenPrintPreviewFromExport()"', html)
        self.assertIn("Visualizar impressão", html)
        self.assertIn('id="ed-print-preview-overlay"', html)
        self.assertIn('id="ed-print-preview-frame"', html)

    def test_export_button_points_to_dialog_values_without_changing_them(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edOpenPrintPreviewFromExport = function")
        self.assertIn("$('ed-exp-pdf-layout')", fn)
        self.assertIn("$('ed-exp-proof')", fn)
        self.assertIn("$('ed-exp-dpi')", fn)
        self.assertIn("printPreviewInitialMode(layout, proof)", fn)
        self.assertIn("edOpenPrintPreview({", fn)
        # Não exporta nada nem muda o diálogo: sem escrita nos controles e sem
        # fechar o modal.
        self.assertNotIn("ed-exp-pdf-layout')?.value =", fn)
        self.assertNotIn("ed-exp-proof')?.checked =", fn)
        self.assertNotIn("ed-exp-dpi')?.value =", fn)
        self.assertNotIn("ed-export-modal", fn)
        self.assertNotIn("edExportPdf", fn)

    def test_export_dialog_shows_preview_button_only_for_pdf(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edExportFmtChanged = function")
        self.assertIn("$('ed-exp-preview-wrap')", fn)
        self.assertIn("fmt === 'pdf'", fn)

    def test_export_after_preview_reads_same_dialog_params(self):
        # Exportar depois da prévia usa os mesmos parâmetros: edExportPdf lê
        # layout/prova/DPI do diálogo, que a prévia nunca reescreve.
        js = _load_js()
        fn = _extract_fn(js, "window.edExportPdf = async function")
        self.assertIn("$('ed-exp-pdf-layout')", fn)
        self.assertIn("$('ed-exp-proof')", fn)
        self.assertIn("exportDpiValue()", fn)

    def test_manual_documents_print_preview(self):
        manual = _load_manual()
        self.assertIn("Visualizar impressão", manual)
        self.assertIn("Digital", manual)
        self.assertIn("Impresso", manual)
        self.assertIn("brochura", manual.lower())


if __name__ == "__main__":
    unittest.main()

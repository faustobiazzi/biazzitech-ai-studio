import os
import re
import shutil
import subprocess
import unittest

import _env  # noqa: F401 - garante sys.path / ambiente de testes
import studio_server


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestUiIntegrity(unittest.TestCase):
    def test_studio_ui_div_tags_balanced(self):
        html_path = os.path.join(ROOT, "studio_ui.html")
        with open(html_path, encoding="utf-8") as f:
            lines = f.read().splitlines()
        stack = []
        for idx, line in enumerate(lines, 1):
            for m in re.finditer(r"<(/?)div\b[^>]*>", line):
                if m.group(1):
                    self.assertTrue(stack, f"Fechamento </div> extra na linha {idx}")
                    stack.pop()
                else:
                    stack.append((idx, line.strip()[:60]))
        self.assertEqual(stack, [], f"Tags <div> abertas sem fechamento: {stack}")

    def test_scripts_registered_and_valid_js(self):
        html_path = os.path.join(ROOT, "studio_ui.html")
        with open(html_path, encoding="utf-8") as f:
            html = f.read()
        scripts = re.findall(r'<script\s+src="/ui/([^"]+)"', html)
        self.assertTrue(scripts, "Nenhum script /ui/*.js encontrado em studio_ui.html")
        for fn in scripts:
            self.assertIn(fn, studio_server.UI_FILES, f"{fn} falta em studio_server.UI_FILES")
            js_path = os.path.join(ROOT, "ui", fn)
            self.assertTrue(os.path.isfile(js_path), f"Arquivo JS ausente: {js_path}")

        node = shutil.which("node")
        if node:
            ui_dir = os.path.join(ROOT, "ui")
            for fn in sorted(os.listdir(ui_dir)):
                if fn.endswith(".js"):
                    res = subprocess.run([node, "--check", os.path.join(ui_dir, fn)], capture_output=True, text=True, encoding="utf-8", errors="replace")
                    self.assertEqual(res.returncode, 0, f"Erro de sintaxe em ui/{fn}: {res.stderr}")


class TestPaperPresetsAndBtpicV2(unittest.TestCase):
    """Checagens estáticas do .btpic v2 / papel / DPI / sangria / marcações (Editor de Imagens)."""

    EXPECTED_PRESETS = {"A3": [297, 420], "A4": [210, 297], "A5": [148, 210], "Oficio": [216, 330]}
    # Chave canônica "Oficio" sem acento, igual ao Python (btpic.py/doc_editor.py);
    # o rótulo exibido na UI continua "Ofício".
    # px a 150 dpi (mm / 25.4 * 150, arredondado): valores canônicos do contrato
    EXPECTED_PX_150 = {"A3": (1754, 2480), "A4": (1240, 1754), "A5": (874, 1240), "Oficio": (1276, 1949)}

    def _read(self, rel):
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            return f.read()

    def _paper_presets(self, js):
        m = re.search(r"const PAPER_PRESETS\s*=\s*\{([^}]+)\}", js)
        self.assertIsNotNone(m, "PAPER_PRESETS não encontrada no JS")
        out = {}
        for key, w, h in re.findall(r"['\"]?([^'\":,]+)['\"]?\s*:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]", m.group(1)):
            out[key.strip()] = [float(w), float(h)]
        return out

    def test_paper_presets_present_and_equal(self):
        px = self._read("ui/pixel_editor.js")
        doc = self._read("ui/doc_editor.js")
        self.assertEqual(self._paper_presets(px), self.EXPECTED_PRESETS, "PAPER_PRESETS divergente em ui/pixel_editor.js")
        self.assertEqual(self._paper_presets(doc), self.EXPECTED_PRESETS, "PAPER_PRESETS divergente em ui/doc_editor.js")

    def test_mm_to_px_conversion(self):
        for rel in ("ui/pixel_editor.js", "ui/doc_editor.js"):
            js = self._read(rel)
            self.assertIn("/ 25.4 *", js, f"conversão mm -> px (mm/25.4*DPI) ausente em {rel}")
        # Contrato: px = mm/25.4*150
        for key, (w_mm, h_mm) in self.EXPECTED_PRESETS.items():
            got = (round(w_mm / 25.4 * 150), round(h_mm / 25.4 * 150))
            self.assertEqual(got, self.EXPECTED_PX_150[key], f"px a 150 dpi divergente para {key}")

    def test_mm_helpers_present(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("function mmToPx", px)
        self.assertIn("function paperPx", px)
        doc = self._read("ui/doc_editor.js")
        self.assertIn("function docMmToPx", doc)
        self.assertIn("function docPaperPx", doc)

    def test_apply_preset_resolves_paper(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("window.edApplyPaperPreset", px)
        self.assertIn("edApplyPaperPreset", px)
        # edApplyPreset aceita 'paper:A4' e delega para o preset de papel
        self.assertIn("paper:", px)
        self.assertIn("paperCanvasPx", px)

    def test_btpic_v2_doc_shape(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("biazzitech-pic-v2", px)
        self.assertIn("function buildBtpicDoc", px)
        self.assertIn("function buildBtpicPage", px)
        # metadados por página, não globais
        for field in ("paper:", "orientation:", "dpi:", "bleed:", "marks:", "layout_id:", "is_cover_front:", "is_cover_back:"):
            self.assertIn(field, px, f"campo de página {field} ausente no payload v2")

    def test_load_btpic_accepts_v1_and_v2(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("biazzitech-pic-v2", px)
        self.assertIn("Arquivo .btpic inválido", px)
        # v1 é embrulhado como 1 página custom, sem reescrever nada
        self.assertIn("paper: 'custom'", px)
        self.assertIn("btpicVersion = 1", px)
        self.assertIn("btpicVersion = 2", px)

    def test_save_version_rules(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("function resolveSaveVersion", px)
        self.assertIn("buildBtpicPayloadV1", px)
        # v1 só com 1 página: bloqueio explícito quando há mais páginas
        self.assertIn("só guarda 1 página", px)
        # adicionar página com v1 aberto converte para v2 com aviso
        self.assertIn("convertV1ToV2Notice", px)

    def test_flatten_skips_marks_by_default(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("function flattenToCanvas(opts)", px)
        self.assertIn("includeMarks", px)
        self.assertIn("if (rp.isRef && !(opts && opts.previewRaster", px)
        self.assertIn("kind === 'bleed-marks'", px)

    def test_bleed_marks_layer(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("function syncMarksLayer", px)
        self.assertIn("function drawBleedMarksOn", px)
        self.assertIn("function marksGeom", px)
        self.assertIn("Caixa de Desenho", px)
        # Numeração "Página X de Y" contando só o miolo (pageNumberLabel),
        # capa/contracapa/alerta mostram o nome em vez de número.
        self.assertIn("pageNumberLabel(state.pages.map(e => e.meta), state.activePage)", px)
        self.assertIn("function pageNumberLabel(", px)

    def test_import_layout_uniform_scale(self):
        px = self._read("ui/pixel_editor.js")
        start = px.index("function importLayoutAsLayers")
        self.assertGreaterEqual(start, 0)
        body = px[start:start + 6000]
        self.assertIn("Math.min(sx, sy)", body, "importLayoutAsLayers deve usar escala uniforme s=min(sx,sy)")
        self.assertNotIn("y * sy", body, "importLayoutAsLayers não pode ter escala vertical separada (sy)")
        self.assertIn("bleed_panel", body, "quadro com sangria (bleed_panel) não tratado")

    def test_new_controls_in_html(self):
        html = self._read("studio_ui.html")
        for cid in ("ed-paper", "ed-dpi", "ed-bleed", "ed-marks", "ed-pages-strip",
                    "ed-exp-proof", "ed-exp-dpi", "ed-exp-pdf-layout", "ed-exp-btpic-ver",
                    "ed-ruler-bottom", "ed-ruler-right", "ed-comic-preset-info"):
            self.assertIn(f'id="{cid}"', html, f"controle #{cid} ausente em studio_ui.html")
        for fn in ("edAddPage()", "edDuplicatePage()", "edDeletePage()", "edApplyPaperPreset("):
            self.assertIn(fn, html, f"ação {fn} ausente em studio_ui.html")
        # Ofício: valor canônico sem acento, rótulo com acento
        self.assertIn('<option value="Oficio">Ofício</option>', html)

    def test_pdf_sends_mm_not_px_as_points(self):
        px = self._read("ui/pixel_editor.js")
        self.assertIn("paper_mm: paperMm", px)
        self.assertIn("function pagePaperMm", px)
        self.assertIn("/api/image/export-pdf", px)
        self.assertIn("flattenAllPages", px)
        # Contrato da rota nova: layout dentro de options, name no topo,
        # páginas com width/height + paper (chave) + dpi + bleed_mm
        self.assertIn("options: { layout, include_marks: proof", px)
        self.assertIn("paper: (m.paper && m.paper !== 'custom') ? m.paper : null", px)


class TestEditorManualAndCollapsibleSections(unittest.TestCase):
    """Manual do Editor de Imagens + seções recolhíveis (papel/DPI, sangria, faixa de páginas)."""

    MANUAL = "docs/MANUAL_EDITOR_IMAGENS_PAPEL.md"
    DIAGRAM = "docs/img/18-sangria-marcacoes.svg"

    def _read(self, rel):
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            return f.read()

    def test_manual_exists_and_covers_all_new_features(self):
        path = os.path.join(ROOT, self.MANUAL)
        self.assertTrue(os.path.isfile(path), f"Manual ausente: {self.MANUAL}")
        manual = self._read(self.MANUAL)
        # Uma seção/palavra-chave por função nova do lote
        for kw in ("A3", "A4", "A5", "Ofício", "DPI", "Sangria", "Marcações",
                   "Multipágina", "Brochura", ".btpic v2", "Capa",
                   "Quadrinhos", "Página X de Y", "Caixa de Desenho"):
            self.assertIn(kw, manual, f"manual não cobre: {kw}")
        # Valores canônicos do contrato (não inventar outros no manual)
        for val in ("297", "210", "148", "216", "1240", "1754", "_brochura",
                    "_2porfolha", "_prova"):
            self.assertIn(val, manual, f"valor canônico ausente no manual: {val}")

    def test_manual_print_placeholders_are_explicit(self):
        manual = self._read(self.MANUAL)
        placeholders = re.findall(r"\[PRINT:[^\]]+\]", manual)
        self.assertGreaterEqual(len(placeholders), 7,
                                "manual deve marcar cada print pendente com [PRINT: ...]")
        # Nenhum print inventado: sem links para imagens que não existem
        for img in re.findall(r"!\[.*?\]\(([^)]+)\)", manual):
            self.assertTrue(os.path.isfile(os.path.join(ROOT, "docs", img)),
                            f"manual referencia imagem inexistente: {img}")

    def test_bleed_diagram_is_real_values(self):
        path = os.path.join(ROOT, self.DIAGRAM)
        self.assertTrue(os.path.isfile(path), f"Diagrama ausente: {self.DIAGRAM}")
        svg = self._read(self.DIAGRAM)
        for txt in ("Caixa de Desenho", "Sangria 3 mm", "Página 1 de 4",
                    "1240", "1754", "30×10 mm"):
            self.assertIn(txt, svg, f"diagrama sem o valor real: {txt}")

    def test_manual_is_linked_from_editor_ui(self):
        html = self._read("studio_ui.html")
        # Botão dentro do Editor de Imagens (ribbon) + modal de referência rápida
        self.assertIn("edOpenPaperManual()", html)
        self.assertIn('id="ed-paper-manual-modal"', html)
        self.assertIn("MANUAL_EDITOR_IMAGENS_PAPEL.md", html)
        # Também no Guia Rápido (mesmo padrão dos outros manuais)
        self.assertIn("Papel, Sangria &amp; Multipágina", html)

    def test_collapsible_sections_exist_in_html(self):
        html = self._read("studio_ui.html")
        for sec in ("ed-sec-paper", "ed-sec-bleed"):
            m = re.search(rf'<details[^>]*id="{sec}"[^>]*>', html)
            self.assertIsNotNone(m, f"seção recolhível #{sec} ausente")
            self.assertIn("open", m.group(0), f"#{sec} deve começar aberta")
        # Os controles continuam dentro das seções, com os mesmos ids
        for cid in ("ed-paper", "ed-orient", "ed-dpi", "ed-bleed", "ed-bleed-mm", "ed-marks"):
            self.assertIn(f'id="{cid}"', html, f"controle #{cid} sumiu na reorganização")
        # Faixa de páginas: botão de recolher + divs separadas de
        # ferramentas e de páginas (v1.10.16)
        self.assertIn('id="ed-pages-strip-toggle"', html)
        self.assertIn('id="ed-pages-strip-tools"', html)
        self.assertIn('id="ed-pages-strip-pages"', html)
        self.assertIn('id="ed-pages-strip"', html)
        self.assertIn('id="ed-pages-tabs"', html)
        self.assertIn('aria-expanded="true"', html)

    def test_collapsible_toggle_functions_in_js(self):
        js = self._read("ui/pixel_editor.js")
        self.assertIn("window.edTogglePagesStrip", js)
        self.assertIn("ed-pages-strip-pages", js)
        self.assertIn("ed-pages-strip-toggle", js)
        self.assertIn("collapsed", js)
        self.assertIn("aria-expanded", js)
        self.assertIn("window.edOpenPaperManual", js)
        self.assertIn("ed-paper-manual-modal", js)

    def test_new_controls_have_tooltips(self):
        html = self._read("studio_ui.html")
        # Tooltip no próprio elemento
        for cid in ("ed-paper", "ed-orient", "ed-dpi", "ed-bleed-mm",
                    "ed-pages-strip-toggle"):
            m = re.search(rf'<[^>]*id="{cid}"[^>]*title="([^"]+)"|<[^>]*title="([^"]+)"[^>]*id="{cid}"', html)
            self.assertIsNotNone(m, f"controle #{cid} sem tooltip (title)")
            tip = (m.group(1) or m.group(2) or "")
            self.assertGreaterEqual(len(tip), 15, f"tooltip de #{cid} curto demais: {tip!r}")
        # Tooltip no <label> que envolve o checkbox (padrão do projeto)
        for cid in ("ed-bleed", "ed-marks"):
            m = re.search(rf'<label[^>]*title="([^"]+)"[^>]*>\s*<input id="{cid}"', html)
            self.assertIsNotNone(m, f"controle #{cid} sem tooltip no label")
            self.assertGreaterEqual(len(m.group(1)), 15, f"tooltip de #{cid} curto demais")


class TestSymmetryUi(unittest.TestCase):
    """Simetria do Editor de Imagens: seletor de modo + toggle de guias + manual."""

    def _read(self, rel):
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            return f.read()

    def test_symmetry_mode_selector_has_all_modes(self):
        html = self._read("studio_ui.html")
        m = re.search(r'<select id="ed-sym-axis"[^>]*>(.*?)</select>', html, re.S)
        self.assertIsNotNone(m, "seletor #ed-sym-axis ausente")
        opts = re.findall(r'<option value="([^"]+)"', m.group(1))
        for mode in ("off", "vertical", "horizontal", "2", "radial"):
            self.assertIn(mode, opts, f"modo de simetria ausente no seletor: {mode}")
        # Compat: o modo antigo de ângulo livre continua oferecido
        self.assertIn("angle", opts, "modo legado 'angle' sumiu do seletor")
        # Controles antigos de espelho não foram removidos
        self.assertIn('id="ed-sym-x"', html)
        self.assertIn('id="ed-sym-y"', html)

    def test_symmetry_guides_toggle_exists(self):
        html = self._read("studio_ui.html")
        m = re.search(r'<label[^>]*title="([^"]+)"[^>]*>\s*<input id="ed-sym-guides"[^>]*>', html)
        self.assertIsNotNone(m, "toggle #ed-sym-guides ausente ou sem tooltip no label")
        self.assertGreaterEqual(len(m.group(1)), 15, "tooltip do toggle de guias curto demais")
        self.assertIn('onchange="edSetSymGuides(this.checked)"', html)
        js = self._read("ui/pixel_editor.js")
        self.assertIn("window.edSetSymGuides = function", js)
        self.assertIn("window.edSetSymAxis = function", js)

    def test_symmetry_modes_wired_in_js(self):
        js = self._read("ui/pixel_editor.js")
        self.assertIn("SYMMETRY_MODES = ['off', 'vertical', 'horizontal', 'angle', '2', 'radial']", js)
        self.assertIn("function symmetryPoints(", js)
        self.assertIn("function drawSymmetryGuides(", js)
        # Pincel/linha/forma/balde passam pela simetria
        self.assertIn("applySymmetry(x, y, (px, py) => {", js)
        self.assertIn("drawStamp(ctx, px, py, state.tool, state.size, col)", js)
        self.assertIn("symmetryOps(state.sym.mode, state.sym.angle).forEach", js)

    def test_manual_has_symmetry_section(self):
        manual = self._read("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("## 10. Simetria:", manual)
        for needle in ("Radial", "8 setores", "45°", "Mostrar guias",
                       "page.symmetry", ".btpic v1", "[PRINT:"):
            self.assertIn(needle, manual, f"manual sem: {needle}")
        self.assertIn("img/11-simetria-radial.svg", manual)
        svg = self._read("docs/img/11-simetria-radial.svg")
        self.assertIn("45", svg)
        self.assertIn("8 setores", svg)


if __name__ == "__main__":
    unittest.main()

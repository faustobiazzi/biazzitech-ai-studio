"""Testes do menu de contexto da faixa de Páginas e dos botões de
capa/contracapa/lombada (patch v1.10.18).

Regras novas do Fausto (2026-12-05):
1. Botão direito numa miniatura abre um menu de contexto com as ações
   DAQUELA página: miolo tem Abrir/Renomear/Duplicar/Apagar/Mover/
   Marcar como dupla/Juntar/Definir como capa/contracapa; capa,
   contracapa, lombada e alerta têm só o que faz sentido para elas
   (sem marcar dupla, sem mover para o miolo, sem duplicar a flag).
2. Botões 📕 Capa / 📗 Contracapa / 📏 Lombada na faixa, como o botão
   ⚠ Página de alerta: criam uma página editável como qualquer outra,
   fora da numeração "Página X de Y" e sem fazer dupla. A posição
   respeita a direção de leitura porque a ordem armazenada JÁ é a de
   leitura: capa primeiro, contracapa por último, lombada depois dela —
   nos dois modos. O mangá espelha só a folha da capa inteira
   (contracapa | lombada | capa vira capa | lombada | contracapa).
3. A lombada é uma tira estreita: largura = folhas x 0,10 mm (mínimo
   3 mm, mesma regra da capa para gráfica), altura = a da página.
   Fora da imposição da brochura (não é página de folha) e fora do
   miolo; duplicar uma página especial não herda a flag (o .btpic v2
   só admite uma capa, uma contracapa, uma lombada e um alerta).

Guarda da Junta (v1.10.15, reparada no head pelo commit 618487f8):
botão "⧉ Unir pela sangria central" na faixa e a regra CSS da
moldura vermelha transitória (.ed-page-tab-invalid-drop) — estes
testes estáticos cobrem que eles continuam no head.

Cobertura:
- Puro (Python, reading_direction.py + btpic.py): índices de capa/
  contracapa/lombada, larguras da lombada, miolo e numeração sem a
  lombada, validação da dupla com lombada, "ordem invertida" fora dos
  motivos (alinhado ao JS v1.10.13), teto de 1 capa/contracapa/lombada.
- Puro (node, espelho em ui/pixel_editor.js): pageKind, spineWidthPx,
  índices de inserção, previewSpreads com lombada (normal e brochura,
  ocidental e mangá), spreadLayout sozinho com lombada, numeração,
  pageContextMenuItems por tipo de página, reorderPagesPlan com lombada.
- Estático: botões no HTML, funções no JS, CSS da moldura vermelha,
  manual documentando (seção 16, prints 46/47).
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


def _load_css():
    with open(os.path.join(ROOT, "ui", "studio.css"), encoding="utf-8") as f:
        return f.read()


def _load_manual():
    with open(os.path.join(ROOT, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"), encoding="utf-8") as f:
        return f.read()


class TestSpinePython(unittest.TestCase):
    def test_spine_index_and_cover_indices(self):
        metas = _metas(6, {0: {"is_cover_front": True}, 4: {"is_cover_back": True},
                          5: {"is_spine": True}})
        self.assertTrue(rd.is_spine(metas[5]))
        self.assertFalse(rd.is_spine(metas[1]))
        self.assertEqual(rd.spine_index(metas), 5)
        self.assertEqual(rd.cover_front_index(metas), 0)
        self.assertEqual(rd.cover_back_index(metas), 4)
        self.assertIsNone(rd.spine_index(_metas(4)))

    def test_insert_indices(self):
        metas = _metas(4)  # só miolo
        self.assertEqual(rd.back_insert_index(metas), 4)
        self.assertEqual(rd.spine_insert_index(metas), 4)
        metas = _metas(5, {4: {"is_cover_back": True}})
        self.assertEqual(rd.back_insert_index(metas), 5)
        self.assertEqual(rd.spine_insert_index(metas), 5)
        # Com lombada no fim, a contracapa entra antes dela.
        metas = _metas(5, {3: {"is_cover_back": True}, 4: {"is_spine": True}})
        self.assertEqual(rd.back_insert_index(metas), 4)
        self.assertEqual(rd.spine_insert_index(metas), 4)
        self.assertEqual(rd.cover_insert_index(metas), 0)

    def test_spine_width_mm(self):
        self.assertEqual(rd.spine_width_mm(0), 3.0)
        self.assertEqual(rd.spine_width_mm(2), 3.0)
        self.assertEqual(rd.spine_width_mm(4), 3.0)
        self.assertEqual(rd.spine_width_mm(60), 3.0)  # 30 folhas x 0,10 = 3,0
        self.assertEqual(rd.spine_width_mm(80), 4.0)  # 40 folhas x 0,10
        self.assertEqual(rd.spine_width_mm(100), 5.0)
        self.assertEqual(rd.spine_width_mm(200), 10.0)

    def test_miolo_and_numbering_exclude_spine(self):
        metas = _metas(6, {0: {"is_cover_front": True}, 5: {"is_spine": True}})
        self.assertEqual(rd.miolo_indices(metas), [1, 2, 3, 4])
        self.assertIsNone(rd.page_number(metas, 5))
        self.assertEqual(rd.page_number_label(metas, 5), "")
        self.assertEqual(rd.page_number_label(metas, 1), "Página 1 de 4")
        self.assertEqual(rd.page_number_label(metas, 4), "Página 4 de 4")

    def test_spread_pair_with_spine_is_invalid(self):
        metas = _metas(5, {4: {"is_spine": True}})
        v = rd.spread_pair_validation(metas, 3, 4, "ocidental")
        self.assertFalse(v["valid"])
        self.assertTrue(any("lombada" in r.lower() for r in v["reasons"]))
        v = rd.spread_pair_validation(metas, 3, 4, "manga")
        self.assertFalse(v["valid"])

    def test_no_ordem_invertida_in_any_reason(self):
        # Alinhado ao JS simplificado (v1.10.13): a ordem do clique não
        # importa, o par é ordenado pela ordem do documento.
        metas = _metas(4)
        for i in range(4):
            for j in range(4):
                reasons = rd.spread_pair_basic_reasons(metas, i, j)
                self.assertFalse(any("Ordem invertida" in r for r in reasons),
                                 f"par ({i},{j}) ainda cita ordem invertida")


class TestBtpicSpecialPages(unittest.TestCase):
    def _doc(self, pages):
        return {"format": "biazzitech-pic-v2", "version": 2, "title": "t",
                "pages": [{"w": 10, "h": 10, "layers": [], **p} for p in pages]}

    def test_two_spines_invalid(self):
        doc = self._doc([{}, {"is_spine": True}, {"is_spine": True}])
        self.assertFalse(btpic.validate_btpic(doc)[0])

    def test_two_covers_invalid(self):
        self.assertFalse(btpic.validate_btpic(
            self._doc([{"is_cover_front": True}, {"is_cover_front": True}]))[0])
        self.assertFalse(btpic.validate_btpic(
            self._doc([{"is_cover_back": True}, {"is_cover_back": True}]))[0])

    def test_one_of_each_is_valid(self):
        doc = self._doc([{"is_cover_front": True}, {}, {"is_spine": True},
                         {"is_cover_back": True}, {"is_alert": True}])
        # A ordem acima é só para validar o teto: o .btpic real ordena
        # capa, miolo, contracapa, lombada; o alerta aqui é o 5º item.
        self.assertTrue(btpic.validate_btpic(doc)[0])

    def test_non_bool_spine_invalid(self):
        self.assertFalse(btpic.validate_btpic(
            self._doc([{"is_spine": "sim"}]))[0])


class TestPageContextMenuJS(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test do menu de contexto")
        js = _load_js()
        consts = []
        for name in ("PAPER_PRESETS", "DEFAULT_DPI", "SPREAD_GAP", "FIT_PAD"):
            m = re.search(r"const\s+" + name + r"\s*=\s*[^;]+;", js)
            self.assertIsNotNone(m, f"constante {name} não encontrada em pixel_editor.js")
            consts.append(m.group(0))
        fns = "\n".join((
            _extract_fn(js, "function mmToPx("),
            _extract_fn(js, "function paperPx("),
            _extract_fn(js, "function computeFit("),
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function bookletOrder("),
            _extract_fn(js, "function mioloIndices("),
            _extract_fn(js, "function coverFrontIndex("),
            _extract_fn(js, "function coverBackIndex("),
            _extract_fn(js, "function spinePageIndex("),
            _extract_fn(js, "function mioloInsertIndex("),
            _extract_fn(js, "function backInsertIndex("),
            _extract_fn(js, "function spineInsertIndex("),
            _extract_fn(js, "function spineMm("),
            _extract_fn(js, "function spineWidthPx("),
            _extract_fn(js, "function pageKind("),
            _extract_fn(js, "function pageDisplayName("),
            _extract_fn(js, "function pageNumberLabel("),
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function markedSpreadWarnings("),
            _extract_fn(js, "function wouldBreakMarkedSpread("),
            _extract_fn(js, "function reorderPagesPlan("),
            _extract_fn(js, "function previewSpreads("),
            _extract_fn(js, "function spreadLayout("),
            _extract_fn(js, "function currentPageLabel("),
            _extract_fn(js, "function pageContextMenuItems("),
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

    def test_js_page_kind(self):
        metas = self._metas_expr(5, {0: {"is_cover_front": True}, 2: {"is_spine": True},
                                    3: {"is_alert": True}, 4: {"is_cover_back": True}})
        for idx, kind in ((0, "cover"), (1, "miolo"), (2, "spine"), (3, "alert"), (4, "back")):
            self.assertEqual(self._run(f"pageKind({metas}, {idx})"), kind)

    def test_js_spine_width_px(self):
        # A4 150 dpi: 3 mm = 3/25,4*150 = 17,7 -> 18 px; 4 mm -> 24 px.
        self.assertEqual(self._run("spineWidthPx(4, 'A4', 150, 1240)"), 18)
        self.assertEqual(self._run("spineWidthPx(80, 'A4', 150, 1240)"), 24)
        self.assertEqual(self._run("spineWidthPx(100, 'A4', 300, 1240)"), 59)
        # Sem papel (pixel art livre): 1/8 da largura, mínimo 16 px.
        self.assertEqual(self._run("spineWidthPx(4, 'custom', 150, 1240)"), 155)
        self.assertEqual(self._run("spineWidthPx(4, 'custom', 150, 64)"), 16)

    def test_js_insert_indices(self):
        metas = self._metas_expr(4)
        self.assertEqual(self._run(f"backInsertIndex({metas})"), 4)
        self.assertEqual(self._run(f"spineInsertIndex({metas})"), 4)
        self.assertEqual(self._run(f"mioloInsertIndex({metas})"), 4)
        metas = self._metas_expr(5, {3: {"is_cover_back": True}, 4: {"is_spine": True}})
        self.assertEqual(self._run(f"backInsertIndex({metas})"), 4)
        self.assertEqual(self._run(f"spineInsertIndex({metas})"), 4)
        self.assertEqual(self._run(f"mioloInsertIndex({metas})"), 3)
        # Só capa: página nova do miolo entra depois dela.
        metas = self._metas_expr(1, {0: {"is_cover_front": True}})
        self.assertEqual(self._run(f"mioloInsertIndex({metas})"), 1)

    def test_js_preview_spine_is_own_unit_not_booklet(self):
        metas = self._metas_expr(5, {0: {"is_cover_front": True}, 3: {"is_cover_back": True},
                                    4: {"is_spine": True}})
        out = self._run(f"previewSpreads({metas}, 'normal', 'ocidental')")
        self.assertEqual(out["cover"], 0)
        self.assertEqual(out["back"], 3)
        self.assertEqual(out["spine"], 4)
        self.assertEqual(out["spreads"], [{"left": 1, "right": 2}])
        # Brochura: a lombada não entra na imposição (só o miolo de 2).
        out = self._run(f"previewSpreads({metas}, 'booklet', 'ocidental')")
        self.assertEqual(out["spine"], 4)
        flat = [x for s in out["spreads"] for x in (s["left"], s["right"])]
        self.assertNotIn(4, flat)
        self.assertNotIn(0, flat)  # capa também não entra na imposição
        self.assertNotIn(3, flat)  # contracapa também não
        # Mangá: a lombada continua por último, fora das duplas.
        out = self._run(f"previewSpreads({metas}, 'normal', 'manga')")
        self.assertEqual(out["spine"], 4)
        self.assertEqual(out["spreads"], [{"left": None, "right": 1}, {"left": None, "right": 2}])

    def test_js_spread_layout_spine_never_pairs(self):
        pages = "[{w:64,h:1754,is_spine:true},{w:1240,h:1754},{w:1240,h:1754}]"
        out = self._run(f"spreadLayout({pages}, 0, true, null, 'ocidental')")
        self.assertEqual(len(out["items"]), 1)
        pages2 = "[{w:1240,h:1754},{w:64,h:1754,is_spine:true},{w:1240,h:1754}]"
        out = self._run(f"spreadLayout({pages2}, 0, true, null, 'ocidental')")
        self.assertEqual(len(out["items"]), 1)

    def test_js_page_number_excludes_spine(self):
        metas = self._metas_expr(5, {0: {"is_cover_front": True}, 4: {"is_spine": True}})
        self.assertEqual(self._run(f"pageNumberLabel({metas}, 4)"), "")
        self.assertEqual(self._run(f"pageNumberLabel({metas}, 1)"), "Página 1 de 3")
        self.assertEqual(self._run(f"pageDisplayName({metas}, 4)"), "Lombada")
        self.assertEqual(self._run(f"pageDisplayName({metas}, 0)"), "Capa")

    def test_js_menu_items_miolo(self):
        ctx = ("{hasCover:false,hasBack:false,markedPartner:null,canMarkNext:true,"
               "canMarkPrev:true,canJoin:true,joined:false,canMovePrev:true,"
               "canMoveNext:true,isOnlyPage:false}")
        out = self._run(f"pageContextMenuItems('miolo', {ctx})")
        ids = [i["id"] for i in out if not i.get("sep")]
        for want in ("open", "rename", "duplicate", "delete", "move-prev", "move-next",
                     "mark-next", "mark-prev", "join", "set-cover", "set-back"):
            self.assertIn(want, ids)
        for notwant in ("unset", "recalc-spine", "unmark", "unjoin"):
            self.assertNotIn(notwant, ids)
        self.assertFalse(any(i.get("disabled") for i in out if i.get("id") == "set-cover"))

    def test_js_menu_items_cover_back_spine_alert(self):
        ctx = "{hasCover:true,hasBack:true,markedPartner:null,canMarkNext:false,canMarkPrev:false,canJoin:false,joined:false,canMovePrev:false,canMoveNext:false,isOnlyPage:false}"
        out = self._run(f"pageContextMenuItems('cover', {ctx})")
        ids = [i["id"] for i in out if not i.get("sep")]
        self.assertEqual(ids, ["open", "rename", "alt-text", "unset", "delete", "duplicate"])
        dup = [i for i in out if i.get("id") == "duplicate"][0]
        self.assertTrue(dup["disabled"])
        out = self._run(f"pageContextMenuItems('back', {ctx})")
        self.assertEqual([i["id"] for i in out if not i.get("sep")],
                         ["open", "rename", "alt-text", "unset", "delete", "duplicate"])
        out = self._run(f"pageContextMenuItems('spine', {ctx})")
        self.assertEqual([i["id"] for i in out if not i.get("sep")],
                         ["open", "rename", "alt-text", "recalc-spine", "delete", "duplicate"])
        out = self._run(f"pageContextMenuItems('alert', {ctx})")
        self.assertEqual([i["id"] for i in out if not i.get("sep")],
                         ["open", "rename", "alt-text", "delete", "duplicate"])

    def test_js_menu_set_cover_disabled_when_exists(self):
        ctx = ("{hasCover:true,hasBack:false,markedPartner:null,canMarkNext:true,"
               "canMarkPrev:true,canJoin:false,joined:false,canMovePrev:true,"
               "canMoveNext:true,isOnlyPage:false}")
        out = self._run(f"pageContextMenuItems('miolo', {ctx})")
        by_id = {i["id"]: i for i in out if i.get("id")}
        self.assertTrue(by_id["set-cover"]["disabled"])
        self.assertIn("Já existe uma capa", by_id["set-cover"]["hint"])
        self.assertFalse(by_id["set-back"]["disabled"])

    def test_js_menu_marked_partner_shows_unmark(self):
        ctx = ("{hasCover:false,hasBack:false,markedPartner:'next',canMarkNext:false,"
               "canMarkPrev:false,canJoin:true,joined:false,canMovePrev:true,"
               "canMoveNext:true,isOnlyPage:false}")
        out = self._run(f"pageContextMenuItems('miolo', {ctx})")
        ids = [i["id"] for i in out if not i.get("sep")]
        self.assertIn("unmark", ids)
        self.assertNotIn("mark-next", ids)

    def test_js_reorder_spine_blocked(self):
        metas = self._metas_expr(5, {0: {"is_cover_front": True}, 3: {"is_cover_back": True},
                                    4: {"is_spine": True}})
        # Arrastar a lombada: bloqueado.
        out = self._run(f"reorderPagesPlan({metas}, 4, 1, 'before', 4)")
        self.assertTrue(out["blocked"])
        # Miolo depois da contracapa (antes da lombada): bloqueado.
        out = self._run(f"reorderPagesPlan({metas}, 1, 3, 'after', 1)")
        self.assertTrue(out["blocked"])
        # Miolo depois da lombada: bloqueado.
        out = self._run(f"reorderPagesPlan({metas}, 1, 4, 'after', 1)")
        self.assertTrue(out["blocked"])
        # Troca normal dentro do miolo: liberada.
        out = self._run(f"reorderPagesPlan({metas}, 1, 2, 'after', 1)")
        self.assertFalse(out["blocked"])

    def test_js_mark_spine_invalid_no_ordem_invertida(self):
        metas = self._metas_expr(5, {4: {"is_spine": True}})
        for a, b in ((3, 4), (4, 3)):
            out = self._run(f"spreadPairValidation({metas}, {a}, {b}, 'ocidental')")
            self.assertFalse(out["valid"])
            self.assertFalse(any("Ordem invertida" in r for r in out["reasons"]))


class TestPageContextMenuStatic(unittest.TestCase):
    def test_html_has_cover_back_spine_buttons(self):
        html = _load_html()
        for marker in ('id="ed-cover-front-btn"', 'id="ed-cover-back-btn"',
                       'id="ed-spine-page-btn"', 'edToggleCoverFront()',
                       'edToggleCoverBack()', 'edToggleSpinePage()',
                       '📕 Capa', '📗 Contracapa', '📏 Lombada'):
            self.assertIn(marker, html)
        # Junta (v1.10.15): o botão de unir tem que estar no HTML.
        self.assertIn('id="ed-join-spread-btn"', html)
        self.assertIn("Unir pela sangria central", html)
        self.assertIn("edToggleJoinedSpread()", html)

    def test_js_cover_spine_and_menu_functions(self):
        js = _load_js()
        for marker in ("window.edToggleCoverFront = async function",
                       "window.edToggleCoverBack = async function",
                       "window.edToggleSpinePage = async function",
                       "window.edRecalcSpineWidth = function",
                       "window.edRenamePage = function",
                       "window.edSetPageAsCover = async function",
                       "window.edUnsetSpecialPage = async function",
                       "window.edMovePageBy = function",
                       "function pageContextMenuItems(",
                       "async function showPageContextMenu(",
                       "function runPageContextAction(",
                       "function closePageContextMenu(",
                       "b.oncontextmenu = ev => showPageContextMenu(ev, i)",
                       "is_spine: false",
                       "is_spine: !!meta.is_spine",
                       "is_spine: !!p.is_spine",
                       "spineWidthPx(",
                       "backInsertIndex(",
                       "spineInsertIndex(",
                       "mioloInsertIndex("):
            self.assertIn(marker, js, marker)
        # A cópia nunca herda as flags especiais.
        dup = _extract_fn(js, "window.edDuplicatePage = async function")
        for flag in ("meta.is_cover_front = false", "meta.is_cover_back = false",
                     "meta.is_alert = false", "meta.is_spine = false"):
            self.assertIn(flag, dup)
        # Brochura: a lombada fica fora da imposição na exportação.
        exp = _extract_fn(js, "window.edExportPdf = async function")
        self.assertIn("is_spine", exp)
        self.assertIn("layout === 'booklet'", exp)

    def test_css_has_invalid_drop_and_menu_separator(self):
        css = _load_css()
        self.assertIn(".ed-page-tab-invalid-drop", css)
        self.assertIn("#e53e3e", css)
        self.assertIn(".ed-page-ctx-sep", css)

    def test_manual_documents_context_menu_and_spine(self):
        manual = _load_manual()
        self.assertIn("Menu de contexto", manual)
        self.assertIn("Lombada", manual)
        self.assertIn("Definir como capa", manual)
        self.assertIn("Recalcular largura da lombada", manual)
        self.assertIn("48-menu-contexto.png", manual)
        self.assertIn("49-capa-contracapa-lombada.png", manual)
        # Junta (v1.10.15): a seção tem que estar no manual.
        self.assertIn("Junta", manual)
        self.assertIn("Unir pela sangria central", manual)
        self.assertIn("44-junta.png", manual)
        self.assertIn("45-moldura-vermelha-arraste.png", manual)


if __name__ == "__main__":
    unittest.main()

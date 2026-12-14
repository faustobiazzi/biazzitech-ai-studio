"""Testes da Junta (dupla linkada como uma só) e da moldura vermelha só
na tentativa de arrastar (patch v1.10.15).

Regra nova do Fausto (2026-12-05):
1. A moldura vermelha só aparece se tentar arrastar duas páginas linkadas
   para uma posição que quebraria elas na impressão. Parado na faixa, não
   há moldura vermelha permanente: durante a tentativa, as abas do par
   ficam vermelhas (classe .ed-page-tab-invalid-drop) com o motivo no
   tooltip, e soltar ali é BLOQUEADO (edMovePage não reordena). Soltar
   numa posição válida não tem vermelho. A paridade continua sendo a
   regra de impressão, e o par inválido continua avisado por escrito na
   exportação e na Visualizar impressão (markedSpreadWarnings).
2. "Junta" (unir pela sangria central): com a Dupla ligada e duas páginas
   no spread, o botão "⧉ Unir pela sangria central" junta as duas como
   uma tela só, sem o vão — dá para desenhar atravessando a dobra, com
   a sangria central marcada em magenta. As duas continuam separadas no
   arquivo (.btpic v2): ao desunir (ou salvar/trocar de página), cada
   lado volta para a sua página, esquerda/direita, conforme o estilo
   ocidental/mangá.

Cobertura:
- Puro (node): bleedPxOf, joinedSpreadGeometry, joinedPointToPage,
  spreadPairParityValid, wouldBreakMarkedSpread (ocidental e mangá,
  com e sem capa, par que não quebra).
- Estático: edToggleJoinedSpread/edUnjoinSpread/splitJoinedNow/
  joinLayerStacks/splitJoinedLayer, botão na faixa, renderAll sem a
  parceira achatada na Junta, buildBtpicDoc desunindo antes de salvar,
  simetria suspensa na Junta, manual documentando.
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


def _load_css():
    with open(os.path.join(ROOT, "ui", "studio.css"), encoding="utf-8") as f:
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


class TestSpreadJuntaPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da Junta")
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
            _extract_fn(js, "function wouldBreakMarkedSpread("),
            _extract_fn(js, "function reorderPagesPlan("),
            _extract_fn(js, "function bleedPxOf("),
            _extract_fn(js, "function joinedSpreadGeometry("),
            _extract_fn(js, "function joinedPointToPage("),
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

    # --- Sangria central ---
    def test_bleed_px_of(self):
        # 3 mm a 150 dpi = 3/25,4*150 ≈ 17,7 px.
        out = self._run("bleedPxOf({bleed:{enabled:true,mm:3},dpi:150})")
        self.assertAlmostEqual(out, 3 / 25.4 * 150, places=6)
        out = self._run("bleedPxOf({bleed:{enabled:false,mm:3},dpi:150})")
        self.assertEqual(out, 0)
        out = self._run("bleedPxOf({bleed:{enabled:true,mm:5},dpi:300})")
        self.assertAlmostEqual(out, 5 / 25.4 * 300, places=6)

    def test_joined_geometry_a4_with_bleed(self):
        b = 3 / 25.4 * 150
        out = self._run(f"joinedSpreadGeometry(1240, 1754, 1240, 1754, {b}, {b})")
        self.assertEqual(out["w"], 2480)
        self.assertEqual(out["h"], 1754)
        self.assertEqual(out["foldX"], 1240)
        self.assertAlmostEqual(out["centreBleed"]["x"], 1240 - b, places=6)
        self.assertAlmostEqual(out["centreBleed"]["w"], 2 * b, places=6)
        self.assertEqual(out["left"], {"x": 0, "y": 0, "w": 1240, "h": 1754})
        self.assertEqual(out["right"], {"x": 1240, "y": 0, "w": 1240, "h": 1754})

    def test_joined_geometry_different_heights_and_no_bleed(self):
        # Direita mais baixa: fica centrada na vertical; sem sangria a
        # banda central tem largura 0 (só a linha da dobra).
        out = self._run("joinedSpreadGeometry(32, 32, 32, 16, 0, 0)")
        self.assertEqual(out["w"], 64)
        self.assertEqual(out["h"], 32)
        self.assertEqual(out["foldX"], 32)
        self.assertEqual(out["centreBleed"], {"x": 32, "w": 0})
        self.assertEqual(out["left"], {"x": 0, "y": 0, "w": 32, "h": 32})
        self.assertEqual(out["right"], {"x": 32, "y": 8, "w": 32, "h": 16})

    def test_joined_point_to_page(self):
        geom = "joinedSpreadGeometry(32, 32, 32, 16, 0, 0)"
        out = self._run(f"joinedPointToPage(10, 20, {geom})")
        self.assertEqual(out, {"side": "left", "x": 10, "y": 20})
        # Do lado direito, com o deslocamento vertical da página mais baixa.
        out = self._run(f"joinedPointToPage(40, 20, {geom})")
        self.assertEqual(out, {"side": "right", "x": 8, "y": 12})
        # Na dobra (x = foldX) já é o lado direito.
        out = self._run(f"joinedPointToPage(32, 5, {geom})")
        self.assertEqual(out["side"], "right")
        self.assertEqual(out["x"], 0)

    # --- Paridade pura (só ela) ---
    def test_parity_valid_helper(self):
        metas = _metas_expr(4)
        self.assertTrue(self._run(f"spreadPairParityValid({metas}, 0, 1)")["valid"])
        out = self._run(f"spreadPairParityValid({metas}, 1, 2)")
        self.assertFalse(out["valid"])
        self.assertTrue(any("ordem ímpar" in r for r in out["reasons"]))
        # No mangá inverte: (1,2) do documento é (2,3) do miolo — válido.
        self.assertTrue(self._run(f"spreadPairParityValid({metas}, 1, 2, 'manga')")["valid"])
        out = self._run(f"spreadPairParityValid({metas}, 0, 1, 'manga')")
        self.assertFalse(out["valid"])
        # Capa não entra na paridade.
        metas_c = json.loads(_metas_expr(5))
        metas_c[0]["is_cover_front"] = True
        self.assertTrue(self._run(f"spreadPairParityValid({json.dumps(metas_c)}, 0, 1)")["valid"])

    # --- Moldura vermelha só na tentativa ---
    def test_would_break_when_pair_moves_to_odd_position(self):
        # Par (1,2) válido arrastado para depois da 3: ordem [3,1,2,4] —
        # o par cai em miolo (2,3), segunda em ordem ímpar.
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        metas[1]["spread_id"] = "sp_1"
        br = self._run(f"wouldBreakMarkedSpread({json.dumps(metas)}, [2, 0, 1, 3])")
        self.assertTrue(br["breaks"])
        self.assertEqual(len(br["pairs"]), 1)
        self.assertEqual((br["pairs"][0]["left"], br["pairs"][0]["right"]), (1, 2))
        self.assertEqual((br["pairs"][0]["oldLeft"], br["pairs"][0]["oldRight"]), (0, 1))
        self.assertTrue(any("ordem ímpar" in r for r in br["pairs"][0]["reasons"]))

    def test_would_not_break_when_pair_moves_to_even_position(self):
        # O mesmo par arrastado para depois da 4: [3,4,1,2] — segunda em
        # posição par (4): não quebra, sem moldura vermelha.
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        metas[1]["spread_id"] = "sp_1"
        br = self._run(f"wouldBreakMarkedSpread({json.dumps(metas)}, [2, 3, 0, 1])")
        self.assertFalse(br["breaks"])
        self.assertEqual(br["pairs"], [])

    def test_would_not_break_without_marked_pair(self):
        br = self._run(f"wouldBreakMarkedSpread({_metas_expr(4)}, [2, 0, 1, 3])")
        self.assertFalse(br["breaks"])

    def test_would_break_uses_new_order_with_cover(self):
        # Capa na posição 0: o miolo começa depois dela. Par (1,2) do
        # miolo arrastado para depois da 3 do miolo cai em miolo (2,3).
        metas = json.loads(_metas_expr(5))
        metas[0]["is_cover_front"] = True
        metas[1]["spread_id"] = "sp_1"
        metas[2]["spread_id"] = "sp_1"
        br = self._run(f"wouldBreakMarkedSpread({json.dumps(metas)}, [0, 3, 1, 2, 4])")
        self.assertTrue(br["breaks"])
        self.assertEqual((br["pairs"][0]["oldLeft"], br["pairs"][0]["oldRight"]), (1, 2))

    def test_would_break_in_manga_is_inverted(self):
        # No mangá, (1,2) do documento é par inválido (segunda em ordem
        # par): arrastar qualquer coisa que deixe o par ali quebra.
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        metas[1]["spread_id"] = "sp_1"
        br = self._run(f"wouldBreakMarkedSpread({json.dumps(metas)}, [0, 1, 2, 3], 'manga')")
        self.assertTrue(br["breaks"])
        # E (2,3) no mangá é válido: não quebra.
        metas2 = json.loads(_metas_expr(4))
        metas2[1]["spread_id"] = "sp_1"
        metas2[2]["spread_id"] = "sp_1"
        br2 = self._run(f"wouldBreakMarkedSpread({json.dumps(metas2)}, [0, 1, 2, 3], 'manga')")
        self.assertFalse(br2["breaks"])


class TestSpreadJuntaWiring(unittest.TestCase):
    def test_join_button_in_html(self):
        html = _load_html()
        self.assertIn('id="ed-join-spread-btn"', html)
        self.assertIn("Unir pela sangria central", html)
        self.assertIn("edToggleJoinedSpread", html)

    def test_join_and_split_functions_exist(self):
        js = _load_js()
        for name in ("edToggleJoinedSpread", "edUnjoinSpread", "splitJoinedNow",
                     "joinLayerStacks", "splitJoinedLayer", "joinedSpreadItems",
                     "syncJoinButton", "drawJoinedCentreBleed", "payloadFromLayers",
                     "loadLayerObjects", "canvasHasPixels"):
            self.assertIn(name, js, name)
        fn = _extract_fn(js, "window.edToggleJoinedSpread = async function")
        self.assertIn("joinedSpreadItems", fn)
        self.assertIn("joinLayerStacks", fn)
        self.assertIn("state.joined = true", fn)
        fn = _extract_fn(js, "window.edUnjoinSpread = async function")
        self.assertIn("splitJoinedNow", fn)
        self.assertIn("loadPageEntry", fn)
        fn = _extract_fn(js, "function splitJoinedNow(")
        self.assertIn("payloadFromLayers", fn)
        self.assertIn("state.joined = false", fn)

    def test_render_does_not_draw_flattened_partner_when_joined(self):
        js = _load_js()
        fn = _extract_fn(js, "function renderAll(")
        self.assertIn("!state.joined", fn)
        self.assertIn("drawJoinedCentreBleed", fn)
        self.assertIn("drawSpreadPartner", fn)

    def test_save_and_switch_unjoin_first(self):
        js = _load_js()
        fn = _extract_fn(js, "function buildBtpicDoc(")
        self.assertIn("splitJoinedNow", fn)
        fn = _extract_fn(js, "window.edSwitchPage = async function")
        self.assertIn("edUnjoinSpread", fn)
        fn = _extract_fn(js, "async function flattenAllPages(")
        self.assertIn("edUnjoinSpread", fn)
        fn = _extract_fn(js, "window.edMovePage = function")
        self.assertIn("state.joined", fn)

    def test_symmetry_suspended_when_joined(self):
        js = _load_js()
        fn = _extract_fn(js, "function mirrorShapePoint(")
        self.assertIn("state.joined", fn)
        fn = _extract_fn(js, "function drawSymmetryGuides(")
        self.assertIn("state.joined", fn)

    def test_drag_red_frame_only_on_attempt(self):
        js = _load_js()
        drag = _extract_fn(js, "function startPageDrag(")
        self.assertIn("ed-page-tab-invalid-drop", drag)
        self.assertIn("wouldBreakMarkedSpread", drag)
        move = _extract_fn(js, "window.edMovePage = function")
        self.assertIn("wouldBreakMarkedSpread", move)
        self.assertIn("Não dá para soltar aqui", move)
        css = _load_css()
        self.assertIn(".ed-page-tab-invalid-drop", css)
        self.assertIn("#e53e3e", css)
        # E a faixa, parada, não pinta vermelho permanente.
        strip = _extract_fn(js, "function renderPagesStrip(")
        self.assertNotIn("#e53e3e", strip)

    def test_manual_documents_junta_and_drag_red_frame(self):
        manual = _load_manual()
        self.assertIn("Junta", manual)
        self.assertIn("sangria central", manual.lower())
        self.assertIn("Unir pela sangria central", manual)
        self.assertIn("moldura vermelha", manual.lower())
        self.assertIn("só aparece", manual.lower())


if __name__ == "__main__":
    unittest.main()

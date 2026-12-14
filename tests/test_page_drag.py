"""Testes de arrastar páginas na faixa de Páginas do Editor de Imagens.

Arrastar uma miniatura reordena as páginas do documento, com o mesmo
comportamento de arrastar das layers (startLayerDrag): limiar de 5 px,
indicador visual de onde vai soltar (antes/depois da aba), rolagem
automática perto das bordas e o clique depois do arraste não troca de
página. A ordem é a do .btpic v2 (state.pages na ordem do arquivo), por
isso a prévia, a exportação, a numeração "Página X de Y" e o rótulo da
página ativa acompanham o arraste.

Regras (reorderPagesPlan, puro):
- Arrastar uma página marcada como dupla fixa puxa as duas juntas, na
  mesma ordem interna, sem separar.
- Soltar no meio de outro par marcado não o separa: cai antes ou depois
  do par inteiro.
- Capa/contracapa não saem do lugar de capa: arrastar a capa para o meio
  do miolo é bloqueado, e o miolo não pode cair antes da capa nem depois
  da contracapa (as capas não se separam).
- A paridade da dupla marcada não bloqueia o arraste: se a nova posição
  deixar a segunda página em ordem ímpar, o par fica com a moldura
  arraste que quebraria a paridade é bloqueado, com a moldura vermelha
  só durante a tentativa (wouldBreakMarkedSpread) e
  o edMovePage avisa na barra de status.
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


class TestPageDragPure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test do arrastar páginas")
        js = _load_js()
        fns = "\n".join((
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function mioloIndices("),
            _extract_fn(js, "function spreadPairPartner("),
            _extract_fn(js, "function markedSpreadPairs("),
            _extract_fn(js, "function spreadPairBasicValidation("),
            _extract_fn(js, "function spreadPairParityValid("),
            _extract_fn(js, "function spreadPairValidation("),
            _extract_fn(js, "function wouldBreakMarkedSpread("),
            _extract_fn(js, "function markedSpreadWarnings("),
            _extract_fn(js, "function reorderPagesPlan("),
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

    def _reordered_metas(self, metas, plan):
        return [metas[i] for i in plan["order"]]

    def test_drag_single_page_after(self):
        # Página 1 arrastada para depois da 3: [2,3,1,4].
        out = self._run(f"reorderPagesPlan({_metas_expr(4)}, 0, 2, 'after', 0)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [1, 2, 0, 3])
        self.assertEqual(out["movedUnit"], [0])
        self.assertEqual(out["active"], 2)  # a ativa (página 1) foi junto

    def test_drag_single_page_before(self):
        # Página 4 arrastada para antes da 1: [4,1,2,3].
        out = self._run(f"reorderPagesPlan({_metas_expr(4)}, 3, 0, 'before', 3)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [3, 0, 1, 2])
        self.assertEqual(out["active"], 0)

    def test_drag_single_page_active_follows_other_pages(self):
        # Ativa é a 3 (índice 2), arrasta a 1 para depois da 3: a ativa vai para 2.
        out = self._run(f"reorderPagesPlan({_metas_expr(4)}, 0, 2, 'after', 2)")
        self.assertEqual(out["order"], [1, 2, 0, 3])
        self.assertEqual(out["active"], 1)

    def test_drop_on_own_tab_is_noop(self):
        out = self._run(f"reorderPagesPlan({_metas_expr(4)}, 1, 1, 'after', 1)")
        self.assertFalse(out["blocked"])
        self.assertEqual(out["order"], [0, 1, 2, 3])
        self.assertEqual(out["movedUnit"], [])
        self.assertEqual(out["active"], 1)

    def test_drag_marked_pair_moves_both_together(self):
        # Dupla fixa (1,2): arrastar a página 2 (índice 1) para depois da 4
        # puxa as duas juntas, na mesma ordem: [3,4,1,2].
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        metas[1]["spread_id"] = "sp_1"
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 1, 3, 'after', 1)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [2, 3, 0, 1])
        self.assertEqual(out["movedUnit"], [0, 1])
        self.assertEqual(out["active"], 3)  # a ativa (página 2) foi com o par
        # O par continua adjacente na nova ordem (posições 3 e 4).
        moved = self._reordered_metas(metas, out)
        self.assertEqual([moved[2].get("spread_id"), moved[3].get("spread_id")], ["sp_1", "sp_1"])

    def test_drag_pair_by_right_member_keeps_internal_order(self):
        # Arrastar pela página da direita do par também mantém (esquerda, direita).
        metas = json.loads(_metas_expr(4))
        metas[2]["spread_id"] = "sp_1"
        metas[3]["spread_id"] = "sp_1"
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 3, 0, 'before', 3)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [2, 3, 0, 1])
        self.assertEqual(out["movedUnit"], [2, 3])

    def test_drop_single_page_in_middle_of_pair_does_not_split_it(self):
        # Par (2,3): soltar a página 1 depois da 3 (membro da direita) cai
        # depois do par inteiro — [2,3,1,4] — e o par continua junto.
        metas = json.loads(_metas_expr(4))
        metas[1]["spread_id"] = "sp_1"
        metas[2]["spread_id"] = "sp_1"
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 0, 2, 'after', 0)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [1, 2, 0, 3])
        moved = self._reordered_metas(metas, out)
        self.assertEqual([moved[0].get("spread_id"), moved[1].get("spread_id")], ["sp_1", "sp_1"])
        # Soltar a página 4 antes da 2 (membro da esquerda) cai antes do par.
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 3, 1, 'before', 3)")
        self.assertEqual(out["order"], [0, 3, 1, 2])
        moved = self._reordered_metas(metas, out)
        self.assertEqual([moved[2].get("spread_id"), moved[3].get("spread_id")], ["sp_1", "sp_1"])

    def test_drop_pair_in_middle_of_another_pair_does_not_split_it(self):
        # Dois pares: A (1,2) e B (3,4). Arrastar B para antes da 1 cai antes
        # do par A inteiro — [3,4,1,2] — sem separar A.
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_a"
        metas[1]["spread_id"] = "sp_a"
        metas[2]["spread_id"] = "sp_b"
        metas[3]["spread_id"] = "sp_b"
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 3, 0, 'before', 3)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [2, 3, 0, 1])
        moved = self._reordered_metas(metas, out)
        self.assertEqual([m.get("spread_id") for m in moved], ["sp_b", "sp_b", "sp_a", "sp_a"])

    def test_cover_cannot_be_dragged(self):
        metas = json.loads(_metas_expr(5))
        metas[0]["is_cover_front"] = True
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 0, 2, 'after', 0)")
        self.assertTrue(out["blocked"])
        self.assertIn("capa", out["reason"].lower())
        self.assertEqual(out["order"], [0, 1, 2, 3, 4])

    def test_back_cover_cannot_be_dragged(self):
        metas = json.loads(_metas_expr(5))
        metas[4]["is_cover_back"] = True
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 4, 1, 'before', 4)")
        self.assertTrue(out["blocked"])
        self.assertIn("capa", out["reason"].lower())

    def test_miolo_cannot_drop_before_cover(self):
        metas = json.loads(_metas_expr(5))
        metas[0]["is_cover_front"] = True
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 2, 0, 'before', 2)")
        self.assertTrue(out["blocked"])
        self.assertIn("capa", out["reason"].lower())
        # ...mas pode ir para depois da capa, dentro do miolo.
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 3, 1, 'after', 3)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [0, 1, 3, 2, 4])

    def test_miolo_cannot_drop_after_back_cover(self):
        metas = json.loads(_metas_expr(5))
        metas[4]["is_cover_back"] = True
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 1, 4, 'after', 1)")
        self.assertTrue(out["blocked"])
        self.assertIn("contracapa", out["reason"].lower())
        # ...mas pode ir para antes da contracapa, dentro do miolo.
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 1, 3, 'after', 1)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [0, 2, 3, 1, 4])

    def test_reorder_breaking_parity_marks_pair_invalid_red_frame(self):
        # Par válido (1,2) arrastado para depois da 3: [3,1,2,4] — o par
        # cai em miolo (2,3), a segunda em ordem ímpar (3) e sairia
        # sozinha. A moldura vermelha é SÓ na tentativa: o plano em si
        # continua devolvendo a ordem, mas wouldBreakMarkedSpread acusa
        # a quebra — e é isso que pinta as abas de vermelho durante o
        # arraste e bloqueia o soltar (edMovePage).
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        metas[1]["spread_id"] = "sp_1"
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 0, 2, 'after', 0)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [2, 0, 1, 3])
        moved = self._reordered_metas(metas, out)
        # Na nova ordem o par está nas posições 2 e 3 do miolo (índices 1 e 2).
        v = self._run(f"spreadPairValidation({json.dumps(moved)}, 1, 2)")
        self.assertFalse(v["valid"])
        self.assertTrue(any("ordem ímpar" in r for r in v["reasons"]), v["reasons"])
        w = self._run(f"markedSpreadWarnings({json.dumps(moved)})")
        self.assertEqual(len(w), 1)
        self.assertEqual((w[0]["left"], w[0]["right"]), (1, 2))
        br = self._run(f"wouldBreakMarkedSpread({json.dumps(metas)}, {json.dumps(out['order'])})")
        self.assertTrue(br["breaks"])
        self.assertEqual(len(br["pairs"]), 1)
        self.assertEqual((br["pairs"][0]["oldLeft"], br["pairs"][0]["oldRight"]), (0, 1))
        self.assertTrue(any("ordem ímpar" in r for r in br["pairs"][0]["reasons"]))
        # A mesma ordem hipotética válida não quebra nada.
        br_ok = self._run(f"wouldBreakMarkedSpread({json.dumps(metas)}, [0, 1, 2, 3])")
        self.assertFalse(br_ok["breaks"])
        self.assertEqual(br_ok["pairs"], [])

    def test_reorder_keeping_parity_valid(self):
        # O mesmo par (1,2) arrastado para depois da 4: [3,4,1,2] no miolo —
        # segunda em posição par (4): continua válido, sem aviso.
        metas = json.loads(_metas_expr(4))
        metas[0]["spread_id"] = "sp_1"
        metas[1]["spread_id"] = "sp_1"
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 0, 3, 'after', 0)")
        self.assertEqual(out["order"], [2, 3, 0, 1])
        moved = self._reordered_metas(metas, out)
        w = self._run(f"markedSpreadWarnings({json.dumps(moved)})")
        self.assertEqual(w, [])

    def test_reorder_with_cover_keeps_miolo_parity_count(self):
        # Capa na posição 0: o miolo começa depois dela. Par (1,2) do miolo
        # arrastado para depois da 3 do miolo cai em miolo (2,3) — segunda
        # em ordem ímpar — e a validação acusa.
        metas = json.loads(_metas_expr(5))
        metas[0]["is_cover_front"] = True
        metas[1]["spread_id"] = "sp_1"
        metas[2]["spread_id"] = "sp_1"
        out = self._run(f"reorderPagesPlan({json.dumps(metas)}, 1, 3, 'after', 1)")
        self.assertFalse(out["blocked"], out["reason"])
        self.assertEqual(out["order"], [0, 3, 1, 2, 4])
        moved = self._reordered_metas(metas, out)
        w = self._run(f"markedSpreadWarnings({json.dumps(moved)})")
        self.assertEqual(len(w), 1)
        self.assertTrue(any("ordem ímpar" in r for r in w[0]["reasons"]), w[0]["reasons"])


class TestPageDragWiring(unittest.TestCase):
    def test_tabs_use_pointer_drag_like_layers(self):
        js = _load_js()
        fn = _extract_fn(js, "function renderPagesStrip(")
        self.assertIn("startPageDrag", fn)
        self.assertIn("onpointerdown", fn)
        self.assertIn("ed-page-drag", fn)
        self.assertIn("dataset.idx", fn)
        # O DnD HTML5 antigo saiu: sem draggable/ondragstart/ondrop na faixa.
        self.assertNotIn("ondragstart", fn)
        self.assertNotIn("ondrop", fn)
        self.assertNotIn("dataTransfer", fn)
        # Título explica que arrastar uma dupla puxa as duas, e que a capa não arrasta.
        self.assertIn("puxa as duas juntas", fn)
        self.assertIn("não dá para arrastar para o miolo", fn)

    def test_start_page_drag_mirrors_layer_drag(self):
        js = _load_js()
        fn = _extract_fn(js, "function startPageDrag(")
        self.assertIn("ed-page-drag", fn)  # alça no toque, como .ed-layer-drag
        self.assertIn("drop-before", fn)
        self.assertIn("drop-after", fn)
        self.assertIn("ed-page-dragging", fn)
        self.assertIn("scrollLeft", fn)  # rolagem automática na horizontal
        self.assertIn("elementFromPoint", fn)
        self.assertIn("edMovePage", fn)
        # O clique depois do arraste não troca de página.
        self.assertIn("stopPropagation", fn)

    def test_ed_move_page_uses_plan_and_blocks_breaking_drop(self):
        js = _load_js()
        fn = _extract_fn(js, "window.edMovePage = function")
        self.assertIn("reorderPagesPlan", fn)
        self.assertIn("renderPagesStrip", fn)
        self.assertIn("wouldBreakMarkedSpread", fn)
        self.assertIn("blocked", fn)
        self.assertIn("movida junta", fn)
        # Soltar que quebraria a paridade não reordena: volta antes de
        # mexer nas páginas, com o aviso na barra de status.
        self.assertIn("Não dá para soltar aqui", fn)
        # E a faixa não pinta moldura vermelha permanente depois do
        # arraste: o vermelho é só durante a tentativa (startPageDrag).
        strip = _extract_fn(js, "function renderPagesStrip(")
        self.assertNotIn("#e53e3e", strip)

    def test_drop_indicator_styles(self):
        css = _load_css()
        self.assertIn(".ed-page-tab.drop-before", css)
        self.assertIn(".ed-page-tab.drop-after", css)
        self.assertIn(".ed-page-tab.dragging", css)
        self.assertIn("body.ed-page-dragging", css)
        self.assertIn(".ed-page-drag", css)

    def test_manual_documents_page_drag(self):
        manual = _load_manual()
        self.assertIn("puxa as duas juntas", manual)
        self.assertIn("não separa", manual)
        self.assertIn("Capa", manual)
        self.assertIn("arrastar", manual.lower())


if __name__ == "__main__":
    unittest.main()

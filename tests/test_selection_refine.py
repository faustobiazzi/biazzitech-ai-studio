#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 1.3: seleção refinável + máscara rápida (editor de imagens).

Lógica pura no node sobre plano alfa em forma conhecida
(expandir/contrair/feather/refinar borda, selecionar por cor
contíguo/solto/combinar, véu da máscara rápida e round-trip
seleção<->máscara, contorno, bbox/recorte) e fiação do editor
(painel sob demanda, Q, pincel/balde/gradiente/Delete limitados
pelo alfa, máscara de camada/ajuste da seleção, undo da seleção
com copy-on-write, arrastar/flip/girar a seleção raster).
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests"))
import _env  # noqa: F401


def load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def extract_fn(js, marker):
    start = js.index(marker)
    brace = js.index("{", start)
    depth = 0
    for i in range(brace, len(js)):
        if js[i] == "{":
            depth += 1
        elif js[i] == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(marker)


def run_node(js_body):
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node ausente")
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False,
                                     encoding="utf-8") as f:
        f.write(js_body)
        path = f.name
    try:
        out = subprocess.run([node, path], capture_output=True, text=True,
                             encoding="utf-8", timeout=30)
        if out.returncode != 0:
            raise AssertionError(out.stderr)
        return json.loads(out.stdout)
    finally:
        os.unlink(path)


PURE_FNS = (
    "function maskValue",
    "function selAlphaBbox", "function selCropAlpha",
    "function selSlideExtreme", "function selMorphAlpha",
    "function selBoxBlurAlpha", "function selFeatherAlpha",
    "function selRefineAlpha", "function selInvertAlpha",
    "function selCombineAlpha", "function selColorAlpha",
    "function selAlphaFromMaskRgba", "function selQuickOverlayRgba",
    "function selEdgeAlpha",
)


class TestPureSelectionOps(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        js = load("ui/pixel_editor.js")
        fns = "\n".join(extract_fn(js, m) for m in PURE_FNS)
        cls.r = run_node(fns + r"""
        // Forma conhecida: retângulo 10x10 (x 10..19, y 10..19) em 40x40.
        const W = 40, H = 40;
        const rect = new Uint8ClampedArray(W * H);
        for (let y = 10; y < 20; y++)
          for (let x = 10; x < 20; x++) rect[y * W + x] = 255;
        const at = (a, x, y) => a[y * W + x];
        const count = a => a.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
        const full = a => a.reduce((n, v) => n + (v === 255 ? 1 : 0), 0);

        const exp2 = selMorphAlpha(rect, W, H, 2);
        const con2 = selMorphAlpha(rect, W, H, -2);
        const conBig = selMorphAlpha(rect, W, H, -6);
        const fea = selFeatherAlpha(rect, W, H, 4);
        const ref = selRefineAlpha(fea, W, H, { smooth: 0, contrast: 100, shift: 0 });
        const inv = selInvertAlpha(rect);

        // Cor: fundo azul, quadrado vermelho contíguo + 1 vermelho solto longe.
        const rgba = new Uint8ClampedArray(W * H * 4);
        for (let p = 0; p < W * H; p++) {
          rgba[p * 4 + 2] = 255; rgba[p * 4 + 3] = 255;
        }
        for (let y = 5; y < 10; y++) for (let x = 5; x < 10; x++) {
          const i = (y * W + x) * 4;
          rgba[i] = 255; rgba[i + 2] = 0;
        }
        let i = (30 * W + 30) * 4;
        rgba[i] = 250; rgba[i + 2] = 0;
        const contig = selColorAlpha(rgba, W, H, 7, 7, 24 * 3, true);
        const loose = selColorAlpha(rgba, W, H, 7, 7, 24 * 3, false);
        const bySeed = selColorAlpha(rgba, W, H, 0, 0, 24 * 3, true, [255, 0, 0, 255]);
        const tol0 = selColorAlpha(rgba, W, H, 7, 7, 0, false);
        const added = selCombineAlpha(rect, contig, 'add');
        const sub = selCombineAlpha(added, contig, 'subtract');
        const inter = selCombineAlpha(rect, exp2, 'intersect');

        // Round-trip máscara rápida: plano -> canvas cinza (branco, alfa=v)
        // -> plano de volta é exato; véu vermelho é o complementar.
        const plane = new Uint8ClampedArray([0, 64, 128, 200, 255]);
        const gray = new Uint8ClampedArray(plane.length * 4);
        plane.forEach((v, p) => {
          gray[p * 4] = 255; gray[p * 4 + 1] = 255;
          gray[p * 4 + 2] = 255; gray[p * 4 + 3] = v;
        });
        const back = selAlphaFromMaskRgba(gray);
        const veil = selQuickOverlayRgba(plane);
        const edge = selEdgeAlpha(rect, W, H);

        console.log(JSON.stringify({
          expBbox: selAlphaBbox(exp2, W, H),
          expCount: count(exp2), expCorner: at(exp2, 8, 8),
          expFar: at(exp2, 7, 15),
          conBbox: selAlphaBbox(con2, W, H), conCount: count(con2),
          conBigEmpty: selAlphaBbox(conBig, W, H),
          feaCenter: at(fea, 15, 15), feaEdgeIn: at(fea, 10, 15),
          feaEdgeOut: at(fea, 9, 15), feaFar: at(fea, 2, 15),
          feaPartial: fea.some(v => v > 0 && v < 255),
          refSharper: Math.abs(at(ref, 10, 15) - 128) > Math.abs(at(fea, 10, 15) - 128),
          invIn: at(inv, 15, 15), invOut: at(inv, 0, 0),
          contigCount: count(contig), looseCount: count(loose),
          bySeedCount: count(bySeed), tol0Count: count(tol0),
          addedCount: count(added), subBackToRect: count(sub) === count(rect),
          interCount: count(inter),
          roundTrip: Array.from(back),
          veilAlphas: [veil[3], veil[7], veil[11], veil[15], veil[19]],
          veilRed: veil[0],
          edgeCount: count(edge), edgeCorner: at(edge, 10, 10),
          edgeCenter: at(edge, 15, 15),
          bboxRect: selAlphaBbox(rect, W, H),
          cropSum: selCropAlpha(rect, W, { x: 10, y: 10, w: 10, h: 10 })
            .reduce((n, v) => n + v, 0),
          fullRect: full(rect),
        }));
        """)

    def test_expand_contract_known_shape(self):
        r = self.r
        self.assertEqual(r["expBbox"], {"x": 8, "y": 8, "w": 14, "h": 14})
        self.assertEqual(r["expCount"], 14 * 14)
        self.assertEqual(r["expCorner"], 255)  # diagonal cresce igual
        self.assertEqual(r["expFar"], 0)
        self.assertEqual(r["conBbox"], {"x": 12, "y": 12, "w": 6, "h": 6})
        self.assertEqual(r["conCount"], 36)
        self.assertIsNone(r["conBigEmpty"])

    def test_feather_and_refine(self):
        r = self.r
        self.assertGreaterEqual(r["feaCenter"], 230)  # retângulo de 10px, raio 4: centro cede um pouco
        self.assertTrue(0 < r["feaEdgeOut"] < r["feaEdgeIn"] < 255)
        self.assertEqual(r["feaFar"], 0)
        self.assertTrue(r["feaPartial"])
        self.assertTrue(r["refSharper"])

    def test_invert_and_combine(self):
        r = self.r
        self.assertEqual((r["invIn"], r["invOut"]), (0, 255))
        self.assertEqual(r["addedCount"], 100 + 25)
        self.assertTrue(r["subBackToRect"])
        self.assertEqual(r["interCount"], 100)

    def test_select_by_color(self):
        r = self.r
        self.assertEqual(r["contigCount"], 25)   # só o quadrado ligado
        self.assertEqual(r["looseCount"], 26)    # + o pixel solto parecido
        self.assertEqual(r["bySeedCount"], 26)   # cor atual = modo solto
        self.assertEqual(r["tol0Count"], 25)     # tolerância 0 = cor exata

    def test_quick_mask_round_trip_and_veil(self):
        r = self.r
        self.assertEqual(r["roundTrip"], [0, 64, 128, 200, 255])
        self.assertEqual(r["veilRed"], 255)
        # vermelho proporcional ao NÃO selecionado (0.55 de teto)
        self.assertEqual(r["veilAlphas"][0], 140)
        self.assertEqual(r["veilAlphas"][-1], 0)
        self.assertTrue(r["veilAlphas"][1] > r["veilAlphas"][2] >
                        r["veilAlphas"][3] > 0)

    def test_edge_bbox_crop(self):
        r = self.r
        self.assertEqual(r["edgeCount"], 36)  # perímetro do 10x10
        self.assertEqual(r["edgeCorner"], 255)
        self.assertEqual(r["edgeCenter"], 0)
        self.assertEqual(r["bboxRect"], {"x": 10, "y": 10, "w": 10, "h": 10})
        self.assertEqual(r["cropSum"], 100 * 255)
        self.assertEqual(r["fullRect"], 100)


class TestSelectionWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")

    def test_panel_and_entry_points(self):
        self.assertIn("edOpenSelectionRefine()", self.html)
        for marker in ("window.edOpenSelectionRefine", "window.edExpandSelection",
                       "window.edContractSelection", "window.edFeatherSelection",
                       "window.edRefineSelectionEdge", "window.edSelectByCurrentColor",
                       "window.edArmSelectByColor", "window.edToggleQuickMask",
                       "window.edClearSelection", "ed-sel-refine-modal",
                       "Máscara rápida (Q)", "Selecionar por cor"):
            self.assertIn(marker, self.js)
        # Q alterna a máscara rápida; Esc sai dela / cancela o clique de cor
        self.assertIn("e.key.toLowerCase() === 'q'", self.js)
        self.assertIn("state.selColorPick = null", self.js)
        # menu de contexto do palco também oferece
        self.assertIn("Refinar Seleção… (expandir/feather/cor)", self.js)

    def test_ops_only_on_bbox(self):
        # applySelPlaneOp recorta bbox+folga e grava só o recorte
        self.assertIn("const crop = selCropAlpha(plane, state.w, box);", self.js)
        self.assertIn("g.putImageData(img, box.x, box.y);", self.js)
        self.assertIn("applySelPlaneOp(n, (a, w, h) => selMorphAlpha(a, w, h, n)",
                      self.js)

    def test_consumers_use_alpha(self):
        js = self.js
        # máscara de camada da seleção: alfa exato (feather vira cinza)
        self.assertIn("g.drawImage(selC, 0, 0);", js)
        # ajuste mascarado pela seleção (checkbox no seletor)
        self.assertIn("maskFromSelection", js)
        self.assertIn("Mascarar pela seleção atual", js)
        # balde limitado + mistura proporcional ao feather
        self.assertIn("const selPlane = (!quickMaskOn() && hasSelection())", js)
        self.assertIn("selPlane[p] < 255", js)
        # gradiente e Delete compõem pelo alfa raster
        self.assertIn("tg2.drawImage(state.selMask, 0, 0);", js)
        self.assertIn("tctx.drawImage(state.selMask, 0, 0);", js)
        # pincel limitado pelo recorte da ponta
        self.assertIn("tg.drawImage(state.selMask, px - r, py - r", js)
        # copiar/cortar extraem pelo alfa e apagam proporcional
        self.assertIn("tctx.drawImage(state.selMask, bb.x, bb.y", js)
        self.assertIn("l.ctx.drawImage(state.selMask, 0, 0);", js)

    def test_quick_mask_painting(self):
        js = self.js
        self.assertIn("state.editTarget = 'quickmask';", js)
        self.assertIn("branco inclui, preto/borracha exclui", js)
        # simetria na pintura da máscara rápida (mesmo applySymmetry)
        self.assertIn("drawStamp(qctx, px, py, remove ? 'eraser' : 'brush'", js)
        # véu vermelho no palco + HUD
        self.assertIn("selectionOverlayCanvas()", js)
        self.assertIn("máscara rápida (Q sai)", js)
        # balde/varinha não pintam a máscara rápida em silêncio
        self.assertIn("balde/varinha não pintam a seleção", js)

    def test_undo_selection_copy_on_write(self):
        js = self.js
        self.assertIn("selMask: state.selMask || null,", js)
        self.assertIn("quickMask: quickMaskOn(),", js)
        self.assertIn("state.selMaskShared = true; // COW", js)
        self.assertIn("function ensureSelMaskWritable()", js)
        # inverter/limpar registram undo
        self.assertIn("window.edClearSelection = function () {\n    if (!hasSelection()) return;\n    pushUndo();", js)

    def test_new_selection_clears_raster_and_transforms(self):
        js = self.js
        # retângulo/laço/Ctrl+A novos substituem o raster
        self.assertGreaterEqual(js.count("state.selMask = null; touchSelMask();"), 5)
        # arrastar, virar e girar levam a seleção raster junto
        self.assertIn("origSelMask: state.selMask || null,", js)
        self.assertIn("sg.drawImage(state.selMask, 0, 0);", js)
        # tamanho de página divergente descarta seleção velha
        self.assertIn("state.selMask.width !== state.w", js)


if __name__ == "__main__":
    unittest.main()

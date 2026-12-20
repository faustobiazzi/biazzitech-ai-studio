#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 5.2: liquify e deformação (editor de imagens).

Lógica pura no node (campo de deslocamento com teto de células,
empurrar/inchar/murchar/girar/reconstruir conferem, congelado não
mexe, congelado nasce da máscara da 1.1 sem mutá-la, malha gera o
mesmo campo, job em faixas com cancelar sem gravar nem mutar a
entrada, prévia reduzida com deslocamento escalado, seleção/máscara
limitam a mistura) e fiação do editor (painel sob demanda sem
toolbar nova, um undo no aplicar, cancelar intacto).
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
                             encoding="utf-8", timeout=60)
        if out.returncode != 0:
            raise AssertionError(out.stderr)
        return json.loads(out.stdout)
    finally:
        os.unlink(path)


PURE_FNS = (
    "function maskValue", "function clampNum",
    "function liquifyFieldScale", "function createLiquifyField",
    "function liquifyFieldBytes", "function liquifyFalloff",
    "function liquifyFieldMoved", "function liquifyResetField",
    "function liquifySetFrozenFromMask", "function liquifyBrush",
    "function liquifySampleDisp", "function createLiquifyMesh",
    "function liquifyMeshMoved", "function liquifyMeshPoint",
    "function liquifyBakeMesh", "function createLiquifyJob",
    "function applyLiquifyRgba", "function layerContextMenuItems",
)


class TestLiquifyPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        start = cls.js.index("const LIQUIFY_FIELD_MAX_CELLS")
        end = cls.js.index("function liquifyFieldScale")
        consts = cls.js[start:end]
        fns = "\n".join(extract_fn(cls.js, m) for m in PURE_FNS)
        cls.r = run_node(consts + fns + r"""
const mk = (w, h, fn) => {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const [r, g, b, al] = fn(x, y);
    a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = al;
  }
  return a;
};
const W = 64, H = 64;
const grad = mk(W, H, (x, y) => [x * 4, y * 4, 0, 255]);
const px = (a, x, y) => [...a.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];

// Campo zerado é identidade; teto de células numa página A4/300dpi.
const idField = createLiquifyField(W, H);
const identity = px(applyLiquifyRgba(grad, W, H, idField), 32, 32);
const big = createLiquifyField(2480, 3508);
const small = createLiquifyField(100, 80);

// Empurrar: conteúdo anda na direção do arrasto (amostra de trás).
const pushF = createLiquifyField(W, H);
const pushRect = liquifyBrush(pushF, 'push', 32, 32, 20,
  {dragX: 10, dragY: 0, strength: 1});
const pushOut = applyLiquifyRgba(grad, W, H, pushF);
const pushNoDrag = liquifyBrush(createLiquifyField(W, H), 'push',
  32, 32, 20, {dragX: 0, dragY: 0, strength: 1});

// Inchar amostra mais perto do centro; murchar, mais longe.
const bloatF = createLiquifyField(W, H);
liquifyBrush(bloatF, 'bloat', 32, 32, 20, {strength: 1});
const puckerF = createLiquifyField(W, H);
liquifyBrush(puckerF, 'pucker', 32, 32, 20, {strength: 1});

// Girar: sentidos opostos deslocam para lados opostos; o centro
// não anda.
const twirlF = createLiquifyField(W, H);
liquifyBrush(twirlF, 'twirl', 32, 32, 20, {strength: 1, dir: 1});
const twirlBackF = createLiquifyField(W, H);
liquifyBrush(twirlBackF, 'twirl', 32, 32, 20, {strength: 1, dir: -1});

// Reconstruir puxa o campo de volta a zero; reset zera tudo.
const recF = createLiquifyField(W, H);
liquifyBrush(recF, 'push', 32, 32, 20, {dragX: 10, strength: 1});
const beforeRec = liquifyFieldMoved(recF);
for (let i = 0; i < 30; i++) {
  liquifyBrush(recF, 'reconstruct', 32, 32, 20, {strength: 1});
}
const afterRec = liquifyFieldMoved(recF);
const recCenter = Math.abs(recF.dx[32 * W + 32]);
liquifyResetField(recF, false);

// Congelado não mexe (nem reconstruir atravessa); descongelar libera.
const frozenF = createLiquifyField(W, H);
frozenF.frozen.fill(255);
const frozenBrush = liquifyBrush(frozenF, 'push', 32, 32, 20,
  {dragX: 10, strength: 1});
const frozenMoved = liquifyFieldMoved(frozenF);
liquifyBrush(frozenF, 'thaw', 32, 32, 20, {strength: 1});
const thawedCenter = frozenF.frozen[32 * W + 32];
liquifyBrush(frozenF, 'push', 32, 32, 20, {dragX: 10, strength: 1});
const afterThawMoved = liquifyFieldMoved(frozenF);
// Congelar pinta o plano; força zero não muda nada.
const freezeF = createLiquifyField(W, H);
liquifyBrush(freezeF, 'freeze', 32, 32, 10, {strength: 1});
const frozenCenter = freezeF.frozen[32 * W + 32];
const zeroStrength = liquifyBrush(createLiquifyField(W, H), 'bloat',
  32, 32, 20, {strength: 0});

// Congelado nasce da máscara (preto oculta = congelado), sem mutá-la.
const maskRgba = mk(W, H, x => x < 32 ? [0, 0, 0, 255] : [255, 255, 255, 255]);
const maskCopy = new Uint8ClampedArray(maskRgba);
const maskF = createLiquifyField(W, H);
liquifySetFrozenFromMask(maskF, maskRgba, W, H);

// Malha: ponto central arrastado gera campo; canto fixo fica;
// congelado segura a malha; endireitar (offsets zero) zera.
const mesh = createLiquifyMesh(5, 5);
mesh.offsets[(2 * 5 + 2) * 2] = 16;
const meshF = createLiquifyField(W, H);
liquifyBakeMesh(mesh, meshF);
const meshOut = px(applyLiquifyRgba(grad, W, H, meshF), 32, 32);
const meshFrozenF = createLiquifyField(W, H);
meshFrozenF.frozen.fill(255);
liquifyBakeMesh(mesh, meshFrozenF);
const meshFlatF = createLiquifyField(W, H);
liquifyBakeMesh(createLiquifyMesh(5, 5), meshFlatF);

// Cancelar: job parcial e onProgress=false devolvem null e a
// entrada fica intacta.
const srcCopy = new Uint8ClampedArray(grad);
const job = createLiquifyJob(grad, W, H, pushF);
job.step();
job.cancel();
const cancelResult = job.result();
const progressCancel = applyLiquifyRgba(grad, W, H, pushF,
  {onProgress: () => false});
const inputIntact = grad.every((v, i) => v === srcCopy[i]);

// Seleção/máscara limitam a mistura: fora fica o original exato,
// feather mistura pela metade.
const sel = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 32; x < W; x++) sel[y * W + x] = 255;
sel[32 * W + 40] = 128;
const selOut = applyLiquifyRgba(grad, W, H, pushF, {selectionAlpha: sel});
const maskOut = applyLiquifyRgba(grad, W, H, pushF, {maskRgba});

// Prévia reduzida: ratio escala o deslocamento junto (metade da
// resolução, metade do empurrão em px da prévia).
const prevSrc = mk(32, 32, (x, y) => [x * 8, y * 8, 0, 255]);
const prevOut = applyLiquifyRgba(prevSrc, 32, 32, pushF, {ratio: 0.5});
const prevCenter = prevOut[(16 * 32 + 16) * 4];

// Retângulo sujo + buffer reutilizável: só o retângulo muda.
const outBuf = new Uint8ClampedArray(grad);
applyLiquifyRgba(grad, W, H, pushF,
  {out: outBuf, rect: {x0: 30, y0: 30, x1: 34, y1: 34}});
const rectOutside = px(outBuf, 10, 10);
const rectInside = px(outBuf, 32, 32);

// Fora da camada é transparente (não estica a borda): empurrar
// tudo para a direita esvazia a esquerda.
const shiftF = createLiquifyField(W, H);
shiftF.dx.fill(-40);
const shiftOut = applyLiquifyRgba(grad, W, H, shiftF);

// Menu de contexto: liquify presente, desabilitado sem canLiquify.
const menuRaster = layerContextMenuItems(
  {idx: 0, count: 2, kind: 'raster', canLiquify: true})
  .filter(i => i.id).map(i => i.id);
const menuVector = layerContextMenuItems(
  {idx: 0, count: 2, kind: 'vector', canLiquify: false})
  .find(i => i.id === 'liquify');

console.log(JSON.stringify({
  tools: Object.keys(LIQUIFY_TOOLS),
  identity,
  bigCells: big.fw * big.fh, bigBytes: liquifyFieldBytes(big),
  cap: LIQUIFY_FIELD_MAX_CELLS, smallScale: small.scale,
  falloff: [liquifyFalloff(0), liquifyFalloff(0.5), liquifyFalloff(1)],
  pushRect, pushCenter: px(pushOut, 32, 32), pushNoDrag,
  bloatDisp: bloatF.dx[32 * W + 42], puckerDisp: puckerF.dx[32 * W + 42],
  twirlDisp: [twirlF.dx[32 * W + 42], twirlF.dy[32 * W + 42],
              twirlF.dx[32 * W + 32]],
  twirlBackDy: twirlBackF.dy[32 * W + 42],
  beforeRec, afterRec, recCenter, resetMoved: liquifyFieldMoved(recF),
  frozenBrush, frozenMoved, thawedCenter, afterThawMoved,
  frozenCenter, zeroStrength,
  maskFrozenLeft: maskF.frozen[32 * W + 8],
  maskFrozenRight: maskF.frozen[32 * W + 56],
  maskIntact: maskRgba.every((v, i) => v === maskCopy[i]),
  meshDispCenter: meshF.dx[32 * W + 32], meshDispCorner: meshF.dx[0],
  meshOut, meshFrozenMoved: liquifyFieldMoved(meshFrozenF),
  meshFlatMoved: liquifyFieldMoved(meshFlatF),
  meshMoved: liquifyMeshMoved(mesh),
  cancelResult, progressCancel, inputIntact,
  selOutside: px(selOut, 20, 32), selInside: px(selOut, 44, 32),
  selFeather: px(selOut, 40, 32),
  maskLimited: px(maskOut, 20, 32),
  prevCenter, rectOutside, rectInside,
  shiftAlpha: px(shiftOut, 4, 32)[3],
  menuRaster, menuVectorDisabled: !!(menuVector && menuVector.disabled),
}));
""")

    def test_field_cap_and_identity(self):
        r = self.r
        self.assertEqual(r["tools"], ["push", "bloat", "pucker", "twirl",
                                      "reconstruct", "freeze", "thaw"])
        self.assertEqual(r["identity"], [128, 128, 0, 255])
        self.assertLessEqual(r["bigCells"], r["cap"])
        # 9 bytes/célula no teto: ~18 MB mesmo em A4 a 300 dpi.
        self.assertLessEqual(r["bigBytes"], r["cap"] * 9)
        self.assertEqual(r["smallScale"], 1)
        self.assertEqual(r["falloff"], [1, 0.5, 0])

    def test_brush_tools(self):
        r = self.r
        self.assertIsNotNone(r["pushRect"])
        # Empurrou p/ direita: o centro amostra de trás (vermelho menor).
        self.assertLess(r["pushCenter"][0], 128)
        self.assertIsNone(r["pushNoDrag"])
        self.assertLess(r["bloatDisp"], 0)    # inchar: amostra p/ centro
        self.assertGreater(r["puckerDisp"], 0)  # murchar: p/ fora
        self.assertNotEqual(r["twirlDisp"][1], 0)
        self.assertEqual(r["twirlDisp"][2], 0)  # centro do giro parado
        self.assertLess(r["twirlDisp"][1] * r["twirlBackDy"], 0)
        self.assertGreater(r["beforeRec"], 9)
        # Centro zera; a borda do pincel (falloff→0) é o resíduo lento.
        self.assertLess(r["recCenter"], 0.001)
        self.assertLess(r["afterRec"], 0.5)
        self.assertEqual(r["resetMoved"], 0)
        self.assertIsNone(r["zeroStrength"])

    def test_freeze_thaw_and_mask(self):
        r = self.r
        self.assertIsNone(r["frozenBrush"])  # congelado não mexe
        self.assertEqual(r["frozenMoved"], 0)
        self.assertLess(r["thawedCenter"], 255)
        self.assertGreater(r["afterThawMoved"], 0)
        self.assertGreater(r["frozenCenter"], 100)
        self.assertEqual(r["maskFrozenLeft"], 255)   # máscara preta congela
        self.assertEqual(r["maskFrozenRight"], 0)    # branca libera
        self.assertTrue(r["maskIntact"])             # máscara não mutada

    def test_mesh(self):
        r = self.r
        self.assertLess(r["meshDispCenter"], -14)
        self.assertEqual(r["meshDispCorner"], 0)
        self.assertLess(r["meshOut"][0], 128)
        self.assertEqual(r["meshFrozenMoved"], 0)  # gelo segura a malha
        self.assertEqual(r["meshFlatMoved"], 0)
        self.assertEqual(r["meshMoved"], 16)

    def test_job_cancel_selection_preview(self):
        r = self.r
        self.assertIsNone(r["cancelResult"])
        self.assertIsNone(r["progressCancel"])
        self.assertTrue(r["inputIntact"])
        self.assertEqual(r["selOutside"], [80, 128, 0, 255])  # original
        self.assertNotEqual(r["selInside"][0], 176)
        # Feather 128: entre o original (160) e o deformado cheio.
        self.assertLess(r["selFeather"][0], 160)
        self.assertGreater(r["selFeather"][0], 100)
        self.assertEqual(r["maskLimited"], [80, 128, 0, 255])
        self.assertLess(r["prevCenter"], 128)  # prévia também deforma
        self.assertEqual(r["rectOutside"], [40, 40, 0, 255])
        self.assertLess(r["rectInside"][0], 128)
        self.assertEqual(r["shiftAlpha"], 0)  # fora da camada: transparente
        self.assertIn("liquify", r["menuRaster"])
        self.assertTrue(r["menuVectorDisabled"])


class TestLiquifyWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.css = load("ui/studio.css")

    def test_panel_on_demand_no_new_toolbar(self):
        js, html, css = self.js, self.html, self.css
        self.assertIn("window.edOpenLiquify", js)
        self.assertIn("function openLiquifyDialog(idx)", js)
        self.assertIn("add(efeitos, '🫠 Liquify'", js)          # ações da camada
        self.assertIn("case 'liquify':", js)          # menu de contexto
        self.assertIn("canLiquify: !!filterApplyTarget(l)", js)
        # Entrada no modal Filtros & Cores existente, sem ribbon nova.
        overlay = html[html.index('id="ed-filters-overlay"'):]
        overlay = overlay[:overlay.index("<!-- SUB-ABA")]
        self.assertIn("edOpenLiquify()", overlay)
        ribbon = html[html.index('id="ed-rib-colors"'):]
        ribbon = ribbon[:ribbon.index('id="ed-rib-transform"')]
        self.assertNotIn("edOpenLiquify", ribbon)
        self.assertIn(".ed-liquify-overlay", css)
        self.assertIn("touch-action: none", css)

    def test_apply_one_undo_cancel_intact(self):
        js = self.js
        # Prévia reduzida ao vivo, aplicar cheio em faixas c/ progresso.
        self.assertIn("const previewScale = filterPreviewScale(state.w, state.h);",
                      js)
        self.assertIn("createLiquifyJob(inputData, state.w, state.h,", js)
        self.assertIn("progressLabel.textContent = 'Aplicando deformação… '",
                      js)
        self.assertIn("Aplicação cancelada — nada foi gravado, camada intacta",
                      js)
        self.assertIn("Liquify cancelado — camada intacta", js)
        # Um undo só, depois do job concluir; seleção/máscara limitam.
        dialog = js[js.index("function openLiquifyDialog"):]
        dialog = dialog[:dialog.index("function showLayerContextMenu")]
        self.assertEqual(dialog.count("pushUndo()"), 1)
        self.assertIn("selectionAlphaPlane()", dialog)
        self.assertIn("scaledMaskRgba(layer, state.w, state.h)", dialog)
        # Congelado nasce da máscara da 1.1 e o gelo é compartilhado
        # entre pincel e malha; segurar parado continua a ferramenta.
        self.assertIn("liquifySetFrozenFromMask(field, mr, field.fw, field.fh)",
                      dialog)
        self.assertIn("meshField.frozen = field.frozen", dialog)
        self.assertIn("Segurar parado continua", dialog)
        self.assertIn("LIQUIFY_FIELD_MAX_CELLS = 2000000", js)
        # Camada editável/vinculada recusa com explicação, sem fingir.
        self.assertIn("não leva liquify direto", js)


if __name__ == "__main__":
    unittest.main()

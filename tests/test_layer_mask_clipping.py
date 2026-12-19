#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 1.1: máscara de camada + clipping mask (editor de imagens).

Lógica pura no node (valor da máscara, aplicar/inverter, plano de
clipping, teto do cache, itens do menu), fiação do editor (persistência
.btpic, undo/duplicar/mesclar, pintar na máscara, render/flatten),
PSD import preservando máscara/clipping editáveis e export gravando
canal -2 + byte de clipping (round-trip), validação .btpic.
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
import btpic
import psd_decode
import psd_export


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


class TestMaskPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        fns = "\n".join(extract_fn(cls.js, m) for m in (
            "function maskValue", "function applyMaskToRgba",
            "function invertMaskRgba", "function clipBasePlan",
            "function maskCacheEvictions", "function layerContextMenuItems"))
        cls.r = run_node(fns + """
const rgba = new Uint8ClampedArray([255,0,0,255, 0,255,0,200, 0,0,255,100, 9,9,9,255]);
const mask = new Uint8ClampedArray([255,255,255,255, 0,0,0,255, 128,128,128,255, 255,255,255,0]);
const applied = applyMaskToRgba(rgba, mask);
const inverted = invertMaskRgba(mask);
const plan = clipBasePlan([
  {clipToBelow:false}, {clipToBelow:true}, {clipToBelow:true},
  {clipToBelow:false}, {clipToBelow:true},
  {isGroup:true}, {clipToBelow:true}, {clipToBelow:true}]);
const planBottom = clipBasePlan([{clipToBelow:true}, {clipToBelow:true}]);
const evictPx = maskCacheEvictions(
  [{key:'a',px:30},{key:'b',px:30},{key:'c',px:30}], 40, 16, 'c');
const evictCount = maskCacheEvictions(
  [{key:'a',px:1},{key:'b',px:1},{key:'c',px:1}], 1000, 2, 'c');
const evictKeep = maskCacheEvictions([{key:'a',px:999}], 40, 16, 'a');
const base = {idx:1,count:3,kind:'raster',visible:true,canMergeDown:true,
  visibleCount:3,linkedCount:0,canMask:true,hasSelection:false,canClip:true};
const ids = items => items.filter(i => !i.sep).map(i => i.id);
const dis = (items, id) => items.find(i => i.id === id).disabled;
const noMask = layerContextMenuItems(base);
const withMask = layerContextMenuItems({...base, hasMask:true, maskEnabled:true,
  hasSelection:true, clipToBelow:true});
const noClip = layerContextMenuItems({...base, canClip:false, clipHint:'x'});
console.log(JSON.stringify({
  values: [maskValue(255,255,255,255), maskValue(0,0,0,255),
           maskValue(128,128,128,255), maskValue(255,255,255,0),
           maskValue(255,0,0,255)],
  appliedAlpha: [applied[3], applied[7], applied[11], applied[15]],
  appliedRgb: [applied[0], applied[4], applied[8]],
  inverted: [...inverted],
  plan, planBottom, evictPx, evictCount, evictKeep,
  noMask: ids(noMask), withMask: ids(withMask),
  selDisabled: dis(noMask, 'mask-add-selection'),
  clipDisabled: dis(noClip, 'clip-toggle'),
  clipOffEnabled: !dis(withMask, 'clip-toggle'),
}));
""")

    def test_mask_value(self):
        v = self.r["values"]
        self.assertEqual(v[:4], [255, 0, 128, 0])  # branco/preto/cinza/borracha
        self.assertTrue(50 < v[4] < 60)  # vermelho = luminância parcial

    def test_apply_and_invert(self):
        self.assertEqual(self.r["appliedAlpha"], [255, 0, 50, 0])
        self.assertEqual(self.r["appliedRgb"], [255, 0, 0])  # RGB intacto
        inv = self.r["inverted"]
        self.assertEqual(inv[0:4], [0, 0, 0, 255])
        self.assertEqual(inv[4:8], [255, 255, 255, 255])
        self.assertEqual(inv[8], 127)
        self.assertEqual(inv[12:16], [255, 255, 255, 255])  # transparente->branco

    def test_clip_plan_sequential_group(self):
        # base 0, recortadas 1-2; base 3, recortada 4; pasta quebra;
        # 6 sem base vira base de 7.
        self.assertEqual(self.r["plan"], [-1, 0, 0, -1, 3, -1, -1, 6])
        self.assertEqual(self.r["planBottom"], [-1, 0])

    def test_cache_cap(self):
        self.assertEqual(self.r["evictPx"], ["a", "b"])
        self.assertEqual(self.r["evictCount"], ["a"])
        self.assertEqual(self.r["evictKeep"], [])  # uma gigante sozinha fica

    def test_menu_items(self):
        for wanted in ("mask-add-white", "mask-add-black",
                       "mask-add-selection", "mask-add-selection-inverted",
                       "clip-toggle"):
            self.assertIn(wanted, self.r["noMask"])
        for wanted in ("mask-edit-toggle", "mask-view-toggle",
                       "mask-toggle-enabled", "mask-invert", "mask-apply",
                       "mask-discard", "clip-toggle"):
            self.assertIn(wanted, self.r["withMask"])
        self.assertNotIn("mask-add-white", self.r["withMask"])
        self.assertTrue(self.r["selDisabled"])
        self.assertTrue(self.r["clipDisabled"])
        self.assertTrue(self.r["clipOffEnabled"])


class TestEditorWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.css = load("ui/studio.css")

    def test_persistence_roundtrip_fields(self):
        # serializa e carrega; arquivo antigo sem os campos abre igual
        self.assertIn("mask_data_url: l.mask ? l.mask.canvas.toDataURL", self.js)
        self.assertIn("clipToBelow: !!l.clipToBelow", self.js)
        self.assertIn("maskEnabled: l.mask ? l.mask.enabled !== false : true", self.js)
        self.assertIn("if (ld.mask_data_url && !nl.isGroup)", self.js)
        self.assertIn("attachMask(nl, mc, ld.maskEnabled !== false)", self.js)
        self.assertIn("if (ld.clipToBelow) nl.clipToBelow = true", self.js)

    def test_undo_duplicate_merge_delete(self):
        # snapshot (undo/redo) e duplicar copiam máscara+clipping
        self.assertGreaterEqual(self.js.count("cloneMaskInto(l, copy)"), 1)
        self.assertIn("cloneMaskInto(src, copy)", self.js)
        # mesclar queima máscara/recorte da de cima, mantém a da base
        self.assertIn("styledCanvas(top,", self.js)
        self.assertIn("base ? clippedCanvas(l, base) : maskedCanvas(l)", self.js)
        # aplicar/descartar/excluir limpam alvo de edição e vista
        self.assertIn("window.edApplyLayerMask", self.js)
        self.assertIn("window.edDiscardLayerMask", self.js)
        self.assertIn("if (state.maskViewLayerId === l.id) state.maskViewLayerId = null", self.js)

    def test_painting_mask_reuses_tools(self):
        self.assertIn("paintStrokePoint(editTargetCtx(l), sp0.x, sp0.y, col)", self.js)  # sp0 = ponto estabilizado (2.1)
        self.assertIn("paintStrokePoint(editTargetCtx(l), x, y, col)", self.js)
        self.assertIn("floodAction(fx, fy, eraseMode, editTargetCtx(curLayer()))", self.js)
        self.assertIn("const ctx = editTargetCtx(l);", self.js)  # gradiente
        # simetria marca retângulo sujo (cache parcial durante o traço)
        self.assertIn("markLayerDirtyRect(l, px, py", self.js)
        # ferramenta incompatível não pinta a camada por engano
        self.assertIn("Editando a máscara: use pincel, borracha, spray, balde ou gradiente", self.js)
        # texto com máscara não rasteriza ao pintar a máscara
        self.assertIn("!editingMask(l) && !textLayerGuard(l)", self.js)

    def test_render_flatten_clip_and_mask_view(self):
        self.assertIn("styledCanvas(l,", self.js)
        self.assertIn("clipPlan[idx] >= 0 ? state.layers[clipPlan[idx]] : null", self.js)
        self.assertIn("Base oculta: a recortada some junto", self.js)
        self.assertIn("state.maskViewLayerId", self.js)
        self.assertIn("editando a máscara", self.js)  # HUD claro
        # payload da página parceira (spread) também compõe máscara/clip
        self.assertIn("applyMaskToRgba(img.data, mt.getContext('2d')", self.js)

    def test_thumbnail_and_shortcut(self):
        self.assertIn("ed-layer-mask-thumb", self.js)
        self.assertIn("if (e.altKey) { window.edToggleMaskView(i); return; }", self.js)
        self.assertIn("if (e.shiftKey) { window.edToggleMaskEnabled(i); return; }", self.js)
        self.assertIn("e.ctrlKey && e.altKey && e.key.toLowerCase() === 'g'", self.js)
        self.assertIn(".ed-layer-mask-thumb.editing", self.css)
        self.assertIn(".ed-layer-row.ed-layer-clipped", self.css)

    def test_cache_cap_constants(self):
        self.assertIn("MASK_CACHE_MAX_PX = 40000000", self.js)
        self.assertIn("MASK_CACHE_MAX_ENTRIES = 16", self.js)
        self.assertIn("registerMaskCache('m:' + l.id", self.js)
        self.assertIn("registerMaskCache('c:' + l.id", self.js)

    def test_create_modes(self):
        for mode in ("'white'", "'black'", "'selection'", "'selection-inverted'"):
            self.assertIn(mode, self.js)
        self.assertIn("window.edAddLayerMask = function (mode, idx)", self.js)


class TestPsdMaskClip(unittest.TestCase):
    def test_export_import_roundtrip(self):
        w, h = 4, 2
        red = b"\xff\x00\x00\xff" * (w * h)
        blue = b"\x00\x00\xff\xff" * (w * h)
        mask = bytes([255, 128, 0, 255] * h)
        layers = [
            {"name": "Base", "opacity": 1.0, "visible": True,
             "blend": "source-over", "rgba": red},
            {"name": "Recortada", "opacity": 1.0, "visible": True,
             "blend": "source-over", "rgba": blue, "mask": mask,
             "mask_enabled": False, "clip_to_below": True},
        ]
        psd = psd_export.export_psd(w, h, layers, red)
        doc = psd_decode.decode_psd_layers(psd)
        base, top = doc["layers"]
        self.assertIsNone(base["mask"])
        self.assertFalse(base["clip_to_below"])
        self.assertEqual(top["mask"], mask)
        self.assertFalse(top["mask_enabled"])
        self.assertTrue(top["clip_to_below"])
        # alfa da camada intacto: máscara não foi queimada
        self.assertEqual(bytes(top["rgba"][3::4]), b"\xff" * (w * h))

    def test_import_mask_rect_default_invert_disabled_clipping(self):
        import test_psd_layers_search as H
        w, h = 4, 2
        full = bytes([0, 255, 0, 255] * (w * h))
        base = H._rgb_layer("Base", (0, 0, h, w), full)
        # máscara 2x1 deslocada, default 0, invertida+desativada (flags 4|2)
        chans = []
        for c, cid in enumerate((0, 1, 2, -1)):
            plane = bytes(full[i * 4 + c] for i in range(w * h))
            chans.append((cid, H._channel(plane, w, h)))
        chans.append((-2, H._channel(bytes([0, 255]), 2, 1)))
        top = H._layer("Topo", (0, 0, h, w), chans, clipping=1,
                       mask=((0, 1, 1, 3), 0, 6))
        doc = psd_decode.decode_psd_layers(H._psd(w, h, [base, top]))
        lyr = doc["layers"][1]
        self.assertTrue(lyr["clip_to_below"])
        self.assertFalse(lyr["mask_enabled"])
        # default invertido: 255 fora do rect; dentro: 0->255, 255->0
        self.assertEqual(list(lyr["mask"][:4]), [255, 255, 0, 255])
        self.assertEqual(list(lyr["mask"][4:]), [255, 255, 255, 255])

    def test_server_btpic_carries_mask_and_clip(self):
        import studio_server as srv
        w, h = 2, 2
        red = b"\xff\x00\x00\xff" * (w * h)
        psd = psd_export.export_psd(w, h, [
            {"name": "Base", "rgba": red},
            {"name": "Topo", "rgba": red, "mask": bytes([255, 0, 128, 255]),
             "clip_to_below": True},
        ], red)
        doc, warnings = srv._psd_layered_btpic(psd)
        self.assertIsNotNone(doc)
        top = doc["layers"][1]
        self.assertTrue(top["clipToBelow"])
        self.assertTrue(top["maskEnabled"])
        self.assertTrue(top["mask_data_url"].startswith("data:image/png;base64,"))
        self.assertIsNone(doc["layers"][0]["mask_data_url"])


class TestBtpicValidateMask(unittest.TestCase):
    def test_old_and_new_and_invalid(self):
        old = {"format": "biazzitech-pic-v1", "w": 2, "h": 2,
               "layers": [{"name": "A", "data_url": ""}]}
        self.assertEqual(btpic.validate_btpic(old), (True, ""))
        new = {"format": "biazzitech-pic-v2", "version": 2, "pages": [
            {"w": 2, "h": 2, "paper": "custom", "layers": [
                {"name": "A", "clipToBelow": True, "maskEnabled": False,
                 "mask_data_url": "data:image/png;base64,x"}]}]}
        self.assertEqual(btpic.validate_btpic(new), (True, ""))
        bad = {"format": "biazzitech-pic-v1", "w": 2, "h": 2,
               "layers": [{"name": "A", "clipToBelow": "sim"}]}
        ok, err = btpic.validate_btpic(bad)
        self.assertFalse(ok)
        self.assertIn("clipToBelow", err)
        bad2 = {"format": "biazzitech-pic-v1", "w": 2, "h": 2,
                "layers": [{"name": "A", "mask_data_url": 42}]}
        self.assertFalse(btpic.validate_btpic(bad2)[0])


if __name__ == "__main__":
    unittest.main()

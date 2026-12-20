#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Menu de contexto das camadas (imagem + vídeo) e miniatura da página.

Fausto (2026-12-18): botão direito na camada com opções aplicáveis —
propriedades, subir uma/duas/trazer p/ frente, descer/enviar p/ trás,
editar texto só em texto — nos dois editores; e a miniatura da página
exibindo o raster tal como no preview (inclusive texto PSD ainda não
editado), sem re-render divergente nem miniatura velha após editar.
"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
import pathlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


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
        out = subprocess.run([node, path], capture_output=True, text=True, encoding="utf-8",
                             timeout=30)
        if out.returncode != 0:
            raise AssertionError(out.stderr)
        return json.loads(out.stdout)
    finally:
        os.unlink(path)


class TestImageLayerMenuPure(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        blend_consts = cls.js[cls.js.index("const BLEND_MODES"):
                              cls.js.index("function layerNeedsPixelComposite")]
        fns = blend_consts + "\n" + "\n".join(extract_fn(cls.js, m) for m in (
            "function clampNum", "function layerKindOf",
            "function layerMovePlan", "function applyLayerProperties",
            "function layerContextMenuItems"))
        cls.result = run_node(fns + """
const ids = items => items.filter(i => !i.sep).map(i => i.id);
const dis = (items, id) => items.find(i => i.id === id).disabled;
const base = {idx:1,count:4,kind:'raster',visible:true,canMergeDown:true,
  visibleCount:3,linkedCount:0,hasGroupAbove:false};
const raster = layerContextMenuItems(base);
const text = layerContextMenuItems({...base,kind:'text'});
const psd = layerContextMenuItems({...base,hasPsdText:true});
const group = layerContextMenuItems({...base,kind:'group',idx:3,childCount:2});
const marks = layerContextMenuItems({...base,kind:'marks'});
const top = layerContextMenuItems({...base,idx:3});
const bottom = layerContextMenuItems({...base,idx:0});
const l = {name:'A',visible:true,opacity:1,blend:'source-over',linked:false,isRef:false,groupId:''};
const changed = applyLayerProperties(l,{name:' B ',visible:false,opacity:1.7,blend:'multiply',linked:true,groupId:'g1'});
const unchanged = applyLayerProperties(l,{name:'B',visible:false,opacity:1,blend:'multiply',linked:true,groupId:'g1'});
console.log(JSON.stringify({
  raster: ids(raster), text: ids(text), psd: ids(psd),
  group: ids(group), marks: ids(marks),
  mergeLinkedDisabled: dis(raster,'merge-linked'),
  topUpDisabled: dis(top,'up1') && dis(top,'front'),
  bottomDownDisabled: dis(bottom,'down1') && dis(bottom,'back'),
  up1: layerMovePlan(4,[1],1), up2: layerMovePlan(4,[1],2),
  front: layerMovePlan(4,[1],'front'), down2: layerMovePlan(4,[2],-2),
  back: layerMovePlan(4,[2],'back'),
  groupBlock: layerMovePlan(5,[1,2,3],1),
  groupFront: layerMovePlan(5,[0,1,2],'front'),
  atLimit: layerMovePlan(4,[3],1),
  changed, unchanged, layer: l,
}));
""")

    def test_items_by_kind(self):
        r = self.result
        self.assertNotIn("edit-text", r["raster"])
        self.assertIn("edit-text", r["text"])
        self.assertIn("rasterize-text", r["text"])
        self.assertIn("recover-text", r["psd"])
        self.assertIn("delete-group-keep", r["group"])
        self.assertIn("delete-group-all", r["group"])
        self.assertNotIn("merge-down", r["group"])
        self.assertEqual(r["marks"], ["toggle-visible", "properties", "delete"])
        for wanted in ("properties", "up1", "up2", "front", "down1",
                       "down2", "back", "duplicate", "rename", "delete"):
            self.assertIn(wanted, r["raster"])

    def test_disabled_states(self):
        r = self.result
        self.assertTrue(r["mergeLinkedDisabled"])
        self.assertTrue(r["topUpDisabled"])
        self.assertTrue(r["bottomDownDisabled"])

    def test_move_plan(self):
        r = self.result
        self.assertEqual(r["up1"]["order"], [0, 2, 1, 3])
        self.assertEqual(r["up2"]["order"], [0, 2, 3, 1])
        self.assertEqual(r["front"]["order"], [0, 2, 3, 1])
        self.assertEqual(r["down2"]["order"], [2, 0, 1, 3])
        self.assertEqual(r["back"]["order"], [2, 0, 1, 3])
        self.assertEqual(r["groupBlock"]["order"], [0, 4, 1, 2, 3])
        self.assertEqual(r["groupFront"]["order"], [3, 4, 0, 1, 2])
        self.assertIsNone(r["atLimit"])

    def test_properties_apply_and_noop(self):
        r = self.result
        self.assertTrue(r["changed"])
        self.assertFalse(r["unchanged"])
        self.assertEqual(r["layer"]["name"], "B")
        self.assertEqual(r["layer"]["opacity"], 1)
        self.assertEqual(r["layer"]["groupId"], "g1")


class TestImageLayerMenuWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")

    def test_contextmenu_and_keyboard(self):
        self.assertIn("row.oncontextmenu = e => showLayerContextMenu(e, i);", self.js)
        self.assertIn("e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')", self.js)
        self.assertIn("menu.setAttribute('role', 'menu')", self.js)
        self.assertIn("b.setAttribute('role', 'menuitem')", self.js)
        for key in ("ArrowDown", "ArrowUp", "Home", "End"):
            self.assertIn(f"ev.key === '{key}'", self.js)
        self.assertIn("closeLayerContextMenu(true)", self.js)

    def test_properties_dialog(self):
        self.assertIn("function openLayerPropertiesDialog", self.js)
        self.assertIn("aria-modal", self.js)
        self.assertIn("ed-lp-cancel", self.js)
        self.assertIn("ed-lp-apply", self.js)


class TestPageThumbMatchesPreview(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")

    def test_thumb_uses_preview_raster_without_smoothing(self):
        self.assertIn("flattenToCanvas({ previewRaster: true })", self.js)
        seg = self.js[self.js.index("function pageThumbDataUrl"):]
        seg = seg[:seg.index("\n  }", seg.index("toDataURL")) + 4]
        self.assertIn("g.imageSmoothingEnabled = false;", seg)
        # texto PSD não editado: o canvas da camada (raster original) é
        # composto; nenhum re-render de texto no caminho da miniatura
        self.assertNotIn("renderTextLayer", seg)
        self.assertNotIn("textData", seg)

    def test_flatten_preview_includes_ref_guide_not_marks(self):
        self.assertIn("opts.previewRaster && l.kind !== 'bleed-marks'", self.js)
        self.assertIn("!l.exportable && !(opts && opts.previewRaster)", self.js)

    def test_thumb_not_stale_after_visual_edits(self):
        # olho/opacidade/blend/painel marcam dirty; renderAll agenda refresh
        self.assertIn("l.visible = !l.visible; state._thumbDirty = true;", self.js)
        self.assertIn("function scheduleThumbRefresh", self.js)
        self.assertIn("scheduleThumbRefresh();", self.js)
        seg = self.js[self.js.index("function renderPagesStrip"):]
        self.assertIn("e.thumb = pageThumbDataUrl();", seg)


class TestVideoLayerMenu(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/video_studio.js")
        fns = "\n".join(extract_fn(cls.js, m) for m in (
            "function vidLayerMoveTarget", "function applyVidLayerProperties"))
        cls.result = run_node(fns + """
const noGuide = () => false;
const guide0 = j => j === 0;
const l = {name:'A',visible:true,locked:false,opacity:100,blend:'source-over'};
const changed = applyVidLayerProperties(l,{name:'B',locked:true,opacity:250,blend:'screen'});
const unchanged = applyVidLayerProperties(l,{name:'B',locked:true,opacity:100,blend:'screen'});
console.log(JSON.stringify({
  up2: vidLayerMoveTarget(1,5,2,noGuide),
  front: vidLayerMoveTarget(1,5,'front',noGuide),
  backOverGuide: vidLayerMoveTarget(2,5,'back',guide0),
  downOverGuide: vidLayerMoveTarget(1,5,-1,guide0),
  guideItself: vidLayerMoveTarget(0,5,1,guide0),
  changed, unchanged, layer: l,
}));
""")

    def test_move_target_and_guide_barrier(self):
        r = self.result
        self.assertEqual(r["up2"], 3)
        self.assertEqual(r["front"], 4)
        self.assertEqual(r["backOverGuide"], 1)
        self.assertEqual(r["downOverGuide"], 1)
        self.assertEqual(r["guideItself"], 0)

    def test_properties(self):
        r = self.result
        self.assertTrue(r["changed"])
        self.assertFalse(r["unchanged"])
        self.assertEqual(r["layer"]["opacity"], 100)
        self.assertTrue(r["layer"]["locked"])

    def test_menu_items_and_undo(self):
        js = self.js
        for label in ("⚙ Propriedades…", "↑ Subir uma", "⇈ Subir duas",
                      "⤒ Trazer para frente", "↓ Descer uma", "⇊ Descer duas",
                      "⤓ Enviar para trás", "⧉ Duplicar camada",
                      "🔒 Travar camada", "🅣 Editar texto"):
            self.assertIn(label, js)
        self.assertIn("kind: 'layer-structure'", js)
        self.assertIn("function pushVidLayerUndo", js)
        self.assertIn("function cloneVidLayer", js)
        self.assertIn("it.sep", js)


if __name__ == "__main__":
    unittest.main()

class TestLayerPanelGroupedMenus(unittest.TestCase):
    def test_new_functions_grouped_on_demand(self):
        js = pathlib.Path(ROOT,"ui/pixel_editor.js").read_text(encoding="utf-8")
        seg = js[js.index("function renderLayerActions()"):js.index("// ---- Menu de contexto das camadas")]
        self.assertIn("＋ Criar ▾", seg)
        self.assertIn("fx Efeitos ▾", seg)
        for label in ["◐+ Ajuste", "🪄+ Filtro", "✒+ Vetor", "▭+ Quadro", "💬+ Balão", "▒+ Retícula", "🧩+ Vinculada", "◑ Mesclagem", "fx Estilo", "🫠 Liquify", "↳ Recorte"]:
            self.assertIn("add(criar, '" + label, seg) if label.endswith(("+ Ajuste","+ Filtro","+ Vetor","+ Quadro","+ Balão","+ Retícula","+ Vinculada")) else self.assertIn("add(efeitos, '" + label, seg)
        # frequente continua visível fora dos menus
        self.assertIn("mk('🎭 Máscara'", seg)
        self.assertIn("mk('↑'", seg); self.assertIn("mk('✕'", seg)

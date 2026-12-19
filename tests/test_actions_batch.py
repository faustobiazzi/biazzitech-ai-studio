#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 4.2: ações/macros e lote (editor de imagens).

Lógica pura no node (normalização/validação de ação e passo com
tetos, comando desconhecido recusado, parâmetros limitados, ajuste
com params/JSON, preferências/escopo, recolhido no mobile, plano de
redimensionar exato/porcentagem/encaixar, rótulos, nome de saída,
resumo do relatório com erro que para) e fiação (painel sob demanda
na ribbon de Vista + menu de contexto, gravação por comandos de alto
nível com ajuste gravando parâmetros finais e opacidade coalescendo,
reprodução transacional com um Ctrl+Z e rollback no erro, lote em
páginas parando e relatando, lote da Galeria em cópias/sobrescrever
com backup antes, documento aberto preservado, desfazer lote,
persistência localStorage + importar/exportar arquivo, lazy load).
Animação/vídeo fora do lote, declarado.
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


def extract_block(js, marker):
    """Extrai a declaração que começa em marker até o fecha-chaves
    que a encerra (função ou const com objeto/array)."""
    start = js.index(marker)
    brace = js.index("{", start)
    bracket = js.find("[", start)
    if bracket != -1 and bracket < brace:
        # const X = [ ... ]; ou const X = { ... } com array dentro:
        # usa o primeiro abre (chave ou colchete) como raiz.
        pass
    depth = 0
    in_str = None
    esc = False
    for i in range(brace, len(js)):
        ch = js[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == in_str:
                in_str = None
            continue
        if ch in ("'", '"', "`"):
            in_str = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(marker)


def extract_const(js, marker):
    start = js.index(marker)
    semi = js.index(";\n", start)
    return js[start:semi + 1]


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
    "function actNum(", "function actCleanName(",
    "function normalizeActionStep(", "function normalizeAction(",
    "function normalizeActionsStore(", "function actInitialOpen(",
    "function actResizeTarget(", "function actStepLabel(",
    "function actOutputName(", "function actReportSummary(",
)


class TestActionsPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        consts = "\n".join([
            extract_const(cls.js, "const ACT_MAX_ACTIONS"),
            extract_const(cls.js, "const ACT_MAX_STEPS"),
            extract_const(cls.js, "const ACT_ADJ_TYPES"),
            # Fase 5.4: ACT_BLENDS deriva da tabela completa e os
            # rótulos/normalizadores vêm do núcleo de mesclagem.
            cls.js[cls.js.index("const BLEND_MODES"):
                   cls.js.index("function layerNeedsPixelComposite")],
            extract_block(cls.js, "function clampNum("),
            extract_const(cls.js, "const ACT_BLENDS"),
            # Fase 5.1: comando filter_effect lista os tipos da galeria.
            "const FILTER_TYPES = " + cls.js[
                cls.js.index("const FILTER_TYPES = {") +
                len("const FILTER_TYPES = "):
                cls.js.index("function isSmartFilterLayer")].rstrip().rstrip(";") + ";",
            extract_const(cls.js, "const ACT_FILTER_TYPES"),
            extract_block(cls.js, "const ACT_COMMANDS") + ";",
        ])
        fns = "\n".join(extract_block(cls.js, m) for m in PURE_FNS)
        cls.prelude = consts + "\n" + fns + "\n"

    def run_js(self, expr):
        return run_node(self.prelude + "console.log(JSON.stringify(" +
                        expr + "));")

    def test_unknown_command_refused_and_params_clamped(self):
        out = self.run_js("""({
          unknown: normalizeActionStep({cmd: 'clique_cru', params: {x: 1}}),
          resize: normalizeActionStep({cmd: 'resize_canvas', params:
            {mode: 'exact', w: 99999, h: 0, percent: 9999,
             scaleContent: false}}),
          badMode: normalizeActionStep({cmd: 'resize_canvas', params:
            {mode: 'banana', w: 10, h: 10}}).params.mode,
          off: normalizeActionStep({cmd: 'select_all', enabled: false}),
        })""")
        self.assertIsNone(out["unknown"])
        self.assertEqual(out["resize"]["params"]["w"], 4096)
        self.assertEqual(out["resize"]["params"]["h"], 1)
        self.assertEqual(out["resize"]["params"]["percent"], 800)
        self.assertFalse(out["resize"]["params"]["scaleContent"])
        self.assertEqual(out["badMode"], "exact")
        self.assertFalse(out["off"]["enabled"])

    def test_adjustment_params_object_and_json(self):
        out = self.run_js("""({
          obj: normalizeActionStep({cmd: 'adjustment', params:
            {type: 'posterize', params: {levels: 3}, opacity: 50}}),
          json: normalizeActionStep({cmd: 'adjustment', params:
            {type: 'levels', paramsJson: '{"channel":"r"}'}}),
          badJson: normalizeActionStep({cmd: 'adjustment', params:
            {type: 'levels', paramsJson: '{oops'}}),
          badType: normalizeActionStep({cmd: 'adjustment', params:
            {type: 'banana'}}).params.type,
        })""")
        self.assertEqual(out["obj"]["params"]["params"], {"levels": 3})
        self.assertEqual(out["obj"]["params"]["opacity"], 50)
        self.assertEqual(out["json"]["params"]["params"], {"channel": "r"})
        self.assertNotIn("paramsJson", out["json"]["params"])
        self.assertEqual(out["badJson"]["params"]["params"], {})
        self.assertEqual(out["badType"], "levels")

    def test_action_and_store_caps_and_prefs(self):
        out = self.run_js("""(() => {
          const many = {id: 'a1', name: '  Minha   ação  ', steps:
            Array.from({length: 150}, () => ({cmd: 'select_all'}))};
          const act = normalizeAction(many, 1);
          const store = normalizeActionsStore({
            actions: Array.from({length: 80}, (_, i) =>
              ({id: 'id' + i, name: 'A' + i, steps: []})),
            selectedId: 'sumiu',
            prefs: {open: true, scope: 'gallery',
                    galleryMode: 'overwrite', suffix: '_x'}});
          const bad = normalizeActionsStore({prefs:
            {scope: 'banana', galleryMode: 'apagar-tudo'}});
          return {name: act.name, steps: act.steps.length,
                  actions: store.actions.length,
                  selected: store.selectedId, prefs: store.prefs,
                  badPrefs: bad.prefs,
                  mobile: actInitialOpen({open: true}, 390),
                  desktop: actInitialOpen({open: true}, 1280),
                  closed: actInitialOpen({open: false}, 1280)};
        })()""")
        self.assertEqual(out["name"], "Minha ação")
        self.assertEqual(out["steps"], 100)
        self.assertEqual(out["actions"], 50)
        self.assertEqual(out["selected"], "id0")
        self.assertEqual(out["prefs"]["scope"], "gallery")
        self.assertEqual(out["prefs"]["galleryMode"], "overwrite")
        self.assertEqual(out["badPrefs"]["scope"], "page")
        self.assertEqual(out["badPrefs"]["galleryMode"], "copy")
        self.assertFalse(out["mobile"])
        self.assertTrue(out["desktop"])
        self.assertFalse(out["closed"])

    def test_resize_target_modes(self):
        out = self.run_js("""({
          exact: actResizeTarget({mode: 'exact', w: 800, h: 600}, 100, 50),
          pct: actResizeTarget({mode: 'percent', percent: 50}, 801, 601),
          fit: actResizeTarget({mode: 'fit', w: 100, h: 100}, 400, 200),
          fitUp: actResizeTarget({mode: 'fit', w: 100, h: 100}, 50, 25),
          cap: actResizeTarget({mode: 'percent', percent: 800}, 1000, 1000),
        })""")
        self.assertEqual(out["exact"], {"w": 800, "h": 600})
        self.assertEqual(out["pct"], {"w": 401, "h": 301})
        self.assertEqual(out["fit"], {"w": 100, "h": 50})
        self.assertEqual(out["fitUp"], {"w": 100, "h": 50})
        self.assertEqual(out["cap"], {"w": 4096, "h": 4096})

    def test_labels_output_name_and_report(self):
        out = self.run_js("""({
          resize: actStepLabel({cmd: 'resize_canvas', params:
            {mode: 'percent', percent: 50, scaleContent: true}}),
          adj: actStepLabel({cmd: 'adjustment', params:
            {type: 'levels', opacity: 80}}),
          exp: actStepLabel({cmd: 'export_png', params:
            {dest: 'gallery', suffix: '_web'}}),
          out: actOutputName('página 1.psd', '_web'),
          out2: actOutputName('', ''),
          ok: actReportSummary(3, 3, null),
          err: actReportSummary(1, 3, 'Página 2'),
        })""")
        self.assertIn("50%", out["resize"])
        self.assertIn("levels", out["adj"])
        self.assertIn("_web", out["exp"])
        self.assertEqual(out["out"], "p_gina_1_web.png")
        self.assertEqual(out["out2"], "imagem.png")
        self.assertEqual(out["ok"]["left"], 0)
        self.assertEqual(out["err"]["left"], 1)
        self.assertIn("parou em", out["err"]["text"])
        self.assertIn("não aplicado", out["err"]["text"])

    def test_command_set_is_safe_high_level(self):
        out = self.run_js("Object.keys(ACT_COMMANDS)")
        for cmd in ("resize_canvas", "adjustment", "export_png",
                    "filters", "flip_layer", "rotate_canvas",
                    "invert_colors", "crop_selection"):
            self.assertIn(cmd, out)
        # nada de clique cru/coordenada no conjunto gravável
        for cmd in out:
            self.assertNotIn("click", cmd)
            self.assertNotIn("mouse", cmd)


class TestActionsWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.css = load("ui/studio.css")
        cls.lazy = load("ui/lazy_editors.js")

    def test_panel_on_demand_in_existing_ribbon(self):
        self.assertIn('id="ed-btn-actions"', self.html)
        self.assertIn('aria-controls="ed-act"', self.html)
        self.assertIn('id="ed-act" hidden', self.html)
        self.assertIn('id="ed-act-record"', self.html)
        self.assertIn('id="ed-act-steps"', self.html)
        self.assertIn('id="ed-act-scope"', self.html)
        self.assertIn('id="ed-act-gallery-mode"', self.html)
        self.assertIn('id="ed-act-report"', self.html)
        self.assertIn('aria-live="polite"', self.html)
        # botão na ribbon de Vista existente, ao lado de Histórico/
        # Referência — sem toolbar nova
        self.assertLess(self.html.index('id="ed-btn-refnav"'),
                        self.html.index('id="ed-btn-actions"'))
        self.assertLess(self.html.index('id="ed-btn-actions"'),
                        self.html.index('id="ed-btn-reticle"'))
        self.assertIn(".ed-act {", self.css)
        self.assertIn(".ed-act[hidden]", self.css)
        self.assertIn("@media (max-width: 820px)", self.css)
        self.assertIn("window.BtActions", self.js)
        self.assertIn("Ações / Macros e lote…", self.js)  # menu contexto
        self.assertIn("edToggleActions(false)", self.js)  # Esc fecha

    def test_recording_hooks_high_level_commands(self):
        for hook in ("actRecord('resize_canvas'", "actRecord('adjustment'",
                     "actRecord('filters'", "actRecord('flip_layer'",
                     "actRecord('rotate_canvas'", "actRecord('crop_selection'",
                     "actRecord('invert_colors'", "actRecord('add_layer'",
                     "actRecord('duplicate_layer'",
                     "actRecord('layer_opacity'", "actRecord('layer_blend'",
                     "actRecord('rename_layer'",
                     "actRecord('remove_bg_corners'",
                     "actRecord('export_png'", "actRecord('expand_selection'",
                     "actRecord('feather_selection'",
                     "actRecord('clear_selection'"):
            self.assertIn(hook, self.js, hook)
        # gravação só ligada e fora da reprodução; slider coalesce
        self.assertIn("if (!actPanel.recording || actPanel.applying) return;",
                      self.js)
        self.assertIn("['layer_opacity', 'layer_blend', 'layer_fill']"
                      ".includes(cmd)",
                      self.js)
        # ajuste grava parâmetros finais ao aplicar o diálogo
        self.assertIn("actPanel.pendingAdjStep", self.js)
        self.assertIn("parâmetros finais do diálogo", self.js)
        # reprodução do ajuste não abre diálogo
        self.assertIn("noEdit: true", self.js)
        self.assertIn("opts.noEdit", self.js)

    def test_transactional_apply_one_undo_rollback(self):
        self.assertIn("async function actApplyToCurrentPage", self.js)
        self.assertIn("const undoEntry = cloneLayersSnapshot();", self.js)
        self.assertIn("state._actSuppressUndo = true;", self.js)
        self.assertIn("if (state._actSuppressUndo)", self.js)
        # erro restaura a página e retira o passo de undo
        self.assertIn("restoreSnapshot(undoEntry);", self.js)
        self.assertIn("página restaurada como estava; lote parado",
                      self.js)
        # lote em páginas para no erro e relata restantes
        self.assertIn("actReportSummary(undoEntries.length", self.js)
        self.assertIn("async function actUndoPagesBatch", self.js)

    def test_gallery_batch_copy_overwrite_backup_preserve_doc(self):
        self.assertIn("async function actApplyToGallery", self.js)
        self.assertIn("_backup-antes-acao-", self.js)
        self.assertIn("Backup ANTES de sobrescrever", self.js)
        self.assertIn("original intacto", self.js)
        self.assertIn("arquivo não salvo; lote parado", self.js)
        # documento aberto preservado (sem liberar snapshots/undo)
        self.assertIn("function actCaptureDoc", self.js)
        self.assertIn("function actRestoreDoc", self.js)
        self.assertIn("actRestoreDoc(keep);", self.js)
        # desfazer lote da galeria: apaga cópias / restaura backup
        self.assertIn("async function actUndoGalleryBatch", self.js)
        self.assertIn("'/api/image/delete'", self.js)
        self.assertIn("restaurado do backup", self.js)
        # confirmação antes do lote de arquivos
        self.assertIn("Modo SOBRESCREVER", self.js)
        self.assertIn("Modo CÓPIAS", self.js)

    def test_persistence_import_export_and_lazy(self):
        self.assertIn("bt_ed_actions_v1", self.js)
        self.assertIn("biazzitech-action", self.js)
        self.assertIn(".btaction.json", self.js)
        self.assertIn("window.edActImport", self.js)
        self.assertIn("window.edActExport", self.js)
        self.assertIn("não sincronizam com o servidor", self.html)
        # painel de fora baixa o editor sob demanda (lazy)
        self.assertIn("['image', 'edToggleActions']", self.lazy)
        # ações vivem no pacote lazy de imagens, não na casca
        self.assertIn("'/ui/pixel_editor.js'", self.lazy)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 4.1: histórico visual com snapshots (editor de imagens).

Lógica pura no node (preferências/teto duro, recolhido no mobile,
estimativa de bytes com canvas compartilhado contando uma vez, plano
de despejo por contagem/MB respeitando fixado 📌 e recusando quando
não cabe, formatação pt-BR, nome do snapshot) e fiação (painel sob
demanda na ribbon de Vista + menu de contexto, snapshot nomeado com
miniatura, copy-on-write com detach no pushUndo/renders paramétricos/
mesclar para baixo, voltar ramificando sem perder o caminho, medidor
+ teto configurável com aviso, liberação ao apagar página/abrir
documento, fora do .btpic, Junta bloqueada com aviso, acessibilidade).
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
    "function histClamp", "function normalizeHistPrefs",
    "function histInitialOpen", "function histCanvasBytes",
    "function histUniqueBytes", "function histEvictPlan",
    "function histFormatBytes", "function histSnapshotName",
)


class TestHistoryPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        consts = ("const HIST_MAX_COUNT_HARD = 50;\n"
                  "const HIST_MAX_MB_HARD = 512;\n")
        body = consts + "\n".join(extract_fn(cls.js, m) for m in PURE_FNS)
        body += """
const MB = 1048576;
const snap = (id, pinned, canvases, extra) =>
  ({ id, pinned: !!pinned, canvases: canvases || [], extra: extra || 0 });
const cv = (key, mb) => ({ key, w: 1024, h: mb * 256 }); // mb*1MiB RGBA
const out = {};
out.def = normalizeHistPrefs(null);
out.clampHi = normalizeHistPrefs({ open: true, maxCount: 999, maxMB: 99999 });
out.clampLo = normalizeHistPrefs({ maxCount: 0, maxMB: 1 });
out.clampBad = normalizeHistPrefs({ maxCount: 'x', maxMB: null });
out.mobileClosed = histInitialOpen({ open: true }, 390);
out.desktopOpen = histInitialOpen({ open: true }, 1280);
out.desktopClosed = histInitialOpen({ open: false }, 1280);
out.a4 = histCanvasBytes(2480, 3508); // A4 300dpi RGBA
out.shared = histUniqueBytes([
  snap('a', false, [cv('c1', 10), cv('c2', 10)], 100),
  snap('b', false, [cv('c1', 10), cv('c3', 5)], 50)]);
out.evictCount = histEvictPlan(
  [snap('a'), snap('b'), snap('c'), snap('d')],
  { maxCount: 2, maxMB: 512 });
out.evictBytes = histEvictPlan(
  [snap('a', false, [cv('c1', 100)]), snap('b', false, [cv('c2', 100)]),
   snap('c', false, [cv('c3', 100)])],
  { maxCount: 50, maxMB: 256 });
out.evictSharedFreesNothing = histEvictPlan(
  [snap('a', false, [cv('c1', 100)]), snap('b', false, [cv('c1', 100)]),
   snap('c', false, [cv('c2', 100)])],
  { maxCount: 50, maxMB: 192 });
out.pinnedKept = histEvictPlan(
  [snap('a', true), snap('b'), snap('c')], { maxCount: 2, maxMB: 512 });
out.allPinnedRefuses = histEvictPlan(
  [snap('a', true), snap('b', true), snap('novo')],
  { maxCount: 2, maxMB: 512 });
out.singleTooBig = histEvictPlan(
  [snap('novo', false, [cv('c1', 600)])], { maxCount: 50, maxMB: 512 });
out.fits = histEvictPlan([snap('a', false, [cv('c1', 10)])],
                         { maxCount: 12, maxMB: 192 });
out.fmt = [histFormatBytes(512), histFormatBytes(2048),
           histFormatBytes(1.5 * MB), histFormatBytes(140 * MB),
           histFormatBytes(1.25 * 1073741824)];
out.names = [histSnapshotName('  antes   da cor ', 3),
             histSnapshotName('', 7), histSnapshotName(null, 0),
             histSnapshotName('x'.repeat(200), 1).length];
console.log(JSON.stringify(out));
"""
        cls.r = run_node(body)

    def test_prefs_defaults_and_hard_caps(self):
        r = self.r
        self.assertEqual(r["def"],
                         {"open": False, "maxCount": 12, "maxMB": 192})
        self.assertEqual(r["clampHi"]["maxCount"], 50)   # teto duro
        self.assertEqual(r["clampHi"]["maxMB"], 512)     # teto duro
        self.assertEqual(r["clampLo"], {"open": False, "maxCount": 1,
                                        "maxMB": 16})
        self.assertEqual(r["clampBad"]["maxCount"], 12)
        self.assertEqual(r["clampBad"]["maxMB"], 192)

    def test_mobile_starts_collapsed(self):
        self.assertFalse(self.r["mobileClosed"])
        self.assertTrue(self.r["desktopOpen"])
        self.assertFalse(self.r["desktopClosed"])

    def test_bytes_estimate_shared_counts_once(self):
        # A4/300dpi RGBA ~34,8 MB por canvas nesta conta (2480x3508x4).
        self.assertEqual(self.r["a4"], 2480 * 3508 * 4)
        # c1 compartilhado entre a/b conta uma vez: 10+10+5 MiB + extras.
        self.assertEqual(self.r["shared"], 25 * 1048576 + 150)

    def test_eviction_by_count_and_bytes_oldest_first(self):
        self.assertEqual(self.r["evictCount"]["evict"], ["a", "b"])
        self.assertTrue(self.r["evictCount"]["ok"])
        self.assertEqual(self.r["evictBytes"]["evict"], ["a"])
        self.assertEqual(self.r["evictBytes"]["bytes"], 200 * 1048576)
        # Despejar 'a' não libera c1 (b ainda retém): despeja a e b.
        self.assertEqual(self.r["evictSharedFreesNothing"]["evict"],
                         ["a", "b"])

    def test_pinned_never_evicted_and_refusal(self):
        self.assertEqual(self.r["pinnedKept"]["evict"], ["b"])
        # Tudo fixado + novo: o plano despejaria o novo => recusar.
        self.assertIn("novo", self.r["allPinnedRefuses"]["evict"])
        # Snapshot sozinho acima do teto duro: o plano despejaria ele
        # mesmo, e quem chama recusa a criação (evict inclui o novo).
        self.assertEqual(self.r["singleTooBig"]["evict"], ["novo"])
        self.assertTrue(self.r["fits"]["ok"])
        self.assertEqual(self.r["fits"]["evict"], [])

    def test_format_and_name(self):
        self.assertEqual(self.r["fmt"],
                         ["512 B", "2 KB", "1,5 MB", "140 MB", "1,25 GB"])
        self.assertEqual(self.r["names"][:3],
                         ["antes da cor", "Snapshot 7", "Snapshot 1"])
        self.assertEqual(self.r["names"][3], 80)


class TestHistoryWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.css = load("ui/studio.css")

    def test_panel_on_demand_no_new_toolbar(self):
        self.assertIn('id="ed-btn-history"', self.html)
        self.assertIn('onclick="edToggleHistory()"', self.html)
        self.assertIn('aria-controls="ed-hist"', self.html)
        self.assertIn('id="ed-hist" hidden', self.html)
        # Menu de contexto do palco + Esc, como as fases 2.3/3.2.
        self.assertIn("📷 Histórico / Snapshots…", self.js)
        self.assertIn("📷 Guardar snapshot agora", self.js)
        self.assertIn("window.edToggleHistory(false); return;", self.js)
        self.assertIn(".ed-hist {", self.css)
        self.assertIn("@media (max-width: 820px)", self.css)
        self.assertIn("histInitialOpen(histPanel.prefs, window.innerWidth)",
                      self.js)

    def test_snapshot_named_thumb_full_state(self):
        self.assertIn("window.edHistSnapshot = function", self.js)
        self.assertIn("thumb: pageThumbDataUrl()", self.js)
        self.assertIn("state: cloneLayersSnapshot(true)", self.js)
        # Estado inclui máscaras/ajustes/vetor/balão/retícula/réguas:
        # cópia por valor dos paramétricos + meta simetria/réguas.
        for frag in ("copy.adjustment = JSON.parse",
                     "copy.vector = JSON.parse",
                     "copy.balloon = JSON.parse",
                     "copy.tone = JSON.parse",
                     "symmetry: normalizeSymmetryMeta(m.symmetry)",
                     "rulers: normalizeRulersMeta(m.rulers)",
                     "selMask: state.selMask || null"):
            self.assertIn(frag, self.js)
        self.assertIn('id="ed-hist-name"', self.html)
        self.assertIn("window.edHistRename", self.js)

    def test_copy_on_write_detach_points(self):
        # Compartilha canvas/máscara e marca os dois lados.
        self.assertIn("copy.canvas = l.canvas;", self.js)
        self.assertIn("l._cowCanvas = true;", self.js)
        self.assertIn("l._cowMask = true;", self.js)
        # Detach: camada ativa no pushUndo (não a página toda),
        # renders paramétricos, mesclar para baixo.
        self.assertIn("detachCowLayer(curLayer());", self.js)
        self.assertNotIn("detachCowLayers(); // snapshot", self.js)
        self.assertGreaterEqual(
            self.js.count("detachCowLayer(l); //"), 4)
        self.assertIn("detachCowLayer(bot);", self.js)
        # Restaurar não consome nem expõe o guardado.
        self.assertIn("restoreSnapshot(cloneSnapshotState(entry.state))",
                      self.js)

    def test_branch_without_losing_path(self):
        # Estado atual entra no desfazer (COW) antes de voltar.
        seg = self.js[self.js.index("window.edHistRestore"):]
        seg = seg[:seg.index("window.edHistDelete")]
        self.assertIn("state.undoStack.push(cloneLayersSnapshot(true))",
                      seg)
        self.assertIn("ramificar sem perder o caminho", seg)
        self.assertIn("currentSnapshotId = entry.id", seg)

    def test_cap_meter_and_warning(self):
        self.assertIn('id="ed-hist-meter"', self.html)
        self.assertIn('role="progressbar"', self.html)
        self.assertIn('id="ed-hist-max-count"', self.html)
        self.assertIn('id="ed-hist-max-mb"', self.html)
        self.assertIn("window.edHistSetCap", self.js)
        self.assertIn("histEvictPlan(", self.js)
        # Despejo sempre nomeado; recusa explicada, nunca calada.
        self.assertIn("Teto atingido: despejado(s)", self.js)
        self.assertIn("Snapshot NÃO guardado", self.js)
        self.assertIn("window.edHistTogglePin", self.js)
        self.assertIn("bt_ed_history", self.js)  # preferências persistem

    def test_release_and_not_in_btpic(self):
        self.assertIn("snapshots: []", self.js)  # por página, na sessão
        self.assertIn("histReleaseEntry(curPageEntry())", self.js)
        self.assertGreaterEqual(self.js.count("histReleaseAllPages();"), 3)
        # Serialização da página não leva snapshot (arquivo leve).
        seg = self.js[self.js.index("function buildBtpicPage"):]
        seg = seg[:seg.index("function stashActivePage")]
        self.assertNotIn("snapshot", seg.lower())
        self.assertIn("não vai para o .btpic", self.html)

    def test_joined_blocked_and_undo_line(self):
        self.assertIn("Snapshot bloqueado na Junta", self.js)
        self.assertIn("Voltar a snapshot bloqueado na Junta", self.js)
        self.assertIn("Desfazer (Ctrl+Z):", self.js)
        self.assertIn("window.BtHistory", self.js)

    def test_accessibility(self):
        self.assertIn('aria-label="Histórico visual com snapshots',
                      self.html)
        self.assertIn('id="ed-hist-status"', self.html)
        self.assertIn('aria-live="polite"', self.html)
        self.assertIn("aria-current", self.js)
        self.assertIn(".ed-hist button:focus-visible", self.css)

    def test_animation_declared_out(self):
        seg = self.js[self.js.index("Histórico visual com snapshots"):]
        seg = seg[:4000]
        self.assertIn("Animação/", seg)
        self.assertIn("keyframes próprio", seg)


if __name__ == "__main__":
    unittest.main()

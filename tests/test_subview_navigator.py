#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 3.2: Sub View de referência + Navigator (editor de imagens).

Lógica pura no node (preferências/tetos, recolhido no mobile, teto da
referência/miniatura, conta-gotas, geometria do minimapa, retângulo da
vista, pan ao centrar, busca da lista) e fiação (painel sob demanda na
ribbon de Vista + menu de contexto, fontes galeria/projeto/arquivo/
página, zoom próprio, retângulo arrastável, persistência localStorage,
acessibilidade). Animação/vídeo fora do lote, declarado.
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
    "function refNavClamp", "function normalizeRefNavPrefs",
    "function refNavInitialOpen", "function refCapSize",
    "function refFitScale", "function refSamplePoint",
    "function refPickHex", "function navMiniGeom",
    "function navMiniToPage", "function navViewRect",
    "function navPanForCenter", "function refFilterList",
)


class TestRefNavPureLogic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        consts = ("const REFNAV_MAX_DIM = 1280;\n"
                  "const REFNAV_MAX_PX = 1600000;\n"
                  "const REFNAV_NAV_MAX_DIM = 320;\n"
                  "const REFNAV_LIST_CAP = 200;\n")
        fns = "\n".join(extract_fn(cls.js, m) for m in PURE_FNS)
        cls.r = run_node(consts + fns + """
const out = {};
// Preferências: padrão recolhido, lixo normalizado, fonte só galeria/projeto.
out.prefsAbsent = normalizeRefNavPrefs(null);
out.prefsBad = normalizeRefNavPrefs({open: 'sim', subScale: 999,
  source: {kind: 'file', id: 'C:/x.png'}});
out.prefsOk = normalizeRefNavPrefs({open: true, subOpen: false,
  subScale: 2.5, source: {kind: 'project', id: 'Obra/ref.png', name: 'ref'}});
// Mobile/tela pequena nasce recolhido mesmo com preferência aberta.
out.openDesktop = refNavInitialOpen({open: true}, 1280);
out.openMobile = refNavInitialOpen({open: true}, 390);
out.openEdge = refNavInitialOpen({open: true}, 820);
out.openClosed = refNavInitialOpen({open: false}, 1280);
// Teto da referência: reduz mantendo proporção, nunca amplia.
out.capBig = refCapSize(4000, 3000, 1280, 1600000);
out.capSmall = refCapSize(320, 200, 1280, 1600000);
out.capNav = refCapSize(2480, 3508, 320, 320 * 320);
out.fit = refFitScale(1000, 500, 250, 250);
// Conta-gotas: ponto dentro/fora e transparente não pega.
out.sample = refSamplePoint({scale: 0.5, panX: 10, panY: 20}, 60, 70, 400, 300);
out.sampleOut = refSamplePoint({scale: 0.5, panX: 10, panY: 20}, 5, 70, 400, 300);
out.hex = refPickHex(255, 0, 128, 255);
out.hexAlpha0 = refPickHex(255, 0, 128, 0);
out.hexClamp = refPickHex(300, -5, 16, 128);
// Navigator: geometria letterbox, ponto do minimapa, retângulo da vista.
out.geom = navMiniGeom(1000, 500, 250, 170);
out.miniPt = navMiniToPage(out.geom, out.geom.ox + 125, out.geom.oy + 62.5, 1000, 500);
out.miniClamp = navMiniToPage(out.geom, -50, 9999, 1000, 500);
out.view = navViewRect({zoom: 2, originX: -200, originY: -100, vpW: 800, vpH: 600});
out.viewFit = navViewRect({zoom: 0.5, originX: 100, originY: 50, vpW: 800, vpH: 600});
// Centrar a vista: página única e spread (offset da ativa).
out.pan = navPanForCenter({centerX: 500, centerY: 250, zoom: 2,
  vpW: 800, vpH: 600, offsetX: 0, offsetY: 0});
out.panSpread = navPanForCenter({centerX: 500, centerY: 250, zoom: 2,
  vpW: 800, vpH: 600, offsetX: 1000, offsetY: 40});
// Busca da lista: sem acento/caixa e com teto.
const items = [{label: 'Lizandra referência.png'}, {label: 'paleta.png'},
  {label: 'cenário.jpg'}];
out.filter = refFilterList(items, 'referencia', 200).map(i => i.label);
out.filterCap = refFilterList(
  Array.from({length: 300}, (_, i) => ({label: 'img' + i})), '', 200).length;
console.log(JSON.stringify(out));
""")

    def test_prefs_defaults_and_source(self):
        r = self.r
        self.assertEqual(r["prefsAbsent"], {
            "open": False, "subOpen": True, "navOpen": True,
            "subScale": 0, "source": None})
        self.assertFalse(r["prefsBad"]["open"])
        self.assertEqual(r["prefsBad"]["subScale"], 16)
        self.assertIsNone(r["prefsBad"]["source"])  # arquivo não persiste
        self.assertTrue(r["prefsOk"]["open"])
        self.assertFalse(r["prefsOk"]["subOpen"])
        self.assertEqual(r["prefsOk"]["source"]["kind"], "project")

    def test_mobile_starts_collapsed(self):
        self.assertTrue(self.r["openDesktop"])
        self.assertFalse(self.r["openMobile"])
        self.assertFalse(self.r["openEdge"])
        self.assertFalse(self.r["openClosed"])

    def test_caps(self):
        cap = self.r["capBig"]
        self.assertLessEqual(max(cap["w"], cap["h"]), 1280)
        self.assertLessEqual(cap["w"] * cap["h"], 1600000 + 1280)
        self.assertEqual(self.r["capSmall"]["w"], 320)
        self.assertEqual(self.r["capSmall"]["scale"], 1)
        self.assertLessEqual(max(self.r["capNav"]["w"],
                                 self.r["capNav"]["h"]), 320)
        self.assertEqual(self.r["fit"], 0.25)

    def test_eyedropper(self):
        self.assertEqual(self.r["sample"], {"x": 100, "y": 100})
        self.assertIsNone(self.r["sampleOut"])
        self.assertEqual(self.r["hex"], "#ff0080")
        self.assertIsNone(self.r["hexAlpha0"])
        self.assertEqual(self.r["hexClamp"], "#ff0010")

    def test_navigator_geometry(self):
        g = self.r["geom"]
        self.assertEqual((g["w"], g["h"]), (250, 125))
        self.assertAlmostEqual(self.r["miniPt"]["x"], 500, places=6)
        self.assertAlmostEqual(self.r["miniPt"]["y"], 250, places=6)
        self.assertEqual(self.r["miniClamp"], {"x": 0, "y": 500})
        self.assertEqual(self.r["view"],
                         {"x": 100, "y": 50, "w": 400, "h": 300})
        # Página inteira cabendo: retângulo passa das bordas (desenha clampado).
        self.assertLess(self.r["viewFit"]["x"], 0)
        self.assertGreater(self.r["viewFit"]["w"], 1000)

    def test_pan_for_center(self):
        self.assertEqual(self.r["pan"], {"panX": -600, "panY": -200})
        self.assertEqual(self.r["panSpread"], {"panX": -1600, "panY": -240})

    def test_filter_list(self):
        self.assertEqual(self.r["filter"], ["Lizandra referência.png"])
        self.assertEqual(self.r["filterCap"], 200)


class TestRefNavWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.css = load("ui/studio.css")

    def test_panel_on_demand_no_new_toolbar(self):
        # Botão na ribbon de Vista existente (ao lado de Perspectiva),
        # painel hidden por padrão, menu de contexto e Esc fecham.
        self.assertIn('id="ed-btn-refnav"', self.html)
        self.assertIn('aria-controls="ed-refnav"', self.html)
        self.assertLess(self.html.index('id="ed-btn-rulers"'),
                        self.html.index('id="ed-btn-refnav"'))
        self.assertIn('id="ed-refnav" hidden', self.html)
        self.assertIn("Sub View + Navigator…", self.js)
        self.assertIn("edToggleRefNav(false)", self.js)

    def test_sources_lazy_and_capped(self):
        # Galeria/projeto reusam endpoints existentes; projeto usa a
        # miniatura grande já com teto do servidor; arquivo é local.
        self.assertIn("fetch('/api/images'", self.js)
        self.assertIn("fetch('/api/project/gallery-images'", self.js)
        self.assertIn("/api/project/thumb?w=' + REFNAV_MAX_DIM", self.js)
        self.assertIn('id="ed-refnav-file" type="file" accept="image/*"',
                      self.html)
        self.assertIn("REFNAV_MAX_DIM = 1280", self.js)
        self.assertIn("REFNAV_NAV_MAX_DIM = 320", self.js)
        # Fonte salva só carrega ao abrir (lazy), nunca no init fechado.
        self.assertIn("carrega preguiçosa na 1ª abertura", self.js)

    def test_eyedropper_and_own_zoom(self):
        self.assertIn("refNavPickAt", self.js)
        self.assertIn("Alt+clique a Cor 2", self.html)
        self.assertIn("edRefNavZoom('fit')", self.html)
        self.assertIn("edRefNavZoom('100')", self.html)
        self.assertIn("'ed-color2'", self.js)

    def test_navigator_reuses_page_thumbnail_flatten(self):
        # Mesmo achatado previewRaster da miniatura da faixa de páginas,
        # debounce e só com o painel aberto (renderAll é no-op fechado).
        self.assertIn("refNavOnRender(); // Sub View/Navigator", self.js)
        self.assertIn("if (!refNav.open) return;", self.js)
        block = self.js[self.js.index("function refNavRefreshNavThumb"):]
        self.assertIn("flattenToCanvas({ previewRaster: true })",
                      block[:2000])
        self.assertIn("navPanForCenter", self.js)
        self.assertIn("dupla: miniatura da ativa", self.js)

    def test_prefs_persisted(self):
        self.assertIn("localStorage.getItem('bt_ed_refnav')", self.js)
        self.assertIn("localStorage.setItem('bt_ed_refnav'", self.js)

    def test_accessibility(self):
        self.assertIn('aria-live="polite"', self.html)
        self.assertIn('id="ed-refnav-canvas" class="ed-refnav-canvas" '
                      'tabindex="0"', self.html)
        self.assertIn('id="ed-refnav-navrect" class="ed-refnav-navrect" '
                      'tabindex="0"', self.html)
        self.assertIn("Shift+Enter a Cor 2", self.html)
        self.assertIn("Home centra a página", self.html)
        self.assertIn(".ed-refnav-canvas:focus-visible", self.css)

    def test_mobile_css(self):
        self.assertIn("@media (max-width: 820px)", self.css)
        block = self.css[self.css.index(".ed-refnav {"):]
        self.assertIn("width: min(240px, 86vw)", block[:4000])

    def test_animation_declared_out(self):
        self.assertIn("Animação/vídeo\n  // fora deste lote", self.js)


if __name__ == "__main__":
    unittest.main()

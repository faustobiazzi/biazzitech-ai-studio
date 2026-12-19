#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fase 4.3: camada vinculada / objeto inteligente (editor de imagens).

Lógica pura no node (normalize espelho do Python, encaixe, virar/
girar/redimensionar posição, stamp), validação .btpic com fallback
raster portátil, payload do servidor (meta/conteúdo, página .btpic,
teto/formato, fonte apagada), segurança de caminho de projeto
(dentro/fora das raízes vinculadas, symlink) e fiação da UI
(menu/ações/painel sob demanda, sem toolbar nova, sanduíches
intactos, guardas raster, máscara/clipping pelo cache, mesclar/
PSD/SVG avisados, Junta bloqueada com explicação).
"""
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tests"))
import _env  # noqa: F401
import btpic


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


def png_bytes(w, h, rgba=(255, 0, 0, 255)):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    raw = b"".join(b"\x00" + bytes(rgba) * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
            chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


PURE = (
    "function clampNum", "function comicRound",
    "function isLinkedLayer", "function normalizeLinkSource",
    "function linkSourceLabel", "function linkedFitPlacement",
    "function linkedFlipPlacement", "function linkedRotatePlacement",
    "function linkedResizePlacement", "function linkStampChanged",
)


class TestPureJs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        js = load("ui/pixel_editor.js")
        body = "const LINK_SOURCE_TYPES = ['gallery','project','page'];\n"
        body += "\n".join(extract_fn(js, m) for m in PURE)
        body += """
const ls = normalizeLinkSource({version:1, sourceType:'project',
  ref:'C:/obra/fonte.png', name:'fonte.png', x:10, y:20, w:100, h:50,
  rotation:370, flipX:true, autoUpdate:false, stamp:'1:2'});
const out = {
  ls,
  future: normalizeLinkSource({version:2, sourceType:'gallery', ref:'a.png'}),
  badType: normalizeLinkSource({sourceType:'url', ref:'http://x'}),
  noRef: normalizeLinkSource({sourceType:'gallery', ref:'  '}),
  bigRef: normalizeLinkSource({sourceType:'gallery', ref:'x'.repeat(2000)}),
  nulRef: normalizeLinkSource({sourceType:'gallery', ref:'a\\0b.png'}),
  isLinked: isLinkedLayer({kind:'linked', linkSource:ls}),
  comicLinkedNot: isLinkedLayer({kind:null, linked:true}),
  label: linkSourceLabel(ls),
  fitBig: linkedFitPlacement(2000, 1000, 800, 600),
  fitSmall: linkedFitPlacement(100, 50, 800, 600),
  flipH: linkedFlipPlacement(ls, 'h', 800, 600),
  flipV: linkedFlipPlacement(ls, 'v', 800, 600),
  rot: linkedRotatePlacement({...ls, rotation:0}, 1, 800, 600),
  rotBack: linkedRotatePlacement({...ls, rotation:0}, -1, 800, 600),
  resizeScale: linkedResizePlacement(ls, 2, 0.5, 5, 7, true),
  resizeMove: linkedResizePlacement(ls, 2, 0.5, -10, 3, false),
  stampSame: linkStampChanged(ls, '1:2'),
  stampDiff: linkStampChanged(ls, '9:9'),
  stampEmpty: linkStampChanged({...ls, stamp:''}, '9:9'),
};
console.log(JSON.stringify(out));
"""
        cls.r = run_node(body)

    def test_normalize(self):
        ls = self.r["ls"]
        self.assertEqual(ls["sourceType"], "project")
        self.assertEqual(ls["rotation"], 360)
        self.assertTrue(ls["flipX"])
        self.assertFalse(ls["autoUpdate"])
        self.assertIsNone(self.r["future"])
        self.assertIsNone(self.r["badType"])
        self.assertIsNone(self.r["noRef"])
        self.assertIsNone(self.r["bigRef"])
        self.assertIsNone(self.r["nulRef"])

    def test_not_comic_linked(self):
        self.assertTrue(self.r["isLinked"])
        self.assertFalse(self.r["comicLinkedNot"])
        self.assertIn("C:/obra/fonte.png", self.r["label"])

    def test_fit(self):
        self.assertEqual(self.r["fitBig"], {"x": 40, "y": 120, "w": 720, "h": 360})
        self.assertEqual(self.r["fitSmall"], {"x": 350, "y": 275, "w": 100, "h": 50})

    def test_transforms(self):
        self.assertEqual(self.r["flipH"]["x"], 800 - 10 - 100)
        self.assertFalse(self.r["flipH"]["flipX"])  # alterna
        self.assertEqual(self.r["flipV"]["y"], 600 - 20 - 50)
        self.assertTrue(self.r["flipV"]["flipY"])
        self.assertEqual(self.r["rot"]["rotation"], 90)
        self.assertEqual(self.r["rotBack"]["rotation"], -90)
        # centro gira junto: (60,45) -> (600-45, 60) = (555,60)
        self.assertEqual((self.r["rot"]["x"] + 50, self.r["rot"]["y"] + 25),
                         (555, 60))
        self.assertEqual(self.r["resizeScale"]["x"], 25)
        self.assertEqual(self.r["resizeScale"]["w"], 200)
        self.assertEqual(self.r["resizeMove"]["x"], 0)
        self.assertEqual(self.r["resizeMove"]["w"], 100)

    def test_stamp(self):
        self.assertFalse(self.r["stampSame"])
        self.assertTrue(self.r["stampDiff"])
        self.assertTrue(self.r["stampEmpty"])


class TestBtpicPython(unittest.TestCase):
    def doc(self, layer):
        return {"format": btpic.FORMAT_V2, "version": 2,
                "pages": [{"id": "p1", "title": "P1", "w": 100, "h": 80,
                           "layers": [layer]}]}

    def layer(self, **kw):
        base = {"name": "Vinculada", "kind": "linked",
                "data_url": "data:image/png;base64,iVBORw0KGgo=",
                "linkSource": {"version": 1, "sourceType": "gallery",
                               "ref": "fonte.png", "x": 1, "y": 2,
                               "w": 50, "h": 40}}
        base.update(kw)
        return base

    def test_valid_linked_doc(self):
        ok, err = btpic.validate_btpic(self.doc(self.layer()))
        self.assertTrue(ok, err)

    def test_old_doc_without_linksource(self):
        ok, err = btpic.validate_btpic(
            self.doc({"name": "Raster", "data_url": "data:image/png;base64,x"}))
        self.assertTrue(ok, err)

    def test_future_version_rejected_by_validator(self):
        bad = self.layer()
        bad["linkSource"] = dict(bad["linkSource"], version=99)
        ok, err = btpic.validate_btpic(self.doc(bad))
        self.assertFalse(ok)
        self.assertIn("linkSource", err)
        # editor: normalize devolve None -> raster do data_url fica
        self.assertIsNone(btpic.normalize_link_source(bad["linkSource"]))

    def test_bad_ref_and_type(self):
        for ls in ({"version": 1, "sourceType": "url", "ref": "http://x"},
                   {"version": 1, "sourceType": "gallery", "ref": ""},
                   {"version": 1, "sourceType": "gallery",
                    "ref": "x" * 2000},
                   {"version": 1, "sourceType": "gallery",
                    "ref": "a\x00b.png"}):
            ok, _ = btpic.validate_btpic(
                self.doc(self.layer(linkSource=ls)))
            self.assertFalse(ok, ls)
            self.assertIsNone(btpic.normalize_link_source(ls))

    def test_normalize_mirror(self):
        ls = btpic.normalize_link_source(
            {"version": 1, "sourceType": "page", "ref": "p2",
             "pageTitle": "Fundo", "x": -5, "w": 0, "rotation": 999,
             "flipX": 1, "autoUpdate": False})
        self.assertEqual(ls["w"], 1)
        self.assertEqual(ls["rotation"], 360)
        self.assertFalse(ls["flipX"])  # só True de verdade
        self.assertFalse(ls["autoUpdate"])


class TestServerPayload(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import studio_server
        cls.srv = studio_server
        cls.tmp = tempfile.mkdtemp(prefix="bt-linked-")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def write(self, name, data):
        path = os.path.join(self.tmp, name)
        with open(path, "wb") as f:
            f.write(data)
        return path

    def test_raster_meta_and_content(self):
        path = self.write("fonte.png", png_bytes(12, 7))
        meta = self.srv.linked_source_payload(path, meta_only=True)
        self.assertEqual((meta["srcW"], meta["srcH"]), (12, 7))
        self.assertNotIn("data_url", meta)
        full = self.srv.linked_source_payload(path)
        self.assertTrue(full["data_url"].startswith("data:image/png;base64,"))
        self.assertEqual(meta["stamp"], full["stamp"])

    def test_stamp_changes_with_file(self):
        path = self.write("muda.png", png_bytes(4, 4))
        before = self.srv._linked_stamp([path])
        with open(path, "wb") as f:
            f.write(png_bytes(9, 9))
        self.assertNotEqual(before, self.srv._linked_stamp([path]))
        self.assertEqual(self.srv._linked_stamp([path + ".sumiu"]), "ausente")

    def test_missing_source_broken(self):
        with self.assertRaises(FileNotFoundError):
            self.srv.linked_source_payload(
                os.path.join(self.tmp, "apagada.png"))

    def test_btpic_pages_and_choice(self):
        doc = {"format": "biazzitech-pic-v2", "version": 2,
               "activePage": 0,
               "pages": [
                   {"id": "a", "title": "Capa", "w": 100, "h": 80,
                    "layers": [{"name": "L1", "data_url": "data:x"}]},
                   {"id": "b", "title": "Fundo", "w": 50, "h": 40,
                    "layers": [{"name": "L2", "data_url": "data:y"}]}]}
        path = self.write("fonte.btpic", json.dumps(doc).encode())
        meta = self.srv.linked_source_payload(path, meta_only=True)
        self.assertEqual(len(meta["pages"]), 2)
        self.assertEqual(meta["page"]["id"], "a")
        self.assertNotIn("payload", meta)
        full = self.srv.linked_source_payload(path, page_ref="b")
        self.assertEqual(full["page"]["title"], "Fundo")
        self.assertEqual((full["srcW"], full["srcH"]), (50, 40))
        self.assertEqual(full["payload"]["layers"][0]["name"], "L2")

    def test_unsupported_and_too_big(self):
        path = self.write("fonte.xyz", b"1234")
        with self.assertRaises(ValueError):
            self.srv.linked_source_payload(path)
        big = os.path.join(self.tmp, "grande.png")
        with open(big, "wb") as f:
            f.truncate(self.srv.LINKED_SOURCE_MAX_BYTES + 1)
        with self.assertRaises(ValueError):
            self.srv.linked_source_payload(big, meta_only=True)


class TestPathSafety(unittest.TestCase):
    def test_inside_outside_and_symlink(self):
        import lore_universe
        tmp = tempfile.mkdtemp(prefix="bt-linked-root-")
        try:
            root = os.path.join(tmp, "obra")
            outside = os.path.join(tmp, "fora")
            os.makedirs(root)
            os.makedirs(outside)
            inside = os.path.join(root, "fonte.png")
            secret = os.path.join(outside, "segredo.png")
            for p in (inside, secret):
                with open(p, "wb") as f:
                    f.write(png_bytes(2, 2))
            orig = lore_universe.list_universes
            lore_universe.list_universes = lambda owner=None, is_admin=False: [
                {"works": [{"linked_paths": [root]}]}]
            try:
                self.assertEqual(
                    lore_universe.linked_source_allowed("u", False, inside),
                    os.path.realpath(inside))
                self.assertIsNone(
                    lore_universe.linked_source_allowed("u", False, secret))
                self.assertIsNone(
                    lore_universe.linked_source_allowed(
                        "u", False, os.path.join(root, "..", "fora",
                                                 "segredo.png")))
                link = os.path.join(root, "atalho.png")
                try:
                    os.symlink(secret, link)
                except (OSError, NotImplementedError):
                    pass
                else:
                    self.assertIsNone(
                        lore_universe.linked_source_allowed("u", False, link))
            finally:
                lore_universe.list_universes = orig
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestWiring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.html = load("studio_ui.html")
        cls.srv = load("studio_server.py")

    def test_ui_sob_demanda_sem_toolbar_nova(self):
        for frag in ('id="ed-linked-bar"', 'id="ed-linked-modal"',
                     "🧩+ Vinculada", "edAddLinked", "edEditLinked",
                     "edUnlinkLayer", "edEditLinkedSource",
                     "edFinishLinkedSource", "linked-panel",
                     "linked-update", "linked-relink",
                     "linked-placement", "linked-unlink"):
            self.assertIn(frag, self.js + self.html, frag)
        # nenhum botão permanente de vinculada na ribbon/toolbar:
        self.assertNotIn('data-tool="linked"', self.html)
        # sanduíches continuam no HTML
        self.assertGreaterEqual(self.html.count("☰"), 1)

    def test_endpoint_seguro(self):
        self.assertIn('"/api/linked-source"', self.srv)
        self.assertIn("linked_source_allowed", self.srv)
        self.assertIn("_can_see_image", self.srv)
        self.assertIn("_can_access_server_files", self.srv)
        self.assertIn('"broken": True', self.srv)

    def test_fallback_e_quebrado(self):
        for frag in ("linkSource: isLinkedLayer(l)",
                     "scheduleLinkedCheck",
                     "FONTE QUEBRADA",
                     "raster de reserva",
                     "delete l.linkSource",
                     "needsBtpic"):
            self.assertIn(frag, self.js, frag)

    def test_mascara_clipping_e_guardas(self):
        # máscara/clipping reusam o cache raster da vinculada
        self.assertIn("ensureLinkedRaster(l)", self.js)
        for frag in ("Aplicar a máscara queimaria",
                     "Esta camada não leva filtro raster",
                     "Transformação livre é raster — na vinculada",
                     "Mesclar desvincula o objeto inteligente",
                     "vinculada rasterizada",
                     "Junta ainda não atravessa o vínculo"):
            self.assertIn(frag, self.js, frag)

    def test_cache_com_teto_e_lazy(self):
        for frag in ("LINK_CACHE_MAX_PX", "LINK_CACHE_MAX_ENTRIES",
                     "LINK_SRC_MAX_SIDE", "meta=1"):
            self.assertIn(frag, self.js, frag)


if __name__ == "__main__":
    unittest.main()

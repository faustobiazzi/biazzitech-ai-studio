#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Complemento Fase 3.1: retícula personalizada (imagem do usuário).

Biblioteca própria patterns/ no servidor (espelho da de pontas,
reserva localStorage), importar arquivo/Galeria/projeto reduzindo ao
tile (512px/512KB), nomear/duplicar/excluir/exportar/importar pacote
.bttone.json, aplicar como camada kind:'tone' pattern:'custom' com
escala/rotação/opacidade/offset, limitar por seleção (máscara) além
de máscara/clipping/quadro existentes. .btpic: tile reduzido
EMBUTIDO + raster de fallback (abre/editável sem a biblioteca).
"""
import base64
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
import studio_server as srv


def load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def png_bytes(w, h, rgba=(200, 30, 30, 255)):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    raw = b"".join(b"\x00" + bytes(rgba) * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
            chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def data_url(raw):
    return "data:image/png;base64," + base64.b64encode(raw).decode()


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


class ToneCustomPureTest(unittest.TestCase):
    def test_normalize_and_tile_caps(self):
        js = load("ui/pixel_editor.js")
        parts = []
        for marker in ("const TONE_PATTERNS", "const TONE_TILE_MAX_SIDE",
                       "const TONE_TILE_MAX_BYTES"):
            start = js.index(marker)
            parts.append(js[start:js.index(";", start) + 1])
        for marker in ("function clampNum", "function normalizeHexColor",
                       "function comicRound", "function normalizeToneCustom",
                       "function normalizeTone(", "function toneTileFromCanvas"):
            parts.append(extract_fn(js, marker))
        tile = data_url(png_bytes(8, 8))
        out = run_node("\n".join(parts) + f"""
const tile = {json.dumps(tile)};
const ok = normalizeTone({{pattern:'custom', angle:999, scale:9999,
  opacity:0, offsetX:5, custom:{{id:'p1', name:'Estrelas', w:8, h:8, tile}}}});
const fake = (w,h,bytes) => ({{width:w, height:h,
  getContext:() => ({{drawImage(){{}}}}),
  toDataURL:() => 'data:image/png;base64,' + 'A'.repeat(Math.ceil(bytes*4/3))}});
const big = toneTileFromCanvas(fake(2000,1000,1000), fake2);
function fake2(w,h) {{ return fake(w,h, w*h*2); }}
const heavy = toneTileFromCanvas(fake(512,512,900000),
  (w,h) => fake(w,h, w*h*4));
console.log(JSON.stringify({{
  ok, noTile: normalizeTone({{pattern:'custom'}}),
  bigSide: normalizeToneCustom({{w:513,h:8,tile}}),
  notPng: normalizeToneCustom({{w:8,h:8,tile:'data:image/jpeg;base64,x'}}),
  proc: normalizeTone({{pattern:'dots'}}),
  big: {{w:big.w,h:big.h,shrunk:big.shrunk}},
  heavy: {{w:heavy.w,h:heavy.h,shrunk:heavy.shrunk}},
}}));
""")
        self.assertEqual(out["ok"]["pattern"], "custom")
        self.assertEqual(out["ok"]["angle"], 180)
        self.assertEqual(out["ok"]["scale"], 800)
        self.assertEqual(out["ok"]["opacity"], 1)
        self.assertEqual(out["ok"]["custom"]["name"], "Estrelas")
        self.assertIsNone(out["noTile"])       # sem tile -> raster fallback
        self.assertIsNone(out["bigSide"])      # teto 512px
        self.assertIsNone(out["notPng"])
        self.assertEqual(out["proc"]["scale"], 100)
        self.assertEqual(out["proc"]["opacity"], 100)
        self.assertEqual((out["big"]["w"], out["big"]["h"]), (512, 256))
        self.assertTrue(out["big"]["shrunk"])
        self.assertLessEqual(out["heavy"]["w"], 256)  # encolheu p/ caber
        self.assertTrue(out["heavy"]["shrunk"])


class ToneCustomBtpicTest(unittest.TestCase):
    def _doc(self, tone):
        return {"format": "biazzitech-pic-v2", "pages": [{
            "w": 100, "h": 100, "layers": [
                {"name": "Retícula", "kind": "tone", "tone": tone,
                 "data_url": "data:image/png;base64,x"}]}]}

    def test_embedded_tile_roundtrip_and_caps(self):
        tile = data_url(png_bytes(16, 16))
        tone = btpic.normalize_tone({
            "pattern": "custom", "scale": 150, "opacity": 60, "angle": 30,
            "custom": {"id": "p1", "name": "Meu tom", "w": 16, "h": 16,
                       "tile": tile}})
        self.assertEqual(tone["custom"]["tile"], tile)  # embutido, portátil
        self.assertEqual((tone["scale"], tone["opacity"]), (150, 60))
        self.assertEqual(btpic.validate_btpic(self._doc(tone)), (True, ""))
        # Custom sem tile / acima dos tetos: inválido na validação e
        # normalize devolve None (editor abre o raster de fallback).
        self.assertIsNone(btpic.normalize_tone({"pattern": "custom"}))
        bad = {"pattern": "custom",
               "custom": {"w": 999, "h": 16, "tile": tile}}
        self.assertIn("tone.custom", btpic.validate_btpic(self._doc(bad))[1])
        huge = {"pattern": "custom", "custom": {
            "w": 16, "h": 16,
            "tile": "data:image/png;base64," + "A" * 900000}}
        self.assertIn("tone.custom", btpic.validate_btpic(self._doc(huge))[1])
        # Procedural antigo continua válido (arquivo antigo abre igual).
        self.assertEqual(btpic.validate_btpic(
            self._doc(btpic.normalize_tone({"pattern": "dots"}))), (True, ""))


class ToneLibraryServerTest(unittest.TestCase):
    def test_save_list_rename_delete_and_caps(self):
        tile = data_url(png_bytes(24, 12))
        saved = srv.save_pattern({"id": "ptest1", "name": "Estrelas",
                                  "png": tile})
        self.assertEqual((saved["w"], saved["h"]), (24, 12))
        items = [p for p in srv.list_patterns() if p["id"] == "ptest1"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["name"], "Estrelas")
        self.assertEqual(items[0]["png"], tile)
        # Renomear sem reenviar PNG.
        srv.save_pattern({"id": "ptest1", "name": "Estrelas 2"})
        self.assertEqual([p for p in srv.list_patterns()
                          if p["id"] == "ptest1"][0]["name"], "Estrelas 2")
        # Tetos: lado >512 e PNG inválido recusados.
        with self.assertRaises(ValueError):
            srv.save_pattern({"id": "ptest2", "name": "x",
                              "png": data_url(png_bytes(513, 4))})
        with self.assertRaises(ValueError):
            srv.save_pattern({"id": "ptest3", "name": "x",
                              "png": "data:image/png;base64,aGVsbG8="})
        with self.assertRaises(ValueError):
            srv.save_pattern({"id": "../evil", "name": "x", "png": tile})
        self.assertTrue(srv.delete_pattern("ptest1"))
        self.assertFalse(srv.delete_pattern("ptest1"))
        self.assertEqual([p for p in srv.list_patterns()
                          if p["id"] == "ptest1"], [])


class ToneCustomWiringTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = load("ui/pixel_editor.js")
        cls.srv = load("studio_server.py")

    def test_library_and_dialog_wiring(self):
        for token in ("/api/patterns", "bt_tone_patterns_v1",
                      "toneLibImportSrc", "refNavFetchList(act)",
                      "'gallery'", "'project'", "data-lib=\"import-file\"",
                      "data-lib=\"rename\"", "data-lib=\"duplicate\"",
                      "data-lib=\"delete\"", "data-lib=\"export\"",
                      "data-lib=\"import-pack\"", ".bttone.json",
                      "limit-sel", "selectionAlphaCanvas()",
                      "createPattern(tile, 'repeat')",
                      "TONE_CACHE_MAX", "ensureToneTile"):
            self.assertIn(token, self.js, token)
        for token in ('"/api/patterns"', '"/api/patterns/save"',
                      '"/api/patterns/delete"', "def list_patterns",
                      "def save_pattern", "def delete_pattern",
                      "MAX_PATTERN_SIDE = 512"):
            self.assertIn(token, self.srv, token)
        # Sem toolbar nova: a entrada continua sendo o diálogo da
        # retícula existente (menu de contexto/ações da camada).
        self.assertIn("window.edAddTone", self.js)
        self.assertIn("openComicDialog('tone'", self.js)


if __name__ == "__main__":
    unittest.main()

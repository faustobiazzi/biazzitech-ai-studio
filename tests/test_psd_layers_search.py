#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Importacao PSD/PSB em camadas + busca curinga/organizar por tipo.

Regressao (2026-12-18): PSD abria sempre mesclado (composite), mesmo com
camadas; filtro da arvore era substring literal (*.psd nao casava) e a
Galeria nao tinha busca nem organizar por tipo.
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
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))
import _env  # noqa: F401
import psd_decode
import psd_export


def _packbits_row(row):
    out = bytearray()
    i = 0
    while i < len(row):
        j = i
        while j < len(row) and row[j] == row[i] and j - i < 128:
            j += 1
        if j - i > 1:
            out += bytes([257 - (j - i), row[i]])
            i = j
        else:
            start = i
            i += 1
            while i < len(row) and i - start < 128 and not (
                    i + 1 < len(row) and row[i] == row[i + 1]):
                i += 1
            out.append(i - start - 1)
            out += row[start:i]
    return bytes(out)


def _channel(plane, w, h, comp=0):
    if comp == 0:
        return struct.pack(">H", 0) + plane
    if comp == 1:  # RLE
        rows = [_packbits_row(plane[y * w:(y + 1) * w]) for y in range(h)]
        return (struct.pack(">H", 1)
                + b"".join(struct.pack(">H", len(r)) for r in rows)
                + b"".join(rows))
    if comp == 2:
        return struct.pack(">H", 2) + zlib.compress(plane)
    raise AssertionError(comp)


def _layer(name, rect, chans, blend=b"norm", opacity=255, visible=True,
           section=None, luni=None, mask=None, clipping=0, addl=None):
    """chans: [(cid, bytes ja com compressao)]. mask: (rect, default, flags)"""
    top, left, bottom, right = rect
    rec = struct.pack(">iiiiH", top, left, bottom, right, len(chans))
    for cid, data in chans:
        rec += struct.pack(">hI", cid, len(data))
    flags = 0 if visible else 2
    extra = b""
    if mask:
        (mt, ml, mb, mr), default, mflags = mask
        mdata = struct.pack(">iiiiBB", mt, ml, mb, mr, default, mflags) + b"\x00\x00"
        extra += struct.pack(">I", len(mdata)) + mdata
    else:
        extra += struct.pack(">I", 0)
    extra += struct.pack(">I", 0)  # blending ranges
    raw_name = name.encode("cp1252", "replace")[:255]
    extra += bytes([len(raw_name)]) + raw_name
    extra += b"\x00" * ((4 - ((1 + len(raw_name)) % 4)) % 4)
    if section is not None:
        extra += struct.pack(">4s4sII", b"8BIM", b"lsct", 4, section)
    if luni:
        enc = luni.encode("utf-16-be")
        extra += struct.pack(">4s4sII", b"8BIM", b"luni", 4 + len(enc),
                             len(luni)) + enc
        if (4 + len(enc)) % 2:
            extra += b"\x00"
    for key, payload in (addl or []):
        extra += struct.pack(">4s4sI", b"8BIM", key, len(payload)) + payload
        if len(payload) % 2:
            extra += b"\x00"
    rec += struct.pack(">4s4sBBBBI", b"8BIM", blend, opacity, clipping,
                       flags, 0, len(extra)) + extra
    return rec, b"".join(d for _, d in chans)


def _psd(w, h, layers, mode=3, depth=8, composite_planes=None):
    n_color = psd_decode._COLOR_CHANNELS[mode]
    if composite_planes is None:
        composite_planes = [bytes([200]) * (w * h)] * n_color
    header = (b"8BPS" + struct.pack(">H", 1) + b"\x00" * 6
              + struct.pack(">HIIHH", len(composite_planes), h, w, depth, mode))
    records = b"".join(r for r, _ in layers)
    chan_data = b"".join(d for _, d in layers)
    info = struct.pack(">h", len(layers)) + records + chan_data
    if len(info) % 2:
        info += b"\x00"
    lm = struct.pack(">I", len(info)) + info + struct.pack(">I", 0)
    secs = struct.pack(">I", 0) + struct.pack(">I", 0)
    secs += struct.pack(">I", len(lm)) + lm
    return header + secs + struct.pack(">H", 0) + b"".join(composite_planes)


def _rgb_layer(name, rect, rgba, comp=0, **kw):
    top, left, bottom, right = rect
    lw, lh = right - left, bottom - top
    chans = []
    for c, cid in enumerate((0, 1, 2, -1)):
        plane = bytes(rgba[i * 4 + c] for i in range(lw * lh))
        chans.append((cid, _channel(plane, lw, lh, comp)))
    return _layer(name, rect, chans, **kw)


class PsdLayersTest(unittest.TestCase):
    def test_roundtrip_export_import_group_hidden_blend(self):
        w, h = 4, 3
        red = b"\xff\x00\x00\xff" * (w * h)
        blue = b"\x00\x00\xff\x80" * (w * h)
        layers = [
            {"name": "Fundo", "opacity": 1.0, "visible": True,
             "blend": "source-over", "rgba": red},
            {"name": "</Group>", "section_type": 3, "rgba": b""},
            {"name": "Oculta", "opacity": 0.5, "visible": False,
             "blend": "multiply", "rgba": blue},
            {"name": "Pasta A", "section_type": 2, "opacity": 1.0,
             "visible": True, "rgba": b""},
        ]
        doc = psd_decode.decode_psd_layers(
            psd_export.export_psd(w, h, layers, red))
        names = [l["name"] for l in doc["layers"]]
        self.assertEqual(names, ["Fundo", "Oculta", "Pasta A"])
        oculta, pasta = doc["layers"][1], doc["layers"][2]
        self.assertFalse(oculta["visible"])
        self.assertAlmostEqual(oculta["opacity"], 0.5, delta=0.01)
        self.assertEqual(oculta["blend"], "multiply")
        self.assertEqual(bytes(oculta["rgba"][:4]), b"\x00\x00\xff\x80")
        self.assertTrue(pasta["is_group"] and pasta["collapsed"])
        self.assertEqual(oculta["group_index"], 2)

    def test_offset_rle_zip_luni_mask_unknown_blend_empty(self):
        w, h = 6, 4
        # camada 2x2 deslocada (top=1,left=2), RLE, nome unicode
        small = bytes([10, 20, 30, 255] * 4)
        l1 = _rgb_layer("rascunho", (1, 2, 3, 4), small, comp=1,
                        luni="Traço final", blend=b"mul ")
        # camada cheia ZIP com mascara metade + blend desconhecido
        full = bytes([0, 255, 0, 255] * (w * h))
        mask_plane = bytes([255, 255, 255, 0, 0, 0] * h)
        top, left, bottom, right = 0, 0, h, w
        chans = []
        for c, cid in enumerate((0, 1, 2, -1)):
            plane = bytes(full[i * 4 + c] for i in range(w * h))
            chans.append((cid, _channel(plane, w, h, comp=2)))
        chans.append((-2, _channel(mask_plane, w, h, comp=0)))
        l2 = _layer("Verde", (0, 0, h, w), chans, blend=b"diss",
                    mask=((0, 0, h, w), 255, 0))
        l3 = _layer("Vazia", (0, 0, 0, 0), [])
        doc = psd_decode.decode_psd_layers(_psd(w, h, [l1, l2, l3]))
        a, b, c = doc["layers"]
        self.assertEqual(a["name"], "Traço final")
        self.assertEqual(a["blend"], "multiply")
        px = lambda rgba, x, y: bytes(rgba[(y * w + x) * 4:(y * w + x) * 4 + 4])
        self.assertEqual(px(a["rgba"], 2, 1), bytes([10, 20, 30, 255]))
        self.assertEqual(px(a["rgba"], 0, 0), b"\x00\x00\x00\x00")
        self.assertEqual(b["blend"], "dissolve")  # Fase 5.4: diss mapeado
        # Fase 1.1: mascara preservada editavel, alfa intacto
        self.assertEqual(px(b["rgba"], 0, 0)[3], 255)
        self.assertEqual(px(b["rgba"], 5, 0)[3], 255)
        self.assertEqual(b["mask"][0], 255)   # mascara branca revela
        self.assertEqual(b["mask"][5], 0)     # mascara preta oculta
        self.assertTrue(b["mask_enabled"])
        self.assertEqual(bytes(c["rgba"]), b"\x00" * (w * h * 4))
        joined = " ".join(doc["warnings"])
        self.assertNotIn("diss", joined)  # diss mapeado na 5.4
        self.assertIn("Máscara", joined)

    def test_grayscale_layers_and_composite_fallback(self):
        w, h = 3, 2
        gray = bytes([0, 64, 128, 255, 10, 20])
        alpha = bytes([255, 128, 0, 255, 255, 255])
        lyr = _layer("Cinza", (0, 0, h, w),
                     [(0, _channel(gray, w, h)), (-1, _channel(alpha, w, h))])
        doc = psd_decode.decode_psd_layers(
            _psd(w, h, [lyr], mode=1, composite_planes=[gray]))
        rgba = doc["layers"][0]["rgba"]
        self.assertEqual(bytes(rgba[0::4]), gray)
        self.assertEqual(bytes(rgba[3::4]), alpha)
        # sem camadas: decode_psd_layers levanta; servidor cai p/ composite
        bare = _psd(w, h, [], mode=1, composite_planes=[gray])
        # _psd com 0 camadas gera info so com contagem; forca secao vazia:
        with self.assertRaises(ValueError):
            psd_decode.decode_psd_layers(bare)
        import studio_server as srv
        btpic, warnings = srv._psd_layered_btpic(bare)
        self.assertIsNone(btpic)
        self.assertTrue(warnings)
        btpic, _ = srv._psd_layered_btpic(
            _psd(w, h, [lyr], mode=1, composite_planes=[gray]))
        self.assertEqual(btpic["layers"][0]["name"], "Cinza")
        self.assertTrue(btpic["layers"][0]["data_url"].startswith(
            "data:image/png;base64,"))


class WildcardGalleryTest(unittest.TestCase):
    def test_controls_present(self):
        html = (ROOT / "studio_ui.html").read_text(encoding="utf-8")
        self.assertIn('placeholder="Filtrar arquivos... (ex.: *.psd)"', html)
        self.assertIn('id="gallery-search"', html)
        self.assertIn('id="gallery-sort"', html)
        self.assertIn('value="type">Organizar: tipo/extensão (agrupado)', html)
        studio = (ROOT / "ui" / "studio.js").read_text(encoding="utf-8")
        self.assertIn("bt_gallery_sort", studio)
        self.assertIn("applyGalleryFilters", studio)
        self.assertIn("PSD com ${d.btpic.layers.length} camada(s)", studio)
        pixel = (ROOT / "ui" / "pixel_editor.js").read_text(encoding="utf-8")
        self.assertIn("loadBtpicData(d.btpic, file.name)", pixel)

    @unittest.skipUnless(shutil.which("node"), "node ausente")
    def test_wildcard_and_gallery_sort_in_node(self):
        harness = """
global.window = {};
global.document = { getElementById: () => null,
  querySelector: () => null, addEventListener: () => {} };
global.localStorage = { getItem: () => null, setItem: () => {} };
require(%s);
const m = window.btWildcardMatch;
const fs2 = require('fs').readFileSync(%s, 'utf8');
const sortSrc = fs2.match(/window\\.btGallerySortCards = [\\s\\S]*?\\n};/)[0];
eval(sortSrc);
const cards = [{name:'b.jpg',ext:'.jpg'},{name:'a.psd',ext:'.psd'},
               {name:'c.psd',ext:'.psd'},{name:'d.png',ext:'.png'}];
console.log(JSON.stringify({
  psd: m('*.psd', ['02.PSD']), psdx: m('*.psd', ['02.psdx']),
  ps: m('*.ps*', ['a.psb']), nome: m('*nome*', ['xNomey.png']),
  nomeExt: m('nome*.ext', ['nome2.ext']), sub: m('psd', ['a.psd']),
  esc: m('a+b*.png', ['a+b1.png']), escNo: m('a+b*.png', ['aaab1.png']),
  path: m('*.psd', ['pasta/02.psd']), empty: m('', ['x']),
  type: window.btGallerySortCards(cards, 'type').map(c => c.name),
  asc: window.btGallerySortCards(cards, 'name-asc').map(c => c.name),
  def: window.btGallerySortCards(cards, 'default').map(c => c.name),
}));
""" % (json.dumps(str(ROOT / "ui" / "project_ide.js")),
       json.dumps(str(ROOT / "ui" / "studio.js")))
        with tempfile.NamedTemporaryFile(
                "w", suffix=".js", delete=False, encoding="utf-8") as fh:
            fh.write(harness)
            tmp = fh.name
        try:
            out = subprocess.run(["node", tmp], capture_output=True,
                                 text=True, encoding="utf-8", errors="replace")
        finally:
            os.unlink(tmp)
        self.assertEqual(out.returncode, 0, out.stderr)
        got = json.loads(out.stdout.strip().splitlines()[-1])
        self.assertEqual(got, {
            "psd": True, "psdx": False, "ps": True, "nome": True,
            "nomeExt": True, "sub": True, "esc": True, "escNo": False,
            "path": True, "empty": True,
            "type": ["b.jpg", "d.png", "a.psd", "c.psd"],
            "asc": ["a.psd", "b.jpg", "c.psd", "d.png"],
            "def": ["b.jpg", "a.psd", "c.psd", "d.png"],
        })


if __name__ == "__main__":
    unittest.main()

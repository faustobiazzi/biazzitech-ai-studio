#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Camada de texto PSD (TySh) editável.

Regressão (2026-12-18): PSD em camadas importava texto só como raster
cacheado; Fausto pediu texto editável. Texto simples nasce textData com
o raster preservado no canvas até editar/mover; complexo (estilos
mistos, warp, vertical) fica raster + texto guardado p/ recuperar.
"""
import json
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))
import _env  # noqa: F401
import psd_decode
from test_psd_layers_search import _channel, _layer, _psd


def _unicode(s):
    enc = s.encode("utf-16-be")
    return struct.pack(">I", len(s)) + enc


def _ident(s):
    raw = s.encode("latin-1")
    if len(raw) == 4:
        return struct.pack(">I", 0) + raw
    return struct.pack(">I", len(raw)) + raw


def _descriptor(class_id, items):
    """items: [(key, type4, payload_bytes)]"""
    out = _unicode("") + _ident(class_id) + struct.pack(">I", len(items))
    for key, typ, payload in items:
        out += _ident(key) + typ + payload
    return out


def _engine_string(s):
    raw = b"\xfe\xff" + s.encode("utf-16-be")
    return "(" + "".join("\\%03o" % b for b in raw) + ")"


def _engine_data(text, styles, just=2, font="ComicSansMS-Bold"):
    """styles: [(run_length, font_size)] — 1+ trechos."""
    runs = []
    lengths = []
    for ln, size in styles:
        lengths.append(str(ln))
        runs.append(
            "<< /StyleSheet << /StyleSheetData << /Font 1 "
            f"/FontSize {size} /Tracking 50 /AutoLeading false /Leading 30.0 "
            "/FillColor << /Type 1 /Values [ 1.0 1.0 0.0 0.0 ] >> "
            ">> >> >>")
    ed = (
        "<< /EngineDict << /Editor << /Text "
        + _engine_string(text + "\r")
        + " >> /ParagraphRun << /RunArray [ << /ParagraphSheet "
        f"<< /Properties << /Justification {just} >> >> >> ] "
        f"/RunLengthArray [ {len(text) + 1} ] >> "
        "/StyleRun << /RunArray [ " + " ".join(runs) + " ] "
        "/RunLengthArray [ " + " ".join(lengths) + " ] >> >> "
        "/ResourceDict << /FontSet [ "
        "<< /Name " + _engine_string("AdobeInvisFont") + " >> "
        "<< /Name " + _engine_string(font) + " >> ] >> >>")
    return ed.encode("ascii")


def _tysh(text, styles=None, just=2, warp=b"warpNone", ornt=b"Hrzn",
          font="ComicSansMS-Bold", transform=(1, 0, 0, 1, 10, 20)):
    if styles is None:
        styles = [(len(text) + 1, 24.0)]
    engine = _engine_data(text, styles, just=just, font=font)
    desc = _descriptor("TxLr", [
        ("Txt ", b"TEXT", _unicode(text)),
        ("Ornt", b"enum", _ident("Ornt") + _ident(ornt.decode())),
        ("EngineData", b"tdta",
         struct.pack(">I", len(engine)) + engine),
    ])
    warp_desc = _descriptor("warp", [
        ("warpStyle", b"enum", _ident("warpStyle") + _ident(warp.decode())),
    ])
    return (struct.pack(">H", 1) + struct.pack(">6d", *transform)
            + struct.pack(">H", 50) + struct.pack(">I", 16) + desc
            + struct.pack(">H", 1) + struct.pack(">I", 16) + warp_desc
            + struct.pack(">4d", 10, 20, 170, 80))


def _text_psd(tysh, rect=(20, 10, 80, 170), w=200, h=100):
    top, left, bottom, right = rect
    lw, lh = right - left, bottom - top
    chans = []
    for cid in (0, 1, 2, -1):
        plane = bytes([255 if cid == -1 else 0]) * (lw * lh)
        chans.append((cid, _channel(plane, lw, lh)))
    lyr = _layer("Balão", rect, chans, addl=[(b"TySh", tysh)])
    return _psd(w, h, [lyr])


class PsdTextLayerTest(unittest.TestCase):
    def test_simple_text_becomes_editable(self):
        text = "Olá, balão!\rSegunda linha"
        doc = psd_decode.decode_psd_layers(_text_psd(_tysh(text)))
        lyr = doc["layers"][0]
        td = lyr["text_data"]
        self.assertIsNotNone(td)
        self.assertEqual(td["text"], "Olá, balão!\nSegunda linha")
        self.assertEqual(td["font"], "Comic Sans MS")
        self.assertTrue(td["bold"])
        self.assertFalse(td["italic"])
        self.assertEqual(td["size"], 24.0)
        self.assertEqual(td["color"], "#ff0000")
        self.assertEqual(td["align"], "center")
        self.assertAlmostEqual(td["letterSpacing"], 1.2)   # tracking 50
        self.assertAlmostEqual(td["lineHeight"], 1.25)     # leading 30/24
        self.assertEqual((td["cx"], td["cy"]), (90, 50))   # centro bounds
        self.assertTrue(lyr["psd_text"]["editable"])
        self.assertEqual(lyr["psd_text"]["font"], "ComicSansMS-Bold")
        # raster original continua no canvas (aparência até editar)
        self.assertTrue(any(lyr["rgba"][3::4]))
        self.assertIn("editável", " ".join(doc["warnings"]))

    def test_server_btpic_carries_text_data_and_raster(self):
        import studio_server as srv
        btpic, warnings = srv._psd_layered_btpic(
            _text_psd(_tysh("Texto editável")))
        item = btpic["layers"][0]
        self.assertEqual(item["textData"]["text"], "Texto editável")
        self.assertTrue(item["psdText"]["editable"])
        self.assertTrue(item["data_url"].startswith("data:image/png"))
        # round-trip .btpic (JSON) mantém editável
        again = json.loads(json.dumps(btpic))
        self.assertEqual(again["layers"][0]["textData"]["font"],
                         "Comic Sans MS")
        self.assertTrue(warnings)

    def test_mixed_styles_fallback_keeps_text(self):
        text = "Grande pequeno"
        tysh = _tysh(text, styles=[(7, 36.0), (len(text) - 6, 12.0)])
        doc = psd_decode.decode_psd_layers(_text_psd(tysh))
        lyr = doc["layers"][0]
        self.assertIsNone(lyr["text_data"])
        self.assertFalse(lyr["psd_text"]["editable"])
        self.assertIn("múltiplos estilos", lyr["psd_text"]["reason"])
        self.assertEqual(lyr["psd_text"]["text"], text)
        self.assertIsNotNone(lyr["psd_text"]["suggestedTextData"])
        self.assertIn("recuperar", " ".join(doc["warnings"]))

    def test_warp_and_vertical_fallback(self):
        for kw, frag in (({"warp": b"warpArc"}, "warp"),
                         ({"ornt": b"Vrtc"}, "vertical")):
            doc = psd_decode.decode_psd_layers(
                _text_psd(_tysh("Texto", **kw)))
            lyr = doc["layers"][0]
            self.assertIsNone(lyr["text_data"], kw)
            self.assertIn(frag, lyr["psd_text"]["reason"])

    def test_corrupt_tysh_falls_back_to_raster(self):
        doc = psd_decode.decode_psd_layers(_text_psd(b"\x00\x01lixo"))
        lyr = doc["layers"][0]
        self.assertIsNone(lyr["text_data"])
        self.assertIn("ilegível", lyr["psd_text"]["reason"])
        self.assertTrue(any(lyr["rgba"][3::4]))

    def test_transform_scales_size_and_rotation(self):
        # escala vertical 2x: FontSize 24 -> 48px no documento
        tysh = _tysh("Escala", transform=(2, 0, 0, 2, 10, 20))
        doc = psd_decode.decode_psd_layers(
            _text_psd(tysh, rect=(20, 10, 140, 330), w=400, h=200))
        td = doc["layers"][0]["text_data"]
        self.assertIsNotNone(td)
        self.assertEqual(td["size"], 48.0)
        self.assertEqual(td["scaleX"], 100.0)

    def test_editor_preserves_and_recovers_psd_text(self):
        pixel = (ROOT / "ui" / "pixel_editor.js").read_text(encoding="utf-8")
        self.assertIn("psdText: l.psdText || null", pixel)
        self.assertIn("nl.psdText = ld.psdText", pixel)
        self.assertIn("copy.psdText", pixel)
        self.assertIn("edRecoverPsdText", pixel)
        self.assertIn("Recuperar texto", pixel)
        tree = (ROOT / "ui" / "project_ide.js").read_text(encoding="utf-8")
        self.assertIn("d.warnings", tree)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Acentos em .txt/.md: detectar UTF-8/cp1252/BOM/UTF-16 e preservar ao salvar."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import doc_editor

FRASE = "Acentuação: coração, justiça, ônibus, maçã, “aspas” — travessão…"


class TextEncodingTests(unittest.TestCase):
    def test_cp1252_nao_vira_replacement(self):
        raw = FRASE.encode("cp1252")
        text, enc = doc_editor.decode_text_bytes(raw)
        self.assertEqual(enc, "cp1252")
        self.assertEqual(text, FRASE)
        self.assertNotIn("�", text)
        self.assertEqual(doc_editor.encode_text_bytes(text, enc), raw)

    def test_utf8_e_bom(self):
        text, enc = doc_editor.decode_text_bytes(FRASE.encode("utf-8"))
        self.assertEqual((text, enc), (FRASE, "utf-8"))
        raw = b"\xef\xbb\xbf" + FRASE.encode("utf-8")
        text, enc = doc_editor.decode_text_bytes(raw)
        self.assertEqual((text, enc), (FRASE, "utf-8-sig"))
        self.assertEqual(doc_editor.encode_text_bytes(text, enc), raw)

    def test_utf16_com_e_sem_bom(self):
        for enc, bom in (("utf-16-le", b"\xff\xfe"), ("utf-16-be", b"\xfe\xff")):
            raw = bom + FRASE.encode(enc)
            text, got = doc_editor.decode_text_bytes(raw)
            self.assertEqual((text, got), (FRASE, enc))
            self.assertEqual(doc_editor.encode_text_bytes(text, got), raw)
        text, enc = doc_editor.decode_text_bytes(FRASE.encode("utf-16-le"))
        self.assertEqual((text, enc), (FRASE, "utf-16-le"))

    def test_doc_roundtrip_texto(self):
        doc = doc_editor.text_to_doc("# Título\n" + FRASE, "nota.md")
        self.assertEqual(doc["blocks"][0]["type"], "h1")
        back = doc_editor.doc_to_text(doc)
        self.assertIn("# Título", back)
        self.assertIn(FRASE, back)

    def test_rotas_usam_codec(self):
        server = (ROOT / "studio_server.py").read_text(encoding="utf-8")
        self.assertIn("decode_text_bytes", server)
        self.assertIn("encode_text_bytes", server)
        self.assertNotIn('raw.decode("utf-8", errors="replace")', server)
        js = (ROOT / "ui" / "doc_editor.js").read_text(encoding="utf-8")
        self.assertIn("docState.encoding", js)


if __name__ == "__main__":
    unittest.main()

"""Testes do patch v1.10.26: texto alternativo editável por página.

Escopo aprovado pelo Fausto (2026-12-06, versão mínima):
- Campo opcional alt_text por página (miolo, capa, contracapa,
  lombada e alerta), editado pelo menu de contexto da miniatura num
  diálogo acessível; escrever, editar e limpar.
- Persistência no .btpic v2 com compatibilidade para trás: arquivo
  sem a chave abre igual, página sem descrição continua sem a chave.
- Leitor de tela: o palco anuncia "Página X de Y. <descrição>" e a
  miniatura expõe se tem ou não descrição, sem despejar o texto.
- Indicador discreto (selo ALT) só quando alguma página já tem
  descrição — quem não usa não é punido.
- Exportação: .btpic v2 carrega; PNG leva chunk iTXt Description
  (UTF-8); prévia de impressão usa a descrição no alt da imagem;
  PDF NÃO leva (PDF com tags é passo separado), JPG/PSD/SVG também
  não nesta versão. Nada gerado por IA.
"""
import base64
import binascii
import json
import os
import shutil
import struct
import subprocess
import tempfile
import unittest

from _env import ROOT  # noqa: F401
import btpic


def _page(**kw):
    pg = {"w": 1240, "h": 1754, "paper": "A4", "dpi": 150,
          "bleed": {"enabled": False, "mm": 3},
          "marks": {"enabled": False, "include_in_proof": False},
          "layout_id": None, "layers": [{"name": "Fundo"}]}
    pg.update(kw)
    return pg


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _extract_fn(js, marker):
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


class TestBtpicAltText(unittest.TestCase):
    def test_normalize(self):
        self.assertEqual(btpic.normalize_alt_text("  capa azul  "), "capa azul")
        self.assertEqual(btpic.normalize_alt_text(None), "")
        self.assertEqual(btpic.normalize_alt_text(42), "")
        self.assertEqual(btpic.normalize_alt_text(["x"]), "")

    def test_v2_com_e_sem_alt_valida_e_roundtrip(self):
        doc = {"format": "biazzitech-pic-v2", "version": 2, "pages": [
            _page(is_cover_front=True, alt_text="Capa: a heroína na porta."),
            _page(alt_text="Quadro 1: ela diz 'quem está aí?'"),
            _page(),  # sem a chave: arquivo antigo / sem descrição
            _page(is_cover_back=True, alt_text="Contracapa com sinopse."),
            _page(is_spine=True, alt_text="Lombada: título e autor."),
            _page(is_alert=True, alt_text="Aviso de leitura da direita para a esquerda."),
        ]}
        ok, err = btpic.validate_btpic(doc)
        self.assertTrue(ok, err)
        back = json.loads(json.dumps(doc))
        self.assertEqual(back["pages"][0]["alt_text"], "Capa: a heroína na porta.")
        self.assertNotIn("alt_text", back["pages"][2])
        self.assertEqual(back["pages"][5]["alt_text"],
                         "Aviso de leitura da direita para a esquerda.")

    def test_v2_alt_invalido_recusado(self):
        for bad in (42, ["x"], {"x": 1}, "x" * (btpic.ALT_TEXT_MAX + 1)):
            doc = {"format": "biazzitech-pic-v2", "version": 2,
                   "pages": [_page(alt_text=bad)]}
            ok, err = btpic.validate_btpic(doc)
            self.assertFalse(ok, bad)
            self.assertIn("alt_text", err)

    def test_wrap_v1_sem_alt_nao_inventa_campo(self):
        v2 = btpic.wrap_v1_to_v2({"format": "biazzitech-pic-v1", "w": 10,
                                  "h": 10, "layers": []})
        self.assertNotIn("alt_text", v2["pages"][0])
        ok, err = btpic.validate_btpic(v2)
        self.assertTrue(ok, err)

    def test_wrap_v1_com_alt_preserva(self):
        v2 = btpic.wrap_v1_to_v2({"format": "biazzitech-pic-v1", "w": 10,
                                  "h": 10, "layers": [],
                                  "alt_text": "  descrição antiga  "})
        self.assertEqual(v2["pages"][0]["alt_text"], "descrição antiga")


class TestAltTextJsPuro(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")

    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        fns = "\n".join(_extract_fn(self.js, m) for m in (
            "function pageDisplayName(", "function pageNumberLabel(",
            "function mioloIndices(", "function normalizeAltText(",
            "function pageAltText(", "function pageAccessibleName(",
            "function stageAccessibleName(", "function altTextEntries(",
            "function pngCrc32(", "function pngWithAltText(",
            "function pageContextMenuItems(",
        ))
        harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fns, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        return json.loads(res.stdout.strip())

    METAS = json.dumps([
        {"is_cover_front": True, "alt_text": "Capa: heroína na porta."},
        {"alt_text": "Quadro 1: ela abre a porta."},
        {},
        {"is_cover_back": True},
        {"is_spine": True, "alt_text": "Lombada com o título."},
    ])

    def test_nome_miniatura_com_e_sem(self):
        self.assertEqual(self._run(f"pageAccessibleName({self.METAS}, 1)"),
                         "Página 1 de 2, com texto alternativo")
        self.assertEqual(self._run(f"pageAccessibleName({self.METAS}, 2)"),
                         "Página 2 de 2, sem texto alternativo")
        self.assertEqual(self._run(f"pageAccessibleName({self.METAS}, 0)"),
                         "Capa, com texto alternativo")
        self.assertEqual(self._run(f"pageAccessibleName({self.METAS}, 3)"),
                         "Contracapa, sem texto alternativo")

    def test_palco_anuncia_descricao_ou_generico(self):
        self.assertEqual(self._run(f"stageAccessibleName({self.METAS}, 1, false, null)"),
                         "Página 1 de 2. Quadro 1: ela abre a porta.")
        self.assertEqual(self._run(f"stageAccessibleName({self.METAS}, 2, false, null)"),
                         "Palco do Editor de Imagens (página em edição)")
        self.assertEqual(self._run(f"stageAccessibleName({self.METAS}, 0, false, null)"),
                         "Capa. Capa: heroína na porta.")
        self.assertEqual(self._run(f"stageAccessibleName({self.METAS}, 4, false, null)"),
                         "Lombada. Lombada com o título.")

    def test_palco_dupla_na_ordem_de_leitura(self):
        out = self._run(f"stageAccessibleName({self.METAS}, 1, true, {{left:1,right:2}})")
        self.assertEqual(out, "Palco do Editor de Imagens. Página 1 de 2: "
                              "Quadro 1: ela abre a porta. Página 2 de 2: sem texto alternativo")

    def test_entries_ordem_do_documento(self):
        out = self._run(f"altTextEntries({self.METAS})")
        self.assertEqual([e["label"] for e in out],
                         ["Capa", "Página 1 de 2", "Página 2 de 2", "Contracapa", "Lombada"])
        self.assertEqual(out[2]["alt_text"], "")

    def test_menu_todas_as_paginas_tem_alt_text(self):
        for kind in ("miolo", "cover", "back", "spine", "alert"):
            out = self._run(f"pageContextMenuItems('{kind}', {{hasAltText:false}})")
            ids = [i["id"] for i in out if i.get("id")]
            self.assertIn("alt-text", ids, kind)
            item = [i for i in out if i.get("id") == "alt-text"][0]
            self.assertIn("sem descrição", item["label"])
        out = self._run("pageContextMenuItems('miolo', {hasAltText:true})")
        item = [i for i in out if i.get("id") == "alt-text"][0]
        self.assertIn("✓", item["label"])

    def test_png_itxt_description_utf8_e_crc(self):
        # PNG 1x1 válido montado aqui (IHDR + IDAT + IEND, CRCs certos).
        def chunk(name, body):
            return (struct.pack(">I", len(body)) + name + body
                    + struct.pack(">I", binascii.crc32(name + body) & 0xffffffff))
        import zlib
        ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0)
        idat = zlib.compress(b"\x00\xff\x00\x00\xff")
        png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
               + chunk(b"IDAT", idat) + chunk(b"IEND", b""))
        png_b64 = base64.b64encode(png).decode("ascii")
        expr = ("(() => { const b = Uint8Array.from(Buffer.from('%s','base64'));"
                " const out = pngWithAltText(b, 'Descrição com acento e fala');"
                " const out2 = pngWithAltText(out, 'Outra descrição');"
                " return {same: pngWithAltText(b, '  ') === b,"
                " b64: Buffer.from(out2).toString('base64')}; })()") % png_b64
        out = self._run(expr)
        self.assertTrue(out["same"])  # sem descrição: bytes intactos
        data = base64.b64decode(out["b64"])
        self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
        chunks = []
        pos = 8
        while pos + 12 <= len(data):
            (length,) = struct.unpack(">I", data[pos:pos + 4])
            name = data[pos + 4:pos + 8].decode("ascii")
            body = data[pos + 8:pos + 8 + length]
            (crc,) = struct.unpack(">I", data[pos + 8 + length:pos + 12 + length])
            self.assertEqual(crc, binascii.crc32(data[pos + 4:pos + 8 + length]) & 0xffffffff)
            chunks.append((name, body))
            pos += 12 + length
            if name == "IEND":
                break
        names = [n for n, _ in chunks]
        self.assertEqual(names[0], "IHDR")
        self.assertEqual(names[1], "iTXt")  # logo depois do IHDR
        itxt = [b for n, b in chunks if n == "iTXt"]
        self.assertEqual(len(itxt), 1)  # reexportar não duplica
        self.assertTrue(itxt[0].startswith(b"Description\x00\x00\x00pt-BR\x00\x00"))
        self.assertTrue(itxt[0].endswith("Outra descrição".encode("utf-8")))


class TestAltTextEstatico(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")
        cls.html = _load("studio_ui.html")
        cls.css = _load("ui/studio.css")
        cls.manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")

    def test_dialogo_acessivel_no_html(self):
        self.assertIn('id="ed-alt-text-modal"', self.html)
        self.assertIn('aria-labelledby="ed-alt-text-title"', self.html)
        self.assertIn('for="ed-alt-text-input"', self.html)
        self.assertIn('id="ed-alt-text-input"', self.html)
        for fn in ("edOpenAltTextDialog", "edCloseAltTextDialog",
                   "edSaveAltText", "edClearAltText"):
            self.assertIn(fn, self.js)
        for fn in ("edCloseAltTextDialog", "edSaveAltText", "edClearAltText"):
            self.assertIn(fn, self.html)

    def test_persistencia_build_e_load(self):
        # Serializa só quando há descrição; carrega normalizando.
        self.assertGreaterEqual(
            self.js.count("...(pageAltText(meta) ? { alt_text: pageAltText(meta) } : {})"), 2)
        self.assertIn("alt_text: normalizeAltText(p.alt_text)", self.js)
        self.assertIn("alt_text: '',", self.js)  # meta padrão sem descrição

    def test_palco_e_miniatura_anunciam(self):
        self.assertIn("stageAccessibleName(metas, state.activePage", self.js)
        self.assertIn("pageAccessibleName(metas, i)", self.js)
        self.assertIn("ed-page-alt-badge", self.js)
        self.assertIn(".ed-page-alt-badge", self.css)
        self.assertIn(".ed-page-alt-badge.is-missing", self.css)
        # Selo só quando alguma página já tem descrição.
        self.assertIn("const anyAltText = metas.some(m => pageAltText(m))", self.js)

    def test_exportacao_onde_vai_e_onde_nao_vai(self):
        self.assertIn("pngWithAltText", self.js)
        self.assertIn("iTXt Description", self.js)
        # Prévia de impressão: alt da imagem é a descrição.
        self.assertIn("escHtml(p.alt_text || p.name)", self.js)
        # PDF leva como PDF marcado opcional (v1.10.29), dito na dica.
        self.assertIn("Incluir texto alternativo no PDF (PDF marcado)", self.js)
        # Salvar em v1 avisa que perde a descrição.
        self.assertIn("só existe no .btpic v2", self.js)

    def test_manual_secao_22_e_print_41(self):
        self.assertIn("## 22. Texto alternativo por página", self.manual)
        self.assertIn("[PRINT: 59-texto-alternativo.png]", self.manual)
        self.assertIn("59-texto-alternativo.png", self.manual)


if __name__ == "__main__":
    unittest.main()

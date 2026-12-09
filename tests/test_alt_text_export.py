"""Testes do patch v1.10.27: exportação acompanhante do alt text.

Escopo aprovado pelo Fausto (2026-12-06, "Faça isso"): arquivo
acompanhante com as descrições em ordem de leitura, pronto para colar
onde for publicar, porque o metadado do PNG pode ser removido no
upload pelas plataformas.
- .txt legível (cabeçalho por página + descrição; sem descrição
  marcado explicitamente) e .json estruturado (lista em ordem de
  leitura com tipo, número/rótulo e alt_text, vazios explícitos).
- Ordem de leitura respeitando Ocidental/Mangá: capa primeiro, alerta
  antes do miolo no ocidental e depois no mangá, miolo numerado
  "Página X de Y" só do miolo, contracapa e lombada no fim.
- Nome derivado do documento com sufixo _texto-alternativo, UTF-8.
- Não muda o resto: .btpic/PNG/prévia continuam; PDF/JPG/PSD/SVG
  continuam sem alt (PDF com tags é passo separado). Sem IA.
"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest

from _env import ROOT  # noqa: F401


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


class TestAltTextExportPuro(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")

    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        fns = "\n".join(_extract_fn(self.js, m) for m in (
            "function normalizeReadingDirection(",
            "function pageDisplayName(", "function pageKind(",
            "function pageNumberLabel(", "function mioloIndices(",
            "function normalizeAltText(", "function pageAltText(",
            "function normalizeAltPanels(", "function pageAltPanels(",
            "function altPanelBounds(", "function altPanelReadingOrder(",
            "function altPanelsReadingEntries(",
            "function altTextReadingEntries(",
            "function altTextCompanionTxt(",
            "function altTextCompanionJson(",
            "function altTextCompanionFileName(",
        ))
        harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fns, expr)
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False,
                                         encoding="utf-8") as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True,
                                 text=True, timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        return json.loads(res.stdout.strip())

    # Ordem armazenada ocidental: capa, alerta, miolo 1, miolo 2,
    # contracapa, lombada.
    OCIDENTAL = json.dumps([
        {"is_cover_front": True, "alt_text": "Capa: heroína na porta."},
        {"is_alert": True, "alt_text": "Aviso de leitura."},
        {"alt_text": "Quadro 1: ela abre a porta e diz “quem está aí?”"},
        {},
        {"is_cover_back": True},
        {"is_spine": True, "alt_text": "Lombada com o título."},
    ], ensure_ascii=False)
    # Mesmas páginas na ordem armazenada do mangá: o alerta muda de
    # ponta (depois do miolo); o resto não reordena.
    MANGA = json.dumps([
        {"is_cover_front": True, "alt_text": "Capa: heroína na porta."},
        {"alt_text": "Quadro 1: ela abre a porta e diz “quem está aí?”"},
        {},
        {"is_alert": True, "alt_text": "Aviso de leitura."},
        {"is_cover_back": True},
        {"is_spine": True, "alt_text": "Lombada com o título."},
    ], ensure_ascii=False)

    def test_ordem_ocidental(self):
        out = self._run(f"altTextReadingEntries({self.OCIDENTAL}, 'ocidental')")
        self.assertEqual([e["label"] for e in out],
                         ["Capa", "Página de alerta", "Página 1 de 2",
                          "Página 2 de 2", "Contracapa", "Lombada"])
        self.assertEqual([e["kind"] for e in out],
                         ["cover", "alert", "miolo", "miolo", "back", "spine"])
        self.assertEqual([e["order"] for e in out], [1, 2, 3, 4, 5, 6])
        self.assertEqual(out[2]["page_number"], 1)
        self.assertEqual(out[2]["page_total"], 2)
        self.assertIsNone(out[0]["page_number"])
        self.assertEqual(out[3]["alt_text"], "")
        self.assertFalse(out[3]["has_alt_text"])
        self.assertTrue(out[2]["has_alt_text"])

    def test_ordem_manga_alerta_no_fim_do_miolo(self):
        out = self._run(f"altTextReadingEntries({self.MANGA}, 'manga')")
        self.assertEqual([e["label"] for e in out],
                         ["Capa", "Página 1 de 2", "Página 2 de 2",
                          "Página de alerta", "Contracapa", "Lombada"])
        # Mesmo se a ordem armazenada ainda for a ocidental, a direção
        # manda: o alerta vai para depois do miolo no mangá.
        out2 = self._run(f"altTextReadingEntries({self.OCIDENTAL}, 'manga')")
        self.assertEqual([e["kind"] for e in out2],
                         ["cover", "miolo", "miolo", "alert", "back", "spine"])

    def test_txt_legivel_sem_descricao_explicito(self):
        txt = self._run(
            f"altTextCompanionTxt({self.OCIDENTAL}, 'ocidental', 'Minha HQ')")
        self.assertTrue(txt.startswith("Texto alternativo — Minha HQ\n"))
        self.assertIn("Direção de leitura: Ocidental", txt)
        self.assertIn("Capa\nCapa: heroína na porta.\n", txt)
        self.assertIn("Página 1 de 2\nQuadro 1: ela abre a porta", txt)
        self.assertIn("Página 2 de 2\n(sem descrição)\n", txt)
        self.assertIn("Contracapa\n(sem descrição)\n", txt)
        self.assertTrue(txt.endswith("Lombada\nLombada com o título.\n"))
        # Acentos/aspas sobrevivem (UTF-8 ao gravar o Blob).
        self.assertIn("“quem está aí?”", txt)
        manga = self._run(
            f"altTextCompanionTxt({self.MANGA}, 'manga', '')")
        self.assertIn("Direção de leitura: Mangá", manga)
        self.assertLess(manga.index("Página 2 de 2"),
                        manga.index("Página de alerta"))

    def test_json_valido_estruturado_vazios_explicitos(self):
        raw = self._run(
            f"altTextCompanionJson({self.MANGA}, 'manga', 'Minha HQ')")
        doc = json.loads(raw)
        self.assertEqual(doc["format"], "biazzitech-alt-text")
        self.assertEqual(doc["version"], 1)
        self.assertEqual(doc["title"], "Minha HQ")
        self.assertEqual(doc["reading_direction"], "manga")
        self.assertEqual([p["kind"] for p in doc["pages"]],
                         ["cover", "miolo", "miolo", "alert", "back", "spine"])
        self.assertEqual(doc["pages"][1]["label"], "Página 1 de 2")
        self.assertEqual(doc["pages"][2]["alt_text"], "")
        self.assertFalse(doc["pages"][2]["has_alt_text"])
        self.assertIn("heroína", doc["pages"][0]["alt_text"])

    def test_nome_do_arquivo(self):
        cases = [
            ("altTextCompanionFileName('Minha HQ', 'txt')",
             "Minha HQ_texto-alternativo.txt"),
            ("altTextCompanionFileName('minha-hq.btpic', 'json')",
             "minha-hq_texto-alternativo.json"),
            ("altTextCompanionFileName('', 'txt')",
             "arte_texto-alternativo.txt"),
            ("altTextCompanionFileName('  ', 'json')",
             "arte_texto-alternativo.json"),
            ("altTextCompanionFileName('a/b:c*d', 'txt')",
             "a_b_c_d_texto-alternativo.txt"),
            ("altTextCompanionFileName('História ção', 'txt')",
             "História ção_texto-alternativo.txt"),
        ]
        for expr, expected in cases:
            self.assertEqual(self._run(expr), expected, expr)


class TestAltTextExportEstatico(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")
        cls.html = _load("studio_ui.html")
        cls.manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")

    def test_formatos_no_modal_de_exportacao(self):
        self.assertIn('value="alt-txt"', self.html)
        self.assertIn('value="alt-json"', self.html)
        self.assertIn("edExportAltTextCompanion", self.js)
        self.assertIn("fmt === 'alt-txt' || fmt === 'alt-json'", self.js)
        # UTF-8 nos dois formatos e destino "escolher arquivo" com tipo.
        self.assertIn("text/plain;charset=utf-8", self.js)
        self.assertIn("application/json;charset=utf-8", self.js)
        self.assertIn("txt: { 'text/plain': ['.txt'] }", self.js)
        self.assertIn("json: { 'application/json': ['.json'] }", self.js)
        # Galeria não recebe o acompanhante (cai para o navegador).
        self.assertIn("dest === 'gallery' ? 'browser' : dest", self.js)

    def test_nao_mexe_no_que_ja_funciona(self):
        self.assertIn("pngWithAltText", self.js)
        self.assertIn("Incluir texto alternativo no PDF (PDF marcado)", self.js)
        self.assertIn("altTextCompanionTxt", self.js)

    def test_manual_acompanhante_e_print_42(self):
        self.assertIn("Arquivo acompanhante (patch v1.10.27)", self.manual)
        self.assertIn("_texto-alternativo.txt", self.manual)
        self.assertIn("[PRINT: 60-texto-alternativo-exportar.png]",
                      self.manual)


if __name__ == "__main__":
    unittest.main()

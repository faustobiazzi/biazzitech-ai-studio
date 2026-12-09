"""Alt text em PDF marcado (patch v1.10.29): opção na exportação do
Editor de Imagens usando a descrição definida pelo autor na criação/
edição da página (alt_text/alt_panels, v1.10.26–v1.10.28). Nada gerado
na exportação, sem IA, sem dependência nova (writer próprio stdlib).

Validação lendo o PDF de volta com parser cru dos objetos (pypdf não
é dependência): StructTreeRoot/ParentTree/MarkInfo/Lang, Figure/Alt
por página na ordem de leitura, MCID ligando o desenho, Mangá,
brochura/2-por-folha sem misturar alt, opt-out vencendo, opção
desligada sem tags, acentos/Unicode/escape, página sem descrição sem
alt inventado (artefato) e xref íntegro.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

import _env  # noqa: F401
import psd_export

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def _alts(pdf):
    """Textos /Alt na ordem em que aparecem no arquivo (= ordem de leitura)."""
    out = []
    for hexs in re.findall(rb"/Alt <FEFF([0-9A-F]+)>", pdf):
        out.append(bytes.fromhex(hexs.decode("ascii")).decode("utf-16-be"))
    return out


def _page(alt=None, kind=None, panels=None, color=b"\xff\x00\x00\xff"):
    page = {"rgba": color * 12, "width": 4, "height": 3,
            "paper": "A4", "dpi": 150}
    if alt is not None:
        page["alt_text"] = alt
    if kind:
        page["kind"] = kind
    if panels is not None:
        page["alt_panels"] = panels
    return page


def _doc_pages():
    return [
        _page("Capa: herói à janela, chuva lá fora.", "cover"),
        _page("Página um — ela abre a porta (devagar)."),
        _page(),  # sem descrição
        _page("Contracapa: sinopse e preço.", "back"),
    ]


class TestPdfMarcado(unittest.TestCase):
    def test_opcao_desligada_sem_tags(self):
        pdf = psd_export.export_image_booklet(_doc_pages(), {"compress": "none"})
        self.assertNotIn(b"StructTreeRoot", pdf)
        self.assertNotIn(b"/Alt", pdf)
        self.assertNotIn(b"/Marked", pdf)
        self.assertNotIn(b"BDC", pdf)
        self.assertNotIn(b"/Artifact", pdf)

    def test_opt_out_vence_a_opcao(self):
        pdf = psd_export.export_image_booklet(
            _doc_pages(),
            {"compress": "none", "include_alt_text": True, "alt_opt_out": True})
        self.assertNotIn(b"StructTreeRoot", pdf)
        self.assertNotIn(b"/Alt", pdf)

    def test_estrutura_marcada_e_alt_por_pagina_na_ordem(self):
        pdf = psd_export.export_image_booklet(
            _doc_pages(),
            {"compress": "none", "include_alt_text": True,
             "title": "Minha História"})
        self.assertIn(b"/MarkInfo << /Marked true >>", pdf)
        self.assertIn(b"/StructTreeRoot", pdf)
        self.assertIn(b"/ParentTree << /Nums [", pdf)
        self.assertIn(b"/Lang (pt-BR)", pdf)
        self.assertIn(b"/DisplayDocTitle true", pdf)
        self.assertEqual(len(re.findall(rb"/Type /StructElem /S /Figure", pdf)), 3)
        self.assertEqual(_alts(pdf), [
            "Capa: herói à janela, chuva lá fora.",
            "Página um — ela abre a porta (devagar).",
            "Contracapa: sinopse e preço.",
        ])
        # marked content ligando o desenho de cada página descrita
        self.assertEqual(len(re.findall(rb"/Figure <</MCID 0>> BDC", pdf)), 3)
        self.assertIn(b"/StructParents 0 /Tabs /S", pdf)
        # título do documento em UTF-16BE
        title_hex = "Minha História".encode("utf-16-be").hex().upper().encode()
        self.assertIn(b"/Title <FEFF" + title_hex + b">", pdf)

    def test_pagina_sem_descricao_vira_artefato_sem_alt_inventado(self):
        pdf = psd_export.export_image_booklet(
            _doc_pages(), {"compress": "none", "include_alt_text": True})
        self.assertIn(b"/Artifact BMC", pdf)
        for alt in _alts(pdf):
            self.assertNotIn("sem descrição", alt.lower())
            self.assertNotIn("imagem", alt.lower())

    def test_sem_descricao_nenhuma_sai_sem_tags(self):
        pdf = psd_export.export_image_booklet(
            [_page(), _page()], {"compress": "none", "include_alt_text": True})
        self.assertNotIn(b"StructTreeRoot", pdf)
        self.assertNotIn(b"/Alt", pdf)

    def test_manga_alerta_no_fim_da_ordem_de_leitura(self):
        pages = [
            _page("Capa mangá", "cover"),
            _page("STOP! lado errado", "alert"),
            _page("Miolo um"),
            _page("Miolo dois"),
            _page("Contracapa mangá", "back"),
        ]
        oc = psd_export.export_image_booklet(
            pages, {"compress": "none", "include_alt_text": True,
                    "layout": "nup2", "reading_direction": "ocidental"})
        self.assertEqual(_alts(oc), ["Capa mangá", "STOP! lado errado",
                                     "Miolo um", "Miolo dois", "Contracapa mangá"])
        mg = psd_export.export_image_booklet(
            pages, {"compress": "none", "include_alt_text": True,
                    "layout": "nup2", "reading_direction": "manga"})
        self.assertEqual(_alts(mg), ["Capa mangá", "Miolo um", "Miolo dois",
                                     "STOP! lado errado", "Contracapa mangá"])

    def test_brochura_e_2porfolha_sem_misturar_alt(self):
        pages = [_page(f"Página {i} descrita") for i in range(1, 7)]
        for layout in ("booklet", "nup2"):
            pdf = psd_export.export_image_booklet(
                pages, {"compress": "none", "include_alt_text": True,
                        "layout": layout})
            self.assertEqual(_alts(pdf),
                             [f"Página {i} descrita" for i in range(1, 7)], layout)
            # cada folha com 2 Figures tem MCIDs 0 e 1 distintos
            self.assertIn(b"/Figure <</MCID 0>> BDC", pdf, layout)
            self.assertIn(b"/Figure <</MCID 1>> BDC", pdf, layout)
            self.assertEqual(
                len(re.findall(rb"/Type /StructElem /S /Figure", pdf)), 6, layout)

    def test_quadros_compostos_no_alt_da_pagina(self):
        page = _page(
            "Quadro 1: abre a porta\nQuadro 2: vê a sombra",
            panels=[{"n": 1, "alt_text": "abre a porta"},
                    {"n": 2, "alt_text": "vê a sombra"}])
        pdf = psd_export.export_image_booklet(
            [page], {"compress": "none", "include_alt_text": True})
        self.assertEqual(_alts(pdf),
                         ["Quadro 1: abre a porta\nQuadro 2: vê a sombra"])
        # só alt_panels (formato do .btpic) também compõe
        page2 = _page(panels=[{"text": "primeiro"}, {"text": "segundo"}])
        pdf2 = psd_export.export_image_booklet(
            [page2], {"compress": "none", "include_alt_text": True})
        self.assertEqual(_alts(pdf2), ["Quadro 1: primeiro\nQuadro 2: segundo"])

    def test_acentos_unicode_escape_e_descricao_longa(self):
        alt = "Ação (com parênteses) \\ barra — “aspas” e emoji 🎨. " * 60
        pdf = psd_export.export_image_booklet(
            [_page(alt)], {"compress": "none", "include_alt_text": True})
        self.assertEqual(_alts(pdf), [alt.strip()])

    def test_xref_integro_e_pdf_parseavel(self):
        pdf = psd_export.export_image_booklet(
            _doc_pages(),
            {"compress": "none", "include_alt_text": True, "layout": "booklet"})
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertTrue(pdf.rstrip().endswith(b"%%EOF"))
        startxref = int(re.search(rb"startxref\n(\d+)\n", pdf).group(1))
        self.assertEqual(pdf[startxref:startxref + 4], b"xref")
        # cada offset da xref aponta para o cabeçalho do objeto
        lines = pdf[startxref:].split(b"\n")
        count = int(lines[1].split()[1])
        for oid in range(1, count):
            off = int(lines[2 + oid].split()[0])
            self.assertTrue(
                pdf[off:].startswith(f"{oid} 0 obj".encode()), f"objeto {oid}")

    def test_pagina_unica_marcada_e_legado_intacto(self):
        rgba = b"\x00\xff\x00\xff" * 12
        plain = psd_export.export_image_pdf(4, 3, rgba, paper="A4")
        self.assertNotIn(b"StructTreeRoot", plain)
        self.assertNotIn(b"/Info", plain)
        tagged = psd_export.export_image_pdf(
            4, 3, rgba, paper="A4",
            alt_text="Única página: pôr do sol.", title="Arte solta")
        self.assertIn(b"/MarkInfo << /Marked true >>", tagged)
        self.assertIn(b"/Lang (pt-BR)", tagged)
        self.assertEqual(_alts(tagged), ["Única página: pôr do sol."])
        self.assertIn(b"/Figure <</MCID 0>> BDC", tagged)
        # alt vazio não inventa tag
        empty = psd_export.export_image_pdf(4, 3, rgba, paper="A4", alt_text="  ")
        self.assertEqual(empty, plain)


class TestOpcaoNaUi(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")
        cls.html = _load("studio_ui.html")
        cls.server = _load("studio_server.py")

    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        # extrai as funções puras pelo nome (mesmo padrão dos outros testes)
        names = ("normalizeAltText", "pageAltText", "altMissingSummary",
                 "altOptOutApplies", "altPdfOptionState",
                 "altExportWarningState")
        fns = []
        for name in names:
            start = self.js.index(f"function {name}(")
            depth, i = 0, self.js.index("{", start)
            j = i
            while True:
                if self.js[j] == "{":
                    depth += 1
                elif self.js[j] == "}":
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            fns.append(self.js[start:j + 1])
        harness = "\n".join(fns) + f"\nconsole.log(JSON.stringify({expr}));\n"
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

    METAS = json.dumps([{"alt_text": "capa descrita"}, {}, {"alt_text": "fim"}])
    VAZIAS = json.dumps([{}, {}])

    def test_estado_da_opcao_pdf(self):
        st = self._run(f"altPdfOptionState({self.METAS}, 'pdf', false)")
        self.assertTrue(st["visible"])
        self.assertFalse(st["disabled"])
        self.assertIn("2 de 3", st["reason"])
        # sem descrição: desabilitada com o motivo
        st = self._run(f"altPdfOptionState({self.VAZIAS}, 'pdf', false)")
        self.assertTrue(st["disabled"])
        self.assertIn("Nenhuma página tem descrição", st["reason"])
        # opt-out vence
        st = self._run(f"altPdfOptionState({self.METAS}, 'pdf', true)")
        self.assertTrue(st["disabled"])
        self.assertIn("opt-out", st["reason"])
        # fora do PDF nem aparece
        st = self._run(f"altPdfOptionState({self.METAS}, 'png', false)")
        self.assertFalse(st["visible"])

    def test_optout_e_alerta_valem_para_pdf(self):
        self.assertTrue(self._run("altOptOutApplies('pdf')"))
        self.assertTrue(self._run("altOptOutApplies('png')"))
        self.assertFalse(self._run("altOptOutApplies('jpg')"))
        warn = self._run(
            f"altExportWarningState({self.METAS}, 'pdf', false, false)")
        self.assertTrue(warn["show"])
        warn = self._run(
            f"altExportWarningState({self.METAS}, 'pdf', true, false)")
        self.assertFalse(warn["show"])

    def test_modal_e_payload_ligados(self):
        self.assertIn('id="ed-exp-alt-pdf"', self.html)
        self.assertIn("Incluir texto alternativo no PDF (PDF marcado)", self.html)
        self.assertIn("include_alt_text: includeAltPdf", self.js)
        self.assertIn("alt_opt_out: altOptOut", self.js)
        self.assertIn("altPanelsReadingEntries(m, state.readingDirection)", self.js)
        self.assertIn("include_alt_text", self.server)
        # dica do PDF não diz mais que o alt não vai
        self.assertNotIn("ainda NÃO vai no PDF", self.js)
        self.assertIn("PDF marcado", self.js)


if __name__ == "__main__":
    unittest.main()

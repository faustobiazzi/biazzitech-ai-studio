import os
import tempfile
import unittest

from _env import ROOT  # noqa: F401
import doc_editor


class DocEditorTests(unittest.TestCase):
    def test_docx_roundtrip_and_hidden_sidecar_annotations(self):
        doc = {
            "page_size": "A4",
            "font_family": "Georgia",
            "font_size": 12,
            "header": {"text": "Universo Solaris", "align": "center"},
            "footer": {"text": "Rascunho", "align": "center", "show_page_num": True},
            "blocks": [
                {"type": "toc"},
                {"type": "heading", "level": 1, "align": "center", "text": "Capítulo 1"},
                {"type": "paragraph", "align": "justify", "runs": [{"text": "Kael entrou no templo[1].", "bold": True}]},
                {"type": "pagebreak"},
                {"type": "paragraph", "align": "left", "runs": [{"text": "Página dois."}]},
            ],
            "footnotes": [{"id": "1", "text": "Templo construído antes da queda."}],
            "annotations": [{"id": "ref1", "quote": "templo", "note": "SEGREDO DO PROJETO"}],
        }
        docx_bytes = doc_editor.write_docx(doc)
        self.assertNotIn(b"SEGREDO DO PROJETO", docx_bytes)

        parsed = doc_editor.read_docx(docx_bytes)
        self.assertEqual(parsed["header"]["text"], "Universo Solaris")
        self.assertTrue(any(b.get("type") == "heading" and b.get("text") == "Capítulo 1" for b in parsed["blocks"]))
        self.assertEqual(parsed["footnotes"][0]["text"], "Templo construído antes da queda.")

    def test_pdf_export_and_sidecar_json(self):
        doc = {
            "page_size": "A4",
            "header": {"text": "Topo"},
            "footer": {"text": "Base", "show_page_num": True},
            "blocks": [{"type": "heading", "level": 1, "text": "Intro"}, {"type": "paragraph", "runs": [{"text": "Texto limpo."}]}],
            "footnotes": [{"id": "1", "text": "Nota 1"}],
            "annotations": [{"note": "NAO EXPORTAR"}],
        }
        pdf = doc_editor.export_pdf(doc)
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertNotIn(b"NAO EXPORTAR", pdf)

        reimported = doc_editor.read_pdf(pdf)
        self.assertEqual(reimported["page_count"], 1)
        joined = " ".join(b.get("text") or "".join(r.get("text", "") for r in b.get("runs", [])) for b in reimported["blocks"])
        self.assertIn("Texto limpo.", joined)

        with tempfile.TemporaryDirectory() as tmp:
            docx_path = os.path.join(tmp, "cap1.docx")
            sp = doc_editor.save_sidecar_notes(docx_path, {"universe_id": "u1", "refs": [{"quote": "Kael", "note": "checar"}]})
            self.assertTrue(os.path.isfile(sp))
            loaded = doc_editor.load_sidecar_notes(docx_path)
            self.assertEqual(loaded["universe_id"], "u1")
            self.assertEqual(loaded["refs"][0]["quote"], "Kael")

    def test_image_wrap_roundtrip_docx(self):
        # 1x1 PNG transparente mínimo
        tiny_png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        doc = {
            "page_size": "A4",
            "blocks": [
                {"type": "image", "align": "left", "width_pct": 40, "wrap": "square-left", "data_url": tiny_png},
                {"type": "image", "align": "center", "width_pct": 45, "wrap": "behind", "x_px": 120, "y_px": 80, "data_url": tiny_png},
                {"type": "image", "align": "center", "width_pct": 100, "wrap": "fill", "data_url": tiny_png},
            ],
        }
        raw = doc_editor.write_docx(doc)
        back = doc_editor.read_docx(raw)
        imgs = [b for b in back["blocks"] if b.get("type") == "image"]
        self.assertEqual(len(imgs), 3)
        self.assertEqual(imgs[0]["wrap"], "square-left")
        self.assertEqual(imgs[0]["width_pct"], 40)
        self.assertEqual(imgs[1]["wrap"], "behind")
        self.assertEqual(imgs[1]["x_px"], 120)
        self.assertEqual(imgs[1]["y_px"], 80)
        self.assertEqual(imgs[2]["wrap"], "fill")
        self.assertEqual(imgs[2]["width_pct"], 100)

    def test_table_and_section_orientation_roundtrip(self):
        doc = {
            "page_size": "A4",
            "page_orientation": "portrait",
            "blocks": [
                {"type": "table", "header_row": True, "rows": [["Nome", "Classe"], ["Kael", "Guerreiro"]]},
                {"type": "sectionbreak", "orientation": "landscape"},
                {"type": "paragraph", "align": "left", "runs": [{"text": "Página em paisagem."}]},
            ],
        }
        raw = doc_editor.write_docx(doc)
        back = doc_editor.read_docx(raw)
        self.assertEqual(back["page_orientation"], "portrait")
        tbls = [b for b in back["blocks"] if b.get("type") == "table"]
        self.assertEqual(len(tbls), 1)
        self.assertTrue(tbls[0]["header_row"])
        self.assertEqual(tbls[0]["rows"][1], ["Kael", "Guerreiro"])
        secs = [b for b in back["blocks"] if b.get("type") == "sectionbreak"]
        self.assertEqual(len(secs), 1)
        self.assertEqual(secs[0]["orientation"], "landscape")

        pdf = doc_editor.export_pdf(doc)
        self.assertIn(b"/MediaBox [0 0 595 842]", pdf)
        self.assertIn(b"/MediaBox [0 0 842 595]", pdf)

        pdf_back = doc_editor.read_pdf(pdf)
        pdf_tbls = [b for b in pdf_back["blocks"] if b.get("type") == "table"]
        self.assertEqual(len(pdf_tbls), 1)
        self.assertEqual(pdf_tbls[0]["rows"][0], ["Nome", "Classe"])
        self.assertEqual(pdf_tbls[0]["rows"][1], ["Kael", "Guerreiro"])
        pdf_secs = [b for b in pdf_back["blocks"] if b.get("type") == "sectionbreak"]
        self.assertEqual(len(pdf_secs), 1)
        self.assertEqual(pdf_secs[0]["orientation"], "landscape")


if __name__ == "__main__":
    unittest.main()

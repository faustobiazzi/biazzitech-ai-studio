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

    def test_toc_links_and_heading_bookmarks_roundtrip(self):
        doc = {
            "blocks": [
                {"type": "paragraph", "toc_level": 1, "link_anchor": "_Toc111",
                 "runs": [{"text": "Capítulo 1\t3"}]},
                {"type": "pagebreak"},
                {"type": "heading", "level": 2, "text": "Capítulo 1", "bookmarks": ["_Toc111"]},
                {"type": "paragraph", "runs": [{"text": "Era uma vez."}], "bookmarks": ["marca"]},
            ],
        }
        raw = doc_editor.write_docx(doc)
        import io
        import zipfile
        xml = zipfile.ZipFile(io.BytesIO(raw)).read("word/document.xml").decode("utf8")
        self.assertIn('w:anchor="_Toc111"', xml)
        self.assertIn('w:name="_Toc111"', xml)
        back = doc_editor.read_docx(raw)["blocks"]
        toc = [b for b in back if b.get("link_anchor")]
        self.assertEqual(toc[0]["link_anchor"], "_Toc111")
        head = [b for b in back if b.get("type") == "heading"]
        self.assertIn("_Toc111", head[0].get("bookmarks", []))
        para = [b for b in back if "marca" in (b.get("bookmarks") or [])]
        self.assertEqual(len(para), 1)

    def test_btdoc_roundtrip_with_covers_and_notes(self):
        import io
        import zipfile
        tiny_png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        doc = {"blocks": [{"type": "heading", "level": 1, "text": "Capítulo 1"},
                          {"type": "paragraph", "runs": [{"text": "Era uma vez."}]},
                          {"type": "table", "rows": [["A", "B"]]}]}
        covers = {"front": {"btpic": {"format": "biazzitech-pic-v1", "w": 1, "h": 1, "layers": []}, "png": tiny_png},
                  "back": None, "options": {"pdf": True, "blank_inside": False}}
        notes = {"universe_id": "u1", "refs": [{"quote": "Era", "note": "SEGREDO"}]}
        raw = doc_editor.write_btdoc(doc, notes, covers, {"title": "Livro", "app_version": "1.9.0"})
        self.assertTrue(doc_editor.is_btdoc(raw))
        self.assertFalse(doc_editor.is_btdoc(doc_editor.write_docx(doc)))   # .docx comum não é projeto
        z = zipfile.ZipFile(io.BytesIO(raw))
        names = set(z.namelist())
        self.assertTrue({"documento.docx", "documento.txt", "notas.json", "manifest.json", "capa.btpic", "capa.png"} <= names)
        self.assertNotIn("contracapa.png", names)
        self.assertIn("Era uma vez.", z.read("documento.txt").decode("utf-8"))
        self.assertNotIn(b"SEGREDO", z.read("documento.docx"))           # notas não vão para o .docx
        # o .docx de dentro abre sozinho (Word / outras ferramentas)
        inner = doc_editor.read_docx(z.read("documento.docx"))
        self.assertTrue(any(b.get("text") == "Capítulo 1" for b in inner["blocks"]))

        back = doc_editor.read_btdoc(raw)
        self.assertEqual(back["notes"]["universe_id"], "u1")
        self.assertEqual(back["notes"]["refs"][0]["note"], "SEGREDO")
        self.assertEqual(back["covers"]["front"]["btpic"]["format"], "biazzitech-pic-v1")
        self.assertTrue(back["covers"]["front"]["png"].startswith("data:image/png;base64,"))
        self.assertNotIn("back", back["covers"])
        self.assertEqual(back["covers"]["options"], {"pdf": True, "blank_inside": False})
        self.assertEqual(back["manifest"]["title"], "Livro")
        self.assertTrue(any(b.get("text") == "Capítulo 1" for b in back["doc"]["blocks"]))

    def test_btdoc_rejects_foreign_zip(self):
        import io
        import zipfile
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("manifest.json", '{"format": "outro"}')
        self.assertFalse(doc_editor.is_btdoc(buf.getvalue()))
        with self.assertRaises(ValueError):
            doc_editor.read_btdoc(buf.getvalue())

    def test_word_field_toc_anchor_is_read(self):
        p = ('<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
             '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
             '<w:r><w:instrText> HYPERLINK \\l "_Toc999" </w:instrText></w:r>'
             '<w:r><w:t>Cap</w:t></w:r></w:p>')
        import xml.etree.ElementTree as ET
        self.assertEqual(doc_editor._p_anchor(ET.fromstring(p)), "_Toc999")
        p2 = p.replace('HYPERLINK \\l "_Toc999"', 'PAGEREF _Toc555 \\h')
        self.assertEqual(doc_editor._p_anchor(ET.fromstring(p2)), "_Toc555")


class PdfFielTests(unittest.TestCase):
    def test_print_html_strips_scripts_and_blocks_network(self):
        page = doc_editor.build_print_html(
            '<div>ok</div><script>x()</script><iframe src="file:///etc/passwd"></iframe>'
            '<img src="data:image/png;base64,AA" onerror="x()"><a onclick=\'y()\'>a</a>',
            "</style><script>z()</script>", title="T<ç>")
        self.assertNotIn("<script", page.lower())
        self.assertNotIn("<iframe", page.lower())
        self.assertNotIn("onerror", page)
        self.assertNotIn("onclick", page)
        self.assertIn("default-src 'none'", page)
        self.assertIn("T&lt;ç&gt;", page)
        self.assertIn('data:image/png;base64,AA', page)

    def test_meta_update_on_classic_pdf(self):
        doc = {"blocks": [{"type": "heading", "level": 1, "text": "Título"},
                          {"type": "paragraph", "runs": [{"text": "Olá"}]}]}
        pdf = doc_editor.export_pdf(doc, {"compress": "none"})
        out = doc_editor._pdf_meta_update(pdf, {"title": "Livro ção", "author": "Ana", "layout": "booklet",
                                                "open_two": True})
        self.assertTrue(out.startswith(pdf))
        self.assertIn(b"/DuplexFlipShortEdge", out[len(pdf):])
        self.assertIn(b"/TwoPageRight", out[len(pdf):])
        self.assertIn(b"/Prev ", out[len(pdf):])
        self.assertTrue(out.rstrip().endswith(b"%%EOF"))
        try:
            import pypdf
        except ImportError:
            return
        import io
        r = pypdf.PdfReader(io.BytesIO(out))
        self.assertEqual(r.metadata.get("/Title"), "Livro ção")
        self.assertEqual(r.metadata.get("/Author"), "Ana")
        self.assertEqual(r.trailer["/Root"].get("/PageLayout"), "/TwoPageRight")

    def test_meta_update_leaves_unknown_pdf_alone(self):
        junk = b"%PDF-1.7\n1 0 obj<</Type/XRef>>stream\nxx\nendstream endobj\nstartxref\n9\n%%EOF\n"
        self.assertEqual(doc_editor._pdf_meta_update(junk, {"title": "x"}), junk)

    def test_missing_browser_raises_and_info_has_hint(self):
        orig = doc_editor.find_pdf_browser
        doc_editor.find_pdf_browser = lambda: None
        try:
            info = doc_editor.pdf_browser_info()
            self.assertFalse(info["ok"])
            self.assertTrue(info["hint"])
            with self.assertRaises(doc_editor.PdfBrowserMissing):
                doc_editor.render_pdf_with_browser("<p>x</p>")
        finally:
            doc_editor.find_pdf_browser = orig

    def test_pdf_job_parts_are_private_and_cleaned(self):
        job = doc_editor.pdf_job_start("ana")
        d = doc_editor._PDF_JOBS[job]["dir"]
        doc_editor.pdf_job_append(job, "ana", '<div class="dp-side">1</div>')
        doc_editor.pdf_job_append(job, "ana", '<div class="dp-side">2</div>')
        with self.assertRaises(ValueError):
            doc_editor.pdf_job_append(job, "bruno", "x")   # outro usuário não mexe na exportação
        body = doc_editor.pdf_job_take(job, "ana")
        self.assertEqual(body, '<div id="doc-print-root"><div class="dp-side">1</div><div class="dp-side">2</div></div>')
        self.assertFalse(os.path.isdir(d))
        with self.assertRaises(ValueError):
            doc_editor.pdf_job_take(job, "ana")

    def test_env_browser_path_is_used(self):
        with tempfile.TemporaryDirectory() as d:
            fake = os.path.join(d, "chromium.exe" if os.name == "nt" else "chromium")
            with open(fake, "w") as f:
                f.write("")
            if os.name != "nt":
                os.chmod(fake, 0o755)
            old = os.environ.get("BT_PDF_BROWSER")
            os.environ["BT_PDF_BROWSER"] = fake
            try:
                self.assertEqual(doc_editor.find_pdf_browser(), fake)
                self.assertEqual(doc_editor.pdf_browser_info()["browser"], "Chromium")
            finally:
                if old is None:
                    os.environ.pop("BT_PDF_BROWSER", None)
                else:
                    os.environ["BT_PDF_BROWSER"] = old


class PaperSizeTests(unittest.TestCase):
    def test_page_sizes_include_a3_and_oficio(self):
        self.assertEqual(doc_editor.PAGE_SIZES["A4"], (595, 842))  # valores existentes intactos
        self.assertEqual(doc_editor.PAGE_SIZES["A5"], (420, 595))
        self.assertEqual(doc_editor.PAGE_SIZES["Letter"], (612, 792))
        self.assertEqual(doc_editor.PAGE_SIZES["A3"], (842, 1191))
        self.assertEqual(doc_editor.PAGE_SIZES["Oficio"], (612, 935))

    def test_export_pdf_a3_and_oficio_mediabox(self):
        for size, box in (("A3", b"/MediaBox [0 0 842 1191]"), ("Oficio", b"/MediaBox [0 0 612 935]")):
            doc = {"page_size": size, "blocks": [{"type": "paragraph", "runs": [{"text": "x"}]}]}
            pdf = doc_editor.export_pdf(doc)
            self.assertIn(box, pdf)

    def test_assemble_pdf_with_image_pages(self):
        import zlib

        rgb = zlib.compress(b"\xff\x00\x00" * 4)
        pages = [["q 2 0 0 2 0 0 cm /Im1 Do Q"]]
        pdf = doc_editor._assemble_pdf(pages, [(2, 2)], {"compress": "none"},
                                       images={0: [("Im1", 2, 2, rgb)]})
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertIn(b"/Subtype /Image", pdf)
        self.assertIn(b"/MediaBox [0 0 2 2]", pdf)

    def test_booklet_order_spot_checks(self):
        self.assertEqual(doc_editor.booklet_order(1)[0], 4)
        self.assertEqual(doc_editor.booklet_order(8), (8, [(8, 1), (2, 7), (6, 3), (4, 5)]))


if __name__ == "__main__":
    unittest.main()

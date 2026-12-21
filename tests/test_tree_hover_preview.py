"""Preview hover/foco da arvore: imagem, .btpic, PDF, tamanhos, opt-out (v1.12.14)."""
import base64
import io
import json
import os
import tempfile
import unittest
import urllib.parse
from pathlib import Path

from _env import write_env, clear_data
import thumb_preview

ROOT = Path(__file__).resolve().parent.parent


def load(name):
    return (ROOT / name).read_text(encoding="utf-8")


def png_bytes(w=400, h=300):
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (200, 40, 40)).save(buf, "PNG")
    return buf.getvalue()


class ThumbModuleTest(unittest.TestCase):
    def setUp(self):
        thumb_preview.clear_cache()
        self.dir = tempfile.mkdtemp()

    def write(self, name, raw):
        p = os.path.join(self.dir, name)
        with open(p, "wb") as f:
            f.write(raw)
        return p

    @unittest.skipUnless(thumb_preview._shrink(b"x") is None or True, "")
    def test_image_shrinks_to_requested_box_and_clamps(self):
        try:
            import PIL  # noqa: F401
        except Exception:
            self.skipTest("Pillow ausente (lite)")
        from PIL import Image
        p = self.write("foto.png", png_bytes())
        r = thumb_preview.make_thumb(p)  # padrao 120x120
        self.assertEqual(r["kind"], "image")
        with Image.open(io.BytesIO(r["bytes"])) as im:
            self.assertLessEqual(im.width, 120)
            self.assertLessEqual(im.height, 120)
        r2 = thumb_preview.make_thumb(p, 9999, 9999)  # teto 320x440
        with Image.open(io.BytesIO(r2["bytes"])) as im:
            self.assertLessEqual(im.width, 320)
            self.assertLessEqual(im.height, 440)
            self.assertGreater(im.width, 120)

    def test_btpic_uses_embedded_preview(self):
        prev = "data:image/png;base64," + base64.b64encode(png_bytes(200, 100)).decode()
        doc = {"format": "biazzitech-pic-v2", "version": 2, "preview": prev,
               "pages": [{"w": 800, "h": 600, "layers": []}]}
        p = self.write("capa.btpic", json.dumps(doc).encode())
        r = thumb_preview.make_thumb(p, 96, 96)
        self.assertEqual(r["kind"], "image")
        self.assertEqual(r["dims"], "800×600")
        self.assertEqual(r["pages"], 1)

    def test_btpic_without_preview_is_info(self):
        doc = {"format": "biazzitech-pic-v1", "w": 10, "h": 20, "layers": []}
        p = self.write("sem.btpic", json.dumps(doc).encode())
        r = thumb_preview.make_thumb(p)
        self.assertEqual(r["kind"], "info")
        self.assertIn("Sem prévia", r["note"])

    def test_pdf_fallback_info(self):
        raw = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
               b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
               b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n"
               b"trailer<</Root 1 0 R>>\n%%EOF")
        p = self.write("doc.pdf", raw)
        r = thumb_preview.make_thumb(p)
        # sem pypdf: info com paginas; com pypdf sem imagem: info tambem
        self.assertEqual(r["kind"], "info")
        self.assertEqual(r.get("pages"), 1)

    def test_cache_key_includes_size(self):
        p = self.write("a.png", png_bytes(50, 50))
        thumb_preview.make_thumb(p, 96, 96)
        n1 = len(thumb_preview._cache)
        thumb_preview.make_thumb(p, 96, 96)
        self.assertEqual(len(thumb_preview._cache), n1)
        thumb_preview.make_thumb(p, 160, 160)
        self.assertEqual(len(thumb_preview._cache), n1 + 1)


class ThumbServerUiTest(unittest.TestCase):
    def test_endpoint_admin_only_and_ui_wiring(self):
        import threading
        import urllib.error
        import urllib.request
        from http.server import ThreadingHTTPServer
        import access_control as access
        import provider_router as router
        import studio_server

        class Remote(studio_server.StudioHandler):
            def _is_local(self):
                return False

        clear_data(); write_env(); router.load_env()
        access._sessions.clear()
        _, _, admin = access.add_user("ana", "segredo1")
        _, _, chat = access.add_user("bia", "segredo2", ["chat"])
        d = tempfile.mkdtemp()
        p = os.path.join(d, "foto.png")
        with open(p, "wb") as f:
            f.write(png_bytes(60, 40))
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Remote)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            def call(tok):
                req = urllib.request.Request(
                    f"http://127.0.0.1:{httpd.server_port}/api/project/thumb"
                    f"?w=96&h=96&path={urllib.parse.quote(p)}",
                    headers={"Authorization": "Bearer " + tok} if tok else {})
                try:
                    with urllib.request.urlopen(req, timeout=10) as r:
                        return r.status, json.loads(r.read())
                except urllib.error.HTTPError as e:
                    return e.code, {}
            st, body = call(admin)
            self.assertEqual(st, 200)
            self.assertEqual(body["kind"], "image")
            self.assertTrue(body["data_url"].startswith("data:image/"))
            for tok in (chat, None):
                self.assertIn(call(tok)[0], (401, 403))
        finally:
            httpd.shutdown(); httpd.server_close()

    def test_config_optout_sizes_and_hover_delay_focus(self):
        html, js, css = load("studio_ui.html"), load("ui/project_ide.js"), load("ui/studio.css")
        self.assertIn('id="cfg-tree-hover-preview"', html)
        self.assertIn('id="cfg-tree-hover-size"', html)
        for v in ("96x96", "120x120", "160x160", "200x200", "250x250", "320x440"):
            self.assertIn(f'value="{v}"', html)
            self.assertIn(f"'{v}'", js)
        self.assertIn("bt_tree_hover_preview", js)
        self.assertIn("bt_tree_hover_preview_size", js)
        self.assertIn("setTimeout(() => projShowHoverPreview(el), 350)", js)
        self.assertIn("mouseenter", js)
        self.assertIn("'focus'", js)
        self.assertIn("AbortController", js)
        self.assertIn(".proj-hover-preview", css)

    def test_version(self):
        self.assertEqual(load("VERSION").strip(), "1.13.14")
        self.assertIn("v1.13.14 (Atual)", load("studio_ui.html"))
        self.assertIn("## v1.12.14", load("CHANGELOG.md"))


if __name__ == "__main__":
    unittest.main()

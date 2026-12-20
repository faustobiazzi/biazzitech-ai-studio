"""Arquivos do servidor via rede + menu de contexto da arvore (v1.12.14).

Admin autenticado pela LAN/Tailscale visualiza/abre/move arquivos do
servidor como no PC local; sem login ou usuario comum continua bloqueado.
Obras mostram arquivos mesmo com a pasta-mae vinculada no universo.
Symlink/open-system abstraem Windows/Linux/macOS (mock dos dois lados).
"""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock

from _env import write_env, clear_data

import access_control as access
import lore_universe as lore
import provider_router as router
import studio_server


class RemoteHandler(studio_server.StudioHandler):
    """Simula cliente de rede (LAN/Tailscale): nunca e localhost."""
    def _is_local(self):
        return False


class NetworkFilesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), RemoteHandler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_port}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        clear_data()
        write_env()
        router.load_env()
        access._sessions.clear()
        _, _, self.admin_tok = access.add_user("ana", "segredo1")
        _, _, self.chat_tok = access.add_user("bia", "segredo2", ["chat"])
        self.root = tempfile.mkdtemp()
        self.work_dir = os.path.join(self.root, "Obra Principal")
        os.makedirs(self.work_dir)
        self.file = os.path.join(self.work_dir, "cap1.md")
        with open(self.file, "w", encoding="utf-8") as f:
            f.write("# Capitulo 1\ntexto")
        u = lore.create_universe("Universo Exemplo", owner="ana", as_folder=False)
        self.uid = u["id"]
        w = lore.upsert_work(self.uid, "obra principal", owner="ana", is_admin=False)
        self.wid = w["id"]
        lore.link_path(self.uid, self.root, owner="ana", is_admin=False)
        lore.link_path(self.uid, self.work_dir, work_id=self.wid, owner="ana", is_admin=False)

    def call(self, path, body=None, tok=None):
        data = json.dumps(body).encode() if body is not None else None
        h = {"Content-Type": "application/json"}
        if tok:
            h["Authorization"] = "Bearer " + tok
        req = urllib.request.Request(self.base + path, data=data, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_work_scope_shows_files_despite_parent_link(self):
        tree = lore.list_project_tree(self.uid, owner="ana", is_admin=False)
        by_title = {s["title"]: s for s in tree["scopes"]}
        self.assertEqual(len(by_title["obra principal"]["files"]), 1)
        self.assertEqual(by_title["obra principal"]["files"][0]["name"], "cap1.md")

    def test_remote_admin_can_preview_and_open(self):
        q = urllib.parse.quote(self.file)
        st, raw = self.call(f"/api/project/preview?path={q}", tok=self.admin_tok)
        self.assertEqual(st, 200, raw)
        self.assertIn("Capitulo", json.loads(raw)["text"])
        st, raw = self.call("/api/project/open-file", {"path": self.file}, self.admin_tok)
        self.assertEqual(st, 200, raw)
        self.assertEqual(json.loads(raw)["kind"], "text")
        st, raw = self.call("/api/doc/open", {"path": self.file}, self.admin_tok)
        # .md nao e docx: passa da guarda de caminho (erro e de formato)
        self.assertNotIn("PC local", raw.decode("utf-8", "replace"))

    def test_remote_common_and_anon_blocked(self):
        q = urllib.parse.quote(self.file)
        for tok in (self.chat_tok, None):
            st, _ = self.call(f"/api/project/preview?path={q}", tok=tok)
            self.assertIn(st, (401, 403))
            st, _ = self.call("/api/project/open-file", {"path": self.file}, tok)
            self.assertIn(st, (401, 403))
            st, _ = self.call("/api/project/file-action",
                              {"action": "delete", "universe_id": self.uid,
                               "path": self.file}, tok)
            self.assertIn(st, (401, 403))
        self.assertTrue(os.path.isfile(self.file))

    def test_file_actions_move_copy_link_rename_delete(self):
        other = os.path.join(self.root, "Obra Inicial")
        os.makedirs(other)
        w2 = lore.upsert_work(self.uid, "obra inicial", owner="ana", is_admin=False)
        lore.link_path(self.uid, other, work_id=w2["id"], owner="ana", is_admin=False)

        def act(action, path, **kw):
            st, raw = self.call("/api/project/file-action",
                                {"action": action, "universe_id": self.uid,
                                 "path": path, **kw}, self.admin_tok)
            self.assertEqual(st, 200, raw)
            return json.loads(raw)["result"]

        r = act("link", self.file, dest_work_id=w2["id"])
        self.assertIn(r["kind"], ("symlink", "hardlink", "copia"))
        self.assertTrue(os.path.lexists(r["path"]))
        if r["kind"] in ("symlink", "hardlink"):
            with open(r["path"], encoding="utf-8") as f:
                self.assertIn("Capitulo", f.read())
        r = act("copy", self.file, dest_work_id=w2["id"])
        self.assertTrue(os.path.isfile(r["path"]))
        r = act("rename", r["path"], new_name="cap1-renomeado.md")
        self.assertTrue(r["path"].endswith("cap1-renomeado.md"))
        r = act("move", r["path"], dest_work_id=self.wid)
        self.assertEqual(os.path.dirname(r["path"]), self.work_dir)
        act("delete", r["path"])
        self.assertFalse(os.path.lexists(r["path"]))

    def test_traversal_outside_project_blocked(self):
        outside = os.path.join(tempfile.mkdtemp(), "fora.md")
        with open(outside, "w", encoding="utf-8") as f:
            f.write("x")
        st, _ = self.call("/api/project/file-action",
                          {"action": "delete", "universe_id": self.uid,
                           "path": outside}, self.admin_tok)
        self.assertEqual(st, 403)
        self.assertTrue(os.path.isfile(outside))
        st, _ = self.call("/api/project/download?universe_id=" + self.uid +
                          "&path=" + urllib.parse.quote(outside), tok=self.admin_tok)
        self.assertEqual(st, 404)

    def test_download_remote_admin(self):
        st, raw = self.call("/api/project/download?universe_id=" + self.uid +
                            "&path=" + urllib.parse.quote(self.file), tok=self.admin_tok)
        self.assertEqual(st, 200)
        self.assertIn(b"Capitulo", raw)

    def test_open_system_platform_abstraction(self):
        with mock.patch.object(os, "name", "nt"), \
                mock.patch.object(os, "startfile", create=True) as sf:
            lore.open_with_system(self.file)
            sf.assert_called_once_with(self.file)
        with mock.patch.object(os, "name", "posix"), \
                mock.patch.object(sys, "platform", "linux"), \
                mock.patch.object(lore.subprocess, "run") as run:
            lore.open_with_system(self.file)
            self.assertEqual(run.call_args[0][0][0], "xdg-open")
        with mock.patch.object(os, "name", "posix"), \
                mock.patch.object(sys, "platform", "darwin"), \
                mock.patch.object(lore.subprocess, "run") as run:
            lore.open_with_system(self.file)
            self.assertEqual(run.call_args[0][0][0], "open")

    def test_link_fallback_hardlink_when_symlink_denied(self):
        dest_dir = tempfile.mkdtemp()
        dest = os.path.join(dest_dir, "cap1.md")
        with mock.patch.object(os, "symlink", side_effect=OSError("sem privilegio")):
            kind = lore._make_link(self.file, dest)
        self.assertIn(kind, ("hardlink", "copia"))
        with open(dest, encoding="utf-8") as f:
            self.assertIn("Capitulo", f.read())

    def test_version_and_ui_wiring(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        def load(p):
            with open(os.path.join(root, p), encoding="utf-8") as f:
                return f.read()
        self.assertEqual(load("VERSION").strip(), "1.13.13")
        self.assertIn("v1.13.13 (Atual)", load("studio_ui.html"))
        self.assertIn("## v1.12.14", load("CHANGELOG.md"))
        js = load("ui/project_ide.js")
        for frag in ("projFileContextMenu", "oncontextmenu", "open_system",
                     "/api/project/download", "Mover para", "Vincular em"):
            self.assertIn(frag, js)


if __name__ == "__main__":
    unittest.main()

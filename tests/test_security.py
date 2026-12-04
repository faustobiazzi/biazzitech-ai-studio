"""Testes de segurança (P0): guardas de fontes/pincéis, validação do Host e CSP.

Sobe o servidor de verdade numa porta livre (só 127.0.0.1), como test_server.py.
Nenhum teste acessa a internet.
"""
import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from _env import write_env, clear_data

import access_control as access
import auto_update as au
import blend_importer as bi
import file_assoc
import provider_router as router
import studio_server


class AutoUpdateHardeningTest(unittest.TestCase):
    def setUp(self):
        self._old_repo = __import__("os").environ.get("BT_UPDATE_REPO")

    def tearDown(self):
        import os
        if self._old_repo is None:
            os.environ.pop("BT_UPDATE_REPO", None)
        else:
            os.environ["BT_UPDATE_REPO"] = self._old_repo

    def test_repo_env_must_be_owner_slash_repo(self):
        import os
        os.environ["BT_UPDATE_REPO"] = "https://github.com/evil/x"
        self.assertEqual(au.repo(), au.PUBLIC_REPO)
        os.environ["BT_UPDATE_REPO"] = "evil/../x"
        self.assertEqual(au.repo(), au.PUBLIC_REPO)
        os.environ["BT_UPDATE_REPO"] = "meu-fork/biazzitech-ai-studio"
        self.assertEqual(au.repo(), "meu-fork/biazzitech-ai-studio")
        os.environ.pop("BT_UPDATE_REPO", None)
        self.assertEqual(au.repo(), au.PUBLIC_REPO)

    def test_remote_must_be_exactly_the_repo(self):
        self.assertTrue(au._remote_is_repo("https://github.com/faustobiazzi/biazzitech-ai-studio.git",
                                           "faustobiazzi/biazzitech-ai-studio"))
        self.assertTrue(au._remote_is_repo("git@github.com:faustobiazzi/biazzitech-ai-studio",
                                           "faustobiazzi/biazzitech-ai-studio"))
        # contém o nome mas não é o repo oficial
        self.assertFalse(au._remote_is_repo(
            "https://github.com/evil/faustobiazzi/biazzitech-ai-studio.git",
            "faustobiazzi/biazzitech-ai-studio"))
        self.assertFalse(au._remote_is_repo("file:///tmp/evil.git",
                                            "faustobiazzi/biazzitech-ai-studio"))
        self.assertFalse(au._remote_is_repo("", "faustobiazzi/biazzitech-ai-studio"))

    def test_download_size_cap(self):
        import os
        import tempfile
        from unittest import mock

        class Resp:
            headers = {"Content-Length": str(600 * 1024 * 1024)}

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self, n=-1):
                return b""

        dest = os.path.join(tempfile.mkdtemp(), "pkg.zip")
        with mock.patch.object(au.urllib.request, "urlopen", return_value=Resp()):
            with self.assertRaises(RuntimeError):
                au._download("https://example.invalid/pkg.zip", dest)
        # teto no meio do fluxo: com o teto reduzido, 2 KB já bastam para abortar
        class ChunkResp(Resp):
            headers = {}

            def read(self, n=-1):
                return b"x" * 2048

        au.MAX_DOWNLOAD_BYTES = 1024
        try:
            with mock.patch.object(au.urllib.request, "urlopen", return_value=ChunkResp()):
                with self.assertRaises(RuntimeError):
                    au._download("https://example.invalid/pkg.zip", dest)
        finally:
            au.MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024


class BlendDecompressionCapTest(unittest.TestCase):
    def test_gzip_bomb_is_refused(self):
        import gzip
        import os
        # 1 MB de zeros comprime para ~1 KB e descomprime para 1 MB; o teto é 256 MB,
        # então testo o mecanismo com o teto reduzido temporariamente
        raw = gzip.compress(b"\x00" * (1024 * 1024))
        self.assertLess(len(raw), 4096)
        orig = bi.MAX_DECOMPRESSED_BYTES
        bi.MAX_DECOMPRESSED_BYTES = 1024
        try:
            with self.assertRaises(bi.BlendError):
                bi.decompress_blend(raw)
        finally:
            bi.MAX_DECOMPRESSED_BYTES = orig
        # com o teto normal, o mesmo arquivo descomprime sem erro
        dec, how = bi.decompress_blend(raw)
        self.assertEqual(len(dec), 1024 * 1024)
        self.assertEqual(how, "gzip")

    def test_zstd_pure_python_bomb_is_refused(self):
        # muitos quadros, cada um com um bloco RLE de 1 MB de zeros: a entrada é
        # pequena (poucos KB), mas a saída passa de 256 MB — bomba de descompressão
        import struct
        frame = (struct.pack("<I", 0xFD2FB528) + bytes([0x00, 0x58])
                 + int.to_bytes(((1024 * 1024) << 3) | (1 << 1) | 1, 3, "little") + b"\x00")
        payload = frame * 300
        self.assertLess(len(payload), 100 * 1024)
        with self.assertRaises(bi.BlendError):
            bi.zstd_decompress(payload)


class ExtrasTest(unittest.TestCase):
    def test_expired_sessions_are_pruned(self):
        from _env import clear_data
        clear_data()
        access._sessions.clear()
        _, _, token = access.add_user("ana", "segredo1")
        sess, _ = access.login("ana", "segredo1", "1.2.3.4")
        self.assertTrue(sess)
        self.assertIn(sess, access._sessions)
        access._sessions[sess]["exp"] = 0  # expirada
        self.assertIsNone(access.user_from_request(f"bt_session={sess}", None))
        self.assertNotIn(sess, access._sessions)
        access._sessions.clear()

    def test_custom_provider_link_local_is_blocked(self):
        self.assertTrue(router.is_blocked_custom_base("http://169.254.169.254/v1"))
        self.assertTrue(router.is_blocked_custom_base("http://169.254.1.1:8080/v1"))
        self.assertTrue(router.is_blocked_custom_base("http://metadata.google.internal/v1"))
        self.assertFalse(router.is_blocked_custom_base("http://127.0.0.1:11434/v1"))
        self.assertFalse(router.is_blocked_custom_base("http://192.168.1.5:7860"))
        self.assertFalse(router.is_blocked_custom_base("https://api.example.com/v1"))
        ok, msg, _ = router.test_custom("http://169.254.169.254/v1")
        self.assertFalse(ok)
        self.assertIn("bloqueada", msg)
        ok, msg, _ = router.save_custom({"label": "Mau", "base": "http://169.254.169.254/v1",
                                         "skip_test": True})
        self.assertFalse(ok)
        self.assertIn("bloqueada", msg)


class LauncherTokenTest(unittest.TestCase):
    def test_token_roundtrip_in_file_assoc(self):
        tok = "x" * 40
        file_assoc.write_launcher_token(tok)
        self.assertEqual(file_assoc.launcher_token(), tok)
        import os
        mode = os.stat(file_assoc.launcher_token_path()).st_mode & 0o777
        if os.name != "nt":
            self.assertEqual(mode, 0o600)

    def test_register_needs_the_secret(self):
        import os
        import tempfile
        # servidor "subindo": gera o segredo como run_proxy() faz
        studio_server._LAUNCHER_TOKEN = None
        tok = studio_server._ensure_launcher_token()
        self.assertTrue(tok and len(tok) >= 32)
        self.assertEqual(file_assoc.launcher_token(), tok)
        fd, path = tempfile.mkstemp(suffix=".bt3d", dir=tempfile.gettempdir())
        os.close(fd)
        with open(path, "w", encoding="utf-8") as f:
            f.write('{"code": "box()"}')
        try:
            import json as _json
            import urllib.request as _url
            import urllib.error as _err
            base = "http://127.0.0.1:%d" % 0  # preenchido abaixo
            # usa o servidor da classe SecurityTest via instância direta: recria aqui
            from http.server import ThreadingHTTPServer
            import threading
            httpd = ThreadingHTTPServer(("127.0.0.1", 0), studio_server.StudioHandler)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            try:
                base = f"http://127.0.0.1:{httpd.server_port}"

                def post(headers):
                    req = _url.Request(base + "/api/launch/register",
                                      data=_json.dumps({"path": path}).encode(),
                                      headers={"Content-Type": "application/json", **headers})
                    try:
                        with _url.urlopen(req, timeout=10) as r:
                            return r.status, _json.loads(r.read())
                    except _err.HTTPError as e:
                        return e.code, _json.loads(e.read())

                # só o cabeçalho antigo não basta mais
                st, _ = post({"X-BT-Launcher": "1"})
                self.assertEqual(st, 403)
                # segredo errado também não
                st, _ = post({"X-BT-Launcher-Token": "segredo-errado"})
                self.assertEqual(st, 403)
                # segredo certo abre (e o código de uso único volta)
                st, body = post({"X-BT-Launcher-Token": tok})
                self.assertEqual(st, 200, body)
                self.assertTrue(body.get("token"))
            finally:
                httpd.shutdown()
                httpd.server_close()
        finally:
            os.remove(path)


def _handler_with_headers(host, origin=None):
    """Instância de StudioHandler só para testar _origin_ok/_host_is_local."""
    h = studio_server.StudioHandler.__new__(studio_server.StudioHandler)
    h.headers = {"Host": host}
    if origin is not None:
        h.headers["Origin"] = origin
    return h


class SecurityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), studio_server.StudioHandler)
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
        _, _, self.img_tok = access.add_user("img", "segredo3", ["imagens"])

    def call(self, path, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        h = {"Content-Type": "application/json"}
        h.update(headers or {})
        req = urllib.request.Request(self.base + path, data=data, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def auth(self, tok):
        return {"Authorization": "Bearer " + tok}

    # ---------------------------------------------------------- item 1: guardas
    def test_fonts_brushes_post_need_imagens(self):
        # com auth_local=True, a permissão passa a valer até neste PC (sem ele, local é livre)
        access.set_config(auth_local=True)
        # usuário só com "chat" não pode importar/apagar fonte nem salvar/apagar ponta
        for path, body in (("/api/fonts/import", {"name": "x.ttf", "data": ""}),
                           ("/api/fonts/delete", {"id": "usr:nao_existe"}),
                           ("/api/brushes/save", {"id": "x", "name": "x"}),
                           ("/api/brushes/delete", {"id": "nao_existe"})):
            st, _, _ = self.call(path, body, self.auth(self.chat_tok))
            self.assertEqual(st, 403, path)
        # quem tem "imagens" passa pela guarda (o handler responde 400/404, não 403)
        st, _, _ = self.call("/api/fonts/delete", {"id": "usr:nao_existe"}, self.auth(self.img_tok))
        self.assertEqual(st, 404)
        st, _, _ = self.call("/api/brushes/delete", {"id": "nao_existe"}, self.auth(self.img_tok))
        self.assertEqual(st, 404)
        st, _, _ = self.call("/api/fonts/import", {"name": "x.ttf", "data": ""}, self.auth(self.img_tok))
        self.assertEqual(st, 400)
        st, _, _ = self.call("/api/brushes/save", {"id": "x"}, self.auth(self.img_tok))
        self.assertEqual(st, 400)

    def test_fonts_brushes_get_need_login_or_imagens(self):
        access.set_config(auth_local=True)
        # sem login: 401
        self.assertEqual(self.call("/api/fonts")[0], 401)
        self.assertEqual(self.call("/api/brushes")[0], 401)
        self.assertEqual(self.call("/api/fonts/file?id=usr:nao_existe")[0], 401)
        # chat pode ler fontes (o editor de texto usa), mas não pincéis
        self.assertEqual(self.call("/api/fonts", headers=self.auth(self.chat_tok))[0], 200)
        self.assertEqual(self.call("/api/fonts/file?id=usr:nao_existe",
                                   headers=self.auth(self.chat_tok))[0], 404)
        self.assertEqual(self.call("/api/brushes", headers=self.auth(self.chat_tok))[0], 403)
        # imagens pode ler os dois
        self.assertEqual(self.call("/api/fonts", headers=self.auth(self.img_tok))[0], 200)
        self.assertEqual(self.call("/api/brushes", headers=self.auth(self.img_tok))[0], 200)

    def test_local_without_users_still_free(self):
        clear_data()
        write_env()
        router.load_env()
        access._sessions.clear()
        # sem usuário cadastrado, neste PC, a guarda deixa passar (o handler responde 400/404)
        st, _, _ = self.call("/api/fonts/import", {"name": "x.ttf", "data": ""})
        self.assertEqual(st, 400)
        st, _, _ = self.call("/api/brushes/delete", {"id": "nao_existe"})
        self.assertEqual(st, 404)

    # ---------------------------------------------------------- item 2: Host
    def test_host_validation_blocks_rebinding(self):
        # domínio de atacante que resolva para 127.0.0.1: Origin casa com o Host, mas o Host não é local
        h = _handler_with_headers("evil.example:9090", "http://evil.example:9090")
        self.assertFalse(h._host_is_local())
        self.assertFalse(h._origin_ok())
        h = _handler_with_headers("8.8.8.8:9090", "http://8.8.8.8:9090")
        self.assertFalse(h._origin_ok())
        # painel legítimo: localhost, 127.0.0.1, rede local e Tailscale (100.64/10) passam
        for host, origin in (("localhost:9090", "http://localhost:9090"),
                             ("127.0.0.1:9090", "http://localhost:9090"),
                             ("127.0.0.1:9090", "http://127.0.0.1:9090"),
                             ("192.168.1.10:9090", "http://192.168.1.10:9090"),
                             ("100.64.1.2:9090", "http://100.64.1.2:9090"),
                             ("[::1]:9090", "http://[::1]:9090")):
            self.assertTrue(_handler_with_headers(host, origin)._origin_ok(), (host, origin))
        # sem Origin (CLI/editor): comportamento intencional, continua aceito
        self.assertTrue(_handler_with_headers("localhost:9090")._origin_ok())
        # Origin nula continua bloqueada
        self.assertFalse(_handler_with_headers("localhost:9090", "null")._origin_ok())

    # ---------------------------------------------------------- item 3: CSP
    def test_security_headers(self):
        st, h, _ = self.call("/healthz")
        self.assertEqual(st, 200)
        self.assertEqual(h.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(h.get("X-Frame-Options"), "SAMEORIGIN")
        csp = h.get("Content-Security-Policy", "")
        for part in ("default-src 'self'", "script-src 'self' 'unsafe-inline'",
                     "style-src 'self' 'unsafe-inline'", "object-src 'none'",
                     "base-uri 'self'", "frame-ancestors 'self'"):
            self.assertIn(part, csp, part)
        st, h, _ = self.call("/")
        self.assertEqual(st, 200)
        self.assertEqual(h.get("X-Frame-Options"), "SAMEORIGIN")
        self.assertIn("default-src 'self'", h.get("Content-Security-Policy", ""))


if __name__ == "__main__":
    unittest.main()

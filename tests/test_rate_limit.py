"""Rate limiting das rotas de API: 429 + Retry-After, sem quebrar o uso local.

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
import provider_router as router
import rate_limit
import studio_server


class RateLimiterUnitTest(unittest.TestCase):
    def test_allow_until_limit_then_retry_after(self):
        lim = rate_limit.RateLimiter(2, window=60)
        self.assertEqual(lim.allow("ip"), (True, 0))
        self.assertEqual(lim.allow("ip"), (True, 0))
        ok, retry = lim.allow("ip")
        self.assertFalse(ok)
        self.assertGreaterEqual(retry, 1)
        self.assertLessEqual(retry, 61)
        # outra chave não é afetada
        self.assertEqual(lim.allow("outro"), (True, 0))

    def test_window_reopens(self):
        lim = rate_limit.RateLimiter(1, window=0.2)
        self.assertTrue(lim.allow("ip")[0])
        self.assertFalse(lim.allow("ip")[0])
        import time
        time.sleep(0.25)
        self.assertTrue(lim.allow("ip")[0])

    def test_reset_clears_counts(self):
        lim = rate_limit.RateLimiter(1, window=60)
        self.assertTrue(lim.allow("ip")[0])
        self.assertFalse(lim.allow("ip")[0])
        lim.reset()
        self.assertTrue(lim.allow("ip")[0])


class RateLimitServerTest(unittest.TestCase):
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
        access._fails.clear()  # o teste de login errado alimenta o anti-brute-force do IP
        # Limites minúsculos só nestes testes; restaurados no tearDown.
        self._old = (studio_server._RATE_LIMIT_LOCAL, studio_server._RATE_LIMIT_REMOTE,
                     studio_server._RATE_LIMIT_USER)
        studio_server._RATE_LIMIT_LOCAL = rate_limit.RateLimiter(3, 60)
        studio_server._RATE_LIMIT_REMOTE = rate_limit.RateLimiter(3, 60)
        studio_server._RATE_LIMIT_USER = rate_limit.RateLimiter(600, 60)

    def tearDown(self):
        (studio_server._RATE_LIMIT_LOCAL, studio_server._RATE_LIMIT_REMOTE,
         studio_server._RATE_LIMIT_USER) = self._old
        access._fails.clear()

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

    def test_api_get_is_limited_with_retry_after(self):
        for _ in range(3):
            self.assertEqual(self.call("/api/providers")[0], 200)
        st, h, raw = self.call("/api/providers")
        self.assertEqual(st, 429)
        self.assertIn("Retry-After", h)
        self.assertGreaterEqual(int(h["Retry-After"]), 1)
        self.assertIn(b"Muitas requisi", raw)

    def test_api_post_is_limited_before_reading_the_route(self):
        for _ in range(3):
            self.assertEqual(self.call("/api/characters", {"action": "detect", "text": "x"})[0], 200)
        st, h, _ = self.call("/api/characters", {"action": "detect", "text": "x"})
        self.assertEqual(st, 429)
        self.assertIn("Retry-After", h)

    def test_healthz_and_static_are_not_limited(self):
        for _ in range(5):
            self.assertEqual(self.call("/healthz")[0], 200)
            self.assertEqual(self.call("/")[0], 200)

    def test_login_keeps_its_own_brute_force(self):
        # Login errado repetido: continua 401 (anti-brute-force próprio),
        # nunca 429 do rate limit da API.
        for _ in range(5):
            st, _, _ = self.call("/api/auth/login", {"user": "ninguem", "password": "x"})
            self.assertEqual(st, 401)

    def test_user_limit_applies_on_top_of_ip(self):
        _, _, tok = access.add_user("ana", "segredo1")
        studio_server._RATE_LIMIT_LOCAL = rate_limit.RateLimiter(1200, 60)
        studio_server._RATE_LIMIT_USER = rate_limit.RateLimiter(2, 60)
        auth = {"Authorization": "Bearer " + tok}
        for _ in range(2):
            self.assertEqual(self.call("/api/providers", headers=auth)[0], 200)
        st, h, _ = self.call("/api/providers", headers=auth)
        self.assertEqual(st, 429)
        self.assertIn("Retry-After", h)
        # sem login, o mesmo IP continua livre (o teto era do usuário)
        self.assertEqual(self.call("/api/providers")[0], 200)


if __name__ == "__main__":
    unittest.main()

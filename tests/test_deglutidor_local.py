"""Deglutidor na aba Provedores (v1.13.15): ligar/desligar, instalar
modelo com progresso/hash/cancelamento, desativar IA desliga badge."""
import hashlib
import io
import os
import pathlib
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(ROOT))
import deglutidor_local as dl
import provider_router as router


class FakeResp(io.BytesIO):
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()


class DeglutidorLocalTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"BIAZZITECH_MODELOS": self.tmp.name})
        self.env.start()
        self.data = mock.patch.object(router, "data_dir", return_value=self.tmp.name)
        self.data.start()
        dl._cancel.clear()
        dl._set_estado(state="idle", downloaded=0, total=dl.TAMANHO, error="")

    def tearDown(self):
        self.data.stop()
        self.env.stop()
        self.tmp.cleanup()

    def test_enabled_default_e_persiste(self):
        self.assertTrue(dl.enabled())
        dl.set_enabled(False)
        self.assertFalse(dl.enabled())
        self.assertFalse(dl.provider_entry()["available"])
        dl.set_enabled(True)
        self.assertTrue(dl.enabled())

    def test_provider_entry_fora_do_rodizio(self):
        e = dl.provider_entry()
        self.assertEqual(e["kind"], "deglutidor")
        self.assertFalse(e["configured"])  # sem modelo ainda
        self.assertTrue(e["available"])  # processo ligado
        self.assertEqual(e["deglutidor"]["sha256"], dl.SHA256)

    def test_download_hash_ok_e_progresso(self):
        payload = b"x" * 1000
        sha = hashlib.sha256(payload).hexdigest()
        ok, _ = dl._download(url="http://x/modelo", sha256=sha, tamanho=len(payload),
                             opener=lambda req, timeout=0: FakeResp(payload))
        self.assertTrue(ok)
        self.assertEqual(pathlib.Path(dl.modelo_path()).read_bytes(), payload)
        self.assertEqual(dl.status()["install"]["state"], "done")
        self.assertEqual(dl.status()["install"]["pct"], 100.0)

    def test_download_hash_errado_descarta(self):
        payload = b"y" * 500
        ok, msg = dl._download(url="http://x/modelo", sha256="0" * 64,
                               tamanho=len(payload),
                               opener=lambda req, timeout=0: FakeResp(payload))
        self.assertFalse(ok)
        self.assertIn("SHA-256", msg)
        self.assertFalse(os.path.exists(dl.modelo_path()))
        self.assertFalse(os.path.exists(dl.modelo_path() + ".part"))

    def test_download_cancelavel_mantem_parcial(self):
        dl._cancel.set()
        payload = b"z" * 500
        ok, msg = dl._download(url="http://x/modelo", sha256="0" * 64,
                               tamanho=len(payload),
                               opener=lambda req, timeout=0: FakeResp(payload))
        self.assertFalse(ok)
        self.assertIn("cancelado", msg.lower())
        self.assertEqual(dl.status()["install"]["state"], "cancelled")

    def test_ui_badge_some_sem_ia_e_card_existe(self):
        js = (ROOT / "ui" / "studio.js").read_text(encoding="utf-8")
        self.assertIn("badge.style.display = 'none'", js)
        self.assertIn("renderDeglutidorCard", js)
        self.assertIn("/api/providers/deglutidor", js)
        self.assertIn("kind !== 'deglutidor'", js)

    def test_servidor_respeita_desligado_e_ai_disabled(self):
        srv = (ROOT / "studio_server.py").read_text(encoding="utf-8")
        self.assertIn("deglutidor_on = deglutidor_local.enabled() and not req.get(\"ai_disabled\")", srv)
        self.assertIn('"/api/providers/deglutidor"', srv)
        self.assertIn("provider_entry()", srv)

    def test_versao(self):
        self.assertEqual((ROOT / "VERSION").read_text().strip(), "1.15.0")
        self.assertIn("v1.15.0 (Atual)", (ROOT / "studio_ui.html").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()

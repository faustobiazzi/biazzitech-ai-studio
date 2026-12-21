"""Canais de atualização (v1.12.4): normal só stable, dev é opt-in."""
import json
import os
import unittest

from _env import ROOT
import auto_update as au


def _load(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


def _rel(tag, prerelease=False, body="", assets=("biazzitech-ai-studio-9.9.9.zip", "SHA256SUMS.txt")):
    return {"tag_name": tag, "body": body, "html_url": "https://x", "draft": False,
            "prerelease": prerelease, "published_at": "2026-12-09T00:00:00Z",
            "assets": [{"name": n, "browser_download_url": "https://d/" + n} for n in assets]}


class ChannelTests(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.old = os.environ.get("BIAZZITECH_HOME")
        os.environ["BIAZZITECH_HOME"] = os.path.join(self.tmp.name, "dados")
        os.makedirs(os.environ["BIAZZITECH_HOME"])
        self.orig = (au.install_kind, au.current_version)
        au.install_kind = lambda app_dir=None: "files"
        au.current_version = lambda: "1.12.3"

    def tearDown(self):
        au.install_kind, au.current_version = self.orig
        if self.old is None:
            os.environ.pop("BIAZZITECH_HOME", None)
        else:
            os.environ["BIAZZITECH_HOME"] = self.old
        self.tmp.cleanup()

    def _check(self, releases):
        return au.check(force=True, fetch=lambda u: json.dumps(releases).encode())

    def test_legacy_without_channel_is_stable(self):
        self.assertEqual(au.release_channel(_rel("v1.12.4")), "stable")
        self.assertEqual(au.normalize_channel(None), "stable")
        self.assertEqual(au.normalize_channel(""), "stable")
        self.assertEqual(au.normalize_channel("qualquer"), "dev")

    def test_normal_channel_only_stable_dev_gets_everything(self):
        releases = [_rel("v1.13.0", prerelease=True), _rel("v1.12.4")]
        st = self._check(releases)
        self.assertEqual(st["channel"], "stable")
        self.assertFalse(st["dev_channel"])
        self.assertEqual(st["latest"], "1.12.4")
        self.assertEqual(st["latest_channel"], "stable")
        au.save_settings(dev_channel=True)
        st = self._check(releases)
        self.assertEqual(st["channel"], "dev")
        self.assertEqual(st["latest"], "1.13.0")
        self.assertEqual(st["latest_channel"], "dev")
        self.assertTrue(st["available"])

    def test_marker_and_prerelease_are_dev(self):
        self.assertEqual(au.release_channel(
            _rel("v1.12.4", body="notas\n<!-- biazzitech-channel: dev -->")), "dev")
        self.assertEqual(au.release_channel(_rel("v1.12.4-beta.1")), "dev")
        # marcador stable não salva pré-release
        self.assertEqual(au.release_channel(
            _rel("v1.12.4", prerelease=True,
                 body="<!-- biazzitech-channel: stable -->")), "dev")

    def test_opt_in_persists_and_unchecking_never_downgrades(self):
        self.assertFalse(au.get_settings()["dev_channel"])
        au.save_settings(dev_channel=True)
        self.assertTrue(au.get_settings()["dev_channel"])
        with open(os.path.join(os.environ["BIAZZITECH_HOME"], "update.json")) as f:
            self.assertTrue(json.load(f)["dev_channel"])
        # já numa dev mais nova que a stable: desmarcar não oferece downgrade
        au.current_version = lambda: "1.13.0"
        au.save_settings(dev_channel=False)
        st = self._check([_rel("v1.13.0", prerelease=True), _rel("v1.12.4")])
        self.assertEqual(st["latest"], "1.12.4")
        self.assertFalse(st["available"])

    def test_ui_server_wiring(self):
        updater = _load("ui", "updater.js")
        self.assertIn("Canal de desenvolvedor", updater)
        self.assertIn("não-stable/prerelease; podem ser instáveis", updater)
        self.assertIn("Canal atual:", updater)
        self.assertIn("dev_channel", updater)
        server = _load("studio_server.py")
        self.assertIn('"dev_channel" in req', server)

    @unittest.skipUnless(
        os.path.isfile(os.path.join(ROOT, "publicar.ps1"))
        and os.path.isfile(os.path.join(ROOT, "AGENTS.md")),
        "publicar.ps1/AGENTS.md sao privados e ficam fora da copia publica")
    def test_publicar_agents_wiring(self):
        pub = _load("publicar.ps1")
        self.assertIn('[ValidateSet("", "stable", "dev")]', pub)
        self.assertIn("$canalRelease = \"dev\"", pub)
        self.assertIn("biazzitech-channel: $canalRelease", pub)
        self.assertIn("update-manifest.json", pub)
        self.assertIn('"--prerelease"', pub)
        agents = _load("AGENTS.md")
        self.assertIn("duas perguntas diferentes e separadas", agents)
        self.assertIn('1. "Quer mandar esta atualização para o repositório público também?"', agents)
        self.assertIn('2. "É uma atualização stable ou não?"', agents)
        self.assertIn("rodar os testes para confirmar", agents)
        self.assertIn("segunda confirmação", agents)
        self.assertIn("tem certeza que deseja?", agents)

    def test_docs_and_version(self):
        self.assertEqual(_load("VERSION").strip(), "1.13.14")
        self.assertIn("## v1.12.4", _load("CHANGELOG.md"))
        self.assertIn("v1.13.14 (Atual)", _load("studio_ui.html"))
        self.assertIn("Canal de desenvolvedor", _load("docs", "release_notes", "v1.12.4.md"))

    @unittest.skipUnless(
        os.path.isfile(os.path.join(ROOT, "android", "README.md")),
        "android/ e privado e fica fora da copia publica")
    def test_android_readme_channel(self):
        self.assertIn("channel", _load("android", "README.md"))


if __name__ == "__main__":
    unittest.main()

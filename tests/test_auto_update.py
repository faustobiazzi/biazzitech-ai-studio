import json
import os
import tempfile
import unittest
import zipfile

from _env import ROOT  # noqa: F401
import auto_update as au


class AutoUpdateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_home = os.environ.get("BIAZZITECH_HOME")
        os.environ["BIAZZITECH_HOME"] = os.path.join(self.tmp.name, "dados")
        os.makedirs(os.environ["BIAZZITECH_HOME"])

    def tearDown(self):
        if self.old_home is None:
            os.environ.pop("BIAZZITECH_HOME", None)
        else:
            os.environ["BIAZZITECH_HOME"] = self.old_home
        self.tmp.cleanup()

    def test_version_compare(self):
        self.assertTrue(au.is_newer("v1.9.0", "1.8.2"))
        self.assertTrue(au.is_newer("1.10.0", "1.9.9"))
        self.assertFalse(au.is_newer("1.8.2", "1.8.2"))
        self.assertFalse(au.is_newer("1.8.1", "1.8.2"))
        self.assertTrue(au.is_newer("1.9.0", "1.9.0-beta.1"))
        self.assertFalse(au.is_newer("1.9.0-beta.1", "1.9.0"))

    def test_repo_has_version_file(self):
        with open(os.path.join(au.APP_DIR, "VERSION"), encoding="utf-8") as f:
            self.assertRegex(f.read().strip(), r"^\d+\.\d+\.\d+")

    def test_install_kind(self):
        d = os.path.join(self.tmp.name, "app")
        os.makedirs(d)
        self.assertEqual(au.install_kind(d), "files")
        os.makedirs(os.path.join(d, ".git"))
        with open(os.path.join(d, ".git", "config"), "w") as f:
            f.write('[remote "origin"]\n\turl = https://github.com/' + au.PUBLIC_REPO + '.git\n')
        self.assertEqual(au.install_kind(d), "git")
        with open(os.path.join(d, "publicar.ps1"), "w") as f:
            f.write("")
        self.assertEqual(au.install_kind(d), "dev")

    def _fake_fetch(self, tag, assets):
        rel = {"tag_name": tag, "body": "## Novidades\n- item", "html_url": "https://x", "draft": False,
               "prerelease": False, "assets": [{"name": n, "browser_download_url": "https://d/" + n} for n in assets]}

        def fetch(url):
            self.assertTrue(url.endswith("/releases/latest"), url)
            return json.dumps(rel).encode()
        return fetch

    def test_check_finds_latest_and_respects_skip_and_disable(self):
        orig_kind, orig_ver = au.install_kind, au.current_version
        au.install_kind = lambda app_dir=None: "files"
        au.current_version = lambda: "1.8.2"
        try:
            st = au.check(force=True, fetch=self._fake_fetch("v1.9.0", ["biazzitech-ai-studio-1.9.0.zip", "SHA256SUMS.txt"]))
            self.assertTrue(st["available"])
            self.assertTrue(st["can_apply"])
            self.assertEqual(st["latest"], "1.9.0")
            # sem SHA256SUMS: avisa mas não aplica
            st = au.check(force=True, fetch=self._fake_fetch("v1.9.0", ["biazzitech-ai-studio-1.9.0.zip"]))
            self.assertTrue(st["available"])
            self.assertFalse(st["can_apply"])
            # pular esta versão
            au.save_settings(skip="1.9.0")
            st = au.check(force=False)
            self.assertFalse(st["available"])
            # desligado: não consulta
            au.save_settings(auto_check=False, skip="")
            st = au.check(force=False, fetch=lambda u: self.fail("não devia consultar"))
            self.assertTrue(st.get("disabled"))
            self.assertTrue(os.path.isfile(os.path.join(os.environ["BIAZZITECH_HOME"], "no_autoupdate")))
            au.save_settings(auto_check=True)
            self.assertFalse(os.path.isfile(os.path.join(os.environ["BIAZZITECH_HOME"], "no_autoupdate")))
        finally:
            au.install_kind, au.current_version = orig_kind, orig_ver

    def test_parse_sums(self):
        h = "a" * 64
        sums = au.parse_sums(h + "  BiazziTech.Studio.exe\n" + "b" * 64 + " *pacote.zip\nlixo\n")
        self.assertEqual(sums["BiazziTech.Studio.exe"], h)
        self.assertEqual(sums["pacote.zip"], "b" * 64)

    def test_safe_extract_blocks_zip_slip(self):
        z = os.path.join(self.tmp.name, "mau.zip")
        with zipfile.ZipFile(z, "w") as zf:
            zf.writestr("../fora.txt", "x")
        with self.assertRaises(RuntimeError):
            au.safe_extract(z, os.path.join(self.tmp.name, "ext"))

    def test_copy_over_and_rollback_keep_user_files(self):
        app = os.path.join(self.tmp.name, "app")
        os.makedirs(os.path.join(app, "ui"))
        for rel, txt in (("studio_server.py", "velho"), ("ui/a.js", "velho"), ("meu_arquivo.txt", "do usuario")):
            with open(os.path.join(app, rel), "w") as f:
                f.write(txt)
        pkg = os.path.join(self.tmp.name, "pkg")
        os.makedirs(os.path.join(pkg, "ui"))
        for rel in ("biazzitech_studio.py", "studio_server.py", "studio_ui.html", "VERSION", "ui/a.js", "ui/novo.js"):
            with open(os.path.join(pkg, rel), "w") as f:
                f.write("novo")
        au.copy_over(pkg, app, "1.8.2")
        def read(rel):
            with open(os.path.join(app, rel)) as f:
                return f.read()
        self.assertEqual(read("studio_server.py"), "novo")
        self.assertEqual(read("ui/novo.js"), "novo")
        self.assertEqual(read("meu_arquivo.txt"), "do usuario")
        self.assertEqual(au.list_backups()[0]["version"], "1.8.2")
        au.rollback(app_dir=app)
        self.assertEqual(read("studio_server.py"), "velho")
        self.assertEqual(read("ui/a.js"), "velho")
        self.assertFalse(os.path.exists(os.path.join(app, "ui", "novo.js")))
        self.assertEqual(read("meu_arquivo.txt"), "do usuario")
        self.assertEqual(au.list_backups(), [])

    def test_apply_worker_files_end_to_end(self):
        app = os.path.join(self.tmp.name, "app")
        os.makedirs(app)
        with open(os.path.join(app, "studio_server.py"), "w") as f:
            f.write("velho")
        z = os.path.join(self.tmp.name, "biazzitech-ai-studio-9.9.9.zip")
        with zipfile.ZipFile(z, "w") as zf:
            for rel in ("biazzitech_studio.py", "studio_server.py", "studio_ui.html", "ui/x.js"):
                zf.writestr("biazzitech-ai-studio/" + rel, "novo")
            zf.writestr("biazzitech-ai-studio/VERSION", "9.9.9\n")
        orig = (au.install_kind, au._fetch_verified, au.APP_DIR)
        restarted = []
        au.install_kind = lambda app_dir=None: "files"
        au._fetch_verified = lambda kind, version, work: z
        au.APP_DIR = app
        try:
            au._progress.update({"busy": True, "error": "", "done": False})
            au._apply_worker("9.9.9", lambda: restarted.append(True))
            p = au.progress()
            self.assertEqual(p["error"], "")
            self.assertTrue(p["done"])
            self.assertEqual(restarted, [True])
            with open(os.path.join(app, "VERSION")) as f:
                self.assertEqual(f.read().strip(), "9.9.9")
            with open(os.path.join(app, "ui", "x.js")) as f:
                self.assertEqual(f.read(), "novo")
        finally:
            au.install_kind, au._fetch_verified, au.APP_DIR = orig

    def test_incomplete_package_is_refused(self):
        app = os.path.join(self.tmp.name, "app")
        pkg = os.path.join(self.tmp.name, "pkg")
        os.makedirs(app)
        os.makedirs(pkg)
        with open(os.path.join(pkg, "studio_server.py"), "w") as f:
            f.write("x")
        with self.assertRaises(RuntimeError):
            au.copy_over(pkg, app, "1.8.2")
        self.assertEqual(os.listdir(app), [])


if __name__ == "__main__":
    unittest.main()

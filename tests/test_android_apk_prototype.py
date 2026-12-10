# -*- coding: utf-8 -*-
"""Protótipo APK casca única (v1.10.30): lógica de update e estrutura.

Sem aparelho: manifesto, hash, troca atômica e rollback são testados
simulados em pasta temporária. O resto é estático (arquivos do projeto
Android, CI, modo release, dados fora do código).
"""

import hashlib
import importlib.util
import json
import os
import tempfile
import unittest
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANDROID = os.path.join(ROOT, "android")


def _load_bt_update():
    path = os.path.join(ANDROID, "app", "src", "main", "python", "bt_update.py")
    spec = importlib.util.spec_from_file_location("bt_update", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ANDROID_TESTS_AVAILABLE = os.path.isfile(
    os.path.join(ANDROID, "app", "src", "main", "python", "bt_update.py")
)
bt_update = _load_bt_update() if ANDROID_TESTS_AVAILABLE else None


def _studio_zip(path, marker="v1"):
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("biazzitech_studio.py", "# " + marker)
        zf.writestr("studio_server.py", "# " + marker)
        zf.writestr("studio_ui.html", "<html>" + marker + "</html>")
        zf.writestr("ui/studio.js", "// " + marker)
    return path


def _manifest(**over):
    data = {
        "format": "biazzitech-android-update",
        "manifest_version": 1,
        "version": "1.11.0",
        "url": "https://example.invalid/biazzitech-studio-1.11.0.zip",
        "sha256": "a" * 64,
        "size": 123,
        "notes": "correções de usabilidade e desempenho",
    }
    data.update(over)
    return json.dumps(data)


@unittest.skipUnless(
    ANDROID_TESTS_AVAILABLE, "android/ e privado e fica fora da copia publica"
)
class ManifestTests(unittest.TestCase):
    def test_valid_manifest(self):
        m = bt_update.parse_manifest(_manifest())
        self.assertEqual(m["version"], "1.11.0")
        self.assertTrue(m["url"].startswith("https://"))
        # manifesto legado sem channel conta como stable
        self.assertEqual(m["channel"], "stable")

    def test_manifest_channel_filter(self):
        dev = bt_update.parse_manifest(_manifest(channel="dev"))
        self.assertEqual(dev["channel"], "dev")
        self.assertFalse(bt_update.channel_allowed(dev["channel"], False))
        self.assertTrue(bt_update.channel_allowed(dev["channel"], True))
        self.assertTrue(bt_update.channel_allowed("stable", False))
        self.assertEqual(
            bt_update.parse_manifest(_manifest(channel="qualquer"))["channel"], "dev")

    def test_select_release_manifest_by_channel_no_downgrade(self):
        def rel(tag, pre=False):
            return {"tag_name": tag, "draft": False, "prerelease": pre,
                    "published_at": "2026-12-09T00:00:00Z",
                    "assets": [{"name": "update-manifest.json",
                                "browser_download_url": "https://x/" + tag}]}
        releases = json.dumps([rel("v1.13.0", pre=True), rel("v1.12.4")])
        self.assertEqual(
            bt_update.select_release_manifest(releases, False, "1.12.3")["version"],
            "1.12.4")
        self.assertEqual(
            bt_update.select_release_manifest(releases, True, "1.12.3")["version"],
            "1.13.0")
        # sair do dev já numa versão maior: nada elegível, sem downgrade
        self.assertEqual(
            bt_update.select_release_manifest(releases, False, "1.13.0"), {})

    def test_rejects_bad_manifests(self):
        for bad in ("não é json", "[]", _manifest(format="outro"),
                    _manifest(manifest_version=99), _manifest(version=""),
                    _manifest(url="http://example.invalid/x.zip"),
                    _manifest(sha256="xyz"), _manifest(size=-1)):
            with self.assertRaises(bt_update.UpdateError):
                bt_update.parse_manifest(bad)


@unittest.skipUnless(
    ANDROID_TESTS_AVAILABLE, "android/ e privado e fica fora da copia publica"
)
class InstallRollbackTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.code_root = os.path.join(self.tmp.name, "studio")
        self.data_dir = os.path.join(self.tmp.name, "data")
        os.makedirs(self.data_dir)
        with open(os.path.join(self.data_dir, "projeto.txt"), "w") as f:
            f.write("trabalho do Fausto")

    def tearDown(self):
        self.tmp.cleanup()

    def _install(self, marker, version):
        zip_path = _studio_zip(os.path.join(self.tmp.name, marker + ".zip"), marker)
        digest = bt_update.sha256_file(zip_path)
        self.assertTrue(bt_update.verify_sha256(zip_path, digest))
        return bt_update.install_zip(zip_path, self.code_root, version)

    def test_install_confirm_keeps_data(self):
        self._install("v1", "1.10.0")
        self.assertEqual(bt_update.installed_version(self.code_root), "1.10.0")
        self.assertTrue(bt_update.pending_health(self.code_root))
        bt_update.confirm_current(self.code_root)
        self.assertFalse(bt_update.pending_health(self.code_root))
        self.assertFalse(os.path.isdir(os.path.join(self.code_root, "previous")))
        with open(os.path.join(self.data_dir, "projeto.txt")) as f:
            self.assertEqual(f.read(), "trabalho do Fausto")

    def test_update_then_rollback(self):
        self._install("v1", "1.10.0")
        bt_update.confirm_current(self.code_root)
        self._install("v2", "1.11.0")
        self.assertEqual(bt_update.installed_version(self.code_root), "1.11.0")
        self.assertTrue(bt_update.rollback(self.code_root))
        self.assertEqual(bt_update.installed_version(self.code_root), "1.10.0")
        with open(os.path.join(self.code_root, "current", "studio_ui.html")) as f:
            self.assertIn("v1", f.read())

    def test_hash_mismatch_changes_nothing(self):
        self._install("v1", "1.10.0")
        zip_path = _studio_zip(os.path.join(self.tmp.name, "v2.zip"), "v2")
        with self.assertRaises(bt_update.UpdateError):
            bt_update.verify_sha256(zip_path, "b" * 64)
        self.assertEqual(bt_update.installed_version(self.code_root), "1.10.0")

    def test_zip_slip_and_wrong_package_rejected(self):
        evil = os.path.join(self.tmp.name, "evil.zip")
        with zipfile.ZipFile(evil, "w") as zf:
            zf.writestr("../fora.txt", "x")
            zf.writestr("biazzitech_studio.py", "#")
            zf.writestr("studio_server.py", "#")
            zf.writestr("studio_ui.html", "#")
        with self.assertRaises(bt_update.UpdateError):
            bt_update.install_zip(evil, self.code_root, "9.9.9")
        self.assertFalse(os.path.exists(os.path.join(self.tmp.name, "fora.txt")))

        wrong = os.path.join(self.tmp.name, "wrong.zip")
        with zipfile.ZipFile(wrong, "w") as zf:
            zf.writestr("outra-coisa.txt", "x")
        with self.assertRaises(bt_update.UpdateError):
            bt_update.install_zip(wrong, self.code_root, "9.9.9")


@unittest.skipUnless(
    ANDROID_TESTS_AVAILABLE, "android/ e privado e fica fora da copia publica"
)
class StructureTests(unittest.TestCase):
    def _read(self, *parts):
        with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
            return f.read()

    def test_android_structure_and_chaquopy(self):
        for rel in ("settings.gradle.kts", "build.gradle.kts",
                    "app/build.gradle.kts",
                    "app/src/main/AndroidManifest.xml",
                    "app/src/main/java/br/com/biazzitech/studio/MainActivity.kt",
                    "app/src/main/java/br/com/biazzitech/studio/StudioService.kt",
                    "app/src/main/java/br/com/biazzitech/studio/StudioBoot.kt",
                    "app/src/main/python/bt_android.py",
                    "app/src/main/python/bt_update.py",
                    "README.md"):
            self.assertTrue(os.path.isfile(os.path.join(ANDROID, rel)), rel)
        gradle = self._read("android", "app", "build.gradle.kts")
        self.assertIn("com.chaquo.python", gradle)
        self.assertIn('version = "3.13"', gradle)
        self.assertIn("arm64-v8a", gradle)
        self.assertNotIn("pip", gradle.split("chaquopy {")[1].split("}")[0]
                         .replace("Nenhum pip install", ""))

    def test_release_mode_and_data_outside_code(self):
        launcher = self._read("android", "app", "src", "main", "python", "bt_android.py")
        self.assertIn('BIAZZITECH_RELEASE"] = "1"', launcher)
        self.assertIn('BIAZZITECH_HOME"] = data_dir', launcher)
        self.assertIn('BIAZZITECH_ANDROID"] = "1"', launcher)
        boot = self._read("android", "app", "src", "main", "java", "br", "com",
                          "biazzitech", "studio", "StudioBoot.kt")
        self.assertIn('File(context.filesDir, "data")', boot)
        self.assertIn("verify_sha256", boot)
        self.assertNotIn("antigravity-ai-studio", boot)  # sem token/repo privado

    def test_tkinter_fails_fast_on_android(self):
        server = self._read("studio_server.py")
        self.assertIn('os.environ.get("BIAZZITECH_ANDROID") == "1"', server)
        self.assertIn("não há diálogo de arquivos do PC", server)

    def test_ci_builds_debug_apk(self):
        ci = self._read("android", "ci", "android-apk.yml")
        self.assertIn("assembleDebug", ci)
        self.assertIn("upload-artifact", ci)
        self.assertIn("setup-java", ci)

    def test_prototype_not_published(self):
        publicignore = self._read(".publicignore")
        self.assertIn("\nandroid\n", "\n" + publicignore)
        readme = self._read("android", "README.md")
        self.assertIn("protótipo", readme.lower())
        self.assertIn("Roteiro curto de teste no celular", readme)


if __name__ == "__main__":
    unittest.main()

import os
import tempfile
import unittest

from _env import ROOT  # noqa: F401
import file_assoc


class FileAssocTests(unittest.TestCase):
    def test_register_and_take_once(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "cena.bt3d")
            with open(p, "w", encoding="utf-8") as f:
                f.write('{"code": "box()"}')
            tok = file_assoc.register(p)
            got = file_assoc.take(tok)
            self.assertEqual(got["kind"], "model3d")
            self.assertEqual(got["name"], "cena.bt3d")
            self.assertEqual(got["text"], '{"code": "box()"}')
            with self.assertRaises(ValueError):
                file_assoc.take(tok)          # uso único

    def test_btmask_opens_in_image_editor_kind(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "lizandra.btmask")
            with open(p, "w", encoding="utf-8") as f:
                f.write('{"format":"biazzitech-mask","version":2}')
            got = file_assoc.take(file_assoc.register(p))
            self.assertEqual(got["kind"], "btmask")
            self.assertEqual(got["name"], "lizandra.btmask")
            self.assertIn("biazzitech-mask", got["text"])

    def test_kinds_and_rejections(self):
        self.assertEqual(file_assoc.kind_of("a/B.BTPIC"), "image")
        self.assertEqual(file_assoc.kind_of("a/Lizandra.BTMASK"), "btmask")
        self.assertEqual(file_assoc.kind_of("x.btvideo"), "video")
        self.assertIsNone(file_assoc.kind_of("x.docx"))
        with tempfile.TemporaryDirectory() as d:
            other = os.path.join(d, "segredo.txt")
            with open(other, "w") as f:
                f.write("x")
            with self.assertRaises(ValueError):
                file_assoc.register(other)    # só os tipos do Studio
        with self.assertRaises(ValueError):
            file_assoc.register(os.path.join(tempfile.gettempdir(), "nao_existe_123.btpic"))
        with self.assertRaises(ValueError):
            file_assoc.take("codigo-inventado")

    def test_linux_mime(self):
        self.assertIn('<glob pattern="*.btpic"/>', file_assoc.MIME_XML)
        self.assertEqual(file_assoc.MIME_TYPES.count("application/x-biazzitech-"), 5)
        self.assertIn('<glob pattern="*.btmask"/>', file_assoc.MIME_XML)
        self.assertIn("application/x-biazzitech-btmask", file_assoc.MIME_TYPES)
        self.assertIn('<glob pattern="*.btdoc"/>', file_assoc.MIME_XML)

    @unittest.skipUnless(os.name == "nt", "só no Windows")
    def test_windows_register_roundtrip_with_fake_extension(self):
        orig = file_assoc.EXTS
        file_assoc.EXTS = {".bttestezz": ("image", "Teste", "application/x-bt-teste")}
        cmd = '"C:\\teste\\BiazziTech Studio.exe" "%1"'
        try:
            self.assertFalse(file_assoc.windows_registered(cmd))
            self.assertTrue(file_assoc.register_windows(cmd))
            self.assertTrue(file_assoc.windows_registered(cmd))
            self.assertFalse(file_assoc.register_windows(cmd))   # já estava certo: não mexe
            self.assertFalse(file_assoc.windows_registered('"outro.exe" "%1"'))
        finally:
            file_assoc.unregister_windows()
            self.assertFalse(file_assoc.windows_registered(cmd))
            file_assoc.EXTS = orig

    def test_windows_effective_default_respects_user_choice(self):
        pid = "BiazziTech.Studio.btmask"
        self.assertTrue(file_assoc._effective_default(pid, pid, None))
        self.assertTrue(file_assoc._effective_default(pid, "Outro.App", pid))
        self.assertFalse(file_assoc._effective_default(pid, pid, "Outro.App"))
        self.assertFalse(file_assoc._effective_default(pid, "Outro.App", None))

    def test_btmask_launch_routing_and_settings_copy(self):
        def read(*parts):
            with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
                return f.read()
        studio = read("ui", "studio.js")
        updater = read("ui", "updater.js")
        launcher = read("biazzitech_studio.py")
        self.assertIn("btmask: 'edOpenBtmaskFile'", studio)
        self.assertIn("EDITOR_TABS = { btmask: 'image' }", studio)
        self.assertIn("<code>.btmask</code>", updater)
        self.assertIn("needs_user_choice", updater)
        self.assertIn("Abrir com", updater)
        self.assertIn(".btmask", launcher)

    def test_launch_command_points_to_launcher(self):
        cmd = file_assoc.launch_command()
        self.assertTrue(cmd.endswith('"%1"'))
        self.assertIn("biazzitech_studio.py", cmd)


if __name__ == "__main__":
    unittest.main()

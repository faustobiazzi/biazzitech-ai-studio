"""MCP output_path: validação segura sem quebrar os destinos legítimos."""
import os
import tempfile
import unittest
from unittest import mock

from _env import DATA, TMP  # noqa: F401  (ambiente isolado, BIAZZITECH_HOME=DATA)

import mcp_paths
import studio_mcp


def _inside_data(*parts):
    return os.path.join(DATA, *parts)


class ResolveMcpOutputPathTest(unittest.TestCase):
    def setUp(self):
        self._env = mock.patch.dict(os.environ, {}, clear=False)
        self._env.start()
        os.environ.pop(mcp_paths.EXTRA_DIRS_ENV, None)

    def tearDown(self):
        self._env.stop()
        os.environ.pop(mcp_paths.EXTRA_DIRS_ENV, None)

    def test_bare_name_goes_to_images(self):
        got = mcp_paths.resolve_mcp_output_path("gato.png", "default.png")
        self.assertEqual(got, _inside_data("imagens", "gato.png"))

    def test_empty_goes_to_images_with_default_name(self):
        got = mcp_paths.resolve_mcp_output_path("", "generated_flux_123.png")
        self.assertEqual(got, _inside_data("imagens", "generated_flux_123.png"))

    def test_relative_with_dirs_is_from_data_dir(self):
        got = mcp_paths.resolve_mcp_output_path("imagens/sub/gato.png", "default.png")
        self.assertEqual(got, _inside_data("imagens", "sub", "gato.png"))

    def test_absolute_inside_data_dir_accepted(self):
        got = mcp_paths.resolve_mcp_output_path(
            _inside_data("projetos", "Solaris", "capa.png"), "default.png")
        self.assertEqual(got, _inside_data("projetos", "Solaris", "capa.png"))

    def test_traversal_rejected(self):
        for bad in ("../.env", "../../etc/passwd", "imagens/../../.env",
                    "..\\..\\Windows\\System32\\x.png", "/etc/passwd.png"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    mcp_paths.resolve_mcp_output_path(bad, "default.png")

    def test_absolute_outside_allowed_roots_rejected(self):
        outside = os.path.join(TMP, "fora", "gato.png")
        with self.assertRaises(ValueError) as cm:
            mcp_paths.resolve_mcp_output_path(outside, "default.png")
        self.assertIn(mcp_paths.EXTRA_DIRS_ENV, str(cm.exception))

    def test_credential_and_code_names_rejected(self):
        for bad in (".env", ".env.local", "users.json", "chave.key",
                    "cert.pem", "script.py", "doc.pdf", "foto.bmp", "x"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    mcp_paths.resolve_mcp_output_path(bad, "default.png")

    def test_image_extensions_accepted(self):
        for name in ("a.png", "a.jpg", "a.jpeg", "a.webp", "A.PNG"):
            got = mcp_paths.resolve_mcp_output_path(name, "default.png")
            self.assertTrue(got.lower().endswith(name.lower()))

    def test_extra_dirs_env_allows_godot_project(self):
        godot = os.path.join(TMP, "MeuJogo", "assets")
        os.makedirs(godot, exist_ok=True)
        os.environ[mcp_paths.EXTRA_DIRS_ENV] = godot
        dest = os.path.join(godot, "sprite.png")
        self.assertEqual(mcp_paths.resolve_mcp_output_path(dest, "default.png"), dest)
        # .. dentro da pasta liberada continua valendo; fora dela, não.
        self.assertEqual(
            mcp_paths.resolve_mcp_output_path(os.path.join(godot, "sub", "..", "ok.png"), "default.png"),
            os.path.join(godot, "ok.png"))
        with self.assertRaises(ValueError):
            mcp_paths.resolve_mcp_output_path(os.path.join(TMP, "outro.png"), "default.png")

    def test_linked_universe_folder_is_allowed(self):
        import lore_universe
        outside = os.path.join(TMP, "projeto-godot")
        os.makedirs(outside, exist_ok=True)
        u = lore_universe.create_universe("Solaris MCP", owner="")
        lore_universe.link_path(u["id"], outside, owner="")
        dest = os.path.join(outside, "capa.png")
        self.assertEqual(mcp_paths.resolve_mcp_output_path(dest, "default.png"), dest)


class StudioMcpOutputPathTest(unittest.TestCase):
    def test_free_image_rejects_traversal_without_calling_generator(self):
        with mock.patch("free_image_gen.generate_pollinations_image") as gen:
            text = studio_mcp.call_free_image("um gato", output_path="../.env")
        self.assertIn("output_path", text)
        self.assertIn("rejeitado", text)
        gen.assert_not_called()

    def test_free_image_passes_resolved_path(self):
        seen = {}

        def fake(prompt, output_path=None, width=1024, height=1024, model="flux", log=None):
            seen["output_path"] = output_path
            return output_path

        with mock.patch("free_image_gen.generate_pollinations_image", side_effect=fake):
            text = studio_mcp.call_free_image("um gato", output_path="gato.png")
        self.assertIn(_inside_data("imagens", "gato.png"), text)
        self.assertEqual(seen["output_path"], _inside_data("imagens", "gato.png"))

    def test_free_image_default_goes_to_images(self):
        def fake(prompt, output_path=None, width=1024, height=1024, model="flux", log=None):
            return output_path

        with mock.patch("free_image_gen.generate_pollinations_image", side_effect=fake):
            text = studio_mcp.call_free_image("um gato")
        self.assertIn(_inside_data("imagens"), text)
        self.assertIn("generated_", text)

    def test_pixai_rejects_absolute_outside(self):
        with mock.patch("pixai_gen.generate_pixai_image") as gen:
            text = studio_mcp.call_pixai("um gato", output_path=os.path.join(TMP, "x.png"))
        self.assertIn("ERRO", text)
        gen.assert_not_called()


if __name__ == "__main__":
    unittest.main()

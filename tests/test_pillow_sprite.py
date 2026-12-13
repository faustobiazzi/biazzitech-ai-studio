import io
import unittest
import zipfile

from _env import ROOT  # noqa: F401
import pillow_sprite
import sff_importer
import sprite_export


class PillowSpriteTests(unittest.TestCase):
    def _sheet(self):
        # 8x4: frame esquerdo com magenta fringe, direito vazio nas bordas
        px = bytearray()
        for y in range(4):
            for x in range(8):
                px += bytes((255, 0, 255, 255)) if x in (0, 7) else bytes((200, 100, 50, 255))
        return sff_importer.encode_rgba_png(8, 4, bytes(px))

    def test_fallback_sem_pillow(self):
        anims = [{"name": "idle", "frames": [{"x": 0, "y": 0, "w": 4, "h": 4}]}]
        orig = pillow_sprite.Image
        pillow_sprite.Image = None
        try:
            png, out, used = pillow_sprite.normalize_sheet(self._sheet(), anims, 256)
        finally:
            pillow_sprite.Image = orig
        self.assertFalse(used)
        self.assertEqual(out, anims)

    @unittest.skipUnless(pillow_sprite.available(), "Pillow ausente (lite/stdlib)")
    def test_normaliza_celula_e_despill(self):
        anims = [{"name": "idle", "fps": 8, "loop": True,
                  "frames": [{"x": 0, "y": 0, "w": 4, "h": 4},
                             {"x": 4, "y": 0, "w": 4, "h": 4}]}]
        png, out, used = pillow_sprite.normalize_sheet(self._sheet(), anims, 64)
        self.assertTrue(used)
        w, h, rgba = sff_importer.decode_rgba_png(png)
        self.assertEqual((w, h), (128, 64))
        self.assertEqual(out[0]["frames"][1], {"x": 64, "y": 0, "w": 64, "h": 64})
        magentas = sum(1 for i in range(0, len(rgba), 4)
                       if rgba[i + 3] and min(rgba[i], rgba[i + 2]) - rgba[i + 1] > 40)
        self.assertEqual(magentas, 0)

    @unittest.skipUnless(pillow_sprite.available(), "Pillow ausente (lite/stdlib)")
    def test_export_bundle_normalizado(self):
        anims = [{"name": "idle", "fps": 8, "loop": True,
                  "frames": [{"x": 0, "y": 0, "w": 4, "h": 4}]}]
        data, fname, _ = sprite_export.export_spritesheet_bundle(
            "godot", "Hero", self._sheet(), 8, 4, anims, normalize_cell=64)
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            self.assertIn("Rect2(0, 0, 64, 64)", zf.read("hero.tres").decode())
            w, h, _ = sff_importer.decode_rgba_png(zf.read("hero.png"))
            self.assertEqual((w, h), (64, 64))

    def test_build_lite_exclui_pillow(self):
        import os
        build = open(os.path.join(ROOT, "build_exe.ps1"), encoding="utf-8", errors="ignore").read()
        self.assertIn('"--exclude-module", "PIL"', build)
        self.assertIn('"--collect-submodules", "PIL"', build)


if __name__ == "__main__":
    unittest.main()

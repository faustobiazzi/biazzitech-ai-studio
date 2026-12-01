import io
import json
import unittest
import zipfile

from _env import ROOT  # noqa: F401
import sff_importer
import sprite_export


class SpriteExportTests(unittest.TestCase):
    def setUp(self):
        self.png = sff_importer.encode_rgba_png(4, 4, b"\xff\x00\x00\xff" * 16)
        self.anims = [
            {
                "name": "Idle",
                "action": 0,
                "fps": 10,
                "loop": True,
                "frames": [{"x": 0, "y": 0, "w": 2, "h": 2, "group": 0, "image": 0}, {"x": 2, "y": 0, "w": 2, "h": 2, "group": 0, "image": 1}],
            }
        ]

    def test_godot_export_zip(self):
        data, fname, ctype = sprite_export.export_spritesheet_bundle("godot", "Hero", self.png, 4, 4, self.anims)
        self.assertEqual(fname, "hero_godot4.zip")
        self.assertEqual(ctype, "application/zip")
        with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
            names = zf.namelist()
            self.assertIn("hero.png", names)
            self.assertIn("hero.tres", names)
            tres = zf.read("hero.tres").decode("utf-8")
            self.assertIn('type="SpriteFrames"', tres)
            self.assertIn('Rect2(2, 0, 2, 2)', tres)

    def test_mugen_air_export_zip(self):
        data, fname, _ = sprite_export.export_spritesheet_bundle("air", "Hero", self.png, 4, 4, self.anims)
        self.assertEqual(fname, "hero_mugen.zip")
        with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
            air = zf.read("hero.air").decode("utf-8")
            self.assertIn("[Begin Action 0]", air)
            self.assertIn("Loopstart", air)
            self.assertIn("0,1, 0,0, 6", air)

    def test_mugen_sff_export_zip_roundtrip(self):
        data, fname, _ = sprite_export.export_spritesheet_bundle("sff", "Hero", self.png, 4, 4, self.anims)
        self.assertEqual(fname, "hero_mugen_sff.zip")
        with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
            self.assertIn("hero.sff", zf.namelist())
            self.assertIn("hero.air", zf.namelist())
            parsed = sff_importer.parse_sff(zf.read("hero.sff"))
            self.assertEqual(parsed["version"], "2.0")
            self.assertEqual(parsed["count"], 2)
            self.assertEqual((parsed["sprites"][0]["width"], parsed["sprites"][0]["height"]), (2, 2))

    def test_rpgmaker_and_json_export_zip(self):
        data, fname, _ = sprite_export.export_spritesheet_bundle("rpgmaker", "Hero", self.png, 4, 4, self.anims)
        self.assertEqual(fname, "hero_rpgmaker.zip")
        with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
            self.assertIn("$hero.png", zf.namelist())
            meta = json.loads(zf.read("hero.json").decode("utf-8"))
            self.assertEqual(meta["animations"][0]["name"], "Idle")

    def test_import_texturepacker_zip(self):
        atlas = {
            "frames": {
                "frame_00": {"frame": {"x": 1, "y": 1, "w": 2, "h": 2}},
                "frame_01": {"frame": {"x": 2, "y": 1, "w": 2, "h": 2}},
            },
            "meta": {"image": "sheet.png"},
        }
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("sheet.png", self.png)
            zf.writestr("sheet.json", json.dumps(atlas))
        res = sprite_export.parse_spritesheet_zip(buf.getvalue())
        self.assertEqual((res["width"], res["height"]), (4, 4))
        self.assertEqual(len(res["animations"][0]["frames"]), 2)
        self.assertEqual(res["animations"][0]["frames"][0]["x"], 1)

    def test_single_file_export(self):
        for fmt, ext in (("sff", ".sff"), ("air", ".air"), ("godot", ".tres"), ("json", ".json")):
            data, fname, _ = sprite_export.export_spritesheet_single(fmt, "Hero", self.png, 4, 4, self.anims)
            self.assertTrue(fname.endswith(ext), (fmt, fname))
            self.assertTrue(len(data) > 0)


if __name__ == "__main__":
    unittest.main()

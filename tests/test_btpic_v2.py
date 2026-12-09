import json
import unittest

from _env import ROOT  # noqa: F401
import btpic


def _v1():
    return {"format": "biazzitech-pic-v1", "w": 1240, "h": 1754, "layers": [
        {"name": "Fundo", "panelPoly": [[48, 48], [1192, 48], [1192, 1706], [48, 1706]]},
        {"name": "Texto"},
    ]}


def _v2_page(**kw):
    pg = {"w": 1240, "h": 1754, "paper": "A4", "dpi": 150,
          "bleed": {"enabled": True, "mm": 3},
          "marks": {"enabled": True, "include_in_proof": False},
          "layout_id": "grade_4", "layers": [{"name": "Fundo"}]}
    pg.update(kw)
    return pg


class BtpicV2Tests(unittest.TestCase):
    def test_v1_wraps_to_v2_single_page(self):
        v1 = _v1()
        v2 = btpic.wrap_v1_to_v2(v1)
        self.assertEqual(v2["format"], "biazzitech-pic-v2")
        self.assertEqual(v2["version"], 2)
        self.assertEqual(len(v2["pages"]), 1)
        pg = v2["pages"][0]
        self.assertEqual((pg["w"], pg["h"]), (1240, 1754))
        self.assertEqual(pg["layers"], v1["layers"])  # mesmos layers, panelPoly intacto
        self.assertEqual(pg["layers"][0]["panelPoly"], [[48, 48], [1192, 48], [1192, 1706], [48, 1706]])
        self.assertEqual(pg["paper"], "custom")
        self.assertIsNone(pg["dpi"])
        self.assertEqual(pg["bleed"], {"enabled": False, "mm": 0})
        self.assertEqual(pg["marks"], {"enabled": False, "include_in_proof": False})
        self.assertIsNone(pg["layout_id"])
        ok, err = btpic.validate_btpic(v2)
        self.assertTrue(ok, err)

    def test_v2_roundtrip_preserves_page_fields(self):
        v2 = {"format": "biazzitech-pic-v2", "version": 2, "title": "Revista",
              "pages": [_v2_page(), _v2_page(paper="A5", dpi=300, bleed={"enabled": True, "mm": 5},
                                            marks={"enabled": False, "include_in_proof": True},
                                            layout_id="faixas_3")]}
        back = json.loads(json.dumps(v2))  # ida e volta por JSON (como o .btpic no disco)
        ok, err = btpic.validate_btpic(back)
        self.assertTrue(ok, err)
        self.assertEqual(back["pages"][0]["paper"], "A4")
        self.assertEqual(back["pages"][0]["dpi"], 150)
        self.assertEqual(back["pages"][0]["bleed"], {"enabled": True, "mm": 3})
        self.assertEqual(back["pages"][0]["marks"], {"enabled": True, "include_in_proof": False})
        self.assertEqual(back["pages"][0]["layout_id"], "grade_4")
        self.assertEqual(back["pages"][1]["paper"], "A5")
        self.assertEqual(back["pages"][1]["dpi"], 300)
        self.assertEqual(back["pages"][1]["bleed"], {"enabled": True, "mm": 5})
        self.assertEqual(back["pages"][1]["layout_id"], "faixas_3")

    def test_v2_without_pages_refused(self):
        for bad in ({"format": "biazzitech-pic-v2", "version": 2},
                    {"format": "biazzitech-pic-v2", "version": 2, "pages": []},
                    {"format": "biazzitech-pic-v2", "version": 2, "pages": "x"}):
            ok, err = btpic.validate_btpic(bad)
            self.assertFalse(ok)
            self.assertTrue(err)

    def test_unknown_metadata_ignored(self):
        v2 = {"format": "biazzitech-pic-v2", "version": 2, "pages": [_v2_page()],
              "campo_futuro": {"qualquer": "coisa"}, "outro": 123}
        ok, err = btpic.validate_btpic(v2)
        self.assertTrue(ok, err)

    def test_can_save_as_v1(self):
        self.assertTrue(btpic.can_save_as_v1(_v1()))
        self.assertTrue(btpic.can_save_as_v1(
            {"format": "biazzitech-pic-v2", "version": 2, "pages": [_v2_page()]}))
        self.assertFalse(btpic.can_save_as_v1(
            {"format": "biazzitech-pic-v2", "version": 2, "pages": [_v2_page(), _v2_page()]}))
        self.assertFalse(btpic.can_save_as_v1({"format": "desconhecido", "pages": [_v2_page()]}))

    def test_validate_rejects_bad_pages(self):
        ok, _ = btpic.validate_btpic(
            {"format": "biazzitech-pic-v2", "version": 2, "pages": [_v2_page(w=0)]})
        self.assertFalse(ok)
        ok, _ = btpic.validate_btpic(
            {"format": "biazzitech-pic-v2", "version": 2, "pages": [_v2_page(bleed={"mm": 99})]})
        self.assertFalse(ok)


if __name__ == "__main__":
    unittest.main()

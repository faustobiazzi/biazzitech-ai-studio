"""Renomear página + vínculo automático de humor por nome (v1.11.7)."""
import json
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


def _load(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def _extract_fn(js, marker):
    i = js.index(marker)
    j = js.index("{", i)
    depth = 0
    for k in range(j, len(js)):
        if js[k] == "{":
            depth += 1
        elif js[k] == "}":
            depth -= 1
            if depth == 0:
                return js[i:k + 1]
    raise AssertionError(marker)


class RenamePageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")
        cls.rig = _load("ui/video_rig2d.js")
        cls.html = _load("studio_ui.html")

    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node ausente")
        fns = "\n".join(
            _extract_fn(self.js, "function " + name + "(")
            for name in (
                "pageDisplayName", "btmaskExpressionFromPageName",
                "btmaskNameLinkPlan", "mioloIndices", "pageNumberLabel",
                "currentPageLabel",
            )
        )
        harness = fns + "\nconsole.log(JSON.stringify(" + expr + "));\n"
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        return json.loads(res.stdout.strip())

    def test_display_name_keeps_role_and_numbering(self):
        metas = json.dumps([
            {"title": "Capa do autor", "is_cover_front": True},
            {"title": "Abertura"},
            {"title": "Página 3"},
            {"title": "Final", "is_cover_back": True},
        ])
        self.assertEqual(self._run(f"pageDisplayName({metas}, 0)"), "Capa — Capa do autor")
        self.assertEqual(self._run(f"pageDisplayName({metas}, 1)"), "Abertura")
        self.assertEqual(self._run(f"currentPageLabel({metas}, 1, false, null)"),
                         "Página 1 de 2 — Abertura")
        self.assertEqual(self._run(f"pageNumberLabel({metas}, 1)"), "Página 1 de 2")

    def test_expression_recognition_normalizes_like_auto_rig(self):
        cases = {
            "Expressão — Alegre": "happy",
            "humor: BRAVA": "angry",
            "Triste / preocupada": "sad",
            "PISCADINHA / LÍNGUA": "wink",
            "boca aberta": "mouthOpen",
            "Base / Neutra": "neutral",
            "Abertura do capítulo": None,
        }
        for title, want in cases.items():
            got = self._run(
                "btmaskExpressionFromPageName(%s, null)" % json.dumps(title))
            self.assertEqual(got and got["id"], want, title)
        self.assertIn("normPtStr", self.rig)
        self.assertIn("VidRig2D.normPtStr", self.js)

    def test_name_link_plan_conflict_does_not_overwrite(self):
        metas = json.dumps([
            {"title": "Base / Neutra", "btmask": {"kind": "base"}},
            {"title": "Expressão — Alegre",
             "btmask": {"kind": "expression", "expression": "happy"}},
            {"title": "alegre cópia"},
            {"title": "Expressão — Brava"},
        ])
        dup = self._run(f"btmaskNameLinkPlan({metas}, 2, null)")
        self.assertEqual(dup["recognized"]["id"], "happy")
        self.assertEqual(dup["conflictIdx"], 1)
        free = self._run(f"btmaskNameLinkPlan({metas}, 3, null)")
        self.assertEqual(free["target"], {"kind": "expression", "expression": "angry"})
        self.assertEqual(free["conflictIdx"], -1)

    def test_wiring_persistence_and_export(self):
        for needle in (
            "window.edRenamePage",
            "b.ondblclick",
            "ev.key === 'F2'",
            "Shift+F10" if False else "ev.shiftKey && ev.key === 'F10'",
            "applyBtmaskNameLink",
            "btmaskPageLinkLabel",
            "Conflito de humor",
            "btmaskComponentFromLayerName",
            "btmaskPartFromCanvasLayer",
            "meta.btmask = null; // cópia não herda vínculo",
            "...(meta.btmask ? { btmask: meta.btmask } : {})",
        ):
            self.assertIn(needle, self.js, needle)
        self.assertIn('id="ed-current-page-label"', self.html)
        self.assertIn("duplo clique ou F2 renomeia", self.html)
        self.assertEqual(_load("VERSION").strip(), "1.12.11")


if __name__ == "__main__":
    unittest.main()

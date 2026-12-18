#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Conteudo adulto: marcacao manual + borrar previas (opt-in, sem detector)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))
import _env  # noqa: F401
import adult_marks


class AdultMarksModuleTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.reg = os.path.join(self.dir, "marks.json")
        self.img = os.path.join(self.dir, "foto.png")
        with open(self.img, "wb") as f:
            f.write(b"\x89PNG fake")
        patcher = mock.patch.dict(os.environ,
                                  {"BIAZZITECH_ADULT_MARKS": self.reg})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_mark_unmark_persists_and_original_untouched(self):
        before = Path(self.img).read_bytes()
        rec = adult_marks.set_mark(("fausto",), self.img, True)
        self.assertTrue(rec["adult"])
        self.assertEqual(rec["source"], "manual")
        self.assertTrue(adult_marks.is_adult(("fausto",), self.img))
        # "seguro" explicito fica registrado (vence detector futuro)
        adult_marks.set_mark(("fausto",), self.img, False)
        self.assertFalse(adult_marks.is_adult(("fausto",), self.img))
        saved = adult_marks.get_mark(("fausto",), self.img)
        self.assertEqual(saved["source"], "manual")
        self.assertFalse(saved["adult"])
        self.assertEqual(Path(self.img).read_bytes(), before)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "foto.json")))

    def test_owner_isolation_and_admin_local_keys(self):
        adult_marks.set_mark(("local",), self.img, True)
        self.assertFalse(adult_marks.is_adult(("outro",), self.img))
        # admin le tambem as marcacoes do PC local (owner_keys)
        self.assertTrue(adult_marks.is_adult(("admin", "local"), self.img))
        items = [{"path": self.img}, {"saved_path": self.img}, {"path": ""}]
        adult_marks.annotate_items(("outro",), items)
        self.assertEqual([i["adult_content"] for i in items],
                         [False, False, False])
        adult_marks.annotate_items(("admin", "local"), items)
        self.assertEqual([i["adult_content"] for i in items],
                         [True, True, False])
        self.assertEqual(items[0]["adult_source"], "manual")

    def test_missing_file_rejected_and_corrupt_registry_tolerated(self):
        with self.assertRaises(ValueError):
            adult_marks.set_mark(("fausto",),
                                 os.path.join(self.dir, "sumiu.png"), True)
        Path(self.reg).write_text("{quebrado", encoding="utf-8")
        self.assertFalse(adult_marks.is_adult(("fausto",), self.img))
        adult_marks.set_mark(("fausto",), self.img, True)
        data = json.loads(Path(self.reg).read_text(encoding="utf-8"))
        self.assertEqual(data["version"], 1)


class AdultBlurUiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.studio = (ROOT / "ui" / "studio.js").read_text(encoding="utf-8")
        cls.tree = (ROOT / "ui" / "project_ide.js").read_text(encoding="utf-8")
        cls.html = (ROOT / "studio_ui.html").read_text(encoding="utf-8")
        cls.css = (ROOT / "ui" / "studio.css").read_text(encoding="utf-8")
        cls.server = (ROOT / "studio_server.py").read_text(encoding="utf-8")

    def test_optin_off_by_default_and_controls_present(self):
        self.assertIn('id="cfg-adult-blur"', self.html)
        self.assertNotIn('id="cfg-adult-blur" checked', self.html)
        self.assertIn("localStorage.getItem(BT_ADULT_BLUR_KEY) === '1'",
                      self.studio)
        self.assertIn("btSetAdultBlur(this.checked)", self.html)

    def test_menus_gallery_and_tree_and_hover_blur(self):
        # Galeria geradas + projetos e arvore: marcar/desmarcar manual
        self.assertGreaterEqual(self.studio.count("btAdultMenuItem(card"), 2)
        self.assertIn("Marcar como conteúdo adulto", self.tree)
        self.assertIn("Desmarcar conteúdo adulto (seguro)", self.tree)
        self.assertIn("data-adult=", self.tree)
        # hover borra com selo quando opt-in ligado
        self.assertIn("btAdultBlurEnabled", self.tree)
        self.assertIn("bt-adult-hover-badge", self.tree)
        self.assertIn(".bt-adult-blurred", self.css)
        self.assertIn("Conteúdo adulto — clique para revelar", self.studio)
        self.assertIn("aria-pressed", self.studio)

    def test_route_guards_and_annotation_points(self):
        self.assertIn('"/api/image/adult-mark"', self.server)
        self.assertIn("_can_see_image(name)", self.server)
        self.assertIn("_can_access_server_files()", self.server)
        self.assertIn("self._annotate_adult(items)", self.server)
        self.assertIn('res.get("images")', self.server)
        self.assertIn('_sc.get("files")', self.server)

    def test_blur_logic_optin_reveal_keeps_mark(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node ausente")
        start = self.studio.index("const BT_ADULT_BLUR_KEY")
        end = self.studio.index("function btAdultMenuItem")
        segment = self.studio[start:end]
        script = r"""
const store = {};
global.localStorage = { getItem: k => store[k] ?? null,
                        setItem: (k, v) => { store[k] = v; } };
global.window = global;
global.document = { getElementById: () => null,
                    querySelectorAll: () => [] };
global.setStatus = () => {};
global.el = (tag, cls, text) => makeEl(tag, cls, text);
function makeEl(tag, cls, text) {
  const classes = new Set((cls || '').split(' ').filter(Boolean));
  return { tag, dataset: {}, style: {}, textContent: text || '', alt: 'prompt secreto',
    title: '', children: [],
    classList: { toggle: (c, on) => on ? classes.add(c) : classes.delete(c),
                 contains: c => classes.has(c) },
    setAttribute(k, v) { this[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    querySelector(sel) { return this.children.find(c =>
      sel.includes('img') ? c.tag === 'img' : c.classList.contains('bt-adult-reveal')); } };
}
""" + segment + r"""
const card = makeEl('div', 'img-card'); card.dataset.path = '/x/foto.png';
const img = makeEl('img'); card.appendChild(img);
const btn = btAttachAdultCard(card, true);
// opt-in desligado (padrao): marcado mas NAO borra, selo escondido
console.log(JSON.stringify({offBlur: img.classList.contains('bt-adult-blurred'),
  offBtn: btn.style.display}));
btSetAdultBlur(true); btRefreshAdultCard(card); // card estaria no DOM da galeria
console.log(JSON.stringify({onBlur: img.classList.contains('bt-adult-blurred'),
  alt: img.alt, pressed: btn['aria-pressed']}));
btn.onclick({ preventDefault() {}, stopPropagation() {} });  // revelar
console.log(JSON.stringify({revealedBlur: img.classList.contains('bt-adult-blurred'),
  stillMarked: card.dataset.adult, pressed: btn['aria-pressed'],
  altBack: img.alt}));
btn.onclick({ preventDefault() {}, stopPropagation() {} });  // ocultar de novo
console.log(JSON.stringify({reblur: img.classList.contains('bt-adult-blurred'),
  stillMarked: card.dataset.adult}));
btSetAdultBlur(false); btRefreshAdultCard(card);
console.log(JSON.stringify({offAgainBlur: img.classList.contains('bt-adult-blurred'),
  stillMarked: card.dataset.adult}));
"""
        out = subprocess.run([node, "-e", script], capture_output=True,
                             text=True, encoding="utf-8", timeout=30)
        self.assertEqual(out.returncode, 0, out.stderr)
        rows = [json.loads(line) for line in out.stdout.strip().splitlines()]
        self.assertEqual(rows[0], {"offBlur": False, "offBtn": "none"})
        self.assertTrue(rows[1]["onBlur"])
        self.assertNotIn("secreto", rows[1]["alt"])
        self.assertEqual(rows[1]["pressed"], "false")
        self.assertFalse(rows[2]["revealedBlur"])
        self.assertEqual(rows[2]["stillMarked"], "1")  # revelar nao desmarca
        self.assertEqual(rows[2]["pressed"], "true")
        self.assertEqual(rows[2]["altBack"], "prompt secreto")
        self.assertTrue(rows[3]["reblur"])
        self.assertEqual(rows[3]["stillMarked"], "1")
        self.assertFalse(rows[4]["offAgainBlur"])
        self.assertEqual(rows[4]["stillMarked"], "1")


if __name__ == "__main__":
    unittest.main()

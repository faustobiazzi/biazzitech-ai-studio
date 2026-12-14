"""Regressão: dupla no modo Mangá não replica a página ativa no palco.

Bug do Fausto (print, 2026-12-05): no modo Mangá, com Páginas 3 e 4, os
dois lados do spread mostravam a página 3 — a da esquerda pixelada (viva)
e a da direita borrada (achatada) — em vez de 3 e 4. No modo Ocidental
carregava certo.

Causa raiz: o `maybeSwap` do `spreadLayout()` trocava a ORDEM dos items
(primeira lida ia parar em `items[1]`, a parceira em `items[0]`), mas o
palco assumia `items[0]` = página ativa e `items[1]` = parceira. A origem
da ativa (`activePageOrigin`) desenhava as camadas vivas da ativa no
lugar da parceira (esquerda) e o `drawSpreadPartner` achatava a própria
ativa (`items[1]`) à direita — a ativa nos dois lados. O mesmo acontecia
no Ocidental quando a ativa era a segunda do par marcado.

Fix: `spreadLayout()` mantém os items na ordem de leitura e só troca o
`x` no mangá (primeira lida à direita); a origem da ativa, a parceira do
spread e o clique na parceira localizam a página pelo `index`, não pela
posição no array. A prévia e a brochura não foram tocadas (já estavam
certas: `previewSpreads` devolve esquerda/direita por nome, não por
posição no array).

Cobertura:
- Puro (node, `spreadLayout`): mangá com Páginas 3 e 4 mostra 3 e 4,
  sem replicar, com a primeira lida à direita; ocidental continua certo;
  dupla marcada com a ativa sendo a segunda do par, nos dois modos;
  última ímpar sozinha no mangá; alturas diferentes mantêm o próprio y.
- Estático: origem da ativa, parceira e clique localizam por `index`.
- Manual: seção 14 documenta o fix.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

from _env import ROOT  # noqa: F401


def _extract_fn(js, start_marker):
    start = js.index(start_marker)
    brace = js.index("{", start)
    depth = 0
    for i in range(brace, len(js)):
        if js[i] == "{":
            depth += 1
        elif js[i] == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(f"não consegui extrair função a partir de {start_marker!r}")


def _load_js():
    with open(os.path.join(ROOT, "ui", "pixel_editor.js"), encoding="utf-8") as f:
        return f.read()


def _load_manual():
    with open(os.path.join(ROOT, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"), encoding="utf-8") as f:
        return f.read()


class TestMangaSpreadFix(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test de fit/spread")
        js = _load_js()
        consts = []
        for name in ("SPREAD_GAP",):
            m = re.search(r"const\s+" + name + r"\s*=\s*[^;]+;", js)
            self.assertIsNotNone(m, f"constante {name} não encontrada em pixel_editor.js")
            consts.append(m.group(0))
        fns = "\n".join((
            _extract_fn(js, "function normalizeReadingDirection("),
            _extract_fn(js, "function spreadLayout("),
        ))
        harness = "%s\n%s\nconsole.log(JSON.stringify(%s));\n" % ("\n".join(consts), fns, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        return json.loads(res.stdout.strip())

    @staticmethod
    def _stage(lay, active):
        # Espelha os consumidores do palco depois do fix: a origem é o item
        # com index === ativa e a parceira é o outro item (por index, não
        # por posição no array).
        origin = next((i for i in lay["items"] if i["index"] == active), lay["items"][0] if lay["items"] else None)
        partner = next((i for i in lay["items"] if i["index"] != active), None)
        return origin, partner

    def test_manga_pages_3_and_4_show_3_and_4_not_3_and_3(self):
        # Caso do print do Fausto: 4 páginas, ativa é a 3ª (índice 2).
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        lay = self._run(f"spreadLayout({pages}, 2, true, null, 'manga')")
        # Items na ordem de leitura, sem duplicar nenhum índice.
        self.assertEqual([i["index"] for i in lay["items"]], [2, 3])
        # Primeira lida (2) à direita, segunda lida (3) à esquerda.
        by_idx = {i["index"]: i for i in lay["items"]}
        self.assertGreater(by_idx[2]["x"], by_idx[3]["x"])
        # O palco: origem = ativa (2), parceira = 3 — nunca 2 e 2.
        origin, partner = self._stage(lay, 2)
        self.assertEqual(origin["index"], 2)
        self.assertEqual(partner["index"], 3)

    def test_ocidental_pages_3_and_4_unchanged(self):
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        lay = self._run(f"spreadLayout({pages}, 2, true, null, 'ocidental')")
        self.assertEqual([i["index"] for i in lay["items"]], [2, 3])
        by_idx = {i["index"]: i for i in lay["items"]}
        self.assertLess(by_idx[2]["x"], by_idx[3]["x"])
        origin, partner = self._stage(lay, 2)
        self.assertEqual(origin["index"], 2)
        self.assertEqual(partner["index"], 3)

    def test_marked_pair_active_is_second_member_both_directions(self):
        # Dupla marcada (1,2), ativa é a segunda do par (índice 2): antes
        # o palco desenhava a ativa nos dois lados também no Ocidental.
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        for direction in ("ocidental", "manga"):
            lay = self._run(f"spreadLayout({pages}, 2, true, {{left:1,right:2}}, '{direction}')")
            self.assertEqual([i["index"] for i in lay["items"]], [1, 2])
            origin, partner = self._stage(lay, 2)
            self.assertEqual(origin["index"], 2)
            self.assertEqual(partner["index"], 1)
        # No mangá a primeira lida (1) fica à direita; no ocidental, à esquerda.
        lay_m = self._run(f"spreadLayout({pages}, 2, true, {{left:1,right:2}}, 'manga')")
        by_idx = {i["index"]: i for i in lay_m["items"]}
        self.assertGreater(by_idx[1]["x"], by_idx[2]["x"])
        lay_o = self._run(f"spreadLayout({pages}, 2, true, {{left:1,right:2}}, 'ocidental')")
        by_idx = {i["index"]: i for i in lay_o["items"]}
        self.assertLess(by_idx[1]["x"], by_idx[2]["x"])

    def test_marked_pair_active_is_first_member_manga(self):
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        lay = self._run(f"spreadLayout({pages}, 1, true, {{left:1,right:2}}, 'manga')")
        self.assertEqual([i["index"] for i in lay["items"]], [1, 2])
        origin, partner = self._stage(lay, 1)
        self.assertEqual(origin["index"], 1)
        self.assertEqual(partner["index"], 2)

    def test_manga_last_odd_page_alone(self):
        pages = "[{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754},{w:1240,h:1754}]"
        lay = self._run(f"spreadLayout({pages}, 3, true, null, 'manga')")
        self.assertEqual(len(lay["items"]), 1)
        self.assertEqual(lay["items"][0]["index"], 3)
        self.assertIsNone(lay["foldX"])
        origin, partner = self._stage(lay, 3)
        self.assertEqual(origin["index"], 3)
        self.assertIsNone(partner)

    def test_manga_swap_keeps_each_page_own_height_and_y(self):
        # Alturas diferentes: trocar só o x não pode trocar o y/h das páginas.
        pages = "[{w:1240,h:1754},{w:874,h:1240}]"
        lay = self._run(f"spreadLayout({pages}, 0, true, null, 'manga')")
        by_idx = {i["index"]: i for i in lay["items"]}
        self.assertEqual((by_idx[0]["h"], by_idx[0]["y"]), (1754, 0))
        self.assertEqual((by_idx[1]["h"], by_idx[1]["y"]), (1240, (1754 - 1240) // 2))
        self.assertGreater(by_idx[0]["x"], by_idx[1]["x"])


class TestMangaSpreadFixStatic(unittest.TestCase):
    def test_stage_consumers_locate_pages_by_index(self):
        js = _load_js()
        # Origem da página ativa: por index, não items[0].
        self.assertIn("lay.items.find(i => i.index === state.activePage)", js)
        # Parceira do spread: por index !== ativa, com activeIndex no drawSpreadPartner.
        self.assertIn("function drawSpreadPartner(ctx, layout, vpW, vpH, activeIndex)", js)
        self.assertIn("layout.items.find(i => i.index !== activeIndex)", js)
        self.assertIn("drawSpreadPartner(ctx, _layout, vpW, vpH, state.activePage)", js)
        # Clique na parceira: por index !== ativa, não items[1].
        self.assertIn("lay.items.find(i => i.index !== state.activePage)", js)
        # O spreadLayout não reordena mais os items no mangá: só o x troca.
        self.assertIn("{ index: i0.index, x: i1.x, y: i0.y, w: i0.w, h: i0.h }", js)
        self.assertNotIn("{ index: i1.index, x: i0.x, y: i0.y, w: i1.w, h: i1.h }", js)

    def test_manual_documents_manga_spread_fix(self):
        manual = _load_manual()
        self.assertIn("não replica", manual)
        self.assertIn("Páginas 3 e 4", manual)


if __name__ == "__main__":
    unittest.main()

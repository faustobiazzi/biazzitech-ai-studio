"""Testes da Fase 0 do plano do editor profissional (v1.13.3).

Ribbon só compacta: expandida e toggle de densidade removidos de todos
os editores, menus sanduíche intactos, descoberta compensada com
tooltip nome+atalho, rótulo no foco por teclado e busca de comandos
Ctrl+K sob demanda. Nenhum comando some (inventário de onclick).

Cobertura:
- Puro (node): ribShortcutFromTitle (só atalho declarado, nada
  inventado), ribCommandNormalize/ribCommandFilter (busca sem acento,
  todos os termos, vazia devolve tudo).
- Estático: sem expandida/toggle/preferência (bt_rib_density só na
  limpeza), sanduíches presentes (moldura/☰ Menu/overflow/contexto),
  foco :focus-visible com data-rib-label, Ctrl+K (setas/Enter/Esc,
  executa o clique existente, não rouba de input/modal), inventário de
  comandos da ribbon, versão 1.13.3 (VERSION/Datalog/CHANGELOG).
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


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
    raise AssertionError(f"não consegui extrair {start_marker!r}")


def _run_node(fns, expr):
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node não disponível")
    harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fns, expr)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js",
                                     delete=False) as tf:
        tf.write(harness)
        tmp = tf.name
    try:
        res = subprocess.run([node, tmp], capture_output=True, text=True,
                             encoding="utf-8", errors="replace", timeout=30)
    finally:
        os.unlink(tmp)
    assert res.returncode == 0, f"harness node falhou: {res.stderr}"
    return json.loads(res.stdout.strip())


class TestShortcutFromTitlePure(unittest.TestCase):
    def _run(self, title):
        js = _load("ui/studio.js")
        fn = _extract_fn(js, "function ribShortcutFromTitle(")
        return _run_node(fn, f"ribShortcutFromTitle({json.dumps(title)})")

    def test_sole_shortcut_parenthesis(self):
        self.assertEqual(self._run("Desfazer (Ctrl+Z)"), "Ctrl+Z")
        self.assertEqual(self._run("Refazer (Ctrl+Y / Ctrl+Shift+Z)"),
                         "Ctrl+Y / Ctrl+Shift+Z")
        self.assertEqual(self._run("Negrito (Ctrl+B)"), "Ctrl+B")

    def test_named_shortcut_with_alternative(self):
        self.assertEqual(
            self._run("Inserir travessão (—) no cursor "
                      "(atalho: Alt+- ou digite -- + espaço)"), "Alt+-")

    def test_descriptive_parenthesis_is_not_shortcut(self):
        # Ctrl+Z aqui é o desfazer genérico, não o atalho do comando.
        self.assertEqual(
            self._run("Converter texto em imagem (o texto deixa de ser "
                      "editável; Ctrl+Z desfaz)"), "")
        self.assertEqual(self._run("Salvar (.DOCX + .JSON)"), "")
        self.assertEqual(self._run("Grade"), "")
        self.assertEqual(self._run(""), "")
        self.assertEqual(self._run(None), "")


class TestCommandFilterPure(unittest.TestCase):
    def _run(self, expr):
        js = _load("ui/studio.js")
        fns = "\n".join([
            _extract_fn(js, "function ribCommandNormalize("),
            _extract_fn(js, "function ribCommandFilter("),
        ])
        return _run_node(fns, expr)

    CMDS = ("[{name:'Retícula',shortcut:''},{name:'Régua',shortcut:''},"
            "{name:'Desfazer',shortcut:'Ctrl+Z'},"
            "{name:'Salvar na Galeria',shortcut:''}]")

    def test_accent_and_case_insensitive(self):
        out = self._run(f"ribCommandFilter({self.CMDS}, 'reticula')"
                        ".map(c=>c.name)")
        self.assertEqual(out, ["Retícula"])
        out = self._run(f"ribCommandFilter({self.CMDS}, 'REGUA')"
                        ".map(c=>c.name)")
        self.assertEqual(out, ["Régua"])

    def test_all_terms_must_match(self):
        out = self._run(f"ribCommandFilter({self.CMDS}, 'salvar galeria')"
                        ".map(c=>c.name)")
        self.assertEqual(out, ["Salvar na Galeria"])
        out = self._run(f"ribCommandFilter({self.CMDS}, 'salvar regua')"
                        ".map(c=>c.name)")
        self.assertEqual(out, [])

    def test_shortcut_searchable_and_empty_returns_all(self):
        out = self._run(f"ribCommandFilter({self.CMDS}, 'ctrl+z')"
                        ".map(c=>c.name)")
        self.assertEqual(out, ["Desfazer"])
        out = self._run(f"ribCommandFilter({self.CMDS}, '').length")
        self.assertEqual(out, 4)


class TestFase0Static(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/studio.js")
        cls.css = _load("ui/studio.css")
        cls.html = _load("studio_ui.html")

    def test_no_expanded_no_toggle_no_density_pref(self):
        for token in ("btSetRibbonDensity", "btToggleRibbonDensity",
                      "ribDensityForRelease", "RIB_DENSITY_KEY",
                      "rib-density-btn", "RIB_GROUP_CAPS", "rib-cap",
                      "rib-always-compact", "data-rib-full"):
            self.assertNotIn(token, self.js, token)
            self.assertNotIn(token, self.css, token)
        self.assertNotIn("body:not(.rib-compact)", self.css)
        self.assertNotIn("data-rib-always-compact", self.html)
        # Migração: valor antigo ignorado/limpo, nunca lido de volta.
        self.assertIn("localStorage.removeItem('bt_rib_density')", self.js)
        self.assertNotIn("getItem('bt_rib_density')", self.js)

    def test_sandwiches_intact(self):
        # Moldura externa + ☰ Menu.
        self.assertIn('id="frame-compact-btn"', self.html)
        self.assertIn("btToggleFrameCompact()", self.html)
        self.assertIn("☰ Menu", self.html)
        self.assertIn("btToggleMobNav()", self.html)
        # ☰ de overflow da ribbon e recolher/auto-ocultar.
        for token in ("rib-overflow-btn", "rib-overflow-menu",
                      "ribInitOverflow", "ribApplyOverflowAll",
                      "rib-collapse-btn", "rib-autohide-check",
                      "btSetRibbonAutoHide"):
            self.assertIn(token, self.js, token)
        self.assertIn(".rib-overflow-menu", self.css)
        # Menus de contexto continuam (camadas/árvore/galeria).
        self.assertIn("contextmenu", self.js)

    def test_tooltip_focus_label_wiring(self):
        self.assertIn("function btApplyRibbonCompact(", self.js)
        self.assertIn("el.dataset.ribLabel = name", self.js)
        self.assertIn("el.dataset.ribShortcut = shortcut", self.js)
        self.assertIn("name + ' (' + shortcut + ')'", self.js)
        self.assertIn("content: attr(data-rib-label)", self.css)
        self.assertIn(":focus-visible::after", self.css)
        # Negrito/Itálico/Sublinhado: atalho que o handler já tinha.
        for title in ('title="Negrito (Ctrl+B)"', 'title="Itálico (Ctrl+I)"',
                      'title="Sublinhado (Ctrl+U)"'):
            self.assertIn(title, self.html)

    def test_ctrl_k_palette_wiring(self):
        for token in ("window.btOpenCommandPalette", "btCollectRibbonCommands",
                      "btCloseCommandPalette", "btRunCommandPaletteItem",
                      "ArrowDown", "ArrowUp", "'Enter'", "'Escape'",
                      "aria-activedescendant", "role', 'listbox'",
                      "el.click()"):
            self.assertIn(token, self.js, token)
        # Não rouba de campo de formulário nem abre sobre modal.
        self.assertIn("/^(INPUT|TEXTAREA|SELECT)$/", self.js)
        self.assertIn("btAnyModalOpen()) return", self.js)
        # Só ribbon visível (editor escondido/aba fechada fora).
        self.assertIn("rib.getClientRects().length", self.js)
        self.assertIn("pane.style.display === 'none'", self.js)
        self.assertIn(".bt-cmdk", self.css)
        # Sem barra permanente: painel é criado sob demanda.
        self.assertNotIn("bt-cmdk", self.html)

    def test_command_inventory_no_command_lost(self):
        onclicks = set(re.findall(r'onclick="([^"]+)"', self.html))
        # Inventário da 1.13.2: 555 onclick distintos; Fase 0 não remove
        # nenhum comando (conferido antes/depois na implementação).
        self.assertGreaterEqual(len(onclicks), 555)
        for cmd in ("edUndo()", "docUndo()", "vidUndo()", "docToggleFormat('bold')",
                    "edToggleOpt('grid')", "btToggleFrameCompact()"):
            self.assertTrue(any(cmd in o for o in onclicks), cmd)
        # As 23 abas da ribbon dos quatro editores continuam.
        panes = re.findall(r'class="toolbar[^"]*doc-ribbon-pane', self.html)
        self.assertEqual(len(panes), 23)

    def test_version_1_13_3(self):
        self.assertEqual(_load("VERSION").strip(), "1.13.14")
        self.assertIn("v1.13.14 (Atual)", self.html)
        self.assertIn("## v1.13.4", _load("CHANGELOG.md"))
        self.assertIn("Fase 0", _load("docs/PLANO_EDITOR_PROFISSIONAL.md"))


if __name__ == "__main__":
    unittest.main()

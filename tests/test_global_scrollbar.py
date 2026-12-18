"""Testes do patch v1.10.24: a mesma folha de estilo da scrollbar da
barra de ferramentas de desenho vale para TODAS as barras de rolagem
do Studio, para ficar coerente visualmente.

Pedido do Fausto:
- "Implementa a mesma folha de estilo da scrollbar a barra de
  ferramentas de desenho a todas as barras de rolagem do sistema pra
  ficar coerente visualmente".

Cobertura (estática, sem navegador):
- Regra global em ui/studio.css: `*` com scrollbar-width: thin +
  scrollbar-color nas variáveis --scroll-*; `*::-webkit-scrollbar`
  com 10 px de largura e de altura (vertical e horizontal), trilho,
  polegar arredondado com borda do trilho, hover no accent e canto
  com o trilho — o mesmo aspecto da barra lateral (.ed-tools).
- As variáveis --scroll-track / --scroll-thumb / --scroll-thumb-hover
  continuam definidas em :root (escuro) e sobrescritas em
  body.light-mode (valores diferentes), então a global vale nos dois
  temas sem duplicar valores; :root declara color-scheme: dark.
- A regra da barra lateral continua intacta (regressão do v1.10.22).
- As barras escondidas de propósito (.toolbar, #m3d-obj-bar,
  #ed-pages-strip-tools, .vid-kf-props) continuam escondidas:
  scrollbar-width: none + ::-webkit-scrollbar { display: none } —
  a regra com classe tem especificidade maior que o * e vem depois
  no arquivo, então a global não as revela.
- Nenhuma outra regra ::-webkit-scrollbar no arquivo redefine o
  aspecto para outro valor (só a global, a .ed-tools e os
  display: none das escondidas).
- Manual: seção 20 documenta a regra, print 39
  (57-scrollbars-globais.png), total 39 prints.
"""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _rule_block(css, selector, start=0):
    """Devolve o bloco { ... } da primeira ocorrência de `selector {`."""
    i = css.index(selector + " {", start)
    brace = css.index("{", i)
    depth = 0
    for j in range(brace, len(css)):
        if css[j] == "{":
            depth += 1
        elif css[j] == "}":
            depth -= 1
            if depth == 0:
                return css[brace + 1:j]
    raise AssertionError(f"regra {selector!r} sem fechar")


def _rule_block_containing(css, selector):
    """Bloco { ... } da regra cuja lista de seletores contém `selector`
    (vale para regras combinadas, ex.: `.a, .b { ... }`)."""
    i = css.index(selector)
    brace = css.index("{", i)
    depth = 0
    for j in range(brace, len(css)):
        if css[j] == "{":
            depth += 1
        elif css[j] == "}":
            depth -= 1
            if depth == 0:
                return css[brace + 1:j]
    raise AssertionError(f"regra com {selector!r} sem fechar")


def _all_rule_blocks(css, selector):
    blocks, start = [], 0
    while True:
        try:
            i = css.index(selector + " {", start)
        except ValueError:
            return blocks
        brace = css.index("{", i)
        depth = 0
        for j in range(brace, len(css)):
            if css[j] == "{":
                depth += 1
            elif css[j] == "}":
                depth -= 1
                if depth == 0:
                    blocks.append(css[brace + 1:j])
                    start = j + 1
                    break


class TestGlobalScrollbar(unittest.TestCase):
    def test_global_rule_uses_sidebar_sheet(self):
        css = _load("ui/studio.css")
        # Há duas regras `* {` no arquivo (a de box-sizing e a da
        # scrollbar): pega a que fala de scrollbar.
        blocks = [b for b in _all_rule_blocks(css, "*")
                  if "scrollbar-width" in b]
        self.assertEqual(len(blocks), 1,
                         "tem que haver exatamente uma regra global de scrollbar")
        block = blocks[0]
        self.assertIn("scrollbar-width: thin", block,
                      "a regra global tem que ser fina, como a da barra lateral")
        self.assertIn("scrollbar-color: var(--scroll-thumb) var(--scroll-track)",
                      block,
                      "a regra global tem que usar as mesmas variáveis da barra lateral")
        for selector, props in (
            ("*::-webkit-scrollbar", ["width: 10px", "height: 10px"]),
            ("*::-webkit-scrollbar-track",
             ["background: var(--scroll-track)"]),
            ("*::-webkit-scrollbar-thumb",
             ["background: var(--scroll-thumb)",
              "border: 2px solid var(--scroll-track)",
              "border-radius: 6px"]),
            ("*::-webkit-scrollbar-thumb:hover",
             ["background: var(--scroll-thumb-hover)"]),
            ("*::-webkit-scrollbar-corner",
             ["background: var(--scroll-track)"]),
        ):
            b = _rule_block(css, selector)
            for prop in props:
                self.assertIn(prop, b, f"{selector} tem que ter {prop}")

    def test_scroll_vars_still_themed_dark_and_light(self):
        css = _load("ui/studio.css")
        root = _rule_block(css, ":root")
        light = _rule_block(css, "body.light-mode")
        self.assertIn("color-scheme: dark", root,
                      ":root declara o tema escuro como padrão")
        self.assertIn("color-scheme: light", light)
        for name in ("--scroll-track", "--scroll-thumb",
                     "--scroll-thumb-hover"):
            m = re.search(re.escape(name) + r":\s*([^;]+);", root)
            self.assertIsNotNone(m, f"{name} não definido em :root")
            m2 = re.search(re.escape(name) + r":\s*([^;]+);", light)
            self.assertIsNotNone(m2, f"{name} não sobrescrito em body.light-mode")
            self.assertNotEqual(m.group(1).strip(), m2.group(1).strip(),
                                f"{name} tem que diferir entre escuro e claro")

    def test_sidebar_rule_unchanged(self):
        css = _load("ui/studio.css")
        base = _rule_block(css, ".ed-tools")
        self.assertIn("overflow-x: hidden", base)
        self.assertIn("overflow-y: auto", base)
        self.assertIn("scrollbar-width: thin", base)
        self.assertIn("scrollbar-color: var(--scroll-thumb) var(--scroll-track)",
                      base)
        self.assertIn("width: 10px",
                      _rule_block(css, ".ed-tools::-webkit-scrollbar"))
        self.assertIn("background: var(--scroll-thumb-hover)",
                      _rule_block(css, ".ed-tools::-webkit-scrollbar-thumb:hover"))

    def test_hidden_scrollbars_stay_hidden(self):
        css = _load("ui/studio.css")
        # A global vem antes destas no arquivo e a regra com classe tem
        # especificidade maior que o * — a global não pode revelá-las.
        global_pos = css.index("*::-webkit-scrollbar {")
        for selector in (".toolbar::-webkit-scrollbar",
                         "#m3d-obj-bar::-webkit-scrollbar",
                         "#ed-pages-strip-tools::-webkit-scrollbar"):
            block = _rule_block_containing(css, selector)
            self.assertIn("display: none", block,
                          f"{selector} continua escondida")
            self.assertGreater(css.index(selector), global_pos,
                               f"{selector} vem depois da global no arquivo")
        # .vid-kf-props divide a regra com .toolbar, na mesma linha.
        self.assertRegex(
            css,
            r"\.vid-kf-props::-webkit-scrollbar[^{]*\{\s*display: none",
            ".vid-kf-props continua com a scrollbar escondida")
        for selector in (".toolbar", "#m3d-obj-bar",
                         "#ed-pages-strip-tools"):
            blocks = _all_rule_blocks(css, selector)
            self.assertTrue(blocks, f"nenhuma regra {selector} encontrada")
            self.assertTrue(
                any("scrollbar-width: none" in b for b in blocks),
                f"{selector} continua sem scrollbar no Firefox")

    def test_no_other_scrollbar_look(self):
        css = _load("ui/studio.css")
        # Tira os comentários: o comentário da global cita
        # "scrollbar-width: none + ::-webkit-scrollbar" em prosa.
        css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
        # Só a global, a .ed-tools e os display: none das escondidas
        # podem falar de ::-webkit-scrollbar no arquivo.
        found = sorted(set(re.findall(
            r"([^\n{};]*::-webkit-scrollbar[^\n{]*) \{", css)))
        allowed = {
            ".ed-tools::-webkit-scrollbar",
            ".ed-tools::-webkit-scrollbar-track",
            ".ed-tools::-webkit-scrollbar-thumb",
            ".ed-tools::-webkit-scrollbar-thumb:hover",
            "*::-webkit-scrollbar",
            "*::-webkit-scrollbar-track",
            "*::-webkit-scrollbar-thumb",
            "*::-webkit-scrollbar-thumb:hover",
            "*::-webkit-scrollbar-corner",
            ".toolbar::-webkit-scrollbar",
            ".vid-kf-props::-webkit-scrollbar",
            "#m3d-obj-bar::-webkit-scrollbar",
            "#ed-pages-strip-tools::-webkit-scrollbar",
            # Abas do menu mobile rolam sem barra visível (v1.13.1),
            # como as toolbars horizontais acima.
            "body.mob-nav-open header .tabs::-webkit-scrollbar",
        }
        for group in found:
            for sel in group.split(","):
                self.assertIn(sel.strip(), allowed,
                              f"regra ::-webkit-scrollbar inesperada: {sel!r}")

    def test_scrollable_areas_exist(self):
        css = _load("ui/studio.css")
        # Áreas que rolam e passam a usar a folha global sem tocar no HTML/JS.
        for selector in (".ed-layers-list", ".doc-pages",
                         ".vid-timeline-wrap", ".doc-sidebar",
                         ".proj-exp-tree", ".vid-assets-list",
                         ".rib-overflow-menu", ".ss-list"):
            self.assertIn(selector + " {", css,
                          f"área rolável {selector} continua existindo")

    def test_manual_section_20_and_print_57(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("## 20. Scrollbar temática em todas as barras de rolagem",
                      manual)
        self.assertIn("57-scrollbars-globais.png", manual)
        self.assertIn("| 39 | Scrollbar temática em todas as barras", manual)


if __name__ == "__main__":
    unittest.main()

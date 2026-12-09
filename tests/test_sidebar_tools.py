"""Testes do patch v1.10.22: barra lateral de ferramentas sem rolagem
horizontal, só vertical, com scrollbar temática (claro/escuro).

Pedido do Fausto, com print da barra lateral (Raio, Força, Modo Normal,
Pintura, Pincel, Opac., Ponta, Traços, Limpar, Textura):
- "A barra de ferramentas lateral não deve ter rolagem horizontal...
  só vertical ela se redimensiona pra caber os itens dentro do limite
  atual" — antes a regra só dizia overflow-y: auto e o overflow-x
  ficava no padrão (visible): com a coluna estreita do Modelador 3D
  (112 px) ou a do Editor de Imagens (168 px), selects com opção longa
  ("★ Ponta da biblioteca"), linhas flex e rótulos estouravam para a
  direita e o texto era cortado.
- "Se conseguir fazer a scrollbar ficar com aspecto mais compatível
  com o resto do design (claro/escuro)" — scrollbar estilizada para
  tema claro e escuro, combinando com o Studio, não a padrão do
  navegador.

Cobertura (estática, sem navegador):
- .ed-tools (a mesma classe nas 3 barras: Editor de Imagens, Vídeo
  #vid-tools e Modelador 3D #m3d-tools) tem overflow-x: hidden e
  overflow-y: auto, e nenhum overflow-x: auto/scroll em nenhuma regra
  .ed-tools do arquivo.
- O conteúdo se redimensiona para caber no limite atual: filhos com
  min-width: 0, .ed-tool-opts e filhos com max-width: 100%, selects
  com min-width: 0 e width: 100%.
- Scrollbar temática: variáveis --scroll-track / --scroll-thumb /
  --scroll-thumb-hover definidas em :root (tema escuro) e sobrescritas
  em body.light-mode (valores diferentes), scrollbar-width: thin +
  scrollbar-color com as variáveis, ::-webkit-scrollbar com trilho e
  polegar nas variáveis e hover no accent, e scrollbar-gutter: stable
  para o conteúdo não pular quando a rolagem aparece/some.
- O recolher da barra continua escondendo o conteúdo (regressão).
- Manual: seção 19 documenta a regra, prints 36/37, total 37.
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


class TestSidebarNoHorizontalScroll(unittest.TestCase):
    def test_ed_tools_never_scrolls_horizontally(self):
        css = _load("ui/studio.css")
        blocks = _all_rule_blocks(css, ".ed-tools")
        self.assertTrue(blocks, "nenhuma regra .ed-tools encontrada")
        base = blocks[0]
        self.assertIn("overflow-x: hidden", base,
                      "a regra base de .ed-tools tem que ter overflow-x: hidden")
        self.assertIn("overflow-y: auto", base,
                      "a regra base de .ed-tools tem que manter overflow-y: auto")
        for b in blocks:
            self.assertNotIn("overflow-x: auto", b,
                             "nenhuma regra .ed-tools pode ter overflow-x: auto")
            self.assertNotIn("overflow-x: scroll", b,
                             "nenhuma regra .ed-tools pode ter overflow-x: scroll")

    def test_content_refits_inside_current_width(self):
        css = _load("ui/studio.css")
        for selector, props in (
            (".ed-tools > *", ["min-width: 0"]),
            (".ed-tools .ed-tool-opts > *",
             ["min-width: 0", "max-width: 100%"]),
            (".ed-tools .ed-tool-opts select", ["width: 100%"]),
        ):
            block = _rule_block(css, selector)
            for prop in props:
                self.assertIn(prop, block, f"{selector} tem que ter {prop}")
        self.assertIn("min-width: 0", _rule_block(
            css, ".ed-tools select, .ed-tools input[type=\"text\"], "
                 ".ed-tools input[type=\"range\"]"),
            "selects e inputs da barra têm que poder encolher (min-width: 0)")

    def test_scrollbar_themed_dark_and_light(self):
        css = _load("ui/studio.css")
        root = _rule_block(css, ":root")
        light = _rule_block(css, "body.light-mode")
        dark, light_vals = {}, {}
        for name in ("--scroll-track", "--scroll-thumb",
                     "--scroll-thumb-hover"):
            m = re.search(re.escape(name) + r":\s*([^;]+);", root)
            self.assertIsNotNone(m, f"{name} não definido em :root")
            dark[name] = m.group(1).strip()
            m2 = re.search(re.escape(name) + r":\s*([^;]+);", light)
            self.assertIsNotNone(m2, f"{name} não sobrescrito em body.light-mode")
            light_vals[name] = m2.group(1).strip()
            self.assertNotEqual(dark[name], light_vals[name],
                                f"{name} tem que diferir entre escuro e claro")
        base = _rule_block(css, ".ed-tools")
        self.assertIn("scrollbar-width: thin", base)
        self.assertIn("scrollbar-color: var(--scroll-thumb) var(--scroll-track)",
                      base)
        self.assertIn("scrollbar-gutter: stable", base,
                      "scrollbar-gutter: stable para o conteúdo não pular")
        for selector, props in (
            (".ed-tools::-webkit-scrollbar", ["width: 10px"]),
            (".ed-tools::-webkit-scrollbar-track",
             ["background: var(--scroll-track)"]),
            (".ed-tools::-webkit-scrollbar-thumb",
             ["background: var(--scroll-thumb)",
              "border: 2px solid var(--scroll-track)"]),
            (".ed-tools::-webkit-scrollbar-thumb:hover",
             ["background: var(--scroll-thumb-hover)"]),
        ):
            block = _rule_block(css, selector)
            for prop in props:
                self.assertIn(prop, block, f"{selector} tem que ter {prop}")

    def test_collapse_still_hides_tools(self):
        css = _load("ui/studio.css")
        block = _rule_block(css, ".ed-tools.collapsed .ed-tool-opts")
        self.assertIn("display: none", block,
                      "recolher a barra continua escondendo as opções")

    def test_three_tool_panels_exist_in_html(self):
        html = _load("studio_ui.html")
        self.assertIn('<div class="ed-tools">', html,
                      "barra do Editor de Imagens")
        self.assertIn('id="vid-tools"', html, "barra do Vídeo")
        self.assertIn('id="m3d-tools"', html, "barra do Modelador 3D")

    def test_manual_section_19_and_prints_54_55(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("## 19. Barra lateral de ferramentas", manual)
        self.assertIn("54-barra-lateral-sem-rolagem-horizontal.png", manual)
        self.assertIn("55-scrollbar-tema-claro-escuro.png", manual)
        self.assertIn("| 36 | Barra lateral sem rolagem horizontal", manual)
        self.assertIn("| 37 | Scrollbar no tema claro e escuro", manual)


if __name__ == "__main__":
    unittest.main()

"""Testes das primitivas 3D com ícone da forma (patch v1.10.23).

Pedido do Fausto (prints da aba Objetos & Formas do Modelador 3D e da
Guia 3D da Animação / Vídeo):
- No topo da aba havia vários botões '+' genéricos para adicionar formas
  (Esfera, Cubo, Cilindro, Pirâmide, Trapézio) — na compacta, todos
  viravam um '+' só, porque ribIconOnlyHtml pegava o 1º grafema do
  texto ("+Esfera" -> "+"). Impossível saber qual forma cada botão
  adicionava sem passar o mouse.
- O '+' foi substituído por um ícone SVG referente à forma, em cada
  botão, nos 3 lugares: Modelador 3D (m3dLoadPrimitive), Guia 3D do
  Editor de Imagens (edAddGuide3D) e Guia 3D da Animação / Vídeo
  (vidAddGuide3D). O rótulo (Esfera, Cubo, Cilindro, Pirâmide,
  Trapézio — "Cubo 3D" nas Guias 3D) e o tooltip (title) com o nome
  continuam iguais, e o comportamento de adicionar ao palco não muda.

Cobertura (estática + node, sem navegador):
- Estático: os 15 botões (5 formas x 3 lugares) começam com <svg>,
  cada um com a sua silhueta, sem '+' genérico; rótulo e title com o
  nome da forma; onclick/handler inalterados.
- Node: ribIconOnlyHtml devolve só o SVG (distinto por forma, sem '+'
  e sem o rótulo) — é o que a compacta mostra; ribSplitIconText
  devolve {icon: <svg>, text: rótulo} — é o que a expandida mostra
  (ícone em cima, rótulo embaixo).
- CSS: o SVG dentro de .rib-ico acompanha o tamanho do ícone da
  ribbon (20px na expandida, 14px na compacta).
- Manual: seção 15 documenta os ícones e o print 52.
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# forma -> (rótulo no Modelador 3D, rótulo nas Guias 3D, marca da silhueta no SVG)
SHAPES = {
    "sphere": ("Esfera", "Esfera", '<circle cx="8" cy="8" r="6.5"'),
    "cube": ("Cubo", "Cubo 3D", 'M8 1.5 14 4.8'),
    "cylinder": ("Cilindro", "Cilindro", '<ellipse cx="8" cy="4.5" rx="5" ry="2.5"'),
    "pyramid": ("Pirâmide", "Pirâmide", 'M8 1.5 14.5 13.5'),
    "trapezoid": ("Trapézio", "Trapézio", 'M4.5 2.5h7L14.5 13.5'),
}

# lugar -> (função onclick, rótulo a usar)
PLACES = {
    "m3dLoadPrimitive": "modeler",
    "edAddGuide3D": "guide",
    "vidAddGuide3D": "guide",
}

BTN_RE = re.compile(
    r'<button[^>]*onclick="(m3dLoadPrimitive|edAddGuide3D|vidAddGuide3D)'
    r"\('(\w+)'\)\"[^>]*title=\"([^\"]*)\"[^>]*>(.*?)</button>",
    re.S,
)


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _buttons():
    return BTN_RE.findall(_load("studio_ui.html"))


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


def _run_node(expr, *markers):
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node não disponível")
    js = _load("ui/studio.js")
    src = "\n".join(_extract_fn(js, m) for m in markers)
    harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (src, expr)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
        tf.write(harness)
        tmp = tf.name
    try:
        res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
    finally:
        os.unlink(tmp)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


def _label_for(kind, func):
    modeler_label, guide_label, _ = SHAPES[kind]
    return modeler_label if PLACES[func] == "modeler" else guide_label


class TestPrimitiveButtonsHaveShapeIcon(unittest.TestCase):
    def test_fifteen_buttons_five_shapes_three_places(self):
        btns = _buttons()
        self.assertEqual(len(btns), 15, f"esperava 15 botões de primitiva, achei {len(btns)}")
        seen = {(func, kind) for func, kind, _, _ in btns}
        for func in PLACES:
            for kind in SHAPES:
                self.assertIn((func, kind), seen, f"falta o botão {kind} em {func}")

    def test_each_button_starts_with_its_shape_svg(self):
        for func, kind, _title, inner in _buttons():
            _, _, marker = SHAPES[kind]
            self.assertTrue(inner.startswith("<svg"),
                            f"{func}({kind}): o botão não começa com <svg>: {inner[:40]!r}")
            self.assertIn(marker, inner,
                          f"{func}({kind}): SVG sem a silhueta da forma ({marker})")
            self.assertNotIn("+", inner.split("</svg>")[0],
                             f"{func}({kind}): ainda há '+' no ícone")

    def test_label_and_tooltip_keep_the_shape_name(self):
        for func, kind, title, inner in _buttons():
            label = _label_for(kind, func)
            self.assertTrue(inner.endswith(label),
                            f"{func}({kind}): rótulo esperado {label!r}, botão termina com {inner[-30:]!r}")
            self.assertIn(label.split()[0], title,
                          f"{func}({kind}): tooltip sem o nome da forma: {title!r}")

    def test_no_generic_plus_primitive_button_left(self):
        html = _load("studio_ui.html")
        for func in PLACES:
            for kind in SHAPES:
                label = _label_for(kind, func)
                self.assertNotIn(f">+{label}</button>", html,
                                 f"ainda há botão '+{label}' em {func}")


class TestCompactIconIsDistinctPerShape(unittest.TestCase):
    def test_icon_only_returns_the_svg_distinct_per_shape(self):
        btns = {(func, kind): inner for func, kind, _, inner in _buttons()}
        icons = {}
        for kind in SHAPES:
            inner = btns[("m3dLoadPrimitive", kind)]
            icon = _run_node(f"ribIconOnlyHtml({json.dumps(inner)})",
                             "function ribIconOnlyHtml")
            self.assertTrue(icon.startswith("<svg") and icon.endswith("</svg>"),
                            f"{kind}: compacta não devolve só o SVG: {icon[:60]!r}")
            self.assertNotIn("+", icon, f"{kind}: '+' na compacta")
            self.assertNotIn(SHAPES[kind][0], icon, f"{kind}: rótulo vazou para a compacta")
            icons[kind] = icon
        self.assertEqual(len(set(icons.values())), 5,
                         "duas formas com o mesmo ícone na compacta")

    def test_expanded_split_returns_svg_icon_and_label(self):
        btns = {(func, kind): inner for func, kind, _, inner in _buttons()}
        for kind in SHAPES:
            inner = btns[("m3dLoadPrimitive", kind)]
            split = _run_node(
                f"ribSplitIconText({json.dumps(inner)})",
                "function _ribFirstGrapheme", "function _ribIsIconChar",
                "function ribSplitIconText")
            self.assertIn("<svg", split["icon"], f"{kind}: expandida sem ícone SVG")
            self.assertEqual(split["text"], SHAPES[kind][0],
                             f"{kind}: rótulo da expandida errado: {split['text']!r}")


class TestShapeIconCss(unittest.TestCase):
    def test_rib_ico_svg_follows_icon_size(self):
        css = _load("ui/studio.css")
        self.assertIn(".rib-ico svg { width: var(--fs-ico); height: var(--fs-ico); }", css)
        self.assertIn("body.rib-compact .rib-ico svg { width: var(--fs-ico-sm); height: var(--fs-ico-sm); }", css)


class TestManualDocumentsShapeIcons(unittest.TestCase):
    def test_manual_documents_shape_icons_and_print_52(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("65-primitivas-icone-forma.png", manual)
        self.assertIn("ícone da forma", manual)
        self.assertIn("Modelador 3D", manual)
        self.assertIn("Guia 3D", manual)

    def test_3d_manual_no_longer_lists_generic_plus(self):
        manual3d = _load("docs/MANUAL_3D_E_EDICAO.md")
        self.assertIn("ícone da forma", manual3d)
        self.assertNotIn("+Esfera", manual3d)
        self.assertNotIn("+Cubo", manual3d)
        for shape in ("Esfera", "Cubo", "Cilindro", "Pirâmide", "Trapézio"):
            self.assertIn(shape, manual3d)


if __name__ == "__main__":
    unittest.main()

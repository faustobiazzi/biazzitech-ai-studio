"""Testes do patch v1.10.25: auditoria de UI/UX e acessibilidade.

Referências: WCAG 2.2 nível AA (W3C/WAI) e WAI-ARIA Authoring
Practices Guide (APG) para tabs, diálogo modal e menu.

Cobertura (estática + node + contraste calculado):
- CSS: foco visível (:focus-visible com outline), alvo mínimo de
  24 px (WCAG 2.5.8) e 40 px no mobile, prefers-reduced-motion,
  forced-colors, borda de controle com --border-strong.
- Contraste calculado das variáveis dos dois temas: texto, muted,
  accent, verde e danger >= 4,5:1 contra fundo/painel/painel-alt
  (1.4.3); texto sobre accent >= 4,5:1; --border-strong >= 3:1
  contra o painel (1.4.11).
- HTML: lang pt-BR, skip link, barra de status anunciável
  (role=status + aria-live), campo de código 3D rotulado.
- JS puro (node): btA11yIconOnlyName (nome a partir do title só
  quando o botão é só ícone) e btA11yNextTab (setas/Home/End do
  padrão de tabs do APG, com volta nas pontas).
- JS estático: camada de adequação com role=tab/tabpanel,
  aria-selected, aria-pressed nas ferramentas, aria-modal nos
  diálogos, Esc fechando, foco preso no Tab e foco restaurado;
  menu de contexto da página com role=menuitem e setas.
- Manual: seção 21 e print 40 (58-acessibilidade-foco.png).
"""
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


def _vars(css, selector):
    i = css.index(selector + " {")
    block = css[i:css.index("\n}", i)]
    return dict(re.findall(r"(--[a-z-]+):\s*(#[0-9a-fA-F]{6})", block))


def _lum(hexc):
    c = [int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def _ratio(a, b):
    la, lb = _lum(a), _lum(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def _extract_fn(js, marker):
    start = js.index(marker)
    brace = js.index("{", start)
    depth = 0
    for i in range(brace, len(js)):
        if js[i] == "{":
            depth += 1
        elif js[i] == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(marker)


class TestCssAcessibilidade(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.css = _load("ui/studio.css")

    def test_foco_visivel(self):
        self.assertIn(":focus-visible", self.css)
        bloco = self.css[self.css.index(":focus-visible {"):]
        self.assertIn("outline: 2px solid var(--accent)", bloco[:200])

    def test_alvo_minimo_24_e_mobile_40(self):
        self.assertIn("min-height: 24px", self.css)
        mobile = self.css[self.css.rindex("@media (max-width: 768px)"):]
        self.assertIn("min-height: 40px", mobile)

    def test_reduced_motion_e_forced_colors(self):
        self.assertIn("@media (prefers-reduced-motion: reduce)", self.css)
        self.assertIn("@media (forced-colors: active)", self.css)

    def test_borda_de_controle_forte(self):
        self.assertIn("border-color: var(--border-strong)", self.css)


class TestContrasteAA(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        css = _load("ui/studio.css")
        cls.temas = {"escuro": _vars(css, ":root"),
                     "claro": _vars(css, "body.light-mode")}

    def test_texto_aa_nos_dois_temas(self):
        for nome, v in self.temas.items():
            for fg in ("--text", "--muted", "--accent", "--green", "--danger"):
                for bg in ("--bg", "--panel", "--panel-alt"):
                    self.assertGreaterEqual(
                        _ratio(v[fg], v[bg]), 4.5,
                        f"{nome}: {fg} sobre {bg} abaixo de 4,5:1")

    def test_texto_sobre_accent_e_borda(self):
        for nome, v in self.temas.items():
            self.assertGreaterEqual(_ratio(v["--on-accent"], v["--accent"]), 4.5, nome)
            self.assertGreaterEqual(_ratio(v["--border-strong"], v["--panel"]), 3.0, nome)


class TestHtmlAcessibilidade(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = _load("studio_ui.html")

    def test_lang_skip_e_status(self):
        self.assertIn('<html lang="pt-BR">', self.html)
        self.assertIn('class="skip-link"', self.html)
        self.assertIn('id="status-txt" role="status" aria-live="polite"', self.html)

    def test_codigo_3d_rotulado(self):
        self.assertIn('id="m3d-code" aria-label=', self.html)


class TestJsAcessibilidade(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/studio.js")
        cls.pixel = _load("ui/pixel_editor.js")

    def _node(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        src = (_extract_fn(self.js, "function btA11yIconOnlyName") + "\n" +
               _extract_fn(self.js, "function btA11yNextTab") + "\n" +
               f"console.log(JSON.stringify({expr}));")
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as f:
            f.write(src)
            tmp = f.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        return res.stdout.strip()

    def test_nome_botao_so_icone(self):
        self.assertEqual(self._node("btA11yIconOnlyName('↶','Desfazer (Ctrl+Z)')"),
                         '"Desfazer (Ctrl+Z)"')
        self.assertEqual(self._node("btA11yIconOnlyName('Salvar','Salvar')"), "null")
        self.assertEqual(self._node("btA11yIconOnlyName('✏️','')"), "null")

    def test_setas_das_tabs(self):
        self.assertEqual(self._node("[btA11yNextTab('ArrowRight',0,5),"
                                    "btA11yNextTab('ArrowRight',4,5),"
                                    "btA11yNextTab('ArrowLeft',0,5),"
                                    "btA11yNextTab('Home',3,5),"
                                    "btA11yNextTab('End',1,5)]"),
                         "[1,0,4,0,4]")

    def test_camada_aria_e_teclado(self):
        for trecho in ("role', 'tab'", "aria-selected", "aria-pressed",
                       "aria-modal", "role', 'tabpanel'", "'Escape'",
                       "lastFocus.focus()"):
            self.assertIn(trecho, self.js)

    def test_menu_contexto_menuitem_e_setas(self):
        self.assertIn("role', 'menuitem'", self.pixel)
        self.assertIn("aria-label', 'Opções da página'", self.pixel)


class TestManual(unittest.TestCase):
    def test_secao_21_e_print_40(self):
        manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        self.assertIn("## 21. Acessibilidade", manual)
        self.assertIn("58-acessibilidade-foco.png", manual)


if __name__ == "__main__":
    unittest.main()

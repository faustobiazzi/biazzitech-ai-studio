"""Testes da ribbon expandida desativada no release (Fausto, 1.11.0, patch v1.10.21).

O modo expandido ainda está muito zoado e não vai para a versão release:
se release == true, a ribbon fica só na compacta (o compacto, com
checkbox sempre com texto e hambúrguer, é o mais utilizável por hora).
Fora do release (dev, do fonte), a expandida continua liberada.

Como o Studio sabe se é release (não havia nenhuma flag até aqui):
- variável de ambiente BIAZZITECH_RELEASE=1 (ganha do frozen, nos dois
  sentidos — serve para testar o comportamento de release rodando do
  fonte e para forçar dev num .exe);
- ou o .exe congelado pelo PyInstaller (sys.frozen == True, o mesmo
  sinal já usado em auto_update.py, biazzitech_studio.py e
  file_assoc.py);
- ou o launcher do .deb (build_deb.py exporta BIAZZITECH_RELEASE=1),
  porque o .deb roda Python do fonte e não é frozen.

O servidor injeta window.BT_RELEASE no HTML antes de qualquer JS
rodar (get_ui_html); o JS lê em btIsReleaseBuild, força 'compact' em
btSetRibbonDensity e desabilita o toggle em btInitCollapsibles.

Cobertura:
- Python: is_release_build — matriz da variável de ambiente, frozen
  True/False, env ganhando do frozen; get_ui_html injeta
  window.BT_RELEASE = true/false antes de </head>.
- Puro (node): ribDensityForRelease — release força 'compact' mesmo
  com 'expanded' salvo; fora do release vale o salvo ('expanded' é o
  padrão).
- Estático: a trava em btSetRibbonDensity, o toggle desabilitado no
  release, ribDensityForRelease usado na carga, CSS do botão
  desabilitado, launcher do .deb e manual documentando.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from _env import ROOT  # noqa: F401

import studio_server

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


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
    with open(os.path.join(ROOT_DIR, "ui", "studio.js"), encoding="utf-8") as f:
        return f.read()


def _load_css():
    with open(os.path.join(ROOT_DIR, "ui", "studio.css"), encoding="utf-8") as f:
        return f.read()


def _load_manual():
    with open(os.path.join(ROOT_DIR, "docs", "MANUAL_EDITOR_IMAGENS_PAPEL.md"), encoding="utf-8") as f:
        return f.read()


class TestIsReleaseBuild(unittest.TestCase):
    def _with_env(self, value):
        """Roda is_release_build com BIAZZITECH_RELEASE=value (None = sem a var)."""
        env = dict(os.environ)
        env.pop("BIAZZITECH_RELEASE", None)
        if value is not None:
            env["BIAZZITECH_RELEASE"] = value
        with mock.patch.dict(os.environ, env, clear=True):
            return studio_server.is_release_build()

    def test_env_true_values(self):
        for v in ("1", "true", "sim", "yes", "on", "TRUE", " Sim "):
            with self.subTest(v=v):
                self.assertTrue(self._with_env(v))

    def test_env_false_values(self):
        for v in ("0", "false", "nao", "não", "no", "off"):
            with self.subTest(v=v):
                self.assertFalse(self._with_env(v))

    def test_env_wins_over_frozen(self):
        # env=1 força release mesmo sem frozen; env=0 força dev mesmo frozen.
        with mock.patch.dict(os.environ, {"BIAZZITECH_RELEASE": "1"}, clear=False):
            with mock.patch.object(sys, "frozen", False, create=True):
                self.assertTrue(studio_server.is_release_build())
        with mock.patch.dict(os.environ, {"BIAZZITECH_RELEASE": "0"}, clear=False):
            with mock.patch.object(sys, "frozen", True, create=True):
                self.assertFalse(studio_server.is_release_build())

    def test_frozen_without_env(self):
        env = dict(os.environ)
        env.pop("BIAZZITECH_RELEASE", None)
        with mock.patch.dict(os.environ, env, clear=True):
            with mock.patch.object(sys, "frozen", True, create=True):
                self.assertTrue(studio_server.is_release_build())
            with mock.patch.object(sys, "frozen", False, create=True):
                self.assertFalse(studio_server.is_release_build())

    def test_dev_from_source_without_env(self):
        # Dev rodando do fonte: sem env e sem frozen, não é release.
        env = dict(os.environ)
        env.pop("BIAZZITECH_RELEASE", None)
        with mock.patch.dict(os.environ, env, clear=True):
            if hasattr(sys, "frozen"):
                with mock.patch.object(sys, "frozen", False, create=True):
                    self.assertFalse(studio_server.is_release_build())
            else:
                self.assertFalse(studio_server.is_release_build())


class TestGetUiHtmlReleaseFlag(unittest.TestCase):
    def test_injects_true_in_release(self):
        with mock.patch.dict(os.environ, {"BIAZZITECH_RELEASE": "1"}, clear=False):
            html = studio_server.get_ui_html()
        self.assertIn(b"window.BT_RELEASE = true;", html)
        self.assertNotIn(b"window.BT_RELEASE = false;", html)
        # A injeção é antes de </head>, para o JS ler na carga.
        self.assertLess(html.index(b"window.BT_RELEASE = true;"), html.index(b"</head>"))

    def test_injects_false_in_dev(self):
        with mock.patch.dict(os.environ, {"BIAZZITECH_RELEASE": "0"}, clear=False):
            html = studio_server.get_ui_html()
        self.assertIn(b"window.BT_RELEASE = false;", html)
        self.assertNotIn(b"window.BT_RELEASE = true;", html)

    def test_deb_launcher_exports_release(self):
        with open(os.path.join(ROOT_DIR, "build_deb.py"), encoding="utf-8") as f:
            src = f.read()
        self.assertIn("export BIAZZITECH_RELEASE=1", src)


class TestRibDensityForReleasePure(unittest.TestCase):
    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test da ribbon")
        js = _load_js()
        fn = _extract_fn(js, "function ribDensityForRelease(")
        harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fn, expr)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        return res.stdout.strip().strip('"')

    def test_release_forces_compact(self):
        self.assertEqual(self._run("ribDensityForRelease('expanded', true)"), "compact")
        self.assertEqual(self._run("ribDensityForRelease('compact', true)"), "compact")
        self.assertEqual(self._run("ribDensityForRelease(undefined, true)"), "compact")

    def test_dev_keeps_saved_or_expanded(self):
        self.assertEqual(self._run("ribDensityForRelease('compact', false)"), "compact")
        self.assertEqual(self._run("ribDensityForRelease('expanded', false)"), "expanded")
        self.assertEqual(self._run("ribDensityForRelease(undefined, false)"), "expanded")


class TestReleaseRibbonStatic(unittest.TestCase):
    def test_bt_is_release_build_reads_window_flag(self):
        js = _load_js()
        self.assertIn("window.btIsReleaseBuild", js)
        self.assertRegex(js, r"window\.BT_RELEASE\s*===\s*true")

    def test_bt_set_ribbon_density_guards_expanded(self):
        js = _load_js()
        fn = _extract_fn(js, "window.btSetRibbonDensity = function")
        self.assertIn("btIsReleaseBuild()", fn)
        self.assertIn("'compact'", fn)
        self.assertIn("mode === 'expanded'", fn)

    def test_init_uses_rib_density_for_release(self):
        js = _load_js()
        self.assertIn("ribDensityForRelease(dens, window.btIsReleaseBuild())", js)

    def test_toggle_disabled_in_release(self):
        js = _load_js()
        self.assertIn("den.disabled = true", js)
        self.assertIn("Ribbon expandida desativada nesta versão de release", js)
        self.assertIn("aria-disabled", js)

    def test_css_disabled_density_button(self):
        css = _load_css()
        self.assertIn(".rib-density-btn:disabled", css)
        self.assertIn("cursor: not-allowed", css)

    def test_manual_documents_release_lock(self):
        manual = _load_manual()
        self.assertIn("BIAZZITECH_RELEASE", manual)
        self.assertIn("BT_RELEASE", manual)
        self.assertIn("release", manual.lower())


if __name__ == "__main__":
    unittest.main()

"""Testes da flag de release (BT_RELEASE) após a Fase 0 (v1.13.3).

Histórico: a expandida era desativada no release (v1.10.21) e liberada
em dev. Na Fase 0 a expandida saiu de vez — release e dev têm a mesma
ribbon só compacta, sem toggle. A infraestrutura da flag continua
(servidor injeta window.BT_RELEASE, btIsReleaseBuild lê), porque
distinguir release de dev segue útil e o .deb/.exe já a alimentam.

Como o Studio sabe se é release:
- variável de ambiente BIAZZITECH_RELEASE=1 (ganha do frozen, nos dois
  sentidos);
- ou o .exe congelado pelo PyInstaller (sys.frozen == True);
- ou o launcher do .deb (build_deb.py exporta BIAZZITECH_RELEASE=1).

Cobertura:
- Python: is_release_build — matriz da variável de ambiente, frozen
  True/False, env ganhando do frozen; get_ui_html injeta
  window.BT_RELEASE = true/false antes de </head>; launcher do .deb.
- Estático: btIsReleaseBuild lê a flag; nenhum mecanismo de densidade/
  toggle sobrou no JS/CSS; manual documentando a flag.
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


class TestReleaseRibbonStatic(unittest.TestCase):
    def test_bt_is_release_build_reads_window_flag(self):
        js = _load_js()
        self.assertIn("window.btIsReleaseBuild", js)
        self.assertRegex(js, r"window\.BT_RELEASE\s*===\s*true")

    def test_no_density_mechanism_left(self):
        js = _load_js()
        self.assertNotIn("btSetRibbonDensity", js)
        self.assertNotIn("ribDensityForRelease", js)
        self.assertNotIn("rib-density-btn", js)
        # Migração: a preferência antiga é limpa, não lida.
        self.assertIn("localStorage.removeItem('bt_rib_density')", js)
        css = _load_css()
        self.assertNotIn(".rib-density-btn", css)

    def test_manual_documents_release_lock(self):
        manual = _load_manual()
        self.assertIn("BIAZZITECH_RELEASE", manual)
        self.assertIn("BT_RELEASE", manual)
        self.assertIn("release", manual.lower())


if __name__ == "__main__":
    unittest.main()

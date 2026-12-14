"""Smoke tests do manual do Editor de Imagens e do toggle da faixa de páginas.

O toggle (window.edTogglePagesStrip) é exercitado de verdade: o teste extrai
a função de ui/pixel_editor.js, roda no node com um DOM mínimo (stubs de
document.getElementById) e verifica que recolher/expandir alterna o estado.
Desde o v1.10.16 o toggle alterna a classe `collapsed` na faixa (que esconde
as ferramentas e as miniaturas, deixando só o botão ▾/▸), em vez de mexer no
`style.display` de um corpo — páginas e ferramentas são divs separadas.
Sem node, o smoke test é pulado (os testes estáticos de test_ui_integrity.py
continuam cobrindo a estrutura).
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _extract_fn(js, start_marker):
    """Extrai um `function ... { ... }` balanceando chaves a partir do marcador."""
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


class TestPagesStripToggleSmoke(unittest.TestCase):
    def test_toggle_collapses_and_expands(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível para o smoke test do toggle")
        with open(os.path.join(ROOT, "ui", "pixel_editor.js"), encoding="utf-8") as f:
            js = f.read()
        dollar = _extract_fn(js, "function $(id)")
        toggle = _extract_fn(js, "window.edTogglePagesStrip = function ()")
        harness = """
const window = {};
function makeClassList() {
  const s = new Set();
  return { toggle(c) { if (s.has(c)) { s.delete(c); return false; } s.add(c); return true; },
           contains(c) { return s.has(c); }, add(c) { s.add(c); }, remove(c) { s.delete(c); } };
}
const elements = {
  'ed-pages-strip': { classList: makeClassList() },
  'ed-pages-strip-toggle': { textContent: '\\u25be P\\u00e1ginas',
    setAttribute(k, v) { this[k] = v; } },
};
const document = { getElementById: (id) => elements[id] || null };
%s
%s
const out = [];
window.edTogglePagesStrip();
out.push([elements['ed-pages-strip'].classList.contains('collapsed'),
          elements['ed-pages-strip-toggle'].textContent,
          elements['ed-pages-strip-toggle']['aria-expanded']]);
window.edTogglePagesStrip();
out.push([elements['ed-pages-strip'].classList.contains('collapsed'),
          elements['ed-pages-strip-toggle'].textContent,
          elements['ed-pages-strip-toggle']['aria-expanded']]);
console.log(JSON.stringify(out));
""" % (dollar, toggle)
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, f"harness node falhou: {res.stderr}")
        states = json.loads(res.stdout.strip())
        # 1º clique: recolhe (classe collapsed, botão vira ▸, aria-expanded=false)
        self.assertEqual(states[0], [True, "▸ Páginas", "false"])
        # 2º clique: expande de volta
        self.assertEqual(states[1], [False, "▾ Páginas", "true"])


class TestPaperManualModal(unittest.TestCase):
    def _read(self, rel):
        with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
            return f.read()

    def test_modal_has_quick_reference_sections(self):
        html = self._read("studio_ui.html")
        start = html.index('id="ed-paper-manual-modal"')
        modal = html[start:start + 6000]
        for section in ("Papel &amp; DPI", "Sangria &amp; Marcações",
                        "Multipágina &amp; .btpic v2", "PDF com brochura"):
            self.assertIn(section, modal, f"modal sem a seção: {section}")
        self.assertIn("MANUAL_EDITOR_IMAGENS_PAPEL.md", modal)

    def test_manual_lists_all_pending_prints(self):
        manual = self._read("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")
        placeholders = re.findall(r"\[PRINT:[^\]]+\]", manual)
        self.assertGreaterEqual(len(placeholders), 7)
        # A tabela final lista onde recapturar cada um no Windows
        self.assertIn("Prints pendentes", manual)
        self.assertIn("recapturar", manual)


if __name__ == "__main__":
    unittest.main()

import os
import re
import shutil
import subprocess
import unittest

import _env  # noqa: F401 - garante sys.path / ambiente de testes
import studio_server


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestUiIntegrity(unittest.TestCase):
    def test_studio_ui_div_tags_balanced(self):
        html_path = os.path.join(ROOT, "studio_ui.html")
        with open(html_path, encoding="utf-8") as f:
            lines = f.read().splitlines()
        stack = []
        for idx, line in enumerate(lines, 1):
            for m in re.finditer(r"<(/?)div\b[^>]*>", line):
                if m.group(1):
                    self.assertTrue(stack, f"Fechamento </div> extra na linha {idx}")
                    stack.pop()
                else:
                    stack.append((idx, line.strip()[:60]))
        self.assertEqual(stack, [], f"Tags <div> abertas sem fechamento: {stack}")

    def test_scripts_registered_and_valid_js(self):
        html_path = os.path.join(ROOT, "studio_ui.html")
        with open(html_path, encoding="utf-8") as f:
            html = f.read()
        scripts = re.findall(r'<script\s+src="/ui/([^"]+)"', html)
        self.assertTrue(scripts, "Nenhum script /ui/*.js encontrado em studio_ui.html")
        for fn in scripts:
            self.assertIn(fn, studio_server.UI_FILES, f"{fn} falta em studio_server.UI_FILES")
            js_path = os.path.join(ROOT, "ui", fn)
            self.assertTrue(os.path.isfile(js_path), f"Arquivo JS ausente: {js_path}")

        node = shutil.which("node")
        if node:
            ui_dir = os.path.join(ROOT, "ui")
            for fn in sorted(os.listdir(ui_dir)):
                if fn.endswith(".js"):
                    res = subprocess.run([node, "--check", os.path.join(ui_dir, fn)], capture_output=True, text=True)
                    self.assertEqual(res.returncode, 0, f"Erro de sintaxe em ui/{fn}: {res.stderr}")


if __name__ == "__main__":
    unittest.main()

"""Testes do patch v1.10.33: adendo de participantes na aba Sobre.

Pedido do Fausto: incluir na seção Sobre / About, exatamente:

    Participam desse projeto
    Fausto
    Claudete
    Coiso
    Saga/kanon

    "Cthulhu é o senhor Godzilla é seu profeta!"

Cobertura (estática, sem navegador):
- O adendo fica dentro de #cfg-pane-about, com grafia, ordem e
  pontuação exatas, em cartão próprio antes do Datalog.
- CHANGELOG, release notes da 1.11.0 e Datalog registram o patch
  v1.10.33 e a faixa de patches consolidada passa a v1.10.33.
"""
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

NAMES = ["Fausto", "Claudete", "Coiso", "Saga/kanon"]
QUOTE = '"Cthulhu é o senhor Godzilla é seu profeta!"'


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


class AboutCreditsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = _load("studio_ui.html")
        start = cls.html.index('id="cfg-pane-about"')
        cls.about = cls.html[start:]

    def test_credits_inside_about_pane_exact_text_and_order(self):
        about = self.about
        self.assertIn("Participam desse projeto", about)
        positions = [about.index("Participam desse projeto")]
        for name in NAMES:
            self.assertIn(f">{name}</li>", about)
            positions.append(about.index(f">{name}</li>"))
        self.assertIn(QUOTE, about)
        positions.append(about.index(QUOTE))
        self.assertEqual(positions, sorted(positions))

    def test_credits_card_before_datalog(self):
        self.assertLess(
            self.about.index("Participam desse projeto"),
            self.about.index("Datalog de Alterações"),
        )

    def test_patch_recorded_in_changelog_and_release_notes(self):
        changelog = _load("CHANGELOG.md")
        notes = _load(os.path.join("docs", "release_notes", "v1.11.0.md"))
        self.assertIn("v1.10.33", changelog)
        self.assertIn("v1.10.1` a `v1.10.35`", changelog)
        self.assertIn("| v1.10.33 |", notes)
        self.assertIn("patches v1.10.1 a v1.10.35", notes)

    def test_datalog_records_patch_and_range(self):
        self.assertIn("v1.10.33 — Participantes do projeto na aba Sobre",
                      self.about)
        self.assertIn("Consolidação dos patches v1.10.1 a v1.10.35",
                      self.about)


if __name__ == "__main__":
    unittest.main()

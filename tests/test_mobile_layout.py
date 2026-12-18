"""Regressao v1.13.1: layout mobile/intermediario do Gerador e da moldura.

Prints do Fausto (2026-12-18): Android ~360 CSS px com topo sobreposto
pela barra de status, abas virando "...", Gerador/Modelo/Referencias
cortados, controles da Galeria empilhados em largura total e prompt
cortado pela navegacao; janela desktop estreita com os mesmos cortes
e sidebar de pastas espremendo a grade.
"""
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class MobileLayoutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = load("studio_ui.html")
        cls.css = load("ui/studio.css")
        # android/ fica só no privado (.publicignore): na cópia pública o
        # arquivo não existe e as asserções do app Android são puladas.
        kt_path = (ROOT / "android/app/src/main/java/br/com/biazzitech"
                   "/studio/MainActivity.kt")
        cls.kt = (kt_path.read_text(encoding="utf-8")
                  if kt_path.exists() else None)

    def test_safe_area_e_viewport_fit(self):
        self.assertIn("viewport-fit=cover", self.html)
        self.assertIn("env(safe-area-inset-top", self.css)
        self.assertIn("env(safe-area-inset-bottom", self.css)
        # App Android edge-to-edge (targetSdk 35): insets nativos na raiz.
        if self.kt is not None:
            self.assertIn("setOnApplyWindowInsetsListener", self.kt)
            self.assertIn("WindowInsetsCompat.Type.systemBars()", self.kt)

    def test_moldura_uma_linha_e_abas_rolaveis(self):
        self.assertIn(".brand { flex-wrap: nowrap; min-width: 0; }", self.css)
        self.assertIn("#frame-compact-btn, #mob-nav-btn", self.css)
        self.assertIn("body.mob-nav-open header .tabs", self.css)
        self.assertIn("overflow-x: auto; overflow-y: hidden;", self.css)
        self.assertIn("text-overflow: clip;", self.css)
        for label in ("Projetos", "Editores", "Galeria e geração de imagens",
                      "Auxiliar de Código e Lore", "Configurações"):
            self.assertIn(f'aria-label="{label}"', self.html)

    def test_gerador_quebra_sem_cortar(self):
        self.assertIn("@media (max-width: 1100px)", self.css)
        self.assertIn("#view-image > .toolbar {", self.css)
        self.assertIn("flex-wrap: wrap; overflow-x: visible;", self.css)
        self.assertIn("#view-image > .toolbar .inline-controls { display: contents; }",
                      self.css)
        self.assertIn("#view-image .ref-bar .ref-name { flex: 1 1 100%; order: 10; }",
                      self.css)

    def test_galeria_grade_e_sidebar(self):
        self.assertIn("grid-template-columns: repeat(3, minmax(0, 1fr));", self.css)
        self.assertIn("@media (max-width: 640px)", self.css)
        self.assertIn("grid-template-columns: repeat(2, minmax(0, 1fr));", self.css)
        self.assertIn(".gallery-controls #gallery-search { grid-column: 1 / -1; }",
                      self.css)
        self.assertIn(".gallery-project-sidebar { flex-basis: 240px; width: 240px; }",
                      self.css)
        self.assertIn("overflow-wrap: anywhere;", self.css)
        # Mobile: sidebar vira gaveta; recolhida, trilho de 40 px.
        self.assertIn("width: min(280px, 85vw);", self.css)
        self.assertIn(".gallery-project-sidebar.collapsed {", self.css)

    def test_composer_acima_da_navegacao(self):
        self.assertIn(".composer textarea { min-width: 0; min-height: 46px;",
                      self.css)
        self.assertIn("calc(8px + env(safe-area-inset-bottom, 0px))", self.css)


if __name__ == "__main__":
    unittest.main()

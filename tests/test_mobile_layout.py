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
        cls.updater = load("ui/updater.js")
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

    def test_configuracoes_sem_overflow_horizontal(self):
        # Prints 2026-12-19: select "Tela inicial" estourando a direita,
        # abas Sobre/Modo Claro e toolbar de Provedores cortadas pela
        # toolbar mobile nowrap com rolagem escondida.
        self.assertIn("#view-config > .cfg-tabs,", self.css)
        self.assertIn("#cfg-pane-providers > .toolbar {", self.css)
        self.assertIn("flex-wrap: wrap; overflow-x: visible; white-space: normal;",
                      self.css)
        self.assertIn("#cfg-start-bar > label { flex: 1 1 100%; flex-wrap: wrap; }",
                      self.css)
        self.assertIn("flex: 1 1 100%; width: 100%; max-width: 100%; min-width: 0;",
                      self.css)
        self.assertIn("#providers-list { grid-template-columns: minmax(0, 1fr);",
                      self.css)

    def test_sobre_e_botoes_atualizacao_quebram_sem_cortar(self):
        # Conteúdo do Sobre mais largo que o aparelho cortava o botão
        # "Repositório no GitHub"; a linha de botões usava .row sem
        # display:flex (flex-wrap inerte).
        self.assertIn("#cfg-pane-about > div { width: 100%; max-width: 100% !important;",
                      self.css)
        self.assertIn("#cfg-pane-about * { min-width: 0; overflow-wrap: anywhere; }",
                      self.css)
        self.assertIn(".bt-upd-actions { display: flex; flex-wrap: wrap;", self.css)
        self.assertIn("flex: 1 1 140px; min-height: 40px;", self.css)
        self.assertEqual(self.updater.count('class="row bt-upd-actions"'), 2)
        self.assertIn("Repositório no GitHub", self.updater)


    def test_mobile_compacto_1_13_5(self):
        # Prints 2026-12-19: video em 3 linhas, config empilhada,
        # titulo do Sobre quebrando "BiazziTec/h".
        self.assertIn("Mobile compacto (v1.13.5)", self.css)
        self.assertIn("#vid-play-bar > :nth-child(11) { order: 11; }", self.css)
        self.assertIn("#cfg-start-bar > label { flex: 1 1 100%; flex-wrap: nowrap;", self.css)
        self.assertIn("#cfg-pane-about h2, #cfg-pane-about h3 { overflow-wrap: normal;", self.css)
        self.assertIn("min-height: 38px", self.css)


if __name__ == "__main__":
    unittest.main()

class TestLayoutForcadoETelaCheia(unittest.TestCase):
    def test_controles_config(self):
        html=load("studio_ui.html"); js=load("ui/studio.js")
        for x in ('cfg-layout-mode','Forçar mobile','Forçar desktop','cfg-fullscreen-btn','bt-main-css'): self.assertIn(x,html)
        for x in ('btTransformLayoutCss','bt_layout_mode','requestFullscreen','fullscreenchange','btSyncFullscreenBtn'): self.assertIn(x,js)

    def test_layout_forcado_sem_blob_csp(self):
        # Regressao 2026-12-19: blob: em <link> bloqueado pela CSP
        # style-src 'self' -> Studio inteiro sem CSS.
        js=load("ui/studio.js")
        self.assertNotIn("createObjectURL", js.split("btApplyLayoutMode")[1].split("btSetLayoutMode")[0])
        self.assertIn("bt-layout-css", js)
        self.assertIn("link.disabled = true", js)

    def test_voltar_automatico_sem_reativar_link_e_com_rollback(self):
        # Regressao 2026-12-20: alternar entre os 3 modos e voltar ao
        # Automatico derrubava o CSS (link.disabled=false nao reaplica).
        # Folha unica inline + check pos-troca + rollback ao anterior.
        js=load("ui/studio.js")
        self.assertIn("btLayoutCssOk", js)
        self.assertIn("mode === 'auto' ? _btCssCache", js)
        self.assertIn("_btLayoutSeq", js)
        self.assertIn("voltou sozinho ao anterior", js)

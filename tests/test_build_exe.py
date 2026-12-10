"""Build do .exe: toolchain registrada e ferramentas verificadas.

Os scripts de build sao PowerShell (nao rodam nesta VM Linux), entao os
testes conferem o conteudo deles: a toolchain (Python, PyInstaller, UPX,
pypdf, tkinter) e registrada e gravada no relatorio de build, o pypdf e
o tkinter sao verificados com aviso do que o .exe perde sem eles, nada e
instalado sem confirmacao, e a lista de hidden-imports bate com os
arquivos .py da raiz (a mesma lista nos dois scripts).
"""
import os
import re
import unittest

from _env import ROOT  # noqa: F401  (poe o projeto no sys.path)


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def hidden_imports(text):
    m = re.search(r"\$hiddenImports(?:Exe)?\s*=\s*@\((.*?)\)", text, re.S)
    assert m, "lista de hidden-imports nao encontrada"
    return re.findall(r'"([A-Za-z0-9_]+)"', m.group(1))


PUBLISHER_AVAILABLE = os.path.isfile(os.path.join(ROOT, "publicar.ps1"))


class BuildExeTest(unittest.TestCase):
    def test_toolchain_registrada_e_relatorio_de_build(self):
        txt = read("build_exe.ps1")
        self.assertIn("param([switch]$NaoInterativo, [switch]$AmbasVariantes)", txt)
        for campo in ("python:", "pyinstaller:", "upx:", "pypdf:",
                      "tkinter:", "hidden-imports:", "tamanho_bytes:",
                      "sha256:"):
            self.assertIn(campo, txt, campo)
        self.assertIn("dist\\build-info.txt", txt)
        self.assertIn("Toolchain do build:", txt)
        # o relatorio registra a versao do .exe gerado
        self.assertIn("versao: $versao", txt)

    def test_pypdf_e_tkinter_com_aviso_do_que_se_perde(self):
        txt = read("build_exe.ps1")
        self.assertIn("PDF em modo basico", txt)
        self.assertIn("pip install --user pypdf", txt)
        self.assertIn("dialogos nativos", txt)
        # nada instalado sem pergunta no modo interativo; no modo
        # nao-interativo so avisa (Perguntar devolve $false)
        self.assertIn("function Perguntar", txt)
        self.assertIn("if ($NaoInterativo) { return $false }", txt)
        # UPX ausente e so aviso: nao bloqueia o build
        self.assertIn("ausente (o .exe fica maior", txt)

    def test_hidden_imports_batem_com_os_arquivos_da_raiz(self):
        txt = read("build_exe.ps1")
        mods = hidden_imports(txt)
        self.assertEqual(len(mods), len(set(mods)), "hidden-import repetido")
        for mod in mods:
            self.assertTrue(os.path.isfile(os.path.join(ROOT, mod + ".py")),
                            f"hidden-import {mod} sem arquivo {mod}.py na raiz")
        # pypdf continua no bundle quando instalado (nao foi removido)
        self.assertIn('"--collect-submodules", "pypdf"', txt)

    @unittest.skipUnless(
        PUBLISHER_AVAILABLE, "publicar.ps1 e privado e fica fora da copia publica"
    )
    def test_publicar_verifica_ferramentas_antes_do_build(self):
        txt = read("publicar.ps1")
        self.assertIn("function Verificar-FerramentasExe", txt)
        self.assertIn("Verificar-FerramentasExe $limpo", txt)
        self.assertIn("gh release upload", txt)
        self.assertIn('$editArgs = @("release", "edit", $tag, "--draft=false"', txt)
        self.assertIn("o rascunho $tag ja tem assets; nada foi sobrescrito.", txt)
        # o build dentro do publicar roda sem perguntar de novo
        self.assertIn('build_exe.ps1") -NaoInterativo', txt)
        for termo in ("pypdf", "tkinter", "UPX", "PyInstaller"):
            self.assertIn(termo, txt, termo)
        self.assertIn("PDF em modo basico", txt)
        self.assertIn("dialogos nativos de arquivo", txt)
        # relatorio do build aparece no log do publicar (um por variante)
        self.assertIn("Relatorio do build (", txt)
        self.assertIn("build-info.txt", txt)

    def test_mesma_lista_de_hidden_imports_nos_dois_scripts(self):
        exe = hidden_imports(read("build_exe.ps1"))
        if not PUBLISHER_AVAILABLE:
            self.skipTest("publicar.ps1 e privado e fica fora da copia publica")
        pub = hidden_imports(read("publicar.ps1"))
        self.assertEqual(exe, pub)

    def test_nenhuma_dependencia_nova_de_terceiros(self):
        for rel in ("build_exe.ps1", "publicar.ps1"):
            if not os.path.isfile(os.path.join(ROOT, rel)):
                continue
            txt = read(rel)
            installs = re.findall(r"pip install --user --upgrade (\S+)", txt)
            for pkg in installs:
                self.assertIn(pkg, ("pyinstaller", "pypdf"),
                              f"{rel} instala pacote novo: {pkg}")

    @unittest.skipUnless(
        PUBLISHER_AVAILABLE, "publicar.ps1 e privado e fica fora da copia publica"
    )
    def test_artefato_lite_marcado_com_sufixo(self):
        txt = read("build_exe.ps1")
        self.assertIn("AmbasVariantes", txt)
        self.assertIn("function Build-Exe", txt)
        self.assertIn("BiazziTech Studio lite", txt)
        self.assertIn("build-info-lite.txt", txt)
        self.assertIn("'lite (sem pypdf - PDF em modo basico)'", txt)
        pub = read("publicar.ps1")
        self.assertIn("BiazziTech.Studio.lite.exe", pub)
        self.assertIn("BiazziTech.Studio.exe", pub)
        self.assertIn("marcado como lite", pub)
        self.assertIn("-AmbasVariantes", pub)

    @unittest.skipUnless(
        PUBLISHER_AVAILABLE, "publicar.ps1 e privado e fica fora da copia publica"
    )
    def test_release_gera_as_duas_variantes(self):
        pub = read("publicar.ps1")
        self.assertIn("exesGerados", pub)
        self.assertIn("build-info-lite.txt", pub)
        self.assertIn('"BiazziTech Studio.exe"', pub)
        self.assertIn('"BiazziTech Studio lite.exe"', pub)
        # sem pypdf, so a lite existe — e isso e avisado, nao silencioso
        self.assertIn("só a variante lite", pub)
        exe = read("build_exe.ps1")
        self.assertIn('Build-Exe "BiazziTech Studio" $true "build-info.txt"', exe)
        self.assertIn('Build-Exe "BiazziTech Studio lite" $false "build-info-lite.txt"', exe)

    def test_changelog_documenta_a_toolchain(self):
        txt = read("CHANGELOG.md")
        if "changelog-publico-resumido" in txt:
            self.skipTest("CHANGELOG publico e resumido; o detalhado fica no privado")
        self.assertIn("Toolchain", txt)
        self.assertIn("build-info.txt", txt)
        self.assertIn("pypdf", txt)


if __name__ == "__main__":
    unittest.main()

"""Travas do APK no publicar.ps1 (correcao pos-release v1.11.0).

O PowerShell nao roda nesta VM: os testes sao estaticos sobre o script
e o build.gradle.kts, no mesmo padrao dos testes de build existentes.
"""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
_PUB_PATH = ROOT / "publicar.ps1"
_GRADLE_PATH = ROOT / "android/app/build.gradle.kts"
if not _PUB_PATH.is_file() or not _GRADLE_PATH.is_file():
    raise unittest.SkipTest("publicar.ps1 / android ausentes na copia publica (.publicignore)")
PUBLICAR = _PUB_PATH.read_bytes().decode("utf-8-sig")
GRADLE = _GRADLE_PATH.read_text(encoding="utf-8")
MODEL3D = (ROOT / "ui/model3d_studio.js").read_text(encoding="utf-8")


def apk_func():
    start = PUBLICAR.index("function Gerar-ApkRelease")
    end = PUBLICAR.index("# garante o lembrete pos-commit")
    return PUBLICAR[start:end]


class TestPublicarApkTravas(unittest.TestCase):
    def test_padrao_nao_publica_apk(self):
        self.assertIn("[switch]$IncluirApkNoRelease", PUBLICAR)
        self.assertIn("[switch]$NaoInterativo", PUBLICAR)
        func = apk_func()
        # Sem flag: nao interativo retorna antes de qualquer build;
        # interativo pergunta com padrao N.
        self.assertIn("modo nao interativo sem -IncluirApkNoRelease", func)
        self.assertIn("Incluir o APK Android assinado neste release PUBLICO? [s/N]", func)
        self.assertLess(func.index("Incluir o APK"), func.index("assembleRelease"))

    def test_keystore_nunca_apagada_nem_regenerada(self):
        func = apk_func()
        self.assertNotIn("Remove-Item $ks", func)
        self.assertNotIn("Remove-Item $passFile", func)
        # Estado incompleto (senha sem keystore) para sem apagar.
        self.assertIn("NADA foi apagado", func)
        # Primeira criacao so com confirmacao explicita ou flag.
        self.assertIn("[switch]$CriarKeystoreApk", PUBLICAR)
        self.assertIn("Criar NOVA keystore de release agora? [s/N]", func)
        self.assertIn("FACA BACKUP AGORA", func)

    def test_senha_fora_da_linha_de_comando_e_sem_texto_puro_novo(self):
        func = apk_func()
        self.assertNotIn('"pass:$pw"', func)
        self.assertNotRegex(func, r"-storepass\s+\$pw")
        self.assertNotRegex(func, r"-keypass\s+\$pw")
        self.assertNotIn("WriteAllText($passFile", func)
        # Senha via ambiente/prompt seguro, passada por env: aos comandos.
        self.assertIn("BIAZZITECH_KS_PASS", func)
        self.assertIn("-storepass:env BIAZZITECH_KS_PASS", func)
        self.assertIn("--ks-pass env:BIAZZITECH_KS_PASS", func)
        self.assertIn("Read-Host $prompt -AsSecureString", PUBLICAR)
        # Arquivo legado: usa com aviso, sem apagar/migrar sozinho.
        self.assertIn("arquivo legado", func)
        self.assertIn("nao apaga nem migra sozinho", func)

    def test_versionamento_sincronizado_com_release(self):
        func = apk_func()
        self.assertIn("$versionCodeApk = $vMaj * 1000000 + $vMin * 1000 + $vPat", func)
        self.assertIn('"-PbtStudioVersion=$versaoApk"', func)
        # versionName/versionCode derivam do VERSION no Gradle.
        self.assertIn("versionName = studioVersion", GRADLE)
        self.assertIn("versionCode = androidVersionCode.toInt()", GRADLE)
        self.assertIn("versionParts[0] * 1_000_000 + versionParts[1] * 1_000 + versionParts[2]", GRADLE)
        # Derivacao monotonica (mesma formula do script).
        def code(v):
            a, b, c = (int(x) for x in v.split("."))
            return a * 1000000 + b * 1000 + c
        self.assertLess(code("1.10.0"), code("1.11.0"))
        self.assertEqual(code("1.11.0"), 1011000)

    def test_build_do_commit_e_arvore_suja_recusa(self):
        func = apk_func()
        self.assertIn("git status --porcelain -- android", func)
        self.assertIn("alteracoes sem commit em arquivos que entram no APK", func)
        self.assertIn("git archive --format=zip -o $apkZip HEAD", func)
        self.assertIn('$androidDir = Join-Path $apkSrc "android"', func)
        self.assertNotIn('$androidDir = Join-Path $repo "android"', func)
        # Gradle fixado na versao do CI, com registro da toolchain.
        self.assertIn('$gradleVersaoEsperada = "9.2.0"', func)
        self.assertIn("apk-build-info.txt", func)

    def test_primitiva_3d_nao_volta_ao_eval(self):
        # Inserir primitiva (09c22b17) constrói direto, sem m3dRunCode.
        ini = MODEL3D.index("window.m3dLoadPrimitive = function")
        fim = MODEL3D.index("window.m3dMeshToCode", ini)
        trecho = MODEL3D[ini:fim]
        self.assertNotIn("m3dRunCode", trecho)
        self.assertNotIn("new Function", trecho)
        for fn in ("primSphere", "primCube", "primCylinder", "primPyramid", "primTrapezoid"):
            self.assertIn(fn, trecho)


if __name__ == "__main__":
    unittest.main()

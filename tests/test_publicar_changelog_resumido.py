"""Bloqueadores de publicação (correção fundida na v1.12.5, sem bump).

A suíte roda na cópia limpa pública: testes que leem arquivos só-do-privado
pulam lá (skipUnless) e o CHANGELOG público é a versão resumida gerada pelo
publicar.ps1 só na cópia limpa. Sem PowerShell na VM, a conferência do
publicar.ps1 aqui é estática.
"""
import os
import unittest

from _env import ROOT


def _load(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


PRIVADO = os.path.isfile(os.path.join(ROOT, "publicar.ps1"))


@unittest.skipUnless(PRIVADO, "publicar.ps1 é privado e fica fora da cópia pública")
class PublicarChangelogResumidoTests(unittest.TestCase):
    def test_publicignore_exclui_claude(self):
        linhas = [l.strip() for l in _load(".publicignore").splitlines()]
        self.assertIn(".claude/", linhas)

    def test_publicar_gera_changelog_resumido_na_copia_limpa(self):
        pub = _load("publicar.ps1")
        self.assertIn("function ConvertTo-ChangelogPublico", pub)
        self.assertIn("changelog-publico-resumido", pub)
        self.assertIn(
            "inclusoes de recursos e correcoes de usabilidade e desempenho", pub)
        # só na cópia limpa, via Edit-Text (que opera em $limpo)
        self.assertIn(
            'Edit-Text "CHANGELOG.md" { param($t) ConvertTo-ChangelogPublico $t }',
            pub)
        # itens de testes do registro detalhado ficam fora do resumo
        self.assertIn(r"^- \*\*Testes\*\*", pub)

    def test_changelog_privado_continua_detalhado(self):
        changelog = _load("CHANGELOG.md")
        self.assertNotIn("changelog-publico-resumido", changelog)
        self.assertIn("## v1.12.5", changelog)


if __name__ == "__main__":
    unittest.main()

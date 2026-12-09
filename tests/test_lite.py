"""Versao lite do .exe (sem pypdf): aviso e oferta da versao completa.

Sem o pypdf, o .exe le PDF so em modo basico. Instalar a lib em runtime
dentro do .exe nao e viavel (o usuario nao tem Python nem pip no PC):
o que o lite faz e avisar — na abertura, ao extrair texto de PDF e ao
tentar importar PDF no editor — e oferecer a versao completa pelo link
dos releases. Recusar nao quebra nada: o modo basico continua.
"""
import importlib.util
import sys
import types
import unittest

from _env import ROOT  # noqa: F401

import doc_extract
import doc_editor

TEM_PYPDF = importlib.util.find_spec("pypdf") is not None

# PDF minimo que o extrator basico consegue ler (texto em string literal).
PDF_BASICO = (
    b"%PDF-1.4\n"
    b"<< /Length 80 >> stream\n"
    b"BT (Hello world, this is a test of the lite PDF reader basic mode.) ET\n"
    b"endstream\n"
)


class LiteTest(unittest.TestCase):
    def test_lite_msg_aponta_para_a_versao_completa(self):
        self.assertIn("lite", doc_extract.LITE_MSG)
        self.assertIn("modo b", doc_extract.LITE_MSG)
        self.assertIn(doc_extract.RELEASES_URL, doc_extract.LITE_MSG)
        self.assertTrue(doc_extract.RELEASES_URL.startswith("https://github.com/"))

    def test_is_lite_detecta_a_presenca_do_pypdf(self):
        # sem pypdf (esta VM): lite. Com um modulo falso no sys.modules: completo.
        if TEM_PYPDF:
            self.assertFalse(doc_extract.is_lite())
            return
        self.assertTrue(doc_extract.is_lite())
        fake = types.ModuleType("pypdf")
        sys.modules["pypdf"] = fake
        try:
            self.assertFalse(doc_extract.is_lite())
        finally:
            del sys.modules["pypdf"]
        self.assertTrue(doc_extract.is_lite())

    @unittest.skipIf(TEM_PYPDF, "so vale sem pypdf instalado")
    def test_extract_de_pdf_basico_avisa_que_e_lite(self):
        text, warn = doc_extract.extract("teste.pdf", PDF_BASICO)
        self.assertIn("Hello world", text)
        self.assertIsNotNone(warn)
        self.assertIn("lite", warn)
        self.assertIn(doc_extract.RELEASES_URL, warn)

    @unittest.skipIf(TEM_PYPDF, "so vale sem pypdf instalado")
    def test_extract_de_txt_nao_avisa_lite(self):
        text, warn = doc_extract.extract("nota.txt", b"so um texto simples")
        self.assertIsNone(warn)

    @unittest.skipIf(TEM_PYPDF, "so vale sem pypdf instalado")
    def test_read_pdf_sem_pypdf_oferece_a_versao_completa(self):
        with self.assertRaises(RuntimeError) as ctx:
            doc_editor.read_pdf(PDF_BASICO)
        msg = str(ctx.exception)
        self.assertIn("lite", msg)
        self.assertIn(doc_extract.RELEASES_URL, msg)

    def test_pdf_support_continua_basico_ou_pypdf(self):
        self.assertIn(doc_extract.pdf_support(), ("pypdf", "basico"))


if __name__ == "__main__":
    unittest.main()

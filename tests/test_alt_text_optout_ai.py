"""Testes do patch v1.10.28: opt-out/alerta de descrição na exportação
e geração assistida de alt text por quadro ou página.

- Exportar/Salvar: opt-out não inclui alt no PNG (iTXt) e não apaga a
  descrição do documento (.btpic continua guardando); alerta discreto
  inline de páginas sem descrição, ignorável e com "não avisar de
  novo", sem bloquear.
- Diálogo de descrição: página inteira ou por quadro (quadros
  conhecidos do modelo/grade; sem grade, sem inventar quadros),
  composição em ordem de leitura Ocidental/Mangá, alt_panels opcional
  no .btpic v2 (arquivo antigo abre igual) e acompanhante .txt/.json
  com quadros sem quebrar o formato v1.
- IA: só motores já configurados, só visão, local/grátis primeiro,
  rascunho editável nunca salvo sem revisão, erro preserva o manual.
  IA desabilitada no Studio (bt_ai_disabled) desabilita o botão e
  nenhuma chamada acontece. Tudo com mocks — nenhuma chamada real.
"""
import json
import os
import shutil
import struct
import subprocess
import tempfile
import unittest
from unittest import mock

from _env import ROOT  # noqa: F401

import btpic
import prompt_assist
import provider_router as router


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _extract_fn(js, marker):
    start = js.index(marker)
    brace = js.index("{", start)
    depth = 0
    for i in range(brace, len(js)):
        if js[i] == "{":
            depth += 1
        elif js[i] == "}":
            depth -= 1
            if depth == 0:
                return js[start:i + 1]
    raise AssertionError(marker)


PNG_1PX = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000a49444154789c6360000000020001e221bc33000000"
    "0049454e44ae426082")


class TestAltOptoutAiPuro(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")

    def _run(self, expr):
        node = shutil.which("node")
        if not node:
            self.skipTest("node não disponível")
        fns = "\n".join(_extract_fn(self.js, m) for m in (
            "function normalizeReadingDirection(",
            "function pageDisplayName(", "function pageKind(",
            "function pageNumberLabel(", "function mioloIndices(",
            "function normalizeAltText(", "function pageAltText(",
            "function normalizeAltPanels(", "function pageAltPanels(",
            "function altPanelBounds(", "function altPanelsFromLayers(",
            "function altPanelReadingOrder(",
            "function composeAltTextFromPanels(",
            "function altPanelsReadingEntries(",
            "function altMissingSummary(", "function altOptOutApplies(",
            "function altExportWarningState(",
            "function altAiButtonState(",
            "function altTextReadingEntries(",
            "function altTextCompanionTxt(",
            "function altTextCompanionJson(",
            "function pngCrc32(", "function pngWithAltText(",
        ))
        harness = "%s\nconsole.log(JSON.stringify(%s));\n" % (fns, expr)
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False,
                                         encoding="utf-8") as tf:
            tf.write(harness)
            tmp = tf.name
        try:
            res = subprocess.run([node, tmp], capture_output=True,
                                 text=True, timeout=30)
        finally:
            os.unlink(tmp)
        self.assertEqual(res.returncode, 0, res.stderr)
        return json.loads(res.stdout.strip())

    # Grade 2x2: quadros físicos [sup-esq, sup-dir, inf-esq, inf-dir]
    PANELS = json.dumps([
        {"bounds": {"x": 0, "y": 0, "w": 100, "h": 100}},
        {"bounds": {"x": 110, "y": 0, "w": 100, "h": 100}},
        {"bounds": {"x": 0, "y": 110, "w": 100, "h": 100}},
        {"bounds": {"x": 110, "y": 110, "w": 100, "h": 100}},
    ])

    def test_ordem_leitura_quadros_ocidental_e_manga(self):
        self.assertEqual(
            self._run(f"altPanelReadingOrder({self.PANELS}, 'ocidental')"),
            [0, 1, 2, 3])
        self.assertEqual(
            self._run(f"altPanelReadingOrder({self.PANELS}, 'manga')"),
            [1, 0, 3, 2])

    def test_composicao_por_quadro_respeita_direcao(self):
        texts = json.dumps(["abre a porta", "vê a sombra", "", "grita"])
        oc = self._run(
            f"composeAltTextFromPanels({texts}, {self.PANELS}, 'ocidental')")
        self.assertEqual(
            oc, "Quadro 1: abre a porta\nQuadro 2: vê a sombra\nQuadro 4: grita")
        mg = self._run(
            f"composeAltTextFromPanels({texts}, {self.PANELS}, 'manga')")
        self.assertEqual(
            mg, "Quadro 1: vê a sombra\nQuadro 2: abre a porta\nQuadro 3: grita")

    def test_quadros_conhecidos_sem_inventar(self):
        layers = json.dumps([
            {"name": "Fundo Página"},
            {"name": "Quadrinho 1",
             "panelPoly": [[0, 0], [100, 0], [100, 100], [0, 100]]},
            {"name": "Cópia",
             "panelPoly": [[0, 0], [100, 0], [100, 100], [0, 100]]},
            {"name": "Quadrinho 2",
             "panelPoly": [[110, 0], [210, 0], [210, 100], [110, 100]]},
            {"name": "Quebrado", "panelPoly": [[0, 0], [1, 1]]},
        ])
        out = self._run(f"altPanelsFromLayers({layers})")
        self.assertEqual(len(out), 2)
        self.assertEqual(self._run("altPanelsFromLayers([{name:'Arte'}])"), [])

    def test_normaliza_alt_panels(self):
        out = self._run(
            "normalizeAltPanels([{text:' um ',poly:[[0,0],[1,0],[1,1]]},"
            "'dois','',null])")
        self.assertEqual(out[0]["text"], "um")
        self.assertEqual(out[1], {"text": "dois", "poly": None})
        self.assertEqual(len(out), 2)
        self.assertEqual(self._run("normalizeAltPanels('x')"), [])
        self.assertEqual(self._run("normalizeAltPanels(['',''])"), [])

    def test_optout_so_onde_descricao_iria(self):
        self.assertTrue(self._run("altOptOutApplies('png')"))
        # PDF marcado opcional (v1.10.29): opt-out também vale para o PDF.
        self.assertTrue(self._run("altOptOutApplies('pdf')"))
        for fmt in ("btpic", "alt-txt", "alt-json", "jpg", "psd", "svg"):
            self.assertFalse(self._run(f"altOptOutApplies('{fmt}')"), fmt)

    def test_alerta_discreto_aparece_e_some(self):
        metas = json.dumps([{"alt_text": "capa"}, {}, {}])
        warn = self._run(
            f"altExportWarningState({metas}, 'png', false, false)")
        self.assertTrue(warn["show"])
        self.assertIn("2 de 3", warn["message"])
        # Opt-out marcado, ignorado/não avisar, formato sem alt e tudo
        # descrito: sem alerta, sem bloquear nada.
        self.assertFalse(self._run(
            f"altExportWarningState({metas}, 'png', true, false)")["show"])
        self.assertFalse(self._run(
            f"altExportWarningState({metas}, 'png', false, true)")["show"])
        self.assertFalse(self._run(
            f"altExportWarningState({metas}, 'jpg', false, false)")["show"])
        ok = json.dumps([{"alt_text": "a"}, {"alt_text": "b"}])
        self.assertFalse(self._run(
            f"altExportWarningState({ok}, 'png', false, false)")["show"])

    def test_botao_ia_desabilitada(self):
        off = self._run("altAiButtonState(true, false)")
        self.assertTrue(off["disabled"])
        self.assertIn("IA desativados", off["reason"])
        on = self._run("altAiButtonState(false, false)")
        self.assertFalse(on["disabled"])
        self.assertTrue(self._run("altAiButtonState(false, true)")["disabled"])

    def test_png_optout_nao_inclui_alt(self):
        # pngWithAltText com alt vazio (opt-out) devolve os bytes como
        # vieram; com alt, embute o iTXt Description.
        expr = (
            "(() => { const bytes = new Uint8Array(%s);"
            " const sem = pngWithAltText(bytes, '');"
            " const com = pngWithAltText(bytes, 'Heroína na porta');"
            " return {semIgual: sem.length === bytes.length,"
            " comMaior: com.length > bytes.length,"
            " temDescricao: new TextDecoder().decode(com).includes('Description')}; })()"
            % json.dumps(list(PNG_1PX)))
        out = self._run(expr)
        self.assertTrue(out["semIgual"])
        self.assertTrue(out["comMaior"])
        self.assertTrue(out["temDescricao"])

    def test_acompanhante_com_quadros_sem_quebrar_v1(self):
        metas = json.dumps([
            {"is_cover_front": True, "alt_text": "Capa."},
            {"alt_text": "Quadro 1: direita.\nQuadro 2: esquerda.",
             "alt_panels": [
                 {"text": "esquerda.",
                  "poly": [[0, 0], [0.5, 0], [0.5, 1], [0, 1]]},
                 {"text": "direita.",
                  "poly": [[0.5, 0], [1, 0], [1, 1], [0.5, 1]]},
             ]},
        ], ensure_ascii=False)
        doc = json.loads(self._run(
            f"altTextCompanionJson({metas}, 'manga', 'HQ')"))
        self.assertEqual(doc["version"], 1)
        self.assertNotIn("alt_panels", doc["pages"][0])
        panels = doc["pages"][1]["alt_panels"]
        self.assertEqual([p["alt_text"] for p in panels],
                         ["direita.", "esquerda."])  # mangá: direita 1º
        txt = self._run(f"altTextCompanionTxt({metas}, 'manga', 'HQ')")
        self.assertIn("Quadro 1: direita.", txt)
        self.assertIn("Quadro 2: esquerda.", txt)


class TestAltPanelsBtpic(unittest.TestCase):
    def test_normaliza_e_valida(self):
        panels = btpic.normalize_alt_panels([
            {"text": " um ", "poly": [[0, 0], [1, 0], [1, 1]]}, "dois", ""])
        self.assertEqual(panels[0]["text"], "um")
        self.assertEqual(panels[1], {"text": "dois", "poly": None})
        self.assertEqual(btpic.normalize_alt_panels(None), [])
        doc = {"format": btpic.FORMAT_V2, "version": 2, "pages": [{
            "w": 100, "h": 100, "paper": "custom", "layers": [],
            "alt_text": "Quadro 1: um", "alt_panels": panels}]}
        self.assertEqual(btpic.validate_btpic(doc), (True, ""))
        # Arquivo antigo sem alt_panels continua válido.
        del doc["pages"][0]["alt_panels"]
        self.assertEqual(btpic.validate_btpic(doc), (True, ""))
        doc["pages"][0]["alt_panels"] = [{"text": "x", "poly": [[0, 0]]}]
        ok, err = btpic.validate_btpic(doc)
        self.assertFalse(ok)
        self.assertIn("alt_panels", err)
        doc["pages"][0]["alt_panels"] = "não é lista"
        self.assertFalse(btpic.validate_btpic(doc)[0])

    def test_wrap_v1_preserva_quadros(self):
        out = btpic.wrap_v1_to_v2({
            "format": btpic.FORMAT_V1, "w": 10, "h": 10, "layers": [],
            "alt_text": "página", "alt_panels": [{"text": "quadro"}]})
        self.assertEqual(out["pages"][0]["alt_panels"][0]["text"], "quadro")


def _chat_ok(payload_text):
    def fake(payload, only=None, timeout=90):
        fake.calls.append((payload, only))
        return ({"choices": [{"message": {"content": payload_text}}]},
                {"provider": only, "model": payload["model"]})
    fake.calls = []
    return fake


class TestAltTextAiMock(unittest.TestCase):
    IMG = "data:image/jpeg;base64,AAAA"

    def test_candidatos_local_gratis_primeiro_so_visao(self):
        def resolve(pid, requested):
            if pid == "ollama":
                return ["qwen2.5-coder:7b", "llava:13b"]
            if pid == "openrouter":
                return ["texto:free", "qwen2.5-vl-72b:free"]
            return []
        with mock.patch.object(prompt_assist, "_available",
                               return_value=True), \
                mock.patch.object(router, "load_env"), \
                mock.patch.object(router, "resolve_models", side_effect=resolve), \
                mock.patch.object(router, "custom_ids", return_value=[]):
            cands = prompt_assist._alt_candidates()
        self.assertEqual(cands[0], ("ollama/llava:13b", "ollama"))
        self.assertEqual(cands[1], ("gemini-flash-latest", "gemini"))
        self.assertEqual(cands[2][1], "openrouter")
        self.assertIn("vl", cands[2][0])
        providers = [p for _, p in cands]
        for sem_imagem in ("groq", "deepseek", "ollama_cloud", "pollinations"):
            self.assertNotIn(sem_imagem, providers)
        # Pagos por último.
        self.assertEqual(providers[-4:],
                         ["anthropic", "openai", "xai", "meta"])

    def test_ollama_sem_modelo_de_visao_fica_fora(self):
        with mock.patch.object(prompt_assist, "_available",
                               side_effect=lambda p: p == "ollama"), \
                mock.patch.object(router, "load_env"), \
                mock.patch.object(router, "resolve_models",
                                  return_value=["qwen2.5-coder:7b"]), \
                mock.patch.object(router, "custom_ids", return_value=[]):
            self.assertEqual(prompt_assist._alt_candidates(), [])
        self.assertTrue(router.accepts_images("ollama"))
        self.assertFalse(router.accepts_images("groq"))

    def test_rascunho_pagina_e_quadros(self):
        fake = _chat_ok(json.dumps(
            {"alt_text": "Heroína abre a porta.", "panels": []},
            ensure_ascii=False))
        with mock.patch.object(prompt_assist, "_alt_candidates",
                               return_value=[("gemini-flash-latest", "gemini")]), \
                mock.patch.object(router, "chat_completion", fake):
            out = prompt_assist.describe_alt_text([self.IMG], mode="page")
        self.assertEqual(out["alt_text"], "Heroína abre a porta.")
        payload, only = fake.calls[0]
        self.assertEqual(only, "gemini")
        content = payload["messages"][1]["content"]
        self.assertEqual(content[1]["type"], "image_url")

        fake2 = _chat_ok(json.dumps(
            {"alt_text": "", "panels": ["Quadro A.", "Quadro B."]}))
        with mock.patch.object(prompt_assist, "_alt_candidates",
                               return_value=[("ollama/llava:13b", "ollama")]), \
                mock.patch.object(router, "chat_completion", fake2):
            out2 = prompt_assist.describe_alt_text(
                [self.IMG, self.IMG], mode="panels",
                direction="manga", panel_count=2)
        self.assertEqual(out2["panels"], ["Quadro A.", "Quadro B."])
        self.assertIn("Mangá", fake2.calls[0][0]["messages"][1]["content"][0]["text"])

    def test_sem_visao_erro_claro_sem_chamada(self):
        fake = _chat_ok("{}")
        with mock.patch.object(prompt_assist, "_alt_candidates",
                               return_value=[]), \
                mock.patch.object(router, "chat_completion", fake):
            with self.assertRaises(prompt_assist.AssistError) as ctx:
                prompt_assist.describe_alt_text([self.IMG], mode="page")
        self.assertIn("enxerga imagens", str(ctx.exception))
        self.assertEqual(fake.calls, [])

    def test_erro_de_provedor_tenta_proximo_e_depois_falha_claro(self):
        calls = []

        def flaky(payload, only=None, timeout=90):
            calls.append(only)
            if only == "gemini":
                raise router.RouterError("sem cota")
            return ({"choices": [{"message": {"content": json.dumps(
                {"alt_text": "ok", "panels": []})}}]},
                {"provider": only, "model": "m"})
        with mock.patch.object(
                prompt_assist, "_alt_candidates",
                return_value=[("gemini-flash-latest", "gemini"),
                              ("claude/auto", "anthropic")]), \
                mock.patch.object(router, "chat_completion", flaky):
            out = prompt_assist.describe_alt_text([self.IMG], mode="page")
        self.assertEqual(out["alt_text"], "ok")
        self.assertEqual(calls, ["gemini", "anthropic"])


class TestAltOptoutAiEstatico(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = _load("ui/pixel_editor.js")
        cls.studio_js = _load("ui/studio.js")
        cls.html = _load("studio_ui.html")
        cls.server = _load("studio_server.py")
        cls.manual = _load("docs/MANUAL_EDITOR_IMAGENS_PAPEL.md")

    def test_modal_optout_e_alerta(self):
        self.assertIn('id="ed-exp-alt-optout"', self.html)
        self.assertIn("Não incluir descrições (texto alternativo) nesta exportação",
                      self.html)
        self.assertIn('id="ed-exp-alt-warning"', self.html)
        self.assertIn("Não avisar de novo", self.html)
        self.assertIn("bt_ed_alt_export_warn", self.js)
        self.assertIn("pngBlobWithAltText(blob, includeAlt)", self.js)
        self.assertIn("pngDataUrlWithAltText(out.toDataURL(mime, q), includeAlt)",
                      self.js)
        # Opt-out não apaga do documento: serialização continua com alt.
        self.assertIn("alt_panels: pageAltPanels(meta)", self.js)

    def test_dialogo_modos_e_ia(self):
        self.assertIn('id="ed-alt-mode-panels"', self.html)
        self.assertIn('id="ed-alt-ai-btn"', self.html)
        self.assertIn("Gerar rascunho com IA", self.html)
        self.assertIn("nenhum quadro é inventado", self.js)
        self.assertIn("composeAltTextFromPanels(texts, panels", self.js)
        # Rascunho preenche campos; salvar continua sendo o botão Salvar.
        self.assertIn("nada foi salvo ainda", self.js)
        self.assertIn("Seu texto manual continua como estava", self.js)

    def test_ia_desabilitada_desabilita_botao_sem_chamada(self):
        # Mesma condição existente do Studio, sem segunda fonte.
        self.assertIn("window.btAiDisabled", self.js)
        self.assertIn("bt_ai_disabled", self.studio_js)
        self.assertIn("edRefreshAltAiButton", self.studio_js)
        gen = self.js[self.js.index("window.edGenerateAltTextAi"):]
        guard = gen.index("window.btAiDisabled && window.btAiDisabled()")
        fetch = gen.index("fetch('/api/editor/alt-text-ai'")
        self.assertLess(guard, fetch)
        # Servidor também recusa antes de chamar o provedor.
        ep = self.server[self.server.index("/api/editor/alt-text-ai"):]
        self.assertLess(ep.index('req.get("ai_disabled")'),
                        ep.index("describe_alt_text"))

    def test_manual_print_43(self):
        self.assertIn("patch v1.10.28", self.manual)
        self.assertIn("[PRINT: 61-texto-alternativo-quadros-ia.png]",
                      self.manual)


if __name__ == "__main__":
    unittest.main()

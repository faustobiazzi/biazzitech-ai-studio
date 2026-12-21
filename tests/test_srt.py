import base64
import json
import pathlib
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest import mock
import shutil
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from _env import write_env, clear_data  # noqa: E402

import studio_server  # noqa: E402
import transcribe  # noqa: E402


def run_node(script):
    proc = subprocess.run(
        ["node", "-e", script], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        raise AssertionError(proc.stderr)
    return json.loads(proc.stdout)


@unittest.skipUnless(shutil.which("node"), "node não disponível")
class TestSrtToolsNode(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = run_node(r"""
const S = require('./ui/srt_tools.js');
const cues = [
  {start: 65.5, end: 67.25, text: 'segunda'},
  {start: 1, end: 2.5, text: 'primeira'},
];
const srt = S.buildSrt(cues);
const parsed = S.parseSrt(srt);
const bad = S.validateSrt('1\n00:00:02,000 --> 00:00:01,000\ninvertida\n');
const badTime = S.validateSrt('1\nxx --> yy\ntexto\n');
const offset = S.offsetCuesForClip(
  [{start: 0.5, end: 1.5, text: 'oi'}], {startFrame: 25, inSec: 3}, 12);
const textCues = S.cuesFromTextLayers([
  {textData: {text: 'legenda B'}, keyframes: {25: {}, 49: {}}},
  {textData: {text: 'legenda A'}, keyframes: {1: {}}},
  {keyframes: {1: {}}},
], 12, 60);
console.log(JSON.stringify({
  fmt: S.formatSrtTime(3661.007), srt, parsed,
  badOk: bad.ok, badMsg: bad.errors[0].message,
  badTimeOk: badTime.ok, offset, textCues,
  roundtrip: S.buildSrt(parsed.cues) === srt,
}));
""")

    def test_format_and_ordering(self):
        self.assertEqual(self.r["fmt"], "01:01:01,007")
        self.assertTrue(self.r["srt"].startswith(
            "1\n00:00:01,000 --> 00:00:02,500\nprimeira\n"))
        self.assertIn("2\n00:01:05,500 --> 00:01:07,250\nsegunda", self.r["srt"])

    def test_parse_roundtrip_preserves_numbering_timestamps(self):
        cues = self.r["parsed"]["cues"]
        self.assertEqual([c["index"] for c in cues], [1, 2])
        self.assertEqual(cues[0]["startRaw"], "00:00:01,000")
        self.assertEqual(self.r["parsed"]["errors"], [])
        self.assertTrue(self.r["roundtrip"])

    def test_validation_errors(self):
        self.assertFalse(self.r["badOk"])
        self.assertIn("depois do início", self.r["badMsg"])
        self.assertFalse(self.r["badTimeOk"])

    def test_offset_by_clip(self):
        # frame 25 a 12 fps = 2,0 s na timeline
        self.assertEqual(self.r["offset"],
                         [{"start": 2.5, "end": 3.5, "text": "oi"}])

    def test_text_layer_fallback(self):
        cues = self.r["textCues"]
        self.assertEqual([c["text"] for c in cues], ["legenda A", "legenda B"])
        self.assertEqual(cues[1]["start"], 2.0)


class TestTranscribeAdapter(unittest.TestCase):
    def test_ai_disabled_blocks(self):
        with self.assertRaises(transcribe.TranscribeError) as ctx:
            transcribe.transcribe_wav(b"RIFF", ai_disabled=True)
        self.assertIn("desativados", str(ctx.exception))

    def test_no_recognizer_clear_message(self):
        with self.assertRaises(transcribe.TranscribeError) as ctx:
            transcribe.transcribe_wav(
                b"RIFF", which=lambda name: None, key_of=lambda pid: "")
        self.assertIn("Nenhum reconhecedor", str(ctx.exception))
        self.assertIn("Whisper local", str(ctx.exception))

    def test_provider_segments_mocked(self):
        payload = {"segments": [
            {"start": 0.0, "end": 1.2, "text": " olá "},
            {"start": 1.2, "end": 2.0, "text": "mundo"}]}

        class Resp:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                return json.dumps(payload).encode()

        seen = {}

        def opener(req, timeout=None):
            seen["url"] = req.full_url
            seen["auth"] = req.headers.get("Authorization")
            return Resp()

        cues, rec = transcribe.transcribe_wav(
            b"RIFFfake", which=lambda name: None,
            key_of=lambda pid: "k" if pid == "groq" else "",
            opener=opener)
        self.assertEqual(rec, "groq")
        self.assertTrue(seen["url"].endswith("/audio/transcriptions"))
        self.assertEqual([c["text"] for c in cues], ["olá", "mundo"])


class TestSrtWiring(unittest.TestCase):
    def test_ui_and_docs(self):
        html = (ROOT / "studio_ui.html").read_text(encoding="utf-8")
        self.assertIn("📝 Gerar SRT", html)
        self.assertIn("vidGenerateSrt()", html)
        self.assertIn("📝 Salvar como SRT", html)
        self.assertIn("docSaveAsSrt()", html)
        self.assertIn("docImportSrt(this)", html)
        self.assertIn("v1.13.14 (Atual)", html)
        # Lazy load: srt_tools entra nos pacotes de texto/vídeo.
        lazy = (ROOT / "ui/lazy_editors.js").read_text(encoding="utf-8")
        self.assertIn("/ui/srt_tools.js", lazy)
        self.assertNotIn('<script src="/ui/srt_tools.js"></script>', html)
        video = (ROOT / "ui/video_studio.js").read_text(encoding="utf-8")
        self.assertIn("Gere o SRT só ao final do trabalho", video)
        self.assertIn("dessincroniza as legendas", video)
        self.assertIn("/api/video/transcribe", video)
        self.assertIn("docOpenSrtText", video)
        doc = (ROOT / "ui/doc_editor.js").read_text(encoding="utf-8")
        self.assertIn("window.docOpenSrtText", doc)
        self.assertIn("validateSrt", doc)
        self.assertIn("não foi tocado", doc)
        server = (ROOT / "studio_server.py").read_text(encoding="utf-8")
        self.assertIn("/api/video/transcribe", server)
        self.assertEqual((ROOT / "VERSION").read_text(encoding="utf-8").strip(), "1.13.14")


class TestTranscribeEndpoint(unittest.TestCase):
    """Ponta a ponta: POST /api/video/transcribe no servidor de verdade.

    Regressão: a rota tinha ido parar dentro do do_GET e o POST
    respondia 404 (Failed to fetch no Gerar SRT).
    """

    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), studio_server.StudioHandler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_port}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        clear_data()
        write_env()

    def post(self, body):
        req = urllib.request.Request(
            self.base + "/api/video/transcribe",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def wav64(self):
        return base64.b64encode(b"RIFFfake-wav").decode()

    def test_no_recognizer_clear_message_not_404(self):
        with mock.patch.object(
                studio_server.transcribe, "transcribe_wav",
                side_effect=transcribe.TranscribeError(transcribe.MISSING_MESSAGE)):
            status, data = self.post({"audio_wav_base64": self.wav64()})
        self.assertEqual(status, 502)
        self.assertFalse(data["ok"])
        self.assertIn("Nenhum reconhecedor", data["message"])

    def test_ai_disabled_blocks(self):
        status, data = self.post(
            {"audio_wav_base64": self.wav64(), "ai_disabled": True})
        self.assertEqual(status, 403)
        self.assertIn("desativados", data["message"])

    def test_provider_mocked_returns_segments(self):
        cues = [{"start": 0.0, "end": 1.2, "text": "olá"}]
        with mock.patch.object(
                studio_server.transcribe, "transcribe_wav",
                return_value=(cues, "groq")) as fake:
            status, data = self.post({"audio_wav_base64": self.wav64()})
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertEqual(data["cues"], cues)
        self.assertEqual(data["recognizer"], "groq")
        self.assertEqual(fake.call_args[0][0], b"RIFFfake-wav")


if __name__ == "__main__":
    unittest.main()

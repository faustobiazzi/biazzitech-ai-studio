import hashlib
import io
import json
import subprocess
import time
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import access_control as access  # noqa: E402
import local_gguf_runner as runner  # noqa: E402
import provider_router as router  # noqa: E402


class LocalGgufRunnerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_home = os.environ.get("HOME")
        self.old_userprofile = os.environ.get("USERPROFILE")
        self.old_mod = os.environ.get("BIAZZITECH_MODELOS")
        self.old_bin = os.environ.get("BIAZZITECH_LLAMA_BIN")
        os.environ["HOME"] = self.tmp.name
        os.environ["USERPROFILE"] = self.tmp.name
        os.environ["BIAZZITECH_MODELOS"] = os.path.join(self.tmp.name, "modelos")
        os.environ["BIAZZITECH_LLAMA_BIN"] = os.path.join(self.tmp.name, "bin")
        os.makedirs(os.environ["BIAZZITECH_MODELOS"], exist_ok=True)
        os.makedirs(os.environ["BIAZZITECH_LLAMA_BIN"], exist_ok=True)

    def tearDown(self):
        runner.stop()
        for k, v in (("HOME", self.old_home), ("USERPROFILE", self.old_userprofile),
                     ("BIAZZITECH_MODELOS", self.old_mod), ("BIAZZITECH_LLAMA_BIN", self.old_bin)):
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()

    def test_lists_and_switches_installed_gguf_models(self):
        m1 = pathlib.Path(os.environ["BIAZZITECH_MODELOS"]) / "Qwen3-1.7B-Q4_K_M.gguf"
        m2 = pathlib.Path(os.environ["BIAZZITECH_MODELOS"]) / "Qwen3-4B-Q4_K_M.gguf"
        m1.write_bytes(b"gguf1")
        m2.write_bytes(b"gguf2" * 100)
        (pathlib.Path(os.environ["BIAZZITECH_MODELOS"]) / "ignorar.txt").write_text("x")

        items = runner.installed_models()
        self.assertEqual([x["filename"] for x in items],
                         ["Qwen3-1.7B-Q4_K_M.gguf", "Qwen3-4B-Q4_K_M.gguf"])

        ok, _ = runner.select_model("Qwen3-4B-Q4_K_M.gguf")
        self.assertTrue(ok)
        self.assertEqual(runner.selected_model(), "Qwen3-4B-Q4_K_M.gguf")

        ok_bad, _ = runner.select_model("../evil.gguf")
        self.assertFalse(ok_bad)

    def test_status_lists_available_models_and_hallucination_note(self):
        st = runner.status()
        self.assertFalse(st["running"])
        self.assertTrue(any(m["filename"] == "Qwen3-1.7B-Q4_K_M.gguf" for m in st["available_models"]))
        q1 = next(m for m in st["available_models"] if m["filename"] == "Qwen3-1.7B-Q4_K_M.gguf")
        self.assertIn("alucinação", q1["note"].lower())
        self.assertTrue(q1["page_url"].startswith("https://huggingface.co/"))

    def test_router_key_tracks_running_state(self):
        self.assertEqual(router.native_provider("local_gguf/auto"), "local_gguf")
        self.assertEqual(router.strip_prefix("local_gguf", "local_gguf/auto"), "auto")
        self.assertEqual(router.provider_key("local_gguf"), "")
        raw_body = router._build_body("local_gguf", "m.gguf", {
            "messages": [
                {"role": "system", "content": "S" * 12000},
                {"role": "user", "content": [{"type": "text", "text": "oi"}, {"type": "image_url", "image_url": {"url": "x"}}]},
            ],
            "max_tokens": 4096,
        })
        parsed = json.loads(raw_body.decode("utf-8"))
        self.assertLessEqual(len(parsed["messages"][0]["content"]), 10000)
        self.assertEqual(parsed["messages"][-1]["content"], "oi")
        self.assertEqual(parsed["max_tokens"], 1024)
        with mock.patch.object(runner, "is_running", return_value=True), \
             mock.patch.object(runner, "base_url", return_value="http://127.0.0.1:45678/v1"), \
             mock.patch.object(runner, "selected_model", return_value="Qwen3-4B-Q4_K_M.gguf"):
            self.assertEqual(router.provider_key("local_gguf"), "local_gguf")
            self.assertEqual(router.PROVIDERS["local_gguf"]["base"], "http://127.0.0.1:45678/v1")
            self.assertEqual(router.PROVIDERS["local_gguf"]["default_model"], "Qwen3-4B-Q4_K_M.gguf")

    def test_ui_and_server_wiring(self):
        js = (ROOT / "ui" / "studio.js").read_text(encoding="utf-8")
        srv = (ROOT / "studio_server.py").read_text(encoding="utf-8")
        self.assertIn("renderLocalRunnerCard", js)
        self.assertIn("openLocalRunnerPropsModal", js)
        self.assertIn("Ressalva de alucinação", js)
        self.assertIn("/api/providers/local-runner", js)
        self.assertIn('"/api/providers/local-runner"', srv)
        self.assertIn("local_gguf_runner.stop()", srv)

    def test_presets_and_custom_params(self):
        self.assertTrue({"fraca", "equilibrada", "forte", "maluco"}.issubset(runner.RUNNER_PRESETS.keys()))
        ok, _ = runner.set_params({
            "preset": "maluco",
            "ctx_size": 32768,
            "threads": 16,
            "n_gpu_layers": 999,
            "max_tokens": 4096,
            "batch_size": 2048,
            "extra_args": "--flash-attn",
        })
        self.assertTrue(ok)
        p = runner.get_params()
        self.assertEqual(p["preset"], "maluco")
        self.assertEqual(p["ctx_size"], 32768)
        self.assertEqual(p["extra_args"], "--flash-attn")
        ok_bad, _ = runner.set_params({"extra_args": '--unclosed "quote'})
        self.assertFalse(ok_bad)

    def test_consolidate_local_gguf_answer_temp_file_cleanup(self):
        class _FakeResp:
            def __init__(self, body):
                self._body = body
            def read(self):
                return json.dumps(self._body).encode("utf-8")
            def close(self):
                pass
        first = {"model": "m.gguf", "choices": [{"message": {"role": "assistant", "content": "Parte 1 "}, "finish_reason": "length"}]}
        cont = {"choices": [{"message": {"role": "assistant", "content": "Parte 2 fim."}, "finish_reason": "stop"}]}
        info = {"provider": "local_gguf", "provider_label": "Runner Local", "model": "m.gguf"}
        with mock.patch.object(router, "open_chat", return_value=(_FakeResp(cont), info)):
            out = router._consolidate_local_gguf_answer({"messages": [{"role": "user", "content": "oi"}]}, first, info, 30, lambda e: None)
        self.assertEqual(out["choices"][0]["message"]["content"], "Parte 1 Parte 2 fim.")
        self.assertEqual(out["choices"][0]["finish_reason"], "stop")

    def test_android_disables_runner_and_downloads(self):
        with mock.patch.dict(os.environ, {"ANDROID_DATA": "/data"}):
            st = runner.status()
            self.assertFalse(st["supported"])
            self.assertTrue(st["unsupported_reason"])
            self.assertFalse(runner.install_engine_async()[0])
            self.assertFalse(runner.download_model_async("Qwen3-1.7B-Q4_K_M.gguf")[0])
            self.assertFalse(runner.start()[0])
            self.assertFalse(runner.select_model("Qwen3-1.7B-Q4_K_M.gguf")[0])

    def test_catalog_models_have_pinned_sha256(self):
        import deglutidor_local
        for m in runner.AVAILABLE_MODELS:
            self.assertRegex(m["sha256"], r"^[0-9a-f]{64}$", m["filename"])
        q17 = next(m for m in runner.AVAILABLE_MODELS if m["filename"] == deglutidor_local.MODELO)
        self.assertEqual(q17["sha256"], deglutidor_local.SHA256)

    def test_asset_digest_parsing_fail_closed(self):
        h = "a" * 64
        self.assertEqual(runner._asset_sha256({"digest": "sha256:" + h}), h)
        self.assertEqual(runner._asset_sha256({"digest": h.upper()}), h)
        self.assertEqual(runner._asset_sha256({}), "")
        self.assertEqual(runner._asset_sha256({"digest": "sha256:xyz"}), "")

    def _wait_state(self, getter, timeout=10):
        end = time.time() + timeout
        while time.time() < end:
            st = getter()
            if st["state"] not in ("downloading", "extracting", "verifying"):
                return st
            time.sleep(0.05)
        self.fail("download não terminou")

    def test_model_download_hash_mismatch_discards(self):
        payload = b"modelo-falso"
        class Resp(io.BytesIO):
            status = 200
            headers = {"Content-Length": str(len(payload))}
            def __enter__(self): return self
            def __exit__(self, *a): self.close()
        ok, _ = runner.download_model_async(
            "Qwen3-4B-Q4_K_M.gguf", opener=lambda req, timeout=60: Resp(payload))
        self.assertTrue(ok)
        st = self._wait_state(lambda: runner.status()["model_download"])
        self.assertEqual(st["state"], "error")
        self.assertIn("SHA-256", st["error"])
        dest = pathlib.Path(os.environ["BIAZZITECH_MODELOS"]) / "Qwen3-4B-Q4_K_M.gguf"
        self.assertFalse(dest.exists())
        self.assertFalse(pathlib.Path(str(dest) + ".part").exists())

    def test_engine_download_without_digest_refused(self):
        import platform as _pf
        pat = {"Windows": "llama-b1-bin-win-cpu-x64.zip",
               "Linux": "llama-b1-bin-ubuntu-x64.tar.gz"}.get(_pf.system(), "llama-b1-bin-macos-arm64.tar.gz")
        rel = [{"assets": [{"name": pat, "size": 3,
                            "browser_download_url": "https://example.invalid/x"}]}]
        class Resp(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): self.close()
        ok, _ = runner.install_engine_async(
            opener=lambda req, timeout=30: Resp(json.dumps(rel).encode()))
        self.assertTrue(ok)
        st = self._wait_state(lambda: runner.status()["engine_install"])
        self.assertEqual(st["state"], "error")
        self.assertIn("SHA-256", st["error"])

    def test_watcher_kills_child_when_parent_gone(self):
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        dead_parent = subprocess.Popen([sys.executable, "-c", "pass"])
        dead_parent.wait()
        try:
            subprocess.run([sys.executable, "-c", runner._WATCHER_CODE,
                            str(dead_parent.pid), str(child.pid)], timeout=20)
            self.assertIsNotNone(child.poll())
        finally:
            if child.poll() is None:
                child.kill()

    def test_stop_terminates_and_server_wiring(self):
        proc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        runner._proc = proc
        runner._port = 12345
        runner._active_model = "x.gguf"
        ok, _ = runner.stop()
        self.assertTrue(ok)
        self.assertIsNotNone(proc.poll())
        srv = (ROOT / "studio_server.py").read_text(encoding="utf-8")
        self.assertGreaterEqual(srv.count("local_gguf_runner.stop()"), 3)
        for name in ("build_exe.ps1", "publicar.ps1"):
            path = ROOT / name
            if not path.is_file():
                continue  # publicar.ps1 é privado e fica fora da cópia pública
            self.assertIn('"local_gguf_runner"', path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()

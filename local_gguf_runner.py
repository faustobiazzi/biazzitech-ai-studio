#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Runner local integrado opcional (llama-server / GGUF).

Permite rodar modelos .gguf localmente 100% offline sem depender de Ollama
ou ferramentas externas:
- O binário llama-server (ggml-org/llama.cpp) e os modelos .gguf ficam fora
  do git e fora do .exe, sob ~/.biazzitech/bin/llama e ~/.biazzitech/modelos.
- Lista modelos .gguf instalados, permite trocar o modelo ativo e baixar
  modelos recomendados pela interface (ou abrir o link no Hugging Face).
"""

import atexit
import hashlib
import json
import os
import platform
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tarfile
import threading
import urllib.request
import zipfile

import deglutidor_local

GITHUB_RELEASES_API = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8"

AVAILABLE_MODELS = [
    {
        "filename": "Qwen3-1.7B-Q4_K_M.gguf",
        "label": "Qwen3 1.7B (Q4_K_M)",
        "size_label": "~1,1 GB",
        "ram_label": "~2 GB RAM",
        "note": "Muito leve (hardware modesto). Bom para resumos e trechos diretos; maior chance de alucinação em raciocínios longos.",
        "url": "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf",
        "sha256": "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897",
        "page_url": "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF",
    },
    {
        "filename": "Qwen3-4B-Q4_K_M.gguf",
        "label": "Qwen3 4B (Q4_K_M)",
        "size_label": "~2,5 GB",
        "ram_label": "~4 GB RAM",
        "note": "Equilibrado: reduz alucinações em relação ao 1.7B e ainda roda bem em PCs de 8 GB+.",
        "url": "https://huggingface.co/unsloth/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf",
        "sha256": "f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a",
        "page_url": "https://huggingface.co/unsloth/Qwen3-4B-GGUF",
    },
    {
        "filename": "Qwen3-8B-Q4_K_M.gguf",
        "label": "Qwen3 8B (Q4_K_M)",
        "size_label": "~5,0 GB",
        "ram_label": "~7 GB RAM",
        "note": "Mais preciso e com menos alucinações; recomendado para 12–16 GB de RAM ou GPU.",
        "url": "https://huggingface.co/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf",
        "sha256": "120307ba529eb2439d6c430d94104dabd578497bc7bfe7e322b5d9933b449bd4",
        "page_url": "https://huggingface.co/unsloth/Qwen3-8B-GGUF",
    },
    {
        "filename": "Llama-3.2-3B-Instruct-Q4_K_M.gguf",
        "label": "Llama 3.2 3B Instruct (Q4_K_M)",
        "size_label": "~2,0 GB",
        "ram_label": "~3,5 GB RAM",
        "note": "Alternativa leve em inglês/português; ainda sujeito a alucinações em tarefas complexas.",
        "url": "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf",
        "sha256": "6c1a2b41161032677be168d354123594c0e6e67d2b9227c84f296ad037c728ff",
        "page_url": "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF",
    },
    {
        "filename": "gemma-3-4b-it-Q4_K_M.gguf",
        "label": "Gemma 3 4B IT (Q4_K_M)",
        "size_label": "~2,5 GB",
        "ram_label": "~4 GB RAM",
        "note": "Boa coerência em português e resumos; moderado em hardware de 8 GB+.",
        "url": "https://huggingface.co/bartowski/google_gemma-3-4b-it-GGUF/resolve/main/google_gemma-3-4b-it-Q4_K_M.gguf",
        "sha256": "4996030242583a40aa151ff93f49ed787ac8c25e4120c3ae4588b2e2a7d1ae94",
        "page_url": "https://huggingface.co/bartowski/google_gemma-3-4b-it-GGUF",
    },
]

RUNNER_PRESETS = {
    "fraca": {
        "label": "Máquina fraca /(ex: 8 GB RAM, só CPU)",
        "ctx_size": 4096,
        "threads": 2,
        "n_gpu_layers": 0,
        "max_tokens": 768,
        "batch_size": 256,
        "extra_args": "",
    },
    "equilibrada": {
        "label": "Equilibrado (16 GB RAM, CPU)",
        "ctx_size": 6144,
        "threads": 4,
        "n_gpu_layers": 0,
        "max_tokens": 1024,
        "batch_size": 512,
        "extra_args": "",
    },
    "forte": {
        "label": "PC Forte (32 GB+ RAM / GPU dedicada)",
        "ctx_size": 16384,
        "threads": 8,
        "n_gpu_layers": 99,
        "max_tokens": 2048,
        "batch_size": 1024,
        "extra_args": "",
    },
    "maluco": {
        "label": "Subestação Nuclear (2x CPUs + várias GPUs)",
        "ctx_size": 32768,
        "threads": 16,
        "n_gpu_layers": 999,
        "max_tokens": 4096,
        "batch_size": 2048,
        "extra_args": "",
    },
}

RUNNER_PRESETS = {
    "fraca": {
        "label": "Máquina fraca / Yoga (8 GB RAM, só CPU)",
        "ctx_size": 4096,
        "threads": 2,
        "n_gpu_layers": 0,
        "max_tokens": 768,
        "batch_size": 256,
        "extra_args": "",
    },
    "equilibrada": {
        "label": "Equilibrado (16 GB RAM, CPU)",
        "ctx_size": 6144,
        "threads": 4,
        "n_gpu_layers": 0,
        "max_tokens": 1024,
        "batch_size": 512,
        "extra_args": "",
    },
    "forte": {
        "label": "PC Forte (32 GB+ RAM / GPU dedicada)",
        "ctx_size": 16384,
        "threads": 8,
        "n_gpu_layers": 99,
        "max_tokens": 2048,
        "batch_size": 1024,
        "extra_args": "",
    },
    "maluco": {
        "label": "Subestação Nuclear (3x CPUs + várias GPUs)",
        "ctx_size": 32768,
        "threads": 16,
        "n_gpu_layers": 999,
        "max_tokens": 4096,
        "batch_size": 2048,
        "extra_args": "",
    },
}

_lock = threading.Lock()
_proc = None
_port = 0
_active_model = ""
_engine_dl = {"state": "idle", "downloaded": 0, "total": 0, "error": ""}
_model_dl = {"state": "idle", "filename": "", "downloaded": 0, "total": 0, "error": ""}
_engine_cancel = threading.Event()
_model_cancel = threading.Event()
_engine_thread = None
_model_thread = None
_job_handle = None
_watcher_proc = None


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _asset_sha256(asset):
    """Digest SHA-256 publicado pela API do GitHub no asset do release (fail-closed)."""
    digest = str((asset or {}).get("digest") or "").strip().lower()
    if digest.startswith("sha256:"):
        digest = digest[7:]
    return digest if re.fullmatch(r"[0-9a-f]{64}", digest) else ""


def bin_dir():
    return os.environ.get("BIAZZITECH_LLAMA_BIN") or os.path.join(
        os.path.expanduser("~"), ".biazzitech", "bin", "llama"
    )


def is_android():
    return (
        sys.platform == "android"
        or "ANDROID_DATA" in os.environ
        or "ANDROID_ROOT" in os.environ
        or os.environ.get("BIAZZITECH_ANDROID") == "1"
    )


def _config_path():
    return os.path.join(os.path.expanduser("~"), ".biazzitech", "local_runner.json")


def _load_config():
    try:
        with open(_config_path(), encoding="utf-8") as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _save_config(**changes):
    cfg = _load_config()
    cfg.update(changes)
    path = _config_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    return cfg


def _clamp_int(val, lo, hi, default):
    try:
        n = int(val)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def get_params():
    cfg = _load_config()
    preset = str(cfg.get("preset") or "equilibrada")
    base = dict(RUNNER_PRESETS.get(preset) or RUNNER_PRESETS["equilibrada"])
    raw = cfg.get("params") if isinstance(cfg.get("params"), dict) else {}
    return {
        "preset": preset if preset in RUNNER_PRESETS or preset == "custom" else "equilibrada",
        "ctx_size": _clamp_int(raw.get("ctx_size"), 512, 131072, base["ctx_size"]),
        "threads": _clamp_int(raw.get("threads"), 1, 128, base["threads"]),
        "n_gpu_layers": _clamp_int(raw.get("n_gpu_layers"), 0, 999, base["n_gpu_layers"]),
        "max_tokens": _clamp_int(raw.get("max_tokens"), 64, 16384, base["max_tokens"]),
        "batch_size": _clamp_int(raw.get("batch_size"), 32, 8192, base["batch_size"]),
        "extra_args": str(raw.get("extra_args") if raw.get("extra_args") is not None else base["extra_args"])[:300],
    }


def set_params(new_params):
    if is_android():
        return False, "Runner local GGUF não disponível no Android."
    if not isinstance(new_params, dict):
        return False, "Parâmetros inválidos."
    preset = str(new_params.get("preset") or "custom")
    if preset not in RUNNER_PRESETS:
        preset = "custom"
    base = RUNNER_PRESETS.get(preset) or RUNNER_PRESETS["equilibrada"]
    clean = {
        "ctx_size": _clamp_int(new_params.get("ctx_size"), 512, 131072, base["ctx_size"]),
        "threads": _clamp_int(new_params.get("threads"), 1, 128, base["threads"]),
        "n_gpu_layers": _clamp_int(new_params.get("n_gpu_layers"), 0, 999, base["n_gpu_layers"]),
        "max_tokens": _clamp_int(new_params.get("max_tokens"), 64, 16384, base["max_tokens"]),
        "batch_size": _clamp_int(new_params.get("batch_size"), 32, 8192, base["batch_size"]),
        "extra_args": str(new_params.get("extra_args") or "")[:300].strip(),
    }
    try:
        shlex.split(clean["extra_args"])
    except ValueError as e:
        return False, f"Argumentos extras inválidos: {e}"
    _save_config(preset=preset, params=clean)
    if is_running():
        stop()
        ok, msg = start()
        return ok, ("Propriedades salvas e runner reiniciado." if ok else msg)
    return True, "Propriedades do Runner Local salvas."


def find_engine_binary():
    exe_name = "llama-server.exe" if os.name == "nt" else "llama-server"
    local_bin = os.path.join(bin_dir(), exe_name)
    if os.path.isfile(local_bin):
        return local_bin
    for root, _, files in os.walk(bin_dir()) if os.path.isdir(bin_dir()) else []:
        if exe_name in files:
            return os.path.join(root, exe_name)
    which = shutil.which("llama-server")
    return which or ""


def engine_installed():
    return bool(find_engine_binary())


def installed_models():
    mdir = deglutidor_local.modelos_dir()
    if not os.path.isdir(mdir):
        return []
    sel = selected_model()
    out = []
    for name in sorted(os.listdir(mdir)):
        if not name.lower().endswith(".gguf"):
            continue
        full = os.path.join(mdir, name)
        if not os.path.isfile(full):
            continue
        try:
            sz = os.path.getsize(full)
        except OSError:
            sz = 0
        out.append({
            "filename": name,
            "size_bytes": sz,
            "size_mb": round(sz / 1048576, 1),
            "active": name == sel,
        })
    return out


def selected_model():
    cfg_name = str(_load_config().get("selected_model") or "").strip()
    mdir = deglutidor_local.modelos_dir()
    if cfg_name and os.path.isfile(os.path.join(mdir, cfg_name)):
        return cfg_name
    if deglutidor_local.installed():
        return deglutidor_local.MODELO
    if os.path.isdir(mdir):
        for name in sorted(os.listdir(mdir)):
            if name.lower().endswith(".gguf") and os.path.isfile(os.path.join(mdir, name)):
                return name
    return deglutidor_local.MODELO


def select_model(filename):
    if is_android():
        return False, "Runner local GGUF não disponível no Android."
    name = os.path.basename(str(filename or "").strip())
    if not name or not name.lower().endswith(".gguf"):
        return False, "Informe um arquivo .gguf válido."
    full = os.path.join(deglutidor_local.modelos_dir(), name)
    if not os.path.isfile(full):
        return False, f"Modelo '{name}' não encontrado em {deglutidor_local.modelos_dir()}."
    _save_config(selected_model=name)
    was_running = is_running()
    if was_running:
        stop()
        ok, msg = start(name)
        return ok, (f"Modelo trocado para {name} e runner reiniciado." if ok else msg)
    return True, f"Modelo selecionado: {name}."


def is_running():
    with _lock:
        return _proc is not None and _proc.poll() is None and _port > 0


def base_url():
    with _lock:
        if _proc is not None and _proc.poll() is None and _port > 0:
            return f"http://127.0.0.1:{_port}/v1"
    return ""


def _pick_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


_WATCHER_CODE = (
    "import os,sys,time,signal\n"
    "parent,child=int(sys.argv[1]),int(sys.argv[2])\n"
    "def alive(pid):\n"
    "    if os.name=='nt':\n"
    "        try:\n"
    "            import ctypes\n"
    "            k32=ctypes.WinDLL('kernel32',use_last_error=True)\n"
    "            h=k32.OpenProcess(0x1000,False,pid)\n"
    "            if not h: return False\n"
    "            code=ctypes.c_ulong(0)\n"
    "            ok=k32.GetExitCodeProcess(h,ctypes.byref(code))\n"
    "            k32.CloseHandle(h)\n"
    "            return bool(ok) and code.value==259\n"
    "        except Exception:\n"
    "            return False\n"
    "    try:\n"
    "        os.kill(pid,0); return True\n"
    "    except Exception:\n"
    "        return False\n"
    "while alive(parent) and alive(child): time.sleep(1)\n"
    "if alive(child):\n"
    "    try: os.kill(child, signal.SIGTERM)\n"
    "    except Exception: pass\n"
    "    for _ in range(50):\n"
    "        if not alive(child): break\n"
    "        time.sleep(0.1)\n"
    "    if alive(child):\n"
    "        try: os.kill(child, getattr(signal,'SIGKILL',signal.SIGTERM))\n"
    "        except Exception: pass\n"
)


def _bind_child_lifetime(proc):
    """llama-server morre junto com o Studio, mesmo se o Studio for morto.

    Windows: Job Object com KILL_ON_JOB_CLOSE (fechar/matar o Studio fecha o
    job e o sistema mata o filho). Linux: PR_SET_PDEATHSIG via preexec (ver
    start). Demais casos (e reforço): watcher externo mínimo que espera o
    PID do Studio sumir e mata o llama-server. Watcher só fora do .exe
    congelado, onde sys.executable é o próprio Studio.
    """
    global _job_handle, _watcher_proc
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            job = k32.CreateJobObjectW(None, None)
            if job:
                class _BASIC(ctypes.Structure):
                    _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64),
                                ("PerJobUserTimeLimit", ctypes.c_int64),
                                ("LimitFlags", wintypes.DWORD),
                                ("MinimumWorkingSetSize", ctypes.c_size_t),
                                ("MaximumWorkingSetSize", ctypes.c_size_t),
                                ("ActiveProcessLimit", wintypes.DWORD),
                                ("Affinity", ctypes.c_size_t),
                                ("PriorityClass", wintypes.DWORD),
                                ("SchedulingClass", wintypes.DWORD)]
                class _EXT(ctypes.Structure):
                    _fields_ = [("BasicLimitInformation", _BASIC),
                                ("IoInfo", ctypes.c_byte * 48),
                                ("ProcessMemoryLimit", ctypes.c_size_t),
                                ("JobMemoryLimit", ctypes.c_size_t),
                                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                                ("PeakJobMemoryUsed", ctypes.c_size_t)]
                info = _EXT()
                info.BasicLimitInformation.LimitFlags = 0x2000  # KILL_ON_JOB_CLOSE
                if k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
                    handle = k32.OpenProcess(0x0100 | 0x0001, False, proc.pid)
                    if handle and k32.AssignProcessToJobObject(job, handle):
                        _job_handle = job
                    if handle:
                        k32.CloseHandle(handle)
                if _job_handle is None:
                    k32.CloseHandle(job)
        except Exception:
            _job_handle = None
    if getattr(sys, "frozen", False):
        return
    try:
        kwargs = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL,
                  "stdin": subprocess.DEVNULL}
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        else:
            kwargs["start_new_session"] = True
        _watcher_proc = subprocess.Popen(
            [sys.executable, "-c", _WATCHER_CODE, str(os.getpid()), str(proc.pid)], **kwargs)
    except Exception:
        _watcher_proc = None


def _release_child_lifetime():
    global _job_handle, _watcher_proc
    if _watcher_proc is not None:
        try:
            if _watcher_proc.poll() is None:
                _watcher_proc.terminate()
        except Exception:
            pass
        _watcher_proc = None
    if _job_handle is not None:
        try:
            import ctypes
            ctypes.WinDLL("kernel32").CloseHandle(_job_handle)
        except Exception:
            pass
        _job_handle = None


def start(model_name=None):
    global _proc, _port, _active_model
    if is_android():
        return False, "Runner local GGUF não disponível no Android."
    bin_path = find_engine_binary()
    if not bin_path:
        return False, "Motor llama-server não instalado. Clique em 'Instalar motor' primeiro."
    name = os.path.basename(str(model_name or selected_model()).strip())
    model_path = os.path.join(deglutidor_local.modelos_dir(), name)
    if not os.path.isfile(model_path):
        return False, f"Modelo '{name}' não encontrado. Baixe um modelo .gguf primeiro."
    with _lock:
        if _proc is not None and _proc.poll() is None:
            if _active_model == name:
                return True, f"Runner local já está ativo com {name} na porta {_port}."
            try:
                _proc.terminate()
                _proc.wait(timeout=5)
            except Exception:
                try:
                    _proc.kill()
                except Exception:
                    pass
            _proc = None
            _port = 0
        port = _pick_free_port()
        p = get_params()
        cmd = [
            bin_path, "-m", model_path,
            "--host", "127.0.0.1", "--port", str(port),
            "-c", str(p["ctx_size"]),
            "-t", str(p["threads"]),
            "-ngl", str(p["n_gpu_layers"]),
            "-b", str(p["batch_size"]),
        ]
        if p["extra_args"]:
            try:
                cmd.extend(shlex.split(p["extra_args"]))
            except ValueError:
                pass
        kwargs = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        if sys.platform.startswith("linux"):
            def _pdeathsig():
                try:
                    import ctypes, signal as _sig
                    ctypes.CDLL("libc.so.6").prctl(1, _sig.SIGTERM)  # PR_SET_PDEATHSIG
                except Exception:
                    pass
            kwargs["preexec_fn"] = _pdeathsig
        if os.name == "nt":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        try:
            proc = subprocess.Popen(cmd, **kwargs)
        except Exception as e:
            return False, f"Falha ao iniciar llama-server: {e}"
        _proc = proc
        _bind_child_lifetime(proc)
        _port = port
        _active_model = name
    _save_config(selected_model=name, enabled=True)
    return True, f"Runner local iniciado com {name} (127.0.0.1:{port})."


def stop():
    global _proc, _port, _active_model
    with _lock:
        proc = _proc
        _proc = None
        _port = 0
        _active_model = ""
    if proc is not None and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            try:
                proc.kill()
                proc.wait(timeout=5)
            except Exception:
                pass
    _release_child_lifetime()
    _save_config(enabled=False)
    return True, "Runner local desligado."


atexit.register(stop)


def _pick_llama_asset(assets):
    sys_name = platform.system().lower()
    if sys_name == "windows":
        patterns = ("bin-win-cpu-x64.zip", "bin-win-vulkan-x64.zip")
    elif sys_name == "linux":
        patterns = ("bin-ubuntu-x64.tar.gz", "bin-ubuntu-x64.zip")
    else:
        patterns = ("bin-macos-arm64.tar.gz", "bin-macos-x64.tar.gz", "bin-macos-arm64.zip")
    for pat in patterns:
        for a in assets or []:
            name = str(a.get("name") or "").lower()
            if name.startswith("llama-") and name.endswith(pat):
                return a
    return None


def _safe_extract_archive(archive_path, dest_dir):
    os.makedirs(dest_dir, exist_ok=True)
    real_dest = os.path.realpath(dest_dir)
    if archive_path.lower().endswith(".tar.gz") or archive_path.lower().endswith(".tgz"):
        with tarfile.open(archive_path, "r:gz") as tf:
            for member in tf.getmembers():
                if not member.isfile():
                    continue
                base = os.path.basename(member.name)
                if not base:
                    continue
                target = os.path.realpath(os.path.join(real_dest, base))
                if not target.startswith(real_dest + os.sep) and target != real_dest:
                    continue
                src = tf.extractfile(member)
                if src is None:
                    continue
                with src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                if os.name != "nt" and not base.endswith(".so") and "llama" in base:
                    try:
                        os.chmod(target, 0o755)
                    except OSError:
                        pass
        return
    with zipfile.ZipFile(archive_path, "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            base = os.path.basename(member.filename)
            if not base:
                continue
            target = os.path.realpath(os.path.join(real_dest, base))
            if not target.startswith(real_dest + os.sep) and target != real_dest:
                continue
            with zf.open(member, "r") as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst)
            if os.name != "nt" and not base.endswith(".so") and "llama" in base:
                try:
                    os.chmod(target, 0o755)
                except OSError:
                    pass


def install_engine_async(opener=None):
    global _engine_thread
    if is_android():
        return False, "Runner local GGUF não disponível no Android."
    if engine_installed():
        return True, "Motor llama-server já está instalado."
    with _lock:
        if _engine_thread is not None and _engine_thread.is_alive():
            return True, "Instalação do motor já está em andamento."
        _engine_cancel.clear()
        _engine_dl.update(state="downloading", downloaded=0, total=0, error="")

        def run():
            try:
                open_fn = opener or urllib.request.urlopen
                req = urllib.request.Request(GITHUB_RELEASES_API, headers={"User-Agent": "BiazziTech-Studio"})
                with open_fn(req, timeout=30) as resp:
                    rels = json.loads(resp.read().decode("utf-8"))
                if isinstance(rels, dict):
                    rels = [rels]
                asset = None
                for rel in (rels or []):
                    asset = _pick_llama_asset(rel.get("assets") or [])
                    if asset and asset.get("browser_download_url"):
                        break
                if not asset or not asset.get("browser_download_url"):
                    _engine_dl.update(state="error", error="Pacote llama-server compatível não encontrado no release.")
                    return
                expected_sha = _asset_sha256(asset)
                if not expected_sha:
                    _engine_dl.update(state="error", error="Release do llama.cpp sem digest SHA-256 no asset; instalação recusada.")
                    return
                total = int(asset.get("size") or 0)
                _engine_dl.update(total=total)
                dest = bin_dir()
                os.makedirs(dest, exist_ok=True)
                ext = ".tar.gz" if str(asset.get("name") or "").lower().endswith(".tar.gz") else ".zip"
                arc_path = os.path.join(dest, "llama-server.part" + ext)
                dl_req = urllib.request.Request(asset["browser_download_url"], headers={"User-Agent": "BiazziTech-Studio"})
                have = 0
                with open_fn(dl_req, timeout=60) as resp, open(arc_path, "wb") as f:
                    while True:
                        if _engine_cancel.is_set():
                            _engine_dl.update(state="cancelled")
                            return
                        chunk = resp.read(256 * 1024)
                        if not chunk:
                            break
                        f.write(chunk)
                        have += len(chunk)
                        _engine_dl["downloaded"] = have
                _engine_dl["state"] = "verifying"
                if _sha256_file(arc_path) != expected_sha:
                    try:
                        os.remove(arc_path)
                    except OSError:
                        pass
                    _engine_dl.update(state="error", downloaded=0,
                                      error="SHA-256 do motor llama-server não confere — arquivo descartado, tente de novo.")
                    return
                _engine_dl["state"] = "extracting"
                _safe_extract_archive(arc_path, dest)
                try:
                    os.remove(arc_path)
                except OSError:
                    pass
                if not engine_installed():
                    _engine_dl.update(state="error", error="llama-server não encontrado após extração.")
                    return
                _engine_dl.update(state="done", downloaded=have, total=have or total, error="")
            except Exception as e:
                _engine_dl.update(state="error", error=str(e)[:200])

        _engine_thread = threading.Thread(target=run, daemon=True)
        _engine_thread.start()
    return True, "Baixando motor llama-server (ggml-org/llama.cpp)…"


def cancel_engine_install():
    _engine_cancel.set()
    return True, "Cancelando instalação do motor…"


def download_model_async(filename, opener=None):
    global _model_thread
    if is_android():
        return False, "Download de modelos GGUF do runner local desabilitado no Android."
    item = next((m for m in AVAILABLE_MODELS if m["filename"] == filename), None)
    if not item:
        return False, "Modelo não encontrado no catálogo."
    dest = os.path.join(deglutidor_local.modelos_dir(), item["filename"])
    if os.path.isfile(dest):
        return True, f"Modelo {item['filename']} já está instalado."
    with _lock:
        if _model_thread is not None and _model_thread.is_alive():
            return True, "Já existe um download de modelo em andamento."
        _model_cancel.clear()
        _model_dl.update(state="downloading", filename=item["filename"], downloaded=0, total=0, error="")

        def run():
            try:
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                part = dest + ".part"
                have = os.path.getsize(part) if os.path.exists(part) else 0
                req = urllib.request.Request(item["url"], headers={"User-Agent": "BiazziTech-Studio"})
                if have:
                    req.add_header("Range", f"bytes={have}-")
                open_fn = opener or urllib.request.urlopen
                with open_fn(req, timeout=60) as resp:
                    resumed = have and getattr(resp, "status", 200) == 206
                    if have and not resumed:
                        have = 0
                    clen = int(resp.headers.get("Content-Length") or 0)
                    total = (have + clen) if resumed and clen else clen
                    _model_dl.update(total=total, downloaded=have)
                    mode = "ab" if resumed else "wb"
                    with open(part, mode) as f:
                        while True:
                            if _model_cancel.is_set():
                                _model_dl.update(state="cancelled", downloaded=have)
                                return
                            chunk = resp.read(256 * 1024)
                            if not chunk:
                                break
                            f.write(chunk)
                            have += len(chunk)
                            _model_dl["downloaded"] = have
                expected_sha = str(item.get("sha256") or "").lower()
                if not expected_sha or _sha256_file(part) != expected_sha:
                    try:
                        os.remove(part)
                    except OSError:
                        pass
                    _model_dl.update(state="error", downloaded=0,
                                     error="SHA-256 do modelo não confere — arquivo descartado, baixe de novo.")
                    return
                os.replace(part, dest)
                _save_config(selected_model=item["filename"])
                _model_dl.update(state="done", downloaded=have, total=have or total, error="")
            except Exception as e:
                _model_dl.update(state="error", error=str(e)[:200])

        _model_thread = threading.Thread(target=run, daemon=True)
        _model_thread.start()
    return True, f"Baixando {item['label']} ({item['size_label']})…"


def cancel_model_download():
    _model_cancel.set()
    return True, "Cancelando download do modelo…"


def status():
    eng = dict(_engine_dl)
    eng["pct"] = round(eng["downloaded"] * 100 / eng["total"], 1) if eng.get("total") else 0.0
    mdl = dict(_model_dl)
    mdl["pct"] = round(mdl["downloaded"] * 100 / mdl["total"], 1) if mdl.get("total") else 0.0
    installed = installed_models()
    inst_names = {m["filename"] for m in installed}
    catalog = [dict(m, installed=m["filename"] in inst_names) for m in AVAILABLE_MODELS]
    return {
        "supported": not is_android(),
        "unsupported_reason": (
            "Indisponível no Android: o sistema bloqueia executar binários baixados fora do APK "
            "(W^X / Android 10+), exige compilação ARM64 nativa (NDK) e modelos .gguf (~1–2 GB+ de RAM) "
            "podem ser encerrados por falta de memória. Use o Deglutidor pareado com um PC ou provedores em nuvem."
        ) if is_android() else "",
        "engine_installed": engine_installed(),
        "engine_path": find_engine_binary(),
        "running": is_running(),
        "port": _port if is_running() else 0,
        "base_url": base_url(),
        "selected_model": selected_model(),
        "modelos_dir": deglutidor_local.modelos_dir(),
        "installed_models": installed,
        "available_models": catalog,
        "engine_install": eng,
        "model_download": mdl,
        "params": get_params(),
        "presets": RUNNER_PRESETS,
    }

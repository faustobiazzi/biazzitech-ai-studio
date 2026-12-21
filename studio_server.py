#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
BiazziTech Studio & OpenAI-Compatible Local Proxy (Porta padrão: 9090)
- Serve o painel visual BiazziTech Studio em / e /ui.html (0% consumo de tokens do Antigravity)
- Expõe endpoint compatível com OpenAI em /v1/chat/completions e /v1/models
- Expõe geração privada de imagens sem marca d'água em /api/image
- Compatível nativamente com o protocolo Sidecar Web UI do Antigravity (ANTIGRAVITY_SIDECAR_WEB_PORT)
"""

import os
import shutil
import re
import secrets
import sys
import json
import time
import base64
import struct
import hashlib
import ipaddress
import socket
import threading
import urllib.parse
import urllib.request
import urllib.error
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
_HOME = os.environ.get("USERPROFILE") or os.path.expanduser("~")
sys.path.append(os.path.join(_HOME, ".biazzitech", "app"))
sys.path.append(os.path.join(_HOME, ".gemini", "antigravity", "scripts"))
import provider_router as router
import image_providers
import access_control as access
import rate_limit
import doc_extract
import prompt_assist
import transcribe
import characters
import comic_layouts
import godot_export
import sff_importer
import sprite_export
import psd_export
import psd_decode
import vectorize_svg
import swf_importer
import video_assets
import lore_universe
import deglutidor_local
import deglutidor_remoto
import local_gguf_runner
import thumb_preview
import adult_marks
import project_export

_TOOLS_INSTALL_STATE = {"running": None, "last_msg": ""}

_LAUNCHER_TOKEN = None  # segredo do lançador, gerado na subida do servidor


def _ensure_launcher_token():
    """Segredo do lançador: gerado na subida do servidor e guardado em
    <pasta de dados>/launcher_token (só o usuário lê). O lançador
    (biazzitech_studio.py, mesmo usuário e mesma pasta de dados) lê o arquivo
    e manda o segredo no cabeçalho X-BT-Launcher-Token. Um site malicioso não
    consegue ler o arquivo nem adivinhar o segredo — diferente do antigo
    X-BT-Launcher: 1, que qualquer um mandava. Se não der para gravar o
    arquivo, devolve None e o lançador antigo (só o cabeçalho "1") continua
    valendo, para não travar o duplo clique."""
    global _LAUNCHER_TOKEN
    if _LAUNCHER_TOKEN:
        return _LAUNCHER_TOKEN
    import file_assoc
    tok = file_assoc.launcher_token()
    if not tok:
        tok = secrets.token_urlsafe(32)
        try:
            file_assoc.write_launcher_token(tok)
        except OSError as e:
            sys.stderr.write(f"[BiazziTech] não consegui gravar o segredo do lançador: {e}\n")
            return None
    _LAUNCHER_TOKEN = tok
    return tok


def _tk_file_dialog(kind, title, filetypes=None, timeout=120):
    """Diálogo comum do sistema, aberto num subprocesso (não na thread do pedido).

    POR QUE subprocesso: o servidor é ThreadingHTTPServer e o do_POST roda numa
    thread de trabalho — o Tkinter precisa da thread principal. Criar tk.Tk()
    direto na thread do pedido, como pick_file/pick_folder faziam, abre o diálogo
    atrás do navegador, trava sem display ou falha em silêncio, e o pedido fica
    pendurado sem timeout (o fetch do navegador também não tinha). No subprocesso
    o Tk roda na thread principal dele, com topmost, e o pai impõe timeout — é o
    mesmo padrão que /api/doc/pick-file já usava e funcionava.
    kind: "open" (askopenfilename) ou "folder" (askdirectory).
    Devolve o caminho escolhido ("" se o usuário cancelar). Levanta RuntimeError
    com mensagem clara (e o que fazer no lugar) se o diálogo não abrir.
    """
    import os as _os
    if _os.environ.get("BIAZZITECH_ANDROID") == "1":
        # APK casca única: não há tkinter nem display; falhar rápido e claro
        # em vez de pendurar o pedido num subprocesso que nunca abre.
        raise RuntimeError(
            "No aplicativo Android não há diálogo de arquivos do PC. "
            "Use o botão de enviar/escolher arquivo da própria tela, "
            "ou digite o caminho no campo.")
    import subprocess
    if kind == "folder":
        body = f"p = filedialog.askdirectory(title={title!r})"
    else:
        ft = filetypes or "[('Todos', '*.*')]"
        body = f"p = filedialog.askopenfilename(title={title!r}, filetypes={ft})"
    script = (
        "import json, tkinter as tk\n"
        "from tkinter import filedialog\n"
        "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True); r.update()\n"
        + body + "\n"
        "r.destroy(); print(json.dumps(p or '', ensure_ascii=True))\n"
    )
    try:
        env = dict(_os.environ, PYTHONIOENCODING="utf-8")
        res = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError(
            f"O diálogo do PC não respondeu em {timeout} s — ele pode estar atrás do navegador "
            "(procure o ícone na barra de tarefas do Windows) ou o PC está sem display. "
            "Se nada aparecer, digite ou cole o caminho no campo.")
    if res.returncode != 0:
        err = (res.stderr or "").strip().splitlines()
        detail = err[-1] if err else "sem display ou Tkinter indisponível"
        raise RuntimeError(
            f"Não foi possível abrir o diálogo do PC ({detail}). "
            "Digite ou cole o caminho no campo.")
    out = (res.stdout or "").strip().splitlines()
    if not out:
        return ""
    last = out[-1]
    try:
        val = json.loads(last)
        return val if isinstance(val, str) else last
    except Exception:
        return last



def _load_custom_rigs() -> dict:
    p = os.path.join(router.data_dir(), "custom_rigs.json")
    try:
        with open(p, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_custom_rigs(rigs: dict) -> None:
    os.makedirs(router.data_dir(), exist_ok=True)
    p = os.path.join(router.data_dir(), "custom_rigs.json")
    with open(p, "w", encoding="utf-8") as f:
        json.dump(rigs, f, ensure_ascii=False, indent=2)


def _find_local_tool(name: str) -> str | None:
    import shutil
    found = shutil.which(name)
    if found:
        return found
    local_app = os.environ.get("LOCALAPPDATA") or ""
    candidates = []
    if name == "ffmpeg":
        candidates.append(os.path.join(local_app, "Microsoft", "WinGet", "Links", "ffmpeg.exe"))
        candidates.append(os.path.join(router.data_dir(), "ffmpeg", "bin", "ffmpeg.exe"))
    elif name == "ollama":
        candidates.append(os.path.join(local_app, "Programs", "Ollama", "ollama.exe"))
    elif name == "sd-server":
        candidates.append(os.path.join(router.data_dir(), "sdlocal", "bin", "sd-server.exe"))
        candidates.append(os.path.join(router.data_dir(), "sdlocal", "bin", "sd-server"))
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return None


def _local_tools_status() -> dict:
    return {
        "ok": True,
        "ffmpeg": bool(_find_local_tool("ffmpeg")),
        "ollama": bool(_find_local_tool("ollama")),
        "sd_local": bool(_find_local_tool("sd-server")),
        "installing": _TOOLS_INSTALL_STATE.get("running"),
        "last_msg": _TOOLS_INSTALL_STATE.get("last_msg") or "",
    }


def _start_local_tool_install(tool: str) -> tuple[bool, str]:
    import shutil
    import subprocess
    if tool not in ("ffmpeg", "ollama", "sd_local"):
        return False, "Ferramenta desconhecida."
    if _TOOLS_INSTALL_STATE.get("running"):
        return False, f"Já existe uma instalação em andamento: {_TOOLS_INSTALL_STATE['running']}."

    base_dir = os.path.dirname(os.path.abspath(__file__))
    if os.name != "nt":
        cmds = {
            "ffmpeg": "sudo apt install -y ffmpeg",
            "ollama": "curl -fsSL https://ollama.com/install.sh | sh",
            "sd_local": "Compile/copie o sd-server para ~/.biazzitech/sdlocal/bin",
        }
        return False, f"No Linux, instale pelo terminal: {cmds[tool]}"

    if tool == "ffmpeg":
        ff_dest = os.path.join(router.data_dir(), "ffmpeg")
        ps_ff = (
            "winget install --id Gyan.FFmpeg --exact --accept-source-agreements --accept-package-agreements; "
            "if ($LASTEXITCODE -ne 0) { winget install --id BtbN.FFmpeg.GPL --exact --accept-source-agreements --accept-package-agreements }; "
            f"if ($LASTEXITCODE -ne 0) {{ "
            f"$z = Join-Path $env:TEMP 'ffmpeg_btbn.zip'; "
            f"$ex = Join-Path $env:TEMP 'ffmpeg_btbn_ex'; "
            f"Invoke-WebRequest -Uri 'https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip' -OutFile $z -UseBasicParsing; "
            f"Remove-Item $ex -Recurse -Force -ErrorAction SilentlyContinue; "
            f"Expand-Archive -Path $z -DestinationPath $ex -Force; "
            f"$sub = Get-ChildItem $ex -Directory | Select-Object -First 1; "
            f"New-Item -ItemType Directory -Force -Path '{ff_dest}' | Out-Null; "
            f"Copy-Item (Join-Path $sub.FullName 'bin') '{ff_dest}' -Recurse -Force; "
            f"Remove-Item $z,$ex -Recurse -Force -ErrorAction SilentlyContinue }}"
        )
        cmd = ["powershell", "-ExecutionPolicy", "Bypass", "-Command", ps_ff]
    elif tool == "ollama":
        script = os.path.join(base_dir, "instalar_ollama.ps1")
        if os.path.isfile(script):
            cmd = ["powershell", "-ExecutionPolicy", "Bypass", "-File", script, "-Instalar", "sim"]
        elif shutil.which("winget"):
            cmd = ["winget", "install", "--id", "Ollama.Ollama", "--exact", "--accept-source-agreements", "--accept-package-agreements"]
        else:
            return False, "Instale o Ollama em https://ollama.com/download."
    else:
        script = os.path.join(base_dir, "instalar_sd_local.ps1")
        if not os.path.isfile(script):
            return False, "Script instalar_sd_local.ps1 não encontrado nesta instalação."
        cmd = ["powershell", "-ExecutionPolicy", "Bypass", "-File", script, "-Instalar", "sim"]

    def _run():
        _TOOLS_INSTALL_STATE["running"] = tool
        _TOOLS_INSTALL_STATE["last_msg"] = f"Instalando {tool}..."
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=600)
            if res.returncode == 0:
                _TOOLS_INSTALL_STATE["last_msg"] = f"{tool} instalado com sucesso!"
            else:
                err = (res.stderr or res.stdout or "").strip()[-180:]
                _TOOLS_INSTALL_STATE["last_msg"] = f"Falha ao instalar {tool} (código {res.returncode}): {err}"
        except Exception as exc:
            _TOOLS_INSTALL_STATE["last_msg"] = f"Erro ao instalar {tool}: {exc}"
        finally:
            _TOOLS_INSTALL_STATE["running"] = None

    threading.Thread(target=_run, daemon=True).start()
    return True, f"Instalação de {tool} iniciada em segundo plano. Aguarde..."
import doc_editor
import conversations
import web_search

DEFAULT_PORT = 9090
MAX_BODY = 60 * 1024 * 1024  # imagens de referência em base64 cabem com folga

# Rate limiting das rotas de API (rate_limit.py): por IP + por usuário.
# Local é generoso de propósito (o painel e os testes fazem muitas chamadas
# seguidas); o teto da rede é bem menor. O login fica fora (já tem o
# anti-brute-force próprio em access_control.py).
_RATE_LIMIT_LOCAL = rate_limit.RateLimiter(rate_limit.LOCAL_IP_LIMIT)
_RATE_LIMIT_REMOTE = rate_limit.RateLimiter(rate_limit.REMOTE_IP_LIMIT)
_RATE_LIMIT_USER = rate_limit.RateLimiter(rate_limit.USER_LIMIT)

POLLINATIONS_IMAGE_MAP = {
    "flux": "black-forest-labs/flux.1-schnell",
    "flux-pro": "black-forest-labs/flux.1.1-pro",
    "flux-flex": "black-forest-labs/flux.2-flex",
    "turbo": "tongyi-mai/z-image-turbo",
    "anime": "community/vendouple/animagine",
}

load_env = router.load_env  # um só leitor de ~/.env

# --- Mockup VTuber (v1.10.32): estado local em memória para OBS/rastreamento.
# Só parâmetros numéricos e a configuração da máscara; frames de webcam nunca
# chegam ao servidor. As rotas são restritas ao próprio PC (localhost).
_VTUBER_STATE = {"source": "simulated", "params": {}, "config": None,
                 "configRev": 0, "updatedAt": 0}
_VTUBER_LOCK = threading.Lock()
_VTUBER_PARAM_RANGES = {
    "headX": (-1, 1), "headY": (-1, 1), "roll": (-1, 1), "yaw": (-1, 1),
    "pitch": (-1, 1), "blinkL": (0, 1), "blinkR": (0, 1),
    "gazeX": (-1, 1), "gazeY": (-1, 1), "brow": (-1, 1),
    "mouthOpen": (0, 1), "smile": (0, 1),
}
_VTUBER_PART_IDS = {"backAccessory", "tail", "crest", "hairBack", "earL",
                    "earR", "torso", "bust", "face", "eyeL", "eyeR",
                    "browL", "browR", "mouth", "hairFront", "accessory",
                    "handL", "handR"}
_VTUBER_PHYSICS_SLOTS = {
    "tail": ("tailPreset", "tailIntensity", "cartoon"),
    "accessory": ("accessoryPreset", "accessoryIntensity", "cartoon"),
    "backAccessory": ("backAccessoryPreset", "backAccessoryIntensity",
                      "cartoon"),
    "handL": ("handLPreset", "handLIntensity", "discreto"),
    "handR": ("handRPreset", "handRIntensity", "discreto"),
}
_VTUBER_EXAMPLES = {"lizandra", "lagartixa", "custom"}
_VTUBER_VIEWS = ("front", "left", "right", "up", "down")
_VTUBER_EXPRESSIONS = ("neutral", "happy", "angry", "sad", "surprised",
                       "bored", "embarrassed", "pout", "wink",
                       "mouthClosed", "mouthOpen")
_VTUBER_BEHAVIORS = {"head", "body", "physics", "idle", "twitch", "gaze", "mouth"}
_VTUBER_EXPR_COMPONENTS = ("eyeL", "eyeR", "brows", "mouth")


def _vtuber_num(value, lo, hi, default):
    try:
        return max(lo, min(hi, float(value)))
    except (TypeError, ValueError):
        return default


def _vtuber_sanitize_image(part):
    if not isinstance(part, dict):
        return None
    data_url = part.get("dataUrl")
    if not isinstance(data_url, str):
        return None
    if not re.match(r"^data:image/(png|jpeg|webp);base64,", data_url):
        return None
    if len(data_url) > 6 * 1024 * 1024:
        return None
    clean = {"dataUrl": data_url}
    for key, lo, hi, default in (("w", 1, 4096, 1), ("h", 1, 4096, 1),
                                 ("scale", 0.05, 4, 1),
                                 ("offsetX", -640, 640, 0),
                                 ("offsetY", -640, 640, 0),
                                 ("rotOffset", -360, 360, 0),
                                 ("z", -50, 100, 0),
                                 ("anchorX", 0, 1, 0.5),
                                 ("anchorY", 0, 1, 0.5)):
        clean[key] = _vtuber_num(part.get(key, default), lo, hi, default)
    clean["flipH"] = bool(part.get("flipH"))
    clean["visible"] = part.get("visible") is not False
    rect = part.get("sourceRect")
    if isinstance(rect, list) and len(rect) == 4:
        try:
            vals = [max(0, min(1, float(v))) for v in rect]
            vals[2] = min(vals[2], 1 - vals[0])
            vals[3] = min(vals[3], 1 - vals[1])
            if vals[2] > 0 and vals[3] > 0:
                clean["sourceRect"] = vals
        except (TypeError, ValueError):
            pass
    return clean


def _vtuber_sanitize_expression(value):
    """Expressão completa (olhos/sobrancelhas/boca) ou legado só-imagem."""
    if not isinstance(value, dict):
        return None
    out = {"components": {}}
    legacy = _vtuber_sanitize_image(value.get("legacy") or value)
    if legacy and ("legacy" in value or "components" not in value):
        out["legacy"] = legacy
    comps = value.get("components") if isinstance(value.get("components"), dict) else {}
    for comp in _VTUBER_EXPR_COMPONENTS:
        img = _vtuber_sanitize_image(comps.get(comp))
        if img:
            out["components"][comp] = img
    if "legacy" not in out and not out["components"]:
        return None
    return out


def _vtuber_sanitize_model(value):
    if not isinstance(value, dict):
        return None
    views_in = value.get("views") if isinstance(value.get("views"), dict) else {}
    expr_in = value.get("expressions") if isinstance(value.get("expressions"), dict) else {}
    settings_in = value.get("partSettings") if isinstance(value.get("partSettings"), dict) else {}
    ears = value.get("ears") if isinstance(value.get("ears"), dict) else {}
    physics = value.get("physics") if isinstance(value.get("physics"), dict) else {}
    items = []
    if isinstance(value.get("items"), list):
        for idx, item in enumerate(value["items"][:24]):
            clean = _vtuber_sanitize_image(item)
            if not clean:
                continue
            clean["id"] = re.sub(r"[^\w-]", "", str(item.get("id") or f"item-{idx+1}"))[:48] or f"item-{idx+1}"
            clean["name"] = str(item.get("name") or f"Item {idx+1}")[:80]
            clean["x"] = _vtuber_num(item.get("x", 320), -200, 840, 320)
            clean["y"] = _vtuber_num(item.get("y", 300), -200, 840, 300)
            clean["behavior"] = item.get("behavior") if item.get("behavior") in _VTUBER_BEHAVIORS else "head"
            clean["kind"] = item.get("kind") if item.get("kind") in ("earring", "necklace", "custom") else "custom"
            clean["intensity"] = _vtuber_num(item.get("intensity", 1), 0, 2.5, 1)
            items.append(clean)
    settings = {}
    for part_id, st in settings_in.items():
        if part_id not in _VTUBER_PART_IDS or not isinstance(st, dict):
            continue
        settings[part_id] = {
            "visible": st.get("visible") is not False,
            "z": _vtuber_num(st.get("z", 0), -50, 100, 0),
            "offsetX": _vtuber_num(st.get("offsetX", 0), -640, 640, 0),
            "offsetY": _vtuber_num(st.get("offsetY", 0), -640, 640, 0),
            "scale": _vtuber_num(st.get("scale", 1), 0.05, 4, 1),
            "rotOffset": _vtuber_num(st.get("rotOffset", 0), -360, 360, 0),
            "anchorX": _vtuber_num(st.get("anchorX", 0.5), 0, 1, 0.5),
            "anchorY": _vtuber_num(st.get("anchorY", 0.5), 0, 1, 0.5),
        }
    return {
        "kind": "custom",
        "id": re.sub(r"[^\w-]", "", str(value.get("id") or ""))[:64],
        "name": str(value.get("name") or "Minha VTuber")[:80],
        "aiStyle": str(value.get("aiStyle") or "")[:240],
        "views": {k: _vtuber_sanitize_image(views_in.get(k)) for k in _VTUBER_VIEWS},
        "baseVisible": value.get("baseVisible") is not False,
        "baseOpacity": _vtuber_num(value.get("baseOpacity", 1), 0, 1, 1),
        "eyeClosed": {
            "eyeL": _vtuber_sanitize_image((value.get("eyeClosed") or {}).get("eyeL"))
                    if isinstance(value.get("eyeClosed"), dict) else None,
            "eyeR": _vtuber_sanitize_image((value.get("eyeClosed") or {}).get("eyeR"))
                    if isinstance(value.get("eyeClosed"), dict) else None,
        },
        "expressions": {k: v for k in _VTUBER_EXPRESSIONS
                        if (v := _vtuber_sanitize_expression(expr_in.get(k)))},
        "partSettings": settings,
        "ears": {
            "position": ears.get("position") if ears.get("position") in {"top", "side", "low"} else "top",
            "idle": ears.get("idle") if ears.get("idle") in {"off", "dog", "cat", "horse"} else "off",
            "intensity": _vtuber_num(ears.get("intensity", 0.6), 0, 2, 0.6),
        },
        "tailEnabled": value.get("tailEnabled") is not False,
        "physics": {
            "bustPreset": physics.get("bustPreset") if physics.get("bustPreset") in {"off", "discreto", "cartoon", "exagerado"} else "discreto",
            "bustIntensity": _vtuber_num(physics.get("bustIntensity", 1), 0, 2.5, 1),
            **{preset_key: (physics.get(preset_key)
                             if physics.get(preset_key) in {"off", "discreto", "cartoon", "exagerado"}
                             else default)
               for preset_key, _i, default in _VTUBER_PHYSICS_SLOTS.values()},
            **{intensity_key: _vtuber_num(physics.get(intensity_key, 1), 0, 2.5, 1)
               for _p, intensity_key, _d in _VTUBER_PHYSICS_SLOTS.values()},
        },
        "items": items,
    }


def _vtuber_sanitize_params(value):
    out = {}
    if not isinstance(value, dict):
        return out
    for key, (lo, hi) in _VTUBER_PARAM_RANGES.items():
        try:
            out[key] = max(lo, min(hi, float(value.get(key, 0))))
        except (TypeError, ValueError):
            out[key] = 0
    return out


def _vtuber_sanitize_config(value):
    """Aceita .btmask v1 antigo e v2 com modelo próprio, com teto de tamanho."""
    if not isinstance(value, dict):
        return None
    if value.get("format") != "biazzitech-mask" or value.get("version") not in (1, 2):
        return None
    try:
        raw = json.dumps(value, ensure_ascii=False)
    except (TypeError, ValueError):
        return None
    if len(raw) > 12 * 1024 * 1024:
        return None
    parts = {}
    raw_parts = value.get("parts") if isinstance(value.get("parts"), dict) else {}
    for part_id, part in raw_parts.items():
        if part_id not in _VTUBER_PART_IDS:
            continue
        clean = _vtuber_sanitize_image(part)
        if clean:
            parts[part_id] = clean
    def _num(key, lo, hi, default):
        try:
            return max(lo, min(hi, float(value.get(key, default))))
        except (TypeError, ValueError):
            return default
    model = _vtuber_sanitize_model(value.get("model"))
    version = 2 if model or value.get("version") == 2 else 1
    return {
        "format": "biazzitech-mask", "version": version,
        "template": "vtuber-mask-v2" if version == 2 else "vtuber-mask-v1",
        # .btmask antigo sem example continua na lagartixa legada.
        "example": value.get("example") if value.get("example") in _VTUBER_EXAMPLES
                   else "lagartixa",
        "sensitivity": _num("sensitivity", 0.25, 2.5, 1),
        "smoothing": _num("smoothing", 0, 0.95, 0.55),
        "mirror": value.get("mirror") is not False,
        "showGuides": bool(value.get("showGuides")),
        "neutral": _vtuber_sanitize_params(value.get("neutral")),
        "layerOptions": {
            "fringeFront": (value.get("layerOptions") or {}).get("fringeFront") is not False
                           if isinstance(value.get("layerOptions"), dict) else True,
            "tailFront": bool((value.get("layerOptions") or {}).get("tailFront"))
                         if isinstance(value.get("layerOptions"), dict) else False,
            "characterRotation": _vtuber_num(
                (value.get("layerOptions") or {}).get("characterRotation", 0),
                -360, 360, 0)
                if isinstance(value.get("layerOptions"), dict) else 0,
        },
        "parts": parts,
        "model": model,
    }


def _vtuber_obs_html():
    return """<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BiazziTech VTuber - OBS</title>
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
#vtuber-obs-canvas{display:block;width:100vw;height:100vh;background:transparent}</style>
</head><body data-vtuber-obs="1">
<canvas id="vtuber-obs-canvas" width="720" height="720" aria-label="Máscara VTuber transparente"></canvas>
<script src="/ui/video_rig2d.js"></script>
<script src="/ui/lizandra_png.js"></script>
<script src="/ui/vtuber_mask.js"></script>
</body></html>""".encode("utf-8")


def _vtuber_track_html(embed=False):
    if embed:
        # Modo PiP embutido na prévia principal: só a câmera de
        # conferência + status, reaproveitando o mesmo motor/CSP da
        # página separada. Gravação/OBS continuam na página completa.
        return """<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BiazziTech VTuber - câmera PiP</title>
<style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}
video{width:100%;height:100%;object-fit:cover;display:block;transform:scaleX(-1)}
#vtuber-track-status{position:absolute;left:6px;right:6px;bottom:6px;margin:0;
padding:3px 8px;border-radius:999px;background:rgba(0,0,0,.68);color:#fff;
font:12px system-ui,sans-serif;text-align:center}
</style></head><body data-vtuber-track="1" data-vtuber-embed="1">
<video id="vtuber-track-video" autoplay muted playsinline aria-label="Prévia local da webcam"></video>
<p id="vtuber-track-status" role="status" aria-live="polite">Ligando a câmera...</p>
<script src="/ui/video_rig2d.js"></script>
<script src="/ui/lizandra_png.js"></script>
<script src="/ui/vtuber_mask.js"></script>
</body></html>""".encode("utf-8")
    return """<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BiazziTech VTuber - rastreamento local</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;padding:18px;background:#111827;color:#e5e7eb}
main{max-width:560px;margin:0 auto} video{width:100%;max-height:360px;background:#000;border-radius:10px;transform:scaleX(-1)}
button{min-height:40px;padding:8px 14px;border-radius:8px;border:1px solid #4b5563;background:#1f2937;color:#fff;cursor:pointer}
button:disabled{opacity:.45;cursor:not-allowed} .warn{border:1px solid #f59e0b;border-radius:10px;padding:12px}
</style></head><body data-vtuber-track="1"><main>
<h1>🎭 Rastreamento VTuber — gravação e uso avançado</h1>
<p class="warn"><strong>Módulo opcional externo:</strong> ao clicar em ligar, esta página baixa
MediaPipe Face Landmarker (Apache-2.0) de cdn.jsdelivr.net e o modelo de
storage.googleapis.com. A webcam só liga após esse clique; o processamento é local,
em baixa resolução/FPS, e nenhum frame é enviado ou gravado. Saem daqui apenas
parâmetros numéricos (cabeça, olhos e boca) para o Studio neste PC. Para só rastrear, o checkbox <strong>📷 Câmera / rastrear</strong> na prévia principal mostra a câmera em PiP ao lado do modelo; esta página separada fica para gravação vídeo/microfone e OBS.</p>
<canvas id="vtuber-track-canvas" width="640" height="640" style="width:100%;max-height:380px;object-fit:contain;border-radius:10px;background:#0b0f17;display:block;margin-bottom:8px"></canvas>
<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;margin:0 0 8px"><input id="vtuber-track-show-cam" type="checkbox" checked> Mostrar câmera de conferência</label>
<video id="vtuber-track-video" autoplay muted playsinline aria-label="Prévia local da webcam"></video>
<p><button id="vtuber-track-start" type="button">📷 Baixar módulo e ligar webcam</button>
<button id="vtuber-track-stop" type="button" disabled>Desligar webcam</button></p>
<p style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
<button id="vtuber-track-rec-start" type="button">🔴 Gravar VTuber</button>
<button id="vtuber-track-rec-stop" type="button" disabled>⏹ Parar e enviar p/ Editor</button>
<span id="vtuber-track-rec-timer" style="font-size:12px;color:#fca5a5;font-variant-numeric:tabular-nums;display:none">00:00</span>
<label style="display:inline-flex;align-items:center;gap:5px;font-size:12px"><input id="vtuber-track-rec-mic" type="checkbox"> 🎙 Incluir microfone</label>
<a id="vtuber-track-rec-dl" style="display:none;color:#93c5fd;font-size:12px" download="vtuber_gravacao.webm">⬇ Baixar .webm</a>
</p>
<p style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
<button id="vtuber-track-back" type="button">← Voltar ao Editor de Vídeo</button>
<a href="/vtuber-obs.html" target="_blank" rel="noopener" style="color:#93c5fd;font-size:12px">📺 Abrir saída Stream / OBS</a>
</p>
<p id="vtuber-track-status" role="status" aria-live="polite">Modo teste pronto. Ligue a webcam ou grave a tela do VTuber.</p>
</main>
<script src="/ui/video_rig2d.js"></script>
<script src="/ui/lizandra_png.js"></script>
<script src="/ui/vtuber_mask.js"></script>
</body></html>""".encode("utf-8")


COLOR_PICKER_STYLES = ("gradient", "wheel", "sliders", "swatches", "native")
CUSTOM_COLORS_MAX = 60


def sanitize_color_prefs(req):
    """Valida estilo do seletor de cor + cores personalizadas (v1.12.10).

    Devolve (valores, erro): valores só com as chaves presentes no pedido
    (color_picker_style e/ou custom_colors normalizadas #rrggbb, sem
    duplicar, até CUSTOM_COLORS_MAX); erro "" ou mensagem. Espelho das
    regras puras de ui/color_picker.js.
    """
    if not isinstance(req, dict):
        return {}, "Pedido inválido."
    values = {}
    if "color_picker_style" in req:
        style = str(req.get("color_picker_style") or "").strip().lower()
        if style not in COLOR_PICKER_STYLES:
            return {}, "Estilo de seletor de cor inválido."
        values["color_picker_style"] = style
    if "custom_colors" in req:
        raw = req.get("custom_colors")
        if not isinstance(raw, list):
            return {}, "Cores personalizadas inválidas (esperado lista)."
        colors = []
        for item in raw:
            hexv = str(item or "").strip().lower()
            if not re.fullmatch(r"#[0-9a-f]{6}", hexv):
                return {}, "Cor personalizada inválida (esperado #rrggbb)."
            if hexv not in colors:
                colors.append(hexv)
            if len(colors) > CUSTOM_COLORS_MAX:
                return {}, f"Cores personalizadas demais (máximo {CUSTOM_COLORS_MAX})."
        values["custom_colors"] = colors
    return values, ""


UI_FILES = {"studio.css": "text/css; charset=utf-8", "studio.js": "application/javascript; charset=utf-8",
            "color_picker.js": "application/javascript; charset=utf-8",
            "a11y_focus.js": "application/javascript; charset=utf-8",
            "guide_3d_models.js": "application/javascript; charset=utf-8",
            "models/bust_anatomical.js": "application/javascript; charset=utf-8",
            "models/bust_lowpoly.js": "application/javascript; charset=utf-8",
            "models/mannequin_anatomical.js": "application/javascript; charset=utf-8",
            "models/mannequin_lowpoly.js": "application/javascript; charset=utf-8",
            "models/hand_anatomical.js": "application/javascript; charset=utf-8",
            "guide_3d.js": "application/javascript; charset=utf-8",
            "model3d_studio.js": "application/javascript; charset=utf-8",
            "mesh_tools.js": "application/javascript; charset=utf-8",
            "text_art.js": "application/javascript; charset=utf-8",
            "brush_engine.js": "application/javascript; charset=utf-8",
            "fonts.js": "application/javascript; charset=utf-8",
            "updater.js": "application/javascript; charset=utf-8",
            "lazy_editors.js": "application/javascript; charset=utf-8",
            "progress.js": "application/javascript; charset=utf-8",
            "icon_pack.js": "application/javascript; charset=utf-8",
            "pixel_editor.js": "application/javascript; charset=utf-8",
            "spritesheet_studio.js": "application/javascript; charset=utf-8",
            "lore_studio.js": "application/javascript; charset=utf-8",
            "srt_tools.js": "application/javascript; charset=utf-8",
            "doc_editor.js": "application/javascript; charset=utf-8",
            "project_ide.js": "application/javascript; charset=utf-8",
            "project_transfer.js": "application/javascript; charset=utf-8",
            "video_rig2d.js": "application/javascript; charset=utf-8",
            "vtuber_mask.js": "application/javascript; charset=utf-8",
            "lizandra_png.js": "application/javascript; charset=utf-8",
            "video_morph.js": "application/javascript; charset=utf-8",
            "video_studio.js": "application/javascript; charset=utf-8",
            # app instalável (PWA): manifesto, service worker e ícones
            "manifest.webmanifest": "application/manifest+json; charset=utf-8",
            "sw.js": "application/javascript; charset=utf-8", "icon-192.png": "image/png", "icon-512.png": "image/png",
            "icon-maskable-512.png": "image/png", "apple-touch-icon.png": "image/png",
            "biazzitech_logo.jpg": "image/jpeg"}
ROOT_UI_FILES = {"/manifest.webmanifest": "manifest.webmanifest", "/sw.js": "sw.js",
                 "/apple-touch-icon.png": "apple-touch-icon.png", "/favicon.ico": "icon-192.png"}


def _ui_candidates(rel):
    script_dir = os.path.dirname(os.path.abspath(__file__))
    home = os.environ.get("USERPROFILE") or os.environ.get("HOME") or os.path.expanduser("~")
    return [
        os.path.join(script_dir, rel),
        os.path.join(getattr(sys, "_MEIPASS", script_dir), rel),  # dentro do .exe
        os.path.join(home, ".biazzitech", "app", rel),
        os.path.join(home, ".gemini", "antigravity", "scripts", rel),
    ]


def get_ui_file(rel):
    """Lê um arquivo do painel (studio_ui.html ou ui/<arquivo>); None se não achar."""
    for p in _ui_candidates(rel):
        if os.path.isfile(p):
            with open(p, "rb") as f:
                return f.read()
    return None


def is_release_build() -> bool:
    """True quando o Studio está rodando como versão de release (1.11.0, patch v1.10.20).

    Não existe nenhuma flag de release no código até aqui — o que distingue
    um release de um dev é o artefato: o .exe publicado é congelado pelo
    PyInstaller (``sys.frozen == True``, mesmo sinal já usado em
    auto_update.py, biazzitech_studio.py e file_assoc.py) e o .deb é
    lançado com ``BIAZZITECH_RELEASE=1`` (ver o LAUNCHER em build_deb.py).
    A variável de ambiente ganha do frozen nos dois sentidos, para o
    Fausto poder testar o comportamento de release rodando do fonte
    (``BIAZZITECH_RELEASE=1``) ou, se precisar, forçar o de dev num .exe
    (``BIAZZITECH_RELEASE=0``). Valores aceitos: 1/true/sim/yes/on e
    0/false/não/no/off; qualquer outro valor cai no frozen.
    """
    env = (os.environ.get("BIAZZITECH_RELEASE") or "").strip().lower()
    if env in ("1", "true", "sim", "yes", "on"):
        return True
    if env in ("0", "false", "nao", "não", "no", "off"):
        return False
    return bool(getattr(sys, "frozen", False))


def get_ui_html() -> bytes:
    html = get_ui_file("studio_ui.html") or b"<h1>studio_ui.html nao encontrado</h1>"
    # O painel precisa saber se é release antes de qualquer JS rodar: o
    # modo expandido da ribbon é desativado no release (patch v1.10.20) e
    # o JS lê window.BT_RELEASE na carga (ver btIsReleaseBuild em
    # ui/studio.js). Sem a injeção (ex.: HTML aberto por outro servidor),
    # window.BT_RELEASE fica undefined e o JS trata como dev.
    flag = b"<script>window.BT_RELEASE = %s;</script>\n" % (b"true" if is_release_build() else b"false")
    if b"</head>" in html:
        return html.replace(b"</head>", flag + b"</head>", 1)
    return flag + html


def get_output_images_dir() -> str:
    # Uma pasta só para todas as cópias do servidor (Sidecar, atalho, .exe): <pasta de dados>/imagens
    out_dir = os.environ.get("BIAZZITECH_IMAGES") or os.path.join(router.data_dir(), "imagens")
    os.makedirs(out_dir, exist_ok=True)
    return out_dir


def get_default_models3d_dir() -> str:
    return os.path.join(router.data_dir(), "models3d")


# ---------------- Fontes: do sistema (Windows, Linux, Android/Termux, macOS) e importadas ----------------
FONT_EXTS = {".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2"}
MAX_FONT_BYTES = 15 * 1024 * 1024
_system_fonts_cache = {"t": 0.0, "items": []}


def get_user_fonts_dir() -> str:
    return os.path.join(router.data_dir(), "fonts")


def _system_font_dirs() -> list:
    home = os.path.expanduser("~")
    dirs = []
    if os.name == "nt":
        dirs.append(os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts"))
        if os.environ.get("LOCALAPPDATA"):
            dirs.append(os.path.join(os.environ["LOCALAPPDATA"], "Microsoft", "Windows", "Fonts"))
    else:
        prefix = os.environ.get("PREFIX", "")  # Termux
        if prefix:
            dirs.append(os.path.join(prefix, "share", "fonts"))
        dirs += ["/system/fonts", "/usr/share/fonts", "/usr/local/share/fonts",
                 os.path.join(home, ".fonts"), os.path.join(home, ".local", "share", "fonts"),
                 "/Library/Fonts", "/System/Library/Fonts", os.path.join(home, "Library", "Fonts")]
    seen, out = set(), []
    for d in dirs:
        a = os.path.abspath(d)
        if a not in seen and os.path.isdir(a):
            seen.add(a)
            out.append(a)
    return out


def font_family_name(data: bytes) -> tuple:
    """Lê família e estilo da tabela 'name' de um TTF/OTF. Devolve (familia, estilo) ou ('', '')."""
    try:
        if len(data) < 12 or data[:4] in (b"wOFF", b"wOF2", b"ttcf"):
            return "", ""
        num_tables = struct.unpack(">H", data[4:6])[0]
        name_off = None
        for i in range(num_tables):
            rec = data[12 + i * 16: 28 + i * 16]
            if rec[:4] == b"name":
                name_off = struct.unpack(">I", rec[8:12])[0]
                break
        if name_off is None:
            return "", ""
        _, count, str_off = struct.unpack(">HHH", data[name_off:name_off + 6])
        found = {}
        for i in range(count):
            r = data[name_off + 6 + i * 12: name_off + 18 + i * 12]
            plat, enc, lang, nid, ln, off = struct.unpack(">HHHHHH", r)
            if nid not in (1, 2, 16, 17):
                continue
            raw = data[name_off + str_off + off: name_off + str_off + off + ln]
            if plat == 3 or plat == 0:
                txt = raw.decode("utf-16-be", "ignore")
                score = 3 if (plat == 3 and lang in (0x409, 0x416)) else 2
            elif plat == 1:
                txt = raw.decode("mac_roman", "ignore")
                score = 1
            else:
                continue
            txt = txt.strip()
            if txt and score > found.get(nid, (0, ""))[0]:
                found[nid] = (score, txt)
        fam = (found.get(16) or found.get(1) or (0, ""))[1]
        sty = (found.get(17) or found.get(2) or (0, ""))[1]
        return fam[:80], sty[:40]
    except Exception:
        return "", ""


def list_system_fonts(force: bool = False) -> list:
    """Famílias de fonte instaladas (uma por família, preferindo o estilo Regular). Cache de 10 min."""
    if not force and _system_fonts_cache["items"] and time.time() - _system_fonts_cache["t"] < 600:
        return _system_fonts_cache["items"]
    fams = {}
    n = 0
    for base in _system_font_dirs():
        for dirpath, _dirs, files in os.walk(base):
            for fn in files:
                ext = os.path.splitext(fn)[1].lower()
                if ext not in (".ttf", ".otf"):
                    continue
                n += 1
                if n > 4000:
                    break
                path = os.path.join(dirpath, fn)
                try:
                    if os.path.getsize(path) > MAX_FONT_BYTES:
                        continue
                    with open(path, "rb") as f:
                        head = f.read(MAX_FONT_BYTES)
                except OSError:
                    continue
                fam, sty = font_family_name(head)
                if not fam:
                    continue
                regular = sty.lower() in ("regular", "normal", "book", "roman", "")
                cur = fams.get(fam)
                if cur is None or (regular and not cur["regular"]):
                    fams[fam] = {"family": fam, "path": path, "regular": regular}
    items = sorted(fams.values(), key=lambda x: x["family"].lower())
    for i, it in enumerate(items):
        it["id"] = f"sys{i}"
    _system_fonts_cache.update(t=time.time(), items=items)
    return items


def list_user_fonts() -> list:
    d = get_user_fonts_dir()
    out = []
    if not os.path.isdir(d):
        return out
    for fn in sorted(os.listdir(d)):
        ext = os.path.splitext(fn)[1].lower()
        if ext not in FONT_EXTS:
            continue
        path = os.path.join(d, fn)
        fam = ""
        try:
            with open(path, "rb") as f:
                fam, _ = font_family_name(f.read(MAX_FONT_BYTES))
        except OSError:
            continue
        out.append({"id": "usr:" + fn, "family": fam or os.path.splitext(fn)[0], "file": fn})
    return out


def resolve_font_file(fid: str):
    """id -> (caminho, content-type). Só aceita fontes listadas (nunca um caminho qualquer)."""
    if fid.startswith("usr:"):
        fn = os.path.basename(fid[4:])
        ext = os.path.splitext(fn)[1].lower()
        path = os.path.join(get_user_fonts_dir(), fn)
        if ext in FONT_EXTS and os.path.isfile(path):
            return path, FONT_EXTS[ext]
        return None, None
    for it in list_system_fonts():
        if it["id"] == fid:
            return it["path"], FONT_EXTS.get(os.path.splitext(it["path"])[1].lower(), "font/ttf")
    return None, None


def _pdf_font_faces(families) -> str:
    """@font-face embutido (data:) para o PDF fiel: fontes importadas no app sempre; fontes do sistema
    só no Android/Termux, onde o Chromium não enxerga /system/fonts. Nos outros sistemas o navegador
    já usa as fontes instaladas (com negrito/itálico de verdade)."""
    want = {str(f).strip().strip("'\"").lower() for f in (families or [])[:60] if str(f).strip()}
    if not want:
        return ""
    found = {}
    for it in list_user_fonts():
        fam = (it.get("family") or "").lower()
        if fam in want and fam not in found:
            found[fam] = (it["family"], os.path.join(get_user_fonts_dir(), it["file"]))
    if doc_editor._is_termux():
        for it in list_system_fonts():
            fam = (it.get("family") or "").lower()
            if fam in want and fam not in found and it.get("path"):
                found[fam] = (it["family"], it["path"])
    out = []
    for fam, path in found.values():
        try:
            with open(path, "rb") as f:
                raw = f.read(MAX_FONT_BYTES + 1)
        except OSError:
            continue
        if len(raw) > MAX_FONT_BYTES:
            continue
        ctype = FONT_EXTS.get(os.path.splitext(path)[1].lower(), "font/ttf")
        safe = fam.replace("\\", "").replace('"', "")
        out.append('@font-face { font-family: "' + safe + '"; src: url(data:' + ctype + ';base64,'
                   + base64.b64encode(raw).decode("ascii") + '); }')
    return "\n".join(out)


def import_user_font(name: str, data_url: str) -> dict:
    fn = os.path.basename(str(name or "")).strip()
    stem, ext = os.path.splitext(fn)
    ext = ext.lower()
    if ext not in FONT_EXTS:
        raise ValueError("Use um arquivo de fonte .ttf, .otf, .woff ou .woff2.")
    stem = re.sub(r"[^A-Za-z0-9_\- ]+", "_", stem).strip()[:60] or "fonte"
    raw = base64.b64decode(str(data_url or "").split(",", 1)[-1], validate=False)
    if not raw or len(raw) > MAX_FONT_BYTES:
        raise ValueError("Fonte vazia ou grande demais (máx. 15 MB).")
    if raw[:4] not in (bytes((0, 1, 0, 0)), b"OTTO", b"true", b"wOFF", b"wOF2"):
        raise ValueError("O arquivo não parece ser uma fonte válida.")
    d = get_user_fonts_dir()
    os.makedirs(d, exist_ok=True)
    final = stem + ext
    k = 2
    while os.path.exists(os.path.join(d, final)):
        final = f"{stem}_{k}{ext}"
        k += 1
    with open(os.path.join(d, final), "wb") as f:
        f.write(raw)
    fam, _ = font_family_name(raw)
    return {"id": "usr:" + final, "family": fam or stem, "file": final}


# ---------------- Biblioteca de pontas de pincel (compartilhada pelos editores) ----------------
BRUSH_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")
MAX_BRUSH_PNG = 3 * 1024 * 1024


def get_brushes_dir() -> str:
    return os.path.join(router.data_dir(), "brushes")


def list_brushes() -> list:
    """Pontas salvas: <id>.png (+ <id>.json opcional com nome e ajustes). PNG solto na pasta também vale."""
    d = get_brushes_dir()
    out = []
    if not os.path.isdir(d):
        return out
    for fn in sorted(os.listdir(d)):
        stem, ext = os.path.splitext(fn)
        if ext.lower() != ".png" or not BRUSH_ID_RE.fullmatch(stem):
            continue
        path = os.path.join(d, fn)
        try:
            if os.path.getsize(path) > MAX_BRUSH_PNG:
                continue
            with open(path, "rb") as f:
                png = f.read()
        except OSError:
            continue
        meta = {}
        try:
            with open(os.path.join(d, stem + ".json"), encoding="utf-8") as f:
                meta = json.load(f) or {}
        except Exception:
            meta = {}
        out.append({
            "id": stem,
            "name": str(meta.get("name") or stem)[:60],
            "cfg": meta.get("cfg") if isinstance(meta.get("cfg"), dict) else {},
            "png": "data:image/png;base64," + base64.b64encode(png).decode("ascii"),
        })
    return out


def save_brush(req: dict) -> dict:
    bid = str(req.get("id") or "").strip()
    if not BRUSH_ID_RE.fullmatch(bid):
        raise ValueError("Identificador de ponta inválido.")
    d = get_brushes_dir()
    os.makedirs(d, exist_ok=True)
    png_url = str(req.get("png") or "")
    if png_url:
        if not png_url.startswith("data:image/png;base64,"):
            raise ValueError("A ponta precisa ser um PNG.")
        data = base64.b64decode(png_url.split(",", 1)[1], validate=False)
        if len(data) > MAX_BRUSH_PNG or data[:4] != bytes((0x89, 0x50, 0x4E, 0x47)):
            raise ValueError("PNG inválido ou grande demais (máx. 3 MB).")
        with open(os.path.join(d, bid + ".png"), "wb") as f:
            f.write(data)
    elif not os.path.isfile(os.path.join(d, bid + ".png")):
        raise ValueError("Ponta não encontrada.")
    cfg = req.get("cfg") if isinstance(req.get("cfg"), dict) else {}
    meta = {"name": str(req.get("name") or bid)[:60], "cfg": cfg}
    with open(os.path.join(d, bid + ".json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False)
    return {"id": bid, **meta}


def delete_brush(bid: str) -> bool:
    if not BRUSH_ID_RE.fullmatch(bid or ""):
        return False
    d = get_brushes_dir()
    found = False
    for ext in (".png", ".json"):
        path = os.path.join(d, bid + ext)
        if os.path.isfile(path):
            os.remove(path)
            found = True
    return found


# ---------------- Biblioteca de retículas/padrões do usuário (complemento 3.1) ----------------
# Espelha a biblioteca de pontas (pasta do usuário no servidor +
# reserva localStorage no cliente), mas separada: padrão é imagem em
# cores repetida como tile, não máscara de pincel — misturar poluiria
# a biblioteca de pontas. Sem asset embutido: só o que o usuário sobe.
PATTERN_ID_RE = BRUSH_ID_RE
MAX_PATTERN_PNG = 512 * 1024
MAX_PATTERN_SIDE = 512
MAX_PATTERNS = 200


def get_patterns_dir() -> str:
    return os.path.join(router.data_dir(), "patterns")


def _png_dimensions(data: bytes):
    """(w, h) do IHDR de um PNG; None se não for PNG íntegro o bastante."""
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        return None
    w, h = struct.unpack(">II", data[16:24])
    return (w, h) if w > 0 and h > 0 else None


def list_patterns() -> list:
    """Padrões salvos: <id>.png (+ <id>.json com nome). PNG solto vale."""
    d = get_patterns_dir()
    out = []
    if not os.path.isdir(d):
        return out
    for fn in sorted(os.listdir(d)):
        if len(out) >= MAX_PATTERNS:
            break
        stem, ext = os.path.splitext(fn)
        if ext.lower() != ".png" or not PATTERN_ID_RE.fullmatch(stem):
            continue
        path = os.path.join(d, fn)
        try:
            if os.path.getsize(path) > MAX_PATTERN_PNG:
                continue
            with open(path, "rb") as f:
                png = f.read()
        except OSError:
            continue
        dims = _png_dimensions(png)
        if not dims or max(dims) > MAX_PATTERN_SIDE:
            continue
        meta = {}
        try:
            with open(os.path.join(d, stem + ".json"), encoding="utf-8") as f:
                meta = json.load(f) or {}
        except Exception:
            meta = {}
        out.append({
            "id": stem,
            "name": str(meta.get("name") or stem)[:60],
            "w": dims[0], "h": dims[1],
            "png": "data:image/png;base64," + base64.b64encode(png).decode("ascii"),
        })
    return out


def save_pattern(req: dict) -> dict:
    pid = str(req.get("id") or "").strip()
    if not PATTERN_ID_RE.fullmatch(pid):
        raise ValueError("Identificador de padrão inválido.")
    d = get_patterns_dir()
    os.makedirs(d, exist_ok=True)
    png_url = str(req.get("png") or "")
    if png_url:
        if not png_url.startswith("data:image/png;base64,"):
            raise ValueError("O padrão precisa ser um PNG.")
        try:
            data = base64.b64decode(png_url.split(",", 1)[1], validate=True)
        except Exception:
            raise ValueError("PNG do padrão inválido.")
        dims = _png_dimensions(data)
        if len(data) > MAX_PATTERN_PNG or not dims or max(dims) > MAX_PATTERN_SIDE:
            raise ValueError("Padrão grande demais (máx. 512×512 px e 512 KB; o editor reduz ao importar).")
        existing = [f for f in os.listdir(d) if f.lower().endswith(".png")]
        if pid + ".png" not in existing and len(existing) >= MAX_PATTERNS:
            raise ValueError(f"Biblioteca de padrões cheia (máx. {MAX_PATTERNS}). Exclua algum antes.")
        with open(os.path.join(d, pid + ".png"), "wb") as f:
            f.write(data)
    elif not os.path.isfile(os.path.join(d, pid + ".png")):
        raise ValueError("Padrão não encontrado.")
    else:
        with open(os.path.join(d, pid + ".png"), "rb") as f:
            dims = _png_dimensions(f.read()) or (0, 0)
    meta = {"name": str(req.get("name") or pid)[:60]}
    with open(os.path.join(d, pid + ".json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False)
    return {"id": pid, **meta, "w": dims[0], "h": dims[1]}


def delete_pattern(pid: str) -> bool:
    if not PATTERN_ID_RE.fullmatch(pid or ""):
        return False
    d = get_patterns_dir()
    found = False
    for ext in (".png", ".json"):
        path = os.path.join(d, pid + ext)
        if os.path.isfile(path):
            os.remove(path)
            found = True
    return found


# ---------------- Objeto inteligente / camada vinculada (Fase 4.3) ----------------
# Fonte externa de uma camada kind:'linked': imagem da Galeria,
# arquivo de projeto/obra ou página de .btpic. O endpoint
# /api/linked-source devolve meta (assinatura p/ detectar mudança +
# lista de páginas) ou o conteúdo (data_url raster, ou payload da
# página do .btpic p/ o cliente achatar com o compositor dele —
# transparência/máscara/ajuste iguais ao palco, sem decodificar PNG
# no servidor). Segurança: galeria passa por resolve_output_image +
# dono; projeto só dentro das raízes vinculadas visíveis
# (lore_universe.linked_source_allowed) e só local/admin, como os
# demais arquivos do servidor. Tetos duros abaixo; fonte fora deles
# vira estado quebrado com caminho no editor, nunca some.
LINKED_SOURCE_MAX_BYTES = 64 * 1024 * 1024
LINKED_RASTER_MIME = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp",
    ".svg": "image/svg+xml", ".avif": "image/avif",
    ".ico": "image/x-icon",
}
LINKED_MERGED_EXTS = (".psd", ".psb", ".ora", ".kra", ".xcf", ".lip",
                      ".tif", ".tiff", ".tga")


def _linked_stamp(paths) -> str:
    """Assinatura da fonte: mtime_ns:tamanho de cada arquivo envolvido
    (galeria com .btpic anexo assina os dois). Mudou qualquer um, a
    assinatura muda e o editor avisa/atualiza."""
    parts = []
    for p in paths:
        try:
            st = os.stat(p)
            parts.append(f"{st.st_mtime_ns}:{st.st_size}")
        except OSError:
            parts.append("ausente")
    return ";".join(parts)


def _linked_btpic_pages(doc):
    """[(meta, payload)] das páginas de um .btpic v2 (ou v1 = 1 página)."""
    if not isinstance(doc, dict):
        raise ValueError("Arquivo .btpic inválido (não é um objeto).")
    if isinstance(doc.get("pages"), list) and doc["pages"]:
        out = []
        for i, p in enumerate(doc["pages"][:200]):
            if not isinstance(p, dict) or not isinstance(p.get("layers"), list):
                raise ValueError(f"Página {i + 1} do .btpic inválida.")
            out.append(({"id": str(p.get("id") or ""), "index": i,
                         "title": str(p.get("title") or f"Página {i + 1}")[:120],
                         "w": int(p.get("w") or 0), "h": int(p.get("h") or 0)},
                        {"w": p.get("w"), "h": p.get("h"),
                         "activeLayer": p.get("activeLayer") or 0,
                         "layers": p["layers"]}))
        return out
    if isinstance(doc.get("layers"), list):
        return [({"id": "", "index": 0, "title": "Página 1",
                  "w": int(doc.get("w") or 0), "h": int(doc.get("h") or 0)},
                 {"w": doc.get("w"), "h": doc.get("h"),
                  "activeLayer": doc.get("activeLayer") or 0,
                  "layers": doc["layers"]})]
    raise ValueError("Arquivo .btpic inválido (sem páginas/camadas).")


def linked_source_payload(path, page_ref="", meta_only=False,
                          stamp_paths=None, display_name=""):
    """Conteúdo/meta de uma fonte vinculada já autorizada e resolvida.

    Levanta FileNotFoundError (fonte movida/apagada) ou ValueError
    (formato/teto) com mensagem pronta para o estado quebrado."""
    if not path or not os.path.isfile(path):
        raise FileNotFoundError("Fonte não encontrada no disco.")
    size = os.path.getsize(path)
    if size > LINKED_SOURCE_MAX_BYTES:
        raise ValueError(
            f"Fonte grande demais para vincular ({size // 1048576} MB; "
            f"teto {LINKED_SOURCE_MAX_BYTES // 1048576} MB).")
    ext = os.path.splitext(path)[1].lower()
    out = {"ok": True, "name": display_name or os.path.basename(path),
           "ext": ext, "size": size,
           "stamp": _linked_stamp(stamp_paths or [path]),
           "pages": [], "page": None, "srcW": 0, "srcH": 0}
    if ext == ".btpic":
        with open(path, "rb") as f:
            raw = f.read()
        try:
            doc = json.loads(raw.decode("utf-8"))
        except Exception:
            raise ValueError("Arquivo .btpic ilegível (JSON inválido).")
        pages = _linked_btpic_pages(doc)
        out["pages"] = [m for m, _ in pages]
        chosen = None
        ref = str(page_ref or "")
        for meta, payload in pages:
            if ref and (ref == meta["id"] or ref == str(meta["index"])):
                chosen = (meta, payload)
                break
        if chosen is None:
            active = doc.get("activePage") if isinstance(doc, dict) else 0
            idx = active if isinstance(active, int) and \
                0 <= active < len(pages) else 0
            chosen = pages[idx]
        out["page"] = chosen[0]
        out["srcW"], out["srcH"] = chosen[0]["w"], chosen[0]["h"]
        out["kind"] = "btpic-page"
        if not meta_only:
            out["payload"] = chosen[1]
        return out
    if ext in LINKED_RASTER_MIME:
        out["kind"] = "image"
        if meta_only:
            with open(path, "rb") as f:
                head = f.read(262144)
            out["srcW"], out["srcH"] = _image_dimensions(head)
            return out
        with open(path, "rb") as f:
            raw = f.read()
        out["srcW"], out["srcH"] = _image_dimensions(raw)
        out["data_url"] = (f"data:{LINKED_RASTER_MIME[ext]};base64," +
                           base64.b64encode(raw).decode("ascii"))
        return out
    if ext in LINKED_MERGED_EXTS:
        # Formatos com composite: a fonte é a imagem mesclada (como a
        # prévia/abertura já fazem); editar a fonte nesses formatos
        # continua no programa de origem e a mudança é detectada.
        out["kind"] = "image"
        out["merged"] = True
        if meta_only:
            return out
        with open(path, "rb") as f:
            raw = f.read()
        png = None
        if ext in (".psd", ".psb"):
            w, h, png = _decode_psd_merged_png(raw)
            out["srcW"], out["srcH"] = w, h
        elif ext in (".ora", ".kra"):
            png = thumb_preview.container_merged_png(raw)
        elif ext == ".xcf":
            png = thumb_preview.xcf_png(raw)
        elif ext == ".lip":
            png = thumb_preview.lip_preview_png(raw)
        else:  # tif/tga: reamostra com Pillow se houver (variante completa)
            shrunk = thumb_preview._shrink(raw, (4096, 4096))
            png = shrunk[0] if shrunk else None
        if not png:
            raise ValueError(
                f"{ext} sem imagem mesclada legível para vincular"
                + (" (pede o Pillow da variante completa)."
                   if ext in (".tif", ".tiff", ".tga") else "."))
        if not out["srcW"]:
            out["srcW"], out["srcH"] = _image_dimensions(png)
        out["data_url"] = ("data:image/png;base64," +
                           base64.b64encode(png).decode("ascii"))
        return out
    raise ValueError(f"Formato não vinculável como objeto inteligente: {ext or '(sem extensão)'}")


def get_models3d_dir() -> str:
    env_dir = (os.environ.get("BIAZZITECH_MODELS3D") or "").strip()
    if env_dir:
        return env_dir
    try:
        custom = (conversations.get_prefs("__global__").get("models3d_dir") or "").strip()
        if custom:
            return custom
    except Exception:
        pass
    return get_default_models3d_dir()


def _valid_model_filename(name: str) -> bool:
    if not name or "/" in name or "\\" in name or ".." in name:
        return False
    if name.startswith("_") or name.startswith("."):
        return False
    low = name.lower()
    return low.endswith(".js") or low.endswith(".json")


def list_guide3d_models() -> dict:
    """Lista modelos 3D embutidos (ui/models) e externos (pasta configurável)."""
    found = {}
    for base in _ui_candidates(os.path.join("ui", "models")):
        if os.path.isdir(base):
            for fn in sorted(os.listdir(base)):
                if _valid_model_filename(fn) and os.path.isfile(os.path.join(base, fn)):
                    found[fn] = {
                        "name": fn,
                        "url": f"/ui/models/{urllib.parse.quote(fn)}",
                        "source": "builtin",
                        "format": "json" if fn.lower().endswith(".json") else "js",
                    }
    ext_dir = get_models3d_dir()
    if ext_dir and os.path.isdir(ext_dir):
        for fn in sorted(os.listdir(ext_dir)):
            if _valid_model_filename(fn) and os.path.isfile(os.path.join(ext_dir, fn)):
                found[fn] = {
                    "name": fn,
                    "url": f"/ui/models/{urllib.parse.quote(fn)}",
                    "source": "custom",
                    "format": "json" if fn.lower().endswith(".json") else "js",
                }
    return {"dir": ext_dir, "default_dir": get_default_models3d_dir(), "models": list(found.values())}


def read_guide3d_model(filename: str):
    """Lê um modelo 3D (prioriza a pasta externa configurada, depois os embutidos)."""
    fn = os.path.basename(filename or "")
    if not _valid_model_filename(fn):
        return None, None
    ext_dir = get_models3d_dir()
    candidates = []
    if ext_dir:
        candidates.append(os.path.join(ext_dir, fn))
    for base in _ui_candidates(os.path.join("ui", "models")):
        candidates.append(os.path.join(base, fn))
    for p in candidates:
        if os.path.isfile(p):
            with open(p, "rb") as f:
                ctype = "application/json; charset=utf-8" if fn.lower().endswith(".json") else "application/javascript; charset=utf-8"
                return f.read(), ctype
    return None, None


IMAGE_NAME_RE = re.compile(r"^[\w.-]+\.(png|jpe?g|webp|gif)$", re.IGNORECASE)
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
               ".gif": "image/gif"}
_gallery_lock = threading.RLock()


def resolve_output_image(name) -> str:
    """Caminho de uma imagem gerada, aceitando SÓ nomes simples dentro da pasta output/imagens."""
    if not isinstance(name, str) or not IMAGE_NAME_RE.match(name):
        return None
    base = os.path.realpath(get_output_images_dir())
    path = os.path.realpath(os.path.join(base, name))
    if os.path.dirname(path) != base or not os.path.isfile(path):
        return None
    return path


def sidecar_json_path(img_path: str) -> str:
    """Caminho do .json anexo de uma imagem (mesmo nome-base na mesma pasta)."""
    return os.path.splitext(img_path)[0] + ".json"


def sidecar_btpic_path(img_path: str) -> str:
    """Caminho do projeto editável .btpic (camadas) anexo de uma imagem da galeria."""
    return os.path.splitext(img_path)[0] + ".btpic"


def write_btpic_sidecar(img_path: str, btpic) -> bool:
    """Grava (ou remove, se btpic vier vazio) o .btpic anexo. Devolve True se ficou gravado."""
    bp = sidecar_btpic_path(img_path)
    if not btpic:
        if os.path.isfile(bp):
            try:
                os.remove(bp)
            except OSError:
                pass
        return False
    text = btpic if isinstance(btpic, str) else json.dumps(btpic, ensure_ascii=False)
    if len(text) > 120 * 1024 * 1024:
        raise ValueError("Projeto .btpic muito grande.")
    tmp = f"{bp}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, bp)
    return True


_btpic_png_failed = {}  # caminho do .btpic -> mtime da última tentativa sem PNG gerado


def _png_chunk(tag: bytes, cdata: bytes) -> bytes:
    import zlib
    return struct.pack(">I", len(cdata)) + tag + cdata + struct.pack(">I", zlib.crc32(tag + cdata) & 0xFFFFFFFF)


def _encode_png_rgba(w: int, h: int, rgba) -> bytes:
    """Codifica pixels RGBA 8-bit (bytes/bytearray, w*h*4) como PNG, só com a biblioteca padrão."""
    import zlib
    stride = w * 4
    raw = bytearray((stride + 1) * h)
    for y in range(h):
        o = y * (stride + 1)
        raw[o] = 0  # filtro PNG None
        raw[o + 1:o + 1 + stride] = rgba[y * stride:(y + 1) * stride]
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr)
            + _png_chunk(b"IDAT", zlib.compress(bytes(raw), 6)) + _png_chunk(b"IEND", b""))


def _decode_png_rgba(png: bytes):
    """Decodifica PNG 8-bit (RGB/RGBA/cinza, sem entrelaçamento) para (w, h, bytearray RGBA).
    É o formato que o canvas do navegador gera em toDataURL('image/png')."""
    import zlib
    if png[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("PNG inválido")
    pos, idat, w = 8, bytearray(), 0
    while pos + 8 <= len(png):
        ln, tag = struct.unpack(">I4s", png[pos:pos + 8])
        cdata = png[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if tag == b"IHDR":
            w, h, depth, ctype, _c, _f, interlace = struct.unpack(">IIBBBBB", cdata)
        elif tag == b"IDAT":
            idat.extend(cdata)
        elif tag == b"IEND":
            break
    if not w or depth != 8 or interlace or ctype not in (0, 2, 4, 6):
        raise ValueError("PNG não suportado")
    bpp = {0: 1, 2: 3, 4: 2, 6: 4}[ctype]
    stride = w * bpp
    data = zlib.decompress(bytes(idat))
    prev = bytearray(stride)
    rows = bytearray()
    for y in range(h):
        o = y * (stride + 1)
        ft = data[o]
        cur = bytearray(data[o + 1:o + 1 + stride])
        if ft == 1:
            for i in range(bpp, stride):
                cur[i] = (cur[i] + cur[i - bpp]) & 0xFF
        elif ft == 2:
            for i in range(stride):
                cur[i] = (cur[i] + prev[i]) & 0xFF
        elif ft == 3:
            for i in range(stride):
                a = cur[i - bpp] if i >= bpp else 0
                cur[i] = (cur[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif ft == 4:
            for i in range(stride):
                a = cur[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                cur[i] = (cur[i] + pr) & 0xFF
        rows.extend(cur)
        prev = cur
    if ctype == 6:
        return w, h, rows
    n = w * h
    out = bytearray(n * 4)
    if ctype == 2:
        for k in range(3):
            out[k::4] = rows[k::3]
        out[3::4] = b"\xff" * n
    elif ctype == 0:
        for k in range(3):
            out[k::4] = rows
        out[3::4] = b"\xff" * n
    else:  # 4: cinza + alfa
        for k in range(3):
            out[k::4] = rows[0::2]
        out[3::4] = rows[1::2]
    return w, h, out


def _png_from_btpic(btpic_path: str) -> bytes:
    """Gera o PNG da galeria para um .btpic copiado direto para a pasta.

    Usa a prévia mesclada gravada pelo editor ('preview') quando existe. Em arquivos antigos, sem
    prévia, mescla as camadas visíveis (pastas, opacidade, referências e Guia 3D seguem as regras
    do editor). Modos de mesclagem diferentes de 'normal' e recortes de quadro são aproximados.
    """
    try:
        with open(btpic_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        pm = re.match(r"^data:image/png;base64,(.+)$", data.get("preview") or "", re.S)
        if pm:
            return base64.b64decode(pm.group(1))
        layers = [l for l in (data.get("layers") or []) if isinstance(l, dict)]
        groups = {l.get("id"): l for l in layers if l.get("isGroup") and l.get("id")}
        W = int(data.get("w") or 0)
        H = int(data.get("h") or 0)
        canvas = None
        for l in layers:  # índice 0 = camada de baixo
            if l.get("isGroup") or l.get("isGuide3D"):
                continue
            grp = groups.get(l.get("groupId"))
            if l.get("visible") is False or (grp and grp.get("visible") is False):
                continue
            if l.get("isRef") or (grp and grp.get("isRef")):
                continue
            m = re.match(r"^data:image/png;base64,(.+)$", l.get("data_url") or "", re.S)
            if not m:
                continue
            lw, lh, px = _decode_png_rgba(base64.b64decode(m.group(1)))
            op = float(l.get("opacity", 1) if l.get("opacity") is not None else 1)
            if grp:
                op *= float(grp.get("opacity", 1) if grp.get("opacity") is not None else 1)
            op = max(0.0, min(1.0, op))
            if op <= 0:
                continue
            if canvas is None:
                if W <= 0 or H <= 0:
                    W, H = lw, lh
                canvas = bytearray(W * H * 4)
            cw, ch = min(W, lw), min(H, lh)
            for y in range(ch):
                so, do = y * lw * 4, y * W * 4
                for x in range(cw):
                    s = so + x * 4
                    sa = px[s + 3]
                    if not sa:
                        continue
                    a = sa * op / 255.0
                    d = do + x * 4
                    if a >= 0.999:
                        canvas[d:d + 4] = px[s:s + 4]
                        continue
                    da = canvas[d + 3] / 255.0
                    oa = a + da * (1 - a)
                    if oa <= 0:
                        continue
                    for k in range(3):
                        canvas[d + k] = int((px[s + k] * a + canvas[d + k] * da * (1 - a)) / oa + 0.5)
                    canvas[d + 3] = int(oa * 255 + 0.5)
        if canvas is not None:
            return _encode_png_rgba(W, H, canvas)
    except Exception:
        pass
    return b""


def _decode_psd_merged_png(psd_bytes: bytes):
    """Imagem mesclada do PSD/PSB -> (w, h, PNG). Modos cinza/indexed/CMYK/Lab,
    1/8/16/32 bits, raw/RLE/ZIP — ver psd_decode.py (só stdlib)."""
    return psd_decode.decode_psd_png(psd_bytes)


def _psd_layered_btpic(psd_bytes: bytes):
    """PSD/PSB em camadas -> (btpic v1 dict, warnings) ou (None, warnings)
    se não houver camadas legíveis (quem chama cai para o composite).
    Cada camada vira PNG data_url no tamanho cheio do canvas (offset já
    aplicado), no mesmo formato que o Editor de Imagens carrega."""
    try:
        doc = psd_decode.decode_psd_layers(psd_bytes)
    except Exception as e:
        return None, [f"Camadas do PSD ilegíveis ({e}); aberto mesclado."]
    w, h = doc["width"], doc["height"]
    layers = []
    for i, lyr in enumerate(doc["layers"]):
        item = {
            "id": f"psd{i + 1}",
            "name": lyr["name"],
            "visible": bool(lyr["visible"]),
            "opacity": lyr["opacity"],
            "blend": lyr["blend"],
            **({"fillOpacity": lyr["fill_opacity"]}
               if lyr.get("fill_opacity") is not None else {}),
            **({"blendIf": lyr["blend_if"]}
               if lyr.get("blend_if") else {}),
            **({"groupMode": lyr["group_mode"]}
               if lyr.get("group_mode") else {}),
            "isGroup": bool(lyr["is_group"]),
            "groupId": (f"psd{lyr['group_index'] + 1}"
                        if lyr.get("group_index") is not None else None),
            "collapsed": bool(lyr["collapsed"]),
            "textData": lyr.get("text_data"),
            "psdText": lyr.get("psd_text"),
            "clipToBelow": bool(lyr.get("clip_to_below")),
            "maskEnabled": bool(lyr.get("mask_enabled", True)),
            "mask_data_url": None,
            "kind": ("adjustment" if lyr.get("adjustment") else None),
            "adjustment": lyr.get("adjustment"),
            "data_url": "",
        }
        if lyr.get("mask") is not None and not lyr["is_group"]:
            gray = lyr["mask"]
            rgba_mask = bytearray(w * h * 4)
            for i, v in enumerate(gray[:w * h]):
                rgba_mask[i * 4:i * 4 + 4] = bytes((v, v, v, 255))
            png = psd_decode.encode_png_rgba(w, h, bytes(rgba_mask))
            item["mask_data_url"] = ("data:image/png;base64,"
                                     + base64.b64encode(png).decode("ascii"))
        if (not lyr["is_group"] and lyr.get("rgba") is not None
                and not lyr.get("adjustment")):
            png = psd_decode.encode_png_rgba(w, h, bytes(lyr["rgba"]))
            item["data_url"] = ("data:image/png;base64,"
                                + base64.b64encode(png).decode("ascii"))
        layers.append(item)
    active = max((i for i, l in enumerate(layers) if not l["isGroup"]),
                 default=0)
    btpic = {"format": "biazzitech-pic-v1", "w": w, "h": h,
             "activeLayer": active, "layers": layers}
    return btpic, doc["warnings"]


def _image_dimensions(data: bytes):
    """Extrai (largura, altura) de PNG, JPEG, GIF ou WEBP usando só a biblioteca padrão."""
    if not data or len(data) < 16:
        return 0, 0
    try:
        if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR" and len(data) >= 24:
            return struct.unpack(">II", data[16:24])
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", data[6:10])
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
            chunk = data[12:16]
            if chunk == b"VP8 " and len(data) >= 30:
                w, h = struct.unpack("<HH", data[26:30])
                return w & 0x3FFF, h & 0x3FFF
            if chunk == b"VP8L" and len(data) >= 25:
                b0, b1, b2, b3 = data[21:25]
                return 1 + (((b1 & 0x3F) << 8) | b0), 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
            if chunk == b"VP8X" and len(data) >= 30:
                w = 1 + int.from_bytes(data[24:27], "little")
                h = 1 + int.from_bytes(data[27:30], "little")
                return w, h
        if data[:2] == b"\xff\xd8":
            i, n = 2, len(data)
            sof_markers = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
            while i + 1 < n:
                if data[i] != 0xFF:
                    i += 1
                    continue
                while i < n and data[i] == 0xFF:
                    i += 1
                if i >= n:
                    break
                marker = data[i]
                i += 1
                if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
                    continue
                if i + 2 > n:
                    break
                seg_len = struct.unpack(">H", data[i:i + 2])[0]
                if seg_len < 2 or i + seg_len > n:
                    break
                if marker in sof_markers and seg_len >= 7:
                    h, w = struct.unpack(">HH", data[i + 3:i + 7])
                    return w, h
                i += seg_len
    except Exception:
        pass
    return 0, 0


def _infer_legacy_meta(fname: str) -> dict:
    """Infere metadados básicos para imagens antigas que já estavam em imagens/ antes do .json anexo."""
    stem = os.path.splitext(fname)[0]
    low = stem.lower()
    if low.startswith("studio_"):
        core = re.sub(r"_\d{9,}(?:_\d+)?$", "", stem[len("studio_"):])
        known = {
            "animagine": ("pollinations", "community/vendouple/animagine", {"model": "anime"}),
            "flux_1-schnell": ("pollinations", "black-forest-labs/flux.1-schnell", {"model": "flux"}),
            "flux_1_1-pro": ("pollinations", "black-forest-labs/flux.1.1-pro", {"model": "flux-pro"}),
            "flux_2-flex": ("pollinations", "black-forest-labs/flux.2-flex", {"model": "flux-flex"}),
            "z-image-turbo": ("pollinations", "tongyi-mai/z-image-turbo", {"model": "turbo"}),
        }
        if core.lower() in known:
            prov, mod, st = known[core.lower()]
            return {"provider": prov, "model": mod, "settings": st}
        return {"provider": "pollinations", "model": core or "studio", "settings": {}}
    if low.startswith("pagina"):
        return {"provider": "montagem", "model": "página montada", "settings": {}}
    if low.startswith("pixai_"):
        return {"provider": "pixai", "model": "PixAI", "settings": {}}
    for p in ("sdlocal", "pixellab", "retrodiffusion", "scenario"):
        if low.startswith(p + "_"):
            return {"provider": p, "model": "SD local" if p == "sdlocal" else p, "settings": {}}
    return {"provider": "", "model": stem, "settings": {}}


def _write_json_atomic(path: str, payload: dict):
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def _unique_output_image_path(stem: str, ext: str) -> str:
    """Garante nome-base único em imagens/ (uma imagem <-> um .json de mesmo nome-base, sem colisão)."""
    out_dir = get_output_images_dir()
    clean_stem = re.sub(r"[^\w.-]", "_", stem).strip("._")[:80] or "imagem"
    existing_stems = set()
    try:
        for entry in os.listdir(out_dir):
            if IMAGE_NAME_RE.match(entry) or (entry.lower().endswith(".json") and not entry.endswith(".tmp")):
                existing_stems.add(os.path.splitext(entry)[0].lower())
    except OSError:
        pass
    candidate = clean_stem
    n = 2
    while candidate.lower() in existing_stems:
        candidate = f"{clean_stem}_{n}"
        n += 1
    return os.path.join(out_dir, candidate + ext)


def _public_gallery_item(img_path: str, meta: dict) -> dict:
    fname = os.path.basename(img_path)
    mtime_ns = meta.get("file_mtime_ns") or 0
    return {
        "file_name": fname,
        "saved_path": img_path,
        "json_path": sidecar_json_path(img_path),
        "url": f"/imagens/{urllib.parse.quote(fname)}" + (f"?v={mtime_ns}" if mtime_ns else ""),
        "model": meta.get("model") or os.path.splitext(fname)[0],
        "provider": meta.get("provider") or "",
        "prompt": meta.get("prompt") or "",
        "negative": meta.get("negative") or "",
        "settings": meta.get("settings") if isinstance(meta.get("settings"), dict) else {},
        "width": meta.get("width") or "",
        "height": meta.get("height") or "",
        "created_at": meta.get("created_at") or 0,
        "updated_at": meta.get("updated_at") or 0,
        "modified": bool(meta.get("modified", False)),
        "owner": meta.get("owner") or "",
    }


def save_output_image(img_bytes: bytes, stem: str, ext: str, meta: dict = None) -> dict:
    """Salva uma imagem nova em imagens/ e grava seu .json anexo com os dados de criação."""
    meta = dict(meta or {})
    with _gallery_lock:
        out_path = _unique_output_image_path(stem, ext)
        tmp_img = f"{out_path}.{os.getpid()}.tmp"
        with open(tmp_img, "wb") as f:
            f.write(img_bytes)
        os.replace(tmp_img, out_path)
        st = os.stat(out_path)
        w, h = _image_dimensions(img_bytes)
        width = int(meta.get("width") or w or 0) or ""
        height = int(meta.get("height") or h or 0) or ""
        now = time.time()
        fname = os.path.basename(out_path)
        record = {
            "file_name": fname,
            "model": meta.get("model") or os.path.splitext(fname)[0],
            "provider": meta.get("provider") or "",
            "prompt": meta.get("prompt") or "",
            "negative": meta.get("negative") or "",
            "settings": meta.get("settings") if isinstance(meta.get("settings"), dict) else {},
            "width": width,
            "height": height,
            "created_at": float(meta.get("created_at") or now),
            "updated_at": now,
            "modified": False,
            "owner": meta.get("owner") or "",
            "file_size": st.st_size,
            "file_mtime_ns": st.st_mtime_ns,
            "sha256": hashlib.sha256(img_bytes).hexdigest(),
        }
        _write_json_atomic(sidecar_json_path(out_path), record)
        return _public_gallery_item(out_path, record)


def image_owner(name: str) -> str:
    """Dono gravado no .json anexo ('' = imagem antiga/sem dono: só administradores veem)."""
    path = resolve_output_image(name)
    if not path:
        return ""
    try:
        with open(sidecar_json_path(path), "r", encoding="utf-8") as f:
            return (json.load(f) or {}).get("owner") or ""
    except (OSError, ValueError):
        return ""


def delete_output_image(name: str) -> bool:
    """Remove a imagem e o seu .json anexo juntos (também limpa .json órfão se a imagem já saiu do disco)."""
    if not isinstance(name, str) or not IMAGE_NAME_RE.match(name):
        return False
    with _gallery_lock:
        base = os.path.realpath(get_output_images_dir())
        img_path = os.path.realpath(os.path.join(base, name))
        if os.path.dirname(img_path) != base:
            return False
        jpath = sidecar_json_path(img_path)
        existed = os.path.isfile(img_path)
        if existed:
            os.remove(img_path)
        for extra in (jpath, sidecar_btpic_path(img_path)):
            if os.path.isfile(extra):
                try:
                    os.remove(extra)
                except OSError:
                    pass
        return existed


def sync_output_images() -> list:
    """Sincroniza imagens/ e seus .json anexos:
    - remove qualquer .json órfão cuja imagem não exista mais;
    - cria o .json para imagens que ainda não tinham anexo (ex.: geradas antes ou via CLI);
    - atualiza o .json se a imagem foi alterada/editada no disco;
    - devolve a lista ordenada (mais recentes primeiro) para o painel."""
    with _gallery_lock:
        out_dir = get_output_images_dir()
        try:
            entries = os.listdir(out_dir)
        except OSError:
            return []

        images_by_stem = {}
        json_by_stem = {}
        btpic_by_stem = {}
        for name in entries:
            full = os.path.join(out_dir, name)
            if not os.path.isfile(full) or name.endswith(".tmp"):
                continue
            if IMAGE_NAME_RE.match(name):
                key = os.path.splitext(name)[0].lower()
                images_by_stem.setdefault(key, []).append(name)
            elif re.match(r"^[\w.-]+\.json$", name, re.IGNORECASE):
                key = os.path.splitext(name)[0].lower()
                json_by_stem[key] = name
            elif re.match(r"^[\w.-]+\.btpic$", name, re.IGNORECASE):
                key = os.path.splitext(name)[0].lower()
                btpic_by_stem[key] = name

        # 0) Se houver .btpic copiado manualmente sem imagem PNG correspondente, gera o PNG para aparecer na galeria
        for key, bpname in btpic_by_stem.items():
            if key not in images_by_stem:
                bp_full = os.path.join(out_dir, bpname)
                try:
                    bp_mtime = os.path.getmtime(bp_full)
                except OSError:
                    continue
                if _btpic_png_failed.get(bp_full) == bp_mtime:
                    continue  # já falhou e o arquivo não mudou: não relê o JSON a cada sincronização
                png_bytes = _png_from_btpic(bp_full)
                if not png_bytes:
                    _btpic_png_failed[bp_full] = bp_mtime
                    continue
                _btpic_png_failed.pop(bp_full, None)
                png_name = os.path.splitext(bpname)[0] + ".png"
                png_path = os.path.join(out_dir, png_name)
                tmp_p = f"{png_path}.{os.getpid()}.tmp"
                with open(tmp_p, "wb") as f:
                    f.write(png_bytes)
                os.replace(tmp_p, png_path)
                images_by_stem.setdefault(key, []).append(png_name)

        # 1) Remove qualquer .json órfão (sem imagem correspondente de mesmo nome-base)
        for key, jname in list(json_by_stem.items()):
            if key not in images_by_stem:
                try:
                    os.remove(os.path.join(out_dir, jname))
                except OSError:
                    pass
                json_by_stem.pop(key, None)

        # 2) Garante e atualiza o .json de cada imagem presente
        items = []
        for key, img_names in images_by_stem.items():
            jname = json_by_stem.get(key)
            existing = None
            if jname:
                try:
                    with open(os.path.join(out_dir, jname), "r", encoding="utf-8") as f:
                        loaded = json.load(f)
                    if isinstance(loaded, dict):
                        existing = loaded
                except Exception:
                    existing = None

            # Se houver mais de uma extensão com o mesmo stem manual, prioriza a do .json ou a mais nova
            chosen = img_names[0]
            if len(img_names) > 1:
                pref = existing.get("file_name") if existing else None
                if pref in img_names:
                    chosen = pref
                else:
                    chosen = max(img_names, key=lambda fn: os.path.getmtime(os.path.join(out_dir, fn)))

            img_path = os.path.join(out_dir, chosen)
            target_jpath = sidecar_json_path(img_path)
            try:
                st = os.stat(img_path)
            except OSError:
                continue

            if existing is None:
                try:
                    with open(img_path, "rb") as f:
                        raw = f.read()
                except OSError:
                    continue
                w, h = _image_dimensions(raw)
                inferred = _infer_legacy_meta(chosen)
                record = {
                    "file_name": chosen,
                    "model": inferred.get("model") or os.path.splitext(chosen)[0],
                    "provider": inferred.get("provider") or "",
                    "prompt": "",
                    "negative": "",
                    "settings": inferred.get("settings") or {},
                    "width": w or "",
                    "height": h or "",
                    "created_at": st.st_mtime,
                    "updated_at": st.st_mtime,
                    "modified": False,
                    "file_size": st.st_size,
                    "file_mtime_ns": st.st_mtime_ns,
                    "sha256": hashlib.sha256(raw).hexdigest(),
                }
                _write_json_atomic(target_jpath, record)
                if jname and os.path.normcase(os.path.join(out_dir, jname)) != os.path.normcase(target_jpath):
                    try:
                        os.remove(os.path.join(out_dir, jname))
                    except OSError:
                        pass
            else:
                record = dict(existing)
                changed_stat = (
                    record.get("file_size") != st.st_size
                    or record.get("file_mtime_ns") != st.st_mtime_ns
                    or record.get("file_name") != chosen
                )
                if changed_stat:
                    try:
                        with open(img_path, "rb") as f:
                            raw = f.read()
                    except OSError:
                        continue
                    new_hash = hashlib.sha256(raw).hexdigest()
                    content_changed = (new_hash != record.get("sha256")) or (record.get("file_name") != chosen)
                    w, h = _image_dimensions(raw)
                    record["file_name"] = chosen
                    record["file_size"] = st.st_size
                    record["file_mtime_ns"] = st.st_mtime_ns
                    record["sha256"] = new_hash
                    if w and h:
                        record["width"], record["height"] = w, h
                    elif content_changed:
                        record["width"], record["height"] = "", ""
                    if content_changed:
                        record["updated_at"] = st.st_mtime
                        record["modified"] = True
                    _write_json_atomic(target_jpath, record)
                    if jname and os.path.normcase(os.path.join(out_dir, jname)) != os.path.normcase(target_jpath):
                        try:
                            os.remove(os.path.join(out_dir, jname))
                        except OSError:
                            pass

            gitem = _public_gallery_item(img_path, record)
            gitem["has_btpic"] = os.path.isfile(sidecar_btpic_path(img_path))
            items.append(gitem)

        items.sort(key=lambda x: (float(x.get("created_at") or 0), x.get("file_name") or ""), reverse=True)
        return items


class StudioHandler(BaseHTTPRequestHandler):
    def _host_is_local(self) -> bool:
        """O Host do pedido é deste PC ou da rede local? Contra DNS rebinding: um site
        malicioso cujo domínio resolve para 127.0.0.1 manda Host=<domínio dele> — e esse
        Host não é local, mesmo que a Origin case com ele."""
        host = (self.headers.get("Host") or "").strip().lower()
        if host.startswith("["):  # IPv6 [::1]:9090
            hostname = host[1:].split("]", 1)[0]
        else:
            hostname = host.split(":", 1)[0]
        if hostname in ("localhost", "127.0.0.1", "::1"):
            return True
        try:
            ip = ipaddress.ip_address(hostname)
            # 100.64.0.0/10 (CGNAT, ex.: Tailscale): alguns Pythons não o classificam
            # como privado, mas é o endereço que o acesso remoto recomendado usa.
            return (ip.is_loopback or ip.is_private or ip.is_link_local
                    or ip in ipaddress.ip_network("100.64.0.0/10"))
        except ValueError:
            pass
        # acesso pela rede usando o nome da máquina (ex.: http://MEUPC:9090, com ou sem .local)
        name = hostname[:-6] if hostname.endswith(".local") else hostname
        if name == socket.gethostname().lower():
            return True
        try:
            if hostname in (h.lower() for h in access.lan_addresses()):
                return True
        except Exception:
            pass
        return False

    def _origin_ok(self) -> bool:
        """Bloqueia pedidos vindos de outros sites (CSRF). Aceita o próprio painel (mesma origem),
        localhost e webviews do Antigravity. Exige ainda que o Host seja local: sem isso, um
        domínio de atacante que resolva para 127.0.0.1 (DNS rebinding) passaria só porque
        Origin == Host."""
        raw = (self.headers.get("Origin") or "").strip()
        if raw.lower() == "null":  # iframes isolados / arquivos locais: origem desconhecida
            return False
        origin = urllib.parse.urlparse(raw)
        if origin.scheme not in ("http", "https"):
            return True  # sem Origin (Continue, Cline, curl) ou webview do editor
        if not self._host_is_local():
            return False
        if origin.hostname in ("localhost", "127.0.0.1", "::1"):
            return True  # painel aberto em localhost, mesmo que o Host seja 127.0.0.1:porta
        return origin.netloc == (self.headers.get("Host") or "")

    def _is_local(self) -> bool:
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _user(self):
        return access.user_from_request(self.headers.get("Cookie"), self.headers.get("Authorization"))

    def _owner(self) -> str:
        """Nome de quem está usando: o usuário logado ou 'local' (este PC sem login)."""
        user = self._user()
        return user["name"] if user else "local"

    def _owner_keys(self):
        """Donos que esta pessoa representa: ela mesma e, se for administrador, também 'local' (este PC sem login)."""
        me = self._owner()
        return (me, "local") if me != "local" and self._is_admin() else (me,)

    def _is_admin(self) -> bool:
        return access.decide("admin", self._is_local(), self._user())[0]

    def _machine_transport_ok(self) -> bool:
        """Deglutidor entre máquinas: só neste PC, HTTPS ou Tailscale
        (100.64.0.0/10) — trecho de projeto não trafega em HTTP puro na LAN."""
        if self._is_local() or self._is_https():
            return True
        ip = self.client_address[0]
        if ip in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
            return True
        try:
            import ipaddress
            return ipaddress.ip_address(ip) in ipaddress.ip_network("100.64.0.0/10")
        except Exception:
            return False

    def _handle_deglutidor(self, path, body):
        """Fase 0 entre máquinas: parear e servir SÓ trechos com fonte."""
        if access.ai_disabled():
            self._send_json(403, {"ok": False, "message": "Recursos de IA desativados nesta máquina: acesso ao Deglutidor e pareamento bloqueados enquanto a IA estiver desligada."})
            return
        if path == "/api/deglutidor" and not deglutidor_local.enabled():
            self._send_json(403, {"ok": False, "message": "Deglutidor desligado nesta máquina (aba Provedores)."})
            return
        req = self._read_json(body)
        ip = self.client_address[0]
        if not self._machine_transport_ok():
            self._send_json(403, {"ok": False, "message": "Deglutidor entre máquinas só via "
                                  "Tailscale ou HTTPS (trecho de projeto não vai em HTTP puro)."})
            return
        if path == "/api/deglutidor/parear":
            if not self._is_local() and not access.lan_effective():
                self._send_json(403, {"ok": False, "message": "Acesso pela rede desligado neste Studio."})
                return
            token, machine, msg = access.redeem_pairing_code(req.get("code"), ip)
            if not token:
                self._send_json(401, {"ok": False, "message": msg})
                return
            self._send_json(200, {"ok": True, "token": token, "machine": machine, "message": msg})
            return
        machine = access.machine_from_request(self.headers.get("Authorization"), ip)
        if not access.machine_can(machine, "deglutidor"):
            access.log_event("deglutidor_negado", ip, (machine or {}).get("name", ""))
            self._send_json(401, {"ok": False, "message": "Token de máquina inválido, expirado, "
                                  "revogado ou sem escopo 'deglutidor'."})
            return
        query = str(req.get("query") or "")[:deglutidor_remoto.MAX_QUERY].strip()
        if not query:
            self._send_json(400, {"ok": False, "message": "Pergunta vazia."})
            return
        owner = machine.get("owner") or "local"
        uid = lore_universe.pick_universe(query, owner, True)
        trechos, total = [], 0
        if uid:
            for h in lore_universe.search_universe(uid, query, limit=14, owner=owner, is_admin=True):
                texto = str(h.get("snippet") or "")[:deglutidor_remoto.MAX_TRECHO]
                if not texto or total >= deglutidor_remoto.MAX_TOTAL:
                    continue
                texto = texto[:deglutidor_remoto.MAX_TOTAL - total]
                total += len(texto)
                # Só fonte/obra/texto: caminho de arquivo nunca sai daqui.
                trechos.append({"fonte": str(h.get("title") or "arquivo"),
                                "obra": str(h.get("work_title") or ""), "texto": texto})
        access.log_event("deglutidor", ip, machine.get("name", ""), f"{len(trechos)} trechos")
        self._send_json(200, {"ok": True, "trechos": trechos})

    def _can_access_server_files(self) -> bool:
        """Arquivos do disco do SERVIDOR: neste PC (localhost) ou admin
        autenticado pela rede (LAN/Tailscale). Sem login ou usuario comum
        pela rede continua bloqueado — caminho arbitrario e privilegio de
        admin, nao de qualquer conta com chat/imagens."""
        return self._is_local() or self._is_admin()

    def _can_see_image(self, name) -> bool:
        return self._is_admin() or image_owner(name) == self._owner()

    def _adult_read_keys(self):
        # Marcacoes sao por usuario; admin tambem enxerga as do PC local
        # (mesma regra das conversas), nunca as de outro usuario comum.
        return self._owner_keys()

    def _adult_write_keys(self):
        me = self._owner()
        # Admin pela rede e o dono do PC: espelha em "local" para a
        # marcacao valer tambem abrindo o Studio no proprio PC.
        return (me, "local") if self._is_admin() and me != "local" else (me,)

    def _annotate_adult(self, items):
        return adult_marks.annotate_items(self._adult_read_keys(), items)

    def _chat_progress_begin(self):
        self._chat_progress_active=True
        self.send_response(200); self._set_cors()
        self.send_header("Content-Type","application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control","no-store"); self.end_headers()
    def _chat_progress(self,event):
        if getattr(self,"_chat_progress_active",False):
            try:
                self.wfile.write((json.dumps(event,ensure_ascii=False)+"\n").encode());self.wfile.flush()
            except Exception: pass
    def _handle_conversation_chat(self, req):
        """Pergunta numa conversa guardada: grava, monta o contexto com a memória, responde e grava a resposta."""
        if req.get("progress"): self._chat_progress_begin(); self._chat_progress({"stage":"preparing"})
        me, content = self._owner(), (req.get("content") or "").strip()
        keys = self._owner_keys()
        if not content:
            self._send_json(400, {"ok": False, "message": "Mensagem vazia."})
            return
        model = req.get("model") or "auto"
        said = req.get("display") or content
        prefs = conversations.get_prefs(me)
        extra_calls, removed = 0, []
        try:
            cid = req.get("conversation_id") or ""
            if not cid:
                cid = conversations.create(me, preset=req.get("preset") or "", model=model)["id"]
            conv = conversations.get(cid, keys, False)
            if not conversations.can_edit(conv, keys):
                raise conversations.ConversationError("Só o dono pode escrever nesta conversa.")
            # vínculo projeto<->conversa: o chat com universo passa a contar na exportação
            if req.get("universe_id"):
                try:
                    project_export.link_conversation(cid, req.get("universe_id"),
                                                     req.get("work_id") or "", keys)
                except Exception:
                    pass
            # resposta à pergunta das opções com IA ("sim", "faça", "do it", "não"...): resolve aqui, sem gastar consulta
            if conv.get("pending_question") == "ai_options":
                answer = conversations.parse_answer(said)
                conversations.set_pending_question(cid, keys, None)
                if answer is not None:
                    prefs = conversations.set_prefs(me, ai_confirm=answer, partial_reset=answer, asked=True)
                    conversations.append(cid, keys, "user", content, display=req.get("display"), intent="skip")
                    reply = ("✅ Ativado: vou confirmar com a IA as reclamações e mudanças de contexto e, na mudança, "
                             "tirar só o que conflita. Cada uso gasta uma consulta extra. Dá para desligar na 🧠 Memória."
                             if answer else
                             "👍 Fica desligado: sigo pela detecção de frases, sem gastar consultas extras. "
                             "Dá para ligar depois na 🧠 Memória.")
                    self._chat_progress({"stage":"saving"})
                    conv = conversations.append(cid, keys, "assistant", reply, meta={"provider": "painel", "model": "local"})
                    self._send_json(200, {"ok": True, "reply": reply, "provider": "painel", "model": "local",
                                          "conversation_id": cid, "title": conv["title"], "prefs": prefs,
                                          "user_index": len(conv["messages"]) - 2,
                                          "reply_index": len(conv["messages"]) - 1, "intent": None})
                    return
            # busca na internet / lugares perto: responde sem passar pela IA de conversa
            web_calls = []

            def ai_route(text):
                web_calls.append(1)
                return web_search.ai_classifier(text)
            self._chat_progress({"stage":"routing"})
            route = web_search.classify(said, req.get("web") or "auto", req.get("preset") or "free",
                                        ask=ai_route if prefs.get("ai_confirm") else None)
            if route in ("web", "places") and self._answer_from_web(route, cid, keys, conv, content, said, req, len(web_calls)):
                return
            intent = conversations.detect_intent(said)
            if intent and prefs.get("ai_confirm"):
                intent = conversations.confirm_intent(conv, said, intent)
                extra_calls += 1
            keep = None
            if intent == "reset" and prefs.get("partial_reset") and conv.get("anchors"):
                keep, removed = conversations.partial_keep(conv, said)
                extra_calls += 1
            conv = conversations.append(cid, keys, "user", content, display=req.get("display"), intent=intent, keep=keep)
            if intent == "reset" and keep is None:
                removed = [a["text"] for a in (conv.get("undo") or {}).get("anchors", [])]
        except conversations.ConversationError as e:
            self._send_json(403, {"ok": False, "message": str(e)})
            return
        system_txt = req.get("system") or ""
        lore_query = req.get("display") or content
        # Deglutidor remoto (máquina pareada) primeiro; sem config, sem
        # resposta ou sem trecho, cai para os arquivos locais (fallback).
        remote_ctx = ""
        deglutidor_on = deglutidor_local.enabled() and not req.get("ai_disabled") and not access.ai_disabled()
        if deglutidor_on and deglutidor_remoto.get_config().get("has_token"):
            self._chat_progress({"stage":"lore","detail":"pedindo trechos à máquina pareada"})
            remote_ctx = deglutidor_remoto.build_remote_context(
                deglutidor_remoto.fetch_trechos(lore_query))
        if remote_ctx:
            system_txt = (system_txt + "\n\n" + remote_ctx).strip()
        elif deglutidor_on:
            uid = req.get("universe_id") or lore_universe.pick_universe(lore_query, me, self._is_admin())
            if uid:
                self._chat_progress({"stage":"lore","detail":"lendo dossiês e docs do projeto"})
                lore_ctx = lore_universe.build_lore_context(
                    uid, req.get("work_id") or "", lore_query,
                    owner=me, is_admin=self._is_admin(),
                )
                if lore_ctx:
                    system_txt = (system_txt + "\n\n" + lore_ctx).strip()
        self._chat_progress({"stage":"context"})
        messages = conversations.build_context(conv, system_txt, intent=intent,
                                               query=req.get("display") or content)
        rescue = conv.pop("_last_rescue", {})
        try:
            payload={"model": model, "messages": messages, "temperature": req.get("temperature", 0.7)}
            if getattr(self,"_chat_progress_active",False):
                data, info = router.chat_completion_progress(payload, timeout=180, on_event=self._chat_progress)
            else:
                data, info = router.chat_completion(payload, timeout=180)
        except router.RouterError as e:
            conversations.pop_last_user(cid, keys)
            self._send_json(502, {"ok": False, "message": str(e), "conversation_id": cid,
                                  "payment_asks": router.payment_asks_from_attempts(e.attempts)})
            return
        msg = (data.get("choices") or [{}])[0].get("message") or {}
        reply = msg.get("content") or "(Sem conteúdo)"
        self._chat_progress({"stage":"saving"})
        conv = conversations.append(cid, keys, "assistant", reply,
                                    meta={"provider": info.get("provider"), "model": data.get("model") or info.get("model")})
        user_index = len(conv["messages"]) - 2
        question = None
        if intent and not prefs.get("asked"):  # 1ª vez que faz sentido: pergunta no chat se quer as opções com IA
            conversations.set_prefs(me, asked=True)
            conv = conversations.append(cid, keys, "assistant", conversations.AI_OPTIONS_QUESTION,
                                        meta={"provider": "painel", "model": "local"})
            conversations.set_pending_question(cid, keys, "ai_options")
            question = conversations.AI_OPTIONS_QUESTION
        if intent == "reset" and conv.get("memory"):  # memória sem o que ficou do contexto antigo
            def rebase():
                try:
                    conversations.rebase_memory(cid, keys)
                except Exception as e:
                    sys.stderr.write(f"[Studio] memória não reescrita: {e}\n")
            threading.Thread(target=rebase, daemon=True).start()
        compacting = conversations.needs_compaction(conv)
        if compacting:  # resume em segundo plano para a próxima pergunta já sair mais leve
            def bg():
                try:
                    conversations.compact(cid, keys)
                except Exception as e:
                    sys.stderr.write(f"[Studio] compactação automática falhou: {e}\n")
            threading.Thread(target=bg, daemon=True).start()
        self._send_json(200, {"ok": True, "reply": reply, "provider": info.get("provider"),
                              "model": data.get("model") or info.get("model"), "conversation_id": cid,
                              "title": conv["title"], "compacting": compacting, "intent": intent,
                              "rescue": rescue, "question": question, "removed_anchors": removed,
                              "extra_calls": extra_calls, "user_index": user_index, "reply_index": user_index + 1,
                              "payment_asks": info.get("payment_asks") or [],
                              "can_undo": intent == "reset",
                              "context_chars": conversations.summary(conv)["context_chars"]})

    def _answer_from_web(self, route, cid, keys, conv, content, said, req, extra_calls):
        """Responde com a busca na internet ou com lugares perto. Devolve False para cair na IA de conversa."""
        secure = bool(req.get("secure"))
        note = ""
        self._chat_progress({"stage":"web","route":route})
        try:
            if route == "places":
                loc = req.get("location") if isinstance(req.get("location"), dict) else {}
                try:
                    lat, lon = float(loc["lat"]), float(loc["lon"])
                    acc = float(loc.get("accuracy") or 0) or None
                except (KeyError, TypeError, ValueError):
                    lat = lon = acc = None
                res = web_search.places(said, lat, lon, acc)
                if res.get("need_location"):
                    reply = (f"📍 Para achar {res['label'].lower()} perto de você eu preciso da sua localização. " +
                             ("Permita a localização quando o navegador perguntar (ou libere no cadeado da barra de endereço) e mande de novo. "
                              if secure else
                              "O navegador só libera a localização com HTTPS (ou usando o painel no próprio PC, em localhost): "
                              "peça ao administrador para habilitar o HTTPS na aba Acesso. ") +
                             "Ou escreva o bairro e a cidade, por exemplo: \"padaria perto de Barão Geraldo, Campinas\".")
                    provider = "painel"
                else:
                    reply, provider = web_search.format_places(res), "OpenStreetMap"
            else:
                history = conv["messages"][-4:]  # contexto para perguntas de seguimento ("e amanhã?")
                res = web_search.search(said, history)
                reply, provider = web_search.format_search(res), res["provider"]
        except web_search.WebError as e:
            if route == "web":
                return False  # sem buscador: a IA de conversa responde (e o status avisa)
            reply, provider, note = f"⚠ {e}", "painel", str(e)
        conversations.append(cid, keys, "user", content, display=req.get("display"), intent="skip")
        conv = conversations.append(cid, keys, "assistant", reply, meta={"provider": provider, "model": route})
        self._send_json(200, {"ok": True, "reply": reply, "provider": provider, "model": route, "kind": route,
                              "conversation_id": cid, "title": conv["title"], "intent": None, "note": note,
                              "need_location": route == "places" and provider == "painel" and not note,
                              "extra_calls": extra_calls, "user_index": len(conv["messages"]) - 2,
                              "reply_index": len(conv["messages"]) - 1})
        return True

    def _handle_conversation_action(self, req):
        me, admin, action, cid = self._owner(), self._is_admin(), req.get("action"), req.get("id") or ""
        keys = self._owner_keys()
        try:
            if action == "new":
                out = conversations.create(me, req.get("title") or "", req.get("preset") or "", req.get("model") or "")
            elif action == "rename":
                out = conversations.rename(cid, keys, req.get("title"))
            elif action == "memory":
                out = conversations.set_memory(cid, keys, req.get("memory"))
            elif action == "undo_reset":
                out = conversations.undo_reset(cid, keys)
            elif action == "pin":
                out = conversations.toggle_pin(cid, keys, int(req.get("index")))
            elif action == "prefs":
                out = {"prefs": conversations.set_prefs(me, ai_confirm=req.get("ai_confirm"),
                                                         partial_reset=req.get("partial_reset"), asked=True)}
            elif action == "anchor_remove":
                out = conversations.remove_anchor(cid, keys, int(req.get("index")))
            elif action == "clear":
                out = conversations.clear(cid, keys)
            elif action == "compact":
                out = conversations.compact(cid, keys, req.get("model"))
            elif action == "delete":
                conversations.delete(cid, keys, admin)
                out = {}
            elif action == "cleanup":
                days = max(1, int(req.get("days") or 90))
                everyone = admin and req.get("everyone")
                out = {"removed": conversations.cleanup(days, None if everyone else keys)}
            else:
                self._send_json(400, {"ok": False, "message": "Ação desconhecida."})
                return
        except conversations.ConversationError as e:
            self._send_json(400, {"ok": False, "message": str(e)})
            return
        except (TypeError, ValueError):
            self._send_json(400, {"ok": False, "message": "Pedido inválido."})
            return
        info = conversations.summary(out) if isinstance(out, dict) and "messages" in out else out
        self._send_json(200, {"ok": True, "result": info})

    def _rate_limited(self, parsed_path) -> bool:
        """Rate limit das rotas de API (por IP + por usuário logado).

        Responde 429 + Retry-After e devolve True quando o pedido passou do
        limite. Fora daqui: login/logout (anti-brute-force próprio),
        /healthz e arquivos estáticos.
        """
        if parsed_path == "/api/vtuber/state" and self._is_local():
            return False
        if not (parsed_path.startswith("/api/") or parsed_path.startswith("/v1/")):
            return False
        if parsed_path in ("/api/auth/login", "/api/auth/logout"):
            return False
        ip = self.client_address[0]
        limiter = _RATE_LIMIT_LOCAL if self._is_local() else _RATE_LIMIT_REMOTE
        ok, retry = limiter.allow(ip)
        user = self._user() if ok else None
        if ok and user:
            ok, retry = _RATE_LIMIT_USER.allow(user["name"])
        if ok:
            return False
        try:
            access.log_event("rate_limit", ip, user["name"] if user else "", parsed_path)
        except Exception:
            pass
        if self.command == "POST":
            # Sem ler o corpo: fecha a conexão para não corromper o próximo
            # pedido no mesmo keep-alive (mesmo padrão do 413).
            self.close_connection = True
        self._send_json(429, {"ok": False, "error": "Muitas requisições. Tente novamente em instantes.",
                              "message": "Muitas requisições. Tente novamente em instantes."},
                        retry_after=retry)
        return True

    def _guard(self, perm, check_origin=False) -> bool:
        """Confere permissão da rota. Responde 401/403 e devolve False se negado."""
        if check_origin and not self._origin_ok():
            self._send_json(403, {"ok": False, "error": "Origem não permitida", "message": "Origem não permitida"})
            return False
        ok, reason, need_login = access.decide(perm, self._is_local(), self._user())
        if not ok:
            self._send_json(401 if need_login else 403,
                            {"ok": False, "login": need_login, "error": reason, "message": reason})
        return ok

    def _guard_any(self, perms, check_origin=False) -> bool:
        """Permite se o usuário tiver QUALQUER uma das permissões."""
        user, local = self._user(), self._is_local()
        if any(access.decide(p, local, user)[0] for p in perms):
            if check_origin and not self._origin_ok():
                self._send_json(403, {"ok": False, "error": "Origem não permitida", "message": "Origem não permitida"})
                return False
            return True
        return self._guard(perms[0], check_origin)

    def _project_allowed(self) -> bool:
        """Importar/exportar lê e escreve arquivos do disco: só no PC local ou admin."""
        return self._can_access_server_files()

    def _project_jobs_dir(self):
        d = os.path.join(router.data_dir(), "project_jobs")
        os.makedirs(d, exist_ok=True)
        return d

    def _project_job_dir(self, job):
        if not re.fullmatch(r"[0-9a-f]{16}", job or ""):
            return None
        return os.path.join(self._project_jobs_dir(), job)

    def _project_prune_jobs(self, max_age=86400):
        try:
            now = time.time()
            for name in os.listdir(self._project_jobs_dir()):
                p = os.path.join(self._project_jobs_dir(), name)
                if os.path.isdir(p) and now - os.path.getmtime(p) > max_age:
                    import shutil
                    shutil.rmtree(p, ignore_errors=True)
        except OSError:
            pass

    def _read_json(self, body):
        try:
            return json.loads(body.decode("utf-8") or "{}")
        except Exception:
            return {}

    def _gallery_data_url(self, name):
        path = resolve_output_image(name)
        if not path or not self._can_see_image(name):
            return None
        with open(path, "rb") as f:
            data = f.read()
        ctype = IMAGE_TYPES.get(os.path.splitext(path)[1].lower(), "image/png")
        return f"data:{ctype};base64," + base64.b64encode(data).decode("ascii")

    def _effective_perms(self):
        user = self._user()
        return [p for p in access.PERMISSIONS if access.decide(p, self._is_local(), user)[0]]

    def log_message(self, fmt, *args):
        msg = fmt % args
        if not globals().get("MONITOR_NETWORK", False):
            # Silencia requisições normais (200/304); registra apenas erros 4xx/5xx
            if any(f" {code} " in msg for code in (" 200 ", " 201 ", " 204 ", " 304 ")):
                return
        sys.stderr.write(f"[Studio {self.server.server_port}] {msg}\n")

    def _set_cors(self):
        """CORS só para a própria origem/localhost/editor: um site qualquer aberto no navegador
        NÃO consegue ler respostas nem usar suas chaves pelo painel."""
        origin = (self.headers.get("Origin") or "").strip()
        if origin and self._origin_ok():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Vary", "Origin")
        self._security_headers()

    # O painel usa handlers inline (onclick=...) e style="..." — por isso 'unsafe-inline'
    # em script-src/style-src. O resto é restritivo: nada de fora, nada embutido em iframe
    # de outro site (frame-ancestors + X-Frame-Options) e nenhum plugin/objeto.
    CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
           "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
           "media-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'; "
           "frame-ancestors 'self' http://localhost:* http://127.0.0.1:*; worker-src 'self'")

    # Exceção mínima e isolada: só /vtuber-track.html pode baixar o módulo
    # opcional MediaPipe (CDN/modelo) após clique explícito do usuário.
    VTUBER_TRACK_CSP = (
        "default-src 'self'; "
        "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; "
        "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
        "font-src 'self' data:; "
        "connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com; "
        "media-src 'self' data: blob:; object-src 'none'; base-uri 'self'; "
        "form-action 'self'; frame-ancestors 'self'; worker-src 'self' blob: https://cdn.jsdelivr.net")

    def _security_headers(self, csp=None):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Content-Security-Policy", csp or self.CSP)

    def _send_ui_bytes(self, data, ctype):
        # Cache coerente com o lazy load: "no-cache" obriga revalidar
        # (painel sempre atualizado após update), mas o ETag faz a
        # revalidação custar um 304 sem corpo em vez de rebaixar o
        # pacote do editor inteiro a cada abertura/reload.
        etag = 'W/"%d-%s"' % (len(data), hashlib.sha1(data).hexdigest()[:16])
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self._security_headers()
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            return
        self.send_response(200)
        self._security_headers()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _send_vtuber_page(self, html, csp=None):
        if not self._is_local():
            self._send_json(403, {"ok": False, "error": "Mockup VTuber disponível apenas neste PC (localhost)."})
            return
        self.send_response(200)
        self._security_headers(csp)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(html)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(html)

    def _is_https(self) -> bool:
        return bool(getattr(self.server, "is_https", False))

    def _session_cookie(self, value: str, max_age: int) -> str:
        return (f"bt_session={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Strict"
                + ("; Secure" if self._is_https() else ""))

    def _send_json(self, code: int, obj: dict, retry_after=None):
        if getattr(self,"_chat_progress_active",False):
            self._chat_progress_active=False
            try:
                self.wfile.write((json.dumps({"stage":"done","status":code,"data":obj},ensure_ascii=False)+"\n").encode());self.wfile.flush()
            except Exception: pass
            return
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._set_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        if retry_after is not None:
            self.send_header("Retry-After", str(int(retry_after)))
        self.end_headers()
        self.wfile.write(raw)

    def _send_json_cookie(self, code: int, obj: dict, cookie: str):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._security_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Set-Cookie", cookie)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _handle_access(self, path: str, body: bytes):
        """Administração: rede, porta, usuários."""
        try:
            req = json.loads(body.decode("utf-8") or "{}")
        except Exception:
            req = {}
        if path == "/api/access/network":
            lan = bool(req.get("lan"))
            if lan and not access.has_users():
                self._send_json(400, {"ok": False, "need_user": True,
                                      "message": "Para liberar na rede, crie antes um usuário administrador com senha "
                                                 "(senão qualquer pessoa da rede usaria suas chaves)."})
                return
            if lan and not req.get("accept_risk"):
                self._send_json(400, {"ok": False, "need_risk": True, "message": access.LAN_RISK_TEXT})
                return
            changes = {"lan": lan}
            if lan:
                changes["lan_risk_accepted"] = time.strftime("%Y-%m-%d %H:%M:%S")
            access.set_config(**changes)
            request_rebind()
            if lan:
                https = access.https_status()
                msg = ("Acesso pela rede LIGADO" + (f", com HTTPS na porta {https['port']}." if https["ready"]
                       else " SEM HTTPS (senha e conversa trafegam sem criptografia; veja como ativar o HTTPS).")
                       + " Se o Windows perguntar sobre o firewall, permita em 'Redes privadas'.")
            else:
                msg = "Acesso pela rede DESLIGADO: só este PC acessa."
            self._send_json(200, {"ok": True, "message": msg})
        elif path == "/api/access/auth_local":
            access.set_config(auth_local=bool(req.get("value")))
            self._send_json(200, {"ok": True, "message": "Configuração salva."})
        elif path == "/api/access/ai_disabled":
            off = bool(req.get("value"))
            access.set_config(ai_disabled=off)
            if off:
                local_gguf_runner.stop()
            self._send_json(200, {"ok": True, "ai_disabled": off,
                                  "message": "Recursos de IA desativados (pareamento e acesso remoto ao Deglutidor suspensos, sem excluir)." if off else "Recursos de IA reativados."})
        elif path == "/api/access/port":
            port = req.get("port")
            err = access.validate_port(port, allow_in_use=str(port) == str(self.server.server_port))
            if err:
                self._send_json(400, {"ok": False, "message": err})
                return
            access.set_config(port=int(port))
            self._send_json(200, {"ok": True, "message": f"Porta {port} salva. Clique em 'Reiniciar servidor' abaixo "
                                                         "para aplicar agora (ou feche e abra o atalho)."})
        elif path == "/api/access/restart":
            next_port = int(access.get_config().get("port") or self.server.server_port)
            sidecar_port = os.environ.get("ANTIGRAVITY_SIDECAR_WEB_PORT")
            target_port = int(sidecar_port) if (sidecar_port and sidecar_port.isdigit()) else next_port
            schedule_restart()
            self._send_json(200, {"ok": True, "restarting": True, "port": target_port,
                                  "message": f"Reiniciando o servidor (porta {target_port})..."})
        elif path == "/api/access/users":
            action, name = req.get("action"), (req.get("name") or "").strip()
            if action == "add":
                ok, msg, token = access.add_user(name, req.get("password") or "", req.get("perms") or ["chat", "imagens"])
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "token": token})
            elif action == "update":
                ok, msg, _ = access.update_user(name, perms=req.get("perms"),
                                                password=req.get("password") or None)
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            elif action == "token":
                ok, msg, token = access.update_user(name, new_token=True)
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "token": token})
            elif action == "delete":
                ok, msg = access.delete_user(name)
                if ok and not access.has_users() and access.get_config().get("lan"):
                    msg += " Sem usuários, a rede foi fechada: só este PC acessa até você criar um usuário."
                request_rebind()
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            else:
                self._send_json(400, {"ok": False, "message": "Ação inválida."})
        elif path == "/api/access/machines":
            action = req.get("action")
            ip = self.client_address[0]
            if access.ai_disabled() and action in ("pair_code", "remote_pair", "remote_config"):
                self._send_json(403, {"ok": False, "message": "Recursos de IA desativados: pareamento suspenso enquanto a IA estiver desligada."})
                return
            if action == "pair_code":
                ok, msg, code = access.create_pairing_code(
                    req.get("name"), req.get("scopes") or ["deglutidor"], owner=self._owner())
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "code": code})
            elif action == "revoke":
                ok, msg = access.revoke_machine(str(req.get("id") or ""), ip)
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            elif action == "renew":
                ok, msg = access.renew_machine(str(req.get("id") or ""), ip=ip)
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            elif action == "remote_pair":
                ok, msg = deglutidor_remoto.pair(req.get("url"), req.get("code"))
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            elif action == "remote_config":
                token = req.get("token")
                ok, msg = deglutidor_remoto.set_config(
                    req.get("url"), token if isinstance(token, str) else None)
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            elif action == "remote_clear":
                ok, msg = deglutidor_remoto.set_config("", token="")
                self._send_json(200, {"ok": ok, "message": msg})
            else:
                self._send_json(400, {"ok": False, "message": "Ação inválida."})
        else:
            self._send_json(404, {"ok": False, "message": "Rota inválida."})

    def do_OPTIONS(self):
        self.send_response(200)
        self._set_cors()
        self.end_headers()

    def do_GET(self):
        parsed_path = urllib.parse.urlparse(self.path).path
        if self._rate_limited(parsed_path):
            return
        if parsed_path in ("/", "/index.html", "/ui.html"):
            html = get_ui_html()
            self.send_response(200)
            self._set_cors()
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)
            return

        if parsed_path == "/vtuber-obs.html":
            self._send_vtuber_page(_vtuber_obs_html())
            return

        if parsed_path == "/vtuber-track.html":
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            self._send_vtuber_page(
                _vtuber_track_html(embed=query.get("embed") == ["1"]),
                self.VTUBER_TRACK_CSP)
            return

        if parsed_path == "/api/vtuber/state":
            if not self._is_local():
                self._send_json(403, {"ok": False, "error": "Estado VTuber disponível apenas neste PC (localhost)."})
                return
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            with _VTUBER_LOCK:
                snapshot = dict(_VTUBER_STATE)
            if query.get("paramsOnly") == ["1"]:
                snapshot["config"] = None
            else:
                try:
                    known_rev = int((query.get("configRev") or ["-1"])[0])
                except (TypeError, ValueError):
                    known_rev = -1
                if known_rev == snapshot.get("configRev"):
                    # OBS faz polling frequente: não reenvia imagens da máscara.
                    snapshot["config"] = None
            self._send_json(200, dict(snapshot, ok=True))
            return

        if parsed_path.startswith("/ui/models/"):
            fn = urllib.parse.unquote(parsed_path[len("/ui/models/"):])
            data, ctype = read_guide3d_model(fn)
            if data is None:
                self._send_json(404, {"error": "Modelo 3D nao encontrado"})
                return
            self._send_ui_bytes(data, ctype)
            return

        if parsed_path.startswith("/ui/") or parsed_path in ROOT_UI_FILES:
            # o service worker precisa ser servido na raiz para controlar o painel inteiro
            name = ROOT_UI_FILES.get(parsed_path) or parsed_path[len("/ui/"):]
            # Lista fixa + qualquer módulo .js da raiz de ui/ (nome simples, sem pastas): um script
            # novo do painel funciona mesmo que alguém esqueça de registrá-lo em UI_FILES.
            ctype = UI_FILES.get(name) or ("application/javascript; charset=utf-8"
                                           if re.fullmatch(r"[A-Za-z0-9_-]+\.js", name) else None)
            data = get_ui_file(os.path.join("ui", name)) if ctype else None
            if data is None:
                self._send_json(404, {"error": "Arquivo nao encontrado"})
                return
            self._send_ui_bytes(data, ctype)
            return

        if parsed_path in ("/api/update/status", "/api/update/progress", "/api/update/backups"):
            if not self._guard("chat"):
                return
            import auto_update
            if parsed_path.endswith("/progress"):
                self._send_json(200, dict(auto_update.progress(), ok=True))
            elif parsed_path.endswith("/backups"):
                self._send_json(200, {"ok": True, "items": auto_update.list_backups(),
                                      "kind": auto_update.install_kind()})
            else:
                st = auto_update.check(force=False)
                st["is_admin"] = self._is_admin()
                self._send_json(200, st)
            return

        if parsed_path == "/api/launch/file":
            # arquivo aberto com duplo clique: entregue uma vez pelo código
            if not self._guard("chat"):
                return
            import file_assoc
            tok = (urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("t") or [""])[0]
            try:
                self._send_json(200, dict(file_assoc.take(tok), ok=True))
            except (ValueError, OSError) as e:
                self._send_json(404, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/fileassoc":
            if not self._guard("chat"):
                return
            import file_assoc
            self._send_json(200, {"ok": True, "supported": os.name == "nt",
                                  "enabled": not os.path.exists(file_assoc.disabled_flag()),
                                  **file_assoc.windows_default_status(),
                                  "can_change": self._is_local() and self._is_admin()})
            return

        if parsed_path == "/api/project/export/download":
            if not self._guard("chat"):
                return
            if not self._project_allowed():
                self._send_json(403, {"ok": False, "message": "Exportar projetos só funciona no PC local ou para administradores."})
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            job = (qs.get("job") or [""])[0]
            jdir = self._project_job_dir(job)
            p = os.path.join(jdir, "package.btproj.zip") if jdir else None
            if not p or not os.path.isfile(p):
                self._send_json(404, {"ok": False, "message": "Pacote não encontrado (job expirado?)."})
                return
            fname = os.path.basename(p)
            try:
                size = os.path.getsize(p)
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(size))
                self.end_headers()
                with open(p, "rb") as f:
                    while True:
                        chunk = f.read(1024 * 1024)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
            except OSError as e:
                self._send_json(500, {"ok": False, "message": f"Falha ao baixar o pacote: {e}"})
            return

        if parsed_path == "/api/project/download":
            if not self._guard_any(["chat", "imagens"]):
                return
            if not self._can_access_server_files():
                self._send_json(403, {"ok": False, "message": "Arquivos do servidor só no PC local ou para administradores logados."})
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try:
                fp = lore_universe.download_target(
                    (qs.get("universe_id") or [""])[0], (qs.get("path") or [""])[0],
                    owner=self._owner(), is_admin=self._is_admin())
            except Exception as e:
                self._send_json(404, {"ok": False, "message": str(e)})
                return
            fname = os.path.basename(fp)
            self.send_response(200)
            self._security_headers()
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition",
                             "attachment; filename*=UTF-8''" + urllib.parse.quote(fname))
            self.send_header("Content-Length", str(os.path.getsize(fp)))
            self.end_headers()
            with open(fp, "rb") as f:
                while True:
                    chunk = f.read(1024 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            return

        if parsed_path == "/api/project/preview":
            # pré-visualização de um arquivo do disco (texto ou imagem, até 2 MB)
            if not self._guard("chat"):
                return
            if not self._can_access_server_files():
                self._send_json(403, {"ok": False, "message": "Pré-visualização só no PC local ou para administradores logados."})
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            path = (qs.get("path") or [""])[0]
            if not path or not os.path.isfile(path):
                self._send_json(404, {"ok": False, "message": "Arquivo não encontrado."})
                return
            ext = os.path.splitext(path)[1].lower()
            try:
                size = os.path.getsize(path)
                if size > 2 * 1024 * 1024:
                    self._send_json(200, {"ok": True, "kind": "big", "size": size,
                                          "message": "Arquivo grande demais para pré-visualizar."})
                    return
                with open(path, "rb") as f:
                    raw = f.read()
                if ext in (".md", ".txt", ".json", ".csv", ".yaml", ".yml", ".rst"):
                    _txt, _enc = doc_editor.decode_text_bytes(raw)
                    self._send_json(200, {"ok": True, "kind": "text", "size": size,
                                          "encoding": _enc, "text": _txt[:2000]})
                elif ext in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                    mime = "image/jpeg" if ext in (".jpg", ".jpeg") else f"image/{ext[1:]}"
                    self._send_json(200, {"ok": True, "kind": "image", "size": size,
                                          "data_url": f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")})
                else:
                    self._send_json(200, {"ok": True, "kind": "file", "size": size})
            except OSError as e:
                self._send_json(500, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/project/gallery-images":
            if not self._guard("chat"):
                return
            if not self._can_access_server_files():
                self._send_json(403, {"ok": False, "message": "Imagens dos projetos só no PC local ou para administradores logados."})
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            res = lore_universe.list_project_gallery_images(
                owner=self._owner(), is_admin=self._is_admin(),
                universe_id=(qs.get("universe_id") or [""])[0],
                work_id=(qs.get("work_id") or [""])[0])
            self._annotate_adult(res.get("images") or [])
            self._send_json(200, {"ok": True, **res})
            return

        if parsed_path == "/api/project/thumb":
            # miniatura leve p/ preview hover da arvore (imagem/.btpic/PDF)
            if not self._guard("chat"):
                return
            if not self._can_access_server_files():
                self._send_json(403, {"ok": False, "message": "Prévia só no PC local ou para administradores logados."})
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            path = (qs.get("path") or [""])[0]
            if not path or not os.path.isfile(path):
                self._send_json(404, {"ok": False, "message": "Arquivo não encontrado."})
                return
            def _dim(name, default, cap):
                try:
                    return max(32, min(cap, int((qs.get(name) or [default])[0])))
                except (TypeError, ValueError):
                    return default
            try:
                r = thumb_preview.make_thumb(
                    path, _dim("w", 120, 320), _dim("h", 120, 440))
            except OSError as e:
                self._send_json(500, {"ok": False, "message": str(e)})
                return
            out = {"ok": True, "kind": r["kind"], "name": r.get("name"),
                   "adult_content": adult_marks.is_adult(self._adult_read_keys(), path),
                   "size": r.get("size"), "pages": r.get("pages"),
                   "dims": r.get("dims"), "note": r.get("note"),
                   "text": r.get("text")}
            if r["kind"] == "image":
                out["data_url"] = (f"data:{r['mime']};base64," +
                                   base64.b64encode(r["bytes"]).decode("ascii"))
            self._send_json(200, out)
            return

        if parsed_path == "/api/linked-source":
            # Objeto inteligente (4.3): meta/conteúdo da fonte de uma
            # camada vinculada. Galeria: nome simples + dono (mesma
            # regra de /api/images). Projeto: só local/admin (arquivos
            # do servidor) E dentro das raízes vinculadas visíveis —
            # caminho gravado num .btpic alheio não lê o disco todo.
            if not self._guard_any(("chat", "imagens")):
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            source = (qs.get("source") or [""])[0]
            ref = (qs.get("ref") or [""])[0]
            page_ref = (qs.get("page") or [""])[0]
            meta_only = (qs.get("meta") or ["0"])[0] == "1"
            try:
                if source == "gallery":
                    img_path = resolve_output_image(ref)
                    if not img_path or not self._can_see_image(ref):
                        self._send_json(404, {"ok": False, "broken": True,
                                              "message": "Imagem da Galeria não encontrada (movida/apagada ou de outro usuário)."})
                        return
                    bp = sidecar_btpic_path(img_path)
                    if os.path.isfile(bp):
                        out = linked_source_payload(
                            bp, page_ref, meta_only,
                            stamp_paths=[img_path, bp],
                            display_name=os.path.basename(img_path))
                        out["has_btpic"] = True
                    else:
                        out = linked_source_payload(img_path, page_ref, meta_only)
                        out["has_btpic"] = False
                    self._send_json(200, out)
                    return
                if source == "project":
                    if not self._can_access_server_files():
                        self._send_json(403, {"ok": False, "broken": True,
                                              "message": "Fonte de projeto só no PC local ou para administradores logados."})
                        return
                    allowed = lore_universe.linked_source_allowed(
                        self._owner(), self._is_admin(), ref)
                    if not allowed:
                        self._send_json(403, {"ok": False, "broken": True,
                                              "message": "Esse caminho não pertence a nenhuma obra vinculada visível — vincule a pasta à obra ou troque a fonte."})
                        return
                    if not os.path.isfile(allowed):
                        self._send_json(404, {"ok": False, "broken": True,
                                              "message": "Arquivo da fonte não encontrado (movido/apagado)."})
                        return
                    self._send_json(200, linked_source_payload(
                        allowed, page_ref, meta_only))
                    return
                self._send_json(400, {"ok": False,
                                      "message": "Fonte vinculada desconhecida."})
            except FileNotFoundError as e:
                self._send_json(404, {"ok": False, "broken": True,
                                      "message": str(e)})
            except ValueError as e:
                self._send_json(400, {"ok": False, "broken": True,
                                      "message": str(e)})
            except OSError as e:
                self._send_json(500, {"ok": False, "broken": True,
                                      "message": str(e)})
            return

        if parsed_path == "/api/project/import/preview":
            # pré-visualização de um arquivo que VEM no pacote (para comparar no conflito)
            if not self._guard("chat"):
                return
            if not self._project_allowed():
                self._send_json(403, {"ok": False, "message": "Sem permissão."})
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            job = (qs.get("job") or [""])[0]
            rel = (qs.get("rel") or [""])[0]
            jdir = self._project_job_dir(job)
            p = os.path.join(jdir, "package.btproj.zip") if jdir else None
            if not p or not os.path.isfile(p) or not rel:
                self._send_json(404, {"ok": False, "message": "Pacote ou arquivo não encontrado."})
                return
            try:
                import zipfile
                with zipfile.ZipFile(p) as z:
                    info = z.getinfo(f"files/{rel}")
                    if info.file_size > 2 * 1024 * 1024:
                        self._send_json(200, {"ok": True, "kind": "big", "size": info.file_size})
                        return
                    raw = z.read(info)
                ext = os.path.splitext(rel)[1].lower()
                if ext in (".md", ".txt", ".json", ".csv", ".yaml", ".yml", ".rst"):
                    _txt, _enc = doc_editor.decode_text_bytes(raw)
                    self._send_json(200, {"ok": True, "kind": "text", "encoding": _enc,
                                          "text": _txt[:2000]})
                elif ext in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                    mime = "image/jpeg" if ext in (".jpg", ".jpeg") else f"image/{ext[1:]}"
                    self._send_json(200, {"ok": True, "kind": "image",
                                          "data_url": f"data:{mime};base64," + base64.b64encode(raw).decode("ascii")})
                else:
                    self._send_json(200, {"ok": True, "kind": "file", "size": len(raw)})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/doc/pdf-engine":
            if not self._guard("chat"):
                return
            self._send_json(200, dict(doc_editor.pdf_browser_info(), termux=doc_editor._is_termux()))
            return

        if parsed_path == "/healthz":
            self._send_json(200, {"status": "ok", "port": self.server.server_port, "app": "biazzitech"})
            return

        if parsed_path == "/api/fonts":
            if not self._guard_any(("chat", "imagens")):
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            want_sys = (qs.get("system") or ["0"])[0] == "1"
            sys_items = [{"id": it["id"], "family": it["family"]} for it in list_system_fonts()] if want_sys else []
            self._send_json(200, {"ok": True, "dir": get_user_fonts_dir(), "user": list_user_fonts(), "system": sys_items})
            return

        if parsed_path == "/api/fonts/file":
            if not self._guard_any(("chat", "imagens")):
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            path, ctype = resolve_font_file((qs.get("id") or [""])[0])
            if not path:
                self._send_json(404, {"ok": False, "message": "Fonte não encontrada."})
                return
            try:
                with open(path, "rb") as f:
                    data = f.read(MAX_FONT_BYTES)
            except OSError:
                self._send_json(404, {"ok": False, "message": "Fonte não encontrada."})
                return
            self.send_response(200)
            self._security_headers()
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "max-age=86400")
            self.end_headers()
            self.wfile.write(data)
            return

        if parsed_path == "/api/brushes":
            if not self._guard("imagens"):
                return
            self._send_json(200, {"ok": True, "dir": get_brushes_dir(), "brushes": list_brushes()})
            return

        if parsed_path == "/api/patterns":
            if not self._guard("imagens"):
                return
            self._send_json(200, {"ok": True, "dir": get_patterns_dir(), "patterns": list_patterns()})
            return

        if parsed_path == "/api/guide3d/models":
            info = list_guide3d_models()
            self._send_json(200, {"ok": True, **info})
            return

        if parsed_path == "/api/guide3d/config":
            self._send_json(200, {
                "ok": True,
                "models_dir": get_models3d_dir(),
                "default_dir": get_default_models3d_dir(),
            })
            return

        if parsed_path == "/api/auth/me":
            user = self._user()
            cfg = access.get_config()
            owner_key = user["name"] if user else ("local" if self._is_local() else None)
            user_st = conversations.get_prefs(owner_key).get("start_tab", "") if owner_key else ""
            global_st = conversations.get_prefs("__global__").get("start_tab", "")
            self._send_json(200, {
                "auth_enabled": access.has_users(),
                "user": user["name"] if user else None,
                "perms": self._effective_perms(),
                "is_local": self._is_local(),
                "is_admin": self._is_admin(),
                "lan": cfg.get("lan"),
                "start_tab": user_st or global_st,
            })
            return

        if parsed_path == "/api/auth/prefs":
            # Preferências do seletor de cor (estilo + personalizadas) do
            # arquivo _preferencias.json; null = ainda não gravado (o
            # cliente usa/sobe o cache local). Sem login e fora do PC
            # local, não vaza preferência de ninguém.
            user = self._user()
            if not user and not self._is_local():
                self._send_json(401, {"ok": False, "message": "Login necessário."})
                return
            prefs = conversations.get_prefs(user["name"] if user else "local")
            self._send_json(200, {
                "ok": True,
                "color_picker_style": prefs.get("color_picker_style"),
                "custom_colors": prefs.get("custom_colors"),
            })
            return

        if parsed_path == "/api/access":
            if not self._guard("admin"):
                return
            cfg = access.get_config()
            self._send_json(200, {"config": cfg, "users": access.list_users(),
                                  "machines": access.list_machines(),
                                  "deglutidor_remoto": deglutidor_remoto.get_config(),
                                  "lan_ips": access.lan_addresses(),
                                  "running_port": self.server.server_port, "bound_host": self.server.server_address[0],
                                  "is_local": self._is_local(), "https": access.https_status(),
                                  "lan_active": access.lan_effective(), "risk_text": access.LAN_RISK_TEXT})
            return

        if parsed_path == "/api/status":
            if not self._guard("chat"):
                return
            load_env()
            self._send_json(200, {
                "status": "ok",
                "port": self.server.server_port,
                "providers": {p: bool(router.provider_key(p)) for p in router.PROVIDERS},
            })
            return

        if parsed_path == "/api/custom-providers":
            if not self._guard("admin"):
                return
            router.load_env()
            self._send_json(200, {"providers": router.list_custom_providers(), "positions": router.CUSTOM_POSITIONS,
                                  "uses": router.CUSTOM_USES})
            return

        if parsed_path == "/api/characters":
            if not self._guard("imagens"):
                return
            self._send_json(200, {"characters": [characters.public(c) for c in characters.list_characters()]})
            return

        if parsed_path.startswith("/api/characters/img/"):
            if not self._guard("imagens"):
                return
            p = characters.image_path(urllib.parse.unquote(parsed_path.rsplit("/", 1)[-1]))
            if not p:
                self._send_json(404, {"error": "Imagem não encontrada"})
                return
            with open(p, "rb") as f:
                data = f.read()
            self.send_response(200)
            self._security_headers()
            self.send_header("Content-Type", IMAGE_TYPES.get(os.path.splitext(p)[1].lower(), "application/octet-stream"))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return

        if parsed_path == "/api/image/sd-info":
            # modelos e LoRAs do SD deste PC ou de um servidor SD de outro PC (provedor personalizado de imagens)
            if not self._guard("imagens"):
                return
            pid = (urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id") or ["sdlocal"])[0]
            try:
                self._send_json(200, {"ok": True, **image_providers.sd_info(pid)})
            except image_providers.ImageError as e:
                self._send_json(502, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/comic/layouts":
            if not self._guard("imagens"):
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            paper = (qs.get("paper") or [None])[0]
            if paper is None and "dpi" not in qs and "bleed_mm" not in qs:
                self._send_json(200, comic_layouts.layouts())
                return
            try:
                dpi = int((qs.get("dpi") or ["300"])[0])
                bleed_mm = float((qs.get("bleed_mm") or ["0"])[0])
                self._send_json(200, comic_layouts.layouts(paper=paper or "A4", dpi=dpi, bleed_mm=bleed_mm))
            except (ValueError, KeyError, comic_layouts.LayoutError) as e:
                self._send_json(400, {"ok": False, "message": f"Parâmetros de layout inválidos: {e}"})
            return

        if parsed_path == "/api/lore/universes":
            if not (access.decide("chat", self._is_local(), self._user())[0] or access.decide("imagens", self._is_local(), self._user())[0]):
                self._send_json(403, {"ok": False, "message": "Sem permissão."})
                return
            self._send_json(200, {
                "ok": True,
                "universes": lore_universe.list_universes(owner=self._owner(), is_admin=self._is_admin()),
                "roles": [{"id": r[0], "label": r[1]} for r in lore_universe.WORK_ROLES],
            })
            return

        if parsed_path == "/api/image/exists":
            if not self._guard("imagens"):
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            name = (qs.get("name") or [""])[0]
            p = resolve_output_image(name)
            self._send_json(200, {"exists": bool(p), "file_name": name,
                                  "has_btpic": bool(p and os.path.isfile(sidecar_btpic_path(p)))})
            return

        if parsed_path == "/api/image/btpic":
            # Projeto editável (camadas) salvo junto com uma imagem da galeria
            if not self._guard("imagens"):
                return
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            name = (qs.get("name") or [""])[0]
            p = resolve_output_image(name)
            bp = sidecar_btpic_path(p) if p else ""
            if not p or not self._can_see_image(name) or not os.path.isfile(bp):
                self._send_json(404, {"ok": False, "message": "Sem projeto .btpic para esta imagem."})
                return
            with open(bp, "rb") as f:
                raw = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
            return

        if parsed_path == "/api/images":
            if not self._guard("imagens"):
                return
            items = sync_output_images()
            self._annotate_adult(items)
            admin, me = self._is_admin(), self._owner()
            if not admin:
                items = [i for i in items if i.get("owner") == me]
            self._send_json(200, {"ok": True, "images": items, "is_admin": admin, "me": me})
            return

        if parsed_path == "/api/conversations":
            if not self._guard("chat"):
                return
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            admin = self._is_admin()
            everyone = admin and query.get("all", ["0"])[0] == "1"
            self._send_json(200, {"ok": True, "me": self._owner(), "mine": list(self._owner_keys()), "is_admin": admin,
                                  "prefs": conversations.get_prefs(self._owner()),
                                  "conversations": conversations.list_for(self._owner_keys(), admin, everyone)})
            return

        if parsed_path.startswith("/api/conversations/"):
            if not self._guard("chat"):
                return
            try:
                conv = conversations.get(parsed_path.rsplit("/", 1)[1], self._owner_keys(), self._is_admin())
            except conversations.ConversationError as e:
                self._send_json(404, {"ok": False, "message": str(e)})
                return
            self._send_json(200, {"ok": True, "conversation": {**conv, "can_edit": conversations.can_edit(conv, self._owner_keys()),
                                                                "info": conversations.summary(conv)}})
            return

        if parsed_path == "/api/image/options":
            if not self._guard("imagens"):
                return
            opts = image_providers.options()
            opts["_pdf"] = doc_extract.pdf_support()
            self._send_json(200, opts)
            return

        if parsed_path == "/api/providers":
            if not self._guard("chat"):
                return
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            st = router.status(refresh=query.get("refresh", ["0"])[0] == "1")
            st["providers"].insert(0, deglutidor_local.provider_entry())
            st["local_gguf_runner"] = local_gguf_runner.status()
            self._send_json(200, st)
            return

        if parsed_path == "/api/demo":
            if not self._guard_any(["chat", "imagens"]):
                return
            self._send_json(200, {"ok": True, **router.demo_status()})
            return

        if parsed_path == "/api/models/availability":
            if not self._guard("chat"):
                return
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            self._send_json(200, {"ok": True, "models": router.model_availability(query.get("m", [])[:200])})
            return

        if parsed_path in ("/v1/models", "/models"):
            if not self._guard("chat"):
                return
            self._send_json(200, {
                "object": "list",
                "data": [
                    {"id": "auto", "object": "model", "owned_by": "router"},
                    {"id": "gemini-flash-latest", "object": "model", "owned_by": "gemini"},
                    {"id": "groq/openai/gpt-oss-120b", "object": "model", "owned_by": "groq"},
                    {"id": "groq/llama-3.3-70b-versatile", "object": "model", "owned_by": "groq"},
                    {"id": "openrouter/auto-free", "object": "model", "owned_by": "openrouter"},
                    {"id": "claude/auto", "object": "model", "owned_by": "anthropic"},
                    {"id": "chatgpt/auto", "object": "model", "owned_by": "openai"},
                    {"id": "ollama/auto", "object": "model", "owned_by": "ollama"},
                    {"id": "openai/gpt-5.3-codex", "object": "model", "owned_by": "pollinations"},
                    {"id": "deepseek-chat", "object": "model", "owned_by": "deepseek"},
                    {"id": "deepseek-reasoner", "object": "model", "owned_by": "deepseek"},
                    {"id": "deepseek/deepseek-v4.1-flash", "object": "model", "owned_by": "pollinations"},
                    {"id": "openai/gpt-5.4-mini", "object": "model", "owned_by": "pollinations"},
                    {"id": "moonshotai/kimi-k3.1-pro", "object": "model", "owned_by": "pollinations"},
                    {"id": "x-ai/grok-4.6", "object": "model", "owned_by": "pollinations"},
                ] + [{"id": f"{c}/auto", "object": "model", "owned_by": c} for c in router.custom_ids()]
            })
            return

        if parsed_path == "/api/tools/status":
            if not self._guard("admin"):
                return
            self._send_json(200, _local_tools_status())
            return

        if parsed_path == "/api/config/console-log":
            self._send_json(200, {"ok": True, "monitor_network": bool(globals().get("MONITOR_NETWORK", False))})
            return

        if parsed_path == "/api/config/app-window":
            self._send_json(200, {"ok": True, "app_window": bool(conversations.get_prefs("__global__").get("app_window"))})
            return

        if parsed_path == "/api/video/rigs":
            if not self._guard("imagens"):
                return
            self._send_json(200, {"ok": True, "rigs": _load_custom_rigs()})
            return

        if parsed_path.startswith("/imagens/"):
            if not self._guard("imagens"):
                return
            img_name = urllib.parse.unquote(parsed_path[len("/imagens/"):])
            img_path = resolve_output_image(img_name)
            if img_path and not self._can_see_image(img_name):
                img_path = None
            if not img_path:
                sync_output_images()
                self._send_json(404, {"error": "Imagem nao encontrada"})
                return
            with open(img_path, "rb") as f:
                data = f.read()
            self.send_response(200)
            self.send_header("Content-Type", IMAGE_TYPES.get(os.path.splitext(img_path)[1].lower(), "application/octet-stream"))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return

        if parsed_path.startswith("/api/video/asset/"):
            if not self._guard("imagens"):
                return
            asset_name = urllib.parse.unquote(parsed_path[len("/api/video/asset/"):])
            asset_path = video_assets.resolve_video_asset(asset_name)
            if not asset_path:
                self._send_json(404, {"error": "Asset de vídeo não encontrado"})
                return
            ext = os.path.splitext(asset_path)[1].lower()
            ctype = video_assets.VIDEO_MIME_TYPES.get(ext, "application/octet-stream")
            file_size = os.path.getsize(asset_path)
            range_hdr = self.headers.get("Range") or ""
            m = re.match(r"bytes=(\d*)-(\d*)", range_hdr.strip())
            if m:
                start = int(m.group(1)) if m.group(1) else 0
                end = int(m.group(2)) if m.group(2) else file_size - 1
                end = min(end, file_size - 1)
                if start > end or start >= file_size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.end_headers()
                    return
                length = end - start + 1
                self.send_response(206)
                self._security_headers()
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                self.send_header("Content-Length", str(length))
                self.end_headers()
                with open(asset_path, "rb") as f:
                    f.seek(start)
                    self.wfile.write(f.read(length))
                return
            self.send_response(200)
            self._security_headers()
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(file_size))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            with open(asset_path, "rb") as f:
                while True:
                    chunk = f.read(256 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            return

        self._send_json(404, {"error": "Rota nao encontrada"})

    def do_POST(self):
        parsed_path = urllib.parse.urlparse(self.path).path
        if self._rate_limited(parsed_path):
            return
        try:
            content_length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            content_length = 0
        if content_length > MAX_BODY:
            self._send_json(413, {"ok": False, "message": "Pedido grande demais (máx. 60 MB por pedido). Se precisar enviar um arquivo maior, contate o administrador."})
            self.close_connection = True
            return
        body = self.rfile.read(content_length) if content_length > 0 else b"{}"

        # Nenhum POST aceito de outros sites (protege suas chaves e configurações de páginas maliciosas)
        if not self._origin_ok():
            self._send_json(403, {"ok": False, "error": "Origem não permitida", "message": "Origem não permitida"})
            return

        if parsed_path == "/api/video/transcribe":
            # Transcrição opcional p/ Gerar SRT: Whisper local se
            # instalado ou provedor já configurado (Groq/OpenAI).
            # Só por clique explícito; IA desabilitada bloqueia.
            if not self._guard("imagens", check_origin=True):
                return
            req = self._read_json(body)
            if req.get("ai_disabled"):
                self._send_json(403, {"ok": False, "message": "Recursos de IA desativados nas Configurações do Studio — a transcrição fica bloqueada. Gere o SRT das camadas de texto da timeline ou reative a IA."})
                return
            data = req.get("audio_wav_base64") or ""
            if not isinstance(data, str) or not data or len(data) > 64 * 1024 * 1024:
                self._send_json(400, {"ok": False, "message": "Áudio inválido ou grande demais para transcrever."})
                return
            try:
                wav = base64.b64decode(data, validate=True)
            except Exception:
                self._send_json(400, {"ok": False, "message": "Áudio inválido (base64)."})
                return
            try:
                cues, recognizer = transcribe.transcribe_wav(wav)
            except transcribe.TranscribeError as e:
                self._send_json(502, {"ok": False, "message": str(e)})
                return
            self._send_json(200, {"ok": True, "cues": cues, "recognizer": recognizer})
            return

        if parsed_path == "/api/vtuber/state":
            if not self._is_local():
                self._send_json(403, {"ok": False, "error": "Estado VTuber disponível apenas neste PC (localhost)."})
                return
            if len(body) > 12 * 1024 * 1024:
                self._send_json(413, {"ok": False, "error": "Estado VTuber grande demais."})
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            if not isinstance(req, dict):
                req = {}
            with _VTUBER_LOCK:
                if req.get("source") in ("simulated", "tracking"):
                    _VTUBER_STATE["source"] = req["source"]
                if "params" in req:
                    _VTUBER_STATE["params"] = _vtuber_sanitize_params(req.get("params"))
                if "config" in req:
                    cfg = _vtuber_sanitize_config(req.get("config"))
                    if cfg is not None and cfg != _VTUBER_STATE.get("config"):
                        _VTUBER_STATE["config"] = cfg
                        _VTUBER_STATE["configRev"] = int(
                            _VTUBER_STATE.get("configRev") or 0) + 1
                if "pendingVideo" in req:
                    pv = req.get("pendingVideo")
                    _VTUBER_STATE["pendingVideo"] = pv if isinstance(pv, dict) and pv.get("video_url") else None
                _VTUBER_STATE["updatedAt"] = int(time.time() * 1000)
                snapshot = dict(_VTUBER_STATE)
            self._send_json(200, {"ok": True, "updatedAt": snapshot["updatedAt"]})
            return

        if parsed_path in ("/api/auth/login", "/api/auth/logout"):
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            if parsed_path.endswith("/logout"):
                tok = None
                for part in (self.headers.get("Cookie") or "").split(";"):
                    k, _, v = part.strip().partition("=")
                    if k == "bt_session":
                        tok = v
                if tok:
                    access.logout(tok)
                self._send_json_cookie(200, {"ok": True}, self._session_cookie("", 0))
                return
            token, msg = access.login(req.get("user"), req.get("password"), self.client_address[0])
            if not token:
                self._send_json(401, {"ok": False, "message": msg})
                return
            self._send_json_cookie(200, {"ok": True, "user": req.get("user")},
                                   self._session_cookie(token, access.SESSION_TTL))
            return

        if parsed_path == "/api/auth/prefs":
            user = self._user()
            is_loc = self._is_local()
            if not user and not is_loc:
                self._send_json(401, {"ok": False, "message": "Login necessário para salvar preferência de perfil."})
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            color_values, color_err = sanitize_color_prefs(req)
            if color_err:
                self._send_json(400, {"ok": False, "message": color_err})
                return
            target_key = "__global__" if (req.get("global_default") and (self._is_admin() or is_loc)) else (user["name"] if user else "local")
            values = dict(color_values)
            if "start_tab" in req or not color_values:
                st = str(req.get("start_tab") or "").strip()
                if st in ("about", "config:about") or not re.fullmatch(r"[a-z0-9_:-]{0,64}", st):
                    self._send_json(400, {"ok": False, "message": "Tela inicial inválida."})
                    return
                values["start_tab"] = st
            prefs = conversations.set_prefs(target_key, **values)
            self._send_json(200, {"ok": True, "start_tab": prefs.get("start_tab", ""),
                                  "color_picker_style": prefs.get("color_picker_style"),
                                  "custom_colors": prefs.get("custom_colors"),
                                  "global": target_key == "__global__"})
            return

        if parsed_path == "/api/config/console-log":
            if not self._is_local() and not self._is_admin():
                self._send_json(403, {"ok": False, "message": "Acesso negado."})
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            globals()["MONITOR_NETWORK"] = bool(req.get("monitor_network"))
            self._send_json(200, {"ok": True, "monitor_network": globals()["MONITOR_NETWORK"]})
            return

        if parsed_path == "/api/config/app-window":
            if not self._is_local() and not self._is_admin():
                self._send_json(403, {"ok": False, "message": "Acesso negado."})
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            enabled = bool(req.get("app_window"))
            conversations.set_prefs("__global__", app_window=enabled)
            self._send_json(200, {"ok": True, "app_window": enabled})
            return

        if parsed_path in ("/api/fonts/import", "/api/fonts/delete"):
            # importar/apagar fonte mexe nos arquivos do app: só quem pode usar o editor de imagens
            if not self._guard("imagens"):
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            try:
                if parsed_path.endswith("/import"):
                    self._send_json(200, {"ok": True, "font": import_user_font(req.get("name"), req.get("data"))})
                else:
                    fid = str(req.get("id") or "")
                    path, _ = resolve_font_file(fid) if fid.startswith("usr:") else (None, None)
                    if not path:
                        self._send_json(404, {"ok": False, "message": "Fonte não encontrada."})
                    else:
                        os.remove(path)
                        self._send_json(200, {"ok": True})
            except ValueError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except OSError as e:
                self._send_json(500, {"ok": False, "message": f"Não foi possível gravar a fonte: {e}"})
            return

        if parsed_path in ("/api/patterns/save", "/api/patterns/delete"):
            if not self._guard("imagens"):
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            try:
                if parsed_path.endswith("/save"):
                    self._send_json(200, {"ok": True, "pattern": save_pattern(req)})
                else:
                    ok = delete_pattern(str(req.get("id") or ""))
                    self._send_json(200 if ok else 404, {"ok": ok, "message": "" if ok else "Padrão não encontrado."})
            except ValueError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except OSError as e:
                self._send_json(500, {"ok": False, "message": f"Não foi possível gravar o padrão: {e}"})
            return

        if parsed_path in ("/api/brushes/save", "/api/brushes/delete"):
            # salvar/apagar ponta mexe nos arquivos do app: só quem pode usar o editor de imagens
            if not self._guard("imagens"):
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            try:
                if parsed_path.endswith("/save"):
                    self._send_json(200, {"ok": True, "brush": save_brush(req)})
                else:
                    ok = delete_brush(str(req.get("id") or ""))
                    self._send_json(200 if ok else 404, {"ok": ok, "message": "" if ok else "Ponta não encontrada."})
            except ValueError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except OSError as e:
                self._send_json(500, {"ok": False, "message": f"Não foi possível gravar a ponta: {e}"})
            return

        if parsed_path == "/api/guide3d/config":
            if not self._is_local() and not self._is_admin():
                self._send_json(403, {"ok": False, "message": "Acesso negado."})
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            new_dir = str(req.get("models_dir") or "").strip()
            if new_dir:
                new_dir = os.path.abspath(os.path.expanduser(new_dir))
                try:
                    os.makedirs(new_dir, exist_ok=True)
                except Exception as e:
                    self._send_json(400, {"ok": False, "message": f"Não foi possível acessar a pasta: {e}"})
                    return
            conversations.set_prefs("__global__", models3d_dir=new_dir)
            self._send_json(200, {
                "ok": True,
                "models_dir": get_models3d_dir(),
                "default_dir": get_default_models3d_dir(),
            })
            return

        if parsed_path == "/api/guide3d/save":
            if not self._is_local() and not self._is_admin():
                self._send_json(403, {"ok": False, "message": "Acesso negado."})
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            fn = os.path.basename(str(req.get("filename") or "").strip())
            data = req.get("data")
            ext_dir = get_models3d_dir()
            if not fn or not fn.lower().endswith(".json") or not _valid_model_filename(fn) or not isinstance(data, dict) or not ext_dir:
                self._send_json(400, {"ok": False, "message": "Nome ou dados de modelo inválidos."})
                return
            os.makedirs(ext_dir, exist_ok=True)
            target = os.path.abspath(os.path.join(ext_dir, fn))
            base = os.path.abspath(ext_dir)
            if os.path.commonpath([base, target]) != base:
                self._send_json(400, {"ok": False, "message": "Caminho inválido."})
                return
            try:
                tmp = f"{target}.{os.getpid()}.tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False)
                os.replace(tmp, target)
                self._send_json(200, {"ok": True, "filename": fn, "dir": ext_dir})
            except Exception as e:
                self._send_json(500, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/guide3d/delete":
            if not self._is_local() and not self._is_admin():
                self._send_json(403, {"ok": False, "message": "Acesso negado."})
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            fn = os.path.basename(str(req.get("filename") or "").strip())
            ext_dir = get_models3d_dir()
            if not fn or not _valid_model_filename(fn) or not ext_dir:
                self._send_json(400, {"ok": False, "message": "Arquivo inválido."})
                return
            target = os.path.abspath(os.path.join(ext_dir, fn))
            base = os.path.abspath(ext_dir)
            if os.path.commonpath([base, target]) != base or not os.path.isfile(target):
                self._send_json(404, {"ok": False, "message": "Arquivo não encontrado na pasta de modelos."})
                return
            try:
                os.remove(target)
                self._send_json(200, {"ok": True, "deleted": fn})
            except Exception as e:
                self._send_json(500, {"ok": False, "message": str(e)})
            return

        if parsed_path in ("/api/deglutidor", "/api/deglutidor/parear"):
            self._handle_deglutidor(parsed_path, body)
            return

        if parsed_path.startswith("/api/access/"):
            if not self._guard("admin", check_origin=True):
                return
            self._handle_access(parsed_path, body)
            return

        if parsed_path == "/api/image":
            if not self._guard("imagens"):
                return
            self._handle_image(body)
            return

        if parsed_path == "/api/extract":
            # Texto de anexos (.docx/.md/.txt/.pdf) para usar como referência
            if not self._guard_any(["chat", "imagens"], check_origin=True):
                return
            req = self._read_json(body)
            try:
                raw = base64.b64decode((req.get("data") or "").split(",", 1)[-1])
            except Exception:
                self._send_json(400, {"ok": False, "message": "Arquivo inválido."})
                return
            if len(raw) > 20 * 1024 * 1024:
                self._send_json(400, {"ok": False, "message": "Arquivo muito grande (máx. 20 MB)."})
                return
            try:
                text, warn = doc_extract.extract(req.get("name") or "", raw)
            except doc_extract.ExtractError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
                return
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Não consegui ler o arquivo: {e}"})
                return
            self._send_json(200, {"ok": True, "text": text, "chars": len(text), "warning": warn})
            return

        if parsed_path == "/api/image/cancel":
            if not self._guard("imagens", check_origin=True):
                return
            stopped = False
            try:
                import sd_local
                if sd_local._proc.get("p") and sd_local._proc["p"].poll() is None:
                    sd_local.stop_server()
                    stopped = True
            except Exception:
                pass
            self._send_json(200, {"ok": True, "stopped_sd": stopped, "message": "Geração cancelada."})
            return

        if parsed_path == "/api/prompt-assist":
            if not self._guard("imagens", check_origin=True):
                return
            req = self._read_json(body)
            mode = (req.get("mode") or "plan").strip().lower()
            instr = req.get("instruction") or ""
            ref_text = req.get("text") or ""
            lay_id = req.get("layout") or ""
            lay_text = req.get("layout_text") or ""
            sfx_text = req.get("sfx_text") or ""
            if mode == "auto":
                use_single = not prompt_assist.is_multi_panel(instr, ref_text, lay_id, lay_text, sfx_text)
            else:
                use_single = (mode == "single")
            if not instr.strip() and not (use_single and ref_text.strip()):
                self._send_json(400, {"ok": False, "message": "Escreva o que você quer (ex.: página de 5 quadros...)."})
                return
            images = [u for u in (req.get("images") or []) if isinstance(u, str) and u.startswith("data:image/")][:6]
            for name in (req.get("image_names") or [])[:6]:
                u = self._gallery_data_url(name)
                if u:
                    images.append(u)
            # fichas: as marcadas no painel + (opcional) as citadas pelo nome no pedido/texto
            ids = [i for i in (req.get("characters") or []) if isinstance(i, str)]
            if req.get("auto_characters", True):
                ids += characters.detect(instr, ref_text)
            chars = []
            for cid in dict.fromkeys(ids):
                c = characters.get(cid)
                if c:
                    c = dict(c)
                    c["image_data"] = [u for u in (characters.image_data_url(n) for n in c.get("images", [])[:2]) if u]
                    chars.append(c)
            try:
                if use_single:
                    out = prompt_assist.single(instr, ref_text, images[:6],
                                               req.get("model"), req.get("generator") or "pollinations", characters=chars[:6])
                    self._send_json(200, {"ok": True, "kind": "single", **out})
                    return
                plan = prompt_assist.plan(instr or ref_text[:400], ref_text, images[:6],
                                          req.get("model"), req.get("generator") or "pollinations",
                                          characters=chars[:6], layout=lay_id,
                                          layout_text=lay_text, sfx_text=sfx_text,
                                          sfx_mode=req.get("sfx_mode") or "overlay")
            except prompt_assist.AssistError as e:
                self._send_json(502, {"ok": False, "message": str(e)})
                return
            self._send_json(200, {"ok": True, "kind": "panels", **plan})
            return

        if parsed_path == "/api/editor/alt-text-ai":
            # Rascunho de texto alternativo por IA (Editor de Imagens).
            # Só chega aqui por clique explícito no botão do diálogo;
            # IA desabilitada no Studio (bt_ai_disabled, enviado pelo
            # cliente que leu o interruptor) = nenhuma chamada.
            if not self._guard("imagens", check_origin=True):
                return
            req = self._read_json(body)
            if req.get("ai_disabled"):
                self._send_json(403, {"ok": False, "message": "Recursos de IA desativados nas Configurações do Studio — a autogeração fica desabilitada. A descrição manual continua funcionando."})
                return
            mode = (req.get("mode") or "page").strip().lower()
            if mode not in ("page", "panels"):
                self._send_json(400, {"ok": False, "message": "Modo inválido (page ou panels)."})
                return
            direction = (req.get("direction") or "ocidental").strip().lower()
            if direction not in ("ocidental", "manga"):
                self._send_json(400, {"ok": False, "message": "Direção de leitura inválida."})
                return
            images = req.get("images") or []
            if (not isinstance(images, list) or not images or len(images) > 16
                    or any(not isinstance(u, str)
                           or not u.startswith(("data:image/png;base64,",
                                                "data:image/jpeg;base64,",
                                                "data:image/webp;base64,"))
                           or len(u) > 4 * 1024 * 1024 for u in images)
                    or sum(len(u) for u in images) > 24 * 1024 * 1024):
                self._send_json(400, {"ok": False, "message": "Imagens inválidas ou grandes demais para o rascunho."})
                return
            try:
                panel_count = int(req.get("panel_count") or 0)
            except (TypeError, ValueError):
                panel_count = 0
            if mode == "panels" and (panel_count < 1 or panel_count > 16
                                     or len(images) != panel_count):
                self._send_json(400, {"ok": False, "message": "Para descrever por quadro, envie uma imagem por quadro (1 a 16 quadros)."})
                return
            if mode == "page" and len(images) != 1:
                self._send_json(400, {"ok": False, "message": "Para descrever a página inteira, envie uma imagem da página."})
                return
            try:
                out = prompt_assist.describe_alt_text(
                    images, mode=mode, direction=direction,
                    panel_count=panel_count)
            except prompt_assist.AssistError as e:
                self._send_json(502, {"ok": False, "message": str(e)})
                return
            self._send_json(200, {"ok": True, **out})
            return

        if parsed_path == "/api/comic/layouts":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            action = req.get("action")
            try:
                if action == "import":
                    lay = comic_layouts.import_bw_layout(req.get("name") or "", req.get("data_url") or "")
                    self._send_json(200, {"ok": True, "layout": lay,
                                          "message": f"Modelo '{lay['name']}' criado com {lay['count']} quadro(s)."})
                elif action == "delete":
                    comic_layouts.delete_custom(req.get("id") or "")
                    self._send_json(200, {"ok": True, "message": "Modelo personalizado removido."})
                else:
                    self._send_json(400, {"ok": False, "message": "Ação inválida."})
            except comic_layouts.LayoutError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/characters":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            action = req.get("action")
            try:
                if action == "save":
                    c = characters.save_character(req)
                    self._send_json(200, {"ok": True, "message": f"Ficha de {c['name']} salva.",
                                          "character": characters.public(c)})
                elif action == "delete":
                    characters.delete_character(req.get("id"))
                    self._send_json(200, {"ok": True, "message": "Ficha apagada."})
                elif action == "describe":
                    imgs = [u for u in (req.get("images") or []) if isinstance(u, str) and u.startswith("data:image/")]
                    c = characters.get(req.get("id")) if req.get("id") else None
                    if c:
                        imgs += [u for u in (characters.image_data_url(n) for n in c.get("images", [])) if u]
                    d = prompt_assist.describe_character(imgs[:4], req.get("name") or (c or {}).get("name", ""),
                                                         req.get("hint") or "", req.get("model"))
                    self._send_json(200, {"ok": True, **d})
                elif action == "detect":
                    self._send_json(200, {"ok": True, "ids": characters.detect(req.get("text") or "")})
                elif action == "dataset":
                    p = characters.dataset_zip(req.get("id"))
                    with open(p, "rb") as f:
                        data = f.read()
                    self.send_response(200)
                    self._security_headers()
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Disposition", f'attachment; filename="{os.path.basename(p)}"')
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                else:
                    self._send_json(400, {"ok": False, "message": "Ação inválida."})
            except characters.CharacterError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except prompt_assist.AssistError as e:
                self._send_json(502, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/godot/export":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            try:
                out = godot_export.export(req, get_output_images_dir(), resolve_output_image)
            except godot_export.ExportError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
                return
            self._send_json(200, {"ok": True, **out})
            return

        if parsed_path == "/api/godot/download":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            p = godot_export.zip_path(req.get("name") or "", get_output_images_dir())
            if not p:
                self._send_json(404, {"ok": False, "message": "Pacote não encontrado."})
                return
            with open(p, "rb") as f:
                data = f.read()
            self.send_response(200)
            self._security_headers()
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="{os.path.basename(p)}"')
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        if parsed_path == "/api/sff/parse":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            raw_b64 = (req.get("data") or "").split(",", 1)[-1]
            try:
                raw = base64.b64decode(raw_b64)
                parsed = sff_importer.parse_sff(raw)
            except sff_importer.SFFError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
                return
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao ler .sff: {e}"})
                return
            self._send_json(200, {"ok": True, **parsed})
            return

        if parsed_path == "/api/spritesheet/export":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            raw_b64 = (req.get("image_data") or "").split(",", 1)[-1]
            try:
                png_bytes = base64.b64decode(raw_b64)
                fn = sprite_export.export_spritesheet_single if req.get("single") else sprite_export.export_spritesheet_bundle
                extra = {} if req.get("single") else {"normalize_cell": int(req.get("normalize_cell") or 0)}
                zip_bytes, fname, ctype = fn(
                    req.get("format") or "godot",
                    req.get("name") or "spritesheet",
                    png_bytes,
                    int(req.get("width") or 0),
                    int(req.get("height") or 0),
                    req.get("animations") or [],
                    req.get("res_prefix") or "res://assets/",
                    **extra,
                )
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao exportar spritesheet: {e}"})
                return
            self.send_response(200)
            self._security_headers()
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
            self.send_header("Content-Length", str(len(zip_bytes)))
            self.end_headers()
            self.wfile.write(zip_bytes)
            return

        if parsed_path == "/api/spritesheet/import-zip":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            raw_b64 = (req.get("data") or "").split(",", 1)[-1]
            try:
                zip_bytes = base64.b64decode(raw_b64)
                parsed = sprite_export.parse_spritesheet_zip(zip_bytes, req.get("name") or "spritesheet")
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao importar .zip: {e}"})
                return
            self._send_json(200, {"ok": True, **parsed})
            return

        if parsed_path == "/api/editor/export-psd":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            try:
                w = int(req.get("width") or 1)
                h = int(req.get("height") or 1)
                merged_rgba = base64.b64decode(req.get("merged_rgba_b64") or "")
                layers_in = []
                for lyr in (req.get("layers") or []):
                    layers_in.append({
                        "name": lyr.get("name") or "Camada",
                        "opacity": float(lyr.get("opacity", 1.0)),
                        "visible": bool(lyr.get("visible", True)),
                        "blend": lyr.get("blend") or "source-over",
                        "section_type": lyr.get("section_type"),
                        "rgba": base64.b64decode(lyr.get("rgba_b64") or ""),
                        "mask": (base64.b64decode(lyr.get("mask_b64"))
                                 if lyr.get("mask_b64") else None),
                        "mask_enabled": lyr.get("maskEnabled", True),
                        "clip_to_below": bool(lyr.get("clipToBelow")),
                        "fill_opacity": lyr.get("fillOpacity", 1),
                        "blend_if": lyr.get("blendIf"),
                    })
                psd_bytes = psd_export.export_psd(w, h, layers_in, merged_rgba)
                fname = re.sub(r"[^\w.-]", "_", os.path.splitext(req.get("name") or "pagina")[0]) + ".psd"
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "image/vnd.adobe.photoshop")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(psd_bytes)))
                self.end_headers()
                self.wfile.write(psd_bytes)
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao exportar .psd: {e}"})
            return

        if parsed_path == "/api/editor/export-pdf":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            try:
                w = int(req.get("width") or 1)
                h = int(req.get("height") or 1)
                merged_rgba = base64.b64decode(req.get("merged_rgba_b64") or "")
                # O editor envia paper/dpi/paper_mm: com paper, a MediaBox sai em
                # pontos a partir de mm (A4=595x842); sem paper, comportamento
                # legado (px como pontos) é preservado por export_image_pdf.
                paper = req.get("paper") or None
                try:
                    dpi = int(req.get("dpi") or 150)
                except (TypeError, ValueError):
                    dpi = 150
                # PDF marcado (v1.10.29): só com include_alt_text e sem o
                # opt-out geral das descrições; a descrição é a definida
                # pelo autor na página (alt_text/alt_panels enviados).
                alt_text = None
                title = None
                if req.get("include_alt_text") and not req.get("alt_opt_out"):
                    alt_text = psd_export._compose_page_alt(req) or None
                    title = str(req.get("name") or "").strip() or None
                pdf_bytes = psd_export.export_image_pdf(
                    w, h, merged_rgba, paper=paper, dpi=dpi,
                    alt_text=alt_text, title=title)
                fname = re.sub(r"[^\w.-]", "_", os.path.splitext(req.get("name") or "pagina")[0]) + ".pdf"
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(pdf_bytes)))
                self.end_headers()
                self.wfile.write(pdf_bytes)
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao exportar .pdf: {e}"})
            return

        if parsed_path == "/api/image/export-pdf":
            # PDF multi-página a partir de páginas-imagem (via simples offline).
            # /api/editor/export-pdf continua existindo para página única.
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            try:
                opts = req.get("options") if isinstance(req.get("options"), dict) else {}
                if opts.get("faithful") or req.get("faithful"):
                    # Via fiel (navegador) não implementada nesta rota: contrato 501 com hint,
                    # como /api/doc/export-pdf-fiel faz quando não há navegador.
                    info = doc_editor.pdf_browser_info()
                    hint = info.get("hint") if not info.get("ok") else (
                        "A exportação fiel de imagens via navegador ainda não está implementada; "
                        "use a via simples offline (sem 'faithful').")
                    self._send_json(501, {"ok": False, "missing_browser": not info.get("ok"), "message": hint})
                    return
                pages = req.get("pages") or []
                if not pages and (req.get("png_b64") or req.get("merged_rgba_b64")):
                    pages = [req]  # compat: payload de página única
                if not isinstance(pages, list) or not pages:
                    self._send_json(400, {"ok": False, "message": "Envie 'pages' com ao menos 1 página."})
                    return
                if len(pages) > 200:
                    self._send_json(400, {"ok": False, "message": "Máximo de 200 páginas por exportação."})
                    return

                def _norm(pg):
                    pg = dict(pg) if isinstance(pg, dict) else {}
                    if pg.get("merged_rgba_b64") and not pg.get("rgba_b64"):
                        pg["rgba_b64"] = pg["merged_rgba_b64"]
                    return pg

                pages = [_norm(p) for p in pages]
                covers = opts.get("covers") if isinstance(opts.get("covers"), dict) else {}
                if covers:
                    opts = dict(opts, covers={k: _norm(v) for k, v in covers.items() if isinstance(v, dict)})
                # PDF marcado (v1.10.29): include_alt_text/alt_opt_out e o
                # título vêm nas options (ou no corpo, por compatibilidade);
                # as descrições vão em cada página (alt_text/alt_panels).
                opts = dict(opts)
                for key in ("include_alt_text", "alt_opt_out", "reading_direction"):
                    if key not in opts and key in req:
                        opts[key] = req.get(key)
                if not opts.get("name") and req.get("name"):
                    opts["name"] = req.get("name")
                pdf_bytes = psd_export.export_image_booklet(pages, opts)
                suffix = {"booklet": "_brochura", "nup2": "_2porfolha"}.get(str(opts.get("layout") or ""), "")
                fname = re.sub(r"[^\w.-]", "_", os.path.splitext(req.get("name") or opts.get("name") or "paginas")[0]) + suffix + ".pdf"
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(pdf_bytes)))
                self.end_headers()
                self.wfile.write(pdf_bytes)
            except (ValueError, KeyError) as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao exportar .pdf: {e}"})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao exportar .pdf: {e}"})
            return

        if parsed_path == "/api/editor/ai-clean-selection":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            data_url = req.get("data_url") or ""
            raw = base64.b64decode(data_url.split(",", 1)[-1]) if "," in data_url else b""
            if not raw:
                self._send_json(400, {"ok": False, "message": "Trecho vazio."})
                return
            try:
                import rembg  # type: ignore
                cleaned = rembg.remove(raw)
                b64 = base64.b64encode(cleaned).decode("ascii")
                self._send_json(200, {"ok": True, "data_url": f"data:image/png;base64,{b64}", "engine": "rembg"})
                return
            except Exception:
                pass
            self._send_json(200, {
                "ok": False,
                "offline_fallback": True,
                "message": "Usando limpeza inteligente local por borda/contraste (rembg não instalado).",
            })
            return

        if parsed_path == "/api/editor/vectorize-svg":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            try:
                w = int(req.get("width") or 1)
                h = int(req.get("height") or 1)
                rgba = base64.b64decode(req.get("rgba_b64") or "")
                mode = (req.get("mode") or "bw").lower()
                smooth = float(req.get("smoothness") or 1.4)
                if mode == "color":
                    svg, count, engine = vectorize_svg.vectorize_color(
                        rgba, w, h, max_colors=int(req.get("max_colors") or 8), smoothness=smooth
                    )
                else:
                    svg, count, engine = vectorize_svg.vectorize_bw(
                        rgba, w, h, threshold=int(req.get("threshold") or 140), smoothness=smooth
                    )
                self._send_json(200, {"ok": True, "svg": svg, "paths": count, "engine": engine})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao vetorizar: {e}"})
            return

        if parsed_path == "/api/video/rigs":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            act = (req.get("action") or "save").lower()
            rigs = _load_custom_rigs()
            if act == "delete":
                key = str(req.get("key") or "")
                rigs.pop(key, None)
                _save_custom_rigs(rigs)
                self._send_json(200, {"ok": True, "rigs": rigs})
                return
            if act == "import":
                incoming = req.get("rigs") or {}
                if isinstance(incoming, dict):
                    for k, v in incoming.items():
                        if isinstance(v, dict) and isinstance(v.get("bones"), list):
                            rigs[str(k)] = v
                elif isinstance(req.get("rig"), dict) and isinstance(req["rig"].get("bones"), list):
                    k = str(req.get("key") or f"custom_{int(time.time())}")
                    rigs[k] = req["rig"]
                _save_custom_rigs(rigs)
                self._send_json(200, {"ok": True, "rigs": rigs})
                return
            key = str(req.get("key") or f"custom_{int(time.time())}")
            rig = req.get("rig")
            if not isinstance(rig, dict) or not isinstance(rig.get("bones"), list):
                self._send_json(400, {"ok": False, "message": "Rig inválido."})
                return
            rigs[key] = rig
            _save_custom_rigs(rigs)
            self._send_json(200, {"ok": True, "rigs": rigs})
            return

        if parsed_path == "/api/video/rig-assist":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            goal = (req.get("prompt") or "").strip()
            if not goal:
                self._send_json(400, {"ok": False, "message": "Descreva o Rig desejado."})
                return
            sys_prompt = (
                "Você cria esqueletos 2D (Rig 2D) em JSON para animações. Responda APENAS JSON válido no formato:\n"
                '{"label":"Nome curto","desc":"Resumo","bones":[{"id":"root","name":"Raiz","parent":null,"len":0,"angle":0,"isRoot":true,"isSpring":false,"ikEnd":false}, ...]}\n'
                "Regras:\n"
                "- O primeiro osso deve ter parent:null, len:0, isRoot:true.\n"
                "- Cada osso filho aponta parent para o id de um osso anterior.\n"
                "- angle é relativo ao pai (em graus, -180..180). Para cima=-90, direita=0, baixo=90, esquerda=180.\n"
                "- Para partes flexíveis/sanfona/mola/cauda, use vários elos curtos (len 12..25) com isSpring:true.\n"
                "- Para pontas de membros/segmentos móveis, marque ikEnd:true."
            )
            try:
                resp_json, info = router.chat_completion({
                    "model": "auto",
                    "messages": [
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": f"Crie o Rig 2D para: {goal}"},
                    ],
                    "temperature": 0.2,
                }, timeout=45)
                raw_txt = (resp_json.get("choices") or [{}])[0].get("message", {}).get("content") or "{}"
                m = re.search(r"\{[\s\S]*\}", raw_txt)
                parsed = json.loads(m.group(0) if m else raw_txt)
                bones_in = parsed.get("bones") or []
                if not isinstance(bones_in, list) or len(bones_in) < 2:
                    raise ValueError("A IA não retornou ossos suficientes.")
                clean_bones = []
                seen_ids = set()
                for idx_b, b in enumerate(bones_in[:24]):
                    bid = re.sub(r"[^\w]", "_", str(b.get("id") or f"b{idx_b}")).strip("_") or f"b{idx_b}"
                    if bid in seen_ids:
                        bid = f"{bid}_{idx_b}"
                    seen_ids.add(bid)
                    is_root = idx_b == 0 or bool(b.get("isRoot"))
                    par = None if idx_b == 0 else (b.get("parent") if b.get("parent") in seen_ids else clean_bones[-1]["id"])
                    clean_bones.append({
                        "id": bid,
                        "name": str(b.get("name") or bid)[:40],
                        "parent": par,
                        "len": 0 if idx_b == 0 else max(4, min(260, int(float(b.get("len") or 40)))),
                        "angle": float(b.get("angle") or 0),
                        "isRoot": bool(is_root and idx_b == 0),
                        "isHead": bool(b.get("isHead")),
                        "isSpring": bool(b.get("isSpring")),
                        "ikEnd": bool(b.get("ikEnd")),
                    })
                self._send_json(200, {
                    "ok": True,
                    "rig": {
                        "label": str(parsed.get("label") or goal)[:50],
                        "desc": str(parsed.get("desc") or "")[:140],
                        "bones": clean_bones,
                    },
                    "provider": info.get("provider"),
                })
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"IA indisponível: {e}"})
            return

        if parsed_path == "/api/video/export-mp4":
            if not self._guard("imagens"):
                return
            import shutil
            import subprocess
            import tempfile
            ffmpeg = shutil.which("ffmpeg")
            if not ffmpeg:
                self._send_json(400, {"ok": False, "message": "FFmpeg não encontrado no PC. Use 'Exportar .WEBM' ou instale o FFmpeg (winget install Gyan.FFmpeg)."})
                return
            req = self._read_json(body)
            data_url = req.get("data_url") or ""
            raw = base64.b64decode(data_url.split(",", 1)[-1]) if "," in data_url else b""
            if not raw:
                self._send_json(400, {"ok": False, "message": "Vídeo vazio."})
                return
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    vin = os.path.join(tmp, "in.webm")
                    vout = os.path.join(tmp, "out.mp4")
                    with open(vin, "wb") as f:
                        f.write(raw)
                    subprocess.run(
                        [ffmpeg, "-y", "-i", vin, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", vout],
                        check=True, capture_output=True, timeout=120,
                    )
                    with open(vout, "rb") as f:
                        mp4_bytes = f.read()
                fname = re.sub(r"[^\w.-]", "_", os.path.splitext(req.get("name") or "animacao")[0]) + ".mp4"
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(mp4_bytes)))
                self.end_headers()
                self.wfile.write(mp4_bytes)
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao converter para .mp4: {e}"})
            return

        if parsed_path == "/api/video/ai-assist":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            goal = (req.get("goal") or "").strip()
            summary = req.get("summary") or {}
            if not goal:
                self._send_json(400, {"ok": False, "message": "Descreva o que deseja animar."})
                return
            sys_prompt = (
                "Você é um assistente técnico de animação 2D (estilo Flash MX). "
                "Responda APENAS JSON válido no formato: "
                '{"message":"resumo curto","ops":[{"action":"set_kf","layer":"Camada 1","frame":1,"x":0,"y":0,"scale":100,"rot":0,"opacity":100,"tween":true}]}. '
                "Ações suportadas: "
                "1) add_layer {action:'add_layer', name:'...'} "
                "2) set_kf {action:'set_kf', layer:'...', frame:int, x:num, y:num, scale:num, rot:num, opacity:0..100, tween:bool} "
                "3) set_total_frames {action:'set_total_frames', total:int}."
            )
            try:
                resp_json, info = router.chat_completion({
                    "model": "auto",
                    "messages": [
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": f"Estado atual: {json.dumps(summary, ensure_ascii=False)}\nPedido: {goal}"},
                    ],
                    "temperature": 0.2,
                }, timeout=45)
                raw_txt = (resp_json.get("choices") or [{}])[0].get("message", {}).get("content") or "{}"
                m = re.search(r"\{[\s\S]*\}", raw_txt)
                parsed = json.loads(m.group(0) if m else raw_txt)
                self._send_json(200, {"ok": True, "plan": parsed, "provider": info.get("provider")})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"IA indisponível: {e}"})
            return

        if parsed_path == "/api/model3d/import-blend":
            if not self._guard("imagens"):
                return
            import blend_importer
            req = self._read_json(body)
            data_url = req.get("data") or ""
            raw = base64.b64decode(data_url.split(",", 1)[-1]) if data_url else b""
            try:
                res = blend_importer.import_blend(raw, req.get("engine") or "auto")
                self._send_json(200, {"ok": True, "blend": res})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao ler .blend: {e}"})
            return

        if parsed_path == "/api/video/import-swf":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            data_url = req.get("data") or ""
            raw = base64.b64decode(data_url.split(",", 1)[-1]) if "," in data_url else b""
            try:
                parsed = swf_importer.parse_swf(raw)
                saved_dir = ""
                saved_count = 0
                if req.get("save_to_folder"):
                    target_dir = (req.get("target_dir") or "").strip()
                    if not target_dir:
                        if not self._is_local():
                            raise ValueError("Seletor de pasta só funciona no PC local.")
                        import tkinter as tk
                        from tkinter import filedialog
                        root = tk.Tk()
                        root.withdraw()
                        root.attributes("-topmost", True)
                        target_dir = filedialog.askdirectory(title="Escolha a pasta para extrair os componentes do .SWF")
                        root.destroy()
                    if target_dir:
                        if not self._can_access_server_files():
                            raise ValueError("Salvar em pasta do servidor só no PC local ou para administradores logados.")
                        saved = swf_importer.save_swf_components(parsed, target_dir)
                        saved_dir = target_dir
                        saved_count = len(saved)
                clean = {
                    k: parsed[k] for k in ("version", "compressed", "width", "height", "fps", "frame_count", "placed_count")
                }
                for bucket in ("images", "sounds", "shapes"):
                    clean[bucket] = [{kk: vv for kk, vv in it.items() if kk != "bytes"} for it in parsed[bucket]]
                self._send_json(200, {"ok": True, "swf": clean, "saved_dir": saved_dir, "saved_count": saved_count})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao ler .SWF: {e}"})
            return

        if parsed_path == "/api/video/import-video":
            if not self._guard("imagens"):
                return
            ctype = (self.headers.get("Content-Type") or "").lower()
            try:
                if "application/json" in ctype:
                    req = self._read_json(body)
                    filename = req.get("name") or "video.mp4"
                    data_url = req.get("data_url") or ""
                    raw = base64.b64decode(data_url.split(",", 1)[-1]) if "," in data_url else b""
                    sep = req.get("separate_audio", True) is not False
                else:
                    filename = urllib.parse.unquote(self.headers.get("X-File-Name") or "video.mp4")
                    raw = body
                    sep = (self.headers.get("X-Separate-Audio") or "1") != "0"
                result = video_assets.import_video_bytes(raw, filename, separate_audio=sep)
                self._send_json(200, result)
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao importar vídeo: {e}"})
            return

        if parsed_path == "/api/tools/install":
            if not self._guard("admin", check_origin=True):
                return
            if not self._is_local():
                self._send_json(403, {"ok": False, "message": "Instalação de motores locais só pode ser disparada no próprio PC."})
                return
            req = self._read_json(body)
            tool = (req.get("tool") or "").strip().lower()
            ok, msg = _start_local_tool_install(tool)
            self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            return

        if parsed_path == "/api/spritesheet/ai-suggest":
            if not self._guard("imagens"):
                return
            req = self._read_json(body)
            summary = req.get("summary") or ""
            try:
                resp_json, info = router.chat_completion({
                    "model": "auto",
                    "messages": [
                        {"role": "system", "content": "Você é especialista em spritesheets de jogos 2D e MUGEN. Responda apenas em JSON válido."},
                        {"role": "user", "content": (
                            f"Com base nestes grupos/frames de spritesheet: {summary}\n"
                            "Sugira nomes de animações (ex: idle, walk, jump, attack), fps e loop no formato JSON: "
                            '{"suggestions": [{"action": 0, "name": "idle", "fps": 8, "loop": true}]}'
                        )},
                    ],
                    "temperature": 0.2,
                }, timeout=25)
                text = (resp_json.get("choices") or [{}])[0].get("message", {}).get("content") or "{}"
                self._send_json(200, {"ok": True, "provider": info.get("provider"), "text": text})
            except Exception as e:
                self._send_json(200, {"ok": False, "offline": True, "message": f"IA indisponível no momento ({e}). Continue usando normalmente offline."})
            return

        if parsed_path == "/api/prompt-fix":
            if not self._guard("imagens", check_origin=True):
                return
            req = self._read_json(body)
            if not (req.get("prompt") or "").strip() or not (req.get("problem") or "").strip():
                self._send_json(400, {"ok": False, "message": "Informe o prompt e o que saiu errado."})
                return
            image = None
            if isinstance(req.get("image_data_url"), str) and req["image_data_url"].startswith("data:image/"):
                image = req["image_data_url"][:12 * 1024 * 1024]
            elif req.get("image_name"):
                image = self._gallery_data_url(req["image_name"])
            try:
                fixed = prompt_assist.fix(req["prompt"], req["problem"], image, req.get("model"),
                                          req.get("generator") or "pollinations", req.get("negative") or "")
            except prompt_assist.AssistError as e:
                self._send_json(502, {"ok": False, "message": str(e)})
                return
            self._send_json(200, {"ok": True, **fixed})
            return

        if parsed_path == "/api/image/decode-psd":
            if not self._guard("imagens", check_origin=True):
                return
            req = self._read_json(body)
            b64 = req.get("data_b64") or ""
            try:
                raw_psd = base64.b64decode(b64)
                btpic, psd_warnings = None, []
                if raw_psd.startswith(b"gimp xcf "):
                    png = thumb_preview.xcf_png(raw_psd)
                    if not png:
                        raise ValueError("Arquivo .xcf sem composite legível.")
                    w = h = 0
                elif raw_psd[:15] == b"SQLite format 3":  # .lip
                    png = thumb_preview.lip_preview_png(raw_psd)
                    if not png:
                        raise ValueError("Arquivo .lip sem CanvasPreview.")
                    w = h = 0
                elif raw_psd[:2] == b"PK":  # .ora/.kra: imagem mesclada do zip
                    png = thumb_preview.container_merged_png(raw_psd)
                    if not png:
                        raise ValueError("Arquivo .ora/.kra sem imagem mesclada.")
                    w = h = 0
                else:
                    w, h, png = _decode_psd_merged_png(raw_psd)
                    btpic, psd_warnings = _psd_layered_btpic(raw_psd)
                durl = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
                self._send_json(200, {"ok": True, "width": w, "height": h,
                                      "data_url": durl,
                                      "btpic": btpic,
                                      "layered": bool(btpic),
                                      "warnings": psd_warnings})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/image/upload":
            # Salva na galeria uma imagem montada no painel (ex.: página de quadrinhos)
            if not self._guard("imagens", check_origin=True):
                return
            req = self._read_json(body)
            m = re.match(r"^data:image/(png|jpeg|webp);base64,(.+)$", req.get("data_url") or "", re.S)
            if not m:
                self._send_json(400, {"ok": False, "message": "Imagem inválida."})
                return
            data = base64.b64decode(m.group(2))
            if len(data) > 40 * 1024 * 1024:
                self._send_json(400, {"ok": False, "message": "Imagem muito grande."})
                return
            ext = ".jpg" if m.group(1) == "jpeg" else "." + m.group(1)
            raw_name = (req.get("file_name") or "").strip()
            label = re.sub(r"[^\w-]", "_", req.get("label") or "pagina")[:40]
            if req.get("overwrite") and raw_name:
                existing = resolve_output_image(raw_name)
                if existing:
                    with _gallery_lock:
                        tmp_img = f"{existing}.{os.getpid()}.tmp"
                        with open(tmp_img, "wb") as f:
                            f.write(data)
                        os.replace(tmp_img, existing)
                        st = os.stat(existing)
                        w, h = _image_dimensions(data)
                        sp = sidecar_json_path(existing)
                        rec = {}
                        if os.path.isfile(sp):
                            try:
                                with open(sp, "r", encoding="utf-8") as sf:
                                    rec = json.load(sf)
                            except Exception:
                                rec = {}
                        rec.update({
                            "file_name": os.path.basename(existing),
                            "width": w or rec.get("width") or "",
                            "height": h or rec.get("height") or "",
                            "updated_at": time.time(),
                            "modified": True,
                            "file_size": st.st_size,
                            "file_mtime_ns": st.st_mtime_ns,
                            "sha256": hashlib.sha256(data).hexdigest(),
                        })
                        with open(sp, "w", encoding="utf-8") as sf:
                            json.dump(rec, sf, ensure_ascii=False, indent=2)
                        has_btpic = write_btpic_sidecar(existing, req.get("btpic"))
                    self._send_json(200, {"ok": True, **rec, "overwritten": True, "has_btpic": has_btpic, "data_url": req["data_url"]})
                    return
            stem = re.sub(r"[^\w-]", "_", os.path.splitext(raw_name)[0])[:60] if raw_name else f"{label}_{int(time.time())}"
            stem = stem or f"{label}_{int(time.time())}"
            saved = save_output_image(data, stem, ext, {
                "model": req.get("label") or "página montada",
                "provider": "montagem",
                "owner": self._owner(),
                "prompt": req.get("prompt") or "",
                "universe_id": req.get("universe_id") or "",
                "universe_name": req.get("universe_name") or "",
                "work_id": req.get("work_id") or "",
                "work_title": req.get("work_title") or "",
                "settings": req.get("settings") if isinstance(req.get("settings"), dict) else {},
            })
            has_btpic = False
            if req.get("btpic"):
                new_path = resolve_output_image(saved.get("file_name"))
                if new_path:
                    with _gallery_lock:
                        has_btpic = write_btpic_sidecar(new_path, req.get("btpic"))
            self._send_json(200, {"ok": True, **saved, "has_btpic": has_btpic, "data_url": req["data_url"]})
            return

        if parsed_path == "/api/chat":
            if not self._guard("chat", check_origin=True):
                return
            self._handle_conversation_chat(self._read_json(body))
            return

        if parsed_path == "/api/conversations":
            if not self._guard("chat", check_origin=True):
                return
            self._handle_conversation_action(self._read_json(body))
            return

        if parsed_path == "/api/doc/open":
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            path = (req.get("path") or "").strip()
            try:
                if path:
                    if not self._can_access_server_files():
                        raise ValueError("Abrir caminho do disco só funciona no PC local ou para administradores logados.")
                    with open(path, "rb") as f:
                        raw = f.read()
                else:
                    raw = base64.b64decode((req.get("data") or "").split(",", 1)[-1])
                name = os.path.basename(path or req.get("name") or "documento.docx")
                if doc_editor.is_btdoc(raw):
                    # projeto .btdoc: documento + capa/contracapa + notas, tudo num zip
                    bt = doc_editor.read_btdoc(raw)
                    self._send_json(200, {"ok": True, "doc": bt["doc"], "notes": bt["notes"], "covers": bt["covers"],
                                          "manifest": bt["manifest"], "format": "btdoc", "path": path, "name": name})
                    return
                if os.path.splitext(name)[1].lower() in (".md", ".txt", ".srt", ".csv", ".rst", ".yaml", ".yml", ".json"):
                    text, encoding = doc_editor.decode_text_bytes(raw)
                    notes = doc_editor.load_sidecar_notes(path) if path else {"universe_id": "", "work_id": "", "refs": []}
                    self._send_json(200, {"ok": True, "kind": "text", "doc": doc_editor.text_to_doc(text, name),
                                          "text": text, "encoding": encoding, "notes": notes, "path": path, "name": name})
                    return
                doc = doc_editor.read_docx(raw)
                notes = doc_editor.load_sidecar_notes(path) if path else {"universe_id": "", "work_id": "", "refs": []}
                self._send_json(200, {"ok": True, "doc": doc, "notes": notes, "path": path, "name": name})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao abrir .docx: {e}"})
            return

        if parsed_path == "/api/doc/save":
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            doc = req.get("doc") or {}
            notes = req.get("notes") or {}
            path = (req.get("path") or "").strip()
            as_btdoc = req.get("format") == "btdoc" or path.lower().endswith(".btdoc")
            try:
                if req.get("format") == "text":
                    text = req.get("text")
                    if not isinstance(text, str):
                        text = doc_editor.doc_to_text(doc)
                    data = doc_editor.encode_text_bytes(text, req.get("encoding") or "utf-8")
                    if path and req.get("to_disk"):
                        if not self._can_access_server_files():
                            raise ValueError("Salvar direto no disco só funciona no PC local ou para administradores logados.")
                        tmp = path + ".tmp"
                        with open(tmp, "wb") as f:
                            f.write(data)
                        os.replace(tmp, path)
                        self._send_json(200, {"ok": True, "path": path, "format": "text",
                                              "encoding": req.get("encoding") or "utf-8"})
                        return
                    fname = re.sub(r"[^\w.-]", "_", os.path.basename(path or req.get("name") or "documento.txt"))
                    self.send_response(200)
                    self._security_headers()
                    self.send_header("Content-Type", "text/plain; charset=" + (req.get("encoding") or "utf-8"))
                    self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                if as_btdoc:
                    meta = {"title": req.get("title") or "", "editor": req.get("editor") or {}}
                    try:
                        import auto_update
                        meta["app_version"] = auto_update.current_version()
                    except Exception:
                        pass
                    data = doc_editor.write_btdoc(doc, notes, req.get("covers") or {}, meta)
                    if path and req.get("to_disk"):
                        if not self._can_access_server_files():
                            raise ValueError("Salvar direto no disco só funciona no PC local ou para administradores logados.")
                        tmp = path + ".tmp"
                        with open(tmp, "wb") as f:
                            f.write(data)
                        os.replace(tmp, path)
                        self._send_json(200, {"ok": True, "path": path, "format": "btdoc"})
                        return
                    stem = os.path.splitext(os.path.basename(path or req.get("name") or "documento"))[0]
                    fname = re.sub(r"[^\w.-]", "_", stem) + ".btdoc"
                    self.send_response(200)
                    self._security_headers()
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                docx_bytes = doc_editor.write_docx(doc)
                if path and req.get("to_disk"):
                    if not self._can_access_server_files():
                        raise ValueError("Salvar direto no disco só funciona no PC local ou para administradores logados.")
                    with open(path, "wb") as f:
                        f.write(docx_bytes)
                    sp = doc_editor.save_sidecar_notes(path, notes)
                    self._send_json(200, {"ok": True, "path": path, "sidecar": sp})
                    return
                fname = re.sub(r"[^\w.-]", "_", os.path.basename(path or req.get("name") or "documento.docx"))
                if not fname.lower().endswith(".docx"):
                    fname += ".docx"
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(docx_bytes)))
                self.end_headers()
                self.wfile.write(docx_bytes)
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao salvar .docx: {e}"})
            return

        if parsed_path == "/api/doc/export-pdf":
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            doc = req.get("doc") or {}
            try:
                opts = req.get("options") if isinstance(req.get("options"), dict) else {}
                pdf_bytes = doc_editor.export_pdf(doc, opts)
                suffix = {"booklet": "_brochura", "nup2": "_2porfolha"}.get(str(opts.get("layout") or ""), "")
                fname = re.sub(r"[^\w.-]", "_", os.path.splitext(req.get("name") or "documento")[0]) + suffix + ".pdf"
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(pdf_bytes)))
                self.end_headers()
                self.wfile.write(pdf_bytes)
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao exportar PDF: {e}"})
            return

        if parsed_path == "/api/launch/register":
            # só o lançador neste PC (sem Origin de navegador), autenticado pelo segredo
            # gerado na subida do servidor — o antigo X-BT-Launcher: 1 sozinho não basta
            token = _ensure_launcher_token()
            sent = self.headers.get("X-BT-Launcher-Token") or ""
            ok_token = bool(token) and secrets.compare_digest(sent, token)
            legacy = not token and self.headers.get("X-BT-Launcher") == "1"
            if (not self._is_local() or self.headers.get("Origin") or not (ok_token or legacy)):
                self._send_json(403, {"ok": False, "message": "Só o lançador deste PC."})
                return
            import file_assoc
            try:
                tok = file_assoc.register(self._read_json(body).get("path"))
                self._send_json(200, {"ok": True, "token": tok})
            except ValueError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/fileassoc":
            # mexe no registro do Windows deste PC: só administrador, no próprio PC
            if not self._guard("admin", check_origin=True):
                return
            if not self._is_local():
                self._send_json(403, {"ok": False, "message": "Só no próprio PC."})
                return
            import file_assoc
            flag = file_assoc.disabled_flag()
            try:
                if self._read_json(body).get("enabled"):
                    if os.path.exists(flag):
                        os.remove(flag)
                    file_assoc.register_windows()
                else:
                    os.makedirs(os.path.dirname(flag), exist_ok=True)
                    with open(flag, "w", encoding="utf-8") as f:
                        f.write("1")
                    file_assoc.unregister_windows()
                self._send_json(200, {"ok": True, "enabled": not os.path.exists(flag),
                                      **file_assoc.windows_default_status()})
            except OSError as e:
                self._send_json(500, {"ok": False, "message": str(e)})
            return

        if parsed_path in ("/api/update/check", "/api/update/settings", "/api/update/apply", "/api/update/rollback"):
            # atualização do app: só administrador (ou quem usa no próprio PC sem login)
            if not self._guard("admin", check_origin=True):
                return
            import auto_update
            req = self._read_json(body)
            try:
                if parsed_path.endswith("/check"):
                    st = auto_update.check(force=True)
                    st["is_admin"] = True
                    self._send_json(200, st)
                elif parsed_path.endswith("/settings"):
                    ch = {}
                    if "auto_check" in req:
                        ch["auto_check"] = bool(req.get("auto_check"))
                    if "dev_channel" in req:
                        ch["dev_channel"] = bool(req.get("dev_channel"))
                    if "skip" in req:
                        ch["skip"] = str(req.get("skip") or "")[:40]
                    s = auto_update.save_settings(**ch)
                    self._send_json(200, {"ok": True, "auto_check": s["auto_check"],
                                          "dev_channel": bool(s.get("dev_channel")),
                                          "channel": "dev" if s.get("dev_channel") else "stable",
                                          "skip": s["skip"]})
                elif parsed_path.endswith("/apply"):
                    auto_update.apply(req.get("version"), restart=lambda: schedule_restart(1.2))
                    self._send_json(200, {"ok": True, "started": True})
                else:
                    if auto_update.install_kind() != "files":
                        raise RuntimeError("desfazer só existe na instalação pelo instalador (pasta do app).")
                    b = auto_update.rollback(req.get("id") or None)
                    schedule_restart(1.2)
                    self._send_json(200, {"ok": True, "restarting": True,
                                          "message": "Voltando para a versão " + (b.get("version") or "anterior") + "…"})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path in ("/api/doc/export-pdf-fiel/start", "/api/doc/export-pdf-fiel/part"):
            # Documentos grandes (livros com imagens) sobem em partes para uma pasta temporária só
            # desta exportação (nome único por pedido: dois usuários na rede não se atrapalham).
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            try:
                if parsed_path.endswith("/start"):
                    info = doc_editor.pdf_browser_info()
                    if not info["ok"]:
                        self._send_json(501, {"ok": False, "missing_browser": True, "message": info["hint"]})
                        return
                    job = doc_editor.pdf_job_start(self._owner())
                    self._send_json(200, {"ok": True, "job": job})
                else:
                    n = doc_editor.pdf_job_append(req.get("job"), self._owner(), req.get("html") or "")
                    self._send_json(200, {"ok": True, "bytes": n})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/doc/export-pdf-fiel":
            # PDF igual à tela: o cliente manda as folhas já montadas (normal, brochura, 2 por folha);
            # um Chrome/Edge/Chromium sem janela imprime. 501 = sem navegador (o cliente usa o PDF simples).
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            opts = req.get("options") if isinstance(req.get("options"), dict) else {}
            try:
                body_html = req.get("html") or ""
                if req.get("job"):
                    body_html = doc_editor.pdf_job_take(req.get("job"), self._owner())
                base_css = (get_ui_file(os.path.join("ui", "studio.css")) or b"").decode("utf-8", "replace")
                page_html = doc_editor.build_print_html(body_html, req.get("css") or "",
                                                        title=opts.get("title") or "",
                                                        font_faces=_pdf_font_faces(req.get("fonts")),
                                                        base_css=base_css)
                sides = page_html.count('class="dp-side"')
                pdf_bytes = doc_editor.render_pdf_with_browser(page_html, opts, timeout=max(240, 60 + sides * 2))
                suffix = {"booklet": "_brochura", "nup2": "_2porfolha"}.get(str(opts.get("layout") or ""), "")
                fname = re.sub(r"[^\w.-]", "_", os.path.splitext(req.get("name") or "documento")[0]) + suffix + ".pdf"
                self.send_response(200)
                self._security_headers()
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(pdf_bytes)))
                self.end_headers()
                self.wfile.write(pdf_bytes)
            except doc_editor.PdfBrowserMissing as e:
                self._send_json(501, {"ok": False, "missing_browser": True, "message": str(e)})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao gerar o PDF fiel: {e}"})
            return

        if parsed_path == "/api/doc/import-pdf":
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            try:
                raw = base64.b64decode((req.get("data") or "").split(",", 1)[-1])
                doc = doc_editor.read_pdf(raw)
                self._send_json(200, {"ok": True, "doc": doc, "name": req.get("name") or "documento.pdf"})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao importar PDF: {e}"})
            return

        if parsed_path == "/api/doc/ai-text":
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            task = str(req.get("task") or "")
            text = str(req.get("text") or "").strip()[:6000]
            lang = str(req.get("lang") or "Português").strip()[:40]
            if not text or task not in ("synonyms", "translate"):
                self._send_json(400, {"ok": False, "message": "Pedido inválido."})
                return
            if task == "synonyms":
                system = ("Você é um dicionário de sinônimos em português do Brasil. Responda SOMENTE com até 12 "
                          "sinônimos da palavra/expressão dada, separados por vírgula, sem explicações e sem numeração. "
                          "Se não houver sinônimos, responda vazio.")
            else:
                system = (f"Traduza o texto do usuário para {lang}. Responda SOMENTE com a tradução, mantendo o tom, "
                          "a pontuação e as quebras de linha; não explique nem acrescente nada.")
            try:
                resp_json, info = router.chat_completion({
                    "model": "auto",
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": text}],
                    "temperature": 0.2,
                }, timeout=45)
                out = ((resp_json.get("choices") or [{}])[0].get("message", {}).get("content") or "").strip()
                if task == "synonyms":
                    seen, items = set(), []
                    for w in re.split(r"[,;\n]+", out):
                        w = re.sub(r"^[\s\-\*\d\.\)]+", "", w).strip().strip('."\'')
                        if w and text.lower() not in w.lower() and w.lower() not in seen and len(w) <= 60:
                            seen.add(w.lower())
                            items.append(w)
                    self._send_json(200, {"ok": True, "items": items[:12], "provider": info.get("provider")})
                else:
                    self._send_json(200, {"ok": True, "text": out, "provider": info.get("provider")})
            except Exception as e:
                self._send_json(200, {"ok": False, "message": f"IA indisponível ({e})."})
            return

        if parsed_path == "/api/doc/pdf-ai-clean":
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            text = (req.get("text") or "").strip()
            if not text:
                self._send_json(400, {"ok": False, "message": "Texto vazio."})
                return
            try:
                resp_json, info = router.chat_completion({
                    "model": "auto",
                    "messages": [
                        {"role": "system", "content": "Você corrige quebras de linha de texto extraído de PDF. Junte linhas quebradas em parágrafos contínuos SEM alterar, resumir ou inventar nenhuma palavra. Separe parágrafos com linha em branco."},
                        {"role": "user", "content": text[:12000]},
                    ],
                    "temperature": 0.1,
                }, timeout=45)
                cleaned = (resp_json.get("choices") or [{}])[0].get("message", {}).get("content") or text
                self._send_json(200, {"ok": True, "text": cleaned, "provider": info.get("provider")})
            except Exception as e:
                self._send_json(200, {"ok": False, "offline": True, "message": f"IA indisponível ({e}). O texto já foi reconstruído offline."})
            return

        if parsed_path == "/api/doc/pick-file":
            if not self._guard("chat", check_origin=True):
                return
            if not self._is_local():
                self._send_json(403, {"ok": False, "message": "Seletor de arquivo só funciona no PC local."})
                return
            req = self._read_json(body)
            mode = req.get("mode") or "open"
            tk_fn = "asksaveasfilename" if mode == "save" else "askopenfilename"
            want_bt = str(req.get("ext") or "").lower() == "btdoc"
            if mode == "save" and want_bt:
                tk_title, tk_extra, tk_types = "Salvar projeto .btdoc (texto + capa + notas)", 'defaultextension=".btdoc", ', "[('Projeto BiazziTech', '*.btdoc')]"
            elif mode == "save":
                tk_title, tk_extra, tk_types = "Salvar documento .docx (cria .studio.json anexo)", 'defaultextension=".docx", ', "[('Word DOCX', '*.docx')]"
            else:
                tk_title, tk_extra, tk_types = "Abrir documento", "", "[('Documentos', '*.docx *.btdoc'), ('Word DOCX', '*.docx'), ('Projeto BiazziTech', '*.btdoc')]"
            tk_script = (
                "import json, tkinter as tk\n"
                "from tkinter import filedialog\n"
                "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True)\n"
                f"p = filedialog.{tk_fn}({tk_extra}filetypes={tk_types}, title={tk_title!r})\n"
                "r.destroy(); print(json.dumps(p or '', ensure_ascii=True))\n"
            )
            p = ""
            try:
                import subprocess
                env = dict(os.environ, PYTHONIOENCODING="utf-8")
                res = subprocess.run([sys.executable, "-c", tk_script], capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, timeout=120)
                last = (res.stdout or "").strip().splitlines()[-1] if (res.stdout or "").strip() else ""
                if last:
                    try:
                        val = json.loads(last)
                        p = val if isinstance(val, str) else last
                    except Exception:
                        p = last
            except Exception as e:
                self._send_json(500, {"ok": False, "message": f"Falha no seletor de arquivo: {e}"})
                return
            self._send_json(200, {"ok": True, "path": p})
            return

        if parsed_path == "/api/lore/universes":
            if not self._guard("chat", check_origin=True):
                return
            req = self._read_json(body)
            act = req.get("action") or ""
            me, adm = self._owner(), self._is_admin()
            try:
                if act == "create_universe":
                    res = lore_universe.create_universe(
                        req.get("name"), req.get("description"), owner=me,
                        position=req.get("position"),
                        before_id=req.get("before_id"),
                        after_id=req.get("after_id"))
                elif act == "update_universe":
                    res = lore_universe.update_universe(
                        req.get("universe_id"), name=req.get("name"),
                        description=req.get("description"),
                        owner=me, is_admin=adm)
                elif act == "move_universe":
                    res = lore_universe.move_universe(
                        req.get("universe_id"), delta=req.get("delta"),
                        to=req.get("to"), before_id=req.get("before_id"),
                        after_id=req.get("after_id"),
                        owner=me, is_admin=adm)
                elif act == "duplicate_universe":
                    res = lore_universe.duplicate_universe(
                        req.get("universe_id"), owner=me, is_admin=adm)
                elif act == "delete_universe":
                    # Exclusão com pergunta explícita (ver lore_studio.js):
                    # mode=keep (padrão) só desvincula; mode=delete apaga a
                    # pasta do projeto + só os externos listados em
                    # confirm_paths. Sem plano + confirmação, nada é apagado.
                    res = lore_universe.delete_universe(
                        req.get("universe_id"), owner=me, is_admin=adm,
                        mode=req.get("mode") or "keep",
                        confirm_paths=req.get("confirm_paths") or [],
                    )
                elif act == "delete_plan":
                    res = lore_universe.plan_delete_universe(req.get("universe_id"), owner=me, is_admin=adm)
                elif act == "open_location":
                    res = lore_universe.open_file_location(
                        req.get("universe_id"), req.get("path") or "", owner=me, is_admin=adm)
                elif act == "migrate":
                    res = lore_universe.migrate_universe(req.get("universe_id"), owner=me, is_admin=adm)
                elif act == "undo_migration":
                    res = lore_universe.undo_migration(req.get("universe_id"), owner=me, is_admin=adm)
                elif act == "upsert_work":
                    res = lore_universe.upsert_work(
                        req.get("universe_id"), req.get("title"), req.get("role") or "principal",
                        req.get("order"), req.get("summary") or "", req.get("work_id"),
                        owner=me, is_admin=adm, parent_id=req.get("parent_id"),
                        before_id=req.get("before_id"),
                        after_id=req.get("after_id"),
                    )
                elif act == "move_work":
                    res = lore_universe.move_work(
                        req.get("universe_id"), req.get("work_id"),
                        delta=req.get("delta"), to=req.get("to"),
                        before_id=req.get("before_id"),
                        after_id=req.get("after_id"),
                        parent_id=req.get("parent_id", "__keep__"),
                        dest_universe_id=req.get("dest_universe_id"),
                        owner=me, is_admin=adm)
                elif act == "duplicate_work":
                    res = lore_universe.duplicate_work(
                        req.get("universe_id"), req.get("work_id"),
                        owner=me, is_admin=adm)
                elif act == "delete_work":
                    lore_universe.delete_work(req.get("universe_id"), req.get("work_id"), owner=me, is_admin=adm)
                    res = True
                elif act == "link_path":
                    res = lore_universe.link_path(req.get("universe_id"), req.get("path"), req.get("work_id"), owner=me, is_admin=adm)
                elif act == "unlink_path":
                    res = lore_universe.unlink_path(req.get("universe_id"), req.get("path"), req.get("work_id"), owner=me, is_admin=adm)
                elif act == "add_event":
                    res = lore_universe.add_event(
                        req.get("universe_id"), req.get("title"), req.get("work_id") or "",
                        req.get("tags"), req.get("notes") or "", req.get("linked_works"), owner=me, is_admin=adm,
                    )
                elif act == "delete_event":
                    lore_universe.delete_event(req.get("universe_id"), req.get("event_id"), owner=me, is_admin=adm)
                    res = True
                elif act == "search":
                    res = lore_universe.search_universe(req.get("universe_id"), req.get("query") or "", owner=me, is_admin=adm)
                elif act == "tree":
                    res = lore_universe.list_project_tree(req.get("universe_id"), owner=me, is_admin=adm)
                    for _sc in res.get("scopes") or []:
                        self._annotate_adult(_sc.get("files") or [])
                elif act == "create_sample":
                    res = lore_universe.create_sample_project(owner=me)
                elif act == "pick_folder":
                    if not self._is_local():
                        raise ValueError("Seletor de pasta só funciona no PC local.")
                    chosen = _tk_file_dialog("folder", "Selecione a pasta para vincular (sem copiar)")
                    res = {"path": chosen or ""}
                else:
                    raise ValueError(f"Ação desconhecida: {act}")
                self._send_json(200, {"ok": True, "result": res})
            except PermissionError as e:
                self._send_json(403, {"ok": False, "message": str(e)})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/project/export":
            if not self._guard("chat"):
                return
            if not self._project_allowed():
                self._send_json(403, {"ok": False, "message": "Exportar projetos só funciona no PC local ou para administradores."})
                return
            req = self._read_json(body)
            act = req.get("action") or ""
            me, adm = self._owner(), self._is_admin()
            try:
                if act == "collect":
                    col = project_export.collect_project(
                        req.get("universe_id") or "", owner=me, is_admin=adm,
                        extra_paths=req.get("extra_paths") or [],
                        extra_conversation_ids=req.get("extra_conversation_ids") or [])
                    self._send_json(200, {"ok": True, "result": col})
                elif act == "conversations":
                    uid = req.get("universe_id") or ""
                    out = []
                    for s in conversations.list_for(me, adm):
                        try:
                            c = conversations._load(s["id"])
                        except Exception:
                            continue
                        out.append({**s, "universe_id": c.get("universe_id") or "",
                                    "work_id": c.get("work_id") or "",
                                    "linked": c.get("universe_id") == uid})
                    self._send_json(200, {"ok": True, "result": out})
                elif act == "build":
                    self._project_prune_jobs()
                    col = project_export.collect_project(
                        req.get("universe_id") or "", owner=me, is_admin=adm,
                        extra_paths=req.get("extra_paths") or [],
                        extra_conversation_ids=req.get("extra_conversation_ids") or [])
                    selected = req.get("selected")
                    if isinstance(selected, list):
                        keep = set(selected)
                        col["items"] = [it for it in col["items"] if it["rel"] in keep]
                        col["total_files"] = len(col["items"])
                        col["total_bytes"] = sum(it["size"] for it in col["items"])
                    job = secrets.token_hex(8)
                    jdir = self._project_job_dir(job)
                    os.makedirs(jdir, exist_ok=True)
                    out_path, mf = project_export.build_package(
                        col, owner=me, out_path=os.path.join(jdir, "package.btproj.zip"))
                    self._send_json(200, {"ok": True, "result": {
                        "job": job, "filename": f"{mf['universe']['name'] or 'projeto'}.btproj",
                        "size": os.path.getsize(out_path), "total_files": mf["total_files"],
                        "total_bytes": mf["total_bytes"], "missing": mf["missing"],
                        "skipped": mf["skipped"]}})
                elif act == "pick_folder":
                    if not self._is_local():
                        raise ValueError("Seletor de pasta só funciona no PC local.")
                    chosen = _tk_file_dialog("folder", "Selecione a pasta de destino do projeto")
                    self._send_json(200, {"ok": True, "result": {"path": chosen or ""}})
                else:
                    raise ValueError(f"Ação desconhecida: {act}")
            except project_export.ProjectError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except (ValueError, PermissionError) as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except Exception as e:
                self._send_json(500, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/project/import":
            if not self._guard("chat"):
                return
            if not self._project_allowed():
                self._send_json(403, {"ok": False, "message": "Importar projetos só funciona no PC local ou para administradores."})
                return
            req = self._read_json(body)
            act = req.get("action") or ""
            me, adm = self._owner(), self._is_admin()
            try:
                if act == "start":
                    self._project_prune_jobs()
                    job = secrets.token_hex(8)
                    os.makedirs(self._project_job_dir(job), exist_ok=True)
                    self._send_json(200, {"ok": True, "result": {"job": job}})
                elif act == "upload":
                    raw = base64.b64decode((req.get("data") or "").split(",", 1)[-1] or "")
                    if not raw:
                        raise ValueError("Nenhum dado enviado.")
                    job = secrets.token_hex(8)
                    jdir = self._project_job_dir(job)
                    os.makedirs(jdir, exist_ok=True)
                    with open(os.path.join(jdir, "package.btproj.zip"), "wb") as f:
                        f.write(raw)
                    mf, _ = project_export.validate_package(os.path.join(jdir, "package.btproj.zip"), enforce_limits=not self._is_local())
                    self._send_json(200, {"ok": True, "result": {
                        "job": job, "universe": mf.get("universe") or {},
                        "total_files": mf.get("total_files"), "total_bytes": mf.get("total_bytes"),
                        "conversations": len(mf.get("conversations") or []),
                        "missing": mf.get("missing") or []}})
                elif act == "from_path":
                    # Importar por caminho local: o pacote já está no PC, então o
                    # servidor só COPIA o arquivo para a pasta do job (streaming,
                    # sem passar pelo corpo do POST). Por isso não esbarra no
                    # teto de 60 MB do MAX_BODY. Só funciona no PC local.
                    # Caminho e do disco do SERVIDOR: localhost ou admin
                    # autenticado pela rede (LAN/Tailscale). Usuario comum
                    # pela rede cai no upload.
                    if not self._can_access_server_files():
                        self._send_json(403, {"ok": False, "message": "Importar por caminho só funciona no PC local ou para administradores logados. A partir da rede, envie o pacote pelo upload."})
                        return
                    src_path = (req.get("path") or "").strip()
                    if not src_path or not os.path.isfile(src_path):
                        raise ValueError("Pacote não encontrado nesse caminho.")
                    job = secrets.token_hex(8)
                    jdir = self._project_job_dir(job)
                    os.makedirs(jdir, exist_ok=True)
                    import shutil
                    shutil.copyfile(src_path, os.path.join(jdir, "package.btproj.zip"))
                    mf, _ = project_export.validate_package(os.path.join(jdir, "package.btproj.zip"), enforce_limits=not self._is_local())
                    self._send_json(200, {"ok": True, "result": {
                        "job": job, "universe": mf.get("universe") or {},
                        "total_files": mf.get("total_files"), "total_bytes": mf.get("total_bytes"),
                        "conversations": len(mf.get("conversations") or []),
                        "missing": mf.get("missing") or []}})
                elif act == "pick_file":
                    # Diálogo comum do sistema, aberto no PC onde o servidor
                    # roda (o navegador não entrega o caminho completo do
                    # arquivo escolhido): só faz sentido no localhost.
                    if not self._is_local():
                        self._send_json(403, {"ok": False, "message": "O seletor de arquivos do PC só funciona no PC local (localhost). A partir da rede, envie o pacote pelo upload."})
                        return
                    chosen = _tk_file_dialog(
                        "open", "Escolha o pacote .btproj",
                        filetypes="[('Pacote de projeto', '*.btproj'), ('ZIP', '*.zip'), ('Pacote legado', '*.btproj.zip'), ('Todos', '*.*')]")
                    self._send_json(200, {"ok": True, "result": {"path": chosen or ""}})
                elif act == "part":
                    job = req.get("job") or ""
                    jdir = self._project_job_dir(job)
                    if not jdir:
                        raise ValueError("Job inválido.")
                    raw = base64.b64decode((req.get("data") or "").split(",", 1)[-1] or "")
                    part_path = os.path.join(jdir, "package.btproj.zip.part")
                    with open(part_path, "ab") as f:
                        f.write(raw)
                    if os.path.getsize(part_path) > project_export.MAX_TOTAL_BYTES:
                        os.remove(part_path)
                        raise ValueError("Pacote grande demais (limite de 512 MB para importação via rede). Se precisar importar um pacote maior, contate o administrador.")
                    self._send_json(200, {"ok": True, "result": {"received": os.path.getsize(part_path)}})
                elif act == "finish":
                    job = req.get("job") or ""
                    jdir = self._project_job_dir(job)
                    if not jdir:
                        raise ValueError("Job inválido.")
                    part_path = os.path.join(jdir, "package.btproj.zip.part")
                    final = os.path.join(jdir, "package.btproj.zip")
                    if not os.path.isfile(part_path):
                        raise ValueError("Nenhuma parte enviada.")
                    os.replace(part_path, final)
                    mf, _ = project_export.validate_package(final, enforce_limits=not self._is_local())
                    self._send_json(200, {"ok": True, "result": {
                        "job": job, "universe": mf.get("universe") or {},
                        "total_files": mf.get("total_files"), "total_bytes": mf.get("total_bytes"),
                        "conversations": len(mf.get("conversations") or []),
                        "missing": mf.get("missing") or []}})
                elif act == "suggest_dest":
                    # Destino automático: depois de ler o pacote, a tela puxa o
                    # destino do projeto correspondente (ou sugere uma pasta
                    # nova) — o usuário nunca precisa digitar o destino à mão.
                    job = req.get("job") or ""
                    jdir = self._project_job_dir(job)
                    if not jdir:
                        raise ValueError("Job inválido.")
                    mf, _ = project_export.validate_package(os.path.join(jdir, "package.btproj.zip"), enforce_limits=not self._is_local())
                    sug = project_export.suggest_destination(mf, owner=me, is_admin=adm)
                    self._send_json(200, {"ok": True, "result": sug})
                elif act == "plan":
                    job = req.get("job") or ""
                    jdir = self._project_job_dir(job)
                    if not jdir:
                        raise ValueError("Job inválido.")
                    mf, _ = project_export.validate_package(os.path.join(jdir, "package.btproj.zip"), enforce_limits=not self._is_local())
                    plan = project_export.plan_import(mf, req.get("dest") or "", owner=me, is_admin=adm)
                    self._send_json(200, {"ok": True, "result": plan})
                elif act == "apply":
                    job = req.get("job") or ""
                    jdir = self._project_job_dir(job)
                    if not jdir:
                        raise ValueError("Job inválido.")
                    res = project_export.apply_import(
                        os.path.join(jdir, "package.btproj.zip"), req.get("dest") or "",
                        decisions=req.get("decisions") or {}, owner=me, is_admin=adm,
                        universe_name=req.get("universe_name") or None,
                        enforce_limits=not self._is_local())
                    self._send_json(200, {"ok": True, "result": res})
                else:
                    raise ValueError(f"Ação desconhecida: {act}")
            except project_export.ProjectError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except (ValueError, PermissionError) as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            except Exception as e:
                self._send_json(500, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/image/adult-mark":
            # Marcacao manual de conteudo adulto (sem detector): guarda no
            # registro do Studio por usuario; arquivo original intocado.
            if not self._guard_any(["chat", "imagens"], check_origin=True):
                return
            req = self._read_json(body)
            adult = req.get("adult")
            if not isinstance(adult, bool):
                self._send_json(400, {"ok": False, "message": "Informe adult=true/false."})
                return
            name = (req.get("file_name") or "").strip()
            path = (req.get("path") or "").strip()
            try:
                if name:
                    if not self._can_see_image(name):
                        self._send_json(403, {"ok": False, "message": "Imagem de outro usuário."})
                        return
                    target = resolve_output_image(name)
                elif path:
                    if not self._can_access_server_files():
                        self._send_json(403, {"ok": False, "message": "Arquivos do servidor só no PC local ou para administradores logados."})
                        return
                    target = os.path.abspath(os.path.expanduser(path))
                else:
                    target = None
                if not target or not os.path.isfile(target):
                    self._send_json(404, {"ok": False, "message": "Arquivo não encontrado."})
                    return
                ext = os.path.splitext(target)[1].lower()
                if ext not in lore_universe.GALLERY_IMAGE_EXTS:
                    self._send_json(400, {"ok": False, "message": "Marcação só para imagens."})
                    return
                rec = adult_marks.set_mark(self._adult_write_keys(), target, adult)
                self._send_json(200, {"ok": True, "adult_content": rec["adult"],
                                      "adult_source": rec["source"]})
            except ValueError as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/project/file-action":
            if not self._guard_any(["chat", "imagens"], check_origin=True):
                return
            if not self._can_access_server_files():
                self._send_json(403, {"ok": False, "message": "Arquivos do servidor só no PC local ou para administradores logados."})
                return
            req = self._read_json(body)
            act = req.get("action") or ""
            if act in ("open_system", "reveal") and not self._is_local():
                # Editor do sistema abre na tela do servidor: pela rede o
                # caminho certo e baixar (download) e abrir no aparelho.
                self._send_json(403, {"ok": False, "message": "Abrir/revelar no sistema só no PC do servidor; pela rede, baixe o arquivo."})
                return
            try:
                res = lore_universe.file_action(
                    req.get("universe_id"), act, req.get("path"),
                    dest_work_id=req.get("dest_work_id"),
                    dest_universe_id=req.get("dest_universe_id"),
                    new_name=req.get("new_name"),
                    owner=self._owner(), is_admin=self._is_admin())
                self._send_json(200, {"ok": True, "result": res})
            except PermissionError as e:
                self._send_json(403, {"ok": False, "message": str(e)})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/project/save-image":
            # Salvar edicao no arquivo original do projeto (backup+confirmacao
            # no cliente) ou como copia/.btpic ao lado dele.
            if not self._guard("chat"):
                return
            if not self._can_access_server_files():
                self._send_json(403, {"ok": False, "message": "Salvar no projeto só no PC local ou para administradores logados."})
                return
            try:
                req = self._read_json()
                orig = os.path.abspath(os.path.expanduser(str(req.get("path") or "")))
                if not os.path.isfile(orig):
                    raise ValueError("Arquivo original do projeto não encontrado.")
                mode = req.get("mode") or "copy"
                fmt = (req.get("format") or "").lower()
                stem, orig_ext = os.path.splitext(orig)
                if mode == "original":
                    if fmt == "btpic" and orig_ext.lower() != ".btpic":
                        raise ValueError("Original não é .btpic: use Salvar como cópia/.btpic.")
                    dest = orig
                elif mode == "copy":
                    ext = ".btpic" if fmt == "btpic" else ("." + fmt if fmt in ("png", "jpg", "jpeg") else orig_ext)
                    dest = stem + "_copia" + ext
                    n = 2
                    while os.path.exists(dest):
                        dest = f"{stem}_copia{n}{ext}"; n += 1
                else:
                    raise ValueError("Modo de salvamento desconhecido.")
                if fmt == "btpic":
                    raw = str(req.get("btpic") or "").encode("utf-8")
                    if not raw:
                        raise ValueError("Projeto .btpic vazio.")
                else:
                    data_url = str(req.get("data_url") or "")
                    if "," not in data_url:
                        raise ValueError("Imagem vazia.")
                    raw = base64.b64decode(data_url.split(",", 1)[1])
                backup = ""
                if mode == "original":
                    import datetime as _dt
                    backup = orig + ".bak." + _dt.datetime.now().strftime("%Y%m%d-%H%M%S")
                    shutil.copy2(orig, backup)
                tmp = dest + ".tmp-bt"
                with open(tmp, "wb") as fh:
                    fh.write(raw)
                os.replace(tmp, dest)
                self._send_json(200, {"ok": True, "path": dest, "backup": backup})
            except PermissionError as e:
                self._send_json(403, {"ok": False, "message": str(e)})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": str(e)})
            return

        if parsed_path == "/api/project/open-file":
            if not (access.decide("chat", self._is_local(), self._user())[0] or access.decide("imagens", self._is_local(), self._user())[0]):
                self._send_json(403, {"ok": False, "message": "Sem permissão."})
                return
            if not self._can_access_server_files():
                self._send_json(403, {"ok": False, "message": "Abertura direta de arquivos do projeto só funciona no PC local ou para administradores logados."})
                return
            req = self._read_json(body)
            path = (req.get("path") or "").strip()
            if not path or not os.path.isfile(path):
                self._send_json(404, {"ok": False, "message": "Arquivo não encontrado no disco."})
                return
            name = os.path.basename(path)
            ext = os.path.splitext(name)[1].lower()
            try:
                with open(path, "rb") as f:
                    raw = f.read()
                if ext == ".btdoc" or doc_editor.is_btdoc(raw):
                    bt = doc_editor.read_btdoc(raw)
                    self._send_json(200, {"ok": True, "kind": "btdoc", "doc": bt["doc"], "notes": bt["notes"],
                                          "covers": bt["covers"], "manifest": bt["manifest"],
                                          "format": "btdoc", "path": path, "name": name})
                elif ext == ".docx":
                    doc = doc_editor.read_docx(raw)
                    notes = doc_editor.load_sidecar_notes(path)
                    self._send_json(200, {"ok": True, "kind": "docx", "doc": doc, "notes": notes, "path": path, "name": name})
                elif ext == ".pdf":
                    doc = doc_editor.read_pdf(raw)
                    b64 = base64.b64encode(raw).decode("ascii")
                    self._send_json(200, {"ok": True, "kind": "pdf", "doc": doc, "pdf_data_url": f"data:application/pdf;base64,{b64}", "path": path, "name": name})
                elif ext in (".md", ".txt", ".json", ".srt", ".csv", ".rst", ".yaml", ".yml"):
                    text, encoding = doc_editor.decode_text_bytes(raw)
                    doc = doc_editor.text_to_doc(text, name)
                    notes = {"universe_id": "", "work_id": "", "refs": [], "priority_refs": []}
                    if not name.lower().endswith(".studio.json"):
                        notes = doc_editor.load_sidecar_notes(path)
                    self._send_json(200, {"ok": True, "kind": "text", "doc": doc, "text": text,
                                          "encoding": encoding, "notes": notes, "path": path, "name": name})
                elif ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif", ".ico"):
                    mime = {".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                            ".svg": "image/svg+xml", ".ico": "image/x-icon"}.get(ext, f"image/{ext[1:]}")
                    b64 = base64.b64encode(raw).decode("ascii")
                    self._send_json(200, {"ok": True, "kind": "image", "data_url": f"data:{mime};base64,{b64}", "path": path, "name": name})
                elif ext in (".ora", ".kra"):
                    merged = thumb_preview.container_merged_png(raw)
                    if not merged:
                        raise ValueError(f"{ext} sem imagem mesclada (mergedimage.png) para abrir.")
                    b64 = base64.b64encode(merged).decode("ascii")
                    self._send_json(200, {"ok": True, "kind": "image",
                                          "data_url": f"data:image/png;base64,{b64}", "path": path, "name": name})
                elif ext in (".xcf", ".lip"):
                    png = (thumb_preview.xcf_png(raw) if ext == ".xcf"
                           else thumb_preview.lip_preview_png(raw))
                    if not png:
                        raise ValueError(f"{ext} sem prévia legível: use Abrir com o editor do sistema ou baixar.")
                    b64 = base64.b64encode(png).decode("ascii")
                    self._send_json(200, {"ok": True, "kind": "image",
                                          "data_url": f"data:image/png;base64,{b64}", "path": path, "name": name})
                elif ext in (".psd", ".psb"):
                    w, h, png = _decode_psd_merged_png(raw)
                    b64 = base64.b64encode(png).decode("ascii")
                    btpic, psd_warnings = _psd_layered_btpic(raw)
                    if btpic:
                        # camadas editáveis; data_url (composite) segue
                        # junto p/ prévia/importar p/ galeria sem remontar
                        self._send_json(200, {"ok": True, "kind": "btpic",
                                              "btpic": btpic, "width": w, "height": h,
                                              "data_url": f"data:image/png;base64,{b64}",
                                              "warnings": psd_warnings,
                                              "path": path, "name": name})
                    else:
                        self._send_json(200, {"ok": True, "kind": "image", "width": w, "height": h,
                                              "data_url": f"data:image/png;base64,{b64}",
                                              "warnings": psd_warnings,
                                              "path": path, "name": name})
                elif ext == ".bmp":
                    b64 = base64.b64encode(raw).decode("ascii")
                    self._send_json(200, {"ok": True, "kind": "image",
                                          "data_url": f"data:image/bmp;base64,{b64}", "path": path, "name": name})
                elif ext in (".tif", ".tiff", ".tga"):
                    shrunk = thumb_preview._shrink(raw, (4096, 4096))
                    if not shrunk:
                        raise ValueError(f"{ext} pede o Pillow (variante completa) para abrir no editor.")
                    b64 = base64.b64encode(shrunk[0]).decode("ascii")
                    self._send_json(200, {"ok": True, "kind": "image",
                                          "data_url": f"data:{shrunk[1]};base64,{b64}", "path": path, "name": name})
                elif ext == ".sff":
                    parsed = sff_importer.parse_sff(raw)
                    self._send_json(200, {"ok": True, "kind": "sff", "parsed": parsed, "path": path, "name": name})
                elif ext == ".btpic":
                    self._send_json(200, {"ok": True, "kind": "btpic",
                                          "btpic": json.loads(raw.decode("utf-8")),
                                          "path": path, "name": name})
                elif ext == ".btvideo":
                    self._send_json(200, {"ok": True, "kind": "btvideo",
                                          "project": json.loads(raw.decode("utf-8")),
                                          "path": path, "name": name})
                elif ext == ".bt3d":
                    self._send_json(200, {"ok": True, "kind": "bt3d",
                                          "project": json.loads(raw.decode("utf-8")),
                                          "path": path, "name": name})
                elif ext in (".mp4", ".webm", ".mov", ".mp3", ".wav", ".ogg"):
                    mime = {".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
                            ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg"}[ext]
                    b64 = base64.b64encode(raw).decode("ascii")
                    kind = "video" if mime.startswith("video") else "audio"
                    self._send_json(200, {"ok": True, "kind": kind,
                                          "data_url": f"data:{mime};base64,{b64}",
                                          "path": path, "name": name})
                elif ext in (".glb", ".gltf", ".obj", ".stl", ".blend"):
                    self._send_json(200, {"ok": True, "kind": "model3d", "ext": ext,
                                          "path": path, "name": name,
                                          "message": "Modelo 3D: use Abrir com o editor do sistema ou baixar."})
                elif ext == ".zip":
                    parsed = sprite_export.parse_spritesheet_zip(raw, name)
                    self._send_json(200, {"ok": True, "kind": "zip", "parsed": parsed, "path": path, "name": name})
                else:
                    self._send_json(400, {"ok": False, "message": f"Formato não suportado no explorador: {ext}"})
            except Exception as e:
                self._send_json(400, {"ok": False, "message": f"Falha ao abrir {name}: {e}"})
            return

        if parsed_path == "/api/image/tag":
            if not self._guard("imagens", check_origin=True):
                return
            req = self._read_json(body)
            name = req.get("name") or ""
            p = resolve_output_image(name)
            if not p or not self._can_see_image(name):
                self._send_json(404, {"ok": False, "message": "Imagem não encontrada."})
                return
            sp = sidecar_json_path(p)
            rec = {}
            if os.path.isfile(sp):
                try:
                    with open(sp, "r", encoding="utf-8") as f:
                        rec = json.load(f)
                except Exception:
                    rec = {}
            rec["universe_id"] = req.get("universe_id") or ""
            rec["universe_name"] = req.get("universe_name") or ""
            rec["work_id"] = req.get("work_id") or ""
            rec["work_title"] = req.get("work_title") or ""
            with open(sp, "w", encoding="utf-8") as f:
                json.dump(rec, f, ensure_ascii=False, indent=2)
            self._send_json(200, {"ok": True, **rec})
            return

        if parsed_path in ("/api/image/open", "/api/image/delete"):
            if not self._guard("imagens", check_origin=True):
                return
            if parsed_path.endswith("/open") and not self._is_local():
                self._send_json(403, {"ok": False, "message": "Abrir no visualizador só funciona no PC do servidor."})
                return
            try:
                name = json.loads(body.decode("utf-8") or "{}").get("name")
            except Exception:
                name = None
            if resolve_output_image(name) and not self._can_see_image(name):
                self._send_json(404, {"ok": False, "message": "Imagem não encontrada (já foi excluída?)"})
                return
            if parsed_path.endswith("/delete"):
                try:
                    removed = delete_output_image(name)
                except Exception as e:
                    self._send_json(500, {"ok": False, "message": f"Falhou: {e}"})
                    return
                if not removed:
                    sync_output_images()
                    self._send_json(404, {"ok": False, "message": "Imagem não encontrada (já foi excluída?)"})
                    return
                self._send_json(200, {"ok": True, "message": "Imagem e metadados excluídos."})
                return
            img_path = resolve_output_image(name)
            if not img_path:
                sync_output_images()
                self._send_json(404, {"ok": False, "message": "Imagem não encontrada (já foi excluída?)"})
                return
            try:
                if not hasattr(os, "startfile"):
                    self._send_json(400, {"ok": False, "message": "Abrir no visualizador só funciona no Windows. "
                                                                   "Use Compartilhar ou abra a imagem no navegador."})
                    return
                os.startfile(img_path)  # abre no visualizador padrão do Windows
                self._send_json(200, {"ok": True, "message": "Imagem aberta."})
            except Exception as e:
                self._send_json(500, {"ok": False, "message": f"Falhou: {e}"})
            return

        if parsed_path == "/api/providers/key":
            # Chaves: só administradores (ou este PC, quando não há usuários cadastrados)
            if not self._guard("admin", check_origin=True):
                return
            try:
                req = json.loads(body.decode("utf-8") or "{}")
            except Exception:
                req = {}
            pid = req.get("provider")
            router.load_env()
            if req.get("action") != "add" and pid not in router.PROVIDERS:
                self._send_json(400, {"ok": False, "message": "Provedor inválido."})
                return
            if req.get("action") == "remove":
                ok, msg = router.remove_key(pid)
            elif req.get("action") == "add":
                ok, msg = router.add_key(pid, req.get("key", ""))
            else:
                ok, msg = router.set_key(pid, req.get("key", ""))
            self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "status": router.status()})
            return

        if parsed_path == "/api/custom-providers":
            # Provedores personalizados (qualquer servidor compatível com a OpenAI): só administradores
            if not self._guard("admin", check_origin=True):
                return
            req = self._read_json(body)
            action = req.get("action")
            if action == "test":
                pid = req.get("id")
                key = (req.get("key") or "").strip()
                if not key and pid and pid in router.PROVIDERS and not router.PROVIDERS[pid].get("no_key"):
                    key = router.provider_key(pid)
                ok, msg, models = router.test_custom(req.get("base"), key, req.get("uses") or "texto")
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "models": models,
                                                     "base": router.normalize_base_url(req.get("base"))})
            elif action == "save":
                ok, msg, pid = router.save_custom(req)
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "id": pid})
            elif action == "delete":
                ok, msg = router.delete_custom(req.get("id"))
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            else:
                self._send_json(400, {"ok": False, "message": "Ação inválida."})
            return

        if parsed_path == "/api/providers/edit":
            # editar / remover / restaurar provedores padrão (nome, modelo fixo, ligado/desligado)
            if not self._guard("admin", check_origin=True):
                return
            req = self._read_json(body)
            pid, action = req.get("id"), req.get("action") or "edit"
            router.load_env()
            if action == "remove":
                ok, msg = router.remove_provider(pid)
            elif action == "restore":
                ok, msg = router.restore_provider(pid) if pid in router.PROVIDERS else (False, "Provedor inválido.")
            else:
                ok, msg = router.edit_provider(pid, {k: req[k] for k in ("label", "model", "disabled") if k in req})
            self._send_json(200 if ok else 400, {"ok": ok, "message": msg})
            return

        if parsed_path == "/api/providers/deglutidor":
            # Deglutidor na aba Provedores: ligar/desligar o processo e
            # instalar/cancelar o modelo local (progresso via /api/providers).
            if not self._guard("admin", check_origin=True):
                return
            req = self._read_json(body)
            action = req.get("action")
            if action == "install":
                ok, msg = deglutidor_local.install_async()
            elif action == "cancel":
                ok, msg = deglutidor_local.cancel_install()
            elif action in ("enable", "disable"):
                ok, msg = deglutidor_local.set_enabled(action == "enable")
            else:
                ok, msg = False, "Ação inválida."
            st = router.status()
            st["providers"].insert(0, deglutidor_local.provider_entry())
            st["local_gguf_runner"] = local_gguf_runner.status()
            self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "status": st})
            return

        if parsed_path == "/api/providers/local-runner":
            if not self._guard("admin", check_origin=True):
                return
            req = self._read_json(body)
            action = req.get("action")
            if action == "install_engine":
                ok, msg = local_gguf_runner.install_engine_async()
            elif action == "cancel_engine":
                ok, msg = local_gguf_runner.cancel_engine_install()
            elif action == "start":
                if access.ai_disabled():
                    ok, msg = False, "Recursos de IA desativados: reative a IA antes de ligar o runner local."
                else:
                    ok, msg = local_gguf_runner.start(req.get("model"))
            elif action == "stop":
                ok, msg = local_gguf_runner.stop()
            elif action == "select_model":
                ok, msg = local_gguf_runner.select_model(req.get("model"))
            elif action == "download_model":
                ok, msg = local_gguf_runner.download_model_async(req.get("model"))
            elif action == "cancel_model":
                ok, msg = local_gguf_runner.cancel_model_download()
            elif action == "set_params":
                ok, msg = local_gguf_runner.set_params(req.get("params"))
            else:
                ok, msg = False, "Ação inválida."
            st = router.status()
            st["providers"].insert(0, deglutidor_local.provider_entry())
            st["local_gguf_runner"] = local_gguf_runner.status()
            self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "status": st})
            return

        if parsed_path == "/api/providers/payment-policy":
            # preferência para provedor que pediu pagamento: último / desabilitar / manter
            if not self._guard("admin", check_origin=True):
                return
            req = self._read_json(body)
            router.load_env()
            ok, msg = router.set_payment_policy(req.get("id"), req.get("policy"))
            self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "status": router.status()})
            return

        if parsed_path == "/api/providers/reset":
            if not self._guard("admin", check_origin=True):
                return
            try:
                pid = json.loads(body.decode("utf-8") or "{}").get("provider")
            except Exception:
                pid = None
            router.reset(pid if pid in router.PROVIDERS else None)
            self._send_json(200, router.status())
            return

        if parsed_path.endswith("/chat/completions") or parsed_path.endswith("/completions"):
            if not self._guard("chat"):
                return
            self._handle_chat(body)
            return

        self._send_json(404, {"error": "Endpoint POST nao encontrado"})

    def _handle_image(self, body: bytes):
        load_env()
        try:
            payload = json.loads(body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "JSON invalido"})
            return

        # IA desabilitada no Studio (bt_ai_disabled): nenhuma geração,
        # nem pelo botão Gerar via IA do Wizard VTuber.
        if payload.get("ai_disabled"):
            self._send_json(403, {"ok": False, "message": "Recursos de IA desativados nas Configurações do Studio — a geração fica desabilitada. Envie uma imagem manualmente."})
            return

        prompt = (payload.get("prompt") or "").strip()
        provider = payload.get("provider") or "pollinations"

        if image_providers.is_image_provider(provider):
            self._handle_pixel_image(provider, payload, prompt)
            return

        if not prompt:
            self._send_json(400, {"error": "Prompt vazio"})
            return

        model = payload.get("model") or "flux"
        aspect = payload.get("aspect") or "1:1"
        dim_map = {
            "1:1": (1024, 1024),
            "16:9": (1280, 720),
            "9:16": (720, 1280),
            "3:4": (768, 1024),
            "4:3": (1024, 768),
        }
        w, h = dim_map.get(aspect, (1024, 1024))
        api_key = os.environ.get("POLLINATIONS_API_KEY")
        resolved_primary = POLLINATIONS_IMAGE_MAP.get(model, model)

        if api_key:
            candidates = [resolved_primary, "black-forest-labs/flux.1-schnell", "tongyi-mai/z-image-turbo"]
        else:
            candidates = [model if model in ("flux", "turbo") else "flux", "turbo"]

        models_to_try = []
        for m in candidates:
            if m not in models_to_try:
                models_to_try.append(m)

        headers = {"User-Agent": "Mozilla/5.0 Antigravity-Studio/2.0"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"

        encoded_prompt = urllib.parse.quote(prompt)
        img_bytes = None
        content_type = "image/jpeg"
        used_model = resolved_primary
        last_err = None

        for current_model in models_to_try:
            encoded_model = urllib.parse.quote(current_model, safe="/-._")
            if api_key:
                url = f"https://gen.pollinations.ai/image/{encoded_prompt}?width={w}&height={h}&model={encoded_model}&nologo=true&private=true"
            else:
                url = f"https://image.pollinations.ai/prompt/{encoded_prompt}?width={w}&height={h}&model={encoded_model}&nologo=true&private=true"

            req = urllib.request.Request(url, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=90) as resp:
                    data = resp.read()
                    if data and len(data) > 1000:
                        img_bytes = data
                        content_type = resp.headers.get("Content-Type", "image/jpeg").split(";")[0]
                        used_model = current_model
                        break
            except Exception as e:
                last_err = e

        if not img_bytes:
            self._send_json(502, {"error": f"Falha ao gerar imagem: {last_err}"})
            return

        ext = ".png" if "png" in content_type else ".jpg"
        safe_tag = used_model.split("/")[-1].replace(".", "_")
        saved = save_output_image(img_bytes, f"studio_{safe_tag}_{int(time.time())}", ext, {
            "model": used_model,
            "prompt": prompt,
            "negative": payload.get("negative") or "",
            "provider": "pollinations",
            "owner": self._owner(),
            "settings": {"model": model, "aspect": aspect},
            "width": w,
            "height": h,
        })
        b64 = base64.b64encode(img_bytes).decode("ascii")
        self._send_json(200, {**saved, "data_url": f"data:{content_type};base64,{b64}"})

    def _handle_pixel_image(self, provider: str, payload: dict, prompt: str):
        """PixelLab / Retro Diffusion / Scenario: pode devolver várias imagens (direções, quadros, tiles)."""
        if not self._origin_ok():
            self._send_json(403, {"error": "Origem não permitida"})
            return
        mode = payload.get("mode") or ""
        if not prompt and mode != "animar":
            self._send_json(400, {"error": "Prompt vazio"})
            return

        # Imagem de referência: enviada pelo painel (data URL) ou uma imagem já gerada (pelo nome)
        reference = None
        ref_data = payload.get("reference_data")
        ref_name = payload.get("reference_name")
        try:
            if ref_data:
                reference = base64.b64decode(ref_data.split(",", 1)[-1])
            elif ref_name:
                ref_path = resolve_output_image(ref_name)
                if not ref_path:
                    self._send_json(404, {"error": "Imagem de referência não encontrada"})
                    return
                with open(ref_path, "rb") as f:
                    reference = f.read()
        except Exception:
            self._send_json(400, {"error": "Imagem de referência inválida"})
            return
        if reference and len(reference) > 8 * 1024 * 1024:
            self._send_json(400, {"error": "Imagem de referência muito grande (máx. 8 MB)"})
            return

        opts = {k: payload.get(k) for k in ("mode", "width", "height", "transparent", "model_id", "frames", "tile",
                                            "strength", "model", "aspect", "loras", "negative", "steps")}
        if "fast" in payload:
            opts["fast"] = payload.get("fast")
        opts["prompt"] = prompt
        opts["reference"] = reference
        try:
            results = image_providers.generate(provider, opts)
        except image_providers.ImageError as e:
            self._send_json(502, {"error": str(e)})
            return
        except Exception as e:
            self._send_json(502, {"error": f"Falha inesperada: {e}"})
            return

        stamp = int(time.time())
        remote = provider not in image_providers.GENERATORS
        label_model = ("SD local" if provider == "sdlocal" else
                       (router.PROVIDERS.get(provider, {}).get("label", provider) if remote else f"{provider}/{mode or 'padrao'}"))
        mode = mode or ("local" if provider == "sdlocal" else ("sd" if remote else ""))
        images = []
        for i, (data, ext, label) in enumerate(results):
            safe = re.sub(r"[^\w-]", "_", f"{provider}_{mode}_{label}")[:60]
            saved = save_output_image(data, f"{safe}_{stamp}_{i + 1}", ext, {
                "model": f"{label_model} · {label}",
                "prompt": prompt,
                "negative": payload.get("negative") or "",
                "provider": provider,
                "owner": self._owner(),
                "settings": {k: payload.get(k) for k in ("mode", "width", "height", "transparent", "model_id",
                                                          "model", "aspect", "loras", "fast", "strength")},
                "width": opts.get("width") or "",
                "height": opts.get("height") or "",
            })
            ctype = IMAGE_TYPES.get(ext, "image/gif" if ext == ".gif" else "image/png")
            images.append({
                **saved,
                "data_url": f"data:{ctype};base64," + base64.b64encode(data).decode("ascii"),
            })
        self._send_json(200, {"images": images, **images[0]})

    def _handle_chat(self, body: bytes):
        load_env()
        auth_header = self.headers.get("Authorization", "")
        explicit_key = None
        if auth_header.startswith("Bearer "):
            candidate = auth_header[7:].strip()
            if candidate and candidate.lower() not in ("dummy", "local", "none", "ollama") and not candidate.startswith("btk_"):
                explicit_key = candidate

        try:
            payload = json.loads(body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": {"message": "JSON invalido"}})
            return
        payload.setdefault("model", "auto")

        # Roteamento automático entre provedores (Gemini, Groq, OpenRouter, DeepSeek, xAI, Pollinations)
        try:
            resp, info = router.open_chat(payload, explicit_deepseek_key=explicit_key)
        except router.RouterError as e:
            self._send_json(e.status, {"error": {"message": str(e), "attempts": e.attempts}})
            return

        try:
            if payload.get("stream"):
                # Repassa o streaming SSE linha a linha
                self.send_response(200)
                self._set_cors()
                self.send_header("Content-Type", resp.headers.get("Content-Type", "text/event-stream"))
                self.send_header("Cache-Control", "no-cache")
                self.send_header("X-Provider", info["provider"])
                self.send_header("X-Provider-Model", info["model"])
                self.end_headers()
                while True:
                    line = resp.readline()
                    if not line:
                        break
                    self.wfile.write(line)
                    self.wfile.flush()
            else:
                data = json.loads(resp.read().decode("utf-8"))
                data["provider"] = info["provider"]
                data.setdefault("model", info["model"])
                raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self._set_cors()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("X-Provider", info["provider"])
                self.end_headers()
                self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            try:
                self._send_json(502, {"error": {"message": f"Falha lendo resposta de {info['provider']}: {e}"}})
            except Exception:
                pass
        finally:
            resp.close()

def write_sidecar_info(port: int):
    data_dir = os.environ.get("ANTIGRAVITY_EXECUTABLE_DATA_DIR")
    if data_dir:
        try:
            os.makedirs(data_dir, exist_ok=True)
            info_path = os.path.join(data_dir, "server_info.json")
            info = {
                "host": "127.0.0.1",
                "port": port,
                "token": os.environ.get("ANTIGRAVITY_SIDECAR_UI_TOKEN"),
                "pid": os.getpid(),
            }
            with open(info_path, "w", encoding="utf-8") as f:
                json.dump(info, f)
        except Exception:
            pass

def is_port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) == 0

_servers = {}          # porta -> servidor ativo
_serve_lock = threading.Lock()
_stopping = False


def _bind_host(lan_capable: bool) -> str:
    """Porta principal (HTTP). Com HTTPS configurado, a rede usa a porta HTTPS e esta fica só neste PC."""
    if lan_capable and access.lan_effective() and not access.https_status()["ready"]:
        return "0.0.0.0"
    return "127.0.0.1"


def _https_wanted() -> bool:
    return access.lan_effective() and access.https_status()["ready"]


def make_https_server(host, port, cert, key):
    """Servidor do painel com TLS 1.2+ (certificado PEM)."""
    import ssl
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(cert, key)
    httpd = ThreadingHTTPServer((host, port), StudioHandler)
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
    httpd.daemon_threads = True
    httpd.is_https = True
    httpd.lan_capable = True
    return httpd


def _https_loop():
    """Servidor HTTPS para a rede local (só existe com a rede ligada e certificado em <dados>/cert.pem + key.pem)."""
    while not _stopping:
        if not _https_wanted():
            time.sleep(1.5)
            continue
        st = access.https_status()
        try:
            httpd = make_https_server("0.0.0.0", st["port"], st["cert"], st["key"])
        except Exception as e:
            print(f"[BiazziTech Studio] HTTPS não iniciou ({e}). Confira cert.pem/key.pem e a porta {st['port']}.")
            sys.stdout.flush()
            time.sleep(15)
            continue
        with _serve_lock:
            _servers["https"] = httpd
        print("[BiazziTech Studio] Rede local com HTTPS: "
              + ", ".join(f"https://{ip}:{st['port']}" for ip in access.lan_addresses()))
        sys.stdout.flush()
        httpd.serve_forever()
        httpd.server_close()
        with _serve_lock:
            if _servers.get("https") is httpd:
                _servers.pop("https", None)


def _serve_loop(port: int, lan_capable: bool, on_ready=None):
    """Serve na porta; quando o modo rede muda, fecha e reabre no novo endereço (sem reiniciar o processo)."""
    while not _stopping:
        host = _bind_host(lan_capable)
        try:
            httpd = ThreadingHTTPServer((host, port), StudioHandler)
        except OSError as e:
            if host != "127.0.0.1":
                print(f"[BiazziTech Studio] Não deu para abrir na rede ({e}); ficando só neste PC.")
                httpd = ThreadingHTTPServer(("127.0.0.1", port), StudioHandler)
                host = "127.0.0.1"
            else:
                raise
        httpd.daemon_threads = True
        httpd.lan_capable = lan_capable
        with _serve_lock:
            _servers[port] = httpd
        where = "rede local (" + ", ".join(f"http://{ip}:{port}" for ip in access.lan_addresses()) + ")" \
            if host == "0.0.0.0" else "somente este PC"
        print(f"[BiazziTech Studio] Painel em http://localhost:{port}  [{where}]")
        sys.stdout.flush()
        if on_ready:
            on_ready()
            on_ready = None
        httpd.serve_forever()
        httpd.server_close()
        with _serve_lock:
            if _servers.get(port) is httpd:
                _servers.pop(port, None)


def _restart_command():
    if getattr(sys, "frozen", False):
        return [sys.executable, "--no-browser"]
    return [sys.executable, os.path.abspath(__file__)]


def schedule_restart(delay=0.35):
    """Reinicia o servidor: para o SD local, libera as portas atuais e sobe um processo limpo."""
    def worker():
        global _stopping
        time.sleep(delay)
        _stopping = True
        try:
            import sd_local
            sd_local.stop_server()
        except Exception:
            pass
        try:
            local_gguf_runner.stop()
        except Exception:
            pass
        with _serve_lock:
            current = list(_servers.values())
            _servers.clear()
        for httpd in current:
            try:
                httpd.shutdown()
                httpd.server_close()
            except Exception:
                pass
        # Como Sidecar do Antigravity (restart_policy=always), o próprio supervisor relança o processo
        if not os.environ.get("ANTIGRAVITY_SIDECAR_WEB_PORT"):
            import subprocess
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
            subprocess.Popen(_restart_command(), cwd=os.path.dirname(os.path.abspath(__file__)),
                             close_fds=True, creationflags=flags)
        os._exit(0)
    threading.Thread(target=worker, daemon=True).start()


def request_rebind():
    """Chamado ao ligar/desligar o acesso pela rede: reabre os servidores no novo endereço."""
    def worker():
        time.sleep(0.4)  # deixa a resposta HTTP sair antes
        with _serve_lock:
            current = list(_servers.values())
        for httpd in current:
            if getattr(httpd, "is_https", False):
                if not _https_wanted():
                    httpd.shutdown()
                continue
            desired = _bind_host(getattr(httpd, "lan_capable", True))
            if httpd.server_address[0] != desired:
                httpd.shutdown()
    threading.Thread(target=worker, daemon=True).start()


def _start_update_watch():
    """Guarda o .exe anterior depois de uma troca e confere versão nova (se o usuário não desligou)."""
    def worker():
        try:
            import auto_update
            auto_update.cleanup_old_exe()
            time.sleep(25)
            while not _stopping:
                if auto_update.get_settings().get("auto_check"):
                    auto_update.check(force=False)
                time.sleep(auto_update.CHECK_EVERY_S)
        except Exception as e:
            print(f"[BiazziTech Studio] Verificação de atualização indisponível: {e}")
    threading.Thread(target=worker, daemon=True).start()


def run_proxy(port: int = None):
    port = int(port or access.get_config().get("port") or DEFAULT_PORT)
    sidecar_env_port = os.environ.get("ANTIGRAVITY_SIDECAR_WEB_PORT")
    primary_port = int(sidecar_env_port) if (sidecar_env_port and sidecar_env_port.isdigit()) else port

    # Como Sidecar do Antigravity (porta dinâmica, só local), sobe também a porta fixa em paralelo
    if primary_port != port and not is_port_in_use(port):
        threading.Thread(target=_serve_loop, args=(port, True), daemon=True).start()

    threading.Thread(target=_https_loop, daemon=True).start()
    _ensure_launcher_token()
    _start_update_watch()
    write_sidecar_info(primary_port)
    print(f"[BiazziTech Studio] Endpoint OpenAI:    http://localhost:{primary_port}/v1/chat/completions")
    try:
        _serve_loop(primary_port, primary_port == port)
    except KeyboardInterrupt:
        print("\n[BiazziTech Studio] Encerrado.")
    finally:
        try:
            local_gguf_runner.stop()
        except Exception:
            pass


if __name__ == "__main__":
    cli_port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else None
    run_proxy(cli_port)


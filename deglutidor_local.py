#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Deglutidor local como "provedor" na aba Provedores (v1.13.15).

O processo do deglutidor (ler dossiês/docs do projeto e injetar trechos
com fonte antes do provedor grande; remoto pareado ou arquivos locais)
pode ser ligado/desligado aqui, e o modelo local opcional
(Qwen3-1.7B Q4_K_M, ~1,1 GB, Apache 2.0) pode ser instalado pela
interface, com progresso, cancelamento e SHA-256 conferido — o mesmo
modelo/hash do baixar-modelo.bat/.sh. O modelo NUNCA vai para o git:
fica em ~/.biazzitech/modelos (ou $BIAZZITECH_MODELOS).

Desligado aqui = nenhum trecho é injetado e esta máquina não serve
trechos a máquinas pareadas. Desativar os recursos de IA na interface
(bt_ai_disabled) também desliga o deglutidor naquela consulta.
"""

import hashlib
import json
import os
import threading
import urllib.request

import provider_router as router

MODELO = "Qwen3-1.7B-Q4_K_M.gguf"
URL = "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/" + MODELO
SHA256 = "b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897"
TAMANHO = 1107409472  # bytes, medido no spike de 2026-12-20

_lock = threading.Lock()
_estado = {"state": "idle", "downloaded": 0, "total": TAMANHO, "error": ""}
_cancel = threading.Event()
_thread = None


def modelos_dir():
    return os.environ.get("BIAZZITECH_MODELOS") or os.path.join(
        os.path.expanduser("~"), ".biazzitech", "modelos")


def modelo_path():
    return os.path.join(modelos_dir(), MODELO)


def _config_path():
    return os.path.join(router.data_dir(), "deglutidor_local.json")


def _load_config():
    try:
        with open(_config_path(), "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def enabled():
    """Ligado por padrão (comportamento atual); desligar persiste."""
    return _load_config().get("enabled", True) is not False


def set_enabled(value):
    cfg = _load_config()
    cfg["enabled"] = bool(value)
    p = _config_path()
    os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)
    return True, ("Deglutidor ligado." if value else
                  "Deglutidor desligado: nenhum trecho de projeto será "
                  "injetado e esta máquina não serve trechos pareados.")


def installed():
    try:
        return os.path.getsize(modelo_path()) == TAMANHO
    except OSError:
        return False


def status():
    with _lock:
        st = dict(_estado)
    parcial = 0
    try:
        parcial = os.path.getsize(modelo_path() + ".part")
    except OSError:
        pass
    if st["state"] == "idle" and parcial:
        st["downloaded"] = parcial
    total = st.get("total") or TAMANHO
    st["pct"] = round(100.0 * min(st.get("downloaded", 0), total) / total, 1) if total else 0
    return {
        "enabled": enabled(),
        "installed": installed(),
        "modelo": MODELO,
        "tamanho": TAMANHO,
        "sha256": SHA256,
        "install": st,
    }


def provider_entry():
    """Entrada no formato da lista de provedores (kind próprio: fora do
    rodízio, da numeração e da saúde do badge)."""
    st = status()
    return {
        "id": "deglutidor",
        "base": "deglutidor",
        "instance": False,
        "kind": "deglutidor",
        "label": "Deglutidor local (trechos dos projetos)",
        "free_tier": True,
        "configured": st["installed"],
        "key_url": None,
        "key_env": "",
        "key_mask": "",
        "local": True,
        "custom": False,
        "hidden": False,
        "disabled": not st["enabled"],
        "available": bool(st["enabled"]),
        "reason": None if st["enabled"] else "desligado por você",
        "cooldown_seconds": 0,
        "today": {},
        "deglutidor": st,
    }


def _set_estado(**kw):
    with _lock:
        _estado.update(kw)


def _download(url=URL, sha256=SHA256, tamanho=TAMANHO, opener=None):
    """Baixa com retomada (.part + Range), progresso e hash. Cancelável."""
    dest = modelo_path()
    part = dest + ".part"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    have = os.path.getsize(part) if os.path.exists(part) else 0
    if have > tamanho:
        os.remove(part)
        have = 0
    req = urllib.request.Request(url, headers={"User-Agent": "BiazziTech-Studio"})
    if have:
        req.add_header("Range", f"bytes={have}-")
    open_fn = opener or urllib.request.urlopen
    with open_fn(req, timeout=60) as resp:
        resumed = have and getattr(resp, "status", 200) == 206
        if have and not resumed:
            have = 0
        total = tamanho
        _set_estado(state="downloading", downloaded=have, total=total, error="")
        mode = "ab" if resumed else "wb"
        with open(part, mode) as f:
            while True:
                if _cancel.is_set():
                    _set_estado(state="cancelled", downloaded=have, total=total)
                    return False, "Download cancelado (o parcial fica para retomar)."
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                f.write(chunk)
                have += len(chunk)
                _set_estado(downloaded=have)
    if have != tamanho:
        _set_estado(state="error", error=f"tamanho inesperado ({have} de {tamanho} bytes)")
        return False, "Download incompleto — tente de novo para retomar."
    _set_estado(state="verifying")
    h = hashlib.sha256()
    with open(part, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    if h.hexdigest() != sha256:
        os.remove(part)
        _set_estado(state="error", downloaded=0, error="SHA-256 não confere")
        return False, "SHA-256 não confere — arquivo descartado, baixe de novo."
    os.replace(part, dest)
    _set_estado(state="done", downloaded=tamanho, total=tamanho, error="")
    return True, "Modelo do deglutidor instalado e conferido (SHA-256 ok)."


def install_async():
    global _thread
    if installed():
        return True, "Modelo já instalado."
    with _lock:
        if _thread is not None and _thread.is_alive():
            return True, "Download já em andamento."
        _cancel.clear()
        _estado.update(state="downloading", error="")

        def run():
            try:
                _download()
            except Exception as e:  # rede caiu etc.: parcial fica p/ retomar
                _set_estado(state="error", error=str(e)[:200])

        _thread = threading.Thread(target=run, daemon=True)
        _thread.start()
    return True, "Baixando o modelo do deglutidor (~1,1 GB)…"


def cancel_install():
    _cancel.set()
    return True, "Cancelando o download…"

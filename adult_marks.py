#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Marcacao manual de conteudo adulto (primeira etapa, sem detector).

Registro proprio do Studio em <data>/adult_content_marks.json, separado
por usuario: o arquivo original nunca e alterado e nenhum sidecar e
gravado na pasta do usuario. A identidade e o caminho canonico
(normalizado/realpath, hash SHA-256) acompanhado de size/mtime no
registro; mover/renomear o arquivo perde a marcacao (limite conhecido),
editar no mesmo caminho a mantem.

Cada registro guarda origem ("manual" nesta etapa): a decisao manual --
inclusive "seguro" explicito (adult=False) -- e a fonte da verdade e
deve vencer qualquer score de um detector futuro.
"""
import hashlib
import json
import os
import threading
import time

import provider_router as router

_lock = threading.RLock()
FILENAME = "adult_content_marks.json"


def registry_path():
    custom = (os.environ.get("BIAZZITECH_ADULT_MARKS") or "").strip()
    if custom:
        return custom
    return os.path.join(router.data_dir(), FILENAME)


def _canon(path):
    try:
        return os.path.normcase(os.path.realpath(str(path or "")))
    except OSError:
        return os.path.normcase(os.path.abspath(str(path or "")))


def key_for_path(path):
    return hashlib.sha256(_canon(path).encode("utf-8", "surrogatepass")).hexdigest()


def _load():
    try:
        with open(registry_path(), "r", encoding="utf-8") as f:
            data = json.load(f) or {}
    except (OSError, ValueError):
        return {"version": 1, "owners": {}}
    if not isinstance(data, dict) or not isinstance(data.get("owners"), dict):
        return {"version": 1, "owners": {}}
    data.setdefault("version", 1)
    return data


def _save(data):
    path = registry_path()
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def get_mark(owner_keys, path):
    """Registro do primeiro dono (na ordem) que tiver marcacao, ou None."""
    if not path:
        return None
    key = key_for_path(path)
    with _lock:
        owners = _load().get("owners") or {}
        for owner in owner_keys or ():
            rec = (owners.get(str(owner)) or {}).get(key)
            if isinstance(rec, dict):
                return dict(rec)
    return None


def is_adult(owner_keys, path):
    rec = get_mark(owner_keys, path)
    return bool(rec and rec.get("adult"))


def set_mark(owner_keys, path, adult):
    """Grava decisao manual (adulto ou seguro explicito) p/ os donos dados."""
    if not path or not os.path.isfile(path):
        raise ValueError("Arquivo não encontrado para marcar.")
    owners = [str(o) for o in (owner_keys or ()) if str(o)]
    if not owners:
        raise ValueError("Sem usuário para guardar a marcação.")
    try:
        st = os.stat(path)
        size, mtime_ns = st.st_size, st.st_mtime_ns
    except OSError:
        size, mtime_ns = 0, 0
    rec = {
        "adult": bool(adult),
        "source": "manual",
        "name": os.path.basename(str(path)),
        "size": size,
        "mtime_ns": mtime_ns,
        "updated_at": time.time(),
    }
    key = key_for_path(path)
    with _lock:
        data = _load()
        all_owners = data.setdefault("owners", {})
        for owner in owners:
            all_owners.setdefault(owner, {})[key] = dict(rec)
        _save(data)
    return dict(rec)


def annotate_items(owner_keys, items, path_keys=("path", "saved_path")):
    """Marca adult_content/adult_source em dicts de listagem (in-place)."""
    items = list(items or [])
    if not items:
        return items
    with _lock:
        owners = _load().get("owners") or {}
        maps = [(owners.get(str(o)) or {}) for o in (owner_keys or ())]
        for item in items:
            if not isinstance(item, dict):
                continue
            path = ""
            for pk in path_keys:
                if item.get(pk):
                    path = item[pk]
                    break
            rec = None
            if path:
                key = key_for_path(path)
                for m in maps:
                    if isinstance(m.get(key), dict):
                        rec = m[key]
                        break
            item["adult_content"] = bool(rec and rec.get("adult"))
            item["adult_source"] = (rec or {}).get("source") or ""
    return items

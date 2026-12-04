#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Pasta de projeto (opção 3): cada universo vira uma pasta de verdade,
``<data>/projetos/<nome>/``, com um ``project.json`` versionado dentro.

O ``project.json`` usa o MESMO formato do manifesto do .btproj
(``project_export.py``): ``format="biazzitech-project"``, ``version=1``,
com o universo dentro (id, nome, owner, works, events) e os arquivos
vinculados copiados para dentro da pasta, com caminhos RELATIVOS.
Os caminhos absolutos originais ficam guardados em ``linked_paths_abs``
(legado) para o fallback e para desfazer a migração.

REGRAS DE SEGURANÇA (não quebrar nada):
- Este módulo NÃO conhece ``lore_universe`` nem ``project_export`` (só
  stdlib + ``provider_router``): é a camada baixa, sem ciclo de import.
- Ler um ``project.json`` ausente ou corrompido devolve ``None``, NUNCA
  levanta exceção: quem chama cai de volta para o ``lore_universes.json``.
- Copiar NUNCA apaga nem move o original: só ``shutil.copy2``.
- NUNCA entram na pasta: .env, users.json, tokens, chaves ou qualquer
  arquivo de credencial (mesma lista do exportador).
- Tetos iguais aos do exportador: 256 MB por arquivo, 512 MB no total.
"""

import hashlib
import json
import os
import re
import shutil
import time

import provider_router as router

# Fonte única da verdade do formato — project_export.py importa daqui.
FORMAT = "biazzitech-project"
VERSION = 1
PROJECT_FILENAME = "project.json"
PROJECTS_DIRNAME = "projetos"
FILES_DIRNAME = "arquivos"

MAX_FILE_BYTES = 256 * 1024 * 1024
MAX_TOTAL_BYTES = 512 * 1024 * 1024
MAX_FILES = 2000

SKIP_DIRS = {".git", ".hg", ".svn", "__pycache__", "node_modules", ".venv", "venv", "output"}
BLOCKED_NAMES = {
    ".env", "users.json", "launcher_token", "router_state.json",
    "_preferencias.json", "id_rsa", "id_ed25519",
}
BLOCKED_SUFFIXES = (".key", ".pem", ".p12", ".pfx")


class ProjectStoreError(Exception):
    pass


def _slug(text):
    s = re.sub(r"[^A-Za-z0-9À-ÿ_-]+", "-", (text or "").strip()).strip("-")
    return s or "projeto"


def projects_root():
    """Pasta onde vivem as pastas de projeto: <data>/projetos/."""
    root = os.path.join(router.data_dir(), PROJECTS_DIRNAME)
    os.makedirs(root, exist_ok=True)
    return root


def app_version():
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, "VERSION"), "r", encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def project_dir_for(name, uid=""):
    """Pasta da pasta de projeto de um universo.

    ``<data>/projetos/<slug-do-nome>/``; se já existir uma pasta com esse
    nome para OUTRO universo, usa ``<slug>-<6 primeiros do id>``.
    Nunca levanta exceção por colisão: sempre devolve um caminho usável.
    """
    root = projects_root()
    slug = _slug(name or "projeto")
    cand = os.path.join(root, slug)
    if os.path.isdir(cand):
        existing = read_project(cand)
        if existing is None or (existing.get("universe") or {}).get("id") != (uid or ""):
            cand = os.path.join(root, f"{slug}-{str(uid or '')[:6] or 'x'}")
    return cand


def project_json_path(project_dir):
    return os.path.join(project_dir, PROJECT_FILENAME)


def store_path():
    """Caminho do lore_universes.json (fonte da verdade até a migração provar)."""
    return os.path.join(router.data_dir(), "lore_universes.json")


def backup_json_store():
    """Copia lore_universes.json para lore_universes.json.bak.<timestamp>.

    Devolve o caminho do backup, ou None se não havia arquivo para copiar.
    Nunca levanta exceção: se o backup falhar, devolve None.
    """
    src = store_path()
    if not os.path.isfile(src):
        return None
    stamp = time.strftime("%Y%m%d-%H%M%S")
    dst = f"{src}.bak.{stamp}"
    try:
        shutil.copy2(src, dst)
        return dst
    except OSError:
        return None


def _rel_or_abs(project_dir, path):
    """Caminho relativo à pasta do projeto quando o arquivo está dentro
    dela; senão, o absoluto original (referência externa, sem cópia)."""
    try:
        rel = os.path.relpath(path, project_dir)
    except ValueError:
        return path
    if rel == "." or (not rel.startswith("..") and not os.path.isabs(rel)):
        return rel.replace("\\", "/")
    return path


def build_project_data(universe, project_dir, migrated_at=None, migrated_from=None):
    """Monta o conteúdo do project.json a partir do universo (dict do JSON).

    ``linked_paths`` sai relativo quando o arquivo está dentro da pasta do
    projeto; ``linked_paths_abs`` guarda sempre os absolutos originais.
    """
    u = dict(universe or {})
    works = []
    for w in (u.get("works") or []):
        wc = dict(w)
        wc["linked_paths"] = [_rel_or_abs(project_dir, p) for p in (w.get("linked_paths") or [])]
        wc["linked_paths_abs"] = list(w.get("linked_paths_abs") or w.get("linked_paths") or [])
        works.append(wc)
    uni = {
        "id": u.get("id") or "",
        "name": u.get("name") or "",
        "description": u.get("description") or "",
        "owner": u.get("owner") or "",
        "works": works,
        "events": u.get("events") or [],
        "linked_paths": [_rel_or_abs(project_dir, p) for p in (u.get("linked_paths") or [])],
        "linked_paths_abs": list(u.get("linked_paths_abs") or u.get("linked_paths") or []),
    }
    data = {
        "format": FORMAT,
        "version": VERSION,
        "app_version": app_version(),
        "universe": uni,
    }
    if migrated_at is not None:
        data["migrated_at"] = migrated_at
    if migrated_from:
        data["migrated_from"] = migrated_from
    return data


def write_project(project_dir, universe, migrated_at=None, migrated_from=None):
    """Escreve project.json de forma atômica (tmp + replace). Devolve o caminho."""
    os.makedirs(project_dir, exist_ok=True)
    data = build_project_data(universe, project_dir, migrated_at, migrated_from)
    path = project_json_path(project_dir)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)
    return path


def read_project(project_dir):
    """Lê project.json. Devolve o dict, ou None se ausente, corrompido,
    com formato/versão desconhecidos — NUNCA levanta exceção."""
    if not project_dir:
        return None
    path = project_json_path(project_dir)
    if not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    if data.get("format") != FORMAT or data.get("version") != VERSION:
        return None
    if not isinstance(data.get("universe"), dict):
        return None
    return data


def find_project_dir(uid):
    """Procura a pasta de projeto de um universo pelo id no project.json.

    Varrendo <data>/projetos/*/project.json — é o que permite reencontrar
    a pasta mesmo que o lore_universes.json tenha perdido o project_dir.
    Devolve o caminho ou None. Nunca levanta exceção.
    """
    if not uid:
        return None
    try:
        root = projects_root()
        names = sorted(os.listdir(root))
    except OSError:
        return None
    for name in names:
        cand = os.path.join(root, name)
        if not os.path.isdir(cand):
            continue
        data = read_project(cand)
        if data is not None and (data.get("universe") or {}).get("id") == uid:
            return cand
    return None


def resolve_inside(project_dir, rel):
    """Resolve um caminho relativo do project.json para absoluto, confinado
    à pasta do projeto. Devolve None se tentar escapar (``..``) ou se for
    absoluto (nesse caso o chamador usa o valor como está)."""
    if not rel or os.path.isabs(rel):
        return None
    cand = os.path.normpath(os.path.join(project_dir, rel))
    root = os.path.abspath(project_dir)
    if os.path.commonpath([root, os.path.abspath(cand)]) != root:
        return None
    return cand


def resolve_linked_paths(project_dir, linked_paths, legacy_abs):
    """Resolve a lista de linked_paths de um project.json para absolutos.

    Relativos -> dentro da pasta; absolutos -> como estão. Se um relativo
    não existir mais no disco, cai para o absoluto legado correspondente
    (mesma posição), se houver. Nunca levanta exceção.
    """
    out = []
    for idx, raw in enumerate(linked_paths or []):
        if os.path.isabs(raw):
            out.append(raw)
            continue
        cand = resolve_inside(project_dir, raw)
        if cand is not None and os.path.exists(cand):
            out.append(cand)
            continue
        legacy = (legacy_abs or [None] * len(linked_paths or []))[idx] if idx < len(legacy_abs or []) else None
        out.append(legacy or raw)
    return out


def _is_blocked(name):
    low = name.lower()
    return low in BLOCKED_NAMES or low.endswith(BLOCKED_SUFFIXES)


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def copy_into_project(project_dir, scopes, total_cap=MAX_TOTAL_BYTES):
    """Copia arquivos/pastas vinculados para dentro da pasta do projeto.

    ``scopes``: lista de (scope_slug, [caminhos absolutos]). Cada escopo
    vira ``arquivos/<scope>/...`` preservando a árvore interna da pasta
    de origem. O ORIGINAL NUNCA é apagado nem movido — só copiado.

    Devolve (copied, missing, skipped), onde copied é a lista de
    {"source", "dest", "rel", "scope"} e rel é relativo à pasta do projeto.
    Arquivo que some, estoura o teto ou é credencial vai para missing/
    skipped e NÃO quebra a migração.
    """
    dest_root = os.path.join(project_dir, FILES_DIRNAME)
    copied, missing, skipped = [], [], []
    total = [0]
    seen_dest = set()
    seen_sources = set()

    def _canonical(path):
        try:
            return os.path.normcase(os.path.realpath(path))
        except OSError:
            return os.path.normcase(os.path.abspath(path))

    def _copy_file(src, dest):
        if _is_blocked(os.path.basename(src)):
            skipped.append({"path": src, "reason": "arquivo de credencial/estado, nunca copiado"})
            return False
        if os.path.basename(src).lower() in (PROJECT_FILENAME, "project_import.json"):
            return False  # controle do Studio, não conteúdo do projeto
        # DEDUPLICAÇÃO: o mesmo arquivo vinculado em dois escopos (universo
        # + obra na mesma pasta) é copiado UMA vez só — sem isso a migração
        # criava o arquivo gêmeo em arquivos/<escopo-1>/ e arquivos/<escopo-2>/.
        canon = _canonical(src)
        if canon in seen_sources:
            return False
        if os.path.getsize(src) > MAX_FILE_BYTES:
            skipped.append({"path": src, "reason": f"maior que o teto por arquivo ({MAX_FILE_BYTES // (1024 * 1024)} MB)"})
            return False
        if total[0] + os.path.getsize(src) > total_cap:
            skipped.append({"path": src, "reason": f"passaria do teto total do pacote ({total_cap // (1024 * 1024)} MB)"})
            return False
        if dest in seen_dest:
            base, ext = os.path.splitext(dest)
            n = 1
            while f"{base} ({n}){ext}" in seen_dest:
                n += 1
            dest = f"{base} ({n}){ext}"
        seen_dest.add(dest)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copy2(src, dest)
        total[0] += os.path.getsize(src)
        seen_sources.add(canon)
        return True

    def _add_file(src, dest, scope=""):
        name = os.path.basename(src)
        if _is_blocked(name):
            skipped.append({"path": src, "reason": "arquivo de credencial/estado, nunca copiado"})
            return
        try:
            if not _copy_file(src, dest):
                return
        except OSError as e:
            missing.append({"path": src, "reason": f"não foi possível copiar: {e}"})
            return
        copied.append({
            "source": src, "dest": dest,
            "rel": os.path.relpath(dest, project_dir).replace("\\", "/"),
            "scope": scope,
        })

    for scope, paths in (scopes or []):
        scope_dir = os.path.join(dest_root, _slug(scope or "universo"))
        for base in (paths or []):
            if not base:
                continue
            if os.path.isfile(base) or os.path.islink(base):
                if os.path.islink(base):
                    try:
                        target = os.path.realpath(base)
                    except OSError:
                        missing.append({"path": base, "reason": "link quebrado"})
                        continue
                    if not os.path.isfile(target):
                        missing.append({"path": base, "reason": "link quebrado"})
                        continue
                    base = target
                _add_file(base, os.path.join(scope_dir, os.path.basename(base)), scope)
                continue
            if not os.path.isdir(base):
                missing.append({"path": base, "reason": "não encontrado no disco (sumiu ou foi movido)"})
                continue
            leaf = os.path.basename(os.path.normpath(base)) or _slug(scope or "pasta")
            for root, dirs, files in os.walk(base, followlinks=False):
                dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
                for fn in sorted(files):
                    if _is_blocked(fn) or fn.startswith("~$") or fn.startswith("."):
                        if _is_blocked(fn):
                            skipped.append({"path": os.path.join(root, fn), "reason": "arquivo de credencial/estado, nunca copiado"})
                        continue
                    fp = os.path.join(root, fn)
                    if os.path.islink(fp):
                        try:
                            target = os.path.realpath(fp)
                        except OSError:
                            continue
                        if not os.path.isfile(target):
                            missing.append({"path": fp, "reason": "link quebrado"})
                            continue
                        fp = target
                    try:
                        rel = os.path.relpath(fp, base)
                    except ValueError:
                        rel = fn
                    _add_file(fp, os.path.join(scope_dir, leaf, rel), scope)
    return copied, missing, skipped

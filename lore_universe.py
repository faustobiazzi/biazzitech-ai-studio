#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Gestão 100% offline de Universos ("obras guarda-chuva"), Histórias/Obras,
Linha do tempo de acontecimentos e Busca de Coerência em pastas/arquivos vinculados
(sem copiar dados para dentro do aplicativo).

Migração opção 3 (project_store.py): um universo pode virar uma pasta de
projeto de verdade (<data>/projetos/<nome>/ + project.json versionado, com
os arquivos vinculados COPIADOS para dentro e caminhos relativos). O
lore_universes.json continua sendo a FONTE DA VERDADE: universos antigos
(só JSON, caminhos absolutos) funcionam sem nenhuma ação, a migração é
opt-in e preguiçosa, e se o project.json sumir ou corromper a leitura cai
de volta para o JSON, sem erro. O original vinculado NUNCA é apagado nem
movido pela migração — só copiado.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid

import project_store as store
import provider_router as router

_lock = threading.RLock()

WORK_ROLES = (
    ("prefacio", "Prefácio"),
    ("principal", "Principal"),
    ("sequencia", "Sequência"),
    ("posfacio", "Posfácio"),
    ("spinoff", "Spin-off"),
    ("acessoria", "Acessória"),
)
ROLE_ORDER = {r[0]: idx for idx, r in enumerate(WORK_ROLES)}

TEXT_EXTS = {".md", ".txt", ".json", ".rst", ".csv", ".yaml", ".yml"}
SKIP_DIRS = {".git", ".hg", ".svn", "__pycache__", "node_modules", ".venv", "venv", "output"}
MAX_FILE_BYTES = 2 * 1024 * 1024  # 2 MB por arquivo de texto vinculado


def _store_path():
    return os.path.join(router.data_dir(), "lore_universes.json")


def _load():
    p = _store_path()
    if not os.path.isfile(p):
        return {"universes": []}
    try:
        with open(p, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("universes"), list):
            return data
    except Exception:
        pass
    return {"universes": []}


def _save(data):
    p = _store_path()
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = f"{p}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, p)
    _sync_project_files(data)


def _sync_project_files(data):
    """Espelha o project.json de cada universo migrado a partir do JSON.

    O lore_universes.json é a fonte da verdade; o project.json é um espelho
    versionado dele. Best-effort e silencioso: se a pasta sumiu ou o disco
    falhou, o universo continua funcionando pelo JSON (fallback).
    """
    for u in (data or {}).get("universes") or []:
        pdir = u.get("project_dir") or ""
        if not pdir or not os.path.isdir(pdir):
            continue
        try:
            store.write_project(
                pdir, u,
                migrated_at=u.get("migrated_at"),
                migrated_from=u.get("migration_backup"),
            )
        except Exception:
            pass


def _inside(root, path):
    """True se path está dentro de root (mesmo drive/pasta). Nunca levanta."""
    try:
        return os.path.commonpath([os.path.abspath(root), os.path.abspath(path)]) == os.path.abspath(root)
    except ValueError:
        return False


def _enrich(u):
    """Visão de leitura de um universo, com o estado da pasta de projeto.

    - Migrado (project_dir + project.json válido): ``migrated=True``.
    - project.json ausente/corrompido ou pasta sumida: ``migrated=False`` e
      os ``linked_paths`` voltam a ser os absolutos legados
      (``linked_paths_abs``) — fallback silencioso para o JSON, sem erro.
    - Sem ``project_dir``: formato antigo, legado puro.
    Nunca levanta exceção e nunca altera o que está guardado.
    """
    uc = dict(u)
    uc["works"] = _sorted_works(u.get("works"))
    pdir = (u.get("project_dir") or "").strip()
    pj = store.read_project(pdir) if pdir and os.path.isdir(pdir) else None
    if pj is None and pdir:
        # A pasta pode ter mudado de lugar: procura pelo id no project.json.
        found = store.find_project_dir(u.get("id"))
        if found:
            pdir = found
            pj = store.read_project(pdir)
            uc["project_dir"] = pdir
    if pj is not None:
        uc["migrated"] = True
        uc["project_json_ok"] = True
        return uc
    uc["migrated"] = False
    uc["project_json_ok"] = False
    if pdir:
        uc["project_fallback"] = True
        uc["linked_paths"] = list(u.get("linked_paths_abs") or u.get("linked_paths") or [])
        works = []
        for w in (u.get("works") or []):
            wc = dict(w)
            wc["linked_paths"] = list(w.get("linked_paths_abs") or w.get("linked_paths") or [])
            works.append(wc)
        uc["works"] = _sorted_works(works)
    return uc


def _find_universe(data, uid):
    for u in data["universes"]:
        if u.get("id") == uid:
            return u
    return None


def _sorted_works(works):
    return sorted(works or [], key=lambda w: (int(w.get("order") or 0), ROLE_ORDER.get(w.get("role"), 99), (w.get("title") or "").lower()))


def _can_access(u, owner="", is_admin=True):
    if is_admin:
        return True
    return (u.get("owner") or "") == (owner or "")


def _require_universe(data, uid, owner="", is_admin=True):
    u = _find_universe(data, uid)
    if not u:
        raise ValueError("Universo não encontrado.")
    if not _can_access(u, owner, is_admin):
        raise PermissionError("Sem permissão para acessar este universo.")
    return u


def list_universes(owner="", is_admin=True):
    with _lock:
        data = _load()
        out = []
        for u in data["universes"]:
            if not _can_access(u, owner, is_admin):
                continue
            out.append(_enrich(u))
        return out


def create_universe(name, description="", owner="", as_folder=True):
    """Cria um universo. Por padrão ele já nasce como pasta de projeto
    (<data>/projetos/<nome>/ + project.json); ``as_folder=False`` cria só
    a entrada no lore_universes.json (formato antigo — usado pela
    importação, que já tem a própria pasta de destino). Se a pasta não
    puder ser criada, o universo nasce só no JSON, sem erro.
    """
    name = (name or "").strip()
    if not name:
        raise ValueError("Informe o nome do universo.")
    with _lock:
        data = _load()
        u = {
            "id": uuid.uuid4().hex[:10],
            "name": name,
            "description": (description or "").strip(),
            "owner": owner or "",
            "linked_paths": [],
            "works": [],
            "events": [],
            "created_at": time.time(),
        }
        data["universes"].append(u)
        _save(data)
        if as_folder:
            try:
                pdir = store.project_dir_for(name, u["id"])
                os.makedirs(pdir, exist_ok=True)
                u["project_dir"] = pdir
                u["migrated"] = True
                store.write_project(pdir, u)
                _save(data)
            except Exception:
                u.pop("project_dir", None)
                u.pop("migrated", None)
        return u


def delete_universe(uid, owner="", is_admin=True, mode="keep", confirm_paths=None):
    """Exclui um universo. NUNCA apaga arquivos sem pergunta explícita.

    - ``mode="keep"`` (padrão, comportamento antigo): apaga só a entrada
      no lore_universes.json e o project.json — os arquivos ficam órfãos
      no disco (ex.: continuam na galeria de imagens). Nenhum arquivo é
      apagado.
    - ``mode="delete"``: apaga a pasta do projeto inteira (só se ela
      estiver dentro de <data>/projetos/) MAIS os arquivos externos
      listados em ``confirm_paths`` — e só eles. Um caminho confirmado que
      não estava no plano de exclusão (plan_delete_universe) é recusado e
      NADA é apagado. Arquivo externo fora da lista nunca é apagado.
    """
    mode = (mode or "keep").strip().lower()
    if mode not in ("keep", "delete"):
        raise ValueError("Modo de exclusão inválido (use 'keep' ou 'delete').")
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        view = _enrich(u)
        files = _plan_files(view)
        pdir = (u.get("project_dir") or "").strip()
        deleted, kept, folder_removed = [], [], False
        if mode == "delete":
            confirmed = set()
            for raw in (confirm_paths or []):
                confirmed.add(os.path.abspath(os.path.expanduser(str(raw))))
            listed = {f["path"] for f in files if not f.get("missing")}
            unknown = sorted(confirmed - listed)
            if unknown:
                raise ValueError(
                    "Caminho não listado no plano de exclusão: "
                    f"{unknown[0]} — nada foi apagado.")
            for ap in sorted(confirmed):
                if pdir and _inside(pdir, ap):
                    continue  # some junto com a pasta do projeto
                try:
                    if os.path.isfile(ap):
                        os.remove(ap)
                        deleted.append(ap)
                except OSError:
                    kept.append({"path": ap, "reason": "não foi possível apagar"})
            if pdir and os.path.isdir(pdir):
                root = os.path.abspath(store.projects_root())
                if _inside(root, pdir):
                    shutil.rmtree(pdir, ignore_errors=True)
                    folder_removed = not os.path.exists(pdir)
        else:
            # Manter: só tira os dados de conexão (project.json + entrada).
            if pdir:
                try:
                    os.remove(store.project_json_path(pdir))
                except OSError:
                    pass
        data["universes"] = [x for x in data["universes"] if x.get("id") != uid]
        _save(data)
        return {
            "universe_id": uid, "mode": mode,
            "deleted_files": deleted, "kept_files": kept,
            "project_folder_removed": folder_removed,
        }


def _plan_files(view):
    """Arquivos do universo para o plano de exclusão (sem escrever nada).

    Pasta do projeto inteira (marcada inside_project) + arquivos/pastas
    vinculados (externos, inside_project=False). No máximo 500 entradas.
    Cada uma: path, location (pasta onde está), size, scope, inside_project.
    """
    entries = {}

    def _add(path, scope, inside):
        if not path:
            return
        ap = os.path.abspath(path)
        if ap in entries or len(entries) >= 500:
            return
        try:
            size = os.path.getsize(ap) if os.path.isfile(ap) else 0
        except OSError:
            size = 0
        entries[ap] = {
            "path": ap, "location": os.path.dirname(ap), "size": size,
            "scope": scope, "inside_project": bool(inside),
            "missing": not os.path.exists(ap),
        }

    pdir = (view.get("project_dir") or "").strip()
    if pdir and os.path.isdir(pdir):
        for root, dirs, files in os.walk(pdir, followlinks=False):
            dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
            for fn in sorted(files):
                if len(entries) >= 500:
                    break
                _add(os.path.join(root, fn), "pasta do projeto", True)
    scopes = [("universo", view.get("linked_paths") or [])]
    for w in _sorted_works(view.get("works")):
        scopes.append((w.get("title") or "obra", w.get("linked_paths") or []))
    for scope, paths in scopes:
        for base in (paths or []):
            if os.path.isfile(base):
                _add(base, scope, bool(pdir and _inside(pdir, base)))
            elif os.path.isdir(base):
                for root, dirs, files in os.walk(base, followlinks=False):
                    dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
                    for fn in sorted(files):
                        if len(entries) >= 500:
                            break
                        _add(os.path.join(root, fn), scope, False)
            else:
                _add(base, scope, False)
    return sorted(entries.values(), key=lambda e: (not e["inside_project"], e["path"]))


def plan_delete_universe(uid, owner="", is_admin=True):
    """Plano de exclusão: o que seria apagado, sem apagar nada.

    A tela mostra esta lista (arquivo + localidade + 'abrir local') e o
    usuário escolhe Manter (só desvincula) ou Deletar (pasta do projeto +
    externos confirmados). Devolve também as contagens dentro/fora.
    """
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        view = _enrich(u)
        files = _plan_files(view)
    return {
        "universe_id": uid, "universe_name": view.get("name") or "",
        "migrated": bool(view.get("migrated")),
        "project_dir": view.get("project_dir") or "",
        "files": files, "total_files": len(files),
        "inside_project": sum(1 for f in files if f["inside_project"]),
        "external": sum(1 for f in files if not f["inside_project"]),
    }


def open_file_location(uid, path, owner="", is_admin=True):
    """Abre a pasta onde um arquivo do projeto está (Explorador/Finder).

    Só aceita caminhos que pertencem ao universo (plano de exclusão ou a
    própria pasta do projeto). Não executa o arquivo, só mostra onde está.
    """
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        view = _enrich(u)
    ap = os.path.abspath(os.path.expanduser(str(path or "")))
    allowed = {f["path"] for f in _plan_files(view)}
    pdir = (view.get("project_dir") or "").strip()
    if ap not in allowed and (not pdir or ap != os.path.abspath(pdir)):
        raise ValueError("Esse caminho não pertence a este projeto.")
    try:
        if os.name == "nt":
            subprocess.run(["explorer", "/select,", ap], timeout=10)
        elif sys.platform == "darwin":
            subprocess.run(["open", "-R", ap], timeout=10)
        else:
            subprocess.run(["xdg-open", os.path.dirname(ap)], timeout=10)
    except Exception as e:
        raise ValueError(f"Não foi possível abrir o local do arquivo: {e}")
    return {"opened": ap}


def upsert_work(uid, title, role="principal", order=1, summary="", work_id=None, owner="", is_admin=True):
    title = (title or "").strip()
    if not title:
        raise ValueError("Informe o título da obra/história.")
    if role not in ROLE_ORDER:
        role = "acessoria"
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        works = u.setdefault("works", [])
        if work_id:
            for w in works:
                if w.get("id") == work_id:
                    w.update({"title": title, "role": role, "order": int(order or 0), "summary": (summary or "").strip()})
                    _save(data)
                    return w
        w = {
            "id": uuid.uuid4().hex[:10],
            "title": title,
            "role": role,
            "order": int(order or len(works) + 1),
            "summary": (summary or "").strip(),
            "linked_paths": [],
        }
        works.append(w)
        _save(data)
        return w


def delete_work(uid, work_id, owner="", is_admin=True):
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        u["works"] = [w for w in u.get("works", []) if w.get("id") != work_id]
        _save(data)


def link_path(uid, path, work_id=None, owner="", is_admin=True):
    """Vincula uma pasta ou arquivo existente no disco SEM copiar os dados."""
    raw = (path or "").strip().strip('"').strip("'")
    if not raw:
        raise ValueError("Informe o caminho da pasta ou arquivo.")
    norm = os.path.abspath(os.path.expanduser(raw))
    if not os.path.exists(norm):
        raise ValueError(f"Caminho não encontrado no disco: {norm}")
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        target = u
        if work_id:
            target = next((w for w in u.get("works", []) if w.get("id") == work_id), None)
            if not target:
                raise ValueError("Obra não encontrada.")
        paths = target.setdefault("linked_paths", [])
        if norm not in paths:
            paths.append(norm)
            _save(data)
        return paths


def unlink_path(uid, path, work_id=None, owner="", is_admin=True):
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        target = u
        if work_id:
            target = next((w for w in u.get("works", []) if w.get("id") == work_id), None) or u
        target["linked_paths"] = [p for p in target.get("linked_paths", []) if p != path]
        _save(data)
        return target["linked_paths"]


def add_event(uid, title, work_id="", tags=None, notes="", linked_works=None, owner="", is_admin=True):
    title = (title or "").strip()
    if not title:
        raise ValueError("Informe o título do acontecimento ou regra.")
    tag_list = [t.strip() for t in (tags if isinstance(tags, list) else str(tags or "").split(",")) if t.strip()]
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        ev = {
            "id": uuid.uuid4().hex[:10],
            "title": title,
            "work_id": work_id or "",
            "tags": tag_list,
            "notes": (notes or "").strip(),
            "linked_works": list(linked_works or []),
            "created_at": time.time(),
        }
        u.setdefault("events", []).append(ev)
        _save(data)
        return ev


def delete_event(uid, event_id, owner="", is_admin=True):
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        u["events"] = [e for e in u.get("events", []) if e.get("id") != event_id]
        _save(data)


def migrate_universe(uid, owner="", is_admin=True):
    """Migração EXPLÍCITA para pasta de projeto (opt-in, preguiçosa).

    Copia os arquivos/pastas vinculados para dentro de
    <data>/projetos/<nome>/arquivos/... e escreve o project.json com
    caminhos relativos. O ORIGINAL NUNCA é apagado nem movido. Antes de
    qualquer mudança, faz backup do lore_universes.json
    (lore_universes.json.bak.<timestamp>). Se o universo já estiver
    migrado, devolve {"already": True} sem tocar em nada.
    """
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        pdir = (u.get("project_dir") or "").strip()
        # "Já migrado" = pasta + project.json válido E nenhum vínculo
        # externo sobrando para copiar. Um universo que nasceu pasta mas
        # depois vinculou uma pasta externa ainda precisa migrar esses
        # arquivos — a pasta existir não basta.
        all_paths = list(u.get("linked_paths") or [])
        for w in (u.get("works") or []):
            all_paths.extend(w.get("linked_paths") or [])
        external = [p for p in all_paths if not (pdir and _inside(pdir, p))]
        if pdir and store.read_project(pdir) is not None and not external:
            return {"already": True, "universe_id": uid, "project_dir": pdir,
                    "copied": [], "missing": [], "skipped": [], "backup": None}
        backup = store.backup_json_store()
        pdir = pdir or store.project_dir_for(u.get("name"), uid)
        os.makedirs(pdir, exist_ok=True)
        scopes = [(u.get("name") or "universo", list(u.get("linked_paths") or []))]
        for w in _sorted_works(u.get("works")):
            scopes.append((w.get("title") or "obra", list(w.get("linked_paths") or [])))
        # DEDUPLICAÇÃO: a mesma pasta vinculada no universo E na obra é
        # copiada UMA vez só, para a pasta do primeiro escopo — sem isso a
        # migração criava o arquivo gêmeo em arquivos/<escopo-1>/ e
        # arquivos/<escopo-2>/, e os dois escopos passavam a apontar para
        # cópias diferentes do mesmo arquivo.
        def _canon_base(p):
            try:
                return os.path.normcase(os.path.realpath(p))
            except OSError:
                return os.path.normcase(os.path.abspath(os.path.expanduser(str(p))))
        base_owner = {}
        dedup_scopes = []
        for scope_name, paths in scopes:
            kept = []
            for base in paths:
                c = _canon_base(base)
                if c in base_owner:
                    continue
                base_owner[c] = scope_name
                kept.append(base)
            if kept:
                dedup_scopes.append((scope_name, kept))
        orig_u_paths = list(u.get("linked_paths") or [])
        orig_w_paths = {w.get("id"): list(w.get("linked_paths") or []) for w in (u.get("works") or [])}
        copied, missing, skipped = store.copy_into_project(pdir, dedup_scopes)

        def _new_paths(paths, scope):
            scope_dir = os.path.join(pdir, store.FILES_DIRNAME, store._slug(scope or "universo"))
            out = []
            for base in (paths or []):
                # A cópia de uma pasta duplicada mora no escopo que a
                # copiou primeiro: os dois escopos apontam para a mesma cópia.
                owner_scope = base_owner.get(_canon_base(base), scope)
                owner_dir = os.path.join(pdir, store.FILES_DIRNAME, store._slug(owner_scope or "universo"))
                if os.path.isfile(base):
                    cand = os.path.join(owner_dir, os.path.basename(base))
                elif os.path.isdir(base):
                    leaf = os.path.basename(os.path.normpath(base)) or store._slug(scope or "pasta")
                    cand = os.path.join(owner_dir, leaf)
                else:
                    cand = None
                out.append(cand if cand and os.path.exists(cand) else base)
            return out

        u["linked_paths_abs"] = orig_u_paths
        u["linked_paths"] = _new_paths(orig_u_paths, u.get("name"))
        for w in (u.get("works") or []):
            w["linked_paths_abs"] = orig_w_paths.get(w.get("id"), [])
            w["linked_paths"] = _new_paths(w.get("linked_paths") or [], w.get("title"))
        u["project_dir"] = pdir
        u["migrated"] = True
        u["migrated_at"] = time.time()
        if backup:
            u["migration_backup"] = backup
        store.write_project(pdir, u, migrated_at=u["migrated_at"], migrated_from=backup)
        _save(data)
        return {"universe_id": uid, "project_dir": pdir, "copied": copied,
                "missing": missing, "skipped": skipped, "backup": backup}


def undo_migration(uid, owner="", is_admin=True):
    """Desfaz a migração: volta a apontar para os arquivos originais.

    Restaura os linked_paths absolutos legados e tira o project_dir da
    entrada no JSON. A pasta do projeto é MANTIDA no disco (órfã, com a
    cópia) — apague-a à mão se não quiser mais ela. O backup
    lore_universes.json.bak.<timestamp> feito na migração continua no
    disco para recuperação manual. Nunca apaga arquivos.
    """
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        if not (u.get("project_dir") or "").strip():
            raise ValueError("Este universo não foi migrado para pasta de projeto.")
        restored = list(u.get("linked_paths_abs") or u.get("linked_paths") or [])
        u["linked_paths"] = restored
        for w in (u.get("works") or []):
            w["linked_paths"] = list(w.get("linked_paths_abs") or w.get("linked_paths") or [])
        pdir = u.pop("project_dir")
        u.pop("migrated", None)
        u.pop("migrated_at", None)
        _save(data)
        return {"universe_id": uid, "restored_paths": restored,
                "project_dir_kept": pdir,
                "message": ("Migração desfeita: o universo voltou a apontar para os "
                            "arquivos originais. A pasta do projeto foi mantida no "
                            "disco (órfã) — apague-a à mão se não quiser mais ela.")}


# ---------------------------------------------------------------- leitura & busca de coerência (sem copiar)

def _iter_linked_text_files(paths, limit_files=200):
    seen = set()
    for base in paths or []:
        if len(seen) >= limit_files:
            break
        if os.path.isfile(base):
            ext = os.path.splitext(base)[1].lower()
            if ext in TEXT_EXTS and base not in seen:
                seen.add(base)
                yield base
        elif os.path.isdir(base):
            for root, dirs, files in os.walk(base):
                dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
                for fn in files:
                    if len(seen) >= limit_files:
                        return
                    ext = os.path.splitext(fn)[1].lower()
                    if ext not in TEXT_EXTS:
                        continue
                    fp = os.path.join(root, fn)
                    if fp not in seen:
                        seen.add(fp)
                        yield fp


def _read_snippet(path, terms):
    try:
        if os.path.getsize(path) > MAX_FILE_BYTES:
            return None
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
    except Exception:
        return None
    low = text.lower()
    if not terms:
        return text[:300].strip()
    best_pos = -1
    score = 0
    for t in terms:
        cnt = low.count(t)
        if cnt:
            score += cnt
            if best_pos < 0:
                best_pos = low.find(t)
    if score == 0:
        return None
    start = max(0, best_pos - 120)
    end = min(len(text), best_pos + 240)
    snip = text[start:end].replace("\r", "").strip()
    if start > 0:
        snip = "…" + snip
    if end < len(text):
        snip += "…"
    return score, snip


def search_universe(uid, query, limit=12, owner="", is_admin=True):
    """Busca referências em todo o guarda-chuva (acontecimentos + pastas/arquivos vinculados)."""
    with _lock:
        data = _load()
        u = _enrich(_require_universe(data, uid, owner, is_admin))

    terms = [t.lower() for t in re.findall(r"[a-zA-ZÀ-ÿ0-9_-]{2,}", query or "")]
    works_by_id = {w["id"]: w for w in u.get("works", [])}
    results = []

    # 1. Eventos/fatos cadastrados
    for ev in u.get("events", []):
        hay = " ".join([ev.get("title", ""), ev.get("notes", ""), " ".join(ev.get("tags") or [])]).lower()
        score = sum(hay.count(t) for t in terms) if terms else 1
        if score > 0:
            w = works_by_id.get(ev.get("work_id")) or {}
            results.append({
                "kind": "event",
                "score": score + 2,
                "work_title": w.get("title") or u["name"],
                "work_role": w.get("role") or "universo",
                "work_order": int(w.get("order") or 0),
                "title": ev.get("title"),
                "snippet": ev.get("notes") or ", ".join(ev.get("tags") or []),
                "tags": ev.get("tags") or [],
            })

    # 2. Arquivos vinculados no Universo (raiz) e em cada Obra em ordem cronológica
    scopes = [(u["name"], "universo", 0, u.get("linked_paths") or [])]
    for w in _sorted_works(u.get("works")):
        scopes.append((w["title"], w.get("role") or "acessoria", int(w.get("order") or 0), w.get("linked_paths") or []))

    for w_title, w_role, w_order, paths in scopes:
        for fp in _iter_linked_text_files(paths):
            if fp.lower().endswith(".studio.json"):
                try:
                    with open(fp, "r", encoding="utf-8") as sf:
                        sd = json.load(sf)
                    for pr in (sd.get("priority_refs") or []):
                        txt = " ".join([pr.get("tag", ""), pr.get("quote", ""), pr.get("note", "")]).strip()
                        if not txt:
                            continue
                        sc = sum(txt.lower().count(t) for t in terms) if terms else 1
                        if sc > 0 or not terms:
                            results.append({
                                "kind": "priority_ref",
                                "score": 1000 + sc,
                                "work_title": w_title,
                                "work_role": w_role,
                                "work_order": w_order,
                                "title": f"⭐ {pr.get('tag') or 'Referência'} ({os.path.basename(fp)})",
                                "path": fp,
                                "snippet": f"{pr.get('quote', '')} — {pr.get('note', '')}".strip(" —"),
                            })
                except Exception:
                    pass
                continue
            found = _read_snippet(fp, terms)
            if not found:
                continue
            if isinstance(found, tuple):
                score, snip = found
            else:
                score, snip = 1, found
            results.append({
                "kind": "file",
                "score": score,
                "work_title": w_title,
                "work_role": w_role,
                "work_order": w_order,
                "title": os.path.basename(fp),
                "path": fp,
                "snippet": snip,
            })

    results.sort(key=lambda r: (-r["score"], r["work_order"]))
    return results[:limit]


def build_lore_context(uid, work_id="", query="", owner="", is_admin=True):
    """Monta bloco de contexto com a estrutura do universo e referências relevantes para a IA."""
    with _lock:
        data = _load()
        u = _find_universe(data, uid)
    if not u or not _can_access(u, owner, is_admin):
        return ""
    u = _enrich(u)
    works = _sorted_works(u.get("works"))
    lines = [f"[UNIVERSO GUARDA-CHUVA: {u['name']}]"]
    if u.get("description"):
        lines.append(f"Descrição: {u['description']}")
    if works:
        lines.append("Obras em ordem cronológica:")
        for w in works:
            mark = " (OBRA ATUAL)" if w["id"] == work_id else ""
            lines.append(f"- [{w.get('order', 0)}] {w['title']} ({w.get('role')}){mark}: {w.get('summary') or ''}")

    hits = search_universe(uid, query, limit=8)
    if hits:
        lines.append("\nReferências encontradas em todo o universo (verifique coerência cronológica e regras):")
        for h in hits:
            lines.append(f"- [{h['work_title']} · {h['work_role']}] {h['title']}: {h['snippet']}")
    return "\n".join(lines)


PROJECT_FILE_EXTS = {
    ".docx", ".pdf", ".md", ".txt", ".json",
    ".png", ".jpg", ".jpeg", ".webp",
    ".sff", ".zip",
}


def _iter_project_files(paths, limit_files=400):
    seen = set()
    for base in paths or []:
        if len(seen) >= limit_files:
            break
        if os.path.isfile(base):
            ext = os.path.splitext(base)[1].lower()
            if ext in PROJECT_FILE_EXTS and base not in seen:
                seen.add(base)
                yield base, os.path.basename(base), ext
        elif os.path.isdir(base):
            for root, dirs, files in os.walk(base):
                dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
                for fn in sorted(files):
                    if len(seen) >= limit_files:
                        return
                    if fn.startswith("~$"):
                        continue
                    ext = os.path.splitext(fn)[1].lower()
                    if ext not in PROJECT_FILE_EXTS:
                        continue
                    fp = os.path.join(root, fn)
                    if fp not in seen:
                        seen.add(fp)
                        try:
                            rel = os.path.relpath(fp, base)
                        except ValueError:
                            rel = fn
                        yield fp, rel, ext


def list_project_tree(uid, owner="", is_admin=True, limit_files=400):
    """Lista arquivos reais das pastas vinculadas ao universo e suas obras, sem copiar nada."""
    with _lock:
        data = _load()
        u = _enrich(_require_universe(data, uid, owner, is_admin))

    scopes_def = [("", u["name"], "universo", 0, u.get("linked_paths") or [])]
    for w in _sorted_works(u.get("works")):
        scopes_def.append((
            w["id"],
            w["title"],
            w.get("role") or "acessoria",
            int(w.get("order") or 0),
            w.get("linked_paths") or [],
        ))

    scopes = []
    remaining = limit_files
    total_files = 0
    # DEDUPLICAÇÃO entre escopos: o mesmo arquivo vinculado no universo E
    # na obra aparece UMA vez só, no primeiro escopo — sem isso a árvore
    # mostrava o arquivo gêmeo nas duas seções e clicar num selecionava o
    # outro. Arquivos de controle (project.json, project_import.json) não
    # são arquivos do projeto e não entram na lista.
    seen_global = set()

    def _canon(path):
        try:
            return os.path.normcase(os.path.realpath(path))
        except OSError:
            return os.path.normcase(os.path.abspath(path))

    for wid, title, role, order, paths in scopes_def:
        items = []
        if remaining > 0 and paths:
            for fp, rel, ext in _iter_project_files(paths, limit_files=remaining):
                if os.path.basename(fp).lower() in ("project.json", "project_import.json"):
                    continue
                canon = _canon(fp)
                if canon in seen_global:
                    continue
                seen_global.add(canon)
                try:
                    size = os.path.getsize(fp)
                except OSError:
                    size = 0
                items.append({
                    "name": os.path.basename(fp),
                    "rel": rel.replace("\\", "/"),
                    "path": fp,
                    "ext": ext,
                    "size": size,
                })
                total_files += 1
                remaining -= 1
                if remaining <= 0:
                    break
        scopes.append({
            "work_id": wid,
            "title": title,
            "role": role,
            "order": order,
            "linked_paths": list(paths),
            "files": items,
        })

    return {
        "universe": {
            "id": u["id"],
            "name": u["name"],
            "description": u.get("description") or "",
            "linked_paths": list(u.get("linked_paths") or []),
        },
        "scopes": scopes,
        "total_files": total_files,
        "truncated": remaining <= 0,
    }


def create_sample_project(owner=""):
    """Cria um projeto de exemplo pronto para testar texto (.docx), referencias (.studio.json) e lore.

    NOVO FORMATO (opção 3): o exemplo já nasce como pasta de projeto
    (<data>/projetos/<nome>/ + project.json), com o .docx e as notas de
    lore escritos DIRETO dentro da pasta — nada de pasta solta
    <data>/exemplo_solaris como antes. O conteúdo do exemplo é o mesmo.
    """
    import doc_editor

    sample_name = "Exemplo: Crônicas de Solaris"
    for existing in list_universes(owner=owner, is_admin=False):
        if existing.get("name") == sample_name:
            return existing

    u = create_universe(
        sample_name,
        "Projeto de demonstração com capítulo .docx, tabela, sumário e notas de lore.",
        owner=owner,
    )
    # A pasta do projeto já existe (create_universe); os arquivos de
    # exemplo nascem dentro dela, não numa pasta solta.
    sample_dir = u.get("project_dir") or os.path.join(router.data_dir(), "exemplo_solaris")
    os.makedirs(sample_dir, exist_ok=True)
    docx_path = os.path.join(sample_dir, "Capitulo_01_A_Torre.docx")
    lore_path = os.path.join(sample_dir, "Notas_de_Lore.md")

    sample_doc = {
        "page_size": "A4",
        "page_orientation": "portrait",
        "font_family": "Georgia",
        "font_size": 12,
        "header": {"text": "Crônicas de Solaris — Exemplo", "align": "center"},
        "footer": {"text": "BiazziTech Studio", "align": "center", "show_page_num": True},
        "blocks": [
            {"type": "toc"},
            {"type": "heading", "level": 1, "align": "center", "text": "Capítulo 1 — A Torre de Solaris"},
            {"type": "paragraph", "align": "justify", "runs": [
                {"text": "Kael observou a antiga torre de cristal sob a chuva fina. Pela lei do Conselho, nenhum guardião podia atravessar o portal depois do crepúsculo."}
            ]},
            {"type": "heading", "level": 2, "align": "left", "text": "Cena 2 — O Pacto"},
            {"type": "paragraph", "align": "justify", "runs": [
                {"text": "Lyra abriu o mapa sobre a mesa da taverna e apontou para as ruínas ao norte."}
            ]},
            {"type": "table", "header_row": True, "rows": [
                ["Personagem", "Função", "Regra de Lore"],
                ["Kael", "Guardião", "Não usa magia arcana"],
                ["Lyra", "Cartógrafa", "Carrega a bússola de Solaris"],
            ]},
        ],
        "footnotes": [{"id": "1", "text": "Projeto de exemplo criado pelo Guia Rápido."}],
    }
    if not os.path.isfile(docx_path):
        with open(docx_path, "wb") as f:
            f.write(doc_editor.write_docx(sample_doc))

    w = upsert_work(u["id"], "Livro 1 — O Despertar", "principal", 1, "Início da jornada em Solaris.", owner=owner, is_admin=False)
    doc_editor.save_sidecar_notes(docx_path, {
        "universe_id": u["id"],
        "work_id": w["id"],
        "priority_refs": [
            {"tag": "Kael", "quote": "Não usa magia arcana", "note": "Regra absoluta do personagem Kael."},
        ],
        "refs": [
            {"tag": "Solaris", "quote": "Torre de cristal ao norte", "note": "Cenário do Capítulo 1."},
        ],
    })
    if not os.path.isfile(lore_path):
        with open(lore_path, "w", encoding="utf-8") as f:
            f.write("# Notas de Lore — Solaris\n\n- **Kael**: Guardião da fronteira norte.\n- **Lyra**: Cartógrafa que possui o mapa original.\n")

    link_path(u["id"], sample_dir, work_id=w["id"], owner=owner, is_admin=False)
    add_event(u["id"], "A Queda da Torre", work_id=w["id"], tags=["solaris", "torre"], notes="Evento de abertura.", owner=owner, is_admin=False)
    return {"universe": u, "sample_docx": docx_path, "project_dir": sample_dir}

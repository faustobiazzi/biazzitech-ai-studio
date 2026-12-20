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

TEXT_EXTS = {".md", ".txt", ".json", ".rst", ".csv", ".yaml", ".yml", ".docx", ".pdf"}
SKIP_DIRS = {".git", ".hg", ".svn", "__pycache__", "node_modules", ".venv", "venv", "output",
             "historico_conversas_antigravity"}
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
        # linked_paths relativos (formato project.json) resolvem contra a
        # pasta do projeto; sem isso a arvore procurava no cwd do servidor
        # e as obras apareciam com 0 arquivos.
        uc["linked_paths"] = store.resolve_linked_paths(
            pdir, u.get("linked_paths") or [], u.get("linked_paths_abs"))
        works = []
        for w in (u.get("works") or []):
            wc = dict(w)
            wc["linked_paths"] = store.resolve_linked_paths(
                pdir, w.get("linked_paths") or [], w.get("linked_paths_abs"))
            works.append(wc)
        uc["works"] = _sorted_works(works)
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


def _work_key(w):
    return (int(w.get("order") or 0), ROLE_ORDER.get(w.get("role"), 99), (w.get("title") or "").lower())

def _sorted_works(works):
    """Hierarquico: pai antes das filhas (DFS), compativel sem parent_id.
    Orfa/ciclo vira raiz; cada obra ganha depth calculado."""
    works=list(works or []); ids={w.get("id") for w in works}
    children={}
    for w in works:
        pid=w.get("parent_id") or ""
        if pid not in ids or pid==w.get("id"): pid=""
        children.setdefault(pid,[]).append(w)
    for v in children.values(): v.sort(key=_work_key)
    out=[]; seen=set()
    def walk(pid,depth):
        for w in children.get(pid,[]):
            if w.get("id") in seen: continue
            seen.add(w.get("id")); wc=dict(w); wc["parent_id"]=pid or None; wc["depth"]=depth; out.append(wc); walk(w.get("id"),depth+1)
    walk("",0)
    for w in sorted(works,key=_work_key):
        if w.get("id") not in seen:
            wc=dict(w); wc["parent_id"]=None; wc["depth"]=0; out.append(wc); seen.add(w.get("id"))
    return out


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


def _ensure_universe_orders(data):
    """Migração estável: universo antigo sem ``order`` (ou com colisão)
    ganha a ordem da lista atual, sem embaralhar nada. Devolve True se
    algo mudou (quem chamou persiste)."""
    universes = data.get("universes") or []
    orders = []
    for u in universes:
        try:
            orders.append(int(u.get("order")))
        except (TypeError, ValueError):
            orders.append(None)
    if all(o is not None and o > 0 for o in orders) and len(set(orders)) == len(orders):
        return False
    ranked = sorted(range(len(universes)),
                      key=lambda i: (orders[i] if orders[i] else 10 ** 9, i))
    changed = False
    for pos, i in enumerate(ranked, 1):
        if universes[i].get("order") != pos:
            universes[i]["order"] = pos
            changed = True
    return changed


def _visible_universes(data, owner="", is_admin=True):
    """Universos acessíveis na ordem persistida (desempate estável)."""
    _ensure_universe_orders(data)
    indexed = [(i, u) for i, u in enumerate(data.get("universes") or [])
               if _can_access(u, owner, is_admin)]
    indexed.sort(key=lambda t: (int(t[1].get("order") or 0), t[0]))
    return [u for _, u in indexed]


def _apply_universe_sequence(data, sequence):
    """Grava ``order`` 1..N na sequência visível, preservando os slots
    de ordem ocupados por universos de outros donos (não acessíveis)."""
    slots = sorted(int(u.get("order") or 0) for u in sequence)
    if len(set(slots)) != len(slots) or (slots and slots[0] <= 0):
        slots = list(range(1, len(sequence) + 1))
        # sem slots confiáveis: renumera todo mundo pela posição atual
        everyone = sorted(data.get("universes") or [],
                            key=lambda u: int(u.get("order") or 0))
        seq_ids = [u.get("id") for u in sequence]
        pos = {uid: i for i, uid in enumerate(seq_ids)}
        ordered = []
        it = iter(sequence)
        for u in everyone:
            ordered.append(next(it) if u.get("id") in pos else u)
        for i, u in enumerate(ordered, 1):
            u["order"] = i
        return
    for slot, u in zip(slots, sequence):
        u["order"] = slot


def _move_in_sequence(sequence, item, delta=None, to=None,
                      before_id=None, after_id=None):
    """Move ``item`` dentro de ``sequence`` (lista mutável de dicts com
    id). delta = ±1/±2; to = 'start'/'end'/índice 0-based; before/after
    = id do vizinho alvo. Devolve a nova sequência."""
    seq = [x for x in sequence if x.get("id") != item.get("id")]
    idx = next((i for i, x in enumerate(sequence)
                if x.get("id") == item.get("id")), len(seq))
    if before_id or after_id:
        target_id = before_id or after_id
        t = next((i for i, x in enumerate(seq) if x.get("id") == target_id), None)
        if t is None:
            raise ValueError("Item de referência não encontrado.")
        idx = t if before_id else t + 1
    elif to is not None:
        if to == "start":
            idx = 0
        elif to == "end":
            idx = len(seq)
        else:
            idx = int(to)
    elif delta is not None:
        idx = idx + int(delta)
    idx = max(0, min(idx, len(seq)))
    seq.insert(idx, item)
    return seq


def list_universes(owner="", is_admin=True):
    with _lock:
        data = _load()
        if _ensure_universe_orders(data):
            _save(data)  # migração de ordem, uma vez, atômica
        return [_enrich(u) for u in _visible_universes(data, owner, is_admin)]


def update_universe(uid, name=None, description=None, owner="", is_admin=True):
    """Edita nome/descrição sem tocar obras, fatos ou vínculos."""
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        if name is not None:
            name = (name or "").strip()
            if not name:
                raise ValueError("Informe o nome do universo.")
            u["name"] = name
        if description is not None:
            u["description"] = (description or "").strip()
        _save(data)
        return _enrich(u)


def move_universe(uid, delta=None, to=None, before_id=None, after_id=None,
                  owner="", is_admin=True):
    """Reordena o universo entre os acessíveis e persiste a ordem."""
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        seq = _visible_universes(data, owner, is_admin)
        seq = _move_in_sequence(seq, u, delta=delta, to=to,
                                before_id=before_id, after_id=after_id)
        _apply_universe_sequence(data, seq)
        _save(data)
        return [x.get("id") for x in seq]


def duplicate_universe(uid, owner="", is_admin=True):
    """Duplica a ESTRUTURA (obras/hierarquia/ordem), sem fatos e sem
    vínculos de arquivo — nada é copiado do disco."""
    with _lock:
        data = _load()
        src = _require_universe(data, uid, owner, is_admin)
        seq = _visible_universes(data, owner, is_admin)
        id_map = {}
        works = []
        for w in _sorted_works(src.get("works")):
            nid = uuid.uuid4().hex[:10]
            id_map[w.get("id")] = nid
            works.append({
                "id": nid, "title": w.get("title") or "Obra",
                "role": w.get("role") or "acessoria",
                "order": int(w.get("order") or 0),
                "summary": w.get("summary") or "",
                "parent_id": id_map.get(w.get("parent_id")),
                "linked_paths": [],
            })
        u = {
            "id": uuid.uuid4().hex[:10],
            "name": (src.get("name") or "Universo") + " (cópia)",
            "description": src.get("description") or "",
            "owner": src.get("owner") or "",
            "linked_paths": [], "works": works, "events": [],
            "created_at": time.time(), "order": 10 ** 9,
        }
        data["universes"].append(u)
        seq = _move_in_sequence(seq + [u], u, after_id=uid)
        _apply_universe_sequence(data, seq)
        _save(data)
        return _enrich(u)


def create_universe(name, description="", owner="", as_folder=True,
                    position=None, before_id=None, after_id=None):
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
        u["order"] = 10 ** 9
        data["universes"].append(u)
        if position is not None or before_id or after_id:
            seq = _visible_universes(data, owner, True)
            seq = _move_in_sequence(
                seq, u,
                to=(int(position) - 1) if position is not None else None,
                before_id=before_id, after_id=after_id)
            _apply_universe_sequence(data, seq)
        else:
            _ensure_universe_orders(data)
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
        _ensure_universe_orders(data)
        seq = sorted(data["universes"], key=lambda x: int(x.get("order") or 0))
        for i, x in enumerate(seq, 1):
            x["order"] = i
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


def _normalize_work_orders(u, sequence_ids=None):
    """Renumerar 1..N sem colisão seguindo a sequência DFS dada (ou a
    atual). A ordem exibida é a cronológica/hierárquica."""
    works = u.get("works") or []
    if sequence_ids is None:
        sequence_ids = [w.get("id") for w in _sorted_works(works)]
    by_id = {w.get("id"): w for w in works}
    seen = set()
    pos = 1
    for wid in sequence_ids:
        w = by_id.get(wid)
        if w is not None and wid not in seen:
            w["order"] = pos
            pos += 1
            seen.add(wid)
    for w in _sorted_works(works):
        if w.get("id") not in seen:
            by_id[w.get("id")]["order"] = pos
            pos += 1
            seen.add(w.get("id"))


def _work_subtree_ids(u, work_id):
    """Obra + descendentes, na ordem DFS atual."""
    out = []
    children = {}
    for w in u.get("works") or []:
        children.setdefault(w.get("parent_id") or "", []).append(w)
    def walk(wid):
        out.append(wid)
        for c in sorted(children.get(wid, []), key=_work_key):
            walk(c.get("id"))
    walk(work_id)
    return out


def _validate_parent(works, work_id, parent_id):
    if not parent_id:
        return None
    if parent_id == work_id or not any(w.get("id") == parent_id for w in works):
        raise ValueError("Obra pai inválida.")
    cur, seen = parent_id, set()
    while cur and cur not in seen:
        if cur == work_id:
            raise ValueError("Obra pai criaria ciclo.")
        seen.add(cur)
        cur = next((w.get("parent_id") for w in works if w.get("id") == cur), None)
    return parent_id


def _place_work_block(u, work_id, delta=None, to=None,
                      before_id=None, after_id=None):
    """Move o bloco (obra + filhas) entre as IRMÃS e renumera tudo.
    before/after podem apontar para qualquer obra: o bloco entra antes
    dela / depois da subárvore dela, virando irmã do alvo se preciso."""
    works = u.get("works") or []
    work = next((w for w in works if w.get("id") == work_id), None)
    if work is None:
        raise ValueError("Obra não encontrada.")
    block = _work_subtree_ids(u, work_id)
    block_set = set(block)
    seq = [w.get("id") for w in _sorted_works(works)
           if w.get("id") not in block_set]
    if before_id or after_id:
        target_id = before_id or after_id
        target = next((w for w in works if w.get("id") == target_id), None)
        if target is None or target_id in block_set:
            raise ValueError("Obra de referência inválida.")
        work["parent_id"] = target.get("parent_id") or None
        if before_id:
            idx = seq.index(target_id)
        else:
            tblock = [i for i in _work_subtree_ids(u, target_id)
                      if i in seq]
            idx = seq.index(tblock[-1]) + 1 if tblock else len(seq)
    else:
        siblings = [w for w in _sorted_works(works)
                    if (w.get("parent_id") or None) == (work.get("parent_id") or None)]
        sib_ids = [w.get("id") for w in siblings]
        cur = sib_ids.index(work_id)
        if to == "start":
            dest = 0
        elif to == "end":
            dest = len(sib_ids) - 1
        elif to is not None:
            dest = int(to)
        elif delta is not None:
            dest = cur + int(delta)
        else:
            dest = cur
        dest = max(0, min(dest, len(sib_ids) - 1))
        others = [i for i in sib_ids if i != work_id]
        if dest >= len(others):
            last = others[-1] if others else None
            if last is None:
                idx = len(seq)
            else:
                tblock = [i for i in _work_subtree_ids(u, last) if i in seq]
                idx = seq.index(tblock[-1]) + 1 if tblock else len(seq)
        else:
            idx = seq.index(others[dest])
    seq[idx:idx] = block
    _normalize_work_orders(u, seq)
    return work


def upsert_work(uid, title, role="principal", order=1, summary="", work_id=None,
                owner="", is_admin=True, parent_id=None,
                before_id=None, after_id=None):
    title = (title or "").strip()
    if not title:
        raise ValueError("Informe o título da obra/história.")
    if role not in ROLE_ORDER:
        role = "acessoria"
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        works = u.setdefault("works", [])
        target_ref = before_id or after_id
        if target_ref and parent_id is None:
            ref = next((w for w in works if w.get("id") == target_ref), None)
            if ref is None:
                raise ValueError("Obra de referência não encontrada.")
            parent_id = ref.get("parent_id") or None
        parent_id = _validate_parent(works, work_id, parent_id or None)
        existing = next((w for w in works if w.get("id") == work_id), None) \
            if work_id else None
        if existing is not None:
            old_parent = existing.get("parent_id") or None
            old_order = int(existing.get("order") or 0)
            existing.update({"title": title, "role": role,
                             "summary": (summary or "").strip(),
                             "parent_id": parent_id})
            if target_ref:
                _place_work_block(u, work_id, before_id=before_id,
                                  after_id=after_id)
            elif parent_id != old_parent:
                # mudou de pai: entra no fim das novas irmãs
                _place_work_block(u, work_id, to="end")
            elif order is not None and int(order or 0) != old_order:
                # ordem do formulário é a posição cronológica global:
                block = _work_subtree_ids(u, work_id)
                seq = [w.get("id") for w in _sorted_works(works)
                       if w.get("id") not in set(block)]
                idx = max(0, min(int(order or 1) - 1, len(seq)))
                if parent_id:
                    pblock = [i for i in _work_subtree_ids(u, parent_id)
                              if i in seq]
                    if pblock:
                        lo = seq.index(pblock[0]) + 1
                        hi = seq.index(pblock[-1]) + 1
                        idx = max(lo, min(idx, hi))
                seq[idx:idx] = block
                _normalize_work_orders(u, seq)
            else:
                _normalize_work_orders(u)
            _save(data)
            return existing
        w = {
            "id": uuid.uuid4().hex[:10],
            "title": title,
            "role": role,
            "order": 10 ** 9,
            "summary": (summary or "").strip(),
            "parent_id": parent_id,
            "linked_paths": [],
        }
        works.append(w)
        if target_ref:
            _place_work_block(u, w["id"], before_id=before_id,
                              after_id=after_id)
        elif order is not None:
            # posição cronológica pedida: insere empurrando as demais
            block = [w["id"]]
            seq = [x.get("id") for x in _sorted_works(
                [x for x in works if x.get("id") != w["id"]])]
            idx = max(0, min(int(order or 1) - 1, len(seq)))
            # com pai, a posição fica dentro da subárvore do pai
            if parent_id:
                pblock = [i for i in _work_subtree_ids(u, parent_id)
                          if i in seq]
                if pblock:
                    lo = seq.index(pblock[0]) + 1
                    hi = seq.index(pblock[-1]) + 1
                    idx = max(lo, min(idx, hi))
            seq[idx:idx] = block
            _normalize_work_orders(u, seq)
        else:
            _normalize_work_orders(u)
        _save(data)
        return w


def move_work(uid, work_id, delta=None, to=None, before_id=None,
              after_id=None, parent_id="__keep__", dest_universe_id=None,
              owner="", is_admin=True):
    """Reordena entre irmãs, muda de pai e/ou de universo, preservando
    filhas, vínculos e fatos ligados às obras movidas."""
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        work = next((w for w in u.get("works", [])
                     if w.get("id") == work_id), None)
        if work is None:
            raise ValueError("Obra não encontrada.")
        if dest_universe_id and dest_universe_id != uid:
            dest = _require_universe(data, dest_universe_id, owner, is_admin)
            block_ids = _work_subtree_ids(u, work_id)
            block_set = set(block_ids)
            moved = [w for w in u.get("works", [])
                     if w.get("id") in block_set]
            new_parent = None if parent_id == "__keep__" else (parent_id or None)
            _validate_parent(dest.get("works", []), work_id, new_parent)
            u["works"] = [w for w in u.get("works", [])
                          if w.get("id") not in block_set]
            for w in moved:
                if w.get("id") == work_id:
                    w["parent_id"] = new_parent
            dest.setdefault("works", []).extend(moved)
            # fatos das obras movidas acompanham; referências cruzadas
            # (linked_works) continuam válidas pelo id.
            staying, going = [], []
            for ev in u.get("events", []):
                (going if ev.get("work_id") in block_set else staying).append(ev)
            u["events"] = staying
            dest.setdefault("events", []).extend(going)
            _normalize_work_orders(u)
            if before_id or after_id or delta is not None or to is not None:
                _place_work_block(dest, work_id, delta=delta, to=to,
                                  before_id=before_id, after_id=after_id)
            else:
                _place_work_block(dest, work_id, to="end")
            _save(data)
            return {"universe_id": dest_universe_id, "work_id": work_id}
        if parent_id != "__keep__":
            new_parent = _validate_parent(u.get("works", []), work_id,
                                          parent_id or None)
            if new_parent != (work.get("parent_id") or None):
                work["parent_id"] = new_parent
                if not (before_id or after_id or delta is not None
                        or to is not None):
                    _place_work_block(u, work_id, to="end")
                    _save(data)
                    return {"universe_id": uid, "work_id": work_id}
        _place_work_block(u, work_id, delta=delta, to=to,
                          before_id=before_id, after_id=after_id)
        _save(data)
        return {"universe_id": uid, "work_id": work_id}


def duplicate_work(uid, work_id, owner="", is_admin=True):
    """Duplica a estrutura da obra (com filhas), sem fatos e sem
    vínculos de arquivo, logo depois da original."""
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        works = u.setdefault("works", [])
        src = next((w for w in works if w.get("id") == work_id), None)
        if src is None:
            raise ValueError("Obra não encontrada.")
        id_map = {}
        copies = []
        for wid in _work_subtree_ids(u, work_id):
            w = next(x for x in works if x.get("id") == wid)
            nid = uuid.uuid4().hex[:10]
            id_map[wid] = nid
            copies.append({
                "id": nid,
                "title": (w.get("title") or "Obra")
                         + (" (cópia)" if wid == work_id else ""),
                "role": w.get("role") or "acessoria", "order": 10 ** 9,
                "summary": w.get("summary") or "",
                "parent_id": id_map.get(w.get("parent_id"))
                             if wid != work_id else (w.get("parent_id") or None),
                "linked_paths": [],
            })
        works.extend(copies)
        _place_work_block(u, copies[0]["id"], after_id=work_id)
        _save(data)
        return copies[0]


def delete_work(uid, work_id, owner="", is_admin=True):
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        gone=next((w for w in u.get("works",[]) if w.get("id")==work_id),{})
        for w in u.get("works",[]):
            if w.get("parent_id")==work_id: w["parent_id"]=gone.get("parent_id")
        u["works"] = [w for w in u.get("works", []) if w.get("id") != work_id]
        _normalize_work_orders(u)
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


STOP=set("a o e de da do das dos em no na nos nas um uma uns umas que com por para se ao aos as os é ser foi como mais mas ou quando muito já eu você ele ela isso esse essa este esta meu minha seu sua sobre entre sem também só pelo pela pelos pelas the and for with that this from are was were has have not but you your can consegue ler dossie dossies doc docs arquivo arquivos".split())
def _terms(query):
    raw=[t.lower() for t in re.findall(r"[a-zA-ZÀ-ÿ0-9_-]{2,}",query or "")]
    out=[]
    for t in raw:
        if t not in STOP and t not in out: out.append(t)
    return out[:24]
def _read_text(path):
    if os.path.getsize(path)>8*1024*1024: return ""
    if path.lower().endswith((".docx",".pdf")):
        import doc_extract
        with open(path,"rb") as f: return doc_extract.extract(os.path.basename(path),f.read())[0]
    with open(path,encoding="utf-8",errors="ignore") as f: return f.read()
def _chunks(text,size=1400):
    paras=[x.strip() for x in re.split(r"\n\s*\n",text) if x.strip()]
    cur=""
    for para in paras:
        if len(cur)+len(para)+2>size and cur:
            yield cur; cur=para[:size]
        else: cur=(cur+"\n\n"+para).strip()
    if cur: yield cur
def _read_snippet(path,terms):
    try: text=_read_text(path)
    except Exception: return None
    if not text: return None
    name=os.path.basename(path).lower()
    boost=sum(8 for t in terms if t in name)
    scored=[]
    for i,ch in enumerate(_chunks(text)):
        low=ch.lower(); score=boost+sum(low.count(t)*3 for t in terms)+sum(5 for t in terms if t in low)
        if score>boost or not terms: scored.append((score,i,ch))
    if not scored: return None
    scored.sort(key=lambda x:-x[0])
    return scored[0][0], scored[0][2][:1400]

def search_universe(uid, query, limit=12, owner="", is_admin=True):
    """Busca referências em todo o guarda-chuva (acontecimentos + pastas/arquivos vinculados)."""
    with _lock:
        data = _load()
        u = _enrich(_require_universe(data, uid, owner, is_admin))

    terms = _terms(query)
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


def pick_universe(query,owner="",is_admin=True):
    """Sem universo selecionado: escolhe pelo nome/obra citado, ou o único existente."""
    us=list_universes(owner,is_admin); q=(query or "").lower()
    for u in us:
        names=[u.get("name","")]+[w.get("title","") for w in u.get("works") or []]
        if any(n and n.lower() in q for n in names): return u["id"]
    return us[0]["id"] if len(us)==1 else ""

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
            lines.append("  "*int(w.get('depth') or 0)+f"- [{w.get('order', 0)}] {w['title']} ({w.get('role')}){mark}: {w.get('summary') or ''}")

    hits = search_universe(uid, query, limit=14)
    lines.append("\n[INSTRUÇÕES DE USO DAS FONTES] Os trechos abaixo foram lidos AGORA dos arquivos locais do projeto pelo Studio e já estão nesta consulta: NUNCA peça ao usuário para colar/enviar trecho de arquivo que aparece aqui, nem diga que não consegue abrir Dropbox/arquivo local. Responda a partir destes trechos, citando a fonte no formato [fonte: arquivo]. Separe o que é fato das fontes do que é inferência/sugestão sua. Não confunda o autor/usuário com personagem salvo se a fonte disser isso explicitamente. Se os trechos não bastarem, diga exatamente o que faltou nos arquivos lidos — sem inventar cânone.")
    if hits:
        lines.append("\nTrechos lidos dos arquivos do projeto (pedaços selecionados pela pergunta):")
        budget=14000
        for h in hits:
            snip=(h.get("snippet") or "")[:1400]
            if budget<=0: break
            snip=snip[:budget]; budget-=len(snip)
            lines.append(f"\n[fonte: {h['title']} · obra {h['work_title']} ({h['work_role']})]\n{snip}")
    else:
        lines.append("\nNenhum trecho relevante foi encontrado nos arquivos vinculados para esta pergunta.")
    return "\n".join(lines)


PROJECT_FILE_EXTS = {
    ".docx", ".pdf", ".md", ".txt", ".json", ".srt",
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".psd", ".psb", ".tif", ".tiff", ".svg", ".avif", ".lip",
    ".ora", ".kra", ".xcf", ".tga", ".ico",
    ".sff", ".zip", ".btdoc", ".btpic", ".btvideo", ".bt3d",
    ".mp4", ".webm", ".mov", ".mp3", ".wav", ".ogg",
    ".glb", ".gltf", ".obj", ".stl", ".blend",
}


def _iter_project_files(paths, limit_files=None):
    # limit_files=None: enumera tudo (quem chama decide quantos coleta e
    # quantos so conta). Limite numerico mantido p/ compatibilidade.
    seen = set()
    for base in paths or []:
        if limit_files is not None and len(seen) >= limit_files:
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
                    if limit_files is not None and len(seen) >= limit_files:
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

    # Obras PRIMEIRO, universo por ultimo (catch-all): se o universo
    # vincula a pasta-mae (ex.: Dropbox/Universo Exemplo) e cada obra vincula a
    # subpasta, a deduplicacao global atribuia tudo ao universo e cada
    # obra aparecia com 0 arquivos.
    scopes_def = []
    pdir = (u.get("project_dir") or "").strip()
    for w in _sorted_works(u.get("works")):
        paths = list(w.get("linked_paths") or [])
        # Destino fallback de mover/copiar/vincular (_dest_dir): obra sem
        # pasta vinculada (ou só com arquivo vinculado, ex. Obra Filha com
        # o designdoc) recebe em <project_dir>/arquivos/<obra>. Sem
        # escanear essa pasta aqui, o arquivo movido sumia da arvore.
        if pdir:
            paths.append(os.path.join(os.path.abspath(pdir),
                                      store.FILES_DIRNAME,
                                      store._slug(w.get("title") or "obra")))
        scopes_def.append((
            w["id"],
            w["title"],
            w.get("role") or "acessoria",
            int(w.get("order") or 0),
            paths,
            w.get("parent_id"), int(w.get("depth") or 0),
        ))
    upaths = list(u.get("linked_paths") or [])
    if pdir:
        upaths.append(os.path.join(os.path.abspath(pdir),
                                   store.FILES_DIRNAME,
                                   store._slug(u.get("name") or "universo")))
    scopes_def.append(("", u["name"], "universo", 0, upaths, None, 0))

    scopes = []
    # Limite POR OBRA/ESCOPO (nao global): o teto global de 400 fazia as
    # primeiras obras na ordem de atribuicao consumirem tudo e as
    # seguintes (obra principal, Cronicas...) aparecerem zeradas. Cada escopo
    # coleta ate limit_files e CONTA o restante (contador real), sem
    # stat/payload dos excedentes. Teto de varredura por escopo protege
    # o Yoga de pasta vinculada gigante: alem dele o contador vira
    # "pelo menos N" (count_truncated).
    per_scope = max(1, int(limit_files or 400))
    scan_cap = max(per_scope, 20000)
    total_files = 0
    total_count = 0
    any_truncated = False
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

    # Atribuicao: filhas (mais profundas) antes do pai, senao pai com
    # pasta-mae engole arquivos das filhas na deduplicacao. O escopo do
    # UNIVERSO (work_id vazio) e SEMPRE o ultimo: ele vincula a pasta-mae
    # (ex. Dropbox/Universo Exemplo) e, pelo criterio de caminho mais longo, um
    # arquivo vinculado longo (dossie .md na raiz) fazia o universo ser
    # varrido antes das obras e roubar Obra Principal/Sequencia/Cronicas
    # na deduplicacao -- obras zeradas e pastas duplicadas na galeria.
    assign_order = sorted(range(len(scopes_def)), key=lambda i: (
        1 if not scopes_def[i][0] else 0,
        -scopes_def[i][6],
        -max((len(x) for x in scopes_def[i][4]), default=0)))
    scopes_by_idx = {}
    for idx in assign_order:
        wid, title, role, order, paths, parent_id, depth = scopes_def[idx]
        items = []
        scope_count = 0
        count_truncated = False
        if paths:
            for fp, rel, ext in _iter_project_files(paths):
                if os.path.basename(fp).lower() in ("project.json", "project_import.json"):
                    continue
                canon = _canon(fp)
                if canon in seen_global:
                    continue
                seen_global.add(canon)
                scope_count += 1
                if scope_count > scan_cap:
                    count_truncated = True
                    break
                if len(items) >= per_scope:
                    continue
                try:
                    _st = os.stat(fp)
                    size, mtime = _st.st_size, _st.st_mtime
                except OSError:
                    size, mtime = 0, 0
                items.append({
                    "name": os.path.basename(fp),
                    "rel": rel.replace("\\", "/"),
                    "path": fp,
                    "ext": ext,
                    "size": size,
                    "mtime": mtime,
                })
        total_files += len(items)
        total_count += scope_count
        scope_truncated = count_truncated or scope_count > len(items)
        any_truncated = any_truncated or scope_truncated
        scopes_by_idx[idx] = {
            "work_id": wid,
            "title": title,
            "role": role,
            "order": order,
            "linked_paths": list(paths),
            "parent_id": parent_id, "depth": depth,
            "files": items,
            "total_count": scope_count,
            "truncated": scope_truncated,
            "count_truncated": count_truncated,
        }
    scopes = [scopes_by_idx[i] for i in range(len(scopes_def))]

    return {
        "universe": {
            "id": u["id"],
            "name": u["name"],
            "description": u.get("description") or "",
            "linked_paths": list(u.get("linked_paths") or []),
        },
        "scopes": scopes,
        "total_files": total_files,
        "total_count": total_count,
        "truncated": any_truncated,
        "limit_per_scope": per_scope,
    }

GALLERY_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".psd", ".psb", ".tif", ".tiff", ".lip", ".btpic", ".svg", ".avif", ".ora", ".kra", ".xcf", ".tga", ".ico"}



def _gallery_image_metadata(path):
    """Prompt/modelo/settings de sidecar .json ou do .btpic, se existirem.

    Leitura limitada (256 KB): imagem de projeto sem metadados simplesmente
    nao ganha Reutilizar/Corrigir no menu; nada e inventado.
    """
    candidates = []
    stem, ext = os.path.splitext(path or "")
    if ext.lower() == ".btpic":
        candidates.append(path)
    candidates += [stem + ".json", (path or "") + ".json"]
    for cand in candidates:
        try:
            if not cand or not os.path.isfile(cand) or os.path.getsize(cand) > 256 * 1024:
                continue
            with open(cand, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        meta = data.get("generation") if isinstance(data.get("generation"), dict) else data
        out = {}
        for key in ("prompt", "negative", "provider", "model"):
            if isinstance(meta.get(key), str) and meta[key].strip():
                out[key] = meta[key]
        if isinstance(meta.get("settings"), dict):
            out["settings"] = meta["settings"]
        if out:
            return out
    return {}

def list_project_gallery_images(owner="", is_admin=True, universe_id="", work_id="", limit=5000):
    """Imagens dos projetos/obras p/ Galeria, com estrutura universo>obra>pastas."""
    images, universes = [], []
    for u in list_universes(owner=owner, is_admin=is_admin):
        if universe_id and u["id"] != universe_id:
            continue
        works = [{"id": w["id"], "title": w["title"], "parent_id": w.get("parent_id"),
                  "depth": int(w.get("depth") or 0)} for w in _sorted_works(u.get("works"))]
        universes.append({"id": u["id"], "name": u["name"], "works": works})
        try:
            tree = list_project_tree(u["id"], owner=owner, is_admin=is_admin, limit_files=5000)
        except Exception:
            continue
        for sc in tree.get("scopes") or []:
            if work_id and sc.get("work_id") != work_id:
                continue
            for f in sc.get("files") or []:
                if (f.get("ext") or "").lower() not in GALLERY_IMAGE_EXTS:
                    continue
                rel = (f.get("rel") or f.get("name") or "").replace("\\", "/")
                folder = rel.rsplit("/", 1)[0] if "/" in rel else ""
                images.append({**f, **_gallery_image_metadata(f.get("path") or ""),
                               "rel": rel, "folder": folder,
                               "universe_id": u["id"], "universe_name": u["name"],
                               "work_id": sc.get("work_id") or "",
                               "work_title": sc.get("title") or u["name"],
                               "parent_id": sc.get("parent_id"),
                               "depth": int(sc.get("depth") or 0)})
                if len(images) >= max(1, int(limit or 5000)):
                    return {"images": images, "universes": universes, "truncated": True}
    return {"images": images, "universes": universes, "truncated": False}


# ---------------------------------------------------------------- acoes de arquivo da arvore
def _allowed_roots(view):
    roots = []
    pdir = (view.get("project_dir") or "").strip()
    if pdir:
        roots.append(os.path.abspath(pdir))
    for base in (view.get("linked_paths") or []):
        roots.append(os.path.abspath(os.path.expanduser(str(base))))
    for w in (view.get("works") or []):
        for base in (w.get("linked_paths") or []):
            roots.append(os.path.abspath(os.path.expanduser(str(base))))
    return roots


def _require_inside(view, path):
    """Caminho absoluto confinado as raizes vinculadas/projeto (anti traversal)."""
    ap = os.path.abspath(os.path.expanduser(str(path or "")))
    for root in _allowed_roots(view):
        if ap == root or _inside(root, ap):
            return ap
    raise PermissionError("Esse caminho nao pertence a este projeto.")


def linked_source_allowed(owner, is_admin, path):
    """Caminho real se `path` pertence a algum universo/obra visível
    para este dono (raízes vinculadas/projeto), senão None.

    Camada vinculada (Fase 4.3): o caminho vem gravado num .btpic,
    que pode ter vindo de outra pessoa/máquina — resolver caminho
    arbitrário do disco só porque o arquivo pede seria exfiltrar
    imagem do servidor. A fonte de projeto só resolve dentro das
    pastas que o usuário já vinculou às obras dele (as mesmas de
    onde o seletor lista), com realpath dos dois lados (symlink
    para fora não atravessa)."""
    try:
        ap = os.path.realpath(os.path.expanduser(str(path or "")))
    except (OSError, ValueError):
        return None
    if not ap:
        return None
    for view in list_universes(owner=owner, is_admin=is_admin):
        for root in _allowed_roots(view):
            real_root = os.path.realpath(root)
            if ap == real_root or _inside(real_root, ap):
                return ap
    return None


def _dest_dir(view, work_id):
    """Pasta destino de uma obra: primeira pasta vinculada existente, senao
    <project_dir>/arquivos/<obra>. Sem pasta vinculada nem project_dir: erro."""
    if work_id:
        w = next((x for x in (view.get("works") or []) if x.get("id") == work_id), None)
        if not w:
            raise ValueError("Obra nao encontrada.")
        for base in (w.get("linked_paths") or []):
            base = os.path.abspath(os.path.expanduser(str(base)))
            if os.path.isdir(base):
                return base
        title = w.get("title") or "obra"
    else:
        for base in (view.get("linked_paths") or []):
            base = os.path.abspath(os.path.expanduser(str(base)))
            if os.path.isdir(base):
                return base
        title = view.get("name") or "universo"
    pdir = (view.get("project_dir") or "").strip()
    if pdir:
        dest = os.path.join(os.path.abspath(pdir), store.FILES_DIRNAME, store._slug(title))
        os.makedirs(dest, exist_ok=True)
        return dest
    raise ValueError("Obra/projeto sem pasta vinculada: vincule uma pasta antes.")


def _unique_dest(dest_dir, name):
    cand = os.path.join(dest_dir, name)
    if not os.path.lexists(cand):
        return cand
    stem, ext = os.path.splitext(name)
    for i in range(1, 1000):
        cand = os.path.join(dest_dir, f"{stem} ({i}){ext}")
        if not os.path.lexists(cand):
            return cand
    raise ValueError("Ja existem muitos arquivos com esse nome no destino.")


def _make_link(src, dest):
    """Vincula sem duplicar dados, multiplataforma: symlink (arquivo/pasta);
    no Windows sem privilegio de symlink, junction p/ pasta (mklink /J, sem
    admin) e hardlink p/ arquivo; ultimo recurso: copia. Devolve o tipo."""
    try:
        os.symlink(src, dest, target_is_directory=os.path.isdir(src))
        return "symlink"
    except OSError:
        pass
    if os.path.isdir(src):
        if os.name == "nt":
            r = subprocess.run(["cmd", "/c", "mklink", "/J", dest, src],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
            if r.returncode == 0 and os.path.lexists(dest):
                return "junction"
        shutil.copytree(src, dest)
        return "copia"
    try:
        os.link(src, dest)
        return "hardlink"
    except OSError:
        shutil.copy2(src, dest)
        return "copia"


def open_with_system(path):
    """Abre no editor padrao do sistema, abstraindo a plataforma:
    Windows os.startfile, macOS open, Linux xdg-open."""
    if os.name == "nt":
        os.startfile(path)  # noqa: S606 - acao explicita do usuario local
    elif sys.platform == "darwin":
        subprocess.run(["open", path], timeout=15, encoding="utf-8", errors="replace")
    else:
        subprocess.run(["xdg-open", path], timeout=15, encoding="utf-8", errors="replace")
    return {"opened": path}


def reveal_in_file_manager(path, platform=None):
    """Revela o arquivo no gerenciador do sistema (pasta real, selecionado
    quando a plataforma permite): Windows explorer /select, macOS open -R,
    Linux xdg-open na pasta. So faz sentido no PC do servidor."""
    plat = platform or ("win32" if os.name == "nt" else sys.platform)
    if plat.startswith("win"):
        subprocess.run(["explorer", "/select,", os.path.normpath(path)],
                       timeout=15, encoding="utf-8", errors="replace")
    elif plat == "darwin":
        subprocess.run(["open", "-R", path], timeout=15,
                       encoding="utf-8", errors="replace")
    else:
        subprocess.run(["xdg-open", os.path.dirname(path) or "."],
                       timeout=15, encoding="utf-8", errors="replace")
    return {"revealed": path, "folder": os.path.dirname(path)}


def file_action(uid, action, path, dest_work_id=None, dest_universe_id=None,
                new_name=None, owner="", is_admin=True):
    """Mover/copiar/vincular/renomear/excluir/abrir arquivo da arvore.

    Origem confinada as pastas vinculadas/projeto do universo; destino
    confinado a obra/projeto destino. Nunca sobrescreve (nome unico)."""
    with _lock:
        data = _load()
        u = _require_universe(data, uid, owner, is_admin)
        view = _enrich(u)
        src = _require_inside(view, path)
        if not os.path.lexists(src):
            raise ValueError("Arquivo nao encontrado no disco.")
        if action == "open_system":
            return open_with_system(src)
        if action == "reveal":
            return reveal_in_file_manager(src)
        if action == "duplicate":
            dest = _unique_dest(os.path.dirname(src), os.path.basename(src))
            if os.path.isdir(src):
                shutil.copytree(src, dest)
            else:
                shutil.copy2(src, dest)
            return {"path": dest, "name": os.path.basename(dest), "kind": "copia"}
        if action == "rename":
            name = os.path.basename(str(new_name or "").strip())
            if not name or name in (".", ".."):
                raise ValueError("Informe o novo nome.")
            dest = _unique_dest(os.path.dirname(src), name)
            os.rename(src, dest)
            return {"path": dest, "name": os.path.basename(dest)}
        if action == "delete":
            if os.path.isdir(src) and not os.path.islink(src):
                raise ValueError("Excluir pasta nao e suportado na arvore.")
            os.unlink(src)
            return {"deleted": src}
        if action in ("move", "copy", "link"):
            if dest_universe_id and dest_universe_id != uid:
                du = _require_universe(data, dest_universe_id, owner, is_admin)
                dview = _enrich(du)
            else:
                dview = view
            dest_dir = _dest_dir(dview, dest_work_id)
            if os.path.abspath(dest_dir) == os.path.dirname(src) and action == "move":
                return {"path": src, "name": os.path.basename(src), "noop": True}
            dest = _unique_dest(dest_dir, os.path.basename(src))
            if action == "move":
                shutil.move(src, dest)
                return {"path": dest, "name": os.path.basename(dest), "kind": "move"}
            if action == "copy":
                if os.path.isdir(src):
                    shutil.copytree(src, dest)
                else:
                    shutil.copy2(src, dest)
                return {"path": dest, "name": os.path.basename(dest), "kind": "copia"}
            kind = _make_link(src, dest)
            return {"path": dest, "name": os.path.basename(dest), "kind": kind}
        raise ValueError(f"Acao desconhecida: {action}")


def download_target(uid, path, owner="", is_admin=True):
    """Valida e devolve o caminho p/ download (abrir via rede)."""
    with _lock:
        data = _load()
        view = _enrich(_require_universe(data, uid, owner, is_admin))
    src = _require_inside(view, path)
    if not os.path.isfile(src):
        raise ValueError("Arquivo nao encontrado no disco.")
    return src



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

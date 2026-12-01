#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Gestão 100% offline de Universos ("obras guarda-chuva"), Histórias/Obras,
Linha do tempo de acontecimentos e Busca de Coerência em pastas/arquivos vinculados
(sem copiar dados para dentro do aplicativo).
"""

import json
import os
import re
import threading
import time
import uuid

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
            uc = dict(u)
            uc["works"] = _sorted_works(u.get("works"))
            out.append(uc)
        return out


def create_universe(name, description="", owner=""):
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
        return u


def delete_universe(uid, owner="", is_admin=True):
    with _lock:
        data = _load()
        _require_universe(data, uid, owner, is_admin)
        data["universes"] = [u for u in data["universes"] if u.get("id") != uid]
        _save(data)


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
        u = _require_universe(data, uid, owner, is_admin)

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
        u = _require_universe(data, uid, owner, is_admin)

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
    for wid, title, role, order, paths in scopes_def:
        items = []
        if remaining > 0 and paths:
            for fp, rel, ext in _iter_project_files(paths, limit_files=remaining):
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
    """Cria um projeto de exemplo pronto para testar texto (.docx), referencias (.studio.json) e lore."""
    import doc_editor

    sample_name = "Exemplo: Crônicas de Solaris"
    for existing in list_universes(owner=owner, is_admin=False):
        if existing.get("name") == sample_name:
            return existing

    sample_dir = os.path.join(router.data_dir(), "exemplo_solaris")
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

    u = create_universe(
        sample_name,
        "Projeto de demonstração com capítulo .docx, tabela, sumário e notas de lore.",
        owner=owner,
    )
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
    return {"universe": u, "sample_docx": docx_path}

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Importar & Exportar projetos do BiazziTech Studio.

Projeto, aqui, = um Universo/Lore (lore_universe.py) + tudo que tem
universe_id/work_id/owner dele + o que o usuário escolher manualmente na tela
(documentos avulsos e conversas sem vínculo). Itens sem owner e sem vínculo com
o universo só entram se escolhidos manualmente ou se quem exporta é admin.

Pacote: um .zip comum com manifest.json versionado desde o dia 1, no modelo do
.btdoc (doc_editor.py). Formato "biazzitech-project", versão 1. O pacote é
AUTOCONTIDO: arquivo externo vinculado só por referência é COPIADO à força
(segue o endereço de referência e copia o conteúdo para dentro do pacote).

NUNCA entram no pacote: .env, users.json, tokens, chaves ou qualquer arquivo
de credencial. A importação valida o manifesto e os membros do zip (nome, "..",
symlink, tamanho) ANTES de escrever qualquer coisa, e confina a extração à
pasta de destino.

Teto de upload: o servidor lê o corpo inteiro de cada POST na memória
(MAX_BODY = 60 MB em studio_server.py), então o limite existe para proteger a
RAM do PC — NÃO foi aumentado aqui. Pacote maior que ~40 MB sobe em partes
(ação start/part/finish, trechos de 8 MB, append em disco, mesmo padrão do
PDF fiel, que usa partes de 16 MB) ou entra por caminho local no PC
(ação from_path, cópia em streaming, sem passar pelo POST). Se um dia o teto
global for aumentado, que seja configurável por variável de ambiente e com o
risco de memória documentado — decisão pendente do Fausto.
"""

import hashlib
import io
import json
import os
import re
import secrets
import time
import zipfile

import conversations as convs
import lore_universe as lore
import project_store as store
import provider_router as router

# Formato do pacote e do project.json: fonte única em project_store.py.
FORMAT = store.FORMAT
VERSION = store.VERSION
PACKAGE_EXT = ".btproj"

# Tetos: o importador .blend ganhou 256 MB no P0; um projeto pode ter vários
# arquivos grandes (vídeo, imagens), então o pacote aceita até 512 MB no total,
# com 256 MB por arquivo. Exportar acima disso é recusado com erro claro.
MAX_FILE_BYTES = 256 * 1024 * 1024
MAX_TOTAL_BYTES = 512 * 1024 * 1024
MAX_FILES = 2000
MAX_PREVIEW_CHARS = 600

SKIP_DIRS = {".git", ".hg", ".svn", "__pycache__", "node_modules", ".venv", "venv", "output"}
# Nomes de arquivo que NUNCA entram no pacote (credenciais / estado de login).
BLOCKED_NAMES = {
    ".env", "users.json", "launcher_token", "router_state.json",
    "_preferencias.json", "id_rsa", "id_ed25519",
}
# Arquivos de CONTROLE gerados pelo próprio Studio — não são arquivos do
# projeto e nunca entram no pacote como conteúdo. Se entrassem, a próxima
# exportação os coletaria de novo (project_import.json nasce na importação)
# e a importação os escreveria como "arquivos novos" dentro do destino.
CONTROL_NAMES = {store.PROJECT_FILENAME, "project_import.json"}
BLOCKED_SUFFIXES = (".key", ".pem", ".p12", ".pfx")
TEXT_EXTS = {".md", ".txt", ".json", ".rst", ".csv", ".yaml", ".yml"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}

# Extensões que o Studio sabe abrir/prever; o resto entra como "arquivo".
KNOWN_KINDS = {
    ".docx": "documento", ".pdf": "documento", ".md": "texto", ".txt": "texto",
    ".json": "dados", ".btpic": "imagem", ".btvideo": "vídeo", ".bt3d": "modelo 3d",
    ".png": "imagem", ".jpg": "imagem", ".jpeg": "imagem", ".webp": "imagem",
    ".gif": "imagem", ".mp4": "vídeo", ".webm": "vídeo", ".blend": "modelo 3d",
    ".sff": "sprites", ".zip": "pacote", ".gd": "código", ".py": "código",
    ".cs": "código", ".lua": "código", ".csv": "dados", ".yaml": "dados",
    ".yml": "dados", ".html": "código", ".css": "código", ".js": "código",
}


class ProjectError(Exception):
    pass


def _slug(text):
    s = re.sub(r"[^A-Za-z0-9À-ÿ_-]+", "-", (text or "").strip()).strip("-")
    return s or "projeto"


def _is_blocked(name):
    low = name.lower()
    return low in BLOCKED_NAMES or low.endswith(BLOCKED_SUFFIXES)


def _is_control(name):
    return (name or "").lower() in CONTROL_NAMES


def _canonical(path):
    """Caminho canônico de um arquivo (resolve symlinks, normaliza caixa no
    Windows): dois escopos apontando para o MESMO arquivo têm o mesmo
    canônico — é a chave da deduplicação."""
    try:
        return os.path.normcase(os.path.realpath(path))
    except OSError:
        return os.path.normcase(os.path.abspath(path))


def _file_kind(ext):
    return KNOWN_KINDS.get(ext, "arquivo")


def _stat_info(path):
    st = os.stat(path)
    created = getattr(st, "st_birthtime", None)
    if created is None:
        created = st.st_ctime  # no Windows é a criação; no Linux, a última mudança de metadados
    return {
        "size": st.st_size,
        "modified": st.st_mtime,
        "created": created,
    }


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _text_preview(path, ext):
    if ext not in TEXT_EXTS:
        return ""
    try:
        if os.path.getsize(path) > 2 * 1024 * 1024:
            return ""
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            return f.read(MAX_PREVIEW_CHARS).strip()
    except OSError:
        return ""


def _describe(name, ext, size, preview):
    kind = _file_kind(ext)
    if preview:
        first = " ".join(preview.split())[:140]
        return f"{kind} — {first}" if first else f"{kind} — {name}"
    if kind == "imagem":
        return f"imagem {ext or ''} — {size // 1024} KB"
    if kind == "vídeo":
        return f"vídeo {ext or ''} — {size // (1024 * 1024)} MB"
    return f"{kind} {ext or ''} — {size // 1024} KB"


def _unique_rel(taken, rel):
    """Evita colisão de nomes iguais vindos de pastas diferentes: a 2ª ocorrência
    ganha ' (1)', ' (2)'... antes da extensão. O rel original fica no manifesto."""
    if rel not in taken:
        taken.add(rel)
        return rel
    base, ext = os.path.splitext(rel)
    n = 1
    while True:
        cand = f"{base} ({n}){ext}"
        if cand not in taken:
            taken.add(cand)
            return cand
        n += 1


def _walk_linked(base, scope, work_id, taken, items, missing, skipped, total, seen_sources):
    """Percorre uma pasta ou arquivo vinculado e COPIA (na coleta) o conteúdo
    para a lista de itens. Nada é lido de fora sem passar por aqui."""
    if os.path.isfile(base):
        _add_file(base, os.path.basename(base), scope, work_id, taken, items, missing, skipped, total, seen_sources)
        return
    if not os.path.isdir(base):
        missing.append({"path": base, "reason": "não encontrado no disco (sumiu ou foi movido)"})
        return
    for root, dirs, files in os.walk(base, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
        for fn in sorted(files):
            if _is_blocked(fn):
                skipped.append({"path": os.path.join(root, fn), "reason": "arquivo de credencial/estado, nunca exportado"})
                continue
            if fn.startswith("~$") or fn.startswith(".") or _is_control(fn):
                continue
            fp = os.path.join(root, fn)
            if os.path.islink(fp):
                # Symlink de arquivo: copia o CONTEÚDO do alvo, sem seguir link de pasta.
                try:
                    target = os.path.realpath(fp)
                    if not os.path.isfile(target):
                        missing.append({"path": fp, "reason": "link quebrado"})
                        continue
                    fp = target
                except OSError as e:
                    skipped.append({"path": fp, "reason": f"não foi possível ler o link: {e}"})
                    continue
            try:
                rel = os.path.relpath(fp, base)
            except ValueError:
                rel = fn
            _add_file(fp, rel.replace("\\", "/"), scope, work_id, taken, items, missing, skipped, total, seen_sources)


def _add_file(fp, rel, scope, work_id, taken, items, missing, skipped, total, seen_sources):
    name = os.path.basename(fp)
    if _is_blocked(name):
        skipped.append({"path": fp, "reason": "arquivo de credencial/estado, nunca exportado"})
        return
    if _is_control(name):
        # project.json / project_import.json são controle, não conteúdo.
        return
    # DEDUPLICAÇÃO: o mesmo arquivo vinculado em dois escopos (universo +
    # obra apontando para a mesma pasta, pasta + subpasta dela) entra UMA
    # vez só, no primeiro escopo. Sem isso o pacote levava o arquivo
    # duplicado e a importação o marcava como "novo" e o escrevia duas vezes.
    canon = _canonical(fp)
    if canon in seen_sources:
        return
    try:
        info = _stat_info(fp)
    except OSError as e:
        missing.append({"path": fp, "reason": f"não foi possível ler: {e}"})
        return
    if info["size"] > MAX_FILE_BYTES:
        skipped.append({"path": fp, "reason": f"maior que o teto por arquivo ({MAX_FILE_BYTES // (1024 * 1024)} MB)"})
        return
    if total[0] + info["size"] > MAX_TOTAL_BYTES:
        skipped.append({"path": fp, "reason": f"passaria do teto total do pacote ({MAX_TOTAL_BYTES // (1024 * 1024)} MB)"})
        return
    if len(items) >= MAX_FILES:
        skipped.append({"path": fp, "reason": f"passou do limite de {MAX_FILES} arquivos"})
        return
    ext = os.path.splitext(name)[1].lower()
    preview = _text_preview(fp, ext)
    # O rel é o caminho RELATIVO à pasta vinculada, SEM prefixo de escopo.
    # O prefixo antigo ("Solaris/cap1.md") quebrava o round-trip: depois da
    # importação a pasta vinculada passa a ser o destino, e na re-exportação
    # o mesmo arquivo virava "Solaris/Solaris/cap1.md" — e o plano nunca
    # encontrava o arquivo no destino, marcando tudo como "novo". O escopo
    # continua guardado no campo "scope" do item, só para exibição/agrupar.
    safe_rel = _unique_rel(taken, rel)
    try:
        digest = _sha256(fp)
    except OSError as e:
        missing.append({"path": fp, "reason": f"não foi possível ler: {e}"})
        return
    seen_sources.add(canon)
    total[0] += info["size"]
    items.append({
        "rel": safe_rel,
        "original_rel": rel,
        "name": name,
        "source": fp,
        "kind": _file_kind(ext),
        "ext": ext,
        "size": info["size"],
        "sha256": digest,
        "modified": info["modified"],
        "created": info["created"],
        "description": _describe(name, ext, info["size"], preview),
        "preview": preview,
        "scope": scope,
        "work_id": work_id or "",
    })


def _universe_or_raise(universe_id, owner, is_admin):
    for u in lore.list_universes(owner=owner, is_admin=is_admin):
        if u.get("id") == universe_id:
            return u
    # Distingue "não existe" de "sem permissão" sem vazar a existência alheia.
    raise ValueError("Projeto não encontrado.")


def link_conversation(cid, universe_id, work_id="", owner_keys=()):
    """Grava o vínculo projeto↔conversa (universe_id/work_id) na conversa.
    Chamado quando o chat usa um universo; best-effort (não quebra o chat)."""
    try:
        conv = convs._load(cid)
    except Exception:
        return False
    if conv.get("universe_id") == universe_id and conv.get("work_id") == (work_id or ""):
        return True
    conv["universe_id"] = universe_id
    conv["work_id"] = work_id or ""
    try:
        convs._save(conv)
    except Exception:
        return False
    return True


def collect_project(universe_id, owner="", is_admin=False, extra_paths=None,
                    extra_conversation_ids=None, include_conversations=True):
    """Coleta tudo do projeto para exportar. Não escreve nada no disco."""
    u = _universe_or_raise(universe_id, owner, is_admin)
    items, missing, skipped, taken = [], [], [], set()
    seen_sources = set()
    total = [0]
    scopes = [(u.get("name") or "universo", "", u.get("linked_paths") or [])]
    for w in lore._sorted_works(u.get("works")):
        scopes.append((w.get("title") or "obra", w.get("id") or "", w.get("linked_paths") or []))
    for scope, work_id, paths in scopes:
        for base in paths:
            _walk_linked(base, scope, work_id, taken, items, missing, skipped, total, seen_sources)
    for p in (extra_paths or []):
        # Arquivo/pasta avulso escolhido à mão na tela (sem vínculo com o universo).
        if not p:
            continue
        _walk_linked(os.path.abspath(os.path.expanduser(str(p))), "extras", "", taken, items, missing, skipped, total, seen_sources)

    conv_items = []
    if include_conversations:
        wanted = set(extra_conversation_ids or [])
        for summary in convs.list_for(owner, is_admin):
            cid = summary["id"]
            try:
                conv = convs._load(cid)
            except Exception:
                continue
            linked = conv.get("universe_id") == universe_id
            if linked or cid in wanted:
                conv_items.append({
                    "id": cid,
                    "title": conv.get("title") or "Conversa",
                    "owner": conv.get("owner") or "",
                    "work_id": conv.get("work_id") or "",
                    "has_memory": bool(conv.get("memory")),
                    "messages": len(conv.get("messages") or []),
                    "rel": f"conversas/{cid}.json",
                })
    return {
        "universe": {
            "id": u.get("id"),
            "name": u.get("name"),
            "description": u.get("description") or "",
            "owner": u.get("owner") or "",
            "works": u.get("works") or [],
            "events": u.get("events") or [],
            "linked_paths": list(u.get("linked_paths") or []),
            # opção 3: o pacote leva o project.json quando o universo é
            # uma pasta de projeto (build_package usa estes dois campos).
            "migrated": bool(u.get("migrated")),
            "project_dir": u.get("project_dir") or "",
        },
        "items": items,
        "conversations": conv_items,
        "missing": missing,
        "skipped": skipped,
        "total_bytes": total[0],
        "total_files": len(items),
    }


def build_manifest(collection, owner=""):
    files = [{
        "rel": it["rel"], "original_rel": it.get("original_rel") or it["rel"],
        "name": it["name"], "source": it["source"], "kind": it["kind"], "ext": it["ext"],
        "size": it["size"], "sha256": it["sha256"], "modified": it["modified"],
        "created": it["created"], "description": it["description"],
        "scope": it["scope"], "work_id": it["work_id"],
    } for it in collection["items"]]
    return {
        "format": FORMAT,
        "version": VERSION,
        "app_version": _app_version(),
        "exported_at": time.time(),
        "exported_by": owner or "",
        "universe": collection["universe"],
        "files": files,
        "conversations": collection["conversations"],
        "missing": collection["missing"],
        "skipped": collection["skipped"],
        "total_bytes": collection["total_bytes"],
        "total_files": collection["total_files"],
    }


def _app_version():
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, "VERSION"), "r", encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def build_package(collection, owner="", out_path=None):
    """Monta o pacote .btproj.zip no disco. Devolve (caminho, manifesto)."""
    manifest = build_manifest(collection, owner)
    if out_path is None:
        out_path = os.path.join(router.data_dir(), "project_exports",
                                f"{_slug(collection['universe'].get('name'))}-{secrets.token_hex(4)}{PACKAGE_EXT}")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    by_rel = {it["rel"]: it for it in collection["items"]}
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
        z.writestr("universe.json", json.dumps(collection["universe"], ensure_ascii=False, indent=2).encode("utf-8"))
        # Universo migrado (opção 3): o pacote leva junto o project.json da
        # pasta do projeto — mesmo conteúdo de antes, só com o manifesto
        # da pasta incluído. A importação ignora membros extras.
        universe = collection["universe"] or {}
        if universe.get("migrated") and universe.get("project_dir"):
            pj = os.path.join(universe["project_dir"], store.PROJECT_FILENAME)
            if os.path.isfile(pj):
                z.write(pj, arcname=store.PROJECT_FILENAME)
        for it in collection["items"]:
            if _is_blocked(it["name"]):
                continue
            z.write(it["source"], arcname=f"files/{it['rel']}")
        for c in collection["conversations"]:
            src = os.path.join(convs._dir(), c["id"] + ".json")
            if os.path.isfile(src):
                z.write(src, arcname=c["rel"])
    return out_path, manifest


def _safe_member(name):
    if not name or name.startswith("/") or name.startswith("\\"):
        return False
    if ".." in name.replace("\\", "/").split("/"):
        return False
    if ":" in name.split("/")[0]:  # C:\ / drive
        return False
    return True


def validate_package(path, enforce_limits=True):
    """Valida o pacote ANTES de escrever qualquer coisa. Devolve (manifesto, infos)."""
    if not os.path.isfile(path):
        raise ProjectError("Pacote não encontrado.")
    if enforce_limits and os.path.getsize(path) > MAX_TOTAL_BYTES + 64 * 1024 * 1024:
        raise ProjectError("Pacote grande demais (limite de 512 MB). Se precisar importar um pacote maior, contate o administrador.")
    try:
        z = zipfile.ZipFile(path)
    except zipfile.BadZipFile:
        raise ProjectError("Não é um pacote .zip válido.")
    with z:
        names = z.namelist()
        if "manifest.json" not in names:
            raise ProjectError("Pacote sem manifest.json — não é um projeto do BiazziTech.")
        infos = {i.filename: i for i in z.infolist()}
        total = 0
        for info in z.infolist():
            if not _safe_member(info.filename):
                raise ProjectError(f"Membro inseguro no pacote: {info.filename}")
            if (info.external_attr >> 28) & 0o170000 == 0o120000:
                raise ProjectError(f"Symlink dentro do pacote: {info.filename}")
            if enforce_limits and info.file_size > MAX_FILE_BYTES:
                raise ProjectError(f"Arquivo grande demais no pacote: {info.filename} (limite de 256 MB por arquivo). Se precisar importar um pacote maior, contate o administrador.")
            total += info.file_size
            if enforce_limits and total > MAX_TOTAL_BYTES:
                raise ProjectError("Pacote descomprimido passa do teto total (512 MB). Se precisar importar um pacote maior, contate o administrador.")
        try:
            manifest = json.loads(z.read("manifest.json").decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ProjectError("manifest.json inválido.")
        if manifest.get("format") != FORMAT:
            raise ProjectError("Não é um pacote de projeto do BiazziTech Studio.")
        if manifest.get("version") != VERSION:
            raise ProjectError(
                f"Versão do pacote ({manifest.get('version')}) não suportada — este Studio lê a versão {VERSION}.")
        for f in manifest.get("files") or []:
            member = f"files/{f.get('rel')}"
            if member not in infos:
                raise ProjectError(f"Arquivo listado no manifesto e ausente no pacote: {f.get('rel')}")
            if _is_blocked(os.path.basename(member)):
                raise ProjectError(f"Arquivo bloqueado no pacote: {member}")
            raw = z.read(member)
            if len(raw) != int(f.get("size") or 0) or hashlib.sha256(raw).hexdigest() != f.get("sha256"):
                raise ProjectError(f"Arquivo corrompido no pacote (hash/tamanho): {f.get('rel')}")
        for c in manifest.get("conversations") or []:
            member = c.get("rel") or ""
            if member and member not in infos:
                raise ProjectError(f"Conversa listada e ausente no pacote: {member}")
    return manifest, infos


def _rename_dest(dest):
    """Renomear: 'nome (1).ext', 'nome (2).ext'... (decisão documentada)."""
    base, ext = os.path.splitext(dest)
    n = 1
    while True:
        cand = f"{base} ({n}){ext}"
        if not os.path.exists(cand):
            return cand
        n += 1


def _dest_inside(dest_root, dest):
    root = os.path.abspath(dest_root)
    return os.path.commonpath([root, os.path.abspath(dest)]) == root


def _resolve_dest(dest_root, f):
    """Onde um arquivo do manifesto realmente está (ou vai parar) no destino.

    Pacotes NOVOS usam rel canônico (relativo à pasta vinculada, sem prefixo
    de escopo): dest_root/rel é o lugar certo. Pacotes ANTIGOS usavam rel
    com prefixo de escopo ("Solaris/cap1.md") e guardavam o caminho sem
    prefixo em original_rel — nesses, o arquivo já existente está em
    dest_root/original_rel (ou dest_root/rel sem o primeiro segmento).
    Devolve o primeiro candidato que já existe no disco; se nenhum existir,
    devolve dest_root/rel (arquivo novo, no layout do pacote).
    """
    rel = (f.get("rel") or "").replace("\\", "/")
    candidates = [os.path.join(dest_root, rel)]
    orig = (f.get("original_rel") or "").replace("\\", "/")
    if orig and orig != rel:
        candidates.append(os.path.join(dest_root, orig))
    parts = rel.split("/")
    if len(parts) > 1:
        candidates.append(os.path.join(dest_root, *parts[1:]))
    candidates.append(os.path.join(dest_root, os.path.basename(rel)))
    for cand in candidates:
        if os.path.isfile(cand):
            return cand
    return candidates[0]


def plan_import(manifest, dest_root, owner="", is_admin=False):
    """Confere o destino e monta o plano de conflito, sem escrever nada.
    dest_root é a pasta onde os arquivos do projeto vão parar."""
    if not dest_root:
        raise ProjectError("Informe a pasta de destino.")
    dest_root = os.path.abspath(os.path.expanduser(str(dest_root)))
    universe_name = (manifest.get("universe") or {}).get("name") or ""
    existing_uid = None
    for u in lore.list_universes(owner=owner, is_admin=is_admin):
        if (u.get("name") or "").strip().lower() == universe_name.strip().lower():
            existing_uid = u.get("id")
            break
    files = []
    for f in manifest.get("files") or []:
        rel = f["rel"]
        dest = _resolve_dest(dest_root, f)
        entry = {
            "rel": rel, "name": f.get("name") or os.path.basename(rel),
            "dest": dest, "status": "new", "decision": "overwrite",
            "incoming": {"size": f.get("size"), "modified": f.get("modified"),
                         "created": f.get("created"), "sha256": f.get("sha256"),
                         "description": f.get("description") or ""},
            "existing": None, "suggested_rename": None,
        }
        if os.path.isfile(dest):
            info = _stat_info(dest)
            entry["existing"] = {"size": info["size"], "modified": info["modified"],
                                 "created": info["created"]}
            same = info["size"] == f.get("size")
            if same:
                try:
                    same = _sha256(dest) == f.get("sha256")
                except OSError:
                    same = False
            entry["status"] = "identical" if same else "conflict"
            entry["decision"] = "skip" if same else "overwrite"
            entry["suggested_rename"] = os.path.basename(_rename_dest(dest))
        files.append(entry)
    return {
        "universe_exists": bool(existing_uid),
        "existing_universe_id": existing_uid,
        "universe_name": universe_name,
        "dest_root": dest_root,
        "files": files,
        "conversations": manifest.get("conversations") or [],
        "missing": manifest.get("missing") or [],
        "total_files": len(files),
    }


def _linked_dest(paths):
    """Primeira pasta correspondente de um projeto: uma pasta vinculada que
    existe, senão a pasta-pai do primeiro arquivo vinculado que existe, senão
    a pasta do primeiro caminho vinculado (mesmo que não exista mais no disco
    — o destino é criado na importação)."""
    for raw in (paths or []):
        if raw and os.path.isdir(raw):
            return os.path.abspath(raw)
    for raw in (paths or []):
        if raw and os.path.isfile(raw):
            return os.path.dirname(os.path.abspath(raw))
    for raw in (paths or []):
        if raw:
            norm = os.path.abspath(os.path.expanduser(str(raw)))
            return os.path.dirname(norm) if os.path.splitext(norm)[1] else norm
    return None


def _new_project_dest(name):
    """Pasta sugerida para um projeto que ainda não existe neste ambiente.
    No Windows, C:\\Projetos\\<nome> quando essa pasta existe (convenção do
    Fausto); senão, <pasta de dados>/projetos/<nome>."""
    slug = _slug(name or "projeto")
    if os.name == "nt" and os.path.isdir(r"C:\Projetos"):
        return os.path.join(r"C:\Projetos", slug)
    return os.path.join(router.data_dir(), "projetos", slug)


def suggest_destination(manifest, owner="", is_admin=False):
    """Acha o destino da importação sem o usuário digitar nada.

    Procura o projeto correspondente pelo universe_id do manifesto e, se não
    achar, pelo nome (insensível a maiúsculas). Se existir, o destino é a
    pasta vinculada dele (update do ambiente). Se não existir, sugere uma
    pasta nova com o nome do projeto. Nunca devolve destino vazio: a tela
    sempre mostra uma sugestão, que o usuário pode trocar.
    """
    universe = manifest.get("universe") or {}
    uid = universe.get("id") or ""
    name = (universe.get("name") or "").strip()
    matched = None
    universes = lore.list_universes(owner=owner, is_admin=is_admin)
    if uid:
        for u in universes:
            if u.get("id") == uid:
                matched = u
                break
    if matched is None and name:
        for u in universes:
            if (u.get("name") or "").strip().lower() == name.lower():
                matched = u
                break
    if matched is not None:
        paths = list(matched.get("linked_paths") or [])
        for w in lore._sorted_works(matched.get("works")):
            paths.extend(w.get("linked_paths") or [])
        dest = _linked_dest(paths)
        if dest:
            return {
                "matched": True, "universe_id": matched.get("id"),
                "universe_name": matched.get("name") or name,
                "dest": dest, "linked_paths": paths,
                "original_linked_paths": universe.get("linked_paths") or [],
                "reason": "update",
                "message": (f"Projeto correspondente encontrado: {matched.get('name') or name} — "
                            f"destino sugerido: {dest} (pode trocar)."),
            }
        dest = _new_project_dest(name or "projeto")
        return {
            "matched": True, "universe_id": matched.get("id"),
            "universe_name": matched.get("name") or name,
            "dest": dest, "linked_paths": paths,
            "original_linked_paths": universe.get("linked_paths") or [],
            "reason": "update-no-folder",
            "message": (f"Projeto {matched.get('name') or name} já existe, mas sem pasta "
                        f"vinculada — destino sugerido: {dest} (pode trocar)."),
        }
    dest = _new_project_dest(name or "projeto")
    return {
        "matched": False, "universe_id": None,
        "universe_name": name, "dest": dest, "linked_paths": [],
        "original_linked_paths": universe.get("linked_paths") or [],
        "reason": "new",
        "message": f"Projeto novo neste ambiente — destino sugerido: {dest} (pode trocar).",
    }


def apply_import(zip_path, dest_root, decisions=None, owner="", is_admin=False,
                 universe_name=None, enforce_limits=True):
    """Aplica a importação conforme as decisões {rel: overwrite|skip|rename}.
    Conflito sem decisão explícita é PULADO (nunca sobrescreve no escuro).
    Devolve o resumo com o registro de onde cada arquivo foi parar."""
    decisions = decisions or {}
    manifest, _infos = validate_package(zip_path, enforce_limits=enforce_limits)
    dest_root = os.path.abspath(os.path.expanduser(str(dest_root)))
    os.makedirs(dest_root, exist_ok=True)
    universe = manifest.get("universe") or {}
    name = (universe_name or universe.get("name") or "Projeto importado").strip()

    written, skipped, renamed = [], [], []
    written_dests = {}
    with zipfile.ZipFile(zip_path) as z:
        for f in manifest.get("files") or []:
            rel = f["rel"]
            # O destino é o lugar RESOLVIDO (onde o arquivo já está, se
            # existir) — não dest_root/rel às cegas. Num pacote antigo com
            # rel duplicado ("Solaris/x" + "Livro/x" do mesmo arquivo), os
            # dois resolvem para o mesmo destino: o segundo é pulado como
            # duplicado do pacote, e nada é escrito duas vezes.
            dest = _resolve_dest(dest_root, f)
            if not _dest_inside(dest_root, dest):
                skipped.append({"rel": rel, "reason": "fora da pasta de destino"})
                continue
            if dest in written_dests and written_dests[dest] == f.get("sha256"):
                skipped.append({"rel": rel, "reason": "duplicado no pacote (mesmo arquivo, já gravado)"})
                continue
            decision = decisions.get(rel)
            if decision not in ("overwrite", "skip", "rename"):
                decision = "skip" if os.path.isfile(dest) else "overwrite"
            if decision == "skip":
                if os.path.isfile(dest):
                    skipped.append({"rel": rel, "reason": "pulado por decisão"})
                continue
            if decision == "rename" and os.path.isfile(dest):
                dest = _rename_dest(dest)
                renamed.append({"rel": rel, "dest": dest})
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with z.open(f"files/{rel}") as src, open(dest, "wb") as out:
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
            if _sha256(dest) != f.get("sha256"):
                os.remove(dest)
                raise ProjectError(f"Arquivo corrompido ao gravar: {rel}")
            written_dests[dest] = f.get("sha256")
            try:
                os.utime(dest, (f.get("modified") or time.time(), f.get("modified") or time.time()))
            except OSError:
                pass
            written.append({"rel": rel, "dest": dest, "decision": decision})

    # Universo: reusa o de mesmo nome (update do ambiente) ou cria um novo.
    existing = None
    for u in lore.list_universes(owner=owner, is_admin=is_admin):
        if (u.get("name") or "").strip().lower() == name.strip().lower():
            existing = u
            break
    if existing:
        uid = existing["id"]
        for w in universe.get("works") or []:
            titles = {(x.get("title") or "").strip().lower() for x in existing.get("works") or []}
            if (w.get("title") or "").strip().lower() not in titles:
                lore.upsert_work(uid, w.get("title") or "Obra", w.get("role") or "principal",
                                 w.get("order") or 1, w.get("summary") or "", owner=owner, is_admin=is_admin)
        # Eventos: reimportar o mesmo pacote não duplica o fato — só entra
        # o que ainda não existe (mesmo título + mesma obra).
        existing_events = {( (e.get("title") or "").strip().lower(), e.get("work_id") or "")
                           for e in existing.get("events") or []}
        for ev in universe.get("events") or []:
            key = ((ev.get("title") or "").strip().lower(), ev.get("work_id") or "")
            if key not in existing_events:
                lore.add_event(uid, ev.get("title") or "Fato", work_id=ev.get("work_id") or "",
                               tags=ev.get("tags"), notes=ev.get("notes") or "",
                               owner=owner, is_admin=is_admin)
                existing_events.add(key)
    else:
        # Importação NÃO força pasta de projeto: o universo importado
        # nasce só no JSON (formato antigo) e aponta para a pasta de
        # destino; o usuário migra quando quiser (ação explícita).
        created = lore.create_universe(name, universe.get("description") or "", owner=owner, as_folder=False)
        uid = created["id"]
        for w in universe.get("works") or []:
            lore.upsert_work(uid, w.get("title") or "Obra", w.get("role") or "principal",
                             w.get("order") or 1, w.get("summary") or "", owner=owner, is_admin=is_admin)
        for ev in universe.get("events") or []:
            lore.add_event(uid, ev.get("title") or "Fato", work_id="", tags=ev.get("tags"),
                           notes=ev.get("notes") or "", owner=owner, is_admin=is_admin)
    try:
        lore.link_path(uid, dest_root, owner=owner, is_admin=is_admin)
    except Exception:
        pass

    # Conversas: preserva o id quando livre; se já existe, gera id novo e registra o mapa.
    conv_map = []
    with zipfile.ZipFile(zip_path) as z:
        for c in manifest.get("conversations") or []:
            member = c.get("rel") or ""
            if not member:
                continue
            try:
                conv = json.loads(z.read(member).decode("utf-8"))
            except Exception:
                continue
            old_id = conv.get("id") or c.get("id")
            # Reimportar o mesmo pacote no mesmo ambiente não duplica a
            # conversa: se já existe uma conversa neste universo importado
            # com o mesmo título, nº de mensagens e memória, pula. Só a
            # existência do id original não basta — na PRIMEIRA importação
            # a conversa original já existe no ambiente e precisa ser
            # copiada para o universo importado (com id novo, como antes).
            reused_id = None
            for summary in convs.list_for(owner, is_admin):
                try:
                    cand = convs._load(summary["id"])
                except Exception:
                    continue
                if (cand.get("universe_id") == uid
                        and (cand.get("title") or "") == (conv.get("title") or "")
                        and len(cand.get("messages") or []) == len(conv.get("messages") or [])
                        and bool(cand.get("memory")) == bool(conv.get("memory"))):
                    reused_id = cand.get("id")
                    break
            if reused_id:
                conv_map.append({"old_id": old_id, "new_id": reused_id,
                                 "title": conv.get("title") or "", "reused": True})
                continue
            try:
                convs._load(old_id)
                new_id = secrets.token_hex(8)
            except Exception:
                new_id = old_id
            conv["id"] = new_id
            conv["owner"] = owner or conv.get("owner") or ""
            conv["universe_id"] = uid
            if not conv.get("work_id"):
                conv["work_id"] = c.get("work_id") or ""
            try:
                convs._save(conv)
            except Exception:
                continue
            conv_map.append({"old_id": old_id, "new_id": new_id, "title": conv.get("title") or ""})

    record = {
        "format": FORMAT, "version": VERSION,
        "imported_at": time.time(), "imported_by": owner or "",
        "source_package": os.path.basename(zip_path),
        "universe_id": uid, "universe_name": name,
        "dest_root": dest_root,
        "files_written": written, "skipped": skipped, "renamed": renamed,
        "conversations": conv_map,
        "original_linked_paths": universe.get("linked_paths") or [],
    }
    record_path = os.path.join(dest_root, "project_import.json")
    with open(record_path, "w", encoding="utf-8") as f:
        json.dump(record, f, ensure_ascii=False, indent=2)
    # O registro também fica no universo, para o painel mostrar "de onde veio".
    try:
        data = lore._load()
        u = lore._find_universe(data, uid)
        if u is not None:
            u.setdefault("imports", []).append({
                "imported_at": record["imported_at"], "dest_root": dest_root,
                "files": len(written), "source_package": record["source_package"],
            })
            lore._save(data)
    except Exception:
        pass
    return {
        "universe_id": uid, "universe_name": name, "dest_root": dest_root,
        "files_written": len(written), "skipped": len(skipped), "renamed": len(renamed),
        "conversations": len(conv_map), "record_path": record_path,
        "written": written, "skipped_items": skipped, "renamed_items": renamed,
        "conversation_map": conv_map,
    }

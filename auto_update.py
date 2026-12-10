"""
Atualização automática do BiazziTech AI Studio.

- Confere os releases do repositório público no GitHub (sem enviar dados do usuário: só um GET
  com User-Agent genérico). Canal normal só recebe stable; o canal de desenvolvedor
  (opt-in em Sobre/Atualizações, desmarcado por padrão) também recebe não-stable/pré-release.
  Release/manifesto legado sem canal declarado conta como stable; desmarcar o opt-in
  nunca faz downgrade, só volta a oferecer stable nas próximas.
- Cada tipo de instalação tem o seu caminho:
    files  -> instalação por script (~/.biazzitech/app): baixa o pacote do release, confere o SHA-256,
              faz backup dos arquivos que vão mudar, copia por cima e reinicia. Dá para desfazer.
    git    -> clone do repositório público (Termux, Linux): git pull --ff-only e reinicia.
    exe    -> .exe do Windows: baixa o .exe novo, confere, troca (o antigo vira backup) e reinicia.
    deb    -> pacote do Linux: baixa e confere o .deb; instalar precisa de sudo, então mostramos o comando.
    dev    -> cópia de desenvolvimento (repositório privado): só avisa, nunca mexe nos arquivos.
 - A pasta de dados (projetos, galeria, conversas, fontes, chaves) nunca é tocada.
- Assinatura: não há assinatura GPG/cosign do pacote. A confiança é o TLS do GitHub +
  o SHA-256 do SHA256SUMS.txt publicado no mesmo release. Se a conta do GitHub for
  comprometida, um release malicioso com sums coerentes passaria; por isso o repo de
  origem é fixo (só muda por variável de ambiente com formato válido) e o caminho
  git verifica o remote antes do pull. Assinar o pacote fica como passo futuro.
- Teto de download: pacotes são recusados acima de 512 MB (o .exe tem folga); a
  descompressão do .blend tem teto próprio em blend_importer.py.
"""
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile

PUBLIC_REPO = "faustobiazzi/biazzitech-ai-studio"
USER_AGENT = "BiazziTech-Studio-Updater"
CHECK_EVERY_S = 6 * 3600
APP_DIR = os.path.dirname(os.path.abspath(__file__))
PACKAGE_RE = r"^biazzitech-ai-studio-{ver}\.zip$"
SUMS_NAME = "SHA256SUMS.txt"
# teto de download de pacote/.exe/.deb (o .exe do Studio tem folga dentro disso) e
# teto de resposta da API do GitHub (só JSON pequeno de release)
MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024
MAX_API_BYTES = 8 * 1024 * 1024
# arquivos que precisam existir num pacote válido
REQUIRED = ("biazzitech_studio.py", "studio_server.py", "studio_ui.html", "VERSION")

_lock = threading.Lock()
_progress = {"busy": False, "step": "", "pct": 0, "error": "", "done": False, "message": ""}


# ---------------------------------------------------------------- versões e configurações
def repo():
    """Repositório de origem das atualizações. BT_UPDATE_REPO existe para testes com
    um fork, mas só aceita o formato dono/repo — qualquer outra coisa (URL, caminho,
    .., espaços) é ignorada com aviso e volta para o repositório oficial."""
    env = (os.environ.get("BT_UPDATE_REPO") or "").strip()
    if not env:
        return PUBLIC_REPO
    if re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", env) and ".." not in env:
        return env
    sys.stderr.write("[BiazziTech] BT_UPDATE_REPO inválido (%r); usando %s.\n" % (env, PUBLIC_REPO))
    return PUBLIC_REPO


def _resource_dir():
    return getattr(sys, "_MEIPASS", APP_DIR)


def current_version():
    for base in (_resource_dir(), APP_DIR):
        try:
            with open(os.path.join(base, "VERSION"), encoding="utf-8") as f:
                v = f.read().strip()
            if v:
                return v
        except OSError:
            pass
    return "0.0.0"


def parse_version(v):
    """'v1.9.0-beta.2' -> ((1, 9, 0), is_pre). Pré-release vale menos que a versão final."""
    s = str(v or "").strip().lstrip("vV")
    m = re.match(r"^(\d+)(?:\.(\d+))?(?:\.(\d+))?(.*)$", s)
    if not m:
        return (0, 0, 0), True
    nums = tuple(int(x or 0) for x in m.group(1, 2, 3))
    return nums, bool(m.group(4).strip(" -+."))


def is_newer(latest, current):
    a, a_pre = parse_version(latest)
    b, b_pre = parse_version(current)
    if a != b:
        return a > b
    return b_pre and not a_pre


CHANNELS = ("stable", "dev")
_CHANNEL_MARKER = re.compile(r"biazzitech-channel\s*:\s*(stable|dev)", re.I)


def normalize_channel(value, default="stable"):
    """Canal declarado num manifesto/release. Ausente/legado = stable;
    valor desconhecido não vira stable por acidente: cai para dev."""
    if value is None or str(value).strip() == "":
        return default
    v = str(value).strip().lower()
    if v in ("stable", "estavel", "estável", "normal"):
        return "stable"
    return "dev"


def release_channel(rel):
    """Canal de um release do GitHub: pré-release ou versão com sufixo é dev;
    marcador explícito nas notas manda; sem marcador (legado) é stable."""
    if not isinstance(rel, dict):
        return "dev"
    if rel.get("prerelease"):
        return "dev"
    _nums, is_pre = parse_version(rel.get("tag_name") or rel.get("version") or "")
    if is_pre:
        return "dev"
    if "channel" in rel:
        return normalize_channel(rel.get("channel"))
    m = _CHANNEL_MARKER.search(str(rel.get("body") or rel.get("notes") or ""))
    if m:
        return normalize_channel(m.group(1))
    return "stable"


def channel_allowed(channel, dev_channel):
    """Canal normal só recebe stable; canal desenvolvedor (opt-in) recebe tudo."""
    return bool(dev_channel) or normalize_channel(channel) == "stable"


def _version_key(v):
    nums, is_pre = parse_version(v)
    return nums + (0 if is_pre else 1,)


def pick_release(releases, dev_channel):
    """Release elegível mais novo para o canal do usuário (rascunho fora)."""
    cands = []
    for rel in releases or []:
        if not isinstance(rel, dict) or rel.get("draft") or not rel.get("tag_name"):
            continue
        if not channel_allowed(release_channel(rel), dev_channel):
            continue
        cands.append(rel)
    if not cands:
        return None
    return max(cands, key=lambda r: (_version_key(r.get("tag_name")),
                                     str(r.get("published_at") or "")))


def _data_dir():
    try:
        import provider_router
        return provider_router.data_dir()
    except Exception:
        return os.path.join(os.path.expanduser("~"), ".biazzitech")


def _settings_path():
    return os.path.join(_data_dir(), "update.json")


DEFAULTS = {"auto_check": True, "dev_channel": False, "skip": "", "last_check": 0, "last_result": None}


def get_settings():
    s = dict(DEFAULTS)
    try:
        with open(_settings_path(), encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            s.update({k: data[k] for k in DEFAULTS if k in data})
    except (OSError, ValueError):
        pass
    return s


def save_settings(**changes):
    s = get_settings()
    canal_mudou = "dev_channel" in changes and bool(changes["dev_channel"]) != bool(s.get("dev_channel"))
    for k, v in changes.items():
        if k in DEFAULTS:
            s[k] = bool(v) if k == "dev_channel" else v
    if canal_mudou and "last_result" not in changes:
        # resultado em cache era do outro canal: conferir de novo.
        # Desmarcar nunca faz downgrade: só volta a oferecer stable futuro.
        s["last_check"] = 0
        s["last_result"] = None
    os.makedirs(os.path.dirname(_settings_path()), exist_ok=True)
    tmp = _settings_path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(s, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _settings_path())
    # o atalho do Termux lê este arquivo para saber se pode dar git pull ao abrir
    flag = os.path.join(_data_dir(), "no_autoupdate")
    try:
        if s["auto_check"]:
            if os.path.exists(flag):
                os.remove(flag)
        else:
            open(flag, "w").close()
    except OSError:
        pass
    return s


# ---------------------------------------------------------------- tipo de instalação
def _git_remote(path):
    cfg = os.path.join(path, ".git", "config")
    try:
        with open(cfg, encoding="utf-8", errors="replace") as f:
            txt = f.read()
    except OSError:
        return ""
    m = re.search(r'\[remote "origin"\][^\[]*?url\s*=\s*(\S+)', txt)
    return m.group(1) if m else ""


def _remote_is_repo(remote, repo_name):
    """True só se o remote 'origin' for exatamente o repositório de origem
    (https/ssh do GitHub). Um remote que só *contém* o nome (ex.: um fork com o
    mesmo sufixo) não vale — o pull baixaria código de outro lugar."""
    r = (remote or "").strip().lower()
    if r.endswith(".git"):
        r = r[:-4]
    return r in ("https://github.com/" + repo_name.lower(),
                 "http://github.com/" + repo_name.lower(),
                 "git@github.com:" + repo_name.lower(),
                 "ssh://git@github.com/" + repo_name.lower())


def install_kind(app_dir=None):
    app_dir = app_dir or APP_DIR
    if getattr(sys, "frozen", False):
        return "exe"
    norm = app_dir.replace("\\", "/")
    if norm.startswith("/usr/lib/") or norm.startswith("/usr/share/"):
        return "deb"
    if os.path.isdir(os.path.join(app_dir, ".git")):
        remote = _git_remote(app_dir).lower()
        public = repo().lower()
        if os.path.isfile(os.path.join(app_dir, "publicar.ps1")) or (public not in remote):
            return "dev"
        return "git"
    if os.path.isfile(os.path.join(app_dir, "publicar.ps1")):
        return "dev"
    return "files"


KIND_LABEL = {
    "files": "instalação pelo instalador (pasta do app)",
    "git": "cópia do GitHub (git)",
    "exe": "programa .exe do Windows",
    "deb": "pacote .deb do Linux",
    "dev": "cópia de desenvolvimento",
}


# ---------------------------------------------------------------- GitHub
def _http_get(url, timeout=20, accept="application/vnd.github+json"):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read(MAX_API_BYTES + 1)
    if len(data) > MAX_API_BYTES:
        raise RuntimeError("resposta grande demais de " + url)
    return data


def _asset_for(kind, assets, version):
    names = {a.get("name", ""): a for a in assets}
    if kind == "exe":
        return next((a for n, a in names.items() if n.lower().endswith(".exe")), None)
    if kind == "deb":
        return next((a for n, a in names.items() if n.lower().endswith(".deb")), None)
    if kind == "files":
        pat = re.compile(PACKAGE_RE.format(ver=re.escape(version.lstrip("vV"))), re.I)
        return next((a for n, a in names.items() if pat.match(n)), None) or \
            next((a for n, a in names.items() if re.match(r"^biazzitech-ai-studio-.*\.zip$", n, re.I)), None)
    return None


def check(force=False, fetch=None):
    """Procura versão nova. fetch(url) -> bytes (para testes). Devolve um dicionário para a interface."""
    s = get_settings()
    kind = install_kind()
    cur = current_version()
    dev_channel = bool(s.get("dev_channel"))
    base = {"ok": True, "current": cur, "kind": kind, "kind_label": KIND_LABEL.get(kind, kind),
            "auto_check": s["auto_check"], "dev_channel": dev_channel,
            "channel": "dev" if dev_channel else "stable", "repo": repo(),
            "releases_url": "https://github.com/" + repo() + "/releases",
            "repo_url": "https://github.com/" + repo()}
    if not force:
        if not s["auto_check"]:
            return dict(base, available=False, disabled=True)
        last = s.get("last_result")
        if last and last.get("dev_channel") == dev_channel and \
                time.time() - float(s.get("last_check") or 0) < CHECK_EVERY_S:
            out = dict(base, **{k: v for k, v in last.items() if k not in base})
            out["available"] = bool(out.get("latest")) and is_newer(out["latest"], cur) \
                and out["latest"] != s["skip"] and channel_allowed(out.get("latest_channel"), dev_channel)
            out["can_apply"] = out["available"] and kind in ("files", "git", "exe", "deb") and out.get("assets_ok", False)
            return out
    fetch = fetch or (lambda u: _http_get(u))
    try:
        # lista de releases: o canal filtra. Normal = só stable (pré-release
        # fica de fora, como o antigo /releases/latest); desenvolvedor
        # (opt-in) também enxerga pré-release/não-stable. Rascunho nunca entra.
        data = json.loads(fetch("https://api.github.com/repos/" + repo() + "/releases?per_page=30").decode("utf-8"))
    except Exception as e:
        if "404" in str(e):
            data = None  # ainda não há release publicado
        else:
            return dict(base, ok=False, available=False, message="Não deu para consultar o GitHub agora: " + str(e)[:160])
    releases = data if isinstance(data, list) else ([data] if isinstance(data, dict) else [])
    rel = pick_release(releases, dev_channel)
    if not rel:
        res = {"latest": "", "notes": "", "url": base["releases_url"], "published_at": "",
               "assets_ok": False, "dev_channel": dev_channel, "latest_channel": ""}
    else:
        latest = str(rel.get("tag_name") or "").lstrip("vV")
        assets = [a for a in rel.get("assets") or [] if isinstance(a, dict)]
        has_sums = any(a.get("name") == SUMS_NAME for a in assets)
        needed = _asset_for(kind, assets, latest) if kind in ("files", "exe", "deb") else True
        res = {"latest": latest, "notes": str(rel.get("body") or "")[:20000], "url": rel.get("html_url") or "",
               "published_at": rel.get("published_at") or "", "is_prerelease": bool(rel.get("prerelease")),
               "latest_channel": release_channel(rel), "dev_channel": dev_channel,
               "assets_ok": bool(needed) and (kind in ("git", "dev") or has_sums)}
    save_settings(last_check=time.time(), last_result=res)
    out = dict(base, **res)
    out["available"] = bool(res["latest"]) and is_newer(res["latest"], cur) and res["latest"] != s["skip"] \
        and channel_allowed(res.get("latest_channel"), dev_channel)
    out["can_apply"] = out["available"] and kind in ("files", "git", "exe", "deb") and res.get("assets_ok", False)
    return out


# ---------------------------------------------------------------- download e conferência
def _set(step=None, pct=None, error=None, done=None, message=None, busy=None):
    with _lock:
        if step is not None:
            _progress["step"] = step
        if pct is not None:
            _progress["pct"] = pct
        if error is not None:
            _progress["error"] = error
        if done is not None:
            _progress["done"] = done
        if message is not None:
            _progress["message"] = message
        if busy is not None:
            _progress["busy"] = busy


def progress():
    with _lock:
        return dict(_progress)


def _download(url, dest, size_hint=0, base_pct=10, span=60):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/octet-stream"})
    h = hashlib.sha256()
    got = 0
    with urllib.request.urlopen(req, timeout=60) as r, open(dest, "wb") as f:
        total = int(r.headers.get("Content-Length") or size_hint or 0)
        if total > MAX_DOWNLOAD_BYTES:
            raise RuntimeError("arquivo grande demais para baixar (%d MB; teto %d MB)."
                               % (total // (1024 * 1024), MAX_DOWNLOAD_BYTES // (1024 * 1024)))
        while True:
            chunk = r.read(256 * 1024)
            if not chunk:
                break
            got += len(chunk)
            if got > MAX_DOWNLOAD_BYTES:
                raise RuntimeError("download passou do teto de %d MB; abortado."
                                   % (MAX_DOWNLOAD_BYTES // (1024 * 1024)))
            f.write(chunk)
            h.update(chunk)
            if total:
                _set(pct=base_pct + int(span * got / total))
    return h.hexdigest()


def parse_sums(text):
    out = {}
    for line in str(text or "").splitlines():
        m = re.match(r"^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$", line)
        if m:
            out[m.group(2).strip()] = m.group(1).lower()
    return out


def _release_assets(version, fetch=None):
    fetch = fetch or (lambda u: _http_get(u))
    rel = json.loads(fetch("https://api.github.com/repos/" + repo() + "/releases/tags/v" + version).decode("utf-8"))
    assets = [a for a in rel.get("assets") or [] if isinstance(a, dict)]
    sums_a = next((a for a in assets if a.get("name") == SUMS_NAME), None)
    if not sums_a:
        raise RuntimeError("o release não tem " + SUMS_NAME + " (sem ele não dá para conferir o download).")
    sums = parse_sums(_http_get(sums_a["browser_download_url"], accept="application/octet-stream").decode("utf-8", "replace"))
    return assets, sums


def _fetch_verified(kind, version, workdir):
    assets, sums = _release_assets(version)
    a = _asset_for(kind, assets, version)
    if not a:
        raise RuntimeError("o release não tem o arquivo para este tipo de instalação.")
    name = a["name"]
    want = sums.get(name)
    if not want:
        raise RuntimeError(name + " não aparece no " + SUMS_NAME + ".")
    dest = os.path.join(workdir, os.path.basename(name))
    _set(step="Baixando " + name, pct=10)
    got = _download(a["browser_download_url"], dest, a.get("size") or 0)
    if got != want:
        raise RuntimeError("o arquivo baixado não confere (SHA-256 diferente). Nada foi alterado.")
    return dest


# ---------------------------------------------------------------- backup e cópia (instalação por arquivos)
def _backups_dir():
    return os.path.join(_data_dir(), "backups")


def _is_inside(path, base):
    path, base = os.path.realpath(path), os.path.realpath(base)
    return path == base or path.startswith(base.rstrip(os.sep) + os.sep)


def _package_root(extracted):
    """Pasta do pacote (o zip pode ter uma pasta raiz única)."""
    entries = [e for e in os.listdir(extracted) if not e.startswith("__MACOSX")]
    if len(entries) == 1 and os.path.isdir(os.path.join(extracted, entries[0])):
        return os.path.join(extracted, entries[0])
    return extracted


def safe_extract(zip_path, dest):
    with zipfile.ZipFile(zip_path) as z:
        for info in z.infolist():
            target = os.path.join(dest, info.filename)
            if not _is_inside(target, dest):
                raise RuntimeError("pacote inválido (caminho fora da pasta): " + info.filename)
        z.extractall(dest)


SKIP_TOP = {".git", ".github", "dist", "tests", "__pycache__", ".claude"}


def _package_files(root):
    out = []
    for dirpath, dirs, files in os.walk(root):
        rel_dir = os.path.relpath(dirpath, root)
        if rel_dir == ".":
            dirs[:] = [d for d in dirs if d not in SKIP_TOP]
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for fn in files:
            if fn.endswith(".pyc"):
                continue
            out.append(os.path.normpath(os.path.join(rel_dir, fn)) if rel_dir != "." else fn)
    return out


def copy_over(pkg_root, app_dir, version_from):
    """Copia o pacote por cima do app. Antes, guarda em backups/ os arquivos que serão trocados
    (e a lista dos que serão criados, para o desfazer apagá-los). Nunca apaga arquivos do usuário."""
    files = _package_files(pkg_root)
    missing = [r for r in REQUIRED if r not in files]
    if missing:
        raise RuntimeError("pacote incompleto (faltam: " + ", ".join(missing) + ").")
    stamp = time.strftime("%Y%m%d-%H%M%S")
    bdir = os.path.join(_backups_dir(), "app-" + re.sub(r"[^\w.-]", "_", version_from) + "-" + stamp)
    os.makedirs(bdir, exist_ok=True)
    created = []
    for rel in files:
        dst = os.path.join(app_dir, rel)
        if not _is_inside(dst, app_dir):
            continue
        if os.path.isfile(dst):
            os.makedirs(os.path.dirname(os.path.join(bdir, "files", rel)), exist_ok=True)
            shutil.copy2(dst, os.path.join(bdir, "files", rel))
        else:
            created.append(rel)
    with open(os.path.join(bdir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"version": version_from, "app_dir": app_dir, "created": created, "time": stamp}, f, ensure_ascii=False)
    for rel in files:
        dst = os.path.join(app_dir, rel)
        if not _is_inside(dst, app_dir):
            continue
        os.makedirs(os.path.dirname(dst) or app_dir, exist_ok=True)
        tmp = dst + ".bt-new"
        shutil.copy2(os.path.join(pkg_root, rel), tmp)
        os.replace(tmp, dst)
    _prune_backups()
    return bdir


def _prune_backups(keep=3):
    d = _backups_dir()
    try:
        items = sorted((x for x in os.listdir(d) if x.startswith("app-")),
                       key=lambda x: os.path.getmtime(os.path.join(d, x)))
    except OSError:
        return
    for x in items[:-keep]:
        shutil.rmtree(os.path.join(d, x), ignore_errors=True)


def list_backups():
    d = _backups_dir()
    out = []
    try:
        names = os.listdir(d)
    except OSError:
        return out
    for x in names:
        mf = os.path.join(d, x, "manifest.json")
        try:
            with open(mf, encoding="utf-8") as f:
                m = json.load(f)
            out.append({"id": x, "version": m.get("version", ""), "time": m.get("time", "")})
        except (OSError, ValueError):
            continue
    return sorted(out, key=lambda b: b["time"], reverse=True)


def rollback(backup_id=None, app_dir=None):
    """Volta os arquivos do app ao backup (o mais recente, se não disser qual)."""
    app_dir = app_dir or APP_DIR
    items = list_backups()
    if not items:
        raise RuntimeError("não há backup de versão anterior.")
    pick = next((b for b in items if b["id"] == backup_id), None) if backup_id else items[0]
    if not pick:
        raise RuntimeError("backup não encontrado.")
    bdir = os.path.join(_backups_dir(), pick["id"])
    with open(os.path.join(bdir, "manifest.json"), encoding="utf-8") as f:
        m = json.load(f)
    if os.path.realpath(m.get("app_dir") or "") != os.path.realpath(app_dir):
        raise RuntimeError("este backup é de outra pasta de instalação.")
    files_root = os.path.join(bdir, "files")
    for dirpath, _dirs, files in os.walk(files_root):
        for fn in files:
            src = os.path.join(dirpath, fn)
            rel = os.path.relpath(src, files_root)
            dst = os.path.join(app_dir, rel)
            if _is_inside(dst, app_dir):
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(src, dst)
    for rel in m.get("created") or []:
        dst = os.path.join(app_dir, rel)
        if _is_inside(dst, app_dir) and os.path.isfile(dst):
            try:
                os.remove(dst)
            except OSError:
                pass
    shutil.rmtree(bdir, ignore_errors=True)
    return pick


# ---------------------------------------------------------------- aplicar
def cleanup_old_exe():
    """Na abertura do .exe novo: guarda o .exe anterior em backups/ (só o último)."""
    if not getattr(sys, "frozen", False):
        return
    old = sys.executable + ".old"
    if os.path.isfile(old):
        try:
            os.makedirs(_backups_dir(), exist_ok=True)
            shutil.move(old, os.path.join(_backups_dir(), "anterior.exe"))
        except OSError:
            pass


def _apply_worker(version, restart):
    kind = install_kind()
    work = tempfile.mkdtemp(prefix="bt_upd_")
    try:
        if kind == "git":
            import subprocess
            # o remote precisa ser exatamente o repositório oficial: um clone com
            # origin apontado para outro lugar puxaria código de terceiros
            remote = _git_remote(APP_DIR)
            if not _remote_is_repo(remote, repo()):
                raise RuntimeError("o remote 'origin' deste clone não é o repositório "
                                   "oficial (%s); atualização por git recusada." % repo())
            _set(step="Baixando com git pull", pct=30)
            p = subprocess.run(["git", "-C", APP_DIR, "pull", "--ff-only"], stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, timeout=300)
            if p.returncode != 0:
                raise RuntimeError("git pull falhou: " + p.stderr.decode("utf-8", "replace").strip()[-300:])
            _set(step="Pronto. Reiniciando…", pct=100, done=True, message="Atualizado com git pull.")
            restart()
        elif kind == "files":
            pkg = _fetch_verified("files", version, work)
            _set(step="Conferido (SHA-256). Extraindo", pct=75)
            ext = os.path.join(work, "pacote")
            os.makedirs(ext)
            safe_extract(pkg, ext)
            root = _package_root(ext)
            _set(step="Guardando backup e copiando os arquivos", pct=85)
            bdir = copy_over(root, APP_DIR, current_version())
            _set(step="Pronto. Reiniciando…", pct=100, done=True,
                 message="Atualizado para a versão " + version + ". Backup em " + bdir)
            restart()
        elif kind == "exe":
            new_exe = _fetch_verified("exe", version, work)
            _set(step="Conferido (SHA-256). Trocando o programa", pct=85)
            exe = sys.executable
            staged = exe + ".new"
            shutil.copy2(new_exe, staged)
            old = exe + ".old"
            if os.path.exists(old):
                os.remove(old)
            os.replace(exe, old)          # o Windows deixa renomear o .exe em uso
            try:
                os.replace(staged, exe)
            except OSError:
                os.replace(old, exe)      # devolve o original se a troca falhar
                raise
            _set(step="Pronto. Reiniciando…", pct=100, done=True, message="Atualizado para a versão " + version + ".")
            restart()
        elif kind == "deb":
            deb = _fetch_verified("deb", version, work)
            dl = os.path.join(os.path.expanduser("~"), "Downloads")
            os.makedirs(dl, exist_ok=True)
            final = os.path.join(dl, os.path.basename(deb))
            shutil.move(deb, final)
            _set(step="Baixado e conferido", pct=100, done=True,
                 message="Pacote conferido em " + final + ". Para instalar (pede a senha de administrador): "
                         "sudo apt install " + final.replace(" ", "\\ "))
        else:
            raise RuntimeError("esta é uma cópia de desenvolvimento: atualize pelo git.")
    except Exception as e:
        _set(error=str(e)[:400], step="Falhou", done=True)
    finally:
        _set(busy=False)
        shutil.rmtree(work, ignore_errors=True)


def apply(version, restart):
    """Começa a atualização em segundo plano. restart() é chamado no fim (reinicia o servidor)."""
    with _lock:
        if _progress["busy"]:
            raise RuntimeError("uma atualização já está em andamento.")
        _progress.update({"busy": True, "step": "Preparando", "pct": 2, "error": "", "done": False, "message": ""})
    version = str(version or "").lstrip("vV")
    if not re.match(r"^[0-9][\w.\-]*$", version):
        _set(busy=False)
        raise ValueError("versão inválida.")
    threading.Thread(target=_apply_worker, args=(version, restart), daemon=True).start()

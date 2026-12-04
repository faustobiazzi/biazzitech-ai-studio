#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Abrir projetos do Studio com duplo clique (.btpic, .bt3d, .btvideo, .btdoc).

- Windows: registra as extensões para o usuário atual (HKCU, sem pedir administrador),
  apontando para o .exe (ou para o pythonw + biazzitech_studio.py na instalação por script).
- Linux (.deb): MIME_XML e MIME_TYPES vão no pacote (veja build_deb.py).
- O lançador entrega o caminho ao servidor (register), que devolve um código de uso único;
  o navegador abre /?abrir=CÓDIGO e a página busca o conteúdo (take) e abre no editor certo.
"""

import os
import sys
import time
import secrets
import threading

# extensão -> (editor da página, descrição, tipo MIME)
EXTS = {
    ".btpic": ("image", "Projeto de imagem do BiazziTech Studio", "application/x-biazzitech-btpic"),
    ".bt3d": ("model3d", "Modelo 3D do BiazziTech Studio", "application/x-biazzitech-bt3d"),
    ".btvideo": ("video", "Animação do BiazziTech Studio", "application/x-biazzitech-btvideo"),
    ".btdoc": ("doc", "Documento do BiazziTech Studio (texto + capa)", "application/x-biazzitech-btdoc"),
}
MAX_BYTES = 300 * 1024 * 1024
TTL_S = 15 * 60

_LOCK = threading.Lock()
_PENDING = {}   # código -> {"path", "kind", "t"}


def kind_of(path):
    ext = os.path.splitext(str(path or ""))[1].lower()
    return EXTS[ext][0] if ext in EXTS else None


def register(path):
    """Guarda um arquivo para a página abrir. Devolve o código de uso único."""
    path = os.path.abspath(str(path or ""))
    kind = kind_of(path)
    if not kind:
        raise ValueError("Tipo de arquivo não suportado (use .btpic, .bt3d, .btvideo ou .btdoc).")
    if not os.path.isfile(path):
        raise ValueError("Arquivo não encontrado: " + path)
    if os.path.getsize(path) > MAX_BYTES:
        raise ValueError("Arquivo grande demais para abrir por aqui.")
    token = secrets.token_hex(16)
    now = time.time()
    with _LOCK:
        for k in [k for k, v in _PENDING.items() if now - v["t"] > TTL_S]:
            _PENDING.pop(k, None)
        _PENDING[token] = {"path": path, "kind": kind, "t": now}
    return token


def take(token):
    """Lê e entrega o arquivo de um código (uma vez só)."""
    with _LOCK:
        item = _PENDING.pop(str(token or ""), None)
    if not item or time.time() - item["t"] > TTL_S:
        raise ValueError("Pedido de abertura expirou ou já foi usado.")
    with open(item["path"], "rb") as f:
        raw = f.read()
    out = {"name": os.path.basename(item["path"]), "kind": item["kind"], "path": item["path"]}
    if item["kind"] == "doc":   # .btdoc é zip: vai em base64
        import base64
        out["data_b64"] = base64.b64encode(raw).decode("ascii")
    else:
        out["text"] = raw.decode("utf-8-sig", errors="replace")
    return out


# ------------------------------------------------------------------ Windows
PROGID = "BiazziTech.Studio{}"   # BiazziTech.Studio.btpic ...


def launch_command():
    """Comando que o Windows roda no duplo clique ("%1" = arquivo)."""
    if getattr(sys, "frozen", False):
        return '"{}" "%1"'.format(sys.executable)
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "biazzitech_studio.py")
    exe = sys.executable
    c = os.path.join(os.path.dirname(exe), "python.exe")
    if os.path.basename(exe).lower() == "pythonw.exe" and os.path.isfile(c):
        exe = c   # com janela, como o atalho: fechar a janela desliga o servidor
    return '"{}" "{}" "%1"'.format(exe, script)


def _icon():
    if getattr(sys, "frozen", False):
        return '"{}",0'.format(sys.executable)
    return None


def windows_registered(cmd=None):
    """True se as três extensões já apontam para este comando."""
    if os.name != "nt":
        return False
    import winreg
    cmd = cmd or launch_command()
    try:
        for ext in EXTS:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                                r"Software\Classes\{}\shell\open\command".format(PROGID.format(ext))) as k:
                if winreg.QueryValueEx(k, "")[0] != cmd:
                    return False
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\{}".format(ext)) as k:
                if winreg.QueryValueEx(k, "")[0] != PROGID.format(ext):
                    return False
        return True
    except OSError:
        return False


def register_windows(cmd=None):
    """Associa as extensões ao Studio (só para este usuário). Devolve True se mudou algo."""
    if os.name != "nt":
        return False
    import winreg
    cmd = cmd or launch_command()
    if windows_registered(cmd):
        return False
    icon = _icon()
    base = r"Software\Classes"
    for ext, (_, desc, mime) in EXTS.items():
        pid = PROGID.format(ext)
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + "\\" + ext) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, pid)
            winreg.SetValueEx(k, "Content Type", 0, winreg.REG_SZ, mime)
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + "\\" + ext + r"\OpenWithProgids") as k:
            winreg.SetValueEx(k, pid, 0, winreg.REG_NONE, b"")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + "\\" + pid) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, desc)
        if icon:
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + "\\" + pid + r"\DefaultIcon") as k:
                winreg.SetValueEx(k, "", 0, winreg.REG_SZ, icon)
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + "\\" + pid + r"\shell\open") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "Abrir no BiazziTech Studio")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + "\\" + pid + r"\shell\open\command") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, cmd)
    try:   # avisa o Explorer para trocar os ícones na hora
        import ctypes
        ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)
    except Exception:
        pass
    return True


def unregister_windows():
    if os.name != "nt":
        return
    import winreg

    def _del_tree(root, sub):
        try:
            with winreg.OpenKey(root, sub) as k:
                while True:
                    try:
                        child = winreg.EnumKey(k, 0)
                    except OSError:
                        break
                    _del_tree(root, sub + "\\" + child)
            winreg.DeleteKey(root, sub)
        except OSError:
            pass

    for ext in EXTS:
        _del_tree(winreg.HKEY_CURRENT_USER, r"Software\Classes\{}".format(PROGID.format(ext)))
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\{}".format(ext)) as k:
                if winreg.QueryValueEx(k, "")[0] == PROGID.format(ext):
                    _del_tree(winreg.HKEY_CURRENT_USER, r"Software\Classes\{}".format(ext))
        except OSError:
            pass


def launcher_token_path():
    """Arquivo com o segredo do lançador, na pasta de dados do app."""
    try:
        import provider_router
        return os.path.join(provider_router.data_dir(), "launcher_token")
    except Exception:
        return os.path.join(os.path.expanduser("~"), ".biazzitech", "launcher_token")


def launcher_token():
    """Segredo que o servidor gerou ao subir. None se o servidor (ainda) não
    escreveu — ex.: servidor de versão antiga rodando."""
    try:
        with open(launcher_token_path(), encoding="utf-8") as f:
            tok = f.read().strip()
        return tok if len(tok) >= 32 else None
    except OSError:
        return None


def write_launcher_token(token):
    """Grava o segredo do lançador com permissão só do usuário (best-effort no Windows)."""
    path = launcher_token_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, (token + "\n").encode("utf-8"))
    finally:
        os.close(fd)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def disabled_flag():
    try:
        import provider_router
        return os.path.join(provider_router.data_dir(), "no_fileassoc")
    except Exception:
        return os.path.join(os.path.expanduser("~"), ".biazzitech", "no_fileassoc")


def ensure_registered():
    """Chamado pelo lançador: registra no Windows, a não ser que o usuário tenha desligado."""
    if os.name != "nt" or os.path.exists(disabled_flag()):
        return False
    if not getattr(sys, "frozen", False):
        try:   # cópia de desenvolvimento não toma conta dos arquivos
            import auto_update
            if auto_update.install_kind() == "dev":
                return False
        except Exception:
            pass
    try:
        return register_windows()
    except OSError:
        return False


# ------------------------------------------------------------------ Linux
MIME_TYPES = ";".join(m for _, _, m in EXTS.values())
MIME_XML = """<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
""" + "".join(
    '  <mime-type type="{m}">\n    <comment>{d}</comment>\n    <glob pattern="*{e}"/>\n  </mime-type>\n'.format(m=m, d=d, e=e)
    for e, (_, d, m) in EXTS.items()) + "</mime-info>\n"

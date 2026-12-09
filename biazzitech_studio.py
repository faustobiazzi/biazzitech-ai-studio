#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
BiazziTech Studio — lançador stand-alone (não precisa do Antigravity).

- Sobe o servidor local (painel + proxy OpenAI) em http://localhost:9090 e abre o navegador.
- Se o servidor já estiver rodando (ex.: Sidecar do Antigravity), só abre o navegador.
- Funciona como script (python biazzitech_studio.py) ou empacotado em .exe (PyInstaller).

Opções:
  --port N        porta (padrão 9090)
  --no-browser    não abre o navegador (útil para iniciar junto com o Windows)
  ARQUIVO         .btpic, .btmask, .bt3d, .btvideo ou .btdoc: abre direto no editor (duplo clique)
"""

import os
import sys
import json
import time
import argparse
import shutil
import subprocess
import threading
import webbrowser
import urllib.request

APP_DIR = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, APP_DIR)


def server_ok(port, timeout=1.5):
    """True se já há um BiazziTech Studio respondendo nessa porta."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/healthz", timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8")).get("status") == "ok"
    except Exception:
        return False


def port_busy(port):
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def _app_window_enabled():
    try:
        import conversations
        return bool(conversations.get_prefs("__global__").get("app_window"))
    except Exception:
        return False


def _find_chromium_app_browser():
    if os.name == "nt":
        roots = [
            os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
            os.environ.get("PROGRAMFILES", r"C:\Program Files"),
            os.environ.get("LOCALAPPDATA", ""),
        ]
        rels = [
            r"Microsoft\Edge\Application\msedge.exe",
            r"Google\Chrome\Application\chrome.exe",
            r"BraveSoftware\Brave-Browser\Application\brave.exe",
            r"Chromium\Application\chrome.exe",
        ]
        for rt in roots:
            if not rt:
                continue
            for rel in rels:
                cand = os.path.join(rt, rel)
                if os.path.isfile(cand):
                    return cand
    for name in ("msedge", "microsoft-edge", "google-chrome", "chrome", "chromium", "chromium-browser", "brave", "brave-browser"):
        found = shutil.which(name)
        if found:
            return found
    return None


def open_studio_url(url, force_app=False):
    if force_app or _app_window_enabled():
        exe = _find_chromium_app_browser()
        if exe:
            try:
                import provider_router as router
                prof = os.path.join(router.data_dir(), "app_browser_profile")
                os.makedirs(prof, exist_ok=True)
                subprocess.Popen(
                    [exe, f"--app={url}", f"--user-data-dir={prof}", "--no-first-run", "--no-default-browser-check"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
                return
            except Exception:
                pass
    webbrowser.open(url)


def open_when_ready(port, url, force_app=False):
    for _ in range(40):
        if server_ok(port, 0.5):
            open_studio_url(url, force_app=force_app)
            return
        time.sleep(0.25)


def register_remote(port, path):
    """Servidor já aberto: entrega o arquivo a ele e recebe o código para a página.
    Autentica com o segredo que o servidor escreveu ao subir (file_assoc.launcher_token);
    o cabeçalho antigo X-BT-Launcher: 1 vai junto só para o servidor de versão antiga
    ainda aceitar — o servidor novo ignora ele e exige o segredo."""
    data = json.dumps({"path": os.path.abspath(path)}).encode("utf-8")
    headers = {"Content-Type": "application/json", "X-BT-Launcher": "1"}
    try:
        import file_assoc
        tok = file_assoc.launcher_token()
        for _ in range(20):  # o servidor pode ainda estar escrevendo o segredo
            if tok:
                break
            time.sleep(0.1)
            tok = file_assoc.launcher_token()
        if tok:
            headers["X-BT-Launcher-Token"] = tok
    except Exception:
        pass
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/launch/register", data=data,
                                 headers=headers)
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.loads(r.read().decode("utf-8")).get("token")


def show_error(msg):
    print("[BiazziTech] " + msg)
    if os.name == "nt" and getattr(sys, "frozen", False):
        try:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, msg, "BiazziTech Studio", 0x30)
        except Exception:
            pass


def main():
    ap = argparse.ArgumentParser(description="BiazziTech Studio (stand-alone)")
    ap.add_argument("--port", type=int, default=None, help="padrão: a porta escolhida na instalação (config.json)")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--app", action="store_true", help="abre em janela dedicada isolada (Edge/Chrome --app)")
    ap.add_argument("arquivos", nargs="*", help=".btpic, .btmask, .bt3d, .btvideo ou .btdoc para abrir no editor")
    args = ap.parse_args()
    if not args.port:
        import access_control
        args.port = int(access_control.get_config().get("port") or 9090)
    url = f"http://localhost:{args.port}"
    try:   # duplo clique nos arquivos do Studio abre no editor certo (Windows, só este usuário)
        import file_assoc
        file_assoc.ensure_registered()
    except Exception:
        pass

    if server_ok(args.port):
        print(f"[BiazziTech] Já está rodando em {url}")
        opened = False
        for f in args.arquivos:
            try:
                tok = register_remote(args.port, f)
                open_studio_url(f"{url}/?abrir={tok}", force_app=args.app)
                opened = True
            except Exception as e:
                show_error(f"Não consegui abrir {f}: {e}")
        if not args.no_browser and not opened:
            open_studio_url(url, force_app=args.app)
        return 0
    if port_busy(args.port):
        print(f"[BiazziTech] A porta {args.port} está ocupada por outro programa. Use --port OUTRA_PORTA.")
        return 1

    # Em modo stand-alone não há Sidecar: garante que o servidor use a porta pedida
    os.environ.pop("ANTIGRAVITY_SIDECAR_WEB_PORT", None)
    import studio_server

    first = url
    if args.arquivos:
        import file_assoc
        for i, f in enumerate(args.arquivos):
            try:
                tok = file_assoc.register(f)
            except ValueError as e:
                show_error(str(e))
                continue
            target = f"{url}/?abrir={tok}"
            if first == url:
                first = target
            else:   # os demais abrem em outras abas, depois da primeira
                threading.Thread(target=open_when_ready, args=(args.port, target, args.app), daemon=True).start()
    if not args.no_browser or first != url:
        threading.Thread(target=open_when_ready, args=(args.port, first, args.app), daemon=True).start()
    print(f"[BiazziTech] Painel em {url}  (feche esta janela para desligar)")
    try:  # .exe lite (sem pypdf): avisa na primeira execução como pegar a versão completa
        import doc_extract
        if doc_extract.is_lite():
            print("[BiazziTech] Versao lite (sem pypdf): PDF em modo basico. Versao completa: " + doc_extract.RELEASES_URL)
    except Exception:
        pass
    studio_server.run_proxy(args.port)
    return 0


if __name__ == "__main__":
    sys.exit(main())

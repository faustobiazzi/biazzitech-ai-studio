#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Validação do ``output_path`` das ferramentas de imagem do MCP (``studio_mcp.py``).

O QUE O ANTIGRAVITY USA HOJE (levantado no código, no plugin e na documentação):
- O MCP é registrado pelo ``instalar_motores.ps1`` sem ``cwd`` e sem nenhum
  destino configurado (``plugin_antigravity/`` não define onde as imagens vão);
  nenhum código, doc ou plugin do repositório confirma um destino legítimo
  fora do padrão abaixo. O que existe hoje é:
  (a) ``output_path`` omitido -> os geradores salvam um nome simples
      (``generated_<modelo>_<ts>.png`` / ``pixai_gen_<ts>.png``) no diretório
      de trabalho do servidor MCP — que depende de como o Antigravity o lança;
  (b) ``output_path`` informado pelo modelo -> escrito literalmente, sem
      nenhuma checagem (era possível ``../../.env``, caminho absoluto
      arbitrário ou sobrescrita de código/config com bytes de imagem).
- Um destino legítimo que NÃO conseguimos confirmar no código é, por exemplo,
  salvar direto na pasta de um projeto Godot fora da pasta de dados. Isso NÃO
  é bloqueado silenciosamente: ele é rejeitado com uma mensagem que diz onde
  pode salvar e como liberar a pasta (``BIAZZITECH_MCP_OUTPUT_DIRS``).

REGRAS (só stdlib, sem quebrar a integração):
- Sem ``output_path``: a imagem vai para ``<data>/imagens/<nome-padrão>`` —
  a galeria do painel — e o caminho final volta na resposta da ferramenta,
  então o modelo/usuário sempre sabe onde ela foi parar.
- Nome simples (sem pasta): também vai para ``<data>/imagens/``.
- Caminho relativo com pastas: interpretado a partir da pasta de dados
  (ex.: ``imagens/x.png`` -> ``<data>/imagens/x.png``).
- Caminho absoluto: só dentro das pastas permitidas.
- Pastas permitidas: a pasta de dados (cobre ``imagens/`` e ``projetos/``),
  a pasta de cada projeto/universo e as pastas vinculadas a eles (mesmo
  externas, ex.: pasta de um projeto Godot vinculada ao universo), e as
  pastas extras de ``BIAZZITECH_MCP_OUTPUT_DIRS`` (separadas por
  ``os.pathsep``).
- Rejeitado: ``..`` que escape das pastas permitidas, absoluto fora delas,
  nomes de credencial/config (mesma lista do ``project_store.py``: ``.env``,
  ``users.json``, ``*.key``/``*.pem``/``*.p12``/``*.pfx``...) e qualquer
  extensão que não seja de imagem (``.png``/``.jpg``/``.jpeg``/``.webp``).
  A CLI local (``free_image_gen.py``/``pixai_gen.py`` com ``--output``) NÃO
  passa por aqui: quem digita no próprio PC continua podendo salvar onde
  quiser; a validação é só na entrada do MCP, que é controlada pelo modelo.
"""

import os

import provider_router as router

# Extensões que os geradores de imagem realmente produzem.
IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".webp")

# Mesma lista do project_store.py: nada de credencial/config sai ou entra
# por aqui, nem que a extensão passe.
BLOCKED_NAMES = {
    ".env", "users.json", "launcher_token", "router_state.json",
    "_preferencias.json", "id_rsa", "id_ed25519",
}
BLOCKED_SUFFIXES = (".key", ".pem", ".p12", ".pfx")

# Pastas extras que o usuário libera explicitamente (ex.: a pasta de um
# projeto Godot fora da pasta de dados). Caminhos absolutos, separados por
# os.pathsep (``;`` no Windows, ``:`` no Linux/Mac).
EXTRA_DIRS_ENV = "BIAZZITECH_MCP_OUTPUT_DIRS"


def images_dir():
    """Onde as imagens do MCP caem por padrão: a galeria do painel."""
    return os.path.join(router.data_dir(), "imagens")


def _inside(root, path):
    """True se path está dentro de root (mesmo drive/pasta). Nunca levanta."""
    try:
        root = os.path.realpath(root)
        path = os.path.realpath(path)
        return os.path.commonpath([root, path]) == root
    except ValueError:
        return False


def _universe_roots():
    """Pastas dos projetos/universos + pastas vinculadas a eles.

    Best-effort e silencioso: se o arquivo de universos não existir ou
    estiver corrompido, devolve só o que conseguiu ler (nunca levanta).
    """
    roots = []
    try:
        import lore_universe
        for u in lore_universe.list_universes(is_admin=True):
            pdir = (u.get("project_dir") or "").strip()
            if pdir and os.path.isdir(pdir):
                roots.append(pdir)
            for raw in list(u.get("linked_paths") or []):
                _add_linked_root(roots, pdir, raw)
            for w in (u.get("works") or []):
                for raw in list(w.get("linked_paths") or []):
                    _add_linked_root(roots, pdir, raw)
    except Exception:
        pass
    return roots


def _add_linked_root(roots, project_dir, raw):
    """Uma pasta vinculada vira raiz permitida (a pasta em si, ou a pasta que
    contém o arquivo vinculado). Caminhos relativos resolvem a partir da
    pasta do projeto; absolutos, como estão."""
    try:
        raw = (raw or "").strip()
        if not raw:
            return
        p = raw if os.path.isabs(raw) else os.path.join(project_dir, raw) if project_dir else raw
        p = os.path.abspath(p)
        if os.path.isdir(p):
            roots.append(p)
        elif os.path.isfile(p):
            roots.append(os.path.dirname(p))
    except Exception:
        pass


def _extra_roots():
    roots = []
    for raw in (os.environ.get(EXTRA_DIRS_ENV) or "").split(os.pathsep):
        raw = (raw or "").strip().strip("\"'")
        if raw and os.path.isabs(raw):
            roots.append(os.path.abspath(raw))
    return roots


def allowed_roots():
    """Todas as raízes onde o MCP pode escrever imagens."""
    roots = [os.path.abspath(router.data_dir())]
    roots.extend(_universe_roots())
    roots.extend(_extra_roots())
    # Sem duplicatas, mantendo a ordem.
    out = []
    for r in roots:
        if r not in out:
            out.append(r)
    return out


def allowed_roots_description():
    """Texto curto com os destinos permitidos (vai na mensagem de erro)."""
    roots = allowed_roots()
    shown = [roots[0]] + [r for r in roots[1:] if r != roots[0]]
    return ", ".join(shown)


def resolve_mcp_output_path(output_path, default_name):
    """Resolve e valida o ``output_path`` de uma ferramenta MCP de imagem.

    Devolve o caminho absoluto onde a imagem pode ser escrita. Levanta
    ``ValueError`` com mensagem explicativa quando o destino não é permitido
    (o chamador devolve a mensagem como erro da ferramenta, sem escrever nada).
    """
    raw = (output_path or "").strip()
    if not raw:
        return os.path.join(images_dir(), default_name)
    if "\x00" in raw:
        raise ValueError("output_path inválido (caractere nulo).")
    # O servidor roda no Windows, mas os testes rodam no Linux: trata a
    # barra invertida como separador nos dois, para o ``..\\..\\`` não
    # passar como nome simples fora do Windows.
    raw = raw.replace("\\", "/")
    name = os.path.basename(raw)
    low = name.lower()
    if (low in BLOCKED_NAMES or low.startswith(".env")
            or low.endswith(BLOCKED_SUFFIXES)):
        raise ValueError(
            f"output_path rejeitado: '{name}' é nome de credencial/configuração, "
            "não de imagem.")
    if os.path.splitext(low)[1] not in IMAGE_EXTENSIONS:
        raise ValueError(
            f"output_path rejeitado: '{name}' não termina em imagem "
            "(.png/.jpg/.jpeg/.webp).")
    if os.path.isabs(raw):
        cand = os.path.abspath(raw)
    elif os.path.dirname(raw):
        # Relativo com pastas: a partir da pasta de dados (ex.: imagens/x.png).
        cand = os.path.abspath(os.path.join(router.data_dir(), raw))
    else:
        cand = os.path.join(images_dir(), name)
    roots = allowed_roots()
    if not any(_inside(r, cand) for r in roots):
        raise ValueError(
            "output_path fora das pastas permitidas. Destinos aceitos: "
            f"{allowed_roots_description()}. Para liberar outra pasta "
            f"(ex.: um projeto Godot), defina {EXTRA_DIRS_ENV} com o caminho "
            "dela (vários, separados por '" + os.pathsep + "').")
    if os.path.isdir(cand):
        raise ValueError(f"output_path rejeitado: '{raw}' é uma pasta, não um arquivo.")
    return cand

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Projeto de imagem .btpic v2 (stdlib-only, funções puras).

v1: {"format": "biazzitech-pic-v1", "w", "h", "layers": [...]} — uma página só.
v2: {"format": "biazzitech-pic-v2", "version": 2, "pages": [{w, h, paper, dpi,
bleed, marks, layout_id, alt_text?, alt_panels?, layers}]} — multi-página,
com papel/DPI/sangria/marcações por página e texto alternativo opcional
por página (alt_text, descrição para leitor de tela; alt_panels, lista
opcional [{text, poly normalizado}] com a descrição de cada quadro
conhecido — alt_text guarda a composição em ordem de leitura; ausente
ou vazio = sem descrição, arquivo antigo abre igual). A camada de marcações
é só referência (isRef no editor): nunca vai para o PDF exportado nem
para o canvas — ver validate_btpic().
"""

# mm é o mestre; px = mm/25.4 x DPI. Tabela mínima local (espelho de
# doc_editor.PAPER_PRESETS, que é a canônica).
_PAPER_MM = {"A3": (297, 420), "A4": (210, 297), "A5": (148, 210), "Oficio": (216, 330)}
FORMAT_V1 = "biazzitech-pic-v1"
FORMAT_V2 = "biazzitech-pic-v2"
SAFE_MARGIN_MM = 10       # Caixa de Desenho: recuo do texto/balões a partir do corte
NUMBERING_W_MM = 30       # área de numeração "Página X de Y" (só o miolo)
NUMBERING_H_MM = 10
NUMBERING_BOTTOM_MM = 5   # base da numeração acima do corte inferior


def mm_to_px(mm, dpi):
    return int(round(float(mm) / 25.4 * float(dpi)))


def _paper_mm(paper):
    try:
        import doc_editor

        return doc_editor.PAPER_PRESETS[paper]
    except Exception:
        return _PAPER_MM[paper]


def _default_bleed():
    return {"enabled": False, "mm": 0}


def _default_marks():
    return {"enabled": False, "include_in_proof": False}


CUSTOM_COLORS_MAX = 60

ALT_TEXT_MAX = 20000
ALT_PANEL_TEXT_MAX = 5000
ALT_PANELS_MAX = 64


def normalize_custom_colors(value):
    """Paleta personalizada do documento (custom_colors): lista de
    #rrggbb minúsculos, sem duplicar, até CUSTOM_COLORS_MAX.

    Campo opcional do .btpic (v1 e v2) e do .btvideo: as cores que o
    autor definiu viajam no arquivo do projeto e voltam ao reabrir.
    Ausente/inválido vira [] (quem serializa omite a chave; arquivo
    antigo sem a chave abre igual). Espelho de ui/color_picker.js.
    """
    import re

    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        if not isinstance(item, str):
            continue
        hexv = item.strip().lower()
        if re.fullmatch(r"#[0-9a-f]{3}", hexv):
            hexv = "#" + "".join(c * 2 for c in hexv[1:])
        if re.fullmatch(r"#[0-9a-f]{6}", hexv) and hexv not in out:
            out.append(hexv)
        if len(out) >= CUSTOM_COLORS_MAX:
            break
    return out


def normalize_alt_text(value):
    """Texto alternativo de uma página, normalizado: string sem espaços
    nas pontas; qualquer outra coisa (None, número, lista) vira "".

    É o campo opcional alt_text do .btpic v2 (descrição da página para
    leitor de tela, escrita pelo autor). Ausente/vazio = sem descrição:
    quem serializa omite a chave, e arquivo antigo sem a chave abre igual.
    """
    if not isinstance(value, str):
        return ""
    return value.strip()[:ALT_TEXT_MAX]


def normalize_alt_panels(value):
    """Descrições por quadro, normalizadas: lista de {text, poly}.

    poly é o polígono do quadro normalizado (0..1) ou None. Aceita
    também strings soltas (vira {text, poly: None}). Vazios no fim são
    cortados; sem nenhum texto, devolve [] (quem serializa omite a
    chave alt_panels e arquivo antigo sem a chave abre igual).
    """
    if not isinstance(value, list):
        return []
    out = []
    for item in value[:ALT_PANELS_MAX]:
        if isinstance(item, str):
            out.append({"text": normalize_alt_text(item)[:ALT_PANEL_TEXT_MAX],
                        "poly": None})
            continue
        if not isinstance(item, dict):
            out.append({"text": "", "poly": None})
            continue
        poly = None
        raw_poly = item.get("poly")
        if isinstance(raw_poly, list):
            pts = []
            for pt in raw_poly:
                if (isinstance(pt, (list, tuple)) and len(pt) >= 2
                        and isinstance(pt[0], (int, float))
                        and isinstance(pt[1], (int, float))):
                    pts.append([round(float(pt[0]), 4), round(float(pt[1]), 4)])
            if len(pts) >= 3:
                poly = pts
        out.append({"text": normalize_alt_text(item.get("text"))[:ALT_PANEL_TEXT_MAX],
                    "poly": poly})
    while out and not out[-1]["text"]:
        out.pop()
    return out if any(x["text"] for x in out) else []


def wrap_v1_to_v2(doc_v1):
    """Converte um .btpic v1 (página única) para v2, preservando w/h/layers/panelPoly.

    As camadas vão intactas (inclusive panelPoly por camada); a página ganha
    paper 'custom', dpi None, sangria e marcas desligadas e layout_id None.
    Não valida: use validate_btpic() no resultado se precisar.
    """
    doc_v1 = doc_v1 if isinstance(doc_v1, dict) else {}
    layers = doc_v1.get("layers")
    page = {
        "w": int(doc_v1.get("w") or 0),
        "h": int(doc_v1.get("h") or 0),
        "paper": "custom",
        "dpi": None,
        "bleed": _default_bleed(),
        "marks": _default_marks(),
        "layout_id": None,
        "layers": [dict(l) if isinstance(l, dict) else l for l in (layers if isinstance(layers, list) else [])],
    }
    alt = normalize_alt_text(doc_v1.get("alt_text"))
    if alt:
        page["alt_text"] = alt
    panels = normalize_alt_panels(doc_v1.get("alt_panels"))
    if panels:
        page["alt_panels"] = panels
    out = {"format": FORMAT_V2, "version": 2, "pages": [page]}
    colors = normalize_custom_colors(doc_v1.get("custom_colors"))
    if colors:
        out["custom_colors"] = colors
    for key in ("title", "name", "created_at", "updated_at"):
        if doc_v1.get(key) is not None:
            out[key] = doc_v1[key]
    return out


def _validate_page(page, i):
    if not isinstance(page, dict):
        return f"página {i + 1}: não é um objeto"
    w, h = page.get("w"), page.get("h")
    if not isinstance(w, int) or not isinstance(h, int) or w <= 0 or h <= 0:
        return f"página {i + 1}: w/h inválidos ({w!r}x{h!r})"
    if not isinstance(page.get("layers"), list):
        return f"página {i + 1}: layers ausente"
    paper = page.get("paper")
    if paper is not None and paper != "custom" and paper not in _PAPER_MM:
        return f"página {i + 1}: paper desconhecido ({paper!r})"
    dpi = page.get("dpi")
    if dpi is not None and (not isinstance(dpi, (int, float)) or dpi <= 0):
        return f"página {i + 1}: dpi inválido ({dpi!r})"
    bleed = page.get("bleed") or {}
    if not isinstance(bleed, dict):
        return f"página {i + 1}: bleed inválido"
    mm = bleed.get("mm", 0)
    if not isinstance(mm, (int, float)) or mm < 0 or mm > 10:
        return f"página {i + 1}: bleed.mm fora de 0..10 ({mm!r})"
    marks = page.get("marks") or {}
    if not isinstance(marks, dict):
        return f"página {i + 1}: marks inválido"
    alert = page.get("is_alert")
    if alert is not None and not isinstance(alert, bool):
        return f"página {i + 1}: is_alert inválido ({alert!r})"
    for flag in ("is_cover_front", "is_cover_back", "is_spine"):
        val = page.get(flag)
        if val is not None and not isinstance(val, bool):
            return f"página {i + 1}: {flag} inválido ({val!r})"
    alt = page.get("alt_text")
    if alt is not None and (not isinstance(alt, str) or len(alt) > ALT_TEXT_MAX):
        return f"página {i + 1}: alt_text inválido (esperado texto de até {ALT_TEXT_MAX} caracteres)"
    panels = page.get("alt_panels")
    if panels is not None:
        if not isinstance(panels, list) or len(panels) > ALT_PANELS_MAX:
            return f"página {i + 1}: alt_panels inválido (esperado lista de até {ALT_PANELS_MAX} quadros)"
        for j, item in enumerate(panels):
            if isinstance(item, str):
                if len(item) > ALT_PANEL_TEXT_MAX:
                    return f"página {i + 1}: alt_panels[{j}] longo demais"
                continue
            if not isinstance(item, dict):
                return f"página {i + 1}: alt_panels[{j}] inválido"
            text = item.get("text")
            if text is not None and (not isinstance(text, str)
                                     or len(text) > ALT_PANEL_TEXT_MAX):
                return f"página {i + 1}: alt_panels[{j}].text inválido"
            poly = item.get("poly")
            if poly is not None:
                if not isinstance(poly, list) or len(poly) < 3:
                    return f"página {i + 1}: alt_panels[{j}].poly inválido"
                for pt in poly:
                    if not (isinstance(pt, (list, tuple)) and len(pt) >= 2
                            and isinstance(pt[0], (int, float))
                            and isinstance(pt[1], (int, float))):
                        return f"página {i + 1}: alt_panels[{j}].poly inválido"
    return ""


def _validate_custom_colors(doc):
    colors = doc.get("custom_colors")
    if colors is None:
        return ""
    if not isinstance(colors, list) or len(colors) > CUSTOM_COLORS_MAX:
        return f"custom_colors inválido (esperado lista de até {CUSTOM_COLORS_MAX} cores)"
    if normalize_custom_colors(colors) != [str(c).strip().lower() for c in colors]:
        return "custom_colors inválido (esperado #rrggbb sem duplicar)"
    return ""


def validate_btpic(doc):
    """Valida um .btpic v1 ou v2. Devolve (ok, erro): ok True, erro "" | ok False, erro msg.

    v2 exige pages não vazio; cada página exige w/h/layers e bleed/marks coerentes.
    Metadados desconhecidos são ignorados. A camada de marcações (marks) é só
    referência: validate só checa a estrutura, nunca a trata como canvas.
    """
    if not isinstance(doc, dict):
        return False, "documento não é um objeto"
    fmt = doc.get("format")
    if fmt == FORMAT_V1:
        if not isinstance(doc.get("w"), int) or not isinstance(doc.get("h"), int) \
                or doc.get("w", 0) <= 0 or doc.get("h", 0) <= 0:
            return False, "v1: w/h inválidos"
        if not isinstance(doc.get("layers"), list):
            return False, "v1: layers ausente"
        err = _validate_custom_colors(doc)
        if err:
            return False, err
        return True, ""
    if fmt == FORMAT_V2:
        pages = doc.get("pages")
        if not isinstance(pages, list) or not pages:
            return False, "v2: pages vazio ou ausente"
        err = _validate_custom_colors(doc)
        if err:
            return False, err
        direction = doc.get("reading_direction")
        if direction is not None and str(direction).strip().lower() not in ("ocidental", "manga"):
            return False, f"v2: reading_direction desconhecido ({direction!r})"
        if sum(1 for p in pages if isinstance(p, dict) and p.get("is_alert")) > 1:
            return False, "v2: mais de uma página de alerta"
        for flag, label in (("is_cover_front", "capa"), ("is_cover_back", "contracapa"),
                            ("is_spine", "lombada")):
            if sum(1 for p in pages if isinstance(p, dict) and p.get(flag)) > 1:
                return False, f"v2: mais de uma {label}"
        for i, page in enumerate(pages):
            err = _validate_page(page, i)
            if err:
                return False, err
        return True, ""
    return False, f"format desconhecido ({fmt!r})"


def can_save_as_v1(doc):
    """True só se o documento cabe em v1: exatamente 1 página (v1 não tem multi-página).

    Um v2 de 1 página sem recursos v2 (paper/bleed/marks/layout) também cabe; com
    2+ páginas, nunca.
    """
    if not isinstance(doc, dict):
        return False
    if doc.get("format") == FORMAT_V1:
        return True
    if doc.get("format") != FORMAT_V2:
        return False
    pages = doc.get("pages")
    return isinstance(pages, list) and len(pages) == 1


def bleed_geometry(paper, dpi, bleed_mm=0):
    """Retângulos de sangria/corte/segurança/numeração de uma página, em px.

    Régua: origem 0 no corte (trim). bleed é a página cheia (papel + 2*sangria);
    trim é o corte; safe é a Caixa de Desenho (recuo de 10 mm do corte);
    numbering é a área ~30x10 mm no rodapé, base 5 mm acima do corte inferior.
    Cada retângulo é {"x", "y", "w", "h"} em px, com x/y a partir do canto
    superior esquerdo da página cheia.
    """
    dpi = float(dpi or 150)
    bleed_mm = max(0.0, min(10.0, float(bleed_mm or 0)))
    w_mm, h_mm = _paper_mm(paper)
    trim_w, trim_h = mm_to_px(w_mm, dpi), mm_to_px(h_mm, dpi)
    b = mm_to_px(bleed_mm, dpi)
    safe = mm_to_px(SAFE_MARGIN_MM, dpi)
    num_w, num_h = mm_to_px(NUMBERING_W_MM, dpi), mm_to_px(NUMBERING_H_MM, dpi)
    num_bottom = mm_to_px(NUMBERING_BOTTOM_MM, dpi)
    full_w, full_h = trim_w + 2 * b, trim_h + 2 * b
    return {
        "paper": paper, "dpi": dpi, "bleed_mm": bleed_mm, "bleed_px": b,
        "bleed": {"x": 0, "y": 0, "w": full_w, "h": full_h},
        "trim": {"x": b, "y": b, "w": trim_w, "h": trim_h},
        "safe": {"x": b + safe, "y": b + safe, "w": trim_w - 2 * safe, "h": trim_h - 2 * safe},
        "numbering": {"x": b + (trim_w - num_w) // 2,
                      "y": b + trim_h - num_bottom - num_h, "w": num_w, "h": num_h},
    }


def ruler_ticks(paper, dpi, bleed_mm=0, axis="x"):
    """Régua da página: ticks a cada 1 mm, rótulos a cada 10 mm, origem 0 no corte.

    Cobre a página cheia (sangria incluída: mm negativos antes do corte).
    Devolve [{"mm": int, "px": int, "label": bool}] no eixo pedido ("x" ou "y").
    """
    dpi = float(dpi or 150)
    bleed_mm = max(0.0, min(10.0, float(bleed_mm or 0)))
    w_mm, h_mm = _paper_mm(paper)
    trim_mm = w_mm if axis == "x" else h_mm
    b = mm_to_px(bleed_mm, dpi)
    # ticks em mm inteiros a partir da origem (0 = corte); a página cheia começa em
    # -bleed_mm, então o primeiro tick é ceil(-bleed_mm)
    import math

    first = math.ceil(-bleed_mm)
    last = math.floor(trim_mm + bleed_mm)
    ticks = []
    for mm in range(first, last + 1):
        px = int(round(b + mm / 25.4 * dpi))
        ticks.append({"mm": mm, "px": px, "label": (mm % 10 == 0)})
    return ticks

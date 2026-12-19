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


ADJUSTMENT_TYPES = ("curves", "levels", "hue-saturation", "color-balance",
                    "black-white", "gradient-map", "invert", "posterize")

# Camada vetorial (Fase 2.2): kind "vector" + vector {version: 1,
# strokes: [{id, tool, smooth, color, points: [[x, y, largura,
# pressão, cor, alfa], ...]}]} e data_url raster de fallback (versão
# antiga ignora vector/kind e abre o raster). Tetos espelham o editor.
VECTOR_MAX_STROKES = 2000
VECTOR_MAX_POINTS = 200000
VECTOR_MAX_POINTS_PER_STROKE = 20000


def _vec_num(v, lo, hi, default):
    import math

    try:
        n = float(v)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(n):
        return default
    return max(lo, min(hi, n))


def _vec_color(v, default="#000000"):
    import re

    text = str(v or "").strip().lower()
    if re.fullmatch(r"#[0-9a-f]{6}", text):
        return text
    if re.fullmatch(r"#[0-9a-f]{3}", text):
        return "#" + "".join(c * 2 for c in text[1:])
    return default


def normalize_vector(value):
    """Vetor de uma camada, normalizado; None se ausente/inválido/futuro.

    Espelho de normalizeVector (ui/pixel_editor.js): versão != 1 devolve
    None (quem carrega mantém o raster do data_url, sem fingir);
    pontos fora da faixa são limitados e os tetos de traços/pontos
    cortam o excesso em vez de quebrar a abertura.
    """
    if not isinstance(value, dict) or not isinstance(value.get("strokes"), list):
        return None
    version = value.get("version")
    if version is not None and version != 1:
        return None
    strokes = []
    total = 0
    for idx, raw in enumerate(value["strokes"][:VECTOR_MAX_STROKES]):
        if not isinstance(raw, dict) or not isinstance(raw.get("points"), list):
            continue
        color = _vec_color(raw.get("color"))
        points = []
        for pt in raw["points"]:
            if isinstance(pt, (list, tuple)):
                vals = list(pt) + [None] * (6 - len(pt))
                x, y, w, pr, c, a = vals[:6]
            elif isinstance(pt, dict):
                x, y = pt.get("x"), pt.get("y")
                w = pt.get("w", pt.get("width"))
                pr = pt.get("p", pt.get("pressure"))
                c = pt.get("c", pt.get("color"))
                a = pt.get("a", pt.get("alpha"))
            else:
                continue
            import math

            try:
                fx, fy = float(x), float(y)
            except (TypeError, ValueError):
                continue
            if not (math.isfinite(fx) and math.isfinite(fy)):
                continue
            point = [round(_vec_num(fx, -8192, 16384, 0), 2),
                     round(_vec_num(fy, -8192, 16384, 0), 2),
                     round(_vec_num(w, 0.1, 512, 2), 2),
                     round(_vec_num(pr, 0, 1, 1), 3),
                     _vec_color(c, color),
                     round(_vec_num(a, 0, 1, 1), 3)]
            if points and points[-1] == point:
                continue
            points.append(point)
            if len(points) >= VECTOR_MAX_POINTS_PER_STROKE:
                break
        if not points:
            continue
        if total + len(points) > VECTOR_MAX_POINTS:
            points = points[:max(0, VECTOR_MAX_POINTS - total)]
            if not points:
                break
        total += len(points)
        strokes.append({
            "id": str(raw.get("id") or f"v{idx}")[:64],
            "tool": "brush" if raw.get("tool") == "brush" else "pencil",
            "smooth": raw.get("smooth") is not False,
            "color": points[0][4],
            "points": points,
        })
    return {"version": 1, "strokes": strokes}


def _validate_vector(vec, where, j):
    """vector ausente/None = camada comum/arquivo antigo. Presente
    precisa ser {version: 1, strokes: [...]} dentro dos tetos; versão
    futura é erro de validação aqui (o editor, ao abrir, mantém o
    raster do data_url)."""
    if vec is None:
        return ""
    if not isinstance(vec, dict):
        return f"{where} camada {j + 1}: vector inválido"
    if vec.get("version") not in (None, 1):
        return f"{where} camada {j + 1}: vector.version desconhecida ({vec.get('version')!r})"
    strokes = vec.get("strokes")
    if not isinstance(strokes, list) or len(strokes) > VECTOR_MAX_STROKES:
        return f"{where} camada {j + 1}: vector.strokes inválido/grande demais"
    total = 0
    for stroke in strokes:
        if not isinstance(stroke, dict) or not isinstance(stroke.get("points"), list):
            return f"{where} camada {j + 1}: vector stroke inválido"
        if len(stroke["points"]) > VECTOR_MAX_POINTS_PER_STROKE:
            return f"{where} camada {j + 1}: vector stroke com pontos demais"
        total += len(stroke["points"])
        if total > VECTOR_MAX_POINTS:
            return f"{where} camada {j + 1}: vector com pontos demais"
        for pt in stroke["points"]:
            if isinstance(pt, (list, tuple)):
                if len(pt) < 2:
                    return f"{where} camada {j + 1}: vector point inválido"
            elif not isinstance(pt, dict):
                return f"{where} camada {j + 1}: vector point inválido"
    return ""



# Quadrinhos (Fase 3.1): quadro = pasta/camada com panelPoly +
# panelFrame {version: 1, width, color}; balão kind "balloon" +
# balloon {version: 1, shape, cx, cy, rx, ry, fill, stroke,
# strokeWidth, tail {x, y, width, curve, hidden}, textData {...}};
# retícula kind "tone" + tone {version: 1, pattern, angle, spacing,
# density, color, offsetX, offsetY}. Balão/retícula levam data_url
# raster de fallback (versão antiga ignora e abre o raster; arquivo
# antigo sem as chaves abre igual). Tetos espelham o editor.
BALLOON_SHAPES = ("ellipse", "roundrect", "rect", "cloud", "burst",
                  "thought")
TONE_PATTERNS = ("dots", "lines", "cross", "grid", "custom")
# Retícula personalizada (complemento 3.1): tile reduzido EMBUTIDO no
# .btpic (não só referência à biblioteca) para o arquivo abrir E
# continuar editável em outra máquina; tetos duros evitam inflar.
TONE_TILE_MAX_SIDE = 512
TONE_TILE_MAX_BYTES = 512 * 1024
PANEL_MAX_POINTS = 64


def normalize_panel_poly(value):
    """Polígono do quadro normalizado; None se ausente/inválido."""
    if not isinstance(value, list):
        return None
    pts = []
    for raw in value[:PANEL_MAX_POINTS]:
        if not isinstance(raw, (list, tuple)) or len(raw) < 2:
            continue
        import math

        try:
            x, y = float(raw[0]), float(raw[1])
        except (TypeError, ValueError):
            continue
        if not (math.isfinite(x) and math.isfinite(y)):
            continue
        pt = [round(_vec_num(x, -8192, 16384, 0), 2),
              round(_vec_num(y, -8192, 16384, 0), 2)]
        if pts and pts[-1] == pt:
            continue
        pts.append(pt)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts if len(pts) >= 3 else None


def normalize_panel_frame(value):
    """Moldura do quadro normalizada; None se ausente/inválida/futura."""
    if not isinstance(value, dict):
        return None
    if value.get("version") is not None and value.get("version") != 1:
        return None
    return {"version": 1,
            "width": round(_vec_num(value.get("width"), 0, 64, 2), 2),
            "color": _vec_color(value.get("color"))}


def normalize_balloon(value):
    """Balão de uma camada, normalizado; None se ausente/inválido/futuro.

    Espelho de normalizeBalloon (ui/pixel_editor.js).
    """
    if not isinstance(value, dict):
        return None
    if value.get("version") is not None and value.get("version") != 1:
        return None
    tail = value.get("tail") if isinstance(value.get("tail"), dict) else {}
    td = value.get("textData") if isinstance(value.get("textData"), dict) else {}
    return {
        "version": 1,
        "shape": value.get("shape") if value.get("shape") in BALLOON_SHAPES
        else "ellipse",
        "cx": round(_vec_num(value.get("cx"), -8192, 16384, 0), 2),
        "cy": round(_vec_num(value.get("cy"), -8192, 16384, 0), 2),
        "rx": round(_vec_num(value.get("rx"), 8, 8192, 120), 2),
        "ry": round(_vec_num(value.get("ry"), 8, 8192, 70), 2),
        "fill": _vec_color(value.get("fill"), "#ffffff"),
        "stroke": _vec_color(value.get("stroke"), "#111111"),
        "strokeWidth": round(_vec_num(value.get("strokeWidth"), 0, 64, 3), 2),
        "tail": {
            "x": round(_vec_num(tail.get("x"), -8192, 16384, 0), 2),
            "y": round(_vec_num(tail.get("y"), -8192, 16384, 0), 2),
            "width": round(_vec_num(tail.get("width"), 2, 512, 26), 2),
            "curve": round(_vec_num(tail.get("curve"), -1, 1, 0), 2),
            "hidden": tail.get("hidden") is True,
        },
        "textData": {
            "text": str(td.get("text") or "")[:4000],
            "font": str(td.get("font") or "Comic Sans MS")[:64],
            "size": round(_vec_num(td.get("size"), 4, 600, 28), 2),
            "bold": td.get("bold") is not False,
            "italic": td.get("italic") is True,
            "color": _vec_color(td.get("color"), "#111111"),
            "lineHeight": round(_vec_num(td.get("lineHeight"), 0.8, 2.5, 1.15), 2),
        },
    }


def normalize_tone_custom(value):
    """Tile personalizado {id,name,w,h,tile}; None se fora dos tetos."""
    if not isinstance(value, dict):
        return None
    tile = value.get("tile")
    if not isinstance(tile, str) or not tile.startswith("data:image/png;base64,"):
        return None
    # base64 ~4/3 dos bytes; teto em bytes do PNG decodificado.
    if len(tile) > (TONE_TILE_MAX_BYTES * 4 // 3) + 64:
        return None
    try:
        w, h = int(value.get("w")), int(value.get("h"))
    except (TypeError, ValueError):
        return None
    if not (1 <= w <= TONE_TILE_MAX_SIDE and 1 <= h <= TONE_TILE_MAX_SIDE):
        return None
    cid = str(value.get("id") or "")[:64]
    import re as _re
    if cid and not _re.fullmatch(r"[A-Za-z0-9_-]{1,64}", cid):
        cid = ""
    return {"id": cid, "name": str(value.get("name") or "Padrão")[:60],
            "w": w, "h": h, "tile": tile}


def normalize_tone(value):
    """Retícula de uma camada, normalizada; None se ausente/inválida/futura.

    Espelho de normalizeTone (ui/pixel_editor.js). pattern "custom" sem
    tile válido dentro dos tetos = None (o editor abre o raster do
    data_url, nunca inventa padrão).
    """
    if not isinstance(value, dict):
        return None
    if value.get("version") is not None and value.get("version") != 1:
        return None
    pattern = value.get("pattern") if value.get("pattern") in TONE_PATTERNS \
        else "dots"
    custom = normalize_tone_custom(value.get("custom"))
    if pattern == "custom" and custom is None:
        return None
    out = {
        "version": 1,
        "pattern": pattern,
        "angle": round(_vec_num(value.get("angle"), -180, 180, 45), 2),
        "spacing": round(_vec_num(value.get("spacing"), 3, 256, 14), 2),
        "density": round(_vec_num(value.get("density"), 1, 100, 35), 2),
        "color": _vec_color(value.get("color"), "#111111"),
        "offsetX": round(_vec_num(value.get("offsetX"), -8192, 8192, 0), 2),
        "offsetY": round(_vec_num(value.get("offsetY"), -8192, 8192, 0), 2),
        "scale": round(_vec_num(value.get("scale"), 5, 800, 100), 2),
        "opacity": round(_vec_num(value.get("opacity"), 1, 100, 100), 2),
    }
    if custom is not None:
        out["custom"] = custom
    return out


# Objeto inteligente / camada vinculada (Fase 4.3): kind "linked" +
# linkSource {version: 1, sourceType: gallery|project|page, ref,
# name, pageId, pageTitle, pageIndex, stamp, srcW, srcH, x, y, w, h,
# rotation, flipX, flipY, autoUpdate} e data_url raster de fallback
# PORTÁTIL (versão antiga ignora kind/linkSource e abre o raster;
# fonte movida/apagada mantém o raster e o caminho, nunca some).
# ref: galeria = nome do arquivo; projeto = caminho no disco do
# servidor (só resolve dentro das raízes vinculadas, ver servidor);
# page = id de outra página do próprio .btpic. stamp = assinatura
# da fonte na última atualização (mtime/tamanho), p/ avisar mudança.
# NÃO confundir com layer.linked (bool antigo de quadrinhos).
LINK_SOURCE_TYPES = ("gallery", "project", "page")
LINK_REF_MAX = 1024


def normalize_link_source(value):
    """linkSource normalizado; None se ausente/inválido/futuro.

    Espelho de normalizeLinkSource (ui/pixel_editor.js). Sem ref ou
    com tipo desconhecido devolve None (quem carrega mantém o raster
    do data_url, sem fingir vínculo)."""
    if not isinstance(value, dict):
        return None
    if value.get("version") is not None and value.get("version") != 1:
        return None
    source_type = value.get("sourceType")
    if source_type not in LINK_SOURCE_TYPES:
        return None
    ref = str(value.get("ref") or "").strip()
    if not ref or len(ref) > LINK_REF_MAX or "\x00" in ref:
        return None
    try:
        page_index = int(value.get("pageIndex"))
    except (TypeError, ValueError):
        page_index = -1
    return {
        "version": 1,
        "sourceType": source_type,
        "ref": ref,
        "name": str(value.get("name") or ref)[:120],
        "pageId": str(value.get("pageId") or "")[:80],
        "pageTitle": str(value.get("pageTitle") or "")[:120],
        "pageIndex": max(-1, min(999, page_index)),
        "stamp": str(value.get("stamp") or "")[:80],
        "srcW": int(round(_vec_num(value.get("srcW"), 0, 32768, 0))),
        "srcH": int(round(_vec_num(value.get("srcH"), 0, 32768, 0))),
        "x": round(_vec_num(value.get("x"), -16384, 32768, 0), 2),
        "y": round(_vec_num(value.get("y"), -16384, 32768, 0), 2),
        "w": round(_vec_num(value.get("w"), 1, 32768, 100), 2),
        "h": round(_vec_num(value.get("h"), 1, 32768, 100), 2),
        "rotation": round(_vec_num(value.get("rotation"), -360, 360, 0), 2),
        "flipX": value.get("flipX") is True,
        "flipY": value.get("flipY") is True,
        "autoUpdate": value.get("autoUpdate") is not False,
    }


def _validate_link_source(layer, where, j):
    """linkSource ausente = arquivo antigo. Presente precisa ser
    objeto version 1 com tipo/ref válidos; versão futura é erro de
    validação aqui (o editor, ao abrir, mantém o raster)."""
    val = layer.get("linkSource")
    if val is None:
        return ""
    if not isinstance(val, dict):
        return f"{where} camada {j + 1}: linkSource inválido"
    if val.get("version") not in (None, 1):
        return (f"{where} camada {j + 1}: linkSource.version "
                f"desconhecida ({val.get('version')!r})")
    if val.get("sourceType") not in LINK_SOURCE_TYPES:
        return f"{where} camada {j + 1}: linkSource.sourceType desconhecido"
    ref = val.get("ref")
    if not isinstance(ref, str) or not ref.strip() or \
            len(ref) > LINK_REF_MAX or "\x00" in ref:
        return f"{where} camada {j + 1}: linkSource.ref inválido/grande demais"
    for flag in ("flipX", "flipY", "autoUpdate"):
        if val.get(flag) is not None and not isinstance(val.get(flag), bool):
            return f"{where} camada {j + 1}: linkSource.{flag} inválido"
    return ""


def _validate_comic(layer, where, j):
    """balloon/tone/panelPoly/panelFrame ausentes = arquivo antigo.

    Presentes precisam ser objetos version 1 dentro dos tetos; versão
    futura é erro de validação aqui (o editor, ao abrir, mantém o
    raster do data_url / ignora a moldura).
    """
    for key in ("balloon", "tone", "panelFrame"):
        val = layer.get(key)
        if val is None:
            continue
        if not isinstance(val, dict):
            return f"{where} camada {j + 1}: {key} inválido"
        if val.get("version") not in (None, 1):
            return (f"{where} camada {j + 1}: {key}.version desconhecida "
                    f"({val.get('version')!r})")
    balloon = layer.get("balloon")
    if isinstance(balloon, dict):
        if balloon.get("shape") is not None and \
                balloon.get("shape") not in BALLOON_SHAPES:
            return f"{where} camada {j + 1}: balloon.shape desconhecido"
        td = balloon.get("textData")
        if td is not None and (not isinstance(td, dict)
                               or len(str(td.get("text") or "")) > 4000):
            return f"{where} camada {j + 1}: balloon.textData inválido/grande demais"
    tone = layer.get("tone")
    if isinstance(tone, dict) and tone.get("pattern") is not None and \
            tone.get("pattern") not in TONE_PATTERNS:
        return f"{where} camada {j + 1}: tone.pattern desconhecido"
    if isinstance(tone, dict) and tone.get("pattern") == "custom" and \
            normalize_tone_custom(tone.get("custom")) is None:
        return (f"{where} camada {j + 1}: tone.custom inválido ou "
                f"acima dos tetos (512px / 512 KB)")
    poly = layer.get("panelPoly")
    if poly is not None and (not isinstance(poly, list)
                             or len(poly) > PANEL_MAX_POINTS
                             or normalize_panel_poly(poly) is None):
        return f"{where} camada {j + 1}: panelPoly inválido/grande demais"
    return ""


# Réguas de desenho (Fase 2.3): page.rulers {version: 1, enabled, show,
# strength, tolerance, activeId, items: [{id, kind, name, enabled,
# visible, points (perspectiva 1-3 fugas), center, angle}]}. Objeto da
# página, nunca camada: não entra em achatado/exportação. Ausente =
# arquivo antigo; versão antiga ignora a chave e abre a arte igual.
RULER_KINDS = ("perspective", "parallel", "concentric")
RULERS_MAX = 12


def _ruler_num(v, lo, hi, default):
    import math

    try:
        n = float(v)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(n):
        return default
    return max(lo, min(hi, n))


def _ruler_pt(p):
    import math

    if not isinstance(p, dict):
        return None
    try:
        x, y = float(p.get("x")), float(p.get("y"))
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(x) and math.isfinite(y)):
        return None
    return {"x": round(_ruler_num(x, -20000, 20000, 0), 2),
            "y": round(_ruler_num(y, -20000, 20000, 0), 2)}


def normalize_rulers(value):
    """Réguas de uma página, normalizadas; vazio se ausente/inválido/futuro.

    Espelho de normalizeRulersMeta (ui/pixel_editor.js): versão != 1
    devolve o vazio (a arte abre igual, sem fingir); tetos cortam o
    excesso em vez de quebrar a abertura. Quem serializa omite a chave
    quando items está vazio.
    """
    empty = {"version": 1, "enabled": True, "show": True, "strength": 100,
             "tolerance": 30, "activeId": None, "items": []}
    if not isinstance(value, dict):
        return empty
    if value.get("version") is not None and value.get("version") != 1:
        return empty
    items = []
    raw_items = value.get("items") if isinstance(value.get("items"), list) else []
    for i, raw in enumerate(raw_items[:RULERS_MAX]):
        if not isinstance(raw, dict) or raw.get("kind") not in RULER_KINDS:
            continue
        kind = raw["kind"]
        item = {
            "id": str(raw.get("id") or f"r{i + 1}")[:40],
            "kind": kind,
            "name": str(raw.get("name") or "")[:40],
            "enabled": raw.get("enabled") is not False,
            "visible": raw.get("visible") is not False,
            "points": [],
            "center": _ruler_pt(raw.get("center")),
            "angle": round(_ruler_num(raw.get("angle"), -180, 180, -30), 2),
        }
        if kind == "perspective":
            pts = raw.get("points") if isinstance(raw.get("points"), list) else []
            item["points"] = [q for q in (_ruler_pt(x) for x in pts) if q][:3]
            if not item["points"]:
                continue
            if not item["name"]:
                n = len(item["points"])
                item["name"] = f"Perspectiva {n} " + ("ponto" if n == 1 else "pontos")
        elif not item["name"]:
            item["name"] = "Paralela" if kind == "parallel" else "Concêntrica"
        if any(x["id"] == item["id"] for x in items):
            item["id"] = f"{item['id']}-{i + 1}"
        items.append(item)
    active = value.get("activeId")
    if not any(x["id"] == active for x in items):
        active = items[0]["id"] if items else None
    return {
        "version": 1,
        "enabled": value.get("enabled") is not False,
        "show": value.get("show") is not False,
        "strength": int(round(_ruler_num(value.get("strength"), 0, 100, 100))),
        "tolerance": int(round(_ruler_num(value.get("tolerance"), 2, 60, 30))),
        "activeId": active,
        "items": items,
    }


def _validate_rulers(rulers, where):
    """rulers ausente/None = página comum/arquivo antigo. Presente precisa
    ser {version: 1, items: [...]} dentro dos tetos; versão futura é erro
    de validação aqui (o editor, ao abrir, ignora e mantém a arte)."""
    if rulers is None:
        return ""
    if not isinstance(rulers, dict):
        return f"{where}: rulers inválido"
    if rulers.get("version") not in (None, 1):
        return f"{where}: rulers.version desconhecida ({rulers.get('version')!r})"
    items = rulers.get("items")
    if not isinstance(items, list) or len(items) > RULERS_MAX:
        return f"{where}: rulers.items inválido/grande demais"
    for flag in ("enabled", "show"):
        val = rulers.get(flag)
        if val is not None and not isinstance(val, bool):
            return f"{where}: rulers.{flag} inválido ({val!r})"
    for key, lo, hi in (("strength", 0, 100), ("tolerance", 2, 60)):
        val = rulers.get(key)
        if val is not None and (not isinstance(val, (int, float))
                                or isinstance(val, bool)
                                or not lo <= val <= hi):
            return f"{where}: rulers.{key} fora de {lo}..{hi} ({val!r})"
    for item in items:
        if not isinstance(item, dict) or item.get("kind") not in RULER_KINDS:
            return f"{where}: ruler kind inválido"
        for flag in ("enabled", "visible"):
            val = item.get(flag)
            if val is not None and not isinstance(val, bool):
                return f"{where}: ruler.{flag} inválido ({val!r})"
        if item["kind"] == "perspective":
            pts = item.get("points")
            if not isinstance(pts, list) or not 1 <= len(pts) <= 3:
                return f"{where}: ruler perspective points inválido"
            if any(_ruler_pt(q) is None for q in pts):
                return f"{where}: ruler point inválido"
        center = item.get("center")
        if center is not None and _ruler_pt(center) is None:
            return f"{where}: ruler center inválido"
    return ""


def _validate_adjustment(adj, where, j):
    """Camada de ajuste (Fase 1.2): {type, params} com tipo conhecido e
    parâmetros JSON pequenos (números/textos/listas/dicts). Ausente ou
    None = camada comum/arquivo antigo. Tipo desconhecido é erro de
    validação aqui; o editor, ao abrir, mantém a camada como raster."""
    if adj is None:
        return ""
    if not isinstance(adj, dict):
        return f"{where} camada {j + 1}: adjustment inválido"
    if adj.get("type") not in ADJUSTMENT_TYPES:
        return f"{where} camada {j + 1}: adjustment.type desconhecido ({adj.get('type')!r})"
    params = adj.get("params", {})
    if not isinstance(params, dict):
        return f"{where} camada {j + 1}: adjustment.params inválido"
    import json
    import math

    def _ok(v, depth):
        if depth > 6:
            return False
        if v is None or isinstance(v, bool):
            return True
        if isinstance(v, (int, float)):
            return math.isfinite(v)
        if isinstance(v, str):
            return len(v) <= 64
        if isinstance(v, list):
            return len(v) <= 64 and all(_ok(x, depth + 1) for x in v)
        if isinstance(v, dict):
            return len(v) <= 32 and all(
                isinstance(k, str) and _ok(x, depth + 1)
                for k, x in v.items())
        return False

    if not _ok(params, 0) or len(json.dumps(params)) > 20000:
        return f"{where} camada {j + 1}: adjustment.params inválido/grande demais"
    return ""


# Filtro inteligente (Fase 5.1): kind "smartfilter" + smartFilter
# {version: 1, type, params} e data_url raster de reserva (o
# composto abaixo já filtrado; versão antiga ignora kind/smartFilter
# e abre o raster sobre as camadas de baixo, com máscara/recorte/
# opacidade valendo de novo). Parâmetros espelham FILTER_TYPES do
# editor: (min, max, padrão) numérico, ("check", padrão),
# ("color", padrão) ou ("select", opções, padrão).
SMART_FILTER_PARAMS = {
    "gaussian": {"radius": (0, 100, 4)},
    "motion": {"distance": (1, 200, 24), "angle": (-180, 180, 0)},
    "radial": {"amount": (1, 100, 24),
               "mode": ("select", ("spin", "zoom"), "spin"),
               "centerX": (0, 100, 50), "centerY": (0, 100, 50)},
    "sharpen": {"amount": (0, 300, 80), "radius": (0.5, 20, 2)},
    "noise": {"amount": (0, 100, 25), "mono": ("check", False),
              "seed": (0, 9999, 1)},
    "pixelate": {"size": (2, 128, 12)},
    "lens-flare": {"x": (0, 100, 70), "y": (0, 100, 30),
                   "intensity": (0, 200, 100), "size": (10, 300, 100),
                   "color": ("color", "#fff2cc")},
    "watercolor": {"radius": (1, 20, 4), "levels": (2, 32, 8),
                   "edge": (0, 100, 45)},
    "oil": {"radius": (1, 12, 4), "levels": (4, 64, 24)},
    "posterize": {"levels": (2, 255, 4)},
    "halftone": {"size": (3, 64, 10), "angle": (-90, 90, 15),
                 "color": ("check", False)},
}
SMART_FILTER_TYPES = tuple(SMART_FILTER_PARAMS)


def normalize_smart_filter(value):
    """Filtro inteligente normalizado; None se ausente/inválido/futuro.

    Espelho de normalizeSmartFilter (ui/pixel_editor.js): tipo
    desconhecido ou versão != 1 devolve None (quem carrega mantém o
    raster de reserva do data_url, sem fingir); parâmetro fora da
    faixa é limitado em vez de quebrar a abertura.
    """
    if not isinstance(value, dict):
        return None
    if value.get("version") is not None and value.get("version") != 1:
        return None
    ftype = value.get("type")
    if ftype not in SMART_FILTER_PARAMS:
        return None
    src = value.get("params") if isinstance(value.get("params"), dict) else {}
    params = {}
    for key, spec in SMART_FILTER_PARAMS[ftype].items():
        if spec[0] == "check":
            params[key] = src.get(key) is True
        elif spec[0] == "color":
            params[key] = _vec_color(src.get(key), spec[1])
        elif spec[0] == "select":
            params[key] = src.get(key) if src.get(key) in spec[1] else spec[2]
        else:
            lo, hi, default = spec
            params[key] = round(_vec_num(src.get(key), lo, hi, default), 2)
    return {"version": 1, "type": ftype, "params": params}


def _validate_smart_filter(layer, where, j):
    """smartFilter ausente = arquivo antigo. Presente precisa ser
    objeto version 1 com tipo conhecido e params objeto pequeno;
    versão futura é erro de validação aqui (o editor, ao abrir,
    mantém o raster de reserva)."""
    val = layer.get("smartFilter")
    if val is None:
        return ""
    if not isinstance(val, dict):
        return f"{where} camada {j + 1}: smartFilter inválido"
    if val.get("version") not in (None, 1):
        return (f"{where} camada {j + 1}: smartFilter.version "
                f"desconhecida ({val.get('version')!r})")
    if val.get("type") not in SMART_FILTER_TYPES:
        return (f"{where} camada {j + 1}: smartFilter.type "
                f"desconhecido ({val.get('type')!r})")
    params = val.get("params", {})
    if not isinstance(params, dict) or len(params) > 16:
        return f"{where} camada {j + 1}: smartFilter.params inválido"
    for key, v in params.items():
        if not isinstance(key, str) or not (
                v is None or isinstance(v, (bool, int, float, str))):
            return f"{where} camada {j + 1}: smartFilter.params inválido"
        if isinstance(v, float):
            import math
            if not math.isfinite(v):
                return f"{where} camada {j + 1}: smartFilter.params inválido"
        if isinstance(v, str) and len(v) > 64:
            return f"{where} camada {j + 1}: smartFilter.params inválido"
    return ""


# Estilo de camada (Fase 5.3): layerStyle {version: 1, enabled,
# effects: {efeito: {enabled, ...parâmetros}}} + data_url com o
# raster JÁ estilizado (reserva: versão antiga ignora layerStyle e
# abre a mesma arte, reaplicando máscara/recorte/opacidade por cima)
# e style_source_data_url com o raster SEM estilo (a fonte que esta
# versão carrega). Parâmetros espelham LAYER_STYLE_SPEC do editor:
# numérico (min, max, padrão), ("color", padrão), ("select",
# opções, padrão) ou ("check", padrão).
LAYER_STYLE_PARAMS = {
    "stroke": {"size": (0, 64, 4), "opacity": (0, 100, 100),
               "color": ("color", "#000000"),
               "position": ("select", ("outside", "center", "inside"),
                            "outside")},
    "shadow": {"distance": (0, 200, 12), "size": (0, 100, 8),
               "spread": (0, 100, 0), "angle": (-180, 180, 45),
               "opacity": (0, 100, 75), "color": ("color", "#000000")},
    "outerGlow": {"size": (0, 100, 16), "spread": (0, 100, 0),
                  "opacity": (0, 100, 75),
                  "color": ("color", "#ffe27a")},
    "innerGlow": {"size": (0, 100, 16), "spread": (0, 100, 0),
                  "opacity": (0, 100, 75),
                  "color": ("color", "#ffffff")},
    "bevel": {"size": (0, 64, 8), "depth": (0, 200, 100),
              "angle": (-180, 180, -135), "hiOpacity": (0, 100, 75),
              "shOpacity": (0, 100, 75),
              "hiColor": ("color", "#ffffff"),
              "shColor": ("color", "#000000"),
              "style": ("select", ("inner", "outer", "emboss"), "inner")},
    "colorOverlay": {"opacity": (0, 100, 100),
                     "color": ("color", "#3366cc")},
    "gradientOverlay": {"angle": (-180, 180, 90),
                        "scale": (10, 200, 100),
                        "opacity": (0, 100, 100),
                        "from": ("color", "#000000"),
                        "to": ("color", "#ffffff"),
                        "reverse": ("check", False)},
    "patternOverlay": {"size": (4, 128, 16), "angle": (-180, 180, 0),
                       "opacity": (0, 100, 100),
                       "bgOpacity": (0, 100, 100),
                       "color": ("color", "#000000"),
                       "bg": ("color", "#ffffff"),
                       "pattern": ("select",
                                   ("dots", "lines", "cross", "checker"),
                                   "dots")},
}
LAYER_STYLE_EFFECTS = tuple(LAYER_STYLE_PARAMS)


def normalize_layer_style(value):
    """Estilo de camada normalizado; None se ausente/inválido/futuro.

    Espelho de normalizeLayerStyle (ui/pixel_editor.js): versão != 1
    devolve None (quem carrega mantém o raster de reserva do
    data_url, sem fingir); parâmetro fora da faixa é limitado e
    efeito desconhecido some, em vez de quebrar a abertura.
    """
    if not isinstance(value, dict):
        return None
    if value.get("version") is not None and value.get("version") != 1:
        return None
    src_fx = value.get("effects") if isinstance(
        value.get("effects"), dict) else {}
    effects = {}
    for name, spec in LAYER_STYLE_PARAMS.items():
        src = src_fx.get(name) if isinstance(src_fx.get(name), dict) else {}
        fx = {"enabled": src.get("enabled") is True}
        for key, param in spec.items():
            if param[0] == "check":
                fx[key] = src.get(key) is True
            elif param[0] == "color":
                fx[key] = _vec_color(src.get(key), param[1])
            elif param[0] == "select":
                fx[key] = src.get(key) if src.get(key) in param[1] \
                    else param[2]
            else:
                lo, hi, default = param
                fx[key] = round(_vec_num(src.get(key), lo, hi, default), 2)
        effects[name] = fx
    return {"version": 1, "enabled": value.get("enabled") is not False,
            "effects": effects}


def _validate_layer_style(layer, where, j):
    """layerStyle ausente = arquivo antigo. Presente precisa ser
    objeto version 1 com effects objeto de efeitos conhecidos e
    parâmetros pequenos; style_source_data_url texto ou None.
    Versão futura é erro de validação aqui (o editor, ao abrir,
    mantém o raster de reserva)."""
    src = layer.get("style_source_data_url")
    if src is not None and not isinstance(src, str):
        return f"{where} camada {j + 1}: style_source_data_url inválido"
    val = layer.get("layerStyle")
    if val is None:
        return ""
    if not isinstance(val, dict):
        return f"{where} camada {j + 1}: layerStyle inválido"
    if val.get("version") not in (None, 1):
        return (f"{where} camada {j + 1}: layerStyle.version "
                f"desconhecida ({val.get('version')!r})")
    if val.get("enabled") is not None and \
            not isinstance(val.get("enabled"), bool):
        return f"{where} camada {j + 1}: layerStyle.enabled inválido"
    effects = val.get("effects", {})
    if not isinstance(effects, dict) or len(effects) > 16:
        return f"{where} camada {j + 1}: layerStyle.effects inválido"
    for name, fx in effects.items():
        if name not in LAYER_STYLE_PARAMS or not isinstance(fx, dict) \
                or len(fx) > 16:
            return f"{where} camada {j + 1}: layerStyle.effects inválido"
        for key, v in fx.items():
            if not isinstance(key, str) or not (
                    v is None or isinstance(v, (bool, int, float, str))):
                return f"{where} camada {j + 1}: layerStyle.effects inválido"
            if isinstance(v, float):
                import math
                if not math.isfinite(v):
                    return (f"{where} camada {j + 1}: "
                            "layerStyle.effects inválido")
            if isinstance(v, str) and len(v) > 64:
                return f"{where} camada {j + 1}: layerStyle.effects inválido"
    return ""


# Mesclagem avançada (Fase 5.4): blend completo do Photoshop +
# fillOpacity (0..1, ausente = 1) + blendIf {version: 1,
# thisBlack/thisWhite/underBlack/underWhite: [início, fim] 0..255}
# + groupMode ("pass-through"/"isolated", só pasta). Versão antiga
# ignora as chaves novas; blend novo nela cai para Normal no canvas
# (declarado no plano). Espelho de BLEND_MODES/normalizeBlendIf/
# normalizeFillOpacity/normalizeGroupMode (ui/pixel_editor.js).
BLEND_MODES = (
    "source-over", "dissolve", "darken", "multiply", "color-burn",
    "linear-burn", "darker-color", "lighten", "screen",
    "color-dodge", "lighter", "lighter-color", "overlay",
    "soft-light", "hard-light", "vivid-light", "linear-light",
    "pin-light", "hard-mix", "difference", "exclusion", "subtract",
    "divide", "hue", "saturation", "color", "luminosity",
)
GROUP_MODES = ("pass-through", "isolated")
BLEND_IF_KEYS = ("thisBlack", "thisWhite", "underBlack", "underWhite")
_BLEND_IF_DEFAULTS = {"thisBlack": [0, 0], "thisWhite": [255, 255],
                      "underBlack": [0, 0], "underWhite": [255, 255]}


def normalize_blend_mode(value):
    """Modo de mesclagem conhecido; desconhecido vira Normal."""
    return value if value in BLEND_MODES else "source-over"


def normalize_fill_opacity(value):
    """Fill opacity 0..1 (ausente/inválida = 1)."""
    return round(_vec_num(value, 0, 1, 1), 3)


def normalize_group_mode(value):
    return value if value in GROUP_MODES else "pass-through"


def normalize_blend_if(value):
    """Blend-if normalizado; None se ausente/inválido/futuro.

    Par fora da faixa é limitado e ordenado, como no editor.
    """
    if not isinstance(value, dict):
        return None
    if value.get("version") is not None and value.get("version") != 1:
        return None
    out = {"version": 1}
    for key in BLEND_IF_KEYS:
        default = _BLEND_IF_DEFAULTS[key]
        raw = value.get(key)
        if not isinstance(raw, (list, tuple)) or len(raw) < 2:
            out[key] = list(default)
            continue
        a = int(round(_vec_num(raw[0], 0, 255, default[0])))
        b = int(round(_vec_num(raw[1], 0, 255, default[1])))
        out[key] = [a, b] if a <= b else [b, a]
    return out


def blend_if_active(value):
    """True se algum par difere do padrão (desligado)."""
    norm = normalize_blend_if(value)
    if not norm:
        return False
    return any(norm[k] != _BLEND_IF_DEFAULTS[k] for k in BLEND_IF_KEYS)


def _validate_blending(layer, where, j):
    """blend/fillOpacity/blendIf/groupMode ausentes = arquivo antigo.

    Presentes precisam ser modo conhecido, número 0..1, blendIf
    version 1 com pares numéricos e groupMode conhecido.
    """
    blend = layer.get("blend")
    if blend is not None and blend not in BLEND_MODES:
        return f"{where} camada {j + 1}: blend desconhecido ({blend!r})"
    fill = layer.get("fillOpacity")
    if fill is not None:
        import math
        if (not isinstance(fill, (int, float)) or isinstance(fill, bool)
                or not math.isfinite(fill) or fill < 0 or fill > 1):
            return f"{where} camada {j + 1}: fillOpacity inválido"
    group_mode = layer.get("groupMode")
    if group_mode is not None and group_mode not in GROUP_MODES:
        return (f"{where} camada {j + 1}: groupMode desconhecido "
                f"({group_mode!r})")
    val = layer.get("blendIf")
    if val is None:
        return ""
    if not isinstance(val, dict):
        return f"{where} camada {j + 1}: blendIf inválido"
    if val.get("version") not in (None, 1):
        return (f"{where} camada {j + 1}: blendIf.version "
                f"desconhecida ({val.get('version')!r})")
    for key in BLEND_IF_KEYS:
        pair = val.get(key)
        if pair is None:
            continue
        if (not isinstance(pair, (list, tuple)) or len(pair) != 2
                or any(not isinstance(v, (int, float))
                       or isinstance(v, bool) or v < 0 or v > 255
                       for v in pair)):
            return f"{where} camada {j + 1}: blendIf.{key} inválido"
    return ""


def _validate_layers(layers, where):
    """Campos opcionais de máscara/clipping/ajuste/vetor por camada (1.1/1.2/2.2).

    Ausentes = arquivo antigo, abre igual. Presentes precisam ser
    clipToBelow/maskEnabled bool, mask_data_url texto ou None e
    adjustment válido (ver _validate_adjustment).
    """
    if not isinstance(layers, list):
        return ""
    for j, layer in enumerate(layers):
        if not isinstance(layer, dict):
            continue
        for flag in ("clipToBelow", "maskEnabled"):
            val = layer.get(flag)
            if val is not None and not isinstance(val, bool):
                return f"{where} camada {j + 1}: {flag} inválido ({val!r})"
        mask = layer.get("mask_data_url")
        if mask is not None and not isinstance(mask, str):
            return f"{where} camada {j + 1}: mask_data_url inválido"
        kind = layer.get("kind")
        if kind is not None and not isinstance(kind, str):
            return f"{where} camada {j + 1}: kind inválido"
        err = _validate_adjustment(layer.get("adjustment"), where, j)
        if err:
            return err
        err = _validate_vector(layer.get("vector"), where, j)
        if err:
            return err
        err = _validate_comic(layer, where, j)
        if err:
            return err
        err = _validate_link_source(layer, where, j)
        if err:
            return err
        err = _validate_smart_filter(layer, where, j)
        if err:
            return err
        err = _validate_layer_style(layer, where, j)
        if err:
            return err
        err = _validate_blending(layer, where, j)
        if err:
            return err
    return ""


def _validate_page(page, i):
    if not isinstance(page, dict):
        return f"página {i + 1}: não é um objeto"
    w, h = page.get("w"), page.get("h")
    if not isinstance(w, int) or not isinstance(h, int) or w <= 0 or h <= 0:
        return f"página {i + 1}: w/h inválidos ({w!r}x{h!r})"
    if not isinstance(page.get("layers"), list):
        return f"página {i + 1}: layers ausente"
    err = _validate_layers(page.get("layers"), f"página {i + 1}")
    if err:
        return err
    err = _validate_rulers(page.get("rulers"), f"página {i + 1}")
    if err:
        return err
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
        err = _validate_layers(doc.get("layers"), "v1")
        if err:
            return False, err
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

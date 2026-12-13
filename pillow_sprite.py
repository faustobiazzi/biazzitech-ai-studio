#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Separacao/normalizacao de spritesheet com Pillow OPCIONAL.

O Pillow so vai na variante completa do .exe; a lite e a instalacao
stdlib-only funcionam sem ele (fallback: folha original intacta).
Quando presente, cada frame demarcado e recortado pela caixa alfa,
limpo de franja magenta (despill) e escalado para caber na celula,
alinhado pela base -- o trabalho que antes era feito fora do Studio.
"""
import copy
import io

try:
    from PIL import Image
except Exception:  # pragma: no cover - depende do ambiente
    Image = None


def available():
    return Image is not None


def _despill_magenta(img):
    """Tira a franja magenta das bordas sem comer pele/cabelo claros."""
    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a and min(r, b) - g > 40:
                m = min(r, b)
                px[x, y] = (r - (m - g), g, b - (m - g), a)
    return img


def normalize_sheet(png_bytes, animations, cell=256):
    """Devolve (png_bytes, animations, usou_pillow).

    Sem Pillow (lite/stdlib): devolve a folha e as animacoes intactas.
    Com Pillow: nova folha em grade de celulas `cell`x`cell`, uma linha
    por animacao, frames recortados pela caixa alfa, com despill magenta
    e escala proporcional para caber na celula (margem de 16 px),
    alinhados pela base da celula.
    """
    if Image is None or not animations:
        return png_bytes, animations, False
    cell = max(32, min(1024, int(cell or 256)))
    src = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
    cols = max(1, max(len(a.get("frames") or []) for a in animations))
    sheet = Image.new("RGBA", (cols * cell, len(animations) * cell), (0, 0, 0, 0))
    out = copy.deepcopy(animations)
    for row, anim in enumerate(out):
        for col, fr in enumerate(anim.get("frames") or []):
            x, y = int(fr["x"]), int(fr["y"])
            crop = src.crop((x, y, x + int(fr["w"]), y + int(fr["h"])))
            bbox = crop.getchannel("A").getbbox()
            if bbox:
                crop = crop.crop(bbox)
            crop = _despill_magenta(crop)
            limite = cell - 16
            escala = min(limite / crop.width, limite / crop.height, 1.0) \
                if max(crop.width, crop.height) > limite else \
                min(limite / crop.width, limite / crop.height)
            novo = (max(1, round(crop.width * escala)),
                    max(1, round(crop.height * escala)))
            if novo != crop.size:
                crop = crop.resize(novo, Image.LANCZOS)
            sheet.alpha_composite(
                crop, (col * cell + (cell - crop.width) // 2,
                       row * cell + cell - 8 - crop.height))
            fr.update({"x": col * cell, "y": row * cell, "w": cell, "h": cell})
    buf = io.BytesIO()
    sheet.save(buf, "PNG")
    return buf.getvalue(), out, True

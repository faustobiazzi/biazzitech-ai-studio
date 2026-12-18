#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Miniatura leve para o preview hover da arvore de projetos (v1.12.14).

Imagens (incl. .btpic, usando a previa embutida) e PDF (primeira pagina:
maior imagem embutida dela, quando ha) viram thumbnail no tamanho pedido (padrao 120x120, teto 320x440).
Pillow e pypdf sao OPCIONAIS (lite/stdlib continua funcionando): sem
Pillow, imagem pequena vai como esta e grande vira cartao de informacao;
sem pypdf ou sem imagem na 1a pagina, PDF vira cartao com paginas/texto
quando da para saber. Cache LRU em memoria por caminho+mtime+tamanho,
com teto de entradas e de bytes — hover nao pode pesar no Yoga.
"""
import base64
import io
import json
import os
import re
import threading
from collections import OrderedDict

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".psd", ".psb", ".tif", ".tiff",
              ".svg", ".avif", ".ora", ".kra", ".tga", ".ico", ".xcf", ".lip"}
# Listados na árvore/galeria, mas sem decodificador seguro: cartão de info.
INFO_ONLY_EXTS = set()  # .xcf/.lip ganharam prévia própria
# O navegador renderiza estes crus; os demais nunca vão crus (image/psd etc.).
BROWSER_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".avif", ".ico"}
BROWSER_MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml",
                ".ico": "image/x-icon"}
PREVIEW_EXTS = IMAGE_EXTS | INFO_ONLY_EXTS | {".btpic", ".pdf"}
MAX_W, MAX_H = 320, 440
DEFAULT_W, DEFAULT_H = 120, 120
MAX_SOURCE_BYTES = 64 * 1024 * 1024
MAX_RAW_BYTES = 1536 * 1024          # sem Pillow: original so ate aqui
MAX_PIXELS = 80_000_000
CACHE_MAX_ENTRIES = 64
CACHE_MAX_BYTES = 16 * 1024 * 1024

_cache = OrderedDict()
_cache_bytes = 0
_lock = threading.Lock()


def _cache_get(key):
    with _lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
        return hit


def _cache_put(key, value):
    global _cache_bytes
    size = len(value.get("bytes") or b"")
    with _lock:
        old = _cache.pop(key, None)
        if old is not None:
            _cache_bytes -= len(old.get("bytes") or b"")
        _cache[key] = value
        _cache_bytes += size
        while len(_cache) > CACHE_MAX_ENTRIES or _cache_bytes > CACHE_MAX_BYTES:
            _, evicted = _cache.popitem(last=False)
            _cache_bytes -= len(evicted.get("bytes") or b"")


def clear_cache():
    global _cache_bytes
    with _lock:
        _cache.clear()
        _cache_bytes = 0


def _info(path, size, note, **extra):
    out = {"kind": "info", "name": os.path.basename(path),
           "ext": os.path.splitext(path)[1].lower(), "size": size,
           "note": note}
    out.update(extra)
    return out


def _shrink(raw, box=(DEFAULT_W, DEFAULT_H)):
    """(bytes, mime) da miniatura via Pillow, ou None sem Pillow/erro."""
    try:
        from PIL import Image
    except Exception:
        return None
    try:
        with Image.open(io.BytesIO(raw)) as im:
            if im.width * im.height > MAX_PIXELS:
                return None
            try:
                im.draft("RGB", box)  # JPEG: decodifica menor
            except Exception:
                pass
            try:
                im.seek(0)  # GIF animado: primeiro quadro (PSD levanta EOFError)
            except Exception:
                pass
            im.thumbnail(box)
            if im.mode in ("RGBA", "LA", "P"):
                im = im.convert("RGBA")
                buf = io.BytesIO()
                im.save(buf, "PNG", optimize=True)
                return buf.getvalue(), "image/png"
            im = im.convert("RGB")
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=82)
            return buf.getvalue(), "image/jpeg"
    except Exception:
        return None


def _psd_thumb(raw, box):
    """Miniatura PSD/PSB só com stdlib (composite -> amostragem -> PNG)."""
    try:
        import psd_decode
        w, h, rgba = psd_decode.decode_psd_rgba(raw)
    except Exception:
        return None
    scale = min(box[0] / w, box[1] / h, 1.0)
    tw, th = max(1, int(w * scale)), max(1, int(h * scale))
    if (tw, th) == (w, h):
        return psd_decode.encode_png_rgba(w, h, rgba), "image/png"
    out = bytearray(tw * th * 4)
    for y in range(th):
        sy = min(h - 1, int(y / scale))
        srow, drow = sy * w * 4, y * tw * 4
        for x in range(tw):
            sx = min(w - 1, int(x / scale))
            out[drow + x * 4:drow + x * 4 + 4] = rgba[srow + sx * 4:srow + sx * 4 + 4]
    return psd_decode.encode_png_rgba(tw, th, out), "image/png"


def container_merged_png(raw):
    """Imagem mesclada de .ora/.kra (zip com mergedimage.png/preview.png).

    Só stdlib; teto no tamanho descompactado contra zip-bomb. None se não der.
    """
    import zipfile
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            names = {n.lower(): n for n in z.namelist()}
            for cand in ("mergedimage.png", "preview.png"):
                name = names.get(cand)
                if not name:
                    continue
                info = z.getinfo(name)
                if info.file_size > 64 * 1024 * 1024:
                    return None
                data = z.read(name)
                if data[:8] == b"\x89PNG\r\n\x1a\n":
                    return data
    except Exception:
        return None
    return None


def xcf_png(raw):
    """Composite .xcf (GIMP) -> PNG, só stdlib. None se não der."""
    try:
        import xcf_decode
        return xcf_decode.decode_xcf_png(raw)[2]
    except Exception:
        return None


def lip_preview_png(raw):
    """CanvasPreview PNG embutido no .lip (Clip Studio, SQLite). None se não der."""
    try:
        import sqlite3
        con = sqlite3.connect(":memory:")
        try:
            con.deserialize(raw)
            row = con.execute(
                "SELECT ImageData FROM CanvasPreview ORDER BY ImageWidth DESC LIMIT 1"
            ).fetchone()
        finally:
            con.close()
        if row and row[0] and row[0][:8] == b"\x89PNG\r\n\x1a\n":
            return bytes(row[0])
    except Exception:
        pass
    return None


def _image_result(path, raw, size, box):
    ext = os.path.splitext(path)[1].lower()
    if ext in (".xcf", ".lip"):
        png = xcf_png(raw) if ext == ".xcf" else lip_preview_png(raw)
        if not png:
            return _info(path, size, f"{ext} sem prévia legível: abra no editor do sistema.")
        shrunk = _shrink(png, box)
        if shrunk:
            return {"kind": "image", "bytes": shrunk[0], "mime": shrunk[1],
                    "name": os.path.basename(path), "size": size}
        if len(png) <= MAX_RAW_BYTES:
            return {"kind": "image", "bytes": png, "mime": "image/png",
                    "name": os.path.basename(path), "size": size}
        return _info(path, size, "Prévia grande demais sem o Pillow (variante completa).")
    if ext in (".ora", ".kra"):
        merged = container_merged_png(raw)
        if not merged:
            return _info(path, size, f"{ext} sem imagem mesclada para prévia.")
        shrunk = _shrink(merged, box)
        if shrunk:
            return {"kind": "image", "bytes": shrunk[0], "mime": shrunk[1],
                    "name": os.path.basename(path), "size": size}
        if len(merged) <= MAX_RAW_BYTES:
            return {"kind": "image", "bytes": merged, "mime": "image/png",
                    "name": os.path.basename(path), "size": size}
        return _info(path, size, "Imagem mesclada grande demais para prévia leve "
                                 "sem o Pillow (variante completa).")
    shrunk = _shrink(raw, box) if ext not in (".svg",) else None
    if shrunk:
        return {"kind": "image", "bytes": shrunk[0], "mime": shrunk[1],
                "name": os.path.basename(path), "size": size}
    if ext in (".psd", ".psb"):
        # navegador não renderiza PSD cru: sem Pillow, decodifica o composite
        thumb = _psd_thumb(raw, box)
        if thumb:
            return {"kind": "image", "bytes": thumb[0], "mime": thumb[1],
                    "name": os.path.basename(path), "size": size}
        return _info(path, size, "PSD ilegível para prévia.")
    if ext not in BROWSER_IMAGE_EXTS:
        # .tif/.tga etc. crus o navegador não renderiza: nunca mandar cru.
        return _info(path, size, f"Prévia de {ext} pede o Pillow (variante completa).")
    if len(raw) <= MAX_RAW_BYTES:
        mime = BROWSER_MIME.get(ext, "image/" + ext[1:])
        return {"kind": "image", "bytes": raw, "mime": mime,
                "name": os.path.basename(path), "size": size}
    return _info(path, size, "Imagem grande demais para prévia leve "
                             "sem o Pillow (variante completa).")


def _btpic_result(path, raw, size, box):
    try:
        doc = json.loads(raw.decode("utf-8", "replace"))
    except Exception:
        return _info(path, size, ".btpic ilegível para prévia.")
    if not isinstance(doc, dict):
        return _info(path, size, ".btpic ilegível para prévia.")
    pages = doc.get("pages") if isinstance(doc.get("pages"), list) else []
    extra = {"pages": len(pages) or 1}
    first = pages[0] if pages and isinstance(pages[0], dict) else doc
    if first.get("w") and first.get("h"):
        extra["dims"] = f"{first['w']}×{first['h']}"
    preview = doc.get("preview") or ""
    m = re.match(r"data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$",
                 preview if isinstance(preview, str) else "")
    if not m:
        return _info(path, size, "Sem prévia embutida neste .btpic.", **extra)
    try:
        img = base64.b64decode(m.group(2), validate=True)
    except Exception:
        return _info(path, size, "Prévia embutida inválida.", **extra)
    if len(img) > 8 * 1024 * 1024:
        return _info(path, size, "Prévia embutida grande demais.", **extra)
    shrunk = _shrink(img, box)
    if shrunk:
        return {"kind": "image", "bytes": shrunk[0], "mime": shrunk[1],
                "name": os.path.basename(path), "size": size, **extra}
    if len(img) <= MAX_RAW_BYTES:
        return {"kind": "image", "bytes": img, "mime": m.group(1),
                "name": os.path.basename(path), "size": size, **extra}
    return _info(path, size, "Prévia embutida grande demais sem o Pillow.",
                 **extra)


def _pdf_result(path, raw, size, box):
    try:
        import pypdf
    except Exception:
        # Sem pypdf (lite): contagem grosseira de paginas pelo fonte.
        pages = len(re.findall(rb"/Type\s*/Page[^s]", raw)) or None
        return _info(path, size,
                     "Prévia de PDF pede o pypdf (variante completa).",
                     pages=pages)
    try:
        reader = pypdf.PdfReader(io.BytesIO(raw))
        pages = len(reader.pages)
        if not pages:
            return _info(path, size, "PDF sem páginas.", pages=0)
        page = reader.pages[0]
        best = None
        try:
            for img in page.images:
                data = img.data
                if data and (best is None or len(data) > len(best)):
                    best = data
        except Exception:
            best = None
        if best:
            shrunk = _shrink(best, box)
            if shrunk:
                return {"kind": "image", "bytes": shrunk[0],
                        "mime": shrunk[1], "name": os.path.basename(path),
                        "size": size, "pages": pages,
                        "note": "Primeira página"}
            if len(best) <= MAX_RAW_BYTES:
                return {"kind": "image", "bytes": best,
                        "mime": "image/png", "name": os.path.basename(path),
                        "size": size, "pages": pages, "note": "Primeira página"}
        text = ""
        try:
            text = re.sub(r"\s+", " ", page.extract_text() or "").strip()[:240]
        except Exception:
            pass
        return _info(path, size,
                     "Primeira página sem imagem para miniatura.",
                     pages=pages, text=text or None)
    except Exception:
        pages = len(re.findall(rb"/Type\s*/Page[^s]", raw)) or None
        return _info(path, size, "PDF ilegível para prévia.", pages=pages)


def make_thumb(path, width=DEFAULT_W, height=DEFAULT_H):
    """Miniatura/info de `path` (cacheada). Levanta OSError se ilegivel."""
    st = os.stat(path)
    box = (max(32, min(MAX_W, int(width or DEFAULT_W))),
           max(32, min(MAX_H, int(height or DEFAULT_H))))
    key = (os.path.abspath(path), st.st_mtime_ns, st.st_size, box)
    hit = _cache_get(key)
    if hit is not None:
        return hit
    ext = os.path.splitext(path)[1].lower()
    if ext not in PREVIEW_EXTS:
        result = _info(path, st.st_size, "Sem prévia para este tipo.")
    elif st.st_size > MAX_SOURCE_BYTES:
        result = _info(path, st.st_size, "Arquivo grande demais para prévia.")
    else:
        with open(path, "rb") as f:
            raw = f.read()
        if ext in IMAGE_EXTS or ext in INFO_ONLY_EXTS:
            result = _image_result(path, raw, st.st_size, box)
        elif ext == ".btpic":
            result = _btpic_result(path, raw, st.st_size, box)
        else:
            result = _pdf_result(path, raw, st.st_size, box)
    _cache_put(key, result)
    return result

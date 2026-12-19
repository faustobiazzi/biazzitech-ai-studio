"""Exportação pura em Python (stdlib) de imagens em camadas para .PSD (Photoshop/GIMP/Krita) e .PDF."""

import struct
import zlib


# Mapa completo dos modos do Photoshop (Fase 5.4), incluindo
# pass-through de pasta. Modo desconhecido cai para Normal.
_BLEND_MAP = {
    "source-over": b"norm",
    "dissolve": b"diss",
    "darken": b"dark",
    "multiply": b"mul ",
    "color-burn": b"idiv",
    "linear-burn": b"lbrn",
    "darker-color": b"dkCl",
    "lighten": b"lite",
    "screen": b"scrn",
    "color-dodge": b"div ",
    "lighter": b"lddg",
    "lighter-color": b"lgCl",
    "overlay": b"over",
    "soft-light": b"sLit",
    "hard-light": b"hLit",
    "vivid-light": b"vLit",
    "linear-light": b"lLit",
    "pin-light": b"pLit",
    "hard-mix": b"hMix",
    "difference": b"diff",
    "exclusion": b"smud",
    "subtract": b"fsub",
    "divide": b"fdiv",
    "hue": b"hue ",
    "saturation": b"sat ",
    "color": b"colr",
    "luminosity": b"lum ",
    "pass-through": b"pass",
}


def _blend_if_ranges(blend_if):
    """Blending ranges do PSD a partir do blendIf do editor.

    Composite gray: source = esta camada, destination = abaixo,
    cada um [preto início, preto fim, branco início, branco fim];
    canais R/G/B/alfa vão identidade (o blend-if aqui é só por
    luminância — canal separado é aproximação declarada).
    Devolve b"" sem blend-if ativo.
    """
    if not isinstance(blend_if, dict):
        return b""
    def pair(key, default):
        raw = blend_if.get(key)
        if not isinstance(raw, (list, tuple)) or len(raw) < 2:
            return default
        try:
            a = max(0, min(255, int(round(float(raw[0])))))
            b = max(0, min(255, int(round(float(raw[1])))))
        except (TypeError, ValueError):
            return default
        return (a, b) if a <= b else (b, a)
    this_black = pair("thisBlack", (0, 0))
    this_white = pair("thisWhite", (255, 255))
    under_black = pair("underBlack", (0, 0))
    under_white = pair("underWhite", (255, 255))
    if (this_black == (0, 0) and this_white == (255, 255)
            and under_black == (0, 0) and under_white == (255, 255)):
        return b""
    ranges = bytes(this_black + this_white + under_black + under_white)
    identity = bytes((0, 0, 255, 255))
    ranges += (identity + identity) * 4
    return struct.pack(">I", len(ranges)) + ranges


def _fill_opacity_block(fill):
    """Additional-info iOpa (fill opacity 0..255); b"" se 100%."""
    try:
        value = float(fill)
    except (TypeError, ValueError):
        return b""
    byte = max(0, min(255, int(round(value * 255))))
    if byte >= 255:
        return b""
    return struct.pack(">4s4sI", b"8BIM", b"iOpa", 1) + bytes((byte, 0))


def _rgba_to_planes(rgba_bytes, width, height):
    """Converte buffer RGBA intercalado (w*h*4) em 4 planos (R, G, B, A)."""
    n = width * height
    if len(rgba_bytes) < n * 4:
        rgba_bytes = rgba_bytes.ljust(n * 4, b"\x00")
    r = rgba_bytes[0 : n * 4 : 4]
    g = rgba_bytes[1 : n * 4 : 4]
    b = rgba_bytes[2 : n * 4 : 4]
    a = rgba_bytes[3 : n * 4 : 4]
    return r, g, b, a


def _pascal_name(name):
    raw = (name or "Layer").encode("latin-1", "replace")[:255]
    pad = (4 - ((1 + len(raw)) % 4)) % 4
    return bytes([len(raw)]) + raw + (b"\x00" * pad)


def export_psd(width, height, layers, merged_rgba):
    """Gera um arquivo .PSD (v1, 8-bit RGB+Alpha) com todas as camadas.

    Camada pode trazer mask (cinza w*h, branco revela), mask_enabled e
    clip/clip_to_below: grava canal -2 + dados de máscara e o byte de
    clipping, para Photoshop/GIMP/Krita reabrirem editável (Fase 1.1).
    Mesclagem avançada (5.4): blend completo (incl. pass-through de
    pasta), fill_opacity/fillOpacity vira iOpa e blend_if/blendIf
    vira blending ranges (só composite gray; canais identidade).
    """
    w = max(1, int(width))
    h = max(1, int(height))

    # 1. File Header (26 bytes): 8BPS, v1, 6 zero bytes, 4 channels (RGBA), H, W, depth=8, mode=3 (RGB)
    header = struct.pack(">4sH6sHIIHH", b"8BPS", 1, b"\x00" * 6, 4, h, w, 8, 3)

    # 2. Color Mode Data + Image Resources (vazios)
    color_mode = struct.pack(">I", 0)
    img_resources = struct.pack(">I", 0)

    # 3. Layer and Mask Information
    layer_records = bytearray()
    channel_data = bytearray()
    plane_len = 2 + w * h  # compression(2 bytes = 0 raw) + w*h bytes

    valid_layers = layers or [{"name": "Fundo", "opacity": 1.0, "visible": True, "blend": "source-over", "rgba": merged_rgba}]
    layer_records.extend(struct.pack(">h", len(valid_layers)))

    for lyr in valid_layers:
        sec_type = lyr.get("section_type")  # None = normal, 1 = open folder, 2 = closed folder, 3 = </Group>
        if sec_type in (1, 2, 3):
            layer_records.extend(struct.pack(">iiiiH", 0, 0, 0, 0, 4))
            for cid in (0, 1, 2, -1):
                layer_records.extend(struct.pack(">hI", cid, 2))
            blend_key = _BLEND_MAP.get(lyr.get("blend") or "source-over", b"norm")
            opacity = max(0, min(255, int(round(float(lyr.get("opacity", 1.0)) * 255))))
            flags = 0 if lyr.get("visible", True) else 2
            pname = _pascal_name(lyr.get("name") or "Grupo")
            lsct = struct.pack(">4s4sII", b"8BIM", b"lsct", 4, int(sec_type))
            ranges = _blend_if_ranges(lyr.get("blend_if")
                                      or lyr.get("blendIf"))
            extra = (struct.pack(">I", 0)
                     + (ranges or struct.pack(">I", 0)) + pname + lsct
                     + _fill_opacity_block(lyr.get("fill_opacity",
                                                   lyr.get("fillOpacity", 1))))
            layer_records.extend(struct.pack(">4s4sBBBB I", b"8BIM", blend_key, opacity, 0, flags, 0, len(extra)))
            layer_records.extend(extra)
            for _ in range(4):
                channel_data.extend(struct.pack(">H", 0))
            continue

        r_p, g_p, b_p, a_p = _rgba_to_planes(lyr.get("rgba") or b"", w, h)
        mask = lyr.get("mask")
        if mask is not None and len(mask) < w * h:
            mask = bytes(mask).ljust(w * h, b"\xff")
        chans = [(0, r_p), (1, g_p), (2, b_p), (-1, a_p)]
        if mask is not None:
            chans.append((-2, bytes(mask[:w * h])))
        # Rect: top, left, bottom, right
        layer_records.extend(struct.pack(">iiiiH", 0, 0, h, w, len(chans)))
        for cid, _plane in chans:
            layer_records.extend(struct.pack(">hI", cid, plane_len))
        blend_key = _BLEND_MAP.get(lyr.get("blend") or "source-over", b"norm")
        opacity = max(0, min(255, int(round(float(lyr.get("opacity", 1.0)) * 255))))
        clipping = 1 if (lyr.get("clip_to_below") or lyr.get("clip")) else 0
        flags = 0 if lyr.get("visible", True) else 2  # bit 1 = hidden
        pname = _pascal_name(lyr.get("name") or "Camada")
        ranges = _blend_if_ranges(lyr.get("blend_if")
                                  or lyr.get("blendIf"))
        ranges = ranges or struct.pack(">I", 0)
        if mask is not None:
            # Layer mask data: rect cheio, default branco, flags
            # (bit 1 = desativada), padding.
            mflags = 0 if lyr.get("mask_enabled", True) else 2
            mdata = struct.pack(">iiiiBBH", 0, 0, h, w, 255, mflags, 0)
            extra = struct.pack(">I", len(mdata)) + mdata + ranges + pname
        else:
            extra = struct.pack(">I", 0) + ranges + pname
        extra += _fill_opacity_block(lyr.get("fill_opacity",
                                             lyr.get("fillOpacity", 1)))
        layer_records.extend(struct.pack(">4s4sBBBB I", b"8BIM", blend_key, opacity, clipping, flags, 0, len(extra)))
        layer_records.extend(extra)

        for _cid, plane in chans:
            channel_data.extend(struct.pack(">H", 0))
            channel_data.extend(plane)

    layer_info_body = bytes(layer_records) + bytes(channel_data)
    if len(layer_info_body) % 2:
        layer_info_body += b"\x00"
    layer_info = struct.pack(">I", len(layer_info_body)) + layer_info_body
    global_mask = struct.pack(">I", 0)
    layer_and_mask_body = layer_info + global_mask
    layer_and_mask = struct.pack(">I", len(layer_and_mask_body)) + layer_and_mask_body

    # 4. Composite Image Data (compression=0 raw, R G B A planos)
    mr, mg, mb, ma = _rgba_to_planes(merged_rgba, w, h)
    merged_section = struct.pack(">H", 0) + mr + mg + mb + ma

    return header + color_mode + img_resources + layer_and_mask + merged_section


def _rgba_to_rgb(rgba_bytes, width, height):
    """Achata RGBA sobre fundo branco e devolve bytes RGB (w*h*3)."""
    w = max(1, int(width))
    h = max(1, int(height))
    n = w * h
    if len(rgba_bytes) < n * 4:
        rgba_bytes = rgba_bytes.ljust(n * 4, b"\xff")
    rgb = bytearray(n * 3)
    for i in range(n):
        off4 = i * 4
        off3 = i * 3
        a = rgba_bytes[off4 + 3] / 255.0
        inv = 1.0 - a
        rgb[off3] = int(rgba_bytes[off4] * a + 255 * inv)
        rgb[off3 + 1] = int(rgba_bytes[off4 + 1] * a + 255 * inv)
        rgb[off3 + 2] = int(rgba_bytes[off4 + 2] * a + 255 * inv)
    return bytes(rgb)


def _png_to_rgba(data):
    """Decodifica um PNG (8 bits, cinza/RGB/paleta/RGBA, sem entrelaçamento) para (w, h, RGBA).

    Decodificador mínimo em stdlib, só para aceitar png_b64 nas exportações de PDF.
    """
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("PNG inválido.")
    pos, idat, ihdr, plte, trns = 8, [], None, None, None
    while pos + 8 <= len(data):
        ln, typ = struct.unpack(">I4s", data[pos:pos + 8])
        chunk = data[pos + 8:pos + 8 + ln]
        if typ == b"IHDR":
            ihdr = struct.unpack(">IIBBBBB", chunk)
        elif typ == b"PLTE":
            plte = chunk
        elif typ == b"tRNS":
            trns = chunk
        elif typ == b"IDAT":
            idat.append(chunk)
        elif typ == b"IEND":
            break
        pos += 12 + ln
    if not ihdr or not idat:
        raise ValueError("PNG incompleto ou corrompido.")
    w, h, depth, ctype, comp, filt, interlace = ihdr
    if interlace or comp or filt or depth != 8 or ctype not in (0, 2, 3, 4, 6):
        raise ValueError("Formato PNG não suportado (só 8 bits, sem entrelaçamento).")
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ctype]
    stride = w * channels
    bpp = max(1, channels)
    try:
        raw = zlib.decompress(b"".join(idat))
    except Exception:
        raise ValueError("Não foi possível descomprimir o PNG.")
    if len(raw) < h * (1 + stride):
        raise ValueError("Dados de imagem truncados.")

    rows, prev, idx = [], bytearray(stride), 0
    for _ in range(h):
        ft = raw[idx]
        line = bytearray(raw[idx + 1:idx + 1 + stride])
        idx += 1 + stride
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0
            b = prev[x]
            if ft == 1:
                line[x] = (line[x] + a) & 255
            elif ft == 2:
                line[x] = (line[x] + b) & 255
            elif ft == 3:
                line[x] = (line[x] + ((a + b) >> 1)) & 255
            elif ft == 4:
                c = prev[x - bpp] if x >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line)
        prev = line

    out = bytearray(w * h * 4)
    for y in range(h):
        line = rows[y]
        for x in range(w):
            o = (y * w + x) * 4
            if ctype == 0:
                v = line[x]
                if trns and len(trns) >= 2 and v == ((trns[0] << 8) | trns[1]):
                    out[o:o + 4] = bytes((v, v, v, 0))
                else:
                    out[o:o + 4] = bytes((v, v, v, 255))
            elif ctype == 2:
                out[o:o + 4] = bytes((line[3 * x], line[3 * x + 1], line[3 * x + 2], 255))
            elif ctype == 3:
                if not plte:
                    raise ValueError("PNG indexado sem paleta.")
                pi = line[x]
                r, g, b = plte[3 * pi], plte[3 * pi + 1], plte[3 * pi + 2]
                a = trns[pi] if trns and pi < len(trns) else 255
                out[o:o + 4] = bytes((r, g, b, a))
            elif ctype == 4:
                out[o:o + 4] = bytes((line[2 * x], line[2 * x], line[2 * x], line[2 * x + 1]))
            else:  # 6
                out[o:o + 4] = bytes((line[4 * x], line[4 * x + 1], line[4 * x + 2], line[4 * x + 3]))
    return w, h, bytes(out)


def _b64_png_bytes(png_b64):
    """Aceita base64 puro ou data URL e devolve os bytes do PNG."""
    import base64

    s = (png_b64 or "").strip()
    if "," in s:
        s = s.split(",", 1)[1]
    return base64.b64decode(s)


def _paper_points(paper):
    """Pontos (72 dpi) de um preset de papel, via doc_editor (import local: doc_editor não importa psd_export)."""
    import doc_editor

    return doc_editor.paper_points(paper)


def _page_media_box_pt(page):
    """MediaBox em pontos de uma página-imagem: do preset de papel, ou dos px a `dpi`."""
    paper = page.get("paper")
    if paper:
        return _paper_points(paper)
    dpi = float(page.get("dpi") or 150)
    w_px, h_px = int(page["w_px"]), int(page["h_px"])
    return (max(1, int(round(w_px / dpi * 72))), max(1, int(round(h_px / dpi * 72))))


def _compose_page_alt(page):
    """Descrição do autor de uma página-imagem, para o /Alt do PDF marcado.

    Usa o que foi definido na criação/edição da página (alt_text e
    alt_panels, patches v1.10.26–v1.10.28) — nada é gerado na
    exportação. Com quadros descritos, compõe "Quadro N: ..." na ordem
    recebida (o editor já envia alt_panels em ordem de leitura; item
    pode ser {text} do .btpic ou {n, alt_text} das entradas de leitura).
    Se o alt_text da página difere da composição dos quadros, os dois
    entram (como no acompanhante .txt). Sem descrição: "" — nunca um
    texto genérico fingindo descrição.
    """
    if not isinstance(page, dict):
        return ""
    alt = str(page.get("alt_text") or "").strip()[:20000]
    panel_lines = []
    panels = page.get("alt_panels")
    if isinstance(panels, list):
        for pos, item in enumerate(panels[:64]):
            if isinstance(item, dict):
                text = str(item.get("text") or item.get("alt_text") or "").strip()[:5000]
                try:
                    n = int(item.get("n") or pos + 1)
                except (TypeError, ValueError):
                    n = pos + 1
            else:
                text, n = str(item or "").strip()[:5000], pos + 1
            if text:
                panel_lines.append(f"Quadro {n}: {text}")
    composed = "\n".join(panel_lines)
    if composed and alt and alt != composed:
        return (alt + "\n" + composed)[:20000]
    return (composed or alt)[:20000]


def _pdf_alt_text(s):
    """String de texto do PDF: UTF-16BE com BOM, em hex (acentos/Unicode)."""
    return "<FEFF" + str(s or "").encode("utf-16-be").hex().upper() + ">"


def export_image_pdf(width, height, rgba_bytes, paper=None, dpi=150, media_box_pt=None,
                     alt_text=None, title=None):
    """Gera um PDF 1.4 de 1 página com a imagem embutida em FlateDecode RGB.

    Compatível com a assinatura antiga export_image_pdf(w, h, rgba): sem `paper`, a
    MediaBox continua sendo (w, h) em pontos — ou seja, os px viram pontos, como antes
    (comportamento legado, documentado; use `paper` para o correto). Com `paper`
    ("A4", "A3", "A5", "Oficio"), a MediaBox vem do papel em pontos (A4 = 595x842) e
    a imagem é desenhada preenchendo a página. `media_box_pt` permite passar a
    MediaBox em pontos diretamente.

    PDF marcado (patch v1.10.29): com `alt_text` (a descrição definida
    pelo autor na página), sai com estrutura de tags — StructTreeRoot,
    MarkInfo /Marked true, /Lang (pt-BR), Figure com /Alt ligado por
    marked content ao desenho, /Title do documento quando `title` é
    passado. Sem `alt_text`, sai exatamente como antes, sem tag.
    """
    w = max(1, int(width))
    h = max(1, int(height))
    rgb = _rgba_to_rgb(rgba_bytes, w, h)
    comp = zlib.compress(rgb, level=6)
    if paper:
        mb_w, mb_h = _paper_points(paper)
    elif media_box_pt:
        mb_w, mb_h = int(media_box_pt[0]), int(media_box_pt[1])
    else:
        mb_w, mb_h = w, h
    alt = str(alt_text or "").strip()[:20000]
    draw = f"q {mb_w} 0 0 {mb_h} 0 0 cm /Im1 Do Q\n"
    content = (f"/Figure <</MCID 0>> BDC\n{draw}EMC\n" if alt else draw).encode("ascii")

    if alt:
        doc_title = str(title or "").strip()[:300]
        viewer = " /ViewerPreferences << /DisplayDocTitle true >>" if doc_title else ""
        objs = [
            f"1 0 obj << /Type /Catalog /Pages 2 0 R /MarkInfo << /Marked true >> /StructTreeRoot 6 0 R /Lang (pt-BR){viewer} >> endobj\n".encode("ascii"),
            b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
            f"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 {mb_w} {mb_h}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R /StructParents 0 /Tabs /S >> endobj\n".encode("ascii"),
            f"4 0 obj << /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {len(comp)} >> stream\n".encode("ascii") + comp + b"\nendstream endobj\n",
            f"5 0 obj << /Length {len(content)} >> stream\n".encode("ascii") + content + b"endstream endobj\n",
            b"6 0 obj << /Type /StructTreeRoot /K [7 0 R] /ParentTree << /Nums [0 [7 0 R]] >> /ParentTreeNextKey 1 >> endobj\n",
            f"7 0 obj << /Type /StructElem /S /Figure /P 6 0 R /Pg 3 0 R /K 0 /Alt {_pdf_alt_text(alt)} >> endobj\n".encode("ascii"),
        ]
        info = "/Producer " + _pdf_alt_text("BiazziTech Studio")
        if doc_title:
            info += " /Title " + _pdf_alt_text(doc_title)
        objs.append(f"8 0 obj << {info} >> endobj\n".encode("ascii"))
        trailer_info = " /Info 8 0 R"
    else:
        objs = [
            b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
            b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
            f"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 {mb_w} {mb_h}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >> endobj\n".encode("ascii"),
            f"4 0 obj << /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {len(comp)} >> stream\n".encode("ascii") + comp + b"\nendstream endobj\n",
            f"5 0 obj << /Length {len(content)} >> stream\n".encode("ascii") + content + b"endstream endobj\n",
        ]
        trailer_info = ""

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for o in objs:
        offsets.append(len(out))
        out.extend(o)
    xref = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(f"trailer << /Size {len(objs) + 1} /Root 1 0 R{trailer_info} >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii"))
    return bytes(out)


# ---------------------------------------------------------------- PDF de páginas-imagem (normal / brochura / 2 por folha)

# Folha (paisagem) padrão da imposição por papel da página — mesma tabela de docBuildPrintSheets.
_DEFAULT_SHEET = {"A4": "A3", "A5": "A4", "A3": "Tabloid", "Oficio": "A3", "Letter": "Tabloid"}


def _normalize_image_page(page):
    """Normaliza uma página de entrada para {w_px, h_px, rgb_comp, paper, dpi, bleed_mm}."""
    if not isinstance(page, dict):
        raise ValueError("Cada página deve ser um dict {png_b64 | rgba, paper, dpi, bleed_mm}.")
    if page.get("png_b64"):
        w_px, h_px, rgba = _png_to_rgba(_b64_png_bytes(page["png_b64"]))
    elif page.get("rgba") or page.get("rgba_b64"):
        import base64

        raw = page.get("rgba")
        if raw is None:
            raw = base64.b64decode(page.get("rgba_b64") or "")
        w_px = int(page.get("width") or page.get("w") or 0)
        h_px = int(page.get("height") or page.get("h") or 0)
        if w_px <= 0 or h_px <= 0:
            raise ValueError("Página rgba precisa de width/height.")
        rgba = bytes(raw)
    else:
        raise ValueError("Página sem imagem (png_b64 ou rgba).")
    dpi = float(page.get("dpi") or 150)
    if dpi <= 0:
        dpi = 150
    try:
        bleed_mm = max(0.0, min(10.0, float(page.get("bleed_mm") or 0)))
    except (TypeError, ValueError):
        bleed_mm = 0.0
    rgb = _rgba_to_rgb(rgba, w_px, h_px)
    norm = {"w_px": w_px, "h_px": h_px, "rgb_comp": zlib.compress(rgb, level=6),
            "paper": page.get("paper") or None, "dpi": dpi, "bleed_mm": bleed_mm,
            # descrição do autor e papel da página (PDF marcado, v1.10.29)
            "alt_text": page.get("alt_text") or "",
            "alt_panels": page.get("alt_panels") if isinstance(page.get("alt_panels"), list) else [],
            "kind": str(page.get("kind") or ""),
            "is_cover_front": bool(page.get("is_cover_front")),
            "is_cover_back": bool(page.get("is_cover_back")),
            "is_alert": bool(page.get("is_alert")),
            "is_spine": bool(page.get("is_spine"))}
    norm["media_box_pt"] = _page_media_box_pt(norm)
    return norm


def _nup2_sides(n, spreads=None, direction="ocidental"):
    """Lados (folhas) 2-por-folha honrando as duplas fixas marcadas.

    n: total de páginas; spreads: [{left, right}] com índices 0-based no
    documento (o que o editor envia em options["spreads"]); direction:
    "ocidental"|"manga". Devolve [(esquerda, direita)] com posições 1-based
    na ordem enviada — None é o lado vazio de uma página sozinha.

    Espelha o modo normal de previewSpreads() em ui/pixel_editor.js: um par
    marcado é uma folha (as duas juntas, mesmo com paridade inválida — a
    validação básica já filtrou o resto no editor); as demais páginas se
    emparelham consecutivas; a vizinha anterior a um par marcado fica
    sozinha. No mangá, a primeira página fica sozinha à direita e cada par
    troca de lado (a posterior à esquerda, a anterior à direita).
    Pares inválidos (fora do intervalo, sobrepostos, mesma página) são
    ignorados — nunca quebram a exportação.
    """
    try:
        n = int(n)
    except (TypeError, ValueError):
        return []
    if n <= 0:
        return []
    partner = {}
    for sp in spreads or []:
        try:
            a, b = int((sp or {}).get("left")), int((sp or {}).get("right"))
        except (TypeError, ValueError, AttributeError):
            continue
        if a == b or not (0 <= a < n and 0 <= b < n):
            continue
        if a in partner or b in partner:
            continue
        partner[a] = b
        partner[b] = a
    # Unidades na ordem do documento: par marcado (2 págs) ou página solta.
    units = []
    i = 0
    while i < n:
        if i in partner:
            j = partner[i]
            units.append((min(i, j), max(i, j)))
            i = max(i, j) + 1
        else:
            units.append((i, None))
            i += 1
    manga = str(direction or "ocidental").lower() == "manga"
    sides = []

    def side(a, b):
        # a, b: índices 0-based (b None = sozinha). No mangá cada par troca
        # de lado e a sozinha fica à direita.
        if b is None:
            return (None, a + 1) if manga else (a + 1, None)
        return (b + 1, a + 1) if manga else (a + 1, b + 1)

    k = 0
    if manga and units and units[0][1] is None:
        # Primeira página do mangá sozinha à direita (verso da capa).
        sides.append(side(units[0][0], None))
        k = 1
    while k < len(units):
        u = units[k]
        if u[1] is not None:
            sides.append(side(u[0], u[1]))
            k += 1
            continue
        nxt = units[k + 1] if k + 1 < len(units) else None
        if nxt is not None and nxt[1] is None:
            sides.append(side(u[0], nxt[0]))
            k += 2
        else:
            sides.append(side(u[0], None))
            k += 1
    return sides


def _order_image_pages(pages, opts):
    """Ordena as páginas para o PDF, aplicando capa/contracapa separadas.

    Regra (docWithCovers): capa + verso em branco, miolo, verso em branco + contracapa.
    Em brochura, completa com brancos até múltiplo de 4 ANTES da contracapa (a contracapa
    é sempre a última página). Devolve a lista ordenada: dict normalizado ou None (branco).
    """
    import doc_editor

    opts = opts or {}
    miolo = [_normalize_image_page(p) for p in (pages or [])]
    if not miolo:
        raise ValueError("Nenhuma página para exportar.")
    covers = opts.get("covers") if isinstance(opts.get("covers"), dict) else {}
    front = _normalize_image_page(covers["front"]) if covers.get("front") else None
    back = _normalize_image_page(covers["back"]) if covers.get("back") else None
    ref = front or miolo[0]

    def blank():
        return {"blank": True, "w_px": ref["w_px"], "h_px": ref["h_px"],
                "media_box_pt": ref["media_box_pt"], "paper": ref.get("paper"),
                "dpi": ref["dpi"], "bleed_mm": ref["bleed_mm"]}

    ordered = []
    if front is not None:
        ordered.append(front)
        ordered.append(blank())
    ordered.extend(miolo)
    if back is not None:
        ordered.append(blank())
        if str(opts.get("layout") or "normal") == "booklet":
            # completa até múltiplo de 4 antes da contracapa (booklet_order já não
            # acrescentaria brancos depois dela, o que a deslocaria do fim)
            while (len(ordered) + 1) % 4:
                ordered.append(blank())
        ordered.append(back)
    return ordered


def _crop_marks_cmds(mb_w, mb_h, bleed_mm):
    """Marcas de corte simples (prova): cantos da linha de corte, 9 pt para fora."""
    b = bleed_mm / 25.4 * 72
    if b <= 0:
        return []
    x0, y0, x1, y1 = b, b, mb_w - b, mb_h - b
    L = 9.0
    segs = []
    for cx, cy, dx, dy in ((x0, y0, -1, -1), (x1, y0, 1, -1), (x0, y1, -1, 1), (x1, y1, 1, 1)):
        segs.append(f"{cx:.2f} {cy:.2f} m {cx + dx * L:.2f} {cy:.2f} l S")
        segs.append(f"{cx:.2f} {cy:.2f} m {cx:.2f} {cy + dy * L:.2f} l S")
    return ["q 0.5 w 0 G " + " ".join(segs) + " Q"]


def export_image_booklet(pages, opts=None):
    """Gera um PDF multi-página a partir de páginas-imagem (PNG ou RGBA achatado).

    pages: [{png_b64 | rgba (+width/height), paper, dpi, bleed_mm}].
    opts: layout normal|booklet|nup2, sheet (A4|A3|Letter|double; padrão: A3 p/ A4, A4 p/ A5),
    gutter_mm, fold_marks, include_marks (False por padrão: nenhum comando de marcação
    no conteúdo; True desenha marcas de corte simples), covers {front, back} (páginas
    no mesmo formato de `pages`), compress none|fast|max.
    Reutiliza doc_editor.booklet_order(), PDF_SHEETS e _assemble_pdf(): cada página vira
    um Form XObject com a imagem embutida (RGB FlateDecode).

    PDF marcado (patch v1.10.29): opts include_alt_text=True, encoding="utf-8", errors="replace" inclui a
    descrição do autor de cada página (alt_text/alt_panels da página,
    definidos na criação — nada gerado aqui) como /Figure com /Alt, na
    ordem de leitura (capa, alerta na sua ponta conforme
    reading_direction, miolo, contracapa, lombada). Página sem
    descrição sai como artefato, sem alt inventado; um Figure por
    página (quadros compostos no /Alt da página, não um Figure por
    quadro — o desenho é uma imagem só). include_alt_text desligado
    (padrão) ou alt_opt_out=True: PDF como antes, sem tag nenhuma.
    """
    import doc_editor

    opts = dict(opts or {})
    layout = str(opts.get("layout") or "normal")
    if layout not in ("normal", "booklet", "nup2"):
        layout = "normal"
    ordered = _order_image_pages(pages, opts)
    if layout == "nup2" and opts.get("spreads") and not opts.get("covers"):
        # Duplas fixas marcadas (options["spreads"] do editor): as folhas
        # 2-por-folha honram os pares — sem isso, o servidor pareava só
        # páginas consecutivas e desfazia as duplas (e, no mangá, com o
        # pareamento errado). Os índices são 0-based na ordem enviada, que
        # é a ordem de `ordered` quando não há covers (o editor não envia
        # covers); com covers os brancos inseridos deslocariam os índices,
        # então aí vale o pareamento consecutivo padrão.
        opts["nup2_sides"] = _nup2_sides(len(ordered), opts.get("spreads"),
                                         opts.get("reading_direction") or "ocidental")

    if not opts.get("sheet"):
        first_paper = next((p.get("paper") for p in ordered if p and p.get("paper")), None)
        opts["sheet"] = _DEFAULT_SHEET.get(first_paper, "A4")
    opts["layout"] = layout

    cmds_list, dims, images = [], [], {}
    for idx, pg in enumerate(ordered):
        if pg.get("blank"):
            cmds_list.append([])
            dims.append(tuple(pg["media_box_pt"]))
            continue
        mb_w, mb_h = pg["media_box_pt"]
        cmds = [f"q {mb_w} 0 0 {mb_h} 0 0 cm /Im1 Do Q"]
        if opts.get("include_marks"):
            cmds.extend(_crop_marks_cmds(mb_w, mb_h, pg["bleed_mm"]))
        cmds_list.append(cmds)
        dims.append((mb_w, mb_h))
        images[idx] = [("Im1", pg["w_px"], pg["h_px"], pg["rgb_comp"])]

    # PDF marcado: só com include_alt_text e sem o opt-out geral das
    # descrições (o opt-out vence, sem apagar a descrição do documento).
    opts.pop("tagged_alt_texts", None)
    opts.pop("tagged_alt_order", None)
    if opts.get("include_alt_text") and not opts.get("alt_opt_out"):
        alts = {}
        for idx, pg in enumerate(ordered):
            if pg.get("blank"):
                continue
            alt = _compose_page_alt(pg)
            if alt:
                alts[idx] = alt
        if alts:
            manga = str(opts.get("reading_direction") or "ocidental").lower() == "manga"

            def kind_of(pg):
                if pg.get("blank"):
                    return "miolo"
                kind = str(pg.get("kind") or "")
                if kind in ("cover", "back", "alert", "spine", "miolo"):
                    return kind
                if pg.get("is_cover_front"):
                    return "cover"
                if pg.get("is_cover_back"):
                    return "back"
                if pg.get("is_alert"):
                    return "alert"
                if pg.get("is_spine"):
                    return "spine"
                return "miolo"

            kinds = [kind_of(pg) for pg in ordered]
            of_kind = lambda k: [i for i, kk in enumerate(kinds) if kk == k]
            reading_order = (
                of_kind("cover")
                + ([] if manga else of_kind("alert"))
                + of_kind("miolo")
                + (of_kind("alert") if manga else [])
                + of_kind("back")
                + of_kind("spine"))
            opts["tagged_alt_texts"] = alts
            opts["tagged_alt_order"] = reading_order
            opts.setdefault("lang", "pt-BR")
            if not str(opts.get("title") or "").strip() and str(opts.get("name") or "").strip():
                opts["title"] = str(opts["name"]).strip()
        else:
            opts.pop("title", None)
    else:
        # Sem a opção (ou com opt-out): nenhum metadado novo — o PDF
        # sai como antes, byte a byte no comportamento.
        opts.pop("title", None)
    return doc_editor._assemble_pdf(cmds_list, dims, opts, images=images)

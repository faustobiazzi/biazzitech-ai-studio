#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Importador 100% offline de arquivos .sff (MUGEN Sprite File v1 e v2).
Usa apenas a biblioteca padrão do Python (struct, zlib, base64).

- SFF v1: subheaders de 32 bytes + imagens PCX 8-bit RLE + paleta 256 cores (índice 0 = transparente).
- SFF v2: nós de sprite (28 bytes) e paleta (16 bytes); formatos Raw (0), RLE8 (2), RLE5 (3), LZ5 (4) e PNG (10/11/12).
"""

import base64
import struct
import zlib

SFF_SIG = b"ElecbyteSpr\x00"


class SFFError(Exception):
    pass


# ---------------------------------------------------------------- PNG encoder (RGBA)

def _png_chunk(tag, payload):
    return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)


def encode_rgba_png(w, h, rgba):
    """Codifica um buffer RGBA (bytes/bytearray de tamanho w*h*4) em PNG válido."""
    if w <= 0 or h <= 0:
        raise SFFError("Dimensões inválidas para PNG.")
    stride = w * 4
    raw = bytearray((stride + 1) * h)
    for y in range(h):
        row_start = y * (stride + 1)
        raw[row_start] = 0  # filter type 0 (None)
        raw[row_start + 1:row_start + 1 + stride] = rgba[y * stride:(y + 1) * stride]
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=6)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def decode_rgba_png(png_bytes):
    """Decodifica PNG 8-bit (RGBA/RGB) para (w, h, bytearray_rgba) usando apenas biblioteca padrão."""
    if not png_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        raise SFFError("PNG inválido.")
    pos, idat, ihdr = 8, [], None
    while pos + 8 <= len(png_bytes):
        ln, typ = struct.unpack(">I4s", png_bytes[pos:pos + 8])
        chunk = png_bytes[pos + 8:pos + 8 + ln]
        if typ == b"IHDR":
            ihdr = struct.unpack(">IIBBBBB", chunk)
        elif typ == b"IDAT":
            idat.append(chunk)
        elif typ == b"IEND":
            break
        pos += 12 + ln
    if not ihdr:
        raise SFFError("PNG sem cabeçalho IHDR.")
    w, h, depth, ctype, _, _, interlace = ihdr
    if depth != 8 or interlace or ctype not in (2, 6):
        raise SFFError("Use PNG 8-bit RGB/RGBA.")
    bpp = 4 if ctype == 6 else 3
    raw = zlib.decompress(b"".join(idat))
    stride = w * bpp
    prev = bytearray(stride)
    rgba = bytearray(w * h * 4)
    i = 0
    for y in range(h):
        ft = raw[i]
        line = bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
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
        prev = line
        row_out = y * w * 4
        if ctype == 6:
            rgba[row_out:row_out + w * 4] = line
        else:
            for x in range(w):
                rgba[row_out + x * 4:row_out + x * 4 + 3] = line[x * 3:x * 3 + 3]
                rgba[row_out + x * 4 + 3] = 255
    return w, h, rgba


def build_sff_v2(sheet_png_bytes, animations):
    """Empacota os frames das animações em um arquivo MUGEN .sff v2 (PNG32 embutido)."""
    sw, sh, srgba = decode_rgba_png(sheet_png_bytes)
    entries = []
    ldata = bytearray()

    for a_idx, anim in enumerate(animations or []):
        action_id = int(anim.get("action") if anim.get("action") is not None else a_idx)
        for f_idx, fr in enumerate(anim.get("frames") or []):
            fx = max(0, int(fr["x"]))
            fy = max(0, int(fr["y"]))
            fw = max(1, min(sw - fx, int(fr["w"])))
            fh = max(1, min(sh - fy, int(fr["h"])))
            crop = bytearray(fw * fh * 4)
            for row in range(fh):
                src_off = ((fy + row) * sw + fx) * 4
                dst_off = row * fw * 4
                crop[dst_off:dst_off + fw * 4] = srgba[src_off:src_off + fw * 4]
            frame_png = encode_rgba_png(fw, fh, crop)
            payload = struct.pack("<I", fw * fh * 4) + frame_png
            d_off = len(ldata)
            ldata.extend(payload)
            grp = int(fr.get("group") if fr.get("group") is not None else action_id)
            img_no = int(fr.get("image") if fr.get("image") is not None else f_idx)
            ax = int(fr.get("axis_x") or (fw // 2))
            ay = int(fr.get("axis_y") or fh)
            entries.append((grp, img_no, fw, fh, ax, ay, d_off, len(payload)))

    spr_off = 68
    pal_off = spr_off + len(entries) * 28
    ldata_off = pal_off
    tdata_off = ldata_off + len(ldata)

    hdr = bytearray(68)
    hdr[0:12] = SFF_SIG
    hdr[12:16] = bytes((0, 0, 0, 2))  # v2.0.0.0
    struct.pack_into("<IIIIIIII", hdr, 36, spr_off, len(entries), pal_off, 0, ldata_off, len(ldata), tdata_off, 0)

    nodes = bytearray()
    for grp, img_no, fw, fh, ax, ay, d_off, d_len in entries:
        nodes.extend(struct.pack("<HHHHhhHBBIIHH", grp, img_no, fw, fh, ax, ay, 0, 12, 32, d_off, d_len, 0, 0))

    return bytes(hdr) + bytes(nodes) + bytes(ldata)


def _indices_to_rgba(indices, w, h, palette_rgba):
    """Converte índices 0..255 + paleta RGBA (256*4 bytes) em buffer RGBA (índice 0 sempre transparente)."""
    out = bytearray(w * h * 4)
    total = min(len(indices), w * h)
    for i in range(total):
        idx = indices[i]
        if idx == 0:
            continue  # índice 0 é transparente no MUGEN
        p = idx * 4
        if p + 3 < len(palette_rgba):
            o = i * 4
            out[o] = palette_rgba[p]
            out[o + 1] = palette_rgba[p + 1]
            out[o + 2] = palette_rgba[p + 2]
            out[o + 3] = palette_rgba[p + 3]
    return out


# ---------------------------------------------------------------- PCX decoder (SFF v1)

def _decode_pcx(pcx_bytes, prev_palette=None, same_palette=False):
    if len(pcx_bytes) < 128 or pcx_bytes[0] != 0x0A:
        raise SFFError("Sprite PCX inválido.")
    bpp = pcx_bytes[3]
    xmin, ymin, xmax, ymax = struct.unpack_from("<HHHH", pcx_bytes, 4)
    w = xmax - xmin + 1
    h = ymax - ymin + 1
    nplanes = pcx_bytes[65]
    bpl = struct.unpack_from("<H", pcx_bytes, 66)[0]
    if w <= 0 or h <= 0 or w > 4096 or h > 4096:
        raise SFFError(f"Dimensões PCX inválidas: {w}x{h}")

    # Paleta 256 cores nos últimos 769 bytes (0x0C + 768 bytes RGB)
    palette = prev_palette
    pixel_end = len(pcx_bytes)
    if not same_palette and len(pcx_bytes) >= 128 + 769 and pcx_bytes[-769] == 0x0C:
        pal_raw = pcx_bytes[-768:]
        pal = bytearray(256 * 4)
        for i in range(256):
            pal[i * 4] = pal_raw[i * 3]
            pal[i * 4 + 1] = pal_raw[i * 3 + 1]
            pal[i * 4 + 2] = pal_raw[i * 3 + 2]
            pal[i * 4 + 3] = 0 if i == 0 else 255
        palette = bytes(pal)
        pixel_end = len(pcx_bytes) - 769
    elif palette is None:
        # fallback: escala de cinza
        pal = bytearray(256 * 4)
        for i in range(256):
            pal[i * 4:i * 4 + 4] = bytes((i, i, i, 0 if i == 0 else 255))
        palette = bytes(pal)

    if bpp != 8 or nplanes != 1:
        # Se for 24-bit (3 planos), decodifica básico
        if bpp == 8 and nplanes == 3:
            total_bytes = bpl * 3 * h
            decoded = _pcx_rle(pcx_bytes[128:pixel_end], total_bytes)
            rgba = bytearray(w * h * 4)
            for y in range(h):
                row_off = y * bpl * 3
                for x in range(w):
                    o = (y * w + x) * 4
                    rgba[o] = decoded[row_off + x]
                    rgba[o + 1] = decoded[row_off + bpl + x]
                    rgba[o + 2] = decoded[row_off + bpl * 2 + x]
                    rgba[o + 3] = 255
            return w, h, encode_rgba_png(w, h, rgba), palette
        raise SFFError(f"PCX não suportado (bpp={bpp}, planes={nplanes}).")

    decoded = _pcx_rle(pcx_bytes[128:pixel_end], bpl * h)
    if bpl == w:
        indices = decoded[:w * h]
    else:
        indices = bytearray(w * h)
        for y in range(h):
            indices[y * w:(y + 1) * w] = decoded[y * bpl:y * bpl + w]
    rgba = _indices_to_rgba(indices, w, h, palette)
    return w, h, encode_rgba_png(w, h, rgba), palette


def _pcx_rle(src, expected):
    out = bytearray(expected)
    si = 0
    di = 0
    n = len(src)
    while si < n and di < expected:
        b = src[si]
        si += 1
        if (b & 0xC0) == 0xC0:
            count = b & 0x3F
            val = src[si] if si < n else 0
            si += 1
            end = min(di + count, expected)
            out[di:end] = bytes((val,)) * (end - di)
            di = end
        else:
            out[di] = b
            di += 1
    return out


# ---------------------------------------------------------------- SFF v1 parser

def _parse_sff_v1(data):
    if len(data) < 512:
        raise SFFError("Arquivo SFF v1 truncado.")
    num_groups, num_images, first_offset, subhdr_size, pal_type = struct.unpack_from("<IIIIB", data, 16)
    if subhdr_size < 32:
        subhdr_size = 32
    offset = first_offset
    prev_pal = None
    sprites = []
    seen_offsets = set()

    while offset and offset < len(data) and offset not in seen_offsets and len(sprites) < 4096:
        seen_offsets.add(offset)
        if offset + 32 > len(data):
            break
        next_off, length, ax, ay, group, img_no, linked, same_pal = struct.unpack_from("<IIhhHHHB", data, offset)
        pcx_start = offset + subhdr_size
        if length == 0 and linked < len(sprites):
            ref = sprites[linked]
            sprites.append({
                "index": len(sprites),
                "group": group,
                "image": img_no,
                "axis_x": ax,
                "axis_y": ay,
                "width": ref["width"],
                "height": ref["height"],
                "png_b64": ref["png_b64"],
                "linked_to": linked,
            })
        elif length > 0 and pcx_start + length <= len(data):
            try:
                w, h, png_bytes, prev_pal = _decode_pcx(
                    data[pcx_start:pcx_start + length], prev_pal, bool(same_pal)
                )
                sprites.append({
                    "index": len(sprites),
                    "group": group,
                    "image": img_no,
                    "axis_x": ax,
                    "axis_y": ay,
                    "width": w,
                    "height": h,
                    "png_b64": "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii"),
                })
            except SFFError:
                pass
        offset = next_off

    return {"version": "1.0", "count": len(sprites), "sprites": sprites}


# ---------------------------------------------------------------- SFF v2 decoders

def _decode_rle8(src, expected):
    out = bytearray(expected)
    si, di, n = 0, 0, len(src)
    while si < n and di < expected:
        ch = src[si]
        si += 1
        if (ch & 0xC0) == 0x40:
            run = ch & 0x3F
            val = src[si] if si < n else 0
            si += 1
            end = min(di + run, expected)
            out[di:end] = bytes((val,)) * (end - di)
            di = end
        else:
            out[di] = ch
            di += 1
    return out


def _decode_rle5(src, expected):
    out = bytearray(expected)
    si, di, n = 0, 0, len(src)
    while si < n and di < expected:
        rl = src[si]
        si += 1
        if si >= n:
            break
        dl = src[si]
        si += 1
        color = dl & 0x7F if (dl & 0x80) else 0
        if dl & 0x80:
            # 1 byte color already read
            pass
        else:
            # 0 run uses color 0; rl+1 pixels
            pass
        run = rl + 1
        end = min(di + run, expected)
        if dl & 0x80:
            out[di:end] = bytes((color,)) * (end - di)
            di = end
        else:
            di = min(di + run, expected)  # zeros (already 0 in bytearray)
        # trailing data length
        dlen = dl & 0x7F
        for _ in range(dlen):
            if si >= n or di >= expected:
                break
            b = src[si]
            si += 1
            c = b & 0x1F
            r = (b >> 5) + 1
            end = min(di + r, expected)
            out[di:end] = bytes((c,)) * (end - di)
            di = end
    return out


def _decode_lz5(src, expected):
    out = bytearray(expected)
    si, di, n = 0, 0, len(src)
    recycle = 0
    rec_cnt = 0
    while si < n and di < expected:
        ctrl = src[si]
        si += 1
        for bit in range(8):
            if si >= n or di >= expected:
                break
            if (ctrl & (1 << bit)) == 0:
                # RLE packet
                b = src[si]
                si += 1
                cnt = b >> 5
                col = b & 0x1F
                if cnt == 0:
                    if si >= n:
                        break
                    cnt = src[si] + 8
                    si += 1
                end = min(di + cnt, expected)
                out[di:end] = bytes((col,)) * (end - di)
                di = end
            else:
                # LZ packet
                b1 = src[si]
                si += 1
                if (b1 & 0x3F) == 0:
                    # short LZ using recycled bits
                    recycle = (recycle << 2) | (b1 >> 6)
                    rec_cnt += 1
                    if rec_cnt == 4:
                        off = recycle + 1
                        recycle = 0
                        rec_cnt = 0
                        if si >= n:
                            break
                        cnt = src[si] + 1
                        si += 1
                    else:
                        if si >= n:
                            break
                        off = src[si] + 1
                        si += 1
                        cnt = (b1 >> 6) + 1
                else:
                    if si >= n:
                        break
                    b2 = src[si]
                    si += 1
                    off = b2 + 1 + ((b1 & 0x3F) << 8)
                    cnt = (b1 >> 6) + 1
                for _ in range(cnt):
                    if di >= expected:
                        break
                    out[di] = out[di - off] if di >= off else 0
                    di += 1
    return out


def _parse_sff_v2(data):
    if len(data) < 68:
        raise SFFError("Arquivo SFF v2 truncado.")
    spr_off, num_spr, pal_off, num_pal, ldata_off, ldata_len, tdata_off, tdata_len = struct.unpack_from("<IIIIIIII", data, 36)

    # Paletas (16 bytes por nó)
    palettes = []
    for i in range(min(num_pal, 2048)):
        po = pal_off + i * 16
        if po + 16 > len(data):
            break
        num_cols, linked, d_off, d_len = struct.unpack_from("<HHII", data, po + 4)
        if d_len == 0 and linked < len(palettes):
            palettes.append(palettes[linked])
            continue
        raw_off = ldata_off + d_off
        pal = bytearray(256 * 4)
        if raw_off + d_len <= len(data):
            for c in range(min(num_cols, 256)):
                if c * 4 + 3 < d_len:
                    pal[c * 4] = data[raw_off + c * 4]
                    pal[c * 4 + 1] = data[raw_off + c * 4 + 1]
                    pal[c * 4 + 2] = data[raw_off + c * 4 + 2]
                    pal[c * 4 + 3] = 0 if c == 0 else 255
        palettes.append(bytes(pal))

    # Sprites (28 bytes por nó)
    sprites = []
    for i in range(min(num_spr, 4096)):
        so = spr_off + i * 28
        if so + 28 > len(data):
            break
        group, item, w, h, ax, ay, linked, fmt, depth, d_off, d_len, pal_idx, flags = struct.unpack_from(
            "<HHHHhhHBBIIHH", data, so
        )
        if d_len == 0 and linked < len(sprites):
            ref = sprites[linked]
            sprites.append({
                "index": len(sprites),
                "group": group,
                "image": item,
                "axis_x": ax,
                "axis_y": ay,
                "width": ref["width"],
                "height": ref["height"],
                "png_b64": ref["png_b64"],
                "linked_to": linked,
            })
            continue
        if w <= 0 or h <= 0 or w > 4096 or h > 4096:
            continue
        base_off = tdata_off if (flags & 1) else ldata_off
        raw_off = base_off + d_off
        if raw_off + d_len > len(data):
            continue
        # Nos SFF v2, os primeiros 4 bytes de dados comprimidos (fmt 2,3,4) são o tamanho descomprimido
        chunk = data[raw_off:raw_off + d_len]
        png_bytes = None
        if fmt in (10, 11, 12):
            # PNG embutido (pode ter 4 bytes de header antes do PNG ou começar direto em \x89PNG)
            idx_png = chunk.find(b"\x89PNG")
            if idx_png >= 0:
                png_bytes = chunk[idx_png:]
        else:
            pal = palettes[pal_idx] if pal_idx < len(palettes) else (palettes[0] if palettes else bytes(256 * 4))
            expected = w * h
            if fmt == 0:
                indices = chunk[:expected]
            elif fmt == 2 and len(chunk) > 4:
                indices = _decode_rle8(chunk[4:], expected)
            elif fmt == 3 and len(chunk) > 4:
                indices = _decode_rle5(chunk[4:], expected)
            elif fmt == 4 and len(chunk) > 4:
                indices = _decode_lz5(chunk[4:], expected)
            else:
                continue
            rgba = _indices_to_rgba(indices, w, h, pal)
            png_bytes = encode_rgba_png(w, h, rgba)

        if png_bytes:
            sprites.append({
                "index": len(sprites),
                "group": group,
                "image": item,
                "axis_x": ax,
                "axis_y": ay,
                "width": w,
                "height": h,
                "png_b64": "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii"),
            })

    return {"version": "2.0", "count": len(sprites), "sprites": sprites}


# ---------------------------------------------------------------- entrada

def parse_sff(data):
    """Recebe bytes de um arquivo .sff (v1 ou v2) e devolve os sprites decodificados em PNG."""
    if not isinstance(data, (bytes, bytearray)) or len(data) < 32:
        raise SFFError("Arquivo .sff inválido ou vazio.")
    if data[:12] != SFF_SIG:
        raise SFFError("Assinatura inválida: este arquivo não é um .sff do MUGEN (ElecbyteSpr).")
    ver_major = data[15]
    if ver_major == 1:
        return _parse_sff_v1(data)
    if ver_major == 2:
        return _parse_sff_v2(data)
    raise SFFError(f"Versão de .sff não suportada: {ver_major}.")

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Decodificador da imagem mesclada (composite) de PSD/PSB, só stdlib.

Cobre os modos que aparecem em arquivo real de quadrinhos/arte:
Bitmap(0), Grayscale(1), Indexed(2), RGB(3), CMYK(4), Multichannel(7,
primeiros 3 canais), Duotone(8, como cinza) e Lab(9); profundidade
1/8/16/32 bits; compressão raw(0), RLE PackBits(1), ZIP(2) e
ZIP com predição(3); PSD v1 e PSB v2. Sem dependência pesada:
Pillow continua opcional (lite funciona).
"""
import struct
import zlib

MAX_PIXELS = 100_000_000
# canais de cor por modo (além disso, canal extra = alfa)
_COLOR_CHANNELS = {0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 7: 3, 8: 1, 9: 3}
MODE_NAMES = {0: "Bitmap", 1: "Grayscale", 2: "Indexed", 3: "RGB",
              4: "CMYK", 7: "Multichannel", 8: "Duotone", 9: "Lab"}


def _png_chunk(tag, data):
    return (struct.pack(">I", len(data)) + tag + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))


def encode_png_rgba(w, h, rgba):
    stride = w * 4
    raw = bytearray((stride + 1) * h)
    for y in range(h):
        o = y * (stride + 1)
        raw[o + 1:o + 1 + stride] = rgba[y * stride:(y + 1) * stride]
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr)
            + _png_chunk(b"IDAT", zlib.compress(bytes(raw), 6))
            + _png_chunk(b"IEND", b""))


def _row_bytes(w, depth):
    return (w * depth + 7) // 8


def _planes_raw(data, pos, channels, w, h, depth):
    rb = _row_bytes(w, depth)
    need = rb * h * channels
    if pos + need > len(data):
        raise ValueError("Arquivo .PSD incompleto (imagem mesclada truncada).")
    return [data[pos + c * rb * h: pos + (c + 1) * rb * h]
            for c in range(channels)]


def _planes_rle(data, pos, channels, w, h, depth, ver):
    rb = _row_bytes(w, depth)
    n_rows = channels * h
    len_size = 4 if ver == 2 else 2
    if pos + n_rows * len_size > len(data):
        raise ValueError("Arquivo .PSD incompleto (tabela RLE truncada).")
    fmt = ">" + ("I" if ver == 2 else "H") * n_rows
    row_lens = struct.unpack(fmt, data[pos:pos + n_rows * len_size])
    pos += n_rows * len_size
    src = memoryview(data)
    total = len(data)
    planes = []
    for ch in range(channels):
        plane = bytearray(rb * h)
        for row in range(h):
            row_len = row_lens[ch * h + row]
            end_row = min(pos + row_len, total)
            line = bytearray()
            p = pos
            while p < end_row and len(line) < rb:
                n = data[p]
                p += 1
                if n < 128:
                    k = n + 1
                    line += src[p:min(p + k, end_row)]
                    p += k
                elif n > 128:
                    if p < end_row:
                        line += bytes((data[p],)) * (257 - n)
                    p += 1
            pos += row_len
            if len(line) != rb:
                line = line[:rb] if len(line) > rb else line + b"\x00" * (rb - len(line))
            plane[row * rb:(row + 1) * rb] = line
        planes.append(bytes(plane))
    return planes


def _planes_zip(data, pos, channels, w, h, depth, prediction):
    rb = _row_bytes(w, depth)
    try:
        raw = zlib.decompress(data[pos:])
    except Exception:
        # alguns gravadores deixam lixo depois do stream
        d = zlib.decompressobj()
        raw = d.decompress(data[pos:])
    need = rb * h * channels
    if len(raw) < need:
        raise ValueError("Arquivo .PSD incompleto (ZIP truncado).")
    planes = [bytearray(raw[c * rb * h:(c + 1) * rb * h])
              for c in range(channels)]
    if prediction:
        step = max(1, depth // 8)
        for plane in planes:
            for row in range(h):
                base = row * rb
                if step == 1:
                    acc = 0
                    for i in range(base, base + rb):
                        acc = (acc + plane[i]) & 0xFF
                        plane[i] = acc
                else:  # predição por valor de 16/32 bits (big-endian)
                    mask = (1 << depth) - 1
                    acc = 0
                    for i in range(base, base + rb, step):
                        v = int.from_bytes(plane[i:i + step], "big")
                        acc = (acc + v) & mask
                        plane[i:i + step] = acc.to_bytes(step, "big")
    return [bytes(p) for p in planes]


def _plane_to_8bit(plane, w, h, depth):
    """Plano bruto -> bytes 8-bit por pixel (w*h)."""
    if depth == 8:
        return plane[:w * h]
    if depth == 16:
        return plane[0:w * h * 2:2]  # byte alto
    if depth == 32:
        out = bytearray(w * h)
        vals = struct.unpack(f">{w * h}f", plane[:w * h * 4])
        for i, v in enumerate(vals):
            out[i] = 0 if v <= 0 else 255 if v >= 1 else int(v * 255 + 0.5)
        return bytes(out)
    if depth == 1:  # bitmap: 1 = preto
        rb = _row_bytes(w, 1)
        out = bytearray(w * h)
        for y in range(h):
            row = plane[y * rb:(y + 1) * rb]
            base = y * w
            for x in range(w):
                bit = (row[x >> 3] >> (7 - (x & 7))) & 1
                out[base + x] = 0 if bit else 255
        return bytes(out)
    raise ValueError(f"Profundidade PSD não suportada ({depth} bits).")


def _lab_to_rgb(l_plane, a_plane, b_plane, n):
    out = [bytearray(n), bytearray(n), bytearray(n)]
    # Lab (D50 no PSD) -> XYZ -> sRGB, aproximação suficiente p/ preview/editor
    xn, yn, zn = 0.9642, 1.0, 0.8251
    for i in range(n):
        L = l_plane[i] * 100.0 / 255.0
        a = a_plane[i] - 128.0
        b = b_plane[i] - 128.0
        fy = (L + 16.0) / 116.0
        fx = fy + a / 500.0
        fz = fy - b / 200.0
        def f_inv(t):
            return t ** 3 if t > 6.0 / 29.0 else 3 * (6.0 / 29.0) ** 2 * (t - 16.0 / 116.0)
        x, y, z = xn * f_inv(fx), yn * f_inv(fy), zn * f_inv(fz)
        # XYZ D50 -> linear sRGB (matriz Bradford aprox.)
        r = 3.1339 * x - 1.6170 * y - 0.4906 * z
        g = -0.9788 * x + 1.9160 * y + 0.0334 * z
        bl = 0.0720 * x - 0.2290 * y + 1.4057 * z
        for k, v in enumerate((r, g, bl)):
            v = 12.92 * v if v <= 0.0031308 else 1.055 * (max(v, 0.0) ** (1 / 2.4)) - 0.055
            out[k][i] = 0 if v <= 0 else 255 if v >= 1 else int(v * 255 + 0.5)
    return out


def decode_psd_rgba(data):
    """(w, h, bytearray RGBA) da imagem mesclada. Levanta ValueError claro."""
    if len(data) < 26 or data[:4] != b"8BPS":
        raise ValueError("Arquivo .PSD inválido.")
    ver, = struct.unpack(">H", data[4:6])
    if ver not in (1, 2):
        raise ValueError(f"Versão PSD não suportada ({ver}).")
    channels, h, w, depth, mode = struct.unpack(">HIIHH", data[12:26])
    if mode not in _COLOR_CHANNELS or depth not in (1, 8, 16, 32):
        raise ValueError(
            f"PSD não suportado (modo={MODE_NAMES.get(mode, mode)}, "
            f"bits={depth}, canais={channels}).")
    if w <= 0 or h <= 0 or w * h > MAX_PIXELS:
        raise ValueError(f"PSD grande demais ({w}×{h}).")
    pos = 26
    sections = []
    for i in range(3):  # Color Mode Data, Image Resources, Layer & Mask
        if pos + 4 > len(data):
            raise ValueError("Arquivo .PSD incompleto (seções truncadas).")
        if ver == 2 and i == 2:
            sec_len, = struct.unpack(">Q", data[pos:pos + 8])
            pos += 8
        else:
            sec_len, = struct.unpack(">I", data[pos:pos + 4])
            pos += 4
        sections.append(data[pos:pos + sec_len])
        pos += sec_len
    if pos + 2 > len(data):
        raise ValueError("Arquivo .PSD incompleto (sem imagem mesclada).")
    comp, = struct.unpack(">H", data[pos:pos + 2])
    pos += 2
    if comp == 0:
        planes = _planes_raw(data, pos, channels, w, h, depth)
    elif comp == 1:
        planes = _planes_rle(data, pos, channels, w, h, depth, ver)
    elif comp in (2, 3):
        planes = _planes_zip(data, pos, channels, w, h, depth, comp == 3)
    else:
        raise ValueError(f"Compressão PSD não suportada ({comp}).")
    p8 = [_plane_to_8bit(p, w, h, depth) for p in planes]
    n = w * h
    n_color = _COLOR_CHANNELS[mode]
    alpha = p8[n_color] if channels > n_color else b"\xff" * n
    if mode in (0, 1, 8):  # cinza / bitmap / duotone
        gray = p8[0]
        r = g = b = gray
    elif mode == 2:  # indexed: paleta RGB nos Color Mode Data
        pal = sections[0]
        if len(pal) < 768:
            raise ValueError("PSD Indexed sem paleta.")
        idx = p8[0]
        r = bytes(pal[i] for i in idx)
        g = bytes(pal[256 + i] for i in idx)
        b = bytes(pal[512 + i] for i in idx)
    elif mode in (3, 7):
        r, g, b = p8[0], p8[1], p8[2]
    elif mode == 4:  # CMYK gravado invertido
        c, m, y, k = p8[0], p8[1], p8[2], p8[3]
        r = bytes(c[i] * k[i] // 255 for i in range(n))
        g = bytes(m[i] * k[i] // 255 for i in range(n))
        b = bytes(y[i] * k[i] // 255 for i in range(n))
    else:  # Lab
        r, g, b = _lab_to_rgb(p8[0], p8[1], p8[2], n)
    rgba = bytearray(n * 4)
    rgba[0::4] = r
    rgba[1::4] = g
    rgba[2::4] = b
    rgba[3::4] = alpha
    return w, h, rgba


def decode_psd_png(data):
    w, h, rgba = decode_psd_rgba(data)
    return w, h, encode_png_rgba(w, h, rgba)

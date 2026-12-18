#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Composite mesclado de .xcf (GIMP) só com stdlib — preview/abrir no Studio.

O XCF não guarda imagem mesclada: compomos as camadas visíveis de baixo
para cima (modo normal, opacidade e offset). Suporta 8-bit RGB/RGBA/
cinza/cinza+alfa/indexado, compressão nenhuma/RLE/zlib, versões até 11+
(ponteiros de 64 bits). Modos de mescla diferentes de normal são tratados
como normal (aproximação de prévia, não edição fiel) e precisão >8-bit
levanta ValueError claro.
"""
import struct
import zlib

import psd_decode

_TILE = 64
_CHANNELS = {0: 3, 1: 4, 2: 1, 3: 2, 4: 1, 5: 2}
_MAX_PIXELS = 80_000_000


def _u32(b, p):
    return struct.unpack_from(">I", b, p)[0]


def _props(b, p):
    out = {}
    while True:
        pid, plen = struct.unpack_from(">II", b, p)
        p += 8
        if pid == 0:
            return out, p
        out[pid] = b[p:p + plen]
        p += plen


def _rle_tile(data, count):
    """Um canal de tile XCF RLE -> `count` bytes."""
    out = bytearray()
    p, n = 0, len(data)
    while len(out) < count and p < n:
        v = data[p]
        p += 1
        if v <= 126:  # run curto
            out += data[p:p + 1] * (v + 1)
            p += 1
        elif v == 127:  # run longo
            run = struct.unpack_from(">H", data, p)[0]
            p += 2
            out += data[p:p + 1] * run
            p += 1
        elif v == 128:  # literal longo
            run = struct.unpack_from(">H", data, p)[0]
            p += 2
            out += data[p:p + run]
            p += run
        else:  # literal curto
            run = 256 - v
            out += data[p:p + run]
            p += run
    return bytes(out[:count]).ljust(count, b"\x00")


def _layer_rgba(b, ptr, ptr_size, compression, colormap):
    w, h, ltype = struct.unpack_from(">III", b, ptr)
    p = ptr + 12
    name_len = _u32(b, p)
    p += 4 + name_len
    props, p = _props(b, p)
    fmt = ">Q" if ptr_size == 8 else ">I"
    hier = struct.unpack_from(fmt, b, p)[0]
    if ltype not in _CHANNELS or w <= 0 or h <= 0 or w * h > _MAX_PIXELS:
        raise ValueError(f"Camada XCF não suportada (tipo={ltype}, {w}×{h}).")
    channels = _CHANNELS[ltype]
    hw, hh, bpp = struct.unpack_from(">III", b, hier)
    if bpp != channels:
        raise ValueError("XCF com precisão >8-bit ainda não abre no Studio.")
    level = struct.unpack_from(fmt, b, hier + 12)[0]
    lw, lh = struct.unpack_from(">II", b, level)
    p = level + 8
    tiles_x = (lw + _TILE - 1) // _TILE
    tiles_y = (lh + _TILE - 1) // _TILE
    rgba = bytearray(w * h * 4)
    for ty in range(tiles_y):
        for tx in range(tiles_x):
            tptr = struct.unpack_from(fmt, b, p)[0]
            p += ptr_size
            if not tptr:
                continue
            tw = min(_TILE, lw - tx * _TILE)
            th = min(_TILE, lh - ty * _TILE)
            count = tw * th
            # tamanho do tile: até o próximo ponteiro/fim — RLE lê só o
            # necessário por canal; zlib/none têm tamanho conhecido.
            if compression == 2:
                raw = zlib.decompressobj().decompress(b[tptr:], count * channels)
                planes = [raw[c::channels] for c in range(channels)]
            elif compression == 0:
                raw = b[tptr:tptr + count * channels]
                planes = [raw[c::channels] for c in range(channels)]
            elif compression == 1:
                planes, off = [], tptr
                for _c in range(channels):
                    plane = _rle_tile(b[off:off + count * 2 + 1024], count)
                    planes.append(plane)
                    # avança consumindo o mesmo RLE
                    consumed, got = 0, 0
                    while got < count:
                        v = b[off + consumed]
                        consumed += 1
                        if v <= 126:
                            got += v + 1
                            consumed += 1
                        elif v == 127:
                            got += struct.unpack_from(">H", b, off + consumed)[0]
                            consumed += 3
                        elif v == 128:
                            run = struct.unpack_from(">H", b, off + consumed)[0]
                            got += run
                            consumed += 2 + run
                        else:
                            got += 256 - v
                            consumed += 256 - v
                    off += consumed
            else:
                raise ValueError(f"Compressão XCF não suportada ({compression}).")
            for y in range(th):
                dy = ty * _TILE + y
                if dy >= h:
                    break
                for x in range(tw):
                    dx = tx * _TILE + x
                    if dx >= w:
                        break
                    i = y * tw + x
                    o = (dy * w + dx) * 4
                    if ltype in (0, 1):
                        rgba[o:o + 3] = bytes((planes[0][i], planes[1][i], planes[2][i]))
                        rgba[o + 3] = planes[3][i] if channels == 4 else 255
                    elif ltype in (2, 3):
                        g = planes[0][i]
                        rgba[o:o + 3] = bytes((g, g, g))
                        rgba[o + 3] = planes[1][i] if channels == 2 else 255
                    else:  # indexado
                        idx = planes[0][i] * 3
                        rgba[o:o + 3] = colormap[idx:idx + 3].ljust(3, b"\x00")
                        rgba[o + 3] = planes[1][i] if channels == 2 else 255
    visible = _u32(props[8], 0) if 8 in props and len(props[8]) >= 4 else 1
    opacity = _u32(props[6], 0) if 6 in props and len(props[6]) >= 4 else 255
    off_x = off_y = 0
    if 15 in props and len(props[15]) >= 8:
        off_x, off_y = struct.unpack_from(">ii", props[15], 0)
    return w, h, rgba, bool(visible), min(255, opacity), off_x, off_y


def decode_xcf_rgba(data):
    """(w, h, rgba bytearray) do composite das camadas visíveis."""
    if len(data) < 26 or not data.startswith(b"gimp xcf "):
        raise ValueError("Arquivo .xcf inválido.")
    ver_raw = data[9:13]
    ver = int(ver_raw[1:4]) if ver_raw[:1] == b"v" and ver_raw[1:4].isdigit() else 0
    w, h, _base = struct.unpack_from(">III", data, 14)
    if w <= 0 or h <= 0 or w * h > _MAX_PIXELS:
        raise ValueError(f"Dimensões de XCF não suportadas ({w}×{h}).")
    p = 26
    if ver >= 11:
        p += 4  # precision
    props, p = _props(data, p)
    compression = props.get(17, b"\x01")[0] if props.get(17) else 1
    colormap = b""
    if 1 in props and len(props[1]) >= 4:
        colormap = props[1][4:]
    ptr_size = 8 if ver >= 11 else 4
    fmt = ">Q" if ptr_size == 8 else ">I"
    layer_ptrs = []
    while True:
        ptr = struct.unpack_from(fmt, data, p)[0]
        p += ptr_size
        if not ptr:
            break
        layer_ptrs.append(ptr)
    canvas = bytearray(w * h * 4)
    for ptr in reversed(layer_ptrs):  # arquivo lista de cima para baixo
        lw, lh, rgba, visible, opacity, off_x, off_y = _layer_rgba(
            data, ptr, ptr_size, compression, colormap)
        if not visible or opacity == 0:
            continue
        for y in range(lh):
            dy = y + off_y
            if dy < 0 or dy >= h:
                continue
            for x in range(lw):
                dx = x + off_x
                if dx < 0 or dx >= w:
                    continue
                si = (y * lw + x) * 4
                sa = rgba[si + 3] * opacity // 255
                if not sa:
                    continue
                di = (dy * w + dx) * 4
                da = canvas[di + 3]
                out_a = sa + da * (255 - sa) // 255
                if not out_a:
                    continue
                for c in range(3):
                    canvas[di + c] = (rgba[si + c] * sa
                                       + canvas[di + c] * da * (255 - sa) // 255) // out_a
                canvas[di + 3] = out_a
    return w, h, canvas


def decode_xcf_png(data):
    w, h, rgba = decode_xcf_rgba(data)
    return w, h, psd_decode.encode_png_rgba(w, h, rgba)

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Decodificador PSD/PSB só stdlib: composite + camadas editáveis.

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


def _parse_header(data):
    """Cabeçalho + 3 seções. Devolve dict com ver/canais/w/h/depth/mode,
    sections (color mode, resources, layer&mask) e pos (início do composite)."""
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
        if ver == 2 and i == 2:
            if pos + 8 > len(data):
                raise ValueError("Arquivo .PSD incompleto (seções truncadas).")
            sec_len, = struct.unpack(">Q", data[pos:pos + 8])
            pos += 8
        else:
            if pos + 4 > len(data):
                raise ValueError("Arquivo .PSD incompleto (seções truncadas).")
            sec_len, = struct.unpack(">I", data[pos:pos + 4])
            pos += 4
        if pos + sec_len > len(data):
            raise ValueError("Arquivo .PSD incompleto (seção truncada).")
        sections.append(data[pos:pos + sec_len])
        pos += sec_len
    return {"ver": ver, "channels": channels, "w": w, "h": h,
            "depth": depth, "mode": mode, "sections": sections, "pos": pos}


def _planes8_to_rgba(p8, w, h, mode, palette):
    """Planos 8-bit (cor...[, alfa]) -> bytearray RGBA w*h. Canal de cor
    ausente vira 0; alfa ausente vira 255 (camada parcial não quebra)."""
    n = w * h
    n_color = _COLOR_CHANNELS[mode]
    zero = b"\x00" * n
    p8 = list(p8) + [zero] * max(0, n_color - len(p8))
    alpha = p8[n_color] if len(p8) > n_color else b"\xff" * n
    if mode in (0, 1, 8):  # cinza / bitmap / duotone
        r = g = b = p8[0]
    elif mode == 2:  # indexed: paleta RGB nos Color Mode Data
        pal = palette or b""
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
    return rgba


def decode_psd_rgba(data):
    """(w, h, bytearray RGBA) da imagem mesclada. Levanta ValueError claro."""
    hdr = _parse_header(data)
    ver, channels = hdr["ver"], hdr["channels"]
    w, h, depth, mode = hdr["w"], hdr["h"], hdr["depth"], hdr["mode"]
    pos = hdr["pos"]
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
    return w, h, _planes8_to_rgba(p8, w, h, mode, hdr["sections"][0])


def decode_psd_png(data):
    w, h, rgba = decode_psd_rgba(data)
    return w, h, encode_png_rgba(w, h, rgba)


# ---------------------------------------------------------------- camadas
# Blend PSD -> modo do editor (tabela completa, Fase 5.4). "pass"
# é pass-through de pasta (vira group_mode, blend Normal); chave
# desconhecida cai para Normal com aviso em decode_psd_layers().
BLEND_MAP = {
    b"norm": "source-over", b"pass": "source-over",
    b"diss": "dissolve", b"dark": "darken", b"mul ": "multiply",
    b"idiv": "color-burn", b"lbrn": "linear-burn",
    b"dkCl": "darker-color", b"lite": "lighten", b"scrn": "screen",
    b"div ": "color-dodge", b"lddg": "lighter",
    b"lgCl": "lighter-color", b"over": "overlay",
    b"sLit": "soft-light", b"hLit": "hard-light",
    b"vLit": "vivid-light", b"lLit": "linear-light",
    b"pLit": "pin-light", b"hMix": "hard-mix",
    b"diff": "difference", b"smud": "exclusion",
    b"fsub": "subtract", b"fdiv": "divide",
    b"hue ": "hue", b"sat ": "saturation", b"colr": "color",
    b"lum ": "luminosity",
}


def _parse_blending_ranges(raw):
    """Blending ranges -> (blendIf ou None, canal_nao_identidade).

    Composite gray: source (esta camada) + destination (abaixo),
    cada um [preto início, preto fim, branco início, branco fim].
    Ranges por canal não-identidade não têm equivalente aqui (o
    blend-if do editor é por luminância): sinaliza p/ avisar.
    """
    if not raw or len(raw) < 8:
        return None, False
    src = list(raw[0:4])
    dst = list(raw[4:8])
    identity = [0, 0, 255, 255]
    channel_active = False
    for off in range(8, len(raw) - 7, 8):
        if list(raw[off:off + 4]) != identity or \
                list(raw[off + 4:off + 8]) != identity:
            channel_active = True
    if src == identity and dst == identity:
        return None, channel_active
    def pair(a, b):
        return [a, b] if a <= b else [b, a]
    return {
        "version": 1,
        "thisBlack": pair(src[0], src[1]),
        "thisWhite": pair(src[2], src[3]),
        "underBlack": pair(dst[0], dst[1]),
        "underWhite": pair(dst[2], dst[3]),
    }, channel_active
# Chaves de camada de ajuste (sem raster próprio; o cache, se houver, é usado)
_ADJUST_KEYS = {b"brit", b"levl", b"curv", b"expA", b"vibA", b"hue ", b"hue2",
                b"blnc", b"blwh", b"phfl", b"mixr", b"clrL", b"nvrt",
                b"post", b"thrs", b"grdm", b"selc"}
# Additional-info com comprimento de 8 bytes no PSB (spec Adobe)
_PSB_LONG_KEYS = {b"LMsk", b"Lr16", b"Lr32", b"Layr", b"mt16", b"mt32",
                  b"Mtrn", b"Alph", b"Fmtr", b"FEid", b"FXid", b"PxSD"}
MAX_LAYERS = 500


def _decode_channel(seg, w, h, depth, ver):
    """Um canal de camada (compressão + dados) -> plano 8-bit w*h."""
    if w <= 0 or h <= 0:
        return b""
    if len(seg) < 2:
        raise ValueError("canal de camada truncado")
    comp, = struct.unpack(">H", seg[:2])
    body = seg[2:]
    if comp == 0:
        planes = _planes_raw(body, 0, 1, w, h, depth)
    elif comp == 1:
        planes = _planes_rle(body, 0, 1, w, h, depth, ver)
    elif comp in (2, 3):
        planes = _planes_zip(body, 0, 1, w, h, depth, comp == 3)
    else:
        raise ValueError(f"compressão de camada não suportada ({comp})")
    return _plane_to_8bit(planes[0], w, h, depth)


def _parse_additional(extra, pos, ver):
    """Blocos additional-info a partir de pos: {key: bytes}. Tolerante:
    bloco malformado encerra a leitura sem derrubar a camada."""
    out = {}
    while pos + 12 <= len(extra):
        sig = extra[pos:pos + 4]
        if sig not in (b"8BIM", b"8B64"):
            break
        key = extra[pos + 4:pos + 8]
        pos += 8
        if ver == 2 and key in _PSB_LONG_KEYS:
            if pos + 8 > len(extra):
                break
            ln, = struct.unpack(">Q", extra[pos:pos + 8])
            pos += 8
        else:
            ln, = struct.unpack(">I", extra[pos:pos + 4])
            pos += 4
        if ln < 0 or pos + ln > len(extra):
            break
        out[key] = extra[pos:pos + ln]
        pos += ln + (ln & 1)  # dados alinhados em par
    return out


# ---------------------------------------------------------------- texto PSD
# TySh (Type Tool Object Setting): transform + descriptor de texto (Txt,
# Ornt, EngineData tdta) + descriptor de warp + bounds. EngineData é texto
# estruturado estilo PostScript (<< /Chave valor >>, [..], (string)) com
# strings em UTF-16BE com BOM escapadas em octal. Parser defensivo, só
# stdlib, sem eval, com limites de tamanho/profundidade/itens.
_MAX_TYSH = 8 * 1024 * 1024
_MAX_DESC_DEPTH = 12
_MAX_DESC_ITEMS = 20000


class _DescReader:
    """Descriptor binário PSD (OSType): Objc/VlLs/doub/UntF/TEXT/enum/
    long/comp/bool/type/tdta/Alis."""

    def __init__(self, data, pos=0):
        self.d = data
        self.p = pos
        self.items = 0

    def _need(self, n):
        if n < 0 or self.p + n > len(self.d):
            raise ValueError("descriptor PSD truncado")

    def u32(self):
        self._need(4)
        v, = struct.unpack(">I", self.d[self.p:self.p + 4])
        self.p += 4
        return v

    def unicode(self):
        n = self.u32()
        if n > 200000:
            raise ValueError("string PSD grande demais")
        self._need(n * 2)
        s = self.d[self.p:self.p + n * 2].decode("utf-16-be", "replace")
        self.p += n * 2
        return s.rstrip("\x00")

    def ident(self):
        n = self.u32()
        if n == 0:
            self._need(4)
            s = self.d[self.p:self.p + 4].decode("latin-1")
            self.p += 4
            return s
        if n > 256:
            raise ValueError("id PSD grande demais")
        self._need(n)
        s = self.d[self.p:self.p + n].decode("latin-1")
        self.p += n
        return s

    def descriptor(self, depth=0):
        if depth > _MAX_DESC_DEPTH:
            raise ValueError("descriptor PSD profundo demais")
        self.unicode()          # nome da classe (instância)
        self.ident()            # classID
        count = self.u32()
        if count > 10000:
            raise ValueError("descriptor PSD com itens demais")
        out = {}
        for _ in range(count):
            key = self.ident()
            out[key] = self.value(depth + 1)
        return out

    def value(self, depth=0):
        if depth > _MAX_DESC_DEPTH:
            raise ValueError("descriptor PSD profundo demais")
        self.items += 1
        if self.items > _MAX_DESC_ITEMS:
            raise ValueError("descriptor PSD com itens demais")
        self._need(4)
        typ = self.d[self.p:self.p + 4].decode("latin-1")
        self.p += 4
        if typ in ("Objc", "GlbO"):
            return self.descriptor(depth + 1)
        if typ == "VlLs":
            n = self.u32()
            if n > 10000:
                raise ValueError("lista PSD grande demais")
            return [self.value(depth + 1) for _ in range(n)]
        if typ == "doub":
            self._need(8)
            v, = struct.unpack(">d", self.d[self.p:self.p + 8])
            self.p += 8
            return v
        if typ == "UntF":
            self._need(12)
            unit = self.d[self.p:self.p + 4].decode("latin-1")
            v, = struct.unpack(">d", self.d[self.p + 4:self.p + 12])
            self.p += 12
            return ("unit", unit, v)
        if typ == "TEXT":
            return self.unicode()
        if typ == "enum":
            return ("enum", self.ident(), self.ident())
        if typ == "long":
            self._need(4)
            v, = struct.unpack(">i", self.d[self.p:self.p + 4])
            self.p += 4
            return v
        if typ == "comp":
            self._need(8)
            v, = struct.unpack(">q", self.d[self.p:self.p + 8])
            self.p += 8
            return v
        if typ == "bool":
            self._need(1)
            v = self.d[self.p] != 0
            self.p += 1
            return v
        if typ in ("type", "GlbC"):
            return ("type", self.unicode(), self.ident())
        if typ in ("tdta", "Alis"):
            n = self.u32()
            if n > _MAX_TYSH:
                raise ValueError("bloco PSD grande demais")
            self._need(n)
            raw = bytes(self.d[self.p:self.p + n])
            self.p += n
            return raw
        raise ValueError(f"tipo de descriptor PSD não suportado ({typ})")


def _engine_string(raw):
    """Bytes de string literal do EngineData -> str (UTF-16BE c/ BOM)."""
    if raw[:2] == b"\xfe\xff":
        return raw[2:].decode("utf-16-be", "replace")
    if len(raw) >= 4 and len(raw) % 2 == 0 and raw[0] == 0 and raw[2] == 0:
        return raw.decode("utf-16-be", "replace")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("cp1252", "replace")


def _parse_engine_data(raw):
    """EngineData (bytes) -> dict/list/str/num/bool. Sem eval."""
    if not isinstance(raw, (bytes, bytearray)) or len(raw) > _MAX_TYSH:
        raise ValueError("EngineData ausente/grande demais")
    data = bytes(raw)
    pos = [0]
    budget = [20000]

    def skip_ws():
        while pos[0] < len(data) and data[pos[0]] in b" \t\r\n\x00":
            pos[0] += 1

    def parse(depth=0):
        if depth > _MAX_DESC_DEPTH:
            raise ValueError("EngineData profundo demais")
        budget[0] -= 1
        if budget[0] < 0:
            raise ValueError("EngineData com itens demais")
        skip_ws()
        if pos[0] >= len(data):
            raise ValueError("EngineData truncado")
        if data[pos[0]:pos[0] + 2] == b"<<":
            pos[0] += 2
            out = {}
            while True:
                skip_ws()
                if data[pos[0]:pos[0] + 2] == b">>":
                    pos[0] += 2
                    return out
                if pos[0] >= len(data) or data[pos[0]:pos[0] + 1] != b"/":
                    raise ValueError("EngineData: chave esperada")
                pos[0] += 1
                start = pos[0]
                while pos[0] < len(data) and data[pos[0]] not in b" \t\r\n/<>[]()":
                    pos[0] += 1
                key = data[start:pos[0]].decode("latin-1")
                out[key] = parse(depth + 1)
        if data[pos[0]:pos[0] + 1] == b"[":
            pos[0] += 1
            out = []
            while True:
                skip_ws()
                if pos[0] < len(data) and data[pos[0]:pos[0] + 1] == b"]":
                    pos[0] += 1
                    return out
                out.append(parse(depth + 1))
        if data[pos[0]:pos[0] + 1] == b"(":
            pos[0] += 1
            buf = bytearray()
            nest = 1
            while pos[0] < len(data) and nest:
                c = data[pos[0]]
                pos[0] += 1
                if c == 0x5C:  # backslash
                    if pos[0] >= len(data):
                        break
                    e = data[pos[0]]
                    if 0x30 <= e <= 0x37:  # octal até 3 dígitos
                        val = 0
                        for _ in range(3):
                            if pos[0] < len(data) and 0x30 <= data[pos[0]] <= 0x37:
                                val = val * 8 + (data[pos[0]] - 0x30)
                                pos[0] += 1
                            else:
                                break
                        buf.append(val & 0xFF)
                        continue
                    pos[0] += 1
                    buf.append({ord("n"): 10, ord("r"): 13, ord("t"): 9,
                                ord("b"): 8, ord("f"): 12}.get(e, e))
                elif c == ord("("):
                    nest += 1
                    buf.append(c)
                elif c == ord(")"):
                    nest -= 1
                    if nest:
                        buf.append(c)
                else:
                    buf.append(c)
                if len(buf) > 400000:
                    raise ValueError("string EngineData grande demais")
            return _engine_string(bytes(buf))
        start = pos[0]
        while pos[0] < len(data) and data[pos[0]] not in b" \t\r\n/<>[]()":
            pos[0] += 1
        tok = data[start:pos[0]].decode("latin-1")
        if tok == "true":
            return True
        if tok == "false":
            return False
        try:
            return int(tok)
        except ValueError:
            try:
                return float(tok)
            except ValueError:
                raise ValueError(f"EngineData: token inesperado ({tok[:24]})")

    result = parse()
    if not isinstance(result, dict):
        raise ValueError("EngineData sem dicionário raiz")
    return result


def _num(v, default=None):
    if isinstance(v, tuple) and v and v[0] == "unit":
        return float(v[2])
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    return default


def _fill_color_hex(fc):
    """FillColor {Type, Values[alfa, ...]} -> ('#rrggbb', alfa) ou None.
    Type 0=cinza, 1=RGB, 2=CMYK (valores 0..1, alfa primeiro)."""
    if not isinstance(fc, dict):
        return None
    vals = fc.get("Values")
    if not isinstance(vals, list) or not vals:
        return None
    nums = [_num(v, 0.0) for v in vals]
    alpha = nums[0] if len(nums) > 1 else 1.0
    typ = fc.get("Type", 1)
    if typ == 0 and len(nums) >= 2:
        r = g = b = nums[1]
    elif typ == 2 and len(nums) >= 5:
        c, m, y, k = nums[1:5]
        r, g, b = (1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)
    elif len(nums) >= 4:
        r, g, b = nums[1:4]
    else:
        return None
    clamp = lambda v: max(0, min(255, int(v * 255 + 0.5)))
    return "#%02x%02x%02x" % (clamp(r), clamp(g), clamp(b)), alpha


def _font_family(postscript):
    """Nome PostScript -> (família p/ canvas, bold, italic)."""
    name = str(postscript or "").strip()
    if "+" in name:  # prefixo de subset ABCDEF+Fonte
        name = name.split("+", 1)[1]
    low = name.lower()
    bold = any(t in low for t in ("bold", "black", "heavy", "semibold",
                                  "demibold", "extrabold"))
    italic = "italic" in low or "oblique" in low
    base = name
    for suf in ("-BoldItalic", "-BoldOblique", "-Italic", "-Oblique",
                "-Bold", "-Black", "-Heavy", "-Semibold", "-DemiBold",
                "-ExtraBold", "-Regular", "-Roman", "-Book", "-Medium",
                "-Light", "-Thin", "PSMT", "MT", "PS"):
        if base.endswith(suf) and len(base) > len(suf):
            base = base[:-len(suf)]
    base = base.strip("-_ ")
    known = {"arial": "Arial", "timesnewroman": "Times New Roman",
             "couriernew": "Courier New", "comicsansms": "Comic Sans MS",
             "trebuchetms": "Trebuchet MS", "segoeui": "Segoe UI",
             "impact": "Impact", "georgia": "Georgia", "verdana": "Verdana",
             "helvetica": "Helvetica", "helveticaneue": "Helvetica Neue",
             "myriadpro": "Myriad Pro", "adobeinvisfont": "Arial"}
    key = base.replace(" ", "").replace("-", "").lower()
    if key in known:
        return known[key], bold, italic
    if " " not in base and len(base) > 3:
        # CamelCase -> espaços (MyriadPro, HelveticaNeue); a fonte real
        # pode não existir na máquina — o raster original fica até editar.
        import re as _re
        base = _re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", base)
        base = _re.sub(r"(?<=[A-Z])(?=[A-Z][a-z])", " ", base)
    return base or "Arial", bold, italic


def _runs_covering(run_array, lengths, text, extract):
    """Estilos dos trechos que cobrem texto não-branco."""
    styles = []
    if not isinstance(run_array, list) or not run_array:
        return styles
    if not isinstance(lengths, list) or len(lengths) != len(run_array):
        return [extract(r) for r in run_array]
    pos = 0
    for run, ln in zip(run_array, lengths):
        try:
            ln = int(ln)
        except (TypeError, ValueError):
            ln = 0
        seg = text[pos:pos + max(0, ln)] if ln > 0 else ""
        if seg.strip() or not text.strip():
            styles.append(extract(run))
        pos += max(0, ln)
    return styles or [extract(run_array[0])]


def _parse_tysh(raw, rect, canvas_w, canvas_h):
    """Bloco TySh -> {text, text_data|None, psd_text, reason|None}.

    text_data pronto p/ o editor quando o texto é simples (um estilo,
    horizontal, sem warp/caminho); senão None + reason, e psd_text guarda
    o texto extraído + textData sugerido p/ recuperação explícita."""
    if not raw or len(raw) > _MAX_TYSH or len(raw) < 2 + 48 + 2 + 4:
        raise ValueError("bloco TySh truncado/grande demais")
    import math
    _ver, = struct.unpack(">H", raw[:2])
    xx, xy, yx, yy, tx, ty = struct.unpack(">6d", raw[2:50])
    p = 50
    if p + 6 > len(raw):
        raise ValueError("TySh sem descriptor de texto")
    _text_ver, = struct.unpack(">H", raw[p:p + 2])
    p += 2
    desc_ver, = struct.unpack(">I", raw[p:p + 4])
    p += 4
    if desc_ver != 16:
        raise ValueError(f"descriptor TySh versão {desc_ver} não suportada")
    reader = _DescReader(raw, p)
    desc = reader.descriptor()
    p = reader.p
    warp = {}
    if p + 6 <= len(raw):
        p += 2  # versão do warp
        wver, = struct.unpack(">I", raw[p:p + 4])
        p += 4
        if wver == 16:
            r2 = _DescReader(raw, p)
            warp = r2.descriptor()
            p = r2.p
    text = ""
    if isinstance(desc.get("Txt "), str):
        text = desc["Txt "]
    engine = None
    engine_err = None
    if isinstance(desc.get("EngineData"), (bytes, bytearray)):
        try:
            engine = _parse_engine_data(desc["EngineData"])
        except Exception as e:
            engine_err = str(e)
    if engine:
        ed_text = (((engine.get("EngineDict") or {}).get("Editor") or {})
                   .get("Text"))
        if isinstance(ed_text, str) and ed_text:
            text = ed_text
    text = text.replace("\r\n", "\n").replace("\r", "\n").rstrip("\n")
    if len(text) > 200000:
        raise ValueError("texto PSD grande demais")
    reason = None
    ornt = desc.get("Ornt")
    if isinstance(ornt, tuple) and len(ornt) == 3 and ornt[2] == "Vrtc":
        reason = "texto vertical"
    warp_style = warp.get("warpStyle") if isinstance(warp, dict) else None
    if isinstance(warp_style, tuple) and len(warp_style) == 3 \
            and warp_style[2] not in ("warpNone", "none"):
        reason = reason or f"texto com warp ({warp_style[2]})"
    if engine is None:
        reason = reason or ("EngineData ilegível"
                            + (f" ({engine_err})" if engine_err else ""))
    if not text.strip():
        reason = reason or "texto vazio"

    style = {}
    fonts = []
    align = "left"
    if engine:
        ed = engine.get("EngineDict") or {}
        res = engine.get("ResourceDict") or engine.get("DocumentResources") or {}
        fonts = res.get("FontSet") or []
        srun = ed.get("StyleRun") or {}
        default_style = (((srun.get("DefaultRunData") or {})
                          .get("StyleSheet") or {}).get("StyleSheetData")
                         or {})

        def style_of(run):
            data = (((run or {}).get("StyleSheet") or {})
                    .get("StyleSheetData") or {})
            merged = dict(default_style)
            merged.update(data)
            return merged

        styles = _runs_covering(srun.get("RunArray"),
                                srun.get("RunLengthArray"), text, style_of)
        if styles:
            style = styles[0]
            sig_keys = ("Font", "FontSize", "FillColor", "Tracking",
                        "Leading", "FauxBold", "FauxItalic", "Underline",
                        "BaselineShift", "HorizontalScale", "VerticalScale",
                        "FontCaps", "StrokeFlag")
            sigs = {repr([s.get(k) for k in sig_keys]) for s in styles}
            if len(sigs) > 1:
                reason = reason or "múltiplos estilos por trecho"
        prun = ed.get("ParagraphRun") or {}
        pdefault = (((prun.get("DefaultRunData") or {})
                     .get("ParagraphSheet") or {}).get("Properties") or {})

        def para_of(run):
            props = (((run or {}).get("ParagraphSheet") or {})
                     .get("Properties") or {})
            merged = dict(pdefault)
            merged.update(props)
            return merged

        paras = _runs_covering(prun.get("RunArray"),
                               prun.get("RunLengthArray"), text, para_of)
        justs = {p.get("Justification", 0) for p in paras} if paras else {0}
        if len(justs) > 1:
            reason = reason or "alinhamentos mistos por parágrafo"
        just = next(iter(justs)) if justs else 0
        align = {0: "left", 1: "right", 2: "center"}.get(just, "left")
        if isinstance(just, (int, float)) and just >= 3:
            reason = reason or "texto justificado"
        # texto em caminho / forma: chaves que o editor não reproduz
        flat = repr(engine)[:200000]
        if "PathData" in flat or "TextOnPath" in flat:
            reason = reason or "texto em caminho"

    font_idx = style.get("Font", 0)
    font_name = ""
    if isinstance(fonts, list) and isinstance(font_idx, (int, float)) \
            and 0 <= int(font_idx) < len(fonts) \
            and isinstance(fonts[int(font_idx)], dict):
        font_name = fonts[int(font_idx)].get("Name") or ""
    family, bold, italic = _font_family(font_name)
    if style.get("FauxBold"):
        bold = True
    if style.get("FauxItalic"):
        italic = True
    scale_x = math.hypot(xx, xy) or 1.0
    scale_y = math.hypot(yx, yy) or 1.0
    rotation = math.degrees(math.atan2(xy, xx)) if (xx or xy) else 0.0
    size = (_num(style.get("FontSize"), 12.0) or 12.0) * scale_y
    if size <= 0 or size > max(canvas_w, canvas_h) * 4 + 600:
        reason = reason or "tamanho de fonte fora do suportado"
        size = max(4.0, min(size or 12.0, 600.0))
    color_alpha = _fill_color_hex(style.get("FillColor"))
    color = color_alpha[0] if color_alpha else "#000000"
    tracking = _num(style.get("Tracking"), 0.0) or 0.0
    leading = _num(style.get("Leading"), 0.0) or 0.0
    font_size_raw = _num(style.get("FontSize"), 12.0) or 12.0
    line_height = 1.15
    if leading > 0 and not style.get("AutoLeading", True):
        line_height = max(0.5, min(3.0, leading / font_size_raw))
    if style.get("Underline") or style.get("Strikethrough"):
        reason = reason or "sublinhado/tachado"
    if abs(_num(style.get("BaselineShift"), 0.0) or 0.0) > 0.01:
        reason = reason or "baseline shift"
    if style.get("FontCaps"):
        reason = reason or "caixa alta/baixa forçada (FontCaps)"
    top, left, bottom, right = rect
    rect_w, rect_h = max(0, right - left), max(0, bottom - top)
    if rect_w > 0 and rect_h > 0:
        cx, cy = (left + right) / 2.0, (top + bottom) / 2.0
    else:
        cx, cy = tx, ty
    # divergência grosseira de métrica: estimativa conservadora vs bounds
    if rect_w > 0 and rect_h > 0 and text.strip():
        lines = text.split("\n")
        est_w = max(len(ln) for ln in lines) * size * 0.62 \
            + abs(tracking) / 1000.0 * size * max(len(ln) for ln in lines)
        est_h = len(lines) * size * line_height
        if est_w > rect_w * 2.2 or est_h > rect_h * 2.2:
            reason = reason or "métrica estimada diverge dos bounds"
    stroke = {"color": "#111111", "width": 0}
    if style.get("StrokeFlag"):
        sc = _fill_color_hex(style.get("StrokeColor"))
        stroke = {"color": sc[0] if sc else "#111111",
                  "width": round((_num(style.get("OutlineWidth"), 1.0)
                                  or 1.0) * scale_y, 2)}
    h_scale = _num(style.get("HorizontalScale"), 1.0) or 1.0
    v_scale = _num(style.get("VerticalScale"), 1.0) or 1.0
    suggested = {
        "kind": "text", "text": text, "font": family,
        "size": round(size, 2), "bold": bool(bold), "italic": bool(italic),
        "align": align,
        "letterSpacing": round(tracking / 1000.0 * size, 2),
        "lineHeight": round(line_height, 3), "color": color,
        "fillType": "solid", "color2": "#ff6a00", "gradDir": "v",
        "stroke": stroke, "stroke2": {"color": "#ffffff", "width": 0},
        "shadow": {"color": "#000000", "dx": 0, "dy": 0, "blur": 0},
        "extrude": {"depth": 0, "color": "#9c1d00", "angle": 45},
        "jitter": 0, "warp": {"type": "none", "amount": 0},
        "rotation": round(rotation, 2),
        "scaleX": round(100.0 * (scale_x / scale_y) * h_scale, 2),
        "scaleY": round(100.0 * v_scale, 2), "crisp": False,
        "cx": round(cx), "cy": round(cy),
    }
    psd_text = {
        "text": text, "editable": reason is None, "reason": reason,
        "font": font_name or family,
        "bounds": [top, left, bottom, right],
        "suggestedTextData": suggested if text.strip() else None,
    }
    return {"text": text,
            "text_data": suggested if reason is None else None,
            "psd_text": psd_text, "reason": reason}


def decode_psd_layers(data):
    """Camadas editáveis do PSD/PSB (Layer & Mask), ordem fundo->topo
    (a mesma do arquivo e do state.layers do editor).

    Devolve {"width", "height", "layers": [...], "warnings": [...]}.
    Cada camada: {name, visible, opacity 0..1, blend (canvas), is_group,
    collapsed, group_index (índice da pasta ou None), rgba (bytearray
    RGBA no tamanho cheio do canvas, offset aplicado; None p/ pasta)}.
    Mesclagem avançada (5.4): blend completo, fill_opacity (iOpa)
    separado, blend_if dos blending ranges (composite gray; canal
    avisa e ignora) e group_mode pass-through/isolado da pasta.
    Máscara de camada (-2; -3 vetorial vira raster) é preservada
    editável em layer["mask"] (cinza W*H, branco revela) com
    mask_enabled; clipping vira clip_to_below. Ajuste/smart object
    usam o raster cacheado e avisam. Texto (TySh) simples ganha
    text_data editável + psd_text (metadados/fallback); texto complexo
    fica raster com o texto extraído em psd_text p/ recuperação.
    Levanta ValueError se não houver camadas legíveis (quem chama cai
    para o composite)."""
    hdr = _parse_header(data)
    ver, W, H = hdr["ver"], hdr["w"], hdr["h"]
    depth, mode = hdr["depth"], hdr["mode"]
    palette = hdr["sections"][0]
    lm = hdr["sections"][2]
    warnings = []

    def warn(msg):
        if msg not in warnings:
            warnings.append(msg)

    # Layer info: comprimento + contagem (negativa = alfa do composite)
    p = 0
    if ver == 2:
        if len(lm) < 8:
            raise ValueError("PSD sem seção de camadas.")
        info_len, = struct.unpack(">Q", lm[:8])
        p = 8
    else:
        if len(lm) < 4:
            raise ValueError("PSD sem seção de camadas.")
        info_len, = struct.unpack(">I", lm[:4])
        p = 4
    if info_len <= 0 or p + info_len > len(lm) + 1:
        raise ValueError("PSD sem camadas (só composite).")
    info_end = min(len(lm), p + info_len)
    if p + 2 > info_end:
        raise ValueError("PSD sem camadas (só composite).")
    count, = struct.unpack(">h", lm[p:p + 2])
    p += 2
    count = abs(count)
    if count <= 0 or count > MAX_LAYERS:
        raise ValueError(f"PSD com {count} camadas (fora do suportado).")

    records = []
    for _ in range(count):
        if p + 18 > info_end:
            raise ValueError("Registros de camada truncados.")
        top, left, bottom, right, nch = struct.unpack(">iiiiH", lm[p:p + 18])
        p += 18
        chans = []
        for _ in range(nch):
            if ver == 2:
                if p + 10 > info_end:
                    raise ValueError("Canais de camada truncados.")
                cid, clen = struct.unpack(">hQ", lm[p:p + 10])
                p += 10
            else:
                if p + 6 > info_end:
                    raise ValueError("Canais de camada truncados.")
                cid, clen = struct.unpack(">hI", lm[p:p + 6])
                p += 6
            chans.append((cid, clen))
        if p + 12 > info_end:
            raise ValueError("Registro de camada truncado (blend).")
        blend_key = lm[p + 4:p + 8]
        opacity = lm[p + 8]
        clipping = lm[p + 9]
        flags = lm[p + 10]
        extra_len, = struct.unpack(">I", lm[p + 12:p + 16]) if p + 16 <= info_end else (0,)
        p += 16
        extra = lm[p:p + extra_len]
        p += extra_len
        # extra: máscara, blending ranges, nome Pascal, additional-info
        mask = None
        name = ""
        addl = {}
        blend_ranges = b"" 
        try:
            q = 0
            mask_len, = struct.unpack(">I", extra[q:q + 4])
            q += 4
            if mask_len >= 20:
                mtop, mleft, mbottom, mright = struct.unpack(
                    ">iiii", extra[q:q + 16])
                mask = {"rect": (mtop, mleft, mbottom, mright),
                        "default": extra[q + 16], "flags": extra[q + 17]}
            q += mask_len
            blend_len, = struct.unpack(">I", extra[q:q + 4])
            blend_ranges = extra[q + 4:q + 4 + blend_len]
            q += 4 + blend_len
            name_len = extra[q]
            name = extra[q + 1:q + 1 + name_len].decode("cp1252", "replace")
            q += ((1 + name_len + 3) // 4) * 4
            addl = _parse_additional(extra, q, ver)
        except Exception:
            warn("Metadados de uma camada ilegíveis; nome/máscara ignorados.")
        if b"luni" in addl and len(addl[b"luni"]) >= 4:
            try:
                nch_name, = struct.unpack(">I", addl[b"luni"][:4])
                uni = addl[b"luni"][4:4 + nch_name * 2].decode(
                    "utf-16-be", "replace").strip("\x00")
                if uni:
                    name = uni
            except Exception:
                pass
        section = None
        for key in (b"lsct", b"lsdk"):
            if key in addl and len(addl[key]) >= 4:
                section, = struct.unpack(">I", addl[key][:4])
                break
        fill_opacity = None
        if b"iOpa" in addl and addl[b"iOpa"]:
            fill_opacity = addl[b"iOpa"][0]
        records.append({
            "rect": (top, left, bottom, right), "chans": chans,
            "blend_key": blend_key, "opacity": opacity,
            "clipping": clipping, "flags": flags, "mask": mask,
            "name": name, "section": section, "addl": addl,
            "fill_opacity": fill_opacity,
            "blend_ranges": blend_ranges,
        })

    # Dados de canal, na ordem dos registros
    layers = []
    for rec in records:
        top, left, bottom, right = rec["rect"]
        lw, lh = max(0, right - left), max(0, bottom - top)
        planes = {}
        for cid, clen in rec["chans"]:
            seg = lm[p:p + clen]
            p += clen
            if rec["section"] in (1, 2, 3):
                continue  # pasta/marcador: canais são vazios
            try:
                if cid in (-2, -3) and rec["mask"]:
                    mt, ml, mb, mr = rec["mask"]["rect"]
                    planes[cid] = _decode_channel(
                        seg, max(0, mr - ml), max(0, mb - mt), depth, ver)
                elif cid >= -1:
                    planes[cid] = _decode_channel(seg, lw, lh, depth, ver)
                else:
                    warn("Canal extra de camada ignorado.")
            except Exception as e:
                warn(f"Canal de camada ilegível ({e}); camada pode vir vazia.")
        blend = BLEND_MAP.get(rec["blend_key"])
        if blend is None:
            blend = "source-over"
            warn("Modo de mesclagem sem equivalente no editor virou Normal: "
                 + rec["blend_key"].decode("latin-1", "replace").strip())
        op = rec["opacity"] / 255.0
        # Fill opacity (iOpa) separada da opacidade (5.4): antes
        # dobrava na opacidade; agora viaja como fill_opacity.
        fill_op = None
        if rec["fill_opacity"] is not None and rec["fill_opacity"] < 255:
            fill_op = round(rec["fill_opacity"] / 255.0, 4)
        blend_if, channel_ranges = _parse_blending_ranges(
            rec.get("blend_ranges") or b"")
        if channel_ranges:
            warn("Blend-if por canal do PSD ignorado (aqui o "
                 "blend-if é por luminância); o composite gray vale.")
        if blend_if:
            warn("Blend-if (blending ranges) importado editável "
                 "por luminância.")
        is_group_rec = rec["section"] in (1, 2)
        group_mode = None
        if is_group_rec:
            # pass = pass-through; qualquer outro blend de pasta é
            # grupo isolado com aquele modo, como no Photoshop.
            group_mode = ("pass-through"
                          if rec["blend_key"] == b"pass" else "isolated")
        layer = {
            "name": rec["name"] or "Camada",
            "visible": not (rec["flags"] & 2),
            "opacity": round(op, 4),
            "blend": blend,
            "fill_opacity": fill_op,
            "blend_if": blend_if,
            "group_mode": group_mode,
            "is_group": rec["section"] in (1, 2),
            "collapsed": rec["section"] == 2,
            "section": rec["section"],
            "group_index": None,
            "rgba": None,
            "text_data": None,
            "psd_text": None,
            "mask": None,
            "mask_enabled": True,
            "clip_to_below": bool(rec["clipping"]),
            "adjustment": None,
        }
        keys = set(rec["addl"])
        if keys & _ADJUST_KEYS:
            # Só importamos editável o que é inequívoco sem chutar o
            # formato: nvrt (Inverter, sem parâmetros) e post
            # (Posterizar, uint16 de níveis 2..255). Os demais
            # (curvas/níveis/matiz/...) seguem pelo raster cacheado,
            # com aviso — não fingimos fidelidade de formato.
            adj = None
            if b"nvrt" in keys:
                adj = {"type": "invert", "params": {}}
            elif b"post" in keys and len(rec["addl"][b"post"]) >= 2:
                lv, = struct.unpack(">H", rec["addl"][b"post"][:2])
                if 2 <= lv <= 255:
                    adj = {"type": "posterize", "params": {"levels": lv}}
            if adj:
                layer["adjustment"] = adj
                warn("Camada de ajuste PSD importada editável ("
                     + adj["type"] + "); raster cacheado descartado "
                     "para não aplicar duas vezes.")
            else:
                warn("Camada de ajuste importada pelo raster cacheado "
                     "(o ajuste em si não é editável).")
        if b"TySh" in keys:
            # Texto simples nasce editável (textData); o raster cacheado
            # continua no canvas da camada e só é substituído ao editar/
            # mover, então a aparência original não muda na abertura.
            # Complexo/ilegível fica raster + texto guardado p/ recuperar.
            try:
                parsed = _parse_tysh(rec["addl"][b"TySh"], rec["rect"], W, H)
                layer["text_data"] = parsed["text_data"]
                layer["psd_text"] = parsed["psd_text"]
                if parsed["text_data"]:
                    warn("Camada de texto PSD importada editável "
                         f"(fonte {parsed['psd_text']['font']}); raster "
                         "original preservado até editar/mover — confira "
                         "fonte/métrica.")
                else:
                    warn("Camada de texto PSD importada como raster "
                         f"({parsed['reason']}); texto extraído guardado "
                         "na camada para recuperar.")
            except Exception as e:
                layer["psd_text"] = {"text": "", "editable": False,
                                      "reason": f"TySh ilegível ({e})",
                                      "font": "", "bounds": list(rec["rect"]),
                                      "suggestedTextData": None}
                warn(f"Camada de texto PSD ilegível ({e}); importada "
                     "como raster.")
        if b"SoLd" in keys or b"PlLd" in keys:
            warn("Smart Object importado pelo raster cacheado.")
        if not layer["is_group"] and rec["section"] != 3:
            rgba = bytearray(W * H * 4)
            n_color = _COLOR_CHANNELS[mode]
            if lw > 0 and lh > 0 and any(c in planes for c in range(n_color)):
                p8 = [planes.get(c, b"\x00" * (lw * lh))
                      for c in range(n_color)]
                if -1 in planes:
                    p8.append(planes[-1])
                small = _planes8_to_rgba(p8, lw, lh, mode, palette)
                # cola no canvas cheio respeitando offset/recorte
                x0, y0 = max(0, left), max(0, top)
                x1, y1 = min(W, right), min(H, bottom)
                for yy in range(y0, y1):
                    srow = ((yy - top) * lw + (x0 - left)) * 4
                    drow = (yy * W + x0) * 4
                    rgba[drow:drow + (x1 - x0) * 4] = \
                        small[srow:srow + (x1 - x0) * 4]
            elif lw > 0 and lh > 0:
                warn(f"Camada '{layer['name']}' sem raster legível; "
                     "importada vazia.")
            # Máscara de camada preservada editável (Fase 1.1): cinza
            # no tamanho cheio, branco revela/preto oculta, default e
            # inversão do PSD já resolvidos; desativada continua
            # guardada sem efeito. Não queima mais no alfa.
            mask_plane = planes.get(-2, planes.get(-3))
            if mask_plane and rec["mask"]:
                mt, ml, mb, mr = rec["mask"]["rect"]
                mw, mh = max(0, mr - ml), max(0, mb - mt)
                invert = bool(rec["mask"]["flags"] & 4)
                default = rec["mask"]["default"]
                if invert:
                    default = 255 - default
                gray = bytearray([default]) * (W * H)
                for yy in range(H):
                    my = yy - mt
                    if not (0 <= my < mh):
                        continue
                    row = yy * W
                    for xx in range(W):
                        mx = xx - ml
                        if 0 <= mx < mw and my * mw + mx < len(mask_plane):
                            mv = mask_plane[my * mw + mx]
                            gray[row + xx] = 255 - mv if invert else mv
                layer["mask"] = bytes(gray)
                layer["mask_enabled"] = not (rec["mask"]["flags"] & 2)
                if -2 not in planes and -3 in planes:
                    warn("Máscara vetorial importada como máscara "
                         "raster editável.")
                warn("Máscara de camada importada editável "
                     "(branco revela, preto oculta).")
            layer["rgba"] = rgba
        layers.append(layer)

    # Pastas: no arquivo (fundo->topo) vem </Group> (tipo 3), depois os
    # filhos, depois o registro da pasta (tipo 1/2) por cima deles.
    out = []
    stack = []  # coletores de filhos aguardando o registro da pasta
    for layer in layers:
        if layer["section"] == 3:
            stack.append([])
            continue
        out.append(layer)
        idx = len(out) - 1
        if layer["is_group"]:
            children = stack.pop() if stack else []
            for ci in children:
                if out[ci]["group_index"] is None:
                    out[ci]["group_index"] = idx
            if stack:
                stack[-1].append(idx)
        elif stack:
            stack[-1].append(idx)
    if stack:
        warn("Grupo PSD sem fechamento; camadas mantidas fora de pasta.")
    if not any(not l["is_group"] for l in out):
        raise ValueError("PSD sem camadas raster legíveis.")
    for layer in out:
        layer.pop("section", None)
    return {"width": W, "height": H, "layers": out, "warnings": warnings}

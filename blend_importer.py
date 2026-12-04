"""Importador de arquivos .blend (Blender 3D) para o Modelador 3D do BiazziTech AI Studio.

Dois motores:
  * "blender": se o Blender estiver instalado (ou BT_BLENDER apontar para ele), o próprio Blender
    abre o arquivo em modo sem janela e grava as malhas já avaliadas (com modificadores) num JSON.
  * "python": leitor em Python puro do formato .blend (cabeçalho, blocos e SDNA). Extrai malhas
    (vértices, faces, UV quando houver), nome do objeto e do material. Funciona com arquivos
    das versões 2.8 até 4.x/5.x, inclusive o formato novo de atributos (position, .corner_vert)
    e arquivos comprimidos (gzip ou zstd; o zstd tem decodificador próprio em Python puro, usado
    quando não há módulo zstd instalado).

Sem dependências obrigatórias (só biblioteca padrão, Python 3.8+).
"""

import glob
import gzip
import io
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile

__all__ = [
    "BlendError", "zstd_decompress", "decompress_blend", "parse_blend", "find_blender",
    "import_blend", "convert_with_blender",
]


class BlendError(Exception):
    """Erro de leitura do .blend com mensagem para o usuário."""


# ---------------------------------------------------------------------------------------------
# Zstandard (RFC 8878) - decodificador em Python puro
# ---------------------------------------------------------------------------------------------

_ZSTD_MAGIC = 0xFD2FB528

# Teto de descompressão: um .blend de 60 MB (teto do corpo do pedido) pode
# expandir para gigabytes se for uma bomba de descompressão. 256 MB já é
# muito mais do que um modelo 3D razoável precisa descomprimido.
MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024


def _check_size(dec):
    if len(dec) > MAX_DECOMPRESSED_BYTES:
        raise BlendError("arquivo .blend descomprimido grande demais (teto de %d MB)."
                         % (MAX_DECOMPRESSED_BYTES // (1024 * 1024)))
    return dec

_LL_BASE = list(range(16)) + [16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048,
                              4096, 8192, 16384, 32768, 65536]
_LL_BITS = [0] * 16 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
_ML_BASE = [i + 3 for i in range(32)] + [35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515,
                                         1027, 2051, 4099, 8195, 16387, 32771, 65539]
_ML_BITS = [0] * 32 + [1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
_LL_DEFAULT = [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1,
               1, 1, 1, -1, -1, -1, -1]
_ML_DEFAULT = [1, 4, 3, 2, 2, 2, 2, 2, 2] + [1] * 37 + [-1] * 7
_OF_DEFAULT = [1, 1, 1, 1, 1, 1, 2, 2, 2] + [1] * 15 + [-1] * 5


class _ZstdError(BlendError):
    pass


def _hibit(v):
    return v.bit_length() - 1


class _BackBits(object):
    """Leitor de bits "de trás para frente" (como o zstd grava os fluxos FSE/Huffman)."""

    __slots__ = ("d", "pos")
    PAD = 8  # bytes zerados à frente: leituras que passam do começo devolvem zeros

    def __init__(self, data):
        if not data or data[-1] == 0:
            raise _ZstdError("fluxo de bits zstd corrompido")
        self.d = b"\0" * self.PAD + bytes(data)
        # bits disponíveis abaixo do marcador (o bit 1 mais alto do último byte)
        self.pos = (len(data) - 1) * 8 + _hibit(data[-1]) + self.PAD * 8

    def read(self, n):
        if n == 0:
            return 0
        p = self.pos - n
        self.pos = p
        if p < 0:  # passou até da folga de zeros: só zeros
            return 0
        b = p >> 3
        return (int.from_bytes(self.d[b:b + 5], "little") >> (p & 7)) & ((1 << n) - 1)

    def overflowed(self):
        return self.pos < self.PAD * 8


class _Fse(object):
    __slots__ = ("al", "sym", "nb", "base")

    def __init__(self, probs, al):
        size = 1 << al
        sym = [0] * size
        high = size
        desc = [0] * len(probs)
        for s, p in enumerate(probs):
            if p == -1:
                high -= 1
                sym[high] = s
                desc[s] = 1
        step = (size >> 1) + (size >> 3) + 3
        mask = size - 1
        pos = 0
        for s, p in enumerate(probs):
            if p <= 0:
                continue
            desc[s] = p
            for _ in range(p):
                sym[pos] = s
                pos = (pos + step) & mask
                while pos >= high:
                    pos = (pos + step) & mask
        nb = [0] * size
        base = [0] * size
        for i in range(size):
            s = sym[i]
            nxt = desc[s]
            desc[s] += 1
            nb[i] = al - _hibit(nxt)
            base[i] = (nxt << nb[i]) - size
        self.al, self.sym, self.nb, self.base = al, sym, nb, base

    @classmethod
    def rle(cls, symbol):
        t = cls.__new__(cls)
        t.al, t.sym, t.nb, t.base = 0, [symbol], [0], [0]
        return t


def _read_fse_header(data, start, max_al, max_sym):
    """Lê a descrição de tabela FSE (fluxo de bits normal, LSB primeiro). Devolve (tabela, bytes lidos)."""
    bitpos = [0]

    def rd(n):
        p = bitpos[0]
        b = start + (p >> 3)
        v = (int.from_bytes(data[b:b + 4], "little") >> (p & 7)) & ((1 << n) - 1)
        bitpos[0] = p + n
        return v

    al = 5 + rd(4)
    if al > max_al:
        raise _ZstdError("tabela FSE com precisão grande demais")
    remaining = 1 << al
    probs = []
    while remaining > 0 and len(probs) <= max_sym:
        bits = _hibit(remaining + 1) + 1
        val = rd(bits)
        lower = (1 << (bits - 1)) - 1
        thr = (1 << bits) - 1 - (remaining + 1)
        if (val & lower) < thr:
            bitpos[0] -= 1
            val &= lower
        elif val > lower:
            val -= thr
        p = val - 1
        remaining -= -p if p < 0 else p
        probs.append(p)
        if p == 0:
            rep = rd(2)
            while True:
                probs.extend([0] * rep)
                if rep == 3:
                    rep = rd(2)
                else:
                    break
    if remaining != 0 or len(probs) > max_sym + 1:
        raise _ZstdError("tabela FSE inválida")
    return _Fse(probs, al), (bitpos[0] + 7) >> 3


class _Huff(object):
    __slots__ = ("bits", "sym", "nb")

    def __init__(self, weights):
        total = sum((1 << (w - 1)) for w in weights if w > 0)
        if total == 0:
            raise _ZstdError("árvore Huffman vazia")
        max_bits = _hibit(total) + 1
        left = (1 << max_bits) - total
        if left & (left - 1):
            raise _ZstdError("árvore Huffman inválida")
        weights = list(weights) + [_hibit(left) + 1]
        size = 1 << max_bits
        sym = bytearray(size)
        nb = bytearray(size)
        pos = 0
        for w in range(1, max_bits + 1):
            n = 1 << (w - 1)
            nbits = max_bits + 1 - w
            for s, ws in enumerate(weights):
                if ws == w:
                    sym[pos:pos + n] = bytes([s]) * n
                    nb[pos:pos + n] = bytes([nbits]) * n
                    pos += n
        self.bits, self.sym, self.nb = max_bits, sym, nb

    def decode_stream(self, data, count, out):
        if count == 0:
            return
        if not data or data[-1] == 0:
            raise _ZstdError("fluxo Huffman corrompido")
        d = b"\0\0\0\0" + bytes(data)
        pos = (len(data) - 1) * 8 + _hibit(data[-1]) + 32
        mb = self.bits
        mask = (1 << mb) - 1
        sym, nb = self.sym, self.nb
        frm = int.from_bytes
        append = out.append
        for _ in range(count):
            p = pos - mb
            v = (frm(d[p >> 3:(p >> 3) + 3], "little") >> (p & 7)) & mask
            append(sym[v])
            pos -= nb[v]


def _read_huff_tree(data, start):
    hb = data[start]
    if hb < 128:
        csize = hb
        tbl, used = _read_fse_header(data, start + 1, 6, 255)
        stream = data[start + 1 + used:start + 1 + csize]
        br = _BackBits(stream)
        s1 = br.read(tbl.al)
        s2 = br.read(tbl.al)
        weights = []
        sym, nb, base = tbl.sym, tbl.nb, tbl.base
        while True:
            weights.append(sym[s1])
            s1 = base[s1] + br.read(nb[s1])
            if br.overflowed():
                weights.append(sym[s2])
                break
            weights.append(sym[s2])
            s2 = base[s2] + br.read(nb[s2])
            if br.overflowed():
                weights.append(sym[s1])
                break
            if len(weights) > 255:
                raise _ZstdError("pesos Huffman demais")
        return _Huff(weights), 1 + csize
    n = hb - 127
    nbytes = (n + 1) // 2
    raw = data[start + 1:start + 1 + nbytes]
    weights = [(raw[i // 2] >> 4) if i % 2 == 0 else (raw[i // 2] & 15) for i in range(n)]
    return _Huff(weights), 1 + nbytes


class _FrameState(object):
    def __init__(self):
        self.huff = None
        self.reps = [1, 4, 8]
        self.ll = self.of = self.ml = None


def _decode_literals(data, pos, st):
    b0 = data[pos]
    ltype = b0 & 3
    sf = (b0 >> 2) & 3
    if ltype in (0, 1):
        if sf in (0, 2):
            size, hdr = b0 >> 3, 1
        elif sf == 1:
            size, hdr = (b0 >> 4) + (data[pos + 1] << 4), 2
        else:
            size, hdr = (b0 >> 4) + (data[pos + 1] << 4) + (data[pos + 2] << 12), 3
        pos += hdr
        if ltype == 0:
            return bytes(data[pos:pos + size]), pos + size
        return bytes([data[pos]]) * size, pos + 1
    if sf in (0, 1):
        h = int.from_bytes(data[pos:pos + 3], "little")
        regen, comp, hdr = (h >> 4) & 0x3FF, (h >> 14) & 0x3FF, 3
    elif sf == 2:
        h = int.from_bytes(data[pos:pos + 4], "little")
        regen, comp, hdr = (h >> 4) & 0x3FFF, (h >> 18) & 0x3FFF, 4
    else:
        h = int.from_bytes(data[pos:pos + 5], "little")
        regen, comp, hdr = (h >> 4) & 0x3FFFF, (h >> 22) & 0x3FFFF, 5
    streams_n = 1 if sf == 0 else 4
    pos += hdr
    end = pos + comp
    if ltype == 2:
        st.huff, used = _read_huff_tree(data, pos)
        pos += used
    elif st.huff is None:
        raise _ZstdError("literais sem árvore Huffman anterior")
    out = bytearray()
    if streams_n == 1:
        st.huff.decode_stream(data[pos:end], regen, out)
    else:
        s1, s2, s3 = struct.unpack_from("<HHH", data, pos)
        pos += 6
        each = (regen + 3) // 4
        sizes = [s1, s2, s3, end - pos - s1 - s2 - s3]
        counts = [each, each, each, regen - 3 * each]
        for sz, cnt in zip(sizes, counts):
            st.huff.decode_stream(data[pos:pos + sz], cnt, out)
            pos += sz
    if len(out) != regen:
        raise _ZstdError("literais com tamanho errado")
    return bytes(out), end


def _seq_table(mode, data, pos, default, default_al, max_al, max_sym, prev):
    if mode == 0:
        return _Fse(default, default_al), pos
    if mode == 1:
        return _Fse.rle(data[pos]), pos + 1
    if mode == 2:
        t, used = _read_fse_header(data, pos, max_al, max_sym)
        return t, pos + used
    if prev is None:
        raise _ZstdError("tabela repetida sem anterior")
    return prev, pos


_PREDEF = {}


def _predef(kind):
    t = _PREDEF.get(kind)
    if t is None:
        t = {"ll": _Fse(_LL_DEFAULT, 6), "ml": _Fse(_ML_DEFAULT, 6), "of": _Fse(_OF_DEFAULT, 5)}[kind]
        _PREDEF[kind] = t
    return t


def _decode_block(data, pos, end, out, st):
    lits, pos = _decode_literals(data, pos, st)
    b0 = data[pos]
    if b0 == 0:
        out += lits
        return
    if b0 < 128:
        nseq, pos = b0, pos + 1
    elif b0 < 255:
        nseq, pos = ((b0 - 128) << 8) + data[pos + 1], pos + 2
    else:
        nseq, pos = data[pos + 1] + (data[pos + 2] << 8) + 0x7F00, pos + 3
    modes = data[pos]
    pos += 1
    llm, ofm, mlm = modes >> 6, (modes >> 4) & 3, (modes >> 2) & 3
    if llm == 0:
        st.ll = _predef("ll")
    else:
        st.ll, pos = _seq_table(llm, data, pos, None, 0, 9, 35, st.ll)
    if ofm == 0:
        st.of = _predef("of")
    else:
        st.of, pos = _seq_table(ofm, data, pos, None, 0, 8, 31, st.of)
    if mlm == 0:
        st.ml = _predef("ml")
    else:
        st.ml, pos = _seq_table(mlm, data, pos, None, 0, 9, 52, st.ml)
    br = _BackBits(data[pos:end])
    rd = br.read
    llt, oft, mlt = st.ll, st.of, st.ml
    lls, llsym, llnb, llbase = rd(llt.al), llt.sym, llt.nb, llt.base
    ofs, ofsym, ofnb, ofbase = rd(oft.al), oft.sym, oft.nb, oft.base
    mls, mlsym, mlnb, mlbase = rd(mlt.al), mlt.sym, mlt.nb, mlt.base
    reps = st.reps
    lp = 0
    for i in range(nseq):
        ofc = ofsym[ofs]
        llc = llsym[lls]
        mlc = mlsym[mls]
        offv = (1 << ofc) + rd(ofc)
        ml = _ML_BASE[mlc] + rd(_ML_BITS[mlc])
        ll = _LL_BASE[llc] + rd(_LL_BITS[llc])
        if i != nseq - 1:
            lls = llbase[lls] + rd(llnb[lls])
            mls = mlbase[mls] + rd(mlnb[mls])
            ofs = ofbase[ofs] + rd(ofnb[ofs])
        if offv > 3:
            off = offv - 3
            reps[2] = reps[1]
            reps[1] = reps[0]
            reps[0] = off
        else:
            idx = offv - 1 + (1 if ll == 0 else 0)
            if idx == 0:
                off = reps[0]
            else:
                off = reps[idx] if idx < 3 else reps[0] - 1
                if idx > 1:
                    reps[2] = reps[1]
                reps[1] = reps[0]
                reps[0] = off
        if ll:
            out += lits[lp:lp + ll]
            lp += ll
        if ml:
            start = len(out) - off
            if start < 0:
                raise _ZstdError("referência de cópia fora da janela")
            if off >= ml:
                out += out[start:start + ml]
            else:
                chunk = out[start:]
                reps_n, rest = divmod(ml, off)
                out += chunk * reps_n + chunk[:rest]
    out += lits[lp:]


def zstd_decompress(data):
    """Descomprime dados zstd (vários frames; frames "pulháveis", como a tabela de busca do Blender, são ignorados)."""
    data = memoryview(bytes(data)).tobytes()
    out = bytearray()
    pos = 0
    n = len(data)
    while pos + 4 <= n:
        magic = struct.unpack_from("<I", data, pos)[0]
        if (magic & 0xFFFFFFF0) == 0x184D2A50:
            size = struct.unpack_from("<I", data, pos + 4)[0]
            pos += 8 + size
            continue
        if magic != _ZSTD_MAGIC:
            if out:
                break
            raise _ZstdError("não é um fluxo zstd")
        pos += 4
        fhd = data[pos]
        pos += 1
        fcs_flag, single, checksum, dict_flag = fhd >> 6, (fhd >> 5) & 1, (fhd >> 2) & 1, fhd & 3
        if not single:
            pos += 1
        if dict_flag:
            raise _ZstdError("dicionário zstd não suportado")
        pos += [1 if single else 0, 2, 4, 8][fcs_flag]
        st = _FrameState()
        fout = bytearray()  # cópias são relativas ao frame atual
        while True:
            if pos + 3 > n:
                raise _ZstdError("arquivo zstd truncado")
            h = int.from_bytes(data[pos:pos + 3], "little")
            pos += 3
            last, btype, bsize = h & 1, (h >> 1) & 3, h >> 3
            if btype == 0:
                fout += data[pos:pos + bsize]
                pos += bsize
            elif btype == 1:
                fout += bytes([data[pos]]) * bsize
                pos += 1
            elif btype == 2:
                _decode_block(data, pos, pos + bsize, fout, st)
                pos += bsize
            else:
                raise _ZstdError("bloco zstd reservado")
            if len(out) + len(fout) > MAX_DECOMPRESSED_BYTES:
                raise _ZstdError("arquivo zstd descomprimido grande demais (teto de %d MB)."
                                 % (MAX_DECOMPRESSED_BYTES // (1024 * 1024)))
            if last:
                break
        out += fout
        if checksum:
            pos += 4
    return bytes(out)


def _zstd_any(data):
    """Usa um módulo zstd nativo se existir (bem mais rápido); senão o decodificador em Python puro.
    Todos os caminhos respeitam MAX_DECOMPRESSED_BYTES: nenhum devolve mais que o teto."""
    try:
        from compression import zstd as _cz  # Python 3.14+
        try:
            dec = _cz.decompress(data, max_output_size=MAX_DECOMPRESSED_BYTES + 1)
        except TypeError:  # versão antiga sem max_output_size
            dec = _cz.decompress(data)
        return _check_size(dec), "compression.zstd"
    except BlendError:
        raise
    except Exception:
        pass
    try:
        import zstandard as _zs
        rd = _zs.ZstdDecompressor().stream_reader(io.BytesIO(data), read_across_frames=True)
        return _check_size(rd.read(MAX_DECOMPRESSED_BYTES + 1)), "zstandard"
    except BlendError:
        raise
    except Exception:
        pass
    try:
        import pyzstd as _pz
        try:
            dec = _pz.decompress(data, max_output_size=MAX_DECOMPRESSED_BYTES + 1)
        except TypeError:
            dec = _pz.decompress(data)
        return _check_size(dec), "pyzstd"
    except BlendError:
        raise
    except Exception:
        pass
    return zstd_decompress(data), "python"


def decompress_blend(raw):
    """Devolve (bytes do .blend sem compressão, nome da compressão)."""
    raw = bytes(raw)
    if raw[:7] == b"BLENDER":
        return raw, "nenhuma"
    if raw[:2] == b"\x1f\x8b":
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(raw)) as gz:
                dec = gz.read(MAX_DECOMPRESSED_BYTES + 1)
        except Exception as e:
            raise BlendError("Arquivo .blend gzip corrompido: %s" % e)
        _check_size(dec)
        return dec, "gzip"
    if raw[:4] == b"\x28\xb5\x2f\xfd":
        try:
            dec, how = _zstd_any(raw)
        except BlendError as e:
            raise BlendError("Não consegui descomprimir o .blend (zstd): %s. Instale o módulo "
                             "'zstandard' (pip install zstandard) ou o Blender e tente de novo." % e)
        _check_size(dec)
        return dec, "zstd (" + how + ")"
    raise BlendError("Este arquivo não parece ser um .blend do Blender.")


# ---------------------------------------------------------------------------------------------
# Formato .blend: cabeçalho, blocos (BHead) e SDNA
# ---------------------------------------------------------------------------------------------

_PRIM = {
    "char": ("b", 1), "uchar": ("B", 1), "int8_t": ("b", 1), "uint8_t": ("B", 1),
    "short": ("h", 2), "ushort": ("H", 2), "int16_t": ("h", 2), "uint16_t": ("H", 2),
    "int": ("i", 4), "uint": ("I", 4), "int32_t": ("i", 4), "uint32_t": ("I", 4),
    "float": ("f", 4), "double": ("d", 8), "long": ("i", 4), "ulong": ("I", 4),
    "int64_t": ("q", 8), "uint64_t": ("Q", 8),
}


class _Field(object):
    __slots__ = ("type", "name", "offset", "size", "dims", "ptr")


class _Block(object):
    __slots__ = ("code", "sdna", "old", "nr", "start", "size")


class BlendFile(object):
    def __init__(self, data):
        self.data = data
        if data[:7] != b"BLENDER":
            raise BlendError("Cabeçalho .blend inválido.")
        if data[7:9].isdigit():  # formato novo (Blender 5.0+): BLENDER17-01v0500
            hsize = int(data[7:9])
            self.ptr = 8 if data[9:10] == b"-" else 4
            fmt = int(data[10:12])
            endch = data[12:13]
            self.version = data[13:17].decode("ascii", "replace")
            large = fmt >= 1
        else:
            hsize = 12
            self.ptr = 8 if data[7:8] == b"-" else 4
            endch = data[8:9]
            self.version = data[9:12].decode("ascii", "replace")
            large = False
        self.e = "<" if endch == b"v" else ">"
        self.pf = self.e + ("Q" if self.ptr == 8 else "I")
        self.blocks = []
        self.by_addr = {}
        e = self.e
        if large:
            fmt_h, hlen = e + "4siQqq", 32
        elif self.ptr == 8:
            fmt_h, hlen = e + "4siQii", 24
        else:
            fmt_h, hlen = e + "4siIii", 20
        pos = hsize
        n = len(data)
        dna = None
        while pos + hlen <= n:
            t = struct.unpack_from(fmt_h, data, pos)
            b = _Block()
            if large:
                b.code, b.sdna, b.old, b.size, b.nr = t
            else:
                b.code, b.size, b.old, b.sdna, b.nr = t
            b.code = b.code.rstrip(b"\0")
            b.start = pos + hlen
            pos = b.start + b.size
            if b.code == b"ENDB":
                break
            if b.code == b"DNA1":
                dna = b
                continue
            self.blocks.append(b)
            if b.old:
                self.by_addr[b.old] = b
        if dna is None:
            raise BlendError("Arquivo .blend sem SDNA (catálogo de estruturas).")
        self._parse_sdna(dna)

    # -- SDNA ----------------------------------------------------------------------------------
    def _parse_sdna(self, blk):
        d, e = self.data, self.e
        p = blk.start
        if d[p:p + 8] != b"SDNANAME":
            raise BlendError("SDNA inválido.")
        p += 8

        def read_strings(p):
            cnt = struct.unpack_from(e + "i", d, p)[0]
            p += 4
            out = []
            for _ in range(cnt):
                z = d.index(b"\0", p)
                out.append(d[p:z].decode("latin-1"))
                p = z + 1
            return out, p

        def align(p):
            return blk.start + ((p - blk.start + 3) & ~3)

        names, p = read_strings(p)
        p = align(p)
        if d[p:p + 4] != b"TYPE":
            raise BlendError("SDNA sem TYPE.")
        types, p = read_strings(p + 4)
        p = align(p)
        if d[p:p + 4] != b"TLEN":
            raise BlendError("SDNA sem TLEN.")
        p += 4
        tlen = list(struct.unpack_from(e + "%dh" % len(types), d, p))
        tlen = [x & 0xFFFF for x in tlen]
        p = align(p + 2 * len(types))
        if d[p:p + 4] != b"STRC":
            raise BlendError("SDNA sem STRC.")
        p += 4
        nstr = struct.unpack_from(e + "i", d, p)[0]
        p += 4
        self.types, self.tlen = types, tlen
        self.structs = []
        self.struct_by_name = {}
        for _ in range(nstr):
            ti, nf = struct.unpack_from(e + "hh", d, p)
            p += 4
            fields = {}
            off = 0
            for _ in range(nf):
                ft, fn = struct.unpack_from(e + "hh", d, p)
                p += 4
                raw = names[fn]
                f = _Field()
                f.type = types[ft]
                f.ptr = "*" in raw or "(" in raw
                clean = raw.replace("*", "").split("[")[0]
                if "(" in raw:
                    clean = raw.split(")")[0].replace("(", "").replace("*", "")
                dims = [int(x.split("]")[0]) for x in raw.split("[")[1:]]
                count = 1
                for x in dims:
                    count *= x
                f.dims = dims
                f.name = clean
                f.offset = off
                f.size = (self.ptr if f.ptr else tlen[ft]) * count
                off += f.size
                fields[clean] = f
            sname = types[ti]
            self.structs.append((sname, fields, tlen[ti]))
            self.struct_by_name[sname] = (fields, tlen[ti])

    def struct_of(self, block):
        if 0 <= block.sdna < len(self.structs):
            return self.structs[block.sdna]
        return None

    # -- leitura de campos ---------------------------------------------------------------------
    def field(self, sname, fname):
        s = self.struct_by_name.get(sname)
        return s[0].get(fname) if s else None

    def get(self, base, sname, fname, default=None):
        """Lê o campo fname da struct sname que começa no deslocamento absoluto base."""
        f = self.field(sname, fname)
        if f is None:
            return default
        p = base + f.offset
        if f.ptr:
            if f.dims:
                n = f.size // self.ptr
                return list(struct.unpack_from(self.e + ("Q" if self.ptr == 8 else "I") * n, self.data, p))
            return struct.unpack_from(self.pf, self.data, p)[0]
        prim = _PRIM.get(f.type)
        if prim is None:
            return p  # struct embutida: devolve o deslocamento para ler os campos dela
        code, sz = prim
        n = f.size // sz
        if f.type == "char" and f.dims:
            raw = self.data[p:p + n]
            return raw.split(b"\0", 1)[0].decode("utf-8", "replace")
        if not f.dims:
            return struct.unpack_from(self.e + code, self.data, p)[0]
        return list(struct.unpack_from(self.e + code * n, self.data, p))

    def block_at(self, addr):
        return self.by_addr.get(addr) if addr else None

    def array(self, addr, code, count=None):
        """Lê um vetor de primitivos de um bloco apontado por addr."""
        b = self.block_at(addr)
        if b is None:
            return None
        sz = struct.calcsize("<" + code)
        n = b.size // sz
        if count is not None:
            n = min(n, count)
        return struct.unpack_from(self.e + code * n, self.data, b.start)

    def cstring(self, addr):
        b = self.block_at(addr)
        if b is None:
            return ""
        raw = self.data[b.start:b.start + b.size]
        return raw.split(b"\0", 1)[0].decode("utf-8", "replace")

    def id_name(self, base, sname):
        idp = self.get(base, sname, "id")
        if idp is None:
            return ""
        return (self.get(idp, "ID", "name", "") or "")[2:]


# ---------------------------------------------------------------------------------------------
# Extração das malhas
# ---------------------------------------------------------------------------------------------

def _customdata_layers(bf, cd_off):
    """Lista (nome, tipo, endereço dos dados) das camadas de um CustomData."""
    if cd_off is None:
        return []
    layers_ptr = bf.get(cd_off, "CustomData", "layers")
    total = bf.get(cd_off, "CustomData", "totlayer", 0) or 0
    blk = bf.block_at(layers_ptr)
    if blk is None or total <= 0:
        return []
    fields, lsize = bf.struct_by_name.get("CustomDataLayer", (None, 0))
    if not fields:
        return []
    out = []
    for i in range(min(total, blk.size // max(1, lsize))):
        base = blk.start + i * lsize
        out.append((bf.get(base, "CustomDataLayer", "name", ""), bf.get(base, "CustomDataLayer", "type", -1),
                    bf.get(base, "CustomDataLayer", "data", 0)))
    return out


def _layer(layers, name=None, ltype=None):
    for nm, tp, ptr in layers:
        if (name is None or nm == name) and (ltype is None or tp == ltype) and ptr:
            return ptr
    return 0


def _attr_storage(bf, me):
    """Atributos do AttributeStorage (Blender 4.5/5.x). Devolve {nome: endereço do vetor}."""
    out = {}
    st_off = bf.get(me, "Mesh", "attribute_storage")
    if st_off is None or "AttributeStorage" not in bf.struct_by_name:
        return out
    try:
        arr_ptr = bf.get(st_off, "AttributeStorage", "dna_attributes")
        num = bf.get(st_off, "AttributeStorage", "dna_attributes_num", 0) or 0
        blk = bf.block_at(arr_ptr)
        afields, asize = bf.struct_by_name.get("Attribute", (None, 0))
        if blk is None or not afields:
            return out
        for i in range(min(num, blk.size // max(1, asize))):
            base = blk.start + i * asize
            name = bf.cstring(bf.get(base, "Attribute", "name", 0))
            data_ptr = bf.get(base, "Attribute", "data", 0)
            storage = bf.get(base, "Attribute", "storage_type", 0)
            db = bf.block_at(data_ptr)
            if db is None:
                continue
            sname = bf.struct_of(db)[0] if bf.struct_of(db) else ""
            if storage == 0 and "AttributeArray" in bf.struct_by_name:
                out[name] = bf.get(db.start, "AttributeArray", "data", 0)
            elif sname == "AttributeArray":
                out[name] = bf.get(db.start, "AttributeArray", "data", 0)
    except Exception:
        return {}
    return out


def _first(bf, base, sname, names, default=None):
    for n in names:
        v = bf.get(base, sname, n)
        if v is not None:
            return v
    return default


def _read_mesh(bf, blk):
    me = blk.start
    S = "Mesh"
    nv = _first(bf, me, S, ("verts_num", "totvert"), 0) or 0
    nf = _first(bf, me, S, ("faces_num", "totpoly"), 0) or 0
    nl = _first(bf, me, S, ("corners_num", "totloop"), 0) or 0
    vdata = _customdata_layers(bf, _first(bf, me, S, ("vert_data", "vdata")))
    fdata = _customdata_layers(bf, _first(bf, me, S, ("face_data", "pdata")))
    ldata = _customdata_layers(bf, _first(bf, me, S, ("corner_data", "ldata")))
    attrs = _attr_storage(bf, me)

    # vértices
    co = None
    ptr = attrs.get("position") or _layer(vdata, "position")
    if ptr:
        co = bf.array(ptr, "f", nv * 3)
    if co is None:
        mv = bf.get(me, S, "mvert", 0) or _layer(vdata, None, 0)
        b = bf.block_at(mv)
        if b is not None and "MVert" in bf.struct_by_name:
            msize = bf.struct_by_name["MVert"][1]
            vals = []
            for i in range(min(nv, b.size // msize)):
                vals.extend(bf.get(b.start + i * msize, "MVert", "co"))
            co = vals
    if not co:
        return None
    nv = len(co) // 3
    verts = [(co[3 * i], co[3 * i + 1], co[3 * i + 2]) for i in range(nv)]

    # cantos (índice de vértice por canto)
    corner = None
    ptr = attrs.get(".corner_vert") or _layer(ldata, ".corner_vert")
    if ptr:
        corner = bf.array(ptr, "i", nl)
    if corner is None:
        ml = bf.get(me, S, "mloop", 0) or _layer(ldata, None, 26)
        b = bf.block_at(ml)
        if b is not None and "MLoop" in bf.struct_by_name:
            lsize = bf.struct_by_name["MLoop"][1]
            corner = [bf.get(b.start + i * lsize, "MLoop", "v") for i in range(min(nl, b.size // lsize))]

    # polígonos
    polys = []
    offs_ptr = _first(bf, me, S, ("face_offset_indices", "poly_offset_indices"), 0)
    offs = bf.array(offs_ptr, "i", nf + 1) if offs_ptr else None
    if offs and corner is not None:
        for i in range(min(nf, len(offs) - 1)):
            polys.append(corner[offs[i]:offs[i + 1]])
    elif corner is not None:
        mp = bf.get(me, S, "mpoly", 0) or _layer(fdata, None, 25)
        b = bf.block_at(mp)
        if b is not None and "MPoly" in bf.struct_by_name:
            psize = bf.struct_by_name["MPoly"][1]
            for i in range(min(nf, b.size // psize)):
                ls = bf.get(b.start + i * psize, "MPoly", "loopstart")
                lt = bf.get(b.start + i * psize, "MPoly", "totloop")
                polys.append(corner[ls:ls + lt])
    if not polys:  # MFace (arquivos muito antigos)
        mf = bf.get(me, S, "mface", 0)
        b = bf.block_at(mf)
        if b is not None and "MFace" in bf.struct_by_name:
            fsize = bf.struct_by_name["MFace"][1]
            for i in range(b.size // fsize):
                base = b.start + i * fsize
                vv = [bf.get(base, "MFace", k) for k in ("v1", "v2", "v3", "v4")]
                polys.append(vv if vv[3] else vv[:3])

    faces = []
    for p in polys:
        p = [x for x in p if 0 <= x < nv]
        for k in range(1, len(p) - 1):
            faces.append((p[0], p[k], p[k + 1]))

    # UV (primeira camada float2 de cantos, quando houver)
    uv = None
    for name, tp, lptr in ldata:
        if tp == 49 and lptr and not name.startswith("."):  # CD_PROP_FLOAT2
            vals = bf.array(lptr, "f", nl * 2)
            if vals:
                uv = [[round(vals[2 * i], 5), round(vals[2 * i + 1], 5)] for i in range(len(vals) // 2)]
            break

    # materiais
    materials = []
    mat_ptr = bf.get(me, S, "mat", 0)
    totcol = bf.get(me, S, "totcol", 0) or 0
    if mat_ptr and totcol:
        ptrs = bf.array(mat_ptr, "Q" if bf.ptr == 8 else "I", totcol) or []
        for mp in ptrs:
            mb = bf.block_at(mp)
            if mb is None:
                continue
            base = mb.start
            materials.append({
                "name": bf.id_name(base, "Material"),
                "color": [bf.get(base, "Material", "r", 0.8), bf.get(base, "Material", "g", 0.8),
                          bf.get(base, "Material", "b", 0.8)],
            })
    return {"name": bf.id_name(me, S), "verts": verts, "faces": faces, "polys": len(polys), "uv": uv,
            "materials": materials}


def _mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def _euler(rx, ry, rz, order):
    cx, sx, cy, sy, cz, sz = math.cos(rx), math.sin(rx), math.cos(ry), math.sin(ry), math.cos(rz), math.sin(rz)
    mats = {
        "X": [[1, 0, 0], [0, cx, -sx], [0, sx, cx]],
        "Y": [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]],
        "Z": [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]],
    }
    r = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    for ax in order:  # primeiro eixo aplicado primeiro: R = R3 * R2 * R1
        m = mats[ax]
        r = [[sum(m[i][k] * r[k][j] for k in range(3)) for j in range(3)] for i in range(3)]
    return r


def _quat(w, x, y, z):
    n = math.sqrt(w * w + x * x + y * y + z * z) or 1.0
    w, x, y, z = w / n, x / n, y / n, z / n
    return [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]


_ROT_ORDERS = {1: "XYZ", 2: "XZY", 3: "YXZ", 4: "YZX", 5: "ZXY", 6: "ZYX"}


def _local_matrix(bf, ob):
    S = "Object"
    loc = bf.get(ob, S, "loc", [0, 0, 0]) or [0, 0, 0]
    size = bf.get(ob, S, "scale", None) or bf.get(ob, S, "size", [1, 1, 1]) or [1, 1, 1]
    mode = bf.get(ob, S, "rotmode", 1)
    if mode == 0:
        r = _quat(*(bf.get(ob, S, "quat", [1, 0, 0, 0]) or [1, 0, 0, 0]))
    elif mode == -1:
        ax = bf.get(ob, S, "rotAxis", [0, 1, 0]) or [0, 1, 0]
        ang = bf.get(ob, S, "rotAngle", 0.0) or 0.0
        n = math.sqrt(sum(v * v for v in ax)) or 1.0
        s = math.sin(ang / 2)
        r = _quat(math.cos(ang / 2), ax[0] / n * s, ax[1] / n * s, ax[2] / n * s)
    else:
        rot = bf.get(ob, S, "rot", [0, 0, 0]) or [0, 0, 0]
        r = _euler(rot[0], rot[1], rot[2], _ROT_ORDERS.get(mode, "XYZ"))
    m = [[r[i][j] * size[j] for j in range(3)] + [loc[i]] for i in range(3)]
    return m + [[0, 0, 0, 1]]


def _blend_mat(raw):
    """Matriz float[4][4] do Blender (colunas) -> linhas."""
    return [[raw[c * 4 + r] for c in range(4)] for r in range(4)]


def _world_matrix(bf, ob, depth=0):
    S = "Object"
    for nm in ("object_to_world", "obmat"):
        raw = bf.get(ob, S, nm)
        if isinstance(raw, list) and len(raw) == 16 and any(abs(v) > 1e-12 for v in raw[:12]):
            return _blend_mat(raw)
    m = _local_matrix(bf, ob)
    par = bf.block_at(bf.get(ob, S, "parent", 0))
    if par is not None and depth < 32:
        pinv = bf.get(ob, S, "parentinv")
        pw = _world_matrix(bf, par.start, depth + 1)
        if isinstance(pinv, list) and len(pinv) == 16:
            pw = _mat_mul(pw, _blend_mat(pinv))
        m = _mat_mul(pw, m)
    return m


def _modifiers(bf, ob):
    out = []
    lb = bf.get(ob, "Object", "modifiers")
    if lb is None:
        return out
    addr = bf.get(lb, "ListBase", "first", 0)
    seen = set()
    while addr and addr not in seen:
        seen.add(addr)
        b = bf.block_at(addr)
        if b is None:
            break
        st = bf.struct_of(b)
        sname = st[0] if st else ""
        mode = bf.get(b.start, "ModifierData", "mode", 1) or 0
        out.append((sname, b.start, bool(mode & 1)))
        addr = bf.get(b.start, "ModifierData", "next", 0)
    return out


def _apply_mirror(bf, mod, verts, faces):
    flag = bf.get(mod, "MirrorModifierData", "flag", 0) or 0
    axes = [i for i in range(3) if flag & (1 << (3 + i))] or [0]
    for ax in axes:
        n = len(verts)
        verts = verts + [tuple(-c if k == ax else c for k, c in enumerate(v)) for v in verts]
        faces = faces + [(a + n, c + n, b + n) for (a, b, c) in faces]
    return verts, faces


_BASE_HIDDEN = 1 << 8


def _hidden_objects(bf):
    """Endereços dos objetos ocultos (olho fechado) em todas as camadas de visualização."""
    seen, visible = set(), set()
    if "Base" not in bf.struct_by_name:
        return set()
    for b in bf.blocks:
        st = bf.struct_of(b)
        if not st or st[0] != "Base":
            continue
        for i in range(max(1, b.nr)):
            base = b.start + i * st[2]
            if base + st[2] > b.start + b.size:
                break
            ob = bf.get(base, "Base", "object", 0)
            if not ob:
                continue
            seen.add(ob)
            if not ((bf.get(base, "Base", "flag", 0) or 0) & _BASE_HIDDEN):
                visible.add(ob)
    return seen - visible


def parse_blend(raw):
    """Lê um .blend (bytes, comprimido ou não) e devolve as malhas dos objetos.

    Resultado: {"version", "compression", "objects": [{name, mesh, material, color, verts, faces,
    uv, modifiers}], "notes": [...]}. Coordenadas já convertidas de Z-up (Blender) para Y-up.
    """
    data, comp = decompress_blend(raw)
    bf = BlendFile(data)
    notes = []
    meshes = {}
    for b in bf.blocks:
        if b.code == b"ME":
            st = bf.struct_of(b)
            if st and st[0] == "Mesh":
                try:
                    m = _read_mesh(bf, b)
                except Exception as e:  # uma malha estranha não derruba o arquivo inteiro
                    notes.append("Malha ignorada (%s)." % e)
                    m = None
                if m:
                    meshes[b.old] = m
    hidden = _hidden_objects(bf)
    objects = []
    used = set()
    skipped_hidden = []
    for b in bf.blocks:
        if b.code != b"OB":
            continue
        st = bf.struct_of(b)
        if not st or st[0] != "Object":
            continue
        ob = b.start
        if bf.get(ob, "Object", "type", -1) != 1:  # OB_MESH
            continue
        mesh = meshes.get(bf.get(ob, "Object", "data", 0))
        if not mesh:
            continue
        used.add(bf.get(ob, "Object", "data", 0))
        if b.old in hidden:
            skipped_hidden.append(bf.id_name(ob, "Object"))
            continue
        verts, faces = mesh["verts"], mesh["faces"]
        applied, skipped = [], []
        for sname, mod, enabled in _modifiers(bf, ob):
            if not enabled:
                continue
            if sname == "MirrorModifierData":
                verts, faces = _apply_mirror(bf, mod, verts, faces)
                applied.append("Espelhar")
            else:
                skipped.append(sname.replace("ModifierData", ""))
        if skipped:
            notes.append("%s: modificadores não aplicados pelo leitor Python: %s." % (
                bf.id_name(ob, "Object"), ", ".join(sorted(set(skipped)))))
        w = _world_matrix(bf, ob)
        out_v = []
        for x, y, z in verts:
            wx = w[0][0] * x + w[0][1] * y + w[0][2] * z + w[0][3]
            wy = w[1][0] * x + w[1][1] * y + w[1][2] * z + w[1][3]
            wz = w[2][0] * x + w[2][1] * y + w[2][2] * z + w[2][3]
            out_v.append([round(wx, 5), round(wz, 5), round(-wy, 5)])  # Z-up -> Y-up
        mat = mesh["materials"][0] if mesh["materials"] else None
        objects.append({
            "name": bf.id_name(ob, "Object"), "mesh": mesh["name"],
            "material": mat["name"] if mat else "", "color": mat["color"] if mat else None,
            "verts": out_v, "faces": [list(f) for f in faces], "uv": mesh["uv"],
            "polygons": mesh["polys"], "modifiers": applied,
        })
    if skipped_hidden:
        notes.append("Objetos ocultos no Blender não importados: %s." % ", ".join(skipped_hidden))
    if not objects:  # sem objetos: usa as malhas soltas
        for addr, mesh in meshes.items():
            if addr in used:
                continue
            mat = mesh["materials"][0] if mesh["materials"] else None
            objects.append({
                "name": mesh["name"], "mesh": mesh["name"], "material": mat["name"] if mat else "",
                "color": mat["color"] if mat else None,
                "verts": [[round(x, 5), round(z, 5), round(-y, 5)] for x, y, z in mesh["verts"]],
                "faces": [list(f) for f in mesh["faces"]], "uv": mesh["uv"], "polygons": mesh["polys"],
                "modifiers": [],
            })
    v = bf.version
    return {"version": (v[0] + "." + v[1:].lstrip("0") if len(v) == 3 else v) or v, "compression": comp,
            "objects": objects, "notes": notes, "engine": "python"}


# ---------------------------------------------------------------------------------------------
# Motor Blender (quando instalado)
# ---------------------------------------------------------------------------------------------

def find_blender():
    """Caminho do executável do Blender ou "" se não houver."""
    env = (os.environ.get("BT_BLENDER") or "").strip().strip('"')
    if env:
        return env if os.path.isfile(env) else ""
    exe = shutil.which("blender")
    if exe:
        return exe
    cands = []
    if os.name == "nt":
        for root in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"),
                     os.environ.get("LOCALAPPDATA")):
            if root:
                cands += glob.glob(os.path.join(root, "Blender Foundation", "*", "blender.exe"))
                cands += glob.glob(os.path.join(root, "Programs", "Blender Foundation", "*", "blender.exe"))
        cands += glob.glob(r"C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe")
    elif sys.platform == "darwin":
        cands += ["/Applications/Blender.app/Contents/MacOS/Blender"]
    else:
        cands += ["/usr/bin/blender", "/snap/bin/blender", "/var/lib/flatpak/exports/bin/org.blender.Blender",
                  os.path.join(os.environ.get("PREFIX", ""), "bin", "blender")]
    cands = [c for c in cands if c and os.path.isfile(c)]
    cands.sort(reverse=True)  # versão mais nova primeiro (pastas "Blender 4.2" > "Blender 3.6")
    return cands[0] if cands else ""


_BLENDER_SCRIPT = r"""
import bpy, json, sys
out_path = sys.argv[sys.argv.index('--') + 1]
dg = bpy.context.evaluated_depsgraph_get()
res = []
for ob in bpy.context.scene.objects:
    if ob.type not in {'MESH', 'CURVE', 'SURFACE', 'META', 'FONT'}:
        continue
    ev = ob.evaluated_get(dg)
    try:
        me = ev.to_mesh()
    except Exception:
        continue
    if me is None:
        continue
    me.calc_loop_triangles()
    mw = ev.matrix_world
    verts = []
    for v in me.vertices:
        p = mw @ v.co
        verts.append([round(p.x, 5), round(p.z, 5), round(-p.y, 5)])
    faces = [list(t.vertices) for t in me.loop_triangles]
    mat = ob.active_material
    col = list(mat.diffuse_color)[:3] if mat else None
    res.append({'name': ob.name, 'mesh': ob.data.name if ob.data else '', 'material': mat.name if mat else '',
                'color': col, 'verts': verts, 'faces': faces, 'polygons': len(me.polygons),
                'modifiers': [m.name for m in ob.modifiers if m.show_viewport]})
    ev.to_mesh_clear()
with open(out_path, 'w') as f:
    json.dump({'version': bpy.app.version_string, 'objects': res}, f)
"""


def convert_with_blender(path, blender=None, timeout=300):
    """Abre o .blend no Blender (sem janela) e devolve as malhas avaliadas (modificadores aplicados)."""
    exe = blender or find_blender()
    if not exe:
        raise BlendError("Blender não encontrado.")
    fd, out_json = tempfile.mkstemp(suffix=".json", prefix="bt_blend_")
    os.close(fd)
    try:
        cmd = [exe, "-b", "--factory-startup", path, "--python-expr", _BLENDER_SCRIPT, "--", out_json]
        kw = {}
        if os.name == "nt":
            kw["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout, **kw)
        try:
            with open(out_json, "r", encoding="utf-8") as f:
                txt = f.read()
            res = json.loads(txt) if txt.strip() else None
        except Exception:
            res = None
        if not res:
            tail = proc.stdout.decode("utf-8", "replace").strip().splitlines()[-6:]
            raise BlendError("O Blender não conseguiu converter o arquivo: " + " | ".join(tail))
        res["engine"] = "blender"
        res["blender"] = exe
        res.setdefault("notes", [])
        res["compression"] = ""
        return res
    finally:
        try:
            os.remove(out_json)
        except OSError:
            pass


def import_blend(raw, engine="auto", blender=None):
    """Importa um .blend (bytes). engine: "auto" (Blender se houver, senão Python), "blender" ou "python"."""
    engine = (engine or "auto").lower()
    notes = []
    if engine in ("auto", "blender"):
        exe = blender or find_blender()
        if exe:
            fd, tmp = tempfile.mkstemp(suffix=".blend", prefix="bt_in_")
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(raw)
                return convert_with_blender(tmp, exe)
            except Exception as e:
                if engine == "blender":
                    raise BlendError(str(e))
                notes.append("Blender falhou (%s); usando o leitor em Python." % e)
            finally:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
        elif engine == "blender":
            raise BlendError("Blender não encontrado. Instale o Blender ou defina BT_BLENDER com o caminho do executável.")
    res = parse_blend(raw)
    res["notes"] = notes + res.get("notes", [])
    return res


if __name__ == "__main__":  # uso: python blend_importer.py arquivo.blend [auto|blender|python]
    import time
    t0 = time.time()
    with open(sys.argv[1], "rb") as fh:
        r = import_blend(fh.read(), sys.argv[2] if len(sys.argv) > 2 else "auto")
    for o in r["objects"]:
        print("%-30s %8d vértices %8d triângulos  material=%s" % (o["name"], len(o["verts"]), len(o["faces"]),
                                                                  o.get("material")))
    print("Blender", r.get("version"), "| motor:", r.get("engine"), "| compressão:", r.get("compression"),
          "| %.1fs" % (time.time() - t0))
    for n in r.get("notes", []):
        print("nota:", n)

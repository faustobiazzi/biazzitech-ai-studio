"""Testes do leitor de .blend (Blender) e do descompressor zstd em Python puro."""
import base64
import gzip
import hashlib
import os
import random
import struct
import unittest
from unittest import mock

from _env import ROOT  # noqa: F401
import blend_importer as bi

# Vetores gerados pela biblioteca de referência (zstandard); conferidos pelo SHA-256 do conteúdo.
ZSTD_LV19 = (
    "KLUv/WBiIlUkAApqzAoWoCWFdP9fnNunqsseQgghe8vc+LXVCqkApACkAL60c1BYaG6S2bCDTKIIu2GOrZmzNCQXZtntdoYMirHPUNbWm0O6"
    "OO4xxX5tcd5ZypIlwnfULMU7M5RJW2KFRG7uGVYiccRcQTs2jLM1WZIOlt00tz8bnMl8lrC1ZA7HzFEMxYYwi7WdNCTZjX0ty9mcKSzShjGF"
    "de0mvWF3WeILd645tryzpExyiC0ryG2oZ7CI+KSJWbtphw8QjAMABQEcx7HAYICAAYFziB1SzELcJNM+FtlZkKaY3WYIS+ZzPJwnbcvkxoby"
    "zSqOObViS9kJyfO35kwskWKOGCahfRyTnSDN8uxmCPtmPcdwptgWcmPJ5bOKs0m1Ylc2CMn8Hc8RS2R5jhjmo61xkJ2gmGV2kxz2Wc6cOUNa"
    "cZjCsN0sMiw9lrjL/c2xc3G2jEmS2rJjt6JsMPismrX0DlfmKFbskEXhcwbJlpgvbTlnARvGR7aCY86smCXsJnk+rDnb0qQYuzI8SfE5rp2l"
    "smXhZnjfLLGDnCmIZY6WPE62grNJs2IubJhkPhzP2RJZHrsyzFes56idFWWLcJP8PkvsjKQpiNsMtGSc7Dg4T5otz4UN880ajjlbQZaxK8nz"
    "Ys1ZLa0oO2GY5H2OxQ5Js0zcDLRvLLIjOFPMlrmw5Pms4WzSVpAbG0oyL47n1NKWy04Y5nvrMylseW6G4Zu1HeQ4YkWZK5LntbWzsiQUc2+Y"
    "ROzkeA6RZpl2YyD7gvUcszNF2DI3ycNnbWckjRXlZiiSee14pywJy3NvmE9skWMOUcxCu5FM9mDN2Sw9RdjN8CTD53g7JI0tl5uh+GbVjp2y"
    "QljmXvJcbJGzSUQxRxtGQvbgeM4szXLYzTDfsJ5jO6QYW8pNcvFZtbOlskK4GV4yFzsm50nE8hwFgZSoESAEYNbZ2TtxbZEEluQDESgIAUKQ"
    "EFyGUz+6HYnuSpyB9MOZII6EN29LERHWOF62AJim7UEnqdnlXab+imsuvi19uKcmIZ4zXXHpeO7Dj4G4BHD2U3y0OMlO/fzYMqEw61D/cEbE"
    "we8tXqErHt+oEc+Qeng2dcUzkepaerhXDjUIoU5sfhZLbNwAQx8/slC/AuGMibMV51jFP1w+kvxRW6e4w5IdbpA34hEJhGaueGupE44DaPnw"
    "9nCnPMRTkVr8vBQnx3xR8xyeWq6iuCpVuHmHW4UeSCeDK26J1IsfFR+iSIn44W4QaCcSOSqucDkZOTzDLtHLFvtYBZquuoNOgRXf/OrhINN+"
    "Ul17h7OJIz44psUZXHGzSvXDjQK7xyougxGgwwUX0vfIxULWk+FGcQoMPsaLeM8ph2ct9VDxDp94q1fiPlmiv1EIrp90qhfN6fnJC5FyafZU"
    "qEV71RmqTnIUfUdH84z0P8VsyMeY7aFNryW8MSftbtOzzZc+sorrSumM+QedSbI9aI2MH0QEt/iY9TtO1aHOuXOPTcKo9DefIhuD9plez8sL"
    "Z/2ecfLtXeu59/TonHfozceRvaIWAngWAPjWggJQ10JCAB9XqAo="
)
ZSTD_LV19_SHA = "341233d083e066b7bd0410a211c39684f5b1a0c47278d4aaf0c9d37ce6f92bba"


def _lv19_text():
    return "".join("vertex %d %d %d face %d;\n" % (i % 17, (i * 7) % 23, (i * 13) % 31, i % 5)
                   for i in range(400)).encode()


# ---------------------------------------------------------------------------------------------
# Gerador mínimo de .blend (SDNA + blocos) para testar sem o Blender
# ---------------------------------------------------------------------------------------------

PRIMS = {"char": 1, "short": 2, "int": 4, "float": 4}


class FakeBlend(object):
    def __init__(self, structs, ptr=8, new_header=False):
        self.ptr = ptr
        self.new_header = new_header
        self.types = list(PRIMS) + [s for s, _ in structs]
        self.tlen = [PRIMS[t] for t in PRIMS]
        self.names = []
        self.structs = []
        self.layout = {}
        for sname, fields in structs:
            off, lay, fl = 0, {}, []
            for ftype, fname in fields:
                is_ptr = "*" in fname
                clean = fname.replace("*", "").split("[")[0]
                dims = [int(x.split("]")[0]) for x in fname.split("[")[1:]]
                cnt = 1
                for d in dims:
                    cnt *= d
                unit = ptr if is_ptr else self.tlen[self.types.index(ftype)]
                lay[clean] = (off, ftype, is_ptr, cnt)
                if fname not in self.names:
                    self.names.append(fname)
                fl.append((self.types.index(ftype), self.names.index(fname)))
                off += unit * cnt
            self.tlen.append(off)
            self.layout[sname] = (lay, off)
            self.structs.append((self.types.index(sname), fl))
        self.blocks = []

    def pack(self, sname, **vals):
        lay, size = self.layout[sname]
        buf = bytearray(size)
        for k, v in vals.items():
            off, ftype, is_ptr, cnt = lay[k]
            if is_ptr:
                struct.pack_into("<" + ("Q" if self.ptr == 8 else "I"), buf, off, v)
            elif ftype == "char" and isinstance(v, (bytes, str)):
                raw = v.encode() if isinstance(v, str) else v
                buf[off:off + len(raw)] = raw
            elif ftype in self.layout:
                buf[off:off + len(v)] = v
            else:
                code = {"char": "b", "short": "h", "int": "i", "float": "f"}[ftype]
                vv = v if isinstance(v, (list, tuple)) else [v]
                struct.pack_into("<" + code * len(vv), buf, off, *vv)
        return bytes(buf)

    def add(self, code, sname, addr, payload, nr=1):
        sdna = [s for s, _ in self.structs].index(self.types.index(sname)) if sname else 0
        self.blocks.append((code, sdna, addr, payload, nr))

    def _sdna(self):
        out = bytearray(b"SDNANAME")

        def strings(lst):
            out.extend(struct.pack("<i", len(lst)))
            for s in lst:
                out.extend(s.encode() + b"\0")
            while len(out) % 4:
                out.append(0)

        strings(self.names)
        out.extend(b"TYPE")
        strings(self.types)
        out.extend(b"TLEN")
        out.extend(struct.pack("<%dh" % len(self.tlen), *self.tlen))
        while len(out) % 4:
            out.append(0)
        out.extend(b"STRC" + struct.pack("<i", len(self.structs)))
        for ti, fl in self.structs:
            out.extend(struct.pack("<hh", ti, len(fl)))
            for ft, fn in fl:
                out.extend(struct.pack("<hh", ft, fn))
        return bytes(out)

    def bytes(self):
        if self.new_header:
            out = bytearray(b"BLENDER17-01v0500")
        else:
            out = bytearray(b"BLENDER" + (b"-" if self.ptr == 8 else b"_") + b"v404")

        def bhead(code, sdna, addr, payload, nr):
            code = code.ljust(4, b"\0")
            if self.new_header:
                out.extend(struct.pack("<4siQqq", code, sdna, addr, len(payload), nr))
            elif self.ptr == 8:
                out.extend(struct.pack("<4siQii", code, len(payload), addr, sdna, nr))
            else:
                out.extend(struct.pack("<4siIii", code, len(payload), addr, sdna, nr))
            out.extend(payload)

        for b in self.blocks:
            bhead(*b)
        bhead(b"DNA1", 0, 0, self._sdna(), 1)
        bhead(b"ENDB", 0, 0, b"", 0)
        return bytes(out)


COMMON = [
    ("ID", [("char", "name[66]")]),
    ("ListBase", [("char", "*first"), ("char", "*last")]),
    ("Material", [("ID", "id"), ("float", "r"), ("float", "g"), ("float", "b")]),
    ("ModifierData", [("char", "*next"), ("char", "*prev"), ("int", "type"), ("int", "mode")]),
    ("MirrorModifierData", [("ModifierData", "modifier"), ("short", "flag")]),
    ("Object", [("ID", "id"), ("short", "type"), ("short", "rotmode"), ("char", "*data"), ("char", "*parent"),
                ("float", "loc[3]"), ("float", "rot[3]"), ("float", "scale[3]"), ("float", "quat[4]"),
                ("float", "parentinv[4][4]"), ("ListBase", "modifiers")]),
    ("Base", [("char", "*next"), ("char", "*prev"), ("char", "*object"), ("int", "flag")]),
]

MESH_OLD = [
    ("MVert", [("float", "co[3]"), ("char", "flag"), ("char", "bweight"), ("char", "_pad[2]")]),
    ("MPoly", [("int", "loopstart"), ("int", "totloop"), ("short", "mat_nr"), ("char", "flag"), ("char", "_pad")]),
    ("MLoop", [("int", "v"), ("int", "e")]),
    ("Mesh", [("ID", "id"), ("char", "**mat"), ("char", "*mvert"), ("char", "*mpoly"), ("char", "*mloop"),
              ("int", "totvert"), ("int", "totpoly"), ("int", "totloop"), ("short", "totcol"), ("short", "_pad")]),
]

MESH_NEW = [
    ("CustomDataLayer", [("int", "type"), ("int", "offset"), ("char", "name[68]"), ("char", "*data")]),
    ("CustomData", [("char", "*layers"), ("int", "totlayer"), ("int", "maxlayer")]),
    ("Mesh", [("ID", "id"), ("char", "**mat"), ("CustomData", "vert_data"), ("CustomData", "face_data"),
              ("CustomData", "corner_data"), ("char", "*face_offset_indices"), ("int", "verts_num"),
              ("int", "faces_num"), ("int", "corners_num"), ("short", "totcol"), ("short", "_pad")]),
]

CUBE_V = [(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]
CUBE_F = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]


def _ident():
    return [1.0 if i % 5 == 0 else 0.0 for i in range(16)]


def _add_object(fb, mesh_addr, name="Cubo", loc=(0, 0, 0), mods=0, ob_addr=0x9000, hidden=False):
    fb.add(b"OB", "Object", ob_addr, fb.pack(
        "Object", id=fb.pack("ID", name="OB" + name), type=1, rotmode=1, data=mesh_addr, loc=list(loc),
        rot=[0, 0, 0], scale=[1, 1, 1], quat=[1, 0, 0, 0], parentinv=_ident(),
        modifiers=fb.pack("ListBase", first=mods, last=mods)))
    fb.add(b"DATA", "Base", ob_addr + 0x500, fb.pack("Base", object=ob_addr, flag=(1 << 8) if hidden else 0))


def _add_material(fb, addr=0x7000):
    fb.add(b"MA", "Material", addr, fb.pack("Material", id=fb.pack("ID", name="MAPele"), r=1.0, g=0.5, b=0.25))
    fb.add(b"DATA", None, addr + 0x100, struct.pack("<Q", addr))
    return addr + 0x100


def build_old_cube(**kw):
    fb = FakeBlend(COMMON + MESH_OLD)
    mats = _add_material(fb)
    corners = [v for f in CUBE_F for v in f]
    fb.add(b"DATA", "MVert", 0x2000, b"".join(fb.pack("MVert", co=list(v)) for v in CUBE_V), len(CUBE_V))
    fb.add(b"DATA", "MPoly", 0x3000, b"".join(fb.pack("MPoly", loopstart=4 * i, totloop=4) for i in range(6)), 6)
    fb.add(b"DATA", "MLoop", 0x4000, b"".join(fb.pack("MLoop", v=v) for v in corners), len(corners))
    fb.add(b"ME", "Mesh", 0x1000, fb.pack("Mesh", id=fb.pack("ID", name="MECubo"), mat=mats, mvert=0x2000,
                                          mpoly=0x3000, mloop=0x4000, totvert=8, totpoly=6, totloop=24, totcol=1))
    mods = 0
    if kw.pop("mirror", False):
        mods = 0x8800
        fb.add(b"DATA", "MirrorModifierData", mods, fb.pack(
            "MirrorModifierData", modifier=fb.pack("ModifierData", type=5, mode=1), flag=1 << 3))
    _add_object(fb, 0x1000, mods=mods, **kw)
    return fb.bytes()


def build_new_cube(new_header=False, ptr=8):
    fb = FakeBlend(COMMON + MESH_NEW, ptr=ptr, new_header=new_header)
    mats = _add_material(fb)
    corners = [v for f in CUBE_F for v in f]
    fb.add(b"DATA", None, 0x2000, struct.pack("<%df" % 24, *[c for v in CUBE_V for c in v]))
    fb.add(b"DATA", None, 0x4000, struct.pack("<%di" % 24, *corners))
    fb.add(b"DATA", None, 0x3000, struct.pack("<7i", 0, 4, 8, 12, 16, 20, 24))
    uv = [0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0] * 6
    fb.add(b"DATA", None, 0x4800, struct.pack("<48f", *uv))
    vl = fb.pack("CustomDataLayer", type=48, name="position", data=0x2000)
    ll = fb.pack("CustomDataLayer", type=13, name=".corner_vert", data=0x4000) + \
        fb.pack("CustomDataLayer", type=49, name="UVMap", data=0x4800)
    fb.add(b"DATA", "CustomDataLayer", 0x5000, vl, 1)
    fb.add(b"DATA", "CustomDataLayer", 0x6000, ll, 2)
    fb.add(b"ME", "Mesh", 0x1000, fb.pack(
        "Mesh", id=fb.pack("ID", name="MECubo"), mat=mats,
        vert_data=fb.pack("CustomData", layers=0x5000, totlayer=1),
        corner_data=fb.pack("CustomData", layers=0x6000, totlayer=2),
        face_data=fb.pack("CustomData"), face_offset_indices=0x3000,
        verts_num=8, faces_num=6, corners_num=24, totcol=1))
    _add_object(fb, 0x1000, loc=(10, 0, 0))
    return fb.bytes()


def _zstd_raw_frames(data):
    """Frame zstd com blocos crus e RLE + frame pulável (como a tabela de busca do Blender)."""
    out = bytearray(struct.pack("<I", 0xFD2FB528))
    out.append(0x00)          # sem FCS, sem checksum, com janela
    out.append(0x58)          # descritor de janela
    half = len(data) // 2
    out.extend(struct.pack("<I", (half << 3) | 0)[:3] + data[:half])
    out.extend(struct.pack("<I", (5 << 3) | (1 << 1))[:3] + b"\0")  # bloco RLE de 5 zeros
    rest = data[half:]
    out.extend(struct.pack("<I", (len(rest) << 3) | 1)[:3] + rest)
    out.extend(struct.pack("<II", 0x184D2A5E, 4) + b"seek")
    return bytes(out), data[:half] + b"\0" * 5 + rest


class ZstdTests(unittest.TestCase):
    def test_vetor_huffman_fse(self):
        dec = bi.zstd_decompress(base64.b64decode(ZSTD_LV19))
        self.assertEqual(hashlib.sha256(dec).hexdigest(), ZSTD_LV19_SHA)
        self.assertEqual(dec, _lv19_text())

    def test_varios_frames_cru_rle_e_pulavel(self):
        payload = bytes(range(256)) * 3
        z, expected = _zstd_raw_frames(payload)
        both = z + base64.b64decode(ZSTD_LV19)
        self.assertEqual(bi.zstd_decompress(both), expected + _lv19_text())

    def test_nao_zstd(self):
        with self.assertRaises(bi.BlendError):
            bi.zstd_decompress(b"nada disso")

    def test_tabelas_predefinidas_somam_certo(self):
        self.assertEqual(sum(abs(x) for x in bi._LL_DEFAULT), 64)
        self.assertEqual(sum(abs(x) for x in bi._ML_DEFAULT), 64)
        self.assertEqual(sum(abs(x) for x in bi._OF_DEFAULT), 32)


class BlendReaderTests(unittest.TestCase):
    def _check_cube(self, res, dx=0.0):
        self.assertEqual(len(res["objects"]), 1)
        o = res["objects"][0]
        self.assertEqual(o["name"], "Cubo")
        self.assertEqual(o["material"], "Pele")
        self.assertEqual([round(c, 3) for c in o["color"]], [1.0, 0.5, 0.25])
        self.assertEqual(len(o["verts"]), 8)
        self.assertEqual(len(o["faces"]), 12)
        xs = [v[0] for v in o["verts"]]
        self.assertAlmostEqual(min(xs), -1 + dx)
        self.assertAlmostEqual(max(xs), 1 + dx)
        # Z-up (Blender) -> Y-up: o vértice (−1,−1, 1) vira (−1, 1, 1)
        self.assertIn([-1 + dx, 1.0, 1.0], o["verts"])
        return o

    def test_formato_antigo_mvert_mpoly(self):
        res = bi.parse_blend(build_old_cube())
        self._check_cube(res)
        self.assertEqual(res["compression"], "nenhuma")
        self.assertEqual(res["version"], "4.4")

    def test_formato_novo_atributos(self):
        o = self._check_cube(bi.parse_blend(build_new_cube()), dx=10.0)
        self.assertEqual(len(o["uv"]), 24)

    def test_cabecalho_novo_blender5(self):
        self._check_cube(bi.parse_blend(build_new_cube(new_header=True)), dx=10.0)

    def test_ponteiro_32_bits(self):
        self._check_cube(bi.parse_blend(build_new_cube(ptr=4)), dx=10.0)

    def test_gzip(self):
        res = bi.parse_blend(gzip.compress(build_old_cube()))
        self.assertEqual(res["compression"], "gzip")
        self._check_cube(res)

    def test_zstd_puro(self):
        data = build_old_cube()
        z = struct.pack("<I", 0xFD2FB528) + bytes([0x00, 0x58]) + \
            struct.pack("<I", (len(data) << 3) | 1)[:3] + data
        with mock.patch.object(bi, "_zstd_any", lambda d: (bi.zstd_decompress(d), "python")):
            res = bi.parse_blend(z)
        self.assertTrue(res["compression"].startswith("zstd"))
        self._check_cube(res)

    def test_modificador_espelhar(self):
        o = bi.parse_blend(build_old_cube(mirror=True))["objects"][0]
        self.assertEqual(len(o["verts"]), 16)
        self.assertEqual(len(o["faces"]), 24)
        self.assertEqual(o["modifiers"], ["Espelhar"])

    def test_objeto_oculto_fica_de_fora(self):
        res = bi.parse_blend(build_old_cube(hidden=True))
        # o único objeto está oculto: cai no modo "malhas soltas", mas avisa
        self.assertTrue(any("ocultos" in n for n in res["notes"]))

    def test_arquivo_invalido(self):
        with self.assertRaises(bi.BlendError):
            bi.parse_blend(b"isto nao e um blend")


class EngineTests(unittest.TestCase):
    def test_auto_sem_blender_usa_python(self):
        with mock.patch.object(bi, "find_blender", return_value=""):
            res = bi.import_blend(build_old_cube(), "auto")
        self.assertEqual(res["engine"], "python")

    def test_forcar_blender_sem_blender(self):
        with mock.patch.object(bi, "find_blender", return_value=""):
            with self.assertRaises(bi.BlendError):
                bi.import_blend(build_old_cube(), "blender")

    def test_bt_blender_invalido(self):
        with mock.patch.dict(os.environ, {"BT_BLENDER": os.path.join(ROOT, "nao_existe_blender.exe")}):
            self.assertEqual(bi.find_blender(), "")

    def test_blender_falha_cai_no_python(self):
        def boom(path, exe):
            raise bi.BlendError("quebrou")
        with mock.patch.object(bi, "find_blender", return_value="blender"), \
                mock.patch.object(bi, "convert_with_blender", boom):
            res = bi.import_blend(build_old_cube(), "auto")
        self.assertEqual(res["engine"], "python")
        self.assertTrue(any("Blender falhou" in n for n in res["notes"]))


if __name__ == "__main__":
    unittest.main()

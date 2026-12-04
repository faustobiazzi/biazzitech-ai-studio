"""Importação na galeria: decodificação de PSD (raw e RLE) e PNG gerado a partir de .btpic."""
import base64
import json
import os
import struct
import tempfile
import time
import unittest

import _env  # noqa: F401
import psd_export
import studio_server as srv


def _packbits(row: bytes) -> bytes:
    """Codificador PackBits simples (repetições de 3+ viram run; o resto, literais)."""
    out, i, n = bytearray(), 0, len(row)
    while i < n:
        j = i
        while j < n and j - i < 128 and row[j] == row[i]:
            j += 1
        if j - i >= 3:
            out += bytes((257 - (j - i),)) + row[i:i + 1]
            i = j
            continue
        k = i
        while k < n and k - i < 128 and not (k + 2 < n and row[k] == row[k + 1] == row[k + 2]):
            k += 1
        out += bytes((k - i - 1,)) + row[i:k]
        i = k
    return bytes(out)


def _psd_rle(w, h, planes, row_len_override=None):
    header = struct.pack(">4sH6sHIIHH", b"8BPS", 1, b"\x00" * 6, len(planes), h, w, 8, 3)
    rows, lens = [], []
    for p in planes:
        for y in range(h):
            enc = _packbits(p[y * w:(y + 1) * w])
            rows.append(enc)
            lens.append(len(enc))
    if row_len_override:
        idx, data = row_len_override
        rows[idx] = data
        lens[idx] = len(data)
    body = struct.pack(">H", 1) + struct.pack(f">{len(lens)}H", *lens) + b"".join(rows)
    return header + struct.pack(">III", 0, 0, 0) + body


def _png_pixels(png: bytes):
    return srv._decode_png_rgba(png)


class PsdDecodeTests(unittest.TestCase):
    def test_raw_psd_from_exporter(self):
        w, h = 5, 3
        rgba = b"".join(bytes((x * 40, y * 80, 7, 200)) for y in range(h) for x in range(w))
        psd = psd_export.export_psd(w, h, None, rgba)
        dw, dh, png = srv._decode_psd_merged_png(psd)
        self.assertEqual((dw, dh), (w, h))
        self.assertEqual(bytes(_png_pixels(png)[2]), rgba)

    def test_rle_psd_rgb_and_rgba(self):
        w, h = 9, 4
        r = bytes([10] * 5 + [1, 2, 3, 4]) * h
        g = bytes(range(w)) * h
        b = bytes([255] * w) * h
        a = bytes([0, 128] * 4 + [255]) * h
        for planes, alpha in (([r, g, b], b"\xff" * (w * h)), ([r, g, b, a], a)):
            _, _, png = srv._decode_psd_merged_png(_psd_rle(w, h, planes))
            px = _png_pixels(png)[2]
            self.assertEqual(bytes(px[0::4]), r)
            self.assertEqual(bytes(px[1::4]), g)
            self.assertEqual(bytes(px[2::4]), b)
            self.assertEqual(bytes(px[3::4]), alpha)

    def test_rle_long_row_does_not_shift_following_rows(self):
        w, h = 4, 3
        r = bytes([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
        # a 1ª linha do canal R decodifica 6 bytes em vez de 4: deve ser cortada, sem desalinhar o resto
        bad = bytes((5,)) + bytes([1, 2, 3, 4, 99, 99])
        psd = _psd_rle(w, h, [r, r, r], row_len_override=(0, bad))
        px = _png_pixels(srv._decode_psd_merged_png(psd)[2])[2]
        self.assertEqual(bytes(px[0::4]), r)

    def test_invalid_and_truncated(self):
        with self.assertRaises(ValueError):
            srv._decode_psd_merged_png(b"nope" * 10)
        psd = psd_export.export_psd(4, 4, None, b"\x00" * 64)
        with self.assertRaises(ValueError):
            srv._decode_psd_merged_png(psd[:-10])

    def test_large_psd_is_fast(self):
        w = h = 1024
        rgba = b"\x10\x20\x30\xff" * (w * h)
        psd = psd_export.export_psd(w, h, None, rgba)
        t = time.time()
        srv._decode_psd_merged_png(psd)
        self.assertLess(time.time() - t, 5.0)


class BtpicPngTests(unittest.TestCase):
    @staticmethod
    def _layer_png(w, h, rgba_px):
        return "data:image/png;base64," + base64.b64encode(srv._encode_png_rgba(w, h, rgba_px * (w * h))).decode()

    def _write(self, data):
        fd, path = tempfile.mkstemp(suffix=".btpic")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f)
        self.addCleanup(os.remove, path)
        return path

    def test_prefers_stored_preview(self):
        prev = self._layer_png(2, 2, b"\x01\x02\x03\xff")
        path = self._write({"w": 2, "h": 2, "preview": prev, "layers": []})
        self.assertEqual(srv._png_from_btpic(path), base64.b64decode(prev.split(",", 1)[1]))

    def test_composites_layers_instead_of_first_one(self):
        w = h = 2
        data = {"w": w, "h": h, "layers": [
            {"id": "a", "data_url": self._layer_png(w, h, b"\x00\x00\xff\xff")},              # fundo azul
            {"id": "b", "data_url": self._layer_png(w, h, b"\xff\x00\x00\xff"), "opacity": 0.5},  # vermelho 50%
            {"id": "g", "isGroup": True, "visible": False},
            {"id": "c", "groupId": "g", "data_url": self._layer_png(w, h, b"\x00\xff\x00\xff")},  # pasta oculta
            {"id": "r", "isRef": True, "data_url": self._layer_png(w, h, b"\x00\xff\x00\xff")},   # referência
        ]}
        png = srv._png_from_btpic(self._write(data))
        px = _png_pixels(png)[2]
        r, g, b, a = px[0:4]
        self.assertTrue(120 <= r <= 135 and g == 0 and 120 <= b <= 135 and a == 255, (r, g, b, a))

    def test_no_extractable_layer_returns_empty(self):
        path = self._write({"w": 2, "h": 2, "layers": [{"id": "x", "data_url": ""}]})
        self.assertEqual(srv._png_from_btpic(path), b"")


if __name__ == "__main__":
    unittest.main()

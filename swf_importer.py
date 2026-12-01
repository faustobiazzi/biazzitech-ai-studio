"""Importador 100% offline em Python puro (stdlib) para arquivos .SWF (Flash 4 / MX / etc.).
Extrai metadados (resolução, FPS, frames), bitmaps (JPEG / Lossless -> PNG), áudios (MP3 / PCM -> WAV) e formas."""

import base64
import lzma
import os
import struct
import zlib


class SwfError(ValueError):
    pass


class _BitReader:
    def __init__(self, data, byte_pos=0):
        self.data = data
        self.pos = byte_pos
        self.bit_buf = 0
        self.bit_left = 0

    def read_ub(self, n):
        val = 0
        while n > 0:
            if self.bit_left == 0:
                if self.pos >= len(self.data):
                    return val << n
                self.bit_buf = self.data[self.pos]
                self.pos += 1
                self.bit_left = 8
            take = min(n, self.bit_left)
            shift = self.bit_left - take
            val = (val << take) | ((self.bit_buf >> shift) & ((1 << take) - 1))
            self.bit_left -= take
            n -= take
        return val

    def read_sb(self, n):
        if n <= 0:
            return 0
        v = self.read_ub(n)
        if v & (1 << (n - 1)):
            v -= 1 << n
        return v

    def align(self):
        self.bit_left = 0
        self.bit_buf = 0


def _read_rect(br):
    br.align()
    nbits = br.read_ub(5)
    xmin = br.read_sb(nbits)
    xmax = br.read_sb(nbits)
    ymin = br.read_sb(nbits)
    ymax = br.read_sb(nbits)
    br.align()
    return xmin, xmax, ymin, ymax


def _png_chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def _encode_png_rgba(w, h, rgba_bytes):
    raw = bytearray()
    stride = w * 4
    for y in range(h):
        raw.append(0)
        raw.extend(rgba_bytes[y * stride : (y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 6)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def _encode_wav_pcm(pcm_bytes, sample_rate=44100, channels=1, bits=16):
    byte_rate = sample_rate * channels * (bits // 8)
    block_align = channels * (bits // 8)
    hdr = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF", 36 + len(pcm_bytes), b"WAVE",
        b"fmt ", 16, 1, channels, sample_rate, byte_rate, block_align, bits,
        b"data", len(pcm_bytes),
    )
    return hdr + pcm_bytes


def _strip_swf_jpeg_header(raw_jpg):
    # SWF antigo as vezes coloca FFD9 FFD8 no inicio do JPEG
    if raw_jpg.startswith(b"\xff\xd9\xff\xd8"):
        raw_jpg = raw_jpg[4:]
    return raw_jpg


def _decode_lossless(tag_body, has_alpha):
    if len(tag_body) < 7:
        return None
    cid, fmt, w, h = struct.unpack_from("<HBHH", tag_body, 0)
    off = 7
    ct_size = 0
    if fmt == 3:
        if off >= len(tag_body):
            return None
        ct_size = tag_body[off] + 1
        off += 1
    try:
        raw = zlib.decompress(tag_body[off:])
    except Exception:
        return None
    if w <= 0 or h <= 0 or w > 4096 or h > 4096:
        return None

    rgba = bytearray(w * h * 4)
    if fmt == 3:
        entry_sz = 4 if has_alpha else 3
        pal_len = ct_size * entry_sz
        pal = raw[:pal_len]
        pix = raw[pal_len:]
        row_stride = (w + 3) & ~3
        for y in range(h):
            for x in range(w):
                idx = pix[y * row_stride + x] if (y * row_stride + x) < len(pix) else 0
                po = idx * entry_sz
                do = (y * w + x) * 4
                if po + entry_sz <= len(pal):
                    rgba[do] = pal[po]
                    rgba[do + 1] = pal[po + 1]
                    rgba[do + 2] = pal[po + 2]
                    rgba[do + 3] = pal[po + 3] if has_alpha else 255
    elif fmt == 5:
        for i in range(min(w * h, len(raw) // 4)):
            so = i * 4
            do = i * 4
            # SWF 32-bit lossless é ARGB
            a = raw[so] if has_alpha else 255
            rgba[do] = raw[so + 1]
            rgba[do + 1] = raw[so + 2]
            rgba[do + 2] = raw[so + 3]
            rgba[do + 3] = a
    else:
        return None

    png = _encode_png_rgba(w, h, bytes(rgba))
    return {"id": cid, "name": f"bitmap_{cid}.png", "ext": "png", "bytes": png, "data_url": "data:image/png;base64," + base64.b64encode(png).decode("ascii")}


def parse_swf(raw_bytes):
    if not raw_bytes or len(raw_bytes) < 8:
        raise SwfError("Arquivo .SWF inválido ou muito pequeno.")
    sig = raw_bytes[:3]
    if sig not in (b"FWS", b"CWS", b"ZWS"):
        raise SwfError("Assinatura .SWF inválida (esperado FWS, CWS ou ZWS).")
    ver = raw_bytes[3]
    file_len = struct.unpack_from("<I", raw_bytes, 4)[0]
    body = raw_bytes[8:]
    if sig == b"CWS":
        try:
            body = zlib.decompress(body)
        except Exception as e:
            raise SwfError(f"Falha ao descomprimir CWS: {e}")
    elif sig == b"ZWS":
        try:
            body = lzma.decompress(body[4:])
        except Exception as e:
            raise SwfError(f"Falha ao descomprimir ZWS: {e}")

    br = _BitReader(body, 0)
    xmin, xmax, ymin, ymax = _read_rect(br)
    w = max(1, (xmax - xmin) // 20)
    h = max(1, (ymax - ymin) // 20)
    pos = br.pos
    if pos + 4 > len(body):
        raise SwfError("Cabeçalho .SWF incompleto.")
    fps_frac, fps_int = body[pos], body[pos + 1]
    fps = round(fps_int + fps_frac / 256.0, 2) or 12
    frame_count = struct.unpack_from("<H", body, pos + 2)[0]
    pos += 4

    images = []
    sounds = []
    shapes = []
    cur_frame = 1
    placed_events = []

    while pos + 2 <= len(body):
        tag_hdr = struct.unpack_from("<H", body, pos)[0]
        pos += 2
        tag_code = tag_hdr >> 6
        tag_len = tag_hdr & 0x3F
        if tag_len == 0x3F:
            if pos + 4 > len(body):
                break
            tag_len = struct.unpack_from("<I", body, pos)[0]
            pos += 4
        tag_data = body[pos : pos + tag_len]
        pos += tag_len

        if tag_code == 0:  # End
            break
        elif tag_code == 1:  # ShowFrame
            cur_frame += 1
        elif tag_code in (21, 35) and len(tag_data) >= 6:  # DefineBitsJPEG2 / 3
            cid = struct.unpack_from("<H", tag_data, 0)[0]
            jpg_raw = tag_data[2:]
            if tag_code == 35 and len(tag_data) >= 6:
                alpha_off = struct.unpack_from("<I", tag_data, 2)[0]
                jpg_raw = tag_data[6 : 6 + alpha_off]
            jpg = _strip_swf_jpeg_header(jpg_raw)
            if jpg:
                images.append({
                    "id": cid, "name": f"img_{cid}.jpg", "ext": "jpg", "bytes": jpg,
                    "data_url": "data:image/jpeg;base64," + base64.b64encode(jpg).decode("ascii"),
                })
        elif tag_code in (20, 36):  # DefineBitsLossless / 2
            item = _decode_lossless(tag_data, has_alpha=(tag_code == 36))
            if item:
                images.append(item)
        elif tag_code == 14 and len(tag_data) >= 7:  # DefineSound
            cid = struct.unpack_from("<H", tag_data, 0)[0]
            flags = tag_data[2]
            fmt = (flags >> 4) & 0x0F
            rate_idx = (flags >> 2) & 0x03
            is_16 = bool((flags >> 1) & 0x01)
            is_stereo = bool(flags & 0x01)
            rates = (5512, 11025, 22050, 44100)
            srate = rates[rate_idx]
            sdata = tag_data[7:]
            if fmt == 2 and len(sdata) > 2:  # MP3 (2 bytes seekSamples + mp3 frames)
                mp3 = sdata[2:]
                sounds.append({
                    "id": cid, "name": f"som_{cid}.mp3", "ext": "mp3", "bytes": mp3,
                    "data_url": "data:audio/mpeg;base64," + base64.b64encode(mp3).decode("ascii"),
                })
            elif fmt in (0, 3) and sdata:  # Uncompressed PCM
                wav = _encode_wav_pcm(sdata, srate, 2 if is_stereo else 1, 16 if is_16 else 8)
                sounds.append({
                    "id": cid, "name": f"som_{cid}.wav", "ext": "wav", "bytes": wav,
                    "data_url": "data:audio/wav;base64," + base64.b64encode(wav).decode("ascii"),
                })
        elif tag_code in (2, 22, 32) and len(tag_data) >= 4:  # DefineShape / 2 / 3
            cid = struct.unpack_from("<H", tag_data, 0)[0]
            sbr = _BitReader(tag_data, 2)
            sx0, sx1, sy0, sy1 = _read_rect(sbr)
            sw = max(4, (sx1 - sx0) // 20)
            sh = max(4, (sy1 - sy0) // 20)
            svg = (
                f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {sw} {sh}" width="{sw}" height="{sh}">'
                f'<rect x="1" y="1" width="{max(1, sw - 2)}" height="{max(1, sh - 2)}" fill="rgba(79,195,247,0.22)" stroke="#000000" stroke-width="2"/>'
                f'<text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-size="11" font-family="sans-serif" fill="#111">Shape #{cid}</text>'
                f'</svg>'
            )
            shapes.append({
                "id": cid, "name": f"forma_{cid}.svg", "ext": "svg", "bytes": svg.encode("utf-8"),
                "data_url": "data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode("ascii"),
            })
        elif tag_code == 26 and len(tag_data) >= 3:  # PlaceObject2
            pflags = tag_data[0]
            depth = struct.unpack_from("<H", tag_data, 1)[0]
            if pflags & 0x02 and len(tag_data) >= 5:
                cid = struct.unpack_from("<H", tag_data, 3)[0]
                placed_events.append({"frame": cur_frame, "depth": depth, "char_id": cid})

    return {
        "version": ver,
        "compressed": sig.decode("ascii"),
        "width": w,
        "height": h,
        "fps": fps,
        "frame_count": max(frame_count, cur_frame - 1, 1),
        "images": images,
        "sounds": sounds,
        "shapes": shapes,
        "placed_count": len(placed_events),
    }


def save_swf_components(parsed, target_dir):
    os.makedirs(target_dir, exist_ok=True)
    saved = []
    for bucket in ("images", "sounds", "shapes"):
        for item in parsed.get(bucket) or []:
            fp = os.path.join(target_dir, item["name"])
            with open(fp, "wb") as f:
                f.write(item["bytes"])
            saved.append(fp)
    return saved

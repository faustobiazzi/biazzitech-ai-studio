"""Exportação pura em Python (stdlib) de imagens em camadas para .PSD (Photoshop/GIMP/Krita) e .PDF."""

import struct
import zlib


_BLEND_MAP = {
    "source-over": b"norm",
    "multiply": b"mul ",
    "screen": b"scrn",
    "overlay": b"over",
    "lighter": b"lddg",
}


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
    """Gera um arquivo .PSD (v1, 8-bit RGB+Alpha) com todas as camadas."""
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
            extra = struct.pack(">II", 0, 0) + pname + lsct
            layer_records.extend(struct.pack(">4s4sBBBB I", b"8BIM", blend_key, opacity, 0, flags, 0, len(extra)))
            layer_records.extend(extra)
            for _ in range(4):
                channel_data.extend(struct.pack(">H", 0))
            continue

        r_p, g_p, b_p, a_p = _rgba_to_planes(lyr.get("rgba") or b"", w, h)
        # Rect: top, left, bottom, right
        layer_records.extend(struct.pack(">iiiiH", 0, 0, h, w, 4))
        for cid in (0, 1, 2, -1):
            layer_records.extend(struct.pack(">hI", cid, plane_len))
        blend_key = _BLEND_MAP.get(lyr.get("blend") or "source-over", b"norm")
        opacity = max(0, min(255, int(round(float(lyr.get("opacity", 1.0)) * 255))))
        flags = 0 if lyr.get("visible", True) else 2  # bit 1 = hidden
        pname = _pascal_name(lyr.get("name") or "Camada")
        extra = struct.pack(">II", 0, 0) + pname
        layer_records.extend(struct.pack(">4s4sBBBB I", b"8BIM", blend_key, opacity, 0, flags, 0, len(extra)))
        layer_records.extend(extra)

        for plane in (r_p, g_p, b_p, a_p):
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


def export_image_pdf(width, height, rgba_bytes):
    """Gera um PDF 1.4 de 1 página com a imagem embutida em FlateDecode RGB."""
    w = max(1, int(width))
    h = max(1, int(height))
    n = w * h
    if len(rgba_bytes) < n * 4:
        rgba_bytes = rgba_bytes.ljust(n * 4, b"\xff")

    # Converte RGBA sobre fundo branco para RGB
    rgb = bytearray(n * 3)
    for i in range(n):
        off4 = i * 4
        off3 = i * 3
        a = rgba_bytes[off4 + 3] / 255.0
        inv = 1.0 - a
        rgb[off3] = int(rgba_bytes[off4] * a + 255 * inv)
        rgb[off3 + 1] = int(rgba_bytes[off4 + 1] * a + 255 * inv)
        rgb[off3 + 2] = int(rgba_bytes[off4 + 2] * a + 255 * inv)

    comp = zlib.compress(bytes(rgb), level=6)
    content = f"q {w} 0 0 {h} 0 0 cm /Im1 Do Q\n".encode("ascii")

    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        f"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >> endobj\n".encode("ascii"),
        f"4 0 obj << /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length {len(comp)} >> stream\n".encode("ascii") + comp + b"\nendstream endobj\n",
        f"5 0 obj << /Length {len(content)} >> stream\n".encode("ascii") + content + b"endstream endobj\n",
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for o in objs:
        offsets.append(len(out))
        out.extend(o)
    xref = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii"))
    return bytes(out)

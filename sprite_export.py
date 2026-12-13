#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Exportador 100% offline de spritesheets com frames demarcados manualmente ou em grade.
Formatos: Godot 4 (.tres SpriteFrames + PNG), MUGEN (.air + PNG), RPG Maker (.png + .json) e JSON Atlas.
"""

import base64
import io
import json
import os
import re
import zipfile

import godot_export
import pillow_sprite
import sff_importer


def _godot_tres_from_rects(png_name, res_prefix, animations):
    """Gera SpriteFrames .tres do Godot 4 a partir de retângulos {x, y, w, h} arbitrários."""
    res_png = godot_export._res_path(res_prefix, png_name)
    atlas_lines = []
    anim_blocks = []
    id_map = {}
    next_id = 1

    for anim in animations:
        name = godot_export._safe_name(anim.get("name"), "anim")
        fps = max(1, min(60, int(anim.get("fps") or 8)))
        loop = bool(anim.get("loop", True))
        frames = anim.get("frames") or []
        if not frames:
            continue
        frame_refs = []
        for fr in frames:
            key = (int(fr["x"]), int(fr["y"]), int(fr["w"]), int(fr["h"]))
            if key not in id_map:
                aid = f"AtlasTexture_{next_id}"
                next_id += 1
                id_map[key] = aid
                atlas_lines.append(
                    f'[sub_resource type="AtlasTexture" id="{aid}"]\n'
                    f'atlas = ExtResource("1_tex")\n'
                    f'region = Rect2({key[0]}, {key[1]}, {key[2]}, {key[3]})\n'
                )
            frame_refs.append(f'{{\n"duration": 1.0,\n"texture": SubResource("{id_map[key]}")\n}}')
        anim_blocks.append(
            f'{{\n"frames": [{", ".join(frame_refs)}],\n'
            f'"loop": {"true" if loop else "false"},\n'
            f'"name": &"{name}",\n'
            f'"speed": {float(fps):.1f}\n}}'
        )

    steps = 2 + len(id_map)
    lines = [
        f'[gd_resource type="SpriteFrames" load_steps={steps} format=3]\n',
        f'[ext_resource type="Texture2D" path="{res_png}" id="1_tex"]\n',
        "\n".join(atlas_lines),
        '[resource]',
        f'animations = [{", ".join(anim_blocks)}]',
    ]
    return "\n".join(lines) + "\n"


def build_mugen_air(animations):
    """Gera o conteúdo de um arquivo .air do MUGEN a partir das animações demarcadas."""
    lines = ["; Gerado pelo BiazziTech AI Studio (100% offline)\n"]
    for idx, anim in enumerate(animations):
        action_id = int(anim.get("action") if anim.get("action") is not None else idx)
        name = anim.get("name") or f"anim_{action_id}"
        fps = max(1, min(60, int(anim.get("fps") or 8)))
        ticks = max(1, round(60 / fps))
        loop = bool(anim.get("loop", True))
        frames = anim.get("frames") or []
        if not frames:
            continue
        lines.append(f"; {name}")
        lines.append(f"[Begin Action {action_id}]")
        if loop and len(frames) > 1:
            lines.append("Loopstart")
        for f_idx, fr in enumerate(frames):
            grp = int(fr.get("group") if fr.get("group") is not None else action_id)
            img = int(fr.get("image") if fr.get("image") is not None else f_idx)
            ox = int(fr.get("offset_x") or 0)
            oy = int(fr.get("offset_y") or 0)
            t = int(fr.get("ticks") or ticks)
            lines.append(f"{grp},{img}, {ox},{oy}, {t}")
        lines.append("")
    return "\n".join(lines)


def build_universal_json(png_name, sheet_w, sheet_h, animations):
    """Gera atlas JSON universal (compatível com Phaser, Love2D, RPG Maker scripts, etc.)."""
    return json.dumps({
        "meta": {"image": png_name, "size": {"w": sheet_w, "h": sheet_h}, "generator": "BiazziTech AI Studio"},
        "animations": [
            {
                "name": anim.get("name") or f"anim_{i}",
                "fps": max(1, int(anim.get("fps") or 8)),
                "loop": bool(anim.get("loop", True)),
                "frames": [
                    {
                        "x": int(fr["x"]),
                        "y": int(fr["y"]),
                        "w": int(fr["w"]),
                        "h": int(fr["h"]),
                        "group": fr.get("group"),
                        "image": fr.get("image"),
                        "axis_x": int(fr.get("axis_x") or 0),
                        "axis_y": int(fr.get("axis_y") or 0),
                    }
                    for fr in (anim.get("frames") or [])
                ],
            }
            for i, anim in enumerate(animations)
        ],
    }, ensure_ascii=False, indent=2)


def export_spritesheet_single(fmt, name, png_bytes, sheet_w, sheet_h, animations, res_prefix="res://assets/"):
    """Exporta apenas o arquivo principal do formato (.sff, .air, .tres ou .json), fora do .zip."""
    safe = godot_export._safe_name(name, "spritesheet")
    fmt = (fmt or "godot").lower().strip()
    if fmt == "sff":
        return sff_importer.build_sff_v2(png_bytes, animations), f"{safe}.sff", "application/octet-stream"
    if fmt == "air":
        return build_mugen_air(animations).encode("utf-8"), f"{safe}.air", "text/plain; charset=utf-8"
    if fmt in ("json", "rpgmaker"):
        return build_universal_json(f"{safe}.png", sheet_w, sheet_h, animations).encode("utf-8"), f"{safe}.json", "application/json; charset=utf-8"
    return _godot_tres_from_rects(f"{safe}.png", res_prefix, animations).encode("utf-8"), f"{safe}.tres", "text/plain; charset=utf-8"


def export_spritesheet_bundle(fmt, name, png_bytes, sheet_w, sheet_h, animations, res_prefix="res://assets/", normalize_cell=0):
    """Empacota a spritesheet e os metadados no formato pedido e devolve (bytes, filename, content_type)."""
    safe = godot_export._safe_name(name, "spritesheet")
    fmt = (fmt or "godot").lower().strip()
    if normalize_cell:
        # Pillow opcional (so completa): separa pela caixa alfa, despill
        # magenta e escala para a celula; sem Pillow, folha intacta.
        png_bytes, animations, _ = pillow_sprite.normalize_sheet(png_bytes, animations, normalize_cell)

    if fmt == "sff":
        sff_bytes = sff_importer.build_sff_v2(png_bytes, animations)
        air_txt = build_mugen_air(animations).encode("utf-8")
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr(f"{safe}.sff", sff_bytes)
            zf.writestr(f"{safe}.air", air_txt)
        return buf.getvalue(), f"{safe}_mugen_sff.zip", "application/zip"

    if fmt == "air":
        air_txt = build_mugen_air(animations).encode("utf-8")
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr(f"{safe}.png", png_bytes)
            zf.writestr(f"{safe}.air", air_txt)
        return buf.getvalue(), f"{safe}_mugen.zip", "application/zip"

    if fmt in ("json", "rpgmaker"):
        js_txt = build_universal_json(f"{safe}.png", sheet_w, sheet_h, animations).encode("utf-8")
        png_name = f"${safe}.png" if fmt == "rpgmaker" else f"{safe}.png"
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr(png_name, png_bytes)
            zf.writestr(f"{safe}.json", js_txt)
        return buf.getvalue(), f"{safe}_{fmt}.zip", "application/zip"

    # Padrão: godot
    tres_txt = _godot_tres_from_rects(f"{safe}.png", res_prefix, animations).encode("utf-8")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"{safe}.png", png_bytes)
        zf.writestr(f"{safe}.tres", tres_txt)
    return buf.getvalue(), f"{safe}_godot4.zip", "application/zip"


def _frames_from_atlas_json(meta_json):
    """Extrai animações/frames de JSON TexturePacker (hash/array) ou formato universal."""
    if isinstance(meta_json.get("animations"), list) and meta_json["animations"]:
        return meta_json["animations"]

    frames_obj = meta_json.get("frames")
    items = []
    if isinstance(frames_obj, dict):
        for fname, entry in frames_obj.items():
            fr = entry.get("frame") or entry
            if all(k in fr for k in ("x", "y", "w", "h")):
                items.append((str(fname), int(fr["x"]), int(fr["y"]), int(fr["w"]), int(fr["h"])))
    elif isinstance(frames_obj, list):
        for idx, entry in enumerate(frames_obj):
            fr = entry.get("frame") or entry
            fname = entry.get("filename") or entry.get("name") or f"frame_{idx:02d}"
            if all(k in fr for k in ("x", "y", "w", "h")):
                items.append((str(fname), int(fr["x"]), int(fr["y"]), int(fr["w"]), int(fr["h"])))

    if not items:
        return []

    # Agrupa por prefixo quando houver nomes tipo "idle_00", "walk_01" (exceto "frame_00")
    groups = {}
    for fname, x, y, w, h in items:
        stem = os.path.splitext(fname)[0]
        m = re.match(r"^([a-zA-Z][a-zA-Z0-9_-]*?)[_-]\d+$", stem)
        gname = m.group(1) if (m and m.group(1).lower() != "frame") else "animacao"
        groups.setdefault(gname, []).append({"x": x, "y": y, "w": w, "h": h, "label": stem})

    return [
        {"name": gname, "action": idx * 10, "fps": 8, "loop": True, "frames": frs}
        for idx, (gname, frs) in enumerate(groups.items())
    ]


def parse_spritesheet_zip(zip_bytes, default_name="spritesheet"):
    """Lê um .zip com spritesheet PNG + JSON (TexturePacker/Phaser/Pixi/Universal) e devolve imagem + animações."""
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        names = [n for n in zf.namelist() if not n.endswith("/")]
        json_names = [n for n in names if n.lower().endswith(".json")]
        png_names = [n for n in names if n.lower().endswith(".png")]
        if not png_names:
            raise ValueError("O arquivo .zip não contém nenhuma imagem .png.")

        meta_json = {}
        if json_names:
            try:
                meta_json = json.loads(zf.read(json_names[0]).decode("utf-8-sig"))
            except Exception:
                meta_json = {}

        wanted_img = ((meta_json.get("meta") or {}).get("image") or "").lower()
        png_name = next((n for n in png_names if os.path.basename(n).lower() == wanted_img), png_names[0])
        png_bytes = zf.read(png_name)
        w, h, _ = sff_importer.decode_rgba_png(png_bytes)
        animations = _frames_from_atlas_json(meta_json) if meta_json else []
        if not animations:
            animations = [{"name": "idle", "action": 0, "fps": 8, "loop": True, "frames": []}]

        return {
            "name": os.path.splitext(os.path.basename(png_name))[0] or default_name,
            "width": w,
            "height": h,
            "image_data_url": "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii"),
            "animations": animations,
        }

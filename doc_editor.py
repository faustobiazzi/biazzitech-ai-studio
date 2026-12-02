#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Editor de Documentos 100% offline (biblioteca padrão do Python):
- Abre e salva .docx (Word/LibreOffice): parágrafos, títulos H1-H3, negrito/itálico/sublinhado,
  alinhamento (esq/centro/dir/justificado), fontes, imagens alinhadas, cabeçalho/rodapé com
  numeração de páginas, notas de rodapé, sumário (TOC) e quebras de página.
- Exporta .pdf (PDF 1.4 puro, multi-página, com cabeçalho, rodapé, numeração, notas e imagens).
- Marcações de referência do projeto ficam SOMENTE no .studio.json anexo (nunca vão para o .docx/.pdf).
"""

import base64
import html
import io
import json
import os
import re
import struct
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
import zlib

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
WP_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
PIC_NS = "http://schemas.openxmlformats.org/drawingml/2006/picture"
VML_NS = "urn:schemas-microsoft-com:vml"
MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006"
REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"

_WORD_HL_MAP = {
    "yellow": "#fff59d",
    "green": "#a7f3d0",
    "cyan": "#a5f3fc",
    "magenta": "#f5d0fe",
    "blue": "#bfdbfe",
    "red": "#fecaca",
    "darkBlue": "#93c5fd",
    "darkCyan": "#67e8f9",
    "darkGreen": "#86efac",
    "darkMagenta": "#e9d5ff",
    "darkRed": "#fca5a5",
    "darkYellow": "#fde047",
    "darkGray": "#d1d5db",
    "lightGray": "#e5e7eb",
}

PAGE_SIZES = {
    "A4": (595, 842),      # pontos (72 dpi): 210x297mm
    "A5": (420, 595),      # 148x210mm
    "Letter": (612, 792),  # 8.5x11in
}


def sidecar_notes_path(doc_path):
    """Caminho do .studio.json anexo ao arquivo .docx (mesmo nome-base)."""
    if not doc_path:
        return ""
    return os.path.splitext(doc_path)[0] + ".studio.json"


def load_sidecar_notes(doc_path):
    sp = sidecar_notes_path(doc_path)
    if not sp or not os.path.isfile(sp):
        return {"universe_id": "", "work_id": "", "priority_refs": [], "refs": []}
    try:
        with open(sp, "r", encoding="utf-8") as f:
            d = json.load(f)
        if isinstance(d, dict):
            return {
                "universe_id": d.get("universe_id") or "",
                "work_id": d.get("work_id") or "",
                "priority_refs": d.get("priority_refs") if isinstance(d.get("priority_refs"), list) else [],
                "refs": d.get("refs") if isinstance(d.get("refs"), list) else [],
            }
    except Exception:
        pass
    return {"universe_id": "", "work_id": "", "priority_refs": [], "refs": []}


def save_sidecar_notes(doc_path, notes):
    sp = sidecar_notes_path(doc_path)
    if not sp:
        return ""
    payload = {
        "document": os.path.basename(doc_path),
        "universe_id": (notes or {}).get("universe_id") or "",
        "work_id": (notes or {}).get("work_id") or "",
        "priority_refs": (notes or {}).get("priority_refs") or [],
        "refs": (notes or {}).get("refs") or [],
        "updated_at": time.time(),
    }
    tmp = f"{sp}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp, sp)
    return sp


# ---------------------------------------------------------------- Leitura .DOCX

def _qn(ns, tag):
    return f"{{{ns}}}{tag}"


def _iter_runs_direct(el):
    """Percorre w:r dentro de p_el, hyperlink, ins e smartTag, ignorando txbxContent e mc:Fallback."""
    for ch in el:
        tag = ch.tag.split("}")[-1]
        if tag == "r":
            yield ch
        elif tag in ("hyperlink", "smartTag", "ins", "sdt", "sdtContent", "fldSimple"):
            yield from _iter_runs_direct(ch)
        elif tag == "AlternateContent":
            choice = ch.find(_qn(MC_NS, "Choice"))
            if choice is not None:
                yield from _iter_runs_direct(choice)


def _rpr_flag(rpr, tag):
    el = rpr.find(_qn(W_NS, tag))
    if el is None:
        return False
    val = (el.get(_qn(W_NS, "val")) or "1").strip().lower()
    return val not in ("0", "false", "off", "none")


def _extract_runs(p_el):
    runs = []
    for r in _iter_runs_direct(p_el):
        parts = []
        for ch in r:
            ctag = ch.tag.split("}")[-1]
            if ctag == "t":
                parts.append(ch.text or "")
            elif ctag == "tab":
                parts.append("\t")
            elif ctag == "sym":
                parts.append(ch.get(_qn(W_NS, "char")) or "")
            elif ctag == "noBreakHyphen":
                parts.append("-")
            elif ctag == "softHyphen":
                parts.append("")
            elif ctag == "br":
                if ch.get(_qn(W_NS, "type")) == "page":
                    if parts:
                        runs.append({"text": "".join(parts)})
                        parts = []
                    runs.append({"pagebreak": True})
                else:
                    parts.append("\n")
            elif ctag == "footnoteReference":
                fid = ch.get(_qn(W_NS, "id")) or ""
                parts.append(f"[{fid}]")
        txt = "".join(parts)
        if not txt:
            continue
        rpr = r.find(_qn(W_NS, "rPr"))
        bold = rpr is not None and _rpr_flag(rpr, "b")
        italic = rpr is not None and _rpr_flag(rpr, "i")
        underline = rpr is not None and _rpr_flag(rpr, "u")
        font = ""
        size = 0
        color = ""
        highlight = ""
        if rpr is not None:
            rf = rpr.find(_qn(W_NS, "rFonts"))
            if rf is not None:
                font = rf.get(_qn(W_NS, "ascii")) or rf.get(_qn(W_NS, "hAnsi")) or ""
            sz = rpr.find(_qn(W_NS, "sz"))
            if sz is not None and (sz.get(_qn(W_NS, "val")) or "").isdigit():
                size = int(sz.get(_qn(W_NS, "val"))) // 2
            col_el = rpr.find(_qn(W_NS, "color"))
            if col_el is not None:
                cval = (col_el.get(_qn(W_NS, "val")) or "").strip()
                if re.match(r"^[0-9a-fA-F]{6}$", cval) and cval.lower() != "000000":
                    color = "#" + cval.lower()
            hl_el = rpr.find(_qn(W_NS, "highlight"))
            if hl_el is not None:
                hval = (hl_el.get(_qn(W_NS, "val")) or "").strip()
                if hval in _WORD_HL_MAP:
                    highlight = _WORD_HL_MAP[hval]
        run_obj = {"text": txt, "bold": bold, "italic": italic, "underline": underline, "font": font, "size": size}
        if color:
            run_obj["color"] = color
        if highlight:
            run_obj["highlight"] = highlight
        runs.append(run_obj)
    return runs


def _iter_body_items(body):
    """Percorre parágrafos e tabelas diretas (e dentro de <w:sdt>/<w:sdtContent>)."""
    for child in body:
        tag = child.tag.split("}")[-1]
        if tag == "p":
            yield ("p", child)
        elif tag == "tbl":
            yield ("tbl", child)
        elif tag == "sdt":
            content = child.find(_qn(W_NS, "sdtContent"))
            if content is not None:
                yield from _iter_body_items(content)
        elif tag == "tbl":
            for p in child.iter(_qn(W_NS, "p")):
                yield p


def read_docx(raw_bytes):
    """Lê um arquivo .docx e converte para o modelo JSON do editor."""
    blocks = []
    footnotes = []
    header_text = ""
    footer_text = ""
    page_size = "A4"
    page_w_pt, page_h_pt = PAGE_SIZES["A4"]
    margins_pt = {"top": 56, "right": 56, "bottom": 56, "left": 56}

    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        rels = {}
        if "word/_rels/document.xml.rels" in zf.namelist():
            rel_root = ET.fromstring(zf.read("word/_rels/document.xml.rels"))
            for rel in rel_root.findall(_qn(REL_NS, "Relationship")):
                rels[rel.get("Id")] = rel.get("Target")

        if "word/footnotes.xml" in zf.namelist():
            fn_root = ET.fromstring(zf.read("word/footnotes.xml"))
            for fn in fn_root.findall(_qn(W_NS, "footnote")):
                fid = fn.get(_qn(W_NS, "id")) or ""
                if fid in ("-1", "0"):
                    continue
                ftxt = "".join(t.text or "" for t in fn.iter(_qn(W_NS, "t"))).strip()
                ftxt = re.sub(rf"^{re.escape(fid)}\.\s*", "", ftxt)
                if ftxt:
                    footnotes.append({"id": fid, "text": ftxt})

        for hname in ("word/header1.xml", "word/header2.xml"):
            if hname in zf.namelist():
                hroot = ET.fromstring(zf.read(hname))
                header_text = "".join(t.text or "" for t in hroot.iter(_qn(W_NS, "t"))).strip()
                break

        for fname in ("word/footer1.xml", "word/footer2.xml"):
            if fname in zf.namelist():
                froot = ET.fromstring(zf.read(fname))
                footer_text = "".join(t.text or "" for t in froot.iter(_qn(W_NS, "t"))).strip()
                break

        doc_root = ET.fromstring(zf.read("word/document.xml"))
        body = doc_root.find(_qn(W_NS, "body"))
        page_orientation = "portrait"
        if body is not None:
            def _sect_orient(sc):
                ps = sc.find(_qn(W_NS, "pgSz"))
                if ps is None:
                    return "portrait"
                if (ps.get(_qn(W_NS, "orient")) or "").lower() == "landscape":
                    return "landscape"
                try:
                    w0 = int(ps.get(_qn(W_NS, "w")) or 0)
                    h0 = int(ps.get(_qn(W_NS, "h")) or 0)
                    if w0 > h0 > 0:
                        return "landscape"
                except ValueError:
                    pass
                return "portrait"

            sec_orients = []
            for _k, _p in _iter_body_items(body):
                if _k == "p":
                    _ppr = _p.find(_qn(W_NS, "pPr"))
                    _sp = _ppr.find(_qn(W_NS, "sectPr")) if _ppr is not None else None
                    if _sp is not None:
                        sec_orients.append(_sect_orient(_sp))
            sect = body.find(_qn(W_NS, "sectPr"))
            if sect is not None:
                sec_orients.append(_sect_orient(sect))
                pgsz = sect.find(_qn(W_NS, "pgSz"))
                if pgsz is not None:
                    try:
                        pw = int(pgsz.get(_qn(W_NS, "w")) or 11906) // 20
                        ph = int(pgsz.get(_qn(W_NS, "h")) or 16838) // 20
                        if pw > 100 and ph > 100:
                            pw_n, ph_n = min(pw, ph), max(pw, ph)
                            page_w_pt, page_h_pt = pw_n, ph_n
                            if abs(pw_n - 420) < 30:
                                page_size = "A5"
                            elif abs(pw_n - 612) < 20 and abs(ph_n - 792) < 20:
                                page_size = "Letter"
                            else:
                                page_size = "A4"
                    except ValueError:
                        pass
                pgmar = sect.find(_qn(W_NS, "pgMar"))
                if pgmar is not None:
                    for side in ("top", "right", "bottom", "left"):
                        val = pgmar.get(_qn(W_NS, side))
                        if val and val.lstrip("-").isdigit():
                            margins_pt[side] = max(18, min(144, abs(int(val)) // 20))
            if sec_orients:
                page_orientation = sec_orients[0]
            sec_idx = 0

            for kind, p in _iter_body_items(body):
                if kind == "tbl":
                    t_rows = []
                    has_hdr = False
                    for r_idx, tr in enumerate(p.findall(_qn(W_NS, "tr"))):
                        tr_pr = tr.find(_qn(W_NS, "trPr"))
                        if r_idx == 0 and tr_pr is not None and tr_pr.find(_qn(W_NS, "tblHeader")) is not None:
                            has_hdr = True
                        row_cells = []
                        for tc in tr.findall(_qn(W_NS, "tc")):
                            if r_idx == 0 and not has_hdr:
                                tc_pr = tc.find(_qn(W_NS, "tcPr"))
                                if tc_pr is not None and tc_pr.find(_qn(W_NS, "shd")) is not None:
                                    has_hdr = True
                            cell_lines = []
                            for cp in tc.findall(_qn(W_NS, "p")):
                                cell_lines.append("".join(t.text or "" for t in cp.iter(_qn(W_NS, "t"))))
                            row_cells.append("\n".join(cell_lines).strip())
                        if row_cells:
                            t_rows.append(row_cells)
                    if t_rows:
                        blocks.append({"type": "table", "rows": t_rows, "header_row": has_hdr})
                    continue

                ppr = p.find(_qn(W_NS, "pPr"))
                align = "left"
                style_val = ""
                list_type = ""
                indent = 0
                line_height = 0
                if ppr is not None:
                    jc = ppr.find(_qn(W_NS, "jc"))
                    if jc is not None:
                        v = jc.get(_qn(W_NS, "val")) or "left"
                        align = "justify" if v == "both" else v
                    ps = ppr.find(_qn(W_NS, "pStyle"))
                    if ps is not None:
                        style_val = (ps.get(_qn(W_NS, "val")) or "").lower()
                    num_pr = ppr.find(_qn(W_NS, "numPr"))
                    if num_pr is not None:
                        list_type = "ordered" if ("num" in style_val or "lista" in style_val) else "bullet"
                    ind_el = ppr.find(_qn(W_NS, "ind"))
                    if ind_el is not None:
                        l_tw = ind_el.get(_qn(W_NS, "left")) or ind_el.get(_qn(W_NS, "start")) or "0"
                        if l_tw.lstrip("-").isdigit():
                            indent = max(0, min(6, round(int(l_tw) / 720)))
                    sp_el = ppr.find(_qn(W_NS, "spacing"))
                    if sp_el is not None:
                        ln_v = sp_el.get(_qn(W_NS, "line")) or ""
                        if ln_v.isdigit() and int(ln_v) > 0:
                            line_height = round(max(1.0, min(3.0, int(ln_v) / 240.0)), 2)

                # Imagens embutidas (inline, anchor ou VML/moldura estilo Word)
                drawings = list(p.iter(_qn(W_NS, "drawing")))
                blips = list(p.iter(_qn(A_NS, "blip")))
                vml_imgs = list(p.iter(_qn(VML_NS, "imagedata")))
                seen_rids = set()

                def _resolve_media(rid):
                    target = (rels.get(rid, "") or "").replace("\\", "/").lstrip("/")
                    if target.startswith("../"):
                        target = target[3:]
                    if not target:
                        return ""
                    return target if target.startswith("word/") else f"word/{target}"
                if drawings:
                    for dr in drawings:
                        anchor = dr.find(_qn(WP_NS, "anchor"))
                        inline = dr.find(_qn(WP_NS, "inline"))
                        box = anchor if anchor is not None else inline
                        width_pct = 60
                        if box is not None:
                            ext_el = box.find(_qn(WP_NS, "extent"))
                            if ext_el is not None and ext_el.get("cx"):
                                try:
                                    width_pct = max(10, min(100, round(int(ext_el.get("cx")) / 5000000 * 100)))
                                except ValueError:
                                    pass
                        wrap_mode = "fill" if width_pct >= 98 else "top-bottom"
                        x_px = None
                        y_px = None
                        if anchor is not None:
                            behind = anchor.get("behindDoc") == "1"
                            has_tight = anchor.find(_qn(WP_NS, "wrapTight")) is not None or anchor.find(_qn(WP_NS, "wrapThrough")) is not None
                            has_sq = any(anchor.find(_qn(WP_NS, t)) is not None for t in ("wrapSquare", "wrapTight", "wrapThrough"))
                            has_none = anchor.find(_qn(WP_NS, "wrapNone")) is not None
                            pos_h = anchor.find(_qn(WP_NS, "positionH"))
                            pos_v = anchor.find(_qn(WP_NS, "positionV"))
                            if has_sq:
                                h_al = pos_h.find(_qn(WP_NS, "align")) if pos_h is not None else None
                                if has_tight:
                                    wrap_mode = "tight"
                                elif h_al is not None and (h_al.text or "").strip():
                                    wrap_mode = "square-right" if (h_al.text or "").strip().lower() == "right" else "square-left"
                                else:
                                    off_h = pos_h.find(_qn(WP_NS, "posOffset")) if pos_h is not None else None
                                    half_emu = max(1, (page_w_pt - margins_pt["left"] - margins_pt["right"]) * 12700 // 2)
                                    try:
                                        hx = int(off_h.text) if (off_h is not None and off_h.text) else 0
                                        wrap_mode = "square-right" if hx >= half_emu * 0.65 else "square-left"
                                    except ValueError:
                                        wrap_mode = "square-left"
                            elif has_none or behind:
                                wrap_mode = "behind" if behind else "front"
                                off_h = pos_h.find(_qn(WP_NS, "posOffset")) if pos_h is not None else None
                                off_v = pos_v.find(_qn(WP_NS, "posOffset")) if pos_v is not None else None
                                try:
                                    x_px = max(0, int(int(off_h.text) / 9525)) if (off_h is not None and off_h.text) else 40
                                except ValueError:
                                    x_px = 40
                                try:
                                    y_px = max(0, int(int(off_v.text) / 9525)) if (off_v is not None and off_v.text) else 40
                                except ValueError:
                                    y_px = 40
                        for bl in dr.iter(_qn(A_NS, "blip")):
                            rid = bl.get(_qn(R_NS, "embed"))
                            if rid:
                                seen_rids.add(rid)
                            media_path = _resolve_media(rid)
                            if media_path in zf.namelist():
                                img_bytes = zf.read(media_path)
                                ext = os.path.splitext(media_path)[1].lower().lstrip(".") or "png"
                                if ext == "jpg":
                                    ext = "jpeg"
                                b64 = base64.b64encode(img_bytes).decode("ascii")
                                img_blk = {
                                    "type": "image",
                                    "align": align,
                                    "width_pct": width_pct,
                                    "wrap": wrap_mode,
                                    "data_url": f"data:image/{ext};base64,{b64}",
                                }
                                if x_px is not None:
                                    img_blk["x_px"] = x_px
                                if y_px is not None:
                                    img_blk["y_px"] = y_px
                                blocks.append(img_blk)
                elif blips:
                    for bl in blips:
                        rid = bl.get(_qn(R_NS, "embed"))
                        if rid:
                            seen_rids.add(rid)
                        media_path = _resolve_media(rid)
                        if media_path in zf.namelist():
                            img_bytes = zf.read(media_path)
                            ext = os.path.splitext(media_path)[1].lower().lstrip(".") or "png"
                            if ext == "jpg":
                                ext = "jpeg"
                            b64 = base64.b64encode(img_bytes).decode("ascii")
                            blocks.append({
                                "type": "image",
                                "align": align,
                                "width_pct": 60,
                                "wrap": "top-bottom",
                                "data_url": f"data:image/{ext};base64,{b64}",
                            })

                for vi in vml_imgs:
                    rid = vi.get(_qn(R_NS, "id")) or vi.get("r:id") or ""
                    if not rid or rid in seen_rids:
                        continue
                    seen_rids.add(rid)
                    media_path = _resolve_media(rid)
                    if media_path in zf.namelist():
                        img_bytes = zf.read(media_path)
                        ext = os.path.splitext(media_path)[1].lower().lstrip(".") or "png"
                        if ext == "jpg":
                            ext = "jpeg"
                        b64 = base64.b64encode(img_bytes).decode("ascii")
                        blocks.append({
                            "type": "image",
                            "align": align,
                            "width_pct": 65,
                            "wrap": "top-bottom",
                            "data_url": f"data:image/{ext};base64,{b64}",
                        })

                runs = _extract_runs(p)
                if any(r.get("pagebreak") for r in runs):
                    blocks.append({"type": "pagebreak"})
                    runs = [r for r in runs if not r.get("pagebreak")]
                text = "".join(r.get("text", "") for r in runs)
                has_sect = ppr is not None and ppr.find(_qn(W_NS, "sectPr")) is not None
                if not text and not blips and not vml_imgs:
                    if has_sect:
                        nxt_orient = sec_orients[sec_idx + 1] if (sec_idx + 1) < len(sec_orients) else page_orientation
                        sec_idx += 1
                        blocks.append({"type": "sectionbreak", "orientation": nxt_orient})
                    else:
                        blocks.append({"type": "paragraph", "align": align, "runs": [{"text": ""}]})
                    continue
                if re.match(r"^(heading|t[ií]?tulo)\s*[123]", style_val):
                    m = re.search(r"([123])", style_val)
                    lvl = int(m.group(1)) if m else 1
                    blocks.append({"type": "heading", "level": lvl, "align": align, "text": text})
                elif re.match(r"^(sum[aá]?rio|toc)\s*[123]?", style_val):
                    m = re.search(r"([123])", style_val)
                    tlvl = int(m.group(1)) if m else 1
                    blocks.append({"type": "paragraph", "align": align, "toc_level": tlvl, "runs": runs})
                elif text:
                    p_blk = {"type": "paragraph", "align": align, "runs": runs}
                    if list_type:
                        p_blk["list_type"] = list_type
                    if indent:
                        p_blk["indent"] = indent
                    if line_height:
                        p_blk["line_height"] = line_height
                    blocks.append(p_blk)
                for tb in p.iter(_qn(W_NS, "txbxContent")):
                    for tbp in tb.findall(_qn(W_NS, "p")):
                        tbr = _extract_runs(tbp)
                        tbt = "".join(r.get("text", "") for r in tbr).strip()
                        if tbt:
                            blocks.append({"type": "paragraph", "align": align, "runs": tbr})
                if ppr is not None and ppr.find(_qn(W_NS, "sectPr")) is not None:
                    nxt_orient = sec_orients[sec_idx + 1] if (sec_idx + 1) < len(sec_orients) else page_orientation
                    sec_idx += 1
                    blocks.append({"type": "sectionbreak", "orientation": nxt_orient})

    return {
        "page_size": page_size,
        "page_orientation": page_orientation,
        "page_w_pt": page_w_pt,
        "page_h_pt": page_h_pt,
        "margins_pt": margins_pt,
        "font_family": "Georgia",
        "font_size": 12,
        "header": {"text": header_text, "align": "center"},
        "footer": {"text": footer_text, "align": "center", "show_page_num": True},
        "blocks": blocks or [{"type": "paragraph", "align": "left", "runs": [{"text": ""}]}],
        "footnotes": footnotes,
    }


# ---------------------------------------------------------------- Escrita .DOCX

def _xml_esc(s):
    return html.escape(str(s or ""), quote=True)


def _jc_val(align):
    return "both" if align == "justify" else (align if align in ("left", "center", "right") else "left")


def write_docx(doc):
    """Gera bytes de um .docx válido a partir do modelo JSON (ignorando marcações de referência)."""
    blocks = doc.get("blocks") or []
    footnotes = doc.get("footnotes") or []
    def_font = (doc.get("font_family") or "Georgia").strip()
    def_size = max(8, min(72, int(doc.get("font_size") or 12)))
    header = doc.get("header") or {}
    footer = doc.get("footer") or {}
    psize = PAGE_SIZES.get(doc.get("page_size") or "A4", PAGE_SIZES["A4"])
    pw_twips = psize[0] * 20
    ph_twips = psize[1] * 20

    media_files = {}  # media/img1.png -> bytes
    rels = [
        ("rId1", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles", "styles.xml"),
        ("rId2", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header", "header1.xml"),
        ("rId3", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer", "footer1.xml"),
        ("rId4", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes", "footnotes.xml"),
    ]
    next_rid = 5

    p_xmls = []
    fn_counter = 1
    fn_map = {str(fn.get("id")): fn.get("text", "") for fn in footnotes}
    cur_orient = (doc.get("page_orientation") or "portrait").lower()

    def _pgsz_xml(orient):
        if orient == "landscape":
            return f'<w:pgSz w:w="{max(pw_twips, ph_twips)}" w:h="{min(pw_twips, ph_twips)}" w:orient="landscape"/>'
        return f'<w:pgSz w:w="{min(pw_twips, ph_twips)}" w:h="{max(pw_twips, ph_twips)}"/>'

    for blk in blocks:
        btype = blk.get("type") or "paragraph"
        align = _jc_val(blk.get("align") or "left")

        if btype == "pagebreak":
            p_xmls.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
            continue

        if btype == "sectionbreak":
            p_xmls.append(
                f'<w:p><w:pPr><w:sectPr>{_pgsz_xml(cur_orient)}'
                f'<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:pPr></w:p>'
            )
            cur_orient = (blk.get("orientation") or "portrait").lower()
            continue

        if btype == "toc":
            p_xmls.append(f'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Sumário</w:t></w:r></w:p>')
            for hblk in blocks:
                if hblk.get("type") == "heading":
                    lvl = int(hblk.get("level") or 1)
                    indent = "  " * (lvl - 1)
                    p_xmls.append(f'<w:p><w:r><w:t xml:space="preserve">{_xml_esc(indent + (hblk.get("text") or ""))}</w:t></w:r></w:p>')
            continue

        if btype == "heading":
            lvl = max(1, min(3, int(blk.get("level") or 1)))
            sz_map = {1: 36, 2: 28, 3: 24}
            txt = _xml_esc(blk.get("text") or "")
            p_xmls.append(
                f'<w:p><w:pPr><w:pStyle w:val="Heading{lvl}"/><w:jc w:val="{align}"/></w:pPr>'
                f'<w:r><w:rPr><w:rFonts w:ascii="{_xml_esc(def_font)}" w:hAnsi="{_xml_esc(def_font)}"/><w:b/><w:sz w:val="{sz_map[lvl]}"/></w:rPr>'
                f'<w:t xml:space="preserve">{txt}</w:t></w:r></w:p>'
            )
            continue

        if btype == "image":
            m = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,(.+)$", blk.get("data_url") or "", re.S)
            if not m:
                continue
            ext = "jpg" if m.group(1) in ("jpeg", "jpg") else m.group(1)
            img_bytes = base64.b64decode(m.group(2))
            mname = f"image{len(media_files) + 1}.{ext}"
            media_files[f"word/media/{mname}"] = img_bytes
            rid = f"rId{next_rid}"
            next_rid += 1
            rels.append((rid, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image", f"media/{mname}"))
            wrap_mode = (blk.get("wrap") or "top-bottom").strip()
            pct = 100 if wrap_mode == "fill" else max(10, min(100, int(blk.get("width_pct") or 60)))
            cx = int(5000000 * pct / 100)
            cy = int(cx * 0.75)
            graphic_xml = (
                f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
                f'<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="{mname}"/><pic:cNvPicPr/></pic:nvPicPr>'
                f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
                f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
                f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>'
                f'</a:graphicData></a:graphic>'
            )
            if wrap_mode in ("square-left", "square-right", "tight", "behind", "front"):
                behind_doc = "1" if wrap_mode == "behind" else "0"
                if wrap_mode in ("square-left", "square-right", "tight"):
                    h_align = "right" if wrap_mode == "square-right" else "left"
                    pos_h_xml = f'<wp:positionH relativeFrom="margin"><wp:align>{h_align}</wp:align></wp:positionH>'
                    pos_v_xml = '<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>'
                    if wrap_mode == "tight":
                        wrap_xml = '<wp:wrapTight wrapText="bothSides"><wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21600"/><wp:lineTo x="21600" y="21600"/><wp:lineTo x="21600" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon></wp:wrapTight>'
                    else:
                        wrap_xml = '<wp:wrapSquare wrapText="bothSides"/>'
                else:
                    x_emu = max(0, int(blk.get("x_px") or 40)) * 9525
                    y_emu = max(0, int(blk.get("y_px") or 40)) * 9525
                    pos_h_xml = f'<wp:positionH relativeFrom="margin"><wp:posOffset>{x_emu}</wp:posOffset></wp:positionH>'
                    pos_v_xml = f'<wp:positionV relativeFrom="margin"><wp:posOffset>{y_emu}</wp:posOffset></wp:positionV>'
                    wrap_xml = '<wp:wrapNone/>'
                drawing_inner = (
                    f'<wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" '
                    f'relativeHeight="251658240" behindDoc="{behind_doc}" locked="0" layoutInCell="1" allowOverlap="1">'
                    f'<wp:simplePos x="0" y="0"/>{pos_h_xml}{pos_v_xml}'
                    f'<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
                    f'{wrap_xml}<wp:docPr id="{next_rid}" name="{mname}"/>{graphic_xml}</wp:anchor>'
                )
            else:
                drawing_inner = f'<wp:inline><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{next_rid}" name="{mname}"/>{graphic_xml}</wp:inline>'
            p_xmls.append(f'<w:p><w:pPr><w:jc w:val="{align}"/></w:pPr><w:r><w:drawing>{drawing_inner}</w:drawing></w:r></w:p>')
            continue

        if btype == "table":
            t_rows = blk.get("rows") or [[""]]
            ncols = max(1, max(len(r) for r in t_rows))
            has_hdr = bool(blk.get("header_row"))
            cur_pw_pt = max(psize) if cur_orient == "landscape" else min(psize)
            usable_twips = max(2000, (cur_pw_pt - 144) * 20)
            col_w = max(360, usable_twips // ncols)
            grid_xml = "".join(f'<w:gridCol w:w="{col_w}"/>' for _ in range(ncols))
            tr_xmls = []
            for r_idx, row in enumerate(t_rows):
                tc_xmls = []
                shd_xml = '<w:shd w:val="clear" w:color="auto" w:fill="EFEFEF"/>' if (has_hdr and r_idx == 0) else ""
                for c_idx in range(ncols):
                    cell_txt = _xml_esc(str(row[c_idx]) if c_idx < len(row) else "")
                    b_xml = "<w:b/>" if (has_hdr and r_idx == 0) else ""
                    tc_xmls.append(
                        f'<w:tc><w:tcPr><w:tcW w:w="{col_w}" w:type="dxa"/>{shd_xml}</w:tcPr>'
                        f'<w:p><w:r><w:rPr>{b_xml}</w:rPr><w:t xml:space="preserve">{cell_txt}</w:t></w:r></w:p></w:tc>'
                    )
                tr_pr = "<w:trPr><w:tblHeader/></w:trPr>" if (has_hdr and r_idx == 0) else ""
                tr_xmls.append(f'<w:tr>{tr_pr}{"".join(tc_xmls)}</w:tr>')
            p_xmls.append(
                f'<w:tbl><w:tblPr><w:tblW w:w="{usable_twips}" w:type="dxa"/>'
                f'<w:tblBorders>'
                f'<w:top w:val="single" w:sz="4" w:space="0" w:color="999999"/>'
                f'<w:left w:val="single" w:sz="4" w:space="0" w:color="999999"/>'
                f'<w:bottom w:val="single" w:sz="4" w:space="0" w:color="999999"/>'
                f'<w:right w:val="single" w:sz="4" w:space="0" w:color="999999"/>'
                f'<w:insideH w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/>'
                f'<w:insideV w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/>'
                f'</w:tblBorders></w:tblPr><w:tblGrid>{grid_xml}</w:tblGrid>{"".join(tr_xmls)}</w:tbl>'
            )
            continue

        # Paragraph
        runs = blk.get("runs") or [{"text": blk.get("text") or ""}]
        r_xmls = []
        for r in runs:
            txt = r.get("text") or ""
            rfont = _xml_esc(r.get("font") or def_font)
            rsz = max(8, min(72, int(r.get("size") or def_size))) * 2
            rpr = f'<w:rPr><w:rFonts w:ascii="{rfont}" w:hAnsi="{rfont}"/><w:sz w:val="{rsz}"/>'
            if r.get("bold"):
                rpr += "<w:b/>"
            if r.get("italic"):
                rpr += "<w:i/>"
            if r.get("underline"):
                rpr += '<w:u w:val="single"/>'
            rpr += "</w:rPr>"
            # Detecta referências de nota de rodapé [1]
            parts = re.split(r"(\[\d+\])", txt)
            for part in parts:
                if not part:
                    continue
                fm = re.fullmatch(r"\[(\d+)\]", part)
                if fm and fm.group(1) in fn_map:
                    r_xmls.append(f'<w:r>{rpr}<w:footnoteReference w:id="{fm.group(1)}"/></w:r>')
                else:
                    r_xmls.append(f'<w:r>{rpr}<w:t xml:space="preserve">{_xml_esc(part)}</w:t></w:r>')
        p_xmls.append(f'<w:p><w:pPr><w:jc w:val="{align}"/></w:pPr>{"".join(r_xmls)}</w:p>')

    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W_NS}" xmlns:r="{R_NS}" xmlns:wp="{WP_NS}" xmlns:a="{A_NS}" xmlns:pic="{PIC_NS}">'
        f'<w:body>{"".join(p_xmls)}'
        f'<w:sectPr><w:headerReference w:type="default" r:id="rId2"/>'
        f'<w:footerReference w:type="default" r:id="rId3"/>'
        f'{_pgsz_xml(cur_orient)}'
        f'<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>'
        '</w:body></w:document>'
    )

    h_align = _jc_val(header.get("align") or "center")
    h_txt = _xml_esc(header.get("text") or "")
    header_xml = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="{W_NS}">'
        f'<w:p><w:pPr><w:jc w:val="{h_align}"/></w:pPr><w:r><w:t xml:space="preserve">{h_txt}</w:t></w:r></w:p></w:hdr>'
    )

    f_align = _jc_val(footer.get("align") or "center")
    f_txt = _xml_esc(footer.get("text") or "")
    pg_field = (
        '<w:r><w:t xml:space="preserve">  Página </w:t></w:r>'
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r>'
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
    ) if footer.get("show_page_num", True) else ""
    footer_xml = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="{W_NS}">'
        f'<w:p><w:pPr><w:jc w:val="{f_align}"/></w:pPr><w:r><w:t xml:space="preserve">{f_txt}</w:t></w:r>{pg_field}</w:p></w:ftr>'
    )

    fn_items = [
        '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>',
        '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>',
    ]
    for fn in footnotes:
        fid = _xml_esc(fn.get("id") or str(fn_counter))
        fn_counter += 1
        ftxt = _xml_esc(fn.get("text") or "")
        fn_items.append(f'<w:footnote w:id="{fid}"><w:p><w:r><w:t xml:space="preserve">{fid}. {ftxt}</w:t></w:r></w:p></w:footnote>')
    footnotes_xml = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="{W_NS}">{"".join(fn_items)}</w:footnotes>'

    styles_xml = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="{W_NS}">'
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/></w:style>'
        '</w:styles>'
    )

    rels_xml = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{REL_NS}">'
        + "".join(f'<Relationship Id="{rid}" Type="{typ}" Target="{tgt}"/>' for rid, typ, tgt in rels)
        + "</Relationships>"
    )
    root_rels = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{REL_NS}">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        '</Relationships>'
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="png" ContentType="image/png"/>'
        '<Default Extension="jpg" ContentType="image/jpeg"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
        '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>'
        '</Types>'
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("word/document.xml", doc_xml)
        zf.writestr("word/styles.xml", styles_xml)
        zf.writestr("word/header1.xml", header_xml)
        zf.writestr("word/footer1.xml", footer_xml)
        zf.writestr("word/footnotes.xml", footnotes_xml)
        zf.writestr("word/_rels/document.xml.rels", rels_xml)
        for mpath, mbytes in media_files.items():
            zf.writestr(mpath, mbytes)
    return buf.getvalue()


# ---------------------------------------------------------------- Exportação PDF 1.4 pura

def _pdf_esc(s):
    b = str(s or "").encode("latin-1", "replace").decode("latin-1")
    return b.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _wrap_text(text, max_chars):
    out = []
    for raw_line in (text or "").splitlines() or [""]:
        words = raw_line.split(" ")
        cur = ""
        for w in words:
            if not cur:
                cur = w
            elif len(cur) + 1 + len(w) <= max_chars:
                cur += " " + w
            else:
                out.append(cur)
                cur = w
        out.append(cur)
    return out


def export_pdf(doc):
    """Gera um PDF 1.4 multi-página em Python puro (cabeçalho, rodapé, numeração, notas e sumário)."""
    base_pw, base_ph = PAGE_SIZES.get(doc.get("page_size") or "A4", PAGE_SIZES["A4"])
    cur_orient = (doc.get("page_orientation") or "portrait").lower()
    pw, ph = (base_ph, base_pw) if cur_orient == "landscape" else (base_pw, base_ph)
    margin = 54
    usable_w = pw - margin * 2
    base_sz = max(9, min(20, int(doc.get("font_size") or 12)))
    header = doc.get("header") or {}
    footer = doc.get("footer") or {}
    blocks = doc.get("blocks") or []
    footnotes = doc.get("footnotes") or []

    pages = [[]]  # lista de linhas de comandos PDF por página
    page_dims = [(pw, ph)]
    y = ph - margin - 24

    def new_page(orient_override=None):
        nonlocal y, pw, ph, usable_w, cur_orient
        if orient_override:
            cur_orient = orient_override.lower()
        pw, ph = (base_ph, base_pw) if cur_orient == "landscape" else (base_pw, base_ph)
        usable_w = pw - margin * 2
        pages.append([])
        page_dims.append((pw, ph))
        y = ph - margin - 24

    for blk in blocks:
        btype = blk.get("type") or "paragraph"
        align = blk.get("align") or "left"
        if btype == "pagebreak":
            new_page()
            continue
        if btype == "sectionbreak":
            new_page(blk.get("orientation") or "portrait")
            continue

        if btype == "toc":
            lines = [("Sumário", 16, True, "left")]
            for hblk in blocks:
                if hblk.get("type") == "heading":
                    lvl = int(hblk.get("level") or 1)
                    lines.append(("  " * (lvl - 1) + (hblk.get("text") or ""), 11, False, "left"))
        elif btype == "heading":
            lvl = max(1, min(3, int(blk.get("level") or 1)))
            sz = {1: 18, 2: 15, 3: 13}[lvl]
            lines = [(ln, sz, True, align) for ln in _wrap_text(blk.get("text") or "", int(usable_w / (sz * 0.52)))]
        elif btype == "image":
            lines = [("[Imagem]", 10, False, align)]
        elif btype == "table":
            t_rows = blk.get("rows") or []
            ncols = max(1, max((len(r) for r in t_rows), default=1))
            col_w = usable_w / ncols
            row_h = max(18, base_sz * 1.6)
            has_hdr = bool(blk.get("header_row"))
            for r_idx, row in enumerate(t_rows):
                if y - row_h < margin + 36:
                    new_page()
                    if has_hdr and r_idx > 0 and t_rows:
                        for c_idx in range(ncols):
                            cx = margin + c_idx * col_w
                            pages[-1].append(f"0.5 w {cx:.1f} {y - row_h:.1f} {col_w:.1f} {row_h:.1f} re S")
                            ctxt = str(t_rows[0][c_idx] if c_idx < len(t_rows[0]) else "")[:max(4, int(col_w / 5.5))]
                            pages[-1].append(f"BT /F2 {max(8, base_sz - 1)} Tf {cx + 4:.1f} {y - row_h + 5:.1f} Td ({_pdf_esc(ctxt)}) Tj ET")
                        y -= row_h
                fref = "/F2" if (has_hdr and r_idx == 0) else "/F1"
                for c_idx in range(ncols):
                    cx = margin + c_idx * col_w
                    pages[-1].append(f"0.5 w {cx:.1f} {y - row_h:.1f} {col_w:.1f} {row_h:.1f} re S")
                    ctxt = str(row[c_idx] if c_idx < len(row) else "")[:max(4, int(col_w / 5.5))]
                    pages[-1].append(f"BT {fref} {max(8, base_sz - 1)} Tf {cx + 4:.1f} {y - row_h + 5:.1f} Td ({_pdf_esc(ctxt)}) Tj ET")
                y -= row_h
            y -= 6
            continue
        else:
            txt = "".join(r.get("text") or "" for r in (blk.get("runs") or [])) or (blk.get("text") or "")
            bold = any(r.get("bold") for r in (blk.get("runs") or []))
            lines = [(ln, base_sz, bold, align) for ln in _wrap_text(txt, int(usable_w / (base_sz * 0.5)))]

        for ln, sz, bold, al in lines:
            lh = sz * 1.45
            if y - lh < margin + 36:
                new_page()
            font_ref = "/F2" if bold else "/F1"
            est_w = len(ln) * sz * 0.48
            if al == "center":
                x = max(margin, (pw - est_w) / 2)
            elif al == "right":
                x = max(margin, pw - margin - est_w)
            else:
                x = margin
            pages[-1].append(f"BT {font_ref} {sz} Tf {x:.1f} {y:.1f} Td ({_pdf_esc(ln)}) Tj ET")
            y -= lh
        y -= 4

    # Notas de rodapé na última página
    if footnotes:
        if y < margin + 30 + len(footnotes) * 14:
            new_page()
        fy = margin + 28 + len(footnotes) * 13
        pages[-1].append(f"0.6 w {margin} {fy + 8:.1f} m {margin + 140} {fy + 8:.1f} l S")
        for fn in footnotes:
            ftxt = f"{fn.get('id')}. {fn.get('text') or ''}"
            pages[-1].append(f"BT /F1 9 Tf {margin} {fy:.1f} Td ({_pdf_esc(ftxt)}) Tj ET")
            fy -= 12

    total_pages = len(pages)
    for idx, cmds in enumerate(pages):
        pg_w, pg_h = page_dims[idx]
        if header.get("text"):
            htxt = _pdf_esc(header["text"])
            cmds.append(f"BT /F1 9 Tf {margin} {pg_h - 34} Td ({htxt}) Tj ET")
        ft_parts = [footer.get("text") or ""]
        if footer.get("show_page_num", True):
            ft_parts.append(f"Página {idx + 1} de {total_pages}")
        ft_txt = _pdf_esc("   |   ".join(p for p in ft_parts if p))
        if ft_txt:
            cmds.append(f"BT /F1 9 Tf {margin} {26} Td ({ft_txt}) Tj ET")

    # Monta PDF 1.4
    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"",  # 2: Pages (preenchido abaixo)
        b"3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj\n",
    ]
    page_ids = []
    for idx, cmds in enumerate(pages):
        pg_w, pg_h = page_dims[idx]
        stream = "\n".join(cmds).encode("latin-1", "replace")
        c_id = len(objs) + 1
        objs.append(f"{c_id} 0 obj << /Length {len(stream)} >> stream\n".encode("ascii") + stream + b"\nendstream endobj\n")
        p_id = len(objs) + 1
        page_ids.append(p_id)
        objs.append(
            f"{p_id} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 {pg_w} {pg_h}] "
            f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {c_id} 0 R >> endobj\n".encode("ascii")
        )
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objs[1] = f"2 0 obj << /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >> endobj\n".encode("ascii")

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii"))
    return bytes(out)


# ---------------------------------------------------------------- Leitura .PDF (para texto contínuo editável)

def _merge_pdf_lines(page_text):
    """Reconstrói parágrafos contínuos a partir de linhas quebradas de PDF (100% offline)."""
    lines = [ln.strip() for ln in (page_text or "").replace("\r", "").splitlines()]
    blocks = []
    buf = ""

    def flush():
        nonlocal buf
        t = buf.strip()
        buf = ""
        if not t:
            return
        if re.match(r"^(cap[ií]tulo|pr[oó]logo|ep[ií]logo|introdu[çc][aã]o)\b", t, re.I) or (len(t) <= 60 and t.isupper() and any(c.isalpha() for c in t)):
            blocks.append({"type": "heading", "level": 2, "align": "center", "text": t})
        else:
            blocks.append({"type": "paragraph", "align": "left", "runs": [{"text": t}]})

    for ln in lines:
        if not ln:
            flush()
            continue
        if re.match(r"^(—|-|•|\d+\.)", ln) or re.match(r"^(cap[ií]tulo|pr[oó]logo|ep[ií]logo)\b", ln, re.I):
            flush()
            buf = ln
            continue
        if not buf:
            buf = ln
        elif buf.endswith(("-", "–")) and len(buf) > 1 and buf[-2].isalpha():
            buf = buf[:-1] + ln
        elif buf.endswith((".", "!", "?", ":", '"', "”")):
            flush()
            buf = ln
        else:
            buf += " " + ln
    flush()
    return blocks


def _cluster_coords(vals, tol=2.5):
    """Agrupa coordenadas próximas e retorna a média de cada cluster ordenado."""
    if not vals:
        return []
    s = sorted(vals)
    clusters = [[s[0]]]
    for v in s[1:]:
        if v - clusters[-1][-1] <= tol:
            clusters[-1].append(v)
        else:
            clusters.append([v])
    return [sum(c) / len(c) for c in clusters]


def _mat_mul(a, b):
    """Multiplica duas matrizes afins 2D (listas de 6 floats)."""
    return [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]


def _extract_pdf_lines_and_spans(page, reader):
    """Extrai spans de texto com (x, y) e segmentos de grade (H/V) de uma página PDF."""
    spans = []

    def visitor(text, cm, tm, font_dict, font_size):
        t = (text or "").replace("\r", "")
        if not t.strip():
            return
        try:
            tx, ty = float(tm[4]), float(tm[5])
            x = float(cm[0]) * tx + float(cm[2]) * ty + float(cm[4])
            y = float(cm[1]) * tx + float(cm[3]) * ty + float(cm[5])
        except Exception:
            x, y = 0.0, 0.0
        fs = float(font_size or 10.0)
        spans.append({"x": x, "y": y, "text": t.strip(), "fs": fs})

    try:
        page.extract_text(visitor_text=visitor)
    except Exception:
        return [], [], []

    h_segs = []
    v_segs = []
    try:
        from pypdf.generic import ContentStream
        cs = ContentStream(page.get_contents(), reader)
        ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
        stack = []
        cur_pt = (0.0, 0.0)

        def xf(px, py):
            return (
                ctm[0] * px + ctm[2] * py + ctm[4],
                ctm[1] * px + ctm[3] * py + ctm[5],
            )

        for operands, op in cs.operations:
            if op == b"q":
                stack.append(list(ctm))
            elif op == b"Q" and stack:
                ctm = stack.pop()
            elif op == b"cm" and len(operands) >= 6:
                m = [float(operands[i]) for i in range(6)]
                ctm = _mat_mul(ctm, m)
            elif op == b"m" and len(operands) >= 2:
                cur_pt = xf(float(operands[0]), float(operands[1]))
            elif op == b"l" and len(operands) >= 2:
                nx, ny = xf(float(operands[0]), float(operands[1]))
                x0, y0 = cur_pt
                if abs(ny - y0) <= 1.5 and abs(nx - x0) >= 8.0:
                    h_segs.append(((y0 + ny) / 2.0, min(x0, nx), max(x0, nx)))
                elif abs(nx - x0) <= 1.5 and abs(ny - y0) >= 8.0:
                    v_segs.append(((x0 + nx) / 2.0, min(y0, ny), max(y0, ny)))
                cur_pt = (nx, ny)
            elif op == b"re" and len(operands) >= 4:
                rx, ry, rw, rh = [float(operands[i]) for i in range(4)]
                p1 = xf(rx, ry)
                p2 = xf(rx + rw, ry + rh)
                x0, x1 = min(p1[0], p2[0]), max(p1[0], p2[0])
                y0, y1 = min(p1[1], p2[1]), max(p1[1], p2[1])
                if (x1 - x0) >= 8.0 and (y1 - y0) >= 4.0:
                    h_segs.append((y0, x0, x1))
                    h_segs.append((y1, x0, x1))
                    v_segs.append((x0, y0, y1))
                    v_segs.append((x1, y0, y1))
                elif (x1 - x0) >= 8.0 and (y1 - y0) < 4.0:
                    h_segs.append(((y0 + y1) / 2.0, x0, x1))
                elif (y1 - y0) >= 8.0 and (x1 - x0) < 4.0:
                    v_segs.append(((x0 + x1) / 2.0, y0, y1))
    except Exception:
        pass

    return spans, h_segs, v_segs


def _join_cell_spans(cell_spans):
    """Ordena spans dentro de uma célula por Y descendente e X ascendente."""
    if not cell_spans:
        return ""
    ordered = sorted(cell_spans, key=lambda s: (-round(s["y"] / 2.5), s["x"]))
    lines = []
    cur_y = ordered[0]["y"]
    cur_line = [ordered[0]["text"]]
    for sp in ordered[1:]:
        if abs(sp["y"] - cur_y) <= 3.0:
            cur_line.append(sp["text"])
        else:
            lines.append(" ".join(cur_line))
            cur_y = sp["y"]
            cur_line = [sp["text"]]
    lines.append(" ".join(cur_line))
    return " ".join(ln.strip() for ln in lines if ln.strip())


def _extract_bordered_table(spans, h_segs, v_segs):
    """Se houver grade desenhada (linhas H e V), extrai tabela com linhas/colunas exatas."""
    if len(h_segs) < 3 or len(v_segs) < 3:
        return None
    y_lines = sorted(_cluster_coords([s[0] for s in h_segs], tol=2.5), reverse=True)
    x_lines = sorted(_cluster_coords([s[0] for s in v_segs], tol=2.5))
    if len(y_lines) < 3 or len(x_lines) < 3:
        return None

    gx0, gx1 = x_lines[0] - 3.0, x_lines[-1] + 3.0
    gy_top, gy_bot = y_lines[0] + 3.0, y_lines[-1] - 3.0

    inside = [s for s in spans if gx0 <= s["x"] <= gx1 and gy_bot <= s["y"] <= gy_top]
    if len(inside) < 2:
        return None

    nrows = len(y_lines) - 1
    ncols = len(x_lines) - 1
    grid = [[[] for _ in range(ncols)] for _ in range(nrows)]

    for sp in inside:
        cx = sp["x"]
        cy = sp["y"]
        c_idx = ncols - 1
        for c in range(ncols):
            if cx <= x_lines[c + 1] + 1.5:
                c_idx = c
                break
        r_idx = nrows - 1
        for r in range(nrows):
            if cy >= y_lines[r + 1] - 1.5:
                r_idx = r
                break
        grid[r_idx][c_idx].append(sp)

    rows = [[_join_cell_spans(cell) for cell in row] for row in grid]
    rows = [r for r in rows if any(cell.strip() for cell in r)]
    if len(rows) < 2:
        return None

    above = [s for s in spans if s["y"] > gy_top]
    below = [s for s in spans if s["y"] < gy_bot]
    return {"type": "table", "rows": rows, "header_row": True}, above, below


def _spans_to_blocks_with_tables(spans):
    """Agrupa spans por linha Y e detecta tabelas sem bordas por alinhamento de colunas."""
    if not spans:
        return []
    ordered = sorted(spans, key=lambda s: (-round(s["y"] / 3.0), s["x"]))
    vis_rows = []
    for sp in ordered:
        if not vis_rows or abs(sp["y"] - vis_rows[-1]["y"]) > 3.2:
            vis_rows.append({"y": sp["y"], "spans": [sp]})
        else:
            vis_rows[-1]["spans"].append(sp)

    # Dentro de cada linha visual, agrupa spans próximos em segmentos de coluna
    row_cols = []
    for vr in vis_rows:
        row_sp = sorted(vr["spans"], key=lambda s: s["x"])
        segs = []
        for sp in row_sp:
            if not segs:
                segs.append({"x": sp["x"], "end": sp["x"] + max(6.0, len(sp["text"]) * sp["fs"] * 0.48), "text": sp["text"]})
            else:
                gap = sp["x"] - segs[-1]["end"]
                if gap > 14.0:
                    segs.append({"x": sp["x"], "end": sp["x"] + max(6.0, len(sp["text"]) * sp["fs"] * 0.48), "text": sp["text"]})
                else:
                    segs[-1]["text"] += " " + sp["text"]
                    segs[-1]["end"] = max(segs[-1]["end"], sp["x"] + max(6.0, len(sp["text"]) * sp["fs"] * 0.48))
        row_cols.append(segs)

    blocks = []
    text_buf = []

    def flush_text():
        if text_buf:
            blocks.extend(_merge_pdf_lines("\n".join(text_buf)))
            text_buf.clear()

    i = 0
    while i < len(row_cols):
        if len(row_cols[i]) >= 2:
            j = i + 1
            while j < len(row_cols) and len(row_cols[j]) >= 2:
                j += 1
            if j - i >= 2:
                col_xs = _cluster_coords([seg["x"] for r in row_cols[i:j] for seg in r], tol=14.0)
                if len(col_xs) >= 2:
                    flush_text()
                    t_rows = []
                    for r in row_cols[i:j]:
                        cells = [""] * len(col_xs)
                        for seg in r:
                            c_idx = min(range(len(col_xs)), key=lambda k: abs(col_xs[k] - seg["x"]))
                            cells[c_idx] = (cells[c_idx] + " " + seg["text"]).strip() if cells[c_idx] else seg["text"].strip()
                        t_rows.append(cells)
                    blocks.append({"type": "table", "rows": t_rows, "header_row": True})
                    i = j
                    continue
        text_buf.append(" ".join(seg["text"] for seg in row_cols[i]))
        i += 1

    flush_text()
    return blocks


def read_pdf(raw_bytes):
    """Extrai texto e tabelas (linhas e colunas) de um PDF página a página."""
    try:
        from pypdf import PdfReader
    except ImportError as e:
        raise RuntimeError("Biblioteca pypdf não encontrada neste Python.") from e

    reader = PdfReader(io.BytesIO(raw_bytes))
    blocks = []
    first_orient = "portrait"
    for idx, page in enumerate(reader.pages):
        try:
            pw = float(page.mediabox.width)
            ph = float(page.mediabox.height)
            p_orient = "landscape" if pw > ph else "portrait"
        except Exception:
            p_orient = "portrait"
        if idx == 0:
            first_orient = p_orient
        elif p_orient != first_orient and idx > 0:
            blocks.append({"type": "sectionbreak", "orientation": p_orient})
            first_orient = p_orient
        elif idx > 0:
            blocks.append({"type": "pagebreak"})

        spans, h_segs, v_segs = _extract_pdf_lines_and_spans(page, reader)
        p_blocks = []
        bordered = _extract_bordered_table(spans, h_segs, v_segs) if spans else None
        if bordered:
            tbl_blk, above, below = bordered
            p_blocks.extend(_spans_to_blocks_with_tables(above))
            p_blocks.append(tbl_blk)
            p_blocks.extend(_spans_to_blocks_with_tables(below))
        elif spans:
            p_blocks = _spans_to_blocks_with_tables(spans)
        else:
            txt = page.extract_text() or ""
            p_blocks = _merge_pdf_lines(txt)

        if p_blocks:
            blocks.extend(p_blocks)
        else:
            blocks.append({"type": "paragraph", "align": "left", "runs": [{"text": ""}]})

    doc_orient = "portrait"
    try:
        if reader.pages:
            pw0 = float(reader.pages[0].mediabox.width)
            ph0 = float(reader.pages[0].mediabox.height)
            if pw0 > ph0:
                doc_orient = "landscape"
    except Exception:
        pass

    return {
        "page_size": "A4",
        "page_orientation": doc_orient,
        "font_family": "Georgia",
        "font_size": 12,
        "header": {"text": "", "align": "center"},
        "footer": {"text": "", "align": "center", "show_page_num": True},
        "blocks": blocks or [{"type": "paragraph", "align": "left", "runs": [{"text": ""}]}],
        "footnotes": [],
        "page_count": len(reader.pages),
    }

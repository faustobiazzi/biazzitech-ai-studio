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

# ---------------------------------------------------------------- Codificação de texto puro
# .txt/.md antigos do Windows vêm em cp1252 (acentos viram � se lidos como
# UTF-8 com replace). Detectamos BOM/UTF-16/UTF-8 e caímos para cp1252;
# ao salvar de volta, a codificação original é preservada.
_BOMS = ((b"\xff\xfe\x00\x00", "utf-32-le"), (b"\x00\x00\xfe\xff", "utf-32-be"),
         (b"\xef\xbb\xbf", "utf-8-sig"), (b"\xff\xfe", "utf-16-le"),
         (b"\xfe\xff", "utf-16-be"))


def decode_text_bytes(raw):
    """(texto, codificação) detectando BOM, UTF-16 sem BOM, UTF-8 e cp1252."""
    raw = raw or b""
    for bom, enc in _BOMS:
        if raw.startswith(bom):
            return raw[len(bom):].decode(enc, "replace"), enc
    # UTF-16 sem BOM: muitos NULs de um lado só
    if len(raw) >= 4:
        sample = raw[:4096]
        even_nuls = sample[0::2].count(0)
        odd_nuls = sample[1::2].count(0)
        pairs = max(1, len(sample) // 2)
        if odd_nuls > pairs * 0.3 and even_nuls < pairs * 0.05:
            return raw.decode("utf-16-le", "replace"), "utf-16-le"
        if even_nuls > pairs * 0.3 and odd_nuls < pairs * 0.05:
            return raw.decode("utf-16-be", "replace"), "utf-16-be"
    try:
        return raw.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        return raw.decode("cp1252", "replace"), "cp1252"


def encode_text_bytes(text, encoding):
    """Codifica preservando a codificação detectada (com BOM quando havia)."""
    enc = (encoding or "utf-8").lower()
    if enc in ("utf-8-sig", "utf-16-le", "utf-16-be", "utf-32-le", "utf-32-be"):
        bom = next(b for b, e in _BOMS if e == enc)
        codec = "utf-8" if enc == "utf-8-sig" else enc
        return bom + (text or "").encode(codec, "replace")
    if enc in ("cp1252", "latin-1", "latin1", "iso-8859-1"):
        return (text or "").encode("cp1252", "replace")
    return (text or "").encode("utf-8")


def text_to_doc(text, name=""):
    """Texto puro -> modelo de blocos do editor (títulos # do markdown)."""
    blocks = []
    for ln in (text or "").splitlines():
        m = re.match(r"^(#{1,3})\s+(.*)$", ln)
        if m:
            blocks.append({"type": f"h{len(m.group(1))}",
                           "runs": [{"text": m.group(2)}]})
        else:
            blocks.append({"type": "p", "runs": [{"text": ln}]})
    if not blocks:
        blocks = [{"type": "p", "runs": [{"text": ""}]}]
    return {"title": os.path.splitext(name)[0], "blocks": blocks,
            "style": {"font": "Georgia", "size": 12, "line_height": 1.6,
                      "margin_mm": 25},
            "header": "", "footer": "", "page_numbers": True}


def doc_to_text(doc):
    """Modelo de blocos -> texto puro (títulos voltam com #)."""
    lines = []
    for b in (doc or {}).get("blocks") or []:
        if not isinstance(b, dict):
            continue
        t = b.get("type")
        if t in ("pagebreak", "sectionbreak"):
            lines.append("")
            continue
        txt = "".join(str(r.get("text") or "") for r in b.get("runs") or []
                      if isinstance(r, dict))
        if t in ("h1", "h2", "h3"):
            txt = "#" * int(t[1]) + " " + txt
        lines.append(txt)
    return "\n".join(lines) + ("\n" if lines else "")


PAGE_SIZES = {
    "A4": (595, 842),      # pontos (72 dpi): 210x297mm
    "A5": (420, 595),      # 148x210mm
    "Letter": (612, 792),  # 8.5x11in
    "A3": (842, 1191),     # pontos (72 dpi): 297x420mm
    "Oficio": (612, 935),  # pontos (72 dpi): 216x330mm
}

# ---------------------------------------------------------------- Presets de papel (mm é o mestre; px = mm/25.4 x DPI)
# Retrato, em milímetros. Sem offset: a origem é o corte (trim).
PAPER_PRESETS = {
    "A3": (297, 420),
    "A4": (210, 297),
    "A5": (148, 210),
    "Oficio": (216, 330),
}
DPI_OPTIONS = (72, 150, 300)
WORK_DPI_DEFAULT = 150
BLEED_MM_DEFAULT = 3
BLEED_MM_OPTIONS = (3, 5)
# Teto de canvas do editor de imagens (px, no maior lado).
CANVAS_MAX_PX = 4096
# Caixa de Desenho: recuo do texto/balões a partir da linha de corte.
SAFE_MARGIN_MM = 10
# Área de numeração ("Página X de Y", só o miolo): ~30x10 mm, base 5 mm acima do corte inferior.
NUMBERING_W_MM = 30
NUMBERING_H_MM = 10
NUMBERING_BOTTOM_MM = 5


def mm_to_px(mm, dpi):
    """mm -> px inteiros (round(mm / 25.4 * dpi))."""
    return int(round(float(mm) / 25.4 * float(dpi)))


def paper_px(paper, dpi):
    """(largura, altura) em px de um preset de papel em retrato."""
    w_mm, h_mm = PAPER_PRESETS[paper]
    return mm_to_px(w_mm, dpi), mm_to_px(h_mm, dpi)


def paper_points(paper):
    """(largura, altura) em pontos (72 dpi) de um preset de papel em retrato."""
    w_mm, h_mm = PAPER_PRESETS[paper]
    return mm_to_px(w_mm, 72), mm_to_px(h_mm, 72)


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


# ------------------------------------------------------------------ .btdoc
# Projeto de documento do Studio: um .zip comum. Qualquer ferramenta de zip extrai o
# documento.docx (Word/LibreOffice) e o documento.txt; a capa e a contracapa ficam como
# projetos .btpic editáveis + .png prontos; as notas do Lore (antes no .studio.json) vão juntas.
BTDOC_FORMAT = "biazzitech-doc"
BTDOC_VERSION = 1
BTDOC_MAX_MEMBER = 900 * 1024 * 1024
_COVER_FILES = {"front": "capa", "back": "contracapa"}


def _clean_notes(notes):
    n = notes if isinstance(notes, dict) else {}
    return {
        "universe_id": n.get("universe_id") or "",
        "work_id": n.get("work_id") or "",
        "priority_refs": n.get("priority_refs") if isinstance(n.get("priority_refs"), list) else [],
        "refs": n.get("refs") if isinstance(n.get("refs"), list) else [],
    }


def doc_plain_text(doc):
    """Texto puro do documento (títulos, parágrafos e tabelas), para o documento.txt."""
    out = []
    for b in (doc or {}).get("blocks") or []:
        t = b.get("type")
        if t == "heading":
            out.append((b.get("text") or "").strip())
            out.append("")
        elif t == "paragraph":
            out.append("".join(r.get("text", "") for r in b.get("runs") or []))
        elif t == "table":
            for row in b.get("rows") or []:
                out.append("\t".join(str(c if not isinstance(c, dict) else c.get("text", "")) for c in row))
            out.append("")
        elif t in ("pagebreak", "sectionbreak"):
            out.append("\f")
    return "\n".join(out).strip() + "\n"


def _data_url_bytes(url):
    m = re.match(r"^data:[^;,]*;base64,(.*)$", str(url or ""), re.S)
    return base64.b64decode(m.group(1)) if m else b""


def is_btdoc(raw):
    if not raw or raw[:2] != b"PK":
        return False
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            if "manifest.json" not in z.namelist():
                return False
            return json.loads(z.read("manifest.json").decode("utf-8")).get("format") == BTDOC_FORMAT
    except Exception:
        return False


def write_btdoc(doc, notes=None, covers=None, meta=None):
    """Monta o .btdoc (bytes). covers = {"front": {"btpic": {...}, "png": "data:..."}, "back": ..., "options": {...}}."""
    covers = covers if isinstance(covers, dict) else {}
    meta = meta if isinstance(meta, dict) else {}
    docx_bytes = write_docx(doc)
    manifest = {
        "format": BTDOC_FORMAT,
        "version": BTDOC_VERSION,
        "title": str(meta.get("title") or ""),
        "app_version": str(meta.get("app_version") or ""),
        "saved_at": time.time(),
        "document": "documento.docx",
        "text": "documento.txt",
        "covers": {},
        "cover_options": covers.get("options") if isinstance(covers.get("options"), dict) else {},
        "editor": meta.get("editor") if isinstance(meta.get("editor"), dict) else {},
    }
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("documento.docx", docx_bytes, compress_type=zipfile.ZIP_STORED)  # já é zip
        z.writestr("documento.txt", doc_plain_text(doc).encode("utf-8"))
        z.writestr("notas.json", json.dumps(_clean_notes(notes), ensure_ascii=False, indent=2).encode("utf-8"))
        for key, base in _COVER_FILES.items():
            c = covers.get(key)
            if not isinstance(c, dict):
                continue
            entry = {}
            bt = c.get("btpic")
            if bt:
                z.writestr(base + ".btpic", (bt if isinstance(bt, str) else json.dumps(bt)).encode("utf-8"))
                entry["btpic"] = base + ".btpic"
            png = _data_url_bytes(c.get("png"))
            if png:
                z.writestr(base + ".png", png, compress_type=zipfile.ZIP_STORED)
                entry["png"] = base + ".png"
            if entry:
                manifest["covers"][key] = entry
        z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
    return buf.getvalue()


def read_btdoc(raw):
    """Abre um .btdoc: {"doc", "notes", "covers", "manifest"}."""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        infos = {i.filename: i for i in z.infolist()}

        def rd(name):
            i = infos.get(name)
            if i is None:
                return None
            if i.file_size > BTDOC_MAX_MEMBER:
                raise ValueError("Parte grande demais no .btdoc: " + name)
            return z.read(i)

        mf = json.loads((rd("manifest.json") or b"{}").decode("utf-8"))
        if mf.get("format") != BTDOC_FORMAT:
            raise ValueError("Não é um projeto .btdoc do BiazziTech Studio.")
        docx = rd(str(mf.get("document") or "documento.docx"))
        if not docx:
            raise ValueError("O .btdoc não tem o documento.docx.")
        doc = read_docx(docx)
        try:
            notes = _clean_notes(json.loads((rd("notas.json") or b"{}").decode("utf-8")))
        except ValueError:
            notes = _clean_notes({})
        covers = {"options": mf.get("cover_options") if isinstance(mf.get("cover_options"), dict) else {}}
        for key, entry in (mf.get("covers") or {}).items():
            if key not in _COVER_FILES or not isinstance(entry, dict):
                continue
            c = {}
            bt = rd(str(entry.get("btpic") or ""))
            if bt:
                try:
                    c["btpic"] = json.loads(bt.decode("utf-8"))
                except ValueError:
                    pass
            png = rd(str(entry.get("png") or ""))
            if png:
                c["png"] = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
            if c:
                covers[key] = c
    return {"doc": doc, "notes": notes, "covers": covers, "manifest": mf}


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


_ANCHOR_INSTR = re.compile(r'HYPERLINK\s+\\l\s+"?([^"\s]+)"?|PAGEREF\s+([^\s\\]+)')


def _p_anchor(p_el):
    """Destino interno de um parágrafo-link (item de sumário): w:hyperlink w:anchor ou campo
    HYPERLINK \\l "_Toc…" / PAGEREF _Toc… (é assim que o Word grava o sumário)."""
    for h in p_el.iter(_qn(W_NS, "hyperlink")):
        a = h.get(_qn(W_NS, "anchor"))
        if a:
            return a
    instr = " ".join(t.text or "" for t in p_el.iter(_qn(W_NS, "instrText")))
    for fs in p_el.iter(_qn(W_NS, "fldSimple")):
        instr += " " + (fs.get(_qn(W_NS, "instr")) or "")
    m = _ANCHOR_INSTR.search(instr)
    return (m.group(1) or m.group(2)) if m else ""


def _p_bookmarks(p_el):
    names = []
    for b in p_el.iter(_qn(W_NS, "bookmarkStart")):
        n = b.get(_qn(W_NS, "name")) or ""
        if n and n != "_GoBack" and n not in names:
            names.append(n)
    return names[:8]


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
                    t_cells = {}
                    t_border = {}
                    has_hdr = False
                    _tpr = p.find(_qn(W_NS, "tblPr"))
                    _tb = _tpr.find(_qn(W_NS, "tblBorders")) if _tpr is not None else None
                    if _tb is not None:
                        for _tag, _key in (("top", "top"), ("bottom", "bottom"), ("left", "left"), ("start", "left"),
                                           ("right", "right"), ("end", "right"), ("insideH", "inner_h"), ("insideV", "inner_v")):
                            _e = _tb.find(_qn(W_NS, _tag))
                            if _e is None:
                                continue
                            _v = _e.get(_qn(W_NS, "val")) or "single"
                            t_border[_key] = "none" if _v in ("nil", "none") else (_v if _v in _TBL_LINE_W else "single")
                            _col = _e.get(_qn(W_NS, "color")) or ""
                            if re.fullmatch(r"[0-9A-Fa-f]{6}", _col):
                                t_border["inner_color" if _key.startswith("inner") else "color"] = "#" + _col.lower()
                            _sz = _e.get(_qn(W_NS, "sz")) or ""
                            if _sz.isdigit() and _key == "top":
                                t_border["width"] = max(0.25, min(6.0, int(_sz) / 8))
                    for r_idx, tr in enumerate(p.findall(_qn(W_NS, "tr"))):
                        tr_pr = tr.find(_qn(W_NS, "trPr"))
                        if r_idx == 0 and tr_pr is not None and tr_pr.find(_qn(W_NS, "tblHeader")) is not None:
                            has_hdr = True
                        row_cells = []
                        for tc in tr.findall(_qn(W_NS, "tc")):
                            _tcp = tc.find(_qn(W_NS, "tcPr"))
                            _shd = _tcp.find(_qn(W_NS, "shd")) if _tcp is not None else None
                            _fill = (_shd.get(_qn(W_NS, "fill")) or "") if _shd is not None else ""
                            if re.fullmatch(r"[0-9A-Fa-f]{6}", _fill) and _fill.upper() != "FFFFFF":
                                t_cells[f"{len(t_rows)},{len(row_cells)}"] = {"bg": "#" + _fill.lower()}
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
                        t_blk = {"type": "table", "rows": t_rows, "header_row": has_hdr}
                        if t_border:
                            t_blk["border"] = t_border
                        if has_hdr and t_rows:
                            # fundo do cabeçalho vira header_bg (não fica repetido célula a célula)
                            _h = {t_cells.get(f"0,{i}", {}).get("bg") for i in range(len(t_rows[0]))}
                            if len(_h) == 1 and None not in _h:
                                t_blk["header_bg"] = _h.pop()
                                for i in range(len(t_rows[0])):
                                    t_cells.pop(f"0,{i}", None)
                        if t_cells:
                            t_blk["cells"] = t_cells
                        blocks.append(t_blk)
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
                p_bms = _p_bookmarks(p)
                if re.match(r"^(heading|t[ií]?tulo)\s*[123]", style_val):
                    m = re.search(r"([123])", style_val)
                    lvl = int(m.group(1)) if m else 1
                    h_blk = {"type": "heading", "level": lvl, "align": align, "text": text}
                    if p_bms:
                        h_blk["bookmarks"] = p_bms
                    blocks.append(h_blk)
                elif re.match(r"^(sum[aá]?rio|toc)\s*[123]?", style_val):
                    m = re.search(r"([123])", style_val)
                    tlvl = int(m.group(1)) if m else 1
                    t_blk = {"type": "paragraph", "align": align, "toc_level": tlvl, "runs": runs}
                    anchor = _p_anchor(p)
                    if anchor:
                        t_blk["link_anchor"] = anchor
                    blocks.append(t_blk)
                elif text:
                    p_blk = {"type": "paragraph", "align": align, "runs": runs}
                    if p_bms:
                        p_blk["bookmarks"] = p_bms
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

_TBL_LINE_W = {"single": "single", "dashed": "dashed", "dotted": "dotted", "double": "double"}
_TBL_BORDER_DEF = {"top": "single", "bottom": "single", "left": "single", "right": "single",
                   "inner_h": "single", "inner_v": "single", "color": "#999999", "inner_color": "#999999", "width": 0.75}


def _hex6(c, default="999999"):
    c = str(c or "").strip().lstrip("#")
    return c.upper() if re.fullmatch(r"[0-9A-Fa-f]{6}", c) else default


def _tbl_border(blk):
    b = dict(_TBL_BORDER_DEF)
    b.update({k: v for k, v in (blk.get("border") or {}).items() if k in _TBL_BORDER_DEF})
    try:
        b["width"] = max(0.25, min(12.0, float(b["width"])))
    except (TypeError, ValueError):
        b["width"] = 0.75
    return b


def _tbl_fill(blk, cs, r_idx):
    if cs.get("bg"):
        return cs["bg"]
    if blk.get("header_row") and r_idx == 0:
        return blk["header_bg"] if "header_bg" in blk else "#efefef"
    if blk.get("stripe") and (r_idx - (1 if blk.get("header_row") else 0)) % 2 == 1:
        return blk["stripe"]
    return ""


def _xml_esc(s):
    return html.escape(str(s or ""), quote=True)


def _jc_val(align):
    return "both" if align == "justify" else (align if align in ("left", "center", "right") else "left")


def _bookmark_xml(names, counter):
    """(abre, fecha) de marcadores do Word; counter é uma lista [próximo id] compartilhada no documento."""
    opens, closes = [], []
    for n in (names or [])[:8]:
        n = re.sub(r"[^\w.\-]", "", str(n or ""))[:40]
        if not n:
            continue
        bid = counter[0]
        counter[0] += 1
        opens.append(f'<w:bookmarkStart w:id="{bid}" w:name="{n}"/>')
        closes.append(f'<w:bookmarkEnd w:id="{bid}"/>')
    return "".join(opens), "".join(reversed(closes))


def write_docx(doc):
    """Gera bytes de um .docx válido a partir do modelo JSON (ignorando marcações de referência)."""
    blocks = doc.get("blocks") or []
    bm_counter = [100]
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
            bm_open, bm_close = _bookmark_xml(blk.get("bookmarks"), bm_counter)
            p_xmls.append(
                f'<w:p><w:pPr><w:pStyle w:val="Heading{lvl}"/><w:jc w:val="{align}"/></w:pPr>{bm_open}'
                f'<w:r><w:rPr><w:rFonts w:ascii="{_xml_esc(def_font)}" w:hAnsi="{_xml_esc(def_font)}"/><w:b/><w:sz w:val="{sz_map[lvl]}"/></w:rPr>'
                f'<w:t xml:space="preserve">{txt}</w:t></w:r>{bm_close}</w:p>'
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
                    f'{wrap_xml}<wp:docPr id="{next_rid}" name="{mname}" descr="{_xml_esc(blk.get("alt") or "")}"/>{graphic_xml}</wp:anchor>'
                )
            else:
                drawing_inner = f'<wp:inline><wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{next_rid}" name="{mname}" descr="{_xml_esc(blk.get("alt") or "")}"/>{graphic_xml}</wp:inline>'
            p_xmls.append(f'<w:p><w:pPr><w:jc w:val="{align}"/></w:pPr><w:r><w:drawing>{drawing_inner}</w:drawing></w:r></w:p>')
            continue

        if btype == "table":
            t_rows = blk.get("rows") or [[""]]
            ncols = max(1, max(len(r) for r in t_rows))
            has_hdr = bool(blk.get("header_row"))
            cur_pw_pt = max(psize) if cur_orient == "landscape" else min(psize)
            usable_twips = max(2000, (cur_pw_pt - 144) * 20)
            try:
                wpct = max(20, min(100, int(blk.get("width_pct") or 100)))
            except (TypeError, ValueError):
                wpct = 100
            tbl_twips = max(1000, usable_twips * wpct // 100)
            col_w = max(360, tbl_twips // ncols)
            grid_xml = "".join(f'<w:gridCol w:w="{col_w}"/>' for _ in range(ncols))
            bd = _tbl_border(blk)
            cells = blk.get("cells") or {}
            sz8 = max(2, min(96, int(round(bd["width"] * 8))))

            def _bx(tag, st, col):
                val = _TBL_LINE_W.get(st)
                if not val:
                    return f'<w:{tag} w:val="nil"/>'
                return f'<w:{tag} w:val="{val}" w:sz="{sz8}" w:space="0" w:color="{_hex6(col)}"/>'
            tr_xmls = []
            for r_idx, row in enumerate(t_rows):
                tc_xmls = []
                for c_idx in range(ncols):
                    cs = cells.get(f"{r_idx},{c_idx}") or {}
                    cell_txt = _xml_esc(str(row[c_idx]) if c_idx < len(row) else "")
                    fill = _tbl_fill(blk, cs, r_idx)
                    shd_xml = f'<w:shd w:val="clear" w:color="auto" w:fill="{_hex6(fill, "FFFFFF")}"/>' if fill else ""
                    va = {"middle": "center", "bottom": "bottom"}.get(cs.get("valign") or "")
                    va_xml = f'<w:vAlign w:val="{va}"/>' if va else ""
                    bold = cs["bold"] if "bold" in cs else (has_hdr and r_idx == 0)
                    rpr = ("<w:b/>" if bold else "") + ("<w:i/>" if cs.get("italic") else "")
                    if cs.get("color"):
                        rpr += f'<w:color w:val="{_hex6(cs["color"], "000000")}"/>'
                    jc_xml = f'<w:pPr><w:jc w:val="{_jc_val(cs["align"])}"/></w:pPr>' if cs.get("align") else ""
                    tc_xmls.append(
                        f'<w:tc><w:tcPr><w:tcW w:w="{col_w}" w:type="dxa"/>{shd_xml}{va_xml}</w:tcPr>'
                        f'<w:p>{jc_xml}<w:r><w:rPr>{rpr}</w:rPr><w:t xml:space="preserve">{cell_txt}</w:t></w:r></w:p></w:tc>'
                    )
                tr_pr = "<w:trPr><w:tblHeader/></w:trPr>" if (has_hdr and r_idx == 0) else ""
                tr_xmls.append(f'<w:tr>{tr_pr}{"".join(tc_xmls)}</w:tr>')
            t_al = blk.get("tbl_align")
            tjc = f'<w:jc w:val="{"center" if t_al == "center" else "right"}"/>' if t_al in ("center", "right") else ""
            mar = ""
            if blk.get("pad") is not None:
                try:
                    pt = max(0, min(40, int(blk.get("pad")))) * 15
                    mar = (f'<w:tblCellMar><w:top w:w="{pt // 2}" w:type="dxa"/><w:left w:w="{pt + 30}" w:type="dxa"/>'
                           f'<w:bottom w:w="{pt // 2}" w:type="dxa"/><w:right w:w="{pt + 30}" w:type="dxa"/></w:tblCellMar>')
                except (TypeError, ValueError):
                    mar = ""
            p_xmls.append(
                f'<w:tbl><w:tblPr><w:tblW w:w="{tbl_twips}" w:type="dxa"/>{tjc}'
                f'<w:tblBorders>'
                f'{_bx("top", bd["top"], bd["color"])}{_bx("left", bd["left"], bd["color"])}'
                f'{_bx("bottom", bd["bottom"], bd["color"])}{_bx("right", bd["right"], bd["color"])}'
                f'{_bx("insideH", bd["inner_h"], bd["inner_color"])}{_bx("insideV", bd["inner_v"], bd["inner_color"])}'
                f'</w:tblBorders>{mar}</w:tblPr><w:tblGrid>{grid_xml}</w:tblGrid>{"".join(tr_xmls)}</w:tbl>'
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
        body_xml = "".join(r_xmls)
        p_style = ""
        if blk.get("toc_level"):
            p_style = f'<w:pStyle w:val="TOC{max(1, min(3, int(blk.get("toc_level") or 1)))}"/>'
            anchor = re.sub(r"[^\w.\-]", "", str(blk.get("link_anchor") or ""))[:40]
            if anchor:
                body_xml = f'<w:hyperlink w:anchor="{anchor}" w:history="1">{body_xml}</w:hyperlink>'
        bm_open, bm_close = _bookmark_xml(blk.get("bookmarks"), bm_counter)
        p_xmls.append(f'<w:p><w:pPr>{p_style}<w:jc w:val="{align}"/></w:pPr>{bm_open}{body_xml}{bm_close}</w:p>')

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
    # WinAnsi (cp1252): mantém acentos, travessão, aspas curvas e reticências
    b = str(s or "").encode("cp1252", "replace").decode("cp1252")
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


def export_pdf(doc, opts=None):
    """Gera um PDF 1.4 multi-página em Python puro (cabeçalho, rodapé, numeração, notas e sumário).

    opts (todas opcionais): layout normal|booklet|nup2, sheet A4|A3|Letter|double, gutter_mm,
    fold_marks, pages ("1-3,5"), compress none|fast|max, grayscale, bookmarks, open_two,
    title/author/subject/keywords.
    """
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
    heading_marks = []  # (título, nível, índice da página, y) para os marcadores do PDF
    pending_mark = None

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
            if (blk.get("text") or "").strip():
                pending_mark = ((blk.get("text") or "").strip()[:120], lvl)
            lines = [(ln, sz, True, align) for ln in _wrap_text(blk.get("text") or "", int(usable_w / (sz * 0.52)))]
        elif btype == "image":
            lines = [("[Imagem]", 10, False, align)]
        elif btype == "table":
            t_rows = blk.get("rows") or []
            ncols = max(1, max((len(r) for r in t_rows), default=1))
            try:
                wpct = max(20, min(100, int(blk.get("width_pct") or 100)))
            except (TypeError, ValueError):
                wpct = 100
            tbl_w = usable_w * wpct / 100
            t_al = blk.get("tbl_align")
            x0 = margin + ((usable_w - tbl_w) / 2 if t_al == "center" else (usable_w - tbl_w if t_al == "right" else 0))
            col_w = tbl_w / ncols
            row_h = max(18, base_sz * 1.6)
            has_hdr = bool(blk.get("header_row"))
            bd = _tbl_border(blk)
            cells = blk.get("cells") or {}
            n_rows = len(t_rows)
            fsz = max(8, base_sz - 1)

            def _rgb(hx):
                h = _hex6(hx, "000000")
                return " ".join(f"{int(h[i:i + 2], 16) / 255:.3f}" for i in (0, 2, 4))

            def _draw_row(row, r_idx, top_y, first, last):
                ops = pages[-1]
                by = top_y - row_h
                for c_idx in range(ncols):
                    cs = cells.get(f"{r_idx},{c_idx}") or {}
                    cx = x0 + c_idx * col_w
                    fill = _tbl_fill(blk, cs, r_idx)
                    if fill:
                        ops.append(f"{_rgb(fill)} rg {cx:.1f} {by:.1f} {col_w:.1f} {row_h:.1f} re f 0 g")
                    sides = (
                        (bd["top"] if first else bd["inner_h"], bd["color"] if first else bd["inner_color"], cx, top_y, cx + col_w, top_y),
                        (bd["bottom"] if last else bd["inner_h"], bd["color"] if last else bd["inner_color"], cx, by, cx + col_w, by),
                        (bd["left"] if c_idx == 0 else bd["inner_v"], bd["color"] if c_idx == 0 else bd["inner_color"], cx, by, cx, top_y),
                        (bd["right"] if c_idx == ncols - 1 else bd["inner_v"], bd["color"] if c_idx == ncols - 1 else bd["inner_color"], cx + col_w, by, cx + col_w, top_y),
                    )
                    for st, col, x1, y1, x2, y2 in sides:
                        if st not in _TBL_LINE_W:
                            continue
                        dash = {"dashed": "[3 2] 0 d ", "dotted": "[1 1.5] 0 d "}.get(st, "")
                        lw = bd["width"] * (1.6 if st == "double" else 1)
                        ops.append(f"{lw:.2f} w {_rgb(col)} RG {dash}{x1:.1f} {y1:.1f} m {x2:.1f} {y2:.1f} l S [] 0 d 0 G")
                    bold = cs["bold"] if "bold" in cs else (has_hdr and r_idx == 0)
                    fref = "/F2" if bold else "/F1"
                    ctxt = str(row[c_idx] if c_idx < len(row) else "")[:max(4, int(col_w / 5.5))]
                    est = len(ctxt) * fsz * 0.5
                    al = cs.get("align")
                    tx = cx + (col_w - est) / 2 if al == "center" else (cx + col_w - est - 4 if al == "right" else cx + 4)
                    color = f"{_rgb(cs['color'])} rg " if cs.get("color") else ""
                    ops.append(f"{color}BT {fref} {fsz} Tf {max(cx + 2, tx):.1f} {by + 5:.1f} Td ({_pdf_esc(ctxt)}) Tj ET 0 g")

            for r_idx, row in enumerate(t_rows):
                first_on_page = r_idx == 0
                if y - row_h < margin + 36:
                    new_page()
                    first_on_page = True
                    if has_hdr and r_idx > 0 and t_rows:
                        _draw_row(t_rows[0], 0, y, True, False)
                        y -= row_h
                        first_on_page = False
                _draw_row(row, r_idx, y, first_on_page, r_idx == n_rows - 1)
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
            if pending_mark:
                heading_marks.append((pending_mark[0], pending_mark[1], len(pages) - 1, y + sz))
                pending_mark = None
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

    return _assemble_pdf(pages, page_dims, opts or {}, heading_marks)


# ---------------------------------------------------------------- Montagem do PDF: normal, brochura, 2 por folha

# folhas na horizontal (paisagem), em pontos
PDF_SHEETS = {"A4": (842, 595), "A3": (1191, 842), "Letter": (792, 612), "A5": (595, 420), "Tabloid": (1224, 792)}


def parse_page_range(spec, n):
    """'1-3, 5, 8-' -> índices 0-based válidos (ordem do texto). Vazio = todas."""
    if not spec or not str(spec).strip():
        return list(range(n))
    out = []
    for part in re.split(r"[,;\s]+", str(spec).strip()):
        if not part:
            continue
        m = re.fullmatch(r"(\d*)-(\d*)", part)
        if m and (m.group(1) or m.group(2)):
            a, b = int(m.group(1) or 1), int(m.group(2) or n)
            if a > b:
                a, b = b, a
            out += [i - 1 for i in range(a, b + 1) if 1 <= i <= n]
        elif part.isdigit() and 1 <= int(part) <= n:
            out.append(int(part) - 1)
    return out or list(range(n))


def booklet_order(n, direction="ocidental"):
    """Ordem de imposição para brochura grampeada no centro.

    Completa com páginas em branco até múltiplo de 4 e devolve (total, lados), onde cada lado é
    (esquerda, direita) com páginas 1-based; número > n = página em branco.
    Folha k (0-based): frente = (N-2k, 2k+1), verso = (2k+2, N-2k-1).
    direction="manga": cada lado é espelhado (esquerda <-> direita) — o
    livreto é dobrado ao contrário (leitura da direita para a esquerda);
    a capa/contracapa continuam nas pontas, na ordem de leitura.
    Espelho em reading_direction.booklet_sides() e em ui/pixel_editor.js
    (bookletOrder).
    """
    total = max(4, (n + 3) // 4 * 4)
    sides = []
    for k in range(total // 4):
        sides.append((total - 2 * k, 2 * k + 1))
        sides.append((2 * k + 2, total - 2 * k - 1))
    if str(direction or "").strip().lower() == "manga":
        sides = [(r, l) for (l, r) in sides]
    return total, sides


def _pdf_gray(s):
    def rep(m):
        r, g, b = (float(m.group(i)) for i in (1, 2, 3))
        return f"{0.299 * r + 0.587 * g + 0.114 * b:.3f} {'g' if m.group(4) == 'rg' else 'G'}"
    return re.sub(r"(-?\d*\.?\d+) (-?\d*\.?\d+) (-?\d*\.?\d+) (rg|RG)\b", rep, s)


def _pdf_text(s):
    """String de texto do PDF (marcadores/metadados): UTF-16BE com BOM, em hex."""
    return "<FEFF" + str(s or "").encode("utf-16-be").hex().upper() + ">"


def _assemble_pdf(pages, page_dims, opts, heading_marks=(), images=None):
    """Monta o PDF a partir das listas de comandos por página.

    images (opcional): {índice da página lógica: [(nome, w_px, h_px, rgb_flate)]} — cada
    entrada vira um XObject /Image embutido, disponível como /Nome no /Resources da
    página (layout normal) e da Form XObject (booklet/nup2). É como as páginas-imagem
    (psd_export.export_image_booklet) reutilizam esta montagem.

    PDF marcado (opcional, patch v1.10.29): opts["tagged_alt_texts"] =
    {índice da página lógica: descrição do autor} (ou lista alinhada às
    páginas) liga a estrutura de tags — cada página lógica descrita vira
    um elemento /Figure com /Alt, ligado por marked content (MCID) ao
    desenho na folha do PDF (na brochura/2-por-folha, ao /P<i> Do da
    folha; a ordem de leitura da árvore é opts["tagged_alt_order"] ou a
    ordem das páginas, não a ordem de imposição). Página sem descrição
    sai como /Artifact (sem alt inventado). Sem tagged_alt_texts (ou só
    com descrições vazias), o PDF sai como antes, sem tag nenhuma.
    """
    level = {"none": None, "fast": 1, "max": 9}.get(str(opts.get("compress") or "fast"), 6)
    gray = bool(opts.get("grayscale"))
    layout = str(opts.get("layout") or "normal")
    order = parse_page_range(opts.get("pages"), len(pages))
    fonts = "/Font << /F1 3 0 R /F2 4 0 R >>"
    objs = [b"", b"",
            b"3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n",
            b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> endobj\n"]

    def new_id():
        objs.append(b"")
        return len(objs)

    def put(oid, body):
        objs[oid - 1] = f"{oid} 0 obj ".encode("ascii") + body + b" endobj\n"

    def stream(oid, data, dict_extra=""):
        if level is not None:
            data = zlib.compress(data, level)
            dict_extra += " /Filter /FlateDecode"
        put(oid, f"<< /Length {len(data)}{dict_extra} >> stream\n".encode("ascii") + data + b"\nendstream")

    def content(idx):
        s = "\n".join(pages[idx])
        if gray:
            s = _pdf_gray(s)
        return s.encode("cp1252", "replace")

    # ---- PDF marcado: descrições do autor por página lógica ----
    _tagged_raw = opts.get("tagged_alt_texts")
    tagged_alts = {}
    if isinstance(_tagged_raw, dict):
        _tagged_items = _tagged_raw.items()
    elif isinstance(_tagged_raw, (list, tuple)):
        _tagged_items = enumerate(_tagged_raw)
    else:
        _tagged_items = ()
    for _k, _v in _tagged_items:
        try:
            _idx = int(_k)
        except (TypeError, ValueError):
            continue
        _alt = str(_v or "").strip()
        if _alt and 0 <= _idx < len(pages):
            tagged_alts[_idx] = _alt[:20000]
    tagged = bool(tagged_alts)
    _alt_order_raw = opts.get("tagged_alt_order")
    alt_order_pos = {}
    if isinstance(_alt_order_raw, (list, tuple)):
        for _pos, _k in enumerate(_alt_order_raw):
            try:
                alt_order_pos.setdefault(int(_k), _pos)
            except (TypeError, ValueError):
                continue
    figures = []          # [{logical, page_id, mcid, alt, seq}] na ordem de desenho
    struct_parent_keys = {}  # page_id -> chave do ParentTree (StructParents)

    def mark_draw(logical_idx, draw_cmd, mcid):
        """Envolve o desenho de uma página lógica em marked content.

        Com descrição: /Figure <</MCID n>> BDC ... EMC e registra o
        Figure (page_id preenchido quando a folha é criada). Sem
        descrição: /Artifact — o leitor de tela pula, nada é inventado.
        """
        alt = tagged_alts.get(logical_idx)
        if not alt:
            return f"/Artifact BMC\n{draw_cmd}\nEMC", None
        fig = {"logical": logical_idx, "page_id": None, "mcid": mcid,
               "alt": alt, "seq": len(figures)}
        figures.append(fig)
        return f"/Figure <</MCID {mcid}>> BDC\n{draw_cmd}\nEMC", fig

    def struct_parents_extra(page_id, page_figures):
        """'/StructParents k /Tabs /S' para a folha, ou '' sem Figure nela."""
        if not page_figures:
            return ""
        key = len(struct_parent_keys)
        struct_parent_keys[page_id] = key
        for fig in page_figures:
            fig["page_id"] = page_id
        return f" /StructParents {key} /Tabs /S"

    # XObjects /Image embutidos (páginas-imagem): criados sob demanda, um por (página, nome).
    _img_objs = {}

    def image_resources(idx):
        if not images or idx not in images:
            return ""
        parts = []
        for name, iw, ih, comp in images[idx]:
            key = (idx, name)
            if key not in _img_objs:
                oid = new_id()
                put(oid, (f"<< /Type /XObject /Subtype /Image /Width {iw} /Height {ih} "
                          f"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode "
                          f"/Length {len(comp)} >> stream\n").encode("ascii") + comp + b"\nendstream")
                _img_objs[key] = oid
            parts.append(f"/{name} {_img_objs[key]} 0 R")
        return " /XObject << " + " ".join(parts) + " >>" if parts else ""

    page_ids = []
    logical_to_page = {}
    if layout in ("booklet", "nup2"):
        dims_used = [page_dims[i] for i in order] or [(595, 842)]
        sheet_key = str(opts.get("sheet") or "A4")
        if sheet_key == "double":
            sw = max(d[0] for d in dims_used) * 2
            sh = max(d[1] for d in dims_used)
        else:
            sw, sh = PDF_SHEETS.get(sheet_key, PDF_SHEETS["A4"])
        try:
            gutter = max(0.0, min(40.0, float(opts.get("gutter_mm") or 0))) * 72 / 25.4
        except (TypeError, ValueError):
            gutter = 0.0
        # uma Form XObject por página do documento (desenhada reduzida/encaixada na meia folha)
        xobj = {}
        for i in order:
            if i in xobj:
                continue
            w, h = page_dims[i]
            oid = new_id()
            stream(oid, content(i), f" /Type /XObject /Subtype /Form /BBox [0 0 {w} {h}] /Resources << {fonts}{image_resources(i)} >>")
            xobj[i] = oid
        n = len(order)
        if layout == "booklet":
            _, sides = booklet_order(n, opts.get("reading_direction") or "ocidental")
        elif layout == "nup2" and opts.get("nup2_sides"):
            # Folhas 2-por-folha com as duplas fixas marcadas (psd_export
            # calcula em _nup2_sides a partir de options["spreads"]): cada
            # par marcado é uma folha, mesmo com paridade inválida; None é
            # o lado vazio de uma página sozinha. Lados inválidos (fora de
            # 1..n, repetidos) são ignorados e as páginas que sobram viram
            # folhas consecutivas — nunca quebram a exportação.
            sides = []
            _seen = set()
            for _l, _r in opts.get("nup2_sides") or []:
                try:
                    _l = int(_l) if _l is not None else None
                    _r = int(_r) if _r is not None else None
                except (TypeError, ValueError):
                    continue
                if _l is not None and not (1 <= _l <= n and _l not in _seen):
                    continue
                if _r is not None and not (1 <= _r <= n and _r not in _seen):
                    continue
                if _l is None and _r is None:
                    continue
                if _l is not None:
                    _seen.add(_l)
                if _r is not None:
                    _seen.add(_r)
                sides.append((_l, _r))
            _missing = [k + 1 for k in range(n) if (k + 1) not in _seen]
            for k in range(0, len(_missing), 2):
                sides.append((_missing[k], _missing[k + 1] if k + 1 < len(_missing) else None))
            if not sides:
                sides = [(k + 1, k + 2) for k in range(0, n, 2)]
        else:
            sides = [(k + 1, k + 2) for k in range(0, n, 2)]
        half = (sw - gutter) / 2
        for left, right in sides:
            cmds, res = [], []
            sheet_figures, mcid = [], 0
            for slot, pos in ((0, left), (1, right)):
                if not pos or pos > n:
                    continue  # página em branco (lado vazio ou além do fim)
                i = order[pos - 1]
                w, h = page_dims[i]
                s = min(half / w, sh / h)
                dw, dh = w * s, h * s
                x = (half - dw) if slot == 0 else (half + gutter)
                y = (sh - dh) / 2
                draw = f"q {s:.5f} 0 0 {s:.5f} {x:.2f} {y:.2f} cm /P{i} Do Q"
                if tagged:
                    draw, fig = mark_draw(i, draw, mcid)
                    if fig is not None:
                        sheet_figures.append(fig)
                        mcid += 1
                cmds.append(draw)
                res.append(f"/P{i} {xobj[i]} 0 R")
            if opts.get("fold_marks"):
                cx = sw / 2
                fold = (f"q 0.5 w 0.55 G [3 3] 0 d {cx:.2f} {sh:.2f} m {cx:.2f} {sh - 16:.2f} l S "
                        f"{cx:.2f} 0 m {cx:.2f} 16 l S Q")
                # Marca de dobra é artefato de impressão, não conteúdo.
                cmds.append(f"/Artifact BMC\n{fold}\nEMC" if tagged else fold)
            c_id = new_id()
            stream(c_id, "\n".join(cmds).encode("ascii"))
            p_id = new_id()
            extra = struct_parents_extra(p_id, sheet_figures)
            put(p_id, (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {sw:.2f} {sh:.2f}] "
                       f"/Resources << {fonts} /XObject << {' '.join(res)} >> >> /Contents {c_id} 0 R{extra} >>").encode("ascii"))
            page_ids.append(p_id)
    else:
        for i in order:
            w, h = page_dims[i]
            data = content(i)
            page_figures = []
            if tagged and data.strip():
                wrapped, fig = mark_draw(i, data.decode("cp1252", "replace"), 0)
                data = wrapped.encode("cp1252", "replace")
                if fig is not None:
                    page_figures.append(fig)
            c_id = new_id()
            stream(c_id, data)
            p_id = new_id()
            extra = struct_parents_extra(p_id, page_figures)
            put(p_id, f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] /Resources << {fonts}{image_resources(i)} >> /Contents {c_id} 0 R{extra} >>".encode("ascii"))
            page_ids.append(p_id)
            logical_to_page.setdefault(i, p_id)

    put(2, f"<< /Type /Pages /Kids [{' '.join(f'{p} 0 R' for p in page_ids)}] /Count {len(page_ids)} >>".encode("ascii"))

    # marcadores (sumário lateral do leitor de PDF) a partir dos títulos
    outlines_id = None
    marks = [m for m in heading_marks if m[2] in logical_to_page] if opts.get("bookmarks", True) else []
    if marks:
        outlines_id = new_id()
        ids = [new_id() for _ in marks]
        for k, (title, _lvl, pidx, yy) in enumerate(marks):
            prev = f" /Prev {ids[k - 1]} 0 R" if k > 0 else ""
            nxt = f" /Next {ids[k + 1]} 0 R" if k + 1 < len(ids) else ""
            put(ids[k], (f"<< /Title {_pdf_text(title)} /Parent {outlines_id} 0 R{prev}{nxt} "
                         f"/Dest [{logical_to_page[pidx]} 0 R /XYZ 0 {yy:.1f} 0] >>").encode("ascii"))
        put(outlines_id, f"<< /Type /Outlines /First {ids[0]} 0 R /Last {ids[-1]} 0 R /Count {len(ids)} >>".encode("ascii"))

    # árvore de estrutura do PDF marcado: Figures em ordem de leitura
    # (tagged_alt_order ou ordem das páginas), ParentTree ligando cada
    # folha (StructParents) aos seus Figures na ordem dos MCIDs.
    struct_root_id = None
    drawn_figures = [f for f in figures if f["page_id"] is not None]
    if drawn_figures:
        struct_root_id = new_id()
        reading = sorted(drawn_figures,
                           key=lambda f: (alt_order_pos.get(f["logical"], f["logical"]), f["seq"]))
        for fig in reading:
            fig["oid"] = new_id()
        for fig in reading:
            # /Alt em UTF-16BE com BOM (hex): acentos e qualquer Unicode
            # sem escape de string literal; descrição longa não trunca
            # (teto de 20.000 caracteres, o mesmo da criação da página).
            put(fig["oid"], (f"<< /Type /StructElem /S /Figure /P {struct_root_id} 0 R "
                             f"/Pg {fig['page_id']} 0 R /K {fig['mcid']} "
                             f"/Alt {_pdf_text(fig['alt'])} >>").encode("ascii"))
        nums = []
        for page_id, key in sorted(struct_parent_keys.items(), key=lambda kv: kv[1]):
            on_page = sorted((f for f in drawn_figures if f["page_id"] == page_id),
                             key=lambda f: f["mcid"])
            nums.append(f"{key} [{' '.join(f'{f['oid']} 0 R' for f in on_page)}]")
        put(struct_root_id, (f"<< /Type /StructTreeRoot "
                             f"/K [{' '.join(f'{f['oid']} 0 R' for f in reading)}] "
                             f"/ParentTree << /Nums [{' '.join(nums)}] >> "
                             f"/ParentTreeNextKey {len(struct_parent_keys)} >>").encode("ascii"))

    cat = "<< /Type /Catalog /Pages 2 0 R"
    if outlines_id:
        cat += f" /Outlines {outlines_id} 0 R /PageMode /UseOutlines"
    if opts.get("open_two"):
        cat += " /PageLayout /TwoPageRight"
    if struct_root_id:
        lang = str(opts.get("lang") or "pt-BR").strip()
        if not re.fullmatch(r"[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*", lang):
            lang = "pt-BR"
        cat += (f" /MarkInfo << /Marked true >> /StructTreeRoot {struct_root_id} 0 R"
                f" /Lang ({lang})")
    viewer_prefs = []
    if layout == "booklet":
        # já pede ao leitor: frente e verso virando pela borda curta, sem "ajustar à página"
        viewer_prefs += ["/Duplex /DuplexFlipShortEdge", "/PrintScaling /None"]
    elif layout == "nup2":
        viewer_prefs += ["/PrintScaling /None"]
    if struct_root_id and str(opts.get("title") or "").strip():
        # leitor de tela anuncia o título do documento, não o nome do arquivo
        viewer_prefs.append("/DisplayDocTitle true")
    if viewer_prefs:
        cat += " /ViewerPreferences << " + " ".join(viewer_prefs) + " >>"
    put(1, (cat + " >>").encode("ascii"))

    info_id = new_id()
    info = [f"/Producer {_pdf_text('BiazziTech Studio')}", "/CreationDate (D:" + time.strftime("%Y%m%d%H%M%S") + ")"]
    for key, name in (("title", "Title"), ("author", "Author"), ("subject", "Subject"), ("keywords", "Keywords")):
        if str(opts.get(key) or "").strip():
            info.append(f"/{name} {_pdf_text(str(opts[key]).strip()[:300])}")
    put(info_id, ("<< " + " ".join(info) + " >>").encode("ascii"))

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(f"trailer << /Size {len(objs) + 1} /Root 1 0 R /Info {info_id} 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii"))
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
        from doc_extract import LITE_MSG
        raise RuntimeError("Biblioteca pypdf não encontrada neste Python. " + LITE_MSG) from e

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


# ===================== PDF fiel (navegador sem janela) =====================
# O cliente monta as folhas (normal, brochura ou 2 por folha) em HTML; um Chrome/Edge/Chromium
# em modo headless imprime direto em PDF, com imagens, fontes e cores. Funciona em Windows,
# Linux, macOS e Android/Termux (pkg install x11-repo && pkg install chromium). Sem navegador,
# o servidor usa o PDF simples (export_pdf).

class PdfBrowserMissing(RuntimeError):
    pass


def _is_termux():
    return "com.termux" in os.environ.get("PREFIX", "") or os.path.isdir("/data/data/com.termux/files/usr/bin")


def find_pdf_browser():
    """Caminho de um Chrome/Edge/Chromium para gerar PDF, ou None. BT_PDF_BROWSER força um caminho."""
    import shutil
    import sys
    cands = []
    env = os.environ.get("BT_PDF_BROWSER", "").strip().strip('"')
    if env:
        cands.append(env)
    if os.name == "nt":
        for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
            if base:
                cands += [os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
                          os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"),
                          os.path.join(base, "Chromium", "Application", "chrome.exe")]
    elif sys.platform == "darwin":
        cands += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                  "/Applications/Chromium.app/Contents/MacOS/Chromium"]
    for name in ("msedge", "microsoft-edge", "microsoft-edge-stable", "google-chrome", "google-chrome-stable",
                 "chrome", "chromium", "chromium-browser"):
        p = shutil.which(name)
        if p:
            cands.append(p)
    prefix = os.environ.get("PREFIX", "")
    if prefix:
        cands += [os.path.join(prefix, "bin", "chromium-browser"), os.path.join(prefix, "bin", "chromium")]
    cands += ["/data/data/com.termux/files/usr/bin/chromium-browser", "/usr/bin/chromium", "/usr/bin/chromium-browser",
              "/snap/bin/chromium", "/usr/bin/google-chrome", "/usr/bin/microsoft-edge"]
    for c in cands:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    return None


def pdf_browser_info():
    exe = find_pdf_browser()
    if not exe:
        hint = ("No Android/Termux: pkg install x11-repo && pkg install chromium" if _is_termux()
                else "Instale o Google Chrome, o Microsoft Edge ou o Chromium (Linux: sudo apt install chromium)")
        return {"ok": False, "engine": "simples", "browser": "", "hint": hint}
    low = os.path.basename(exe).lower()
    name = "Microsoft Edge" if "edge" in low else ("Chromium" if "chromium" in low else "Google Chrome")
    return {"ok": True, "engine": "fiel", "browser": name, "hint": ""}


_PDF_DANGEROUS = re.compile(r"<\s*(script|iframe|frame|object|embed|link|meta|base|form)\b[^>]*>(.*?<\s*/\s*\1\s*>)?",
                            re.I | re.S)


def build_print_html(body_html, css, title="", font_faces="", base_css=""):
    """Página completa para o navegador sem janela. Sem scripts e sem acesso a arquivos/rede (CSP)."""
    body = _PDF_DANGEROUS.sub("", str(body_html or ""))
    body = re.sub(r"\son[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", "", body, flags=re.I)
    def clean_css(s):
        # "<" nunca é necessário em CSS fora de strings; o escape \3c mantém o texto de content: "..."
        return str(s or "").replace("<", "\\3c ")
    csp = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'"
    return ("<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
            "<meta http-equiv=\"Content-Security-Policy\" content=\"" + csp + "\">"
            "<title>" + html.escape(str(title or "documento")) + "</title>"
            "<style>" + clean_css(base_css) + "</style><style>" + clean_css(font_faces) + "</style>"
            "<style>" + clean_css(css) + "</style>"
            "</head><body>" + body + "</body></html>")


def _pdf_meta_update(pdf, opts):
    """Atualização incremental: grava Título/Autor/Assunto/Palavras-chave e preferências do leitor.
    Se o arquivo tiver um formato que não reconhecemos, devolve como veio."""
    try:
        m = re.search(rb"startxref\s+(\d+)\s+%%EOF\s*$", pdf[-4096:])
        tr = re.search(rb"trailer\s*<<(.*?)>>\s*startxref", pdf[-8192:], re.S)
        if not m or not tr:
            return pdf
        prev = int(m.group(1))
        trailer = tr.group(1)
        size = int(re.search(rb"/Size\s+(\d+)", trailer).group(1))
        root = re.search(rb"/Root\s+(\d+)\s+0\s+R", trailer).group(1).decode()
        mo = None
        for mo in re.finditer(rb"(?:^|[\r\n])" + root.encode() + rb"\s+0\s+obj\s*<<", pdf):
            pass  # a última definição vale (atualizações incrementais anteriores)
        if not mo:
            return pdf
        i, depth = mo.end(), 1
        while depth and i < len(pdf) - 1:
            two = pdf[i:i + 2]
            if two == b"<<":
                depth += 1
                i += 2
            elif two == b">>":
                depth -= 1
                i += 2
            else:
                i += 1
        if depth:
            return pdf
        cat_body = pdf[mo.end():i - 2].decode("latin-1")
        cat_body = re.sub(r"/(PageLayout|PageMode)\s*/\w+", "", cat_body)
        extra = ""
        if opts.get("open_two"):
            extra += " /PageLayout /TwoPageRight"
        if str(opts.get("layout") or "") == "booklet":
            vp = " /Duplex /DuplexFlipShortEdge /PrintScaling /None"
            if re.search(r"/ViewerPreferences\s*<<", cat_body):
                cat_body = re.sub(r"(/ViewerPreferences\s*<<)", lambda mm: mm.group(1) + vp, cat_body, count=1)
            elif re.search(r"/ViewerPreferences\s+\d+\s+\d+\s+R", cat_body):
                cat_body = re.sub(r"/ViewerPreferences\s+\d+\s+\d+\s+R", lambda mm: "/ViewerPreferences <<" + vp + " >>", cat_body)
            else:
                extra += " /ViewerPreferences <<" + vp + " >>"
        if opts.get("bookmarks") and "/Outlines" in cat_body:
            extra += " /PageMode /UseOutlines"
        info = {"Title": opts.get("title"), "Author": opts.get("author"), "Subject": opts.get("subject"),
                "Keywords": opts.get("keywords"), "Creator": "BiazziTech AI Studio"}
        info_body = " ".join("/" + k + " " + _pdf_text(v) for k, v in info.items() if v)
        out = bytearray(pdf)
        if not out.endswith(b"\n"):
            out += b"\n"
        offs = {int(root): len(out)}
        out += (root + " 0 obj\n<<" + cat_body + extra + ">>\nendobj\n").encode("latin-1")
        offs[size] = len(out)
        out += (str(size) + " 0 obj\n<< " + info_body + " >>\nendobj\n").encode("latin-1")
        xref = len(out)
        out += b"xref\n"
        for num in sorted(offs):
            out += ("%d 1\n%010d 00000 n \n" % (num, offs[num])).encode("ascii")
        out += ("trailer\n<< /Size %d /Root %s 0 R /Info %d 0 R /Prev %d >>\nstartxref\n%d\n%%%%EOF\n"
                % (size + 1, root, size, prev, xref)).encode("ascii")
        return bytes(out)
    except Exception:
        return pdf


_PDF_JOBS = {}
_PDF_JOB_MAX = 1024 * 1024 * 1024  # 1 GB por exportação
_PDF_JOB_TTL = 3600


def _pdf_jobs_gc():
    import shutil
    now = time.time()
    for job, info in list(_PDF_JOBS.items()):
        if now - info["t"] > _PDF_JOB_TTL:
            shutil.rmtree(info["dir"], ignore_errors=True)
            _PDF_JOBS.pop(job, None)


def pdf_job_start(owner):
    """Abre uma exportação em partes: pasta temporária com nome único, só do dono do pedido."""
    import tempfile
    _pdf_jobs_gc()
    job = uuid.uuid4().hex
    d = tempfile.mkdtemp(prefix="bt_pdfjob_")
    _PDF_JOBS[job] = {"dir": d, "owner": str(owner), "t": time.time(), "size": 0}
    return job


def _pdf_job(job, owner):
    info = _PDF_JOBS.get(str(job or ""))
    if not info or info["owner"] != str(owner):
        raise ValueError("exportação não encontrada ou expirada; tente de novo.")
    return info


def pdf_job_append(job, owner, part):
    info = _pdf_job(job, owner)
    data = str(part or "").encode("utf-8")
    if info["size"] + len(data) > _PDF_JOB_MAX:
        raise ValueError("documento grande demais para exportar de uma vez (mais de 1 GB); use o campo Páginas.")
    with open(os.path.join(info["dir"], "corpo.html"), "ab") as f:
        f.write(data)
    info["size"] += len(data)
    info["t"] = time.time()
    return info["size"]


def pdf_job_take(job, owner):
    """Devolve o HTML acumulado e apaga a pasta da exportação."""
    import shutil
    info = _pdf_job(job, owner)
    try:
        with open(os.path.join(info["dir"], "corpo.html"), "rb") as f:
            body = f.read().decode("utf-8", "replace")
    except OSError:
        body = ""
    finally:
        shutil.rmtree(info["dir"], ignore_errors=True)
        _PDF_JOBS.pop(str(job), None)
    return '<div id="doc-print-root">' + body + "</div>"


def render_pdf_with_browser(page_html, opts=None, timeout=240):
    """Imprime o HTML em PDF com o navegador sem janela, numa pasta temporária só desta exportação
    (nome único: duas pessoas exportando ao mesmo tempo não se atrapalham). A pasta é apagada no fim."""
    import shutil
    import subprocess
    import tempfile
    opts = opts or {}
    exe = find_pdf_browser()
    if not exe:
        raise PdfBrowserMissing(pdf_browser_info()["hint"])
    # sobras de exportações interrompidas (servidor fechado no meio) com mais de 1 hora
    try:
        base = tempfile.gettempdir()
        for name in os.listdir(base):
            p = os.path.join(base, name)
            if name.startswith(("bt_pdf_", "bt_pdfjob_")) and os.path.isdir(p) and time.time() - os.path.getmtime(p) > 3600:
                shutil.rmtree(p, ignore_errors=True)
    except OSError:
        pass
    work = tempfile.mkdtemp(prefix="bt_pdf_")
    try:
        src = os.path.join(work, "documento.html")
        out = os.path.join(work, "saida.pdf")
        with open(src, "w", encoding="utf-8") as f:
            f.write(page_html)
        args = [exe, "--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                "--disable-extensions", "--disable-sync", "--mute-audio", "--hide-scrollbars",
                "--user-data-dir=" + os.path.join(work, "perfil"),
                "--no-pdf-header-footer", "--print-to-pdf-no-header",
                "--run-all-compositor-stages-before-draw", "--virtual-time-budget=15000"]
        if opts.get("bookmarks"):
            args.append("--generate-pdf-document-outline")
        if _is_termux() or (hasattr(os, "geteuid") and os.geteuid() == 0):
            args.append("--no-sandbox")
        args += ["--print-to-pdf=" + out, "file:///" + src.replace("\\", "/").lstrip("/")]
        kw = {}
        if os.name == "nt":
            kw["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
        t0 = time.time()
        proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, **kw)
        # alguns navegadores (Edge no Windows) devolvem antes de terminar de gravar: espera o arquivo fechar
        last = -1
        while time.time() - t0 < timeout:
            size = os.path.getsize(out) if os.path.isfile(out) else -1
            if size > 100 and size == last:
                with open(out, "rb") as f:
                    f.seek(max(0, size - 64))
                    if b"%%EOF" in f.read():
                        break
            last = size
            time.sleep(0.3)
        if not os.path.isfile(out) or os.path.getsize(out) < 100:
            err = (proc.stderr or b"").decode("utf-8", "replace").strip().splitlines()[-3:]
            raise RuntimeError("o navegador não gerou o PDF. " + " ".join(err))
        with open(out, "rb") as f:
            data = f.read()
        return _pdf_meta_update(data, opts)
    finally:
        for _ in range(5):
            shutil.rmtree(work, ignore_errors=True)
            if not os.path.isdir(work):
                break
            time.sleep(0.4)

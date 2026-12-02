"""Vetorizador 100% offline em Python puro (stdlib) para Arte-Final P&B e Blocos de Cores (.SVG), com suporte opcional ao potrace."""

from collections import Counter, defaultdict
import math
import shutil
import subprocess
import tempfile
import os


def _trace_directed_loops(mask, width, height):
    """Extrai contornos fechados exatos de uma máscara binária encadeando arestas direcionadas."""
    adj = defaultdict(list)
    for y in range(height):
        row_off = y * width
        for x in range(width):
            if not mask[row_off + x]:
                continue
            # Top edge (left -> right)
            if y == 0 or not mask[(y - 1) * width + x]:
                adj[(x, y)].append((x + 1, y))
            # Right edge (top -> bottom)
            if x + 1 >= width or not mask[row_off + x + 1]:
                adj[(x + 1, y)].append((x + 1, y + 1))
            # Bottom edge (right -> left)
            if y + 1 >= height or not mask[(y + 1) * width + x]:
                adj[(x + 1, y + 1)].append((x, y + 1))
            # Left edge (bottom -> top)
            if x == 0 or not mask[row_off + x - 1]:
                adj[(x, y + 1)].append((x, y))

    loops = []
    while adj:
        start = next(iter(adj))
        pts = [start]
        cur = adj[start].pop()
        if not adj[start]:
            del adj[start]
        while cur != start and cur in adj:
            pts.append(cur)
            nxt = adj[cur].pop()
            if not adj[cur]:
                del adj[cur]
            cur = nxt
        if len(pts) >= 3:
            loops.append(pts)
    return loops


def _perp_dist(pt, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    if dx == 0 and dy == 0:
        return math.hypot(pt[0] - a[0], pt[1] - a[1])
    return abs(dy * pt[0] - dx * pt[1] + b[0] * a[1] - b[1] * a[0]) / math.hypot(dx, dy)


def _rdp(pts, eps):
    if len(pts) < 3 or eps <= 0:
        return pts
    keep = bytearray(len(pts))
    keep[0] = 1
    keep[-1] = 1
    stack = [(0, len(pts) - 1)]
    while stack:
        s, e = stack.pop()
        if e - s < 2:
            continue
        dmax = 0.0
        idx = s
        a, b = pts[s], pts[e]
        for i in range(s + 1, e):
            d = _perp_dist(pts[i], a, b)
            if d > dmax:
                dmax = d
                idx = i
        if dmax > eps:
            keep[idx] = 1
            stack.append((s, idx))
            stack.append((idx, e))
    return [pts[i] for i in range(len(pts)) if keep[i]]


def _simplify_closed(pts, eps):
    if len(pts) < 4:
        return pts
    # Remove pontos colineares primeiro
    clean = []
    n = len(pts)
    for i in range(n):
        p0, p1, p2 = pts[(i - 1) % n], pts[i], pts[(i + 1) % n]
        if (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0]) != 0:
            clean.append(p1)
    if len(clean) < 3:
        clean = pts
    half = len(clean) // 2
    s1 = _rdp(clean[: half + 1], eps)
    s2 = _rdp(clean[half:] + [clean[0]], eps)
    res = s1[:-1] + s2[:-1]
    return res if len(res) >= 3 else clean


def _loop_to_bezier_d(pts):
    n = len(pts)
    if n < 3:
        return ""
    mids = [((pts[i][0] + pts[(i + 1) % n][0]) / 2.0, (pts[i][1] + pts[(i + 1) % n][1]) / 2.0) for i in range(n)]
    parts = [f"M {mids[-1][0]:.2f} {mids[-1][1]:.2f}"]
    for i in range(n):
        cx, cy = pts[i]
        mx, my = mids[i]
        parts.append(f"Q {cx:.2f} {cy:.2f} {mx:.2f} {my:.2f}")
    parts.append("Z")
    return " ".join(parts)


def _try_potrace(mask, width, height):
    exe = shutil.which("potrace")
    if not exe:
        return None
    pbm_header = f"P4\n{width} {height}\n".encode("ascii")
    row_bytes = (width + 7) // 8
    body = bytearray(row_bytes * height)
    for y in range(height):
        for x in range(width):
            if mask[y * width + x]:
                body[y * row_bytes + (x >> 3)] |= (0x80 >> (x & 7))
    try:
        with tempfile.TemporaryDirectory() as tmp:
            pin = os.path.join(tmp, "in.pbm")
            pout = os.path.join(tmp, "out.svg")
            with open(pin, "wb") as f:
                f.write(pbm_header + bytes(body))
            subprocess.run([exe, pin, "-s", "-o", pout], check=True, timeout=20)
            with open(pout, "r", encoding="utf-8") as f:
                return f.read(), "potrace"
    except Exception:
        return None


def vectorize_bw(rgba_bytes, width, height, threshold=140, smoothness=1.4, use_potrace=True):
    """Vetoriza traços escuros (arte-final P&B) para .SVG com curvas Bézier suaves."""
    w, h = max(1, int(width)), max(1, int(height))
    n = w * h
    if len(rgba_bytes) < n * 4:
        rgba_bytes = rgba_bytes.ljust(n * 4, b"\x00")
    thr = max(10, min(245, int(threshold)))
    mask = bytearray(n)
    for i in range(n):
        o = i * 4
        if rgba_bytes[o + 3] < 40:
            continue
        lum = 0.299 * rgba_bytes[o] + 0.587 * rgba_bytes[o + 1] + 0.114 * rgba_bytes[o + 2]
        if lum < thr:
            mask[i] = 1

    if use_potrace:
        pot = _try_potrace(mask, w, h)
        if pot:
            return pot[0], 1, pot[1]

    loops = _trace_directed_loops(mask, w, h)
    eps = max(0.0, float(smoothness))
    d_parts = []
    for lp in loops:
        if len(lp) < 4:
            continue
        simp = _simplify_closed(lp, eps)
        d_str = _loop_to_bezier_d(simp)
        if d_str:
            d_parts.append(d_str)

    path_el = f'<path d="{" ".join(d_parts)}" fill="#000000" fill-rule="evenodd"/>' if d_parts else ""
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
        f'{path_el}</svg>'
    )
    return svg, len(d_parts), "native-bw"


def vectorize_color(rgba_bytes, width, height, max_colors=8, smoothness=1.4):
    """Vetoriza imagem em blocos de cores (estilo VTracer) para .SVG em camadas."""
    w, h = max(1, int(width)), max(1, int(height))
    n = w * h
    if len(rgba_bytes) < n * 4:
        rgba_bytes = rgba_bytes.ljust(n * 4, b"\x00")
    k_colors = max(2, min(16, int(max_colors)))

    # Quantiza para buckets de 32 níveis para agrupar tons próximos
    buckets = [None] * n
    counts = Counter()
    for i in range(n):
        o = i * 4
        if rgba_bytes[o + 3] < 40:
            continue
        key = (
            min(255, (rgba_bytes[o] // 32) * 32 + 16),
            min(255, (rgba_bytes[o + 1] // 32) * 32 + 16),
            min(255, (rgba_bytes[o + 2] // 32) * 32 + 16),
        )
        buckets[i] = key
        counts[key] += 1

    if not counts:
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}"></svg>', 0, "native-color"

    palette = [c for c, _ in counts.most_common(k_colors)]
    # Mapeia cada pixel visível para a cor mais próxima da paleta
    mapped = [None] * n
    cache = {}
    for i in range(n):
        bk = buckets[i]
        if bk is None:
            continue
        if bk not in cache:
            r, g, b = bk
            cache[bk] = min(palette, key=lambda p: (r - p[0]) ** 2 + (g - p[1]) ** 2 + (b - p[2]) ** 2)
        mapped[i] = cache[bk]

    eps = max(0.0, float(smoothness))
    groups = []
    total_paths = 0
    for col in palette:
        mask = bytearray(1 if mapped[i] == col else 0 for i in range(n))
        loops = _trace_directed_loops(mask, w, h)
        d_parts = []
        for lp in loops:
            if len(lp) < 8:
                continue
            d_str = _loop_to_bezier_d(_simplify_closed(lp, eps))
            if d_str:
                d_parts.append(d_str)
        if d_parts:
            hex_col = "#{:02x}{:02x}{:02x}".format(*col)
            groups.append(f'<path d="{" ".join(d_parts)}" fill="{hex_col}" fill-rule="evenodd"/>')
            total_paths += len(d_parts)

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">'
        + "".join(groups)
        + "</svg>"
    )
    return svg, total_paths, "native-color"

// BiazziTech AI Studio - Morph Vetorial (via /api/editor/vectorize-svg) & Morph Simples entre Keyframes
(function () {
  const SAMPLE_PTS = 72;

  function parseHexRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    if (!m) return [0, 0, 0];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function lerpRgb(c1, c2, t) {
    const r = Math.round(c1[0] + (c2[0] - c1[0]) * t);
    const g = Math.round(c1[1] + (c2[1] - c1[1]) * t);
    const b = Math.round(c1[2] + (c2[2] - c1[2]) * t);
    return `rgb(${r},${g},${b})`;
  }

  function canvasToRgbaB64(canvas) {
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < data.length; i += chunk) {
      bin += String.fromCharCode.apply(null, data.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  async function vectorizeCanvas(canvas) {
    const resp = await fetch('/api/editor/vectorize-svg', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        width: canvas.width,
        height: canvas.height,
        rgba_b64: canvasToRgbaB64(canvas),
        mode: 'color',
        max_colors: 8,
        smoothness: 1.5,
      }),
    });
    const d = await resp.json();
    if (!d.ok || !d.svg) throw new Error(d.message || 'Falha na vetorização');
    return d.svg;
  }

  function extractPathsFromSvg(svgText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgText, 'image/svg+xml');
    const pathEls = Array.from(doc.querySelectorAll('path'));
    if (!pathEls.length) return [];

    // Usa um SVG oculto no DOM para aproveitar getTotalLength/getPointAtLength nativos
    const svgNS = 'http://www.w3.org/2000/svg';
    const host = document.createElementNS(svgNS, 'svg');
    host.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(host);

    const shapes = [];
    try {
      for (const el of pathEls) {
        const dAttr = el.getAttribute('d');
        if (!dAttr) continue;
        const fill = el.getAttribute('fill') || '#000000';
        if (fill === 'none') continue;
        // Agrupa subcaminhos M...z do mesmo <path> como anéis (contorno + furos) para preservar interiores vazados com evenodd
        const subDs = dAttr.split(/(?=[Mm])/).map(s => s.trim()).filter(Boolean);
        const rings = [];
        let sumX = 0, sumY = 0, cnt = 0;
        for (const subD of subDs) {
          const pEl = document.createElementNS(svgNS, 'path');
          pEl.setAttribute('d', subD);
          host.appendChild(pEl);
          const total = pEl.getTotalLength();
          if (!total || total < 4) continue;
          const pts = [];
          let sx = 0, sy = 0, bestIdx = 0, bestScore = Infinity;
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (let i = 0; i < SAMPLE_PTS; i++) {
            const pt = pEl.getPointAtLength((total * i) / SAMPLE_PTS);
            pts.push([pt.x, pt.y]);
            sx += pt.x;
            sy += pt.y;
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.y > maxY) maxY = pt.y;
            const score = pt.x + pt.y;
            if (score < bestScore) { bestScore = score; bestIdx = i; }
          }
          const rotated = pts.slice(bestIdx).concat(pts.slice(0, bestIdx));
          const area = (maxX - minX) * (maxY - minY);
          rings.push({ pts: rotated, cx: sx / SAMPLE_PTS, cy: sy / SAMPLE_PTS, area });
          sumX += sx;
          sumY += sy;
          cnt += SAMPLE_PTS;
        }
        if (rings.length) {
          rings.sort((r1, r2) => r2.area - r1.area);
          let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
          rings[0].pts.forEach(([px, py]) => {
            if (px < bMinX) bMinX = px;
            if (px > bMaxX) bMaxX = px;
            if (py < bMinY) bMinY = py;
            if (py > bMaxY) bMaxY = py;
          });
          shapes.push({
            rings,
            pts: rings[0].pts,
            cx: sumX / cnt,
            cy: sumY / cnt,
            bbox: { x: bMinX, y: bMinY, w: Math.max(2, bMaxX - bMinX), h: Math.max(2, bMaxY - bMinY) },
            rgb: parseHexRgb(fill),
          });
        }
      }
    } finally {
      host.remove();
    }
    return shapes;
  }

  function buildMorphPairs(shapesA, shapesB) {
    const usedB = new Set();
    const pairs = [];
    for (const a of shapesA) {
      let bestIdx = -1, bestDist = Infinity;
      for (let j = 0; j < shapesB.length; j++) {
        if (usedB.has(j)) continue;
        const b = shapesB[j];
        const d = Math.hypot(a.cx - b.cx, a.cy - b.cy) +
          (Math.abs(a.rgb[0] - b.rgb[0]) + Math.abs(a.rgb[1] - b.rgb[1]) + Math.abs(a.rgb[2] - b.rgb[2])) * 0.25;
        if (d < bestDist) { bestDist = d; bestIdx = j; }
      }
      if (bestIdx >= 0) {
        usedB.add(bestIdx);
        pairs.push({ a, b: shapesB[bestIdx], alphaA: 1, alphaB: 1 });
      } else {
        // Encolhe suavemente até o centroide
        const cRings = (a.rings || [{ pts: a.pts, cx: a.cx, cy: a.cy }]).map(rg => ({ pts: rg.pts.map(() => [rg.cx, rg.cy]), cx: rg.cx, cy: rg.cy }));
        const collapsed = { rings: cRings, pts: cRings[0].pts, cx: a.cx, cy: a.cy, rgb: a.rgb };
        pairs.push({ a, b: collapsed, alphaA: 1, alphaB: 0 });
      }
    }
    for (let j = 0; j < shapesB.length; j++) {
      if (usedB.has(j)) continue;
      const b = shapesB[j];
      const cRings = (b.rings || [{ pts: b.pts, cx: b.cx, cy: b.cy }]).map(rg => ({ pts: rg.pts.map(() => [rg.cx, rg.cy]), cx: rg.cx, cy: rg.cy }));
      const collapsed = { rings: cRings, pts: cRings[0].pts, cx: b.cx, cy: b.cy, rgb: b.rgb };
      pairs.push({ a: collapsed, b, alphaA: 0, alphaB: 1 });
    }
    return pairs;
  }

  async function computeVectorMorph(kf1, kf2, preferredMode) {
    const [svgA, svgB] = await Promise.all([vectorizeCanvas(kf1.canvas), vectorizeCanvas(kf2.canvas)]);
    const shapesA = extractPathsFromSvg(svgA);
    const shapesB = extractPathsFromSvg(svgB);
    if (!shapesA.length || !shapesB.length) {
      return { mode: 'simple', pairs: [], mesh: null };
    }
    const mode = (preferredMode === 'textured' || preferredMode === 'vector') ? preferredMode : 'vector';
    // Estrutura reservada para futuro Mesh Warping (malha de triângulos / RigMesh)
    const meshStub = { ready: false, cols: 8, rows: 8, triangles: [] };
    return { mode, pairs: buildMorphPairs(shapesA, shapesB), mesh: meshStub };
  }

  function tracePairPath(ctx, pair, t) {
    ctx.beginPath();
    const ringsA = pair.a.rings || [{ pts: pair.a.pts, cx: pair.a.cx, cy: pair.a.cy }];
    const ringsB = pair.b.rings || [{ pts: pair.b.pts, cx: pair.b.cx, cy: pair.b.cy }];
    const nRings = Math.max(ringsA.length, ringsB.length);
    for (let r = 0; r < nRings; r++) {
      const ra = ringsA[r] || { pts: ringsB[r].pts.map(() => [pair.a.cx, pair.a.cy]) };
      const rb = ringsB[r] || { pts: ringsA[r].pts.map(() => [pair.b.cx, pair.b.cy]) };
      const ptsA = ra.pts, ptsB = rb.pts;
      for (let i = 0; i < ptsA.length; i++) {
        const x = ptsA[i][0] + (ptsB[i][0] - ptsA[i][0]) * t;
        const y = ptsA[i][1] + (ptsB[i][1] - ptsA[i][1]) * t;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
  }

  function renderMorphFrame(ctx, kf1, kf2, t, w, h) {
    const md = kf1.morphData;
    const mode = kf1.morph || (md && md.mode) || 'simple';

    // 1. Morph Texturizado: contorno vetorial interpolado como máscara + textura original (kf1 ↔ kf2)
    if (mode === 'textured' && md && md.pairs && md.pairs.length) {
      ctx.save();
      ctx.translate(-w / 2, -h / 2);
      for (const pair of md.pairs) {
        const alpha = pair.alphaA + (pair.alphaB - pair.alphaA) * t;
        if (alpha <= 0.01) continue;
        const ba = pair.a.bbox || { x: 0, y: 0, w, h };
        const bb = pair.b.bbox || { x: 0, y: 0, w, h };
        const ix = ba.x + (bb.x - ba.x) * t;
        const iy = ba.y + (bb.y - ba.y) * t;
        const iw = Math.max(2, ba.w + (bb.w - ba.w) * t);
        const ih = Math.max(2, ba.h + (bb.h - ba.h) * t);

        ctx.save();
        tracePairPath(ctx, pair, t);
        ctx.clip('evenodd');
        if (kf1 && kf1.canvas && pair.alphaA > 0) {
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha * (1 - t)));
          ctx.drawImage(kf1.canvas, ba.x, ba.y, ba.w, ba.h, ix, iy, iw, ih);
        }
        if (kf2 && kf2.canvas && pair.alphaB > 0) {
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha * t));
          ctx.drawImage(kf2.canvas, bb.x, bb.y, bb.w, bb.h, ix, iy, iw, ih);
        }
        ctx.restore();
      }
      ctx.restore();
      return true;
    }

    // 2. Morph Vetorial: formas preenchidas com interpolação de cor e contorno
    if (mode === 'vector' && md && md.pairs && md.pairs.length) {
      ctx.save();
      ctx.translate(-w / 2, -h / 2);
      for (const pair of md.pairs) {
        const alpha = pair.alphaA + (pair.alphaB - pair.alphaA) * t;
        if (alpha <= 0.01) continue;
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.fillStyle = lerpRgb(pair.a.rgb, pair.b.rgb, t);
        tracePairPath(ctx, pair, t);
        ctx.fill('evenodd');
      }
      ctx.restore();
      return true;
    }

    // Fallback: Morph Simples (cross-dissolve suave entre kf1 e kf2)
    if (kf2 && kf2.canvas) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.drawImage(kf1.canvas, -w / 2, -h / 2);
      ctx.globalAlpha = Math.max(0, t);
      ctx.drawImage(kf2.canvas, -w / 2, -h / 2);
      ctx.restore();
      return true;
    }
    return false;
  }

  window.VidMorph = {
    computeVectorMorph,
    renderMorphFrame,
  };
})();

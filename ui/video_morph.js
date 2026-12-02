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

  function drawKfComposite(ctx, kf) {
    if (!kf) return;
    if (kf.canvas) ctx.drawImage(kf.canvas, 0, 0);
    if (Array.isArray(kf.objects)) {
      kf.objects.forEach(o => {
        if (!o || o.visible === false || !o.canvas) return;
        ctx.save();
        ctx.globalAlpha *= Math.max(0, Math.min(1, (o.opacity != null ? o.opacity : 100) / 100));
        ctx.translate(o.x || 0, o.y || 0);
        ctx.rotate(((o.rot || 0) * Math.PI) / 180);
        const sc = (o.scale != null ? o.scale : 100) / 100;
        ctx.scale(sc, sc);
        ctx.drawImage(o.canvas, -(o.px != null ? o.px : 0.5) * o.w, -(o.py != null ? o.py : 0.5) * o.h, o.w, o.h);
        ctx.restore();
      });
    }
  }

  function makeProxyCanvas(kf, maxDim) {
    const ow = (kf.canvas && kf.canvas.width) || 800;
    const oh = (kf.canvas && kf.canvas.height) || 600;
    const md = maxDim || 240;
    const ratio = Math.min(1, md / Math.max(ow, oh));
    const pw = Math.max(16, Math.round(ow * ratio));
    const ph = Math.max(16, Math.round(oh * ratio));
    const c = document.createElement('canvas');
    c.width = pw; c.height = ph;
    const ctx = c.getContext('2d');
    ctx.scale(pw / ow, ph / oh);
    drawKfComposite(ctx, kf);
    return { canvas: c, sx: ow / pw, sy: oh / ph };
  }

  async function vectorizeCanvas(canvas, signal) {
    const resp = await fetch('/api/editor/vectorize-svg', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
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

  function extractPathsFromSvg(svgText, sxScale, syScale, signal) {
    const sx = sxScale || 1, sy = syScale || 1;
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
        if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (shapes.length >= 120) break;
        const dAttr = el.getAttribute('d');
        if (!dAttr) continue;
        const fill = el.getAttribute('fill') || '#000000';
        if (fill === 'none') continue;
        // Agrupa subcaminhos M...z do mesmo <path> como anéis (contorno + furos) para preservar interiores vazados com evenodd
        const subDs = dAttr.split(/(?=[Mm])/).map(s => s.trim()).filter(Boolean).slice(0, 80);
        const rings = [];
        let sumX = 0, sumY = 0, cnt = 0;
        for (const subD of subDs) {
          if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const pEl = document.createElementNS(svgNS, 'path');
          pEl.setAttribute('d', subD);
          host.appendChild(pEl);
          const total = pEl.getTotalLength();
          if (!total || total < 4) continue;
          const pts = [];
          let sxAcc = 0, syAcc = 0, bestIdx = 0, bestScore = Infinity;
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (let i = 0; i < SAMPLE_PTS; i++) {
            const pt = pEl.getPointAtLength((total * i) / SAMPLE_PTS);
            const px = pt.x * sx, py = pt.y * sy;
            pts.push([px, py]);
            sxAcc += px;
            syAcc += py;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
            const score = px + py;
            if (score < bestScore) { bestScore = score; bestIdx = i; }
          }
          const rotated = pts.slice(bestIdx).concat(pts.slice(0, bestIdx));
          const area = (maxX - minX) * (maxY - minY);
          rings.push({ pts: rotated, cx: sxAcc / SAMPLE_PTS, cy: syAcc / SAMPLE_PTS, area });
          sumX += sxAcc;
          sumY += syAcc;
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

  async function computeVectorMorph(kf1, kf2, preferredMode, opts) {
    const signal = opts && opts.signal;
    const onProg = opts && opts.onProgress;
    const p1 = makeProxyCanvas(kf1, 240);
    const p2 = makeProxyCanvas(kf2, 240);
    if (onProg) onProg(30, 'Vetorizando Keyframe 1...');
    const svgA = await vectorizeCanvas(p1.canvas, signal);
    if (onProg) onProg(58, 'Vetorizando Keyframe 2...');
    const svgB = await vectorizeCanvas(p2.canvas, signal);
    if (onProg) onProg(82, 'Extraindo e pareando formas...');
    const shapesA = extractPathsFromSvg(svgA, p1.sx, p1.sy, signal);
    const shapesB = extractPathsFromSvg(svgB, p2.sx, p2.sy, signal);
    if (!shapesA.length || !shapesB.length) {
      return { mode: 'simple', pairs: [], mesh: null };
    }
    const mode = (preferredMode === 'textured' || preferredMode === 'vector') ? preferredMode : 'vector';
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

  function getKfTexSource(kf) {
    if (!kf) return null;
    if (!Array.isArray(kf.objects) || !kf.objects.length) return kf.canvas;
    const c = document.createElement('canvas');
    c.width = (kf.canvas && kf.canvas.width) || 800;
    c.height = (kf.canvas && kf.canvas.height) || 600;
    drawKfComposite(c.getContext('2d'), kf);
    return c;
  }

  function renderMorphFrame(ctx, kf1, kf2, t, w, h) {
    const md = kf1.morphData;
    const mode = kf1.morph || (md && md.mode) || 'simple';

    // 1. Morph Texturizado: contorno vetorial interpolado como máscara + textura original (kf1 ↔ kf2)
    if (mode === 'textured' && md && md.pairs && md.pairs.length) {
      const src1 = getKfTexSource(kf1);
      const src2 = getKfTexSource(kf2);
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
        if (src1 && pair.alphaA > 0) {
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha * (1 - t)));
          ctx.drawImage(src1, ba.x, ba.y, ba.w, ba.h, ix, iy, iw, ih);
        }
        if (src2 && pair.alphaB > 0) {
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha * t));
          ctx.drawImage(src2, bb.x, bb.y, bb.w, bb.h, ix, iy, iw, ih);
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

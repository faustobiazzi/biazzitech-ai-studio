/* BiazziTech Studio — motor de pincel compartilhado (Editor de Imagens, Animação/Vídeo e Pintura 3D).
 *
 * Cada editor continua com as próprias ferramentas, simetrias, camadas e opções; daqui vem só o
 * "carimbo" de cada toque do pincel (formato, ponta da biblioteca, spray, opacidade, carimbo de
 * clonagem) e a biblioteca de pontas com prévia.
 *
 *   BtBrush.stamp(ctx, x, y, opts)       desenha 1 toque
 *     opts: { size, color, opacity, shape, erase, pixel, spray:{rand,angle,dist}, clone:{src,ox,oy}, stroke }
 *     shape: 'square' | 'circle_px' | 'diamond' | 'round' | 'soft' | 'tip' (ponta atual da biblioteca)
 *     pixel: true = coordenadas inteiras e sem suavização (pixel art)
 *   BtBrush.newStroke()                  estado de um traço (espaçamento e direção das pontas)
 *   BtBrush.gate(stroke, x, y, opts)     false = pular este ponto (respeita o espaçamento da ponta)
 *   BtBrush.openLibrary({ onPick })      tela de pontas (miniatura + traço de exemplo)
 *   BtBrush.importFiles(files)           importa PNGs como pontas (ficam salvas na pasta brushes/)
 */
(function () {
  'use strict';

  const DEFAULT_CFG = { spacing: 25, angleMode: 'fixed', angle: 0, scatter: 0, sizeJitter: 0, opacityJitter: 0 };
  const LS_CUR = 'bt_brush_tip';
  const LS_LOCAL = 'bt_brush_local_tips'; // reserva quando o servidor é antigo (sem /api/brushes)
  const LS_CFG = 'bt_brush_builtin_cfg';

  // ---------------- utilidades ----------------
  const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; };
  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return [0, 0, 0];
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  // cache simples (LRU) de máscaras e máscaras tingidas
  function lru(max) {
    const m = new Map();
    return {
      get(k) { const v = m.get(k); if (v !== undefined) { m.delete(k); m.set(k, v); } return v; },
      set(k, v) { m.set(k, v); if (m.size > max) m.delete(m.keys().next().value); return v; },
      clear() { m.clear(); },
    };
  }
  const maskCache = lru(96);
  const tintCache = lru(96);

  // ---------------- biblioteca de pontas ----------------
  const tips = new Map(); // id -> { id, name, canvas (máscara branca com alfa), cfg, builtin, png? }
  let currentId = null;
  try { currentId = localStorage.getItem(LS_CUR) || null; } catch (e) { /* sem localStorage */ }
  let loaded = false, loading = null, serverOk = true;

  function builtinCfgOverrides() {
    try { return JSON.parse(localStorage.getItem(LS_CFG) || '{}') || {}; } catch (e) { return {}; }
  }

  // Pontas de exemplo geradas por código (sem arquivos de terceiros)
  function genBuiltins() {
    const S = 96;
    const list = [];
    const add = (id, name, cfg, draw) => {
      const c = mkCanvas(S, S);
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.strokeStyle = '#fff';
      draw(g, S, rng(id.split('').reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7)));
      list.push({ id, name, canvas: c, cfg: { ...DEFAULT_CFG, ...cfg }, builtin: true });
    };
    const blob = (g, cx, cy, r, a) => { g.globalAlpha = a; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; };
    add('b_grafite', 'Lápis grafite', { spacing: 12, angleMode: 'random', opacityJitter: 15 }, (g, S, r) => {
      for (let i = 0; i < 900; i++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * S * 0.42; blob(g, S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, 0.8 + r() * 1.2, 0.25 + r() * 0.6); }
    });
    add('b_carvao', 'Carvão', { spacing: 18, angleMode: 'random', sizeJitter: 15, opacityJitter: 20 }, (g, S, r) => {
      for (let i = 0; i < 260; i++) { const a = r() * Math.PI * 2, d = Math.pow(r(), 0.7) * S * 0.44; blob(g, S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d * 0.7, 1 + r() * 4, 0.15 + r() * 0.5); }
    });
    add('b_nanquim', 'Nanquim (caneta G)', { spacing: 6, angleMode: 'fixed', angle: 35 }, (g, S) => {
      g.beginPath(); g.ellipse(S / 2, S / 2, S * 0.46, S * 0.12, 0, 0, Math.PI * 2); g.fill();
    });
    add('b_aquarela', 'Aquarela', { spacing: 15, angleMode: 'random', sizeJitter: 20, opacityJitter: 25 }, (g, S, r) => {
      const gr = g.createRadialGradient(S / 2, S / 2, S * 0.05, S / 2, S / 2, S * 0.46);
      gr.addColorStop(0, 'rgba(255,255,255,0.25)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.4)'); gr.addColorStop(0.92, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath();
      for (let k = 0; k <= 24; k++) { const a = (k / 24) * Math.PI * 2, d = S * (0.38 + r() * 0.08); k ? g.lineTo(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d) : g.moveTo(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d); }
      g.closePath(); g.fill();
    });
    add('b_esponja', 'Esponja', { spacing: 30, angleMode: 'random', scatter: 10 }, (g, S, r) => {
      blob(g, S / 2, S / 2, S * 0.45, 1);
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 70; i++) blob(g, r() * S, r() * S, 1.5 + r() * 6, 1);
      g.globalCompositeOperation = 'source-over';
    });
    add('b_granulado', 'Spray granulado', { spacing: 20, angleMode: 'random', scatter: 15 }, (g, S, r) => {
      for (let i = 0; i < 160; i++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * S * 0.46; blob(g, S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, 0.8 + r() * 1.6, 0.6 + r() * 0.4); }
    });
    add('b_hachura', 'Hachura', { spacing: 45, angleMode: 'follow', angle: 45 }, (g, S) => {
      g.lineWidth = S * 0.035;
      for (let k = -4; k <= 4; k++) { g.beginPath(); g.moveTo(S * 0.15, S / 2 + k * S * 0.1); g.lineTo(S * 0.85, S / 2 + k * S * 0.1); g.stroke(); }
      g.globalCompositeOperation = 'destination-in';
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2); gr.addColorStop(0.6, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
    });
    add('b_grama', 'Grama', { spacing: 35, angleMode: 'follow', angle: 0, scatter: 20, sizeJitter: 30 }, (g, S, r) => {
      for (let i = 0; i < 14; i++) {
        const x = S * (0.12 + r() * 0.76), h = S * (0.45 + r() * 0.5), lean = (r() - 0.5) * S * 0.35, w = S * (0.025 + r() * 0.03);
        g.beginPath(); g.moveTo(x - w, S * 0.98); g.quadraticCurveTo(x + lean * 0.3, S - h * 0.6, x + lean, S - h); g.quadraticCurveTo(x + lean * 0.3 + w, S - h * 0.6, x + w, S * 0.98); g.fill();
      }
    });
    add('b_folhas', 'Folhagem', { spacing: 45, angleMode: 'random', scatter: 40, sizeJitter: 40 }, (g, S, r) => {
      for (let i = 0; i < 5; i++) {
        g.save(); g.translate(S * (0.3 + r() * 0.4), S * (0.3 + r() * 0.4)); g.rotate(r() * Math.PI * 2);
        g.beginPath(); g.moveTo(0, -S * 0.28); g.quadraticCurveTo(S * 0.16, 0, 0, S * 0.28); g.quadraticCurveTo(-S * 0.16, 0, 0, -S * 0.28); g.fill(); g.restore();
      }
    });
    add('b_nuvem', 'Nuvem', { spacing: 35, angleMode: 'random', scatter: 15, sizeJitter: 25, opacityJitter: 20 }, (g, S, r) => {
      for (let i = 0; i < 9; i++) {
        const x = S * (0.25 + r() * 0.5), y = S * (0.3 + r() * 0.4), rad = S * (0.12 + r() * 0.12);
        const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
      }
    });
    add('b_brilho', 'Brilho / estrela', { spacing: 120, angleMode: 'random', scatter: 50, sizeJitter: 50 }, (g, S) => {
      const c = S / 2;
      g.beginPath();
      for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 - Math.PI / 2, d = k % 2 ? S * 0.07 : S * 0.48; k ? g.lineTo(c + Math.cos(a) * d, c + Math.sin(a) * d) : g.moveTo(c + Math.cos(a) * d, c + Math.sin(a) * d); }
      g.closePath(); g.fill();
      const gr = g.createRadialGradient(c, c, 0, c, c, S * 0.2); gr.addColorStop(0, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(c, c, S * 0.2, 0, Math.PI * 2); g.fill();
    });
    add('b_tela', 'Textura de tela', { spacing: 30, angleMode: 'follow' }, (g, S, r) => {
      for (let y = 0; y < S; y += 4) for (let x = 0; x < S; x += 4) { g.globalAlpha = ((x + y) / 4) % 2 ? 0.85 : 0.35 + r() * 0.2; g.fillRect(x, y, 3, 3); }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'destination-in';
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2); gr.addColorStop(0.55, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, S, S);
    });
    const ov = builtinCfgOverrides();
    list.forEach(t => { if (ov[t.id]) t.cfg = { ...t.cfg, ...ov[t.id] }; });
    return list;
  }
  genBuiltins().forEach(t => tips.set(t.id, t));

  function canvasFromDataUrl(url) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => { const c = mkCanvas(img.naturalWidth, img.naturalHeight); c.getContext('2d').drawImage(img, 0, 0); res(c); };
      img.onerror = () => rej(new Error('imagem inválida'));
      img.src = url;
    });
  }

  // PNG -> máscara branca com alfa. Sem transparência: o escuro pinta e o branco fica vazio.
  function imageToMask(src, maxSide) {
    const w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
    const k = Math.min(1, (maxSide || 256) / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
    const c = mkCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, w, h);
    const id = g.getImageData(0, 0, w, h), d = id.data;
    let opaque = true;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) { opaque = false; break; }
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const a = opaque ? 255 - lum : d[i + 3];
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = a;
    }
    g.putImageData(id, 0, 0);
    return c;
  }

  async function loadLibrary(force) {
    if (loaded && !force) return list();
    if (loading && !force) return loading;
    loading = (async () => {
      [...tips.values()].filter(t => !t.builtin).forEach(t => tips.delete(t.id));
      let items = [];
      try {
        const r = await fetch('/api/brushes', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        items = j.brushes || [];
        api.dir = j.dir || '';
        serverOk = true;
      } catch (e) {
        serverOk = false;
        try { items = JSON.parse(localStorage.getItem(LS_LOCAL) || '[]'); } catch (e2) { items = []; }
      }
      for (const it of items) {
        try {
          const c = await canvasFromDataUrl(it.png);
          tips.set(it.id, { id: it.id, name: it.name || it.id, canvas: c, cfg: { ...DEFAULT_CFG, ...(it.cfg || {}) }, builtin: false, png: it.png });
        } catch (e) { /* PNG quebrado na pasta: ignora */ }
      }
      maskCache.clear(); tintCache.clear();
      loaded = true;
      loading = null;
      emit();
      return list();
    })();
    return loading;
  }

  function list() { return [...tips.values()]; }
  function current() {
    if (currentId && tips.has(currentId)) return tips.get(currentId);
    return tips.get('b_grafite');
  }
  function setCurrent(id) {
    if (!tips.has(id)) return;
    currentId = id;
    try { localStorage.setItem(LS_CUR, id); } catch (e) { /* ok */ }
    emit();
  }
  function emit() { try { window.dispatchEvent(new CustomEvent('bt-brush-tip', { detail: { id: currentId } })); } catch (e) { /* ok */ } }

  async function persistTip(t) {
    const payload = { id: t.id, name: t.name, cfg: t.cfg, png: t.png || t.canvas.toDataURL('image/png') };
    t.png = payload.png;
    if (serverOk) {
      try {
        const r = await fetch('/api/brushes/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.message || ('HTTP ' + r.status));
        return true;
      } catch (e) {
        if (!/HTTP 404/.test(String(e.message))) throw e;
        serverOk = false; // servidor antigo: guarda no navegador
      }
    }
    const all = list().filter(x => !x.builtin).map(x => ({ id: x.id, name: x.name, cfg: x.cfg, png: x.png || x.canvas.toDataURL('image/png') }));
    try { localStorage.setItem(LS_LOCAL, JSON.stringify(all)); } catch (e) { throw new Error('Sem espaço no navegador para guardar a ponta. Reinicie o Studio para salvar na pasta brushes/.'); }
    return true;
  }

  async function saveCfg(t) {
    maskCache.clear(); tintCache.clear();
    if (t.builtin) {
      const ov = builtinCfgOverrides();
      ov[t.id] = t.cfg;
      try { localStorage.setItem(LS_CFG, JSON.stringify(ov)); } catch (e) { /* ok */ }
      return;
    }
    await persistTip(t);
  }

  async function deleteTip(id) {
    const t = tips.get(id);
    if (!t || t.builtin) return;
    if (serverOk) {
      const r = await fetch('/api/brushes/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      if (!r.ok && r.status !== 404) throw new Error('Não foi possível excluir a ponta.');
    }
    tips.delete(id);
    if (!serverOk) {
      const all = list().filter(x => !x.builtin).map(x => ({ id: x.id, name: x.name, cfg: x.cfg, png: x.png }));
      try { localStorage.setItem(LS_LOCAL, JSON.stringify(all)); } catch (e) { /* ok */ }
    }
    if (currentId === id) setCurrent('b_grafite');
    maskCache.clear(); tintCache.clear();
    emit();
  }

  function slug(name) {
    const base = String(name || 'ponta').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'ponta';
    let id = base, n = 2;
    while (tips.has(id)) id = `${base}_${n++}`;
    return id;
  }

  async function addTipFromCanvas(srcCanvasOrImg, name, cfg) {
    await loadLibrary();
    const mask = imageToMask(srcCanvasOrImg, 256);
    const t = { id: slug(name), name: String(name || 'Ponta').slice(0, 60), canvas: mask, cfg: { ...DEFAULT_CFG, ...(cfg || {}) }, builtin: false };
    tips.set(t.id, t);
    await persistTip(t);
    return t;
  }

  async function importFiles(files) {
    const out = [];
    for (const f of [...(files || [])]) {
      if (!/^image\//.test(f.type) && !/\.png$/i.test(f.name)) continue;
      const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
      const c = await canvasFromDataUrl(url);
      out.push(await addTipFromCanvas(c, f.name.replace(/\.[^.]+$/, '')));
    }
    if (out.length) { setCurrent(out[out.length - 1].id); }
    emit();
    return out;
  }

  // ---------------- máscaras ----------------
  function pixelMask(shape, size) {
    const c = mkCanvas(size, size);
    const g = c.getContext('2d');
    if (shape === 'square' || size <= 1) { g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); return c; }
    const id = g.createImageData(size, size), d = id.data;
    const r = (size - 1) / 2;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const ax = Math.abs(dx - r), ay = Math.abs(dy - r);
        const inside = shape === 'diamond' ? ax + ay <= r + 0.35 : ax * ax + ay * ay <= (r + 0.35) * (r + 0.35);
        if (inside) { const k = (dy * size + dx) * 4; d[k] = d[k + 1] = d[k + 2] = d[k + 3] = 255; }
      }
    }
    g.putImageData(id, 0, 0);
    return c;
  }

  // Devolve { canvas, ox, oy }: onde fica o canto da máscara em relação ao ponto (x, y)
  function getMask(shape, size, pixel, tip) {
    const sz = pixel ? Math.max(1, Math.round(size)) : Math.max(0.5, size);
    const key = `${shape}|${pixel ? 1 : 0}|${sz}|${tip ? tip.id : ''}`;
    const hit = maskCache.get(key);
    if (hit) return hit;
    let res;
    if (pixel && (shape === 'square' || shape === 'circle_px' || shape === 'diamond')) {
      const c = pixelMask(shape, sz);
      const half = Math.floor(sz / 2);
      res = { canvas: c, ox: -half, oy: -half };
    } else if (shape === 'tip' && tip) {
      const tw = tip.canvas.width, th = tip.canvas.height, k = sz / Math.max(tw, th);
      const w = Math.max(1, Math.round(tw * k)), h = Math.max(1, Math.round(th * k));
      const c = mkCanvas(w, h);
      const g = c.getContext('2d');
      g.imageSmoothingEnabled = !pixel || sz > 8;
      g.drawImage(tip.canvas, 0, 0, w, h);
      res = pixel ? { canvas: c, ox: -Math.floor(w / 2), oy: -Math.floor(h / 2) } : { canvas: c, ox: -w / 2, oy: -h / 2 };
    } else if (shape === 'soft') {
      const S = Math.ceil(sz) + 2;
      const c = mkCanvas(S, S);
      const g = c.getContext('2d');
      const r = sz / 2;
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, r);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath(); g.arc(S / 2, S / 2, r, 0, Math.PI * 2); g.fill();
      // pixel: o centro cai no meio do pixel (x + 0.5), como o pincel macio antigo
      res = { canvas: c, ox: (pixel ? 0.5 : 0) - S / 2, oy: (pixel ? 0.5 : 0) - S / 2 };
    } else if (shape === 'square') {
      const S = Math.max(1, Math.round(sz));
      const c = mkCanvas(S, S);
      c.getContext('2d').fillStyle = '#fff';
      c.getContext('2d').fillRect(0, 0, S, S);
      res = { canvas: c, ox: -S / 2, oy: -S / 2 };
    } else { // 'round' (antisserrilhado) e formas pixel fora do modo pixel
      const r = Math.max(0.8, sz / 2);
      const S = Math.ceil(r * 2) + 2;
      const c = mkCanvas(S, S);
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(S / 2, S / 2, r, 0, Math.PI * 2); g.fill();
      res = { canvas: c, ox: -S / 2, oy: -S / 2 };
    }
    res.key = key;
    return maskCache.set(key, res);
  }

  function tinted(mask, color) {
    const key = mask.key + '|' + color;
    const hit = tintCache.get(key);
    if (hit) return hit;
    const c = mkCanvas(mask.canvas.width, mask.canvas.height);
    const g = c.getContext('2d');
    g.drawImage(mask.canvas, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, c.width, c.height);
    return tintCache.set(key, c);
  }

  let scratch = null;
  function scratchCanvas(w, h) {
    if (!scratch) scratch = mkCanvas(w, h);
    if (scratch.width < w || scratch.height < h) { scratch.width = Math.max(scratch.width, w); scratch.height = Math.max(scratch.height, h); }
    return scratch;
  }

  // ---------------- spray (as duas variações que já existiam: pixel e suave) ----------------
  function spray(ctx, x, y, o) {
    const size = o.size;
    const sp = o.spray || {};
    const op = o.opacity == null ? 1 : o.opacity;
    const angRad = ((Number(sp.angle) || 0) * Math.PI) / 180;
    const dNorm = Math.max(0.1, Math.min(1, (Number(sp.dist) || 35) / 100));
    ctx.save();
    if (o.pixel) {
      const rad = Math.max(2, size * (0.6 + 2.2 * dNorm));
      const count = Math.max(8, Math.min(56, Math.round((8 + size * 1.4) * (1.25 - 0.55 * dNorm))));
      const coneLen = rad * (0.55 + 0.85 * dNorm);
      ctx.globalAlpha = op * (0.98 - 0.52 * dNorm);
      for (let i = 0; i < count; i++) {
        const t = Math.pow(Math.random(), 1.35);
        const along = t * coneLen;
        const spread = rad * (0.3 + 0.7 * dNorm) * (0.25 + 0.75 * t);
        const perp = (Math.random() - 0.5) * 2 * spread;
        const px = Math.round(x + Math.cos(angRad) * along - Math.sin(angRad) * perp);
        const py = Math.round(y + Math.sin(angRad) * along + Math.cos(angRad) * perp);
        ctx.fillStyle = sp.rand ? `hsl(${Math.floor(Math.random() * 360)}, ${75 + Math.floor(Math.random() * 25)}%, ${45 + Math.floor(Math.random() * 25)}%)` : o.color;
        const dot = size >= 12 ? 2 : 1;
        ctx.fillRect(px, py, dot, dot);
      }
    } else {
      const rad = Math.max(3, size * (0.7 + 2.3 * dNorm));
      const count = Math.max(10, Math.min(56, Math.round((10 + size * 1.5) * (1.25 - 0.55 * dNorm))));
      const coneLen = rad * (0.55 + 0.85 * dNorm);
      const dot = Math.max(1.2, Math.min(3, size * 0.14));
      ctx.globalAlpha = op * (0.98 - 0.52 * dNorm);
      for (let i = 0; i < count; i++) {
        const t = Math.pow(Math.random(), 1.35);
        const along = t * coneLen;
        const spread = rad * (0.3 + 0.7 * dNorm) * (0.25 + 0.75 * t);
        const perp = (Math.random() - 0.5) * 2 * spread;
        ctx.fillStyle = sp.rand ? `hsl(${Math.floor(Math.random() * 360)}, 88%, 58%)` : o.color;
        ctx.beginPath();
        ctx.arc(x + Math.cos(angRad) * along - Math.sin(angRad) * perp, y + Math.sin(angRad) * along + Math.cos(angRad) * perp, dot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // ---------------- traço: espaçamento e dinâmica das pontas ----------------
  function newStroke() { return { lx: null, ly: null, ang: 0 }; }

  function usesTip(o) { return o.shape === 'tip' || o.shape === 'custom'; }

  function gate(st, x, y, o) {
    if (!st || !usesTip(o)) return true;
    const t = current();
    const spacing = Math.max(1, (o.size || 1) * (t ? t.cfg.spacing : 25) / 100);
    if (st.lx == null) { st.lx = x; st.ly = y; return true; }
    const d = Math.hypot(x - st.lx, y - st.ly);
    if (d < spacing) return false;
    const a = Math.atan2(y - st.ly, x - st.lx);
    if (st.lx0 == null) st.ang = a;
    else { const d = Math.atan2(Math.sin(a - st.ang), Math.cos(a - st.ang)); st.ang += d * 0.5; }
    st.lx0 = st.lx;
    st.lx = x; st.ly = y;
    return true;
  }

  // ---------------- carimbo ----------------
  function stamp(ctx, x, y, o) {
    if (!ctx || !o) return;
    const size = Math.max(1, Number(o.size) || 1);
    if (o.spray && !o.erase && !o.clone) { spray(ctx, x, y, { ...o, size }); return; }
    let shape = o.shape || 'round';
    let tip = null;
    let sz = size, op = o.opacity == null ? 1 : o.opacity, ang = 0, dx = 0, dy = 0;
    if (usesTip(o)) {
      shape = 'tip';
      tip = o.tip || current();
      const cfg = tip ? tip.cfg : DEFAULT_CFG;
      if (cfg.sizeJitter) sz = Math.max(1, sz * (1 - (cfg.sizeJitter / 100) * Math.random()));
      if (cfg.opacityJitter) op *= 1 - (cfg.opacityJitter / 100) * Math.random();
      const base = ((Number(cfg.angle) || 0) * Math.PI) / 180;
      // "segue o traço": usa a direção da linha (não o sentido), para a ponta não virar de cabeça para baixo
      let dir = o.stroke ? o.stroke.ang : 0;
      if (dir > Math.PI / 2) dir -= Math.PI; else if (dir <= -Math.PI / 2) dir += Math.PI;
      ang = cfg.angleMode === 'random' ? Math.random() * Math.PI * 2 : cfg.angleMode === 'follow' ? base + dir : base;
      if (cfg.scatter) {
        const r = size * (cfg.scatter / 100) * (Math.random() * 2 - 1);
        const a = (o.stroke ? o.stroke.ang : 0) + Math.PI / 2;
        dx = Math.cos(a) * r; dy = Math.sin(a) * r;
      }
      if (o.pixel) { dx = Math.round(dx); dy = Math.round(dy); }
    }
    const m = getMask(shape, sz, !!o.pixel, tip);
    const cx = x + dx, cy = y + dy;
    let img;
    if (o.clone && o.clone.src) {
      // carimbo de clonagem: a máscara recorta a imagem de origem deslocada
      const w = m.canvas.width, h = m.canvas.height;
      const sc = scratchCanvas(w, h);
      const g = sc.getContext('2d');
      g.save();
      g.clearRect(0, 0, sc.width, sc.height);
      g.globalCompositeOperation = 'source-over';
      g.drawImage(m.canvas, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.imageSmoothingEnabled = !o.pixel;
      g.drawImage(o.clone.src, -(cx + m.ox + o.clone.ox), -(cy + m.oy + o.clone.oy));
      g.restore();
      img = sc;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, op));
      ctx.imageSmoothingEnabled = !o.pixel;
      ctx.drawImage(sc, 0, 0, w, h, cx + m.ox, cy + m.oy, w, h);
      ctx.restore();
      return;
    }
    img = o.erase ? m.canvas : tinted(m, o.color || '#000000');
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, op));
    if (o.erase) ctx.globalCompositeOperation = 'destination-out';
    ctx.imageSmoothingEnabled = !o.pixel || shape === 'soft' || (shape === 'tip' && sz > 8);
    if (ang) {
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.drawImage(img, m.ox, m.oy);
    } else {
      ctx.drawImage(img, cx + m.ox, cy + m.oy);
    }
    ctx.restore();
  }

  // ---------------- prévia (traço em "S") ----------------
  function previewStroke(canvas, tip, opts) {
    const g = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    g.clearRect(0, 0, W, H);
    const size = (opts && opts.size) || Math.round(H * 0.42);
    const st = newStroke();
    const o = { size, color: (opts && opts.color) || '#e6edf3', opacity: 1, shape: 'tip', tip, stroke: st, pixel: false };
    const save = currentId;
    currentId = tip.id; // o espaçamento usa a ponta da prévia
    let last = null;
    for (let i = 0; i <= 200; i++) {
      const t = i / 200;
      const x = W * 0.1 + t * W * 0.8;
      const y = H / 2 + Math.sin(t * Math.PI * 2) * H * 0.22;
      if (last) {
        const n = Math.max(1, Math.ceil(Math.hypot(x - last.x, y - last.y)));
        for (let k = 1; k <= n; k++) {
          const px = last.x + (x - last.x) * k / n, py = last.y + (y - last.y) * k / n;
          o.size = size * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, Math.max(0, t)))); // pressão simulada
          if (gate(st, px, py, o)) stamp(g, px, py, o);
        }
      }
      last = { x, y };
    }
    currentId = save;
  }

  // ---------------- tela da biblioteca ----------------
  function openLibrary(opts) {
    opts = opts || {};
    const old = document.getElementById('bt-brush-lib');
    if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'bt-brush-lib';
    ov.className = 'overlay';
    ov.style.cssText = 'display:flex;z-index:130';
    ov.innerHTML = `
<div class="login-box" style="width:min(860px,96vw);max-height:92vh;overflow:hidden;gap:8px;display:flex;flex-direction:column">
  <div class="row" style="justify-content:space-between;gap:6px;flex-wrap:wrap">
    <strong>📚 Biblioteca de Pontas <span style="font-weight:400;color:#8b949e;font-size:11.5px">(vale para o Editor de Imagens, Animação e Pintura 3D)</span></strong>
    <div class="row" style="gap:6px">
      <label class="mini-btn" style="cursor:pointer" title="Importar uma ou várias imagens PNG como pontas (preto pinta, branco fica vazio; PNG transparente usa o alfa)">📥 Importar PNG(s)<input data-a="imp" type="file" accept="image/png,image/*" multiple style="display:none"></label>
      <button class="mini-btn" data-a="exp" title="Salvar todas as suas pontas num pacote .btbrush">📦 Exportar pacote</button>
      <label class="mini-btn" style="cursor:pointer" title="Abrir um pacote .btbrush">📂 Abrir pacote<input data-a="pack" type="file" accept=".btbrush,.json" style="display:none"></label>
      <button class="mini-btn" data-a="close">✕</button>
    </div>
  </div>
  <div style="display:flex;gap:10px;flex-wrap:wrap;min-height:0;flex:1">
    <div data-a="grid" style="flex:1 1 420px;min-width:260px;max-height:62vh;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px;align-content:start;padding:2px"></div>
    <div data-a="side" style="flex:0 1 250px;min-width:220px;display:flex;flex-direction:column;gap:6px;font-size:11.5px"></div>
  </div>
  <div data-a="foot" style="font-size:11px;color:#8b949e"></div>
</div>`;
    document.body.appendChild(ov);
    const q = s => ov.querySelector(`[data-a="${s}"]`);
    let sel = current() ? current().id : null;
    const close = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    q('close').onclick = close;

    const renderGrid = () => {
      const grid = q('grid');
      grid.innerHTML = '';
      list().forEach(t => {
        const card = document.createElement('div');
        card.style.cssText = `border:1px solid ${t.id === sel ? 'var(--accent)' : 'var(--border)'};background:${t.id === sel ? 'rgba(245,166,35,0.12)' : 'rgba(255,255,255,0.02)'};border-radius:7px;padding:5px;cursor:pointer;display:flex;flex-direction:column;gap:3px`;
        card.title = t.name + (t.builtin ? ' (modelo pronto)' : ' (sua ponta)') + (t.id === (current() && current().id) ? ' — em uso' : '');
        const top = document.createElement('div');
        top.style.cssText = 'display:flex;gap:5px;align-items:center';
        const th = mkCanvas(34, 34);
        th.style.cssText = 'width:34px;height:34px;background:#0d1117;border-radius:4px;flex-shrink:0';
        th.getContext('2d').drawImage(tinted(getMask('tip', 30, false, t), '#e6edf3'), 2, 2);
        const nm = document.createElement('span');
        nm.style.cssText = 'font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        nm.textContent = (t.id === (current() && current().id) ? '✔ ' : '') + t.name;
        top.append(th, nm);
        const pv = mkCanvas(150, 46);
        pv.style.cssText = 'width:100%;height:46px;background:#0d1117;border-radius:4px';
        try { previewStroke(pv, t, { size: 18 }); } catch (e) { /* prévia não pode travar a tela */ }
        card.append(top, pv);
        card.onclick = () => { sel = t.id; renderGrid(); renderSide(); };
        card.ondblclick = () => { setCurrent(t.id); if (opts.onPick) opts.onPick(t); close(); };
        grid.appendChild(card);
      });
    };

    const renderSide = () => {
      const side = q('side');
      const t = tips.get(sel);
      side.innerHTML = '';
      if (!t) return;
      const big = mkCanvas(240, 90);
      big.style.cssText = 'width:100%;background:#0d1117;border-radius:6px';
      const redrawBig = () => { try { previewStroke(big, t, { size: 30 }); } catch (e) { /* ok */ } };
      redrawBig();
      const name = document.createElement('input');
      name.value = t.name;
      name.disabled = t.builtin;
      name.title = t.builtin ? 'Modelo pronto (o nome não muda)' : 'Nome da ponta';
      name.style.cssText = 'width:100%';
      const row = (label, el, val) => {
        const l = document.createElement('label');
        l.style.cssText = 'display:flex;align-items:center;gap:6px;justify-content:space-between';
        l.append(document.createTextNode(label), el);
        if (val) l.append(val);
        return l;
      };
      const slider = (k, min, max, step) => {
        const i = document.createElement('input');
        i.type = 'range'; i.min = min; i.max = max; i.step = step || 1; i.value = t.cfg[k];
        i.style.cssText = 'flex:1;min-width:80px';
        const v = document.createElement('span');
        v.style.cssText = 'width:30px;text-align:right';
        v.textContent = t.cfg[k];
        i.oninput = () => { t.cfg[k] = Number(i.value); v.textContent = i.value; maskCache.clear(); tintCache.clear(); redrawBig(); dirty = true; };
        return [i, v];
      };
      let dirty = false;
      const mode = document.createElement('select');
      [['fixed', 'Fixo'], ['follow', 'Segue o traço'], ['random', 'Aleatório']].forEach(([v, l]) => mode.add(new Option(l, v)));
      mode.value = t.cfg.angleMode || 'fixed';
      mode.onchange = () => { t.cfg.angleMode = mode.value; redrawBig(); dirty = true; };
      const [spI, spV] = slider('spacing', 1, 300);
      const [anI, anV] = slider('angle', -180, 180, 5);
      const [scI, scV] = slider('scatter', 0, 200);
      const [szI, szV] = slider('sizeJitter', 0, 100);
      const [opI, opV] = slider('opacityJitter', 0, 100);
      const use = document.createElement('button');
      use.className = 'mini-btn key-save';
      use.textContent = '✔ Usar esta ponta';
      const save = document.createElement('button');
      save.className = 'mini-btn';
      save.textContent = '💾 Salvar ajustes';
      const del = document.createElement('button');
      del.className = 'mini-btn';
      del.textContent = '🗑 Excluir';
      del.disabled = t.builtin;
      del.title = t.builtin ? 'Modelos prontos não podem ser excluídos' : 'Excluir esta ponta da pasta';
      const doSave = async () => {
        if (!t.builtin && name.value.trim()) t.name = name.value.trim().slice(0, 60);
        try { await saveCfg(t); dirty = false; } catch (e) { alert(e.message); return false; }
        renderGrid();
        return true;
      };
      save.onclick = doSave;
      use.onclick = async () => {
        if (dirty || (!t.builtin && name.value.trim() !== t.name)) { if (!(await doSave())) return; }
        setCurrent(t.id);
        if (opts.onPick) opts.onPick(t);
        close();
      };
      del.onclick = async () => {
        if (!confirm(`Excluir a ponta "${t.name}" da pasta de pontas?`)) return;
        try { await deleteTip(t.id); } catch (e) { alert(e.message); return; }
        sel = current() ? current().id : null;
        renderGrid(); renderSide();
      };
      const btns = document.createElement('div');
      btns.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap';
      btns.append(use, save, del);
      side.append(big, name,
        row('Espaçamento %', spI, spV), row('Ângulo', mode), row('Graus', anI, anV),
        row('Espalhar %', scI, scV), row('Variar tam. %', szI, szV), row('Variar opac. %', opI, opV), btns);
    };

    const foot = () => {
      q('foot').textContent = serverOk
        ? `Suas pontas ficam na pasta ${api.dir || 'brushes/'} — você também pode copiar PNGs direto para lá. Duplo clique numa ponta para usar.`
        : 'Servidor antigo: as pontas ficam guardadas só neste navegador. Reinicie o Studio para salvar na pasta brushes/.';
    };

    q('imp').onchange = async e => {
      try {
        const got = await importFiles(e.target.files);
        if (got.length) sel = got[got.length - 1].id;
      } catch (err) { alert('Não foi possível importar: ' + err.message); }
      e.target.value = '';
      renderGrid(); renderSide();
    };
    q('exp').onclick = () => {
      const mine = list().filter(t => !t.builtin).map(t => ({ id: t.id, name: t.name, cfg: t.cfg, png: t.png || t.canvas.toDataURL('image/png') }));
      if (!mine.length) { alert('Você ainda não tem pontas próprias para exportar.'); return; }
      const blob = new Blob([JSON.stringify({ format: 'btbrush', version: 1, brushes: mine })], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'pontas.btbrush';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    q('pack').onchange = async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        let n = 0;
        for (const b of (j.brushes || [])) {
          const c = await canvasFromDataUrl(b.png);
          await addTipFromCanvas(c, b.name || b.id, b.cfg);
          n++;
        }
        alert(`${n} ponta(s) importada(s).`);
      } catch (err) { alert('Pacote inválido: ' + err.message); }
      renderGrid(); renderSide();
    };

    q('grid').innerHTML = '<span style="color:#8b949e">Carregando pontas…</span>';
    loadLibrary(true).then(() => { foot(); renderGrid(); renderSide(); });
  }

  // Espelha (x, y) pela reta que passa em (cx, cy) com ângulo rad (simetria dos editores)
  function reflect(x, y, cx, cy, rad) {
    const ux = Math.cos(rad), uy = Math.sin(rad);
    const dx = x - cx, dy = y - cy;
    const dot = dx * ux + dy * uy;
    return [cx + 2 * dot * ux - dx, cy + 2 * dot * uy - dy];
  }

  const api = {
    stamp, gate, newStroke, spray, reflect,
    list, current, setCurrent, loadLibrary, importFiles, addTipFromCanvas, deleteTip, openLibrary, previewStroke,
    imageToMask, getMask, DEFAULT_CFG, dir: '',
    _hexToRgb: hexToRgb,
  };
  window.BtBrush = api;
  // carrega as pontas salvas sem travar a abertura
  setTimeout(() => { loadLibrary().catch(() => { /* ok */ }); }, 1500);
})();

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
  const LS_PEN = 'bt_pen_pressure';
  const LS_STAB = 'bt_stroke_stabilizer';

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
          const cfgIn = it.cfg || {};
          tips.set(it.id, { id: it.id, name: it.name || it.id, canvas: c, cfg: cfgIn.kind === 'art' ? { ...DEFAULT_CFG, ...normalizeArtCfg(cfgIn) } : { ...DEFAULT_CFG, ...cfgIn }, builtin: false, png: it.png });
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
    maskCache.clear(); tintCache.clear(); artCache.clear();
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
    maskCache.clear(); tintCache.clear(); artCache.clear();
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


  // ---------------- pincel de arte (Art Brush) ----------------
  // Um recorte (dedo, corda, trança, rabo...) vira pincel: ao desenhar um
  // caminho, a imagem é fatiada ao longo do arco e cada fatia segue a
  // tangente. No modo "guias" (o do Illustrator) a base e a ponta entre as
  // guias e as bordas NÃO deformam — só o miolo entre as guias estica ou
  // comprime. "esticar" deforma tudo; "repetir" repete o recorte ao longo
  // do caminho. A cor original é preservada (tingir é opcional).
  // Formato: cfg.kind === 'art' + cfg.v === 2 no .btbrush e no <id>.json da
  // pasta brushes/; pontas antigas (sem kind) seguem máscara tingida.
  const ART_MAX_SIDE = 1024;
  const ART_DEFAULTS = {
    kind: 'art', v: 2, dir: 'right', mode: 'guides',
    guideStart: 0.25, guideEnd: 0.75, width: 64,
    flipAlong: false, flipAcross: false, tint: false,
  };
  function normalizeArtCfg(cfg) {
    cfg = cfg || {};
    const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
    const out = {
      kind: 'art', v: 2,
      dir: ['right', 'left', 'up', 'down'].includes(cfg.dir) ? cfg.dir : 'right',
      mode: ['guides', 'stretch', 'repeat'].includes(cfg.mode) ? cfg.mode : 'guides',
      guideStart: num(cfg.guideStart, ART_DEFAULTS.guideStart, 0, 0.95),
      guideEnd: num(cfg.guideEnd, ART_DEFAULTS.guideEnd, 0.05, 1),
      width: Math.round(num(cfg.width, ART_DEFAULTS.width, 2, 600)),
      flipAlong: !!cfg.flipAlong, flipAcross: !!cfg.flipAcross, tint: !!cfg.tint,
    };
    if (out.guideEnd <= out.guideStart) out.guideEnd = Math.min(1, out.guideStart + 0.05);
    return out;
  }
  function isArtTip(t) { return !!(t && t.cfg && t.cfg.kind === 'art'); }
  // Dimensões no eixo do pincel: comprimento (base->ponta) x largura (transversal)
  function artDims(tipW, tipH, cfg) {
    const c = normalizeArtCfg(cfg);
    return (c.dir === 'up' || c.dir === 'down')
      ? { len: tipH, cross: tipW }
      : { len: tipW, cross: tipH };
  }
  // Comprimento natural do recorte quando desenhado com a largura dada
  function artNaturalLength(tipW, tipH, cfg, width) {
    const d = artDims(tipW, tipH, cfg);
    return Math.max(1, (d.len / Math.max(1, d.cross)) * Math.max(1, width || 1));
  }
  // Posição no caminho (s, 0..total) -> posição no recorte (u, 0..1 base->ponta)
  function artSourceU(s, total, natural, cfg) {
    const c = normalizeArtCfg(cfg);
    total = Math.max(0.0001, total);
    s = Math.max(0, Math.min(total, s));
    if (c.mode === 'stretch') return s / total;
    if (c.mode === 'repeat') {
      const n = Math.max(1, natural || total);
      if (s >= total && total % n === 0) return 1;
      return (s % n) / n;
    }
    // guias: base [0, guideStart] e ponta [guideEnd, 1] em tamanho natural
    const head = c.guideStart * natural;
    const tail = (1 - c.guideEnd) * natural;
    if (total <= head + tail || head + tail <= 0) return s / total; // caminho curto: comprime tudo
    if (s < head) return head > 0 ? (s / head) * c.guideStart : c.guideStart;
    if (s > total - tail) return tail > 0 ? c.guideEnd + ((s - (total - tail)) / tail) * (1 - c.guideEnd) : 1;
    return c.guideStart + ((s - head) / (total - head - tail)) * (c.guideEnd - c.guideStart);
  }
  function pathLength(points) {
    let total = 0;
    for (let i = 1; i < (points || []).length; i++) {
      total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    return total;
  }
  // Reamostra o caminho em passos regulares de arco (interpola pressão também)
  function resamplePath(points, step) {
    const pts = (points || []).filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (pts.length < 2) return pts.slice();
    step = Math.max(0.25, step || 2);
    const out = [{ ...pts[0], s: 0 }];
    let acc = 0, nextAt = step;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (seg < 0.0001) continue;
      while (acc + seg >= nextAt) {
        const t = (nextAt - acc) / seg;
        out.push({
          x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
          pointerType: b.pointerType || a.pointerType,
          pressure: (a.pressure || 0) + ((b.pressure || 0) - (a.pressure || 0)) * t,
          s: nextAt,
        });
        nextAt += step;
      }
      acc += seg;
    }
    const last = pts[pts.length - 1];
    if (out[out.length - 1].s < acc - 0.001) out.push({ ...last, s: acc });
    else { out[out.length - 1].x = last.x; out[out.length - 1].y = last.y; out[out.length - 1].s = acc; }
    return out;
  }
  // Plano de fatias (puro, testável): cada fatia sabe onde vai, o ângulo da
  // tangente, o trecho [u0,u1] do recorte e largura/opacidade já com a
  // pressão da caneta aplicada (toggles compartilhados).
  function artSlicePlan(points, tipW, tipH, cfg, opts) {
    opts = opts || {};
    const c = normalizeArtCfg(cfg);
    const width = Math.max(1, Number(opts.width) || c.width);
    const opacity = opts.opacity == null ? 1 : Math.max(0, Math.min(1, opts.opacity));
    let pts = (points || []).filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (!pts.length) return { slices: [], total: 0, natural: 0 };
    const natural = artNaturalLength(tipW, tipH, c, width);
    let total = pathLength(pts);
    if (total < 4) { // clique sem arrastar: carimba o recorte no tamanho natural
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const ang = total > 0.5 ? Math.atan2(p1.y - p0.y, p1.x - p0.x) : 0;
      const len = Math.max(8, Math.min(natural, width * 3));
      pts = [p0, { ...p1, x: p0.x + Math.cos(ang) * len, y: p0.y + Math.sin(ang) * len }];
      total = len;
    }
    let step = Math.max(1, Math.min(6, width / 10));
    if (total / step > 1200) step = total / 1200; // teto de fatias (hardware modesto)
    const rs = resamplePath(pts, step);
    const slices = [];
    for (let i = 0; i < rs.length - 1; i++) {
      const a = rs[i], b = rs[i + 1];
      const segLen = Math.max(0.001, b.s - a.s);
      const sample = { pointerType: b.pointerType || a.pointerType, pressure: (a.pressure || 0) + ((b.pressure || 0) - (a.pressure || 0)) / 2 };
      const pen = mapPressure({ size: width, opacity }, sample, opts.penPrefs);
      slices.push({
        x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
        angle: Math.atan2(b.y - a.y, b.x - a.x),
        s0: a.s, s1: b.s, segLen,
        u0: artSourceU(a.s, total, natural, c),
        u1: artSourceU(b.s, total, natural, c),
        width: pen.size, opacity: pen.opacity,
      });
    }
    return { slices, total, natural };
  }
  // Recorte aparado (tira borda transparente) e limitado a ART_MAX_SIDE.
  // Devolve { canvas, scaled } — scaled=true avisa que reduziu para caber.
  function prepareArtCanvas(src) {
    const w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
    const full = mkCanvas(w0, h0);
    full.getContext('2d').drawImage(src, 0, 0);
    let box = { x: 0, y: 0, w: w0, h: h0 };
    try {
      const d = full.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w0, h0).data;
      let minX = w0, minY = h0, maxX = -1, maxY = -1;
      for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) {
        if (d[(y * w0 + x) * 4 + 3] > 8) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      if (maxX >= 0) {
        const pad = 2;
        box = {
          x: Math.max(0, minX - pad), y: Math.max(0, minY - pad),
          w: Math.min(w0, maxX + pad + 1) - Math.max(0, minX - pad),
          h: Math.min(h0, maxY + pad + 1) - Math.max(0, minY - pad),
        };
      }
    } catch (e) { /* sem leitura de pixels: usa inteiro */ }
    const k = Math.min(1, ART_MAX_SIDE / Math.max(box.w, box.h));
    const w = Math.max(1, Math.round(box.w * k)), h = Math.max(1, Math.round(box.h * k));
    const c = mkCanvas(w, h);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, w, h);
    return { canvas: c, scaled: k < 1 };
  }
  // Canvas canônico: base à esquerda, ponta à direita (cache por pincel+cfg).
  const artCache = lru(24);
  function artCanonical(tip, tintColor) {
    const c = normalizeArtCfg(tip.cfg);
    const key = [tip.id, c.dir, c.flipAlong ? 1 : 0, c.flipAcross ? 1 : 0, tintColor || ''].join('|');
    const hit = artCache.get(key);
    if (hit) return hit;
    const src = tip.canvas, W = src.width, H = src.height;
    const horiz = c.dir === 'right' || c.dir === 'left';
    const out = mkCanvas(horiz ? W : H, horiz ? H : W);
    const g = out.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    if (c.dir === 'right') g.setTransform(1, 0, 0, 1, 0, 0);
    else if (c.dir === 'left') g.setTransform(-1, 0, 0, 1, W, 0);
    else if (c.dir === 'down') g.setTransform(0, -1, 1, 0, 0, W);
    else g.setTransform(0, 1, -1, 0, H, 0); // up
    g.drawImage(src, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0);
    let result = out;
    if (c.flipAlong || c.flipAcross) {
      const f = mkCanvas(out.width, out.height);
      const fg = f.getContext('2d');
      fg.translate(c.flipAlong ? out.width : 0, c.flipAcross ? out.height : 0);
      fg.scale(c.flipAlong ? -1 : 1, c.flipAcross ? -1 : 1);
      fg.drawImage(out, 0, 0);
      result = f;
    }
    if (tintColor) {
      const t = mkCanvas(result.width, result.height);
      const tg = t.getContext('2d');
      tg.drawImage(result, 0, 0);
      tg.globalCompositeOperation = 'source-in';
      tg.fillStyle = tintColor;
      tg.fillRect(0, 0, t.width, t.height);
      result = t;
    }
    return artCache.set(key, result);
  }
  // Desenha o pincel de arte ao longo do caminho (pontos em coords do destino).
  function drawArtPath(ctx, tip, points, opts) {
    if (!ctx || !tip || !tip.canvas) return 0;
    opts = opts || {};
    const c = normalizeArtCfg(tip.cfg);
    const plan = artSlicePlan(points, tip.canvas.width, tip.canvas.height, c, opts);
    if (!plan.slices.length) return 0;
    const img = artCanonical(tip, c.tint ? (opts.color || '#000000') : null);
    const W = img.width, H = img.height;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (opts.erase) ctx.globalCompositeOperation = 'destination-out';
    for (const sl of plan.slices) {
      // repeat pode "voltar" o u na virada do ciclo: fatia que cruza a emenda
      // desenha o resto do ciclo e o começo do próximo em duas metades.
      const spans = sl.u1 >= sl.u0 ? [[sl.u0, sl.u1, 0, 1]] : [[sl.u0, 1, 0, (1 - sl.u0) / Math.max(0.0001, (1 - sl.u0) + sl.u1)], [0, sl.u1, (1 - sl.u0) / Math.max(0.0001, (1 - sl.u0) + sl.u1), 1]];
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, sl.opacity));
      ctx.translate(sl.x, sl.y);
      ctx.rotate(sl.angle);
      for (const [u0, u1, f0, f1] of spans) {
        const sx = Math.max(0, Math.min(W - 0.5, u0 * W));
        const sw = Math.max(0.5, Math.min(W - sx, (u1 - u0) * W));
        const dx = -sl.segLen / 2 + f0 * sl.segLen - 0.6; // sobreposição anti-costura
        const dw = (f1 - f0) * sl.segLen + 1.2;
        ctx.drawImage(img, sx, 0, sw, H, dx, -sl.width / 2, dw, sl.width);
      }
      ctx.restore();
    }
    ctx.restore();
    return plan.slices.length;
  }
  async function addArtBrushFromCanvas(srcCanvasOrImg, name, cfg) {
    await loadLibrary();
    const prep = prepareArtCanvas(srcCanvasOrImg);
    const t = {
      id: slug(name), name: String(name || 'Pincel de arte').slice(0, 60),
      canvas: prep.canvas, cfg: { ...DEFAULT_CFG, ...normalizeArtCfg(cfg) }, builtin: false,
    };
    if (prep.scaled) t._warning = `Recorte reduzido para no máximo ${ART_MAX_SIDE}px no lado maior (desempenho).`;
    tips.set(t.id, t);
    await persistTip(t);
    emit();
    return t;
  }
  async function duplicateTip(id) {
    await loadLibrary();
    const src = tips.get(id);
    if (!src || src.builtin) return null;
    const copy = mkCanvas(src.canvas.width, src.canvas.height);
    copy.getContext('2d').drawImage(src.canvas, 0, 0);
    const t = {
      id: slug(src.name + ' cópia'), name: (src.name + ' cópia').slice(0, 60),
      canvas: copy, cfg: JSON.parse(JSON.stringify(src.cfg)), builtin: false,
    };
    tips.set(t.id, t);
    await persistTip(t);
    emit();
    return t;
  }


  // Diálogo criar/editar pincel de arte: nome, direção base->ponta, guias
  // com prévia (linhas sobre o recorte + traço de exemplo), largura, modo,
  // espelhos e tingir. opts: { canvas, name, tip (editar), onDone(tip) }
  function openArtDialog(opts) {
    opts = opts || {};
    if (typeof document === 'undefined') return;
    const editing = opts.tip && isArtTip(opts.tip) ? opts.tip : null;
    const prep = editing ? { canvas: editing.canvas, scaled: false } : prepareArtCanvas(opts.canvas);
    const src = prep.canvas;
    let cfg = normalizeArtCfg(editing ? editing.cfg : (opts.cfg || {}));
    const old = document.getElementById('bt-art-dialog');
    if (old) old.remove();
    const prevFocus = document.activeElement;
    const ov = document.createElement('div');
    ov.id = 'bt-art-dialog';
    ov.className = 'overlay';
    ov.style.cssText = 'display:flex;z-index:230';
    ov.innerHTML = `
<div class="login-box" role="dialog" aria-modal="true" aria-label="Pincel de arte" style="width:min(560px,96vw);max-height:94vh;overflow:auto;gap:8px;display:flex;flex-direction:column;font-size:12px">
  <div class="row" style="display:flex;align-items:center;justify-content:space-between;gap:6px">
    <strong>🎨 ${editing ? 'Editar pincel de arte' : 'Novo pincel de arte'}</strong>
    <button class="mini-btn" data-a="close" aria-label="Fechar">✕</button>
  </div>
  <p style="margin:0;color:#8b949e">O recorte vira pincel: desenhe um caminho e ele estica ao longo do traço. Entre as <b>guias</b> o miolo estica/comprime; a <b>base</b> e a <b>ponta</b> fora das guias não deformam.</p>
  ${prep.scaled ? `<p style="margin:0;color:#d29922">⚠ Recorte reduzido para no máximo ${ART_MAX_SIDE}px no lado maior (desempenho em hardware modesto).</p>` : ''}
  <label>Nome: <input data-k="name" style="width:100%" maxlength="60"></label>
  <canvas data-a="src" width="520" height="190" style="width:100%;background:repeating-conic-gradient(#2a2f36 0% 25%, #1c2026 0% 50%) 0 0/16px 16px;border-radius:6px" aria-label="Prévia do recorte com as guias"></canvas>
  <canvas data-a="prev" width="520" height="110" style="width:100%;background:#0d1117;border-radius:6px" aria-label="Prévia do traço"></canvas>
  <label>Direção base → ponta:
    <select data-k="dir" style="width:100%">
      <option value="right">→ Base à esquerda, ponta à direita</option>
      <option value="left">← Base à direita, ponta à esquerda</option>
      <option value="down">↓ Base em cima, ponta embaixo</option>
      <option value="up">↑ Base embaixo, ponta em cima</option>
    </select>
  </label>
  <label>Modo:
    <select data-k="mode" style="width:100%">
      <option value="guides">Esticar entre as guias (ponta/base intactas)</option>
      <option value="stretch">Esticar tudo</option>
      <option value="repeat">Repetir ao longo do caminho</option>
    </select>
  </label>
  <label>Guia inicial (fim da base): <strong data-lbl="guideStart"></strong>%
    <input type="range" data-k="guideStart" min="0" max="95" step="1" style="width:100%"></label>
  <label>Guia final (começo da ponta): <strong data-lbl="guideEnd"></strong>%
    <input type="range" data-k="guideEnd" min="5" max="100" step="1" style="width:100%"></label>
  <label>Largura padrão do pincel: <strong data-lbl="width"></strong>px
    <input type="range" data-k="width" min="4" max="400" step="2" style="width:100%"></label>
  <div style="display:flex;flex-wrap:wrap;gap:4px 14px">
    <label class="ed-chk"><input type="checkbox" data-k="flipAlong"> Espelhar ao longo (base↔ponta)</label>
    <label class="ed-chk"><input type="checkbox" data-k="flipAcross"> Espelhar transversal</label>
    <label class="ed-chk" title="Desligado preserva as cores do recorte; ligado tinge com a cor atual do editor"><input type="checkbox" data-k="tint"> Tingir com a cor do editor</label>
  </div>
  <div class="row" style="justify-content:flex-end;gap:6px">
    <button class="mini-btn" data-a="cancel">Cancelar</button>
    <button class="mini-btn key-save" data-a="save">${editing ? 'Salvar pincel' : 'Criar pincel de arte'}</button>
  </div>
</div>`;
    document.body.appendChild(ov);
    const q = s => ov.querySelector(s);
    q('[data-k="name"]').value = editing ? editing.name : (opts.name || 'Pincel de arte');
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      ov.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
    };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    q('[data-a="close"]').onclick = close;
    q('[data-a="cancel"]').onclick = close;

    const drawPreviews = () => {
      cfg = normalizeArtCfg(cfg);
      // recorte + guias + seta base->ponta
      const cv = q('[data-a="src"]'), g = cv.getContext('2d');
      g.clearRect(0, 0, cv.width, cv.height);
      const k = Math.min((cv.width - 30) / src.width, (cv.height - 30) / src.height);
      const w = src.width * k, h = src.height * k;
      const ox = (cv.width - w) / 2, oy = (cv.height - h) / 2;
      g.imageSmoothingEnabled = true;
      g.drawImage(src, ox, oy, w, h);
      g.strokeStyle = 'rgba(245,166,35,0.95)';
      g.lineWidth = 2;
      g.setLineDash([6, 4]);
      const horiz = cfg.dir === 'right' || cfg.dir === 'left';
      [cfg.guideStart, cfg.guideEnd].forEach(f => {
        // fração a partir da base: converte para a posição no recorte original
        const pos = cfg.dir === 'right' ? f : cfg.dir === 'left' ? 1 - f : cfg.dir === 'down' ? f : 1 - f;
        g.beginPath();
        if (horiz) { g.moveTo(ox + pos * w, oy - 6); g.lineTo(ox + pos * w, oy + h + 6); }
        else { g.moveTo(ox - 6, oy + pos * h); g.lineTo(ox + w + 6, oy + pos * h); }
        g.stroke();
      });
      g.setLineDash([]);
      g.fillStyle = '#f5a623';
      g.font = 'bold 13px sans-serif';
      const baseLbl = 'BASE', tipLbl = 'PONTA';
      if (cfg.dir === 'right') { g.fillText(baseLbl, ox, oy - 8); g.fillText(tipLbl + ' →', ox + w - 58, oy - 8); }
      else if (cfg.dir === 'left') { g.fillText('← ' + tipLbl, ox, oy - 8); g.fillText(baseLbl, ox + w - 36, oy - 8); }
      else if (cfg.dir === 'down') { g.fillText(baseLbl, ox + w + 6, oy + 12); g.fillText(tipLbl + ' ↓', ox + w + 6, oy + h); }
      else { g.fillText(tipLbl + ' ↑', ox + w + 6, oy + 12); g.fillText(baseLbl, ox + w + 6, oy + h); }
      // traço de exemplo com um pincel temporário
      const pv = q('[data-a="prev"]');
      const tmp = { id: '__art_preview__', name: 'prévia', canvas: src, cfg };
      artCache.clear();
      previewStroke(pv, tmp, { size: Math.min(64, Math.max(14, cfg.width / 2)), color: '#f5a623' });
      ov.querySelectorAll('[data-lbl]').forEach(el => {
        const key = el.dataset.lbl;
        el.textContent = key === 'width' ? cfg.width : Math.round(cfg[key] * 100);
      });
    };
    const syncInputs = () => {
      q('[data-k="dir"]').value = cfg.dir;
      q('[data-k="mode"]').value = cfg.mode;
      q('[data-k="guideStart"]').value = Math.round(cfg.guideStart * 100);
      q('[data-k="guideEnd"]').value = Math.round(cfg.guideEnd * 100);
      q('[data-k="width"]').value = cfg.width;
      q('[data-k="flipAlong"]').checked = cfg.flipAlong;
      q('[data-k="flipAcross"]').checked = cfg.flipAcross;
      q('[data-k="tint"]').checked = cfg.tint;
      const guidesOff = cfg.mode !== 'guides';
      q('[data-k="guideStart"]').disabled = guidesOff;
      q('[data-k="guideEnd"]').disabled = guidesOff;
    };
    ov.querySelectorAll('[data-k]').forEach(el => {
      if (el.dataset.k === 'name') return;
      el.addEventListener('input', () => {
        const key = el.dataset.k;
        if (el.type === 'checkbox') cfg[key] = el.checked;
        else if (key === 'guideStart' || key === 'guideEnd') cfg[key] = Number(el.value) / 100;
        else if (key === 'width') cfg.width = Number(el.value);
        else cfg[key] = el.value;
        cfg = normalizeArtCfg(cfg);
        syncInputs();
        drawPreviews();
      });
    });
    q('[data-a="save"]').onclick = async () => {
      const name = q('[data-k="name"]').value.trim() || 'Pincel de arte';
      try {
        let t;
        if (editing) {
          editing.name = name.slice(0, 60);
          editing.cfg = { ...editing.cfg, ...normalizeArtCfg(cfg) };
          artCache.clear(); maskCache.clear(); tintCache.clear();
          await persistTip(editing);
          t = editing;
          emit();
        } else {
          t = await addArtBrushFromCanvas(src, name, cfg);
        }
        setCurrent(t.id);
        close();
        if (opts.onDone) opts.onDone(t);
      } catch (e) { alert('Não foi possível salvar o pincel de arte: ' + e.message); }
    };
    syncInputs();
    drawPreviews();
    q('[data-k="name"]').focus();
    q('[data-k="name"]').select();
  }
  async function importArtFiles(files, onDone) {
    for (const f of [...(files || [])]) {
      if (!/^image\//.test(f.type) && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)) continue;
      const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
      const c = await canvasFromDataUrl(url);
      openArtDialog({ canvas: c, name: f.name.replace(/\.[^.]+$/, ''), onDone });
      return true;
    }
    return false;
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
    if (isArtTip(tip)) {
      const g = canvas.getContext('2d');
      const W = canvas.width, H = canvas.height;
      g.clearRect(0, 0, W, H);
      const pts = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        pts.push({ x: W * 0.06 + t * W * 0.88, y: H / 2 + Math.sin(t * Math.PI * 2) * H * 0.2 });
      }
      drawArtPath(g, tip, pts, { width: (opts && opts.size) || Math.round(H * 0.55), opacity: 1, color: (opts && opts.color) || '#e6edf3' });
      return;
    }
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
      <label class="mini-btn" style="cursor:pointer" title="Criar pincel de arte de uma imagem: o recorte estica ao longo do caminho, com guias que preservam base e ponta">🎨 Novo pincel de arte<input data-a="imp-art" type="file" accept="image/png,image/*" style="display:none"></label>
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
        card.title = t.name + (isArtTip(t) ? ' (pincel de arte)' : t.builtin ? ' (modelo pronto)' : ' (sua ponta)') + (t.id === (current() && current().id) ? ' — em uso' : '');
        const top = document.createElement('div');
        top.style.cssText = 'display:flex;gap:5px;align-items:center';
        const th = mkCanvas(34, 34);
        th.style.cssText = 'width:34px;height:34px;background:#0d1117;border-radius:4px;flex-shrink:0';
        if (isArtTip(t)) {
          const kk = Math.min(30 / t.canvas.width, 30 / t.canvas.height);
          th.getContext('2d').drawImage(t.canvas, (34 - t.canvas.width * kk) / 2, (34 - t.canvas.height * kk) / 2, t.canvas.width * kk, t.canvas.height * kk);
        } else th.getContext('2d').drawImage(tinted(getMask('tip', 30, false, t), '#e6edf3'), 2, 2);
        const nm = document.createElement('span');
        nm.style.cssText = 'font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        nm.textContent = (t.id === (current() && current().id) ? '✔ ' : '') + t.name;
        top.append(th, nm);
        if (isArtTip(t)) {
          const badge = document.createElement('span');
          badge.textContent = 'Arte';
          badge.title = 'Pincel de arte: estica ao longo do caminho (guias preservam base e ponta)';
          badge.style.cssText = 'font-size:9.5px;font-weight:700;color:#0d1117;background:var(--accent);border-radius:8px;padding:1px 6px;flex-shrink:0';
          top.append(badge);
        }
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
      const dup = document.createElement('button');
      dup.className = 'mini-btn';
      dup.textContent = '⧉ Duplicar';
      dup.disabled = t.builtin;
      dup.title = t.builtin ? 'Modelos prontos não duplicam' : 'Duplicar na biblioteca';
      dup.onclick = async () => {
        try { const c = await duplicateTip(t.id); if (c) sel = c.id; } catch (e) { alert(e.message); return; }
        renderGrid(); renderSide();
      };
      if (isArtTip(t)) {
        use.textContent = '✔ Usar pincel de arte';
        const ac = normalizeArtCfg(t.cfg);
        const info = document.createElement('div');
        info.style.cssText = 'color:#8b949e;line-height:1.45';
        info.textContent = `🎨 Arte · ${{ guides: 'esticar entre guias', stretch: 'esticar tudo', repeat: 'repetir' }[ac.mode]} · guias ${Math.round(ac.guideStart * 100)}%–${Math.round(ac.guideEnd * 100)}% · largura ${ac.width}px${ac.tint ? ' · tingido' : ' · cor original'}`;
        const edit = document.createElement('button');
        edit.className = 'mini-btn';
        edit.textContent = '✎ Editar guias…';
        edit.onclick = () => openArtDialog({ tip: t, onDone: () => { renderGrid(); renderSide(); } });
        btns.append(use, edit, dup, del);
        side.append(big, name, info, btns);
        return;
      }
      btns.append(use, save, dup, del);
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
    q('imp-art').onchange = async e => {
      try {
        await importArtFiles(e.target.files, t => {
          sel = t.id;
          renderGrid(); renderSide();
          if (opts.onPick) opts.onPick(t);
          close();
        });
      } catch (err) { alert('Não foi possível criar o pincel de arte: ' + err.message); }
      e.target.value = '';
    };
    q('exp').onclick = () => {
      const mine = list().filter(t => !t.builtin).map(t => ({ id: t.id, name: t.name, cfg: t.cfg, png: t.png || t.canvas.toDataURL('image/png') }));
      if (!mine.length) { alert('Você ainda não tem pontas próprias para exportar.'); return; }
      const blob = new Blob([JSON.stringify({ format: 'btbrush', version: 2, brushes: mine })], { type: 'application/json' });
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
          // v2: pincel de arte preserva a cor; v1/legado vira máscara como antes
          if (b.cfg && b.cfg.kind === 'art') await addArtBrushFromCanvas(c, b.name || b.id, b.cfg);
          else await addTipFromCanvas(c, b.name || b.id, b.cfg);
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


  // ---------------- estabilizador de traço (Fase 2.1) ----------------
  // Suaviza o caminho ANTES do carimbo: corda (pull-string) ou média móvel
  // ponderada, força 0-100 persistida e compartilhada pelos três editores.
  // 0 = desligado (ponto idêntico ao cru); pixel art ignora (opts.pixelArt).
  // Teto de atraso (lag) em px de tela: opts.scale = px do canvas por px de
  // tela, então zoom não muda a sensação. Ao soltar, finishStabilizer()
  // devolve a compensação até o ponto real (sem encurtar o traço).
  const STAB_DEFAULTS = { amount: 25, mode: 'pull', preview: true };
  const STAB_MAX_LAG = 32; // px de tela no 100 (teto da corda)
  let stabPrefsCache = null;
  function normalizeStabPrefs(p) {
    p = p || {};
    const n = Number(p.amount);
    return {
      amount: Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : STAB_DEFAULTS.amount,
      mode: p.mode === 'average' ? 'average' : 'pull',
      preview: p.preview !== false,
    };
  }
  function stabPrefs() {
    if (stabPrefsCache) return { ...stabPrefsCache };
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS_STAB) || '{}') || {}; } catch (e) { saved = {}; }
    stabPrefsCache = normalizeStabPrefs(saved);
    return { ...stabPrefsCache };
  }
  function setStabPrefs(patch) {
    stabPrefsCache = normalizeStabPrefs({ ...stabPrefs(), ...(patch || {}) });
    try { localStorage.setItem(LS_STAB, JSON.stringify(stabPrefsCache)); } catch (e) { /* ok */ }
    syncPenControls();
    return { ...stabPrefsCache };
  }
  function stabCord(amount, scale) {
    const t = Math.max(0, Math.min(100, Number(amount) || 0)) / 100;
    return (1.5 + (STAB_MAX_LAG - 1.5) * t * t) * (Number(scale) > 0 ? Number(scale) : 1);
  }
  // Estado por traço (stroke._stab): prefs congeladas no 1º ponto — mexer no
  // slider no meio do traço não dá salto; vale do próximo traço em diante.
  function stabilizePoint(stroke, x, y, opts) {
    opts = opts || {};
    const raw = { x: Number(x) || 0, y: Number(y) || 0 };
    if (!stroke) return { ...raw, rawX: raw.x, rawY: raw.y, active: false, lag: 0 };
    if (!stroke._stab) {
      const pr = normalizeStabPrefs({ ...stabPrefs(), ...(opts.amount != null ? { amount: opts.amount } : {}), ...(opts.mode ? { mode: opts.mode } : {}) });
      stroke._stab = {
        amount: opts.pixelArt ? 0 : pr.amount, mode: pr.mode, preview: pr.preview,
        drawn: null, raw: null, buf: [], done: false,
      };
    }
    const st = stroke._stab;
    st.raw = raw;
    if (!st.amount || st.done) {
      st.drawn = { ...raw };
      return { ...raw, rawX: raw.x, rawY: raw.y, active: false, lag: 0 };
    }
    const scale = Number(opts.scale) > 0 ? Number(opts.scale) : 1;
    const t = st.amount / 100;
    const cord = stabCord(st.amount, scale);
    if (!st.drawn) { // 1º ponto nasce no lugar real: clique/ponto sem atraso
      st.drawn = { ...raw };
      st.buf = [{ ...raw }];
      return { ...raw, rawX: raw.x, rawY: raw.y, active: true, lag: 0 };
    }
    let cand;
    if (st.mode === 'average') {
      const cap = Math.max(2, Math.round(2 + 20 * Math.pow(t, 1.5))); // teto 22 amostras
      st.buf.push({ ...raw });
      if (st.buf.length > cap) st.buf.splice(0, st.buf.length - cap);
      let wx = 0, wy = 0, wsum = 0;
      st.buf.forEach((q, i) => { const w = i + 1; wx += q.x * w; wy += q.y * w; wsum += w; });
      cand = { x: wx / wsum, y: wy / wsum };
      st.drawn = cand;
    } else {
      // Média móvel curta antes da corda: mata o tremor de alta frequência
      // que a corda sozinha perseguiria; a corda cuida do resto/curvas.
      const cap = Math.max(2, Math.round(2 + 8 * t)); // teto 10 amostras
      st.buf.push({ ...raw });
      if (st.buf.length > cap) st.buf.splice(0, st.buf.length - cap);
      let wx = 0, wy = 0, wsum = 0;
      st.buf.forEach((q, i) => { const w = i + 1; wx += q.x * w; wy += q.y * w; wsum += w; });
      const sm = { x: wx / wsum, y: wy / wsum };
      const dx = sm.x - st.drawn.x, dy = sm.y - st.drawn.y;
      const d = Math.hypot(dx, dy);
      // Corda: dentro do comprimento o ponto desenhado segura (tremor some);
      // esticou, ele é puxado até ficar a `cord` do ponto real.
      cand = d <= cord ? { ...st.drawn } : { x: sm.x - (dx / d) * cord, y: sm.y - (dy / d) * cord };
      // EMA leve sobre o alvo da corda + aceleração em movimento rápido:
      // sem sensação de borracha quando a mão acelera de propósito.
      const k = Math.min(1, (0.7 - 0.4 * t) + Math.min(0.35, d / Math.max(1, cord * 6)));
      st.drawn = { x: st.drawn.x + (cand.x - st.drawn.x) * k, y: st.drawn.y + (cand.y - st.drawn.y) * k };
    }
    // Teto duro de atraso: nunca fica para trás além de ~1,35 corda.
    const lx = raw.x - st.drawn.x, ly = raw.y - st.drawn.y;
    const lag = Math.hypot(lx, ly), maxLag = cord * 1.35 + scale;
    if (lag > maxLag) st.drawn = { x: raw.x - (lx / lag) * maxLag, y: raw.y - (ly / lag) * maxLag };
    return { x: st.drawn.x, y: st.drawn.y, rawX: raw.x, rawY: raw.y, active: true, lag: Math.hypot(raw.x - st.drawn.x, raw.y - st.drawn.y) };
  }
  // Compensação de fim de traço: pontos do desenhado até o real (inclui o
  // real, teto de passos), para o traço terminar onde a mão soltou.
  function finishStabilizer(stroke, rawPt) {
    const st = stroke && stroke._stab;
    if (!st || !st.amount || st.done || !st.drawn) return [];
    const end = rawPt ? { x: Number(rawPt.x) || 0, y: Number(rawPt.y) || 0 } : st.raw;
    st.done = true;
    if (!end) return [];
    const from = { ...st.drawn };
    st.drawn = { ...end }; st.raw = { ...end };
    const d = Math.hypot(end.x - from.x, end.y - from.y);
    if (d < 0.5) return [{ ...end }];
    const steps = Math.min(32, Math.max(1, Math.ceil(d / 2)));
    const pts = [];
    for (let i = 1; i <= steps; i++) pts.push({ x: from.x + (end.x - from.x) * i / steps, y: from.y + (end.y - from.y) * i / steps });
    return pts;
  }
  function cancelStabilizer(stroke) { if (stroke) stroke._stab = null; }
  // Prévia corda: ponto real vs desenhado (null = nada a mostrar).
  function stabilizerPreview(stroke) {
    const st = stroke && stroke._stab;
    if (!st || !st.amount || !st.preview || st.done || !st.drawn || !st.raw) return null;
    if (Math.hypot(st.raw.x - st.drawn.x, st.raw.y - st.drawn.y) < 1) return null;
    return { raw: { ...st.raw }, drawn: { ...st.drawn }, amount: st.amount, mode: st.mode };
  }

  // ---------------- pressão da caneta (mesa digitalizadora) ----------------
  // Só pointerType 'pen' com pressão real modula o traço: mouse (0.5/1) e toque
  // nunca encolhem o pincel. Preferências compartilhadas pelos três editores.
  const PEN_DEFAULTS = { size: true, opacity: true, gamma: 1, min: 10, max: 100 };
  let penPrefsCache = null;
  function penPrefs() {
    if (penPrefsCache) return { ...penPrefsCache };
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS_PEN) || '{}') || {}; } catch (e) { saved = {}; }
    penPrefsCache = normalizePenPrefs(saved);
    return { ...penPrefsCache };
  }
  function normalizePenPrefs(p) {
    p = p || {};
    const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
    const out = {
      size: p.size !== false,
      opacity: p.opacity !== false,
      gamma: num(p.gamma, PEN_DEFAULTS.gamma, 0.4, 2.5),
      min: num(p.min, PEN_DEFAULTS.min, 0, 90),
      max: num(p.max, PEN_DEFAULTS.max, 10, 100),
    };
    if (out.max <= out.min) out.max = Math.min(100, out.min + 10);
    return out;
  }
  function setPenPrefs(patch) {
    penPrefsCache = normalizePenPrefs({ ...penPrefs(), ...(patch || {}) });
    try { localStorage.setItem(LS_PEN, JSON.stringify(penPrefsCache)); } catch (e) { /* ok */ }
    syncPenControls();
    return { ...penPrefsCache };
  }
  // Curva pura: pressão 0..1 -> fator min%..max% com gama (sensibilidade).
  function pressureFactor(pressure, prefs) {
    const pr = normalizePenPrefs(prefs || penPrefs());
    const p = Math.max(0, Math.min(1, Number(pressure) || 0));
    return (pr.min + (pr.max - pr.min) * Math.pow(p, pr.gamma)) / 100;
  }
  function isPenSample(sample) {
    return !!sample && sample.pointerType === 'pen' && Number(sample.pressure) > 0;
  }
  // Aplica a pressão em {size, opacity}; sem caneta real devolve os valores intactos.
  function mapPressure(base, sample, prefs) {
    const size = Math.max(0.1, Number(base && base.size) || 1);
    const opacity = base && base.opacity != null ? Number(base.opacity) : 1;
    if (!isPenSample(sample)) return { size, opacity, factor: 1, pen: false };
    const pr = normalizePenPrefs(prefs || penPrefs());
    const f = pressureFactor(sample.pressure, pr);
    return {
      size: pr.size ? Math.max(0.1, size * f) : size,
      opacity: pr.opacity ? Math.max(0.01, Math.min(1, opacity * f)) : opacity,
      factor: f,
      pen: true,
    };
  }
  // Amostra de um PointerEvent com suavização leve (EMA) guardada no traço:
  // tira o tremor dos níveis sem atrasar o traço (peso maior no evento novo).
  function sampleEvent(e, stroke) {
    if (!e) return null;
    const type = e.pointerType || 'mouse';
    let pressure = Number(e.pressure) || 0;
    if (type === 'pen' && pressure > 0 && stroke) {
      pressure = stroke._penP == null ? pressure : stroke._penP + (pressure - stroke._penP) * 0.55;
      stroke._penP = pressure;
    }
    const sample = {
      pointerType: type,
      pressure,
      rawPressure: Number(e.pressure) || 0,
      tiltX: Number(e.tiltX) || 0,
      tiltY: Number(e.tiltY) || 0,
    };
    notePointer(sample);
    return sample;
  }
  function coalesced(e) {
    try {
      const list = e && e.getCoalescedEvents ? e.getCoalescedEvents() : null;
      if (list && list.length) return list;
    } catch (err) { /* navegador sem coalesced: usa o evento */ }
    return e ? [e] : [];
  }
  let lastDiag = '';
  function notePointer(sample) {
    if (!sample || typeof document === 'undefined') return;
    const tilt = (sample.tiltX || sample.tiltY) ? ` · incl. ${Math.round(sample.tiltX)}°/${Math.round(sample.tiltY)}°` : '';
    const label = { pen: 'caneta', mouse: 'mouse', touch: 'toque' }[sample.pointerType] || sample.pointerType;
    const txt = `🖊 ${label} · pressão ${Math.round((sample.rawPressure != null ? sample.rawPressure : sample.pressure) * 100)}%${tilt}`;
    if (txt === lastDiag) return;
    lastDiag = txt;
    document.querySelectorAll('.bt-pen-diag').forEach(el => { el.textContent = txt; });
  }
  // Controles compartilhados: cada editor tem um <div class="bt-pen-controls">;
  // o motor injeta os mesmos toggles/curva/diagnóstico e mantém tudo em sincronia.
  function syncPenControls() {
    if (typeof document === 'undefined') return;
    const pr = penPrefs();
    const sb = stabPrefs();
    document.querySelectorAll('.bt-pen-controls').forEach(root => {
      root.querySelectorAll('[data-pen]').forEach(el => {
        const k = el.dataset.pen;
        if (el.type === 'checkbox') el.checked = !!pr[k];
        else if (document.activeElement !== el) el.value = pr[k];
        const lbl = root.querySelector(`[data-pen-lbl="${k}"]`);
        if (lbl) lbl.textContent = k === 'gamma' ? Number(pr[k]).toFixed(2) : Math.round(pr[k]);
      });
      root.querySelectorAll('[data-stab]').forEach(el => {
        const k = el.dataset.stab;
        if (el.type === 'checkbox') el.checked = !!sb[k];
        else if (document.activeElement !== el) el.value = sb[k];
        const lbl = root.querySelector(`[data-stab-lbl="${k}"]`);
        if (lbl) lbl.textContent = Math.round(sb[k]);
      });
    });
  }
  function mountPenControls() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.bt-pen-controls:not([data-pen-mounted])').forEach(root => {
      root.dataset.penMounted = '1';
      root.innerHTML = `
        <label class="ed-chk" title="Com mesa digitalizadora, apertar mais aumenta o tamanho do pincel/borracha"><input type="checkbox" data-pen="size"> Caneta → tamanho</label>
        <label class="ed-chk" title="Com mesa digitalizadora, apertar mais aumenta a opacidade (multiplica a opacidade fixa)"><input type="checkbox" data-pen="opacity"> Caneta → opacidade</label>
        <label title="Curva da pressão: menor que 1 deixa o traço forte com pouca força; maior que 1 exige apertar mais">Curva caneta: <strong data-pen-lbl="gamma">1.00</strong>
          <input type="range" data-pen="gamma" min="0.4" max="2.5" step="0.05" style="width:100%">
        </label>
        <label title="Fator mínimo da pressão (toque mais leve)">Mín. caneta: <strong data-pen-lbl="min">10</strong>%
          <input type="range" data-pen="min" min="0" max="90" step="5" style="width:100%">
        </label>
        <label title="Fator máximo da pressão (apertando tudo)">Máx. caneta: <strong data-pen-lbl="max">100</strong>%
          <input type="range" data-pen="max" min="10" max="100" step="5" style="width:100%">
        </label>
        <label title="Estabilizador de traço: suaviza o tremor da mão (corda que puxa o ponto desenhado, ou média móvel). 0 desliga e o traço fica idêntico ao de antes; em pixel art (tela pequena sem papel) ele é ignorado. Ao soltar, o traço alcança o ponto real">Estabilizador: <strong data-stab-lbl="amount">25</strong>
          <input type="range" data-stab="amount" min="0" max="100" step="1" style="width:100%">
        </label>
        <label title="Corda: o ponto desenhado é puxado atrás do real (linha limpa, curvas fiéis). Média móvel: média das últimas posições (mais macio, corta canto em força alta)">Modo estabilizador:
          <select data-stab="mode" style="width:100%"><option value="pull">Corda (pull-string)</option><option value="average">Média móvel</option></select>
        </label>
        <label class="ed-chk" title="Mostra a cordinha entre o ponto real da mão e o ponto desenhado enquanto o estabilizador segura o traço"><input type="checkbox" data-stab="preview"> Prévia da corda</label>
        <span class="bt-pen-diag" title="Diagnóstico ao vivo do ponteiro: se aqui aparecer mouse/50% com a caneta na mesa, o driver não está entregando pressão ao navegador" style="font-size:11px;color:#8b949e">🖊 ponteiro: —</span>
        <button type="button" class="mini-btn" data-pen-touch title="Configurar multi-touch: 1 dedo, pinça/pan/girar com 2 dedos, toques rápidos, toque longo, rejeição de palma e botões flutuantes">👆 Toque &amp; Gestos…</button>`;
      const touchBtn = root.querySelector('[data-pen-touch]');
      if (touchBtn) touchBtn.addEventListener('click', () => openTouchSettings());
      root.querySelectorAll('[data-pen]').forEach(el => {
        el.addEventListener('input', () => {
          setPenPrefs({ [el.dataset.pen]: el.type === 'checkbox' ? el.checked : Number(el.value) });
        });
      });
      root.querySelectorAll('[data-stab]').forEach(el => {
        el.addEventListener('input', () => {
          setStabPrefs({ [el.dataset.stab]: el.type === 'checkbox' ? el.checked : (el.dataset.stab === 'amount' ? Number(el.value) : el.value) });
        });
      });
    });
    syncPenControls();
  }

  // ---------------- multi-touch configurável (Toque & Gestos) ----------------
  // Máquina de gestos pura (testável sem DOM) + janela de configuração +
  // botões flutuantes. Cada editor liga o palco com BtTouch.attach(el, opts)
  // e recebe onTransform/onPan/onAction/onCancelStroke. Mouse e caneta
  // passam direto; só o toque é interpretado. Decisão de cancelamento: ao
  // entrar o 2º dedo (ou no toque longo) o traço em curso é DESFEITO pelo
  // editor (rollback do snapshot do início do traço), sem marca parcial.
  const LS_TOUCH = 'bt_touch_gestures';
  const TOUCH_BUTTONS = [
    ['undo', '↶', 'Desfazer'], ['redo', '↷', 'Refazer'],
    ['eraser', '🧽', 'Borracha (liga/desliga)'],
    ['sizeMinus', '−', 'Diminuir pincel'], ['sizePlus', '+', 'Aumentar pincel'],
    ['mirror', '⇄', 'Espelho / simetria'], ['eyedropper', '💧', 'Conta-gotas'],
    ['fit', '⬚', 'Enquadrar / ajustar vista'],
  ];
  const TOUCH_DEFAULTS = {
    oneFinger: 'draw', pinch: true, pan: true, rotate: true,
    twoTap: 'undo', threeTap: 'redo', longPress: 'eyedropper', palm: true,
    floatShow: 'auto', floatSide: 'right',
    floatButtons: ['undo', 'redo', 'eraser', 'sizeMinus', 'sizePlus', 'fit'],
  };
  let touchPrefsCache = null;
  function normalizeTouchPrefs(p) {
    p = p || {};
    const pick = (v, list, d) => (list.includes(v) ? v : d);
    const acts = ['undo', 'redo', 'eyedropper', 'context', 'off'];
    const validBtns = TOUCH_BUTTONS.map(b => b[0]);
    return {
      oneFinger: pick(p.oneFinger, ['draw', 'pan'], TOUCH_DEFAULTS.oneFinger),
      pinch: p.pinch !== false, pan: p.pan !== false, rotate: p.rotate !== false,
      twoTap: pick(p.twoTap, acts, TOUCH_DEFAULTS.twoTap),
      threeTap: pick(p.threeTap, acts, TOUCH_DEFAULTS.threeTap),
      longPress: pick(p.longPress, acts, TOUCH_DEFAULTS.longPress),
      palm: p.palm !== false,
      floatShow: pick(p.floatShow, ['auto', 'always', 'never'], TOUCH_DEFAULTS.floatShow),
      floatSide: pick(p.floatSide, ['left', 'right'], TOUCH_DEFAULTS.floatSide),
      floatButtons: Array.isArray(p.floatButtons)
        ? [...new Set(p.floatButtons.filter(b => validBtns.includes(b)))]
        : [...TOUCH_DEFAULTS.floatButtons],
    };
  }
  function touchPrefs() {
    if (touchPrefsCache) return { ...touchPrefsCache, floatButtons: [...touchPrefsCache.floatButtons] };
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS_TOUCH) || '{}') || {}; } catch (e) { saved = {}; }
    touchPrefsCache = normalizeTouchPrefs(saved);
    return { ...touchPrefsCache, floatButtons: [...touchPrefsCache.floatButtons] };
  }
  function setTouchPrefs(patch) {
    touchPrefsCache = normalizeTouchPrefs({ ...touchPrefs(), ...(patch || {}) });
    try { localStorage.setItem(LS_TOUCH, JSON.stringify(touchPrefsCache)); } catch (e) { /* ok */ }
    refreshFloating();
    return touchPrefs();
  }

  // Máquina pura: handle(ev) -> 'pass' (editor recebe) | 'consume'.
  // ev: { type:'down'|'move'|'up'|'cancel', id, pointerType, x, y, t }
  function createGestureMachine(cb) {
    cb = cb || {};
    const prefs = () => normalizeTouchPrefs(cb.prefs ? cb.prefs() : touchPrefs());
    const touches = new Map(); // id -> {x,y,downX,downY,downT,ignored,drawing}
    let mode = 'idle'; // idle|single|pan1|gesture|gesture1|suppressed
    let penDown = false, penSeenAt = -1e9;
    let gestureStartT = 0, maxTouches = 0, maxMove = 0, prevPair = null, longFired = false;
    const pair = () => [...touches.values()].slice(0, 2);
    const pairGeom = pts => ({
      cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2,
      dist: Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
      ang: Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x),
    });
    function fire(action, pt) {
      if (action && action !== 'off' && cb.onAction) cb.onAction(action, pt || {});
    }
    function reset() { mode = 'idle'; maxTouches = 0; maxMove = 0; prevPair = null; longFired = false; }
    const machine = {
      get mode() { return mode; },
      get touchCount() { return touches.size; },
      // Chamado pelo timer do attach: toque longo parado dispara a ação.
      checkLongPress(t) {
        const pr = prefs();
        if (mode !== 'single' && mode !== 'pan1') return false;
        if (longFired || pr.longPress === 'off' || touches.size !== 1) return false;
        const only = [...touches.values()][0];
        if (only.ignored || maxMove > 12 || t - only.downT < 550) return false;
        longFired = true;
        if (only.drawing && cb.onCancelStroke) cb.onCancelStroke();
        mode = 'suppressed';
        fire(pr.longPress, { x: only.x, y: only.y });
        return true;
      },
      handle(ev) {
        const pr = prefs();
        const t = ev.t != null ? ev.t : Date.now();
        if (ev.pointerType === 'pen') {
          penSeenAt = t;
          if (ev.type === 'down') penDown = true;
          if (ev.type === 'up' || ev.type === 'cancel') penDown = false;
          return 'pass';
        }
        if (ev.pointerType !== 'touch') return 'pass'; // mouse intacto
        if (ev.type === 'down') {
          const palmHit = pr.palm && (penDown || t - penSeenAt < 1500);
          const rec = { x: ev.x, y: ev.y, downX: ev.x, downY: ev.y, downT: t, ignored: palmHit, drawing: false };
          touches.set(ev.id, rec);
          if (touches.size === 1) {
            gestureStartT = t; maxTouches = 1; maxMove = 0; longFired = false;
            if (palmHit) { mode = 'suppressed'; return 'consume'; } // palma: não desenha
            if (pr.oneFinger === 'pan') { mode = 'pan1'; return 'consume'; }
            mode = 'single'; rec.drawing = true;
            return 'pass';
          }
          // 2º dedo (ou mais): vira gesto; desfaz o traço de 1 dedo.
          if (mode === 'single' && cb.onCancelStroke) cb.onCancelStroke();
          mode = 'gesture';
          maxTouches = Math.max(maxTouches, touches.size);
          prevPair = pairGeom(pair());
          return 'consume';
        }
        const rec = touches.get(ev.id);
        if (!rec) return mode === 'idle' ? 'pass' : 'consume';
        if (ev.type === 'move') {
          const dx = ev.x - rec.x, dy = ev.y - rec.y;
          rec.x = ev.x; rec.y = ev.y;
          maxMove = Math.max(maxMove, Math.hypot(ev.x - rec.downX, ev.y - rec.downY));
          if (mode === 'gesture' && touches.size >= 2) {
            const cur = pairGeom(pair());
            if (prevPair && !penDown && cb.onTransform) {
              let rot = ((cur.ang - prevPair.ang) * 180) / Math.PI;
              if (rot > 180) rot -= 360; else if (rot < -180) rot += 360;
              cb.onTransform({
                scale: pr.pinch ? cur.dist / prevPair.dist : 1,
                dx: pr.pan ? cur.cx - prevPair.cx : 0,
                dy: pr.pan ? cur.cy - prevPair.cy : 0,
                rotDeg: pr.rotate ? rot : 0,
                cx: cur.cx, cy: cur.cy,
              });
            }
            prevPair = cur;
            return 'consume';
          }
          if (mode === 'pan1') { if (cb.onPan) cb.onPan(dx, dy); return 'consume'; }
          if (mode === 'single') return 'pass';
          return 'consume'; // gesture1/suppressed: nada desenha até soltar tudo
        }
        if (ev.type === 'up' || ev.type === 'cancel') {
          const wasMode = mode;
          touches.delete(ev.id);
          if (wasMode === 'gesture' || wasMode === 'gesture1') {
            if (touches.size >= 2) { prevPair = pairGeom(pair()); return 'consume'; }
            if (touches.size === 1) { mode = 'gesture1'; return 'consume'; }
            // soltou tudo: toque rápido com 2/3 dedos vira ação
            if (ev.type === 'up' && t - gestureStartT < 350 && maxMove < 14) {
              if (maxTouches === 2) fire(pr.twoTap, { x: ev.x, y: ev.y });
              else if (maxTouches >= 3) fire(pr.threeTap, { x: ev.x, y: ev.y });
            }
            reset();
            return 'consume';
          }
          if (touches.size === 0) reset();
          if (wasMode === 'single') return 'pass';
          return 'consume';
        }
        return 'pass';
      },
    };
    return machine;
  }

  let touchDetected = false;
  const floatingMounts = [];
  function refreshFloating() {
    if (typeof document === 'undefined') return;
    const pr = touchPrefs();
    floatingMounts.forEach(m => {
      const show = pr.floatShow === 'always' || (pr.floatShow === 'auto' && touchDetected);
      m.el.style.display = show && pr.floatButtons.length ? 'flex' : 'none';
      m.el.style.left = pr.floatSide === 'left' ? '8px' : 'auto';
      m.el.style.right = pr.floatSide === 'right' ? '8px' : 'auto';
      m.el.innerHTML = '';
      TOUCH_BUTTONS.forEach(([id, icon, label]) => {
        if (!pr.floatButtons.includes(id) || !m.actions[id]) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bt-touch-float-btn';
        b.textContent = icon;
        b.title = label;
        b.setAttribute('aria-label', label);
        b.addEventListener('pointerdown', e => { e.stopPropagation(); });
        b.addEventListener('click', e => { e.stopPropagation(); m.actions[id](); });
        m.el.appendChild(b);
      });
    });
  }
  function mountFloating(container, actions) {
    if (!container || typeof document === 'undefined') return null;
    const el = document.createElement('div');
    el.className = 'bt-touch-float';
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', 'Botões de toque');
    container.appendChild(el);
    const mount = { el, actions: actions || {} };
    floatingMounts.push(mount);
    refreshFloating();
    return mount;
  }

  // Liga um palco: captura antes do editor; o que a máquina consome não
  // chega ao editor (2º dedo, gesto, palma, toque longo).
  function attach(el, opts) {
    if (!el || el.dataset.btTouchAttached) return null;
    el.dataset.btTouchAttached = '1';
    el.style.touchAction = 'none'; // só no palco: gestos do sistema nas bordas seguem livres
    const machine = createGestureMachine(opts || {});
    let longTimer = null;
    const toEv = (type, e) => ({ type, id: e.pointerId, pointerType: e.pointerType || 'mouse', x: e.clientX, y: e.clientY, t: e.timeStamp || Date.now() });
    const wrap = type => e => {
      if (e.pointerType === 'touch' && !touchDetected) { touchDetected = true; refreshFloating(); }
      const res = machine.handle(toEv(type, e));
      if (type === 'down' && e.pointerType === 'touch') {
        clearTimeout(longTimer);
        longTimer = setTimeout(() => machine.checkLongPress(Date.now()), 580);
      }
      if (type === 'up' || type === 'cancel') clearTimeout(longTimer);
      if (res === 'consume') { e.preventDefault(); e.stopPropagation(); }
    };
    el.addEventListener('pointerdown', wrap('down'), true);
    el.addEventListener('pointermove', wrap('move'), true);
    el.addEventListener('pointerup', wrap('up'), true);
    el.addEventListener('pointercancel', wrap('cancel'), true);
    return machine;
  }

  function openTouchSettings() {
    if (typeof document === 'undefined') return;
    const old = document.getElementById('bt-touch-settings');
    if (old) old.remove();
    const pr = touchPrefs();
    const prevFocus = document.activeElement;
    const ov = document.createElement('div');
    ov.id = 'bt-touch-settings';
    ov.className = 'overlay';
    ov.style.cssText = 'display:flex;z-index:220';
    const actOpts = sel => [['undo', 'Desfazer'], ['redo', 'Refazer'], ['eyedropper', 'Conta-gotas'], ['context', 'Menu de contexto'], ['off', 'Desligado']]
      .map(([v, l]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${l}</option>`).join('');
    ov.innerHTML = `
<div class="login-box bt-touch-box" role="dialog" aria-modal="true" aria-label="Toque e Gestos" style="width:min(520px,96vw);max-height:92vh;overflow:auto;gap:8px;display:flex;flex-direction:column">
  <div class="row" style="display:flex;align-items:center;justify-content:space-between;gap:6px">
    <strong>👆 Toque &amp; Gestos</strong>
    <button class="mini-btn" data-a="close" aria-label="Fechar">✕</button>
  </div>
  <p style="margin:0;font-size:11.5px;color:#8b949e">Vale nos editores de Imagens, Animação/Vídeo e Pintura 3D. Mouse e caneta não mudam. Ao entrar o 2º dedo, o traço em curso é desfeito sem deixar marca.</p>
  <label>Um dedo:
    <select data-k="oneFinger" style="width:100%">
      <option value="draw"${pr.oneFinger === 'draw' ? ' selected' : ''}>Desenhar / usar a ferramenta</option>
      <option value="pan"${pr.oneFinger === 'pan' ? ' selected' : ''}>Mover a tela (pan)</option>
    </select>
  </label>
  <fieldset style="border:1px solid var(--border);border-radius:7px">
    <legend>Dois dedos</legend>
    <label class="ed-chk"><input type="checkbox" data-k="pinch"${pr.pinch ? ' checked' : ''}> Pinça = zoom</label>
    <label class="ed-chk"><input type="checkbox" data-k="pan"${pr.pan ? ' checked' : ''}> Arrastar = mover a vista</label>
    <label class="ed-chk"><input type="checkbox" data-k="rotate"${pr.rotate ? ' checked' : ''}> Girar = girar a vista (no 3D, orbita a câmera)</label>
  </fieldset>
  <label>Toque rápido com 2 dedos: <select data-k="twoTap" style="width:100%">${actOpts(pr.twoTap)}</select></label>
  <label>Toque rápido com 3 dedos: <select data-k="threeTap" style="width:100%">${actOpts(pr.threeTap)}</select></label>
  <label>Toque longo (1 dedo parado): <select data-k="longPress" style="width:100%">${actOpts(pr.longPress)}</select></label>
  <label class="ed-chk" title="Com a caneta ativa ou recém-usada, o toque da palma não desenha — só vale para gesto"><input type="checkbox" data-k="palm"${pr.palm ? ' checked' : ''}> Rejeição de palma (caneta ativa ⇒ toque não desenha)</label>
  <fieldset style="border:1px solid var(--border);border-radius:7px">
    <legend>Botões flutuantes na borda do palco</legend>
    <label>Mostrar:
      <select data-k="floatShow" style="width:100%">
        <option value="auto"${pr.floatShow === 'auto' ? ' selected' : ''}>Só depois do 1º toque</option>
        <option value="always"${pr.floatShow === 'always' ? ' selected' : ''}>Sempre</option>
        <option value="never"${pr.floatShow === 'never' ? ' selected' : ''}>Nunca</option>
      </select>
    </label>
    <label>Lado:
      <select data-k="floatSide" style="width:100%">
        <option value="right"${pr.floatSide === 'right' ? ' selected' : ''}>Direito</option>
        <option value="left"${pr.floatSide === 'left' ? ' selected' : ''}>Esquerdo</option>
      </select>
    </label>
    <div style="display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:4px">
      ${TOUCH_BUTTONS.map(([id, icon, label]) => `<label class="ed-chk"><input type="checkbox" data-btn="${id}"${pr.floatButtons.includes(id) ? ' checked' : ''}> ${icon} ${label}</label>`).join('')}
    </div>
  </fieldset>
  <div class="row" style="justify-content:flex-end;gap:6px">
    <button class="mini-btn" data-a="reset">Restaurar padrão</button>
    <button class="mini-btn key-save" data-a="done">Pronto</button>
  </div>
</div>`;
    document.body.appendChild(ov);
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      ov.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
    };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    ov.querySelector('[data-a="close"]').onclick = close;
    ov.querySelector('[data-a="done"]').onclick = close;
    ov.querySelector('[data-a="reset"]').onclick = () => { setTouchPrefs({ ...TOUCH_DEFAULTS }); close(); openTouchSettings(); };
    ov.querySelectorAll('[data-k]').forEach(el => {
      el.addEventListener('change', () => {
        setTouchPrefs({ [el.dataset.k]: el.type === 'checkbox' ? el.checked : el.value });
      });
    });
    ov.querySelectorAll('[data-btn]').forEach(el => {
      el.addEventListener('change', () => {
        const btns = [...ov.querySelectorAll('[data-btn]:checked')].map(x => x.dataset.btn);
        setTouchPrefs({ floatButtons: btns });
      });
    });
    const first = ov.querySelector('select, input, button');
    if (first) first.focus();
  }

  const BtTouch = {
    prefs: touchPrefs, setPrefs: setTouchPrefs, normalize: normalizeTouchPrefs,
    createGestureMachine, attach, mountFloating, openSettings: openTouchSettings,
    DEFAULTS: TOUCH_DEFAULTS, BUTTONS: TOUCH_BUTTONS,
  };
  window.BtTouch = BtTouch;

  const api = {
    stamp, gate, newStroke, spray, reflect,
    list, current, setCurrent, loadLibrary, importFiles, addTipFromCanvas, deleteTip, openLibrary, previewStroke,
    isArtTip, normalizeArtCfg, artDims, artNaturalLength, artSourceU, pathLength, resamplePath, artSlicePlan,
    drawArtPath, prepareArtCanvas, addArtBrushFromCanvas, duplicateTip, openArtDialog, importArtFiles, ART_DEFAULTS, ART_MAX_SIDE,
    imageToMask, getMask, DEFAULT_CFG, dir: '',
    penPrefs, setPenPrefs, pressureFactor, mapPressure, sampleEvent, coalesced, notePointer, mountPenControls, PEN_DEFAULTS,
    stabPrefs, setStabPrefs, normalizeStabPrefs, stabilizePoint, finishStabilizer, cancelStabilizer, stabilizerPreview, STAB_DEFAULTS, STAB_MAX_LAG,
    _hexToRgb: hexToRgb,
  };
  window.BtBrush = api;
  // carrega as pontas salvas sem travar a abertura
  setTimeout(() => { loadLibrary().catch(() => { /* ok */ }); mountPenControls(); }, 1500);
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountPenControls);
    else mountPenControls();
  }
})();

// BiazziTech Studio — texto editável e letreiros/onomatopeias estilo WordArt (sem dependências).
//
//   BtTextArt.render(td) -> { canvas, w, h }   imagem do texto já com efeitos, distorção, escala e giro
//   BtTextArt.defaults(kind, docW, docH)       textData padrão ('text' = ferramenta T, 'wordart' = letreiro)
//   BtTextArt.PRESETS / WARPS / FONTS          listas para a interface
//
// textData (td) — guardado na camada; mudar qualquer campo e chamar render de novo reproduz a arte:
//   text, font, size, bold, italic, align ('left'|'center'|'right'), letterSpacing (px), lineHeight (x)
//   color, fillType ('solid'|'gradient'), color2, gradDir ('v'|'h')
//   stroke {color,width}, stroke2 {color,width} (contorno externo), shadow {color,dx,dy,blur}
//   extrude {depth,color,angle}  (efeito 3D), jitter 0..100 (letras tremidas/tortas)
//   warp {type, amount -100..100}, rotation (graus), scaleX/scaleY (%), crisp (pixel nítido)
//   cx, cy  (centro na tela) — usados por quem desenha a camada, não por render
(function (root) {
  'use strict';

  const FONTS = ['Impact', 'Arial Black', 'Comic Sans MS', 'Arial', 'Verdana', 'Trebuchet MS', 'Georgia',
    'Times New Roman', 'Courier New', 'Segoe UI', 'Segoe Print', 'Segoe Script'];

  const WARPS = [
    ['none', 'Nenhuma'], ['arc', 'Arco (para cima)'], ['arcLower', 'Arco (para baixo)'], ['arch', 'Arco inflado'],
    ['bulge', 'Inflar / Apertar'], ['wave', 'Onda'], ['flag', 'Bandeira'], ['rise', 'Subir'],
    ['perspective', 'Perspectiva'], ['shear', 'Inclinar'],
  ];

  function defaults(kind, docW, docH) {
    const base = Math.max(6, Math.round(Math.min(docW || 256, docH || 256) * (kind === 'wordart' ? 0.22 : 0.12)));
    const td = {
      kind: kind || 'text', text: kind === 'wordart' ? 'POW!' : 'Texto', font: kind === 'wordart' ? 'Impact' : 'Arial',
      size: base, bold: kind === 'wordart', italic: false, align: 'center', letterSpacing: 0, lineHeight: 1.15,
      color: kind === 'wordart' ? '#ffd400' : '#ffffff', fillType: 'solid', color2: '#ff6a00', gradDir: 'v',
      stroke: { color: '#111111', width: 0 }, stroke2: { color: '#ffffff', width: 0 },
      shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, extrude: { depth: 0, color: '#9c1d00', angle: 45 },
      jitter: 0, crack: 0, warp: { type: 'none', amount: 0 }, rotation: 0, scaleX: 100, scaleY: 100, crisp: false,
      cx: Math.round((docW || 256) / 2), cy: Math.round((docH || 256) / 2),
    };
    if (kind === 'wordart') Object.assign(td, presetStyle('pow', base));
    return td;
  }

  // Estilos prontos de quadrinhos (o tamanho base escala contornos e profundidade)
  function presetStyle(id, size) {
    const s = Math.max(6, size || 48), k = v => Math.max(1, Math.round(s * v));
    const P = {
      pow: { text: 'POW!', font: 'Impact', bold: true, fillType: 'gradient', color: '#fff200', color2: '#ff8a00', gradDir: 'v',
        stroke: { color: '#111111', width: k(0.07) }, stroke2: { color: '#ffffff', width: k(0.07) }, extrude: { depth: k(0.12), color: '#b3122e', angle: 45 },
        shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, jitter: 0, warp: { type: 'bulge', amount: 30 }, rotation: -8 },
      boom: { text: 'BOOM!', font: 'Impact', bold: true, fillType: 'gradient', color: '#ffe066', color2: '#ff3d00', gradDir: 'v',
        stroke: { color: '#1a0500', width: k(0.08) }, stroke2: { color: '#ffd400', width: k(0.06) }, extrude: { depth: k(0.1), color: '#5c0d00', angle: 60 },
        shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, jitter: 35, warp: { type: 'arch', amount: 40 }, rotation: 0 },
      crash: { text: 'CRASH!', font: 'Arial Black', bold: true, fillType: 'solid', color: '#ffffff', color2: '#cccccc', gradDir: 'v',
        stroke: { color: '#000000', width: k(0.08) }, stroke2: { color: '#e01b24', width: k(0.05) }, extrude: { depth: 0, color: '#000000', angle: 45 },
        shadow: { color: '#000000', dx: k(0.05), dy: k(0.05), blur: 0 }, jitter: 55, warp: { type: 'shear', amount: 35 }, rotation: -5 },
      splash: { text: 'SPLASH!', font: 'Comic Sans MS', bold: true, fillType: 'gradient', color: '#bdf3ff', color2: '#0077d6', gradDir: 'v',
        stroke: { color: '#003a66', width: k(0.06) }, stroke2: { color: '#ffffff', width: k(0.05) }, extrude: { depth: 0, color: '#003a66', angle: 45 },
        shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, jitter: 10, warp: { type: 'wave', amount: 45 }, rotation: 0 },
      zzz: { text: 'Zzz...', font: 'Comic Sans MS', bold: true, fillType: 'solid', color: '#c9b6ff', color2: '#7a5cff', gradDir: 'v',
        stroke: { color: '#2b1a66', width: k(0.05) }, stroke2: { color: '#ffffff', width: 0 }, extrude: { depth: 0, color: '#2b1a66', angle: 45 },
        shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, jitter: 0, warp: { type: 'rise', amount: 45 }, rotation: -4 },
      scream: { text: 'AAAAH!', font: 'Impact', bold: true, fillType: 'gradient', color: '#ff5252', color2: '#8b0000', gradDir: 'h',
        stroke: { color: '#ffffff', width: k(0.05) }, stroke2: { color: '#000000', width: k(0.05) }, extrude: { depth: 0, color: '#000000', angle: 45 },
        shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, jitter: 30, warp: { type: 'perspective', amount: 55 }, rotation: 0 },
      sign: { text: 'LETREIRO', font: 'Arial Black', bold: true, fillType: 'solid', color: '#ffffff', color2: '#dddddd', gradDir: 'v',
        stroke: { color: '#1b2a4a', width: k(0.06) }, stroke2: { color: '#ffffff', width: 0 }, extrude: { depth: k(0.06), color: '#1b2a4a', angle: 90 },
        shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, jitter: 0, warp: { type: 'flag', amount: 25 }, rotation: 0 },
      neon: { text: 'NEON', font: 'Verdana', bold: true, fillType: 'solid', color: '#ffe3fb', color2: '#ff2fd1', gradDir: 'v',
        stroke: { color: '#ff2fd1', width: k(0.04) }, stroke2: { color: '#ffffff', width: 0 }, extrude: { depth: 0, color: '#000000', angle: 45 },
        shadow: { color: '#ff2fd1', dx: 0, dy: 0, blur: k(0.25) }, jitter: 0, warp: { type: 'none', amount: 0 }, rotation: 0 },
      crack: { text: 'ARRGHH!!', font: 'Impact', bold: true, fillType: 'solid', color: '#1b1b1b', color2: '#555555', gradDir: 'v',
        stroke: { color: '#ffffff', width: k(0.035) }, stroke2: { color: '#000000', width: 0 }, extrude: { depth: 0, color: '#000000', angle: 45 },
        shadow: { color: '#000000', dx: 0, dy: 0, blur: 0 }, jitter: 42, crack: 78, warp: { type: 'perspective', amount: -45 }, rotation: 14 },
    };
    return Object.assign({ crack: 0 }, JSON.parse(JSON.stringify(P[id] || P.pow)));
  }
  const PRESETS = [['pow', '💥 POW!'], ['boom', '🔥 BOOM!'], ['crash', '⚡ CRASH!'], ['splash', '💦 SPLASH!'],
    ['zzz', '💤 Zzz...'], ['scream', '😱 AAAAH!'], ['crack', '💢 ARRGHH!!'], ['sign', '🪧 Letreiro'], ['neon', '✨ Neon']];

  // pseudo-aleatório estável por letra (o mesmo texto sempre sai igual)
  function rnd(i, salt) {
    const x = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function makeCanvas(w, h) {
    const c = (typeof OffscreenCanvas !== 'undefined' && root.__btUseOffscreen) ? new OffscreenCanvas(w, h) : document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }

  function fontStr(td, size) {
    return `${td.italic ? 'italic ' : ''}${td.bold ? 'bold ' : ''}${Math.max(1, size)}px "${td.font || 'Arial'}", sans-serif`;
  }

  // 1) Texto plano com todos os efeitos de pintura (sem distorção)
  function renderFlat(td) {
    const size = Math.max(1, Number(td.size) || 16);
    const lines = String(td.text == null ? '' : td.text).split('\n');
    const meas = makeCanvas(4, 4).getContext('2d');
    meas.font = fontStr(td, size);
    const ls = Number(td.letterSpacing) || 0;
    const jit = Math.max(0, Math.min(100, Number(td.jitter) || 0)) / 100;
    const lineH = size * (Number(td.lineHeight) || 1.15);
    const lineInfo = lines.map(line => {
      const chars = [...line];
      const widths = chars.map(ch => meas.measureText(ch).width);
      const w = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * ls;
      return { chars, widths, w };
    });
    const textW = Math.max(1, ...lineInfo.map(l => l.w));
    const textH = Math.max(1, lineH * lines.length);
    const sw1 = Math.max(0, Number(td.stroke && td.stroke.width) || 0);
    const sw2 = Math.max(0, Number(td.stroke2 && td.stroke2.width) || 0);
    const ex = td.extrude || {}, depth = Math.max(0, Number(ex.depth) || 0);
    const ang = (Number(ex.angle) || 45) * Math.PI / 180;
    const sh = td.shadow || {};
    const shBlur = Math.max(0, Number(sh.blur) || 0), shDx = Number(sh.dx) || 0, shDy = Number(sh.dy) || 0;
    const pad = Math.ceil(sw1 + sw2 * 2 + depth + shBlur * 2 + Math.abs(shDx) + Math.abs(shDy) + size * (0.25 + jit * 0.4)) + 2;
    const W = textW + pad * 2, H = textH + pad * 2;
    const c = makeCanvas(W, H);
    const ctx = c.getContext('2d');
    ctx.font = fontStr(td, size);
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    // posição de cada letra (com tremido)
    const glyphs = [];
    let gi = 0;
    lineInfo.forEach((li, row) => {
      let x = pad + (td.align === 'left' ? 0 : td.align === 'right' ? textW - li.w : (textW - li.w) / 2);
      const y = pad + row * lineH + lineH / 2;
      li.chars.forEach((ch, k) => {
        const w = li.widths[k];
        const alt = (gi % 2 ? 1 : -1);
        glyphs.push({
          ch, x, y: y + (jit ? ((rnd(gi, 1) - 0.5) * 0.28 + alt * 0.12) * size * jit : 0), w,
          rot: jit ? ((rnd(gi, 2) - 0.5) * 0.55 + alt * 0.14) * jit : 0,
          sc: jit ? 1 + (rnd(gi, 3) - 0.5) * 0.35 * jit : 1,
        });
        x += w + ls;
        gi++;
      });
    });

    const pass = (fn, ox, oy) => {
      glyphs.forEach(g => {
        if (!g.ch.trim()) return;
        ctx.save();
        ctx.translate(g.x + g.w / 2 + (ox || 0), g.y + (oy || 0));
        if (g.rot) ctx.rotate(g.rot);
        if (g.sc !== 1) ctx.scale(g.sc, g.sc);
        fn(g.ch, -g.w / 2);
        ctx.restore();
      });
    };
    const strokeAll = (color, width, ox, oy) => {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      pass((ch, x) => ctx.strokeText(ch, x, 0), ox, oy);
    };
    const fillAll = (style, ox, oy) => {
      ctx.fillStyle = style;
      pass((ch, x) => ctx.fillText(ch, x, 0), ox, oy);
    };
    const outerW = sw1 * 2 + sw2 * 2; // largura total do contorno mais externo

    // sombra (desenha a silhueta inteira deslocada/borrada)
    if (shBlur > 0 || shDx || shDy) {
      ctx.save();
      ctx.shadowColor = sh.color || '#000';
      ctx.shadowBlur = shBlur;
      ctx.shadowOffsetX = shDx;
      ctx.shadowOffsetY = shDy;
      if (outerW > 0) strokeAll(sh.color || '#000', outerW);
      fillAll(sh.color || '#000');
      ctx.restore();
    }
    // 3D (extrusão): várias cópias da silhueta indo para trás
    if (depth > 0) {
      const dx = Math.cos(ang), dy = Math.sin(ang);
      for (let d = Math.round(depth); d >= 1; d--) {
        if (outerW > 0) strokeAll(ex.color || '#000', outerW, dx * d, dy * d);
        fillAll(ex.color || '#000', dx * d, dy * d);
      }
    }
    if (sw2 > 0) strokeAll(td.stroke2.color || '#fff', outerW);
    if (sw1 > 0) strokeAll(td.stroke.color || '#000', sw1 * 2);
    let fill = td.color || '#fff';
    if (td.fillType === 'gradient') {
      const g = td.gradDir === 'h' ? ctx.createLinearGradient(pad, 0, pad + textW, 0) : ctx.createLinearGradient(0, pad, 0, pad + textH);
      g.addColorStop(0, td.color || '#fff');
      g.addColorStop(1, td.color2 || '#000');
      fill = g;
    }
    fillAll(fill);
    return c;
  }

  // 2) Distorções por coluna (deslocamento vertical dy e escala vertical s para cada coluna)
  function columnWarp(type, A, u, H) {
    const q = 1 - u * u;
    switch (type) {
      case 'arc': return { dy: -A * H * 0.6 * q, s: 1 };
      case 'arcLower': return { dy: A * H * 0.6 * q, s: 1 };
      case 'arch': return { dy: -A * H * 0.45 * q, s: 1 + A * 0.35 * q };
      case 'bulge': return { dy: 0, s: Math.max(0.15, 1 + A * 0.7 * q) };
      case 'wave': return { dy: A * H * 0.3 * Math.sin(u * Math.PI * 2), s: 1 };
      case 'flag': { const t = (u + 1) * Math.PI * 1.25; return { dy: A * H * 0.22 * Math.sin(t), s: 1 + A * 0.12 * Math.cos(t) }; }
      case 'rise': return { dy: -A * H * 0.45 * (u + 1) / 2, s: 1 };
      case 'perspective': return { dy: 0, s: Math.max(0.12, 1 + A * 0.6 * u) };
      default: return { dy: 0, s: 1 };
    }
  }

  function warpCanvas(src, type, amount) {
    const A = Math.max(-1, Math.min(1, (Number(amount) || 0) / 100));
    if (!type || type === 'none' || !A) return src;
    const W = src.width, H = src.height;
    if (type === 'shear') {
      const off = A * H * 0.5;
      const out = makeCanvas(W + Math.abs(off), H);
      const ctx = out.getContext('2d');
      for (let y = 0; y < H; y++) {
        const dx = off * (1 - y / H) + (off < 0 ? -off : 0); // topo vai para o lado, base fica
        ctx.drawImage(src, 0, y, W, 1, dx, y, W, 1);
      }
      return out;
    }
    const cols = new Array(W);
    let minTop = Infinity, maxBot = -Infinity;
    for (let x = 0; x < W; x++) {
      const u = ((x + 0.5) / W) * 2 - 1;
      const { dy, s } = columnWarp(type, A, u, H);
      const top = dy + (H - H * s) / 2;
      cols[x] = { top, h: H * s };
      if (top < minTop) minTop = top;
      if (top + H * s > maxBot) maxBot = top + H * s;
    }
    const out = makeCanvas(W, maxBot - minTop);
    const ctx = out.getContext('2d');
    for (let x = 0; x < W; x++) ctx.drawImage(src, x, 0, 1, H, x, cols[x].top - minTop, 1, cols[x].h);
    return out;
  }

  // corta as bordas transparentes
  function trim(c) {
    const ctx = c.getContext('2d');
    const { width: W, height: H } = c;
    const d = ctx.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (d[(y * W + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return makeCanvas(1, 1);
    const out = makeCanvas(x1 - x0 + 1, y1 - y0 + 1);
    out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  // Fissuras e lascas ("craquelado") sobre o texto já deformado.
  function applyCrackEffect(c, amount, seedText) {
    const k = Math.max(0, Math.min(100, Number(amount) || 0)) / 100;
    if (k <= 0) return c;
    const W = c.width, H = c.height;
    if (W < 4 || H < 4) return c;
    const ctx = c.getContext('2d');
    let seed = 17;
    const s = String(seedText || '');
    for (let i = 0; i < s.length; i++) seed = (seed * 31 + s.charCodeAt(i)) % 9973;
    const unit = Math.max(1, Math.min(W, H) * 0.012);
    const lines = Math.max(4, Math.round((8 + (W / Math.max(16, H)) * 6) * k));
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000';
    ctx.fillStyle = '#000';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < lines; i++) {
      let x = rnd(seed + i * 13, 41) * W;
      let y = rnd(seed + i * 13, 42) * H;
      const segs = 4 + Math.floor(rnd(seed + i, 43) * 5);
      let ang = rnd(seed + i, 44) * Math.PI * 2;
      const step = Math.max(4, Math.min(W, H) * (0.08 + 0.12 * rnd(seed + i, 45)));
      ctx.lineWidth = Math.max(0.8, unit * (0.65 + 1.4 * rnd(seed + i, 46)) * (0.55 + 0.45 * k));
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let j = 0; j < segs; j++) {
        ang += (rnd(seed + i * 19 + j, 47) - 0.5) * 1.6;
        x += Math.cos(ang) * step * (0.6 + 0.8 * rnd(seed + i * 19 + j, 48));
        y += Math.sin(ang) * step * (0.6 + 0.8 * rnd(seed + i * 19 + j, 49));
        ctx.lineTo(x, y);
        if (j === 1 && rnd(seed + i, 50) > 0.45) {
          const bAng = ang + (rnd(seed + i, 51) > 0.5 ? 0.9 : -0.9);
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(bAng) * step * 0.75, y + Math.sin(bAng) * step * 0.75);
          ctx.moveTo(x, y);
        }
      }
      ctx.stroke();
    }
    const specks = Math.round(lines * (5 + 8 * k));
    for (let i = 0; i < specks; i++) {
      const sx = rnd(seed + i * 7, 61) * W;
      const sy = rnd(seed + i * 7, 62) * H;
      const sw = Math.max(1, unit * (0.5 + 1.6 * rnd(seed + i, 63)));
      const sh = Math.max(1, unit * (0.4 + 1.3 * rnd(seed + i, 64)));
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rnd(seed + i, 65) * Math.PI);
      ctx.fillRect(-sw / 2, -sh / 2, sw, sh);
      ctx.restore();
    }
    ctx.restore();
    return c;
  }

  function render(td) {
    let c = renderFlat(td || {});
    c = warpCanvas(c, td.warp && td.warp.type, td.warp && td.warp.amount);
    applyCrackEffect(c, td.crack, td.text);
    const sx = Math.max(1, Number(td.scaleX) || 100) / 100, sy = Math.max(1, Number(td.scaleY) || 100) / 100;
    const rot = (Number(td.rotation) || 0) * Math.PI / 180;
    if (sx !== 1 || sy !== 1 || rot) {
      const w = c.width * sx, h = c.height * sy;
      const cos = Math.abs(Math.cos(rot)), sin = Math.abs(Math.sin(rot));
      const out = makeCanvas(w * cos + h * sin + 2, w * sin + h * cos + 2);
      const ctx = out.getContext('2d');
      ctx.translate(out.width / 2, out.height / 2);
      ctx.rotate(rot);
      ctx.drawImage(c, -w / 2, -h / 2, w, h);
      c = out;
    }
    c = trim(c);
    if (td.crisp) { // pixel nítido: sem meio-termo de transparência (bom para pixel art)
      const ctx = c.getContext('2d');
      const img = ctx.getImageData(0, 0, c.width, c.height);
      const d = img.data;
      for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 110 ? 255 : 0;
      ctx.putImageData(img, 0, 0);
    }
    return { canvas: c, w: c.width, h: c.height };
  }


  // ---------------- Editor de Onomatopeias / Letreiros (compartilhado pelos editores) ----------------
  // opts: { td (já preparado), editing (bool), onApply(td), hint }
  function openWordArtEditor(opts) {
    const TA = root.BtTextArt;
    const td = opts.td;
    const editing = !!opts.editing;
    const old = document.getElementById('ed-wordart-modal');
    if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'ed-wordart-modal';
    ov.className = 'overlay';
    ov.style.cssText = 'display:flex;z-index:120;background:rgba(0,0,0,0.22)';
    const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const opt = (list, cur) => list.map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`).join('');
    const fontList = fontNames().includes(td.font) ? fontNames() : [td.font, ...fontNames()];
    const fonts = fontList.map(f => `<option value="${esc(f)}"${f === td.font ? ' selected' : ''} style="font-family:'${esc(f)}'">${esc(f)}</option>`).join('');
    const num = (k, min, max, step, w) => `<input data-k="${k}" type="number" min="${min}" max="${max}" step="${step || 1}" style="width:${w || 58}px">`;
    const rng = (k, min, max) => `<input data-k="${k}" type="range" min="${min}" max="${max}" style="flex:1;min-width:90px">`;
    const col = k => `<input data-k="${k}" type="color" style="width:30px;height:22px;padding:0;border:none">`;
    const chk = k => `<input data-k="${k}" type="checkbox">`;
    const L = (t, inner) => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px">${t} ${inner}</label>`;
    ov.innerHTML = `
<div class="login-box ed-wordart-box" style="width:min(780px,96vw);max-height:92vh;overflow:auto;gap:8px">
  <div class="row" data-drag-handle style="justify-content:space-between;cursor:move;user-select:none" title="Arraste para mover">
    <strong>💥 ${editing ? 'Editar' : 'Novo'} Letreiro / Onomatopeia <span style="font-weight:400;color:#8b949e;font-size:11.5px">(vira camada de texto editável)</span></strong>
    <button class="mini-btn" data-act="cancel">✕</button>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:10px">
    <div style="flex:1 1 300px;min-width:240px;display:flex;flex-direction:column;gap:6px">
      <div data-p="wrap" style="height:220px;border:1px solid var(--border);border-radius:8px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:repeating-conic-gradient(#2a303b 0% 25%, #1a1e26 0% 50%) 50% / 16px 16px">
        <canvas data-p="prev"></canvas>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:4px">${TA.PRESETS.map(([id, t]) => `<button class="mini-btn" data-preset="${id}" title="Aplicar o estilo ${t} (mantém o texto que você digitou)">${t}</button>`).join('')}</div>
      <textarea data-k="text" rows="2" placeholder="Texto do letreiro (Enter quebra linha)" style="width:100%;padding:6px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:4px;font-size:15px"></textarea>
    </div>
    <div style="flex:1 1 300px;min-width:240px;display:flex;flex-direction:column;gap:7px">
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <select data-k="font" style="flex:1;min-width:120px">${fonts}</select>
        ${L('Tam:', num('size', 4, 600))} ${L('<b>Negrito</b>', chk('bold'))} ${L('<i>Itálico</i>', chk('italic'))}
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${L('Preench.:', `<select data-k="fillType">${opt([['solid', 'Cor'], ['gradient', 'Degradê']], td.fillType)}</select>`)}
        ${col('color')} ${col('color2')}
        <select data-k="gradDir" title="Direção do degradê">${opt([['v', '↕'], ['h', '↔']], td.gradDir)}</select>
        ${L('Espaço:', num('letterSpacing', -50, 200, 1, 50))}
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${L('Contorno:', col('stroke.color') + num('stroke.width', 0, 200, 1, 48))}
        ${L('Externo:', col('stroke2.color') + num('stroke2.width', 0, 200, 1, 48))}
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${L('3D:', col('extrude.color') + num('extrude.depth', 0, 300, 1, 48))}
        ${L('Ângulo:', num('extrude.angle', -180, 180, 5, 52))}
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${L('Sombra:', col('shadow.color') + num('shadow.blur', 0, 200, 1, 44))}
        ${L('dx', num('shadow.dx', -200, 200, 1, 48))} ${L('dy', num('shadow.dy', -200, 200, 1, 48))}
      </div>
      <div style="border-top:1px dashed var(--border);padding-top:6px;display:flex;flex-direction:column;gap:6px">
        <div class="row" style="gap:8px">
          ${L('Distorção:', `<select data-k="warp.type">${opt(TA.WARPS, td.warp.type)}</select>`)}
          ${rng('warp.amount', -100, 100)} <span data-v="warp.amount" style="width:34px;font-size:11px"></span>
        </div>
        <div class="row" style="gap:8px">${L('Tremido:', '')}${rng('jitter', 0, 100)} <span data-v="jitter" style="width:34px;font-size:11px"></span></div>
        <div class="row" style="gap:8px">${L('Craquelado:', '')}${rng('crack', 0, 100)} <span data-v="crack" style="width:34px;font-size:11px"></span></div>
        <div class="row" style="gap:8px">${L('Girar:', '')}${rng('rotation', -180, 180)} <span data-v="rotation" style="width:34px;font-size:11px"></span></div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          ${L('Largura %', num('scaleX', 10, 400, 5))} ${L('Altura %', num('scaleY', 10, 400, 5))}
          ${L('Pixel nítido', chk('crisp'))}
        </div>
      </div>
    </div>
  </div>
  <div class="row" style="justify-content:space-between;gap:6px;flex-wrap:wrap">
    <span style="font-size:11px;color:#8b949e">${opts.hint || 'Depois: arraste com a ferramenta <b>T</b> para mover; duplo clique para editar; <b>🖼</b> na camada converte em imagem.'}</span>
    <div class="row" style="gap:6px">
      <button class="mini-btn" data-act="cancel">Cancelar</button>
      <button class="mini-btn key-save" data-act="ok">${editing ? '✔ Atualizar Letreiro' : '✔ Criar Camada'}</button>
    </div>
  </div>
</div>`;
    const q = sel => ov.querySelector(sel);
    const getPath = (o, k) => k.split('.').reduce((a, p) => (a ? a[p] : undefined), o);
    const setPath = (o, k, v) => { const ps = k.split('.'); let a = o; ps.slice(0, -1).forEach(p => { a[p] = a[p] || {}; a = a[p]; }); a[ps[ps.length - 1]] = v; };
    const fields = () => ov.querySelectorAll('[data-k]');
    const writeAll = () => fields().forEach(el => {
      const v = getPath(td, el.dataset.k);
      if (v === undefined) return;
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    });
    const readAll = () => fields().forEach(el => {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'number' || el.type === 'range') v = Number(v) || 0;
      setPath(td, el.dataset.k, v);
    });
    const prev = q('[data-p="prev"]');
    const wrap = q('[data-p="wrap"]');
    let raf = 0;
    const redraw = () => {
      ov.querySelectorAll('[data-v]').forEach(sp => { sp.textContent = String(getPath(td, sp.dataset.v)); });
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          const r = TA.render(td);
          prev.width = r.w; prev.height = r.h;
          prev.getContext('2d').drawImage(r.canvas, 0, 0);
          const bw = Math.max(40, wrap.clientWidth - 16), bh = Math.max(40, wrap.clientHeight - 16);
          const fit = Math.min(bw / r.w, bh / r.h);
          const k = Math.min(fit, Math.max(1, Math.floor(fit))); // texto pequeno (pixel art) ganha zoom inteiro
          prev.style.width = Math.max(1, Math.round(r.w * (fit < 1 ? fit : k))) + 'px';
          prev.style.height = Math.max(1, Math.round(r.h * (fit < 1 ? fit : k))) + 'px';
          prev.style.imageRendering = td.crisp ? 'pixelated' : 'auto';
        } catch (e) { console.warn('prévia do letreiro', e); }
      });
    };
    const onEdit = () => { readAll(); redraw(); };
    ov.addEventListener('input', onEdit);
    ov.addEventListener('change', onEdit);
    ov.querySelectorAll('[data-preset]').forEach(b => {
      b.onclick = () => {
        readAll();
        const typed = String(td.text || '');
        const isPresetText = !typed.trim() || TA.PRESETS.some(([id]) => TA.presetStyle(id, td.size).text === typed);
        Object.assign(td, JSON.parse(JSON.stringify(TA.presetStyle(b.dataset.preset, td.size))));
        if (!isPresetText) td.text = typed; // mantém o texto que o usuário digitou
        writeAll();
        redraw();
      };
    });
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } else e.stopPropagation(); };
    const close = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); };
    const box = q('.ed-wordart-box'), handle = q('[data-drag-handle]');
    if (box && handle) {
      let drag = null;
      handle.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('button,input,select,textarea,a')) return;
        const r = box.getBoundingClientRect();
        box.style.position = 'fixed';
        box.style.margin = '0';
        box.style.left = r.left + 'px';
        box.style.top = r.top + 'px';
        drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        handle.setPointerCapture && handle.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      handle.addEventListener('pointermove', e => {
        if (!drag) return;
        const maxX = Math.max(0, window.innerWidth - box.offsetWidth);
        const maxY = Math.max(0, window.innerHeight - Math.min(box.offsetHeight, 60));
        box.style.left = Math.max(0, Math.min(maxX, e.clientX - drag.dx)) + 'px';
        box.style.top = Math.max(0, Math.min(maxY, e.clientY - drag.dy)) + 'px';
      });
      const endDrag = () => { drag = null; };
      handle.addEventListener('pointerup', endDrag);
      handle.addEventListener('pointercancel', endDrag);
    }
    // as teclas digitadas aqui não podem virar atalhos do editor (B, E, Ctrl+Z...)
    ov.addEventListener('keydown', e => e.stopPropagation());
    document.addEventListener('keydown', onKey, true);
    ov.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    q('[data-act="ok"]').onclick = () => {
      readAll();
      if (!String(td.text).trim()) { alert('Digite o texto do letreiro.'); return; }
      close();
      const go = () => { if (opts.onApply) opts.onApply(td); };
      if (root.BtFonts) root.BtFonts.ensure(td.font).then(go, go); else go();
    };
    if (root.BtFonts) { // fontes importadas e do sistema
      const fsel = ov.querySelector('[data-k="font"]');
      root.BtFonts.fillSelect(fsel, FONTS, td.font);
      fsel.closest('.row').after(root.BtFonts.controls(fsel, FONTS, () => { readAll(); redraw(); }));
      root.BtFonts.ensure(td.font).then(ok => { if (ok) redraw(); });
    }
    document.body.appendChild(ov);
    writeAll();
    redraw();
    setTimeout(() => { const t = q('[data-k="text"]'); if (t) { t.focus(); t.select(); } }, 30);
  }

  // ---------------- Janela de texto simples (ferramenta T) ----------------
  // opts: { td, editing, onApply(td), onWordArt(td) }
  function openTextDialog(opts) {
    const td = opts.td;
    const old = document.getElementById('bt-text-dialog');
    if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'bt-text-dialog';
    ov.className = 'overlay';
    ov.style.cssText = 'display:flex;z-index:120;background:rgba(0,0,0,0.22)';
    const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const fontList = fontNames().includes(td.font) ? fontNames() : [td.font, ...fontNames()];
    ov.innerHTML = `
<div class="login-box" style="width:min(400px,94vw);gap:8px">
  <div class="row" style="justify-content:space-between"><strong>🔤 ${opts.editing ? 'Editar Texto (camada editável)' : 'Inserir Texto (nova camada editável)'}</strong><button class="mini-btn" data-a="x">✕</button></div>
  <textarea data-a="text" rows="3" style="width:100%;padding:6px;background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:4px"></textarea>
  <div class="row" style="gap:6px;flex-wrap:wrap">
    <select data-a="font" style="flex:1">${fontList.map(f => `<option value="${esc(f)}" style="font-family:'${esc(f)}'">${esc(f)}</option>`).join('')}</select>
    <label style="font-size:11.5px">Tam(px): <input data-a="size" type="number" min="4" max="600" style="width:62px"></label>
  </div>
  <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
    <label style="font-size:11.5px;display:inline-flex;align-items:center;gap:4px"><input data-a="bold" type="checkbox"> Negrito</label>
    <label style="font-size:11.5px;display:inline-flex;align-items:center;gap:4px"><input data-a="italic" type="checkbox"> Itálico</label>
    <label style="font-size:11.5px;display:inline-flex;align-items:center;gap:4px">Cor: <input data-a="color" type="color" style="width:28px;height:22px;padding:0;border:none"></label>
  </div>
  <div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:wrap">
    ${opts.onWordArt ? '<button class="mini-btn" data-a="wa" title="Abrir no editor de Onomatopeias / Letreiros (contorno, 3D, distorção...)">💥 Estilo letreiro…</button>' : ''}
    <button class="mini-btn" data-a="x">Cancelar</button>
    <button class="mini-btn key-save" data-a="ok">${opts.editing ? '✔ Atualizar Texto' : '✔ Criar Camada de Texto'}</button>
  </div>
</div>`;
    const q = k => ov.querySelector(`[data-a="${k}"]`);
    q('text').value = td.text || '';
    q('font').value = td.font || 'Arial';
    q('size').value = td.size || 18;
    q('bold').checked = !!td.bold;
    q('italic').checked = !!td.italic;
    q('color').value = /^#[0-9a-f]{6}$/i.test(td.color || '') ? td.color : '#ffffff';
    const read = () => Object.assign(td, {
      text: q('text').value, font: q('font').value,
      size: Math.max(4, Math.min(600, parseInt(q('size').value, 10) || 18)),
      bold: q('bold').checked, italic: q('italic').checked, color: q('color').value,
    });
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } else e.stopPropagation(); };
    const close = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); };
    const box = q('.ed-wordart-box'), handle = q('[data-drag-handle]');
    if (box && handle) {
      let drag = null;
      handle.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('button,input,select,textarea,a')) return;
        const r = box.getBoundingClientRect();
        box.style.position = 'fixed';
        box.style.margin = '0';
        box.style.left = r.left + 'px';
        box.style.top = r.top + 'px';
        drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        handle.setPointerCapture && handle.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      handle.addEventListener('pointermove', e => {
        if (!drag) return;
        const maxX = Math.max(0, window.innerWidth - box.offsetWidth);
        const maxY = Math.max(0, window.innerHeight - Math.min(box.offsetHeight, 60));
        box.style.left = Math.max(0, Math.min(maxX, e.clientX - drag.dx)) + 'px';
        box.style.top = Math.max(0, Math.min(maxY, e.clientY - drag.dy)) + 'px';
      });
      const endDrag = () => { drag = null; };
      handle.addEventListener('pointerup', endDrag);
      handle.addEventListener('pointercancel', endDrag);
    }
    document.addEventListener('keydown', onKey, true);
    ov.querySelectorAll('[data-a="x"]').forEach(b => { b.onclick = close; });
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    if (root.BtFonts) { // fontes importadas e do sistema
      root.BtFonts.fillSelect(q('font'), FONTS, td.font || 'Arial');
      q('font').closest('.row').after(root.BtFonts.controls(q('font'), FONTS, null));
    }
    q('ok').onclick = () => {
      read(); close();
      if (!String(td.text).trim() || !opts.onApply) return;
      const go = () => opts.onApply(td);
      if (root.BtFonts) root.BtFonts.ensure(td.font).then(go, go); else go();
    };
    if (q('wa')) q('wa').onclick = () => { read(); close(); opts.onWordArt(td); };
    document.body.appendChild(ov);
    setTimeout(() => { q('text').focus(); q('text').select(); }, 20);
  }

  // lista de fontes (fixas + do sistema/importadas, quando houver)
  function fontNames() {
    const extra = (root.BtFonts && root.BtFonts.names) ? root.BtFonts.names() : [];
    return [...new Set([...FONTS, ...extra])];
  }

  root.BtTextArt = { render, defaults, presetStyle, PRESETS, WARPS, FONTS, fontNames, warpCanvas, openWordArtEditor, openTextDialog, _columnWarp: columnWarp };
})(typeof window !== 'undefined' ? window : globalThis);

// Estúdio de Animação 2D / Vídeo estilo Flash 4 / MX (Timeline, Keyframes, Onion Skin, Tween, Áudio Waveform & Exportação .WEBM/.MP4)
(function () {
  const vidState = {
    inited: false,
    w: 800,
    h: 600,
    fps: 12,
    totalFrames: 60,
    curFrame: 1,
    activeLayer: 0,
    tool: 'pencil',
    onion: false,
    playing: false,
    playTimer: null,
    drawing: false,
    lastPt: null,
    shapeStart: null,
    freePts: [],
    polyPts: [],
    paintTransparent: false,
    previewData: null,
    undoStack: [],
    redoStack: [],
    moveStart: null,
    rotStart: null,
    pivotDrag: null,
    selectedObjId: null,
    rigDrag: null,
    selectedBoneId: null,
    exporting: false,
    allSelected: false,
    selection: null,
    selInverted: false,
    selStart: null,
    audioCtx: null,
    activeAudioSrcs: [],
    layers: [],
    videoTracks: [],
    audioTracks: [],
    assets: [],
    selectedClip: null,
    framePx: 18,
    loopArea: { enabled: false, inFrame: 1, outFrame: 60 },
    camKfs: {},
  };

  function isTrackLocked(t) {
    if (!t || !t.locked) return false;
    if (window.setStatus) setStatus(`🔒 "${t.name || 'Camada'}" está bloqueada. Desmarque o cadeado para alterar.`);
    return true;
  }

  function makeLockCheckbox(track, onToggle) {
    const wrap = document.createElement('label');
    wrap.className = 'vid-lock-chk';
    wrap.title = track.locked ? 'Camada bloqueada (desmarque para liberar edição)' : 'Bloquear camada (impede alterações do usuário e do sistema)';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = !!track.locked;
    chk.onclick = e => e.stopPropagation();
    chk.onchange = e => {
      e.stopPropagation();
      track.locked = !!chk.checked;
      if (onToggle) onToggle(track.locked);
      renderTimeline();
      if (window.setStatus) setStatus(track.locked ? `🔒 "${track.name}" bloqueada.` : `🔓 "${track.name}" desbloqueada.`);
    };
    const ico = document.createElement('span');
    ico.textContent = track.locked ? '🔒' : '🔓';
    wrap.append(chk, ico);
    return wrap;
  }

  window.vidSetTimelineZoom = function (px) {
    const v = Math.max(10, Math.min(64, Math.round(Number(px) || 18)));
    vidState.framePx = v;
    const wrap = $('vid-timeline-wrap');
    if (wrap) wrap.style.setProperty('--vid-frame-w', v + 'px');
    if ($('vid-tl-zoom')) $('vid-tl-zoom').value = String(v);
    if ($('vid-tl-zoom-lbl')) $('vid-tl-zoom-lbl').textContent = Math.round((v / 18) * 100) + '%';
    renderTimeline();
  };

  window.vidStepTimelineZoom = function (delta) {
    window.vidSetTimelineZoom((vidState.framePx || 18) + delta);
  };

  // ── Timeline redimensionável (arrastar a borda superior) ──
  // Altura mínima útil: 30 px; arrastar abaixo disso COLAPSA o painel
  // (Fausto, 2026-12-05). Altura máxima: 70% da altura da janela.
  // A altura escolhida é lembrada em localStorage ('vid_tl_height_px').
  const VID_TL_MIN_H = 30;
  const VID_TL_DEFAULT_H = 236;
  const VID_TL_MAX_FRAC = 0.7;
  // Pura e testável em node (constantes inline de propósito, sem
  // depender do escopo do IIFE): startH = altura no início do arraste,
  // deltaY = quanto o ponteiro moveu na vertical (para baixo = positivo),
  // maxH = teto em px. Devolve {height, collapsed}.
  function vidTimelineResizeHeight(startH, deltaY, maxH) {
    const MIN_H = 30;      // abaixo disso colapsa
    const DEFAULT_H = 236; // altura padrão da timeline (CSS)
    const start = Number(startH);
    const dy = Number(deltaY);
    const max = Number(maxH);
    const s = Number.isFinite(start) && start > 0 ? start : DEFAULT_H;
    const m = Number.isFinite(max) && max > MIN_H ? max : DEFAULT_H * 3;
    const d = Number.isFinite(dy) ? dy : 0;
    const h = s - d; // arrastar a borda para cima (dy negativo) aumenta a altura
    if (h < MIN_H) return { height: null, collapsed: true };
    return { height: Math.round(Math.min(h, m)), collapsed: false };
  }
  window.vidTimelineResizeHeight = vidTimelineResizeHeight;

  (function vidInitTimelineResize() {
    const handle = document.getElementById('vid-tl-resize');
    const wrap = document.getElementById('vid-timeline-wrap');
    if (!handle || !wrap) return;
    // Restaura a altura lembrada (o recolhido continua valendo por cima:
    // o CSS de .bar-collapsed tem !important).
    try {
      const saved = Number(localStorage.getItem('vid_tl_height_px'));
      if (Number.isFinite(saved) && saved >= VID_TL_MIN_H) {
        wrap.style.height = Math.min(saved, Math.floor(window.innerHeight * VID_TL_MAX_FRAC)) + 'px';
      }
    } catch (e) { /* ok */ }
    handle.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (wrap.classList.contains('bar-collapsed')) return; // recolhida: expandir pelo ▾
      e.preventDefault();
      const startY = e.clientY;
      const startH = wrap.getBoundingClientRect().height;
      const maxH = Math.floor(window.innerHeight * VID_TL_MAX_FRAC);
      handle.classList.add('dragging');
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
      const mv = ev => {
        const r = vidTimelineResizeHeight(startH, ev.clientY - startY, maxH);
        if (r.collapsed) {
          if (!wrap.classList.contains('bar-collapsed')) {
            window.btToggleBar('vid-timeline-wrap', null, true);
            if (window.setStatus) setStatus('Timeline recolhida — arrastada abaixo de 30 px. Use ▾ para expandir.');
          }
        } else {
          if (wrap.classList.contains('bar-collapsed')) window.btToggleBar('vid-timeline-wrap', null, false);
          wrap.style.height = r.height + 'px';
        }
      };
      const up = () => {
        handle.classList.remove('dragging');
        handle.removeEventListener('pointermove', mv);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        if (!wrap.classList.contains('bar-collapsed')) {
          try { localStorage.setItem('vid_tl_height_px', String(Math.round(wrap.getBoundingClientRect().height))); } catch (err) { /* ok */ }
          window.dispatchEvent(new Event('resize'));
        }
      };
      handle.addEventListener('pointermove', mv);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    // Duplo clique na alça volta à altura padrão (236 px).
    handle.addEventListener('dblclick', () => {
      if (wrap.classList.contains('bar-collapsed')) window.btToggleBar('vid-timeline-wrap', null, false);
      wrap.style.height = VID_TL_DEFAULT_H + 'px';
      try { localStorage.setItem('vid_tl_height_px', String(VID_TL_DEFAULT_H)); } catch (err) { /* ok */ }
      window.dispatchEvent(new Event('resize'));
    });
  })();

  async function reapplyLayerMorphs(layer) {
    if (!layer || !window.VidMorph) return;
    const keys = Object.keys(layer.keyframes).map(Number).sort((a, b) => a - b);
    for (let idx = 0; idx < keys.length; idx++) {
      const k1 = keys[idx];
      const kf1 = layer.keyframes[k1];
      if (!kf1 || !kf1.morph || kf1.morph === 'none') continue;
      kf1.morphData = null; // Desaplica cache anterior
      const k2 = keys[idx + 1];
      if (k2 != null && layer.keyframes[k2]) {
        try {
          const md = await window.VidMorph.computeVectorMorph(kf1, layer.keyframes[k2]);
          kf1.morph = md.mode;
          kf1.morphData = md;
        } catch (e) {
          kf1.morph = 'simple';
          kf1.morphData = { mode: 'simple', pairs: [] };
        }
      }
    }
    renderStage();
  }

  function shiftLayerKeyframes(layer, atFrame, delta) {
    if (!layer || layer.locked || !delta) return;
    const newKfs = {};
    const keys = Object.keys(layer.keyframes).map(Number).sort((a, b) => a - b);
    keys.forEach(k => {
      const kf = layer.keyframes[k];
      if (kf && kf.morph && kf.morph !== 'none') kf.morphData = null;
      if (delta > 0) {
        newKfs[k >= atFrame ? k + delta : k] = kf;
      } else {
        const rmEnd = atFrame + Math.abs(delta) - 1;
        if (k < atFrame) newKfs[k] = kf;
        else if (k > rmEnd) newKfs[Math.max(1, k + delta)] = kf;
        else if (k === 1) newKfs[1] = kf;
      }
    });
    if (!Object.keys(newKfs).length) newKfs[1] = makeKfCanvas();
    layer.keyframes = newKfs;
  }

  function findAffectedInterpolations(targets, atFrame, rmEnd) {
    const out = [];
    targets.forEach(l => {
      const keys = Object.keys(l.keyframes).map(Number).sort((a, b) => a - b);
      for (let idx = 0; idx < keys.length; idx++) {
        const k1 = keys[idx];
        const kf1 = l.keyframes[k1];
        if (!kf1 || (!kf1.tween && (!kf1.morph || kf1.morph === 'none'))) continue;
        const k2 = idx + 1 < keys.length ? keys[idx + 1] : k1;
        if (k1 <= rmEnd && k2 >= atFrame) out.push({ layer: l, k1, kf: kf1 });
      }
    });
    return out;
  }

  function askInterpDeleteAction(count) {
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.className = 'overlay';
      ov.style.cssText = 'display:flex;z-index:260';
      const box = document.createElement('div');
      box.className = 'login-box';
      box.style.cssText = 'max-width:410px;padding:16px;display:flex;flex-direction:column;gap:10px';
      box.innerHTML = `<div style="font-weight:700;font-size:13.5px">✨ Interpolação / Efeito detectado (${count})</div>
        <div style="font-size:12px;color:var(--muted);line-height:1.45">Os frames selecionados fazem parte de uma interpolação (Tween) ou efeito (Morph) entre keyframes. O que deseja fazer?</div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <button type="button" class="mini-btn key-save" id="vid-ip-clear">🧹 Remover interpolação/efeito para refazer</button>
          <button type="button" class="mini-btn" id="vid-ip-keep">⚠️ Só remover os frames (pode quebrar a animação)</button>
          <button type="button" class="mini-btn" id="vid-ip-cancel">Cancelar</button>
        </div>`;
      ov.appendChild(box);
      document.body.appendChild(ov);
      const done = val => { ov.remove(); resolve(val); };
      box.querySelector('#vid-ip-clear').onclick = () => done('clear');
      box.querySelector('#vid-ip-keep').onclick = () => done('keep');
      box.querySelector('#vid-ip-cancel').onclick = () => done('cancel');
      ov.onclick = e => { if (e.target === ov) done('cancel'); };
    });
  }

  async function applyFrameDelta(layerIdx, atFrame, delta, allUnlocked) {
    const targets = allUnlocked
      ? vidState.layers.filter(l => !l.locked)
      : (vidState.layers[layerIdx] && !vidState.layers[layerIdx].locked ? [vidState.layers[layerIdx]] : []);
    if (!targets.length) {
      if (window.setStatus) setStatus('🔒 Nenhuma camada desbloqueada para alterar.');
      return false;
    }
    if (delta < 0) {
      const rmEnd = atFrame + Math.abs(delta) - 1;
      const affected = findAffectedInterpolations(targets, atFrame, rmEnd);
      if (affected.length) {
        const choice = await askInterpDeleteAction(affected.length);
        if (choice === 'cancel') return false;
        if (choice === 'clear') {
          affected.forEach(a => { a.kf.tween = false; a.kf.morph = 'none'; a.kf.morphData = null; });
        }
      }
    }
    targets.forEach(l => shiftLayerKeyframes(l, atFrame, delta));

    if (allUnlocked) {
      vidState.videoTracks.forEach(vt => {
        if (vt.locked) return;
        (vt.clips || []).forEach(c => {
          if (c.startFrame >= atFrame) c.startFrame = Math.max(1, c.startFrame + delta);
        });
      });
      vidState.audioTracks.forEach(tr => {
        if (tr.locked) return;
        ensureAudioClips(tr).forEach(c => {
          if (c.startFrame >= atFrame) c.startFrame = Math.max(1, c.startFrame + delta);
        });
        tr.startFrame = (tr.clips[0] && tr.clips[0].startFrame) || 1;
      });
    }

    if (delta > 0) {
      const maxK = Math.max(vidState.totalFrames, ...targets.flatMap(l => Object.keys(l.keyframes).map(Number))) + (allUnlocked ? 0 : 0);
      const nextTotal = Math.min(1200, Math.max(vidState.totalFrames + delta, maxK));
      vidState.totalFrames = nextTotal;
      if ($('vid-total-frames')) $('vid-total-frames').value = String(nextTotal);
    } else {
      vidState.totalFrames = Math.max(5, vidState.totalFrames + delta);
      if (vidState.curFrame > vidState.totalFrames) vidState.curFrame = vidState.totalFrames;
      if ($('vid-total-frames')) $('vid-total-frames').value = String(vidState.totalFrames);
    }

    renderTimeline();
    renderStage();
    for (const l of targets) {
      await reapplyLayerMorphs(l);
    }
    if (window.setStatus) {
      const scope = allUnlocked ? 'todas as camadas desbloqueadas' : targets[0].name;
      setStatus(`${delta > 0 ? `+${delta}` : delta} frame(s) em ${scope}; Tween/Morph recalculados.`);
    }
  }

  function $(id) { return document.getElementById(id); }

  function ensureAudioCtx() {
    if (!vidState.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) vidState.audioCtx = new AC();
    }
    if (vidState.audioCtx && vidState.audioCtx.state === 'suspended') {
      vidState.audioCtx.resume().catch(() => {});
    }
    return vidState.audioCtx;
  }

  function cloneKfObject(o) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, o.w || (o.canvas && o.canvas.width) || 1);
    c.height = Math.max(1, o.h || (o.canvas && o.canvas.height) || 1);
    if (o.canvas) c.getContext('2d').drawImage(o.canvas, 0, 0, c.width, c.height);
    return {
      id: o.id || ('obj_' + Math.random().toString(36).slice(2, 8)),
      name: o.name || 'Objeto',
      canvas: c,
      w: c.width,
      h: c.height,
      x: o.x || 0,
      y: o.y || 0,
      px: o.px != null ? o.px : 0.5,
      py: o.py != null ? o.py : 0.5,
      rot: o.rot || 0,
      scale: o.scale != null ? o.scale : 100,
      opacity: o.opacity != null ? o.opacity : 100,
      visible: o.visible !== false,
    };
  }

  function makeObjFromImage(name, im, dw, dh, cx, cy) {
    const w = Math.max(1, Math.round(dw)), h = Math.max(1, Math.round(dh));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(im, 0, 0, w, h);
    return {
      id: 'obj_' + Math.random().toString(36).slice(2, 8),
      name: name || 'Objeto',
      canvas: c, w, h,
      x: cx != null ? cx : vidState.w / 2,
      y: cy != null ? cy : vidState.h / 2,
      px: 0.5, py: 0.5,
      rot: 0, scale: 100, opacity: 100, visible: true,
    };
  }

  function trimCanvasToObject(srcCanvas, name) {
    const w = srcCanvas.width, h = srcCanvas.height;
    const data = srcCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 2) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    const ow = maxX - minX + 1, oh = maxY - minY + 1;
    const c = document.createElement('canvas');
    c.width = ow; c.height = oh;
    c.getContext('2d').drawImage(srcCanvas, minX, minY, ow, oh, 0, 0, ow, oh);
    return {
      id: 'obj_' + Math.random().toString(36).slice(2, 8),
      name: name || 'Desenho',
      canvas: c, w: ow, h: oh,
      x: minX + ow * 0.5, y: minY + oh * 0.5,
      px: 0.5, py: 0.5,
      rot: 0, scale: 100, opacity: 100, visible: true,
    };
  }

  function getSelectedObj(kf) {
    if (!kf || !Array.isArray(kf.objects) || !vidState.selectedObjId) return null;
    return kf.objects.find(o => o.id === vidState.selectedObjId) || null;
  }

  function setObjPivotKeepVisual(obj, newPx, newPy) {
    const oldPx = obj.px != null ? obj.px : 0.5;
    const oldPy = obj.py != null ? obj.py : 0.5;
    const dxL = (newPx - oldPx) * obj.w;
    const dyL = (newPy - oldPy) * obj.h;
    const sc = (obj.scale != null ? obj.scale : 100) / 100;
    const rad = ((obj.rot || 0) * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    obj.x += (dxL * c - dyL * s) * sc;
    obj.y += (dxL * s + dyL * c) * sc;
    obj.px = newPx;
    obj.py = newPy;
  }

  function hitTestKfObject(kf, ptLocal) {
    if (!kf || !Array.isArray(kf.objects)) return null;
    for (let i = kf.objects.length - 1; i >= 0; i--) {
      const o = kf.objects[i];
      if (!o || o.visible === false || !o.canvas) continue;
      let dx = ptLocal.x - (o.x || 0), dy = ptLocal.y - (o.y || 0);
      const rad = (-(o.rot || 0) * Math.PI) / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      const rx = dx * c - dy * s, ry = dx * s + dy * c;
      const sc = (o.scale != null ? o.scale : 100) / 100 || 1;
      const lx = rx / sc + (o.px != null ? o.px : 0.5) * o.w;
      const ly = ry / sc + (o.py != null ? o.py : 0.5) * o.h;
      if (lx >= 0 && lx <= o.w && ly >= 0 && ly <= o.h) return o;
    }
    return null;
  }

  function drawKfObjects(ctx, objects) {
    if (!Array.isArray(objects) || !objects.length) return;
    objects.forEach(o => {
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

  function drawSelectedObjOverlay(ctx, rs, obj) {
    if (!obj || !rs) return;
    ctx.save();
    ctx.translate(vidState.w / 2 + (rs.x || 0), vidState.h / 2 + (rs.y || 0));
    ctx.rotate(((rs.rot || 0) * Math.PI) / 180);
    const lsc = (rs.scale != null ? rs.scale : 100) / 100;
    ctx.scale(lsc, lsc);
    ctx.translate(-vidState.w / 2, -vidState.h / 2);

    ctx.translate(obj.x || 0, obj.y || 0);
    ctx.rotate(((obj.rot || 0) * Math.PI) / 180);
    const osc = (obj.scale != null ? obj.scale : 100) / 100;
    ctx.scale(osc, osc);
    const ox = -(obj.px != null ? obj.px : 0.5) * obj.w;
    const oy = -(obj.py != null ? obj.py : 0.5) * obj.h;
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5 / Math.max(0.2, lsc * osc);
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(ox, oy, obj.w, obj.h);
    ctx.setLineDash([]);
    // Pivot crosshair (0,0 in object-pivot space)
    const pr = 6 / Math.max(0.2, lsc * osc);
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5 / Math.max(0.2, lsc * osc);
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function makeKfCanvas() {
    const c = document.createElement('canvas');
    c.width = vidState.w;
    c.height = vidState.h;
    return { canvas: c, ctx: c.getContext('2d'), x: 0, y: 0, scale: 100, rot: 0, opacity: 100, tween: false, transIn: 'none', transFrames: 10, morph: 'none', morphData: null, rigPose: null, objects: [], guide3d: null, vtuber: null };
  }

  function cloneKf(kf) {
    const n = makeKfCanvas();
    n.ctx.drawImage(kf.canvas, 0, 0);
    n.x = kf.x || 0;
    n.y = kf.y || 0;
    n.scale = kf.scale != null ? kf.scale : 100;
    n.rot = kf.rot || 0;
    n.opacity = kf.opacity != null ? kf.opacity : 100;
    n.tween = !!kf.tween;
    n.transIn = kf.transIn || 'none';
    n.transFrames = kf.transFrames != null ? kf.transFrames : 10;
    n.morph = kf.morph || 'none';
    n.morphData = kf.morphData || null;
    n.rigPose = kf.rigPose ? JSON.parse(JSON.stringify(kf.rigPose)) : null;
    n.objects = Array.isArray(kf.objects) ? kf.objects.map(cloneKfObject) : [];
    n.guide3d = kf.guide3d ? JSON.parse(JSON.stringify(kf.guide3d)) : null;
    n.vtuber = kf.vtuber ? JSON.parse(JSON.stringify(kf.vtuber)) : null;
    return n;
  }

  function getActiveKfNum(layer, frame) {
    const keys = Object.keys(layer.keyframes).map(Number).sort((a, b) => a - b);
    let found = null;
    for (const k of keys) {
      if (k <= frame) found = k;
      else break;
    }
    return found;
  }

  function getNextKfNum(layer, frame) {
    const keys = Object.keys(layer.keyframes).map(Number).sort((a, b) => a - b);
    return keys.find(k => k > frame) || null;
  }

  function applyEasing(t, mode) {
    if (mode === 'ease-in') return t * t;
    if (mode === 'ease-out') return 1 - (1 - t) * (1 - t);
    if (mode === 'ease-in-out') return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    return t;
  }

  function getCamForFrame(frame) {
    const keys = Object.keys(vidState.camKfs || {}).map(Number).filter(n => !isNaN(n)).sort((a, b) => a - b);
    if (!keys.length) return { x: 0, y: 0, zoom: 100, rot: 0 };
    let k1 = null, k2 = null;
    for (const k of keys) {
      if (k <= frame) k1 = k;
      else if (k2 == null) { k2 = k; break; }
    }
    if (k1 == null) return { x: 0, y: 0, zoom: 100, rot: 0, ...vidState.camKfs[keys[0]] };
    const c1 = vidState.camKfs[k1];
    if (k2 == null || k1 === frame) return { x: 0, y: 0, zoom: 100, rot: 0, ...c1 };
    const c2 = vidState.camKfs[k2];
    const rawT = Math.max(0, Math.min(1, (frame - k1) / Math.max(1, k2 - k1)));
    const t = applyEasing(rawT, 'ease-in-out');
    const lerp = (a, b) => a + (b - a) * t;
    return {
      x: lerp(c1.x || 0, c2.x || 0),
      y: lerp(c1.y || 0, c2.y || 0),
      zoom: lerp(c1.zoom != null ? c1.zoom : 100, c2.zoom != null ? c2.zoom : 100),
      rot: lerp(c1.rot || 0, c2.rot || 0),
    };
  }

  function getRenderStateForFrame(layer, frame) {
    const k1Num = getActiveKfNum(layer, frame);
    if (k1Num == null) return null;
    const kf1 = layer.keyframes[k1Num];
    if (layer.isVtuber && kf1.vtuber && !window.BtVtuberMask && window.btLoadEditor) {
      // Lazy load: projeto com camada VTuber baixa a máscara e redesenha.
      btLoadEditor('vtuber').then(() => renderStage(true)).catch(() => {});
    }
    if (layer.isVtuber && kf1.vtuber && window.BtVtuberMask) {
      const entries = Object.entries(layer.keyframes)
        .map(([f, kf]) => ({ frame: Number(f), vtuber: kf.vtuber }))
        .filter(e => e.vtuber);
      const pose = window.BtVtuberMask.vtuberPoseAtFrame(entries, frame);
      return { layer, frame, kf1, kf2: null, t: pose ? pose.t : 0,
        canvas: kf1.canvas, x: kf1.x, y: kf1.y, scale: kf1.scale,
        rot: kf1.rot, opacity: kf1.opacity, rigPose: null, objects: [],
        guide3d: null, vtuber: pose, isKf: k1Num === frame,
        transIn: 'none', transProg: 1 };
    }
    const transIn = kf1.transIn || 'none';
    const transFrames = Math.max(2, kf1.transFrames || 10);
    const transProg = transIn !== 'none' ? Math.min(1, (frame - k1Num + 1) / transFrames) : 1;
    if (k1Num === frame || (!kf1.tween && (!kf1.morph || kf1.morph === 'none'))) {
      return { layer, frame, kf1, kf2: null, t: 0, canvas: kf1.canvas, x: kf1.x, y: kf1.y, scale: kf1.scale, rot: kf1.rot, opacity: kf1.opacity, rigPose: kf1.rigPose || null, objects: kf1.objects || [], guide3d: kf1.guide3d || null, isKf: k1Num === frame, transIn, transProg };
    }
    const k2Num = getNextKfNum(layer, k1Num);
    if (k2Num == null) {
      return { layer, frame, kf1, kf2: null, t: 0, canvas: kf1.canvas, x: kf1.x, y: kf1.y, scale: kf1.scale, rot: kf1.rot, opacity: kf1.opacity, rigPose: kf1.rigPose || null, objects: kf1.objects || [], guide3d: kf1.guide3d || null, isKf: false, transIn, transProg };
    }
    const kf2 = layer.keyframes[k2Num];
    const rawT = Math.max(0, Math.min(1, (frame - k1Num) / Math.max(1, k2Num - k1Num)));
    const t = kf1.tween ? applyEasing(rawT, kf1.easing || 'linear') : rawT;
    const lerp = (a, b) => a + (b - a) * t;
    const interpRigPose = (layer.rig && layer.rig.enabled && window.VidRig2D)
      ? window.VidRig2D.interpolatePose(layer.rig, kf1.rigPose, kf2.rigPose, t)
      : null;
    const interpObjects = Array.isArray(kf1.objects) ? kf1.objects.map(o1 => {
      const o2 = Array.isArray(kf2.objects) ? kf2.objects.find(x => x.id === o1.id) : null;
      if (!o2) return o1;
      return {
        ...o1,
        x: lerp(o1.x || 0, o2.x || 0),
        y: lerp(o1.y || 0, o2.y || 0),
        px: lerp(o1.px != null ? o1.px : 0.5, o2.px != null ? o2.px : 0.5),
        py: lerp(o1.py != null ? o1.py : 0.5, o2.py != null ? o2.py : 0.5),
        scale: lerp(o1.scale != null ? o1.scale : 100, o2.scale != null ? o2.scale : 100),
        rot: lerp(o1.rot || 0, o2.rot || 0),
        opacity: lerp(o1.opacity != null ? o1.opacity : 100, o2.opacity != null ? o2.opacity : 100),
      };
    }) : [];
    return {
      layer,
      frame,
      kf1,
      kf2,
      t,
      canvas: kf1.canvas,
      x: lerp(kf1.x, kf2.x),
      y: lerp(kf1.y, kf2.y),
      scale: lerp(kf1.scale, kf2.scale),
      rot: lerp(kf1.rot, kf2.rot),
      opacity: lerp(kf1.opacity, kf2.opacity),
      rigPose: interpRigPose,
      objects: interpObjects,
      guide3d: (kf1.guide3d && window.EdGuide3D) ? window.EdGuide3D.interpolateScene(kf1.guide3d, kf2.guide3d, t) : (kf1.guide3d || null),
      isKf: false,
      isTween: true,
      transIn,
      transProg,
    };
  }

  const _vtuberRigCache = new WeakMap();
  let _vtuberCanvas = null;
  function drawVtuberLayer(ctx, rs) {
    if (!window.BtVtuberMask || !rs.vtuber) return false;
    if (!_vtuberCanvas) _vtuberCanvas = document.createElement('canvas');
    if (_vtuberCanvas.width !== vidState.w) _vtuberCanvas.width = vidState.w;
    if (_vtuberCanvas.height !== vidState.h) _vtuberCanvas.height = vidState.h;
    const config = rs.vtuber.config || {};
    let rig = _vtuberRigCache.get(config);
    if (!rig) {
      rig = window.BtVtuberMask.createMaskRig();
      window.BtVtuberMask.applyConfigToRig(rig, config);
      _vtuberRigCache.set(config, rig);
    }
    window.BtVtuberMask.renderMask(_vtuberCanvas.getContext('2d'), rig,
      rs.vtuber.params, vidState.w, vidState.h, {
        example: config.example, config,
        time: (rs.frame || vidState.curFrame) / Math.max(1, vidState.fps),
        onAssetLoad: () => renderStage(true),
      });
    ctx.drawImage(_vtuberCanvas, -vidState.w / 2, -vidState.h / 2);
    return true;
  }

  function drawLayerTransformed(ctx, rs, alphaMult, blendMode) {
    if (!rs || !rs.canvas) return;
    ctx.save();
    if (blendMode && blendMode !== 'source-over') ctx.globalCompositeOperation = blendMode;
    const p = rs.transProg != null ? rs.transProg : 1;
    let trAlpha = 1, trDx = 0, trScale = 1;
    if (p < 1) {
      if (rs.transIn === 'fade') trAlpha = p;
      else if (rs.transIn === 'slide') trDx = -vidState.w * (1 - p);
      else if (rs.transIn === 'zoom') trScale = 0.65 + 0.35 * p;
      else if (rs.transIn === 'wipe') {
        ctx.beginPath();
        ctx.rect(0, 0, vidState.w * p, vidState.h);
        ctx.clip();
      }
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, (rs.opacity / 100) * (alphaMult != null ? alphaMult : 1) * trAlpha));
    const cx = vidState.w / 2 + (rs.x || 0) + trDx;
    const cy = vidState.h / 2 + (rs.y || 0);
    ctx.translate(cx, cy);
    ctx.rotate(((rs.rot || 0) * Math.PI) / 180);
    const sc = ((rs.scale != null ? rs.scale : 100) / 100) * trScale;
    ctx.scale(sc, sc);
    const didMorph = (rs.isTween && rs.kf1 && rs.kf1.morph && rs.kf1.morph !== 'none' && rs.kf2 && window.VidMorph)
      ? window.VidMorph.renderMorphFrame(ctx, rs.kf1, rs.kf2, rs.t, vidState.w, vidState.h)
      : false;
    if (!didMorph) {
      if (!drawVtuberLayer(ctx, rs)) ctx.drawImage(rs.canvas, -vidState.w / 2, -vidState.h / 2);
      if (rs.layer && rs.layer.isGuide3D && rs.guide3d && window.EdGuide3D) {
        ctx.save();
        ctx.translate(-vidState.w / 2, -vidState.h / 2);
        const hideH = vidState.playing || vidState.exporting || vidState.layers[vidState.activeLayer] !== rs.layer;
        window.EdGuide3D.render(ctx, rs.guide3d, vidState.w, vidState.h, { hideHandles: hideH });
        ctx.restore();
      }
      if (Array.isArray(rs.objects) && rs.objects.length) {
        ctx.save();
        ctx.translate(-vidState.w / 2, -vidState.h / 2);
        drawKfObjects(ctx, rs.objects);
        ctx.restore();
      }
    }
    ctx.restore();
    if (!vidState.playing && !vidState.exporting && vidState.layers[vidState.activeLayer] === rs.layer && (alphaMult == null || alphaMult > 0.5) && vidState.selectedObjId && Array.isArray(rs.objects)) {
      const selObj = rs.objects.find(o => o.id === vidState.selectedObjId);
      if (selObj) drawSelectedObjOverlay(ctx, rs, selObj);
    }
    if (rs.layer && rs.layer.rig && rs.layer.rig.enabled && window.VidRig2D) {
      const isEditing = !vidState.playing && !vidState.exporting && vidState.layers[vidState.activeLayer] === rs.layer && (alphaMult == null || alphaMult > 0.5);
      const frame = rs.frame != null ? rs.frame : vidState.curFrame;
      const basePose = resolveLinkedRigPose(rs.layer, rs.rigPose, frame, 0);
      const effPose = resolveRigPoseForFrame(rs.layer, frame, 0);
      window.VidRig2D.drawRig(ctx, rs.layer.rig, effPose, {
        showHandles: isEditing,
        handlePose: basePose,
        selectedBoneId: vidState.selectedBoneId,
        onAssetLoad: () => renderStage(true),
      });
    }
  }

  function resolveLinkedRigPose(layer, pose, frame, depth) {
    if (!layer || !layer.parentLink || !layer.parentLink.layerId || (depth || 0) > 4 || !window.VidRig2D) return pose;
    const pLayer = vidState.layers.find(x => x.id === layer.parentLink.layerId);
    if (!pLayer || !pLayer.rig || !pLayer.rig.enabled) return pose;
    const pRs = getRenderStateForFrame(pLayer, frame);
    if (!pRs) return pose;
    const pPose = resolveLinkedRigPose(pLayer, pRs.rigPose, frame, (depth || 0) + 1);
    const world = window.VidRig2D.computeWorldPose(pLayer.rig, pPose);
    const wb = world[layer.parentLink.boneId];
    if (!wb) return pose;
    return { ...(pose || window.VidRig2D.createDefaultPose(layer.rig)), rootX: wb.x2, rootY: wb.y2 };
  }

  // Física secundária determinística: a pose exibida/exportada num quadro é
  // função pura das poses base dos quadros 1..N, do fps e dos parâmetros do
  // rig. Cache por camada com assinatura do conteúdo; scrub, loop, preview
  // e exportação (que usa o mesmo renderStage) produzem o mesmo resultado.
  const _rigPhysicsCache = new WeakMap();

  function _cloneRigPose(pose, rig) {
    const base = pose || (window.VidRig2D ? window.VidRig2D.createDefaultPose(rig) : { rootX: 400, rootY: 310, angles: {} });
    return { rootX: base.rootX, rootY: base.rootY, angles: { ...(base.angles || {}) } };
  }

  function _baseRigPoseAtFrame(layer, frame, sortedKeys) {
    const keys = sortedKeys || Object.keys(layer.keyframes || {}).map(Number).sort((a, b) => a - b);
    let k1Num = null;
    for (const k of keys) { if (k <= frame) k1Num = k; else break; }
    if (k1Num == null) return _cloneRigPose(null, layer.rig);
    const kf1 = layer.keyframes[k1Num];
    const k2Num = keys.find(k => k > k1Num) || null;
    if (k1Num === frame || k2Num == null || (!kf1.tween && (!kf1.morph || kf1.morph === 'none'))) {
      return _cloneRigPose(kf1.rigPose, layer.rig);
    }
    const kf2 = layer.keyframes[k2Num];
    const rawT = Math.max(0, Math.min(1, (frame - k1Num) / Math.max(1, k2Num - k1Num)));
    const t = kf1.tween ? applyEasing(rawT, kf1.easing || 'linear') : rawT;
    return window.VidRig2D.interpolatePose(layer.rig, kf1.rigPose, kf2.rigPose, t);
  }

  function _rigPhysicsSignature(layer, depth) {
    const parent = (layer.parentLink && layer.parentLink.layerId && (depth || 0) <= 4)
      ? vidState.layers.find(x => x.id === layer.parentLink.layerId) : null;
    return JSON.stringify({
      fps: vidState.fps,
      parentLink: layer.parentLink || null,
      bones: ((layer.rig && layer.rig.bones) || []).map(b => [b.id, b.parent, b.len, b.angle, b.physics || null]),
      kfs: Object.entries(layer.keyframes || {}).sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([f, kf]) => [f, !!kf.tween, kf.easing || '', kf.morph || '', kf.rigPose || null]),
      parent: parent ? _rigPhysicsSignature(parent, (depth || 0) + 1) : '',
    });
  }

  function resolveRigPoseForFrame(layer, frame, depth) {
    if (!layer || !layer.rig || !layer.rig.enabled || !window.VidRig2D) return null;
    const target = Math.max(1, Math.round(frame || 1));
    const hasPhysics = window.VidRig2D.hasSecondaryPhysics(layer.rig);
    if (!hasPhysics) {
      const rs = getRenderStateForFrame(layer, target);
      return resolveLinkedRigPose(layer, rs ? rs.rigPose : null, target, depth || 0);
    }
    const sig = _rigPhysicsSignature(layer, depth || 0);
    let entry = _rigPhysicsCache.get(layer);
    if (!entry || entry.sig !== sig) {
      entry = { sig, byFrame: new Map() };
      _rigPhysicsCache.set(layer, entry);
    }
    if (entry.byFrame.has(target)) return _cloneRigPose(entry.byFrame.get(target), layer.rig);
    const keys = Object.keys(layer.keyframes || {}).map(Number).sort((a, b) => a - b);
    const seq = [];
    for (let f = 1; f <= target; f++) {
      let pose = _baseRigPoseAtFrame(layer, f, keys);
      if (layer.parentLink && layer.parentLink.layerId && (depth || 0) <= 4) {
        const pLayer = vidState.layers.find(x => x.id === layer.parentLink.layerId);
        if (pLayer && pLayer.rig && pLayer.rig.enabled) {
          const pPose = resolveRigPoseForFrame(pLayer, f, (depth || 0) + 1);
          const world = window.VidRig2D.computeWorldPose(pLayer.rig, pPose);
          const wb = world[layer.parentLink.boneId];
          if (wb) pose = { ...pose, rootX: wb.x2, rootY: wb.y2 };
        }
      }
      seq.push(pose);
    }
    const baked = window.VidRig2D.bakeSecondaryPhysics(layer.rig, seq, vidState.fps);
    baked.forEach((pose, i) => entry.byFrame.set(i + 1, pose));
    return _cloneRigPose(baked[target - 1], layer.rig);
  }

  function clipFrameCount(clip) {
    return Math.max(1, Math.round(((clip.outSec || 1) - (clip.inSec || 0)) * vidState.fps));
  }

  function getActiveVideoClip(vt, frame) {
    return (vt.clips || []).find(c => frame >= c.startFrame && frame < c.startFrame + clipFrameCount(c)) || null;
  }

  function ensureAudioClips(tr) {
    if (!Array.isArray(tr.clips) || !tr.clips.length) {
      const dur = tr.buffer ? tr.buffer.duration : 5;
      tr.clips = [{ id: 'ac_' + (tr.id || Math.random().toString(36).slice(2, 6)), startFrame: tr.startFrame || 1, inSec: 0, outSec: dur }];
    }
    return tr.clips;
  }

  function drawClipWithTransitions(ctx, clip, frame, drawFn, extraAlpha, blendMode) {
    const durF = clipFrameCount(clip);
    const localF = frame - clip.startFrame + 1;
    const trF = Math.max(2, Math.min(Math.floor(durF / 2) || 2, clip.transFrames || 12));
    let alpha = extraAlpha != null ? extraAlpha : 1, dx = 0, sc = 1;
    let clipRect = null;

    if (clip.transitionIn && clip.transitionIn !== 'none' && localF <= trF) {
      const p = Math.max(0, Math.min(1, localF / trF));
      if (clip.transitionIn === 'fade') alpha *= p;
      else if (clip.transitionIn === 'wipe-r') clipRect = [0, 0, vidState.w * p, vidState.h];
      else if (clip.transitionIn === 'wipe-d') clipRect = [0, 0, vidState.w, vidState.h * p];
      else if (clip.transitionIn === 'slide-r') dx += -vidState.w * (1 - p);
      else if (clip.transitionIn === 'zoom-in') sc *= 0.7 + 0.3 * p;
    }
    if (clip.transitionOut && clip.transitionOut !== 'none' && localF > durF - trF) {
      const p = Math.max(0, Math.min(1, (durF - localF + 1) / trF));
      if (clip.transitionOut === 'fade') alpha *= p;
      else if (clip.transitionOut === 'wipe-l') clipRect = [vidState.w * (1 - p), 0, vidState.w * p, vidState.h];
      else if (clip.transitionOut === 'slide-l') dx += vidState.w * (1 - p);
      else if (clip.transitionOut === 'zoom-out') sc *= 0.7 + 0.3 * p;
    }

    ctx.save();
    if (blendMode && blendMode !== 'source-over') ctx.globalCompositeOperation = blendMode;
    if (clipRect) {
      ctx.beginPath();
      ctx.rect(clipRect[0], clipRect[1], clipRect[2], clipRect[3]);
      ctx.clip();
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    if (dx !== 0 || sc !== 1) {
      ctx.translate(vidState.w / 2 + dx, vidState.h / 2);
      ctx.scale(sc, sc);
      ctx.translate(-vidState.w / 2, -vidState.h / 2);
    }
    drawFn();
    ctx.restore();
  }

  function syncVideoTracksPlayback(skipSeek) {
    vidState.videoTracks.forEach(vt => {
      const v = vt.videoEl;
      if (!v) return;
      v.muted = !!vt.muted;
      const clip = vt.visible ? getActiveVideoClip(vt, vidState.curFrame) : null;
      if (!clip) {
        if (!v.paused) v.pause();
        return;
      }
      const targetSec = Math.max(0, (clip.inSec || 0) + (vidState.curFrame - clip.startFrame) / vidState.fps);
      if (vidState.playing) {
        if (Math.abs((v.currentTime || 0) - targetSec) > 0.28) {
          try { v.currentTime = targetSec; } catch (e) {}
        }
        if (v.paused) v.play().catch(() => {});
      } else {
        if (!v.paused) v.pause();
        if (!skipSeek && !vt._seeking && Math.abs((v.currentTime || 0) - targetSec) > 0.03) {
          vt._seeking = true;
          const onSeeked = () => {
            vt._seeking = false;
            v.removeEventListener('seeked', onSeeked);
            renderStage(true);
          };
          v.addEventListener('seeked', onSeeked, { once: true });
          try { v.currentTime = targetSec; } catch (e) { vt._seeking = false; }
        }
      }
    });
  }

  function renderStage(skipVideoSeek) {
    const stage = $('vid-stage');
    if (!stage) return;
    if (stage.width !== vidState.w || stage.height !== vidState.h) {
      stage.width = vidState.w;
      stage.height = vidState.h;
    }
    const ctx = stage.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, vidState.w, vidState.h);

    syncVideoTracksPlayback(skipVideoSeek);

    const cam = vidState._previewCam || getCamForFrame(vidState.curFrame);
    const hasCam = cam && (cam.x !== 0 || cam.y !== 0 || (cam.zoom != null && cam.zoom !== 100) || cam.rot !== 0);
    if (hasCam) {
      ctx.save();
      ctx.translate(vidState.w / 2, vidState.h / 2);
      ctx.scale((cam.zoom != null ? cam.zoom : 100) / 100, (cam.zoom != null ? cam.zoom : 100) / 100);
      ctx.rotate(((cam.rot || 0) * Math.PI) / 180);
      ctx.translate(-vidState.w / 2 - (cam.x || 0), -vidState.h / 2 - (cam.y || 0));
    }

    // Camadas de Vídeo importadas (abaixo das camadas de desenho Flash)
    vidState.videoTracks.forEach(vt => {
      if (!vt.visible || !vt.videoEl || vt.videoEl.readyState < 2) return;
      const clip = getActiveVideoClip(vt, vidState.curFrame);
      if (!clip) return;
      const vw = vt.videoEl.videoWidth || vidState.w;
      const vh = vt.videoEl.videoHeight || vidState.h;
      const sc = Math.min(vidState.w / vw, vidState.h / vh);
      const dw = vw * sc, dh = vh * sc;
      const vx = Number(vt.x) || 0;
      const vy = Number(vt.y) || 0;
      const vScale = Math.max(0.05, Math.min(5, (vt.scale != null ? Number(vt.scale) : 100) / 100));
      const vRot = (Number(vt.rot) || 0) * Math.PI / 180;
      drawClipWithTransitions(ctx, clip, vidState.curFrame, () => {
        ctx.save();
        ctx.translate(vidState.w / 2 + vx, vidState.h / 2 + vy);
        if (vRot) ctx.rotate(vRot);
        if (vScale !== 1) ctx.scale(vScale, vScale);
        ctx.drawImage(vt.videoEl, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      }, (vt.opacity != null ? vt.opacity : 100) / 100, vt.blend || 'source-over');
    });

    // Onion Skin (frame anterior azul, proximo verde)
    if (vidState.onion && !vidState.playing) {
      const al = vidState.layers[vidState.activeLayer];
      if (al && al.visible) {
        if (vidState.curFrame > 1) {
          const prevRs = getRenderStateForFrame(al, vidState.curFrame - 1);
          if (prevRs) drawLayerTransformed(ctx, prevRs, 0.25);
        }
        if (vidState.curFrame < vidState.totalFrames) {
          const nextRs = getRenderStateForFrame(al, vidState.curFrame + 1);
          if (nextRs) drawLayerTransformed(ctx, nextRs, 0.18);
        }
      }
    }

    vidState.layers.forEach(l => {
      if (!l.visible || (l.isGuide3D && !l.exportable && vidState.exporting)) return;
      const rs = getRenderStateForFrame(l, vidState.curFrame);
      if (rs) drawLayerTransformed(ctx, rs, (l.opacity != null ? l.opacity : 100) / 100, l.blend || 'source-over');
    });
    if (hasCam) ctx.restore();

    if (vidState.allSelected) {
      ctx.save();
      ctx.strokeStyle = '#ffd54f';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(2, 2, vidState.w - 4, vidState.h - 4);
      ctx.restore();
    } else if (vidState.selection && vidState.selection.w > 0 && vidState.selection.h > 0) {
      const s = vidState.selection;
      ctx.save();
      if (vidState.selInverted) {
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(s.x, s.y, s.w, s.h);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, vidState.w - 2, vidState.h - 2);
        ctx.strokeStyle = '#00e5ff';
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(1, 1, vidState.w - 2, vidState.h - 2);
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.strokeRect(s.x + 0.5, s.y + 0.5, s.w, s.h);
      ctx.strokeStyle = '#00e5ff';
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(s.x + 0.5, s.y + 0.5, s.w, s.h);
      ctx.restore();
    }

    if (vidState.sym.mode !== 'off' && !vidState.playing && !vidState.exporting) {
      const { cx, cy } = vidSymOrigin();
      const th = vidSymRad();
      const span = Math.max(vidState.w, vidState.h) * 1.5;
      const dx = Math.cos(th) * span, dy = Math.sin(th) * span;
      const k = stage.width / Math.max(1, stage.getBoundingClientRect().width || stage.width);
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.85)';
      ctx.lineWidth = 1.5 * k;
      ctx.setLineDash([6 * k, 4 * k]);
      ctx.beginPath(); ctx.moveTo(cx - dx, cy - dy); ctx.lineTo(cx + dx, cy + dy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = vidState.sym.dragging ? '#ffec27' : '#00e5ff';
      ctx.strokeStyle = '#0f1115';
      ctx.lineWidth = 2 * k;
      ctx.beginPath(); ctx.arc(cx, cy, 6 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // Prévia da corda do estabilizador (ponto real vs desenhado), só no
    // palco durante o traço — nunca exporta.
    if (vidState.stabPreview && vidState.drawing && !vidState.exporting) {
      const pv = vidState.stabPreview;
      const k2 = stage.width / Math.max(1, stage.getBoundingClientRect().width || stage.width);
      ctx.save();
      ctx.setLineDash([3 * k2, 3 * k2]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
      ctx.lineWidth = 1 * k2;
      ctx.beginPath(); ctx.moveTo(pv.drawn.x, pv.drawn.y); ctx.lineTo(pv.raw.x, pv.raw.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(pv.drawn.x, pv.drawn.y, 4 * k2, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pv.raw.x - 5 * k2, pv.raw.y); ctx.lineTo(pv.raw.x + 5 * k2, pv.raw.y);
      ctx.moveTo(pv.raw.x, pv.raw.y - 5 * k2); ctx.lineTo(pv.raw.x, pv.raw.y + 5 * k2);
      ctx.stroke();
      ctx.restore();
    }

    if ($('vid-frame-lbl')) $('vid-frame-lbl').textContent = `Frame ${vidState.curFrame} / ${vidState.totalFrames}`;
    syncKfPropsInputs();
    syncClipPropsBar();
  }

  function syncKfPropsInputs() {
    const l = vidState.layers[vidState.activeLayer];
    const kNum = l ? getActiveKfNum(l, vidState.curFrame) : null;
    const kf = (l && kNum != null) ? l.keyframes[kNum] : null;
    const objs = (kf && Array.isArray(kf.objects)) ? kf.objects : [];
    const selObj = (kf && vidState.selectedObjId) ? (objs.find(o => o.id === vidState.selectedObjId) || null) : null;
    if (!selObj && vidState.selectedObjId) vidState.selectedObjId = null;

    const objSelEl = $('vid-obj-select');
    if (objSelEl) {
      const wantVal = selObj ? selObj.id : '';
      objSelEl.innerHTML = '<option value="">Camada inteira (Keyframe)</option>' +
        objs.map((o, idx) => `<option value="${o.id}">${o.name || ('Objeto ' + (idx + 1))}</option>`).join('');
      objSelEl.value = wantVal;
    }
    if ($('vid-obj-flatten-btn')) $('vid-obj-flatten-btn').style.display = selObj ? '' : 'none';
    if ($('vid-obj-del-btn')) $('vid-obj-del-btn').style.display = selObj ? '' : 'none';
    if ($('vid-obj-pivot-wrap')) $('vid-obj-pivot-wrap').style.display = selObj ? 'inline-flex' : 'none';

    const tgt = selObj || kf;
    if ($('vid-kf-x')) $('vid-kf-x').value = tgt ? Math.round(tgt.x || 0) : 0;
    if ($('vid-kf-y')) $('vid-kf-y').value = tgt ? Math.round(tgt.y || 0) : 0;
    if ($('vid-kf-sc')) $('vid-kf-sc').value = tgt ? Math.round(tgt.scale != null ? tgt.scale : 100) : 100;
    if ($('vid-kf-rot')) $('vid-kf-rot').value = tgt ? Math.round(tgt.rot || 0) : 0;
    if ($('vid-kf-op')) $('vid-kf-op').value = tgt ? Math.round(tgt.opacity != null ? tgt.opacity : 100) : 100;
    if (selObj) {
      if ($('vid-obj-px')) $('vid-obj-px').value = Math.round((selObj.px != null ? selObj.px : 0.5) * 100);
      if ($('vid-obj-py')) $('vid-obj-py').value = Math.round((selObj.py != null ? selObj.py : 0.5) * 100);
    }
    if ($('vid-kf-trans')) $('vid-kf-trans').value = (kf && kf.transIn) || 'none';
    if ($('vid-kf-trans-f')) $('vid-kf-trans-f').value = (kf && kf.transFrames) || 10;
    if ($('vid-kf-easing')) $('vid-kf-easing').value = (kf && kf.easing) || 'linear';
    if ($('vid-layer-op')) $('vid-layer-op').value = l && l.opacity != null ? Math.round(l.opacity) : 100;
    if ($('vid-layer-blend')) $('vid-layer-blend').value = (l && l.blend) || 'source-over';
    if ($('vid-tween-btn')) $('vid-tween-btn').classList.toggle('on', !!(kf && kf.tween));
    if ($('vid-morph-btn')) $('vid-morph-btn').classList.toggle('on', !!(kf && kf.morph && kf.morph !== 'none'));
    if ($('vid-morph-mode') && kf && kf.morph && kf.morph !== 'none') $('vid-morph-mode').value = kf.morph;
    if ($('vid-rig-btn')) $('vid-rig-btn').classList.toggle('on', !!(l && l.rig && l.rig.enabled));
    syncVidGuide3DBar();
  }

  function getVidGuide3DKf() {
    const l = vidState.layers.find(x => x.isGuide3D);
    if (!l) return null;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    return kNum != null ? l.keyframes[kNum] : null;
  }

  function syncVidGuide3DBar() {
    const bar = $('vid-guide3d-bar');
    if (!bar) return;
    const l = vidState.layers[vidState.activeLayer];
    const kNum = l ? getActiveKfNum(l, vidState.curFrame) : null;
    const kf = (l && kNum != null) ? l.keyframes[kNum] : null;
    if (!l || !l.isGuide3D || !kf || !kf.guide3d || !window.EdGuide3D || vidState.playing || vidState.exporting) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    const sc = kf.guide3d;
    const focus = sc.editFocus || 'object';
    if ($('vg3d-sketch-btn')) $('vg3d-sketch-btn').classList.toggle('on', !!sc.sketchMode);
    if ($('vg3d-sketch-clr')) $('vg3d-sketch-clr').style.display = sc.sketchMode ? '' : 'none';
    if ($('vg3d-exportable')) $('vg3d-exportable').checked = !!l.exportable;
    ['object', 'light', 'camera'].forEach(k => {
      const p = $('vg3d-pane-' + k);
      if (p) p.style.display = (k === focus) ? 'inline-flex' : 'none';
      const b = $('vg3d-tab-' + k);
      if (b) b.classList.toggle('on', k === focus);
    });
    const camN = window.EdGuide3D.normalizeCamera(sc.camera);
    if ($('vg3d-cam-yaw')) $('vg3d-cam-yaw').value = camN.yaw;
    if ($('vg3d-cam-pitch')) $('vg3d-cam-pitch').value = camN.pitch;
    if ($('vg3d-cam-dist')) $('vg3d-cam-dist').value = camN.dist;
    if ($('vg3d-cam-fov')) $('vg3d-cam-fov').value = camN.fov;
    if ($('vg3d-cam-projection')) $('vg3d-cam-projection').value = camN.projection;
    if ($('vg3d-cam-distortion')) {
      $('vg3d-cam-distortion').value = camN.distortion;
      $('vg3d-cam-distortion').disabled = !(camN.projection === 'fisheye' || camN.projection === 'panoramic');
    }
    if ($('vg3d-cam-focus-preset')) $('vg3d-cam-focus-preset').value = camN.focusPreset;
    if ($('vg3d-cam-focus-dist')) {
      $('vg3d-cam-focus-dist').value = camN.focusDist;
      $('vg3d-cam-focus-dist').disabled = camN.focusPreset === 'none' || camN.focusPreset === 'tiltshift';
    }
    if ($('vg3d-cam-focus-amount')) {
      $('vg3d-cam-focus-amount').value = camN.focusAmount;
      $('vg3d-cam-focus-amount').disabled = camN.focusPreset === 'none';
    }
    const lights = window.EdGuide3D.ensureLights(sc);
    const lSel = $('vg3d-light-sel');
    if (lSel) {
      lSel.innerHTML = lights.map(lt => `<option value="${lt.id}">${lt.name}</option>`).join('');
      lSel.value = sc.selectedLightId;
    }
    const curL = lights.find(x => x.id === sc.selectedLightId) || lights[0];
    if (curL) {
      if ($('vg3d-light-col')) $('vg3d-light-col').value = curL.color || '#ffffff';
      if ($('vg3d-light-az')) $('vg3d-light-az').value = curL.az;
      if ($('vg3d-light-el')) $('vg3d-light-el').value = curL.el;
      if ($('vg3d-light-dist')) $('vg3d-light-dist').value = curL.dist;
      if ($('vg3d-light-int')) $('vg3d-light-int').value = curL.intensity;
      if ($('vg3d-light-sh')) $('vg3d-light-sh').checked = !!curL.castShadow;
    }
    if ($('vg3d-ambient')) $('vg3d-ambient').value = sc.ambient != null ? sc.ambient : 0.24;
    const sel = $('vg3d-obj-sel');
    if (sel) {
      sel.innerHTML = (sc.objects || []).map(o => `<option value="${o.id}">${o.name}</option>`).join('');
      if (sc.selectedObjId) sel.value = sc.selectedObjId;
    }
    const obj = (sc.objects || []).find(o => o.id === sc.selectedObjId) || sc.objects[0] || null;
    if (obj && !sc.selectedObjId) sc.selectedObjId = obj.id;
    const box = $('vg3d-obj-props');
    if (!box) return;
    if (!obj) { box.innerHTML = ''; box.dataset.objId = ''; return; }
    if (box.dataset.objId === obj.id && box.contains(document.activeElement)) return;
    box.dataset.objId = obj.id;
    const modelBtn = (t) => (window.EdGuide3DModels && window.EdGuide3DModels.list(t).length)
      ? `<button class="mini-btn" style="padding:2px 6px" title="Escolher modelo com preview 3D" onclick="vidG3dOpenPicker('${t}')">🖼️</button>` : '';
    if (obj.type === 'cube') {
      box.innerHTML = `<label>L:<input type="range" min="0.4" max="3.5" step="0.1" value="${obj.w}" style="width:40px" oninput="vidG3dSetObjProp('w',this.value)"></label>
        <label>A:<input type="range" min="0.4" max="3.5" step="0.1" value="${obj.h}" style="width:40px" oninput="vidG3dSetObjProp('h',this.value)"></label>
        <label>P:<input type="range" min="0.4" max="3.5" step="0.1" value="${obj.d}" style="width:40px" oninput="vidG3dSetObjProp('d',this.value)"></label>
        <label>Afun:<input type="range" min="-0.5" max="0.7" step="0.05" value="${obj.taperX||0}" style="width:40px" oninput="vidG3dSetObjProp('taperX',this.value);vidG3dSetObjProp('taperZ',this.value)"></label>
        <label>Incl:<input type="range" min="-1" max="1" step="0.05" value="${obj.skewX||0}" style="width:40px" oninput="vidG3dSetObjProp('skewX',this.value)"></label>
        ${window.EdGuide3D.buildRotHtml(obj, 'vidG3dSetObjProp')}`;
    } else if (obj.type === 'sphere') {
      box.innerHTML = `<label>Raio:<input type="range" min="0.25" max="2.2" step="0.05" value="${obj.r}" style="width:50px" oninput="vidG3dSetObjProp('r',this.value)"></label>`;
    } else if (obj.type === 'mannequin') {
      box.innerHTML = `${modelBtn('mannequin')}<select style="width:auto" onchange="vidG3dSetPose(this.value)">
          <option value="stand" ${obj.poseName==='stand'?'selected':''}>🧍 Em pé</option>
          <option value="walk" ${obj.poseName==='walk'?'selected':''}>🚶 Andando</option>
          <option value="run" ${obj.poseName==='run'?'selected':''}>🏃 Correndo</option>
          <option value="sit" ${obj.poseName==='sit'?'selected':''}>🪑 Sentado</option>
          <option value="action" ${obj.poseName==='action'?'selected':''}>🥊 Ação</option>
        </select>
        ${window.EdGuide3D.buildRotHtml(obj, 'vidG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'vidG3dSetObjProp')}`;
    } else if (obj.type === 'hand') {
      box.innerHTML = `${modelBtn('hand')}<select style="width:auto" onchange="vidG3dSetObjStr('side',this.value)">
          <option value="right" ${obj.side!=='left'?'selected':''}>🤚 Direita</option>
          <option value="left" ${obj.side==='left'?'selected':''}>✋ Esquerda</option>
        </select>
        <select style="width:auto" onchange="vidG3dSetHandPose(this.value)">
          <option value="open" ${obj.poseName==='open'?'selected':''}>🖐 Aberta</option>
          <option value="fist" ${obj.poseName==='fist'?'selected':''}>✊ Punho</option>
          <option value="point" ${obj.poseName==='point'?'selected':''}>☝ Apontar</option>
          <option value="peace" ${obj.poseName==='peace'?'selected':''}>✌ Paz</option>
          <option value="grab" ${obj.poseName==='grab'?'selected':''}>🤏 Segurar</option>
        </select>
        ${window.EdGuide3D.buildRotHtml(obj, 'vidG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'vidG3dSetObjProp')}`;
    } else if (obj.type === 'bust') {
      box.innerHTML = `${modelBtn('bust')}${window.EdGuide3D.buildRotHtml(obj, 'vidG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'vidG3dSetObjProp')}`;
    } else if (obj.type === 'mesh') {
      box.innerHTML = `${window.EdGuide3D.buildRotHtml(obj, 'vidG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'vidG3dSetObjProp')}`;
    }
  }

  window.vidG3dOpenPicker = function (type) {
    if (!window.EdGuide3DModels || !window.EdGuide3DModels.openPicker) return;
    const kf = getGuide3DKf();
    const obj = kf && kf.guide3d && (kf.guide3d.objects || []).find(o => o.id === kf.guide3d.selectedObjId);
    window.EdGuide3DModels.openPicker(type, obj && obj.modelId, id => {
      if (obj) { obj.modelId = id; renderStage(); }
    });
  };
  if (window.EdGuide3DModels) {
    window.EdGuide3DModels.onChange(() => { if (getGuide3DKf()) { renderStage(); } });
  }

  window.vidAddGuide3D = function (kind) {
    if (!window.EdGuide3D) return;
    const curL = vidState.layers[vidState.activeLayer];
    if (curL && !curL.isGuide3D) vidState.lastNormalLayer = vidState.activeLayer;
    let idx = vidState.layers.findIndex(x => x.isGuide3D);
    if (idx < 0) {
      const nl = { id: 'g3d_' + Math.random().toString(36).slice(2, 7), name: '💡🦴 Guia 3D', visible: true, opacity: 85, blend: 'source-over', isGuide3D: true, keyframes: {} };
      const kf1 = makeKfCanvas();
      kf1.guide3d = window.EdGuide3D.createDefaultScene();
      nl.keyframes[1] = kf1;
      vidState.layers.unshift(nl);
      if (vidState.lastNormalLayer != null) vidState.lastNormalLayer += 1;
      idx = 0;
    }
    const gl = vidState.layers[idx];
    if (!gl.keyframes[vidState.curFrame]) {
      const pk = getActiveKfNum(gl, vidState.curFrame);
      gl.keyframes[vidState.curFrame] = pk != null ? cloneKf(gl.keyframes[pk]) : makeKfCanvas();
    }
    const kf = gl.keyframes[vidState.curFrame];
    if (!kf.guide3d) kf.guide3d = window.EdGuide3D.createDefaultScene();
    pushVidUndo(kf);
    const count = (kf.guide3d.objects || []).filter(o => o.type === kind).length + 1;
    let obj = null;
    if (kind === 'cube') obj = window.EdGuide3D.makeCubeObj(count);
    else if (kind === 'sphere') obj = window.EdGuide3D.makeSphereObj(count);
    else if (kind === 'cylinder') obj = window.EdGuide3D.makeCylinderObj(count);
    else if (kind === 'pyramid') obj = window.EdGuide3D.makePyramidObj(count);
    else if (kind === 'trapezoid') obj = window.EdGuide3D.makeTrapezoidObj(count);
    else if (kind === 'mannequin') obj = window.EdGuide3D.makeMannequinObj(count);
    else if (kind === 'hand') obj = window.EdGuide3D.makeHandObj(count);
    else if (kind === 'bust') obj = window.EdGuide3D.makeBustObj(count);
    if (obj) {
      kf.guide3d.objects.push(obj);
      kf.guide3d.selectedObjId = obj.id;
      kf.guide3d.editFocus = 'object';
    }
    vidState.activeLayer = idx;
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus('💡 Camada Guia 3D selecionada (nunca exportada). Clique em "✕ Fechar (Desenhar)" para voltar à última camada.');
  };

  window.vidG3dImportMesh = function (input) {
    const file = input.files && input.files[0];
    if (!file || !window.EdGuide3D || !window.EdGuide3D.parseMeshFile) return;
    window.EdGuide3D.parseMeshFile(file, (err, meshData) => {
      if (err || !meshData) { alert('Erro ao importar modelo 3D: ' + (err ? err.message : 'formato inválido')); return; }
      const curL = vidState.layers[vidState.activeLayer];
      if (curL && !curL.isGuide3D) vidState.lastNormalLayer = vidState.activeLayer;
      let idx = vidState.layers.findIndex(x => x.isGuide3D);
      if (idx < 0) {
        const nl = { id: 'g3d_' + Math.random().toString(36).slice(2, 7), name: '💡🦴 Guia 3D', visible: true, opacity: 85, blend: 'source-over', isGuide3D: true, exportable: false, keyframes: {} };
        const kf1 = makeKfCanvas();
        kf1.guide3d = window.EdGuide3D.createDefaultScene();
        kf1.guide3d.objects = [];
        nl.keyframes[1] = kf1;
        vidState.layers.unshift(nl);
        if (vidState.lastNormalLayer != null) vidState.lastNormalLayer += 1;
        idx = 0;
      }
      const gl = vidState.layers[idx];
      if (!gl.keyframes[vidState.curFrame]) {
        const pk = getActiveKfNum(gl, vidState.curFrame);
        gl.keyframes[vidState.curFrame] = pk != null ? cloneKf(gl.keyframes[pk]) : makeKfCanvas();
      }
      const kf = gl.keyframes[vidState.curFrame];
      if (!kf.guide3d) kf.guide3d = window.EdGuide3D.createDefaultScene();
      pushVidUndo(kf);
      const obj = window.EdGuide3D.makeCustomMeshObj(file.name.replace(/\.(obj|stl|bt3d|json)$/i, ''), meshData);
      kf.guide3d.objects.push(obj);
      kf.guide3d.selectedObjId = obj.id;
      kf.guide3d.editFocus = 'object';
      vidState.activeLayer = idx;
      renderTimeline();
      renderStage();
      if (window.setStatus) setStatus(`📥 Modelo "${file.name}" importado na Guia 3D (apenas referência por padrão; marque "Exportar na cena" se desejar exportar).`);
    });
    input.value = '';
  };

  window.vidG3dToggleExportable = function (val) {
    const l = vidState.layers.find(x => x.isGuide3D);
    if (!l) return;
    l.exportable = !!val;
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus(l.exportable ? '✅ Guia 3D marcada como Exportável (sairá no vídeo/GIF final).' : '💡 Guia 3D voltou para modo Referência (não será exportada).');
  };

  window.vidG3dBakeToLayer = function () {
    const kf3d = getVidGuide3DKf();
    if (!kf3d || !kf3d.guide3d || !window.EdGuide3D) return;
    const nl = { id: 'l_' + Math.random().toString(36).slice(2, 8), name: '🎬 3D na Cena', visible: true, opacity: 100, blend: 'source-over', keyframes: {} };
    const kf = makeKfCanvas();
    window.EdGuide3D.render(kf.ctx, kf3d.guide3d, vidState.w, vidState.h, { hideHandles: true });
    nl.keyframes[vidState.curFrame] = kf;
    vidState.layers.push(nl);
    vidState.activeLayer = vidState.layers.length - 1;
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus('🎬 Modelo 3D convertido em camada de animação editável na cena!');
  };

  window.vidOpenGuide3DModels = function () {
    if (!window.EdGuide3DModels || !window.EdGuide3DModels.openPicker) {
      vidAddGuide3D('mannequin');
      return;
    }
    window.EdGuide3DModels.openPicker(null, null, (id, itemMeta) => {
      const m = itemMeta || window.EdGuide3DModels.get(id);
      if (m && m.meshData && window.EdGuide3D.makeCustomMeshObj) {
        const curL = vidState.layers[vidState.activeLayer];
        if (curL && !curL.isGuide3D) vidState.lastNormalLayer = vidState.activeLayer;
        let idx = vidState.layers.findIndex(x => x.isGuide3D);
        if (idx < 0) { vidAddGuide3D('cube'); idx = vidState.layers.findIndex(x => x.isGuide3D); const kf0 = getVidGuide3DKf(); if (kf0) kf0.guide3d.objects = []; }
        const kf = getVidGuide3DKf();
        if (kf && kf.guide3d) {
          const obj = window.EdGuide3D.makeCustomMeshObj(m.name || 'Modelo 3D', m.meshData);
          kf.guide3d.objects.push(obj);
          kf.guide3d.selectedObjId = obj.id;
          kf.guide3d.editFocus = 'object';
          vidState.activeLayer = idx;
          renderTimeline();
          renderStage();
        }
        return;
      }
      const t = (m && m.type) || 'mannequin';
      vidAddGuide3D(t);
      const kf = getVidGuide3DKf();
      if (kf && kf.guide3d && kf.guide3d.objects && kf.guide3d.objects.length) {
        const last = kf.guide3d.objects[kf.guide3d.objects.length - 1];
        last.modelId = id;
        if (m && m.name) last.name = m.name;
        renderStage();
      }
    });
  };

  window.vidCloseGuide3D = function () {
    let target = vidState.lastNormalLayer;
    if (target == null || !vidState.layers[target] || vidState.layers[target].isGuide3D) {
      target = vidState.layers.findIndex(x => !x.isGuide3D);
    }
    if (target >= 0) {
      vidState.activeLayer = target;
      renderTimeline();
      renderStage();
    }
  };
  window.vidG3dSetFocus = function (f) { const kf = getVidGuide3DKf(); if (kf && kf.guide3d) { kf.guide3d.editFocus = f; syncVidGuide3DBar(); } };

  window.vidG3dToggleSketch = function () {
    const kf = getVidGuide3DKf();
    if (!kf || !kf.guide3d) return;
    kf.guide3d.sketchMode = !kf.guide3d.sketchMode;
    syncVidGuide3DBar();
    if (window.setStatus) {
      setStatus(kf.guide3d.sketchMode ? 'Modo Rascunhar no 3D ativo: use Lápis/Pincel/Borracha, Cor e Tamanho para desenhar direto no modelo!' : 'Modo Rascunhar no 3D desativado.');
    }
  };

  window.vidG3dClearSketch = function () {
    const kf = getVidGuide3DKf();
    if (!kf || !kf.guide3d) return;
    const obj = (kf.guide3d.objects || []).find(o => o.id === kf.guide3d.selectedObjId);
    if (obj) obj.strokes = [];
    renderStage();
  };
  window.vidG3dSelectObj = function (id) { const kf = getVidGuide3DKf(); if (kf && kf.guide3d) { kf.guide3d.selectedObjId = id; kf.guide3d.selectedJoint = null; renderStage(); } };
  window.vidG3dRemoveObj = function () {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d) return;
    kf.guide3d.objects = (kf.guide3d.objects || []).filter(o => o.id !== kf.guide3d.selectedObjId);
    kf.guide3d.selectedObjId = (kf.guide3d.objects[0] && kf.guide3d.objects[0].id) || null;
    renderStage();
  };
  window.vidG3dSelectLight = function (id) { const kf = getVidGuide3DKf(); if (kf && kf.guide3d) { kf.guide3d.selectedLightId = id; renderStage(); } };
  window.vidG3dAddLight = function () {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d || !window.EdGuide3D) return;
    const ls = window.EdGuide3D.ensureLights(kf.guide3d);
    const nl = window.EdGuide3D.makeLightObj(ls.length + 1);
    ls.push(nl); kf.guide3d.selectedLightId = nl.id; kf.guide3d.editFocus = 'light'; renderStage();
  };
  window.vidG3dRemoveLight = function () {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d || !window.EdGuide3D) return;
    const ls = window.EdGuide3D.ensureLights(kf.guide3d);
    if (ls.length <= 1) return;
    kf.guide3d.lights = ls.filter(x => x.id !== kf.guide3d.selectedLightId);
    kf.guide3d.selectedLightId = kf.guide3d.lights[0].id; renderStage();
  };
  window.vidG3dSetLight = function (k, v) {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d || !window.EdGuide3D) return;
    const ls = window.EdGuide3D.ensureLights(kf.guide3d);
    const cur = ls.find(x => x.id === kf.guide3d.selectedLightId) || ls[0];
    if (!cur) return;
    cur[k] = k === 'castShadow' ? !!v : (k === 'color' ? String(v || '#ffffff') : (Number(v) || 0));
    renderStage();
  };
  window.vidG3dSetAmbient = function (v) { const kf = getVidGuide3DKf(); if (kf && kf.guide3d) { kf.guide3d.ambient = Number(v) || 0.24; renderStage(); } };
  window.vidG3dSetCam = function (k, v) { const kf = getVidGuide3DKf(); if (kf && kf.guide3d && window.EdGuide3D) { kf.guide3d.camera = window.EdGuide3D.setCameraValue(kf.guide3d.camera, k, v); renderStage(); } };
  window.vidG3dSetObjProp = function (k, v) {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d) return;
    const obj = (kf.guide3d.objects || []).find(o => o.id === kf.guide3d.selectedObjId);
    if (obj) { obj[k] = Number(v) || 0; renderStage(); }
  };
  window.vidG3dSetObjStr = function (k, v) {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d) return;
    const obj = (kf.guide3d.objects || []).find(o => o.id === kf.guide3d.selectedObjId);
    if (obj) { obj[k] = String(v || ''); renderStage(); }
  };
  window.vidG3dSetHandPose = function (name) {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d || !window.EdGuide3D) return;
    const obj = (kf.guide3d.objects || []).find(o => o.id === kf.guide3d.selectedObjId);
    const pr = window.EdGuide3D.HAND_PRESETS && window.EdGuide3D.HAND_PRESETS[name];
    if (obj && obj.type === 'hand' && pr) { obj.poseName = name; obj.pose = window.EdGuide3D.clonePose(pr); renderStage(); }
  };
  window.vidG3dSetPose = function (name) {
    const kf = getVidGuide3DKf(); if (!kf || !kf.guide3d || !window.EdGuide3D) return;
    const obj = (kf.guide3d.objects || []).find(o => o.id === kf.guide3d.selectedObjId);
    const pr = window.EdGuide3D.POSE_PRESETS[name];
    if (obj && obj.type === 'mannequin' && pr) { obj.poseName = name; obj.pose = window.EdGuide3D.clonePose(pr); renderStage(); }
  };

  window.vidSetLayerProp = function (prop, val) {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    if (prop === 'opacity') l.opacity = Math.max(0, Math.min(100, Number(val) || 0));
    else if (prop === 'blend') l.blend = String(val || 'source-over');
    renderStage();
  };

  let _vidCtxReturnFocus = null;
  function hideVidCtxMenu(returnFocus) {
    const m = $('vid-ctx-menu');
    if (m) m.style.display = 'none';
    if (returnFocus && _vidCtxReturnFocus && document.contains(_vidCtxReturnFocus)) _vidCtxReturnFocus.focus();
    _vidCtxReturnFocus = null;
  }

  function showVidCtxMenu(x, y, items, opener) {
    let m = $('vid-ctx-menu');
    if (!m) {
      m = document.createElement('div');
      m.id = 'vid-ctx-menu';
      m.className = 'vid-ctx-menu';
      m.setAttribute('role', 'menu');
      document.body.appendChild(m);
      window.addEventListener('click', () => hideVidCtxMenu(false));
      m.addEventListener('keydown', e => {
        const btns = Array.from(m.querySelectorAll('button:not(:disabled)'));
        if (!btns.length) return;
        const cur = btns.indexOf(document.activeElement);
        let next = null;
        if (e.key === 'ArrowDown') next = btns[(cur + 1 + btns.length) % btns.length];
        else if (e.key === 'ArrowUp') next = btns[(cur - 1 + btns.length) % btns.length];
        else if (e.key === 'Home') next = btns[0];
        else if (e.key === 'End') next = btns[btns.length - 1];
        else if (e.key === 'Escape') { e.preventDefault(); hideVidCtxMenu(true); return; }
        if (next) { e.preventDefault(); next.focus(); }
      });
    }
    _vidCtxReturnFocus = opener || document.activeElement;
    m.innerHTML = '';
    items.forEach(it => {
      if (it.sep) {
        const sep = document.createElement('div');
        sep.className = 'vid-ctx-sep';
        sep.setAttribute('role', 'separator');
        m.appendChild(sep);
        return;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.textContent = it.label;
      b.disabled = !!it.disabled;
      if (it.title) b.title = it.title;
      b.onclick = e => { e.stopPropagation(); hideVidCtxMenu(false); it.action(); };
      m.appendChild(b);
    });
    m.style.left = '0px';
    m.style.top = '0px';
    m.style.visibility = 'hidden';
    m.style.display = 'flex';
    const r = m.getBoundingClientRect();
    const pad = 8;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = (x + r.width + pad > vw && x - r.width >= pad) ? (x - r.width) : x;
    let top = (y + r.height + pad > vh && y - r.height >= pad) ? (y - r.height) : y;
    left = Math.max(pad, Math.min(vw - r.width - pad, left));
    top = Math.max(pad, Math.min(vh - r.height - pad, top));
    m.style.left = Math.round(left) + 'px';
    m.style.top = Math.round(top) + 'px';
    m.style.visibility = 'visible';
    const first = m.querySelector('button:not(:disabled)');
    if (first) first.focus();
  }

  // ---- Menu de contexto da camada (timeline) expandido ----
  // Ordem fundo->topo (índice maior = frente); guia 3D é barreira de
  // ordem (como nos botões ↑/↓). Operações estruturais empurram undo
  // estrutural (snapshot das camadas) p/ Ctrl+Z desfazer.
  function vidLayerMoveTarget(idx, count, delta, isGuideAt) {
    if (count <= 1 || isGuideAt(idx)) return idx;
    let target = delta === 'front' ? count - 1 : delta === 'back' ? 0
      : Math.max(0, Math.min(count - 1, idx + delta));
    const step = target > idx ? 1 : -1;
    while (target !== idx && isGuideAt(target)) target -= step;
    return target;
  }
  function cloneVidLayer(l, keepId) {
    const copy = {
      id: keepId ? l.id : Math.random().toString(36).slice(2, 8),
      name: l.name, visible: l.visible !== false, locked: !!l.locked,
      opacity: l.opacity != null ? l.opacity : 100,
      blend: l.blend || 'source-over',
      rig: l.rig ? JSON.parse(JSON.stringify(l.rig)) : null,
      parentLink: l.parentLink ? JSON.parse(JSON.stringify(l.parentLink)) : null,
      isGuide3D: !!l.isGuide3D, isVtuber: !!l.isVtuber,
      vtuberKey: l.vtuberKey || '', exportable: !!l.exportable,
      keyframes: {},
    };
    if (l.textData) copy.textData = JSON.parse(JSON.stringify(l.textData));
    if (l.textBox) copy.textBox = { ...l.textBox };
    if (l.psdText) copy.psdText = JSON.parse(JSON.stringify(l.psdText));
    Object.entries(l.keyframes || {}).forEach(([f, kf]) => { copy.keyframes[f] = cloneKf(kf); });
    return copy;
  }
  function captureVidLayerStructure() {
    return {
      kind: 'layer-structure',
      layers: vidState.layers.map(l => cloneVidLayer(l, true)),
      activeLayer: vidState.activeLayer,
      curFrame: vidState.curFrame,
    };
  }
  function applyVidLayerStructure(item) {
    vidState.layers = item.layers.map(l => cloneVidLayer(l, true));
    vidState.activeLayer = Math.max(0, Math.min(item.activeLayer, vidState.layers.length - 1));
    vidState.curFrame = item.curFrame;
    renderTimeline(); renderStage(); syncKfPropsInputs();
  }
  function pushVidLayerUndo() {
    vidState.undoStack.push(captureVidLayerStructure());
    if (vidState.undoStack.length > 35) vidState.undoStack.shift();
    vidState.redoStack = [];
    syncUndoRedoButtons();
  }
  function vidMoveLayerBy(idx, delta) {
    const l = vidState.layers[idx];
    if (!l || l.locked) return false;
    const target = vidLayerMoveTarget(idx, vidState.layers.length, delta,
      j => !!(vidState.layers[j] && vidState.layers[j].isGuide3D));
    if (target === idx) return false;
    pushVidLayerUndo();
    vidState.layers.splice(idx, 1);
    vidState.layers.splice(target, 0, l);
    vidState.activeLayer = target;
    renderTimeline(); renderStage(); syncKfPropsInputs();
    return true;
  }
  function vidDuplicateLayerAt(idx) {
    const src = vidState.layers[idx];
    if (!src || src.locked) return;
    pushVidLayerUndo();
    const copy = cloneVidLayer(src, false);
    copy.name = src.name + ' cópia';
    copy.locked = false;
    vidState.layers.splice(idx + 1, 0, copy);
    vidState.activeLayer = idx + 1;
    renderTimeline(); renderStage(); syncKfPropsInputs();
  }
  function applyVidLayerProperties(l, props) {
    if (!l || !props) return false;
    let changed = false;
    const set = (k, v) => { if (l[k] !== v) { l[k] = v; changed = true; } };
    if (typeof props.name === 'string' && props.name.trim()) set('name', props.name.trim());
    if (typeof props.visible === 'boolean') set('visible', props.visible);
    if (typeof props.locked === 'boolean') set('locked', props.locked);
    if (props.opacity != null && Number.isFinite(Number(props.opacity))) {
      set('opacity', Math.max(0, Math.min(100, Number(props.opacity))));
    }
    if (typeof props.blend === 'string' && props.blend) set('blend', props.blend);
    if (typeof props.exportable === 'boolean' && l.isGuide3D) set('exportable', props.exportable);
    return changed;
  }
  function openVidLayerPropertiesDialog(idx) {
    const l = vidState.layers[idx];
    if (!l) return;
    const old = $('vid-layer-props-modal');
    if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'vid-layer-props-modal';
    ov.className = 'overlay';
    ov.style.display = 'flex';
    const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const blendOpts = [...($('vid-layer-blend') ? $('vid-layer-blend').options : [])]
      .map(o => '<option value="' + esc(o.value) + '"' + (o.value === (l.blend || 'source-over') ? ' selected' : '') + '>' + esc(o.textContent) + '</option>').join('');
    ov.innerHTML =
      '<div class="modal-box doc-ctx-form" role="dialog" aria-modal="true" aria-label="Propriedades da camada ' + esc(l.name) + '" style="min-width:280px;max-width:min(92vw,380px)">' +
      '<h3 style="margin:0">⚙ Propriedades — ' + esc(l.name) + '</h3>' +
      '<label>Nome <input id="vid-lp-name" type="text" value="' + esc(l.name) + '"></label>' +
      '<label class="chk"><input id="vid-lp-visible" type="checkbox"' + (l.visible ? ' checked' : '') + '> Visível</label>' +
      '<label class="chk"><input id="vid-lp-locked" type="checkbox"' + (l.locked ? ' checked' : '') + '> Bloqueada (🔒)</label>' +
      '<label>Opacidade (%) <input id="vid-lp-opacity" type="number" min="0" max="100" value="' + Math.round(l.opacity != null ? l.opacity : 100) + '" style="width:70px"></label>' +
      '<label>Mesclagem <select id="vid-lp-blend">' + blendOpts + '</select></label>' +
      (l.isGuide3D ? '<label class="chk"><input id="vid-lp-exportable" type="checkbox"' + (l.exportable ? ' checked' : '') + '> Exportável</label>' : '') +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">' +
      '<button type="button" class="mini-btn" id="vid-lp-cancel">Cancelar</button>' +
      '<button type="button" class="mini-btn key-save" id="vid-lp-apply">Aplicar</button></div></div>';
    document.body.appendChild(ov);
    const close = () => { ov.remove(); renderTimeline(); };
    ov.querySelector('#vid-lp-cancel').onclick = close;
    ov.addEventListener('pointerdown', ev => { if (ev.target === ov) close(); });
    ov.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); close(); }
      else if (ev.key === 'Enter' && ev.target.id === 'vid-lp-name') { ev.preventDefault(); ov.querySelector('#vid-lp-apply').click(); }
      else if (ev.key === 'Tab') {
        const f = [...ov.querySelectorAll('input,select,button:not([disabled])')];
        const cur = f.indexOf(document.activeElement);
        if (ev.shiftKey && cur <= 0) { ev.preventDefault(); f[f.length - 1].focus(); }
        else if (!ev.shiftKey && cur === f.length - 1) { ev.preventDefault(); f[0].focus(); }
      }
    });
    ov.querySelector('#vid-lp-apply').onclick = () => {
      const props = {
        name: ov.querySelector('#vid-lp-name').value,
        visible: ov.querySelector('#vid-lp-visible').checked,
        locked: ov.querySelector('#vid-lp-locked').checked,
        opacity: Number(ov.querySelector('#vid-lp-opacity').value),
        blend: ov.querySelector('#vid-lp-blend').value,
      };
      const ex = ov.querySelector('#vid-lp-exportable');
      if (ex) props.exportable = ex.checked;
      const probe = { ...l };
      if (applyVidLayerProperties(probe, props)) {
        pushVidLayerUndo();
        applyVidLayerProperties(l, props);
        renderStage(); syncKfPropsInputs();
      }
      close();
    };
    const nameInput = ov.querySelector('#vid-lp-name');
    nameInput.focus();
    nameInput.select();
  }
  function vidLayerContextItems(l, layerIdx, nmEl, deleteBtn) {
    const locked = !!l.locked;
    const lockTitle = locked ? 'Camada bloqueada' : '';
    const n = vidState.layers.length;
    const isGuideAt = j => !!(vidState.layers[j] && vidState.layers[j].isGuide3D);
    const canMove = delta => !locked && vidLayerMoveTarget(layerIdx, n, delta, isGuideAt) !== layerIdx;
    const moveItem = (label, delta) => ({
      label, disabled: !canMove(delta),
      title: locked ? lockTitle : (l.isGuide3D ? 'Guia 3D fica no fundo' : 'Já está no limite'),
      action: () => vidMoveLayerBy(layerIdx, delta),
    });
    const items = [];
    if (l.textData) {
      items.push({
        label: '🅣 Editar texto', disabled: locked, title: lockTitle,
        action: () => {
          vidState.activeLayer = layerIdx;
          renderTimeline(); syncKfPropsInputs();
          window.vidEditTextLayer();
        },
      });
    } else if (l.psdText && l.psdText.suggestedTextData) {
      items.push({
        label: '🅣 Recuperar texto (PSD)', disabled: locked, title: lockTitle,
        action: () => {
          vidState.activeLayer = layerIdx;
          if (window.vidRecoverPsdText) window.vidRecoverPsdText();
        },
      });
    }
    items.push(
      { label: '⚙ Propriedades…', action: () => { vidState.activeLayer = layerIdx; openVidLayerPropertiesDialog(layerIdx); } },
      { label: '✏️ Renomear camada', disabled: locked, title: lockTitle, action: () => startRenameLayer(l, nmEl) },
      {
        label: l.visible ? '🚫 Ocultar camada' : '👁 Mostrar camada',
        action: () => { pushVidLayerUndo(); l.visible = !l.visible; renderTimeline(); renderStage(); },
      },
      {
        label: locked ? '🔓 Destravar camada' : '🔒 Travar camada',
        action: () => { pushVidLayerUndo(); l.locked = !l.locked; renderTimeline(); renderStage(); },
      },
      { sep: true },
      moveItem('↑ Subir uma', 1),
      moveItem('⇈ Subir duas', 2),
      moveItem('⤒ Trazer para frente', 'front'),
      moveItem('↓ Descer uma', -1),
      moveItem('⇊ Descer duas', -2),
      moveItem('⤓ Enviar para trás', 'back'),
      { sep: true },
      { label: '⧉ Duplicar camada', disabled: locked, title: lockTitle, action: () => vidDuplicateLayerAt(layerIdx) },
    );
    if (n > 1) {
      items.push({
        label: `🗑️ Excluir "${l.name}"`, disabled: locked, title: lockTitle,
        action: () => { pushVidLayerUndo(); deleteBtn.click(); },
      });
    }
    return items;
  }
  let _tlFrameDrag = null;
  let _tlLabelResizeInit = false;

  function getMaxLabelWidth() {
    return Math.max(176, Math.round((window.innerWidth || 1200) * 0.25));
  }

  function applyLabelWidth(w, save) {
    const wrap = document.querySelector('.vid-timeline-wrap');
    const maxW = getMaxLabelWidth();
    const clamped = Math.max(110, Math.min(maxW, Math.round(Number(w) || 176)));
    if (wrap) wrap.style.setProperty('--vid-label-w', clamped + 'px');
    if (save) {
      try { localStorage.setItem('bt_vid_label_w', String(clamped)); } catch (e) {}
    }
    return clamped;
  }

  function makeLabelResizer() {
    const h = document.createElement('div');
    h.className = 'vid-tl-label-resizer';
    h.title = 'Arraste para redimensionar a coluna de camadas (até 25% da tela)';
    h.onclick = e => e.stopPropagation();
    h.onpointerdown = e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      h.classList.add('dragging');
      const wrap = document.querySelector('.vid-timeline-wrap');
      const curW = parseFloat(getComputedStyle(wrap || document.documentElement).getPropertyValue('--vid-label-w')) || 176;
      const sx = e.clientX;
      const onMove = ev => applyLabelWidth(curW + (ev.clientX - sx), false);
      const onUp = ev => {
        h.classList.remove('dragging');
        applyLabelWidth(curW + (ev.clientX - sx), true);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
    return h;
  }

  function startRenameLayer(l, nmEl) {
    if (!l || l.locked || !nmEl) return;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = l.name || '';
    inp.style.cssText = 'flex:1;min-width:40px;font-size:var(--fs-sm);padding:1px 4px;background:var(--bg);color:var(--text);border:1px solid var(--accent);border-radius:3px';
    inp.onclick = e => e.stopPropagation();
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      if (commit) {
        const v = inp.value.trim();
        if (v) l.name = v;
      }
      renderTimeline();
      renderStage();
    };
    inp.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    };
    inp.onblur = () => finish(true);
    nmEl.replaceWith(inp);
    inp.focus();
    inp.select();
  }

  function getSelectedFrameRange() {
    const fs = vidState.frameSel;
    if (fs && fs.layerIdx >= 0 && fs.layerIdx < vidState.layers.length) {
      const minF = Math.max(1, Math.min(fs.start, fs.end));
      const maxF = Math.min(vidState.totalFrames, Math.max(fs.start, fs.end));
      return { layerIdx: fs.layerIdx, minF, maxF, count: Math.max(1, maxF - minF + 1) };
    }
    return { layerIdx: vidState.activeLayer, minF: vidState.curFrame, maxF: vidState.curFrame, count: 1 };
  }

  function updateFrameSelButtons() {
    const sel = getSelectedFrameRange();
    const addB = $('vid-add-frames-btn');
    const delB = $('vid-del-frames-btn');
    if (addB) addB.textContent = sel.count > 1 ? `➕ +${sel.count} Frames` : '➕ +Frame(s)';
    if (delB) delB.textContent = sel.count > 1 ? `➖ -${sel.count} Frames` : '➖ -Frame(s)';
  }

  function paintFrameSelClasses() {
    const sel = getSelectedFrameRange();
    const multi = sel.count > 1;
    document.querySelectorAll('.vid-tl-tick').forEach((el, idx) => {
      const f = idx + 1;
      el.classList.toggle('sel-range', multi && f >= sel.minF && f <= sel.maxF);
    });
    document.querySelectorAll('.vid-tl-cell[data-layer-idx]').forEach(el => {
      const li = Number(el.dataset.layerIdx);
      const f = Number(el.dataset.frame);
      el.classList.toggle('sel-range', multi && li === sel.layerIdx && f >= sel.minF && f <= sel.maxF);
    });
    updateFrameSelButtons();
  }

  window.vidInsertFramesAtSel = function () {
    const sel = getSelectedFrameRange();
    applyFrameDelta(sel.layerIdx, sel.minF, sel.count, false);
    vidState.frameSel = { layerIdx: sel.layerIdx, start: sel.minF, end: sel.minF + sel.count - 1 };
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus(`➕ ${sel.count} frame(s) inserido(s) a partir do frame ${sel.minF}.`);
  };

  window.vidDeleteFramesAtSel = async function () {
    const sel = getSelectedFrameRange();
    const ok = await applyFrameDelta(sel.layerIdx, sel.minF, -sel.count, false);
    if (ok === false) return;
    vidState.frameSel = { layerIdx: sel.layerIdx, start: Math.min(sel.minF, vidState.totalFrames), end: Math.min(sel.minF, vidState.totalFrames) };
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus(`➖ ${sel.count} frame(s) removido(s) a partir do frame ${sel.minF}.`);
  };

  function renderTimeline() {
    const ruler = $('vid-tl-ruler');
    const rowsEl = $('vid-tl-rows');
    if (!ruler || !rowsEl) return;
    const _fkRuler = window.btA11yCaptureFocus ? btA11yCaptureFocus(ruler) : null;
    const _fkRows = window.btA11yCaptureFocus ? btA11yCaptureFocus(rowsEl) : null;
    ruler.setAttribute('role', 'listbox');
    ruler.setAttribute('aria-label', 'Frames. Setas movem o frame atual.');
    rowsEl.setAttribute('role', 'grid');
    rowsEl.setAttribute('aria-label', 'Timeline. Setas selecionam camada e frame; Shift mais setas estende a seleção.');
    if (!_tlLabelResizeInit) {
      _tlLabelResizeInit = true;
      try { applyLabelWidth(localStorage.getItem('bt_vid_label_w') || 176, false); } catch (e) {}
      window.addEventListener('resize', () => {
        const wrap = document.querySelector('.vid-timeline-wrap');
        if (!wrap) return;
        const cur = parseFloat(getComputedStyle(wrap).getPropertyValue('--vid-label-w')) || 176;
        applyLabelWidth(cur, false);
      });
      window.addEventListener('pointerup', () => { _tlFrameDrag = null; });
    }

    const sel = getSelectedFrameRange();
    const hasMulti = sel.count > 1;
    let rHtml = '';
    for (let f = 1; f <= vidState.totalFrames; f++) {
      const cur = f === vidState.curFrame ? ' cur' : '';
      const inSel = (hasMulti && f >= sel.minF && f <= sel.maxF) ? ' sel-range' : '';
      const lbl = (f === 1 || f % 5 === 0) ? String(f) : '·';
      rHtml += `<div class="vid-tl-tick${cur}${inSel}" data-frame="${f}" role="option" aria-selected="${f === vidState.curFrame}" aria-label="Frame ${f} de ${vidState.totalFrames}" tabindex="${f === vidState.curFrame ? 0 : -1}" data-a11y-focus-key="tl-tick-${f}">${lbl}</div>`;
    }
    ruler.innerHTML = rHtml;
    ruler.querySelectorAll('.vid-tl-tick').forEach(tk => {
      tk.onclick = e => {
        const f = Number(tk.dataset.frame);
        if (e.shiftKey) {
          const anchor = (vidState.frameSel && vidState.frameSel.layerIdx === vidState.activeLayer) ? vidState.frameSel.start : vidState.curFrame;
          vidState.frameSel = { layerIdx: vidState.activeLayer, start: anchor, end: f };
        } else {
          vidState.frameSel = { layerIdx: vidState.activeLayer, start: f, end: f };
        }
        window.vidGoFrame(f, true);
      };
      tk.onkeydown = e => {
        const nxt = window.btA11yNextIndex ? btA11yNextIndex(e.key, f - 1, vidState.totalFrames, false) : -1;
        if (nxt >= 0 && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) {
          e.preventDefault();
          const nf = nxt + 1;
          vidState.frameSel = e.shiftKey
            ? { layerIdx: vidState.activeLayer, start: (vidState.frameSel && vidState.frameSel.layerIdx === vidState.activeLayer) ? vidState.frameSel.start : f, end: nf }
            : { layerIdx: vidState.activeLayer, start: nf, end: nf };
          if (window.btA11yPendFocus) btA11yPendFocus(ruler, 'tl-tick-' + nf);
          window.vidGoFrame(nf, true);
        } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tk.onclick(e); }
      };
    });
    updateFrameSelButtons();

    rowsEl.innerHTML = '';
    // Camadas visuais (de cima para baixo)
    for (let i = vidState.layers.length - 1; i >= 0; i--) {
      const l = vidState.layers[i];
      const row = document.createElement('div');
      row.className = 'vid-tl-row' + (i === vidState.activeLayer ? ' active' : '') + (l.locked ? ' locked' : '');
      const lbl = document.createElement('div');
      lbl.className = 'vid-tl-label';
      lbl.onclick = () => { vidState.activeLayer = i; renderTimeline(); syncKfPropsInputs(); };
      const eye = document.createElement('button');
      eye.className = 'ed-layer-btn';
      eye.textContent = l.visible ? '👁' : '🚫';
      eye.title = 'Mostrar/ocultar camada';
      eye.setAttribute('aria-label', (l.visible ? 'Ocultar' : 'Mostrar') + ' camada ' + l.name);
      eye.setAttribute('aria-pressed', String(!!l.visible));
      eye.dataset.a11yFocusKey = 'tl-eye-' + i;
      eye.onclick = e => { e.stopPropagation(); l.visible = !l.visible; renderTimeline(); renderStage(); };
      const lockChk = makeLockCheckbox(l);
      const nm = document.createElement('span');
      nm.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      nm.textContent = (l.textData ? (l.textData.kind === 'wordart' ? '💥 ' : '🅣 ') : '') + l.name;
      nm.className = 'vid-tl-layer-name';
      nm.dataset.a11yFocusKey = 'tl-layer-' + i;
      nm.setAttribute('role', 'option');
      nm.setAttribute('aria-selected', String(i === vidState.activeLayer));
      nm.setAttribute('aria-label', 'Camada ' + l.name + (l.locked ? ', bloqueada' : '') + (l.visible ? ', visível' : ', oculta') + '. Menu de contexto: Shift+F10');
      nm.tabIndex = i === vidState.activeLayer ? 0 : -1;
      nm.onkeydown = e => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          const r = nm.getBoundingClientRect();
          showVidCtxMenu(r.left, r.bottom, vidLayerContextItems(l, i, nm, del), nm);
          return;
        }
        // Lista visual é de cima p/ baixo: ArrowDown = camada de baixo (i-1).
        const visual = vidState.layers.map((_, j) => vidState.layers.length - 1 - j);
        const pos = visual.indexOf(i);
        const nxt = window.btA11yNextIndex ? btA11yNextIndex(e.key, pos, visual.length, true) : -1;
        if (nxt >= 0 && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) {
          e.preventDefault();
          const ti = visual[nxt];
          vidState.activeLayer = ti;
          if (window.btA11yPendFocus) btA11yPendFocus(rowsEl, 'tl-layer-' + ti);
          renderTimeline(); syncKfPropsInputs();
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); vidState.activeLayer = i; renderTimeline(); syncKfPropsInputs();
        }
      };
      nm.title = l.locked ? l.name : 'Duplo clique para renomear a camada';
      nm.ondblclick = e => { e.stopPropagation(); startRenameLayer(l, nm); };
      const moveLayer = dir => {
        const j = i + dir;
        if (j < 0 || j >= vidState.layers.length) return;
        if (l.isGuide3D || vidState.layers[j].isGuide3D) return;
        const arr = vidState.layers;
        const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        if (vidState.activeLayer === i) vidState.activeLayer = j;
        else if (vidState.activeLayer === j) vidState.activeLayer = i;
        renderTimeline();
        renderStage();
      };
      const upBtn = document.createElement('button');
      upBtn.className = 'ed-layer-btn';
      upBtn.textContent = '↑';
      upBtn.title = 'Subir camada'; upBtn.setAttribute('aria-label', 'Subir camada ' + l.name); upBtn.dataset.a11yFocusKey = 'tl-up-' + i;
      upBtn.disabled = !!l.isGuide3D || i >= vidState.layers.length - 1;
      upBtn.onclick = e => { e.stopPropagation(); moveLayer(1); };
      const dnBtn = document.createElement('button');
      dnBtn.className = 'ed-layer-btn';
      dnBtn.textContent = '↓';
      dnBtn.title = 'Descer camada'; dnBtn.setAttribute('aria-label', 'Descer camada ' + l.name); dnBtn.dataset.a11yFocusKey = 'tl-down-' + i;
      dnBtn.disabled = !!l.isGuide3D || i <= 0 || !!(vidState.layers[i - 1] && vidState.layers[i - 1].isGuide3D);
      dnBtn.onclick = e => { e.stopPropagation(); moveLayer(-1); };
      const del = document.createElement('button');
      del.className = 'ed-layer-btn';
      del.textContent = '✕';
      del.title = 'Excluir camada';
      del.setAttribute('aria-label', 'Excluir camada ' + l.name);
      del.dataset.a11yFocusKey = 'tl-del-' + i;
      del.disabled = !!l.locked;
      del.onclick = e => {
        e.stopPropagation();
        if (isTrackLocked(l)) return;
        if (vidState.layers.length <= 1) return;
        vidState.layers.splice(i, 1);
        vidState.activeLayer = Math.max(0, Math.min(vidState.activeLayer, vidState.layers.length - 1));
        renderTimeline();
        renderStage();
      };
      lbl.append(eye, lockChk, nm, upBtn, dnBtn, del, makeLabelResizer());
      lbl.oncontextmenu = e => {
        e.preventDefault();
        showVidCtxMenu(e.clientX, e.clientY, vidLayerContextItems(l, i, nm, del), lbl);
      };

      const cells = document.createElement('div');
      cells.className = 'vid-tl-cells';
      for (let f = 1; f <= vidState.totalFrames; f++) {
        const c = document.createElement('div');
        const rs = getRenderStateForFrame(l, f);
        let cls = 'vid-tl-cell';
        if (rs) cls += rs.isKf ? ' kf' : (rs.isTween ? ' tween' : ' hold');
        if (hasMulti && i === sel.layerIdx && f >= sel.minF && f <= sel.maxF) cls += ' sel-range';
        if (f === vidState.curFrame) cls += ' cur';
        c.className = cls;
        c.dataset.layerIdx = String(i);
        c.dataset.frame = String(f);
        c.dataset.a11yFocusKey = 'tl-cell-' + i + '-' + f;
        c.setAttribute('role', 'gridcell');
        c.setAttribute('aria-selected', String(i === vidState.activeLayer && f >= sel.minF && f <= sel.maxF));
        c.setAttribute('aria-label', 'Camada ' + l.name + ', frame ' + f + ' de ' + vidState.totalFrames +
          (rs ? (rs.isKf ? ', keyframe' : (rs.isTween ? ', interpolação' : ', quadro mantido')) : ', vazio') +
          (f === vidState.curFrame ? ', frame atual' : ''));
        c.tabIndex = (i === vidState.activeLayer && f === vidState.curFrame) ? 0 : -1;
        c.onkeydown = e => {
          let ti = i, tf = f;
          if (e.key === 'ArrowRight') tf = Math.min(vidState.totalFrames, f + 1);
          else if (e.key === 'ArrowLeft') tf = Math.max(1, f - 1);
          else if (e.key === 'ArrowDown') ti = Math.max(0, i - 1);
          else if (e.key === 'ArrowUp') ti = Math.min(vidState.layers.length - 1, i + 1);
          else if (e.key === 'Home') tf = 1;
          else if (e.key === 'End') tf = vidState.totalFrames;
          else if (e.key === 'PageDown') tf = Math.min(vidState.totalFrames, f + 10);
          else if (e.key === 'PageUp') tf = Math.max(1, f - 10);
          else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            vidState.activeLayer = i;
            vidState.frameSel = { layerIdx: i, start: f, end: f };
            window.vidGoFrame(f, true);
            return;
          } else return;
          e.preventDefault();
          vidState.activeLayer = ti;
          vidState.frameSel = e.shiftKey
            ? { layerIdx: ti, start: (vidState.frameSel && vidState.frameSel.layerIdx === ti) ? vidState.frameSel.start : f, end: tf }
            : { layerIdx: ti, start: tf, end: tf };
          if (window.btA11yPendFocus) btA11yPendFocus(rowsEl, 'tl-cell-' + ti + '-' + tf);
          window.vidGoFrame(tf, true);
          syncKfPropsInputs();
        };
        c.textContent = rs ? (rs.isKf ? '●' : (rs.isTween ? '→' : '')) : '';
        c.onpointerdown = e => {
          if (e.button !== 0) return;
          vidState.activeLayer = i;
          if (e.shiftKey) {
            const anchor = (vidState.frameSel && vidState.frameSel.layerIdx === i) ? vidState.frameSel.start : vidState.curFrame;
            vidState.frameSel = { layerIdx: i, start: anchor, end: f };
          } else {
            _tlFrameDrag = { layerIdx: i, start: f };
            vidState.frameSel = { layerIdx: i, start: f, end: f };
          }
          window.vidGoFrame(f, true);
        };
        c.onpointerenter = e => {
          if (!_tlFrameDrag || !(e.buttons & 1) || _tlFrameDrag.layerIdx !== i) return;
          vidState.frameSel = { layerIdx: i, start: _tlFrameDrag.start, end: f };
          paintFrameSelClasses();
        };
        c.oncontextmenu = e => {
          e.preventDefault();
          vidState.activeLayer = i;
          vidState.curFrame = f;
          const menuItems = vidLayerContextItems(l, i, nm, del);
          if (!l.locked) {
            if (l.keyframes[f]) {
              menuItems.push({ label: '🗑️ Excluir Keyframe', action: () => window.vidDeleteKeyframe() });
              menuItems.push({
                label: '🧹 Limpar desenho do Keyframe',
                action: () => { pushVidUndo(l.keyframes[f]); l.keyframes[f].ctx.clearRect(0, 0, vidState.w, vidState.h); l.keyframes[f].usedAssets = []; renderStage(); }
              });
            } else {
              menuItems.push({ label: '◆ Inserir Keyframe aqui', action: () => window.vidInsertKeyframe() });
            }
            const curSel = getSelectedFrameRange();
            const useSel = curSel.count > 1 && curSel.layerIdx === i && f >= curSel.minF && f <= curSel.maxF;
            const nSel = useSel ? curSel.count : 1;
            const atF = useSel ? curSel.minF : f;
            menuItems.push({ label: nSel > 1 ? `➕ Inserir ${nSel} Frames` : '➕ Inserir Frame (+1)', action: () => applyFrameDelta(i, atF, nSel, false) });
            menuItems.push({
              label: '➕ Inserir Frames (N)...',
              action: () => {
                const n = parseInt(prompt('Quantos frames inserir a partir deste frame?', String(nSel > 1 ? nSel : 5)) || '0', 10);
                if (n > 0) applyFrameDelta(i, atF, n, false);
              }
            });
            menuItems.push({ label: nSel > 1 ? `➖ Remover ${nSel} Frames` : '➖ Remover Frame (-1)', action: () => applyFrameDelta(i, atF, -nSel, false) });
            menuItems.push({
              label: '➖ Remover Frames (N)...',
              action: () => {
                const n = parseInt(prompt('Quantos frames remover a partir deste frame?', '5') || '0', 10);
                if (n > 0) applyFrameDelta(i, f, -n, false);
              }
            });
          }
          menuItems.push({
            label: '➕ Inserir Frame(s) em TODAS (não bloqueadas)...',
            action: () => {
              const n = parseInt(prompt('Quantos frames inserir em TODAS as camadas desbloqueadas?', '1') || '0', 10);
              if (n > 0) applyFrameDelta(i, f, n, true);
            }
          });
          menuItems.push({
            label: '➖ Remover Frame(s) em TODAS (não bloqueadas)...',
            action: () => {
              const n = parseInt(prompt('Quantos frames remover em TODAS as camadas desbloqueadas?', '1') || '0', 10);
              if (n > 0) applyFrameDelta(i, f, -n, true);
            }
          });
          showVidCtxMenu(e.clientX, e.clientY, menuItems, c);
        };
        cells.appendChild(c);
      }
      row.append(lbl, cells);
      rowsEl.appendChild(row);
    }

    const fPx = vidState.framePx || 18;
    // Camadas de Vídeo importadas (com clipes arrastáveis e vínculo opcional com áudio)
    vidState.videoTracks.forEach((vt, vIdx) => {
      const row = document.createElement('div');
      row.className = 'vid-tl-row' + (vt.locked ? ' locked' : '');
      const lbl = document.createElement('div');
      lbl.className = 'vid-tl-label';

      const eye = document.createElement('button');
      eye.className = 'ed-layer-btn';
      eye.textContent = vt.visible ? '👁' : '🚫';
      eye.title = 'Mostrar / ocultar camada de vídeo';
      eye.onclick = e => { e.stopPropagation(); vt.visible = !vt.visible; renderTimeline(); renderStage(); };

      const muteBtn = document.createElement('button');
      muteBtn.className = 'ed-layer-btn';
      muteBtn.textContent = vt.muted ? '🔇' : '🔊';
      muteBtn.title = vt.muted ? 'Áudio nativo do vídeo mutado (clique para ativar)' : 'Mutar áudio nativo do vídeo';
      muteBtn.onclick = e => { e.stopPropagation(); vt.muted = !vt.muted; if (vt.videoEl) vt.videoEl.muted = !!vt.muted; renderTimeline(); };

      const lockChk = makeLockCheckbox(vt);
      const btns = [eye, lockChk, muteBtn];
      if (vt.linkGroupId) {
        const linkBtn = document.createElement('button');
        linkBtn.className = 'ed-layer-btn' + (vt.linked !== false ? ' link-on' : '');
        linkBtn.textContent = vt.linked !== false ? '🔗' : '⛓️';
        linkBtn.title = vt.linked !== false ? 'Vinculado ao áudio (clique para desincronizar)' : 'Desincronizado (clique para re-vincular)';
        linkBtn.onclick = e => { e.stopPropagation(); toggleTrackLinkGroup(vt.linkGroupId); };
        btns.push(linkBtn);
      }

      const nm = document.createElement('span');
      nm.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#d1c4e9';
      nm.textContent = '🎬 ' + vt.name;

      const del = document.createElement('button');
      del.className = 'ed-layer-btn';
      del.textContent = '✕';
      del.disabled = !!vt.locked;
      del.title = 'Remover camada de vídeo';
      del.onclick = e => {
        e.stopPropagation();
        if (isTrackLocked(vt)) return;
        if (vt.videoEl) vt.videoEl.pause();
        const lg = vt.linked !== false ? vt.linkGroupId : null;
        vidState.videoTracks.splice(vIdx, 1);
        if (lg) vidState.audioTracks = vidState.audioTracks.filter(a => a.locked || a.linkGroupId !== lg);
        if (vidState.selectedClip && vidState.selectedClip.trackId === vt.id) vidState.selectedClip = null;
        renderTimeline();
        renderStage();
      };
      lbl.append(...btns, nm, del);

      const lane = document.createElement('div');
      lane.className = 'vid-track-lane';
      lane.setAttribute('role', 'listbox');
      lane.setAttribute('aria-label', 'Clipes de vídeo de ' + vt.name);
      lane.style.width = (vidState.totalFrames * fPx) + 'px';
      lane.onclick = e => {
        const rect = lane.getBoundingClientRect();
        const f = Math.max(1, Math.min(vidState.totalFrames, Math.floor((e.clientX - rect.left) / fPx) + 1));
        window.vidGoFrame(f, true);
      };

      (vt.clips || []).forEach(clip => {
        const cEl = document.createElement('div');
        const isSel = vidState.selectedClip && vidState.selectedClip.kind === 'video' && vidState.selectedClip.trackId === vt.id && vidState.selectedClip.clipId === clip.id;
        cEl.className = 'vid-clip video-clip' + (isSel ? ' selected' : '');
        const durF = clipFrameCount(clip);
        cEl.style.left = ((clip.startFrame - 1) * fPx) + 'px';
        cEl.style.width = Math.max(14, durF * fPx) + 'px';
        const trTag = (clip.transitionIn && clip.transitionIn !== 'none') || (clip.transitionOut && clip.transitionOut !== 'none') ? ' ✨' : '';
        cEl.innerHTML = `<span class="vid-clip-title">${vt.name}${trTag}</span>`;
        cEl.dataset.a11yFocusKey = 'tl-clip-video-' + vt.id + '-' + clip.id;
        cEl.setAttribute('role', 'option');
        cEl.setAttribute('aria-selected', String(!!isSel));
        cEl.setAttribute('aria-label', 'Clipe de vídeo ' + vt.name + ', frame ' + clip.startFrame + ' a ' + (clip.startFrame + durF - 1) + '. Setas selecionam; Alt mais setas move o clipe.');
        cEl.tabIndex = isSel ? 0 : -1;
        attachClipInteractions(cEl, 'video', vt, clip);
        lane.appendChild(cEl);
      });

      row.append(lbl, lane);
      rowsEl.appendChild(row);
    });

    // Trilhas de Audio com Clipes & Waveform
    vidState.audioTracks.forEach((tr, tIdx) => {
      const clips = ensureAudioClips(tr);
      const row = document.createElement('div');
      row.className = 'vid-tl-row' + (tr.locked ? ' locked' : '');
      const lbl = document.createElement('div');
      lbl.className = 'vid-tl-label';
      const muteBtn = document.createElement('button');
      muteBtn.className = 'ed-layer-btn';
      muteBtn.textContent = tr.muted ? '🔇' : '🔊';
      muteBtn.title = tr.muted ? 'Ativar áudio' : 'Mutar áudio';
      muteBtn.setAttribute('aria-label', (tr.muted ? 'Ativar' : 'Mutar') + ' trilha ' + tr.name);
      muteBtn.setAttribute('aria-pressed', String(!!tr.muted));
      muteBtn.dataset.a11yFocusKey = 'tl-mute-' + tr.id;
      muteBtn.onclick = e => { e.stopPropagation(); tr.muted = !tr.muted; renderTimeline(); };

      const lockChk = makeLockCheckbox(tr);
      const btns = [lockChk, muteBtn];
      if (tr.linkGroupId) {
        const linkBtn = document.createElement('button');
        linkBtn.className = 'ed-layer-btn' + (tr.linked !== false ? ' link-on' : '');
        linkBtn.textContent = tr.linked !== false ? '🔗' : '⛓️';
        linkBtn.title = tr.linked !== false ? 'Vinculado ao vídeo (clique para desincronizar)' : 'Desincronizado (clique para re-vincular)';
        linkBtn.onclick = e => { e.stopPropagation(); toggleTrackLinkGroup(tr.linkGroupId); };
        btns.push(linkBtn);
      }

      const nm = document.createElement('span');
      nm.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#80cbc4';
      nm.textContent = tr.name;
      const vol = document.createElement('input');
      vol.type = 'range';
      vol.min = '0';
      vol.max = '150';
      vol.value = String(Math.round((tr.volume != null ? tr.volume : 1) * 100));
      vol.style.cssText = 'width:44px;accent-color:#80cbc4';
      vol.title = `Volume: ${vol.value}%`;
      vol.onclick = e => e.stopPropagation();
      vol.oninput = e => {
        e.stopPropagation();
        tr.volume = (parseInt(vol.value, 10) || 0) / 100;
        vol.title = `Volume: ${vol.value}%`;
      };
      const fadeBtn = document.createElement('button');
      fadeBtn.className = 'ed-layer-btn' + (tr.fade ? ' link-on' : '');
      fadeBtn.textContent = '🎚';
      fadeBtn.title = tr.fade ? 'Fade In/Out ativo (clique para desativar)' : 'Ativar Fade In/Out suave (0.8s)';
      fadeBtn.onclick = e => { e.stopPropagation(); tr.fade = !tr.fade; renderTimeline(); };
      const del = document.createElement('button');
      del.className = 'ed-layer-btn';
      del.textContent = '✕';
      del.title = 'Excluir trilha de áudio';
      del.setAttribute('aria-label', 'Excluir trilha de áudio ' + tr.name);
      del.dataset.a11yFocusKey = 'tl-del-audio-' + tr.id;
      del.disabled = !!tr.locked;
      del.onclick = e => {
        e.stopPropagation();
        if (isTrackLocked(tr)) return;
        const lg = tr.linked !== false ? tr.linkGroupId : null;
        vidState.audioTracks.splice(tIdx, 1);
        if (lg) {
          vidState.videoTracks.forEach(v => { if (!v.locked && v.linkGroupId === lg && v.videoEl) v.videoEl.pause(); });
          vidState.videoTracks = vidState.videoTracks.filter(v => v.locked || v.linkGroupId !== lg);
        }
        if (vidState.selectedClip && vidState.selectedClip.trackId === tr.id) vidState.selectedClip = null;
        renderTimeline();
        renderStage();
      };
      lbl.append(...btns, nm, vol, fadeBtn, del);

      const lane = document.createElement('div');
      lane.className = 'vid-track-lane';
      lane.setAttribute('role', 'listbox');
      lane.setAttribute('aria-label', 'Clipes de áudio de ' + tr.name);
      lane.style.width = (vidState.totalFrames * fPx) + 'px';
      lane.onclick = e => {
        const rect = lane.getBoundingClientRect();
        const f = Math.max(1, Math.min(vidState.totalFrames, Math.floor((e.clientX - rect.left) / fPx) + 1));
        window.vidGoFrame(f, true);
      };

      clips.forEach(clip => {
        const cEl = document.createElement('div');
        const isSel = vidState.selectedClip && vidState.selectedClip.kind === 'audio' && vidState.selectedClip.trackId === tr.id && vidState.selectedClip.clipId === clip.id;
        cEl.className = 'vid-clip audio-clip' + (isSel ? ' selected' : '');
        const durF = clipFrameCount(clip);
        const wPx = Math.max(14, durF * fPx);
        cEl.style.left = ((clip.startFrame - 1) * fPx) + 'px';
        cEl.style.width = wPx + 'px';

        const waveCv = document.createElement('canvas');
        waveCv.width = wPx;
        waveCv.height = 22;
        waveCv.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none';
        drawClipWaveform(waveCv, tr, clip);
        cEl.appendChild(waveCv);
        cEl.dataset.a11yFocusKey = 'tl-clip-audio-' + tr.id + '-' + clip.id;
        cEl.setAttribute('role', 'option');
        cEl.setAttribute('aria-selected', String(!!isSel));
        cEl.setAttribute('aria-label', 'Clipe de áudio ' + tr.name + ', frame ' + clip.startFrame + ' a ' + (clip.startFrame + durF - 1) + '. Setas selecionam; Alt mais setas move o clipe.');
        cEl.tabIndex = isSel ? 0 : -1;
        attachClipInteractions(cEl, 'audio', tr, clip);
        lane.appendChild(cEl);
      });

      row.append(lbl, lane);
      rowsEl.appendChild(row);
    });
    if (!rowsEl.querySelector('.vid-clip[tabindex="0"]')) {
      const firstClip = rowsEl.querySelector('.vid-clip');
      if (firstClip) firstClip.tabIndex = 0;
    }
    if (window.btA11yRestoreFocus) {
      btA11yRestoreFocus(ruler, _fkRuler, '.vid-tl-tick[aria-selected="true"]');
      btA11yRestoreFocus(rowsEl, _fkRows, '.vid-tl-cell[tabindex="0"]');
    }
  }

  function findSiblingTrack(kind, track) {
    if (!track || track.linked === false || !track.linkGroupId) return null;
    const pool = kind === 'video' ? vidState.audioTracks : vidState.videoTracks;
    return pool.find(t => t.linkGroupId === track.linkGroupId && t.linked !== false) || null;
  }

  function findMatchingSiblingClip(sibTrack, refClip) {
    if (!sibTrack) return null;
    const clips = sibTrack.clips || ensureAudioClips(sibTrack);
    return clips.find(c => c.startFrame === refClip.startFrame && Math.abs((c.inSec || 0) - (refClip.inSec || 0)) < 0.15)
      || clips.find(c => c.startFrame === refClip.startFrame)
      || null;
  }

  function toggleTrackLinkGroup(linkGroupId) {
    let cur = true;
    const v = vidState.videoTracks.find(x => x.linkGroupId === linkGroupId);
    const a = vidState.audioTracks.find(x => x.linkGroupId === linkGroupId);
    if (v) cur = v.linked !== false;
    else if (a) cur = a.linked !== false;
    const next = !cur;
    if (v) v.linked = next;
    if (a) a.linked = next;
    renderTimeline();
    syncClipPropsBar();
    if (window.setStatus) setStatus(next ? '🔗 Camadas de vídeo e áudio vinculadas.' : '⛓️ Camadas desincronizadas (edição independente).');
  }

  function attachClipInteractions(el, kind, track, clip) {
    el.onkeydown = e => {
      const selectThis = () => {
        vidState.selectedClip = { kind, trackId: track.id, clipId: clip.id };
        syncClipPropsBar();
      };
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectThis(); renderTimeline(); return; }
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault(); selectThis();
        const r = el.getBoundingClientRect();
        el.oncontextmenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left, clientY: r.bottom });
        return;
      }
      if (!e.key.startsWith('Arrow') && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (isTrackLocked(track)) return;
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const sibTrack = findSiblingTrack(kind, track);
        const sibClip = (sibTrack && !sibTrack.locked) ? findMatchingSiblingClip(sibTrack, clip) : null;
        clip.startFrame = Math.max(1, clip.startFrame + delta);
        if (sibClip) sibClip.startFrame = Math.max(1, sibClip.startFrame + delta);
        if (kind === 'audio') track.startFrame = (track.clips[0] && track.clips[0].startFrame) || 1;
        selectThis();
        const rowsEl = $('vid-tl-rows');
        if (rowsEl && window.btA11yPendFocus) btA11yPendFocus(rowsEl, el.dataset.a11yFocusKey);
        renderTimeline(); renderStage(); syncClipPropsBar();
        return;
      }
      const lane = el.parentElement;
      const clipsEls = lane ? Array.from(lane.querySelectorAll('.vid-clip')) : [el];
      const idx = clipsEls.indexOf(el);
      const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
      const nxt = window.btA11yNextIndex ? btA11yNextIndex(e.key, idx, clipsEls.length, vertical) : -1;
      if (nxt < 0) return;
      const target = clipsEls[nxt];
      target.focus({ preventScroll: true });
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };
    el.oncontextmenu = e => {
      e.preventDefault();
      e.stopPropagation();
      vidState.selectedClip = { kind, trackId: track.id, clipId: clip.id };
      syncClipPropsBar();
      const items = [];
      if (!track.locked) {
        items.push({ label: '🗑️ Excluir Clipe', action: () => window.vidDeleteSelectedClip() });
        items.push({ label: '✂️ Split no frame atual', action: () => window.vidSplitSelected() });
      }
      if (track.linkGroupId) {
        items.push({ label: track.linked !== false ? '⛓️ Desincronizar áudio/vídeo' : '🔗 Re-vincular áudio/vídeo', action: () => window.vidToggleSelectedLink() });
      }
      if (!items.length) items.push({ label: '🔒 Trilha bloqueada', action: () => {} });
      showVidCtxMenu(e.clientX, e.clientY, items);
    };
    el.onmousedown = e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      vidState.selectedClip = { kind, trackId: track.id, clipId: clip.id };
      syncClipPropsBar();
      if (isTrackLocked(track)) { renderTimeline(); return; }
      const fPx = vidState.framePx || 18;
      const startX = e.clientX;
      const origStart = clip.startFrame;
      const sibTrack = findSiblingTrack(kind, track);
      const sibClip = (sibTrack && !sibTrack.locked) ? findMatchingSiblingClip(sibTrack, clip) : null;
      const sibOrigStart = sibClip ? sibClip.startFrame : origStart;
      let moved = false;

      const onMove = ev => {
        const dx = ev.clientX - startX;
        if (Math.abs(dx) > 3) moved = true;
        const deltaF = Math.round(dx / fPx);
        const minStart = sibClip ? Math.max(1 - origStart, 1 - sibOrigStart) : (1 - origStart);
        const clampedDelta = Math.max(minStart, deltaF);
        clip.startFrame = origStart + clampedDelta;
        if (sibClip) sibClip.startFrame = sibOrigStart + clampedDelta;
        el.style.left = ((clip.startFrame - 1) * fPx) + 'px';
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (moved) {
          if (kind === 'audio') track.startFrame = (track.clips[0] && track.clips[0].startFrame) || 1;
          renderTimeline();
          renderStage();
        } else {
          renderTimeline();
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };
  }

  function drawClipWaveform(cv, track, clip) {
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    if (!track.buffer) return;
    const data = track.buffer.getChannelData(0);
    const sr = track.buffer.sampleRate;
    const i0 = Math.max(0, Math.floor((clip.inSec || 0) * sr));
    const i1 = Math.min(data.length, Math.floor((clip.outSec || track.buffer.duration) * sr));
    const totalSamples = Math.max(1, i1 - i0);
    const widthPx = cv.width;
    const step = Math.max(1, Math.floor(totalSamples / widthPx));
    g.fillStyle = track.muted ? 'rgba(150,150,150,0.4)' : '#80cbc4';
    const mid = cv.height / 2;
    for (let x = 0; x < widthPx; x++) {
      let min = 1, max = -1;
      const off = i0 + x * step;
      for (let j = 0; j < step && off + j < i1; j += Math.max(1, Math.floor(step / 6))) {
        const v = data[off + j];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const y1 = mid + min * mid * 0.9;
      const y2 = mid + max * mid * 0.9;
      g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
  }

  function getSelectedClipRef() {
    const sel = vidState.selectedClip;
    if (!sel) return null;
    const pool = sel.kind === 'video' ? vidState.videoTracks : vidState.audioTracks;
    const track = pool.find(t => t.id === sel.trackId);
    if (!track) return null;
    const clips = sel.kind === 'video' ? (track.clips || []) : ensureAudioClips(track);
    const clip = clips.find(c => c.id === sel.clipId);
    if (!clip) return null;
    return { kind: sel.kind, track, clip, clips };
  }

  function syncClipPropsBar() {
    const bar = $('vid-clip-bar');
    if (!bar) return;
    const ref = getSelectedClipRef();
    if (!ref) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    const isVid = ref.kind === 'video';
    if ($('vid-clip-lbl')) $('vid-clip-lbl').textContent = (isVid ? '🎬 ' : '🔊 ') + ref.track.name;
    if ($('vid-clip-start')) $('vid-clip-start').value = String(ref.clip.startFrame);
    if ($('vid-clip-tr-in-wrap')) $('vid-clip-tr-in-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-tr-out-wrap')) $('vid-clip-tr-out-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-tr-f-wrap')) $('vid-clip-tr-f-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-op-wrap')) $('vid-clip-op-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-blend-wrap')) $('vid-clip-blend-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-pip-lbl')) $('vid-clip-pip-lbl').style.display = isVid ? '' : 'none';
    if ($('vid-clip-x-wrap')) $('vid-clip-x-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-y-wrap')) $('vid-clip-y-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-scale-wrap')) $('vid-clip-scale-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-rot-wrap')) $('vid-clip-rot-wrap').style.display = isVid ? '' : 'none';
    if ($('vid-clip-reset-btn')) $('vid-clip-reset-btn').style.display = isVid ? '' : 'none';
    if (isVid) {
      if ($('vid-clip-tr-in')) $('vid-clip-tr-in').value = ref.clip.transitionIn || 'none';
      if ($('vid-clip-tr-out')) $('vid-clip-tr-out').value = ref.clip.transitionOut || 'none';
      if ($('vid-clip-tr-f')) $('vid-clip-tr-f').value = String(ref.clip.transFrames || 12);
      if ($('vid-clip-op')) $('vid-clip-op').value = String(ref.track.opacity != null ? Math.round(ref.track.opacity) : 100);
      if ($('vid-clip-blend')) $('vid-clip-blend').value = ref.track.blend || 'source-over';
      if ($('vid-clip-x')) $('vid-clip-x').value = String(Math.round(ref.track.x || 0));
      if ($('vid-clip-y')) $('vid-clip-y').value = String(Math.round(ref.track.y || 0));
      if ($('vid-clip-scale')) $('vid-clip-scale').value = String(ref.track.scale != null ? Math.round(ref.track.scale) : 100);
      if ($('vid-clip-rot')) $('vid-clip-rot').value = String(Math.round(ref.track.rot || 0));
    }
    const lb = $('vid-clip-link-btn');
    if (lb) {
      lb.style.display = ref.track.linkGroupId ? '' : 'none';
      const isLinked = ref.track.linked !== false;
      lb.textContent = isLinked ? '🔗 Vinculado' : '⛓️ Desincronizado';
    }
  }

  window.vidUpdateClipProp = function (prop, val) {
    const ref = getSelectedClipRef();
    if (!ref) return;
    if (prop === 'startFrame') {
      const nextStart = Math.max(1, parseInt(val, 10) || 1);
      const delta = nextStart - ref.clip.startFrame;
      const sibTrack = findSiblingTrack(ref.kind, ref.track);
      const sibClip = findMatchingSiblingClip(sibTrack, ref.clip);
      ref.clip.startFrame = nextStart;
      if (sibClip) sibClip.startFrame = Math.max(1, sibClip.startFrame + delta);
      renderTimeline();
      renderStage();
      return;
    }
    if (prop === 'transFrames') ref.clip.transFrames = Math.max(2, Math.min(90, parseInt(val, 10) || 12));
    else ref.clip[prop] = val;
    renderTimeline();
    renderStage();
  };

  window.vidUpdateClipTrackProp = function (prop, val) {
    const ref = getSelectedClipRef();
    if (!ref || ref.kind !== 'video') return;
    if (prop === 'opacity') ref.track.opacity = Math.max(0, Math.min(100, Number(val) || 0));
    else if (prop === 'blend') ref.track.blend = String(val || 'source-over');
    else if (prop === 'x') ref.track.x = Number(val) || 0;
    else if (prop === 'y') ref.track.y = Number(val) || 0;
    else if (prop === 'scale') ref.track.scale = Math.max(5, Math.min(500, Number(val) || 100));
    else if (prop === 'rot') ref.track.rot = Math.max(-360, Math.min(360, Number(val) || 0));
    renderStage();
  };

  window.vidResetClipTransform = function () {
    const ref = getSelectedClipRef();
    if (!ref || ref.kind !== 'video') return;
    ref.track.x = 0;
    ref.track.y = 0;
    ref.track.scale = 100;
    ref.track.rot = 0;
    syncClipPropsBar();
    renderStage();
  };

  window.vidToggleSelectedLink = function () {
    const ref = getSelectedClipRef();
    if (!ref || !ref.track.linkGroupId) return;
    toggleTrackLinkGroup(ref.track.linkGroupId);
  };

  function splitClipAtFrame(clips, clip, frame) {
    const durF = clipFrameCount(clip);
    if (frame <= clip.startFrame || frame >= clip.startFrame + durF) return false;
    const splitSec = (clip.inSec || 0) + (frame - clip.startFrame) / vidState.fps;
    if (splitSec <= (clip.inSec || 0) + 0.02 || splitSec >= (clip.outSec || 0) - 0.02) return false;
    const origOut = clip.outSec;
    const origTransOut = clip.transitionOut;
    clip.outSec = splitSec;
    clip.transitionOut = 'none';
    clips.push({
      id: Math.random().toString(36).slice(2, 8),
      startFrame: frame,
      inSec: splitSec,
      outSec: origOut,
      transitionIn: 'none',
      transitionOut: origTransOut || 'none',
      transFrames: clip.transFrames || 12,
    });
    return true;
  }

  window.vidSplitSelected = function () {
    const ref = getSelectedClipRef();
    if (!ref) { alert('Selecione um clipe de vídeo ou áudio na timeline para cortar.'); return; }
    if (isTrackLocked(ref.track)) return;
    const f = vidState.curFrame;
    const sibTrack = findSiblingTrack(ref.kind, ref.track);
    const sibClip = findMatchingSiblingClip(sibTrack, ref.clip);
    const ok = splitClipAtFrame(ref.clips, ref.clip, f);
    if (!ok) { alert('Posicione o cursor vermelho no meio do clipe selecionado para fazer o Split.'); return; }
    if (sibTrack && sibClip) {
      const sibClips = ref.kind === 'video' ? ensureAudioClips(sibTrack) : (sibTrack.clips || []);
      splitClipAtFrame(sibClips, sibClip, f);
    }
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus(`✂️ Split realizado no frame ${f}.`);
  };

  window.vidDeleteSelectedClip = function () {
    const ref = getSelectedClipRef();
    if (!ref) { alert('Selecione um clipe de vídeo ou áudio na timeline para deletar.'); return; }
    if (isTrackLocked(ref.track)) return;
    const sibTrack = findSiblingTrack(ref.kind, ref.track);
    const sibClip = findMatchingSiblingClip(sibTrack, ref.clip);
    const idx = ref.clips.indexOf(ref.clip);
    if (idx >= 0) ref.clips.splice(idx, 1);
    if (sibTrack && sibClip) {
      const sibClips = ref.kind === 'video' ? ensureAudioClips(sibTrack) : (sibTrack.clips || []);
      const sIdx = sibClips.indexOf(sibClip);
      if (sIdx >= 0) sibClips.splice(sIdx, 1);
    }
    vidState.selectedClip = null;
    renderTimeline();
    renderStage();
  };

  function scrubAudioAtFrame(frame) {
    if (vidState.playing || !vidState.audioTracks.length) return;
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const tSec = (frame - 1) / vidState.fps;
    const dur = Math.min(0.08, 1 / vidState.fps);
    vidState.audioTracks.forEach(tr => {
      if (tr.muted || !tr.buffer) return;
      ensureAudioClips(tr).forEach(clip => {
        const clipStart = (clip.startFrame - 1) / vidState.fps;
        const localOff = (clip.inSec || 0) + (tSec - clipStart);
        const clipEndSec = clip.outSec != null ? clip.outSec : tr.buffer.duration;
        if (tSec >= clipStart && localOff >= (clip.inSec || 0) && localOff < clipEndSec) {
          const src = ctx.createBufferSource();
          src.buffer = tr.buffer;
          const gain = ctx.createGain();
          gain.gain.value = tr.volume != null ? tr.volume : 1;
          src.connect(gain);
          gain.connect(ctx.destination);
          src.start(0, localOff, dur);
        }
      });
    });
  }

  function stopAllPlayingAudio() {
    vidState.activeAudioSrcs.forEach(s => { try { s.stop(); } catch (e) {} });
    vidState.activeAudioSrcs = [];
  }

  function startPlayingAudio(fromFrame, destNode) {
    stopAllPlayingAudio();
    vidState.exporting = false;
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const tSec = (fromFrame - 1) / vidState.fps;
    vidState.audioTracks.forEach(tr => {
      if (tr.muted || !tr.buffer) return;
      ensureAudioClips(tr).forEach(clip => {
        const clipStart = (clip.startFrame - 1) / vidState.fps;
        const inSec = clip.inSec || 0;
        const outSec = clip.outSec != null ? clip.outSec : tr.buffer.duration;
        const clipDur = Math.max(0, outSec - inSec);
        if (clipDur <= 0) return;
        const src = ctx.createBufferSource();
        src.buffer = tr.buffer;
        const gain = ctx.createGain();
        const baseVol = tr.volume != null ? tr.volume : 1;
        gain.gain.value = baseVol;
        src.connect(gain);
        gain.connect(destNode || ctx.destination);
        const applyFade = (when, playDur) => {
          if (!tr.fade || playDur <= 0.2) return;
          const fd = Math.min(0.8, playDur * 0.35);
          gain.gain.setValueAtTime(0.001, when);
          gain.gain.linearRampToValueAtTime(baseVol, when + fd);
          gain.gain.setValueAtTime(baseVol, Math.max(when + fd, when + playDur - fd));
          gain.gain.linearRampToValueAtTime(0.001, when + playDur);
        };
        if (tSec >= clipStart) {
          const elapsed = tSec - clipStart;
          if (elapsed < clipDur) {
            const rem = clipDur - elapsed;
            applyFade(ctx.currentTime, rem);
            src.start(0, inSec + elapsed, rem);
            vidState.activeAudioSrcs.push(src);
          }
        } else {
          const when = ctx.currentTime + (clipStart - tSec);
          applyFade(when, clipDur);
          src.start(when, inSec, clipDur);
          vidState.activeAudioSrcs.push(src);
        }
      });
    });
  }

  window.vidGoFrame = function (f, scrub) {
    vidState.curFrame = Math.max(1, Math.min(vidState.totalFrames, f));
    if (scrub) scrubAudioAtFrame(vidState.curFrame);
    renderTimeline();
    renderStage();
  };

  window.vidTogglePlay = function () {
    if (vidState.playing) {
      vidState.playing = false;
      clearInterval(vidState.playTimer);
      stopAllPlayingAudio();
    vidState.exporting = false;
      vidState.videoTracks.forEach(vt => { if (vt.videoEl) vt.videoEl.pause(); });
      if ($('vid-play-btn')) $('vid-play-btn').textContent = '▶ Play';
      renderStage();
      return;
    }
    vidState.playing = true;
    if ($('vid-play-btn')) $('vid-play-btn').textContent = '⏸ Pause';
    const loopOn = vidState.loopArea && vidState.loopArea.enabled;
    const minF = loopOn ? Math.max(1, Math.min(vidState.totalFrames, vidState.loopArea.inFrame || 1)) : 1;
    const maxF = loopOn ? Math.max(minF, Math.min(vidState.totalFrames, vidState.loopArea.outFrame || vidState.totalFrames)) : vidState.totalFrames;
    if (vidState.curFrame < minF || vidState.curFrame >= maxF) vidState.curFrame = minF;
    startPlayingAudio(vidState.curFrame);
    vidState.playTimer = setInterval(() => {
      vidState.curFrame += 1;
      if (vidState.curFrame > maxF) {
        vidState.curFrame = minF;
        startPlayingAudio(minF);
      }
      renderTimeline();
      renderStage();
    }, 1000 / vidState.fps);
  };

  window.vidStop = function () {
    if (vidState.playing) window.vidTogglePlay();
    window.vidGoFrame(1, false);
  };

  window.vidSetFps = function (v) {
    vidState.fps = Math.max(1, Math.min(60, parseInt(v, 10) || 12));
    renderTimeline();
  };

  // Keyframes VTuber: camada própria, hold exato + transição interpolada.
  function vtuberEntries(layer) {
    return Object.entries((layer && layer.keyframes) || {})
      .map(([f, kf]) => ({ frame: Number(f), kf, vtuber: kf.vtuber }))
      .filter(e => e.vtuber)
      .sort((a, b) => a.frame - b.frame);
  }
  function rebuildVtuberLayer(layer, entries, firstFrame, focusFrame) {
    const laid = window.BtVtuberMask
      ? window.BtVtuberMask.layoutVtuberKeyframes(entries, firstFrame)
      : entries;
    const next = {};
    let end = firstFrame;
    laid.forEach((entry, i) => {
      const kf = entries[i].kf || makeKfCanvas();
      kf.vtuber = entry.vtuber;
      kf.tween = true;
      const clash = next[entry.frame];
      if (clash && clash.vtuber && entry.vtuber.lipSync && !clash.vtuber.lipSync) {
        clash.vtuber.lipSyncMouth = entry.vtuber.lipSyncMouth;
      } else if (clash && clash.vtuber && clash.vtuber.lipSync && !entry.vtuber.lipSync) {
        kf.vtuber.lipSyncMouth = clash.vtuber.lipSyncMouth;
        next[entry.frame] = kf;
      } else {
        next[entry.frame] = kf;
      }
      end = Math.max(end, entry.frame + (entry.vtuber.lipSync ? 1
        : entry.vtuber.holdFrames + entry.vtuber.transitionFrames));
    });
    layer.keyframes = next;
    vidState.totalFrames = Math.max(vidState.totalFrames, end);
    if ($('vid-total-frames')) $('vid-total-frames').value = String(vidState.totalFrames);
    vidState.activeLayer = vidState.layers.indexOf(layer);
    vidState.curFrame = Math.max(1, Math.min(vidState.totalFrames,
      focusFrame || (laid.length ? laid[laid.length - 1].frame : firstFrame)));
    renderTimeline();
    renderStage();
    return laid;
  }
  function vtuberLayerKeyOf(layer) {
    if (!layer || !layer.isVtuber) return '';
    if (layer.vtuberKey) return layer.vtuberKey;
    const first = vtuberEntries(layer).find(e => !e.vtuber.lipSync) || vtuberEntries(layer)[0];
    if (first && window.BtVtuberMask) {
      return window.BtVtuberMask.vtuberLayerIdentity(first.vtuber.config).key;
    }
    return '';
  }
  function findVtuberLayer(config) {
    if (!window.BtVtuberMask) return null;
    const identity = window.BtVtuberMask.vtuberLayerIdentity(config);
    return vidState.layers.find(l => l.isVtuber &&
      vtuberLayerKeyOf(l) === identity.key) || null;
  }
  function ensureVtuberLayer(config) {
    const identity = window.BtVtuberMask.vtuberLayerIdentity(config);
    let layer = findVtuberLayer(config);
    if (!layer) {
      layer = { id: 'vtuber_' + Math.random().toString(36).slice(2, 8),
        name: identity.layerName, visible: true, opacity: 100,
        blend: 'source-over', isVtuber: true,
        vtuberKey: identity.key, keyframes: {} };
      vidState.layers.push(layer);
    } else {
      layer.vtuberKey = identity.key;
      layer.name = identity.layerName;
    }
    vidState.activeLayer = vidState.layers.indexOf(layer);
    return layer;
  }
  window.vidVtuberTimeline = {
    list(config) {
      const identity = window.BtVtuberMask.vtuberLayerIdentity(config);
      const layer = findVtuberLayer(config);
      return { fps: vidState.fps, totalFrames: vidState.totalFrames,
        curFrame: vidState.curFrame, layerName: layer ? layer.name : '',
        targetLayerName: identity.layerName,
        keyframes: vtuberEntries(layer).filter(e => !e.vtuber.lipSync).map(e => ({
          frame: e.frame, holdFrames: e.vtuber.holdFrames,
          transitionFrames: e.vtuber.transitionFrames,
          params: { ...(e.vtuber.params || {}) } })) };
    },
    add(input) {
      const layer = ensureVtuberLayer(input && input.config);
      const entries = vtuberEntries(layer);
      const manual = entries.filter(e => !e.vtuber.lipSync);
      const first = manual.length ? manual[0].frame : vidState.curFrame;
      const kf = makeKfCanvas();
      kf.vtuber = window.BtVtuberMask
        ? window.BtVtuberMask.sanitizeVtuberKeyframe(input) : input;
      kf.tween = true;
      entries.push({ frame: 0, kf, vtuber: kf.vtuber });
      const laid = rebuildVtuberLayer(layer, entries, first);
      const last = laid.filter(e => !e.vtuber.lipSync).pop() || laid[laid.length - 1];
      if (window.setStatus) setStatus('🎭 Keyframe VTuber no frame ' + last.frame + ' da timeline.');
      return { frame: last.frame, layerName: layer.name,
               holdFrames: last.vtuber.holdFrames,
               transitionFrames: last.vtuber.transitionFrames };
    },
    update(index, patch, config) {
      const layer = ensureVtuberLayer(config);
      const entries = vtuberEntries(layer);
      const manual = entries.filter(e => !e.vtuber.lipSync);
      if (!manual[index]) return false;
      manual[index].vtuber = window.BtVtuberMask.sanitizeVtuberKeyframe(
        { ...manual[index].vtuber, ...patch });
      rebuildVtuberLayer(layer, entries, manual[0].frame, manual[index].frame);
      return true;
    },
    remove(index, config) {
      const layer = ensureVtuberLayer(config);
      const entries = vtuberEntries(layer);
      const manual = entries.filter(e => !e.vtuber.lipSync);
      if (!manual[index]) return false;
      const first = manual[0].frame;
      entries.splice(entries.indexOf(manual[index]), 1);
      rebuildVtuberLayer(layer, entries, first, first);
      return true;
    },
    move(index, dir, config) {
      const layer = ensureVtuberLayer(config);
      const entries = vtuberEntries(layer);
      const manual = entries.filter(e => !e.vtuber.lipSync);
      const other = index + dir;
      if (!manual[index] || !manual[other]) return false;
      const a = entries.indexOf(manual[index]);
      const b = entries.indexOf(manual[other]);
      [entries[a], entries[b]] = [entries[b], entries[a]];
      rebuildVtuberLayer(layer, entries, manual[0].frame);
      return true;
    },
  };


  // Lip-sync por amplitude: snapshot da camada p/ desfazer/refazer.
  function captureVtuberLayerSnapshot(layer) {
    return { kind: 'vtuber-layer', layer: vidState.layers.indexOf(layer),
      frame: vidState.curFrame, totalFrames: vidState.totalFrames,
      entries: vtuberEntries(layer).map(e => [e.frame,
        JSON.parse(JSON.stringify(e.vtuber))]) };
  }
  function applyVtuberLayerSnapshot(item) {
    const layer = vidState.layers[item.layer];
    if (!layer) return;
    const wanted = new Map(item.entries);
    Object.keys(layer.keyframes).map(Number).forEach(f => {
      const kf = layer.keyframes[f];
      if (kf.vtuber && kf.vtuber.lipSync && !wanted.has(f)) delete layer.keyframes[f];
      else if (kf.vtuber && !wanted.has(f)) delete kf.vtuber;
    });
    wanted.forEach((vtuber, f) => {
      if (!layer.keyframes[f]) layer.keyframes[f] = makeKfCanvas();
      layer.keyframes[f].vtuber = JSON.parse(JSON.stringify(vtuber));
      layer.keyframes[f].tween = true;
    });
    vidState.totalFrames = Math.max(vidState.totalFrames, item.totalFrames || 1);
    vidState.activeLayer = item.layer;
    vidState.curFrame = Math.max(1, Math.min(vidState.totalFrames, item.frame || 1));
    renderTimeline();
    renderStage();
  }
  function pushVtuberLayerUndo(layer) {
    vidState.undoStack.push(captureVtuberLayerSnapshot(layer));
    if (vidState.undoStack.length > 35) vidState.undoStack.shift();
    vidState.redoStack = [];
    syncUndoRedoButtons();
  }

  window.vidSyncMouthWithAudio = async function () {
    const fail = msg => { if (window.setStatus) setStatus(msg); alert(msg); };
    if (!window.BtVtuberMask || !window.BtVtuberMask.mouthEnvelopeFromSamples) {
      fail('Módulo VTuber não carregado.'); return;
    }
    const layer = vidState.layers.find(l => l.isVtuber &&
      vtuberEntries(l).some(e => !e.vtuber.lipSync));
    if (!layer) {
      fail('Sem camada VTuber com pose na timeline. Adicione um keyframe VTuber primeiro (🎭 Máscara VTuber).');
      return;
    }
    if (isTrackLocked(layer)) return;
    let ref = getSelectedClipRef();
    if (ref && ref.kind === 'video') {
      const sib = findSiblingTrack('video', ref.track);
      const sibClip = sib && findMatchingSiblingClip(sib, ref.clip);
      ref = sibClip ? { kind: 'audio', track: sib, clip: sibClip } : null;
    }
    if (!ref || ref.kind !== 'audio') {
      const tr = vidState.audioTracks.find(t => ensureAudioClips(t).length);
      if (tr) ref = { kind: 'audio', track: tr, clip: ensureAudioClips(tr)[0] };
    }
    if (!ref) {
      fail('Sem áudio na timeline. Adicione uma trilha com 🔊 +Áudio e selecione o clipe.');
      return;
    }
    const ctx = ensureAudioCtx();
    if (!ctx) { fail('Web Audio não suportado neste navegador.'); return; }
    let buffer = ref.track.buffer;
    if (!buffer) {
      const src = ref.track.audioUrl || ref.track.data_url;
      if (!src) { fail('Áudio sem dados decodificáveis na trilha selecionada.'); return; }
      try {
        const resp = await fetch(src);
        buffer = await ctx.decodeAudioData(await resp.arrayBuffer());
        ref.track.buffer = buffer;
      } catch (e) {
        fail('Não foi possível decodificar o áudio: ' + e.message); return;
      }
    }
    const inSec = Math.max(0, ref.clip.inSec || 0);
    const outSec = Math.min(buffer.duration, ref.clip.outSec || buffer.duration);
    if (outSec <= inSec) { fail('Clipe de áudio vazio.'); return; }
    const i0 = Math.floor(inSec * buffer.sampleRate);
    const i1 = Math.ceil(outSec * buffer.sampleRate);
    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      channels.push(buffer.getChannelData(c).subarray(i0, i1));
    }
    const sensEl = $('vid-lipsync-sens');
    const smoothEl = $('vid-lipsync-smooth');
    const values = window.BtVtuberMask.mouthEnvelopeFromSamples(
      channels, buffer.sampleRate, vidState.fps, {
        sensitivity: sensEl ? (Number(sensEl.value) || 100) / 100 : 1,
        smoothing: smoothEl ? (Number(smoothEl.value) || 45) / 100 : 0.45,
      });
    if (!values.length) { fail('Áudio sem amostras para sincronizar.'); return; }
    pushVtuberLayerUndo(layer);
    const entries = window.BtVtuberMask.applyLipSyncToEntries(
      vtuberEntries(layer), ref.clip.startFrame || 1, values);
    // Preserva os canvas dos keyframes que já existiam.
    const oldKfs = layer.keyframes;
    entries.forEach(e => { if (!e.kf && oldKfs[e.frame]) e.kf = oldKfs[e.frame]; });
    const firstManual = entries.find(e => !e.vtuber.lipSync);
    rebuildVtuberLayer(layer, entries,
      firstManual ? firstManual.frame : (ref.clip.startFrame || 1),
      ref.clip.startFrame || 1);
    const generated = entries.filter(e => e.vtuber.lipSync ||
      e.vtuber.lipSyncMouth != null).length;
    if (window.setStatus) setStatus(
      '👄 Boca sincronizada com "' + ref.track.name + '": ' + generated +
      ' keyframe(s) de boca gerados (editáveis; refazer substitui só eles).');
  };


  // ---- Gerar SRT (legenda) ----
  var _lastSrtCues = null;
  var SRT_FINAL_WARNING = 'Gere o SRT só ao final do trabalho, quando não for realizar mais edições: editar a timeline depois dessincroniza as legendas.\n\nContinuar e gerar agora?';
  function downloadSrt(cues) {
    var srt = window.BtSrt.buildSrt(cues);
    if (!srt) { alert('Nenhuma legenda para salvar.'); return null; }
    _lastSrtCues = cues;
    var blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'legendas.srt';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    return srt;
  }
  function offerOpenSrtInTextEditor(srt) {
    if (srt && window.docOpenSrtText &&
        confirm('SRT gerado e baixado. Abrir direto no Editor de Texto para revisar?')) {
      window.docOpenSrtText(srt, 'legendas.srt');
      if (window.switchEditorTab) switchEditorTab('doc');
    }
  }
  function encodeWavMono16k(buffer, inSec, outSec) {
    var rate = 16000;
    var dur = Math.max(0, outSec - inSec);
    var n = Math.max(1, Math.floor(dur * rate));
    var chans = [];
    for (var c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
    var bytes = new DataView(new ArrayBuffer(44 + n * 2));
    function wstr(off, s) { for (var i = 0; i < s.length; i++) bytes.setUint8(off + i, s.charCodeAt(i)); }
    wstr(0, 'RIFF'); bytes.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVEfmt ');
    bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true);
    bytes.setUint16(22, 1, true); bytes.setUint32(24, rate, true);
    bytes.setUint32(28, rate * 2, true); bytes.setUint16(32, 2, true);
    bytes.setUint16(34, 16, true); wstr(36, 'data');
    bytes.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) {
      var srcIdx = Math.floor((inSec + i / rate) * buffer.sampleRate);
      var v = 0;
      for (var ch = 0; ch < chans.length; ch++) v += chans[ch][Math.min(srcIdx, chans[ch].length - 1)] || 0;
      v = Math.max(-1, Math.min(1, v / chans.length));
      bytes.setInt16(44 + i * 2, Math.round(v * 32767), true);
    }
    var bin = '';
    var u8 = new Uint8Array(bytes.buffer);
    for (var j = 0; j < u8.length; j += 32768) {
      bin += String.fromCharCode.apply(null, u8.subarray(j, j + 32768));
    }
    return btoa(bin);
  }
  async function audioBufferOf(track) {
    if (track.buffer) return track.buffer;
    var ctx = ensureAudioCtx();
    var src = track.audioUrl || track.data_url;
    if (!ctx || !src) return null;
    var resp = await fetch(src);
    track.buffer = await ctx.decodeAudioData(await resp.arrayBuffer());
    return track.buffer;
  }
  window.vidGenerateSrt = async function () {
    if (!window.BtSrt) { alert('Módulo SRT não carregado.'); return; }
    if (!confirm(SRT_FINAL_WARNING)) return;
    var textCues = window.BtSrt.cuesFromTextLayers(
      vidState.layers, vidState.fps, vidState.totalFrames);
    var jobs = [];
    vidState.audioTracks.forEach(function (tr) {
      ensureAudioClips(tr).forEach(function (clip) { jobs.push({ track: tr, clip: clip }); });
    });
    if (!jobs.length) {
      if (textCues.length) { offerOpenSrtInTextEditor(downloadSrt(textCues)); return; }
      alert('Sem áudio nem camadas de texto na timeline para gerar o SRT.');
      return;
    }
    var aiOff = !!(window.btAiDisabled && window.btAiDisabled());
    if (aiOff) {
      if (textCues.length &&
          confirm('Recursos de IA desativados: a transcrição fica bloqueada.\n\nGerar o SRT das camadas de texto da timeline?')) {
        offerOpenSrtInTextEditor(downloadSrt(textCues));
      } else {
        alert('Recursos de IA desativados nas Configurações do Studio — a transcrição fica bloqueada.');
      }
      return;
    }
    if (!confirm('Transcrever o áudio da timeline?\n\nSe houver Whisper local instalado, ele roda na sua máquina. Senão, o áudio dos clipes é enviado ao provedor já configurado (Groq/OpenAI) só para transcrição.')) return;
    var cues = [];
    try {
      for (var k = 0; k < jobs.length; k++) {
        var buffer = await audioBufferOf(jobs[k].track);
        if (!buffer) throw new Error('Áudio sem dados decodificáveis: ' + jobs[k].track.name);
        var inSec = Math.max(0, jobs[k].clip.inSec || 0);
        var outSec = Math.min(buffer.duration, jobs[k].clip.outSec || buffer.duration);
        if (outSec <= inSec) continue;
        var r = await fetch('/api/video/transcribe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ai_disabled: aiOff,
            audio_wav_base64: encodeWavMono16k(buffer, inSec, outSec),
          }),
        }).then(function (resp) { return resp.json(); });
        if (!r.ok) throw new Error(r.message || 'Transcrição falhou.');
        cues = cues.concat(window.BtSrt.offsetCuesForClip(
          r.cues || [], jobs[k].clip, vidState.fps));
      }
    } catch (e) {
      if (textCues.length &&
          confirm(e.message + '\n\nGerar o SRT das camadas de texto da timeline?')) {
        offerOpenSrtInTextEditor(downloadSrt(textCues));
      } else alert(e.message);
      return;
    }
    if (!cues.length) { alert('A transcrição não retornou falas.'); return; }
    offerOpenSrtInTextEditor(downloadSrt(cues));
    if (window.setStatus) setStatus('📝 SRT gerado: ' + cues.length + ' legenda(s).');
  };
  window.vidSaveAsSrt = function () {
    if (!window.BtSrt) { alert('Módulo SRT não carregado.'); return; }
    if (!confirm(SRT_FINAL_WARNING)) return;
    var cues = _lastSrtCues || window.BtSrt.cuesFromTextLayers(
      vidState.layers, vidState.fps, vidState.totalFrames);
    if (!cues.length) {
      alert('Nada para salvar como SRT: gere o SRT ou adicione camadas de texto/legenda na timeline.');
      return;
    }
    offerOpenSrtInTextEditor(downloadSrt(cues));
  };

  window.vidSetTotalFrames = function (v) {
    vidState.totalFrames = Math.max(5, Math.min(1200, parseInt(v, 10) || 60));
    if (vidState.curFrame > vidState.totalFrames) vidState.curFrame = vidState.totalFrames;
    renderTimeline();
    renderStage();
  };

  window.vidSetStageSize = function (val) {
    const [w, h] = (val || '800x600').split('x').map(Number);
    if (w > 0 && h > 0) {
      vidState.w = w;
      vidState.h = h;
      renderStage();
    }
  };

  const VID_GEO_SHAPES = new Set(['rect', 'ellipse', 'tri_iso', 'tri_eq', 'tri_right', 'diamond', 'star', 'arrow']);

  window.vidSelectShapeType = function (val) {
    window.vidSetTool(val || 'rect');
  };

  window.vidSetTool = function (tool) {
    if (tool === 'rect' && $('vid-shape-type')) {
      tool = $('vid-shape-type').value || 'rect';
    } else if (VID_GEO_SHAPES.has(tool) && $('vid-shape-type')) {
      $('vid-shape-type').value = tool;
    }
    vidState.tool = tool;
    document.querySelectorAll('.vid-tool').forEach(b => {
      const match = b.dataset.vtool === tool || (b.dataset.vtool === 'rect' && VID_GEO_SHAPES.has(tool));
      b.classList.toggle('on', match);
    });
    if (window.syncToolOptsVisibility) syncToolOptsVisibility('#ed-pane-video .ed-tool-opts', tool);
    if (tool === 'artbrush' && window.vidSyncArtOpts) window.vidSyncArtOpts();
  };

  window.vidToggleOnion = function () {
    vidState.onion = !vidState.onion;
    if ($('vid-onion-btn')) $('vid-onion-btn').classList.toggle('on', vidState.onion);
    renderStage();
  };

  window.vidInsertKeyframe = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    if (l.keyframes[vidState.curFrame]) return;
    const prevK = getActiveKfNum(l, vidState.curFrame);
    l.keyframes[vidState.curFrame] = prevK != null ? cloneKf(l.keyframes[prevK]) : makeKfCanvas();
    renderTimeline();
    renderStage();
  };

  window.vidDeleteKeyframe = function () {
    const sel = getSelectedFrameRange();
    const l = vidState.layers[sel.layerIdx] || vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    if (sel.count > 1) {
      let changed = false;
      for (let f = sel.minF; f <= sel.maxF; f++) {
        if (!l.keyframes[f]) continue;
        if (f === 1 && Object.keys(l.keyframes).length <= 1) l.keyframes[1].ctx.clearRect(0, 0, vidState.w, vidState.h);
        else delete l.keyframes[f];
        changed = true;
      }
      if (changed) { renderTimeline(); renderStage(); }
      return;
    }
    if (!l.keyframes[vidState.curFrame]) return;
    if (vidState.curFrame === 1 && Object.keys(l.keyframes).length <= 1) {
      l.keyframes[1].ctx.clearRect(0, 0, vidState.w, vidState.h);
    } else {
      delete l.keyframes[vidState.curFrame];
    }
    renderTimeline();
    renderStage();
  };

  window.vidToggleTween = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    if (kNum == null) return;
    l.keyframes[kNum].tween = !l.keyframes[kNum].tween;
    renderTimeline();
    renderStage();
  };

  window.vidSelectObj = function (objId) {
    vidState.selectedObjId = objId || null;
    renderStage();
  };

  window.vidConvertDrawingToObj = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    if (kNum == null) return;
    const kf = l.keyframes[kNum];
    const obj = trimCanvasToObject(kf.canvas, `Desenho ${(kf.objects ? kf.objects.length : 0) + 1}`);
    if (!obj) {
      if (window.setStatus) setStatus('Não há desenho livre na camada para converter em objeto.');
      return;
    }
    pushVidUndo(kf);
    kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
    kf.objects = kf.objects || [];
    kf.objects.push(obj);
    vidState.selectedObjId = obj.id;
    renderStage();
    if (window.setStatus) setStatus(`Objeto "${obj.name}" criado com pivô próprio!`);
  };

  window.vidFlattenSelectedObj = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    if (kNum == null) return;
    const kf = l.keyframes[kNum];
    const idx = (kf.objects || []).findIndex(o => o.id === vidState.selectedObjId);
    if (idx < 0) return;
    pushVidUndo(kf);
    const [obj] = kf.objects.splice(idx, 1);
    drawKfObjects(kf.ctx, [obj]);
    vidState.selectedObjId = null;
    renderStage();
  };

  window.vidDeleteSelectedObj = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    if (kNum == null) return;
    const kf = l.keyframes[kNum];
    const idx = (kf.objects || []).findIndex(o => o.id === vidState.selectedObjId);
    if (idx < 0) return;
    pushVidUndo(kf);
    kf.objects.splice(idx, 1);
    vidState.selectedObjId = null;
    renderStage();
  };

  window.vidUpdateKfProp = function (prop, val) {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    if (kNum == null) return;
    const kf = l.keyframes[kNum];
    const selObj = getSelectedObj(kf);
    if (selObj && ['x', 'y', 'scale', 'rot', 'opacity', 'px', 'py'].includes(prop)) {
      if (prop === 'px') setObjPivotKeepVisual(selObj, (Number(val) || 0) / 100, selObj.py != null ? selObj.py : 0.5);
      else if (prop === 'py') setObjPivotKeepVisual(selObj, selObj.px != null ? selObj.px : 0.5, (Number(val) || 0) / 100);
      else selObj[prop] = Number(val) || 0;
      renderStage();
      return;
    }
    kf[prop] = (prop === 'transIn' || prop === 'easing') ? String(val || (prop === 'easing' ? 'linear' : 'none')) : (Number(val) || 0);
    renderStage();
  };

  // ---------------- Camadas de texto (ferramenta T e Onomatopeias/Letreiros) ----------------
  // A camada guarda o texto (textData) e cada keyframe dela recebe o desenho; mover/girar/tween
  // continuam pelos keyframes, como em qualquer camada.
  const VID_TEXT_SAFE = new Set(['text', 'move', 'rotate', 'select', 'eyedropper', 'rig']);
  vidState.sym = { mode: 'off', cx: null, cy: null, angle: 45, dragging: false };

  function renderVidTextLayer(l) {
    if (!l || !l.textData || !window.BtTextArt) return;
    const r = window.BtTextArt.render(l.textData);
    const x = Math.round(l.textData.cx - r.w / 2), y = Math.round(l.textData.cy - r.h / 2);
    Object.values(l.keyframes || {}).forEach(kf => {
      if (!kf || !kf.ctx) return;
      kf.ctx.clearRect(0, 0, kf.canvas.width, kf.canvas.height);
      kf.ctx.drawImage(r.canvas, x, y);
    });
    l.textBox = { x, y, w: r.w, h: r.h };
  }
  window.addEventListener('bt-fonts-loaded', e => {
    const fam = e.detail && e.detail.family;
    let any = false;
    vidState.layers.forEach(l => { if (l.textData && l.textData.font === fam) { renderVidTextLayer(l); any = true; } });
    if (any && vidState.inited) renderStage();
  });
  function vidTextBox(l) {
    if (!l.textData || !window.BtTextArt) return null;
    if (!l.textBox) {
      const r = window.BtTextArt.render(l.textData);
      l.textBox = { x: Math.round(l.textData.cx - r.w / 2), y: Math.round(l.textData.cy - r.h / 2), w: r.w, h: r.h };
    }
    return l.textBox;
  }
  function vidTextName(td) {
    const t = String(td.text || '').replace(/\s+/g, ' ').trim();
    return (t.length > 22 ? t.slice(0, 22) + '…' : t) || 'Texto';
  }
  function vidCurKfOf(l) {
    if (l.keyframes[vidState.curFrame]) return l.keyframes[vidState.curFrame];
    const fs = Object.keys(l.keyframes).map(Number).sort((a, b) => a - b);
    const prev = fs.filter(f => f <= vidState.curFrame).pop();
    return l.keyframes[prev != null ? prev : fs[0]];
  }
  function vidCreateTextLayer(td) {
    const l = { id: Math.random().toString(36).slice(2, 8), name: vidTextName(td), visible: true, keyframes: {}, textData: td };
    l.keyframes[Math.max(1, vidState.curFrame || 1)] = makeKfCanvas();
    vidState.layers.push(l);
    vidState.activeLayer = vidState.layers.length - 1;
    renderVidTextLayer(l);
    renderTimeline();
    renderStage();
    return l;
  }
  function vidUpdateTextLayer(l, td) {
    const idx = vidState.layers.indexOf(l);
    if (idx < 0) return;
    vidState.activeLayer = idx;
    const kf = vidCurKfOf(l);
    if (kf) pushVidUndo(kf); // o desfazer guarda o texto anterior da camada
    if (l.textData && l.name === vidTextName(l.textData)) l.name = vidTextName(td);
    l.textData = td;
    renderVidTextLayer(l);
    renderTimeline();
    renderStage();
  }
  function vidNewTextAt(pt) {
    const TA = window.BtTextArt;
    if (!TA) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    const td = TA.defaults('text', vidState.w, vidState.h);
    td.align = 'left';
    td.text = '';
    td.color = $('vid-color')?.value || '#000000';
    TA.openTextDialog({
      td, editing: false,
      onApply: res => {
        const r = TA.render(res);
        res.cx = Math.round(pt.x + r.w / 2); // o clique marca o canto superior esquerdo
        res.cy = Math.round(pt.y + r.h / 2);
        vidCreateTextLayer(res);
        if (window.setStatus) setStatus('🅣 Camada de texto criada — anime com ✋ Mover/Tween; clique nela com 🔤 para editar.');
      },
      onWordArt: res => { res.cx = Math.round(pt.x); res.cy = Math.round(pt.y); window.vidOpenWordArt(null, res); },
    });
  }
  function vidTextGuard(l) {
    if (!l || !l.textData) return true;
    const ok = confirm(`"${l.name}" é uma camada de TEXTO editável.\n\nPara pintar, apagar ou preencher nela, é preciso converter o texto em imagem (o texto deixa de ser editável).\n\nConverter agora?`);
    if (!ok) { if (window.setStatus) setStatus('✏ Camada de texto: use 🔤 para editar, ✋ para mover, ou "🖼 Converter texto em imagem".'); return false; }
    const kf = vidCurKfOf(l);
    if (kf) pushVidUndo(kf);
    delete l.textData;
    delete l.textBox;
    renderTimeline();
    return true;
  }
  window.vidEditTextLayer = function () {
    const l = vidState.layers[vidState.activeLayer];
    const TA = window.BtTextArt;
    if (!l || !l.textData || !TA) { if (window.setStatus) setStatus('A camada ativa não é de texto.'); return; }
    const td = JSON.parse(JSON.stringify(l.textData));
    if (td.kind === 'wordart') { window.vidOpenWordArt(l); return; }
    TA.openTextDialog({
      td, editing: true,
      onApply: res => { vidUpdateTextLayer(l, res); if (window.setStatus) setStatus('✏ Texto atualizado (continua editável).'); },
      onWordArt: res => window.vidOpenWordArt(l, res),
    });
  };
  window.vidRasterizeTextLayer = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || !l.textData) { if (window.setStatus) setStatus('A camada ativa não é de texto.'); return; }
    const kf = vidCurKfOf(l);
    if (kf) pushVidUndo(kf);
    delete l.textData;
    delete l.textBox;
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus(`🖼 "${l.name}" convertida em imagem (Ctrl+Z desfaz).`);
  };
  // layer: camada a editar (ou null = nova); base: texto vindo da janela T
  window.vidOpenWordArt = function (layer, base) {
    const TA = window.BtTextArt;
    if (!TA) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    const editing = layer && layer.textData ? layer : null;
    const d = TA.defaults('wordart', vidState.w, vidState.h);
    const td = base ? JSON.parse(JSON.stringify(base)) : editing ? JSON.parse(JSON.stringify(editing.textData)) : d;
    for (const k of Object.keys(d)) if (td[k] === undefined) td[k] = d[k];
    if (base && base.kind !== 'wordart') { // texto simples ganhando estilo: mantém texto, fonte e cor
      const keep = { text: base.text, font: base.font, size: base.size, color: base.color, cx: base.cx, cy: base.cy };
      Object.assign(td, d, Object.fromEntries(Object.entries(keep).filter(([, v]) => v != null && v !== '')));
    }
    td.kind = 'wordart';
    TA.openWordArtEditor({
      td, editing: !!editing,
      hint: 'Depois: anime com ✋ Mover / Tween nos keyframes; 🔤 no texto edita; "🖼 Converter texto em imagem" na faixa Camadas &amp; Mídia.',
      onApply: res => {
        if (editing) vidUpdateTextLayer(editing, res);
        else {
          if (res.cx == null || res.cy == null) { res.cx = Math.round(vidState.w / 2); res.cy = Math.round(vidState.h / 2); }
          vidCreateTextLayer(res);
        }
        if (window.setStatus) setStatus(editing ? '💥 Letreiro atualizado (continua editável).' : '💥 Letreiro criado como camada editável — anime com ✋ Mover/Tween.');
      },
    });
  };

  // ---------------- Barra de simetria (igual à do Editor de Imagens) ----------------
  function vidSymOrigin() {
    return { cx: vidState.sym.cx != null ? vidState.sym.cx : vidState.w / 2, cy: vidState.sym.cy != null ? vidState.sym.cy : vidState.h / 2 };
  }
  function vidSymRad() {
    if (vidState.sym.mode === 'vertical') return Math.PI / 2;
    if (vidState.sym.mode === 'horizontal') return 0;
    return ((vidState.sym.angle || 0) * Math.PI) / 180;
  }
  window.vidSetSymAxis = function (mode) {
    vidState.sym.mode = mode || 'off';
    if (vidState.sym.cx == null) vidState.sym.cx = vidState.w / 2;
    if (vidState.sym.cy == null) vidState.sym.cy = vidState.h / 2;
    const aw = $('vid-sym-angle-wrap');
    if (aw) aw.style.display = vidState.sym.mode === 'angle' ? 'flex' : 'none';
    renderStage();
  };
  window.vidSetSymAngle = function (deg) {
    vidState.sym.angle = Number(deg) || 0;
    if ($('vid-sym-angle-lbl')) $('vid-sym-angle-lbl').textContent = vidState.sym.angle + '°';
    renderStage();
  };
  window.vidResetSymAxis = function () {
    vidState.sym.cx = vidState.w / 2;
    vidState.sym.cy = vidState.h / 2;
    renderStage();
  };

  window.vidAddLayer = function () {
    const l = { id: Math.random().toString(36).slice(2, 8), name: `Camada ${vidState.layers.length + 1}`, visible: true, keyframes: {} };
    l.keyframes[1] = makeKfCanvas();
    vidState.layers.push(l);
    vidState.activeLayer = vidState.layers.length - 1;
    renderTimeline();
    renderStage();
  };

  function drawUprightOnKf(kf, im, dx, dy, dw, dh) {
    const rot = kf && (kf.rot || 0);
    if (!rot) {
      kf.ctx.drawImage(im, dx, dy, dw, dh);
      return;
    }
    kf.ctx.save();
    kf.ctx.translate(vidState.w / 2, vidState.h / 2);
    kf.ctx.rotate((-rot * Math.PI) / 180);
    kf.ctx.translate(-vidState.w / 2, -vidState.h / 2);
    kf.ctx.drawImage(im, dx, dy, dw, dh);
    kf.ctx.restore();
  }

  function addImageAsKfObject(kf, name, im) {
    const sc = Math.min(vidState.w / im.naturalWidth, vidState.h / im.naturalHeight, 1);
    const dw = im.naturalWidth * sc, dh = im.naturalHeight * sc;
    const obj = makeObjFromImage(name, im, dw, dh, vidState.w / 2, vidState.h / 2);
    if (kf.rot) obj.rot = -kf.rot;
    kf.objects = kf.objects || [];
    kf.objects.push(obj);
    vidState.selectedObjId = obj.id;
    return { obj, dx: (vidState.w - dw) / 2, dy: (vidState.h - dh) / 2, dw, dh };
  }

  window.vidImportImageFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        const l = vidState.layers[vidState.activeLayer];
        if (!l) return;
        if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
        const kf = l.keyframes[vidState.curFrame];
        pushVidUndo(kf);
        const { dx, dy, dw, dh } = addImageAsKfObject(kf, file.name, im);
        addAssetItem(file.name, reader.result);
        const added = vidState.assets.find(x => x.data_url === reader.result);
        if (added) {
          kf.usedAssets = kf.usedAssets || [];
          kf.usedAssets.push({ assetId: added.id, dx, dy, dw, dh });
        }
        renderStage();
      };
      im.src = reader.result;
    };
    reader.readAsDataURL(file);
    input.value = '';
  };

  window.vidAddAudioTrack = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const ctx = ensureAudioCtx();
    if (!ctx) { alert('Web Audio não suportado neste navegador.'); return; }
    try {
      const ab = await file.arrayBuffer();
      const dataUrl = await new Promise(res => {
        const rd = new FileReader();
        rd.onload = () => res(rd.result);
        rd.readAsDataURL(file);
      });
      const audioBuf = await ctx.decodeAudioData(ab);
      vidState.audioTracks.push({
        id: Math.random().toString(36).slice(2, 8),
        name: file.name,
        buffer: audioBuf,
        data_url: dataUrl,
        startFrame: vidState.curFrame,
        volume: 1,
        muted: false,
      });
      renderTimeline();
    } catch (e) {
      alert('Não foi possível decodificar o áudio: ' + e.message);
    }
    input.value = '';
  };

  // ---------------- Assets no Projeto & Salvar/Abrir .btvideo & IA Timeline ----------------
  function addAssetItem(name, dataUrl, extra) {
    if (!dataUrl || vidState.assets.some(a => a.data_url === dataUrl && !(extra && extra.btpicData))) {
      renderAssetsList();
      return;
    }
    vidState.assets.push({ id: Math.random().toString(36).slice(2, 8), name: name || 'Asset', data_url: dataUrl, ...(extra || {}) });
    renderAssetsList();
    return vidState.assets[vidState.assets.length - 1];
  }

  function renderAssetsList() {
    const box = $('vid-assets-list');
    if (!box) return;
    const _fk = window.btA11yCaptureFocus ? btA11yCaptureFocus(box) : null;
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', 'Assets do projeto. Setas navegam; Enter usa o asset.');
    if (!vidState.assets.length) {
      box.innerHTML = '<div class="ref-name" style="padding:6px;font-size:11px">Sem assets ainda. Adicione imagens, vídeos (.mp4/.avi/.wmv) ou .SWF para reutilizar na timeline.</div>';
      return;
    }
    box.innerHTML = '';
    vidState.assets.forEach((a, idx) => {
      const card = document.createElement('div');
      card.className = 'vid-asset-card';
      const isVid = a.type === 'video';
      const rigLayerIdx = a.btpicData ? vidState.layers.findIndex(l => l.rig && (l.rig.sourceAssetId === a.id || l.rig.sourceName === a.name)) : -1;
      card.title = isVid ? 'Clique para adicionar à timeline (camada de vídeo + áudio)'
        : (rigLayerIdx >= 0 ? 'Clique para editar o Rig 2D e componentes desta imagem .btpic'
          : (a.btpicData ? 'Clique para configurar Rig 2D ou inserir no Keyframe' : 'Clique para inserir no Keyframe atual'));
      card.onclick = () => {
        if (isVid) { window.vidInsertVideoAsset(a.id); return; }
        if (a.btpicData) {
          if (rigLayerIdx >= 0) {
            vidState.activeLayer = rigLayerIdx;
            renderLayersList();
            window.vidOpenRigWizard({ btpicData: a.btpicData, btpicName: a.name, assetId: a.id, editExisting: true });
          } else {
            promptBtpicRig(a.name, a.btpicData, a.id);
          }
          return;
        }
        window.vidInsertAssetIntoKf(a.id);
      };
      if (isVid) {
        const badge = document.createElement('div');
        badge.className = 'vid-asset-badge';
        badge.textContent = '🎬';
        card.appendChild(badge);
      } else {
        const im = document.createElement('img');
        im.src = a.data_url; im.alt = '';
        card.appendChild(im);
      }
      const sp = document.createElement('span');
      sp.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      sp.textContent = (a.btpicData ? '🗂 ' : '') + a.name;
      sp.dataset.a11yFocusKey = 'asset-main-' + a.id;
      sp.setAttribute('role', 'option');
      sp.setAttribute('aria-selected', 'false');
      sp.setAttribute('aria-label', 'Asset ' + a.name + (isVid ? ', vídeo' : (a.btpicData ? ', projeto de imagem' : ', imagem')) + '. Enter: ' + card.title);
      sp.tabIndex = idx === 0 ? 0 : -1;
      sp.onkeydown = e => {
        const items = Array.from(box.querySelectorAll('[data-a11y-focus-key^="asset-main-"]'));
        const pos = items.indexOf(sp);
        const nxt = window.btA11yNextIndex ? btA11yNextIndex(e.key, pos, items.length, true) : -1;
        if (nxt >= 0 && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) {
          e.preventDefault();
          items.forEach((el, j) => { el.tabIndex = j === nxt ? 0 : -1; el.setAttribute('aria-selected', String(j === nxt)); });
          items[nxt].focus({ preventScroll: true });
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); card.onclick();
        }
      };
      if (a.btpicData) {
        const rigBtn = document.createElement('button');
        rigBtn.className = 'ed-layer-btn';
        rigBtn.textContent = '🦴';
        rigBtn.title = rigLayerIdx >= 0 ? 'Editar Rig 2D e componentes deste .btpic' : 'Implementar Rig 2D a partir das camadas deste .btpic';
        rigBtn.setAttribute('aria-label', rigBtn.title + ': ' + a.name);
        rigBtn.dataset.a11yFocusKey = 'asset-rig-' + a.id;
        rigBtn.onclick = e => {
          e.stopPropagation();
          if (rigLayerIdx >= 0) { vidState.activeLayer = rigLayerIdx; renderLayersList(); }
          window.vidOpenRigWizard({ btpicData: a.btpicData, btpicName: a.name, assetId: a.id, editExisting: rigLayerIdx >= 0 });
        };
        card.appendChild(rigBtn);
      }
      const del = document.createElement('button');
      del.className = 'ed-layer-btn';
      del.textContent = '✕';
      del.title = 'Excluir asset e remover automaticamente da canvas e timeline';
      del.setAttribute('aria-label', 'Excluir asset ' + a.name);
      del.dataset.a11yFocusKey = 'asset-del-' + a.id;
      del.onclick = e => {
        e.stopPropagation();
        removeAssetAndUsages(idx);
      };
      card.append(sp, del);
      box.appendChild(card);
    });
    if (window.btA11yRestoreFocus) btA11yRestoreFocus(box, _fk, '[data-a11y-focus-key^="asset-main-"]');
  }

  function removeAssetAndUsages(idx) {
    const a = vidState.assets[idx];
    if (!a) return;
    vidState.assets.splice(idx, 1);
    if (a.type === 'video') {
      const removedGroups = new Set();
      vidState.videoTracks = vidState.videoTracks.filter(vt => {
        const match = vt.assetId === a.id || (a.video_url && vt.videoUrl === a.video_url);
        if (match) {
          if (vt.videoEl) vt.videoEl.pause();
          if (vt.linkGroupId) removedGroups.add(vt.linkGroupId);
        }
        return !match;
      });
      if (removedGroups.size) {
        vidState.audioTracks = vidState.audioTracks.filter(tr => !removedGroups.has(tr.linkGroupId));
      }
      if (vidState.selectedClip && !getSelectedClipRef()) vidState.selectedClip = null;
    } else {
      vidState.layers.forEach(l => {
        if (l.rig && (l.rig.sourceAssetId === a.id || (a.btpicData && l.rig.sourceName === a.name))) {
          l.rig = null;
          l.parentLink = null;
          Object.values(l.keyframes || {}).forEach(kf => { kf.rigPose = null; });
        }
        Object.values(l.keyframes || {}).forEach(kf => {
          if (!Array.isArray(kf.usedAssets) || !kf.usedAssets.length) return;
          const remaining = [];
          kf.usedAssets.forEach(u => {
            if (u.assetId === a.id) {
              kf.ctx.clearRect(Math.floor(u.dx) - 1, Math.floor(u.dy) - 1, Math.ceil(u.dw) + 2, Math.ceil(u.dh) + 2);
            } else {
              remaining.push(u);
            }
          });
          kf.usedAssets = remaining;
        });
      });
    }
    renderAssetsList();
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus(`Asset "${a.name}" removido da lista e da canvas/timeline.`);
  }

  function loadVideoElement(url) {
    return new Promise((resolve, reject) => {
      const v = document.createElement('video');
      v.preload = 'auto';
      v.playsInline = true;
      v.crossOrigin = 'anonymous';
      v.onloadedmetadata = () => resolve(v);
      v.onerror = () => reject(new Error('Falha ao carregar vídeo no navegador.'));
      v.src = url;
    });
  }

  window.vidImportVideoFile = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (window.showLoading) showLoading('Importando vídeo...', 30, file.name);
    try {
      const res = await fetch('/api/video/import-video', {
        method: 'POST',
        headers: {
          'X-File-Name': encodeURIComponent(file.name),
          'X-Separate-Audio': '1',
        },
        body: file,
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.message || 'Erro ao importar vídeo');
      const vEl = await loadVideoElement(d.video_url);
      const rawDur = Number.isFinite(vEl.duration) && vEl.duration > 0 ? vEl.duration : 5;
      const durSec = Math.max(0.2, rawDur);
      const asset = {
        id: d.asset_id || Math.random().toString(36).slice(2, 8),
        type: 'video',
        name: d.name || file.name,
        video_url: d.video_url,
        audio_url: d.audio_url || '',
        durationSec: durSec,
      };
      if (!vidState.assets.some(x => x.video_url === asset.video_url)) {
        vidState.assets.push(asset);
      }
      renderAssetsList();
      await window.vidInsertVideoAsset(asset.id, vEl);
      if (window.setStatus) setStatus(`🎬 Vídeo importado: ${asset.name} (${durSec.toFixed(1)}s) — camadas de vídeo e áudio vinculadas.`);
    } catch (e) {
      alert('Erro ao importar vídeo: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
      input.value = '';
    }
  };

  const _importedVtuberUrls = new Set();
  window.vidImportRecordedVtuberVideo = async function (meta) {
    if (!meta || !meta.video_url || _importedVtuberUrls.has(meta.video_url)) return false;
    _importedVtuberUrls.add(meta.video_url);
    try {
      const vEl = await loadVideoElement(meta.video_url);
      const rawDur = Number.isFinite(vEl.duration) && vEl.duration > 0 ? vEl.duration : (Number(meta.durationSec) || 5);
      const durSec = Math.max(0.2, rawDur);
      const asset = {
        id: meta.asset_id || ('vt_' + Math.random().toString(36).slice(2, 8)),
        type: 'video',
        name: meta.name || 'VTuber Gravação',
        video_url: meta.video_url,
        audio_url: meta.audio_url || '',
        durationSec: durSec,
      };
      if (!vidState.assets.some(x => x.video_url === asset.video_url)) {
        vidState.assets.push(asset);
      }
      renderAssetsList();
      await window.vidInsertVideoAsset(asset.id, vEl);
      if (window.setStatus) setStatus(`🎭 Vídeo VTuber adicionado à trilha: ${asset.name} (${durSec.toFixed(1)}s)`);
      return true;
    } catch (e) {
      _importedVtuberUrls.delete(meta.video_url);
      return false;
    }
  };

  // ---- Captura de vídeo pelo navegador (tela/janela/aba ou webcam) ----
  // Roda 100% no navegador (getDisplayMedia/getUserMedia + MediaRecorder)
  // e reaproveita o mesmo caminho de envio da gravação VTuber:
  // POST /api/video/import-video -> vidImportRecordedVtuberVideo -> trilha.
  let _capStream = null, _capMicStream = null, _capRecorder = null;
  let _capChunks = [], _capStartedAt = 0, _capTimerId = 0, _capBlobUrl = '';
  let _capHasAudio = false, _capDiscard = false;
  // Uma abertura por vez + geração: clique duplo ou fechar o painel
  // durante a permissão não pode abrir segunda câmera nem deixar
  // gravação zumbi com o painel fechado.
  let _capStarting = false, _capGen = 0;
  const _capToken = 'capture-' + Math.random().toString(36).slice(2);
  let _capHeartbeatId = 0;
  function capWithTimeout(promise, ms, label, onLate) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        const err = new Error(label + ' demorou demais (timeout)');
        err.name = 'TimeoutError';
        reject(err);
      }, ms);
      Promise.resolve(promise).then(v => {
        if (done) { if (onLate) { try { onLate(v); } catch (e) {} } return; }
        done = true; clearTimeout(timer); resolve(v);
      }, e => {
        if (done) return;
        done = true; clearTimeout(timer); reject(e);
      });
    });
  }
  function capStopStreamTracks(s) {
    if (s) s.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
  }
  function capOtherCameraActive() {
    const toggle = $('vtuber-camera-toggle');
    if (toggle && toggle.checked) return true;
    try {
      const d = JSON.parse(localStorage.getItem('biazzitech.camera.active') || 'null');
      return !!(d && d.kind && d.kind !== 'capture' &&
        Date.now() - (d.ts || 0) < 6000);
    } catch (e) { return false; }
  }
  function capMarkCameraActive() {
    const beat = () => {
      try {
        localStorage.setItem('biazzitech.camera.active', JSON.stringify(
          { kind: 'capture', token: _capToken, ts: Date.now() }));
      } catch (e) {}
    };
    beat();
    if (_capHeartbeatId) clearInterval(_capHeartbeatId);
    _capHeartbeatId = setInterval(beat, 2000);
  }
  function capClearCameraActive() {
    if (_capHeartbeatId) { clearInterval(_capHeartbeatId); _capHeartbeatId = 0; }
    try {
      const d = JSON.parse(localStorage.getItem('biazzitech.camera.active') || 'null');
      if (d && d.token === _capToken) {
        localStorage.removeItem('biazzitech.camera.active');
      }
    } catch (e) {}
  }

  function capSay(msg) {
    const el = $('vid-capture-status');
    if (el) el.textContent = msg;
  }
  function capPickMime(hasAudio) {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
    // VP8 antes do VP9: encode bem mais leve em CPU antiga/modesta.
    const candidates = hasAudio
      ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
      : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];
    for (const c of candidates) if (MediaRecorder.isTypeSupported(c)) return c;
    return '';
  }
  function capStopTracks() {
    capClearCameraActive();
    if (_capStream) { _capStream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} }); _capStream = null; }
    if (_capMicStream) { _capMicStream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} }); _capMicStream = null; }
    const prev = $('vid-capture-preview');
    if (prev) { prev.srcObject = null; prev.style.display = 'none'; }
  }
  function capSetButtons(recording) {
    if ($('vid-capture-start')) $('vid-capture-start').disabled = !!recording;
    if ($('vid-capture-stop')) $('vid-capture-stop').disabled = !recording;
    const timer = $('vid-capture-timer');
    if (timer) timer.style.display = recording ? 'inline' : 'none';
  }
  function capSupport() {
    const md = navigator.mediaDevices || {};
    return {
      secure: !!window.isSecureContext,
      recorder: typeof MediaRecorder !== 'undefined',
      display: typeof md.getDisplayMedia === 'function',
      webcam: typeof md.getUserMedia === 'function',
    };
  }

  window.vidOpenCapturePanel = function () {
    const modal = $('vid-capture-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    const sup = capSupport();
    const startBtn = $('vid-capture-start');
    if (!sup.secure) {
      capSay('⚠ Captura só funciona em contexto seguro (localhost ou HTTPS). Abra o Studio por http://127.0.0.1 ou https para gravar.');
      if (startBtn) startBtn.disabled = true;
    } else if (!sup.recorder || (!sup.display && !sup.webcam)) {
      capSay('⚠ Este navegador/WebView não oferece captura de tela/webcam (getDisplayMedia/getUserMedia). Tente no navegador do PC/celular; o restante do editor continua funcionando.');
      if (startBtn) startBtn.disabled = true;
    } else {
      if (startBtn) startBtn.disabled = false;
      capSay(sup.display
        ? 'Escolha a fonte e clique em 🔴 Gravar. O navegador vai pedir para selecionar a tela/janela/aba e confirmar a permissão.'
        : '⚠ Captura de tela não é oferecida aqui (comum no APK/WebView); a webcam continua disponível.');
    }
    if (startBtn && !startBtn.disabled) startBtn.focus();
  };

  window.vidCloseCapturePanel = function () {
    _capGen++;  // invalida abertura em andamento
    _capStarting = false;
    // Fechar durante a gravação cancela: para as tracks e descarta o clipe.
    if (_capRecorder && _capRecorder.state === 'recording') {
      _capDiscard = true;
      try { _capRecorder.stop(); } catch (e) {}
    }
    capStopTracks();
    if (_capTimerId) { clearInterval(_capTimerId); _capTimerId = 0; }
    capSetButtons(false);
    const modal = $('vid-capture-modal');
    if (modal) modal.style.display = 'none';
  };

  window.vidCaptureStart = async function () {
    if (_capStarting) return;  // trava contra clique duplo
    if (_capRecorder && _capRecorder.state === 'recording') return;
    const sup = capSupport();
    const source = ($('vid-capture-src-webcam') && $('vid-capture-src-webcam').checked) ? 'webcam' : 'screen';
    if (!sup.secure) { capSay('⚠ Captura só funciona em contexto seguro (localhost ou HTTPS).'); return; }
    if (!sup.recorder) { capSay('⚠ Este navegador não suporta MediaRecorder; não dá para gravar aqui.'); return; }
    if (source === 'screen' && !sup.display) {
      capSay('⚠ Captura de tela (getDisplayMedia) não é oferecida neste navegador/WebView. Use a webcam ou abra o Studio no navegador do PC/celular.');
      return;
    }
    if (source === 'webcam' && !sup.webcam) {
      capSay('⚠ Webcam (getUserMedia) não é oferecida neste navegador/WebView.');
      return;
    }
    if (source === 'webcam' && capOtherCameraActive()) {
      capSay('⚠ Já há uma câmera ativa (rastreamento VTuber). Desligue ' +
        'o 📷 Câmera / rastrear antes de capturar a webcam — duas ' +
        'câmeras ao mesmo tempo podem travar máquinas modestas.');
      return;
    }
    const gen = ++_capGen;
    _capStarting = true;
    if ($('vid-capture-start')) $('vid-capture-start').disabled = true;
    try {
      _capChunks = [];
      _capHasAudio = false;
      _capDiscard = false;
      if (_capBlobUrl) { try { URL.revokeObjectURL(_capBlobUrl); } catch (e) {} _capBlobUrl = ''; }
      if ($('vid-capture-dl')) $('vid-capture-dl').style.display = 'none';
      capSay(source === 'screen'
        ? 'Escolha a tela/janela/aba no seletor do navegador...'
        : 'Pedindo permissão da webcam...');
      let localStream;
      if (source === 'screen') {
        localStream = await capWithTimeout(navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 30 } },
          audio: !!($('vid-capture-display-audio') && $('vid-capture-display-audio').checked),
        }), 120000, 'Escolha da tela', capStopStreamTracks);
      } else {
        localStream = await capWithTimeout(navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280, max: 1280 },
            height: { ideal: 720, max: 720 },
            frameRate: { ideal: 30, max: 30 }, facingMode: 'user',
          },
          audio: false,
        }), 60000, 'Permissão da webcam', capStopStreamTracks);
      }
      if (gen !== _capGen) { capStopStreamTracks(localStream); return; }
      _capStream = localStream;
      if (source === 'webcam') capMarkCameraActive();
      const tracks = _capStream.getTracks().slice();
      if (tracks.some(t => t.kind === 'audio')) _capHasAudio = true;
      let micWarn = '';
      if ($('vid-capture-mic') && $('vid-capture-mic').checked && sup.webcam) {
        try {
          _capMicStream = await capWithTimeout(navigator.mediaDevices.getUserMedia({ audio: true, video: false }), 20000, 'Permissão do microfone', capStopStreamTracks);
          _capMicStream.getAudioTracks().forEach(t => { tracks.push(t); _capHasAudio = true; });
        } catch (micErr) {
          _capMicStream = null;
          micWarn = ' (microfone negado/indisponível: gravando sem ele)';
        }
      }
      if (gen !== _capGen) { capStopTracks(); return; }
      const prev = $('vid-capture-preview');
      if (prev) {
        prev.srcObject = _capStream;
        prev.style.display = 'block';
        try { await prev.play(); } catch (e) {}
      }
      // Usuário parou o compartilhamento pelo navegador: encerra e envia.
      _capStream.getVideoTracks().forEach(t => {
        t.addEventListener('ended', () => window.vidCaptureStop());
      });
      const mime = capPickMime(_capHasAudio);
      const recStream = new MediaStream(tracks);
      _capRecorder = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
      _capRecorder.ondataavailable = ev => { if (ev.data && ev.data.size > 0) _capChunks.push(ev.data); };
      _capRecorder.onstop = async () => {
        if (_capTimerId) { clearInterval(_capTimerId); _capTimerId = 0; }
        capSetButtons(false);
        const elapsed = Math.max(0.5, (Date.now() - _capStartedAt) / 1000);
        capStopTracks();
        if (_capDiscard) { _capDiscard = false; capSay('Captura cancelada.'); return; }
        const blob = new Blob(_capChunks, { type: mime || 'video/webm' });
        if (!blob.size) { capSay('Gravação vazia — grave por pelo menos 1 segundo.'); return; }
        const fileName = 'captura_' + Date.now() + '.webm';
        const dl = $('vid-capture-dl');
        if (dl) {
          _capBlobUrl = URL.createObjectURL(blob);
          dl.href = _capBlobUrl;
          dl.download = fileName;
          dl.style.display = 'inline-block';
        }
        capSay('Enviando captura para a trilha do editor...');
        try {
          const res = await fetch('/api/video/import-video', {
            method: 'POST',
            headers: {
              'X-File-Name': encodeURIComponent(fileName),
              'X-Separate-Audio': _capHasAudio ? '1' : '0',
            },
            body: blob,
          });
          const d = await res.json();
          if (!d || !d.ok || !d.video_url) throw new Error((d && d.message) || 'Falha ao importar vídeo');
          const ok = await window.vidImportRecordedVtuberVideo({
            asset_id: d.asset_id,
            name: d.name || fileName,
            video_url: d.video_url,
            audio_url: d.audio_url || '',
            durationSec: elapsed,
          });
          capSay(ok
            ? '✅ Captura salva (' + fileName + ') e adicionada à trilha do editor!'
            : 'Captura salva (' + fileName + '), mas não entrou na trilha — baixe o .webm acima ou importe com 🎬 +Vídeo.');
        } catch (err) {
          capSay('Captura gravada (baixe o .webm acima), mas falhou ao enviar ao editor: ' + (err && err.message ? err.message : err));
        }
      };
      _capRecorder.start(500);
      _capStarting = false;
      _capStartedAt = Date.now();
      capSetButtons(true);
      const timerEl = $('vid-capture-timer');
      const tick = () => {
        if (!timerEl) return;
        const sec = Math.max(0, Math.floor((Date.now() - _capStartedAt) / 1000));
        timerEl.textContent = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
      };
      tick();
      _capTimerId = setInterval(tick, 500);
      capSay('🔴 Gravando' + (source === 'screen' ? ' a tela' : ' a webcam') +
        (_capHasAudio ? ' + áudio' : '') + micWarn + '... clique em "Parar e enviar p/ trilha" ao terminar.');
    } catch (err) {
      _capStarting = false;
      if (gen !== _capGen) return;
      capStopTracks();
      capSetButtons(false);
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'AbortError');
      capSay(denied
        ? 'Captura cancelada ou permissão negada no navegador. Nada foi gravado; tente de novo e confirme a escolha/permissão.'
        : 'Não foi possível iniciar a captura: ' + (err && err.message ? err.message : err));
    }
  };

  window.vidCaptureStop = function () {
    if (_capRecorder && _capRecorder.state === 'recording') {
      try { _capRecorder.stop(); } catch (e) {}
    }
  };

  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    const modal = $('vid-capture-modal');
    if (modal && modal.style.display !== 'none') window.vidCloseCapturePanel();
  });

  async function consumePendingVtuberVideo() {
    let pending = null;
    try {
      const raw = localStorage.getItem('biazzitech.vtuber.pendingVideo');
      if (raw) pending = JSON.parse(raw);
    } catch (e) {}
    if (!pending || !pending.video_url) {
      try {
        const res = await fetch('/api/vtuber/state?paramsOnly=1', { cache: 'no-store' });
        if (res.ok) {
          const d = await res.json();
          if (d && d.pendingVideo && d.pendingVideo.video_url) pending = d.pendingVideo;
        }
      } catch (e) {}
    }
    if (pending && pending.video_url) {
      try { localStorage.removeItem('biazzitech.vtuber.pendingVideo'); } catch (e) {}
      fetch('/api/vtuber/state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pendingVideo: null })
      }).catch(() => {});
      await window.vidImportRecordedVtuberVideo(pending);
    }
  }

  try {
    const vtCh = new BroadcastChannel('bt-vtuber-mask');
    vtCh.addEventListener('message', ev => {
      if (ev.data && ev.data.type === 'vtuber-video-ready' && ev.data.video) {
        try { localStorage.removeItem('biazzitech.vtuber.pendingVideo'); } catch (e) {}
        fetch('/api/vtuber/state', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pendingVideo: null })
        }).catch(() => {});
        window.vidImportRecordedVtuberVideo(ev.data.video);
      }
    });
  } catch (e) {}
  window.addEventListener('focus', () => { consumePendingVtuberVideo(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) consumePendingVtuberVideo();
  });
  setTimeout(consumePendingVtuberVideo, 900);

  window.vidInsertVideoAsset = async function (assetId, preloadedVideoEl) {
    const asset = vidState.assets.find(x => x.id === assetId && x.type === 'video');
    if (!asset) return;
    try {
      const vEl = preloadedVideoEl || await loadVideoElement(asset.video_url);
      const rawDur = Number.isFinite(vEl.duration) && vEl.duration > 0 ? vEl.duration : (Number(asset.durationSec) || 5);
      const durSec = Math.max(0.2, rawDur);
      const startF = vidState.curFrame || 1;
      const neededTotal = startF + Math.ceil(durSec * vidState.fps);
      if (neededTotal > vidState.totalFrames && neededTotal <= 1200) {
        vidState.totalFrames = neededTotal;
        if ($('vid-total-frames')) $('vid-total-frames').value = String(vidState.totalFrames);
      }

      let audioBuf = null;
      const ctx = ensureAudioCtx();
      if (ctx && asset.audio_url) {
        try {
          const resp = await fetch(asset.audio_url);
          audioBuf = await ctx.decodeAudioData(await resp.arrayBuffer());
        } catch (e) {}
      }

      const linkGroupId = audioBuf ? ('lg_' + Math.random().toString(36).slice(2, 8)) : '';
      const vTrackId = 'vt_' + Math.random().toString(36).slice(2, 8);
      const vClipId = 'vc_' + Math.random().toString(36).slice(2, 8);
      const aDur = audioBuf ? audioBuf.duration : durSec;

      vEl.muted = !!audioBuf; // Se o áudio foi separado para a trilha de áudio, evita som duplicado
      vidState.videoTracks.push({
        id: vTrackId,
        name: asset.name,
        assetId: asset.id,
        videoUrl: asset.video_url,
        visible: true,
        muted: !!audioBuf,
        linkGroupId,
        linked: true,
        videoEl: vEl,
        clips: [{
          id: vClipId,
          startFrame: startF,
          inSec: 0,
          outSec: durSec,
          transitionIn: 'none',
          transitionOut: 'none',
          transFrames: 12,
        }],
      });

      if (audioBuf) {
        const aTrackId = 'at_' + Math.random().toString(36).slice(2, 8);
        vidState.audioTracks.push({
          id: aTrackId,
          name: asset.name + ' (Áudio)',
          buffer: audioBuf,
          audioUrl: asset.audio_url,
          data_url: '',
          startFrame: startF,
          volume: 1,
          muted: false,
          linkGroupId,
          linked: true,
          clips: [{
            id: 'ac_' + Math.random().toString(36).slice(2, 8),
            startFrame: startF,
            inSec: 0,
            outSec: aDur,
          }],
        });
      }

      vidState.selectedClip = { kind: 'video', trackId: vTrackId, clipId: vClipId };
      renderTimeline();
      renderStage();
    } catch (e) {
      alert('Erro ao inserir vídeo na timeline: ' + e.message);
    }
  };

  window.vidToggleAssetsPanel = function () {
    const p = $('vid-assets-panel'), b = $('vid-assets-collapse-btn'), ws = $('vid-workspace');
    if (!p) return;
    const col = p.classList.toggle('collapsed');
    if (ws) ws.classList.toggle('assets-collapsed', col);
    if (b) b.textContent = col ? '«' : '»';
  };

  window.vidAddAssetFromFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => addAssetItem(file.name, rd.result);
    rd.readAsDataURL(file);
    input.value = '';
  };

  async function flattenBtpicPreview(data) {
    const bw = Math.max(1, Number(data.w) || 256);
    const bh = Math.max(1, Number(data.h) || 256);
    const c = document.createElement('canvas');
    c.width = bw; c.height = bh;
    const ctx = c.getContext('2d');
    for (const l of (data.layers || [])) {
      if (!l || !l.data_url || l.isGroup || l.isGuide3D || l.visible === false) continue;
      await new Promise(res => {
        const im = new Image();
        im.onload = () => { ctx.drawImage(im, 0, 0, bw, bh); res(); };
        im.onerror = res;
        im.src = l.data_url;
      });
    }
    return c.toDataURL('image/png');
  }

  function promptBtpicRig(name, btpicData, assetId) {
    const nLayers = (btpicData.layers || []).filter(l => l && !l.isGroup && !l.isGuide3D && l.visible !== false).length;
    if (confirm(`🗂 Projeto "${name}" carregado nos Assets (${nLayers} camadas).\n\nDeseja implementar Rig 2D usando essas camadas e o Guia 3D agora?`)) {
      window.vidOpenRigWizard({ btpicData, btpicName: name, assetId });
    }
  }

  window.vidImportBtpicFile = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.layers)) throw new Error('Arquivo .btpic inválido.');
      const previewUrl = await flattenBtpicPreview(data);
      const name = file.name.replace(/\.[a-z0-9]+$/i, '');
      const added = addAssetItem(name, previewUrl, { btpicData: data });
      promptBtpicRig(name, data, added && added.id);
    } catch (e) {
      alert('Erro ao importar .btpic: ' + e.message);
    }
    input.value = '';
  };

  window.vidOpenGalleryAssets = async function () {
    const ov = $('vid-gal-modal'), grid = $('vid-gal-grid');
    if (!ov || !grid) return;
    ov.style.display = 'flex';
    grid.innerHTML = '<span class="ref-name">Carregando galeria...</span>';
    try {
      const d = await fetch('/api/images').then(r => r.json());
      const imgs = d.images || [];
      grid.innerHTML = '';
      if (!imgs.length) { grid.innerHTML = '<span class="ref-name">Nenhuma imagem na galeria.</span>'; return; }
      imgs.forEach(item => {
        const card = document.createElement('button');
        card.className = 'mini-btn';
        card.style.cssText = 'display:flex;flex-direction:column;gap:4px;padding:4px';
        const imEl = document.createElement('img');
        imEl.src = item.url || ('/imagens/' + encodeURIComponent(item.file_name));
        imEl.style.cssText = 'width:100%;height:92px;object-fit:cover;border-radius:4px';
        const nm = document.createElement('span');
        nm.style.cssText = 'font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%';
        nm.textContent = (item.has_btpic ? '🗂 ' : '') + (item.label || item.file_name);
        card.append(imEl, nm);
        card.onclick = async () => {
          ov.style.display = 'none';
          let btpicData = null;
          if (item.has_btpic) {
            try {
              const r = await fetch('/api/image/btpic?name=' + encodeURIComponent(item.file_name));
              if (r.ok) btpicData = await r.json();
            } catch (e) {}
          }
          const im = new Image();
          im.crossOrigin = 'anonymous';
          im.onload = () => {
            const c = document.createElement('canvas');
            c.width = im.naturalWidth; c.height = im.naturalHeight;
            c.getContext('2d').drawImage(im, 0, 0);
            const du = c.toDataURL('image/png');
            const assetName = item.label || item.file_name;
            const added = addAssetItem(assetName, du, btpicData ? { btpicData } : null);
            if (btpicData) {
              promptBtpicRig(assetName, btpicData, added && added.id);
            } else {
              const asset = vidState.assets.find(x => x.data_url === du);
              if (asset) window.vidInsertAssetIntoKf(asset.id);
            }
          };
          im.src = imEl.src;
        };
        grid.appendChild(card);
      });
    } catch (e) {
      grid.innerHTML = `<span class="ref-name">Erro: ${e.message}</span>`;
    }
  };

  window.vidInsertAssetIntoKf = function (assetId) {
    const a = vidState.assets.find(x => x.id === assetId);
    const l = vidState.layers[vidState.activeLayer];
    if (!a || !l || isTrackLocked(l)) return;
    if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
    const kf = l.keyframes[vidState.curFrame];
    const im = new Image();
    im.onload = () => {
      pushVidUndo(kf);
      const { dx, dy, dw, dh } = addImageAsKfObject(kf, a.name || 'Asset', im);
      kf.usedAssets = kf.usedAssets || [];
      kf.usedAssets.push({ assetId: a.id, dx, dy, dw, dh });
      renderStage();
    };
    im.src = a.data_url;
  };

  window.vidSwitchRibbon = function (tab, btn) {
    document.querySelectorAll('#ed-pane-video .vid-rib-pane').forEach(p => {
      p.style.display = (p.id === 'vid-rib-' + tab) ? '' : 'none';
    });
    document.querySelectorAll('#ed-pane-video .vid-rib-tab').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
  };

  window.vidNewProject = function () {
    if (vidState.playing) window.vidStop();
    if (confirm('Deseja salvar o projeto atual (.btvideo) antes de iniciar um palco limpo?')) {
      window.vidSaveProject();
    }
    vidState.curFrame = 1;
    vidState.activeLayer = 0;
    vidState.selectedObjId = null;
    vidState.lastNormalLayer = null;
    vidState.selectedClip = null;
    vidState.undoStack = [];
    vidState.redoStack = [];
    vidState.videoTracks = [];
    vidState.audioTracks = [];
    vidState.assets = [];
    const l1 = { id: 'l1', name: 'Camada 1', visible: true, keyframes: {} };
    l1.keyframes[1] = makeKfCanvas();
    vidState.layers = [l1];
    syncUndoRedoButtons();
    renderAssetsList();
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus('📄 Novo palco limpo criado!');
  };

  window.vidSaveProject = function () {
    const payload = {
      format: 'biazzitech-video-v2',
      // Paleta personalizada do projeto: volta ao reabrir o .btvideo.
      ...(window.BTColorPicker && window.BTColorPicker.getCustomColors().length
        ? { custom_colors: window.BTColorPicker.getCustomColors() } : {}),
      w: vidState.w,
      h: vidState.h,
      fps: vidState.fps,
      totalFrames: vidState.totalFrames,
      assets: vidState.assets,
      layers: vidState.layers.map(l => ({
        id: l.id,
        name: l.name,
        visible: !!l.visible,
        locked: !!l.locked,
        opacity: l.opacity != null ? l.opacity : 100,
        blend: l.blend || 'source-over',
        rig: l.rig ? (window.VidRig2D ? window.VidRig2D.normalizeRigPhysics(JSON.parse(JSON.stringify(l.rig))) : l.rig) : null,
        parentLink: l.parentLink || null,
        isGuide3D: !!l.isGuide3D,
        isVtuber: !!l.isVtuber,
        vtuberKey: l.vtuberKey || '',
        exportable: !!l.exportable,
        textData: l.textData || null,
        keyframes: Object.fromEntries(
          Object.entries(l.keyframes).map(([f, kf]) => [f, {
            x: kf.x, y: kf.y, scale: kf.scale, rot: kf.rot, opacity: kf.opacity, tween: !!kf.tween,
            transIn: kf.transIn || 'none', transFrames: kf.transFrames || 10,
            morph: kf.morph || 'none', morphData: kf.morphData || null,
            rigPose: kf.rigPose || null,
            guide3d: kf.guide3d || null,
            vtuber: kf.vtuber || null,
            objects: Array.isArray(kf.objects) ? kf.objects.map(o => ({
              id: o.id, name: o.name, w: o.w, h: o.h,
              x: o.x, y: o.y, px: o.px, py: o.py,
              rot: o.rot, scale: o.scale, opacity: o.opacity, visible: o.visible !== false,
              data_url: o.canvas ? o.canvas.toDataURL('image/png') : ''
            })) : [],
            data_url: kf.canvas.toDataURL('image/png')
          }])
        )
      })),
      videoTracks: vidState.videoTracks.map(vt => ({
        id: vt.id,
        name: vt.name,
        assetId: vt.assetId || '',
        videoUrl: vt.videoUrl,
        visible: !!vt.visible,
        locked: !!vt.locked,
        muted: !!vt.muted,
        opacity: vt.opacity != null ? vt.opacity : 100,
        blend: vt.blend || 'source-over',
        x: Number(vt.x) || 0,
        y: Number(vt.y) || 0,
        scale: vt.scale != null ? Number(vt.scale) : 100,
        rot: Number(vt.rot) || 0,
        linkGroupId: vt.linkGroupId || '',
        linked: vt.linked !== false,
        clips: (vt.clips || []).map(c => ({ ...c })),
      })),
      audioTracks: vidState.audioTracks.map(tr => ({
        id: tr.id,
        name: tr.name,
        startFrame: tr.startFrame,
        volume: tr.volume,
        locked: !!tr.locked,
        muted: !!tr.muted,
        linkGroupId: tr.linkGroupId || '',
        linked: tr.linked !== false,
        clips: ensureAudioClips(tr).map(c => ({ ...c })),
        audioUrl: tr.audioUrl || '',
        data_url: tr.audioUrl ? '' : (tr.data_url || ''),
      }))
    };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'projeto_animacao.btvideo';
    a.click();
    if (window.setStatus) setStatus('Projeto salvo (.btvideo) com camadas, vídeos, clipes, assets e áudios!');
  };

  window.vidLoadProject = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      // Paleta gravada no arquivo: mescla na de trabalho (round-trip).
      if (Array.isArray(data.custom_colors) && window.BTColorPicker) {
        window.BTColorPicker.mergeDocumentColors(data.custom_colors);
        vidBuildPalette();
      }
      vidState.w = Number(data.w) || 800;
      vidState.h = Number(data.h) || 600;
      vidState.fps = Number(data.fps) || 12;
      vidState.totalFrames = Number(data.totalFrames) || 60;
      vidState.curFrame = 1;
      vidState.selectedClip = null;
      vidState.assets = Array.isArray(data.assets) ? data.assets : [];
      if ($('vid-fps')) $('vid-fps').value = String(vidState.fps);
      if ($('vid-total-frames')) $('vid-total-frames').value = String(vidState.totalFrames);

      const newLayers = [];
      for (const lData of (data.layers || [])) {
        const nl = { id: lData.id || Math.random().toString(36).slice(2, 8), name: lData.name || 'Camada', visible: lData.visible !== false, locked: !!lData.locked, opacity: lData.opacity != null ? lData.opacity : 100, blend: lData.blend || 'source-over', rig: lData.rig ? (window.VidRig2D ? window.VidRig2D.normalizeRigPhysics(lData.rig) : lData.rig) : null, parentLink: lData.parentLink || null, isGuide3D: !!lData.isGuide3D, isVtuber: !!lData.isVtuber, vtuberKey: lData.vtuberKey || '', exportable: !!lData.exportable, keyframes: {} };
        if (lData.textData && typeof lData.textData === 'object') nl.textData = lData.textData;
        for (const [fKey, kfData] of Object.entries(lData.keyframes || {})) {
          const kf = makeKfCanvas();
          kf.x = kfData.x || 0; kf.y = kfData.y || 0;
          kf.scale = kfData.scale != null ? kfData.scale : 100;
          kf.rot = kfData.rot || 0; kf.opacity = kfData.opacity != null ? kfData.opacity : 100;
          kf.tween = !!kfData.tween;
          kf.transIn = kfData.transIn || 'none';
          kf.transFrames = kfData.transFrames || 10;
          kf.morph = kfData.morph || 'none';
          kf.morphData = kfData.morphData || null;
          kf.rigPose = kfData.rigPose || null;
          kf.guide3d = kfData.guide3d || null;
          kf.vtuber = kfData.vtuber && window.BtVtuberMask
            ? window.BtVtuberMask.sanitizeVtuberKeyframe(kfData.vtuber)
            : (kfData.vtuber || null);
          kf.objects = [];
          if (Array.isArray(kfData.objects)) {
            for (const oData of kfData.objects) {
              const oc = document.createElement('canvas');
              oc.width = Math.max(1, Number(oData.w) || 1);
              oc.height = Math.max(1, Number(oData.h) || 1);
              if (oData.data_url) {
                await new Promise(res => {
                  const im = new Image();
                  im.onload = () => { oc.getContext('2d').drawImage(im, 0, 0, oc.width, oc.height); res(); };
                  im.onerror = res;
                  im.src = oData.data_url;
                });
              }
              kf.objects.push({
                id: oData.id || ('obj_' + Math.random().toString(36).slice(2, 8)),
                name: oData.name || 'Objeto',
                canvas: oc, w: oc.width, h: oc.height,
                x: oData.x || 0, y: oData.y || 0,
                px: oData.px != null ? oData.px : 0.5,
                py: oData.py != null ? oData.py : 0.5,
                rot: oData.rot || 0,
                scale: oData.scale != null ? oData.scale : 100,
                opacity: oData.opacity != null ? oData.opacity : 100,
                visible: oData.visible !== false,
              });
            }
          }
          if (kfData.data_url) {
            await new Promise(res => {
              const im = new Image();
              im.onload = () => { kf.ctx.drawImage(im, 0, 0, vidState.w, vidState.h); res(); };
              im.onerror = res;
              im.src = kfData.data_url;
            });
          }
          nl.keyframes[Number(fKey)] = kf;
        }
        newLayers.push(nl);
      }
      vidState.layers = newLayers.length ? newLayers : [{ id: 'l1', name: 'Camada 1', visible: true, keyframes: { 1: makeKfCanvas() } }];
      vidState.activeLayer = 0;

      vidState.videoTracks = [];
      for (const vtData of (data.videoTracks || [])) {
        let vEl = null;
        if (vtData.videoUrl) {
          try { vEl = await loadVideoElement(vtData.videoUrl); vEl.muted = !!vtData.muted; } catch (e) {}
        }
        vidState.videoTracks.push({
          id: vtData.id || Math.random().toString(36).slice(2, 8),
          name: vtData.name || 'Vídeo',
          assetId: vtData.assetId || '',
          videoUrl: vtData.videoUrl || '',
          visible: vtData.visible !== false,
          locked: !!vtData.locked,
          muted: !!vtData.muted,
          opacity: vtData.opacity != null ? vtData.opacity : 100,
          blend: vtData.blend || 'source-over',
          x: Number(vtData.x) || 0,
          y: Number(vtData.y) || 0,
          scale: vtData.scale != null ? Number(vtData.scale) : 100,
          rot: Number(vtData.rot) || 0,
          linkGroupId: vtData.linkGroupId || '',
          linked: vtData.linked !== false,
          videoEl: vEl,
          clips: Array.isArray(vtData.clips) ? vtData.clips : [],
        });
      }

      vidState.audioTracks = [];
      const ctx = ensureAudioCtx();
      for (const tr of (data.audioTracks || [])) {
        let buf = null;
        const srcUrl = tr.audioUrl || tr.data_url;
        if (ctx && srcUrl) {
          try {
            const resp = await fetch(srcUrl);
            buf = await ctx.decodeAudioData(await resp.arrayBuffer());
          } catch (e) {}
        }
        vidState.audioTracks.push({
          id: tr.id, name: tr.name, startFrame: tr.startFrame || 1,
          volume: tr.volume != null ? tr.volume : 1, muted: !!tr.muted,
          linkGroupId: tr.linkGroupId || '', linked: tr.linked !== false,
          clips: Array.isArray(tr.clips) ? tr.clips : null,
          audioUrl: tr.audioUrl || '', data_url: tr.data_url || '', buffer: buf
        });
      }
      renderAssetsList();
      renderTimeline();
      renderStage();
      if (window.setStatus) setStatus(`Projeto carregado: ${file.name}`);
    } catch (e) {
      alert('Falha ao abrir .btvideo: ' + e.message);
    }
    input.value = '';
  };

  let _pendingSwfRaw = '';
  let _pendingSwfParsed = null;

  window.vidOnSwfFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (window.showLoading) showLoading('Lendo arquivo .SWF (Flash)...', 40, file.name);
    const rd = new FileReader();
    rd.onload = async () => {
      try {
        _pendingSwfRaw = rd.result;
        const d = await fetch('/api/video/import-swf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: _pendingSwfRaw })
        }).then(r => r.json());
        if (!d.ok) throw new Error(d.message || 'Erro ao ler .SWF');
        _pendingSwfParsed = d.swf;
        const s = d.swf;
        if ($('vid-swf-summary')) {
          $('vid-swf-summary').innerHTML =
            `<strong>Arquivo:</strong> ${file.name} (Flash v${s.version} · ${s.compressed})<br>` +
            `<strong>Palco:</strong> ${s.width}×${s.height}px @ ${s.fps} FPS (${s.frame_count} frames)<br>` +
            `<strong>Extraídos:</strong> ${s.images.length} imagem(ns), ${s.sounds.length} áudio(s), ${s.shapes.length} forma(s) vetorial(is)`;
        }
        if ($('vid-swf-saved-msg')) $('vid-swf-saved-msg').textContent = '';
        if ($('vid-swf-modal')) $('vid-swf-modal').style.display = 'flex';
      } catch (e) {
        alert('Erro ao importar .SWF: ' + e.message);
      } finally {
        if (window.hideLoading) hideLoading();
      }
    };
    rd.readAsDataURL(file);
    input.value = '';
  };

  window.vidSwfSaveToFolder = async function () {
    if (!_pendingSwfRaw) return;
    try {
      const d = await fetch('/api/video/import-swf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: _pendingSwfRaw, save_to_folder: true })
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Falha ao salvar');
      if (d.saved_dir && $('vid-swf-saved-msg')) {
        $('vid-swf-saved-msg').textContent = `✓ ${d.saved_count} arquivo(s) salvos em: ${d.saved_dir}`;
      }
    } catch (e) {
      alert('Erro ao salvar componentes: ' + e.message);
    }
  };

  window.vidSwfImportToProject = async function () {
    const s = _pendingSwfParsed;
    if (!s) return;
    if ($('vid-swf-apply-cfg')?.checked) {
      vidState.w = s.width || 800;
      vidState.h = s.height || 600;
      vidState.fps = Math.max(1, Math.round(s.fps || 12));
      vidState.totalFrames = Math.max(5, Math.min(1200, s.frame_count || 60));
      if ($('vid-fps')) $('vid-fps').value = String(vidState.fps);
      if ($('vid-total-frames')) $('vid-total-frames').value = String(vidState.totalFrames);
    }
    (s.images || []).forEach(im => addAssetItem(im.name, im.data_url));
    (s.shapes || []).forEach(sh => addAssetItem(sh.name, sh.data_url));

    const ctx = ensureAudioCtx();
    for (const snd of (s.sounds || [])) {
      let buf = null;
      if (ctx && snd.data_url) {
        try {
          const resp = await fetch(snd.data_url);
          buf = await ctx.decodeAudioData(await resp.arrayBuffer());
        } catch (e) {}
      }
      vidState.audioTracks.push({
        id: Math.random().toString(36).slice(2, 8),
        name: snd.name,
        buffer: buf,
        data_url: snd.data_url,
        startFrame: 1,
        volume: 1,
        muted: false,
      });
    }
    renderAssetsList();
    renderTimeline();
    renderStage();
    if ($('vid-swf-modal')) $('vid-swf-modal').style.display = 'none';
    if (window.setStatus) setStatus(`SWF importado: ${(s.images || []).length} img, ${(s.shapes || []).length} formas, ${(s.sounds || []).length} áudios.`);
  };

  window.vidOpenScriptModal = function () {
    const ov = $('vid-script-modal');
    if (ov) { if ($('vid-script-msg')) $('vid-script-msg').textContent = ''; ov.style.display = 'flex'; }
  };

  window.vidRunManualScript = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const raw = ($('vid-script-input')?.value || '').trim();
    const msg = $('vid-script-msg');
    if (!raw) return;
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
    let applied = 0;
    lines.forEach(ln => {
      const fm = /^f(\d+)\b/i.exec(ln);
      if (!fm) return;
      const f = Math.max(1, Math.min(1200, parseInt(fm[1], 10)));
      if (f > vidState.totalFrames) {
        vidState.totalFrames = f;
        if ($('vid-total-frames')) $('vid-total-frames').value = String(f);
      }
      if (!l.keyframes[f]) {
        const prevK = getActiveKfNum(l, f);
        l.keyframes[f] = prevK != null ? cloneKf(l.keyframes[prevK]) : makeKfCanvas();
      }
      const kf = l.keyframes[f];
      const getNum = key => { const m = new RegExp(`\\b${key}=(-?\\d+(?:\\.\\d+)?)`, 'i').exec(ln); return m ? Number(m[1]) : null; };
      const vx = getNum('x'), vy = getNum('y'), vsc = getNum('scale'), vrot = getNum('rot'), vop = getNum('op');
      if (vx != null) kf.x = vx;
      if (vy != null) kf.y = vy;
      if (vsc != null) kf.scale = vsc;
      if (vrot != null) kf.rot = vrot;
      if (vop != null) kf.opacity = Math.max(0, Math.min(100, vop));
      if (/\btween\b/i.test(ln)) kf.tween = true;
      applied++;
    });
    renderTimeline();
    renderStage();
    if (msg) msg.textContent = `✓ ${applied} keyframe(s) aplicado(s) em "${l.name}".`;
    if (applied > 0 && $('vid-script-modal')) $('vid-script-modal').style.display = 'none';
  };

  window.vidOpenAiModal = function () {
    if (window.btAiDisabled && window.btAiDisabled()) { window.vidOpenScriptModal(); return; }
    const ov = $('vid-ai-modal');
    if (ov) { if ($('vid-ai-msg')) $('vid-ai-msg').textContent = ''; ov.style.display = 'flex'; }
  };

  window.vidRunAiAssist = async function () {
    if (window.btAiDisabled && window.btAiDisabled()) { alert('Recursos de IA desativados nas Configurações.'); return; }
    const goal = ($('vid-ai-prompt')?.value || '').trim();
    if (!goal) return;
    const btn = $('vid-ai-go'), msg = $('vid-ai-msg');
    if (btn) btn.disabled = true;
    if (msg) msg.textContent = 'Gerando plano de keyframes com IA...';
    const summary = {
      w: vidState.w, h: vidState.h, fps: vidState.fps, totalFrames: vidState.totalFrames,
      layers: vidState.layers.map(l => ({ name: l.name, keyframes: Object.keys(l.keyframes).map(Number) }))
    };
    try {
      const d = await fetch('/api/video/ai-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal, summary })
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Erro');
      const ops = (d.plan && d.plan.ops) || [];
      ops.forEach(op => {
        if (op.action === 'set_total_frames' && op.total) {
          vidState.totalFrames = Math.max(5, Math.min(1200, Number(op.total)));
          if ($('vid-total-frames')) $('vid-total-frames').value = String(vidState.totalFrames);
        } else if (op.action === 'add_layer' && op.name) {
          if (!vidState.layers.some(l => l.name === op.name)) {
            const nl = { id: Math.random().toString(36).slice(2, 8), name: op.name, visible: true, keyframes: { 1: makeKfCanvas() } };
            vidState.layers.push(nl);
          }
        } else if (op.action === 'set_kf') {
          let l = vidState.layers.find(x => x.name === op.layer) || vidState.layers[vidState.activeLayer];
          if (!l) return;
          const f = Math.max(1, Math.min(vidState.totalFrames, Number(op.frame) || 1));
          if (!l.keyframes[f]) {
            const prevK = getActiveKfNum(l, f);
            l.keyframes[f] = prevK != null ? cloneKf(l.keyframes[prevK]) : makeKfCanvas();
          }
          const kf = l.keyframes[f];
          if (op.x != null) kf.x = Number(op.x);
          if (op.y != null) kf.y = Number(op.y);
          if (op.scale != null) kf.scale = Number(op.scale);
          if (op.rot != null) kf.rot = Number(op.rot);
          if (op.opacity != null) kf.opacity = Number(op.opacity);
          if (op.tween != null) kf.tween = !!op.tween;
        }
      });
      renderTimeline();
      renderStage();
      if ($('vid-ai-modal')) $('vid-ai-modal').style.display = 'none';
      if (window.setStatus) setStatus(`IA aplicou ${ops.length} ação(ões) na timeline (${d.plan?.message || ''}).`);
    } catch (e) {
      if (msg) msg.textContent = 'Erro: ' + e.message;
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  window.vidExportWebm = async function (convertToMp4) {
    const stage = $('vid-stage');
    if (!stage || !stage.captureStream || !window.MediaRecorder) {
      alert('Seu navegador não suporta gravação direta de Canvas.');
      return;
    }
    if (vidState.playing) window.vidTogglePlay();
    const ctx = ensureAudioCtx();
    const stream = stage.captureStream(vidState.fps);
    let dest = null;
    if (ctx && vidState.audioTracks.some(t => !t.muted && t.buffer)) {
      dest = ctx.createMediaStreamDestination();
      dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
    }
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };

    if (window.showLoading) showLoading(convertToMp4 ? 'Renderizando e convertendo para .MP4...' : 'Renderizando vídeo .WEBM...', 25, `${vidState.totalFrames} frames @ ${vidState.fps}fps`);
    vidState.exporting = true;
    rec.start();
    vidState.curFrame = 1;
    renderStage();
    if (dest) startPlayingAudio(1, dest);

    for (let f = 1; f <= vidState.totalFrames; f++) {
      vidState.curFrame = f;
      for (const vt of vidState.videoTracks) {
        if (!vt.visible || !vt.videoEl) continue;
        const clip = getActiveVideoClip(vt, f);
        if (!clip) continue;
        const tSec = Math.max(0, (clip.inSec || 0) + (f - clip.startFrame) / vidState.fps);
        if (Math.abs((vt.videoEl.currentTime || 0) - tSec) > 0.02) {
          await new Promise(res => {
            const done = () => { vt.videoEl.removeEventListener('seeked', done); res(); };
            vt.videoEl.addEventListener('seeked', done, { once: true });
            try { vt.videoEl.currentTime = tSec; } catch (e) { res(); }
            setTimeout(done, 250);
          });
        }
      }
      renderStage(true);
      if (window.showLoading) showLoading('Renderizando frames...', Math.round((f / vidState.totalFrames) * 80), `Frame ${f} / ${vidState.totalFrames}`);
      await new Promise(r => setTimeout(r, 1000 / vidState.fps));
    }
    stopAllPlayingAudio();
    vidState.exporting = false;

    const webmBlob = await new Promise(resolve => {
      rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      rec.stop();
    });

    if (!convertToMp4) {
      if (window.hideLoading) hideLoading();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(webmBlob);
      a.download = 'animacao.webm';
      a.click();
      return;
    }

    try {
      if (window.showLoading) showLoading('Convertendo para .MP4 via FFmpeg...', 90, 'Aguarde...');
      const b64 = await new Promise(res => {
        const rd = new FileReader();
        rd.onload = () => res(rd.result);
        rd.readAsDataURL(webmBlob);
      });
      const r = await fetch('/api/video/export-mp4', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_url: b64, name: 'animacao.mp4' })
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.message || ('HTTP ' + r.status));
      }
      const mp4Blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(mp4Blob);
      a.download = 'animacao.mp4';
      a.click();
    } catch (e) {
      alert('MP4 indisponível: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  function syncUndoRedoButtons() {
    const u = $('vid-undo-btn');
    const r = $('vid-redo-btn');
    if (u) u.disabled = vidState.undoStack.length === 0;
    if (r) r.disabled = vidState.redoStack.length === 0;
  }

  function captureKfSnapshot(kf) {
    const snap = document.createElement('canvas');
    snap.width = vidState.w;
    snap.height = vidState.h;
    snap.getContext('2d').drawImage(kf.canvas, 0, 0);
    return {
      layer: vidState.activeLayer,
      frame: vidState.curFrame,
      canvas: snap,
      x: kf.x || 0,
      y: kf.y || 0,
      scale: kf.scale != null ? kf.scale : 100,
      rot: kf.rot || 0,
      opacity: kf.opacity != null ? kf.opacity : 100,
      tween: !!kf.tween,
      transIn: kf.transIn || 'none',
      transFrames: kf.transFrames != null ? kf.transFrames : 10,
      rigPose: kf.rigPose ? JSON.parse(JSON.stringify(kf.rigPose)) : null,
      guide3d: kf.guide3d ? JSON.parse(JSON.stringify(kf.guide3d)) : null,
      vtuber: kf.vtuber ? JSON.parse(JSON.stringify(kf.vtuber)) : null,
      objects: Array.isArray(kf.objects) ? kf.objects.map(cloneKfObject) : [],
      textData: (vidState.layers[vidState.activeLayer] || {}).textData ? JSON.parse(JSON.stringify(vidState.layers[vidState.activeLayer].textData)) : null,
    };
  }

  function applyKfSnapshot(kf, item) {
    kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
    kf.ctx.drawImage(item.canvas, 0, 0);
    kf.x = item.x;
    kf.y = item.y;
    kf.scale = item.scale;
    kf.rot = item.rot;
    kf.opacity = item.opacity;
    kf.tween = item.tween;
    kf.transIn = item.transIn;
    kf.transFrames = item.transFrames;
    kf.rigPose = item.rigPose ? JSON.parse(JSON.stringify(item.rigPose)) : null;
    kf.guide3d = item.guide3d ? JSON.parse(JSON.stringify(item.guide3d)) : null;
    if ('vtuber' in item) kf.vtuber = item.vtuber ? JSON.parse(JSON.stringify(item.vtuber)) : null;
    kf.objects = Array.isArray(item.objects) ? item.objects.map(cloneKfObject) : [];
    const tl = vidState.layers[item.layer];
    if (tl && 'textData' in item) {
      if (item.textData) { tl.textData = JSON.parse(JSON.stringify(item.textData)); renderVidTextLayer(tl); }
      else { delete tl.textData; delete tl.textBox; }
    }
  }

  function pushVidUndo(kf, keepRedo) {
    if (!kf) return;
    vidState.undoStack.push(captureKfSnapshot(kf));
    if (vidState.undoStack.length > 35) vidState.undoStack.shift();
    if (!keepRedo) vidState.redoStack = [];
    syncUndoRedoButtons();
  }

  window.vidUndo = function () {
    const item = vidState.undoStack.pop();
    if (!item) return;
    if (item.kind === 'layer-structure') {
      vidState.redoStack.push(captureVidLayerStructure());
      applyVidLayerStructure(item);
      syncUndoRedoButtons();
      return;
    }
    if (item.kind === 'vtuber-layer') {
      const layer = vidState.layers[item.layer];
      if (layer) {
        vidState.redoStack.push(captureVtuberLayerSnapshot(layer));
        applyVtuberLayerSnapshot(item);
      }
      syncUndoRedoButtons();
      return;
    }
    const l = vidState.layers[item.layer];
    const kf = l && l.keyframes[item.frame];
    if (kf) {
      vidState.activeLayer = item.layer;
      vidState.curFrame = item.frame;
      vidState.redoStack.push(captureKfSnapshot(kf));
      if (vidState.redoStack.length > 35) vidState.redoStack.shift();
      applyKfSnapshot(kf, item);
      renderTimeline();
      renderStage();
    }
    syncUndoRedoButtons();
  };

  window.vidRedo = function () {
    const item = vidState.redoStack.pop();
    if (!item) return;
    if (item.kind === 'layer-structure') {
      vidState.undoStack.push(captureVidLayerStructure());
      applyVidLayerStructure(item);
      syncUndoRedoButtons();
      return;
    }
    if (item.kind === 'vtuber-layer') {
      const layer = vidState.layers[item.layer];
      if (layer) {
        vidState.undoStack.push(captureVtuberLayerSnapshot(layer));
        applyVtuberLayerSnapshot(item);
      }
      syncUndoRedoButtons();
      return;
    }
    const l = vidState.layers[item.layer];
    const kf = l && l.keyframes[item.frame];
    if (kf) {
      vidState.activeLayer = item.layer;
      vidState.curFrame = item.frame;
      vidState.undoStack.push(captureKfSnapshot(kf));
      if (vidState.undoStack.length > 35) vidState.undoStack.shift();
      applyKfSnapshot(kf, item);
      renderTimeline();
      renderStage();
    }
    syncUndoRedoButtons();
  };

  window.vidSendKfToFullEditor = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l) return;
    if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
    const kf = l.keyframes[vidState.curFrame];
    if (window.edOpenFromKeyframe) {
      window.edOpenFromKeyframe(kf.canvas.toDataURL('image/png'), `${l.name}_F${vidState.curFrame}`, (editedCanvas) => {
        pushVidUndo(kf);
        kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
        kf.ctx.drawImage(editedCanvas, 0, 0, vidState.w, vidState.h);
        renderStage();
      });
    }
  };

  const VID_PAL = ['#000000','#1d2b53','#7e2553','#008751','#ab5236','#5f574f','#c2c3c7','#fff1e8','#ff004d','#ffa300','#ffec27','#00e436','#29adff','#83769c','#ff77a8','#ffccaa','#ffffff'];

  function vidBuildPalette() {
    const box = $('vid-palette');
    if (!box) return;
    box.innerHTML = '';
    VID_PAL.forEach(hex => {
      const sw = document.createElement('button');
      sw.className = 'ed-swatch';
      sw.style.background = hex;
      sw.title = hex + ' (clique = Cor 1; botão direito = Cor 2)';
      sw.onclick = () => { if ($('vid-color')) { $('vid-color').value = hex; window.vidSyncHex(); } };
      sw.oncontextmenu = e => { e.preventDefault(); if ($('vid-color2')) $('vid-color2').value = hex; };
      box.appendChild(sw);
    });
    // Personalizadas: mesma paleta do Editor de Imagens (preferências do
    // usuário + arquivo do projeto .btvideo), via ui/color_picker.js.
    const custom = window.BTColorPicker ? window.BTColorPicker.getCustomColors() : [];
    custom.forEach(hex => {
      const sw = document.createElement('button');
      sw.className = 'ed-swatch custom';
      sw.style.background = hex;
      sw.title = hex + ' (personalizada — clique = Cor 1; botão direito = Cor 2; Alt+clique direito remove)';
      sw.onclick = () => { if ($('vid-color')) { $('vid-color').value = hex; window.vidSyncHex(); } };
      sw.oncontextmenu = e => {
        e.preventDefault();
        if (e.altKey && window.BTColorPicker) { window.BTColorPicker.removeCustomColor(hex); vidBuildPalette(); }
        else if ($('vid-color2')) $('vid-color2').value = hex;
      };
      box.appendChild(sw);
    });
  }
  window.vidBuildPalette = vidBuildPalette;

  window.vidAddCustomColor = function () {
    const hex = ($('vid-color')?.value || '').toLowerCase();
    if (hex && window.BTColorPicker) {
      window.BTColorPicker.addCustomColor(hex);
      vidBuildPalette();
    }
  };

  window.vidSyncHex = function () {
    if ($('vid-hex') && $('vid-color')) $('vid-hex').value = $('vid-color').value;
  };
  window.vidSetHexColor = function (v) {
    if (/^#[0-9a-fA-F]{6}$/.test((v || '').trim()) && $('vid-color')) {
      $('vid-color').value = v.trim();
    }
  };
  window.vidSwapColors = function () {
    const c1 = $('vid-color'), c2 = $('vid-color2');
    if (!c1 || !c2) return;
    const t = c1.value; c1.value = c2.value; c2.value = t;
    window.vidSyncHex();
  };
  window.vidResetBWColors = function () {
    if ($('vid-color')) $('vid-color').value = '#000000';
    if ($('vid-color2')) $('vid-color2').value = '#ffffff';
    window.vidSyncHex();
  };
  window.vidToggleTranspPaint = function () {
    vidState.paintTransparent = !vidState.paintTransparent;
    if ($('vid-transp-use')) $('vid-transp-use').classList.toggle('on', vidState.paintTransparent);
  };

  function vidFloodFill(ctx, sx, sy, fillHex, eraseMode) {
    const w = vidState.w, h = vidState.h;
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const i0 = (sy * w + sx) * 4;
    const r0 = d[i0], g0 = d[i0 + 1], b0 = d[i0 + 2], a0 = d[i0 + 3];
    const fh = fillHex.replace('#', '');
    const fr = parseInt(fh.slice(0, 2), 16), fg = parseInt(fh.slice(2, 4), 16), fb = parseInt(fh.slice(4, 6), 16);
    if (!eraseMode && r0 === fr && g0 === fg && b0 === fb && a0 === 255) return;
    if (eraseMode && a0 === 0) return;
    const tol = Math.max(0, parseInt($('vid-tol')?.value, 10) || 24);
    const vis = new Uint8Array(w * h);
    const q = [sy * w + sx];
    vis[q[0]] = 1;
    let head = 0;
    while (head < q.length) {
      const idx = q[head++];
      const o = idx * 4;
      if (eraseMode) { d[o + 3] = 0; }
      else { d[o] = fr; d[o + 1] = fg; d[o + 2] = fb; d[o + 3] = 255; }
      const x = idx % w, y = (idx / w) | 0;
      const nbrs = [];
      if (x > 0) nbrs.push(idx - 1);
      if (x + 1 < w) nbrs.push(idx + 1);
      if (y > 0) nbrs.push(idx - w);
      if (y + 1 < h) nbrs.push(idx + w);
      for (let k = 0; k < nbrs.length; k++) {
        const ni = nbrs[k];
        if (vis[ni]) continue;
        const no = ni * 4;
        if (Math.abs(d[no] - r0) <= tol && Math.abs(d[no + 1] - g0) <= tol && Math.abs(d[no + 2] - b0) <= tol && Math.abs(d[no + 3] - a0) <= tol) {
          vis[ni] = 1;
          q.push(ni);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function drawVidShapeOnce(ctx, tool, p1, p2, freePts) {
    const col1 = $('vid-color')?.value || '#000000';
    const col2 = $('vid-color2')?.value || col1;
    const sz = parseInt($('vid-bsize')?.value, 10) || 4;
    const styleVal = $('vid-shape-style')?.value || 'outline';
    const isFill = styleVal === 'fill';
    ctx.save();
    ctx.strokeStyle = col1;
    ctx.fillStyle = col2;
    ctx.lineWidth = sz;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (styleVal === 'dashed') ctx.setLineDash([Math.max(4, sz * 2), Math.max(3, sz * 1.5)]);
    if (vidState.paintTransparent) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = '#000000';
      ctx.fillStyle = '#000000';
    }
    ctx.beginPath();
    if (tool === 'line') {
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    } else if (tool === 'rect') {
      const x = Math.min(p1.x, p2.x), y = Math.min(p1.y, p2.y);
      const w = Math.abs(p2.x - p1.x), h = Math.abs(p2.y - p1.y);
      if (isFill) ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    } else if (tool === 'ellipse') {
      const cx = (p1.x + p2.x) / 2, cy = (p1.y + p2.y) / 2;
      const rx = Math.abs(p2.x - p1.x) / 2, ry = Math.abs(p2.y - p1.y) / 2;
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      if (isFill) ctx.fill();
      ctx.stroke();
    } else if (VID_GEO_SHAPES.has(tool)) {
      const x = Math.min(p1.x, p2.x), y = Math.min(p1.y, p2.y);
      const w = Math.abs(p2.x - p1.x), h = Math.abs(p2.y - p1.y);
      let pts = [];
      if (tool === 'tri_iso') pts = [[x + w / 2, y], [x + w, y + h], [x, y + h]];
      else if (tool === 'tri_eq') {
        const eqH = w * Math.sqrt(3) / 2;
        pts = [[x + w / 2, y + Math.max(0, h - eqH)], [x + w, y + h], [x, y + h]];
      } else if (tool === 'tri_right') pts = [[x, y], [x + w, y + h], [x, y + h]];
      else if (tool === 'diamond') pts = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
      else if (tool === 'star') {
        const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
        for (let k = 0; k < 10; k++) {
          const a = -Math.PI / 2 + (k * Math.PI) / 5;
          const rm = k % 2 === 0 ? 1 : 0.42;
          pts.push([cx + Math.cos(a) * rx * rm, cy + Math.sin(a) * ry * rm]);
        }
      } else if (tool === 'arrow') {
        const yt = y + h * 0.28, yb = y + h * 0.72, xh = x + w * 0.58;
        pts = [[x, yt], [xh, yt], [xh, y], [x + w, y + h / 2], [xh, y + h], [xh, yb], [x, yb]];
      }
      if (pts.length) {
        pts.forEach(([px, py], idx) => { if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
        ctx.closePath();
        if (isFill) ctx.fill();
        ctx.stroke();
      }
    } else if ((tool === 'freeform' || tool === 'polygon') && freePts && freePts.length >= 2) {
      freePts.forEach((pt, k) => { if (k === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y); });
      if (tool === 'freeform' || (p2 && p2.closed)) ctx.closePath();
      if (isFill && (tool === 'freeform' || (p2 && p2.closed))) ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawVidShape(ctx, tool, p1, p2, freePts) {
    drawVidShapeOnce(ctx, tool, p1, p2, freePts);
    const sx = $('vid-sym-x')?.checked, sy = $('vid-sym-y')?.checked;
    if (!sx && !sy) return;
    const mirror = (mx, my) => {
      ctx.save();
      ctx.translate(mx ? vidState.w : 0, my ? vidState.h : 0);
      ctx.scale(mx ? -1 : 1, my ? -1 : 1);
      drawVidShapeOnce(ctx, tool, p1, p2, freePts);
      ctx.restore();
    };
    if (sx) mirror(true, false);
    if (sy) mirror(false, true);
    if (sx && sy) mirror(true, true);
  }

  function bindStageEvents() {
    const stage = $('vid-stage');
    if (!stage) return;
    const toStagePt = e => {
      const rect = stage.getBoundingClientRect();
      if (vidState.viewRot) {
        // Vista girada (multi-touch): desfaz a rotação em volta do centro.
        const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
        const rad = (-vidState.viewRot * Math.PI) / 180;
        const dx = e.clientX - cx, dy = e.clientY - cy;
        const ux = dx * Math.cos(rad) - dy * Math.sin(rad);
        const uy = dx * Math.sin(rad) + dy * Math.cos(rad);
        const w = stage.offsetWidth || rect.width, h = stage.offsetHeight || rect.height;
        return {
          x: Math.round((ux / w + 0.5) * vidState.w),
          y: Math.round((uy / h + 0.5) * vidState.h),
        };
      }
      return {
        x: Math.round(((e.clientX - rect.left) / rect.width) * vidState.w),
        y: Math.round(((e.clientY - rect.top) / rect.height) * vidState.h),
      };
    };
    // Estabilizador (Fase 2.1) em coordenadas do palco: simetria, clone e
    // rotação do keyframe seguem depois, como antes. Palco pequeno
    // (<= 320, sprite/pixel art) ignora. scale = px do palco por px de tela.
    const stabPoint = pt => {
      if (!window.BtBrush || !window.BtBrush.stabilizePoint || !vidState.brushStroke) return { x: pt.x, y: pt.y };
      const rect = stage.getBoundingClientRect();
      const sp = window.BtBrush.stabilizePoint(vidState.brushStroke, pt.x, pt.y, {
        pixelArt: Math.max(vidState.w, vidState.h) <= 320,
        scale: vidState.w / Math.max(1, rect.width || vidState.w),
      });
      vidState.stabPreview = window.BtBrush.stabilizerPreview(vidState.brushStroke);
      return { x: sp.x, y: sp.y };
    };
    const stabFinish = rawPt => {
      vidState.stabPreview = null;
      if (!window.BtBrush || !window.BtBrush.finishStabilizer || !vidState.brushStroke || !rawPt) return [];
      return window.BtBrush.finishStabilizer(vidState.brushStroke, rawPt);
    };
    const applyViewRot = () => {
      const wrap = stage.closest('.vid-stage-wrap');
      if (wrap) wrap.style.transform = vidState.viewRot ? `rotate(${vidState.viewRot}deg)` : '';
    };
    // Multi-touch: 2º dedo/toque longo desfaz o traço em curso (rollback do
    // snapshot empurrado no pointerdown), sem marca parcial.
    const cancelTouchStroke = () => {
      if (vidState.artStroke) { cancelVidArtStroke(); return; }
      if (!vidState.drawing && !vidState.g3dDrag) return;
      const l = vidState.layers[vidState.activeLayer];
      const kf = l && l.keyframes[vidState.curFrame];
      if (vidState.drawing && kf && vidState._touchUndoLen != null &&
          vidState.undoStack.length > vidState._touchUndoLen) {
        const item = vidState.undoStack.pop();
        if (item && item.canvas) applyKfSnapshot(kf, item);
        syncUndoRedoButtons();
      }
      vidState.drawing = false;
      vidState.cloneJob = null;
      if (window.BtBrush && window.BtBrush.cancelStabilizer) window.BtBrush.cancelStabilizer(vidState.brushStroke);
      vidState.brushStroke = null;
      vidState.stabLast = null;
      vidState.stabPreview = null;
      vidState.g3dDrag = null;
      vidState.moveStart = null;
      vidState.rotStart = null;
      vidState.pivotDrag = null;
      vidState.rigDrag = null;
      vidState.previewData = null;
      vidState.shapeStart = null;
      vidState.freePts = [];
      vidState.selStart = null;
      if (vidState.sym) vidState.sym.dragging = false;
      renderStage();
    };
    const touchAction = (action, pt) => {
      if (action === 'undo') window.vidUndo();
      else if (action === 'redo') window.vidRedo();
      else if (action === 'eyedropper') {
        const p = toStagePt({ clientX: pt.x, clientY: pt.y });
        const sctx = stage.getContext('2d');
        const d = sctx.getImageData(Math.max(0, Math.min(vidState.w - 1, p.x)), Math.max(0, Math.min(vidState.h - 1, p.y)), 1, 1).data;
        if ($('vid-color')) $('vid-color').value = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
      } else if (action === 'context') {
        stage.dispatchEvent(new MouseEvent('contextmenu', { clientX: pt.x, clientY: pt.y, bubbles: true, cancelable: true }));
      }
    };
    if (window.BtTouch) {
      window.BtTouch.attach(stage, {
        onCancelStroke: cancelTouchStroke,
        onAction: touchAction,
        onPan: (dx, dy) => {
          const area = stage.closest('.vid-stage-area');
          if (area) { area.scrollLeft -= dx; area.scrollTop -= dy; }
        },
        onTransform: tr => {
          if (tr.rotDeg) { vidState.viewRot = ((vidState.viewRot || 0) + tr.rotDeg) % 360; applyViewRot(); }
          const area = stage.closest('.vid-stage-area');
          if (area && (tr.dx || tr.dy)) { area.scrollLeft -= tr.dx; area.scrollTop -= tr.dy; }
          if (tr.scale && tr.scale !== 1 && window.vidZoomBy) window.vidZoomBy(tr.scale, tr.cx, tr.cy);
        },
      });
      const area = stage.closest('.vid-stage-area');
      if (area) {
        area.style.position = 'relative';
        window.BtTouch.mountFloating(area, {
          undo: () => window.vidUndo(),
          redo: () => window.vidRedo(),
          eraser: () => window.vidSetTool(vidState.tool === 'eraser' ? 'pencil' : 'eraser'),
          sizeMinus: () => { const i = $('vid-bsize'); if (i) { i.value = Math.max(1, Number(i.value) - 1); if ($('vid-size-lbl')) $('vid-size-lbl').textContent = i.value; } },
          sizePlus: () => { const i = $('vid-bsize'); if (i) { i.value = Math.min(40, Number(i.value) + 1); if ($('vid-size-lbl')) $('vid-size-lbl').textContent = i.value; } },
          mirror: () => { const c = $('vid-sym-x'); if (c) { c.checked = !c.checked; c.dispatchEvent(new Event('change')); } renderStage(); },
          eyedropper: () => window.vidSetTool('eyedropper'),
          fit: () => { vidState.viewRot = 0; applyViewRot(); if (window.vidFitView) window.vidFitView(); },
        });
      }
    }
    function toKfLocalPt(kf, pt) {
      const w = vidState.w, h = vidState.h;
      const cx = w / 2 + (kf.x || 0), cy = h / 2 + (kf.y || 0);
      let dx = pt.x - cx, dy = pt.y - cy;
      const rot = kf.rot || 0;
      if (rot) {
        const rad = (-rot * Math.PI) / 180;
        const c = Math.cos(rad), s = Math.sin(rad);
        const rx = dx * c - dy * s;
        const ry = dx * s + dy * c;
        dx = rx; dy = ry;
      }
      const sc = (kf.scale != null ? kf.scale : 100) / 100 || 1;
      if (sc !== 1) { dx /= sc; dy /= sc; }
      return { x: w / 2 + dx, y: h / 2 + dy };
    }
    function bakeKfRotationToCanvas(kf) {
      const rot = kf && (kf.rot || 0);
      if (!kf || !rot) return false;
      const w = vidState.w, h = vidState.h;
      const tmp = document.createElement('canvas');
      tmp.width = w; tmp.height = h;
      tmp.getContext('2d').drawImage(kf.canvas, 0, 0);
      kf.ctx.save();
      kf.ctx.clearRect(0, 0, w, h);
      kf.ctx.translate(w / 2, h / 2);
      kf.ctx.rotate((rot * Math.PI) / 180);
      kf.ctx.drawImage(tmp, -w / 2, -h / 2);
      kf.ctx.restore();
      kf.rot = 0;
      if ($('vid-kf-rot')) $('vid-kf-rot').value = 0;
      return true;
    }
    window.vidBakeKfRotation = function () {
      const l = vidState.layers[vidState.activeLayer];
      const kf = l && l.keyframes[vidState.curFrame];
      if (!kf || !(kf.rot || 0)) return;
      pushVidUndo(kf);
      if (bakeKfRotationToCanvas(kf)) renderStage();
    };
    // Toque do pincel: o desenho vem do motor compartilhado (ui/brush_engine.js); as simetrias,
    // o keyframe e a pressão continuam sendo do editor de animação.
    const vidBrushOpts = (sz, op, col) => {
      const tool = vidState.tool;
      const isErase = (tool === 'eraser' || vidState.paintTransparent) && tool !== 'clone';
      const custom = ($('vid-shape')?.value || 'default') === 'custom';
      return {
        size: sz, color: col, opacity: op, pixel: false, erase: isErase,
        shape: custom ? 'tip' : (tool === 'brush' && !isErase) || tool === 'clone' ? 'soft' : 'round',
        spray: tool === 'spray' ? { rand: !!$('vid-spray-rand')?.checked, angle: Number($('vid-spray-ang')?.value) || 0, dist: Number($('vid-spray-dist')?.value) || 35 } : null,
        clone: tool === 'clone' ? vidState.cloneJob : null,
        stroke: vidState.brushStroke || null,
      };
    };
    const stampOnKf = (kf, x, y, penSample) => {
      if (!window.BtBrush) { if (window.setStatus) setStatus('⚠ ui/brush_engine.js não carregou — reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
      if (vidState.tool === 'clone' && !vidState.cloneJob) return;
      const baseSz = parseInt($('vid-bsize')?.value, 10) || 4;
      const baseOp = Math.max(0.05, Math.min(1, (Number($('vid-brush-op')?.value) || 100) / 100));
      // Pressão da caneta: tamanho e/ou opacidade pela curva compartilhada;
      // mouse/toque (pressure 0.5/1) não encolhem o traço.
      const pen = window.BtBrush.mapPressure
        ? window.BtBrush.mapPressure({ size: baseSz, opacity: baseOp }, penSample)
        : { size: baseSz, opacity: baseOp };
      const sz = pen.size;
      const op = Math.max(0.04, Math.min(1, pen.opacity));
      const col = $('vid-color')?.value || '#000000';
      const sx = $('vid-sym-x')?.checked, sy = $('vid-sym-y')?.checked;
      const lp = toKfLocalPt(kf, { x, y });
      const o = vidBrushOpts(sz, op, col);
      if (!window.BtBrush.gate(vidState.brushStroke, lp.x, lp.y, o)) return;
      const pts = [[lp.x, lp.y]];
      if (sx) pts.push([vidState.w - pts[0][0], pts[0][1]]);
      if (sy) pts.push([pts[0][0], vidState.h - pts[0][1]]);
      if (sx && sy) pts.push([vidState.w - pts[0][0], vidState.h - pts[0][1]]);
      if (vidState.sym.mode !== 'off') { // barra de simetria (vertical, horizontal ou ângulo livre)
        const so = vidSymOrigin();
        const lo = toKfLocalPt(kf, { x: so.cx, y: so.cy });
        const rad = vidSymRad() - ((kf.rot || 0) * Math.PI) / 180;
        pts.slice().forEach(([px, py]) => pts.push(window.BtBrush.reflect(px, py, lo.x, lo.y, rad)));
      }
      pts.forEach(([px, py]) => window.BtBrush.stamp(kf.ctx, px, py, o));
    };
    window.vidCloneSetSourceMode = function () {
      vidState.clonePickNext = true;
      if (window.setStatus) setStatus('🎯 Clique no palco para marcar a ORIGEM do carimbo (no computador também dá Alt+clique).');
    };
    window.vidOpenBrushLibrary = function () {
      if (!window.BtBrush) { alert('ui/brush_engine.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
      window.BtBrush.openLibrary({
        onPick: t => {
          if (window.BtBrush.isArtTip(t)) {
            window.vidSetTool('artbrush');
            window.vidSyncArtOpts();
            if (window.setStatus) setStatus(`🎨 Pincel de arte "${t.name}" em uso na animação — arraste no palco (Shift = reto, Esc cancela).`);
            return;
          }
          if ($('vid-shape')) $('vid-shape').value = 'custom';
          if (window.setStatus) setStatus(`🖌 Ponta "${t.name}" em uso na animação.`);
        },
      });
    };

    // ---------------- Pincel de arte (Art Brush) ----------------
    // Mesmo esquema do editor de imagens: prévia restaurando o snapshot do
    // keyframe a cada movimento, grava ao soltar (um undo), Esc cancela.
    const vidArtTip = () => {
      const t = window.BtBrush && window.BtBrush.current();
      return t && window.BtBrush.isArtTip(t) ? t : null;
    };
    window.vidSetArtWidth = function (v) {
      const w = Math.max(4, Math.min(400, Number(v) || 64));
      if ($('vid-art-width')) $('vid-art-width').value = w;
      if ($('vid-art-width-lbl')) $('vid-art-width-lbl').textContent = w;
      try { localStorage.setItem('bt_art_width', String(w)); } catch (e) { /* ok */ }
    };
    window.vidSyncArtOpts = function () {
      const t = vidArtTip();
      if ($('vid-art-name')) $('vid-art-name').textContent = t ? `🎨 ${t.name}` : '🎨 nenhum pincel de arte — crie da seleção/keyframe ou escolha na biblioteca (selo Arte)';
      if (t) window.vidSetArtWidth(window.BtBrush.normalizeArtCfg(t.cfg).width);
    };
    const vidArtPaths = (kf, pts) => {
      const sx = $('vid-sym-x')?.checked, sy = $('vid-sym-y')?.checked;
      let paths = [pts];
      if (sx) paths.push(pts.map(p => ({ ...p, x: vidState.w - p.x })));
      if (sy) paths.push(pts.map(p => ({ ...p, y: vidState.h - p.y })));
      if (sx && sy) paths.push(pts.map(p => ({ ...p, x: vidState.w - p.x, y: vidState.h - p.y })));
      if (vidState.sym.mode !== 'off' && window.BtBrush) {
        const so = vidSymOrigin();
        const lo = toKfLocalPt(kf, { x: so.cx, y: so.cy });
        const rad = vidSymRad() - ((kf.rot || 0) * Math.PI) / 180;
        paths = paths.concat(paths.map(path => path.map(p => {
          const [rx, ry] = window.BtBrush.reflect(p.x, p.y, lo.x, lo.y, rad);
          return { ...p, x: rx, y: ry };
        })));
      }
      const seen = new Set();
      return paths.filter(path => {
        const mid = path[Math.floor(path.length / 2)] || path[0];
        const sig = [path[0], mid, path[path.length - 1]].map(p => Math.round(p.x) + ',' + Math.round(p.y)).join('|');
        if (seen.has(sig)) return false;
        seen.add(sig);
        return true;
      });
    };
    const drawVidArtStroke = kf => {
      const t = vidArtTip();
      if (!t || !vidState.artStroke) return;
      if (vidState.previewData) kf.ctx.putImageData(vidState.previewData, 0, 0);
      const opts = {
        width: Number($('vid-art-width')?.value) || 64,
        opacity: Math.max(0.05, Math.min(1, (Number($('vid-brush-op')?.value) || 100) / 100)),
        color: $('vid-color')?.value || '#000000',
        erase: !!vidState.paintTransparent,
      };
      vidArtPaths(kf, vidState.artStroke.pts).forEach(path => window.BtBrush.drawArtPath(kf.ctx, t, path, opts));
    };
    const cancelVidArtStroke = () => {
      if (!vidState.artStroke) return false;
      const l = vidState.layers[vidState.activeLayer];
      const kf = l && l.keyframes[vidState.curFrame];
      if (kf && vidState.previewData) kf.ctx.putImageData(vidState.previewData, 0, 0);
      if (vidState._touchUndoLen != null && vidState.undoStack.length > vidState._touchUndoLen) {
        vidState.undoStack.pop();
        syncUndoRedoButtons();
      }
      vidState.artStroke = null;
      vidState.previewData = null;
      vidState.drawing = false;
      if (window.BtBrush && window.BtBrush.cancelStabilizer) window.BtBrush.cancelStabilizer(vidState.brushStroke);
      vidState.brushStroke = null;
      vidState.stabLast = null;
      vidState.stabPreview = null;
      if (window.setStatus) setStatus('🎨 Traço de arte cancelado (nada foi gravado).');
      renderStage();
      return true;
    };
    window.vidCreateArtBrush = function (source) {
      if (!window.BtBrush) { alert('ui/brush_engine.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
      const l = vidState.layers[vidState.activeLayer];
      const kf = l && l.keyframes[vidState.curFrame];
      if (!kf || !kf.canvas) { if (window.setStatus) setStatus('🎨 Nenhum keyframe ativo para virar pincel de arte.'); return; }
      let canvas = kf.canvas;
      let name = (l && l.name) || 'Keyframe de arte';
      if (source === 'selection') {
        const sel = vidState.selection;
        if (!sel || sel.w < 2 || sel.h < 2) {
          if (window.setStatus) setStatus('🎨 Selecione primeiro o recorte no keyframe e depois "Criar da seleção".');
          return;
        }
        canvas = document.createElement('canvas');
        canvas.width = vidState.w; canvas.height = vidState.h;
        const g = canvas.getContext('2d');
        g.drawImage(kf.canvas, 0, 0);
        g.globalCompositeOperation = vidState.selInverted ? 'destination-out' : 'destination-in';
        g.fillStyle = '#000';
        g.fillRect(sel.x, sel.y, sel.w, sel.h);
        name = 'Recorte de arte';
      }
      window.BtBrush.openArtDialog({
        canvas, name,
        onDone: t => {
          window.vidSetTool('artbrush');
          window.vidSyncArtOpts();
          if (window.setStatus) setStatus(`🎨 Pincel de arte "${t.name}" criado — arraste no palco para desenhar o caminho (Shift = reto, Esc cancela).`);
          renderStage();
        },
      });
    };
    window.vidImportArtBrush = async function (input) {
      if (!window.BtBrush || !input.files || !input.files.length) return;
      try {
        await window.BtBrush.importArtFiles(input.files, t => {
          window.vidSetTool('artbrush');
          window.vidSyncArtOpts();
          if (window.setStatus) setStatus(`🎨 Pincel de arte "${t.name}" criado da imagem importada.`);
          renderStage();
        });
      } catch (e) { alert('Não foi possível criar o pincel de arte: ' + e.message); }
      input.value = '';
    };

    stage.addEventListener('pointerdown', e => {
      vidState._touchUndoLen = vidState.undoStack.length;
      const l = vidState.layers[vidState.activeLayer];
      if (!l) return;
      const pt = toStagePt(e);
      // alça central da barra de simetria (arrastar)
      if (vidState.sym.mode !== 'off' && !['move', 'rotate', 'rig'].includes(vidState.tool)) {
        const o = vidSymOrigin();
        const r = stage.getBoundingClientRect();
        const tol = 10 * (stage.width / Math.max(1, r.width));
        if (Math.hypot(pt.x - o.cx, pt.y - o.cy) <= tol) {
          vidState.sym.dragging = true;
          vidState.drawing = true;
          renderStage();
          return;
        }
      }
      if (vidState.tool === 'eyedropper') {
        const sctx = stage.getContext('2d');
        const d = sctx.getImageData(Math.max(0, Math.min(vidState.w - 1, pt.x)), Math.max(0, Math.min(vidState.h - 1, pt.y)), 1, 1).data;
        if ($('vid-color')) $('vid-color').value = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
        return;
      }
      if (isTrackLocked(l)) return;
      if (vidState.tool === 'text') {
        vidState.drawing = false;
        const kf0 = l.keyframes[vidState.curFrame];
        const lp0 = kf0 ? toKfLocalPt(kf0, pt) : pt;
        const bx = l.textData ? vidTextBox(l) : null;
        if (bx && lp0.x >= bx.x - 3 && lp0.x <= bx.x + bx.w + 3 && lp0.y >= bx.y - 3 && lp0.y <= bx.y + bx.h + 3) { window.vidEditTextLayer(); return; }
        vidNewTextAt({ x: Math.round(pt.x), y: Math.round(pt.y) });
        return;
      }
      if (l.textData && !VID_TEXT_SAFE.has(vidState.tool) && !vidTextGuard(l)) return;
      if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
      const kf = l.keyframes[vidState.curFrame];
      if (l.isGuide3D && kf && kf.guide3d && window.EdGuide3D) {
        vidState.drawing = true;
        if (kf.guide3d.sketchMode && window.EdGuide3D.hitTestSurface) {
          const sHit = window.EdGuide3D.hitTestSurface(kf.guide3d, pt.x, pt.y);
          if (sHit) {
            kf.guide3d.selectedObjId = sHit.objId;
            const sz = parseInt($('vid-bsize')?.value, 10) || 4;
            if (vidState.tool === 'eraser' || vidState.paintTransparent) {
              window.EdGuide3D.eraseStrokeAt(kf.guide3d, sHit, Math.max(0.12, sz * 0.03));
            } else {
              const col = $('vid-color')?.value || '#111111';
              window.EdGuide3D.addStrokePt(kf.guide3d, sHit, col, Math.max(1.5, sz * 0.8), true);
            }
            vidState.g3dDrag = { mode: 'sketch' };
            renderStage();
            return;
          }
        }
        const lHit = window.EdGuide3D.hitTestLight(kf.guide3d, pt.x, pt.y, 13);
        if (lHit) {
          kf.guide3d.selectedLightId = lHit.lightId;
          kf.guide3d.editFocus = 'light';
          const ls = window.EdGuide3D.ensureLights(kf.guide3d);
          const lt = ls.find(x => x.id === lHit.lightId);
          vidState.g3dDrag = { mode: 'light', lightId: lHit.lightId, startX: e.clientX, startY: e.clientY, origAz: lt ? lt.az : 0, origEl: lt ? lt.el : 45 };
          renderStage();
          return;
        }
        const jHit = window.EdGuide3D.hitTestJoint(kf.guide3d, pt.x, pt.y, 14);
        if (jHit) {
          kf.guide3d.selectedJoint = jHit;
          kf.guide3d.selectedObjId = jHit.objId;
          kf.guide3d.editFocus = 'object';
          const obj = (kf.guide3d.objects || []).find(o => o.id === jHit.objId);
          vidState.g3dDrag = { mode: jHit.isRoot ? 'root' : 'joint', hit: jHit, startX: e.clientX, startY: e.clientY, origPose: obj && obj.pose ? JSON.parse(JSON.stringify(obj.pose)) : null, origObj: obj ? { x: obj.x || 0, y: obj.y || 0, z: obj.z || 0, rotY: obj.rotY || 0 } : null };
          renderStage();
          return;
        }
        const oHitId = window.EdGuide3D.hitTestObject(kf.guide3d, pt.x, pt.y);
        if (oHitId && !e.shiftKey) {
          kf.guide3d.selectedObjId = oHitId;
          kf.guide3d.selectedJoint = null;
          kf.guide3d.editFocus = 'object';
        }
        vidState.g3dDrag = { mode: e.shiftKey ? 'pan' : 'orbit', startX: e.clientX, startY: e.clientY, origCam: { ...kf.guide3d.camera } };
        renderStage();
        return;
      }
      if (vidState.tool === 'fill' || vidState.tool === 'wand') {
        pushVidUndo(kf);
        const lp = toKfLocalPt(kf, pt);
        vidFloodFill(kf.ctx, Math.round(lp.x), Math.round(lp.y), $('vid-color')?.value || '#000000', vidState.tool === 'wand' || vidState.paintTransparent);
        renderStage();
        return;
      }
      if (vidState.tool === 'polygon') {
        const lp = toKfLocalPt(kf, pt);
        if (!vidState.polyPts.length) {
          pushVidUndo(kf);
          vidState.previewData = kf.ctx.getImageData(0, 0, vidState.w, vidState.h);
        } else if (vidState.polyPts.length >= 3 && Math.hypot(lp.x - vidState.polyPts[0].x, lp.y - vidState.polyPts[0].y) <= 8) {
          if (vidState.previewData) kf.ctx.putImageData(vidState.previewData, 0, 0);
          drawVidShape(kf.ctx, 'polygon', null, { closed: true }, vidState.polyPts);
          vidState.polyPts = [];
          vidState.previewData = null;
          renderStage();
          return;
        }
        vidState.polyPts.push(lp);
        if (vidState.previewData) kf.ctx.putImageData(vidState.previewData, 0, 0);
        drawVidShape(kf.ctx, 'polygon', null, { closed: false }, vidState.polyPts);
        renderStage();
        return;
      }
      vidState.drawing = true;
      vidState.lastPt = pt;
      if (vidState.tool === 'select') {
        const lp = toKfLocalPt(kf, pt);
        vidState.selStart = { x: Math.round(lp.x), y: Math.round(lp.y) };
        vidState.selection = { x: vidState.selStart.x, y: vidState.selStart.y, w: 0, h: 0 };
        vidState.selInverted = false;
        vidState.allSelected = false;
        renderStage();
        return;
      }
      if (vidState.tool === 'rig' && l.rig && l.rig.enabled && window.VidRig2D) {
        if (!kf.rigPose) kf.rigPose = window.VidRig2D.createDefaultPose(l.rig);
        const hitId = window.VidRig2D.hitTestJoint(l.rig, kf.rigPose, pt.x, pt.y, 16);
        if (hitId) {
          pushVidUndo(kf);
          const bone = l.rig.bones.find(b => b.id === hitId);
          vidState.selectedBoneId = hitId;
          vidState.rigDrag = { boneId: hitId, isRoot: !!(bone && bone.isRoot) };
          renderStage(true);
        } else {
          if (vidState.tool === 'select' && vidState.selStart) {
        if (vidState.selection && (vidState.selection.w < 2 || vidState.selection.h < 2)) {
          vidState.selection = null;
          vidState.selInverted = false;
        }
        vidState.selStart = null;
        renderStage();
      }
      vidState.drawing = false;
        }
      } else if (vidState.tool === 'move') {
        const lp = toKfLocalPt(kf, pt);
        const curSel = getSelectedObj(kf);
        if (curSel && (e.altKey || Math.hypot(lp.x - curSel.x, lp.y - curSel.y) <= 10)) {
          pushVidUndo(kf);
          vidState.pivotDrag = { objId: curSel.id };
          renderStage();
        } else {
          const hit = hitTestKfObject(kf, lp);
          if (hit) {
            pushVidUndo(kf);
            vidState.selectedObjId = hit.id;
            vidState.moveStart = { pt: lp, ox: hit.x || 0, oy: hit.y || 0, objId: hit.id };
            renderStage();
          } else {
            vidState.selectedObjId = null;
            pushVidUndo(kf);
            vidState.moveStart = { pt, ox: kf.x || 0, oy: kf.y || 0, objId: null };
            renderStage();
          }
        }
      } else if (vidState.tool === 'rotate') {
        const lp = toKfLocalPt(kf, pt);
        const hit = hitTestKfObject(kf, lp) || getSelectedObj(kf);
        if (hit) {
          pushVidUndo(kf);
          vidState.selectedObjId = hit.id;
          vidState.rotStart = { angle: Math.atan2(lp.y - (hit.y || 0), lp.x - (hit.x || 0)), origRot: hit.rot || 0, objId: hit.id };
          renderStage();
        } else {
          pushVidUndo(kf);
          const cx = vidState.w / 2 + (kf.x || 0), cy = vidState.h / 2 + (kf.y || 0);
          vidState.rotStart = { angle: Math.atan2(pt.y - cy, pt.x - cx), origRot: kf.rot || 0, objId: null };
        }
      } else if (vidState.tool === 'artbrush') {
        if (!vidArtTip()) {
          vidState.drawing = false;
          if (window.setStatus) setStatus('🎨 Nenhum pincel de arte selecionado — crie da seleção/keyframe ou escolha um com selo Arte na biblioteca.');
          window.vidOpenBrushLibrary();
          return;
        }
        pushVidUndo(kf);
        const lp = toKfLocalPt(kf, pt);
        vidState.brushStroke = window.BtBrush ? window.BtBrush.newStroke() : null;
        const smp = window.BtBrush ? window.BtBrush.sampleEvent(e, vidState.brushStroke) : null;
        stabPoint(pt); // 1º ponto nasce no ponto real
        vidState.stabLast = { x: pt.x, y: pt.y };
        const p0 = { x: lp.x, y: lp.y, pointerType: smp && smp.pointerType, pressure: smp && smp.pressure };
        vidState.artStroke = { pts: [p0], start: p0 };
        vidState.previewData = kf.ctx.getImageData(0, 0, vidState.w, vidState.h);
        drawVidArtStroke(kf);
        renderStage();
      } else if (vidState.tool === 'line' || VID_GEO_SHAPES.has(vidState.tool) || vidState.tool === 'freeform') {
        pushVidUndo(kf);
        const lp = toKfLocalPt(kf, pt);
        vidState.shapeStart = lp;
        vidState.freePts = [lp];
        vidState.previewData = kf.ctx.getImageData(0, 0, vidState.w, vidState.h);
      } else {
        if (vidState.tool === 'clone') {
          const lp = toKfLocalPt(kf, pt);
          if (e.altKey || vidState.clonePickNext) { // marca a origem
            vidState.cloneSrc = { x: lp.x, y: lp.y };
            vidState.cloneOffset = null;
            vidState.clonePickNext = false;
            vidState.drawing = false;
            if (window.setStatus) setStatus(`🎯 Origem do carimbo marcada (X: ${Math.round(lp.x)}, Y: ${Math.round(lp.y)}). Agora pinte onde quer a cópia.`);
            return;
          }
          if (!vidState.cloneSrc) {
            vidState.drawing = false;
            if (window.setStatus) setStatus('🎯 Primeiro marque a origem: Alt+clique no palco (ou botão "🎯 Origem" e um clique).');
            return;
          }
          const aligned = $('vid-clone-aligned') ? $('vid-clone-aligned').checked : true;
          if (!aligned || !vidState.cloneOffset) vidState.cloneOffset = { x: vidState.cloneSrc.x - lp.x, y: vidState.cloneSrc.y - lp.y };
          const snap = document.createElement('canvas');
          snap.width = kf.ctx.canvas.width; snap.height = kf.ctx.canvas.height;
          snap.getContext('2d').drawImage(kf.ctx.canvas, 0, 0);
          vidState.cloneJob = { src: snap, ox: vidState.cloneOffset.x, oy: vidState.cloneOffset.y };
        }
        pushVidUndo(kf);
        vidState.brushStroke = window.BtBrush ? window.BtBrush.newStroke() : null;
        const sp0 = stabPoint(pt);
        vidState.stabLast = sp0;
        vidState._stabSample = window.BtBrush ? window.BtBrush.sampleEvent(e, vidState.brushStroke) : null;
        stampOnKf(kf, sp0.x, sp0.y, vidState._stabSample);
        renderStage();
      }
    });
    stage.addEventListener('pointermove', e => {
      if (window.BtBrush && !vidState.drawing) window.BtBrush.sampleEvent(e, null);
      if (vidState.sym.dragging) {
        const p0 = toStagePt(e);
        vidState.sym.cx = Math.max(0, Math.min(vidState.w, Math.round(p0.x)));
        vidState.sym.cy = Math.max(0, Math.min(vidState.h, Math.round(p0.y)));
        renderStage();
        return;
      }
      if (!vidState.drawing) return;
      const l = vidState.layers[vidState.activeLayer];
      const kf = l && l.keyframes[vidState.curFrame];
      if (!kf) return;
      const pt = toStagePt(e);
      if (vidState.g3dDrag && kf.guide3d && window.EdGuide3D) {
        const sc = kf.guide3d;
        const dx = e.clientX - vidState.g3dDrag.startX;
        const dy = e.clientY - vidState.g3dDrag.startY;
        if (vidState.g3dDrag.mode === 'orbit') {
          sc.camera.yaw = Math.max(-180, Math.min(180, Math.round(vidState.g3dDrag.origCam.yaw - dx * 0.45)));
          sc.camera.pitch = Math.max(-45, Math.min(85, Math.round(vidState.g3dDrag.origCam.pitch + dy * 0.35)));
        } else if (vidState.g3dDrag.mode === 'pan') {
          sc.camera.panX = Math.round((vidState.g3dDrag.origCam.panX || 0) + dx);
          sc.camera.panY = Math.round((vidState.g3dDrag.origCam.panY || 0) + dy);
        } else if (vidState.g3dDrag.mode === 'sketch' && window.EdGuide3D.hitTestSurface) {
          const sHit = window.EdGuide3D.hitTestSurface(sc, pt.x, pt.y);
          if (sHit) {
            const sz = parseInt($('vid-bsize')?.value, 10) || 4;
            if (vidState.tool === 'eraser' || vidState.paintTransparent) {
              window.EdGuide3D.eraseStrokeAt(sc, sHit, Math.max(0.12, sz * 0.03));
            } else {
              const col = $('vid-color')?.value || '#111111';
              window.EdGuide3D.addStrokePt(sc, sHit, col, Math.max(1.5, sz * 0.8), false);
            }
          }
        } else if (vidState.g3dDrag.mode === 'light') {
          const lt = window.EdGuide3D.ensureLights(sc).find(x => x.id === vidState.g3dDrag.lightId);
          if (lt) {
            lt.az = Math.max(-180, Math.min(180, Math.round(vidState.g3dDrag.origAz + dx * 0.6)));
            lt.el = Math.max(5, Math.min(88, Math.round(vidState.g3dDrag.origEl - dy * 0.5)));
          }
        } else if (vidState.g3dDrag.mode === 'root') {
          const obj = (sc.objects || []).find(o => o.id === vidState.g3dDrag.hit.objId);
          if (obj && vidState.g3dDrag.origObj) {
            if (e.shiftKey) obj.rotY = Math.round(vidState.g3dDrag.origObj.rotY + dx * 0.7);
            else if (e.altKey) obj.y = +(vidState.g3dDrag.origObj.y - dy * 0.015).toFixed(2);
            else { obj.x = +(vidState.g3dDrag.origObj.x + dx * 0.015).toFixed(2); obj.z = +(vidState.g3dDrag.origObj.z + dy * 0.015).toFixed(2); }
          }
        } else if (vidState.g3dDrag.mode === 'joint') {
          const obj = (sc.objects || []).find(o => o.id === vidState.g3dDrag.hit.objId);
          const pk = vidState.g3dDrag.hit.poseKey;
          const orig = vidState.g3dDrag.origPose && vidState.g3dDrag.origPose[pk];
          if (obj && obj.pose && orig) {
            obj.pose[pk] = window.EdGuide3D.dragJointInScreen(sc, obj, pk, orig, dx, dy);
          }
        }
        renderStage();
        return;
      }
      if (vidState.tool === 'rig' && vidState.rigDrag && l.rig && kf.rigPose && window.VidRig2D) {
        const { boneId, isRoot } = vidState.rigDrag;
        const bone = l.rig.bones.find(b => b.id === boneId);
        if (isRoot) {
          kf.rigPose.rootX = Math.round(pt.x);
          kf.rigPose.rootY = Math.round(pt.y);
        } else if (bone && !e.shiftKey && window.VidRig2D.solveSpringChain && window.VidRig2D.solveSpringChain(l.rig, kf.rigPose, boneId, pt.x, pt.y)) {
          // Sanfona / Mola distribuída automaticamente
        } else if (bone && l.rig.ikEnabled && bone.ikEnd && !e.shiftKey && window.VidRig2D.solveTwoBoneIK(l.rig, kf.rigPose, boneId, pt.x, pt.y)) {
          // IK aplicada automaticamente
        } else if (bone) {
          const world = window.VidRig2D.computeWorldPose(l.rig, kf.rigPose);
          const wb = world[boneId];
          const par = bone.parent ? world[bone.parent] : null;
          if (wb) {
            const worldAng = (Math.atan2(pt.y - wb.y1, pt.x - wb.x1) * 180) / Math.PI;
            kf.rigPose.angles[boneId] = worldAng - (par ? par.worldAngle : 0);
          }
        }
        renderStage(true);
      } else if (vidState.tool === 'select' && vidState.selStart) {
        const lp = toKfLocalPt(kf, pt);
        const x1 = Math.max(0, Math.min(vidState.w, Math.round(vidState.selStart.x)));
        const y1 = Math.max(0, Math.min(vidState.h, Math.round(vidState.selStart.y)));
        const x2 = Math.max(0, Math.min(vidState.w, Math.round(lp.x)));
        const y2 = Math.max(0, Math.min(vidState.h, Math.round(lp.y)));
        vidState.selection = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
        renderStage();
      } else if (vidState.tool === 'move' && vidState.pivotDrag) {
        const obj = (kf.objects || []).find(o => o.id === vidState.pivotDrag.objId);
        if (obj) {
          const lp = toKfLocalPt(kf, pt);
          const dx = lp.x - (obj.x || 0), dy = lp.y - (obj.y || 0);
          const rad = (-(obj.rot || 0) * Math.PI) / 180;
          const c = Math.cos(rad), s = Math.sin(rad);
          const rx = dx * c - dy * s, ry = dx * s + dy * c;
          const sc = (obj.scale != null ? obj.scale : 100) / 100 || 1;
          const lx = rx / sc + (obj.px != null ? obj.px : 0.5) * obj.w;
          const ly = ry / sc + (obj.py != null ? obj.py : 0.5) * obj.h;
          setObjPivotKeepVisual(obj, Math.max(-1, Math.min(2, lx / obj.w)), Math.max(-1, Math.min(2, ly / obj.h)));
          renderStage();
        }
      } else if (vidState.tool === 'move' && vidState.moveStart) {
        if (vidState.moveStart.objId) {
          const obj = (kf.objects || []).find(o => o.id === vidState.moveStart.objId);
          if (obj) {
            const lp = toKfLocalPt(kf, pt);
            obj.x = Math.round(vidState.moveStart.ox + (lp.x - vidState.moveStart.pt.x));
            obj.y = Math.round(vidState.moveStart.oy + (lp.y - vidState.moveStart.pt.y));
          }
        } else {
          kf.x = vidState.moveStart.ox + (pt.x - vidState.moveStart.pt.x);
          kf.y = vidState.moveStart.oy + (pt.y - vidState.moveStart.pt.y);
        }
        renderStage();
      } else if (vidState.tool === 'rotate' && vidState.rotStart) {
        if (vidState.rotStart.objId) {
          const obj = (kf.objects || []).find(o => o.id === vidState.rotStart.objId);
          if (obj) {
            const lp = toKfLocalPt(kf, pt);
            const curA = Math.atan2(lp.y - (obj.y || 0), lp.x - (obj.x || 0));
            const deg = ((curA - vidState.rotStart.angle) * 180) / Math.PI;
            obj.rot = Math.round(vidState.rotStart.origRot + deg);
            if ($('vid-kf-rot')) $('vid-kf-rot').value = obj.rot;
          }
        } else {
          const cx = vidState.w / 2 + (kf.x || 0), cy = vidState.h / 2 + (kf.y || 0);
          const curA = Math.atan2(pt.y - cy, pt.x - cx);
          const deg = ((curA - vidState.rotStart.angle) * 180) / Math.PI;
          kf.rot = Math.round(vidState.rotStart.origRot + deg);
          if ($('vid-kf-rot')) $('vid-kf-rot').value = kf.rot;
        }
        renderStage();
      } else if (vidState.artStroke) {
        const events = window.BtBrush ? window.BtBrush.coalesced(e) : [e];
        for (const ev of events) {
          const p2 = ev === e ? pt : toStagePt(ev);
          const lp = toKfLocalPt(kf, ev.shiftKey ? p2 : stabPoint(p2)); // Shift = reto até o real
          const smp = window.BtBrush ? window.BtBrush.sampleEvent(ev, vidState.brushStroke) : null;
          const np = { x: lp.x, y: lp.y, pointerType: smp && smp.pointerType, pressure: smp && smp.pressure };
          if (ev.shiftKey) vidState.artStroke.pts = [vidState.artStroke.start, np];
          else {
            const last = vidState.artStroke.pts[vidState.artStroke.pts.length - 1];
            if (!last || Math.hypot(np.x - last.x, np.y - last.y) >= 1) vidState.artStroke.pts.push(np);
            else vidState.artStroke.pts[vidState.artStroke.pts.length - 1] = np;
          }
        }
        vidState.lastPt = pt;
        drawVidArtStroke(kf);
        renderStage();
      } else if ((vidState.tool === 'line' || VID_GEO_SHAPES.has(vidState.tool) || vidState.tool === 'freeform') && vidState.previewData) {
        kf.ctx.putImageData(vidState.previewData, 0, 0);
        const lp = toKfLocalPt(kf, pt);
        if (vidState.tool === 'freeform') vidState.freePts.push(lp);
        drawVidShape(kf.ctx, vidState.tool, vidState.shapeStart, lp, vidState.freePts);
        renderStage();
      } else if (vidState.lastPt) {
        // Eventos coalescidos: cada subponto da caneta entra com a própria pressão.
        const events = window.BtBrush ? window.BtBrush.coalesced(e) : [e];
        let from = vidState.stabLast || vidState.lastPt;
        for (const ev of events) {
          const p2 = ev === e ? pt : toStagePt(ev);
          const sample = window.BtBrush ? window.BtBrush.sampleEvent(ev, vidState.brushStroke) : null;
          vidState._stabSample = sample;
          const sp2 = stabPoint(p2);
          const steps = Math.max(1, Math.ceil(Math.hypot(sp2.x - from.x, sp2.y - from.y)));
          for (let s = 1; s <= steps; s++) {
            const ix = from.x + ((sp2.x - from.x) * s) / steps;
            const iy = from.y + ((sp2.y - from.y) * s) / steps;
            stampOnKf(kf, ix, iy, sample);
          }
          from = sp2;
        }
        vidState.stabLast = from;
        vidState.lastPt = pt;
        renderStage();
      }
    });
    stage.addEventListener('pointercancel', cancelTouchStroke);
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && vidState.artStroke) { ev.preventDefault(); cancelVidArtStroke(); }
    });
    window.addEventListener('pointerup', () => {
      if (vidState.artStroke) { // soltar grava: o traço já está no keyframe
        const lA = vidState.layers[vidState.activeLayer];
        const kfA = lA && lA.keyframes[vidState.curFrame];
        if (kfA && vidState.lastPt) { // compensação até o ponto real
          stabFinish(vidState.lastPt).forEach(q => {
            const lq = toKfLocalPt(kfA, q);
            const lastQ = vidState.artStroke.pts[vidState.artStroke.pts.length - 1];
            if (!lastQ || Math.hypot(lq.x - lastQ.x, lq.y - lastQ.y) >= 1) vidState.artStroke.pts.push(lq);
          });
          drawVidArtStroke(kfA);
        } else stabFinish(null);
        vidState.artStroke = null;
        vidState.stabLast = null;
        vidState.previewData = null;
        vidState.drawing = false;
        vidState.brushStroke = null;
        renderStage();
        return;
      }
      if (vidState.sym.dragging) { vidState.sym.dragging = false; vidState.drawing = false; renderStage(); return; }
      if (vidState.rotStart && !vidState.rotStart.objId) {
        const l = vidState.layers[vidState.activeLayer];
        const kf = l && l.keyframes[vidState.curFrame];
        const mode = $('vid-rot-target')?.value || 'object';
        if (mode === 'object' && kf && bakeKfRotationToCanvas(kf)) renderStage();
      }
      if (vidState.tool === 'select' && vidState.selStart) {
        if (vidState.selection && (vidState.selection.w < 2 || vidState.selection.h < 2)) {
          vidState.selection = null;
          vidState.selInverted = false;
        }
        vidState.selStart = null;
        renderStage();
      }
      // Compensação do estabilizador no mesmo undo do traço.
      if (vidState.drawing && vidState.brushStroke && vidState.stabLast && vidState.lastPt &&
          ['pencil', 'brush', 'eraser', 'spray', 'clone'].includes(vidState.tool)) {
        const lF = vidState.layers[vidState.activeLayer];
        const kfF = lF && lF.keyframes[vidState.curFrame];
        const fin = stabFinish(vidState.lastPt);
        if (kfF && fin.length) {
          let fromF = vidState.stabLast;
          fin.forEach(q => {
            const steps = Math.max(1, Math.ceil(Math.hypot(q.x - fromF.x, q.y - fromF.y)));
            for (let si = 1; si <= steps; si++) {
              stampOnKf(kfF, fromF.x + (q.x - fromF.x) * si / steps, fromF.y + (q.y - fromF.y) * si / steps, vidState._stabSample);
            }
            fromF = q;
          });
          renderStage();
        }
      } else if (vidState.brushStroke) stabFinish(null);
      vidState.drawing = false;
      vidState.cloneJob = null;
      vidState.brushStroke = null;
      vidState.stabLast = null;
      vidState.stabPreview = null;
      vidState.g3dDrag = null;
      vidState.moveStart = null;
      vidState.rotStart = null;
      vidState.pivotDrag = null;
      vidState.rigDrag = null;
      vidState.previewData = null;
      vidState.shapeStart = null;
      vidState.freePts = [];
    });
    stage.addEventListener('dblclick', () => {
      if (vidState.tool === 'text' && (vidState.layers[vidState.activeLayer] || {}).textData) { window.vidEditTextLayer(); return; }
      if (vidState.tool === 'polygon' && vidState.polyPts.length >= 3) {
        const l = vidState.layers[vidState.activeLayer];
        const kf = l && l.keyframes[vidState.curFrame];
        if (kf && vidState.previewData) kf.ctx.putImageData(vidState.previewData, 0, 0);
        if (kf) drawVidShape(kf.ctx, 'polygon', null, { closed: true }, vidState.polyPts);
        vidState.polyPts = []; vidState.previewData = null;
        renderStage();
      }
    });
    stage.addEventListener('contextmenu', e => {
      if (!window.EdGuide3D) return;
      e.preventDefault();
      const pt = toStagePt(e);
      const glIdx = vidState.layers.findIndex(x => x.isGuide3D);
      const gl = glIdx >= 0 ? vidState.layers[glIdx] : null;
      const kNum = gl ? getActiveKfNum(gl, vidState.curFrame) : null;
      const gkf = (gl && kNum != null) ? gl.keyframes[kNum] : null;
      const sc = gkf && gkf.guide3d;
      const items = window.EdGuide3D.buildCtxItems(sc, pt.x, pt.y, {
        openGuide: () => {
          if (glIdx >= 0) {
            const cur = vidState.layers[vidState.activeLayer];
            if (cur && !cur.isGuide3D) vidState.lastNormalLayer = vidState.activeLayer;
            gl.visible = true;
            vidState.activeLayer = glIdx;
            renderTimeline();
            renderStage();
          }
        },
        toggleGuideVisible: gl ? () => { gl.visible = !gl.visible; renderTimeline(); renderStage(); } : null,
        render: () => renderStage(),
        commonItems: [
          { label: '↶ Desfazer', action: () => window.vidUndo && vidUndo() },
          { label: '↷ Refazer', action: () => window.vidRedo && vidRedo() },
          { label: '◆ +Keyframe aqui (F6)', action: () => window.vidInsertKeyframe && vidInsertKeyframe() },
          { label: '✨ Alternar Tween', action: () => window.vidToggleTween && vidToggleTween() },
          { label: '⇄ Inverter Seleção (Ctrl+Shift+I)', action: () => window.vidInvertSelection && vidInvertSelection() },
        ],
      });
      window.EdGuide3D.showCtxMenu(e.clientX, e.clientY, items);
    });
    window.addEventListener('keydown', e => {
      const editorsView = $('view-editors');
      const pane = $('ed-pane-video');
      if (!editorsView || !editorsView.classList.contains('active') || !pane || pane.style.display === 'none' || pane.offsetParent === null) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === 'F6') { e.preventDefault(); window.vidInsertKeyframe(); }
      if (e.code === 'Space') { e.preventDefault(); window.vidTogglePlay(); }
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); window.vidUndo(); }
      if ((e.ctrlKey && e.key.toLowerCase() === 'y') || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z')) { e.preventDefault(); window.vidRedo(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'c') { e.preventDefault(); window.vidCopySelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'x') { e.preventDefault(); window.vidCutSelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'v') { e.preventDefault(); window.vidPasteSelection(); }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); window.vidInvertSelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        vidState.allSelected = true;
        vidState.selection = { x: 0, y: 0, w: vidState.w, h: vidState.h };
        vidState.selInverted = false;
        renderStage();
        if (window.setStatus) setStatus('Tudo selecionado na canvas do Keyframe atual (Delete ou Backspace para apagar).');
      }
      if (e.key === 'Escape') {
        vidState.allSelected = false;
        vidState.selection = null;
        vidState.selInverted = false;
        hideVidCtxMenu();
        renderStage();
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const l = vidState.layers[vidState.activeLayer];
        const kf = l && l.keyframes[vidState.curFrame];
        if (vidState.allSelected && kf && !isTrackLocked(l)) {
          pushVidUndo(kf);
          kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
          kf.usedAssets = [];
          vidState.allSelected = false;
          vidState.selection = null;
          vidState.selInverted = false;
          renderStage();
        } else if (vidState.selection && vidState.selection.w > 0 && vidState.selection.h > 0 && kf && kf.ctx && !isTrackLocked(l)) {
          pushVidUndo(kf);
          const s = vidState.selection;
          if (vidState.selInverted) {
            kf.ctx.save();
            kf.ctx.beginPath();
            kf.ctx.rect(0, 0, vidState.w, vidState.h);
            kf.ctx.rect(s.x, s.y, s.w, s.h);
            kf.ctx.clip('evenodd');
            kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
            kf.ctx.restore();
          } else {
            kf.ctx.clearRect(s.x, s.y, s.w, s.h);
          }
          vidState.selection = null;
          vidState.selInverted = false;
          renderStage();
        } else if (vidState.selectedClip) {
          window.vidDeleteSelectedClip();
        } else if (getSelectedFrameRange().count > 1 && !isTrackLocked(l)) {
          window.vidDeleteFramesAtSel();
        } else if (kf && !isTrackLocked(l)) {
          pushVidUndo(kf);
          kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
          kf.usedAssets = [];
          renderStage();
        }
      }
      if (e.key === 'Enter' && vidState.tool === 'polygon' && vidState.polyPts.length >= 3) {
        e.preventDefault();
        stage.dispatchEvent(new Event('dblclick'));
      }
    });
  }

  window.vidOpenRigWizard = function (opts) {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || !window.VidRig2D) return;
    if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
    window.VidRig2D.openWizard({
      w: vidState.w,
      h: vidState.h,
      getActiveLayer: () => vidState.layers[vidState.activeLayer],
      getActiveKeyframe: () => {
        const al = vidState.layers[vidState.activeLayer];
        return al ? al.keyframes[vidState.curFrame] : null;
      },
      getOtherLayerBones: () => {
        const curL = vidState.layers[vidState.activeLayer];
        const out = [];
        vidState.layers.forEach(ol => {
          if (ol === curL || !ol.rig || !ol.rig.enabled) return;
          (ol.rig.bones || []).forEach(b => out.push({ layerId: ol.id, layerName: ol.name, boneId: b.id, boneName: b.name }));
        });
        return out;
      },
      previewRig: (rig) => {
        const al = vidState.layers[vidState.activeLayer];
        if (!al || isTrackLocked(al)) return;
        al.rig = JSON.parse(JSON.stringify(rig));
        Object.values(al.keyframes).forEach(k => {
          if (!k.rigPose) k.rigPose = window.VidRig2D.createDefaultPose(al.rig);
        });
        renderStage();
      },
      applyRig: (rig, parentLink) => {
        const al = vidState.layers[vidState.activeLayer];
        if (!al || isTrackLocked(al)) return;
        al.rig = rig;
        al.parentLink = parentLink || null;
        Object.values(al.keyframes).forEach(k => {
          if (!k.rigPose) k.rigPose = window.VidRig2D.createDefaultPose(rig);
        });
        window.vidSetTool('rig');
        renderAssetsList();
        renderStage();
        if (window.setStatus) setStatus('Rig 2D aplicado! Arraste as juntas no palco (segure Shift para girar apenas 1 osso).');
      },
      removeRig: () => {
        const al = vidState.layers[vidState.activeLayer];
        if (!al || isTrackLocked(al)) return;
        al.rig = null;
        renderAssetsList();
        renderStage();
        if (window.setStatus) setStatus('Rig 2D removido da camada.');
      },
    }, opts);
  };

  window.vidSetMorphMode = async function (modeVal) {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const k1Num = getActiveKfNum(l, vidState.curFrame);
    const kf1 = k1Num != null ? l.keyframes[k1Num] : null;
    if (!kf1 || !kf1.morph || kf1.morph === 'none') return;
    kf1.morph = modeVal || 'vector';
    if ((kf1.morph === 'vector' || kf1.morph === 'textured') && (!kf1.morphData || !kf1.morphData.pairs || !kf1.morphData.pairs.length)) {
      const k2Num = getNextKfNum(l, k1Num);
      const kf2 = k2Num != null ? l.keyframes[k2Num] : null;
      if (kf2 && window.VidMorph) {
        try { kf1.morphData = await window.VidMorph.computeVectorMorph(kf1, kf2, kf1.morph); } catch (e) {}
      }
    }
    if (kf1.morphData) kf1.morphData.mode = kf1.morph;
    renderTimeline();
    renderStage();
  };

  window.vidToggleMorph = async function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
    const k1Num = getActiveKfNum(l, vidState.curFrame);
    const kf1 = k1Num != null ? l.keyframes[k1Num] : null;
    if (!kf1) return;
    pushVidUndo(kf1);

    if (kf1.morph && kf1.morph !== 'none') {
      kf1.morph = 'none';
      kf1.morphData = null;
      renderTimeline();
      renderStage();
      if (window.setStatus) setStatus('Morph desativado neste keyframe.');
      return;
    }

    const wantedMode = $('vid-morph-mode')?.value || 'vector';
    const k2Num = getNextKfNum(l, k1Num);
    const kf2 = k2Num != null ? l.keyframes[k2Num] : null;
    if (!kf2 || wantedMode === 'simple') {
      kf1.morph = wantedMode === 'simple' ? 'simple' : 'simple';
      kf1.tween = true;
      renderTimeline();
      renderStage();
      if (window.setStatus) setStatus(kf2 ? 'Morph simples (crossfade) ativado.' : 'Morph ativado (adicione um próximo Keyframe para interpolar).');
      return;
    }

    kf1.tween = true;
    if (window.VidMorph) {
      const ac = new AbortController();
      try {
        if (window.setStatus) setStatus('Vetorizando keyframes para Morph...');
        if (window.showLoading) showLoading('Calculando Morph...', 15, 'Preparando proxy leve...', () => ac.abort());
        const md = await window.VidMorph.computeVectorMorph(kf1, kf2, wantedMode, {
          signal: ac.signal,
          onProgress: (pct, sub) => { if (window.showLoading) showLoading('Calculando Morph...', pct, sub, () => ac.abort()); },
        });
        kf1.morph = md.mode;
        kf1.morphData = md;
        if (window.setStatus) setStatus(md.mode === 'simple' ? 'Morph simples ativado (sem formas vetoriais detectadas).' : `Morph ${md.mode === 'textured' ? 'Textura + Silhueta' : 'Vetorial'} pronto (${md.pairs.length} formas)!`);
      } catch (e) {
        if (e && e.name === 'AbortError') {
          kf1.morph = 'none';
          kf1.morphData = null;
          if (window.setStatus) setStatus('Morph cancelado.');
        } else {
          kf1.morph = 'simple';
          kf1.morphData = { mode: 'simple', pairs: [] };
          if (window.setStatus) setStatus('Morph simples ativado (fallback offline).');
        }
      } finally {
        if (window.hideLoading) hideLoading();
      }
    } else {
      kf1.morph = 'simple';
    }
    renderTimeline();
    renderStage();
  };

  window.vidRigToSpritesheet = function () {
    const visLayers = vidState.layers.filter(x => x.visible);
    const layersToRender = visLayers.length ? visLayers : vidState.layers;
    if (!layersToRender.length) return;
    let maxKf = 1;
    layersToRender.forEach(ly => {
      const keys = Object.keys(ly.keyframes).map(Number);
      if (keys.length) maxKf = Math.max(maxKf, ...keys);
      vtuberEntries(ly).forEach(e => {
        maxKf = Math.max(maxKf, e.frame + e.vtuber.holdFrames +
                         e.vtuber.transitionFrames - 1);
      });
    });
    const maxF = maxKf > 1 ? Math.min(vidState.totalFrames, maxKf) : Math.min(vidState.totalFrames, 12);
    const frameCount = Math.max(1, maxF);
    const cols = Math.min(8, frameCount);
    const rows = Math.ceil(frameCount / cols);
    const cellW = vidState.w, cellH = vidState.h;

    const sheet = document.createElement('canvas');
    sheet.width = cols * cellW;
    sheet.height = rows * cellH;
    const sctx = sheet.getContext('2d');

    const prevExport = vidState.exporting;
    const prevCur = vidState.curFrame;
    vidState.exporting = true;
    const rects = [];
    for (let f = 1; f <= frameCount; f++) {
      vidState.curFrame = f;
      const idx = f - 1;
      const gx = (idx % cols) * cellW;
      const gy = Math.floor(idx / cols) * cellH;
      sctx.save();
      sctx.translate(gx, gy);
      sctx.beginPath();
      sctx.rect(0, 0, cellW, cellH);
      sctx.clip();
      layersToRender.forEach(ly => {
        const rs = getRenderStateForFrame(ly, f);
        if (rs) {
          drawLayerTransformed(sctx, rs, (ly.opacity != null ? ly.opacity : 100) / 100, ly.blend || 'source-over');
        }
      });
      sctx.restore();
      rects.push({ x: gx, y: gy, w: cellW, h: cellH });
    }
    vidState.curFrame = prevCur;
    vidState.exporting = prevExport;

    const dataUrl = sheet.toDataURL('image/png');
    if (window.edLoadImageUrl) {
      if (window.edSwitchSubtab) window.edSwitchSubtab('imagem');
      window.edLoadImageUrl(dataUrl, 'rig_spritesheet');
      setTimeout(() => {
        if (window.ssOpen) window.ssOpen();
        if (window.ssClearFrames) window.ssClearFrames();
        if (window.ssAddManualFrame) rects.forEach(r => window.ssAddManualFrame(r));
        if (window.setStatus) setStatus(`Spritesheet gerado com ${rects.length} frames (${layersToRender.length} camada(s) visíveis)!`);
      }, 150);
    }
  };

  window.vidOpenImageUrl = function (url, name) {
    if (!vidState.inited) window.vidInitOnce();
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      const c = document.createElement('canvas');
      c.width = im.naturalWidth; c.height = im.naturalHeight;
      c.getContext('2d').drawImage(im, 0, 0);
      const du = c.toDataURL('image/png');
      addAssetItem(name || 'imagem', du);
      const asset = vidState.assets.find(x => x.data_url === du);
      if (asset) window.vidInsertAssetIntoKf(asset.id);
    };
    im.src = url;
  };

  window.vidInitOnce = function () {
    if (vidState.inited) { renderTimeline(); renderStage(); return; }
    vidState.inited = true;
    const l1 = { id: 'l1', name: 'Camada 1', visible: true, keyframes: {} };
    l1.keyframes[1] = makeKfCanvas();
    vidState.layers = [l1];
    vidBuildPalette();
    bindStageEvents();
    renderAssetsList();
    renderTimeline();
    renderStage();
    vidSetTool(vidState.tool || 'pencil');
  };

  window.vidToggleLoopArea = function () {
    vidState.loopArea.enabled = !vidState.loopArea.enabled;
    window.vidSetLoopBounds();
    if ($('vid-loop-btn')) $('vid-loop-btn').classList.toggle('on', vidState.loopArea.enabled);
    if (window.setStatus) setStatus(vidState.loopArea.enabled ? `Loop de trecho ativo: frames ${vidState.loopArea.inFrame}–${vidState.loopArea.outFrame}.` : 'Loop de trecho desativado.');
  };

  window.vidSetLoopBounds = function () {
    let i = Math.max(1, Math.min(vidState.totalFrames, parseInt($('vid-loop-in')?.value || '1', 10) || 1));
    let o = Math.max(i, Math.min(vidState.totalFrames, parseInt($('vid-loop-out')?.value || String(vidState.totalFrames), 10) || vidState.totalFrames));
    vidState.loopArea.inFrame = i;
    vidState.loopArea.outFrame = o;
    if ($('vid-loop-in')) $('vid-loop-in').value = String(i);
    if ($('vid-loop-out')) $('vid-loop-out').value = String(o);
  };

  window.vidOpenCamModal = function () {
    const ov = $('vid-cam-overlay');
    if (!ov) return;
    const cam = getCamForFrame(vidState.curFrame);
    if ($('vid-cam-frame-lbl')) $('vid-cam-frame-lbl').textContent = String(vidState.curFrame);
    if ($('vid-cam-x')) $('vid-cam-x').value = Math.round(cam.x || 0);
    if ($('vid-cam-y')) $('vid-cam-y').value = Math.round(cam.y || 0);
    if ($('vid-cam-zoom')) $('vid-cam-zoom').value = Math.round(cam.zoom != null ? cam.zoom : 100);
    if ($('vid-cam-rot')) $('vid-cam-rot').value = Math.round(cam.rot || 0);
    ov.style.display = 'flex';
  };

  window.vidPreviewCamProp = function () {
    vidState._previewCam = {
      x: Number($('vid-cam-x')?.value || 0),
      y: Number($('vid-cam-y')?.value || 0),
      zoom: Math.max(20, Math.min(400, Number($('vid-cam-zoom')?.value || 100))),
      rot: Number($('vid-cam-rot')?.value || 0),
    };
    renderStage();
  };

  window.vidSaveCamKf = function () {
    vidState.camKfs[vidState.curFrame] = {
      x: Number($('vid-cam-x')?.value || 0),
      y: Number($('vid-cam-y')?.value || 0),
      zoom: Math.max(20, Math.min(400, Number($('vid-cam-zoom')?.value || 100))),
      rot: Number($('vid-cam-rot')?.value || 0),
    };
    vidState._previewCam = null;
    if ($('vid-cam-overlay')) $('vid-cam-overlay').style.display = 'none';
    renderStage();
    if (window.setStatus) setStatus(`Keyframe de Câmera 2D salvo no frame ${vidState.curFrame}.`);
  };

  window.vidDeleteCamKf = function () {
    delete vidState.camKfs[vidState.curFrame];
    vidState._previewCam = null;
    if ($('vid-cam-overlay')) $('vid-cam-overlay').style.display = 'none';
    renderStage();
    if (window.setStatus) setStatus(`Keyframe de Câmera 2D removido do frame ${vidState.curFrame}.`);
  };

  window.vidResetCamFrame = function () {
    if ($('vid-cam-x')) $('vid-cam-x').value = '0';
    if ($('vid-cam-y')) $('vid-cam-y').value = '0';
    if ($('vid-cam-zoom')) $('vid-cam-zoom').value = '100';
    if ($('vid-cam-rot')) $('vid-cam-rot').value = '0';
    window.vidPreviewCamProp();
  };

  window.vidOpenTextModal = function () {
    const ov = $('vid-text-overlay');
    if (!ov) return;
    ov.style.display = 'flex';
    setTimeout(() => { const tv = $('vid-txt-val'); if (tv) { tv.focus(); tv.select(); } }, 20);
  };

  window.vidCommitTextObj = function () {
    const ov = $('vid-text-overlay');
    if (ov) ov.style.display = 'none';
    const txt = ($('vid-txt-val')?.value || '').trim();
    if (!txt) return;
    const l = vidState.layers[vidState.activeLayer];
    if (!l || isTrackLocked(l)) return;
    const kf = l.keyframes[vidState.curFrame] || ensureKfAt(l, vidState.curFrame);
    pushVidUndo(l, vidState.curFrame);
    const font = $('vid-txt-font')?.value || 'Arial';
    const sz = Math.max(8, Math.min(240, parseInt($('vid-txt-size')?.value || '36', 10) || 36));
    const bold = $('vid-txt-bold')?.checked ? 'bold ' : '';
    const col = $('vid-txt-color')?.value || '#111111';
    const bgOn = !!$('vid-txt-bg-on')?.checked;
    const bgCol = $('vid-txt-bg')?.value || '#ffffff';
    const lines = txt.split('\n');
    const tmp = document.createElement('canvas');
    const tctx = tmp.getContext('2d');
    const fontStr = `${bold}${sz}px "${font}", sans-serif`;
    tctx.font = fontStr;
    const pad = bgOn ? 14 : 6;
    const maxW = Math.max(20, Math.ceil(Math.max(...lines.map(ln => tctx.measureText(ln).width))));
    const lineH = Math.round(sz * 1.25);
    tmp.width = maxW + pad * 2;
    tmp.height = lines.length * lineH + pad * 2;
    if (bgOn) {
      tctx.fillStyle = bgCol;
      tctx.fillRect(0, 0, tmp.width, tmp.height);
    }
    tctx.font = fontStr;
    tctx.fillStyle = col;
    tctx.textBaseline = 'top';
    lines.forEach((ln, idx) => tctx.fillText(ln, pad, pad + idx * lineH));
    const obj = {
      id: 'obj_' + Math.random().toString(36).slice(2, 9),
      name: 'Texto: ' + txt.slice(0, 14),
      canvas: tmp,
      x: Math.round((vidState.w - tmp.width) / 2),
      y: Math.round((vidState.h - tmp.height) / 2),
      px: 0.5,
      py: 0.5,
      scale: 100,
      rot: 0,
      opacity: 100,
    };
    kf.objects = kf.objects || [];
    kf.objects.push(obj);
    vidState.selectedObjId = obj.id;
    syncKfPropsInputs();
    renderTimeline();
    renderStage();
    if (window.setStatus) setStatus('Texto adicionado como objeto animável no keyframe.');
  };

  function encodeGif89a(framesRgba, w, h, delayCs) {
    const out = [];
    const pushStr = s => { for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); };
    const push16 = v => { out.push(v & 0xff, (v >> 8) & 0xff); };
    // 6x6x6 color cube (216) + 40 grayscale = 256 colors
    const pal = [];
    for (let r = 0; r < 6; r++) for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++) {
      pal.push([r * 51, g * 51, b * 51]);
    }
    for (let i = 0; i < 40; i++) {
      const v = Math.round((i / 39) * 255);
      pal.push([v, v, v]);
    }
    pushStr('GIF89a');
    push16(w); push16(h);
    out.push(0xf7, 0x00, 0x00); // GCT flag + 8-bit color
    pal.forEach(([r, g, b]) => out.push(r, g, b));
    // Netscape loop extension
    out.push(0x21, 0xff, 0x0b);
    pushStr('NETSCAPE2.0');
    out.push(0x03, 0x01, 0x00, 0x00, 0x00);

    const quantize = rgba => {
      const idx = new Uint8Array(w * h);
      for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
        const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
        const ri = Math.round(r / 51), gi = Math.round(g / 51), bi = Math.round(b / 51);
        idx[p] = ri * 36 + gi * 6 + bi;
      }
      return idx;
    };

    const lzwEncode = pixels => {
      const minCodeSize = 8;
      const clearCode = 1 << minCodeSize;
      const eoiCode = clearCode + 1;
      const bytes = [];
      let curByte = 0, curBits = 0;
      let codeSize = minCodeSize + 1;
      let nextCode = eoiCode + 1;
      let dict = new Map();
      const emit = code => {
        curByte |= (code << curBits);
        curBits += codeSize;
        while (curBits >= 8) {
          bytes.push(curByte & 0xff);
          curByte >>= 8;
          curBits -= 8;
        }
      };
      const reset = () => {
        dict = new Map();
        codeSize = minCodeSize + 1;
        nextCode = eoiCode + 1;
      };
      emit(clearCode);
      let prefix = pixels[0];
      for (let i = 1; i < pixels.length; i++) {
        const k = pixels[i];
        const key = (prefix << 8) | k;
        if (dict.has(key)) {
          prefix = dict.get(key);
        } else {
          emit(prefix);
          if (nextCode < 4096) {
            dict.set(key, nextCode++);
            if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
          } else {
            emit(clearCode);
            reset();
          }
          prefix = k;
        }
      }
      emit(prefix);
      emit(eoiCode);
      if (curBits > 0) bytes.push(curByte & 0xff);
      return bytes;
    };

    framesRgba.forEach(rgba => {
      out.push(0x21, 0xf9, 0x04, 0x04);
      push16(delayCs);
      out.push(0x00, 0x00);
      out.push(0x2c);
      push16(0); push16(0); push16(w); push16(h);
      out.push(0x00, 0x08);
      const lzw = lzwEncode(quantize(rgba));
      for (let i = 0; i < lzw.length; i += 255) {
        const sz = Math.min(255, lzw.length - i);
        out.push(sz);
        for (let j = 0; j < sz; j++) out.push(lzw[i + j]);
      }
      out.push(0x00);
    });
    out.push(0x3b);
    return new Blob([new Uint8Array(out)], { type: 'image/gif' });
  }

  window.vidExportGif = async function () {
    const stage = $('vid-stage');
    if (!stage) return;
    if (vidState.playing) window.vidTogglePlay();
    const prevFrame = vidState.curFrame;
    const loopOn = vidState.loopArea && vidState.loopArea.enabled;
    const fStart = loopOn ? Math.max(1, vidState.loopArea.inFrame || 1) : 1;
    const fEnd = loopOn ? Math.min(vidState.totalFrames, vidState.loopArea.outFrame || vidState.totalFrames) : vidState.totalFrames;
    const total = Math.max(1, fEnd - fStart + 1);
    const scale = Math.min(1, 640 / Math.max(vidState.w, vidState.h));
    const gw = Math.max(16, Math.round(vidState.w * scale));
    const gh = Math.max(16, Math.round(vidState.h * scale));
    const off = document.createElement('canvas');
    off.width = gw; off.height = gh;
    const octx = off.getContext('2d', { willReadFrequently: true });
    const frames = [];
    vidState.exporting = true;
    if (window.showLoading) showLoading('Gerando GIF animado...', 10, `${total} frames (${gw}×${gh})`);
    for (let f = fStart; f <= fEnd; f++) {
      vidState.curFrame = f;
      renderStage(true);
      octx.clearRect(0, 0, gw, gh);
      octx.drawImage(stage, 0, 0, gw, gh);
      frames.push(octx.getImageData(0, 0, gw, gh).data);
      if (window.showLoading) showLoading('Codificando GIF...', Math.round(((f - fStart + 1) / total) * 85), `Frame ${f}/${fEnd}`);
      await new Promise(r => setTimeout(r, 0));
    }
    vidState.exporting = false;
    vidState.curFrame = prevFrame;
    renderStage();
    const delayCs = Math.max(2, Math.round(100 / Math.max(1, vidState.fps)));
    const blob = encodeGif89a(frames, gw, gh, delayCs);
    if (window.hideLoading) hideLoading();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'animacao.gif';
    a.click();
    if (window.setStatus) setStatus(`GIF exportado (${gw}×${gh}, ${total} frames).`);
  };

  window.vidInvertSelection = function () {
    if (vidState.allSelected) {
      vidState.allSelected = false;
      vidState.selection = null;
      vidState.selInverted = false;
      renderStage();
      if (window.setStatus) setStatus('Seleção desmarcada.');
      return;
    }
    if (!vidState.selection || vidState.selection.w <= 0 || vidState.selection.h <= 0) {
      if (window.setStatus) setStatus('Faça uma seleção (⬚) no palco primeiro para inverter.');
      return;
    }
    vidState.selInverted = !vidState.selInverted;
    renderStage();
    if (window.setStatus) setStatus(vidState.selInverted ? 'Seleção invertida (área externa selecionada).' : 'Seleção normal restaurada.');
  };

  window.vidCopySelection = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || l.isGuide3D) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    const kf = kNum != null ? l.keyframes[kNum] : null;
    if (!kf) return;
    const selObj = getSelectedObj(kf);
    let srcCanvas = null;
    if (vidState.selection && vidState.selection.w > 0 && vidState.selection.h > 0 && kf.canvas) {
      const s = vidState.selection;
      const tmp = document.createElement('canvas');
      if (vidState.selInverted) {
        tmp.width = vidState.w; tmp.height = vidState.h;
        const tctx = tmp.getContext('2d');
        tctx.save();
        tctx.beginPath();
        tctx.rect(0, 0, vidState.w, vidState.h);
        tctx.rect(s.x, s.y, s.w, s.h);
        tctx.clip('evenodd');
        tctx.drawImage(kf.canvas, 0, 0);
        tctx.restore();
      } else {
        tmp.width = s.w; tmp.height = s.h;
        tmp.getContext('2d').drawImage(kf.canvas, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
      }
      srcCanvas = tmp;
    } else if (selObj && selObj.canvas) {
      srcCanvas = selObj.canvas;
    } else if (kf.canvas) {
      const trimmed = trimCanvasToObject(kf.canvas, 'Copia');
      srcCanvas = trimmed ? trimmed.canvas : kf.canvas;
    }
    if (!srcCanvas) return;
    const du = srcCanvas.toDataURL('image/png');
    window.btSharedClipboard = { kind: 'image', dataUrl: du, width: srcCanvas.width, height: srcCanvas.height, ts: Date.now() };
    if (window.setStatus) setStatus(`Copiado ${srcCanvas.width}×${srcCanvas.height}px para área de transferência (Ctrl+C).`);
  };

  window.vidCutSelection = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || l.isGuide3D || isTrackLocked(l)) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    const kf = kNum != null ? l.keyframes[kNum] : null;
    if (!kf) return;
    window.vidCopySelection();
    pushVidUndo(kf);
    const selObj = getSelectedObj(kf);
    if (vidState.selection && vidState.selection.w > 0 && vidState.selection.h > 0 && kf.ctx) {
      const s = vidState.selection;
      if (vidState.selInverted) {
        kf.ctx.save();
        kf.ctx.beginPath();
        kf.ctx.rect(0, 0, vidState.w, vidState.h);
        kf.ctx.rect(s.x, s.y, s.w, s.h);
        kf.ctx.clip('evenodd');
        kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
        kf.ctx.restore();
      } else {
        kf.ctx.clearRect(s.x, s.y, s.w, s.h);
      }
      vidState.selection = null;
      vidState.selInverted = false;
    } else if (selObj && Array.isArray(kf.objects)) {
      kf.objects = kf.objects.filter(o => o.id !== selObj.id);
      vidState.selectedObjId = null;
      syncKfPropsInputs();
    } else if (kf.canvas) {
      kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
    }
    renderStage();
  };

  window.vidPasteSelection = async function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || l.isGuide3D || isTrackLocked(l)) return;
    const pasteDataUrl = du => {
      const im = new Image();
      im.onload = () => {
        const kf = l.keyframes[vidState.curFrame] || ensureKfAt(l, vidState.curFrame);
        pushVidUndo(kf);
        const c = document.createElement('canvas');
        c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext('2d').drawImage(im, 0, 0);
        const obj = {
          id: 'obj_' + Math.random().toString(36).slice(2, 9),
          name: 'Colado ' + ((kf.objects ? kf.objects.length : 0) + 1),
          canvas: c,
          x: Math.round((vidState.w - c.width) / 2),
          y: Math.round((vidState.h - c.height) / 2),
          px: 0.5,
          py: 0.5,
          scale: 100,
          rot: 0,
          opacity: 100,
        };
        kf.objects = kf.objects || [];
        kf.objects.push(obj);
        vidState.selectedObjId = obj.id;
        syncKfPropsInputs();
        renderTimeline();
        renderStage();
        if (window.setStatus) setStatus(`Colado como objeto selecionável (${c.width}×${c.height}px).`);
      };
      im.src = du;
    };
    const shared = window.btSharedClipboard;
    if (shared && shared.kind === 'image' && shared.dataUrl) {
      pasteDataUrl(shared.dataUrl);
      return;
    }
    if (navigator.clipboard && navigator.clipboard.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find(t => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const r = new FileReader();
            r.onload = () => pasteDataUrl(r.result);
            r.readAsDataURL(blob);
            return;
          }
        }
      } catch (e) { /* ignore */ }
    }
    if (window.setStatus) setStatus('Nenhuma imagem na área de transferência.');
  };

  // ---------- Zoom do palco (mesmo padrão do Editor de Imagens) ----------
  // zoom = null: ajusta ao espaço (como antes); número: escala fixa com rolagem.
  vidState.zoom = null;
  function vidCurZoom() {
    const s = $('vid-stage');
    const r = s && s.getBoundingClientRect();
    return vidState.zoom != null ? vidState.zoom : (r && r.width ? r.width / vidState.w : 1);
  }
  function vidSyncZoomLbl() {
    const zl = $('vid-zoom-lbl');
    if (zl && document.activeElement !== zl) zl.value = Math.round(vidCurZoom() * 100) + '%';
  }
  function vidApplyZoom() {
    const s = $('vid-stage');
    const area = s && s.closest('.vid-stage-area');
    if (!s) return;
    const z = vidState.zoom;
    if (area) area.classList.toggle('vid-zoomed', z != null);
    if (z == null) {
      s.style.width = ''; s.style.height = ''; s.style.maxWidth = ''; s.style.maxHeight = '';
    } else {
      s.style.maxWidth = 'none'; s.style.maxHeight = 'none';
      s.style.width = Math.max(1, Math.round(vidState.w * z)) + 'px';
      s.style.height = Math.max(1, Math.round(vidState.h * z)) + 'px';
    }
    vidSyncZoomLbl();
  }
  // ax/ay: ponto da tela (clientX/Y) que fica parado durante o zoom
  window.vidSetZoom = function (z, ax, ay) {
    const s = $('vid-stage');
    const area = s && s.closest('.vid-stage-area');
    if (!s || !area) return;
    const cur = vidCurZoom();
    const nz = Math.max(0.1, Math.min(32, z));
    const b = s.getBoundingClientRect();
    const ar = area.getBoundingClientRect();
    const tx = ax != null ? ax : ar.left + ar.width / 2;
    const ty = ay != null ? ay : ar.top + ar.height / 2;
    const px = Math.max(0, Math.min(vidState.w, (tx - b.left) / cur));
    const py = Math.max(0, Math.min(vidState.h, (ty - b.top) / cur));
    vidState.zoom = nz;
    vidApplyZoom();
    const a = s.getBoundingClientRect();
    area.scrollLeft += (a.left + px * nz) - tx;
    area.scrollTop += (a.top + py * nz) - ty;
    vidSyncZoomLbl();
  };
  window.vidZoomBy = function (f, ax, ay) { window.vidSetZoom(vidCurZoom() * f, ax, ay); };
  window.vidFitView = function () { vidState.zoom = null; vidApplyZoom(); };
  window.vidSetZoomPct = function (v, inp) {
    if (inp && inp.dataset.cancel) { delete inp.dataset.cancel; vidSyncZoomLbl(); return; }
    const n = parseFloat(String(v).replace(',', '.').replace(/[^\d.]/g, ''));
    if (!(n > 0)) { vidSyncZoomLbl(); return; }
    window.vidSetZoom(n / 100);
    if (inp) inp.value = Math.round(vidCurZoom() * 100) + '%';
  };
  (function vidInitZoom() {
    const s = $('vid-stage');
    if (!s) { setTimeout(vidInitZoom, 500); return; }
    const area = s.closest('.vid-stage-area');
    s.addEventListener('wheel', e => {
      e.preventDefault();
      window.vidZoomBy(e.deltaY < 0 ? 1.15 : 0.87, e.clientX, e.clientY);
    }, { passive: false });
    // botão do meio arrasta (rolagem) quando o palco está ampliado
    if (area) {
      area.addEventListener('pointerdown', e => {
        if (e.button !== 1) return;
        e.preventDefault();
        const sx = e.clientX, sy = e.clientY, l0 = area.scrollLeft, t0 = area.scrollTop;
        const mv = ev => { area.scrollLeft = l0 - (ev.clientX - sx); area.scrollTop = t0 - (ev.clientY - sy); };
        const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
        window.addEventListener('pointermove', mv);
        window.addEventListener('pointerup', up);
      });
    }
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => vidSyncZoomLbl()).observe(s);
    // tamanho do projeto mudou: mantém o zoom fixo coerente
    let lastW = vidState.w, lastH = vidState.h;
    setInterval(() => { if (vidState.w !== lastW || vidState.h !== lastH) { lastW = vidState.w; lastH = vidState.h; vidApplyZoom(); } }, 800);
    vidSyncZoomLbl();
  })();
})();

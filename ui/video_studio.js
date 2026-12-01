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
    moveStart: null,
    rotStart: null,
    allSelected: false,
    audioCtx: null,
    activeAudioSrcs: [],
    layers: [],
    videoTracks: [],
    audioTracks: [],
    assets: [],
    selectedClip: null,
  };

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

  function makeKfCanvas() {
    const c = document.createElement('canvas');
    c.width = vidState.w;
    c.height = vidState.h;
    return { canvas: c, ctx: c.getContext('2d'), x: 0, y: 0, scale: 100, rot: 0, opacity: 100, tween: false, transIn: 'none', transFrames: 10 };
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

  function getRenderStateForFrame(layer, frame) {
    const k1Num = getActiveKfNum(layer, frame);
    if (k1Num == null) return null;
    const kf1 = layer.keyframes[k1Num];
    const transIn = kf1.transIn || 'none';
    const transFrames = Math.max(2, kf1.transFrames || 10);
    const transProg = transIn !== 'none' ? Math.min(1, (frame - k1Num + 1) / transFrames) : 1;
    if (k1Num === frame || !kf1.tween) {
      return { canvas: kf1.canvas, x: kf1.x, y: kf1.y, scale: kf1.scale, rot: kf1.rot, opacity: kf1.opacity, isKf: k1Num === frame, transIn, transProg };
    }
    const k2Num = getNextKfNum(layer, k1Num);
    if (k2Num == null) {
      return { canvas: kf1.canvas, x: kf1.x, y: kf1.y, scale: kf1.scale, rot: kf1.rot, opacity: kf1.opacity, isKf: false, transIn, transProg };
    }
    const kf2 = layer.keyframes[k2Num];
    const t = Math.max(0, Math.min(1, (frame - k1Num) / Math.max(1, k2Num - k1Num)));
    const lerp = (a, b) => a + (b - a) * t;
    return {
      canvas: kf1.canvas,
      x: lerp(kf1.x, kf2.x),
      y: lerp(kf1.y, kf2.y),
      scale: lerp(kf1.scale, kf2.scale),
      rot: lerp(kf1.rot, kf2.rot),
      opacity: lerp(kf1.opacity, kf2.opacity),
      isKf: false,
      isTween: true,
      transIn,
      transProg,
    };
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
    ctx.drawImage(rs.canvas, -vidState.w / 2, -vidState.h / 2);
    ctx.restore();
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

    // Camadas de Vídeo importadas (abaixo das camadas de desenho Flash)
    vidState.videoTracks.forEach(vt => {
      if (!vt.visible || !vt.videoEl || vt.videoEl.readyState < 2) return;
      const clip = getActiveVideoClip(vt, vidState.curFrame);
      if (!clip) return;
      const vw = vt.videoEl.videoWidth || vidState.w;
      const vh = vt.videoEl.videoHeight || vidState.h;
      const sc = Math.min(vidState.w / vw, vidState.h / vh);
      const dw = vw * sc, dh = vh * sc;
      const dx = (vidState.w - dw) / 2, dy = (vidState.h - dh) / 2;
      drawClipWithTransitions(ctx, clip, vidState.curFrame, () => {
        ctx.drawImage(vt.videoEl, dx, dy, dw, dh);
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
      if (!l.visible) return;
      const rs = getRenderStateForFrame(l, vidState.curFrame);
      if (rs) drawLayerTransformed(ctx, rs, (l.opacity != null ? l.opacity : 100) / 100, l.blend || 'source-over');
    });

    if (vidState.allSelected) {
      ctx.save();
      ctx.strokeStyle = '#ffd54f';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(2, 2, vidState.w - 4, vidState.h - 4);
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
    if ($('vid-kf-x')) $('vid-kf-x').value = kf ? Math.round(kf.x) : 0;
    if ($('vid-kf-y')) $('vid-kf-y').value = kf ? Math.round(kf.y) : 0;
    if ($('vid-kf-sc')) $('vid-kf-sc').value = kf ? Math.round(kf.scale) : 100;
    if ($('vid-kf-rot')) $('vid-kf-rot').value = kf ? Math.round(kf.rot) : 0;
    if ($('vid-kf-op')) $('vid-kf-op').value = kf ? Math.round(kf.opacity) : 100;
    if ($('vid-kf-trans')) $('vid-kf-trans').value = (kf && kf.transIn) || 'none';
    if ($('vid-kf-trans-f')) $('vid-kf-trans-f').value = (kf && kf.transFrames) || 10;
    if ($('vid-layer-op')) $('vid-layer-op').value = l && l.opacity != null ? Math.round(l.opacity) : 100;
    if ($('vid-layer-blend')) $('vid-layer-blend').value = (l && l.blend) || 'source-over';
    if ($('vid-tween-btn')) $('vid-tween-btn').classList.toggle('on', !!(kf && kf.tween));
  }

  window.vidSetLayerProp = function (prop, val) {
    const l = vidState.layers[vidState.activeLayer];
    if (!l) return;
    if (prop === 'opacity') l.opacity = Math.max(0, Math.min(100, Number(val) || 0));
    else if (prop === 'blend') l.blend = String(val || 'source-over');
    renderStage();
  };

  function hideVidCtxMenu() {
    const m = $('vid-ctx-menu');
    if (m) m.style.display = 'none';
  }

  function showVidCtxMenu(x, y, items) {
    let m = $('vid-ctx-menu');
    if (!m) {
      m = document.createElement('div');
      m.id = 'vid-ctx-menu';
      m.className = 'vid-ctx-menu';
      document.body.appendChild(m);
      window.addEventListener('click', hideVidCtxMenu);
    }
    m.innerHTML = '';
    items.forEach(it => {
      const b = document.createElement('button');
      b.textContent = it.label;
      b.onclick = e => { e.stopPropagation(); hideVidCtxMenu(); it.action(); };
      m.appendChild(b);
    });
    m.style.left = Math.min(window.innerWidth - 205, x) + 'px';
    m.style.top = Math.min(window.innerHeight - 160, y) + 'px';
    m.style.display = 'flex';
  }

  function renderTimeline() {
    const ruler = $('vid-tl-ruler');
    const rowsEl = $('vid-tl-rows');
    if (!ruler || !rowsEl) return;

    let rHtml = '';
    for (let f = 1; f <= vidState.totalFrames; f++) {
      const cur = f === vidState.curFrame ? ' cur' : '';
      const lbl = (f === 1 || f % 5 === 0) ? String(f) : '·';
      rHtml += `<div class="vid-tl-tick${cur}" onclick="vidGoFrame(${f}, true)">${lbl}</div>`;
    }
    ruler.innerHTML = rHtml;

    rowsEl.innerHTML = '';
    // Camadas visuais (de cima para baixo)
    for (let i = vidState.layers.length - 1; i >= 0; i--) {
      const l = vidState.layers[i];
      const row = document.createElement('div');
      row.className = 'vid-tl-row' + (i === vidState.activeLayer ? ' active' : '');
      const lbl = document.createElement('div');
      lbl.className = 'vid-tl-label';
      lbl.onclick = () => { vidState.activeLayer = i; renderTimeline(); syncKfPropsInputs(); };
      const eye = document.createElement('button');
      eye.className = 'ed-layer-btn';
      eye.textContent = l.visible ? '👁' : '🚫';
      eye.onclick = e => { e.stopPropagation(); l.visible = !l.visible; renderTimeline(); renderStage(); };
      const nm = document.createElement('span');
      nm.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      nm.textContent = l.name;
      const del = document.createElement('button');
      del.className = 'ed-layer-btn';
      del.textContent = '✕';
      del.onclick = e => {
        e.stopPropagation();
        if (vidState.layers.length <= 1) return;
        vidState.layers.splice(i, 1);
        vidState.activeLayer = Math.max(0, Math.min(vidState.activeLayer, vidState.layers.length - 1));
        renderTimeline();
        renderStage();
      };
      lbl.append(eye, nm, del);
      lbl.oncontextmenu = e => {
        if (vidState.layers.length <= 1) return;
        e.preventDefault();
        showVidCtxMenu(e.clientX, e.clientY, [
          { label: `🗑️ Excluir "${l.name}"`, action: () => del.click() },
        ]);
      };

      const cells = document.createElement('div');
      cells.className = 'vid-tl-cells';
      for (let f = 1; f <= vidState.totalFrames; f++) {
        const c = document.createElement('div');
        const rs = getRenderStateForFrame(l, f);
        let cls = 'vid-tl-cell';
        if (rs) cls += rs.isKf ? ' kf' : (rs.isTween ? ' tween' : ' hold');
        if (f === vidState.curFrame) cls += ' cur';
        c.className = cls;
        c.textContent = rs ? (rs.isKf ? '●' : (rs.isTween ? '→' : '')) : '';
        c.onclick = () => { vidState.activeLayer = i; window.vidGoFrame(f, true); };
        c.oncontextmenu = e => {
          e.preventDefault();
          vidState.activeLayer = i;
          vidState.curFrame = f;
          const menuItems = [];
          if (l.keyframes[f]) {
            menuItems.push({ label: '🗑️ Excluir Keyframe', action: () => window.vidDeleteKeyframe() });
            menuItems.push({
              label: '🧹 Limpar desenho do Keyframe',
              action: () => { pushVidUndo(l.keyframes[f]); l.keyframes[f].ctx.clearRect(0, 0, vidState.w, vidState.h); l.keyframes[f].usedAssets = []; renderStage(); }
            });
          } else {
            menuItems.push({ label: '◆ Inserir Keyframe aqui', action: () => window.vidInsertKeyframe() });
          }
          if (vidState.layers.length > 1) {
            menuItems.push({ label: `🗑️ Excluir "${l.name}"`, action: () => del.click() });
          }
          showVidCtxMenu(e.clientX, e.clientY, menuItems);
        };
        cells.appendChild(c);
      }
      row.append(lbl, cells);
      rowsEl.appendChild(row);
    }

    // Camadas de Vídeo importadas (com clipes arrastáveis e vínculo opcional com áudio)
    vidState.videoTracks.forEach((vt, vIdx) => {
      const row = document.createElement('div');
      row.className = 'vid-tl-row';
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

      const btns = [eye, muteBtn];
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
      del.title = 'Remover camada de vídeo';
      del.onclick = e => {
        e.stopPropagation();
        if (vt.videoEl) vt.videoEl.pause();
        const lg = vt.linked !== false ? vt.linkGroupId : null;
        vidState.videoTracks.splice(vIdx, 1);
        if (lg) vidState.audioTracks = vidState.audioTracks.filter(a => a.linkGroupId !== lg);
        if (vidState.selectedClip && vidState.selectedClip.trackId === vt.id) vidState.selectedClip = null;
        renderTimeline();
        renderStage();
      };
      lbl.append(...btns, nm, del);

      const lane = document.createElement('div');
      lane.className = 'vid-track-lane';
      lane.style.width = (vidState.totalFrames * 18) + 'px';
      lane.onclick = e => {
        const rect = lane.getBoundingClientRect();
        const f = Math.max(1, Math.min(vidState.totalFrames, Math.floor((e.clientX - rect.left) / 18) + 1));
        window.vidGoFrame(f, true);
      };

      (vt.clips || []).forEach(clip => {
        const cEl = document.createElement('div');
        const isSel = vidState.selectedClip && vidState.selectedClip.kind === 'video' && vidState.selectedClip.trackId === vt.id && vidState.selectedClip.clipId === clip.id;
        cEl.className = 'vid-clip video-clip' + (isSel ? ' selected' : '');
        const durF = clipFrameCount(clip);
        cEl.style.left = ((clip.startFrame - 1) * 18) + 'px';
        cEl.style.width = Math.max(14, durF * 18) + 'px';
        const trTag = (clip.transitionIn && clip.transitionIn !== 'none') || (clip.transitionOut && clip.transitionOut !== 'none') ? ' ✨' : '';
        cEl.innerHTML = `<span class="vid-clip-title">${vt.name}${trTag}</span>`;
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
      row.className = 'vid-tl-row';
      const lbl = document.createElement('div');
      lbl.className = 'vid-tl-label';
      const muteBtn = document.createElement('button');
      muteBtn.className = 'ed-layer-btn';
      muteBtn.textContent = tr.muted ? '🔇' : '🔊';
      muteBtn.onclick = e => { e.stopPropagation(); tr.muted = !tr.muted; renderTimeline(); };

      const btns = [muteBtn];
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
      const del = document.createElement('button');
      del.className = 'ed-layer-btn';
      del.textContent = '✕';
      del.onclick = e => {
        e.stopPropagation();
        const lg = tr.linked !== false ? tr.linkGroupId : null;
        vidState.audioTracks.splice(tIdx, 1);
        if (lg) {
          vidState.videoTracks.forEach(v => { if (v.linkGroupId === lg && v.videoEl) v.videoEl.pause(); });
          vidState.videoTracks = vidState.videoTracks.filter(v => v.linkGroupId !== lg);
        }
        if (vidState.selectedClip && vidState.selectedClip.trackId === tr.id) vidState.selectedClip = null;
        renderTimeline();
        renderStage();
      };
      lbl.append(...btns, nm, del);

      const lane = document.createElement('div');
      lane.className = 'vid-track-lane';
      lane.style.width = (vidState.totalFrames * 18) + 'px';
      lane.onclick = e => {
        const rect = lane.getBoundingClientRect();
        const f = Math.max(1, Math.min(vidState.totalFrames, Math.floor((e.clientX - rect.left) / 18) + 1));
        window.vidGoFrame(f, true);
      };

      clips.forEach(clip => {
        const cEl = document.createElement('div');
        const isSel = vidState.selectedClip && vidState.selectedClip.kind === 'audio' && vidState.selectedClip.trackId === tr.id && vidState.selectedClip.clipId === clip.id;
        cEl.className = 'vid-clip audio-clip' + (isSel ? ' selected' : '');
        const durF = clipFrameCount(clip);
        const wPx = Math.max(14, durF * 18);
        cEl.style.left = ((clip.startFrame - 1) * 18) + 'px';
        cEl.style.width = wPx + 'px';

        const waveCv = document.createElement('canvas');
        waveCv.width = wPx;
        waveCv.height = 22;
        waveCv.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none';
        drawClipWaveform(waveCv, tr, clip);
        cEl.appendChild(waveCv);
        attachClipInteractions(cEl, 'audio', tr, clip);
        lane.appendChild(cEl);
      });

      row.append(lbl, lane);
      rowsEl.appendChild(row);
    });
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
    el.oncontextmenu = e => {
      e.preventDefault();
      e.stopPropagation();
      vidState.selectedClip = { kind, trackId: track.id, clipId: clip.id };
      syncClipPropsBar();
      const items = [
        { label: '🗑️ Excluir Clipe', action: () => window.vidDeleteSelectedClip() },
        { label: '✂️ Split no frame atual', action: () => window.vidSplitSelected() },
      ];
      if (track.linkGroupId) {
        items.push({ label: track.linked !== false ? '⛓️ Desincronizar áudio/vídeo' : '🔗 Re-vincular áudio/vídeo', action: () => window.vidToggleSelectedLink() });
      }
      showVidCtxMenu(e.clientX, e.clientY, items);
    };
    el.onmousedown = e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      vidState.selectedClip = { kind, trackId: track.id, clipId: clip.id };
      syncClipPropsBar();
      const startX = e.clientX;
      const origStart = clip.startFrame;
      const sibTrack = findSiblingTrack(kind, track);
      const sibClip = findMatchingSiblingClip(sibTrack, clip);
      const sibOrigStart = sibClip ? sibClip.startFrame : origStart;
      let moved = false;

      const onMove = ev => {
        const dx = ev.clientX - startX;
        if (Math.abs(dx) > 3) moved = true;
        const deltaF = Math.round(dx / 18);
        const minStart = sibClip ? Math.max(1 - origStart, 1 - sibOrigStart) : (1 - origStart);
        const clampedDelta = Math.max(minStart, deltaF);
        clip.startFrame = origStart + clampedDelta;
        if (sibClip) sibClip.startFrame = sibOrigStart + clampedDelta;
        el.style.left = ((clip.startFrame - 1) * 18) + 'px';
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
    if (isVid) {
      if ($('vid-clip-tr-in')) $('vid-clip-tr-in').value = ref.clip.transitionIn || 'none';
      if ($('vid-clip-tr-out')) $('vid-clip-tr-out').value = ref.clip.transitionOut || 'none';
      if ($('vid-clip-tr-f')) $('vid-clip-tr-f').value = String(ref.clip.transFrames || 12);
      if ($('vid-clip-op')) $('vid-clip-op').value = String(ref.track.opacity != null ? Math.round(ref.track.opacity) : 100);
      if ($('vid-clip-blend')) $('vid-clip-blend').value = ref.track.blend || 'source-over';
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
        gain.gain.value = tr.volume != null ? tr.volume : 1;
        src.connect(gain);
        gain.connect(destNode || ctx.destination);
        if (tSec >= clipStart) {
          const elapsed = tSec - clipStart;
          if (elapsed < clipDur) {
            src.start(0, inSec + elapsed, clipDur - elapsed);
            vidState.activeAudioSrcs.push(src);
          }
        } else {
          src.start(ctx.currentTime + (clipStart - tSec), inSec, clipDur);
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
      vidState.videoTracks.forEach(vt => { if (vt.videoEl) vt.videoEl.pause(); });
      if ($('vid-play-btn')) $('vid-play-btn').textContent = '▶ Play';
      renderStage();
      return;
    }
    vidState.playing = true;
    if ($('vid-play-btn')) $('vid-play-btn').textContent = '⏸ Pause';
    if (vidState.curFrame >= vidState.totalFrames) vidState.curFrame = 1;
    startPlayingAudio(vidState.curFrame);
    vidState.playTimer = setInterval(() => {
      vidState.curFrame += 1;
      if (vidState.curFrame > vidState.totalFrames) {
        vidState.curFrame = 1;
        startPlayingAudio(1);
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

  window.vidSetTool = function (tool) {
    vidState.tool = tool;
    document.querySelectorAll('.vid-tool').forEach(b => b.classList.toggle('on', b.dataset.vtool === tool));
  };

  window.vidToggleOnion = function () {
    vidState.onion = !vidState.onion;
    if ($('vid-onion-btn')) $('vid-onion-btn').classList.toggle('on', vidState.onion);
    renderStage();
  };

  window.vidInsertKeyframe = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l) return;
    if (l.keyframes[vidState.curFrame]) return;
    const prevK = getActiveKfNum(l, vidState.curFrame);
    l.keyframes[vidState.curFrame] = prevK != null ? cloneKf(l.keyframes[prevK]) : makeKfCanvas();
    renderTimeline();
    renderStage();
  };

  window.vidDeleteKeyframe = function () {
    const l = vidState.layers[vidState.activeLayer];
    if (!l || !l.keyframes[vidState.curFrame]) return;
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
    if (!l) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    if (kNum == null) return;
    l.keyframes[kNum].tween = !l.keyframes[kNum].tween;
    renderTimeline();
    renderStage();
  };

  window.vidUpdateKfProp = function (prop, val) {
    const l = vidState.layers[vidState.activeLayer];
    if (!l) return;
    const kNum = getActiveKfNum(l, vidState.curFrame);
    if (kNum == null) return;
    l.keyframes[kNum][prop] = (prop === 'transIn') ? String(val || 'none') : (Number(val) || 0);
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
        const sc = Math.min(vidState.w / im.naturalWidth, vidState.h / im.naturalHeight, 1);
        const dw = im.naturalWidth * sc, dh = im.naturalHeight * sc;
        const dx = (vidState.w - dw) / 2, dy = (vidState.h - dh) / 2;
        kf.ctx.drawImage(im, dx, dy, dw, dh);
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
  function addAssetItem(name, dataUrl) {
    if (!dataUrl || vidState.assets.some(a => a.data_url === dataUrl)) {
      renderAssetsList();
      return;
    }
    vidState.assets.push({ id: Math.random().toString(36).slice(2, 8), name: name || 'Asset', data_url: dataUrl });
    renderAssetsList();
  }

  function renderAssetsList() {
    const box = $('vid-assets-list');
    if (!box) return;
    if (!vidState.assets.length) {
      box.innerHTML = '<div class="ref-name" style="padding:6px;font-size:11px">Sem assets ainda. Adicione imagens, vídeos (.mp4/.avi/.wmv) ou .SWF para reutilizar na timeline.</div>';
      return;
    }
    box.innerHTML = '';
    vidState.assets.forEach((a, idx) => {
      const card = document.createElement('div');
      card.className = 'vid-asset-card';
      const isVid = a.type === 'video';
      card.title = isVid ? 'Clique para adicionar à timeline (camada de vídeo + áudio)' : 'Clique para inserir no Keyframe atual';
      card.onclick = () => isVid ? window.vidInsertVideoAsset(a.id) : window.vidInsertAssetIntoKf(a.id);
      if (isVid) {
        const badge = document.createElement('div');
        badge.className = 'vid-asset-badge';
        badge.textContent = '🎬';
        card.appendChild(badge);
      } else {
        const im = document.createElement('img');
        im.src = a.data_url;
        card.appendChild(im);
      }
      const sp = document.createElement('span');
      sp.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      sp.textContent = a.name;
      const del = document.createElement('button');
      del.className = 'ed-layer-btn';
      del.textContent = '✕';
      del.title = 'Excluir asset e remover automaticamente da canvas e timeline';
      del.onclick = e => {
        e.stopPropagation();
        removeAssetAndUsages(idx);
      };
      card.append(sp, del);
      box.appendChild(card);
    });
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
      const durSec = Math.max(0.2, vEl.duration || 5);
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

  window.vidInsertVideoAsset = async function (assetId, preloadedVideoEl) {
    const asset = vidState.assets.find(x => x.id === assetId && x.type === 'video');
    if (!asset) return;
    try {
      const vEl = preloadedVideoEl || await loadVideoElement(asset.video_url);
      const durSec = Math.max(0.2, vEl.duration || asset.durationSec || 5);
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
        nm.textContent = item.label || item.file_name;
        card.append(imEl, nm);
        card.onclick = () => {
          ov.style.display = 'none';
          const im = new Image();
          im.crossOrigin = 'anonymous';
          im.onload = () => {
            const c = document.createElement('canvas');
            c.width = im.naturalWidth; c.height = im.naturalHeight;
            c.getContext('2d').drawImage(im, 0, 0);
            const du = c.toDataURL('image/png');
            addAssetItem(item.label || item.file_name, du);
            const asset = vidState.assets.find(x => x.data_url === du);
            if (asset) window.vidInsertAssetIntoKf(asset.id);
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
    if (!a || !l) return;
    if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
    const kf = l.keyframes[vidState.curFrame];
    const im = new Image();
    im.onload = () => {
      pushVidUndo(kf);
      const sc = Math.min(vidState.w / im.naturalWidth, vidState.h / im.naturalHeight, 1);
      const dw = im.naturalWidth * sc, dh = im.naturalHeight * sc;
      const dx = (vidState.w - dw) / 2, dy = (vidState.h - dh) / 2;
      kf.ctx.drawImage(im, dx, dy, dw, dh);
      kf.usedAssets = kf.usedAssets || [];
      kf.usedAssets.push({ assetId: a.id, dx, dy, dw, dh });
      renderStage();
    };
    im.src = a.data_url;
  };

  window.vidSaveProject = function () {
    const payload = {
      format: 'biazzitech-video-v2',
      w: vidState.w,
      h: vidState.h,
      fps: vidState.fps,
      totalFrames: vidState.totalFrames,
      assets: vidState.assets,
      layers: vidState.layers.map(l => ({
        id: l.id,
        name: l.name,
        visible: !!l.visible,
        opacity: l.opacity != null ? l.opacity : 100,
        blend: l.blend || 'source-over',
        keyframes: Object.fromEntries(
          Object.entries(l.keyframes).map(([f, kf]) => [f, {
            x: kf.x, y: kf.y, scale: kf.scale, rot: kf.rot, opacity: kf.opacity, tween: !!kf.tween,
            transIn: kf.transIn || 'none', transFrames: kf.transFrames || 10,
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
        muted: !!vt.muted,
        opacity: vt.opacity != null ? vt.opacity : 100,
        blend: vt.blend || 'source-over',
        linkGroupId: vt.linkGroupId || '',
        linked: vt.linked !== false,
        clips: (vt.clips || []).map(c => ({ ...c })),
      })),
      audioTracks: vidState.audioTracks.map(tr => ({
        id: tr.id,
        name: tr.name,
        startFrame: tr.startFrame,
        volume: tr.volume,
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
        const nl = { id: lData.id || Math.random().toString(36).slice(2, 8), name: lData.name || 'Camada', visible: lData.visible !== false, opacity: lData.opacity != null ? lData.opacity : 100, blend: lData.blend || 'source-over', keyframes: {} };
        for (const [fKey, kfData] of Object.entries(lData.keyframes || {})) {
          const kf = makeKfCanvas();
          kf.x = kfData.x || 0; kf.y = kfData.y || 0;
          kf.scale = kfData.scale != null ? kfData.scale : 100;
          kf.rot = kfData.rot || 0; kf.opacity = kfData.opacity != null ? kfData.opacity : 100;
          kf.tween = !!kfData.tween;
          kf.transIn = kfData.transIn || 'none';
          kf.transFrames = kfData.transFrames || 10;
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
          muted: !!vtData.muted,
          opacity: vtData.opacity != null ? vtData.opacity : 100,
          blend: vtData.blend || 'source-over',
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

  window.vidOpenAiModal = function () {
    const ov = $('vid-ai-modal');
    if (ov) { if ($('vid-ai-msg')) $('vid-ai-msg').textContent = ''; ov.style.display = 'flex'; }
  };

  window.vidRunAiAssist = async function () {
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

  function pushVidUndo(kf) {
    if (!kf) return;
    const snap = document.createElement('canvas');
    snap.width = vidState.w;
    snap.height = vidState.h;
    snap.getContext('2d').drawImage(kf.canvas, 0, 0);
    vidState.undoStack.push({ layer: vidState.activeLayer, frame: vidState.curFrame, canvas: snap });
    if (vidState.undoStack.length > 25) vidState.undoStack.shift();
  }

  window.vidUndo = function () {
    const item = vidState.undoStack.pop();
    if (!item) return;
    const l = vidState.layers[item.layer];
    const kf = l && l.keyframes[item.frame];
    if (kf) {
      kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
      kf.ctx.drawImage(item.canvas, 0, 0);
      vidState.activeLayer = item.layer;
      vidState.curFrame = item.frame;
      renderTimeline();
      renderStage();
    }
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
  }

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

  function drawVidShape(ctx, tool, p1, p2, freePts) {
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
    } else if ((tool === 'freeform' || tool === 'polygon') && freePts && freePts.length >= 2) {
      freePts.forEach((pt, k) => { if (k === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y); });
      if (tool === 'freeform' || (p2 && p2.closed)) ctx.closePath();
      if (isFill && (tool === 'freeform' || (p2 && p2.closed))) ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function bindStageEvents() {
    const stage = $('vid-stage');
    if (!stage) return;
    const toStagePt = e => {
      const rect = stage.getBoundingClientRect();
      return {
        x: Math.round(((e.clientX - rect.left) / rect.width) * vidState.w),
        y: Math.round(((e.clientY - rect.top) / rect.height) * vidState.h),
      };
    };
    const stampOnKf = (kf, x, y) => {
      const sz = parseInt($('vid-bsize')?.value, 10) || 4;
      const col = $('vid-color')?.value || '#000000';
      const ctx = kf.ctx;
      const sx = $('vid-sym-x')?.checked, sy = $('vid-sym-y')?.checked;
      const pts = [[x - (kf.x || 0), y - (kf.y || 0)]];
      if (sx) pts.push([vidState.w - pts[0][0], pts[0][1]]);
      if (sy) pts.push([pts[0][0], vidState.h - pts[0][1]]);
      if (sx && sy) pts.push([vidState.w - pts[0][0], vidState.h - pts[0][1]]);
      ctx.save();
      if (vidState.tool === 'eraser' || vidState.paintTransparent) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = '#000000';
      } else {
        ctx.fillStyle = col;
      }
      pts.forEach(([px, py]) => {
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.8, sz / 2), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    };
    stage.addEventListener('pointerdown', e => {
      const l = vidState.layers[vidState.activeLayer];
      if (!l) return;
      const pt = toStagePt(e);
      if (vidState.tool === 'eyedropper') {
        const sctx = stage.getContext('2d');
        const d = sctx.getImageData(Math.max(0, Math.min(vidState.w - 1, pt.x)), Math.max(0, Math.min(vidState.h - 1, pt.y)), 1, 1).data;
        if ($('vid-color')) $('vid-color').value = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
        return;
      }
      if (!l.keyframes[vidState.curFrame]) window.vidInsertKeyframe();
      const kf = l.keyframes[vidState.curFrame];
      if (vidState.tool === 'fill' || vidState.tool === 'wand') {
        pushVidUndo(kf);
        vidFloodFill(kf.ctx, Math.round(pt.x - (kf.x || 0)), Math.round(pt.y - (kf.y || 0)), $('vid-color')?.value || '#000000', vidState.tool === 'wand' || vidState.paintTransparent);
        renderStage();
        return;
      }
      if (vidState.tool === 'polygon') {
        const lp = { x: pt.x - (kf.x || 0), y: pt.y - (kf.y || 0) };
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
      if (vidState.tool === 'move') {
        vidState.moveStart = { pt, ox: kf.x || 0, oy: kf.y || 0 };
      } else if (vidState.tool === 'rotate') {
        const cx = vidState.w / 2 + (kf.x || 0), cy = vidState.h / 2 + (kf.y || 0);
        vidState.rotStart = { angle: Math.atan2(pt.y - cy, pt.x - cx), origRot: kf.rot || 0 };
      } else if (vidState.tool === 'line' || vidState.tool === 'rect' || vidState.tool === 'ellipse' || vidState.tool === 'freeform') {
        pushVidUndo(kf);
        vidState.shapeStart = { x: pt.x - (kf.x || 0), y: pt.y - (kf.y || 0) };
        vidState.freePts = [{ x: pt.x - (kf.x || 0), y: pt.y - (kf.y || 0) }];
        vidState.previewData = kf.ctx.getImageData(0, 0, vidState.w, vidState.h);
      } else {
        pushVidUndo(kf);
        stampOnKf(kf, pt.x, pt.y);
        renderStage();
      }
    });
    stage.addEventListener('pointermove', e => {
      if (!vidState.drawing) return;
      const l = vidState.layers[vidState.activeLayer];
      const kf = l && l.keyframes[vidState.curFrame];
      if (!kf) return;
      const pt = toStagePt(e);
      if (vidState.tool === 'move' && vidState.moveStart) {
        kf.x = vidState.moveStart.ox + (pt.x - vidState.moveStart.pt.x);
        kf.y = vidState.moveStart.oy + (pt.y - vidState.moveStart.pt.y);
        renderStage();
      } else if (vidState.tool === 'rotate' && vidState.rotStart) {
        const cx = vidState.w / 2 + (kf.x || 0), cy = vidState.h / 2 + (kf.y || 0);
        const curA = Math.atan2(pt.y - cy, pt.x - cx);
        const deg = ((curA - vidState.rotStart.angle) * 180) / Math.PI;
        kf.rot = Math.round(vidState.rotStart.origRot + deg);
        renderStage();
      } else if ((vidState.tool === 'line' || vidState.tool === 'rect' || vidState.tool === 'ellipse' || vidState.tool === 'freeform') && vidState.previewData) {
        kf.ctx.putImageData(vidState.previewData, 0, 0);
        const lp = { x: pt.x - (kf.x || 0), y: pt.y - (kf.y || 0) };
        if (vidState.tool === 'freeform') vidState.freePts.push(lp);
        drawVidShape(kf.ctx, vidState.tool, vidState.shapeStart, lp, vidState.freePts);
        renderStage();
      } else if (vidState.lastPt) {
        const steps = Math.max(1, Math.ceil(Math.hypot(pt.x - vidState.lastPt.x, pt.y - vidState.lastPt.y)));
        for (let s = 1; s <= steps; s++) {
          const ix = vidState.lastPt.x + ((pt.x - vidState.lastPt.x) * s) / steps;
          const iy = vidState.lastPt.y + ((pt.y - vidState.lastPt.y) * s) / steps;
          stampOnKf(kf, ix, iy);
        }
        vidState.lastPt = pt;
        renderStage();
      }
    });
    window.addEventListener('pointerup', () => {
      vidState.drawing = false;
      vidState.moveStart = null;
      vidState.rotStart = null;
      vidState.previewData = null;
      vidState.shapeStart = null;
      vidState.freePts = [];
    });
    stage.addEventListener('dblclick', () => {
      if (vidState.tool === 'polygon' && vidState.polyPts.length >= 3) {
        const l = vidState.layers[vidState.activeLayer];
        const kf = l && l.keyframes[vidState.curFrame];
        if (kf && vidState.previewData) kf.ctx.putImageData(vidState.previewData, 0, 0);
        if (kf) drawVidShape(kf.ctx, 'polygon', null, { closed: true }, vidState.polyPts);
        vidState.polyPts = []; vidState.previewData = null;
        renderStage();
      }
    });
    window.addEventListener('keydown', e => {
      const pane = $('ed-pane-video');
      if (!pane || pane.style.display === 'none') return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === 'F6') { e.preventDefault(); window.vidInsertKeyframe(); }
      if (e.code === 'Space') { e.preventDefault(); window.vidTogglePlay(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); window.vidUndo(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        vidState.allSelected = true;
        renderStage();
        if (window.setStatus) setStatus('Tudo selecionado na canvas do Keyframe atual (Delete ou Backspace para apagar).');
      }
      if (e.key === 'Escape') {
        vidState.allSelected = false;
        hideVidCtxMenu();
        renderStage();
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const l = vidState.layers[vidState.activeLayer];
        const kf = l && l.keyframes[vidState.curFrame];
        if (vidState.allSelected && kf) {
          pushVidUndo(kf);
          kf.ctx.clearRect(0, 0, vidState.w, vidState.h);
          kf.usedAssets = [];
          vidState.allSelected = false;
          renderStage();
        } else if (vidState.selectedClip) {
          window.vidDeleteSelectedClip();
        } else if (kf) {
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
  };
})();

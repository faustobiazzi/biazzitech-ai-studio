// BiazziTech AI Studio - Criador de Spritesheets, Demarcação de Frames & Importador MUGEN .SFF (100% offline)
(function () {
  const ss = {
    anims: [{ name: 'idle', action: 0, fps: 8, loop: true, frames: [] }],
    activeAnim: 0,
    playing: true,
    playIdx: 0,
    timer: null,
    sffSprites: []
  };

  function $(id) { return document.getElementById(id); }
  function curAnim() { return ss.anims[ss.activeAnim] || ss.anims[0]; }

  window.ssOpen = function () {
    $('ss-overlay').style.display = 'flex';
    renderAnims();
    renderFrames();
    startPreviewLoop();
  };

  window.ssClose = function () {
    $('ss-overlay').style.display = 'none';
    stopPreviewLoop();
  };

  window.ssSwitchTab = function (tab) {
    $('ss-pane-anim').style.display = tab === 'anim' ? '' : 'none';
    $('ss-pane-sff').style.display = tab === 'sff' ? '' : 'none';
    $('ss-tab-anim').classList.toggle('on', tab === 'anim');
    $('ss-tab-sff').classList.toggle('on', tab === 'sff');
  };

  window.ssAddAnim = function () {
    const idx = ss.anims.length;
    ss.anims.push({ name: 'anim_' + idx, action: idx * 10, fps: 8, loop: true, frames: [] });
    ss.activeAnim = idx;
    renderAnims();
    renderFrames();
  };

  window.ssCloneAnim = function () {
    const src = curAnim();
    if (!src) return;
    const idx = ss.anims.length;
    const copy = {
      name: (src.name || 'anim') + '_copia',
      action: (Number.isFinite(src.action) ? src.action : idx * 10) + 10,
      fps: src.fps || 8,
      loop: !!src.loop,
      frames: (src.frames || []).map(f => ({ ...f }))
    };
    ss.anims.push(copy);
    ss.activeAnim = idx;
    ss.playIdx = 0;
    renderAnims();
    renderFrames();
    startPreviewLoop();
    if (window.edRender) edRender();
  };

  window.ssToggleOtherFrames = function () {
    const box = $('ss-other-picker');
    if (!box) return;
    const open = box.style.display === 'none';
    box.style.display = open ? '' : 'none';
    if (open) renderOtherFramesPicker();
  };

  function renderOtherFramesPicker() {
    const box = $('ss-other-picker');
    if (!box || box.style.display === 'none') return;
    box.innerHTML = '';
    const sheet = window.edFlattenCanvas ? edFlattenCanvas() : null;
    let count = 0;
    ss.anims.forEach((anim, aIdx) => {
      if (aIdx === ss.activeAnim) return;
      (anim.frames || []).forEach((f, fIdx) => {
        count++;
        const item = document.createElement('button');
        item.className = 'ss-pick-item';
        item.title = `Copiar quadro #${fIdx + 1} de "${anim.name}" (${f.w}×${f.h})`;
        const c = document.createElement('canvas');
        c.width = 40; c.height = 40;
        if (sheet) {
          const ctx = c.getContext('2d');
          ctx.imageSmoothingEnabled = false;
          const scale = Math.min(36 / f.w, 36 / f.h);
          const dw = f.w * scale, dh = f.h * scale;
          ctx.drawImage(sheet, f.x, f.y, f.w, f.h, (40 - dw) / 2, (40 - dh) / 2, dw, dh);
        }
        const lbl = document.createElement('span');
        lbl.textContent = `${anim.name}#${fIdx + 1}`;
        item.append(c, lbl);
        item.onclick = () => {
          const cur = curAnim();
          if (!cur) return;
          cur.frames.push({ ...f });
          renderAnims();
          renderFrames();
          if (window.edRender) edRender();
        };
        box.appendChild(item);
      });
    });
    if (!count) {
      const msg = document.createElement('span');
      msg.className = 'ref-name';
      msg.textContent = 'Nenhuma outra animação com quadros ainda.';
      box.appendChild(msg);
    }
  }

  function renderAnims() {
    const list = $('ss-anim-list');
    if (!list) return;
    list.innerHTML = '';
    ss.anims.forEach((a, i) => {
      const row = document.createElement('div');
      row.className = 'ss-anim-row' + (i === ss.activeAnim ? ' active' : '');
      row.onclick = () => { ss.activeAnim = i; ss.playIdx = 0; renderAnims(); renderFrames(); if (window.edRender) edRender(); };

      const nameIn = document.createElement('input');
      nameIn.value = a.name;
      nameIn.style.width = '78px';
      nameIn.onclick = e => e.stopPropagation();
      nameIn.onchange = () => { a.name = nameIn.value.trim() || ('anim_' + i); };

      const fpsIn = document.createElement('input');
      fpsIn.type = 'number'; fpsIn.min = 1; fpsIn.max = 60; fpsIn.value = a.fps;
      fpsIn.style.width = '42px'; fpsIn.title = 'FPS';
      fpsIn.onclick = e => e.stopPropagation();
      fpsIn.onchange = () => { a.fps = Math.max(1, parseInt(fpsIn.value, 10) || 8); startPreviewLoop(); };

      const loopChk = document.createElement('input');
      loopChk.type = 'checkbox'; loopChk.checked = a.loop; loopChk.title = 'Loop';
      loopChk.onclick = e => e.stopPropagation();
      loopChk.onchange = () => { a.loop = loopChk.checked; };

      const cnt = document.createElement('span');
      cnt.className = 'ref-name';
      cnt.textContent = `(${a.frames.length})`;

      const del = document.createElement('button');
      del.className = 'ed-layer-btn'; del.textContent = '✕';
      del.onclick = e => {
        e.stopPropagation();
        if (ss.anims.length <= 1) return;
        ss.anims.splice(i, 1);
        ss.activeAnim = Math.max(0, Math.min(ss.activeAnim, ss.anims.length - 1));
        renderAnims(); renderFrames();
      };

      row.append(nameIn, fpsIn, loopChk, cnt, del);
      list.appendChild(row);
    });
  }

  function renderFrames() {
    const box = $('ss-frame-list');
    if (!box) return;
    box.innerHTML = '';
    const a = curAnim();
    if (!a) return;
    a.frames.forEach((f, idx) => {
      const chip = document.createElement('span');
      chip.className = 'ss-frame-chip';
      chip.textContent = `#${idx + 1} (${f.x},${f.y} ${f.w}×${f.h})`;
      const dup = document.createElement('button');
      dup.className = 'ed-layer-btn'; dup.textContent = '⎘'; dup.title = 'Repetir este quadro';
      dup.onclick = () => { a.frames.splice(idx + 1, 0, { ...f }); renderAnims(); renderFrames(); if (window.edRender) edRender(); };
      const rm = document.createElement('button');
      rm.className = 'ed-layer-btn'; rm.textContent = '✕';
      rm.onclick = () => { a.frames.splice(idx, 1); renderAnims(); renderFrames(); if (window.edRender) edRender(); };
      chip.append(dup, rm);
      box.appendChild(chip);
    });
  }

  window.ssClearFrames = function () {
    const a = curAnim();
    if (a) { a.frames = []; renderAnims(); renderFrames(); if (window.edRender) edRender(); }
  };

  window.ssAddManualFrame = function (rect) {
    const a = curAnim();
    if (!a) return;
    a.frames.push({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
    renderAnims();
    renderFrames();
    if (window.edRender) edRender();
  };

  window.ssGetOverlayRects = function () {
    const a = curAnim();
    if (!a) return [];
    return a.frames.map((f, i) => ({ x: f.x, y: f.y, w: f.w, h: f.h, active: true, label: `${a.name}#${i + 1}` }));
  };

  window.ssStartManualFrame = function () {
    ssClose();
    if (window.edSetTool) edSetTool('frame');
    if (window.setStatus) setStatus('Arraste no Editor para demarcar os frames da animação "' + curAnim().name + '".');
  };

  window.ssDetectGrid = function () {
    if (!window.edFlattenCanvas) return;
    const canvas = edFlattenCanvas();
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const fw = Math.max(4, parseInt($('ss-fw').value, 10) || 32);
    const fh = Math.max(4, parseInt($('ss-fh').value, 10) || 32);
    const a = curAnim();
    a.frames = [];
    for (let y = 0; y + fh <= canvas.height; y += fh) {
      for (let x = 0; x + fw <= canvas.width; x += fw) {
        const d = ctx.getImageData(x, y, fw, fh).data;
        let vis = false;
        for (let i = 3; i < d.length; i += 4) {
          if (d[i] > 8) { vis = true; break; }
        }
        if (vis) a.frames.push({ x, y, w: fw, h: fh });
      }
    }
    ss.playIdx = 0;
    renderAnims();
    renderFrames();
    if (window.edRender) edRender();
  };

  function drawPreviewFrame() {
    const prev = $('ss-preview');
    const info = $('ss-preview-info');
    if (!prev || !window.edFlattenCanvas) return;
    const pctx = prev.getContext('2d');
    pctx.clearRect(0, 0, prev.width, prev.height);
    const a = curAnim();
    if (!a || !a.frames.length) {
      if (info) info.textContent = 'Sem frames nesta animação';
      return;
    }
    const idx = ss.playIdx % a.frames.length;
    const f = a.frames[idx];
    const sheet = edFlattenCanvas();
    const scale = Math.min((prev.width - 8) / f.w, (prev.height - 8) / f.h);
    const dw = f.w * scale;
    const dh = f.h * scale;
    pctx.imageSmoothingEnabled = false;
    pctx.drawImage(sheet, f.x, f.y, f.w, f.h, (prev.width - dw) / 2, (prev.height - dh) / 2, dw, dh);
    if (info) info.textContent = `${a.name} — quadro ${idx + 1}/${a.frames.length} (${f.w}×${f.h})`;
    if (ss.playing) ss.playIdx = (idx + 1) % a.frames.length;
  }

  function startPreviewLoop() {
    stopPreviewLoop();
    const fps = Math.max(1, (curAnim()?.fps) || 8);
    drawPreviewFrame();
    ss.timer = setInterval(drawPreviewFrame, Math.round(1000 / fps));
  }

  function stopPreviewLoop() {
    if (ss.timer) { clearInterval(ss.timer); ss.timer = null; }
  }

  window.ssTogglePlay = function () {
    ss.playing = !ss.playing;
    $('ss-play-btn').textContent = ss.playing ? '⏸ Pausar' : '▶ Play';
  };

  window.ssAiSuggest = async function () {
    const summary = ss.anims.map(a => `${a.name} (action=${a.action}, frames=${a.frames.length})`).join(', ');
    try {
      const r = await fetch('/api/spritesheet/ai-suggest', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary })
      });
      const d = await r.json();
      if (!d.ok) { alert(d.message || 'IA indisponível; você pode nomear manualmente offline.'); return; }
      const m = (d.text || '').match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]);
        (parsed.suggestions || []).forEach(s => {
          const target = ss.anims.find(a => a.action === s.action) || ss.anims[s.action];
          if (target) {
            if (s.name) target.name = s.name;
            if (s.fps) target.fps = s.fps;
            if (typeof s.loop === 'boolean') target.loop = s.loop;
          }
        });
        renderAnims();
      }
    } catch (e) {
      alert('Sem conexão com IA — tudo continua funcionando 100% offline.');
    }
  };

  window.ssExport = async function (single) {
    if (!window.edFlattenCanvas) return;
    const validAnims = ss.anims.filter(a => a.frames.length > 0);
    if (!validAnims.length) return alert('Demarque ou detecte ao menos 1 frame antes de exportar.');
    const sheet = edFlattenCanvas();
    const dataUrl = sheet.toDataURL('image/png');
    try {
      const r = await fetch('/api/spritesheet/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          single: !!single,
          format: $('ss-format').value,
          name: $('ss-name').value.trim() || 'personagem',
          res_prefix: $('ss-res').value.trim() || 'res://assets/',
          image_data: dataUrl,
          width: sheet.width,
          height: sheet.height,
          animations: validAnims,
          normalize_cell: ($('ss-normalize') && $('ss-normalize').checked && !single) ? 256 : 0
        })
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.message || ('HTTP ' + r.status));
      }
      const blob = await r.blob();
      const cd = r.headers.get('Content-Disposition') || '';
      const fn = (cd.match(/filename="([^"]+)"/) || [])[1] || 'spritesheet.zip';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fn;
      a.click();
    } catch (e) {
      alert('Falha ao exportar: ' + e.message);
    }
  };

  // ---------------- Importador MUGEN .SFF ----------------
  window.ssUploadSff = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    $('ss-sff-status').textContent = 'Lendo ' + file.name + '...';
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const r = await fetch('/api/sff/parse', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: reader.result })
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.message || 'Erro ao ler .sff');
        ss.sffSprites = d.sprites || [];
        $('ss-sff-status').textContent = `${file.name} (SFF v${d.version}): ${d.count} sprite(s) extraído(s).`;
        $('ss-sff-actions').style.display = ss.sffSprites.length ? '' : 'none';
        renderSffGrid();
      } catch (e) {
        $('ss-sff-status').textContent = 'Erro: ' + e.message;
      }
    };
    reader.readAsDataURL(file);
    input.value = '';
  };

  function renderSffGrid() {
    const grid = $('ss-sff-grid');
    if (!grid) return;
    grid.innerHTML = '';
    ss.sffSprites.forEach((sp, i) => {
      sp._sel = sp._sel !== false;
      const card = document.createElement('div');
      card.className = 'ss-sff-card';

      const chk = document.createElement('input');
      chk.type = 'checkbox'; chk.checked = sp._sel;
      chk.onchange = () => { sp._sel = chk.checked; };

      const img = document.createElement('img');
      img.src = sp.png_b64;

      const lbl = document.createElement('span');
      lbl.textContent = `G${sp.group}:${sp.image} (${sp.width}×${sp.height})`;

      const editBtn = document.createElement('button');
      editBtn.className = 'mini-btn'; editBtn.textContent = 'Editar';
      editBtn.onclick = () => {
        ssClose();
        if (window.edLoadImageUrl) edLoadImageUrl(sp.png_b64, `sff_${sp.group}_${sp.image}`);
      };

      card.append(chk, img, lbl, editBtn);
      grid.appendChild(card);
    });
  }

  window.ssSffSelectAll = function (val) {
    ss.sffSprites.forEach(sp => { sp._sel = val; });
    renderSffGrid();
  };

  window.ssBuildSheetFromSff = async function () {
    const chosen = ss.sffSprites.filter(sp => sp._sel !== false);
    if (!chosen.length) return alert('Selecione ao menos 1 sprite.');
    const cols = Math.max(1, parseInt($('ss-sff-cols').value, 10) || 8);
    const cellW = Math.max(...chosen.map(s => s.width));
    const cellH = Math.max(...chosen.map(s => s.height));
    const rows = Math.ceil(chosen.length / cols);

    const canvas = document.createElement('canvas');
    canvas.width = cols * cellW;
    canvas.height = rows * cellH;
    const ctx = canvas.getContext('2d');

    const loaded = await Promise.all(chosen.map(sp => new Promise(res => {
      const im = new Image();
      im.onload = () => res({ sp, im });
      im.onerror = () => res(null);
      im.src = sp.png_b64;
    })));

    const groupMap = {};
    loaded.forEach((entry, idx) => {
      if (!entry) return;
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const x = c * cellW;
      const y = r * cellH;
      ctx.drawImage(entry.im, x, y);
      const g = entry.sp.group;
      if (!groupMap[g]) groupMap[g] = { name: 'grupo_' + g, action: g, fps: 8, loop: true, frames: [] };
      groupMap[g].frames.push({
        x, y, w: entry.sp.width, h: entry.sp.height,
        group: entry.sp.group, image: entry.sp.image,
        axis_x: entry.sp.axis_x, axis_y: entry.sp.axis_y
      });
    });

    ss.anims = Object.values(groupMap);
    ss.activeAnim = 0;
    const dataUrl = canvas.toDataURL('image/png');
    if (window.edLoadImageUrl) edLoadImageUrl(dataUrl, 'mugen_sheet');
    ssSwitchTab('anim');
    renderAnims();
    renderFrames();
    startPreviewLoop();
  };

  window.ssImportZip = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const r = await fetch('/api/spritesheet/import-zip', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: file.name.replace(/\.zip$/i, ''), data: reader.result })
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.message || 'Erro ao ler .zip');
        ss.anims = d.animations && d.animations.length ? d.animations : [{ name: 'idle', action: 0, fps: 8, loop: true, frames: [] }];
        ss.activeAnim = 0;
        ss.playIdx = 0;
        if ($('ss-name') && d.name) $('ss-name').value = d.name;
        if (window.edLoadImageUrl) edLoadImageUrl(d.image_data_url, d.name || 'spritesheet');
        renderAnims();
        renderFrames();
        startPreviewLoop();
        if (window.setStatus) setStatus(`Spritesheet importada: ${d.name} (${d.width}×${d.height})`);
      } catch (e) {
        alert('Não deu para importar o .zip: ' + e.message);
      }
    };
    reader.readAsDataURL(file);
    input.value = '';
  };
})();

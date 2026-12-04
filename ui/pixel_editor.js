// BiazziTech AI Studio - Editor local de Imagens & Pixel Art (camadas, remoção de fundo, grade, régua e retícula)
(function () {
  const PALETTE = [
    '#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f',
    '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436',
    '#29adff', '#83769c', '#ff77a8', '#ffccaa', '#3a4466', '#ffffff'
  ];

  const state = {
    inited: false,
    w: 32,
    h: 32,
    layers: [],
    activeLayer: 0,
    tool: 'pencil',
    shape: 'square',
    size: 1,
    tol: 24,
    paintTransparent: false,
    zoom: 12,
    panX: 0,
    panY: 0,
    opts: { grid: true, gridStep: 1, ruler: true, reticle: true, checker: true },
    cursor: { x: -1, y: -1, inside: false },
    drawing: false,
    panning: false,
    spaceDown: false,
    lastPt: null,
    shapeStart: null,
    selection: null,
    polySelection: null,
    selInverted: false,
    lassoPts: [],
    freePts: [],
    polyPts: [],
    shapePreview: null,
    pendingShape: null,
    shapeDrag: null,
    customBrush: null,
    sym: { mode: 'off', cx: null, cy: null, angle: 45, dragging: false },
    undoStack: [],
    redoStack: [],
    sourceName: '',
    galleryFileName: ''
  };

  function $(id) { return document.getElementById(id); }

  function createLayer(name, w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return { id: Math.random().toString(36).slice(2, 9), name, visible: true, opacity: 1, blend: 'source-over', canvas: c, ctx: c.getContext('2d', { willReadFrequently: true }) };
  }

  function cloneLayersSnapshot() {
    return {
      w: state.w,
      h: state.h,
      activeLayer: state.activeLayer,
      layers: state.layers.map(l => {
        const copy = createLayer(l.name, state.w, state.h);
        copy.id = l.id;
        copy.visible = l.visible;
        copy.opacity = l.opacity;
        copy.blend = l.blend || 'source-over';
        if (l.isGroup) copy.isGroup = true;
        if (l.groupId) copy.groupId = l.groupId;
        if (l.collapsed) copy.collapsed = true;
        if (l.linked) copy.linked = true;
        if (l.isRef) copy.isRef = true;
        if (l.isGuide3D) copy.isGuide3D = true;
        if (l.guide3d) copy.guide3d = JSON.parse(JSON.stringify(l.guide3d));
        if (l.panelPoly) copy.panelPoly = l.panelPoly.map(p => [p[0], p[1]]);
        if (l.panelOverflow) copy.panelOverflow = true;
        if (l.panelHiddenFrame) copy.panelHiddenFrame = true;
        if (l.textData) { copy.textData = JSON.parse(JSON.stringify(l.textData)); if (l.textBox) copy.textBox = { ...l.textBox }; }
        copy.ctx.drawImage(l.canvas, 0, 0);
        return copy;
      })
    };
  }

  function pushUndo() {
    state.undoStack.push(cloneLayersSnapshot());
    if (state.undoStack.length > 30) state.undoStack.shift();
    state.redoStack.length = 0;
  }

  function restoreSnapshot(snap) {
    state.w = snap.w;
    state.h = snap.h;
    state.layers = snap.layers;
    state.activeLayer = Math.min(snap.activeLayer, state.layers.length - 1);
    $('ed-w').value = state.w;
    $('ed-h').value = state.h;
    renderLayersList();
    renderAll();
  }

  window.edUndo = function () {
    if (!state.undoStack.length) return;
    state.redoStack.push(cloneLayersSnapshot());
    restoreSnapshot(state.undoStack.pop());
  };

  window.edRedo = function () {
    if (!state.redoStack.length) return;
    state.undoStack.push(cloneLayersSnapshot());
    restoreSnapshot(state.redoStack.pop());
  };

  function curLayer() {
    return state.layers[state.activeLayer] || state.layers[0];
  }

  function requireVisibleLayer() {
    const l = curLayer();
    if (!l || l.visible === false) {
      if (window.setStatus) setStatus('🔒 Camada oculta — ative o olho (👁) para editar ou apagar.');
      return null;
    }
    if (l.textData && !textLayerGuard(l)) return null;
    return l;
  }

  // Camada de texto é editável (guarda o texto); pintar/apagar/filtrar exige convertê-la em imagem antes,
  // como no Photoshop ("Rasterizar"). Devolve true se pode seguir (já convertida ou não é texto).
  function textLayerGuard(l) {
    if (!l || !l.textData) return true;
    const ok = confirm(`"${l.name}" é uma camada de TEXTO editável.\n\nPara pintar, apagar ou aplicar efeitos de pixel nela, é preciso converter o texto em imagem (o texto deixa de ser editável).\n\nConverter agora?`);
    if (!ok) {
      if (window.setStatus) setStatus('✏ Camada de texto: use a ferramenta T para mover/editar, ou "🖼 Converter texto em imagem".');
      return false;
    }
    pushUndo();
    delete l.textData;
    delete l.textBox;
    renderLayersList();
    if (window.setStatus) setStatus(`🖼 "${l.name}" convertida em imagem.`);
    return true;
  }

  function hexToRgba(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
  }

  function rgbaToHex(r, g, b) {
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  }

  function loadCustomPalette() {
    try { return JSON.parse(localStorage.getItem('bt_ed_custom_palette') || '[]'); } catch (e) { return []; }
  }

  function saveCustomPalette(list) {
    try { localStorage.setItem('bt_ed_custom_palette', JSON.stringify(list.slice(0, 30))); } catch (e) { }
  }

  function buildPalette() {
    const box = $('ed-palette');
    if (!box) return;
    box.innerHTML = '';
    PALETTE.forEach(hex => {
      const btn = document.createElement('button');
      btn.className = 'ed-swatch';
      btn.style.background = hex;
      btn.title = hex;
      btn.onclick = () => { $('ed-color').value = hex; edSyncHexFromColor(); };
      box.appendChild(btn);
    });
    loadCustomPalette().forEach((hex, idx) => {
      const btn = document.createElement('button');
      btn.className = 'ed-swatch custom';
      btn.style.background = hex;
      btn.title = hex + ' (personalizada — clique direito para remover)';
      btn.onclick = () => { $('ed-color').value = hex; edSyncHexFromColor(); };
      btn.oncontextmenu = e => {
        e.preventDefault();
        const cur = loadCustomPalette();
        cur.splice(idx, 1);
        saveCustomPalette(cur);
        buildPalette();
      };
      box.appendChild(btn);
    });
  }

  window.edSyncHexFromColor = function () {
    const c = $('ed-color')?.value;
    if (c && $('ed-hex')) $('ed-hex').value = c;
  };

  window.edSetHexColor = function (val) {
    const v = (val || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
      $('ed-color').value = v.toLowerCase();
    } else {
      edSyncHexFromColor();
    }
  };

  window.edAddCustomColor = function () {
    const hex = ($('ed-color')?.value || '').toLowerCase();
    if (!hex) return;
    const list = loadCustomPalette();
    if (!list.includes(hex) && !PALETTE.includes(hex)) {
      list.push(hex);
      saveCustomPalette(list);
      buildPalette();
    }
  };

  function syncOptButtons() {
    $('ed-btn-grid').classList.toggle('on', state.opts.grid);
    $('ed-btn-ruler').classList.toggle('on', state.opts.ruler);
    $('ed-btn-reticle').classList.toggle('on', state.opts.reticle);
    $('ed-btn-checker').classList.toggle('on', state.opts.checker);
    $('ed-stage-wrap').classList.toggle('no-ruler', !state.opts.ruler);
    const zl = $('ed-zoom-lbl');
    if (zl && document.activeElement !== zl) zl.value = Math.round(state.zoom * 100) + '%';
  }

  // Zoom digitado (valor personalizado, 15% a 4000%)
  window.edSetZoomPct = function (v, inp) {
    if (inp && inp.dataset.cancel) { delete inp.dataset.cancel; syncOptButtons(); return; }
    const n = parseFloat(String(v).replace(',', '.').replace(/[^\d.]/g, ''));
    if (!(n > 0)) { syncOptButtons(); return; }
    window.edZoomBy((n / 100) / state.zoom);
    if (inp) inp.value = Math.round(state.zoom * 100) + '%';
  };

  window.edToggleOpt = function (key) {
    state.opts[key] = !state.opts[key];
    syncOptButtons();
    renderAll();
  };

  window.edSetGridStep = function (val) {
    state.opts.gridStep = Math.max(1, parseInt(val, 10) || 1);
    renderAll();
  };

  function getSymOrigin() {
    return {
      cx: state.sym.cx != null ? state.sym.cx : state.w / 2,
      cy: state.sym.cy != null ? state.sym.cy : state.h / 2,
    };
  }

  function getSymRad() {
    if (state.sym.mode === 'vertical') return Math.PI / 2;
    if (state.sym.mode === 'horizontal') return 0;
    return ((state.sym.angle || 0) * Math.PI) / 180;
  }

  window.edSetSymAxis = function (mode) {
    state.sym.mode = mode || 'off';
    if (state.sym.cx == null) state.sym.cx = state.w / 2;
    if (state.sym.cy == null) state.sym.cy = state.h / 2;
    const aw = $('ed-sym-angle-wrap');
    if (aw) aw.style.display = state.sym.mode === 'angle' ? 'flex' : 'none';
    renderAll();
  };

  window.edSetSymAngle = function (deg) {
    state.sym.angle = Number(deg) || 0;
    if ($('ed-sym-angle-lbl')) $('ed-sym-angle-lbl').textContent = state.sym.angle + '°';
    renderAll();
  };

  window.edResetSymAxis = function () {
    state.sym.cx = state.w / 2;
    state.sym.cy = state.h / 2;
    renderAll();
  };

  window.edSetTool = function (tool) {
    if (state.tool === 'polygon' && tool !== 'polygon' && state.polyPts.length >= 3) commitPolygon();
    state.tool = tool;
    document.querySelectorAll('.ed-tool').forEach(b => {
      const match = b.dataset.tool === tool || (b.id === 'ed-shape-tool-btn' && tool !== 'line' && SHAPE_TOOLS.has(tool));
      b.classList.toggle('active', match);
    });
    const vp = $('ed-viewport');
    if (vp) vp.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
    if (window.syncToolOptsVisibility) syncToolOptsVisibility('#ed-pane-image .ed-tool-opts', tool);
  };

  const SHAPE_ICONS = { rect: '▭', ellipse: '◯', tri_iso: '△', tri_eq: '▲', tri_right: '⊿', diamond: '◆', star: '★', arrow: '➡' };
  window.edSelectShapeType = function (tool) {
    const t = tool || 'rect';
    const btn = $('ed-shape-tool-btn');
    if (btn) {
      btn.dataset.tool = t;
      btn.innerHTML = `${SHAPE_ICONS[t] || '▭'}<span class="ed-fly-caret">▾</span>`;
    }
    window.edSetTool(t);
  };

  window.edPickShapeTool = function (tool, icon) {
    if ($('ed-shape-type')) $('ed-shape-type').value = tool;
    const btn = $('ed-shape-tool-btn');
    if (btn) {
      btn.dataset.tool = tool;
      btn.innerHTML = icon + '<span class="ed-fly-caret">▾</span>';
    }
    const menu = $('ed-shape-menu');
    if (menu) menu.style.display = 'none';
    edSetTool(tool);
  };

  function bindShapeFlyout() {
    const btn = $('ed-shape-tool-btn');
    const menu = $('ed-shape-menu');
    if (!btn || !menu) return;
    let holdTimer = null;
    let held = false;
    const showMenu = () => {
      const r = btn.getBoundingClientRect();
      menu.style.left = Math.round(r.right + 4) + 'px';
      menu.style.top = Math.round(r.top) + 'px';
      menu.style.display = 'flex';
    };
    btn.addEventListener('pointerdown', e => {
      if (e.button === 2) return;
      held = false;
      holdTimer = setTimeout(() => {
        held = true;
        showMenu();
      }, 280);
    });
    btn.addEventListener('pointerup', () => {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (!held) edSetTool(btn.dataset.tool || 'rect');
    });
    btn.addEventListener('pointerleave', () => {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    });
    btn.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (menu.style.display === 'none') showMenu();
      else menu.style.display = 'none';
    });
    document.addEventListener('pointerdown', e => {
      if (menu.style.display !== 'none' && !btn.contains(e.target) && !menu.contains(e.target)) {
        menu.style.display = 'none';
      }
    });
  }

  window.edSetSize = function (v) {
    state.size = Math.max(1, parseInt(v, 10) || 1);
    $('ed-size-lbl').textContent = state.size;
    if (window.edUpdatePendingStyle) edUpdatePendingStyle();
    renderAll();
  };

  window.edSetShape = function (v) {
    state.shape = v || 'square';
    renderAll();
  };

  // Ponta importada vai para a biblioteca compartilhada (fica salva e aparece nos outros editores)
  window.edImportBrushStamp = async function (input) {
    const files = input.files;
    if (!files || !files.length) return;
    try {
      const got = window.BtBrush ? await window.BtBrush.importFiles(files) : [];
      if (got.length) {
        state.shape = 'custom';
        if ($('ed-shape')) $('ed-shape').value = 'custom';
        if (window.setStatus) setStatus(`🖌 Ponta "${got[got.length - 1].name}" importada e salva na biblioteca de pontas.`);
      }
    } catch (e) { alert('Não foi possível importar a ponta: ' + e.message); }
    input.value = '';
    renderAll();
  };

  window.edOpenBrushLibrary = function () {
    if (!window.BtBrush) { alert('ui/brush_engine.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    window.BtBrush.openLibrary({
      onPick: t => {
        state.shape = 'custom';
        if ($('ed-shape')) $('ed-shape').value = 'custom';
        if (window.setStatus) setStatus(`🖌 Ponta "${t.name}" em uso (formato "★ Ponta da biblioteca").`);
        renderAll();
      },
    });
  };

  window.edSetTol = function (v) {
    state.tol = Math.max(0, parseInt(v, 10) || 0);
    $('ed-tol-lbl').textContent = state.tol;
  };

  window.edApplyPreset = function (val) {
    if (val === 'custom') return;
    const [w, h] = val.split('x').map(n => parseInt(n, 10));
    if (w && h) { $('ed-w').value = w; $('ed-h').value = h; }
  };

  window.edMarkCustomPreset = function () {
    const sel = $('ed-preset');
    if (sel) sel.value = 'custom';
  };

  window.edNewCanvas = function (wOverride, hOverride) {
    const w = Math.max(1, Math.min(4096, parseInt(wOverride || $('ed-w').value, 10) || 32));
    const h = Math.max(1, Math.min(4096, parseInt(hOverride || $('ed-h').value, 10) || 32));
    $('ed-w').value = w;
    $('ed-h').value = h;
    state.w = w;
    state.h = h;
    state.layers = [createLayer('Camada 1', w, h)];
    state.activeLayer = 0;
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    state.sourceName = '';
    state.galleryFileName = ''; state.galleryOwnedFile = '';
    renderLayersList();
    edFitView();
  };

  window.edResizeCanvas = function () {
    const w = Math.max(1, Math.min(4096, parseInt($('ed-w').value, 10) || state.w));
    const h = Math.max(1, Math.min(4096, parseInt($('ed-h').value, 10) || state.h));
    if (w === state.w && h === state.h) return;
    pushUndo();
    state.layers = state.layers.map(l => {
      const nl = createLayer(l.name, w, h);
      nl.visible = l.visible;
      nl.opacity = l.opacity;
      if (l.isRef) nl.isRef = true;
      nl.ctx.drawImage(l.canvas, 0, 0);
      return nl;
    });
    state.w = w;
    state.h = h;
    renderLayersList();
    edFitView();
  };

  function getGuide3DLayer() {
    return state.layers.find(x => x.isGuide3D) || null;
  }

  function syncGuide3DBar() {
    const bar = $('ed-guide3d-bar');
    if (!bar) return;
    const l = curLayer();
    if (!l || !l.isGuide3D || !l.guide3d || !window.EdGuide3D) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    const sc = l.guide3d;
    const focus = sc.editFocus || 'object';
    if ($('g3d-sketch-btn')) $('g3d-sketch-btn').classList.toggle('on', !!sc.sketchMode);
    if ($('g3d-sketch-clr')) $('g3d-sketch-clr').style.display = sc.sketchMode ? '' : 'none';
    if ($('g3d-exportable')) $('g3d-exportable').checked = !!l.exportable;
    ['object', 'light', 'camera'].forEach(k => {
      const p = $('g3d-pane-' + k);
      if (p) p.style.display = (k === focus) ? 'flex' : 'none';
      const b = $('g3d-tab-' + k);
      if (b) b.classList.toggle('on', k === focus);
    });

    if ($('g3d-cam-yaw')) $('g3d-cam-yaw').value = sc.camera.yaw;
    if ($('g3d-cam-pitch')) $('g3d-cam-pitch').value = sc.camera.pitch;
    if ($('g3d-cam-dist')) $('g3d-cam-dist').value = sc.camera.dist;
    if ($('g3d-cam-fov')) $('g3d-cam-fov').value = sc.camera.fov;

    const lights = window.EdGuide3D.ensureLights(sc);
    const lSel = $('g3d-light-sel');
    if (lSel) {
      lSel.innerHTML = lights.map(lt => `<option value="${lt.id}">${lt.name}</option>`).join('');
      lSel.value = sc.selectedLightId;
    }
    const curLight = lights.find(x => x.id === sc.selectedLightId) || lights[0];
    if (curLight) {
      if ($('g3d-light-col')) $('g3d-light-col').value = curLight.color || '#ffffff';
      if ($('g3d-light-az')) $('g3d-light-az').value = curLight.az;
      if ($('g3d-light-el')) $('g3d-light-el').value = curLight.el;
      if ($('g3d-light-dist')) $('g3d-light-dist').value = curLight.dist;
      if ($('g3d-light-int')) $('g3d-light-int').value = curLight.intensity;
      if ($('g3d-light-sh')) $('g3d-light-sh').checked = !!curLight.castShadow;
    }
    if ($('g3d-ambient')) $('g3d-ambient').value = sc.ambient != null ? sc.ambient : 0.24;

    const sel = $('g3d-obj-sel');
    if (sel) {
      sel.innerHTML = (sc.objects || []).map(o => `<option value="${o.id}">${o.name}</option>`).join('');
      if (sc.selectedObjId) sel.value = sc.selectedObjId;
    }
    const obj = (sc.objects || []).find(o => o.id === sc.selectedObjId) || sc.objects[0] || null;
    if (obj && !sc.selectedObjId) sc.selectedObjId = obj.id;
    const box = $('g3d-obj-props');
    if (!box) return;
    if (!obj) { box.innerHTML = ''; box.dataset.objId = ''; return; }
    if (box.dataset.objId === obj.id && box.contains(document.activeElement)) return;
    box.dataset.objId = obj.id;
    const buildModelSelect = (type, curId) => {
      if (!window.EdGuide3DModels) return '';
      const list = window.EdGuide3DModels.list(type);
      if (!list.length) return '';
      const opts = list.map(m => `<option value="${m.id}" ${(curId === m.id || (!curId && m.isDefault)) ? 'selected' : ''}>${m.name}</option>`).join('');
      return `<select style="width:auto;max-width:135px" title="Modelo 3D (${type})" onchange="edG3dSetObjStr('modelId',this.value)">${opts}</select>
        <button class="mini-btn" style="padding:2px 6px" title="Escolher modelo com preview 3D" onclick="edG3dOpenPicker('${type}')">🖼️</button>
        <button class="mini-btn" style="padding:2px 6px" title="Configurar pasta externa de modelos 3D" onclick="edG3dConfigModelsDir()">📁</button>`;
    };
    if (obj.type === 'cube') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        <label>L: <input type="range" min="0.4" max="3.5" step="0.1" value="${obj.w}" style="width:42px" oninput="edG3dSetObjProp('w',this.value)"></label>
        <label>A: <input type="range" min="0.4" max="3.5" step="0.1" value="${obj.h}" style="width:42px" oninput="edG3dSetObjProp('h',this.value)"></label>
        <label>P: <input type="range" min="0.4" max="3.5" step="0.1" value="${obj.d}" style="width:42px" oninput="edG3dSetObjProp('d',this.value)"></label>
        <label title="Afunilar topo">Afun: <input type="range" min="-0.5" max="0.7" step="0.05" value="${obj.taperX || 0}" style="width:42px" oninput="edG3dSetObjProp('taperX',this.value);edG3dSetObjProp('taperZ',this.value)"></label>
        <label title="Inclinar / Deformar">Incl: <input type="range" min="-1" max="1" step="0.05" value="${obj.skewX || 0}" style="width:42px" oninput="edG3dSetObjProp('skewX',this.value)"></label>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}`;
    } else if (obj.type === 'sphere') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        <label>Raio: <input type="range" min="0.25" max="2.2" step="0.05" value="${obj.r}" style="width:52px" oninput="edG3dSetObjProp('r',this.value)"></label>`;
    } else if (obj.type === 'mannequin') {
      const jk = sc.selectedJoint && sc.selectedJoint.objId === obj.id && sc.selectedJoint.poseKey !== 'root' ? sc.selectedJoint.poseKey : '';
      const jv = jk && obj.pose && obj.pose[jk] ? obj.pose[jk] : null;
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${buildModelSelect('mannequin', obj.modelId)}
        <select style="width:auto" onchange="edG3dSetPose(this.value)">
          <option value="stand" ${obj.poseName === 'stand' ? 'selected' : ''}>🧍 Em pé</option>
          <option value="walk" ${obj.poseName === 'walk' ? 'selected' : ''}>🚶 Andando</option>
          <option value="run" ${obj.poseName === 'run' ? 'selected' : ''}>🏃 Correndo</option>
          <option value="sit" ${obj.poseName === 'sit' ? 'selected' : ''}>🪑 Sentado</option>
          <option value="action" ${obj.poseName === 'action' ? 'selected' : ''}>🥊 Ação</option>
        </select>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}
        ${jv ? `<label title="Rotação Z/Y da junta selecionada">Junta Y: <input type="range" min="-150" max="150" value="${jv[1] || 0}" style="width:44px" oninput="edG3dSetJointY(this.value)"></label>` : '<span style="color:var(--muted)">Arraste juntas azuis</span>'}`;
    } else if (obj.type === 'hand') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${buildModelSelect('hand', obj.modelId)}
        <select style="width:auto" onchange="edG3dSetObjStr('side',this.value)">
          <option value="right" ${obj.side !== 'left' ? 'selected' : ''}>🤚 Direita</option>
          <option value="left" ${obj.side === 'left' ? 'selected' : ''}>✋ Esquerda</option>
        </select>
        <select style="width:auto" onchange="edG3dSetHandPose(this.value)">
          <option value="open" ${obj.poseName === 'open' ? 'selected' : ''}>🖐 Aberta</option>
          <option value="fist" ${obj.poseName === 'fist' ? 'selected' : ''}>✊ Punho</option>
          <option value="point" ${obj.poseName === 'point' ? 'selected' : ''}>☝ Apontar</option>
          <option value="peace" ${obj.poseName === 'peace' ? 'selected' : ''}>✌ Paz</option>
          <option value="grab" ${obj.poseName === 'grab' ? 'selected' : ''}>🤏 Segurar</option>
        </select>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}`;
    } else if (obj.type === 'bust') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${buildModelSelect('bust', obj.modelId)}
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}
        <span style="color:var(--muted)">Arraste cabeça/ombros</span>`;
    } else if (obj.type === 'mesh') {
      box.innerHTML = `<span style="opacity:0.4">|</span>
        ${window.EdGuide3D.buildRotHtml(obj, 'edG3dSetObjProp')}
        ${window.EdGuide3D.buildScaleHtml(obj, 'edG3dSetObjProp')}`;
    }
  }

  window.edAddGuide3D = function (kind) {
    if (!window.EdGuide3D) return;
    pushUndo();
    if (!curLayer()?.isGuide3D && state.activeLayer > 0) state.lastNormalLayer = state.activeLayer;
    let idx = state.layers.findIndex(x => x.isGuide3D);
    if (idx < 0) {
      const g = createLayer('💡🦴 Guia 3D', state.w, state.h);
      g.isRef = true;
      g.isGuide3D = true;
      g.opacity = 0.85;
      g.guide3d = window.EdGuide3D.createDefaultScene();
      state.layers.unshift(g);
      if (state.lastNormalLayer != null) state.lastNormalLayer += 1;
      idx = 0;
    }
    const gl = state.layers[idx];
    const count = (gl.guide3d.objects || []).filter(o => o.type === kind).length + 1;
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
      gl.guide3d.objects.push(obj);
      gl.guide3d.selectedObjId = obj.id;
      gl.guide3d.editFocus = 'object';
    }
    state.activeLayer = idx;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('💡 Camada Guia 3D selecionada (nunca exportada). Clique em "✕ Fechar (Desenhar)" para voltar à última camada.');
  };

  window.edOpenGuide3DModels = function () {
    if (!window.EdGuide3DModels || !window.EdGuide3DModels.openPicker) {
      edAddGuide3D('mannequin');
      return;
    }
    window.EdGuide3DModels.openPicker(null, null, (id, itemMeta) => {
      const m = itemMeta || window.EdGuide3DModels.get(id);
      if (m && m.meshData && window.EdGuide3D.makeCustomMeshObj) {
        if (!curLayer()?.isGuide3D && state.activeLayer > 0) state.lastNormalLayer = state.activeLayer;
        let idx = state.layers.findIndex(x => x.isGuide3D);
        if (idx < 0) { edAddGuide3D('cube'); idx = state.layers.findIndex(x => x.isGuide3D); state.layers[idx].guide3d.objects = []; }
        const gl = state.layers[idx];
        const obj = window.EdGuide3D.makeCustomMeshObj(m.name || 'Modelo 3D', m.meshData);
        gl.guide3d.objects.push(obj);
        gl.guide3d.selectedObjId = obj.id;
        gl.guide3d.editFocus = 'object';
        state.activeLayer = idx;
        renderLayersList();
        renderAll();
        return;
      }
      const t = (m && m.type) || 'mannequin';
      edAddGuide3D(t);
      const gl = getGuide3DLayer();
      if (gl && gl.guide3d && gl.guide3d.objects && gl.guide3d.objects.length) {
        const last = gl.guide3d.objects[gl.guide3d.objects.length - 1];
        last.modelId = id;
        if (m && m.name) last.name = m.name;
        renderAll();
      }
    });
  };

  window.edToggleG3dSection = function () {
    const body = $('ed-g3d-sec-body');
    const btn = $('ed-g3d-sec-btn');
    if (!body) return;
    const hide = body.style.display !== 'none';
    body.style.display = hide ? 'none' : '';
    if (btn) btn.textContent = hide ? '▸' : '▾';
  };

  window.edG3dImportMesh = function (input) {
    const file = input.files && input.files[0];
    if (!file || !window.EdGuide3D || !window.EdGuide3D.parseMeshFile) return;
    window.EdGuide3D.parseMeshFile(file, (err, meshData) => {
      if (err || !meshData) { alert('Erro ao importar modelo 3D: ' + (err ? err.message : 'formato inválido')); return; }
      pushUndo();
      if (!curLayer()?.isGuide3D && state.activeLayer > 0) state.lastNormalLayer = state.activeLayer;
      let idx = state.layers.findIndex(x => x.isGuide3D);
      if (idx < 0) {
        const g = createLayer('💡🦴 Guia 3D', state.w, state.h);
        g.isRef = true;
        g.isGuide3D = true;
        g.exportable = false;
        g.opacity = 0.85;
        g.guide3d = window.EdGuide3D.createDefaultScene();
        g.guide3d.objects = [];
        state.layers.unshift(g);
        if (state.lastNormalLayer != null) state.lastNormalLayer += 1;
        idx = 0;
      }
      const gl = state.layers[idx];
      const obj = window.EdGuide3D.makeCustomMeshObj(file.name.replace(/\.(obj|stl|bt3d|json)$/i, ''), meshData);
      gl.guide3d.objects.push(obj);
      gl.guide3d.selectedObjId = obj.id;
      gl.guide3d.editFocus = 'object';
      state.activeLayer = idx;
      renderLayersList();
      renderAll();
      if (window.setStatus) setStatus(`📥 Modelo "${file.name}" importado na Guia 3D (apenas referência por padrão; marque "Exportar na cena" se desejar exportar).`);
    });
    input.value = '';
  };

  window.edG3dToggleExportable = function (val) {
    const l = getGuide3DLayer();
    if (!l) return;
    l.exportable = !!val;
    l.isRef = !l.exportable;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(l.exportable ? '✅ Guia 3D marcada como Exportável (sairá na imagem final).' : '💡 Guia 3D voltou para modo Referência (não será exportada).');
  };

  window.edG3dBakeToLayer = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    pushUndo();
    const nl = createLayer('🎨 3D na Cena', state.w, state.h);
    window.EdGuide3D.render(nl.ctx, l.guide3d, state.w, state.h, { hideHandles: true });
    state.layers.splice(state.activeLayer + 1, 0, nl);
    state.activeLayer = state.activeLayer + 1;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('🖼️ Modelo 3D convertido em camada de desenho editável na cena!');
  };

  window.edCloseGuide3D = function () {
    let target = state.lastNormalLayer;
    if (target == null || !state.layers[target] || state.layers[target].isGuide3D) {
      target = state.layers.findIndex(x => !x.isGuide3D);
    }
    if (target >= 0) {
      state.activeLayer = target;
      renderLayersList();
      renderAll();
    }
  };
  window.edG3dSetFocus = function (focus) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.editFocus = focus || 'object';
    syncGuide3DBar();
  };
  window.edG3dToggleSketch = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.sketchMode = !l.guide3d.sketchMode;
    syncGuide3DBar();
    if (window.setStatus) {
      setStatus(l.guide3d.sketchMode ? 'Modo Rascunhar no 3D ativo: use Lápis/Pincel/Borracha, Cor e Tamanho para desenhar direto no modelo!' : 'Modo Rascunhar no 3D desativado.');
    }
  };
  window.edG3dClearSketch = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (obj) obj.strokes = [];
    renderAll();
  };
  window.edG3dSelectLight = function (id) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.selectedLightId = id;
    renderAll();
  };
  window.edG3dAddLight = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const lights = window.EdGuide3D.ensureLights(l.guide3d);
    const nl = window.EdGuide3D.makeLightObj(lights.length + 1);
    lights.push(nl);
    l.guide3d.selectedLightId = nl.id;
    l.guide3d.editFocus = 'light';
    renderAll();
  };
  window.edG3dRemoveLight = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const lights = window.EdGuide3D.ensureLights(l.guide3d);
    if (lights.length <= 1) return;
    l.guide3d.lights = lights.filter(x => x.id !== l.guide3d.selectedLightId);
    l.guide3d.selectedLightId = l.guide3d.lights[0].id;
    renderAll();
  };
  window.edG3dSetAmbient = function (v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.ambient = Number(v) || 0.24;
    renderAll();
  };

  window.edG3dSelectObj = function (id) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.selectedObjId = id;
    l.guide3d.selectedJoint = null;
    renderAll();
  };
  window.edG3dRemoveObj = function () {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.objects = (l.guide3d.objects || []).filter(o => o.id !== l.guide3d.selectedObjId);
    l.guide3d.selectedObjId = (l.guide3d.objects[0] && l.guide3d.objects[0].id) || null;
    renderAll();
  };
  window.edG3dSetCam = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    l.guide3d.camera[k] = Number(v) || 0;
    renderAll();
  };
  window.edG3dCamPreset = function (p) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const c = l.guide3d.camera;
    if (p === '34') { c.yaw = 32; c.pitch = 20; c.fov = 45; }
    else if (p === 'front') { c.yaw = 0; c.pitch = 6; c.fov = 38; }
    else if (p === 'top') { c.yaw = 0; c.pitch = 80; c.fov = 35; }
    else if (p === 'low') { c.yaw = 26; c.pitch = -14; c.fov = 62; }
    renderAll();
  };
  window.edG3dSetLight = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const lights = window.EdGuide3D.ensureLights(l.guide3d);
    const cur = lights.find(x => x.id === l.guide3d.selectedLightId) || lights[0];
    if (!cur) return;
    cur[k] = k === 'castShadow' ? !!v : (k === 'color' ? String(v || '#ffffff') : (Number(v) || 0));
    renderAll();
  };
  window.edG3dSetObjProp = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (!obj) return;
    obj[k] = Number(v) || 0;
    renderAll();
  };
  window.edG3dSetObjStr = function (k, v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (obj) { obj[k] = String(v || ''); renderAll(); updateGuide3DUi(); }
  };
  window.edG3dOpenPicker = function (type) {
    if (!window.EdGuide3DModels || !window.EdGuide3DModels.openPicker) return;
    const l = getGuide3DLayer();
    const obj = l && l.guide3d && (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    window.EdGuide3DModels.openPicker(type, obj && obj.modelId, id => {
      edG3dSetObjStr('modelId', id);
    });
  };
  window.edG3dConfigModelsDir = async function () {
    if (!window.EdGuide3DModels) return;
    try {
      const cfg = await window.EdGuide3DModels.getConfig();
      const cur = (cfg && cfg.models_dir) || '';
      const val = prompt('Pasta externa de modelos 3D (.js / .json):\n(Deixe vazio para usar o padrão)', cur);
      if (val === null) return;
      const res = await window.EdGuide3DModels.setCustomDir(val.trim());
      if (res && res.ok) {
        updateGuide3DUi();
        renderAll();
      } else {
        alert((res && res.message) || 'Erro ao configurar pasta.');
      }
    } catch (e) {
      alert('Falha ao consultar configurações de modelos 3D.');
    }
  };
  if (window.EdGuide3DModels) {
    window.EdGuide3DModels.onChange(() => {
      if (getGuide3DLayer()) { updateGuide3DUi(); renderAll(); }
    });
  }
  window.edG3dSetHandPose = function (name) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    const pr = window.EdGuide3D.HAND_PRESETS && window.EdGuide3D.HAND_PRESETS[name];
    if (obj && obj.type === 'hand' && pr) { obj.poseName = name; obj.pose = window.EdGuide3D.clonePose(pr); renderAll(); }
  };
  window.edG3dSetPose = function (name) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !window.EdGuide3D) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedObjId);
    if (!obj || obj.type !== 'mannequin') return;
    const preset = window.EdGuide3D.POSE_PRESETS[name];
    if (!preset) return;
    obj.poseName = name;
    obj.pose = window.EdGuide3D.clonePose(preset);
    renderAll();
  };
  window.edG3dSetJointY = function (v) {
    const l = getGuide3DLayer();
    if (!l || !l.guide3d || !l.guide3d.selectedJoint) return;
    const obj = (l.guide3d.objects || []).find(o => o.id === l.guide3d.selectedJoint.objId);
    const pk = l.guide3d.selectedJoint.poseKey;
    if (obj && obj.pose && obj.pose[pk]) {
      obj.pose[pk][1] = Number(v) || 0;
      renderAll();
    }
  };

  window.edFitView = function () {
    const vp = $('ed-viewport');
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pad = 28;
    const z = Math.max(0.25, Math.min(32, Math.min((rect.width - pad) / state.w, (rect.height - pad) / state.h)));
    state.zoom = state.w <= 128 ? Math.max(1, Math.floor(z)) : z;
    state.panX = Math.floor((rect.width - state.w * state.zoom) / 2);
    state.panY = Math.floor((rect.height - state.h * state.zoom) / 2);
    state.lastFit = { zoom: state.zoom, panX: state.panX, panY: state.panY, w: state.w, h: state.h };
    syncOptButtons();
    renderAll();
  };

  // A área de desenho mudou de tamanho (girar o celular, abrir/fechar gaveta, redimensionar janela):
  // se a visão ainda é a do "Ajustar", reajusta; se o usuário deu zoom/arrastou, mantém o mesmo centro.
  let edVpSize = null;
  function onViewportResize() {
    const vp = $('ed-viewport');
    if (!vp) return;
    const r = vp.getBoundingClientRect();
    if (!r.width || !r.height) return; // aba escondida: espera aparecer
    const prev = edVpSize;
    edVpSize = { w: r.width, h: r.height };
    if (!prev || (Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1)) return;
    const f = state.lastFit;
    if (!prev.w || !prev.h || (f && f.zoom === state.zoom && f.panX === state.panX && f.panY === state.panY && f.w === state.w && f.h === state.h)) {
      window.edFitView();
      return;
    }
    state.panX = Math.round(state.panX + (r.width - prev.w) / 2);
    state.panY = Math.round(state.panY + (r.height - prev.h) / 2);
    renderAll();
  }

  window.edZoomBy = function (factor, anchorX, anchorY) {
    const vp = $('ed-viewport');
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const cx = anchorX != null ? anchorX : rect.width / 2;
    const cy = anchorY != null ? anchorY : rect.height / 2;
    const wx = (cx - state.panX) / state.zoom;
    const wy = (cy - state.panY) / state.zoom;
    state.zoom = Math.max(0.15, Math.min(40, state.zoom * factor));
    state.panX = Math.round(cx - wx * state.zoom);
    state.panY = Math.round(cy - wy * state.zoom);
    syncOptButtons();
    renderAll();
  };

  // ---------------- Camadas & Pastas ----------------
  function findGroup(gid) {
    return gid ? state.layers.find(x => x.id === gid && x.isGroup) : null;
  }

  function resolveLayerProps(l) {
    const grp = findGroup(l.groupId);
    const linkedPanel = (!l.panelPoly && l.linked) ? state.layers.find(x => x.linked && x.panelPoly) : null;
    const panelSrc = l.panelPoly ? l : (grp && grp.panelPoly ? grp : linkedPanel);
    return {
      visible: !!l.visible && (grp ? !!grp.visible : true),
      opacity: grp ? (l.opacity * grp.opacity) : l.opacity,
      isRef: !!l.isRef || (grp ? !!grp.isRef : false),
      panelPoly: panelSrc ? panelSrc.panelPoly : null,
      panelOverflow: panelSrc ? !!panelSrc.panelOverflow : false,
      panelHiddenFrame: panelSrc ? !!panelSrc.panelHiddenFrame : false,
    };
  }

  window.edAddGroup = function () {
    pushUndo();
    const g = createLayer(`Pasta ${state.layers.filter(x => x.isGroup).length + 1}`, state.w, state.h);
    g.isGroup = true;
    g.collapsed = false;
    state.layers.push(g);
    state.activeLayer = state.layers.length - 1;
    renderLayersList();
    renderAll();
  };

  window.edAddSubLayer = function (idx) {
    const target = state.layers[idx];
    if (!target) return;
    pushUndo();
    if (target.isGroup) {
      const sub = createLayer(`Subcamada`, state.w, state.h);
      sub.groupId = target.id;
      target.collapsed = false;
      state.layers.splice(idx, 0, sub);
      state.activeLayer = idx;
    } else {
      // Promove camada/quadrinho para pasta mantendo moldura no grupo
      const grp = createLayer(target.name, state.w, state.h);
      grp.isGroup = true;
      grp.collapsed = false;
      if (target.panelPoly) {
        grp.panelPoly = target.panelPoly;
        grp.panelOverflow = !!target.panelOverflow;
        grp.panelHiddenFrame = !!target.panelHiddenFrame;
        delete target.panelPoly;
      }
      target.name = target.name + ' (Base)';
      target.groupId = grp.id;
      const sub = createLayer('Camada extra', state.w, state.h);
      sub.groupId = grp.id;
      state.layers.splice(idx + 1, 0, sub, grp);
      state.activeLayer = idx + 1;
    }
    renderLayersList();
    renderAll();
  };

  window.edToggleNest = function (idx) {
    const l = state.layers[idx];
    if (!l || l.isGroup) return;
    pushUndo();
    if (l.groupId) {
      l.groupId = '';
    } else {
      for (let j = idx + 1; j < state.layers.length; j++) {
        if (state.layers[j].isGroup) { l.groupId = state.layers[j].id; break; }
      }
    }
    renderLayersList();
    renderAll();
  };

  function renderLayersList() {
    const list = $('ed-layers-list');
    if (!list) return;
    list.innerHTML = '';
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const l = state.layers[i];
      const grp = findGroup(l.groupId);
      if (grp && grp.collapsed) continue;

      const row = document.createElement('div');
      row.className = 'ed-layer-row' + (i === state.activeLayer ? ' active' : '');
      if (grp) row.style.cssText = 'margin-left:14px;border-left:2px solid #ffc107;padding-left:4px';
      row.onclick = () => {
        if (!l.isGuide3D) state.lastNormalLayer = i;
        state.activeLayer = i;
        renderLayersList();
        renderAll();
      };

      if (l.isGroup) {
        const colBtn = document.createElement('button');
        colBtn.className = 'ed-layer-btn';
        colBtn.textContent = l.collapsed ? '▸' : '▾';
        colBtn.title = 'Expandir/recolher pasta';
        colBtn.onclick = e => { e.stopPropagation(); l.collapsed = !l.collapsed; renderLayersList(); };
        row.appendChild(colBtn);
      }

      const eye = document.createElement('button');
      eye.className = 'ed-layer-btn';
      eye.textContent = l.visible ? '👁' : '🚫';
      eye.title = 'Mostrar/ocultar camada';
      eye.onclick = e => { e.stopPropagation(); l.visible = !l.visible; renderLayersList(); renderAll(); };

      const name = document.createElement('span');
      name.className = 'ed-layer-name';
      name.textContent = (l.isRef ? '📌 ' : '') + (l.isGroup ? '📁 ' : '') + (l.textData ? (l.textData.kind === 'wordart' ? '💥 ' : '🅣 ') : '') + l.name;
      if (l.textData) name.title = 'Camada de texto editável — duplo clique para editar o texto';
      if (l.isRef) row.style.borderStyle = 'dashed';
      name.ondblclick = e => {
        e.stopPropagation();
        if (l.textData) { state.activeLayer = i; window.edEditTextLayer(); return; }
        const nn = prompt('Nome da camada:', l.name);
        if (nn && nn.trim()) { l.name = nn.trim(); renderLayersList(); }
      };

      const opBadge = document.createElement('span');
      opBadge.className = 'ed-layer-op';
      opBadge.dataset.layerIdx = String(i);
      opBadge.textContent = Math.round(l.opacity * 100) + '%';

      // Arrastar e soltar para reorganizar (substitui as setinhas ↑ ↓ da linha).
      // Mouse: arraste a linha inteira. Toque: use a alça ⠿ (o resto da lista continua rolando).
      row.dataset.idx = String(i);
      const handle = document.createElement('span');
      handle.className = 'ed-layer-drag';
      handle.textContent = '⠿';
      handle.title = 'Arraste para reorganizar a camada';
      row.prepend(handle);
      row.addEventListener('pointerdown', e => startLayerDrag(e, i, row));

      if (l.linked) { const lk = document.createElement('span'); lk.className = 'ed-layer-flag'; lk.textContent = '🔗'; lk.title = 'Camada vinculada'; row.append(eye, name, lk, opBadge); }
      else row.append(eye, name, opBadge);
      list.appendChild(row);
      if (l.panelPoly) {
        const sub = document.createElement('div');
        sub.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:3px 6px 5px;margin:-2px 0 4px;background:rgba(255,255,255,0.03);border:1px solid var(--border);border-top:none;border-radius:0 0 5px 5px;font-size:10.5px';
        const mkChk = (lbl, checked, title, fn) => {
          const lb = document.createElement('label');
          lb.style.cssText = 'display:inline-flex;align-items:center;gap:3px;cursor:pointer';
          lb.title = title;
          const inp = document.createElement('input');
          inp.type = 'checkbox';
          inp.checked = !!checked;
          inp.onchange = () => { fn(inp.checked); renderAll(); };
          lb.append(inp, document.createTextNode(lbl));
          return lb;
        };
        const ovChk = mkChk('Vazar', l.panelOverflow, 'Permite a imagem vazar e ser exibida sobre as outras camadas', v => { l.panelOverflow = v; });
        const hidChk = mkChk('Ocultar moldura', l.panelHiddenFrame, 'Mantém a área da moldura sem desenhar a borda na tela', v => { l.panelHiddenFrame = v; });
        const bGal = document.createElement('button');
        bGal.className = 'mini-btn';
        bGal.style.cssText = 'font-size:10px;padding:1px 5px';
        bGal.textContent = '🖼 Galeria';
        bGal.onclick = e => { e.stopPropagation(); edOpenPanelGallery(i); };
        const bAi = document.createElement('button');
        bAi.className = 'mini-btn';
        bAi.style.cssText = 'font-size:10px;padding:1px 5px';
        bAi.textContent = '✨ IA';
        bAi.onclick = e => { e.stopPropagation(); edOpenPanelAi(i); };
        sub.append(ovChk, hidChk, bGal, bAi);
        list.appendChild(sub);
      }
    }
    renderLayerActions();
    const cur = curLayer();
    if (cur) {
      const pct = Math.round(cur.opacity * 100);
      $('ed-op').value = pct;
      $('ed-op-lbl').textContent = pct + '%';
      if ($('ed-blend')) $('ed-blend').value = cur.blend || 'source-over';
    }
  }

  // Ações da camada selecionada: ficam na barra do painel (junto de + 📁+ ⎘ ⤓), não em cada linha,
  // para a linha mostrar o nome inteiro.
  function renderLayerActions() {
    const bar = $('ed-layer-actions');
    if (!bar) return;
    bar.innerHTML = '';
    const i = state.activeLayer, l = state.layers[i];
    if (!l) return;
    const mk = (txt, title, fn, on) => {
      const b = document.createElement('button');
      b.className = 'mini-btn' + (on ? ' ed-act-on' : '');
      b.textContent = txt;
      b.title = title;
      b.onclick = e => { e.stopPropagation(); fn(); };
      bar.appendChild(b);
      return b;
    };
    if (l.textData) {
      mk('✏ Texto', 'Editar o texto desta camada (continua editável)', () => window.edEditTextLayer());
      mk('🖼 Em imagem', 'Converter texto em imagem (o texto deixa de ser editável; Ctrl+Z desfaz)', () => window.edRasterizeTextLayer());
    }
    mk('📌', l.isRef ? 'Camada de Referência/Guia (NUNCA é exportada) — clique para tornar exportável' : 'Marcar como Referência/Guia (visível só no editor, nunca exportada)', () => {
      pushUndo();
      l.isRef = !l.isRef;
      renderLayersList();
      renderAll();
      if (window.setStatus) setStatus(l.isRef ? `📌 "${l.name}" marcada como Referência (não será exportada).` : `"${l.name}" voltou a ser camada normal (exportável).`);
    }, l.isRef);
    mk('+Sub', 'Adicionar subcamada aninhada', () => window.edAddSubLayer(i));
    if (!l.isGroup) {
      mk('🔗', l.linked ? 'Camada vinculada (compartilha crop de quadrinho e mescla junta) — clique para desvincular' : 'Vincular camada (🔗)', () => { l.linked = !l.linked; renderLayersList(); renderAll(); }, l.linked);
      mk(l.groupId ? '↖' : '↳', l.groupId ? 'Desaninhar da pasta' : 'Aninhar na pasta acima', () => window.edToggleNest(i));
    }
    mk('↑', 'Subir camada (ou arraste a camada na lista)', () => moveLayer(i, 1));
    mk('↓', 'Descer camada (ou arraste a camada na lista)', () => moveLayer(i, -1));
    mk('✕', 'Excluir camada', () => deleteLayer(i)).classList.add('ed-act-del');
  }

  // Arrastar/soltar camadas na lista
  function startLayerDrag(e, from, row) {
    if (e.button !== 0) return;
    if (e.target.closest('button, input, select, label')) return;
    const onHandle = !!e.target.closest('.ed-layer-drag');
    if (e.pointerType !== 'mouse' && !onHandle) return; // no toque, só pela alça (para a lista poder rolar)
    const list = $('ed-layers-list');
    const sx = e.clientX, sy = e.clientY;
    let dragging = false, drop = null;
    const clearMarks = () => list.querySelectorAll('.drop-before, .drop-after').forEach(r => r.classList.remove('drop-before', 'drop-after'));
    const move = ev => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        dragging = true;
        row.classList.add('dragging');
        document.body.classList.add('ed-layer-dragging');
      }
      ev.preventDefault();
      // rolagem automática perto das bordas da lista
      const lr = list.getBoundingClientRect();
      if (ev.clientY < lr.top + 18) list.scrollTop -= 8;
      else if (ev.clientY > lr.bottom - 18) list.scrollTop += 8;
      clearMarks();
      drop = null;
      const el = document.elementFromPoint(lr.left + lr.width / 2, Math.max(lr.top + 1, Math.min(lr.bottom - 1, ev.clientY)));
      const over = el && el.closest('.ed-layer-row');
      if (!over || !list.contains(over)) return;
      const t = parseInt(over.dataset.idx, 10);
      if (!Number.isFinite(t)) return;
      const rr = over.getBoundingClientRect();
      const above = ev.clientY < rr.top + rr.height / 2; // em cima na lista = índice maior (mais à frente)
      over.classList.add(above ? 'drop-before' : 'drop-after');
      drop = { t, above };
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      clearMarks();
      row.classList.remove('dragging');
      document.body.classList.remove('ed-layer-dragging');
      if (!dragging) return;
      // o clique que vem depois do arraste não deve reselecionar outra camada
      const eat = ce => { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 0);
      if (drop) moveLayerTo(from, drop.t, drop.above);
    };
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }

  function moveLayerTo(from, t, above) {
    const n = state.layers.length;
    let to = above ? t + 1 : t; // posição final antes de tirar o item
    if (from < to) to -= 1;
    to = Math.max(0, Math.min(n - 1, to));
    if (to === from) return;
    pushUndo();
    const [item] = state.layers.splice(from, 1);
    state.layers.splice(to, 0, item);
    state.activeLayer = to;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(`↕ "${item.name}" reposicionada.`);
  }

  function moveLayer(idx, dir) {
    const target = idx + dir;
    if (target < 0 || target >= state.layers.length) return;
    pushUndo();
    const [item] = state.layers.splice(idx, 1);
    state.layers.splice(target, 0, item);
    state.activeLayer = target;
    renderLayersList();
    renderAll();
  }

  function deleteLayer(idx) {
    if (state.layers.length <= 1) return alert('É preciso manter ao menos 1 camada.');
    pushUndo();
    state.layers.splice(idx, 1);
    state.activeLayer = Math.max(0, Math.min(state.activeLayer, state.layers.length - 1));
    renderLayersList();
    renderAll();
  }

  window.edAddLayer = function () {
    pushUndo();
    const l = createLayer('Camada ' + (state.layers.length + 1), state.w, state.h);
    state.layers.splice(state.activeLayer + 1, 0, l);
    state.activeLayer += 1;
    renderLayersList();
    renderAll();
  };

  window.edDupLayer = function () {
    const src = curLayer();
    if (!src) return;
    pushUndo();
    const copy = createLayer(src.name + ' cópia', state.w, state.h);
    copy.opacity = src.opacity;
    copy.ctx.drawImage(src.canvas, 0, 0);
    state.layers.splice(state.activeLayer + 1, 0, copy);
    state.activeLayer += 1;
    renderLayersList();
    renderAll();
  };

  window.edMergeDown = function () {
    if (state.activeLayer <= 0) return;
    pushUndo();
    const top = state.layers[state.activeLayer];
    const bot = state.layers[state.activeLayer - 1];
    bot.ctx.save();
    bot.ctx.globalAlpha = top.opacity;
    bot.ctx.drawImage(top.canvas, 0, 0);
    bot.ctx.restore();
    state.layers.splice(state.activeLayer, 1);
    state.activeLayer -= 1;
    renderLayersList();
    renderAll();
  };

  function mergeLayerSubset(predicate, mergedName) {
    const picked = state.layers.filter(l => !l.isGroup && predicate(l));
    if (picked.length < 2) {
      alert('É necessário pelo menos 2 camadas correspondentes para mesclar.');
      return;
    }
    pushUndo();
    const out = createLayer(mergedName, state.w, state.h);
    const panelOwner = picked.find(l => l.panelPoly);
    if (panelOwner) {
      out.panelPoly = panelOwner.panelPoly.map(p => [p[0], p[1]]);
      out.panelOverflow = !!panelOwner.panelOverflow;
      out.panelHiddenFrame = !!panelOwner.panelHiddenFrame;
    }
    picked.forEach(l => {
      const rp = resolveLayerProps(l);
      out.ctx.save();
      out.ctx.globalAlpha = rp.opacity;
      out.ctx.globalCompositeOperation = l.blend || 'source-over';
      if (rp.panelPoly && !rp.panelOverflow) {
        out.ctx.beginPath();
        rp.panelPoly.forEach(([px, py], k) => { if (k === 0) out.ctx.moveTo(px, py); else out.ctx.lineTo(px, py); });
        out.ctx.closePath();
        out.ctx.clip();
      }
      out.ctx.drawImage(l.canvas, 0, 0);
      out.ctx.restore();
    });
    const firstIdx = state.layers.findIndex(l => picked.includes(l));
    const remaining = state.layers.filter(l => !picked.includes(l));
    remaining.splice(Math.min(firstIdx, remaining.length), 0, out);
    state.layers = remaining;
    state.activeLayer = state.layers.indexOf(out);
    renderLayersList();
    renderAll();
  }

  window.edMergeVisible = function () {
    mergeLayerSubset(l => { const rp = resolveLayerProps(l); return rp.visible && !rp.isRef; }, 'Camadas visíveis');
  };

  window.edMergeLinked = function () {
    mergeLayerSubset(l => !!l.linked, 'Camadas vinculadas');
  };

  window.edSetLayerOpacity = function (val) {
    const cur = curLayer();
    if (!cur) return;
    cur.opacity = Math.max(0, Math.min(1, parseInt(val, 10) / 100));
    const pct = Math.round(cur.opacity * 100) + '%';
    $('ed-op-lbl').textContent = pct;
    const badge = document.querySelector(`.ed-layer-op[data-layer-idx="${state.activeLayer}"]`);
    if (badge) badge.textContent = pct;
    renderAll();
  };

  window.edSetLayerBlend = function (val) {
    const cur = curLayer();
    if (!cur) return;
    cur.blend = val || 'source-over';
    renderAll();
  };

  // ---------------- Desenho & Remoção de Fundo ----------------
  // Toque do pincel: o desenho vem do motor compartilhado (ui/brush_engine.js), igual nos outros editores.
  function brushOpts(tool, size, color) {
    const isErase = tool === 'eraser' || state.paintTransparent;
    const shape = state.shape || 'square';
    return {
      size, color,
      opacity: Math.max(0.05, Math.min(1, (Number($('ed-brush-op')?.value) || 100) / 100)),
      shape: shape === 'custom' ? 'tip' : shape,
      erase: isErase && tool !== 'clone',
      pixel: true,
      spray: tool === 'spray' ? { rand: !!$('ed-spray-rand')?.checked, angle: Number($('ed-spray-ang')?.value) || 0, dist: Number($('ed-spray-dist')?.value) || 35 } : null,
      clone: tool === 'clone' ? state.cloneJob : null,
      stroke: state.brushStroke || null,
    };
  }

  function drawStamp(ctx, x, y, tool, size, color) {
    if (!window.BtBrush) { if (window.setStatus) setStatus('⚠ ui/brush_engine.js não carregou — reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    if (tool === 'clone' && !state.cloneJob) return;
    window.BtBrush.stamp(ctx, x, y, brushOpts(tool, size, color));
  }

  // Um ponto do traço: respeita o espaçamento da ponta e depois aplica as simetrias do editor.
  function paintStrokePoint(ctx, x, y, col) {
    if (window.BtBrush && !window.BtBrush.gate(state.brushStroke, x, y, brushOpts(state.tool, state.size, col))) return;
    applySymmetry(x, y, (px, py) => drawStamp(ctx, px, py, state.tool, state.size, col));
  }

  // ---------------- Carimbo de clonagem ----------------
  // Alt+clique (ou o botão "🎯 Origem" e um clique) marca a origem; ao pintar, copia dali com a ponta atual.
  function startCloneStroke(pt) {
    if (!state.cloneSrc) return false;
    const aligned = $('ed-clone-aligned') ? $('ed-clone-aligned').checked : true;
    if (!aligned || !state.cloneOffset) state.cloneOffset = { x: state.cloneSrc.x - pt.x, y: state.cloneSrc.y - pt.y };
    const all = ($('ed-clone-sample')?.value || 'layer') === 'all';
    const l = curLayer();
    const src = all ? flattenToCanvas() : (() => { const c = document.createElement('canvas'); c.width = state.w; c.height = state.h; c.getContext('2d').drawImage(l.canvas, 0, 0); return c; })();
    state.cloneJob = { src, ox: state.cloneOffset.x, oy: state.cloneOffset.y };
    return true;
  }
  window.edCloneSetSourceMode = function () {
    state.clonePickNext = true;
    if (window.setStatus) setStatus('🎯 Clique na imagem para marcar a ORIGEM do carimbo (no computador também dá para usar Alt+clique).');
  };

  function mirrorShapePoint(x, y) {
    const out = [[x, y]];
    if (state.sym && state.sym.mode !== 'off') {
      const { cx, cy } = getSymOrigin();
      const th = getSymRad();
      const ux = Math.cos(th), uy = Math.sin(th);
      const dx = x - cx, dy = y - cy;
      const dot = dx * ux + dy * uy;
      out.push([Math.round(cx + 2 * dot * ux - dx), Math.round(cy + 2 * dot * uy - dy)]);
    }
    const sx = $('ed-sym-x') && $('ed-sym-x').checked;
    const sy = $('ed-sym-y') && $('ed-sym-y').checked;
    if (sx) out.push([state.w - 1 - x, y]);
    if (sy) out.push([x, state.h - 1 - y]);
    if (sx && sy) out.push([state.w - 1 - x, state.h - 1 - y]);
    return out;
  }

  function applySymmetry(x, y, fn) {
    const pts = mirrorShapePoint(x, y);
    const seen = new Set();
    pts.forEach(([px, py]) => {
      const k = px + ',' + py;
      if (!seen.has(k)) { seen.add(k); fn(px, py); }
    });
  }

  function drawLinePoints(x0, y0, x1, y1, cb) {
    let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    let dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      cb(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  function colorDist(d, idx, r, g, b, a) {
    return Math.abs(d[idx] - r) + Math.abs(d[idx + 1] - g) + Math.abs(d[idx + 2] - b) + Math.abs(d[idx + 3] - a);
  }

  function floodAction(startX, startY, eraseMode) {
    const l = curLayer();
    if (!l) return;
    const w = state.w, h = state.h;
    if (startX < 0 || startY < 0 || startX >= w || startY >= h) return;
    const img = l.ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const i0 = (startY * w + startX) * 4;
    const sr = d[i0], sg = d[i0 + 1], sb = d[i0 + 2], sa = d[i0 + 3];
    const [tr, tg, tb, ta] = eraseMode ? [0, 0, 0, 0] : hexToRgba($('ed-color').value);
    if (!eraseMode && sr === tr && sg === tg && sb === tb && sa === ta) return;
    if (eraseMode && sa === 0) return;

    const tol = state.tol * 3;
    const visited = new Uint8Array(w * h);
    const stack = [startX, startY];
    while (stack.length) {
      const y = stack.pop();
      const x = stack.pop();
      const p = y * w + x;
      if (visited[p]) continue;
      const idx = p * 4;
      if (colorDist(d, idx, sr, sg, sb, sa) > tol) continue;
      visited[p] = 1;
      d[idx] = tr; d[idx + 1] = tg; d[idx + 2] = tb; d[idx + 3] = ta;
      if (x > 0) stack.push(x - 1, y);
      if (x + 1 < w) stack.push(x + 1, y);
      if (y > 0) stack.push(x, y - 1);
      if (y + 1 < h) stack.push(x, y + 1);
    }
    l.ctx.putImageData(img, 0, 0);
  }

  window.edRemoveBgCorners = function () {
    const l = curLayer();
    if (!l) return;
    pushUndo();
    [[0, 0], [state.w - 1, 0], [0, state.h - 1], [state.w - 1, state.h - 1]].forEach(([cx, cy]) => {
      floodAction(cx, cy, true);
    });
    renderAll();
  };

  function clearColorOnLayer(l, hexColor) {
    const [tr, tg, tb] = hexToRgba(hexColor);
    const tol = state.tol * 3;
    const img = l.ctx.getImageData(0, 0, state.w, state.h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 0 && Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) <= tol) {
        d[i + 3] = 0;
      }
    }
    l.ctx.putImageData(img, 0, 0);
  }

  window.edRemoveSelectedColor = function () {
    const l = curLayer();
    if (!l) return;
    pushUndo();
    clearColorOnLayer(l, $('ed-color').value);
    renderAll();
  };

  window.edSwapColors = function () {
    const c1 = $('ed-color'), c2 = $('ed-color2');
    if (!c1 || !c2) return;
    const tmp = c1.value;
    c1.value = c2.value;
    c2.value = tmp;
    edSyncHexFromColor();
    edUpdatePendingStyle();
  };

  window.edResetBWColors = function () {
    const c1 = $('ed-color'), c2 = $('ed-color2');
    if (c1) c1.value = '#000000';
    if (c2) c2.value = '#ffffff';
    edSyncHexFromColor();
    edUpdatePendingStyle();
  };

  window.edToggleTranspPaint = function () {
    state.paintTransparent = !state.paintTransparent;
    $('ed-btn-transp-use')?.classList.toggle('on', state.paintTransparent);
    edUpdatePendingStyle();
    if (window.setStatus) setStatus(state.paintTransparent ? 'Modo cor transparente ativo: ferramentas pintam transparente.' : 'Modo cor transparente desativado.');
  };

  window.edOnTranspDialChange = function (val) {
    if ($('ed-transp-hex')) $('ed-transp-hex').value = val;
    edApplyTranspColor(false);
  };

  window.edOnTranspHexInput = function (val) {
    const v = (val || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
      if ($('ed-transp-color')) $('ed-transp-color').value = v.toLowerCase();
      edApplyTranspColor(false);
    }
  };

  window.edApplyTranspColor = function (allLayers) {
    const keyHex = $('ed-transp-color')?.value || '#ff00ff';
    pushUndo();
    const targets = allLayers ? state.layers : [curLayer()].filter(Boolean);
    targets.forEach(l => clearColorOnLayer(l, keyHex));
    renderAll();
  };

  // ---------------- Renderização (Canvas + Grade + Régua + Retícula) ----------------
  function drawRulers(vpW, vpH) {
    if (!state.opts.ruler) return;
    const rt = $('ed-ruler-top');
    const rl = $('ed-ruler-left');
    if (!rt || !rl) return;
    rt.width = vpW; rt.height = 22;
    rl.width = 22; rl.height = vpH;

    let step = 1;
    const pxPerUnit = state.zoom;
    if (pxPerUnit < 4) step = 32;
    else if (pxPerUnit < 8) step = 16;
    else if (pxPerUnit < 18) step = 8;
    else if (pxPerUnit < 32) step = 4;

    const ct = rt.getContext('2d');
    ct.fillStyle = '#171a21';
    ct.fillRect(0, 0, vpW, 22);
    ct.strokeStyle = '#4b5563';
    ct.fillStyle = '#9aa4b2';
    ct.font = '10px monospace';
    for (let x = 0; x <= state.w; x += step) {
      const sx = Math.round(state.panX + x * state.zoom) + 0.5;
      if (sx < 0 || sx > vpW) continue;
      ct.beginPath(); ct.moveTo(sx, 14); ct.lineTo(sx, 22); ct.stroke();
      ct.fillText(String(x), sx + 2, 11);
    }
    if (state.cursor.inside) {
      const cx = state.panX + (state.cursor.x + 0.5) * state.zoom;
      ct.fillStyle = 'rgba(245, 166, 35, 0.85)';
      ct.fillRect(cx - 1, 0, 2, 22);
    }

    const cl = rl.getContext('2d');
    cl.fillStyle = '#171a21';
    cl.fillRect(0, 0, 22, vpH);
    cl.strokeStyle = '#4b5563';
    cl.fillStyle = '#9aa4b2';
    cl.font = '9px monospace';
    for (let y = 0; y <= state.h; y += step) {
      const sy = Math.round(state.panY + y * state.zoom) + 0.5;
      if (sy < 0 || sy > vpH) continue;
      cl.beginPath(); cl.moveTo(14, sy); cl.lineTo(22, sy); cl.stroke();
      cl.fillText(String(y), 2, sy + 9);
    }
    if (state.cursor.inside) {
      const cy = state.panY + (state.cursor.y + 0.5) * state.zoom;
      cl.fillStyle = 'rgba(245, 166, 35, 0.85)';
      cl.fillRect(0, cy - 1, 22, 2);
    }
  }

  function renderAll() {
    const vp = $('ed-viewport');
    const disp = $('ed-display');
    if (!vp || !disp) return;
    const rect = vp.getBoundingClientRect();
    const vpW = Math.max(1, Math.floor(rect.width));
    const vpH = Math.max(1, Math.floor(rect.height));
    if (disp.width !== vpW || disp.height !== vpH) {
      disp.width = vpW;
      disp.height = vpH;
    }

    const ctx = disp.getContext('2d');
    ctx.clearRect(0, 0, vpW, vpH);

    const drawW = state.w * state.zoom;
    const drawH = state.h * state.zoom;
    const ox = state.panX;
    const oy = state.panY;

    // Fundo xadrez (transparência) ou sólido (visão limpa)
    if (state.opts.checker) {
      const cell = Math.max(6, Math.min(16, state.zoom));
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, drawW, drawH);
      ctx.clip();
      ctx.fillStyle = '#222733';
      ctx.fillRect(ox, oy, drawW, drawH);
      ctx.fillStyle = '#2d3343';
      for (let y = 0; y < drawH; y += cell) {
        for (let x = ((Math.floor(y / cell) % 2) * cell); x < drawW; x += cell * 2) {
          ctx.fillRect(ox + x, oy + y, cell, cell);
        }
      }
      ctx.restore();
    } else {
      ctx.fillStyle = '#1b1f29';
      ctx.fillRect(ox, oy, drawW, drawH);
    }

    // Camadas
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    state.layers.forEach((l, idx) => {
      const rp = resolveLayerProps(l);
      if (!rp.visible) return;
      if (!l.isGroup) {
        ctx.save();
        ctx.globalAlpha = rp.opacity;
        ctx.globalCompositeOperation = l.blend || 'source-over';
        if (rp.panelPoly && !rp.panelOverflow) {
          ctx.beginPath();
          rp.panelPoly.forEach(([px, py], k) => {
            const sx = ox + px * state.zoom, sy = oy + py * state.zoom;
            if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
          });
          ctx.closePath();
          ctx.clip();
        }
        if (l.isGuide3D && l.guide3d && window.EdGuide3D) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(ox, oy, drawW, drawH);
          ctx.clip();
          ctx.translate(ox, oy);
          window.EdGuide3D.render(ctx, l.guide3d, drawW, drawH, { hideHandles: idx !== state.activeLayer });
          ctx.restore();
        } else {
          ctx.drawImage(l.canvas, ox, oy, drawW, drawH);
        }
        if (idx === state.activeLayer && state.floatingSel && !state.selDrag) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            state.floatingSel.canvas,
            ox + state.floatingSel.x * state.zoom,
            oy + state.floatingSel.y * state.zoom,
            state.floatingSel.canvas.width * state.zoom,
            state.floatingSel.canvas.height * state.zoom
          );
          ctx.restore();
        }
        if (idx === state.activeLayer && state.selDrag) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            state.selDrag.canvas,
            ox + (state.selDrag.origX + state.selDrag.dx) * state.zoom,
            oy + (state.selDrag.origY + state.selDrag.dy) * state.zoom,
            state.selDrag.canvas.width * state.zoom,
            state.selDrag.canvas.height * state.zoom
          );
          ctx.restore();
        }
        if (idx === state.activeLayer && state.freeTransform) {
          renderFreeTransformPreview(ctx, ox, oy);
        }
        if (idx === state.activeLayer && state.shapePreview) {
          ctx.drawImage(state.shapePreview, ox, oy, drawW, drawH);
        }
        ctx.restore();
      }
      if (l.panelPoly && !l.panelHiddenFrame) {
        ctx.save();
        ctx.beginPath();
        l.panelPoly.forEach(([px, py], k) => {
          const sx = ox + px * state.zoom, sy = oy + py * state.zoom;
          if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.closePath();
        ctx.strokeStyle = idx === state.activeLayer ? '#ffc107' : '#000000';
        ctx.lineWidth = idx === state.activeLayer ? 2 : 1.5;
        ctx.stroke();
        ctx.restore();
      }
    });
    ctx.restore();

    // Grade
    if (state.opts.grid) {
      const step = state.opts.gridStep;
      if (step * state.zoom >= 4) {
        ctx.save();
        ctx.strokeStyle = step === 1 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.24)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= state.w; x += step) {
          const px = Math.round(ox + x * state.zoom) + 0.5;
          ctx.moveTo(px, oy); ctx.lineTo(px, oy + drawH);
        }
        for (let y = 0; y <= state.h; y += step) {
          const py = Math.round(oy + y * state.zoom) + 0.5;
          ctx.moveTo(ox, py); ctx.lineTo(ox + drawW, py);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Borda da tela
    ctx.strokeStyle = 'rgba(245, 166, 35, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, drawW, drawH);

    // Barra deslocável de simetria
    if (state.sym && state.sym.mode !== 'off') {
      const { cx, cy } = getSymOrigin();
      const th = getSymRad();
      const sx = ox + cx * state.zoom;
      const sy = oy + cy * state.zoom;
      const span = Math.max(vpW, vpH) * 1.5;
      const dx = Math.cos(th) * span, dy = Math.sin(th) * span;
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(sx - dx, sy - dy);
      ctx.lineTo(sx + dx, sy + dy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = state.sym.dragging ? '#ffec27' : '#00e5ff';
      ctx.strokeStyle = '#0f1115';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Retangulo de selecao ativo
    if (state.selection) {
      const sel = state.selection;
      const sx = ox + sel.x * state.zoom;
      const sy = oy + sel.y * state.zoom;
      const sw = sel.w * state.zoom;
      const sh = sel.h * state.zoom;
      ctx.save();
      if (state.selInverted) {
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(sx, sy, sw, sh);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
        ctx.strokeStyle = '#00e5ff';
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
      ctx.strokeStyle = '#00e5ff';
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
      ctx.restore();
    }

    // Selecao poligonal / laco magnetico
    const polyDraw = (state.lassoPts && state.lassoPts.length > 1) ? state.lassoPts : state.polySelection;
    if (polyDraw && polyDraw.length > 1) {
      ctx.save();
      ctx.beginPath();
      polyDraw.forEach((p, k) => {
        const px = ox + p.x * state.zoom, py = oy + p.y * state.zoom;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      if (state.polySelection && polyDraw === state.polySelection) {
        ctx.closePath();
        if (state.selInverted) {
          ctx.fillStyle = 'rgba(0,0,0,0.28)';
          ctx.fill();
        }
      }
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      if (state.selInverted && state.polySelection && polyDraw === state.polySelection) {
        ctx.setLineDash([]);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
        ctx.strokeStyle = '#00e5ff';
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(ox + 0.5, oy + 0.5, state.w * state.zoom, state.h * state.zoom);
      }
      ctx.restore();
    }

    // Alças da transformação livre / distorção
    if (state.freeTransform) {
      renderFreeTransformHandles(ctx, ox, oy);
    }

    // Alças da forma selecionável antes da ancoragem
    if (state.pendingShape) {
      const box = shapeBounds(state.pendingShape);
      const sx = ox + box.x * state.zoom;
      const sy = oy + box.y * state.zoom;
      const sw = box.w * state.zoom;
      const sh = box.h * state.zoom;
      ctx.save();
      ctx.strokeStyle = '#00e436';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
      ctx.setLineDash([]);
      getShapeHandles(state.pendingShape).forEach(h => {
        const hx = ox + h.x * state.zoom;
        const hy = oy + h.y * state.zoom;
        if (h.id === 'rot') {
          ctx.strokeStyle = '#29adff';
          ctx.beginPath();
          ctx.moveTo(sx + sw / 2, sy);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.fillStyle = '#29adff';
          ctx.beginPath();
          ctx.arc(hx, hy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#000000';
          ctx.stroke();
          return;
        }
        ctx.fillStyle = '#ffec27';
        ctx.strokeStyle = '#000000';
        ctx.fillRect(hx - 4, hy - 4, 8, 8);
        ctx.strokeRect(hx - 4, hy - 4, 8, 8);
      });
      ctx.restore();
    }

    // Retícula (eixos centrais + mira do cursor + área do pincel)
    if (state.opts.reticle) {
      ctx.save();
      ctx.strokeStyle = 'rgba(41, 173, 255, 0.32)';
      ctx.setLineDash([4, 4]);
      const midX = Math.round(ox + drawW / 2) + 0.5;
      const midY = Math.round(oy + drawH / 2) + 0.5;
      ctx.beginPath();
      ctx.moveTo(midX, oy); ctx.lineTo(midX, oy + drawH);
      ctx.moveTo(ox, midY); ctx.lineTo(ox + drawW, midY);
      ctx.stroke();
      ctx.setLineDash([]);

      // marcador da origem do carimbo de clonagem (acompanha o pincel enquanto pinta)
      if (state.tool === 'clone' && state.cloneSrc) {
        const off = state.cloneOffset;
        const sp = off && state.cursor.inside ? { x: state.cursor.x + off.x, y: state.cursor.y + off.y } : state.cloneSrc;
        const sx = ox + (sp.x + 0.5) * state.zoom, sy = oy + (sp.y + 0.5) * state.zoom;
        const rr = Math.max(6, state.size * state.zoom / 2);
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.beginPath(); ctx.arc(sx, sy, rr + 1, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(sx, sy, rr, 0, Math.PI * 2);
        ctx.moveTo(sx - rr - 5, sy); ctx.lineTo(sx + rr + 5, sy);
        ctx.moveTo(sx, sy - rr - 5); ctx.lineTo(sx, sy + rr + 5);
        ctx.stroke();
        ctx.restore();
      }

      if (state.cursor.inside) {
        const cx = ox + (state.cursor.x + 0.5) * state.zoom;
        const cy = oy + (state.cursor.y + 0.5) * state.zoom;
        ctx.strokeStyle = 'rgba(245, 166, 35, 0.55)';
        ctx.beginPath();
        ctx.moveTo(cx, 0); ctx.lineTo(cx, vpH);
        ctx.moveTo(0, cy); ctx.lineTo(vpW, cy);
        ctx.stroke();

        const half = Math.floor(state.size / 2);
        const bx = ox + (state.cursor.x - half) * state.zoom;
        const by = oy + (state.cursor.y - half) * state.zoom;
        const bw = state.size * state.zoom;
        ctx.strokeStyle = '#ffec27';
        if ((state.shape === 'circle_px' || state.shape === 'soft') && state.size > 2) {
          ctx.beginPath();
          ctx.arc(bx + bw / 2, by + bw / 2, bw / 2, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.strokeRect(bx + 0.5, by + 0.5, bw, bw);
        }
      }
      ctx.restore();
    }

    // Quadros demarcados de spritesheet (se houver)
    if (window.ssGetOverlayRects) {
      const ov = window.ssGetOverlayRects();
      if (ov && ov.length) {
        ctx.save();
        ctx.font = '10px monospace';
        ov.forEach((r, idx) => {
          const rx = ox + r.x * state.zoom;
          const ry = oy + r.y * state.zoom;
          const rw = r.w * state.zoom;
          const rh = r.h * state.zoom;
          ctx.strokeStyle = r.active ? '#00e436' : 'rgba(41, 173, 255, 0.85)';
          ctx.lineWidth = r.active ? 2 : 1;
          ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
          ctx.fillStyle = r.active ? '#00e436' : '#29adff';
          ctx.fillText(r.label || ('#' + (idx + 1)), rx + 3, ry + 11);
        });
        ctx.restore();
      }
    }

    drawRulers(vpW, vpH);
    syncGuide3DBar();
    const hud = $('ed-hud');
    if (hud) {
      hud.textContent = (state.cursor.inside ? `X: ${state.cursor.x}, Y: ${state.cursor.y}` : 'Fora da tela') +
        ` | ${state.w}×${state.h} | ${Math.round(state.zoom * 100)}%`;
    }
  }

  // ---------------- Eventos de Ponteiro ----------------
  function screenToPixel(clientX, clientY) {
    const rect = $('ed-viewport').getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: Math.floor((sx - state.panX) / state.zoom),
      y: Math.floor((sy - state.panY) / state.zoom),
      sx, sy
    };
  }

  const SHAPE_TOOLS = new Set(['line', 'rect', 'ellipse', 'tri_iso', 'tri_eq', 'tri_right', 'diamond', 'star', 'arrow']);

  function shapeBounds(s) {
    if (s.tool === 'line') {
      const x = Math.min(s.x1, s.x2);
      const y = Math.min(s.y1, s.y2);
      return { x, y, w: Math.abs(s.x2 - s.x1) + 1, h: Math.abs(s.y2 - s.y1) + 1 };
    }
    return { x: s.x, y: s.y, w: Math.max(1, s.w), h: Math.max(1, s.h) };
  }

  function getShapeHandles(s) {
    if (s.tool === 'line') {
      return [
        { id: 'p1', x: s.x1 + 0.5, y: s.y1 + 0.5 },
        { id: 'p2', x: s.x2 + 0.5, y: s.y2 + 0.5 }
      ];
    }
    const { x, y, w, h } = shapeBounds(s);
    const rotOffset = 18 / Math.max(0.25, state.zoom);
    return [
      { id: 'rot', x: x + w / 2, y: y - rotOffset },
      { id: 'nw', x, y },
      { id: 'n', x: x + w / 2, y },
      { id: 'ne', x: x + w, y },
      { id: 'e', x: x + w, y: y + h / 2 },
      { id: 'se', x: x + w, y: y + h },
      { id: 's', x: x + w / 2, y: y + h },
      { id: 'sw', x, y: y + h },
      { id: 'w', x, y: y + h / 2 }
    ];
  }

  function hitTestHandle(s, sx, sy) {
    const handles = getShapeHandles(s);
    for (const h of handles) {
      const hx = state.panX + h.x * state.zoom;
      const hy = state.panY + h.y * state.zoom;
      if (Math.abs(sx - hx) <= 7 && Math.abs(sy - hy) <= 7) return h.id;
    }
    return null;
  }

  function fillPolygonPixels(pctx, pts, color) {
    let minY = Infinity, maxY = -Infinity;
    pts.forEach(p => { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; });
    minY = Math.floor(minY); maxY = Math.ceil(maxY);
    pctx.fillStyle = color;
    for (let y = minY; y <= maxY; y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
          xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const x0 = Math.round(xs[i]);
        const x1 = Math.round(xs[i + 1]);
        if (x1 >= x0) pctx.fillRect(x0, y, x1 - x0 + 1, 1);
      }
    }
  }

  function drawShapeGeometry(pctx, s) {
    const color = state.paintTransparent ? 'transparent' : (s.color || '#ffffff');
    const fillColor = state.paintTransparent ? 'transparent' : (s.fillColor || $('ed-color2')?.value || color);
    const size = s.size || 1;
    const style = s.style || 'outline';
    const fill = style === 'fill';
    const dashed = style === 'dashed';
    const paintMode = state.paintTransparent ? 'eraser' : 'pencil';
    let step = 0;
    const stampIf = (px, py) => {
      if (!dashed || (step++ % 4) < 2) drawStamp(pctx, px, py, paintMode, size, color);
    };

    if (s.tool === 'line') {
      drawLinePoints(s.x1, s.y1, s.x2, s.y2, (x, y) => applySymmetry(x, y, stampIf));
      return;
    }
    const { x, y, w, h } = shapeBounds(s);
    if (s.tool === 'rect') {
      if (fill) {
        if (state.paintTransparent) pctx.clearRect(x, y, w, h);
        else { pctx.fillStyle = fillColor; pctx.fillRect(x, y, w, h); }
        const t = Math.min(size, w, h);
        if (!state.paintTransparent && color !== fillColor) {
          pctx.fillStyle = color;
          pctx.fillRect(x, y, w, t);
          pctx.fillRect(x, y + h - t, w, t);
          pctx.fillRect(x, y, t, h);
          pctx.fillRect(x + w - t, y, t, h);
        }
      } else if (dashed) {
        drawLinePoints(x, y, x + w - 1, y, stampIf);
        drawLinePoints(x + w - 1, y, x + w - 1, y + h - 1, stampIf);
        drawLinePoints(x + w - 1, y + h - 1, x, y + h - 1, stampIf);
        drawLinePoints(x, y + h - 1, x, y, stampIf);
      } else {
        const t = Math.min(size, w, h);
        if (state.paintTransparent) {
          pctx.clearRect(x, y, w, t);
          pctx.clearRect(x, y + h - t, w, t);
          pctx.clearRect(x, y, t, h);
          pctx.clearRect(x + w - t, y, t, h);
        } else {
          pctx.fillStyle = color;
          pctx.fillRect(x, y, w, t);
          pctx.fillRect(x, y + h - t, w, t);
          pctx.fillRect(x, y, t, h);
          pctx.fillRect(x + w - t, y, t, h);
        }
      }
      return;
    }
    if (s.tool === 'ellipse') {
      const cx = x + (w - 1) / 2;
      const cy = y + (h - 1) / 2;
      const rx = Math.max(0.5, (w - 1) / 2);
      const ry = Math.max(0.5, (h - 1) / 2);
      for (let py = y; py < y + h; py++) {
        for (let px = x; px < x + w; px++) {
          const nx = (px - cx) / rx;
          const ny = (py - cy) / ry;
          const d = nx * nx + ny * ny;
          const innerRx = Math.max(0.1, rx - size);
          const innerRy = Math.max(0.1, ry - size);
          const di = ((px - cx) / innerRx) ** 2 + ((py - cy) / innerRy) ** 2;
          const isEdge = d <= 1.08 && (rx <= size || ry <= size || di >= 0.92);
          if (fill && d <= 1.05) {
            if (state.paintTransparent) pctx.clearRect(px, py, 1, 1);
            else { pctx.fillStyle = isEdge ? color : fillColor; pctx.fillRect(px, py, 1, 1); }
          } else if (!fill && isEdge) {
            if (!dashed || ((px + py) % 4) < 2) {
              if (state.paintTransparent) pctx.clearRect(px, py, 1, 1);
              else { pctx.fillStyle = color; pctx.fillRect(px, py, 1, 1); }
            }
          }
        }
      }
      return;
    }
    let pts = [];
    if (s.tool === 'tri_iso') {
      pts = [{ x: x + Math.floor(w / 2), y }, { x: x + w - 1, y: y + h - 1 }, { x, y: y + h - 1 }];
    } else if (s.tool === 'tri_eq') {
      const side = Math.max(1, w);
      const eqH = Math.max(1, Math.round(side * Math.sqrt(3) / 2));
      const topY = y + Math.max(0, h - eqH);
      pts = [{ x: x + Math.floor(w / 2), y: topY }, { x: x + w - 1, y: y + h - 1 }, { x, y: y + h - 1 }];
    } else if (s.tool === 'tri_right') {
      pts = [{ x, y }, { x: x + w - 1, y: y + h - 1 }, { x, y: y + h - 1 }];
    } else if (s.tool === 'diamond') {
      const mx = x + Math.floor(w / 2), my = y + Math.floor(h / 2);
      pts = [{ x: mx, y }, { x: x + w - 1, y: my }, { x: mx, y: y + h - 1 }, { x, y: my }];
    } else if (s.tool === 'star') {
      const cx = x + w / 2, cy = y + h / 2;
      const rx = Math.max(2, w / 2), ry = Math.max(2, h / 2);
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const rMul = k % 2 === 0 ? 1 : 0.42;
        pts.push({ x: Math.round(cx + Math.cos(a) * rx * rMul), y: Math.round(cy + Math.sin(a) * ry * rMul) });
      }
    } else if (s.tool === 'arrow') {
      const yTop = y + Math.round(h * 0.28), yBot = y + Math.round(h * 0.72), xHead = x + Math.round(w * 0.58);
      pts = [
        { x, y: yTop }, { x: xHead, y: yTop }, { x: xHead, y },
        { x: x + w - 1, y: y + Math.floor(h / 2) },
        { x: xHead, y: y + h - 1 }, { x: xHead, y: yBot }, { x, y: yBot },
      ];
    }
    if (pts.length) {
      if (fill) {
        if (!state.paintTransparent) fillPolygonPixels(pctx, pts, fillColor);
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          drawLinePoints(a.x, a.y, b.x, b.y, (px, py) => drawStamp(pctx, px, py, paintMode, size, color));
        }
      } else {
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          drawLinePoints(a.x, a.y, b.x, b.y, stampIf);
        }
      }
    }
  }

  function drawShapeToCtx(pctx, s) {
    const ang = Number(s.angle) || 0;
    if (!ang) {
      drawShapeGeometry(pctx, s);
      return;
    }
    const tmp = document.createElement('canvas');
    tmp.width = state.w;
    tmp.height = state.h;
    const tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = false;
    drawShapeGeometry(tctx, s);
    const b = shapeBounds(s);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    pctx.save();
    pctx.imageSmoothingEnabled = false;
    pctx.translate(cx, cy);
    pctx.rotate(ang * Math.PI / 180);
    pctx.translate(-cx, -cy);
    pctx.drawImage(tmp, 0, 0);
    pctx.restore();
  }

  function syncPendingPreview() {
    const bar = $('ed-anchor-bar');
    if (!state.pendingShape) {
      state.shapePreview = null;
      if (bar) bar.style.display = 'none';
      return;
    }
    if (bar) bar.style.display = 'flex';
    if ($('ed-shape-angle')) $('ed-shape-angle').value = Math.round(state.pendingShape.angle || 0);
    if (!state.shapePreview) state.shapePreview = document.createElement('canvas');
    state.shapePreview.width = state.w;
    state.shapePreview.height = state.h;
    const pctx = state.shapePreview.getContext('2d');
    pctx.clearRect(0, 0, state.w, state.h);
    drawShapeToCtx(pctx, state.pendingShape);
  }

  window.edAnchorShape = function () {
    if (!state.pendingShape) return;
    pushUndo();
    const l = curLayer();
    if (l) {
      drawShapeToCtx(l.ctx, state.pendingShape);
      const s = state.pendingShape;
      if (state.sym && state.sym.mode !== 'off') {
        const { cx, cy } = getSymOrigin();
        const th = getSymRad();
        l.ctx.save();
        l.ctx.translate(cx, cy);
        l.ctx.rotate(th);
        l.ctx.scale(1, -1);
        l.ctx.rotate(-th);
        l.ctx.translate(-cx, -cy);
        drawShapeToCtx(l.ctx, s);
        l.ctx.restore();
      }
      const sx = $('ed-sym-x')?.checked, sy = $('ed-sym-y')?.checked;
      const mirrorBox = (mx, my) => {
        l.ctx.save();
        l.ctx.translate(mx ? state.w : 0, my ? state.h : 0);
        l.ctx.scale(mx ? -1 : 1, my ? -1 : 1);
        drawShapeToCtx(l.ctx, s);
        l.ctx.restore();
      };
      if (sx) mirrorBox(true, false);
      if (sy) mirrorBox(false, true);
      if (sx && sy) mirrorBox(true, true);
    }
    state.pendingShape = null;
    state.shapeDrag = null;
    syncPendingPreview();
    renderAll();
  };

  window.edCancelShape = function () {
    state.pendingShape = null;
    state.shapeDrag = null;
    syncPendingPreview();
    renderAll();
  };

  window.edUpdatePendingStyle = function () {
    if (!state.pendingShape) return;
    state.pendingShape.color = $('ed-color')?.value || state.pendingShape.color;
    state.pendingShape.fillColor = $('ed-color2')?.value || state.pendingShape.fillColor;
    state.pendingShape.size = state.size;
    state.pendingShape.style = $('ed-shape-style')?.value || 'outline';
    syncPendingPreview();
    renderAll();
  };

  window.edSetPendingAngle = function (val) {
    if (!state.pendingShape) return;
    state.pendingShape.angle = parseFloat(val) || 0;
    syncPendingPreview();
    renderAll();
  };

  function renderShapePreview(x0, y0, x1, y1) {
    if (!state.shapePreview) state.shapePreview = document.createElement('canvas');
    state.shapePreview.width = state.w;
    state.shapePreview.height = state.h;
    const pctx = state.shapePreview.getContext('2d');
    pctx.clearRect(0, 0, state.w, state.h);
    if (state.tool === 'frame' || state.tool === 'select') {
      const rx = Math.min(x0, x1), ry = Math.min(y0, y1);
      const rw = Math.abs(x1 - x0) + 1, rh = Math.abs(y1 - y0) + 1;
      pctx.strokeStyle = state.tool === 'select' ? '#00e5ff' : '#00e436';
      pctx.lineWidth = 1;
      pctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
      return;
    }
    const style = $('ed-shape-style')?.value || 'outline';
    const temp = state.tool === 'line'
      ? { tool: 'line', x1: x0, y1: y0, x2: x1, y2: y1, color: $('ed-color').value, size: state.size, style, angle: 0 }
      : { tool: state.tool, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0) + 1, h: Math.abs(y1 - y0) + 1, color: $('ed-color').value, size: state.size, style, angle: 0 };
    drawShapeToCtx(pctx, temp);
  }

  function drawPolyShape(pctx, pts, closed, color, fillColor, size, style) {
    if (!pts || pts.length < 2) return;
    const fill = closed && style === 'fill';
    const dashed = style === 'dashed';
    const paintMode = state.paintTransparent ? 'eraser' : 'pencil';
    if (fill) {
      pctx.save();
      pctx.beginPath();
      pts.forEach((pt, idx) => { if (idx === 0) pctx.moveTo(pt.x + 0.5, pt.y + 0.5); else pctx.lineTo(pt.x + 0.5, pt.y + 0.5); });
      pctx.closePath();
      if (state.paintTransparent) {
        pctx.globalCompositeOperation = 'destination-out';
        pctx.fillStyle = '#000000';
      } else {
        pctx.fillStyle = fillColor;
      }
      pctx.fill();
      pctx.restore();
    }
    let step = 0;
    const stampIf = (px, py) => {
      if (!dashed || (step++ % 4) < 2) drawStamp(pctx, px, py, paintMode, size, color);
    };
    for (let i = 0; i < pts.length - 1; i++) {
      drawLinePoints(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, stampIf);
    }
    if (closed && pts.length >= 3) {
      drawLinePoints(pts[pts.length - 1].x, pts[pts.length - 1].y, pts[0].x, pts[0].y, stampIf);
    }
  }

  function renderPolyPreview(pts, closed) {
    if (!state.shapePreview) {
      state.shapePreview = document.createElement('canvas');
      state.shapePreview.width = state.w;
      state.shapePreview.height = state.h;
    }
    const pctx = state.shapePreview.getContext('2d');
    pctx.clearRect(0, 0, state.w, state.h);
    const style = $('ed-shape-style')?.value || 'outline';
    const col = state.paintTransparent ? 'transparent' : ($('ed-color')?.value || '#ffffff');
    const col2 = state.paintTransparent ? 'transparent' : ($('ed-color2')?.value || col);
    drawPolyShape(pctx, pts, closed, col, col2, state.size, style);
  }

  function commitPolygon() {
    if (state.polyPts.length >= 3) {
      const l = curLayer();
      if (l) {
        pushUndo();
        const style = $('ed-shape-style')?.value || 'outline';
        const col = state.paintTransparent ? 'transparent' : ($('ed-color')?.value || '#ffffff');
        const col2 = state.paintTransparent ? 'transparent' : ($('ed-color2')?.value || col);
        drawPolyShape(l.ctx, state.polyPts, true, col, col2, state.size, style);
      }
    }
    state.polyPts = [];
    state.shapePreview = null;
    renderAll();
  }

  function bindEvents() {
    const vp = $('ed-viewport');
    if (!vp) return;

    vp.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      edZoomBy(e.deltaY < 0 ? 1.15 : 0.87, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });

    vp.addEventListener('pointerdown', e => {
      vp.setPointerCapture(e.pointerId);
      const pt = screenToPixel(e.clientX, e.clientY);
      if (e.button === 0 && !state.spaceDown && state.freeTransform) {
        if (!requireVisibleLayer()) return;
        if (handleFreeTransformDown(pt)) return;
      }
      if (e.button === 0 && !state.spaceDown && (state.selection || state.polySelection)) {
        const isSelTool = state.tool === 'select' || state.tool === 'lasso' || state.tool === 'lasso_free';
        if (state.tool === 'pan' || (isSelTool && isPointInSelection(pt.x, pt.y))) {
          if (state.tool !== 'pan' && !requireVisibleLayer()) return;
          if (startSelectionDrag(pt)) return;
        }
      }
      if (state.floatingSel && e.button === 0 && !state.spaceDown) {
        commitFloatingSel();
      }
      if (e.button === 1 || state.tool === 'pan' || state.spaceDown) {
        state.panning = true;
        state.lastPt = { x: e.clientX, y: e.clientY };
        vp.style.cursor = 'grabbing';
        return;
      }
      if (e.button !== 0) return;

      // Carimbo de clonagem: Alt+clique (ou modo "🎯 Origem") marca de onde copiar
      if (state.tool === 'clone' && (e.altKey || state.clonePickNext)) {
        state.cloneSrc = { x: pt.x, y: pt.y };
        state.cloneOffset = null;
        state.clonePickNext = false;
        if (window.setStatus) setStatus(`🎯 Origem do carimbo em X: ${pt.x}, Y: ${pt.y}. Agora pinte onde quer a cópia.`);
        renderAll();
        return;
      }

      // Arraste da alça central da barra de simetria
      if (state.sym && state.sym.mode !== 'off') {
        const { cx, cy } = getSymOrigin();
        const hsx = state.panX + cx * state.zoom;
        const hsy = state.panY + cy * state.zoom;
        if (Math.hypot(pt.sx - hsx, pt.sy - hsy) <= 12) {
          state.sym.dragging = true;
          renderAll();
          return;
        }
      }

      if (state.pendingShape) {
        const hid = hitTestHandle(state.pendingShape, pt.sx, pt.sy);
        if (hid) {
          state.shapeDrag = { mode: 'handle', handle: hid, startPt: pt, orig: { ...state.pendingShape } };
          return;
        }
        const b = shapeBounds(state.pendingShape);
        if (pt.x >= b.x && pt.x < b.x + b.w && pt.y >= b.y && pt.y < b.y + b.h) {
          state.shapeDrag = { mode: 'move', startPt: pt, orig: { ...state.pendingShape } };
          return;
        }
        edAnchorShape();
      }

      const l = curLayer();
      if (l && l.visible === false) {
        if (window.setStatus) setStatus('🔒 Camada oculta — ative o olho (👁) para editar ou apagar.');
        return;
      }
      if (l && l.textData && !TEXT_SAFE_TOOLS.has(state.tool) && !textLayerGuard(l)) return;
      if (l && l.isGuide3D && l.guide3d && window.EdGuide3D) {
        const lx = pt.sx - state.panX, ly = pt.sy - state.panY;
        if (l.guide3d.sketchMode && window.EdGuide3D.hitTestSurface) {
          const sHit = window.EdGuide3D.hitTestSurface(l.guide3d, lx, ly);
          if (sHit) {
            l.guide3d.selectedObjId = sHit.objId;
            const sz = state.size || 4;
            if (state.tool === 'eraser' || state.paintTransparent) {
              window.EdGuide3D.eraseStrokeAt(l.guide3d, sHit, Math.max(0.12, sz * 0.03));
            } else {
              const col = $('ed-color')?.value || '#111111';
              window.EdGuide3D.addStrokePt(l.guide3d, sHit, col, Math.max(1.5, sz * 0.8), true);
            }
            state.g3dDrag = { mode: 'sketch' };
            renderAll();
            return;
          }
        }
        const lHit = window.EdGuide3D.hitTestLight(l.guide3d, lx, ly, 13);
        if (lHit) {
          l.guide3d.selectedLightId = lHit.lightId;
          l.guide3d.editFocus = 'light';
          const lights = window.EdGuide3D.ensureLights(l.guide3d);
          const lt = lights.find(x => x.id === lHit.lightId);
          state.g3dDrag = { mode: 'light', lightId: lHit.lightId, startX: e.clientX, startY: e.clientY, origAz: lt ? lt.az : 0, origEl: lt ? lt.el : 45 };
          syncGuide3DBar();
          renderAll();
          return;
        }
        const jHit = window.EdGuide3D.hitTestJoint(l.guide3d, lx, ly, 14);
        if (jHit) {
          l.guide3d.selectedJoint = jHit;
          l.guide3d.selectedObjId = jHit.objId;
          l.guide3d.editFocus = 'object';
          const obj = (l.guide3d.objects || []).find(o => o.id === jHit.objId);
          const origPose = obj && obj.pose ? JSON.parse(JSON.stringify(obj.pose)) : null;
          state.g3dDrag = { mode: jHit.isRoot ? 'root' : 'joint', hit: jHit, startX: e.clientX, startY: e.clientY, origPose, origObj: obj ? { x: obj.x || 0, y: obj.y || 0, z: obj.z || 0, rotY: obj.rotY || 0 } : null };
          syncGuide3DBar();
          renderAll();
          return;
        }
        const oHitId = window.EdGuide3D.hitTestObject(l.guide3d, lx, ly);
        if (oHitId && !e.shiftKey && l.guide3d.selectedObjId !== oHitId) {
          l.guide3d.selectedObjId = oHitId;
          l.guide3d.selectedJoint = null;
          l.guide3d.editFocus = 'object';
          syncGuide3DBar();
          renderAll();
        }
        state.g3dDrag = {
          mode: e.shiftKey ? 'pan' : 'orbit',
          startX: e.clientX,
          startY: e.clientY,
          origCam: { ...l.guide3d.camera },
        };
        return;
      }

      if (state.tool === 'eyedropper') {
        const l = curLayer();
        if (l && pt.x >= 0 && pt.y >= 0 && pt.x < state.w && pt.y < state.h) {
          const d = l.ctx.getImageData(pt.x, pt.y, 1, 1).data;
          if (d[3] > 0) { $('ed-color').value = rgbaToHex(d[0], d[1], d[2]); edSyncHexFromColor(); }
        }
        return;
      }

      if (state.tool === 'fill' || state.tool === 'wand') {
        pushUndo();
        floodAction(pt.x, pt.y, state.tool === 'wand' || state.paintTransparent);
        renderAll();
        return;
      }

      if (state.tool === 'lasso_free') {
        state.lassoPts = [{ x: pt.x, y: pt.y }];
        state.polySelection = null;
        state.selection = null;
        state.selInverted = false;
        state.drawing = true;
        renderAll();
        return;
      }

      if (state.tool === 'lasso') {
        if (state.lassoPts.length >= 3) {
          const p0 = state.lassoPts[0];
          if (Math.hypot(pt.x - p0.x, pt.y - p0.y) <= Math.max(4, 8 / state.zoom)) {
            state.polySelection = state.lassoPts.slice();
            state.lassoPts = [];
            state.selection = null;
            state.selInverted = false;
            renderAll();
            return;
          }
        }
        const rad = (state.zoom >= 4 || Math.max(state.w, state.h) <= 128) ? 2 : 5;
        const snapped = e.shiftKey ? pt : snapToEdge(pt.x, pt.y, rad);
        state.drawing = true;
        state.lassoPts.push(snapped);
        renderAll();
        return;
      }

      if (state.tool === 'polygon') {
        if (state.polyPts.length >= 3) {
          const p0 = state.polyPts[0];
          if (Math.hypot(pt.x - p0.x, pt.y - p0.y) <= Math.max(3, 6 / state.zoom)) {
            commitPolygon();
            return;
          }
        }
        state.polyPts.push({ x: pt.x, y: pt.y });
        renderPolyPreview(state.polyPts, false);
        renderAll();
        return;
      }

      if (state.tool === 'freeform') {
        state.drawing = true;
        state.freePts = [{ x: pt.x, y: pt.y }];
        renderPolyPreview(state.freePts, false);
        renderAll();
        return;
      }

      if (state.tool === 'text') {
        const tl = curLayer();
        const hitBox = tl && tl.textData && tl.textBox && pt.x >= tl.textBox.x - 2 && pt.x <= tl.textBox.x + tl.textBox.w + 2 && pt.y >= tl.textBox.y - 2 && pt.y <= tl.textBox.y + tl.textBox.h + 2;
        if (hitBox) { // arrasta o texto (mover sem perder a edição)
          pushUndo();
          state.textDrag = { l: tl, sx: pt.x, sy: pt.y, cx: tl.textData.cx, cy: tl.textData.cy, moved: false };
          return;
        }
        state.editingTextLayer = null;
        state.pendingTextPt = { x: Math.max(0, pt.x), y: Math.max(0, pt.y) };
        openImgTextDialog(null, state.pendingTextPt);
        return;
      }

      if (SHAPE_TOOLS.has(state.tool) || state.tool === 'frame' || state.tool === 'select' || state.tool === 'gradient') {
        state.drawing = true;
        state.lastPt = pt;
        state.shapeStart = pt;
        renderShapePreview(pt.x, pt.y, pt.x, pt.y);
      } else {
        if (state.tool === 'clone' && !startCloneStroke(pt)) {
          if (window.setStatus) setStatus('🎯 Primeiro marque a origem: Alt+clique na imagem (ou botão "🎯 Origem" e um clique).');
          return;
        }
        pushUndo();
        state.drawing = true;
        state.lastPt = pt;
        state.brushStroke = window.BtBrush ? window.BtBrush.newStroke() : null;
        const l = curLayer();
        if (l) {
          const col = $('ed-color').value;
          paintStrokePoint(l.ctx, pt.x, pt.y, col);
        }
      }
      renderAll();
    });

    vp.addEventListener('pointermove', e => {
      const pt = screenToPixel(e.clientX, e.clientY);
      state.cursor = { x: pt.x, y: pt.y, inside: pt.x >= 0 && pt.y >= 0 && pt.x < state.w && pt.y < state.h };
      if (state.textDrag) {
        const d = state.textDrag;
        d.l.textData.cx = Math.round(d.cx + (pt.x - d.sx));
        d.l.textData.cy = Math.round(d.cy + (pt.y - d.sy));
        d.moved = true;
        renderTextLayer(d.l);
        renderAll();
        return;
      }
      if (state.sym && state.sym.dragging) {
        const fx = (pt.sx - state.panX) / state.zoom;
        const fy = (pt.sy - state.panY) / state.zoom;
        state.sym.cx = Math.max(0, Math.min(state.w, Math.round(fx * 2) / 2));
        state.sym.cy = Math.max(0, Math.min(state.h, Math.round(fy * 2) / 2));
        renderAll();
        return;
      }
      if (state.freeTransform && state.freeTransform.drag) {
        handleFreeTransformMove(pt);
        return;
      }
      if (state.selDrag) {
        const dx = pt.x - state.selDrag.startPt.x;
        const dy = pt.y - state.selDrag.startPt.y;
        state.selDrag.dx = dx;
        state.selDrag.dy = dy;
        if (state.selDrag.isFloating && state.floatingSel) {
          state.floatingSel.x = state.selDrag.origX + dx;
          state.floatingSel.y = state.selDrag.origY + dy;
        }
        if (state.selDrag.origSel) {
          state.selection = { ...state.selDrag.origSel, x: state.selDrag.origSel.x + dx, y: state.selDrag.origSel.y + dy };
        } else if (state.selDrag.origPoly) {
          state.polySelection = state.selDrag.origPoly.map(p => ({ x: p.x + dx, y: p.y + dy }));
        }
        renderAll();
        return;
      }
      if (!state.drawing && !state.panning) {
        const isSelTool = state.tool === 'select' || state.tool === 'lasso' || state.tool === 'lasso_free' || state.tool === 'pan';
        if ((state.selection || state.polySelection) && isSelTool && isPointInSelection(pt.x, pt.y)) {
          vp.style.cursor = 'move';
        } else if (!state.spaceDown) {
          vp.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair';
        }
      }
      if (state.panning && state.lastPt) {
        state.panX += e.clientX - state.lastPt.x;
        state.panY += e.clientY - state.lastPt.y;
        state.lastPt = { x: e.clientX, y: e.clientY };
        renderAll();
        return;
      }
      if (state.g3dDrag) {
        const l = curLayer();
        const sc = l && l.guide3d;
        if (!sc) { state.g3dDrag = null; return; }
        const dx = e.clientX - state.g3dDrag.startX;
        const dy = e.clientY - state.g3dDrag.startY;
        if (state.g3dDrag.mode === 'orbit') {
          sc.camera.yaw = Math.max(-180, Math.min(180, Math.round(state.g3dDrag.origCam.yaw - dx * 0.45)));
          sc.camera.pitch = Math.max(-45, Math.min(85, Math.round(state.g3dDrag.origCam.pitch + dy * 0.35)));
          syncGuide3DBar();
        } else if (state.g3dDrag.mode === 'pan') {
          sc.camera.panX = Math.round((state.g3dDrag.origCam.panX || 0) + dx);
          sc.camera.panY = Math.round((state.g3dDrag.origCam.panY || 0) + dy);
        } else if (state.g3dDrag.mode === 'sketch' && window.EdGuide3D.hitTestSurface) {
          const lx = pt.sx - state.panX, ly = pt.sy - state.panY;
          const sHit = window.EdGuide3D.hitTestSurface(sc, lx, ly);
          if (sHit) {
            const sz = state.size || 4;
            if (state.tool === 'eraser' || state.paintTransparent) {
              window.EdGuide3D.eraseStrokeAt(sc, sHit, Math.max(0.12, sz * 0.03));
            } else {
              const col = $('ed-color')?.value || '#111111';
              window.EdGuide3D.addStrokePt(sc, sHit, col, Math.max(1.5, sz * 0.8), false);
            }
          }
        } else if (state.g3dDrag.mode === 'light') {
          const lights = window.EdGuide3D.ensureLights(sc);
          const lt = lights.find(x => x.id === state.g3dDrag.lightId);
          if (lt) {
            lt.az = Math.max(-180, Math.min(180, Math.round(state.g3dDrag.origAz + dx * 0.6)));
            lt.el = Math.max(5, Math.min(88, Math.round(state.g3dDrag.origEl - dy * 0.5)));
            syncGuide3DBar();
          }
        } else if (state.g3dDrag.mode === 'root') {
          const obj = (sc.objects || []).find(o => o.id === state.g3dDrag.hit.objId);
          if (obj && state.g3dDrag.origObj) {
            if (e.shiftKey) obj.rotY = Math.round(state.g3dDrag.origObj.rotY + dx * 0.7);
            else if (e.altKey) obj.y = +(state.g3dDrag.origObj.y - dy * 0.015).toFixed(2);
            else {
              obj.x = +(state.g3dDrag.origObj.x + dx * 0.015).toFixed(2);
              obj.z = +(state.g3dDrag.origObj.z + dy * 0.015).toFixed(2);
            }
            syncGuide3DBar();
          }
        } else if (state.g3dDrag.mode === 'joint') {
          const obj = (sc.objects || []).find(o => o.id === state.g3dDrag.hit.objId);
          const pk = state.g3dDrag.hit.poseKey;
          const orig = state.g3dDrag.origPose && state.g3dDrag.origPose[pk];
          if (obj && obj.pose && orig) {
            obj.pose[pk] = window.EdGuide3D.dragJointInScreen(sc, obj, pk, orig, dx, dy);
            syncGuide3DBar();
          }
        }
        renderAll();
        return;
      }
      if (state.shapeDrag && state.pendingShape) {
        const dx = pt.x - state.shapeDrag.startPt.x;
        const dy = pt.y - state.shapeDrag.startPt.y;
        const o = state.shapeDrag.orig;
        const s = state.pendingShape;
        if (state.shapeDrag.mode === 'move') {
          if (s.tool === 'line') { s.x1 = o.x1 + dx; s.y1 = o.y1 + dy; s.x2 = o.x2 + dx; s.y2 = o.y2 + dy; }
          else { s.x = o.x + dx; s.y = o.y + dy; }
        } else {
          const h = state.shapeDrag.handle;
          if (h === 'rot') {
            const b = shapeBounds(o);
            const cx = b.x + b.w / 2;
            const cy = b.y + b.h / 2;
            s.angle = Math.round((Math.atan2(pt.y - cy, pt.x - cx) * 180 / Math.PI) + 90);
          } else if (s.tool === 'line') {
            if (h === 'p1') { s.x1 = o.x1 + dx; s.y1 = o.y1 + dy; }
            else { s.x2 = o.x2 + dx; s.y2 = o.y2 + dy; }
          } else {
            let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
            if (h.includes('w')) x1 += dx;
            if (h.includes('e')) x2 += dx;
            if (h.includes('n')) y1 += dy;
            if (h.includes('s')) y2 += dy;
            s.x = Math.min(x1, x2);
            s.y = Math.min(y1, y2);
            s.w = Math.max(1, Math.abs(x2 - x1));
            s.h = Math.max(1, Math.abs(y2 - y1));
          }
        }
        syncPendingPreview();
        renderAll();
        return;
      }
      if ((state.tool === 'lasso' || state.tool === 'lasso_free') && state.drawing) {
        const isFree = state.tool === 'lasso_free';
        const isPx = state.zoom >= 4 || Math.max(state.w, state.h) <= 128;
        const snapped = (isFree || e.shiftKey) ? { x: pt.x, y: pt.y } : snapToEdge(pt.x, pt.y, isPx ? 2 : 5);
        const last = state.lassoPts[state.lassoPts.length - 1];
        const minStep = (isFree || isPx) ? 1 : 2;
        if (!last || Math.hypot(snapped.x - last.x, snapped.y - last.y) >= minStep) {
          state.lassoPts.push(snapped);
          renderAll();
        }
        return;
      }
      if (state.tool === 'polygon' && state.polyPts.length) {
        renderPolyPreview([...state.polyPts, { x: pt.x, y: pt.y }], false);
        renderAll();
        return;
      }
      if (state.drawing) {
        if (state.tool === 'freeform') {
          const last = state.freePts[state.freePts.length - 1];
          if (!last || last.x !== pt.x || last.y !== pt.y) {
            state.freePts.push({ x: pt.x, y: pt.y });
            renderPolyPreview(state.freePts, false);
          }
        } else if (SHAPE_TOOLS.has(state.tool) || state.tool === 'frame' || state.tool === 'select' || state.tool === 'gradient') {
          renderShapePreview(state.shapeStart.x, state.shapeStart.y, pt.x, pt.y);
          state.lastPt = pt;
        } else {
          const l = curLayer();
          if (l && state.lastPt) {
            const col = $('ed-color').value;
            drawLinePoints(state.lastPt.x, state.lastPt.y, pt.x, pt.y, (x, y) => {
              paintStrokePoint(l.ctx, x, y, col);
            });
          }
          state.lastPt = pt;
        }
      }
      renderAll();
    });

    const endDraw = () => {
      if (state.textDrag) {
        const moved = state.textDrag.moved;
        state.textDrag = null;
        if (!moved) state.undoStack.pop(); // só clicou: não deixa um passo vazio no Ctrl+Z
        else if (window.setStatus) setStatus('✥ Texto movido (continua editável).');
        renderAll();
        return;
      }
      if (state.sym && state.sym.dragging) {
        state.sym.dragging = false;
        renderAll();
        return;
      }
      if (state.freeTransform && state.freeTransform.drag) {
        state.freeTransform.drag = null;
        renderAll();
        return;
      }
      if (state.selDrag) {
        if (!state.selDrag.isFloating) {
          const l = curLayer();
          if (l) {
            l.ctx.drawImage(state.selDrag.canvas, state.selDrag.origX + state.selDrag.dx, state.selDrag.origY + state.selDrag.dy);
          }
          renderLayersList();
        }
        state.selDrag = null;
        renderAll();
        return;
      }
      if (state.panning) {
        state.panning = false;
        vp.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair';
      }
      if (state.shapeDrag) {
        state.shapeDrag = null;
        renderAll();
        return;
      }
      if (state.drawing && state.tool === 'freeform') {
        if (state.freePts.length >= 2) {
          const l = curLayer();
          if (l) {
            pushUndo();
            const style = $('ed-shape-style')?.value || 'outline';
            const col = state.paintTransparent ? 'transparent' : ($('ed-color')?.value || '#ffffff');
            const col2 = state.paintTransparent ? 'transparent' : ($('ed-color2')?.value || col);
            drawPolyShape(l.ctx, state.freePts, true, col, col2, state.size, style);
          }
        }
        state.freePts = [];
        state.shapePreview = null;
      } else if (state.drawing && state.tool === 'select' && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const sx = Math.max(0, Math.min(state.shapeStart.x, end.x));
        const sy = Math.max(0, Math.min(state.shapeStart.y, end.y));
        const sw = Math.min(state.w - sx, Math.abs(end.x - state.shapeStart.x) + 1);
        const sh = Math.min(state.h - sy, Math.abs(end.y - state.shapeStart.y) + 1);
        state.selection = (sw > 0 && sh > 0) ? { x: sx, y: sy, w: sw, h: sh } : null;
        state.shapePreview = null;
        state.shapeStart = null;
      } else if (state.drawing && state.tool === 'frame' && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const fx = Math.max(0, Math.min(state.shapeStart.x, end.x));
        const fy = Math.max(0, Math.min(state.shapeStart.y, end.y));
        const fw = Math.min(state.w - fx, Math.abs(end.x - state.shapeStart.x) + 1);
        const fh = Math.min(state.h - fy, Math.abs(end.y - state.shapeStart.y) + 1);
        if (fw > 0 && fh > 0 && window.ssAddManualFrame) {
          window.ssAddManualFrame({ x: fx, y: fy, w: fw, h: fh });
        }
        state.shapePreview = null;
        state.shapeStart = null;
      } else if (state.drawing && state.tool === 'lasso_free') {
        if (state.lassoPts.length >= 3) {
          state.polySelection = state.lassoPts.slice();
          state.selection = null;
        }
        state.lassoPts = [];
      } else if (state.drawing && state.tool === 'gradient' && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const l = curLayer();
        if (l && !l.isGroup && !l.isGuide3D) {
          pushUndo();
          const ctx = l.ctx;
          const c1 = $('ed-color')?.value || '#000000';
          const c2 = $('ed-color2')?.value || 'rgba(0,0,0,0)';
          const grad = ctx.createLinearGradient(state.shapeStart.x, state.shapeStart.y, end.x, end.y);
          grad.addColorStop(0, c1);
          grad.addColorStop(1, state.paintTransparent ? 'rgba(0,0,0,0)' : c2);
          ctx.save();
          if (state.selection) {
            ctx.beginPath();
            ctx.rect(state.selection.x, state.selection.y, state.selection.w, state.selection.h);
            ctx.clip();
          }
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, state.w, state.h);
          ctx.restore();
        }
        state.shapePreview = null;
        state.shapeStart = null;
      } else if (state.drawing && SHAPE_TOOLS.has(state.tool) && state.shapeStart) {
        const end = state.lastPt || state.shapeStart;
        const style = $('ed-shape-style')?.value || 'outline';
        state.pendingShape = state.tool === 'line'
          ? { tool: 'line', x1: state.shapeStart.x, y1: state.shapeStart.y, x2: end.x, y2: end.y, color: $('ed-color').value, fillColor: $('ed-color2')?.value, size: state.size, style, angle: 0 }
          : { tool: state.tool, x: Math.min(state.shapeStart.x, end.x), y: Math.min(state.shapeStart.y, end.y), w: Math.abs(end.x - state.shapeStart.x) + 1, h: Math.abs(end.y - state.shapeStart.y) + 1, color: $('ed-color').value, fillColor: $('ed-color2')?.value, size: state.size, style, angle: 0 };
        state.shapeStart = null;
        syncPendingPreview();
      }
      state.drawing = false;
      state.g3dDrag = null;
      state.lastPt = null;
      state.cloneJob = null;
      state.brushStroke = null;
      renderAll();
    };
    vp.addEventListener('pointerup', endDraw);
    vp.addEventListener('dblclick', () => {
      if (state.tool === 'text' && curLayer() && curLayer().textData) { window.edEditTextLayer(); return; }
      if (state.tool === 'polygon' && state.polyPts.length >= 3) commitPolygon();
      if (state.tool === 'lasso' && state.lassoPts.length >= 3) {
        state.polySelection = state.lassoPts.slice();
        state.lassoPts = [];
        state.selection = null;
        renderAll();
      }
    });
    vp.addEventListener('pointerleave', () => { state.cursor.inside = false; renderAll(); });
    vp.addEventListener('contextmenu', e => {
      if (!window.EdGuide3D) return;
      e.preventDefault();
      const pt = screenToPixel(e.clientX, e.clientY);
      const gl = getGuide3DLayer();
      const sc = gl && gl.guide3d;
      const lx = pt.sx - state.panX, ly = pt.sy - state.panY;
      const items = window.EdGuide3D.buildCtxItems(sc, lx, ly, {
        openGuide: () => {
          const idx = state.layers.findIndex(x => x.isGuide3D);
          if (idx >= 0) {
            if (!curLayer()?.isGuide3D) state.lastNormalLayer = state.activeLayer;
            state.layers[idx].visible = true;
            state.activeLayer = idx;
            renderLayersList();
            renderAll();
          }
        },
        toggleGuideVisible: gl ? () => { gl.visible = !gl.visible; renderLayersList(); renderAll(); } : null,
        render: () => renderAll(),
        commonItems: [
          { label: '↶ Desfazer (Ctrl+Z)', action: () => window.edUndo && edUndo() },
          { label: '↷ Refazer (Ctrl+Y)', action: () => window.edRedo && edRedo() },
          { label: '⬚ Selecionar Tudo (Ctrl+A)', action: () => { state.selection = { x: 0, y: 0, w: state.w, h: state.h }; state.polySelection = null; state.selInverted = false; renderAll(); } },
          { label: '⇄ Inverter Seleção (Ctrl+Shift+I)', action: () => window.edInvertSelection && edInvertSelection() },
          { label: '📐 Ajustar Zoom na Tela', action: () => window.edFitView && edFitView() },
        ],
      });
      window.EdGuide3D.showCtxMenu(e.clientX, e.clientY, items);
    });

    window.addEventListener('keydown', e => {
      const editorsView = $('view-editors');
      const imgPane = $('ed-pane-image');
      if (!editorsView || !editorsView.classList.contains('active') || !imgPane || imgPane.style.display === 'none' || imgPane.offsetParent === null) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.code === 'Space') { state.spaceDown = true; vp.style.cursor = 'grab'; }
      if (e.key === 'Enter' && state.tool === 'polygon' && state.polyPts.length >= 3) { e.preventDefault(); commitPolygon(); }
      if (e.key === 'Enter' && state.tool === 'lasso' && state.lassoPts.length >= 3) {
        e.preventDefault();
        state.polySelection = state.lassoPts.slice();
        state.lassoPts = [];
        state.selection = null;
        state.selInverted = false;
        renderAll();
      }
      if (e.key === 'Escape' && state.tool === 'polygon' && state.polyPts.length) { e.preventDefault(); state.polyPts = []; state.shapePreview = null; renderAll(); }
      if (e.key === 'Escape' && (state.tool === 'lasso' || state.tool === 'lasso_free') && state.lassoPts.length) { e.preventDefault(); state.lassoPts = []; renderAll(); }
      if (e.key === 'Enter' && state.freeTransform) { e.preventDefault(); edCommitFreeTransform(); }
      if (e.key === 'Escape' && state.freeTransform) { e.preventDefault(); edCancelFreeTransform(); }
      if (e.key === 'Enter' && state.floatingSel) { e.preventDefault(); commitFloatingSel(); renderAll(); return; }
      if (e.key === 'Enter' && state.pendingShape) { e.preventDefault(); edAnchorShape(); }
      if (e.key === 'Escape' && state.pendingShape) { e.preventDefault(); edCancelShape(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'c') { e.preventDefault(); window.edCopySelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'x') { e.preventDefault(); window.edCutSelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'v') { e.preventDefault(); window.edPasteSelection(); }
      if (e.ctrlKey && e.key.toLowerCase() === 't') { e.preventDefault(); edStartFreeTransform(); }
      if (e.key === 'Escape' && state.floatingSel) { e.preventDefault(); commitFloatingSel(); state.selection = null; state.polySelection = null; renderAll(); return; }
      if (e.key === 'Escape' && !state.pendingShape && (state.selection || state.polySelection)) { e.preventDefault(); state.selection = null; state.polySelection = null; state.selInverted = false; renderAll(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && state.floatingSel) {
        e.preventDefault();
        state.floatingSel = null;
        state.selection = null;
        state.polySelection = null;
        state.selInverted = false;
        renderAll();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && (state.selection || state.polySelection)) {
        e.preventDefault();
        const l = requireVisibleLayer();
        if (l) {
          pushUndo();
          l.ctx.save();
          applySelectionClip(l.ctx);
          l.ctx.clearRect(0, 0, state.w, state.h);
          l.ctx.restore();
          renderAll();
        }
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        state.selection = { x: 0, y: 0, w: state.w, h: state.h };
        state.polySelection = null;
        state.selInverted = false;
        renderAll();
        if (window.setStatus) setStatus('Tudo selecionado (Ctrl+A).');
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); window.edInvertSelection(); }
      else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); window.edInvertColors(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); edUndo(); }
      if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); edRedo(); }
    });
    window.addEventListener('keyup', e => {
      if (e.code === 'Space') { state.spaceDown = false; vp.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair'; }
    });
    window.addEventListener('resize', () => {
      if ($('view-editor')?.classList.contains('active')) renderAll();
    });
    if (window.ResizeObserver) {
      try { new ResizeObserver(() => onViewportResize()).observe(vp); } catch (e) { /* navegador antigo: segue sem */ }
    }
  }

  // ---------------- Abrir & Exportar ----------------
  function flattenToCanvas() {
    const out = document.createElement('canvas');
    out.width = state.w;
    out.height = state.h;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = false;
    state.layers.forEach(l => {
      const rp = resolveLayerProps(l);
      if (!rp.visible) return;
      if (l.isGuide3D) {
        if (!l.exportable) return;
        if (l.guide3d && window.EdGuide3D) {
          octx.save();
          octx.globalAlpha = rp.opacity;
          window.EdGuide3D.render(octx, l.guide3d, state.w, state.h, { hideHandles: true });
          octx.restore();
        }
        return;
      }
      if (rp.isRef) return;
      if (!l.isGroup) {
        octx.save();
        octx.globalAlpha = rp.opacity;
        octx.globalCompositeOperation = l.blend || 'source-over';
        if (rp.panelPoly && !rp.panelOverflow) {
          octx.beginPath();
          rp.panelPoly.forEach(([px, py], k) => { if (k === 0) octx.moveTo(px, py); else octx.lineTo(px, py); });
          octx.closePath();
          octx.clip();
        }
        octx.drawImage(l.canvas, 0, 0);
        octx.restore();
      }
      if (l.panelPoly && !l.panelHiddenFrame) {
        octx.save();
        octx.beginPath();
        l.panelPoly.forEach(([px, py], k) => { if (k === 0) octx.moveTo(px, py); else octx.lineTo(px, py); });
        octx.closePath();
        octx.strokeStyle = '#000000';
        octx.lineWidth = 2;
        octx.stroke();
        octx.restore();
      }
    });
    return out;
  }

  function loadImageUrlIntoEditor(url, name) {
    edInitOnce();
    const img = new Image();
    img.onload = () => {
      const w = Math.min(4096, img.naturalWidth || 64);
      const h = Math.min(4096, img.naturalHeight || 64);
      state.w = w;
      state.h = h;
      $('ed-w').value = w;
      $('ed-h').value = h;
      const presetEl = $('ed-preset');
      if (presetEl) {
        const key = `${w}x${h}`;
        presetEl.value = [...presetEl.options].some(o => o.value === key) ? key : 'custom';
      }
      const l = createLayer(name || 'Imagem', w, h);
      l.ctx.drawImage(img, 0, 0, w, h);
      state.layers = [l];
      state.activeLayer = 0;
      state.undoStack.length = 0;
      state.redoStack.length = 0;
      state.sourceName = name || 'editada';
      state.galleryFileName = ''; state.galleryOwnedFile = '';
      renderLayersList();
      edFitView();
    };
    img.src = url;
  }

  window.openInEditor = async function (url, fileName) {
    const tabBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (tabBtn) tabBtn.click();
    if (window.switchEditorTab) switchEditorTab('image');
    // Se a imagem da galeria tem projeto .btpic anexo, reabre com todas as camadas
    if (fileName) {
      try {
        const chk = await fetch('/api/image/exists?name=' + encodeURIComponent(fileName)).then(r => r.json());
        if (chk && chk.has_btpic) {
          const r = await fetch('/api/image/btpic?name=' + encodeURIComponent(fileName));
          if (r.ok) {
            await loadBtpicData(await r.json(), fileName);
            state.galleryFileName = fileName;
            state.galleryOwnedFile = fileName;
            if (window.setStatus) setStatus(`📂 "${fileName}" reaberto com ${state.layers.length} camadas (projeto .btpic da galeria).`);
            return;
          }
        }
      } catch (e) { }
    }
    loadImageUrlIntoEditor(url, fileName || 'galeria');
    setTimeout(() => { state.galleryFileName = fileName || ''; state.galleryOwnedFile = ''; }, 50);
  };

  window.edCloseImage = function () {
    if (state.undoStack.length && !confirm('Fechar a imagem atual e limpar a tela do Editor?')) return;
    state.pendingShape = null;
    state.shapeDrag = null;
    edNewCanvas(32, 32);
    if (window.setStatus) setStatus('Imagem fechada.');
  };

  window.edIsDirty = function () {
    return { dirty: state.undoStack.length > 0, label: state.sourceName || state.galleryFileName || 'imagem.png' };
  };

  window.edForceClear = function () {
    state.pendingShape = null;
    state.shapeDrag = null;
    state.polyPts = [];
    state.freePts = [];
    edNewCanvas(32, 32);
  };

  window.edOpenFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => loadImageUrlIntoEditor(reader.result, file.name.replace(/\.[^.]+$/, ''));
    reader.readAsDataURL(file);
    input.value = '';
  };

  window.edDownloadPng = function () {
    const a = document.createElement('a');
    a.href = flattenToCanvas().toDataURL('image/png');
    a.download = (state.sourceName || 'pixelart') + '_edit.png';
    a.click();
  };

  const EXP_HINTS = {
    png: 'Exporta imagem achatada (sem camadas 📌/Guia 3D). Marque ou desmarque fundo transparente e escolha a escala.',
    jpg: 'Formato compactado ideal para fotos. Fundo transparente é preenchido com a cor escolhida.',
    btpic: 'Formato nativo editável (.btpic): preserva todas as camadas, pastas, referências 📌, Guia 3D e quadros de HQ SEM crop automático.',
    psd: 'Exporta camadas e pastas para Photoshop/Krita/GIMP (aplica crop nos quadros não vazáveis; omite 📌/Guia 3D).',
    svg: 'Abre o vetorizador para gerar arte vetorial (.SVG) compatível com CorelDRAW, Illustrator e Inkscape.',
    pdf: 'Exporta a página atual achatada como documento .PDF.',
  };

  window.edExportFmtChanged = function () {
    const fmt = $('ed-exp-fmt')?.value || 'png';
    if ($('ed-exp-png-opts')) $('ed-exp-png-opts').style.display = fmt === 'png' ? 'flex' : 'none';
    if ($('ed-exp-jpg-opts')) $('ed-exp-jpg-opts').style.display = fmt === 'jpg' ? 'flex' : 'none';
    if ($('ed-exp-hint')) $('ed-exp-hint').textContent = EXP_HINTS[fmt] || '';
    const destSel = $('ed-exp-dest');
    if (destSel) {
      const galOpt = destSel.querySelector('option[value="gallery"]');
      const galOk = fmt === 'png' || fmt === 'jpg' || fmt === 'btpic';
      if (galOpt) galOpt.disabled = !galOk;
      if (!galOk && destSel.value === 'gallery') destSel.value = 'browser';
    }
    const destWrap = $('ed-exp-dest-wrap');
    if (destWrap) destWrap.style.display = fmt === 'svg' ? 'none' : 'flex';
  };

  window.edOpenExportModal = function () {
    const m = $('ed-export-modal');
    if (!m) return;
    if ($('ed-exp-name')) $('ed-exp-name').value = (state.sourceName || 'arte').replace(/\.[a-z0-9]+$/i, '');
    window.edExportFmtChanged();
    m.style.display = 'flex';
  };

  async function saveBlobWithDest(blob, fileName, ext, dest, statusOk) {
    if (dest === 'choose' && window.showSaveFilePicker) {
      const mimeMap = {
        png: { 'image/png': ['.png'] },
        jpg: { 'image/jpeg': ['.jpg', '.jpeg'] },
        btpic: { 'application/json': ['.btpic'] },
        psd: { 'application/octet-stream': ['.psd'] },
        pdf: { 'application/pdf': ['.pdf'] },
      };
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: mimeMap[ext] ? [{ description: ext.toUpperCase(), accept: mimeMap[ext] }] : undefined,
        });
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        if (window.setStatus && statusOk) setStatus(statusOk + ' (' + handle.name + ')');
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    if (window.setStatus && statusOk) setStatus(statusOk);
  }

  async function saveRasterToGallery(dataUrl, fileName, withBtpic) {
    const clean = (fileName || 'arte.png').replace(/[^\w.-]/g, '_');
    let overwrite = false;
    try {
      const chk = await fetch('/api/image/exists?name=' + encodeURIComponent(clean)).then(r => r.json());
      if (chk.exists) {
        if (state.galleryOwnedFile && state.galleryOwnedFile === clean) {
          overwrite = true;
        } else {
          const mode = await openSaveDialog(true, clean);
          if (mode === 'cancel') return;
          overwrite = mode === 'overwrite';
        }
      }
    } catch (e) {}
    const label = clean.replace(/\.[a-z0-9]+$/i, '');
    if (window.setStatus) setStatus('Salvando na Galeria...');
    const r = await fetch('/api/image/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label,
        file_name: clean,
        overwrite,
        data_url: dataUrl,
        btpic: withBtpic ? await buildBtpicJsonWithProgress() : null,
        prompt: 'Exportada no Editor de Imagens',
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.message || d.error || ('HTTP ' + r.status));
    state.galleryFileName = d.file_name || clean;
    state.galleryOwnedFile = state.galleryFileName;
    state.sourceName = state.galleryFileName.replace(/\.[a-z0-9]+$/i, '');
    if (window.setStatus) setStatus((d.overwritten ? 'Atualizado na Galeria: ' : 'Salvo na Galeria: ') + state.galleryFileName + (d.has_btpic ? ' (+ .btpic)' : ''));
    if (window.loadGallery && d.overwritten) loadGallery(true);
    else if (window.prependGalleryCard) prependGalleryCard(d, 'Exportada no Editor');
  }

  async function exportFlatRaster(fmt, baseName, dest) {
    const flat = flattenToCanvas();
    const sc = fmt === 'png' ? (parseInt($('ed-exp-scale')?.value, 10) || 1) : 1;
    const out = document.createElement('canvas');
    out.width = flat.width * sc;
    out.height = flat.height * sc;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const useTransp = fmt === 'png' && ($('ed-exp-transp')?.checked !== false);
    if (!useTransp) {
      ctx.fillStyle = fmt === 'jpg' ? ($('ed-exp-jpg-bg')?.value || '#ffffff') : ($('ed-exp-bg')?.value || '#ffffff');
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.drawImage(flat, 0, 0, out.width, out.height);
    const mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
    const q = fmt === 'jpg' ? Math.max(0.1, Math.min(1, (parseInt($('ed-exp-q')?.value, 10) || 92) / 100)) : undefined;
    const fileName = `${baseName}.${fmt}`;
    if (dest === 'gallery') {
      try { await saveRasterToGallery(out.toDataURL(mime, q), fileName, needsBtpic()); }
      catch (e) { alert('Não deu para salvar na galeria: ' + e.message); }
      return;
    }
    const blob = await new Promise(res => out.toBlob(res, mime, q));
    await saveBlobWithDest(blob, fileName, fmt, dest, `💾 ${fileName} salvo!`);
  }

  function buildBtpicPayload() {
    return {
      format: 'biazzitech-pic-v1',
      w: state.w,
      h: state.h,
      activeLayer: state.activeLayer,
      layers: state.layers.map(l => ({
        id: l.id,
        name: l.name,
        visible: !!l.visible,
        opacity: l.opacity,
        blend: l.blend || 'source-over',
        isGroup: !!l.isGroup,
        groupId: l.groupId || null,
        collapsed: !!l.collapsed,
        linked: !!l.linked,
        isRef: !!l.isRef,
        isGuide3D: !!l.isGuide3D,
        exportable: !!l.exportable,
        guide3d: l.guide3d || null,
        panelPoly: l.panelPoly || null,
        panelOverflow: !!l.panelOverflow,
        panelHiddenFrame: !!l.panelHiddenFrame,
        textData: l.textData || null,
        data_url: l.isGroup ? '' : l.canvas.toDataURL('image/png'),
      })),
      // Imagem já mesclada (como sai na exportação): a galeria e a importação usam esta prévia
      // em vez de remontar as camadas, garantindo o mesmo resultado nos dois caminhos.
      preview: (() => { try { return flattenToCanvas().toDataURL('image/png'); } catch (e) { return ''; } })(),
    };
  }

  // Barra de progresso (ui/progress.js); sem ela, um objeto vazio que não faz nada.
  function edJob(title, detail) {
    if (window.btProgress) return window.btProgress.start(title, detail, { immediate: true });
    return { update() { return this; }, detail() { return this; }, done() {}, fail() {} };
  }
  const edNextFrame = () => new Promise(r => setTimeout(r, 0));

  // Monta o .btpic (camadas -> PNG) mostrando a barra antes, para a tela não parecer travada.
  async function buildBtpicJsonWithProgress() {
    const job = edJob('Preparando projeto', `Convertendo ${state.layers.length} camada(s)…`);
    await edNextFrame();
    try {
      const txt = JSON.stringify(buildBtpicPayload());
      job.done(`Projeto pronto (${(txt.length / 1048576).toFixed(1)} MB)`);
      return txt;
    } catch (e) {
      job.fail(e.message || String(e));
      throw e;
    }
  }

  // Precisa do projeto editável? (mais de uma camada ou recursos que se perdem ao achatar)
  function needsBtpic() {
    return state.layers.length > 1 || state.layers.some(l => l.isGroup || l.isRef || l.isGuide3D || l.panelPoly || l.opacity < 1 || (l.blend && l.blend !== 'source-over'));
  }

  window.edSaveBtpic = async function (baseName, dest) {
    if (dest === 'gallery') {
      try { await saveRasterToGallery(flattenToCanvas().toDataURL('image/png'), `${baseName || 'projeto'}.png`, true); }
      catch (e) { alert('Não deu para salvar na galeria: ' + e.message); }
      return;
    }
    const blob = new Blob([await buildBtpicJsonWithProgress()], { type: 'application/json' });
    await saveBlobWithDest(blob, `${baseName || 'projeto'}.btpic`, 'btpic', dest || 'browser', '💾 Projeto .btpic salvo com todas as camadas e quadros sem crop!');
  };

  async function loadBtpicData(data, displayName) {
    if (!data || !Array.isArray(data.layers)) throw new Error('Arquivo .btpic inválido.');
    edInitOnce();
    state.w = Math.max(1, Math.min(4096, Number(data.w) || 32));
    state.h = Math.max(1, Math.min(4096, Number(data.h) || 32));
    if ($('ed-w')) $('ed-w').value = state.w;
    if ($('ed-h')) $('ed-h').value = state.h;
    const loaded = [];
    const job = edJob('Abrindo ' + (displayName || 'projeto'), `${data.layers.length} camada(s)…`);
    let li = 0;
    try {
    for (const ld of data.layers) {
      li++;
      job.update((li - 1) / data.layers.length, `Camada ${li} de ${data.layers.length}: ${ld.name || 'Camada'}`);
      const nl = createLayer(ld.name || 'Camada', state.w, state.h);
      nl.id = ld.id || nl.id;
      nl.visible = ld.visible !== false;
      nl.opacity = ld.opacity != null ? ld.opacity : 1;
      nl.blend = ld.blend || 'source-over';
      if (ld.isGroup) nl.isGroup = true;
      if (ld.groupId) nl.groupId = ld.groupId;
      if (ld.collapsed) nl.collapsed = true;
      if (ld.linked) nl.linked = true;
      if (ld.isRef) nl.isRef = true;
      if (ld.isGuide3D) nl.isGuide3D = true;
      if (ld.exportable) nl.exportable = true;
      if (ld.guide3d) nl.guide3d = ld.guide3d;
      if (ld.panelPoly) nl.panelPoly = ld.panelPoly;
      if (ld.panelOverflow) nl.panelOverflow = true;
      if (ld.panelHiddenFrame) nl.panelHiddenFrame = true;
      if (ld.textData && typeof ld.textData === 'object') nl.textData = ld.textData;
      if (ld.data_url && !nl.isGroup) {
        await new Promise(res => {
          const im = new Image();
          im.onload = () => { nl.ctx.drawImage(im, 0, 0, state.w, state.h); res(); };
          im.onerror = res;
          im.src = ld.data_url;
        });
      }
      loaded.push(nl);
    }
    } catch (e) {
      job.fail(e.message || String(e));
      throw e;
    }
    job.done(`${loaded.length} camada(s) carregada(s)`);
    state.layers = loaded.length ? loaded : [createLayer('Camada 1', state.w, state.h)];
    state.layers.forEach(l => { if (l.textData) computeTextBox(l); });
    state.activeLayer = Math.max(0, Math.min(state.layers.length - 1, Number(data.activeLayer) || 0));
    state.sourceName = String(displayName || 'projeto').replace(/\.[a-z0-9]+$/i, '');
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    renderLayersList();
    edFitView();
  }

  // ---------- Modo capa: o Editor de Texto usa este editor para a capa/contracapa ----------
  // Guarda o que estava aberto, edita a capa e, ao concluir, devolve { btpic, png } e restaura tudo.
  let coverSess = null;
  function coverBar(show, title) {
    let bar = $('ed-cover-bar');
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ed-cover-bar';
      bar.className = 'ed-cover-bar';
      const pane = $('ed-pane-image');
      if (pane) pane.insertBefore(bar, pane.firstChild);
    }
    bar.innerHTML = '';
    const lbl = document.createElement('span');
    lbl.innerHTML = '📕 Editando: <b></b> <small>— tudo do editor vale aqui (camadas, textos, letreiros, imagens). Importe a arte em 📄 Arquivo.</small>';
    lbl.querySelector('b').textContent = title || 'capa';
    const ok = document.createElement('button');
    ok.className = 'primary-btn'; ok.textContent = '✔ Concluir e voltar ao documento';
    ok.onclick = () => window.edCoverFinish(true);
    const no = document.createElement('button');
    no.className = 'mini-btn'; no.textContent = '✕ Descartar alterações';
    no.onclick = () => { if (confirm('Descartar as alterações desta capa?')) window.edCoverFinish(false); };
    bar.append(lbl, ok, no);
  }
  window.edCoverActive = () => !!coverSess;
  window.edCoverSession = async function (o) {
    if (coverSess) { alert('Já tem uma capa aberta no Editor de Imagens. Conclua ou descarte antes.'); return false; }
    edInitOnce();
    const stash = buildBtpicPayload();
    stash.preview = '';
    coverSess = { o, stash, keep: { sourceName: state.sourceName, galleryFileName: state.galleryFileName, galleryOwnedFile: state.galleryOwnedFile } };
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (window.switchTab) switchTab('editors', edBtn);
    if (window.switchEditorTab) switchEditorTab('image');
    try {
      if (o.btpic) await loadBtpicData(o.btpic, o.title);
      else {
        window.edNewCanvas(o.w, o.h);
        const l = state.layers[0];
        l.name = 'Fundo';
        l.ctx.fillStyle = o.bg || '#ffffff';
        l.ctx.fillRect(0, 0, state.w, state.h);
        if (o.imageUrl) {   // imagem pronta: entra numa camada, cobrindo a página
          await new Promise(res => {
            const im = new Image();
            im.onload = () => {
              const nl = createLayer('Arte', state.w, state.h);
              const z = Math.max(state.w / im.width, state.h / im.height);
              const dw = im.width * z, dh = im.height * z;
              nl.ctx.imageSmoothingEnabled = true;
              nl.ctx.imageSmoothingQuality = 'high';
              nl.ctx.drawImage(im, (state.w - dw) / 2, (state.h - dh) / 2, dw, dh);
              state.layers.push(nl);
              state.activeLayer = state.layers.length - 1;
              res();
            };
            im.onerror = res;
            im.src = o.imageUrl;
          });
        }
        renderLayersList();
        renderAll();
      }
      state.sourceName = String(o.title || 'capa');
      state.galleryFileName = ''; state.galleryOwnedFile = '';
      state.undoStack.length = 0; state.redoStack.length = 0;
    } catch (e) {
      coverSess = null;
      alert('Não deu para abrir a capa: ' + e.message);
      return false;
    }
    coverBar(true, o.title);
    if (window.setStatus) setStatus(`📕 ${o.title || 'Capa'}: ${state.w}×${state.h} px. Ao terminar, clique em "Concluir e voltar ao documento".`);
    return true;
  };
  window.edCoverFinish = async function (keepIt) {
    if (!coverSess) return;
    const sess = coverSess;
    let res = null;
    if (keepIt) {
      const job = edJob('Guardando a capa', 'Montando a imagem…');
      await edNextFrame();
      try { const bt = buildBtpicPayload(); res = { btpic: bt, png: bt.preview, w: state.w, h: state.h }; job.done('Capa pronta'); }
      catch (e) { job.fail(e.message); alert('Não deu para guardar a capa: ' + e.message); return; }
    }
    coverSess = null;
    coverBar(false);
    try { await loadBtpicData(sess.stash, sess.keep.sourceName || 'projeto'); } catch (e) { window.edNewCanvas(); }
    Object.assign(state, sess.keep);
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (window.switchTab) switchTab('editors', edBtn);
    if (window.switchEditorTab) switchEditorTab('doc');
    try { if (res) await sess.o.onDone(res); else if (sess.o.onCancel) sess.o.onCancel(); }
    catch (e) { alert('Erro ao aplicar a capa: ' + e.message); }
  };

  window.edOpenBtpicFile = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      await loadBtpicData(data, file.name);
      state.galleryFileName = ''; state.galleryOwnedFile = '';
      state.galleryOwnedFile = '';
      if (window.setStatus) setStatus(`📂 Projeto "${file.name}" carregado com ${state.layers.length} camadas!`);
    } catch (err) {
      alert('Erro ao abrir .btpic: ' + err.message);
    }
    input.value = '';
  };

  window.edRunUnifiedExport = function () {
    const fmt = $('ed-exp-fmt')?.value || 'png';
    const dest = $('ed-exp-dest')?.value || 'browser';
    const baseName = ($('ed-exp-name')?.value || state.sourceName || 'arte').trim().replace(/\.[a-z0-9]+$/i, '') || 'arte';
    if ($('ed-export-modal')) $('ed-export-modal').style.display = 'none';
    if (fmt === 'png' || fmt === 'jpg') exportFlatRaster(fmt, baseName, dest);
    else if (fmt === 'btpic') window.edSaveBtpic(baseName, dest);
    else if (fmt === 'psd') window.edExportPsd(baseName, dest);
    else if (fmt === 'svg') window.edOpenVectorizeModal();
    else if (fmt === 'pdf') window.edExportPdf(baseName, dest);
  };

  function populateSaveStorySelect() {
    const sel = $('ed-save-story');
    if (!sel) return;
    sel.innerHTML = '<option value="">(Sem projeto/história)</option>';
    const universes = window.loreListUniverses ? loreListUniverses() : [];
    universes.forEach(u => {
      const ou = document.createElement('option');
      ou.value = JSON.stringify({ universe_id: u.id, universe_name: u.name, work_id: '', work_title: '' });
      ou.textContent = '📚 ' + u.name + ' (universo geral)';
      sel.appendChild(ou);
      (u.works || []).forEach(w => {
        const ow = document.createElement('option');
        ow.value = JSON.stringify({ universe_id: u.id, universe_name: u.name, work_id: w.id, work_title: w.title });
        ow.textContent = `   ↳ ${u.name} · ${w.title}`;
        sel.appendChild(ow);
      });
    });
  }

  let _saveResolver = null;
  window.edResolveSaveModal = function (choice) {
    const ov = $('ed-save-overlay');
    if (ov) ov.style.display = 'none';
    if ((choice === 'overwrite' || choice === 'copy') && $('ed-save-remember')?.checked) {
      try { localStorage.setItem('bt_ed_save_mode', choice); } catch (e) { }
    }
    if (_saveResolver) {
      const fn = _saveResolver;
      _saveResolver = null;
      fn(choice || 'cancel');
    }
  };

  function openSaveDialog(isExisting, suggestedName) {
    populateSaveStorySelect();
    const ov = $('ed-save-overlay');
    $('ed-save-title').textContent = isExisting ? '💾 Imagem já existe na galeria' : '💾 Salvar na Galeria';
    $('ed-save-msg').textContent = isExisting ? `O arquivo "${suggestedName}" já consta na galeria. O que deseja fazer?` : '';
    $('ed-save-name-wrap').style.display = isExisting ? 'none' : 'flex';
    $('ed-save-name').value = suggestedName.replace(/\.png$/i, '');
    $('ed-save-rem-wrap').style.display = isExisting ? 'flex' : 'none';
    $('ed-save-remember').checked = false;
    $('ed-save-btn-new').style.display = isExisting ? 'none' : '';
    $('ed-save-btn-copy').style.display = isExisting ? '' : 'none';
    $('ed-save-btn-over').style.display = isExisting ? '' : 'none';
    ov.style.display = 'flex';
    return new Promise(res => { _saveResolver = res; });
  }

  window.edSaveToGallery = async function () {
    if (window.loadLoreUniverses && (!window.loreListUniverses || !loreListUniverses().length)) {
      await loadLoreUniverses();
    }
    const dataUrl = flattenToCanvas().toDataURL('image/png');
    let fileName = state.galleryFileName || '';
    let overwrite = false;
    let storyMeta = { universe_id: '', universe_name: '', work_id: '', work_title: '' };

    const readStoryMeta = () => {
      const v = $('ed-save-story')?.value;
      if (v) { try { storyMeta = JSON.parse(v); } catch (e) { } }
    };

    // Primeira vez salvando este desenho (novo ou vindo de fora do Editor): deixa escolher o nome
    if (!fileName || state.galleryOwnedFile !== fileName) {
      const suggested = (fileName || state.sourceName || 'pixelart').replace(/\.[a-z0-9]+$/i, '');
      const act = await openSaveDialog(false, suggested);
      if (act === 'cancel') return;
      const clean = (($('ed-save-name').value || suggested).trim()).replace(/[^\w-]/g, '_');
      fileName = clean + '.png';
      readStoryMeta();
    }

    try {
      const chk = await fetch('/api/image/exists?name=' + encodeURIComponent(fileName)).then(r => r.json());
      if (chk.exists) {
        let mode = 'ask';
        try { mode = localStorage.getItem('bt_ed_save_mode') || 'ask'; } catch (e) { }
        // Projeto já salvo/reaberto pelo próprio Editor: salvar de novo sobrescreve direto (sem duplicar)
        if (mode !== 'copy' && state.galleryOwnedFile && state.galleryOwnedFile === fileName) mode = 'overwrite';
        if (mode !== 'overwrite' && mode !== 'copy') {
          mode = await openSaveDialog(true, fileName);
          if (mode === 'cancel') return;
          readStoryMeta();
        }
        overwrite = mode === 'overwrite';
      }
    } catch (e) { }

    const label = fileName.replace(/\.png$/i, '');
    if (window.setStatus) setStatus('Salvando imagem na Galeria...');
    try {
      const btpicTxt = needsBtpic() ? await buildBtpicJsonWithProgress() : null;
      const r = await fetch('/api/image/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, file_name: fileName, overwrite, data_url: dataUrl, btpic: btpicTxt, prompt: 'Editada no Editor de Pixel Art', ...storyMeta })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.message || d.error || ('HTTP ' + r.status));
      state.galleryFileName = d.file_name || fileName;
      state.galleryOwnedFile = state.galleryFileName;
      state.sourceName = state.galleryFileName.replace(/\.png$/i, '');
      const layersNote = d.has_btpic ? ` (+ projeto .btpic com ${state.layers.length} camadas)` : (needsBtpic() ? ' — ⚠ camadas NÃO salvas: reinicie o Studio (servidor antigo sem suporte a .btpic)' : '');
      if (window.setStatus) setStatus((d.overwritten ? 'Imagem sobrescrita na Galeria: ' : 'Imagem salva na Galeria: ') + state.galleryFileName + layersNote);
      if (window.loadGallery && d.overwritten) loadGallery(true);
      else if (window.prependGalleryCard) prependGalleryCard(d, 'Editada no Editor');
    } catch (e) {
      alert('Não deu para salvar na galeria: ' + e.message);
    }
  };

  // ---------------- Quadrinhos: Criar Modelo P&B, Importar como Layers e Preencher ----------------
  function polyBounds(poly) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    (poly || []).forEach(([x, y]) => {
      if (x < minX) minX = x; if (y < minY) minY = y;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    });
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }

  function drawImageCoverIntoPanel(layer, img) {
    const b = layer.panelPoly ? polyBounds(layer.panelPoly) : { x: 0, y: 0, w: state.w, h: state.h };
    const iw = img.naturalWidth || img.width || b.w;
    const ih = img.naturalHeight || img.height || b.h;
    const sc = Math.max(b.w / iw, b.h / ih);
    const dw = iw * sc, dh = ih * sc;
    const dx = b.x + (b.w - dw) / 2;
    const dy = b.y + (b.h - dh) / 2;
    pushUndo('Preencher quadrinho');
    layer.ctx.clearRect(0, 0, state.w, state.h);
    layer.ctx.drawImage(img, dx, dy, dw, dh);
    renderAll();
  }

  window.edOpenComicTemplateCreator = async function () {
    let pw = 768, ph = 1152;
    try {
      const d = await fetch('/api/comic/layouts').then(r => r.json());
      if (d?.page?.width && d?.page?.height) { pw = d.page.width; ph = d.page.height; }
    } catch (e) { }
    const edBtn = document.querySelector('.tab-btn[data-tab="editors"]');
    if (edBtn && window.switchTab) switchTab('editors', edBtn);
    if (window.switchEditorTab) switchEditorTab('image');
    edInitOnce();
    edNewCanvas(pw, ph);
    const l = state.layers[0];
    if (l) {
      l.name = 'Modelo P&B';
      l.ctx.fillStyle = '#ffffff';
      l.ctx.fillRect(0, 0, pw, ph);
    }
    state.color = '#000000';
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('Desenhe as bordas pretas no fundo branco e clique em "📐 Salvar Modelo P&B" para importar!');
  };

  window.edSaveAsComicLayout = async function () {
    const name = prompt('Nome do novo Modelo de Página (P&B):', 'Meu Modelo');
    if (!name || !name.trim()) return;
    const flat = flattenToCanvas();
    const white = document.createElement('canvas');
    white.width = flat.width; white.height = flat.height;
    const wctx = white.getContext('2d');
    wctx.fillStyle = '#ffffff';
    wctx.fillRect(0, 0, white.width, white.height);
    wctx.drawImage(flat, 0, 0);
    const dataUrl = white.toDataURL('image/png');
    try {
      const d = await fetch('/api/comic/layouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import', name: name.trim(), data_url: dataUrl })
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Falha ao importar modelo');
      if (window.loadLayouts) await loadLayouts(true, d.layout.id);
      if (window.setStatus) setStatus(d.message || 'Modelo P&B importado!');
      alert(d.message || 'Modelo P&B importado com sucesso!');
    } catch (e) {
      alert('Erro ao salvar Modelo P&B: ' + e.message);
    }
  };

  window.edOpenImportLayoutModal = async function () {
    const ov = $('ed-comic-modal'), grid = $('ed-comic-grid');
    if (!ov || !grid) return;
    ov.style.display = 'flex';
    grid.innerHTML = '<span class="ref-name">Carregando modelos...</span>';
    try {
      const data = await fetch('/api/comic/layouts').then(r => r.json());
      grid.innerHTML = '';
      (data.layouts || []).forEach(lay => {
        const card = document.createElement('button');
        card.className = 'mini-btn';
        card.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px';
        const cv = document.createElement('canvas');
        cv.width = 64; cv.height = 96;
        const g = cv.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 96);
        const k = 64 / data.page.width;
        (lay.panels || []).forEach(p => {
          g.beginPath();
          p.poly.forEach(([x, y], i) => i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k));
          g.closePath(); g.fillStyle = '#d6e4f5'; g.fill(); g.strokeStyle = '#000'; g.stroke();
        });
        const lbl = document.createElement('span');
        lbl.style.fontSize = '11px';
        lbl.textContent = `${lay.name} (${lay.count})`;
        card.append(cv, lbl);
        card.onclick = () => {
          ov.style.display = 'none';
          importLayoutAsLayers(lay, data.page);
        };
        grid.appendChild(card);
      });
    } catch (e) {
      grid.innerHTML = `<span class="ref-name">Erro: ${e.message}</span>`;
    }
  };

  function importLayoutAsLayers(lay, page) {
    edInitOnce();
    const doResize = !!$('ed-comic-resize')?.checked;
    if (doResize && page?.width && page?.height) {
      state.w = page.width; state.h = page.height;
      if ($('ed-w')) $('ed-w').value = state.w;
      if ($('ed-h')) $('ed-h').value = state.h;
    }
    const sx = state.w / (page?.width || state.w);
    const sy = state.h / (page?.height || state.h);
    const bg = createLayer('Fundo Página', state.w, state.h);
    bg.ctx.fillStyle = '#ffffff';
    bg.ctx.fillRect(0, 0, state.w, state.h);
    const newLayers = [bg];
    (lay.panels || []).forEach((p, idx) => {
      const l = createLayer(`Quadrinho ${idx + 1}`, state.w, state.h);
      l.panelPoly = (p.poly || []).map(([x, y]) => [Math.round(x * sx), Math.round(y * sy)]);
      l.panelOverflow = false;
      l.panelHiddenFrame = false;
      newLayers.push(l);
    });
    state.layers = newLayers;
    state.activeLayer = newLayers.length > 1 ? 1 : 0;
    state.undoStack.length = 0; state.redoStack.length = 0;
    if (($('ed-color')?.value || '').toLowerCase() === '#ffffff') {
      $('ed-color').value = '#000000';
      edSyncHexFromColor();
    }
    renderLayersList();
    edFitView();
    if (window.setStatus) setStatus(`Modelo "${lay.name}" importado em ${lay.count} camadas de quadrinhos.`);
  }

  let _panelTargetIdx = -1;
  let _panelGalCache = [];
  window.edOpenPanelGallery = async function (layerIdx) {
    _panelTargetIdx = layerIdx;
    const ov = $('ed-panel-gal-modal'), grid = $('ed-panel-gal-grid');
    if (!ov || !grid) return;
    ov.style.display = 'flex';
    grid.innerHTML = '<span class="ref-name">Carregando imagens da galeria...</span>';
    try {
      const d = await fetch('/api/images').then(r => r.json());
      _panelGalCache = d.images || [];
      window.edRenderPanelGallery();
    } catch (e) {
      grid.innerHTML = `<span class="ref-name">Erro: ${e.message}</span>`;
    }
  };

  window.edRenderPanelGallery = function () {
    const grid = $('ed-panel-gal-grid');
    if (!grid) return;
    const projUid = $('img-project-select')?.value || '';
    const onlyProj = !!$('ed-panel-gal-proj-only')?.checked;
    let imgs = _panelGalCache;
    if (onlyProj && projUid) imgs = imgs.filter(im => (im.universe_id || '') === projUid);
    grid.innerHTML = '';
    if (!imgs.length) { grid.innerHTML = '<span class="ref-name">Nenhuma imagem encontrada. Use "📂 Do PC" acima ou desmarque "Só do projeto".</span>'; return; }
    imgs.forEach(item => {
      const card = document.createElement('button');
      card.className = 'mini-btn';
      card.style.cssText = 'display:flex;flex-direction:column;gap:4px;padding:4px';
      const imEl = document.createElement('img');
      imEl.src = item.url || ('/imagens/' + encodeURIComponent(item.file_name));
      imEl.style.cssText = 'width:100%;height:96px;object-fit:cover;border-radius:4px';
      const nm = document.createElement('span');
      nm.style.cssText = 'font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%';
      nm.textContent = item.label || item.file_name;
      card.append(imEl, nm);
      card.onclick = () => {
        $('ed-panel-gal-modal').style.display = 'none';
        const layer = state.layers[_panelTargetIdx];
        if (!layer) return;
        const loader = new Image();
        loader.onload = () => drawImageCoverIntoPanel(layer, loader);
        loader.src = imEl.src;
      };
      grid.appendChild(card);
    });
  };

  window.edFillPanelFromFile = function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const layer = state.layers[_panelTargetIdx];
    if (!layer) return;
    const reader = new FileReader();
    reader.onload = () => {
      const loader = new Image();
      loader.onload = () => {
        drawImageCoverIntoPanel(layer, loader);
        if ($('ed-panel-gal-modal')) $('ed-panel-gal-modal').style.display = 'none';
      };
      loader.src = reader.result;
    };
    reader.readAsDataURL(file);
    input.value = '';
  };

  function u8ToBase64(u8) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function layerRgbaForExport(l) {
    const rp = resolveLayerProps(l);
    // Se o quadrinho nao for vazavel (!panelOverflow), faz crop fisico nos pixels fora da moldura!
    if (rp.panelPoly && !rp.panelOverflow) {
      const tmp = document.createElement('canvas');
      tmp.width = state.w; tmp.height = state.h;
      const tctx = tmp.getContext('2d');
      tctx.save();
      tctx.beginPath();
      rp.panelPoly.forEach(([px, py], k) => { if (k === 0) tctx.moveTo(px, py); else tctx.lineTo(px, py); });
      tctx.closePath();
      tctx.clip();
      tctx.drawImage(l.canvas, 0, 0);
      tctx.restore();
      if (!rp.panelHiddenFrame && !l.groupId) {
        tctx.save();
        tctx.beginPath();
        rp.panelPoly.forEach(([px, py], k) => { if (k === 0) tctx.moveTo(px, py); else tctx.lineTo(px, py); });
        tctx.closePath();
        tctx.strokeStyle = '#000000';
        tctx.lineWidth = 2;
        tctx.stroke();
        tctx.restore();
      }
      return u8ToBase64(tctx.getImageData(0, 0, state.w, state.h).data);
    }
    return u8ToBase64(l.ctx.getImageData(0, 0, state.w, state.h).data);
  }

  function buildPsdLayersPayload() {
    const out = [];
    const emitted = new Set();
    state.layers.forEach(l => {
      if (emitted.has(l.id) || resolveLayerProps(l).isRef) return;
      if (l.isGroup) {
        out.push({ name: '</Group>', opacity: 1, visible: true, blend: 'source-over', section_type: 3, rgba_b64: '' });
        state.layers.forEach(ch => {
          if (ch.groupId === l.id && !ch.isGroup && !resolveLayerProps(ch).isRef) {
            emitted.add(ch.id);
            out.push({ name: ch.name, opacity: ch.opacity, visible: !!ch.visible, blend: ch.blend || 'source-over', rgba_b64: layerRgbaForExport(ch) });
          }
        });
        out.push({ name: l.name, opacity: l.opacity, visible: !!l.visible, blend: l.blend || 'source-over', section_type: l.collapsed ? 2 : 1, rgba_b64: '' });
        emitted.add(l.id);
      } else if (!findGroup(l.groupId)) {
        emitted.add(l.id);
        out.push({ name: l.name, opacity: l.opacity, visible: !!l.visible, blend: l.blend || 'source-over', rgba_b64: layerRgbaForExport(l) });
      }
    });
    return out;
  }

  window.edExportPsd = async function (baseName, dest) {
    if (window.showLoading) showLoading('Exportando .PSD com camadas e pastas...', 40, (baseName || state.sourceName || 'pagina') + '.psd');
    try {
      const flat = flattenToCanvas();
      const mergedB64 = u8ToBase64(flat.getContext('2d').getImageData(0, 0, state.w, state.h).data);
      const layersPayload = buildPsdLayersPayload();
      const r = await fetch('/api/editor/export-psd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ width: state.w, height: state.h, name: baseName || state.sourceName || 'pagina', merged_rgba_b64: mergedB64, layers: layersPayload })
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      const fn = (baseName || state.sourceName || 'pagina').replace(/\.[a-z0-9]+$/i, '') + '.psd';
      await saveBlobWithDest(blob, fn, 'psd', dest || 'browser', 'PSD exportado com camadas e recorte aplicado!');
    } catch (e) {
      alert('Erro ao exportar PSD: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  window.edExportPdf = async function (baseName, dest) {
    if (window.showLoading) showLoading('Exportando página como .PDF...', 40, (baseName || state.sourceName || 'pagina') + '.pdf');
    try {
      const flat = flattenToCanvas();
      const mergedB64 = u8ToBase64(flat.getContext('2d').getImageData(0, 0, state.w, state.h).data);
      const r = await fetch('/api/editor/export-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ width: state.w, height: state.h, name: baseName || state.sourceName || 'pagina', merged_rgba_b64: mergedB64 })
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      const fn = (baseName || state.sourceName || 'pagina').replace(/\.[a-z0-9]+$/i, '') + '.pdf';
      await saveBlobWithDest(blob, fn, 'pdf', dest || 'browser', 'Página exportada em .PDF!');
    } catch (e) {
      alert('Erro ao exportar PDF: ' + e.message);
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  window.edOpenPanelAi = function (layerIdx) {
    _panelTargetIdx = layerIdx;
    const ov = $('ed-panel-ai-modal');
    if (!ov) return;
    const layer = state.layers[layerIdx];
    if ($('ed-panel-ai-title')) $('ed-panel-ai-title').textContent = `✨ Gerar Imagem — ${layer?.name || 'Quadrinho'}`;
    if ($('ed-panel-ai-msg')) $('ed-panel-ai-msg').textContent = '';
    ov.style.display = 'flex';
  };

  window.edRunPanelAiFill = async function () {
    const promptTxt = ($('ed-panel-ai-prompt')?.value || '').trim();
    const layer = state.layers[_panelTargetIdx];
    if (!promptTxt || !layer) return;
    const btn = $('ed-panel-ai-go'), msg = $('ed-panel-ai-msg');
    if (btn) btn.disabled = true;
    if (msg) msg.textContent = 'Gerando imagem com IA...';
    try {
      const b = layer.panelPoly ? polyBounds(layer.panelPoly) : { w: 512, h: 512 };
      const r = await fetch('/api/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptTxt,
          model: 'auto',
          width: Math.max(256, Math.min(1024, Math.round(b.w / 64) * 64 || 512)),
          height: Math.max(256, Math.min(1024, Math.round(b.h / 64) * 64 || 512)),
          universe_id: $('img-project-select')?.value || ''
        })
      }).then(res => res.json());
      if (!r.ok) throw new Error(r.message || 'Falha na geração');
      const url = r.url || (r.file_name ? ('/imagens/' + encodeURIComponent(r.file_name)) : '') || r.data_url;
      if (!url) throw new Error('Nenhuma imagem retornada');
      const loader = new Image();
      loader.onload = () => {
        drawImageCoverIntoPanel(layer, loader);
        if ($('ed-panel-ai-modal')) $('ed-panel-ai-modal').style.display = 'none';
      };
      loader.src = url;
    } catch (e) {
      if (msg) msg.textContent = 'Erro: ' + e.message;
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  function snapToEdge(px, py, radius) {
    const l = curLayer();
    if (!l || l.isGroup) return { x: px, y: py };
    const r = radius || 4;
    const x0 = Math.max(1, px - r), y0 = Math.max(1, py - r);
    const x1 = Math.min(state.w - 2, px + r), y1 = Math.min(state.h - 2, py + r);
    if (x1 <= x0 || y1 <= y0) return { x: px, y: py };
    const gw = x1 - x0 + 3, gh = y1 - y0 + 3;
    const data = l.ctx.getImageData(x0 - 1, y0 - 1, gw, gh).data;
    const edgeSample = (ix, iy) => {
      const o = ((iy - (y0 - 1)) * gw + (ix - (x0 - 1))) * 4;
      const a = data[o + 3];
      return [(data[o] + data[o + 1] + data[o + 2]) * (a / 255), a];
    };
    let bestX = px, bestY = py, bestG = 24;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [lx1, ax1] = edgeSample(x + 1, y), [lx0, ax0] = edgeSample(x - 1, y);
        const [ly1, ay1] = edgeSample(x, y + 1), [ly0, ay0] = edgeSample(x, y - 1);
        const g = Math.abs(lx1 - lx0) + Math.abs(ly1 - ly0) + (Math.abs(ax1 - ax0) + Math.abs(ay1 - ay0)) * 1.5;
        const distPen = Math.hypot(x - px, y - py) * 6;
        if (g - distPen > bestG) { bestG = g - distPen; bestX = x; bestY = y; }
      }
    }
    return { x: bestX, y: bestY };
  }

  function pointInPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function getSelectionBounds() {
    if (state.selInverted && (state.selection || (state.polySelection && state.polySelection.length >= 3))) {
      return { x: 0, y: 0, w: state.w, h: state.h, poly: null, inverted: true };
    }
    if (state.polySelection && state.polySelection.length >= 3) {
      let minX = state.w, minY = state.h, maxX = 0, maxY = 0;
      state.polySelection.forEach(p => {
        if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
      });
      minX = Math.max(0, Math.floor(minX)); minY = Math.max(0, Math.floor(minY));
      maxX = Math.min(state.w - 1, Math.ceil(maxX)); maxY = Math.min(state.h - 1, Math.ceil(maxY));
      return { x: minX, y: minY, w: Math.max(1, maxX - minX + 1), h: Math.max(1, maxY - minY + 1), poly: state.polySelection };
    }
    if (state.selection && state.selection.w > 0 && state.selection.h > 0) {
      return { ...state.selection, poly: null };
    }
    return null;
  }

  window.edCleanSelectionBg = function () {
    const l = curLayer();
    const sb = getSelectionBounds();
    if (!l || l.isGroup || !sb) {
      alert('Selecione primeiro o trecho (com ⬚ Seleção ou 🧲 Laço Magnético) na camada desejada.');
      return;
    }
    pushUndo();
    const imgData = l.ctx.getImageData(sb.x, sb.y, sb.w, sb.h);
    const d = imgData.data;
    const w = sb.w, h = sb.h;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (sb.inverted ? isPointInSelection(sb.x + x + 0.5, sb.y + y + 0.5) : (!sb.poly || pointInPoly(sb.x + x + 0.5, sb.y + y + 0.5, sb.poly))) {
          mask[y * w + x] = 1;
        }
      }
    }
    const tol = Math.max(4, Number(state.tol || 24));
    const visited = new Uint8Array(w * h);
    const queue = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (!mask[idx]) continue;
        const isEdge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[idx - 1] || !mask[idx + 1] || !mask[idx - w] || !mask[idx + w];
        if (isEdge && d[idx * 4 + 3] > 0) {
          visited[idx] = 1;
          queue.push(idx);
        }
      }
    }
    let head = 0;
    while (head < queue.length) {
      const idx = queue[head++];
      const o = idx * 4;
      const r0 = d[o], g0 = d[o + 1], b0 = d[o + 2];
      d[o + 3] = 0;
      const x = idx % w, y = (idx / w) | 0;
      const nbrs = [];
      if (x > 0) nbrs.push(idx - 1);
      if (x + 1 < w) nbrs.push(idx + 1);
      if (y > 0) nbrs.push(idx - w);
      if (y + 1 < h) nbrs.push(idx + w);
      for (let k = 0; k < nbrs.length; k++) {
        const ni = nbrs[k];
        if (!mask[ni] || visited[ni]) continue;
        const no = ni * 4;
        if (d[no + 3] === 0) { visited[ni] = 1; continue; }
        const dist = Math.abs(d[no] - r0) + Math.abs(d[no + 1] - g0) + Math.abs(d[no + 2] - b0);
        if (dist <= tol * 3) {
          visited[ni] = 1;
          queue.push(ni);
        }
      }
    }
    l.ctx.putImageData(imgData, sb.x, sb.y);
    renderAll();
    if (window.setStatus) setStatus('Fundo do trecho selecionado limpo!');
  };

  window.edAiCleanSelection = async function () {
    const l = curLayer();
    const sb = getSelectionBounds();
    if (!l || l.isGroup || !sb) {
      alert('Selecione primeiro o trecho (com ⬚ Seleção ou 🧲 Laço Magnético).');
      return;
    }
    const crop = document.createElement('canvas');
    crop.width = sb.w; crop.height = sb.h;
    const cctx = crop.getContext('2d');
    if (sb.poly) {
      cctx.beginPath();
      sb.poly.forEach((p, k) => { if (k === 0) cctx.moveTo(p.x - sb.x, p.y - sb.y); else cctx.lineTo(p.x - sb.x, p.y - sb.y); });
      cctx.closePath();
      cctx.clip();
    }
    cctx.drawImage(l.canvas, sb.x, sb.y, sb.w, sb.h, 0, 0, sb.w, sb.h);
    if (window.showLoading) showLoading('Limpando fundo do trecho selecionado...', 45, `${sb.w}×${sb.h}px`);
    try {
      const d = await fetch('/api/editor/ai-clean-selection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_url: crop.toDataURL('image/png') })
      }).then(r => r.json());
      if (d.ok && d.data_url) {
        const im = new Image();
        im.onload = () => {
          pushUndo();
          l.ctx.save();
          if (sb.poly) {
            l.ctx.beginPath();
            sb.poly.forEach((p, k) => { if (k === 0) l.ctx.moveTo(p.x, p.y); else l.ctx.lineTo(p.x, p.y); });
            l.ctx.closePath();
            l.ctx.clip();
          }
          l.ctx.clearRect(sb.x, sb.y, sb.w, sb.h);
          l.ctx.drawImage(im, sb.x, sb.y, sb.w, sb.h);
          l.ctx.restore();
          renderAll();
          if (window.setStatus) setStatus('Trecho limpo com assistente de IA (' + (d.engine || 'IA') + ')!');
        };
        im.src = d.data_url;
      } else {
        window.edCleanSelectionBg();
        if (window.setStatus && d.message) setStatus(d.message);
      }
    } catch (e) {
      window.edCleanSelectionBg();
    } finally {
      if (window.hideLoading) hideLoading();
    }
  };

  let _lastVecSvg = '';
  window.edToggleVecMode = function () {
    const m = $('ed-vec-mode')?.value || 'bw';
    if ($('ed-vec-thr-wrap')) $('ed-vec-thr-wrap').style.display = m === 'bw' ? '' : 'none';
    if ($('ed-vec-col-wrap')) $('ed-vec-col-wrap').style.display = m === 'color' ? '' : 'none';
  };

  window.edOpenVectorizeModal = function () {
    const ov = $('ed-vec-modal');
    if (!ov) return;
    ov.style.display = 'flex';
    window.edToggleVecMode();
    window.edRunVectorize();
  };

  window.edRunVectorize = async function () {
    const prev = $('ed-vec-preview'), info = $('ed-vec-info'), dl = $('ed-vec-dl');
    if (prev) prev.innerHTML = '<span style="color:#333">Vetorizando...</span>';
    if (dl) dl.disabled = true;
    try {
      const flat = flattenToCanvas();
      const rgbaB64 = u8ToBase64(flat.getContext('2d').getImageData(0, 0, state.w, state.h).data);
      const d = await fetch('/api/editor/vectorize-svg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          width: state.w,
          height: state.h,
          rgba_b64: rgbaB64,
          mode: $('ed-vec-mode')?.value || 'bw',
          threshold: parseInt($('ed-vec-thr')?.value, 10) || 140,
          max_colors: parseInt($('ed-vec-cols')?.value, 10) || 8,
          smoothness: parseFloat($('ed-vec-smooth')?.value) || 1.4
        })
      }).then(r => r.json());
      if (!d.ok) throw new Error(d.message || 'Erro ao vetorizar');
      _lastVecSvg = d.svg || '';
      if (prev) {
        prev.innerHTML = _lastVecSvg;
        const svgEl = prev.querySelector('svg');
        if (svgEl) { svgEl.style.maxWidth = '100%'; svgEl.style.maxHeight = '48vh'; svgEl.style.height = 'auto'; }
      }
      if (info) info.textContent = `Motor: ${d.engine} | Caminhos vetoriais: ${d.paths}`;
      if (dl) dl.disabled = !_lastVecSvg;
    } catch (e) {
      if (prev) prev.innerHTML = `<span style="color:#c62828">Erro: ${e.message}</span>`;
    }
  };

  window.edDownloadSvg = function () {
    if (!_lastVecSvg) return;
    const blob = new Blob([_lastVecSvg], { type: 'image/svg+xml;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (state.sourceName || 'arte-final').replace(/\.[a-z0-9]+$/i, '') + '.svg';
    a.click();
  };

  window.edToggleLayersPanel = function () {
    const p = $('ed-layers-panel');
    const b = $('ed-layers-collapse-btn');
    const ws = document.querySelector('.ed-workspace');
    if (!p) return;
    const col = p.classList.toggle('collapsed');
    if (ws) ws.classList.toggle('layers-collapsed', col);
    if (b) b.textContent = col ? '«' : '»';
    setTimeout(() => renderAll(), 20);
  };

  window.edInvertColors = function () {
    let targets = [curLayer()].filter(Boolean);
    if (!targets.length) return;
    if (state.layers.length > 1) {
      const choice = prompt(
        `Há ${state.layers.length} camadas no editor.\nDigite:\n1 = Inverter apenas a camada atual (${targets[0].name})\n2 = Inverter TODAS as camadas`,
        '1'
      );
      if (choice === null) return;
      if (String(choice).trim() === '2') targets = state.layers.slice();
    }
    const sel = state.selection || { x: 0, y: 0, w: state.w, h: state.h };
    if (sel.w <= 0 || sel.h <= 0) return;
    pushUndo();
    targets.forEach(l => {
      const imgData = l.ctx.getImageData(sel.x, sel.y, sel.w, sel.h);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        d[i] = 255 - d[i];
        d[i + 1] = 255 - d[i + 1];
        d[i + 2] = 255 - d[i + 2];
      }
      l.ctx.putImageData(imgData, sel.x, sel.y);
    });
    renderAll();
    if (window.setStatus) setStatus(`Cores invertidas (${targets.length > 1 ? 'todas as camadas' : targets[0].name}).`);
  };

  window.edSwitchRibbon = function (tab, btn) {
    document.querySelectorAll('.ed-rib-tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.ed-ribbon-pane').forEach(p => { p.style.display = 'none'; });
    if (btn) btn.classList.add('active');
    const pane = $('ed-rib-' + tab);
    if (pane) pane.style.display = 'flex';
  };

  let _kfReturnCb = null;
  window.edOpenFromKeyframe = function (dataUrl, label, cb) {
    _kfReturnCb = cb;
    if ($('ed-return-kf-btn')) $('ed-return-kf-btn').style.display = '';
    if ($('ed-return-kf-btn2')) $('ed-return-kf-btn2').style.display = '';
    if (window.switchEditorTab) switchEditorTab('image');
    loadImageUrlIntoEditor(dataUrl, label || 'Keyframe');
  };

  window.edReturnToKeyframe = function () {
    const flat = flattenToCanvas();
    const cb = _kfReturnCb;
    _kfReturnCb = null;
    if ($('ed-return-kf-btn')) $('ed-return-kf-btn').style.display = 'none';
    if ($('ed-return-kf-btn2')) $('ed-return-kf-btn2').style.display = 'none';
    if (window.switchEditorTab) switchEditorTab('video');
    if (cb) cb(flat);
  };

  window.edFlattenCanvas = flattenToCanvas;
  window.edLoadImageUrl = loadImageUrlIntoEditor;
  window.edRender = renderAll;

  function bindLayersResizer() {
    const res = $('ed-layers-resizer');
    const panel = $('ed-layers-panel');
    const ws = document.querySelector('.ed-workspace');
    if (!res || !panel || !ws) return;
    const saved = parseInt(localStorage.getItem('bt_ed_layers_w') || '', 10);
    if (saved >= 220) ws.style.setProperty('--ed-layers-w', Math.min(560, saved) + 'px');
    let drag = null;
    res.addEventListener('pointerdown', e => {
      if (panel.classList.contains('collapsed')) return;
      e.preventDefault();
      drag = { startX: e.clientX, startW: Math.max(220, panel.getBoundingClientRect().width) };
      res.classList.add('dragging');
      document.body.style.cursor = 'ew-resize';
    });
    window.addEventListener('pointermove', e => {
      if (!drag) return;
      const maxW = Math.max(260, Math.min(560, Math.round(window.innerWidth * 0.55)));
      const w = Math.max(220, Math.min(maxW, Math.round(drag.startW + (drag.startX - e.clientX))));
      ws.style.setProperty('--ed-layers-w', w + 'px');
    });
    window.addEventListener('pointerup', () => {
      if (!drag) return;
      drag = null;
      res.classList.remove('dragging');
      document.body.style.cursor = '';
      const cur = parseInt(ws.style.getPropertyValue('--ed-layers-w') || '220', 10);
      if (cur >= 220) localStorage.setItem('bt_ed_layers_w', String(cur));
    });
    res.addEventListener('dblclick', () => {
      ws.style.setProperty('--ed-layers-w', '220px');
      localStorage.removeItem('bt_ed_layers_w');
    });
  }

  window.edInitOnce = function () {
    if (state.inited) { renderAll(); return; }
    state.inited = true;
    buildPalette();
    bindShapeFlyout();
    bindEvents();
    bindLayersResizer();
    edNewCanvas(32, 32);
    edSetTool(state.tool || 'pencil');
  };

  // ---------------- Camadas de texto editáveis (T e Letreiros/Onomatopeias) ----------------
  const TEXT_SAFE_TOOLS = new Set(['text', 'pan', 'eyedropper', 'select', 'lasso', 'lasso_free']);

  // Redesenha a camada a partir do texto guardado (centro em textData.cx/cy).
  function renderTextLayer(l) {
    if (!l || !l.textData || !window.BtTextArt) return;
    const r = window.BtTextArt.render(l.textData);
    l.ctx.clearRect(0, 0, l.canvas.width, l.canvas.height);
    const x = Math.round(l.textData.cx - r.w / 2), y = Math.round(l.textData.cy - r.h / 2);
    l.ctx.drawImage(r.canvas, x, y);
    l.textBox = { x, y, w: r.w, h: r.h };
  }
  function computeTextBox(l) {
    if (!l.textData || !window.BtTextArt) return;
    const r = window.BtTextArt.render(l.textData);
    l.textBox = { x: Math.round(l.textData.cx - r.w / 2), y: Math.round(l.textData.cy - r.h / 2), w: r.w, h: r.h };
  }
  window.edRenderTextLayer = renderTextLayer;
  window.addEventListener('bt-fonts-loaded', e => {
    const fam = e.detail && e.detail.family;
    let any = false;
    state.layers.forEach(l => { if (l.textData && l.textData.font === fam) { renderTextLayer(l); any = true; } });
    if (any) renderAll();
  });

  function layerNameFromText(td) {
    const t = String(td.text || '').replace(/\s+/g, ' ').trim();
    return (t.length > 22 ? t.slice(0, 22) + '…' : t) || 'Texto';
  }

  // Cria (sem camada) ou atualiza (com camada) e mantém tudo editável.
  function applyTextData(td, layer, anchorTopLeft) {
    if (!window.BtTextArt) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return null; }
    pushUndo();
    let l = layer;
    if (!l) {
      l = createLayer(layerNameFromText(td), state.w, state.h);
      state.layers.splice(state.activeLayer + 1, 0, l);
      state.activeLayer += 1;
    } else if (l.textData && l.name === layerNameFromText(l.textData)) {
      l.name = layerNameFromText(td); // o nome acompanha o texto, a não ser que o usuário tenha renomeado
    }
    l.textData = td;
    if (anchorTopLeft) { // ferramenta T: o clique marca o canto superior esquerdo
      const r = window.BtTextArt.render(td);
      td.cx = Math.round(anchorTopLeft.x + r.w / 2);
      td.cy = Math.round(anchorTopLeft.y + r.h / 2);
    }
    renderTextLayer(l);
    renderLayersList();
    renderAll();
    return l;
  }

  function fillTextOverlay(td) {
    const d = td || {};
    if ($('ed-txt-val')) $('ed-txt-val').value = td ? (d.text || '') : '';
    if (td) {
      const sel = $('ed-txt-font');
      if (sel) {
        if (![...sel.options].some(o => o.value === d.font)) sel.add(new Option(d.font, d.font));
        sel.value = d.font || 'Arial';
      }
      if ($('ed-txt-size')) $('ed-txt-size').value = d.size || 18;
      if ($('ed-txt-bold')) $('ed-txt-bold').checked = !!d.bold;
      if ($('ed-txt-italic')) $('ed-txt-italic').checked = !!d.italic;
      if ($('ed-txt-color')) $('ed-txt-color').value = d.color || '#ffffff';
    }
    const title = $('ed-txt-title');
    if (title) title.textContent = td ? '🔤 Editar Texto (camada editável)' : '🔤 Inserir Texto (nova camada editável)';
    const btn = $('ed-txt-apply');
    if (btn) btn.textContent = td ? '✔ Atualizar Texto' : '✔ Criar Camada de Texto';
  }

  window.edCommitTextTool = function () {
    const ov = $('ed-text-overlay');
    const txt = $('ed-txt-val')?.value || '';
    if (ov) ov.style.display = 'none';
    const editing = state.editingTextLayer && state.layers.includes(state.editingTextLayer) ? state.editingTextLayer : null;
    state.editingTextLayer = null;
    if (!txt.trim()) return;
    const base = editing ? JSON.parse(JSON.stringify(editing.textData)) : window.BtTextArt ? window.BtTextArt.defaults('text', state.w, state.h) : {};
    Object.assign(base, {
      text: txt,
      font: $('ed-txt-font')?.value || 'Arial',
      size: Math.max(4, Math.min(600, parseInt($('ed-txt-size')?.value, 10) || 18)),
      bold: !!$('ed-txt-bold')?.checked,
      italic: !!$('ed-txt-italic')?.checked,
      color: $('ed-txt-color')?.value || $('ed-color')?.value || '#ffffff',
    });
    if (!editing) { base.align = 'left'; base.crisp = state.w <= 128 && state.h <= 128; }
    const pt = state.pendingTextPt || { x: Math.round(state.w * 0.1), y: Math.round(state.h * 0.5) };
    const l = applyTextData(base, editing, editing ? null : pt);
    if (l && window.setStatus) setStatus(editing ? '✏ Texto atualizado (continua editável).' : '🅣 Camada de texto criada — arraste com T para mover, duplo clique para editar.');
  };

  // Abre o editor certo para a camada de texto ativa
  window.edEditTextLayer = function () {
    const l = curLayer();
    if (!l || !l.textData) return;
    renderLayersList();
    if (l.textData.kind === 'wordart') { window.edOpenWordArt(l); return; }
    openImgTextDialog(l, null);
  };

  // Janela da ferramenta T (compartilhada com a Animação): cria ou edita a camada de texto
  function openImgTextDialog(layer, pt) {
    const TA = window.BtTextArt;
    if (!TA || !TA.openTextDialog) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    const editing = layer && layer.textData ? layer : null;
    const td = editing ? JSON.parse(JSON.stringify(editing.textData)) : TA.defaults('text', state.w, state.h);
    if (!editing) {
      td.text = '';
      td.align = 'left';
      td.crisp = state.w <= 128 && state.h <= 128;
      td.color = $('ed-color')?.value || '#ffffff';
    }
    TA.openTextDialog({
      td, editing: !!editing,
      onApply: res => {
        const l = applyTextData(res, editing, editing ? null : (pt || { x: Math.round(state.w * 0.1), y: Math.round(state.h * 0.5) }));
        if (l && window.setStatus) setStatus(editing ? '✏ Texto atualizado (continua editável).' : '🅣 Camada de texto criada — arraste com T para mover, duplo clique para editar.');
      },
      onWordArt: res => window.edOpenWordArt(editing, res.text, editing ? null : pt),
    });
  }

  // Texto comum -> letreiro: leva o texto da janela T para o editor de onomatopeias
  window.edTextToWordArt = function () {
    const ov = $('ed-text-overlay');
    if (ov) ov.style.display = 'none';
    const editing = state.editingTextLayer && state.layers.includes(state.editingTextLayer) ? state.editingTextLayer : null;
    state.editingTextLayer = null;
    if (editing) {
      window.edOpenWordArt(editing, $('ed-txt-val')?.value || ''); // mantém a posição; ganha o estilo de letreiro
    } else {
      window.edOpenWordArt(null, $('ed-txt-val')?.value || '', state.pendingTextPt);
    }
  };

  window.edRasterizeTextLayer = function () {
    const l = curLayer();
    if (!l || !l.textData) { if (window.setStatus) setStatus('A camada ativa não é de texto.'); return; }
    pushUndo();
    delete l.textData;
    delete l.textBox;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(`🖼 "${l.name}" convertida em imagem (agora pode pintar/apagar; Ctrl+Z desfaz).`);
  };

  // ---------------- Editor de Onomatopeias / Letreiros (estilo WordArt) ----------------
  window.edOpenWordArt = function (layer, initialText, atPoint) {
    const TA = window.BtTextArt;
    if (!TA) { alert('ui/text_art.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    window.edInitOnce();
    const editing = layer && layer.textData ? layer : null;
    const td = editing ? JSON.parse(JSON.stringify(editing.textData)) : TA.defaults('wordart', state.w, state.h);
    if (editing) { // camada T virando letreiro: completa os campos que o texto simples não tem
      const d = TA.defaults('wordart', state.w, state.h);
      for (const k of Object.keys(d)) if (td[k] === undefined) td[k] = d[k];
    }
    td.kind = 'wordart';
    if (initialText && initialText.trim()) td.text = initialText;
    TA.openWordArtEditor({
      td, editing: !!editing,
      onApply: res => {
        if (!editing) {
          if (atPoint) { res.cx = atPoint.x; res.cy = atPoint.y; } else { res.cx = Math.round(state.w / 2); res.cy = Math.round(state.h / 2); }
        }
        const l = applyTextData(res, editing, null);
        if (l && window.setStatus) setStatus(editing ? '💥 Letreiro atualizado (continua editável).' : '💥 Letreiro criado como camada editável — arraste com T para mover, duplo clique para editar.');
      },
    });
  };

  window.edFlip = function (axis) {
    const l = requireVisibleLayer();
    if (!l || l.isGroup || l.isGuide3D) return;
    pushUndo();
    const tmp = document.createElement('canvas');
    tmp.width = state.w;
    tmp.height = state.h;
    const tctx = tmp.getContext('2d');
    tctx.save();
    if (axis === 'h') {
      tctx.translate(state.w, 0);
      tctx.scale(-1, 1);
    } else {
      tctx.translate(0, state.h);
      tctx.scale(1, -1);
    }
    tctx.drawImage(l.canvas, 0, 0);
    tctx.restore();
    l.ctx.clearRect(0, 0, state.w, state.h);
    l.ctx.drawImage(tmp, 0, 0);
    renderLayersList();
    renderAll();
  };

  window.edRotate90 = function (dir) {
    pushUndo();
    const nw = state.h;
    const nh = state.w;
    state.layers.forEach(l => {
      if (l.isGroup) return;
      const nl = createLayer(l.name, nw, nh);
      nl.ctx.save();
      if ((dir || 1) >= 0) {
        nl.ctx.translate(nw, 0);
        nl.ctx.rotate(Math.PI / 2);
      } else {
        nl.ctx.translate(0, nh);
        nl.ctx.rotate(-Math.PI / 2);
      }
      nl.ctx.drawImage(l.canvas, 0, 0);
      nl.ctx.restore();
      l.canvas = nl.canvas;
      l.ctx = nl.ctx;
    });
    state.w = nw;
    state.h = nh;
    state.selection = null;
    if ($('ed-w')) $('ed-w').value = nw;
    if ($('ed-h')) $('ed-h').value = nh;
    renderLayersList();
    edFitView();
  };

  window.edCropToSelection = function () {
    const sel = state.selection;
    if (!sel || sel.w <= 0 || sel.h <= 0) {
      if (window.setStatus) setStatus('Faça uma seleção retangular primeiro para recortar.');
      return;
    }
    pushUndo();
    const nw = sel.w;
    const nh = sel.h;
    state.layers.forEach(l => {
      if (l.isGroup) return;
      const nl = createLayer(l.name, nw, nh);
      nl.ctx.drawImage(l.canvas, sel.x, sel.y, nw, nh, 0, 0, nw, nh);
      l.canvas = nl.canvas;
      l.ctx = nl.ctx;
    });
    state.w = nw;
    state.h = nh;
    state.selection = null;
    if ($('ed-w')) $('ed-w').value = nw;
    if ($('ed-h')) $('ed-h').value = nh;
    renderLayersList();
    edFitView();
    if (window.setStatus) setStatus(`Recortado para ${nw}×${nh}px.`);
  };

  window.edResetFiltersModal = function () {
    const defs = [['br', 100], ['ct', 100], ['sat', 100], ['hue', 0], ['blur', 0], ['shp', 0]];
    defs.forEach(([k, v]) => {
      if ($('ed-flt-' + k)) $('ed-flt-' + k).value = String(v);
      if ($('ed-flt-' + k + '-lbl')) $('ed-flt-' + k + '-lbl').textContent = String(v);
    });
  };

  window.edOpenFiltersModal = function () {
    const l = curLayer();
    if (!l || l.isGroup || l.isGuide3D) {
      if (window.setStatus) setStatus('Selecione uma camada de desenho para aplicar filtros.');
      return;
    }
    window.edResetFiltersModal();
    const ov = $('ed-filters-overlay');
    if (ov) ov.style.display = 'flex';
  };

  window.edApplyFilters = function () {
    const ov = $('ed-filters-overlay');
    if (ov) ov.style.display = 'none';
    const l = requireVisibleLayer();
    if (!l || l.isGroup || l.isGuide3D) return;
    const br = parseFloat($('ed-flt-br')?.value || '100');
    const ct = parseFloat($('ed-flt-ct')?.value || '100');
    const sat = parseFloat($('ed-flt-sat')?.value || '100');
    const hue = parseFloat($('ed-flt-hue')?.value || '0');
    const blur = parseFloat($('ed-flt-blur')?.value || '0');
    const shp = parseFloat($('ed-flt-shp')?.value || '0');
    pushUndo();
    const tmp = document.createElement('canvas');
    tmp.width = state.w;
    tmp.height = state.h;
    const tctx = tmp.getContext('2d');
    tctx.filter = `brightness(${br}%) contrast(${ct}%) saturate(${sat}%) hue-rotate(${hue}deg) blur(${blur}px)`;
    tctx.drawImage(l.canvas, 0, 0);
    tctx.filter = 'none';
    if (shp > 0) {
      const k = (shp / 100) * 0.9;
      const src = tctx.getImageData(0, 0, state.w, state.h);
      const dst = tctx.createImageData(state.w, state.h);
      const s = src.data, d = dst.data, w = state.w, h = state.h;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
            d[i] = s[i]; d[i + 1] = s[i + 1]; d[i + 2] = s[i + 2]; d[i + 3] = s[i + 3];
            continue;
          }
          const up = ((y - 1) * w + x) * 4, dn = ((y + 1) * w + x) * 4;
          const lf = (y * w + (x - 1)) * 4, rt = (y * w + (x + 1)) * 4;
          for (let c = 0; c < 3; c++) {
            const sharp = s[i + c] * (1 + 4 * k) - k * (s[up + c] + s[dn + c] + s[lf + c] + s[rt + c]);
            d[i + c] = Math.max(0, Math.min(255, Math.round(sharp)));
          }
          d[i + 3] = s[i + 3];
        }
      }
      tctx.putImageData(dst, 0, 0);
    }
    l.ctx.clearRect(0, 0, state.w, state.h);
    l.ctx.drawImage(tmp, 0, 0);
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('Filtros aplicados na camada.');
  };

  function isPointInPoly(pts, px, py) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function applySelectionClip(ctx, ox = 0, oy = 0) {
    ctx.beginPath();
    if (state.selInverted) ctx.rect(ox, oy, state.w, state.h);
    if (state.polySelection && state.polySelection.length >= 3) {
      state.polySelection.forEach((p, k) => {
        if (k === 0) ctx.moveTo(ox + p.x, oy + p.y); else ctx.lineTo(ox + p.x, oy + p.y);
      });
      ctx.closePath();
    } else if (state.selection && state.selection.w > 0 && state.selection.h > 0) {
      ctx.rect(ox + state.selection.x, oy + state.selection.y, state.selection.w, state.selection.h);
    }
    if (state.selInverted) ctx.clip('evenodd');
    else ctx.clip();
  }

  window.edInvertSelection = function () {
    if (!state.selection && (!state.polySelection || state.polySelection.length < 3)) {
      if (window.setStatus) setStatus('Faça uma seleção (⬚ ou 🧲 Laço) primeiro para inverter.');
      return;
    }
    state.selInverted = !state.selInverted;
    renderAll();
    if (window.setStatus) setStatus(state.selInverted ? 'Seleção invertida (área externa selecionada).' : 'Seleção normal restaurada.');
  };

  function isPointInSelection(px, py) {
    let inside = false;
    if (state.selection) {
      const s = state.selection;
      inside = px >= s.x && px < s.x + s.w && py >= s.y && py < s.y + s.h;
    } else if (state.polySelection && state.polySelection.length >= 3) {
      inside = isPointInPoly(state.polySelection, px, py);
    } else {
      return false;
    }
    return state.selInverted ? !inside : inside;
  }

  function extractSelectionRegion(allowFullLayer, keepSource) {
    const l = curLayer();
    if (!l || l.isGroup || l.isGuide3D) return null;
    if (state.selInverted && (state.selection || (state.polySelection && state.polySelection.length >= 3))) {
      const tmp = document.createElement('canvas');
      tmp.width = state.w; tmp.height = state.h;
      const tctx = tmp.getContext('2d');
      tctx.save();
      applySelectionClip(tctx);
      tctx.drawImage(l.canvas, 0, 0);
      tctx.restore();
      if (!keepSource) {
        l.ctx.save();
        applySelectionClip(l.ctx);
        l.ctx.clearRect(0, 0, state.w, state.h);
        l.ctx.restore();
      }
      return { canvas: tmp, bx: 0, by: 0, bw: state.w, bh: state.h };
    }
    let bx = 0, by = 0, bw = state.w, bh = state.h;
    if (state.selection && state.selection.w > 0 && state.selection.h > 0) {
      bx = state.selection.x; by = state.selection.y; bw = state.selection.w; bh = state.selection.h;
    } else if (state.polySelection && state.polySelection.length >= 3) {
      const xs = state.polySelection.map(p => p.x), ys = state.polySelection.map(p => p.y);
      bx = Math.max(0, Math.floor(Math.min(...xs)));
      by = Math.max(0, Math.floor(Math.min(...ys)));
      const ex = Math.min(state.w, Math.ceil(Math.max(...xs)) + 1);
      const ey = Math.min(state.h, Math.ceil(Math.max(...ys)) + 1);
      bw = Math.max(1, ex - bx); bh = Math.max(1, ey - by);
    } else if (!allowFullLayer) {
      return null;
    } else {
      const img = l.ctx.getImageData(0, 0, state.w, state.h).data;
      let minX = state.w, minY = state.h, maxX = -1, maxY = -1;
      for (let y = 0; y < state.h; y++) {
        for (let x = 0; x < state.w; x++) {
          if (img[(y * state.w + x) * 4 + 3] > 0) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX && maxY >= minY) {
        bx = minX; by = minY; bw = maxX - minX + 1; bh = maxY - minY + 1;
      }
    }
    const tmp = document.createElement('canvas');
    tmp.width = bw; tmp.height = bh;
    const tctx = tmp.getContext('2d');
    if (state.polySelection && state.polySelection.length >= 3) {
      tctx.save();
      tctx.beginPath();
      state.polySelection.forEach((p, k) => {
        if (k === 0) tctx.moveTo(p.x - bx, p.y - by); else tctx.lineTo(p.x - bx, p.y - by);
      });
      tctx.closePath();
      tctx.clip();
      tctx.drawImage(l.canvas, bx, by, bw, bh, 0, 0, bw, bh);
      tctx.restore();
      if (!keepSource) {
        l.ctx.save();
        l.ctx.beginPath();
        state.polySelection.forEach((p, k) => {
          if (k === 0) l.ctx.moveTo(p.x, p.y); else l.ctx.lineTo(p.x, p.y);
        });
        l.ctx.closePath();
        l.ctx.clip();
        l.ctx.clearRect(0, 0, state.w, state.h);
        l.ctx.restore();
      }
    } else {
      tctx.drawImage(l.canvas, bx, by, bw, bh, 0, 0, bw, bh);
      if (!keepSource) l.ctx.clearRect(bx, by, bw, bh);
    }
    return { canvas: tmp, bx, by, bw, bh };
  }

  function commitFloatingSel() {
    if (!state.floatingSel) return;
    const l = curLayer();
    if (l && !l.isGroup && !l.isGuide3D) {
      pushUndo();
      l.ctx.drawImage(state.floatingSel.canvas, state.floatingSel.x, state.floatingSel.y);
      renderLayersList();
    }
    state.floatingSel = null;
  }

  function startSelectionDrag(pt) {
    if (state.floatingSel) {
      state.selDrag = {
        startPt: pt,
        origX: state.floatingSel.x,
        origY: state.floatingSel.y,
        dx: 0,
        dy: 0,
        canvas: state.floatingSel.canvas,
        isFloating: true,
        origSel: state.selection ? { ...state.selection } : null,
        origPoly: null,
      };
      renderAll();
      return true;
    }
    pushUndo();
    const reg = extractSelectionRegion(false, false);
    if (!reg) return false;
    state.selDrag = {
      startPt: pt,
      origX: reg.bx,
      origY: reg.by,
      dx: 0,
      dy: 0,
      canvas: reg.canvas,
      origSel: state.selection ? { ...state.selection } : null,
      origPoly: state.polySelection ? state.polySelection.map(p => ({ ...p })) : null,
    };
    renderAll();
    return true;
  }

  function tfBoxToCorners(ft) {
    const cx = ft.x + ft.w / 2, cy = ft.y + ft.h / 2;
    const rad = ((ft.angle || 0) * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const rotPt = (lx, ly) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });
    const hw = ft.w / 2, hh = ft.h / 2;
    return [rotPt(-hw, -hh), rotPt(hw, -hh), rotPt(hw, hh), rotPt(-hw, hh)];
  }

  function drawTriAffine(ctx, src, sx0, sy0, sx1, sy1, sx2, sy2, dx0, dy0, dx1, dy1, dx2, dy2) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dx0, dy0); ctx.lineTo(dx1, dy1); ctx.lineTo(dx2, dy2);
    ctx.closePath();
    ctx.clip();
    const denom = (sx0 - sx2) * (sy1 - sy2) - (sx1 - sx2) * (sy0 - sy2);
    if (Math.abs(denom) > 1e-6) {
      const m11 = ((dx0 - dx2) * (sy1 - sy2) - (dx1 - dx2) * (sy0 - sy2)) / denom;
      const m12 = ((dx1 - dx2) * (sx0 - sx2) - (dx0 - dx2) * (sx1 - sx2)) / denom;
      const m21 = ((dy0 - dy2) * (sy1 - sy2) - (dy1 - dy2) * (sy0 - sy2)) / denom;
      const m22 = ((dy1 - dy2) * (sx0 - sx2) - (dy0 - dy2) * (sx1 - sx2)) / denom;
      const dx = dx2 - m11 * sx2 - m12 * sy2;
      const dy = dy2 - m21 * sx2 - m22 * sy2;
      ctx.transform(m11, m21, m12, m22, dx, dy);
      ctx.drawImage(src, 0, 0);
    }
    ctx.restore();
  }

  function drawWarpQuad(ctx, src, corners, gridN) {
    const N = gridN || 8;
    const sw = src.width, sh = src.height;
    const bilerp = (u, v) => {
      const x = (1 - u) * (1 - v) * corners[0].x + u * (1 - v) * corners[1].x + u * v * corners[2].x + (1 - u) * v * corners[3].x;
      const y = (1 - u) * (1 - v) * corners[0].y + u * (1 - v) * corners[1].y + u * v * corners[2].y + (1 - u) * v * corners[3].y;
      return { x, y };
    };
    for (let iy = 0; iy < N; iy++) {
      const v0 = iy / N, v1 = (iy + 1) / N;
      for (let ix = 0; ix < N; ix++) {
        const u0 = ix / N, u1 = (ix + 1) / N;
        const p00 = bilerp(u0, v0), p10 = bilerp(u1, v0), p11 = bilerp(u1, v1), p01 = bilerp(u0, v1);
        const sx0 = u0 * sw, sx1 = u1 * sw, sy0 = v0 * sh, sy1 = v1 * sh;
        drawTriAffine(ctx, src, sx0, sy0, sx1, sy0, sx1, sy1, p00.x, p00.y, p10.x, p10.y, p11.x, p11.y);
        drawTriAffine(ctx, src, sx0, sy0, sx1, sy1, sx0, sy1, p00.x, p00.y, p11.x, p11.y, p01.x, p01.y);
      }
    }
  }

  function renderFreeTransformPreview(ctx, ox, oy) {
    const ft = state.freeTransform;
    if (!ft) return;
    ctx.save();
    ctx.imageSmoothingEnabled = state.zoom < 4;
    if (ft.mode === 'distort') {
      const sc = ft.corners.map(c => ({ x: ox + c.x * state.zoom, y: oy + c.y * state.zoom }));
      drawWarpQuad(ctx, ft.canvas, sc, 8);
    } else {
      const cx = ox + (ft.x + ft.w / 2) * state.zoom;
      const cy = oy + (ft.y + ft.h / 2) * state.zoom;
      ctx.translate(cx, cy);
      ctx.rotate(((ft.angle || 0) * Math.PI) / 180);
      ctx.drawImage(ft.canvas, (-ft.w / 2) * state.zoom, (-ft.h / 2) * state.zoom, ft.w * state.zoom, ft.h * state.zoom);
    }
    ctx.restore();
  }

  function getFtHandles(ft, ox, oy) {
    if (ft.mode === 'distort') {
      return ft.corners.map((c, idx) => ({ id: 'c' + idx, sx: ox + c.x * state.zoom, sy: oy + c.y * state.zoom }));
    }
    const cs = tfBoxToCorners(ft).map(c => ({ x: ox + c.x * state.zoom, y: oy + c.y * state.zoom }));
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const tm = mid(cs[0], cs[1]);
    const rad = ((ft.angle || 0) * Math.PI) / 180;
    return [
      { id: 'tl', sx: cs[0].x, sy: cs[0].y },
      { id: 'tr', sx: cs[1].x, sy: cs[1].y },
      { id: 'br', sx: cs[2].x, sy: cs[2].y },
      { id: 'bl', sx: cs[3].x, sy: cs[3].y },
      { id: 't', sx: tm.x, sy: tm.y },
      { id: 'r', sx: mid(cs[1], cs[2]).x, sy: mid(cs[1], cs[2]).y },
      { id: 'b', sx: mid(cs[2], cs[3]).x, sy: mid(cs[2], cs[3]).y },
      { id: 'l', sx: mid(cs[3], cs[0]).x, sy: mid(cs[3], cs[0]).y },
      { id: 'rot', sx: tm.x + Math.sin(rad) * 24, sy: tm.y - Math.cos(rad) * 24 },
    ];
  }

  function renderFreeTransformHandles(ctx, ox, oy) {
    const ft = state.freeTransform;
    if (!ft) return;
    const cs = (ft.mode === 'distort' ? ft.corners : tfBoxToCorners(ft)).map(c => ({ x: ox + c.x * state.zoom, y: oy + c.y * state.zoom }));
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    cs.forEach((c, i) => { if (i === 0) ctx.moveTo(c.x, c.y); else ctx.lineTo(c.x, c.y); });
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    const hs = getFtHandles(ft, ox, oy);
    if (ft.mode === 'box') {
      const t = hs.find(h => h.id === 't'), r = hs.find(h => h.id === 'rot');
      if (t && r) { ctx.beginPath(); ctx.moveTo(t.sx, t.sy); ctx.lineTo(r.sx, r.sy); ctx.stroke(); }
    }
    hs.forEach(h => {
      ctx.fillStyle = h.id === 'rot' ? '#f59e0b' : (ft.mode === 'distort' ? '#38bdf8' : '#ffffff');
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (h.id === 'rot') ctx.arc(h.sx, h.sy, 6, 0, Math.PI * 2);
      else ctx.rect(h.sx - 5, h.sy - 5, 10, 10);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  function handleFreeTransformDown(pt) {
    const ft = state.freeTransform;
    if (!ft) return false;
    const ox = state.panX, oy = state.panY;
    const hs = getFtHandles(ft, ox, oy);
    const hit = hs.find(h => Math.hypot(pt.sx - h.sx, pt.sy - h.sy) <= 11);
    if (hit) {
      ft.drag = {
        handle: hit.id,
        startPt: pt,
        orig: { x: ft.x, y: ft.y, w: ft.w, h: ft.h, angle: ft.angle, corners: ft.corners.map(c => ({ ...c })) },
      };
      return true;
    }
    const poly = ft.mode === 'distort' ? ft.corners : tfBoxToCorners(ft);
    if (isPointInPoly(poly, pt.x, pt.y)) {
      ft.drag = {
        handle: 'move',
        startPt: pt,
        orig: { x: ft.x, y: ft.y, w: ft.w, h: ft.h, angle: ft.angle, corners: ft.corners.map(c => ({ ...c })) },
      };
      return true;
    }
    return false;
  }

  function handleFreeTransformMove(pt) {
    const ft = state.freeTransform;
    if (!ft || !ft.drag) return;
    const o = ft.drag.orig;
    const dx = pt.x - ft.drag.startPt.x;
    const dy = pt.y - ft.drag.startPt.y;
    const h = ft.drag.handle;
    if (h === 'move') {
      ft.x = o.x + dx; ft.y = o.y + dy;
      ft.corners = o.corners.map(c => ({ x: c.x + dx, y: c.y + dy }));
    } else if (ft.mode === 'distort' && h.startsWith('c')) {
      const idx = parseInt(h.slice(1), 10);
      ft.corners[idx] = { x: o.corners[idx].x + dx, y: o.corners[idx].y + dy };
    } else if (h === 'rot') {
      const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      ft.angle = Math.round((Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI + 90);
      if ($('ed-tf-angle')) $('ed-tf-angle').value = String(ft.angle);
      ft.corners = tfBoxToCorners(ft);
    } else {
      let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
      if (h.includes('l')) { nx = Math.min(o.x + o.w - 2, o.x + dx); nw = o.w - (nx - o.x); }
      if (h.includes('r')) { nw = Math.max(2, o.w + dx); }
      if (h.includes('t')) { ny = Math.min(o.y + o.h - 2, o.y + dy); nh = o.h - (ny - o.y); }
      if (h.includes('b')) { nh = Math.max(2, o.h + dy); }
      ft.x = nx; ft.y = ny; ft.w = nw; ft.h = nh;
      ft.corners = tfBoxToCorners(ft);
    }
    renderAll();
  }

  window.edStartFreeTransform = function () {
    if (state.pendingShape) edAnchorShape();
    if (state.freeTransform) return;
    let reg = null;
    if (state.floatingSel) {
      reg = {
        canvas: state.floatingSel.canvas,
        bx: state.floatingSel.x,
        by: state.floatingSel.y,
        bw: state.floatingSel.canvas.width,
        bh: state.floatingSel.canvas.height,
      };
      state.floatingSel = null;
    } else {
      pushUndo();
      reg = extractSelectionRegion(true, false);
    }
    if (!reg) {
      if (window.setStatus) setStatus('Selecione uma camada de desenho para transformar.');
      return;
    }
    state.selection = null;
    state.polySelection = null;
    state.freeTransform = {
      canvas: reg.canvas,
      bx: reg.bx,
      by: reg.by,
      bw: reg.bw,
      bh: reg.bh,
      mode: 'box',
      x: reg.bx,
      y: reg.by,
      w: reg.bw,
      h: reg.bh,
      angle: 0,
      corners: [
        { x: reg.bx, y: reg.by },
        { x: reg.bx + reg.bw, y: reg.by },
        { x: reg.bx + reg.bw, y: reg.by + reg.bh },
        { x: reg.bx, y: reg.by + reg.bh },
      ],
      drag: null,
    };
    const bar = $('ed-transform-bar');
    if (bar) bar.style.display = 'flex';
    if ($('ed-tf-mode')) $('ed-tf-mode').value = 'box';
    if ($('ed-tf-angle')) $('ed-tf-angle').value = '0';
    if ($('ed-tf-ang-wrap')) $('ed-tf-ang-wrap').style.display = '';
    renderAll();
    if (window.setStatus) setStatus('Transformação Livre: arraste alças, troque para Distorção Livre (4 cantos) ou Enter para aplicar.');
  };

  window.edSetTransformMode = function (mode) {
    const ft = state.freeTransform;
    if (!ft) return;
    if (mode === 'distort' && ft.mode !== 'distort') ft.corners = tfBoxToCorners(ft);
    ft.mode = mode === 'distort' ? 'distort' : 'box';
    if ($('ed-tf-ang-wrap')) $('ed-tf-ang-wrap').style.display = ft.mode === 'distort' ? 'none' : '';
    renderAll();
  };

  window.edSetTransformAngle = function (deg) {
    const ft = state.freeTransform;
    if (!ft) return;
    ft.angle = Number(deg) || 0;
    ft.corners = tfBoxToCorners(ft);
    renderAll();
  };

  window.edCommitFreeTransform = function () {
    const ft = state.freeTransform;
    if (!ft) return;
    const l = curLayer();
    if (l) {
      l.ctx.save();
      l.ctx.imageSmoothingEnabled = ft.mode === 'distort' || Math.abs(ft.angle) > 0.1;
      if (ft.mode === 'distort') {
        drawWarpQuad(l.ctx, ft.canvas, ft.corners, 12);
      } else {
        const cx = ft.x + ft.w / 2, cy = ft.y + ft.h / 2;
        l.ctx.translate(cx, cy);
        l.ctx.rotate(((ft.angle || 0) * Math.PI) / 180);
        l.ctx.drawImage(ft.canvas, -ft.w / 2, -ft.h / 2, ft.w, ft.h);
      }
      l.ctx.restore();
    }
    state.freeTransform = null;
    if ($('ed-transform-bar')) $('ed-transform-bar').style.display = 'none';
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus('Transformação aplicada na camada.');
  };

  window.edCancelFreeTransform = function () {
    const ft = state.freeTransform;
    if (!ft) return;
    const l = curLayer();
    if (l) l.ctx.drawImage(ft.canvas, ft.bx, ft.by);
    state.freeTransform = null;
    if ($('ed-transform-bar')) $('ed-transform-bar').style.display = 'none';
    renderAll();
    if (window.setStatus) setStatus('Transformação cancelada.');
  };

  window.edCopySelection = function () {
    if (state.floatingSel) {
      const c = document.createElement('canvas');
      c.width = state.floatingSel.canvas.width;
      c.height = state.floatingSel.canvas.height;
      c.getContext('2d').drawImage(state.floatingSel.canvas, 0, 0);
      const ts = Date.now();
      state.clipboard = { canvas: c, bx: state.floatingSel.x, by: state.floatingSel.y, bw: c.width, bh: c.height, ts };
      window.btSharedClipboard = { kind: 'image', dataUrl: c.toDataURL('image/png'), width: c.width, height: c.height, bx: state.floatingSel.x, by: state.floatingSel.y, ts };
      if (window.setStatus) setStatus('Seleção flutuante copiada (Ctrl+C).');
      return;
    }
    const reg = extractSelectionRegion(true, true);
    if (!reg) return;
    reg.ts = Date.now();
    state.clipboard = reg;
    window.btSharedClipboard = { kind: 'image', dataUrl: reg.canvas.toDataURL('image/png'), width: reg.bw, height: reg.bh, bx: reg.bx, by: reg.by, ts: reg.ts };
    if (navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
      reg.canvas.toBlob(b => {
        if (b) navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).catch(() => {});
      });
    }
    if (window.setStatus) setStatus(`Copiado ${reg.bw}×${reg.bh}px (Ctrl+C).`);
  };

  window.edCutSelection = function () {
    if (!requireVisibleLayer()) return;
    if (state.floatingSel) {
      window.edCopySelection();
      state.floatingSel = null;
      state.selection = null;
      state.polySelection = null;
      renderAll();
      if (window.setStatus) setStatus('Recortado para a área de transferência (Ctrl+X).');
      return;
    }
    pushUndo();
    const reg = extractSelectionRegion(true, false);
    if (!reg) return;
    reg.ts = Date.now();
    state.clipboard = reg;
    window.btSharedClipboard = { kind: 'image', dataUrl: reg.canvas.toDataURL('image/png'), width: reg.bw, height: reg.bh, bx: reg.bx, by: reg.by, ts: reg.ts };
    state.selection = null;
    state.polySelection = null;
    state.selInverted = false;
    renderLayersList();
    renderAll();
    if (window.setStatus) setStatus(`Cortado ${reg.bw}×${reg.bh}px (Ctrl+X).`);
  };

  function placeFloatingPaste(srcCanvas, bx, by) {
    commitFloatingSel();
    const c = document.createElement('canvas');
    c.width = srcCanvas.width;
    c.height = srcCanvas.height;
    c.getContext('2d').drawImage(srcCanvas, 0, 0);
    const px = Math.max(0, Math.min(Math.max(0, state.w - c.width), bx != null ? bx : Math.round((state.w - c.width) / 2)));
    const py = Math.max(0, Math.min(Math.max(0, state.h - c.height), by != null ? by : Math.round((state.h - c.height) / 2)));
    state.floatingSel = { canvas: c, x: px, y: py };
    state.polySelection = null;
    state.selection = { x: px, y: py, w: c.width, h: c.height };
    if (state.tool !== 'select' && state.tool !== 'pan') window.edSetTool('select');
    renderAll();
    if (window.setStatus) setStatus(`Colado (${c.width}×${c.height}px) — arraste, use Ctrl+T ou Enter para fixar.`);
  }

  window.edPasteSelection = async function () {
    if (!requireVisibleLayer()) return;
    const shared = window.btSharedClipboard;
    if (shared && shared.kind === 'image' && shared.dataUrl && (!state.clipboard || (shared.ts || 0) > (state.clipboard.ts || 0))) {
      const im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas');
        c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext('2d').drawImage(im, 0, 0);
        placeFloatingPaste(c, shared.bx, shared.by);
      };
      im.src = shared.dataUrl;
      return;
    }
    if (state.clipboard && state.clipboard.canvas) {
      placeFloatingPaste(state.clipboard.canvas, state.clipboard.bx, state.clipboard.by);
      return;
    }
    if (navigator.clipboard && navigator.clipboard.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find(t => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const url = URL.createObjectURL(blob);
            const im = new Image();
            im.onload = () => {
              const c = document.createElement('canvas');
              c.width = im.naturalWidth; c.height = im.naturalHeight;
              c.getContext('2d').drawImage(im, 0, 0);
              URL.revokeObjectURL(url);
              placeFloatingPaste(c, 0, 0);
            };
            im.src = url;
            return;
          }
        }
      } catch (e) { /* clipboard permission denied or empty */ }
    }
    if (window.setStatus) setStatus('Nada copiado para colar.');
  };
})();

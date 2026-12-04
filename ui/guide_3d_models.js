// Gerenciador e carregador modular de modelos 3D para o Guia 3D (EdGuide3D)
// Suporta modelos paramétricos (.js) e malhas JSON (.json) com juntas, pesos e morphs.
(function (root) {
  'use strict';

  const DEG = Math.PI / 180;

  function vAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function vScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function vCross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function vLen(a) { return Math.hypot(a[0], a[1], a[2]); }
  function vNorm(a) { const l = vLen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

  function rotX(p, rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
  }
  function rotY(p, rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
  }
  function rotZ(p, rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
  }
  function applyEuler(v, eulerDeg) {
    const e = eulerDeg || [0, 0, 0];
    let p = rotX(v, (e[0] || 0) * DEG);
    p = rotY(p, (e[1] || 0) * DEG);
    return rotZ(p, (e[2] || 0) * DEG);
  }

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '#cbd5e1');
    if (!m) return [203, 213, 225];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function gauss(x, center, width) {
    const d = (x - center) / (width || 1);
    return Math.exp(-d * d);
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Gera uma malha tubular entre pA e pB com perfil longitudinal anatômico (rings)
  // profileFn(t, theta) retorna [rx, rz, zOffset] ou raio escalar.
  function buildLimbMesh(faces, pA, pB, segs, rings, profileFn, rgb, smooth) {
    const dir = vSub(pB, pA);
    const len = vLen(dir);
    if (len < 0.001) return;
    const f = vScale(dir, 1 / len);
    const tmp = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = vNorm(vCross(f, tmp));
    const v = vCross(f, u);

    const grid = [];
    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const center = vAdd(pA, vScale(dir, t));
      const row = [];
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * Math.PI * 2;
        const prof = profileFn(t, th);
        const rx = typeof prof === 'number' ? prof : prof[0];
        const rz = typeof prof === 'number' ? prof : prof[1];
        const off = vAdd(vScale(u, Math.cos(th) * rx), vScale(v, Math.sin(th) * rz));
        row.push(vAdd(center, off));
      }
      grid.push(row);
    }

    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const jn = (j + 1) % segs;
        faces.push({
          pts: [grid[i][j], grid[i][jn], grid[i + 1][jn], grid[i + 1][j]],
          rgb,
          smooth: smooth !== false,
        });
      }
    }
    // Tampas suaves nas extremidades
    faces.push({ pts: grid[0].slice().reverse(), rgb, smooth: smooth !== false });
    faces.push({ pts: grid[rings].slice(), rgb, smooth: smooth !== false });
  }

  // Conecta uma grade [rows][cols] fechada em U em faces quad
  function loftGrid(faces, grid, rgb, smooth, capBottom, capTop, bottomPt, topPt) {
    const rows = grid.length;
    const cols = rows ? grid[0].length : 0;
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < cols; j++) {
        const jn = (j + 1) % cols;
        faces.push({
          pts: [grid[i][j], grid[i + 1][j], grid[i + 1][jn], grid[i][jn]],
          rgb,
          smooth: smooth !== false,
        });
      }
    }
    if (capBottom && rows > 0) {
      const center = bottomPt || grid[0].reduce((acc, p) => vAdd(acc, p), [0, 0, 0]).map(x => x / cols);
      for (let j = 0; j < cols; j++) {
        const jn = (j + 1) % cols;
        faces.push({ pts: [center, grid[0][jn], grid[0][j]], rgb, smooth: smooth !== false });
      }
    }
    if (capTop && rows > 0) {
      const last = rows - 1;
      const center = topPt || grid[last].reduce((acc, p) => vAdd(acc, p), [0, 0, 0]).map(x => x / cols);
      for (let j = 0; j < cols; j++) {
        const jn = (j + 1) % cols;
        faces.push({ pts: [center, grid[last][j], grid[last][jn]], rgb, smooth: smooth !== false });
      }
    }
  }

  // Constrói uma cabeça anatômica reutilizável (busto e manequim compartilham a mesma escultura)
  function buildSculptedHead(faces, headBase, headPose, headScale, toWorld, rgb, opts) {
    const o = opts || {};
    const rings = o.rings || 22;
    const segs = o.segs || 28;
    const center = o.center || [0, 0.205, 0.012];
    const hs = headScale || 1;
    const grid = [];

    for (let i = 0; i <= rings; i++) {
      const v = i / rings;
      const phi = v * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const row = [];
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * Math.PI * 2;
        const c = Math.cos(th), s = Math.sin(th);
        let rx = 0.165 * hs, ry = 0.235 * hs, rz = 0.195 * hs;
        if (v > 0.52) {
          const jaw = (v - 0.52) / 0.48;
          rx *= 1 - 0.40 * jaw;
          if (s > 0) rz *= 1 - 0.13 * jaw;
        }
        if (v > 0.30 && v < 0.65 && Math.abs(c) > 0.75) rx *= 0.93;

        let x = rx * sp * c;
        let y = ry * cp;
        let z = rz * sp * s;

        if (s > 0.15) {
          const front = Math.max(0, s);
          const brow = gauss(v, 0.405, 0.052) * gauss(c, 0, 0.55);
          const eye = gauss(v, 0.485, 0.045) * gauss(Math.abs(c), 0.30, 0.13);
          const ball = gauss(v, 0.49, 0.025) * gauss(Math.abs(c), 0.30, 0.075);
          const cheek = gauss(v, 0.565, 0.065) * gauss(Math.abs(c), 0.46, 0.17);
          const nose = gauss(v, 0.555, 0.075) * gauss(c, 0, 0.105);
          const tip = gauss(v, 0.615, 0.035) * gauss(c, 0, 0.10);
          const lips = gauss(v, 0.715, 0.03) * gauss(c, 0, 0.22);
          const mouthLine = gauss(v, 0.718, 0.010) * gauss(c, 0, 0.19);
          const chin = gauss(v, 0.84, 0.05) * gauss(c, 0, 0.20);
          z += (0.020 * brow - 0.020 * eye + 0.012 * ball + 0.014 * cheek + 0.032 * nose + 0.020 * tip + 0.015 * lips - 0.008 * mouthLine + 0.018 * chin) * front;
          x += Math.sign(c) * 0.010 * cheek;
        }
        const ear = gauss(v, 0.55, 0.07) * gauss(Math.abs(c), 0.96, 0.10) * gauss(s, -0.08, 0.25);
        x += (c < 0 ? -1 : 1) * 0.026 * ear;

        const p = vAdd(center, [x, y, z]);
        row.push(toWorld(vAdd(headBase, applyEuler(p, headPose))));
      }
      grid.push(row);
    }

    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const jn = (j + 1) % segs;
        faces.push({
          pts: [grid[i][j], grid[i][jn], grid[i + 1][jn], grid[i + 1][j]],
          rgb,
          smooth: true,
        });
      }
    }
  }

  const HELPERS = {
    DEG, vAdd, vSub, vScale, vDot, vCross, vLen, vNorm,
    rotX, rotY, rotZ, applyEuler, hexToRgb, gauss, clamp, lerp,
    buildLimbMesh, loftGrid, buildSculptedHead,
  };

  // Registro de modelos: id -> definição
  const _registry = new Map();
  const _defaultsByType = new Map();
  const _loadedUrls = new Set();
  const _listeners = [];
  let _serverState = { dir: '', models: [] };

  function register(def) {
    if (!def || !def.id) return false;
    const normalized = Object.assign({
      type: 'mannequin',
      version: '1.0.0',
      source: 'builtin',
      format: def.build ? 'js' : 'json',
    }, def);
    _registry.set(normalized.id, normalized);
    if (normalized.isDefault || !_defaultsByType.has(normalized.type)) {
      _defaultsByType.set(normalized.type, normalized.id);
    }
    _notify();
    return true;
  }

  function unregister(id) {
    if (!id || !_registry.has(id)) return false;
    _registry.delete(id);
    _notify();
    return true;
  }

  function _notify() {
    _listeners.forEach(fn => {
      try { fn(list()); } catch (_) {}
    });
  }

  function onChange(fn) {
    if (typeof fn === 'function') _listeners.push(fn);
  }

  function list(typeFilter) {
    const out = Array.from(_registry.values());
    return typeFilter ? out.filter(m => m.type === typeFilter) : out;
  }

  function get(idOrType) {
    if (!idOrType) return null;
    if (_registry.has(idOrType)) return _registry.get(idOrType);
    const defId = _defaultsByType.get(idOrType);
    if (defId) return _registry.get(defId);
    if (idOrType === 'hand') return { id: 'hand', type: 'hand', name: 'Mão Articulada' };
    if (idOrType === 'bust') return { id: 'bust', type: 'bust', name: 'Dorso / Cabeça' };
    if (idOrType === 'mannequin') return { id: 'mannequin', type: 'mannequin', name: 'Boneco Articulado' };
    return null;
  }

  // Constrói um modelo definido em JSON (malha + juntas + morphs + pesos)
  function buildFromJsonDef(def, obj) {
    const sc = obj.scale || 1.0;
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0, obj.z || 0];
    const toWorld = p => vAdd(base, applyEuler(vScale(p, sc), rot));
    const rgb = hexToRgb(obj.color || def.defaultColor || '#cbd5e1');
    const anatomy = obj.anatomy || {};
    const pose = obj.pose || {};

    // 1. Aplica morphs sobre vértices base (se existirem)
    const verts = (def.vertices || []).map(v => [v[0], v[1], v[2]]);
    if (def.morphs) {
      Object.keys(def.morphs).forEach(mKey => {
        const w = Number(anatomy[mKey] || 0);
        if (!w) return;
        const deltas = def.morphs[mKey];
        if (!Array.isArray(deltas)) return;
        for (let i = 0; i < deltas.length; i++) {
          const d = deltas[i];
          if (!d) continue;
          // Suporta formato esparso [[idx, dx, dy, dz], ...] ou denso [[dx, dy, dz], ...]
          if (d.length === 4) {
            const idx = d[0];
            if (verts[idx]) {
              verts[idx][0] += d[1] * w;
              verts[idx][1] += d[2] * w;
              verts[idx][2] += d[3] * w;
            }
          } else if (d.length === 3 && verts[i]) {
            verts[i][0] += d[0] * w;
            verts[i][1] += d[1] * w;
            verts[i][2] += d[2] * w;
          }
        }
      });
    }

    // 2. Transforma juntas base pelo pose simples (se houver poseKey no osso)
    const rawJoints = def.joints || {};
    const joints = {};
    Object.keys(rawJoints).forEach(jk => {
      joints[jk] = toWorld(rawJoints[jk]);
    });

    const bones = (def.bones || []).map(bn => ({
      a: bn.a,
      b: bn.b,
      r: (bn.r || 0.08) * sc,
      poseKey: bn.poseKey,
    }));

    // 3. Deformação simples por poseKey (quando o JSON traz vertexPoseKeys[i] = 'head' | 'spine' | ...)
    const poseKeys = def.vertexPoseKeys || [];
    const worldVerts = verts.map((v, idx) => {
      const pk = poseKeys[idx];
      const p = (pk && pose[pk]) ? applyEuler(v, pose[pk]) : v;
      return toWorld(p);
    });

    const faces = (def.faces || []).map(idxs => ({
      pts: idxs.map(vi => worldVerts[vi]),
      rgb,
      smooth: def.smooth !== false,
    })).filter(f => f.pts.every(Boolean));

    return { joints, bones, faces, rootKey: def.rootKey || 'hip' };
  }

  function build(obj) {
    if (!obj) return null;
    const def = (obj.modelId && _registry.get(obj.modelId)) || get(obj.type);
    if (!def) return null;
    if (typeof def.build === 'function') {
      return def.build(obj, HELPERS);
    }
    if (!def.parts && !def.bones && !def.mesh && !def.verts && !def.vertices) return null;
    return buildFromJsonDef(def, obj);
  }

  function _loadScript(url) {
    return new Promise((resolve, reject) => {
      if (_loadedUrls.has(url) || document.querySelector(`script[src="${url}"]`)) {
        _loadedUrls.add(url);
        return resolve(true);
      }
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = () => { _loadedUrls.add(url); resolve(true); };
      s.onerror = () => reject(new Error('Falha ao carregar modelo: ' + url));
      document.head.appendChild(s);
    });
  }

  async function _loadJsonModel(item) {
    if (_loadedUrls.has(item.url)) return true;
    const resp = await fetch(item.url, { cache: 'no-cache' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    data.source = item.source || 'custom';
    data.format = 'json';
    if (!data.id) data.id = item.name.replace(/\.json$/i, '');
    if (!data.name) data.name = data.id;
    register(data);
    _loadedUrls.add(item.url);
    return true;
  }

  async function loadFromServer(force) {
    if (typeof fetch !== 'function') return list();
    try {
      const resp = await fetch('/api/guide3d/models', { cache: 'no-cache' });
      if (!resp.ok) return list();
      const data = await resp.json();
      if (!data || !data.ok) return list();
      _serverState = { dir: data.dir || '', models: data.models || [] };
      const tasks = (data.models || []).map(async item => {
        if (force) _loadedUrls.delete(item.url);
        let ok = false;
        if (item.format === 'js') ok = await _loadScript(item.url).catch(() => false);
        else if (item.format === 'json') ok = await _loadJsonModel(item).catch(() => false);
        if (ok && item.source === 'custom') {
          _registry.forEach(reg => {
            if (!reg._serverFile && (reg.id === item.name || reg.name === item.name || String(item.name).startsWith(reg.id))) {
              reg._serverFile = item.name;
            }
          });
        }
        return ok;
      });
      await Promise.all(tasks);
      _notify();
    } catch (_) {}
    return list();
  }

  async function getConfig() {
    const resp = await fetch('/api/guide3d/config', { cache: 'no-cache' });
    return await resp.json();
  }

  async function setCustomDir(dirPath) {
    const resp = await fetch('/api/guide3d/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ models_dir: dirPath || '' }),
    });
    const out = await resp.json();
    if (out && out.ok) {
      await loadFromServer(true);
    }
    return out;
  }

  function openPicker(typeFilter, currentId, onSelect) {
    if (typeof document === 'undefined') return;
    let ov = document.getElementById('g3d-model-picker-modal');
    if (ov) ov.remove();

    ov = document.createElement('div');
    ov.id = 'g3d-model-picker-modal';
    ov.className = 'overlay';
    ov.style.cssText = 'display:flex;z-index:220';
    ov.onclick = e => { if (e.target === ov) ov.remove(); };

    const box = document.createElement('div');
    box.className = 'login-box';
    box.style.cssText = 'width:min(640px,95vw);max-height:86vh;overflow-y:auto;gap:10px';
    box.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <h3 style="margin:0;font-size:14px">🧊 Escolher Modelo 3D (${typeFilter || 'todos'})</h3>
        <div style="display:flex;gap:6px">
          <button class="mini-btn" id="g3d-pk-dir">📁 Pasta externa</button>
          <button class="mini-btn" id="g3d-pk-close">✕</button>
        </div>
      </div>
      <div id="g3d-pk-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px"></div>`;
    ov.appendChild(box);
    document.body.appendChild(ov);

    box.querySelector('#g3d-pk-close').onclick = () => ov.remove();
    box.querySelector('#g3d-pk-dir').onclick = async () => {
      const cfg = await getConfig().catch(() => ({}));
      const val = prompt('Pasta externa de modelos 3D (.js / .json):\n(Deixe vazio para usar o padrão)', (cfg && cfg.models_dir) || '');
      if (val === null) return;
      await setCustomDir(val.trim());
      ov.remove();
      openPicker(typeFilter, currentId, onSelect);
    };

    const grid = box.querySelector('#g3d-pk-grid');
    let items = list(typeFilter);
    const builtins = [
      { id: 'mannequin', name: 'Boneco Articulado', type: 'mannequin', source: 'builtin', format: '3d', description: 'Manequim humano articulado completo' },
      { id: 'hand', name: 'Mão Articulada', type: 'hand', source: 'builtin', format: '3d', description: 'Mão com 5 dedos articulados (E/D)' },
      { id: 'bust', name: 'Dorso / Cabeça', type: 'bust', source: 'builtin', format: '3d', description: 'Busto com cabeça e traços faciais' },
    ];
    builtins.forEach(b => {
      if ((!typeFilter || b.type === typeFilter) && !items.some(it => it.type === b.type && it.isDefault)) {
        items.push(b);
      }
    });
    items.forEach(m => {
      const isSel = currentId === m.id || (!currentId && m.isDefault);
      const card = document.createElement('div');
      card.style.cssText = `position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px;border-radius:8px;cursor:pointer;text-align:center;background:var(--panel-alt);color:var(--text);border:1.5px solid ${isSel ? 'var(--accent)' : 'var(--border)'}`;
      if (m.source === 'custom') {
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '✕';
        del.title = 'Remover modelo customizado';
        del.style.cssText = 'position:absolute;top:4px;right:4px;background:#4c1d24;color:#fca5a5;border:1px solid #7f1d1d;border-radius:4px;padding:0 5px;font-size:10px;cursor:pointer;line-height:16px;';
        del.onclick = ev => {
          ev.stopPropagation();
          removeCustomModelPrompt(m, () => {
            ov.remove();
            openPicker(typeFilter, currentId, onSelect);
          });
        };
        card.appendChild(del);
      }
      const cv = document.createElement('canvas');
      cv.width = 116; cv.height = 116;
      cv.style.cssText = 'background:#12151c;border-radius:6px;width:116px;height:116px';
      card.appendChild(cv);
      const title = document.createElement('div');
      title.style.cssText = 'font-size:12px;font-weight:600;line-height:1.25';
      title.textContent = m.name;
      card.appendChild(title);
      const meta = document.createElement('div');
      meta.style.cssText = 'font-size:10.5px;color:var(--muted)';
      meta.textContent = `${m.source === 'custom' ? 'Externo' : 'Embutido'} · ${m.format.toUpperCase()}`;
      card.appendChild(meta);
      if (m.description) card.title = m.description;
      card.onclick = () => {
        if (typeof onSelect === 'function') onSelect(m.id, m);
        ov.remove();
      };
      grid.appendChild(card);

      // Mini-preview 3D usando o próprio EdGuide3D
      if (root.EdGuide3D && root.EdGuide3D.render) {
        try {
          const ctx = cv.getContext('2d');
          const sc = root.EdGuide3D.createDefaultScene();
          sc.camera = m.type === 'bust'
            ? { yaw: 24, pitch: 12, dist: 2.8, fov: 42, panX: 0, panY: 22 }
            : (m.type === 'hand'
              ? { yaw: 22, pitch: 15, dist: 2.3, fov: 42, panX: 0, panY: 16 }
              : { yaw: 26, pitch: 14, dist: 4.5, fov: 42, panX: 0, panY: 24 });
          let obj = m.meshData
            ? root.EdGuide3D.makeCustomMeshObj(m.name, m.meshData)
            : (m.type === 'bust' ? root.EdGuide3D.makeBustObj(1)
              : (m.type === 'hand' ? root.EdGuide3D.makeHandObj(1) : root.EdGuide3D.makeMannequinObj(1)));
          obj.modelId = m.id;
          obj.x = 0; obj.y = m.meshData ? 0 : 0; obj.z = 0;
          sc.objects = [obj];
          root.EdGuide3D.render(ctx, sc, cv.width, cv.height, { hideHandles: true });
        } catch (_) {}
      }
    });
  }

  function removeCustomModelPrompt(m, onDone) {
    if (!m || typeof document === 'undefined') return;
    const srvFile = m._serverFile || ((_serverState.models || []).find(s => s.source === 'custom' && (s.name === m.name || s.name.replace(/\.(js|json)$/i, '') === m.id)) || {}).name;
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.style.cssText = 'display:flex;z-index:260';
    const box = document.createElement('div');
    box.className = 'login-box';
    box.style.cssText = 'max-width:360px;padding:16px;display:flex;flex-direction:column;gap:10px';
    box.innerHTML = `<div style="font-weight:700;font-size:13.5px">Remover "${m.name || m.id}"?</div>
      <div style="font-size:12px;color:var(--muted)">Escolha se deseja remover apenas da lista/importação atual ou também apagar o arquivo do disco.</div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <button type="button" class="mini-btn" id="g3d-rm-list">🧹 Remover só da importação (lista)</button>
        ${srvFile ? '<button type="button" class="mini-btn danger" id="g3d-rm-disk">🗑️ Excluir também do disco (' + srvFile + ')</button>' : ''}
        <button type="button" class="mini-btn" id="g3d-rm-cancel">Cancelar</button>
      </div>`;
    ov.appendChild(box);
    document.body.appendChild(ov);
    box.querySelector('#g3d-rm-cancel').onclick = () => ov.remove();
    box.querySelector('#g3d-rm-list').onclick = () => {
      unregister(m.id);
      ov.remove();
      if (onDone) onDone('list');
    };
    const diskBtn = box.querySelector('#g3d-rm-disk');
    if (diskBtn) {
      diskBtn.onclick = async () => {
        try {
          await fetch('/api/guide3d/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: srvFile }),
          });
        } catch (_) {}
        unregister(m.id);
        ov.remove();
        if (onDone) onDone('disk');
      };
    }
  }

  const api = {
    version: '2.0.0',
    helpers: HELPERS,
    register,
    unregister,
    removeCustomModelPrompt,
    list,
    get,
    build,
    openPicker,
    loadFromServer,
    getConfig,
    setCustomDir,
    onChange,
    getServerState: () => _serverState,
  };

  root.EdGuide3DModels = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  // Auto-descoberta ao iniciar no navegador
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => { loadFromServer(false); });
    } else {
      loadFromServer(false);
    }
  }
})(typeof window !== 'undefined' ? window : this);

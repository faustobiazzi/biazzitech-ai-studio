// BiazziTech Studio - Modelador 3D (Escultura estilo ZBrush + Código JS ao vivo + Rig 3D + Motor Duplo Canvas2D/WebGL2)
(function () {
  const DEG = Math.PI / 180;
  const st = {
    inited: false,
    engine: 'canvas2d',
    tool: 'orbit',
    invertTool: false,
    cam: { yaw: 30, pitch: 20, dist: 4.2, fov: 45 },
    mesh: { verts: [], faces: [] }, // verts: [[x,y,z],...], faces: [[a,b,c],...]
    objects: [], // { id, name, vertStart, vertCount, faceStart, faceCount, groupId }
    selectedObjIds: [],
    nextGroupNum: 1,
    nextObjNum: 1,
    lights: [{ id: 'l1', name: 'Luz Principal', az: 38, el: 52, intensity: 1.0, color: '#ffffff' }],
    selectedLightId: 'l1',
    normals: [],
    adj: [],
    joints: [], // { id, name, parentId, objId, folderId, x, y, z, rx, ry, rz }
    rigFolders: [], // { id, name, objId, parentFolderId, collapsed }
    collapsedObjRigs: {},
    selectedRigFolderId: null,
    selectedJointId: null,
    undo: [],
    redo: [],
    drag: null,
    hoverHit: null,
    gl: null,
    glProg: null,
    glPosBuf: null,
    glNormBuf: null,
    glUvBuf: null,
    glTex: null,
    uvs: [],
    texCanvas: null,
    texDirty: true,
    strokes: [], // { color, size, pts: [[x,y,z],...] }
    paintMode: 'strokes', // 'strokes' | 'uv'
    multiView: false,
    singleView: 'free', // vista única: 'free' ou ângulo fixo (front, back, right, left, top, bottom, iso)
    singleFreeCam: null,
    popups: new Map(),
    views: [
      { id: 'front', label: 'Frontal (Frente)', altLabel: 'Frontal (Costas)', flipped: false, yaw: 0, pitch: 0, dist: 4.2, closed: false, refUrl: '', refOp: 0.45 },
      { id: 'side', label: 'Lateral (Direita)', altLabel: 'Lateral (Esquerda)', flipped: false, yaw: 90, pitch: 0, dist: 4.2, closed: false, refUrl: '', refOp: 0.45 },
      { id: 'top', label: 'Superior (Topo)', altLabel: 'Inferior (Baixo)', flipped: false, yaw: 0, pitch: 89, dist: 4.2, closed: false, refUrl: '', refOp: 0.45 },
      { id: 'iso', label: 'Isométrica', yaw: 45, pitch: 32, dist: 4.4, closed: false, refUrl: '', refOp: 0.45 },
      { id: 'free', label: 'Livre', yaw: 30, pitch: 20, dist: 4.2, closed: false, refUrl: '', refOp: 0.45 },
    ],
    code: `// Programe seu modelo 3D em JS e aperte Ctrl+Enter
const base = sphere(0.95, 16);
return base;`,
  };

  function $(id) { return document.getElementById(id); }

  // ---------------- Vetores & Câmera ----------------
  const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vCross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vNorm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  function camBasis(camObj) {
    const c = camObj || st.cam;
    const yaw = c.yaw * DEG, pitch = c.pitch * DEG;
    const dist = c.dist || 4.2;
    const eye = [
      dist * Math.cos(pitch) * Math.sin(yaw),
      dist * Math.sin(pitch),
      dist * Math.cos(pitch) * Math.cos(yaw),
    ];
    const fwd = vNorm(vScale(eye, -1));
    const right = vNorm(vCross(fwd, [0, 1, 0]));
    const up = vCross(right, fwd);
    return { eye, fwd, right, up };
  }

  function projectPt(p, w, h, basis) {
    const b = basis || camBasis();
    const rel = vSub(p, b.eye);
    const x = vDot(rel, b.right);
    const y = vDot(rel, b.up);
    const z = vDot(rel, b.fwd);
    if (z <= 0.08) return null;
    const f = (h * 0.5) / Math.tan((st.cam.fov * 0.5) * DEG);
    return { sx: w * 0.5 + (x / z) * f, sy: h * 0.5 - (y / z) * f, z };
  }

  function screenRay(sx, sy, w, h, camObj) {
    const b = camBasis(camObj);
    const f = (h * 0.5) / Math.tan((st.cam.fov * 0.5) * DEG);
    const dx = (sx - w * 0.5) / f;
    const dy = (h * 0.5 - sy) / f;
    const dir = vNorm(vAdd(vAdd(vScale(b.right, dx), vScale(b.up, dy)), b.fwd));
    return { orig: b.eye, dir };
  }

  function rayTriangle(orig, dir, v0, v1, v2) {
    const e1 = vSub(v1, v0), e2 = vSub(v2, v0);
    const h = vCross(dir, e2);
    const a = vDot(e1, h);
    if (Math.abs(a) < 1e-6) return null;
    const f = 1 / a;
    const s = vSub(orig, v0);
    const u = f * vDot(s, h);
    if (u < 0 || u > 1) return null;
    const q = vCross(s, e1);
    const v = f * vDot(dir, q);
    if (v < 0 || u + v > 1) return null;
    const t = f * vDot(e2, q);
    return t > 0.05 ? t : null;
  }

  function pickSurface(sx, sy, wOpt, hOpt, camObj, onlySelected) {
    const vp = $('m3d-viewport');
    if (!vp && !wOpt) return null;
    const w = wOpt || vp.clientWidth || 640, h = hOpt || vp.clientHeight || 480;
    const { orig, dir } = screenRay(sx, sy, w, h, camObj);
    const V = getDeformedVerts();
    let bestT = Infinity, bestFace = -1;
    const testFace = (i) => {
      const [ia, ib, ic] = st.mesh.faces[i];
      const fn = vCross(vSub(V[ib], V[ia]), vSub(V[ic], V[ia]));
      if (vDot(fn, dir) >= 0) return;
      const t = rayTriangle(orig, dir, V[ia], V[ib], V[ic]);
      if (t !== null && t < bestT) { bestT = t; bestFace = i; }
    };
    if (onlySelected) {
      if (!st.selectedObjIds || !st.selectedObjIds.length) return null;
      const sel = new Set(st.selectedObjIds);
      for (const o of st.objects) {
        if (!sel.has(o.id)) continue;
        for (let i = o.faceStart; i < o.faceStart + o.faceCount; i++) testFace(i);
      }
    } else {
      for (let i = 0; i < st.mesh.faces.length; i++) testFace(i);
    }
    if (bestFace < 0) return null;
    const pt = vAdd(orig, vScale(dir, bestT));
    const [ia, ib, ic] = st.mesh.faces[bestFace];
    const n = vNorm(vCross(vSub(V[ib], V[ia]), vSub(V[ic], V[ia])));
    // Coordenadas baricêntricas para mapeamento UV
    const v0 = vSub(V[ib], V[ia]), v1 = vSub(V[ic], V[ia]), v2 = vSub(pt, V[ia]);
    const d00 = vDot(v0, v0), d01 = vDot(v0, v1), d11 = vDot(v1, v1);
    const d20 = vDot(v2, v0), d21 = vDot(v2, v1);
    const denom = d00 * d11 - d01 * d01 || 1e-8;
    const b1 = (d11 * d20 - d01 * d21) / denom;
    const b2 = (d00 * d21 - d01 * d20) / denom;
    const b0 = 1 - b1 - b2;
    return { pt, normal: n, faceIdx: bestFace, dist: bestT, bary: [b0, b1, b2] };
  }

  // ---------------- Primitivas & Subdivisão ----------------
  function weldMesh(rawVerts, rawFaces) {
    const map = new Map();
    const verts = [];
    const idxMap = new Array(rawVerts.length);
    for (let i = 0; i < rawVerts.length; i++) {
      const v = rawVerts[i];
      const k = `${Math.round(v[0] * 10000)},${Math.round(v[1] * 10000)},${Math.round(v[2] * 10000)}`;
      if (map.has(k)) { idxMap[i] = map.get(k); }
      else { const id = verts.length; map.set(k, id); verts.push([v[0], v[1], v[2]]); idxMap[i] = id; }
    }
    const faces = [];
    for (const f of rawFaces) {
      const a = idxMap[f[0]], b = idxMap[f[1]], c = idxMap[f[2]];
      if (a !== b && b !== c && a !== c) faces.push([a, b, c]);
    }
    return { verts, faces };
  }

  function primSphere(r = 1, seg = 16) {
    const verts = [], faces = [];
    const lat = Math.max(6, seg), lon = Math.max(8, seg * 2);
    for (let y = 0; y <= lat; y++) {
      const th = (y / lat) * Math.PI;
      for (let x = 0; x <= lon; x++) {
        const ph = (x / lon) * Math.PI * 2;
        verts.push([r * Math.sin(th) * Math.cos(ph), r * Math.cos(th), r * Math.sin(th) * Math.sin(ph)]);
      }
    }
    for (let y = 0; y < lat; y++) {
      for (let x = 0; x < lon; x++) {
        const a = y * (lon + 1) + x, b = a + lon + 1;
        faces.push([a, a + 1, b], [a + 1, b + 1, b]);
      }
    }
    return weldMesh(verts, faces);
  }

  function primPyramid(r = 0.78, h = 1.35, segs = 4) {
    const n = Math.max(3, segs);
    const verts = [[0, h * 0.5, 0], [0, -h * 0.5, 0]];
    const faces = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI * 0.25 : 0);
      verts.push([Math.cos(a) * r, -h * 0.5, Math.sin(a) * r]);
    }
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      faces.push([0, 2 + ni, 2 + i], [1, 2 + i, 2 + ni]);
    }
    return weldMesh(verts, faces);
  }

  function primTrapezoid(rTop = 0.42, rBot = 0.82, h = 1.15, segs = 4) {
    const n = Math.max(3, segs);
    const verts = [[0, h * 0.5, 0], [0, -h * 0.5, 0]];
    const faces = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI * 0.25 : 0);
      verts.push([Math.cos(a) * rTop, h * 0.5, Math.sin(a) * rTop]);
      verts.push([Math.cos(a) * rBot, -h * 0.5, Math.sin(a) * rBot]);
    }
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      const t0 = 2 + i * 2, b0 = t0 + 1, t1 = 2 + ni * 2, b1 = t1 + 1;
      faces.push([0, t1, t0], [1, b0, b1], [t0, t1, b1], [t0, b1, b0]);
    }
    return weldMesh(verts, faces);
  }

  function primCube(size = 1.4, seg = 6) {
    const s = size * 0.5, n = Math.max(1, seg);
    const verts = [], faces = [];
    const addFace = (uAxis, vAxis, wVal) => {
      const base = verts.length;
      for (let iy = 0; iy <= n; iy++) {
        for (let ix = 0; ix <= n; ix++) {
          const u = -s + (ix / n) * size, v = -s + (iy / n) * size;
          const p = [0, 0, 0];
          p[uAxis[0]] = u * uAxis[1]; p[vAxis[0]] = v * vAxis[1]; p[wVal[0]] = s * wVal[1];
          verts.push(p);
        }
      }
      for (let iy = 0; iy < n; iy++) {
        for (let ix = 0; ix < n; ix++) {
          const a = base + iy * (n + 1) + ix, b = a + n + 1;
          faces.push([a, a + 1, b], [a + 1, b + 1, b]);
        }
      }
    };
    addFace([0, 1], [1, 1], [2, 1]);
    addFace([0, -1], [1, 1], [2, -1]);
    addFace([2, -1], [1, 1], [0, 1]);
    addFace([2, 1], [1, 1], [0, -1]);
    addFace([0, 1], [2, -1], [1, 1]);
    addFace([0, 1], [2, 1], [1, -1]);
    return weldMesh(verts, faces);
  }

  function primPyramid(r = 0.78, h = 1.35, segs = 4) {
    const n = Math.max(3, segs);
    const verts = [[0, h * 0.5, 0], [0, -h * 0.5, 0]];
    const faces = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI * 0.25 : 0);
      verts.push([Math.cos(a) * r, -h * 0.5, Math.sin(a) * r]);
    }
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      faces.push([0, 2 + ni, 2 + i], [1, 2 + i, 2 + ni]);
    }
    return weldMesh(verts, faces);
  }

  function primTrapezoid(rTop = 0.42, rBot = 0.82, h = 1.15, segs = 4) {
    const n = Math.max(3, segs);
    const verts = [[0, h * 0.5, 0], [0, -h * 0.5, 0]];
    const faces = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI * 0.25 : 0);
      verts.push([Math.cos(a) * rTop, h * 0.5, Math.sin(a) * rTop]);
      verts.push([Math.cos(a) * rBot, -h * 0.5, Math.sin(a) * rBot]);
    }
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      const t0 = 2 + i * 2, b0 = t0 + 1, t1 = 2 + ni * 2, b1 = t1 + 1;
      faces.push([0, t1, t0], [1, b0, b1], [t0, t1, b1], [t0, b1, b0]);
    }
    return weldMesh(verts, faces);
  }

  function primCylinder(r = 0.7, h = 1.6, seg = 16) {
    const verts = [], faces = [], n = Math.max(6, seg), rings = 6;
    for (let y = 0; y <= rings; y++) {
      const yy = -h * 0.5 + (y / rings) * h;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        verts.push([r * Math.cos(a), yy, r * Math.sin(a)]);
      }
    }
    for (let y = 0; y < rings; y++) {
      for (let i = 0; i < n; i++) {
        const a = y * (n + 1) + i, b = a + n + 1;
        faces.push([a, b, a + 1], [b, b + 1, a + 1]);
      }
    }
    const topC = verts.length; verts.push([0, h * 0.5, 0]);
    const botC = verts.length; verts.push([0, -h * 0.5, 0]);
    const topOff = rings * (n + 1);
    for (let i = 0; i < n; i++) {
      faces.push([topC, topOff + i + 1, topOff + i]);
      faces.push([botC, i, i + 1]);
    }
    return weldMesh(verts, faces);
  }

  function primPyramid(r = 0.78, h = 1.35, segs = 4) {
    const n = Math.max(3, segs);
    const verts = [[0, h * 0.5, 0], [0, -h * 0.5, 0]];
    const faces = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI * 0.25 : 0);
      verts.push([Math.cos(a) * r, -h * 0.5, Math.sin(a) * r]);
    }
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      faces.push([0, 2 + ni, 2 + i], [1, 2 + i, 2 + ni]);
    }
    return weldMesh(verts, faces);
  }

  function primTrapezoid(rTop = 0.42, rBot = 0.82, h = 1.15, segs = 4) {
    const n = Math.max(3, segs);
    const verts = [[0, h * 0.5, 0], [0, -h * 0.5, 0]];
    const faces = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI * 0.25 : 0);
      verts.push([Math.cos(a) * rTop, h * 0.5, Math.sin(a) * rTop]);
      verts.push([Math.cos(a) * rBot, -h * 0.5, Math.sin(a) * rBot]);
    }
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      const t0 = 2 + i * 2, b0 = t0 + 1, t1 = 2 + ni * 2, b1 = t1 + 1;
      faces.push([0, t1, t0], [1, b0, b1], [t0, t1, b1], [t0, b1, b0]);
    }
    return weldMesh(verts, faces);
  }

  function primMove(m, dx, dy, dz) {
    return { verts: m.verts.map(v => [v[0] + dx, v[1] + dy, v[2] + dz]), faces: m.faces.map(f => [...f]) };
  }
  function primScale(m, sx, sy, sz) {
    return { verts: m.verts.map(v => [v[0] * sx, v[1] * sy, v[2] * sz]), faces: m.faces.map(f => [...f]) };
  }
  function primMerge(a, b) {
    const off = a.verts.length;
    return { verts: [...a.verts.map(v => [...v]), ...b.verts.map(v => [...v])], faces: [...a.faces.map(f => [...f]), ...b.faces.map(f => [f[0] + off, f[1] + off, f[2] + off])] };
  }
  function primBust() {
    const head = primMove(primScale(primSphere(0.55, 14), 0.9, 1.15, 0.95), 0, 0.72, 0);
    const neck = primMove(primCylinder(0.22, 0.45, 12), 0, 0.15, 0);
    const torso = primMove(primScale(primSphere(0.75, 14), 1.25, 0.9, 0.72), 0, -0.45, 0);
    return primMerge(primMerge(torso, neck), head);
  }

  function primHand() {
    let m = primScale(primCube(0.85, 4), 1.0, 1.05, 0.35);
    const fingerX = [-0.32, -0.11, 0.11, 0.32];
    const fingerH = [0.68, 0.78, 0.72, 0.56];
    fingerX.forEach((fx, i) => {
      const fg = primMove(primCylinder(0.085, fingerH[i], 8), fx, 0.45 + fingerH[i] * 0.5, 0);
      m = primMerge(m, fg);
    });
    const thumb = primMove(primScale(primCylinder(0.095, 0.52, 8), 1, 1, 1), -0.56, 0.15, 0.08);
    return primMerge(m, thumb);
  }

  function primMannequin() {
    let m = primMove(primScale(primSphere(0.32, 12), 0.85, 1.05, 0.9), 0, 1.05, 0); // Cabeça
    m = primMerge(m, primMove(primScale(primCylinder(0.34, 0.82, 12), 1.15, 1, 0.65), 0, 0.32, 0)); // Tronco
    m = primMerge(m, primMove(primScale(primCylinder(0.28, 0.34, 10), 1.05, 1, 0.65), 0, -0.25, 0)); // Quadril
    [-1, 1].forEach(s => {
      m = primMerge(m, primMove(primCylinder(0.11, 0.85, 8), s * 0.56, 0.25, 0)); // Braços
      m = primMerge(m, primMove(primCylinder(0.14, 1.05, 8), s * 0.22, -0.92, 0)); // Pernas
    });
    return m;
  }

  function rebuildTopology() {
    const n = st.mesh.verts.length;
    const norms = Array.from({ length: n }, () => [0, 0, 0]);
    const adj = Array.from({ length: n }, () => new Set());
    for (const [ia, ib, ic] of st.mesh.faces) {
      const a = st.mesh.verts[ia], b = st.mesh.verts[ib], c = st.mesh.verts[ic];
      const fn = vCross(vSub(b, a), vSub(c, a));
      norms[ia] = vAdd(norms[ia], fn);
      norms[ib] = vAdd(norms[ib], fn);
      norms[ic] = vAdd(norms[ic], fn);
      adj[ia].add(ib); adj[ia].add(ic);
      adj[ib].add(ia); adj[ib].add(ic);
      adj[ic].add(ia); adj[ic].add(ib);
    }
    st.normals = norms.map(vNorm);
    st.adj = adj.map(s => Array.from(s));
  }

  function computeAutoUVs(verts) {
    if (!verts.length) return [];
    let cx = 0, cy = 0, cz = 0;
    verts.forEach(v => { cx += v[0]; cy += v[1]; cz += v[2]; });
    cx /= verts.length; cy /= verts.length; cz /= verts.length;
    return verts.map(v => {
      const dx = v[0] - cx, dy = v[1] - cy, dz = v[2] - cz;
      const len = Math.hypot(dx, dy, dz) || 1;
      const u = 0.5 + Math.atan2(dz, dx) / (Math.PI * 2);
      const vv = 0.5 - Math.asin(Math.max(-1, Math.min(1, dy / len))) / Math.PI;
      return [u, vv];
    });
  }

  function ensureTexCanvas() {
    if (!st.texCanvas) {
      st.texCanvas = document.createElement('canvas');
      st.texCanvas.width = 1024;
      st.texCanvas.height = 1024;
      st.texDirty = true;
    }
    return st.texCanvas;
  }

  function hexToRgbArr(hex) {
    const h = String(hex || '#c68c7a').replace('#', '');
    if (h.length !== 6) return [198, 140, 122];
    const n = parseInt(h, 16);
    if (isNaN(n)) return [198, 140, 122];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function setMesh(m, clearHistory = true, objLabel = 'Modelo', meta = null) {
    st.mesh = m;
    if (clearHistory) { st.undo = []; st.redo = []; }
    if (m && m.verts && m.verts.length) {
      const id = 'obj_' + (st.nextObjNum++);
      st.objects = [{
        id,
        name: objLabel,
        vertStart: 0,
        vertCount: m.verts.length,
        faceStart: 0,
        faceCount: (m.faces || []).length,
        groupId: null,
        color: (meta && meta.color) || '#c68c7a',
        rx: 0, ry: 0, rz: 0,
        kind: (meta && meta.kind) || null,
        segs: (meta && meta.segs) || null,
      }];
      st.selectedObjIds = [id];
    } else {
      st.objects = [];
      st.selectedObjIds = [];
    }
    st.uvs = computeAutoUVs(st.mesh.verts);
    rebuildTopology();
    syncObjectsUI();
    syncHud();
    m3dRender();
  }

  function findObjectByFace(faceIdx) {
    if (faceIdx == null || faceIdx < 0) return null;
    return st.objects.find(o => faceIdx >= o.faceStart && faceIdx < o.faceStart + o.faceCount) || null;
  }

  function getSelectedVertIndices() {
    const sel = new Set(st.selectedObjIds || []);
    const out = [];
    for (const o of st.objects) {
      if (!sel.has(o.id)) continue;
      for (let i = o.vertStart; i < o.vertStart + o.vertCount; i++) out.push(i);
    }
    return out;
  }

  function syncObjectsUI() {
    const selEl = $('m3d-obj-sel');
    if (selEl) {
      selEl.innerHTML = '';
      if (!st.objects.length) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '(Palco vazio)';
        selEl.appendChild(opt);
      } else {
        st.objects.forEach(o => {
          const opt = document.createElement('option');
          opt.value = o.id;
          const isSel = st.selectedObjIds.includes(o.id);
          opt.textContent = `${isSel ? '✓ ' : ''}${o.groupId ? '[' + o.groupId + '] ' : ''}${o.name}`;
          selEl.appendChild(opt);
        });
        if (st.selectedObjIds.length) selEl.value = st.selectedObjIds[0];
      }
    }
    const grpBtn = $('m3d-group-btn');
    const ungrpBtn = $('m3d-ungroup-btn');
    const delBtn = $('m3d-delobj-btn');
    if (grpBtn) grpBtn.disabled = st.objects.length < 2;
    const anyGrouped = st.objects.some(o => st.selectedObjIds.includes(o.id) && o.groupId);
    if (ungrpBtn) ungrpBtn.disabled = !anyGrouped;
    if (delBtn) delBtn.disabled = st.selectedObjIds.length === 0;

    const bar = $('m3d-obj-bar');
    if (bar) {
      const selObjs = st.objects.filter(o => st.selectedObjIds.includes(o.id));
      if (!selObjs.length || !st.mesh.verts.length) {
        bar.style.display = 'none';
      } else {
        bar.style.display = 'flex';
        const prim = selObjs[0];
        if ($('m3d-bar-name')) {
          $('m3d-bar-name').textContent = selObjs.length > 1
            ? (prim.groupId ? `🔗 ${prim.groupId} (${selObjs.length})` : `📦 ${selObjs.length} sel.`)
            : `📦 ${prim.name}`;
        }
        const vis = getSelectedVertIndices();
        let cx = 0, cy = 0, cz = 0;
        for (const vi of vis) {
          const v = st.mesh.verts[vi];
          cx += v[0]; cy += v[1]; cz += v[2];
        }
        const n = vis.length || 1;
        if ($('m3d-bar-px')) $('m3d-bar-px').value = (cx / n).toFixed(2);
        if ($('m3d-bar-py')) $('m3d-bar-py').value = (cy / n).toFixed(2);
        if ($('m3d-bar-pz')) $('m3d-bar-pz').value = (cz / n).toFixed(2);
        if ($('m3d-bar-rx')) $('m3d-bar-rx').value = String(Math.round(prim.rx || 0));
        if ($('m3d-bar-ry')) $('m3d-bar-ry').value = String(Math.round(prim.ry || 0));
        if ($('m3d-bar-rz')) $('m3d-bar-rz').value = String(Math.round(prim.rz || 0));
        if ($('m3d-bar-col')) $('m3d-bar-col').value = prim.color || '#c68c7a';
        const totalFaces = selObjs.reduce((s, o) => s + (o.faceCount || 0), 0);
        if ($('m3d-bar-polys')) $('m3d-bar-polys').textContent = `${totalFaces} faces`;
        const segWrap = $('m3d-bar-segs-wrap');
        const segInp = $('m3d-bar-segs');
        const isParam = selObjs.length === 1 && ['sphere', 'cube', 'cylinder'].includes(prim.kind);
        if (segWrap) segWrap.style.display = isParam ? 'inline-flex' : 'none';
        if (isParam && segInp) segInp.value = String(prim.segs || 14);
      }
    }
  }

  function appendObjectToScene(verts, faces, name, offset, meta = null) {
    const vBase = st.mesh.verts.length;
    const fBase = st.mesh.faces.length;
    const dx = offset ? offset[0] : 0, dy = offset ? offset[1] : 0, dz = offset ? offset[2] : 0;
    for (const v of verts) st.mesh.verts.push([v[0] + dx, v[1] + dy, v[2] + dz]);
    for (const f of faces) st.mesh.faces.push([f[0] + vBase, f[1] + vBase, f[2] + vBase]);
    const id = 'obj_' + (st.nextObjNum++);
    st.objects.push({
      id,
      name: name || ('Objeto ' + st.nextObjNum),
      vertStart: vBase,
      vertCount: verts.length,
      faceStart: fBase,
      faceCount: faces.length,
      groupId: null,
      color: (meta && meta.color) || '#c68c7a',
      rx: 0, ry: 0, rz: 0,
      kind: (meta && meta.kind) || null,
      segs: (meta && meta.segs) || null,
    });
    st.selectedObjIds = [id];
    st.uvs = computeAutoUVs(st.mesh.verts);
    rebuildTopology();
    syncObjectsUI();
    syncHud();
    m3dRender();
  }

  // Subdivide os triângulos de UMA malha (cada face vira 4). verts/faces locais.
  function subdivideMesh(verts0, faces0) {
    const verts = verts0.map(v => [...v]);
    const edgeMap = new Map();
    const n = verts0.length + 1;
    const mid = (i, j) => {
      const k = i < j ? i * n + j : j * n + i;
      const got = edgeMap.get(k);
      if (got !== undefined) return got;
      const a = verts[i], b = verts[j];
      const idx = verts.length;
      verts.push([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]);
      edgeMap.set(k, idx);
      return idx;
    };
    const faces = [];
    for (const [a, b, c] of faces0) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      faces.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    return { verts, faces };
  }

  // +Polígonos: subdivide cada objeto (mantém objetos/cores) e entra no histórico (Ctrl+Z / Ctrl+Y).
  window.m3dSubdivide = async function () {
    if (!st.mesh.faces.length) return;
    if (st.mesh.faces.length > 24000) {
      if (window.setStatus) setStatus('Limite de subdivisão atingido (24k+ faces) para manter fluidez.');
      return;
    }
    const total = st.mesh.faces.length;
    const out = await remeshPerObject('Aumentando polígonos', async (vs, fs) => subdivideMesh(vs, fs));
    if (out && window.setStatus) setStatus(`Polígonos aumentados: ${total.toLocaleString('pt-BR')} → ${out.faces.toLocaleString('pt-BR')} faces (Ctrl+Z desfaz).`);
  };

  // ---------------- Rig / Juntas & Preview ----------------
  function getDeformedVerts() {
    const posed = st.joints.some(j => j.rx || j.ry || j.rz);
    if (!posed || !st.joints.length) return st.mesh.verts;
    const vertObj = new Array(st.mesh.verts.length);
    for (const o of st.objects) {
      for (let i = o.vertStart; i < o.vertStart + o.vertCount; i++) vertObj[i] = o.id;
    }
    return st.mesh.verts.map((v, vi) => {
      const vo = vertObj[vi];
      let best = null, bestD = Infinity;
      for (const j of st.joints) {
        if (j.objId && vo && j.objId !== vo) continue;
        const d = Math.hypot(v[0] - j.x, v[1] - j.y, v[2] - j.z);
        if (d < bestD) { bestD = d; best = j; }
      }
      if (!best || (!best.rx && !best.ry && !best.rz)) return v;
      const w = Math.max(0, 1 - bestD / 1.4);
      let p = vSub(v, [best.x, best.y, best.z]);
      const rx = (best.rx || 0) * w * DEG, ry = (best.ry || 0) * w * DEG, rz = (best.rz || 0) * w * DEG;
      if (rx) { const c = Math.cos(rx), s = Math.sin(rx); p = [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; }
      if (ry) { const c = Math.cos(ry), s = Math.sin(ry); p = [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; }
      if (rz) { const c = Math.cos(rz), s = Math.sin(rz); p = [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]; }
      return vAdd(p, [best.x, best.y, best.z]);
    });
  }

  // ---------------- Motores de Render (Canvas 2D & WebGL2 MatCap) ----------------
  function renderCanvas2D(w, h, targetCanvas, camObj, clearBg) {
    const c = targetCanvas || $('m3d-stage');
    if (!c) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const ctx = c.getContext('2d');
    if (clearBg) {
      ctx.clearRect(0, 0, w, h);
    } else {
      ctx.fillStyle = '#141820';
      ctx.fillRect(0, 0, w, h);
    }
    const basis = camBasis(camObj);
    const V = getDeformedVerts();
    const proj = V.map(v => projectPt(v, w, h, basis));
    const lightList = (st.lights && st.lights.length ? st.lights : [{ az: 38, el: 52, intensity: 1, color: '#ffffff' }]).map(lt => {
      const az = (lt.az || 0) * DEG, el = (lt.el || 0) * DEG;
      const dir = vNorm([Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)]);
      const lc = hexToRgbArr(lt.color || '#ffffff');
      return { dir, inten: lt.intensity != null ? lt.intensity : 1, lc: [lc[0] / 255, lc[1] / 255, lc[2] / 255] };
    });
    const faceRgb = new Array(st.mesh.faces.length);
    for (const o of st.objects) {
      const rgb = hexToRgbArr(o.color);
      for (let f = o.faceStart; f < o.faceStart + o.faceCount; f++) faceRgb[f] = rgb;
    }
    const tris = [];
    for (let i = 0; i < st.mesh.faces.length; i++) {
      const [ia, ib, ic] = st.mesh.faces[i];
      const pa = proj[ia], pb = proj[ib], pc = proj[ic];
      if (!pa || !pb || !pc) continue;
      const cross2d = (pb.sx - pa.sx) * (pc.sy - pa.sy) - (pb.sy - pa.sy) * (pc.sx - pa.sx);
      if (cross2d >= 0) continue;
      const n = vNorm(vCross(vSub(V[ib], V[ia]), vSub(V[ic], V[ia])));
      let lr = 0.22, lg = 0.22, lb = 0.22;
      for (const lt of lightList) {
        const ndl = Math.max(0, vDot(n, lt.dir)) * lt.inten * 0.78;
        lr += ndl * lt.lc[0];
        lg += ndl * lt.lc[1];
        lb += ndl * lt.lc[2];
      }
      tris.push({ pa, pb, pc, z: (pa.z + pb.z + pc.z) / 3, lr: Math.min(1.25, lr), lg: Math.min(1.25, lg), lb: Math.min(1.25, lb), rgb: faceRgb[i] || [198, 140, 122] });
    }
    tris.sort((a, b) => b.z - a.z);
    const wire = !!$('m3d-wire')?.checked;
    ctx.lineWidth = 0.7;
    for (const t of tris) {
      const r = Math.min(255, Math.round(t.rgb[0] * t.lr)), g = Math.min(255, Math.round(t.rgb[1] * t.lg)), b = Math.min(255, Math.round(t.rgb[2] * t.lb));
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(t.pa.sx, t.pa.sy);
      ctx.lineTo(t.pb.sx, t.pb.sy);
      ctx.lineTo(t.pc.sx, t.pc.sy);
      ctx.closePath();
      ctx.fill();
      if (wire) { ctx.strokeStyle = 'rgba(15,23,42,0.45)'; ctx.stroke(); }
    }
  }

  function ensureGL(canvas) {
    if (st.gl) return st.gl;
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) return null;
    const vs = `#version 300 es
      in vec3 aPos; in vec3 aNorm; in vec2 aUv;
      uniform mat4 uProj; uniform mat3 uViewRot;
      out vec3 vNorm; out vec2 vUv;
      void main() { vNorm = normalize(uViewRot * aNorm); vUv = aUv; gl_Position = uProj * vec4(aPos, 1.0); }`;
    const fs = `#version 300 es
      precision mediump float;
      in vec3 vNorm; in vec2 vUv; out vec4 outCol;
      uniform sampler2D uTex; uniform float uHasTex;
      void main() {
        vec3 n = normalize(vNorm);
        float diff = max(0.0, dot(n, normalize(vec3(0.45, 0.75, 0.5))));
        float rim = pow(1.0 - max(0.0, n.z), 2.5) * 0.35;
        vec3 clay = vec3(0.76, 0.48, 0.40) * (0.28 + 0.72 * diff) + vec3(0.95, 0.85, 0.75) * rim;
        if (uHasTex > 0.5) {
          vec4 tc = texture(uTex, vUv);
          clay = mix(clay, tc.rgb * (0.45 + 0.55 * diff), tc.a);
        }
        outCol = vec4(clay, 1.0);
      }`;
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    st.gl = gl; st.glProg = prog;
    st.glPosBuf = gl.createBuffer(); st.glNormBuf = gl.createBuffer(); st.glUvBuf = gl.createBuffer();
    st.glTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, st.glTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return gl;
  }

  function renderWebGL2(w, h) {
    const c = $('m3d-gl');
    const gl = c ? ensureGL(c) : null;
    if (!gl) { st.engine = 'canvas2d'; if ($('m3d-engine')) $('m3d-engine').value = 'canvas2d'; renderCanvas2D(w, h); return; }
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.078, 0.094, 0.125, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const V = getDeformedVerts(), F = st.mesh.faces, N = st.normals, U = st.uvs;
    const posArr = new Float32Array(F.length * 9), normArr = new Float32Array(F.length * 9), uvArr = new Float32Array(F.length * 6);
    for (let i = 0; i < F.length; i++) {
      const [ia, ib, ic] = F[i];
      const o = i * 9, o2 = i * 6;
      posArr.set(V[ia], o); posArr.set(V[ib], o + 3); posArr.set(V[ic], o + 6);
      normArr.set(N[ia] || [0, 1, 0], o); normArr.set(N[ib] || [0, 1, 0], o + 3); normArr.set(N[ic] || [0, 1, 0], o + 6);
      uvArr.set(U[ia] || [0, 0], o2); uvArr.set(U[ib] || [0, 0], o2 + 2); uvArr.set(U[ic] || [0, 0], o2 + 4);
    }
    const b = camBasis();
    const f = 1 / Math.tan((st.cam.fov * 0.5) * DEG), asp = w / Math.max(1, h), zn = 0.1, zf = 50;
    const r = b.right, u = b.up, fw = b.fwd, e = b.eye;
    const tx = -vDot(r, e), ty = -vDot(u, e), tz = -vDot(fw, e);
    const a = (zf + zn) / (zf - zn), c2 = -(2 * zf * zn) / (zf - zn);
    const projMat = new Float32Array([
      (f / asp) * r[0], f * u[0], a * fw[0], fw[0],
      (f / asp) * r[1], f * u[1], a * fw[1], fw[1],
      (f / asp) * r[2], f * u[2], a * fw[2], fw[2],
      (f / asp) * tx, f * ty, a * tz + c2, tz,
    ]);
    const viewRot = new Float32Array([r[0], u[0], fw[0], r[1], u[1], fw[1], r[2], u[2], fw[2]]);
    gl.useProgram(st.glProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(st.glProg, 'uProj'), false, projMat);
    gl.uniformMatrix3fv(gl.getUniformLocation(st.glProg, 'uViewRot'), false, viewRot);
    const hasTex = !!st.texCanvas;
    gl.uniform1f(gl.getUniformLocation(st.glProg, 'uHasTex'), hasTex ? 1.0 : 0.0);
    if (hasTex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, st.glTex);
      if (st.texDirty) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, st.texCanvas);
        st.texDirty = false;
      }
      gl.uniform1i(gl.getUniformLocation(st.glProg, 'uTex'), 0);
    }
    const pLoc = gl.getAttribLocation(st.glProg, 'aPos'), nLoc = gl.getAttribLocation(st.glProg, 'aNorm'), uLoc = gl.getAttribLocation(st.glProg, 'aUv');
    gl.bindBuffer(gl.ARRAY_BUFFER, st.glPosBuf); gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(pLoc); gl.vertexAttribPointer(pLoc, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, st.glNormBuf); gl.bufferData(gl.ARRAY_BUFFER, normArr, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(nLoc); gl.vertexAttribPointer(nLoc, 3, gl.FLOAT, false, 0, 0);
    if (uLoc >= 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, st.glUvBuf); gl.bufferData(gl.ARRAY_BUFFER, uvArr, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(uLoc); gl.vertexAttribPointer(uLoc, 2, gl.FLOAT, false, 0, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, F.length * 3);
  }

  function renderOverlay(w, h, targetOv, camObj) {
    const ov = targetOv || $('m3d-overlay');
    if (!ov) return;
    if (ov.width !== w || ov.height !== h) { ov.width = w; ov.height = h; }
    const ctx = ov.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    const basis = camBasis(camObj);
    ctx.strokeStyle = 'rgba(148,163,184,0.16)';
    ctx.lineWidth = 1;
    for (let i = -3; i <= 3; i++) {
      const a = projectPt([i, -1.2, -3], w, h, basis), b = projectPt([i, -1.2, 3], w, h, basis);
      if (a && b) { ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke(); }
      const c = projectPt([-3, -1.2, i], w, h, basis), d = projectPt([3, -1.2, i], w, h, basis);
      if (c && d) { ctx.beginPath(); ctx.moveTo(c.sx, c.sy); ctx.lineTo(d.sx, d.sy); ctx.stroke(); }
    }
    if (st.hoverHit && st.tool !== 'orbit') {
      const hp = projectPt(st.hoverHit.pt, w, h, basis);
      if (hp) {
        const rad = parseFloat($('m3d-rad')?.value || '0.45');
        const pxR = Math.max(8, (rad / hp.z) * (h * 0.5) / Math.tan((st.cam.fov * 0.5) * DEG));
        ctx.strokeStyle = st.tool === 'joint' ? '#38bdf8' : (st.invertTool ? '#f43f5e' : 'rgba(245,166,35,0.85)');
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(hp.sx, hp.sy, pxR, 0, Math.PI * 2); ctx.stroke();
      }
    }
    // Prévia da corda do estabilizador (real vs desenhado, px de tela).
    if (st.stabPreview && st.drag && st.drag.mode === 'paint') {
      const pv = st.stabPreview;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pv.drawn.x, pv.drawn.y); ctx.lineTo(pv.raw.x, pv.raw.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(pv.drawn.x, pv.drawn.y, 4, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pv.raw.x - 5, pv.raw.y); ctx.lineTo(pv.raw.x + 5, pv.raw.y);
      ctx.moveTo(pv.raw.x, pv.raw.y - 5); ctx.lineTo(pv.raw.x, pv.raw.y + 5);
      ctx.stroke();
      ctx.restore();
    }
    // Traços 3D na superfície (Surface Strokes)
    if (st.strokes && st.strokes.length) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const tr of st.strokes) {
        if (!tr.pts || tr.pts.length < 2) continue;
        ctx.strokeStyle = tr.color || '#111111';
        let prev = null;
        for (let i = 0; i < tr.pts.length; i++) {
          const pt3 = tr.pts[i];
          const nm = tr.norms && tr.norms[i];
          if (nm && vDot(nm, vNorm(vSub(basis.eye, pt3))) < -0.1) { prev = null; continue; }
          const p2 = projectPt(pt3, w, h, basis);
          if (!p2) { prev = null; continue; }
          if (prev) {
            // sizes/alphas por ponto (pressão da caneta); sem eles, valor fixo do traço
            ctx.globalAlpha = tr.alphas && tr.alphas[i] != null ? tr.alphas[i] : (tr.alpha != null ? tr.alpha : 1);
            ctx.lineWidth = tr.sizes && tr.sizes[i] != null ? tr.sizes[i] : (tr.size || 2.5);
            ctx.beginPath(); ctx.moveTo(prev.sx, prev.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
          }
          prev = p2;
        }
      }
      ctx.restore();
    }
    // Destaque de seleção de objeto/grupo (ferramenta 📦 ou múltiplos objetos)
    if (st.objects.length > 1 || st.tool === 'select') {
      const selIds = new Set(st.selectedObjIds || []);
      const V = getDeformedVerts();
      for (const o of st.objects) {
        if (!selIds.has(o.id) || o.vertCount <= 0) continue;
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = o.vertStart; i < o.vertStart + o.vertCount && i < V.length; i++) {
          const v = V[i];
          if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
          if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
          if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
        }
        const ctr = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
        const cp = projectPt(ctr, w, h, basis);
        if (cp) {
          ctx.save();
          ctx.strokeStyle = o.groupId ? '#a855f7' : '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(cp.sx, cp.sy, 8, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = o.groupId ? '#a855f7' : '#38bdf8';
          ctx.font = 'bold 10px sans-serif';
          ctx.fillText(o.groupId ? `[${o.groupId}] ${o.name}` : o.name, cp.sx + 10, cp.sy + 3);
          ctx.restore();
        }
      }
    }
    // Juntas e ossos do Rig
    const jMap = new Map(st.joints.map(j => [j.id, j]));
    st.joints.forEach(j => {
      const pj = projectPt([j.x, j.y, j.z], w, h, basis);
      if (!pj) return;
      const par = j.parentId ? jMap.get(j.parentId) : null;
      if (par) {
        const pp = projectPt([par.x, par.y, par.z], w, h, basis);
        if (pp) {
          ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(pp.sx, pp.sy); ctx.lineTo(pj.sx, pj.sy); ctx.stroke();
        }
      }
      ctx.fillStyle = j.id === st.selectedJointId ? '#f59e0b' : '#38bdf8';
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(pj.sx, pj.sy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
  }

  function syncHud() {
    const h = $('m3d-hud');
    if (h) h.textContent = `Vértices: ${st.mesh.verts.length} | Faces: ${st.mesh.faces.length} | ${st.engine === 'webgl2' ? 'WebGL2 GPU' : 'Canvas 2D'}`;
  }

  window.m3dRender = function () {
    const vp = $('m3d-viewport');
    if (!vp) return;
    syncSingleViewSelect();
    // Renderiza janelas destacadas (popups) abertas
    st.popups.forEach((pop, id) => {
      if (!pop.win || pop.win.closed) { st.popups.delete(id); return; }
      const pw = Math.max(200, pop.body.clientWidth || 640), ph = Math.max(200, pop.body.clientHeight || 480);
      renderCanvas2D(pw, ph, pop.cv, pop.view, !!pop.view.refUrl);
      renderOverlay(pw, ph, pop.ov, pop.view);
    });
    if (st.multiView) {
      st.views.forEach(v => {
        if (v.closed) return;
        const body = $('m3d-pane-body-' + v.id);
        const cv = $('m3d-pane-cv-' + v.id);
        const ov = $('m3d-pane-ov-' + v.id);
        if (!body || !cv) return;
        const w = Math.max(120, body.clientWidth || 220), h = Math.max(100, body.clientHeight || 180);
        renderCanvas2D(w, h, cv, v, !!v.refUrl);
        if (ov) renderOverlay(w, h, ov, v);
      });
      syncHud();
      return;
    }
    const w = Math.max(200, vp.clientWidth || 640), h = Math.max(200, vp.clientHeight || 480);
    const c2d = $('m3d-stage'), cgl = $('m3d-gl');
    if (st.engine === 'webgl2') {
      if (c2d) c2d.style.display = 'none';
      if (cgl) cgl.style.display = 'block';
      renderWebGL2(w, h);
    } else {
      if (cgl) cgl.style.display = 'none';
      if (c2d) c2d.style.display = 'block';
      renderCanvas2D(w, h);
    }
    renderOverlay(w, h);
    syncHud();
  };

  // ---------------- Escultura & Undo Delta ----------------
  function applyBrushAt(hitPt, hitNorm, tool, rad, str, deltaVec, shiftDown, strokeMap) {
    const vertIds = getSelectedVertIndices();
    if (!vertIds.length) return;
    const sym = !!$('m3d-sym')?.checked;
    const centers = sym && Math.abs(hitPt[0]) > 0.02 ? [[hitPt, deltaVec], [[-hitPt[0], hitPt[1], hitPt[2]], deltaVec ? [-deltaVec[0], deltaVec[1], deltaVec[2]] : null]] : [[hitPt, deltaVec]];
    const V = st.mesh.verts;
    for (const [cpt, dvec] of centers) {
      let planeD = 0;
      if (tool === 'flatten') {
        let cnt = 0, sum = 0;
        for (const i of vertIds) {
          if (Math.hypot(V[i][0] - cpt[0], V[i][1] - cpt[1], V[i][2] - cpt[2]) <= rad) { sum += vDot(vSub(V[i], cpt), hitNorm); cnt++; }
        }
        planeD = cnt ? sum / cnt : 0;
      }
      for (const i of vertIds) {
        const d = Math.hypot(V[i][0] - cpt[0], V[i][1] - cpt[1], V[i][2] - cpt[2]);
        if (d > rad) continue;
        const fall = 0.5 * (1 + Math.cos(Math.PI * (d / rad)));
        if (!strokeMap.has(i)) strokeMap.set(i, [...V[i]]);
        if (tool === 'grab' && dvec) {
          V[i] = vAdd(V[i], vScale(dvec, fall));
        } else if (tool === 'inflate') {
          const dir = shiftDown ? -1 : 1;
          V[i] = vAdd(V[i], vScale(st.normals[i] || hitNorm, dir * str * 0.08 * fall));
        } else if (tool === 'smooth') {
          const nb = st.adj[i] || [];
          if (nb.length) {
            let avg = [0, 0, 0];
            for (const ni of nb) avg = vAdd(avg, V[ni]);
            avg = vScale(avg, 1 / nb.length);
            V[i] = vAdd(V[i], vScale(vSub(avg, V[i]), str * 0.45 * fall));
          }
        } else if (tool === 'flatten') {
          const distP = vDot(vSub(V[i], cpt), hitNorm) - planeD;
          V[i] = vSub(V[i], vScale(hitNorm, distP * str * 0.5 * fall));
        }
      }
    }
    rebuildTopology();
  }

  function takeSceneSnapshot() {
    return {
      verts: st.mesh.verts.map(v => [...v]),
      faces: st.mesh.faces.map(f => [...f]),
      objects: st.objects.map(o => ({ ...o })),
      selectedObjIds: [...st.selectedObjIds],
      joints: st.joints.map(j => ({ ...j })),
      rigFolders: st.rigFolders.map(rf => ({ ...rf })),
      strokes: st.strokes.map(s => ({ ...s, pts: s.pts.map(p => [...p]), norms: s.norms ? s.norms.map(n => [...n]) : [] })),
    };
  }

  function restoreSceneSnapshot(snap) {
    if (!snap) return;
    st.mesh = { verts: snap.verts.map(v => [...v]), faces: snap.faces.map(f => [...f]) };
    st.objects = snap.objects.map(o => ({ ...o }));
    st.selectedObjIds = [...snap.selectedObjIds];
    st.joints = snap.joints.map(j => ({ ...j }));
    st.rigFolders = (snap.rigFolders || []).map(rf => ({ ...rf }));
    st.strokes = (snap.strokes || []).map(s => ({ ...s, pts: s.pts.map(p => [...p]), norms: s.norms ? s.norms.map(n => [...n]) : [] }));
    st.uvs = computeAutoUVs(st.mesh.verts);
    rebuildTopology();
    renderJointsList();
    syncObjectsUI();
    syncHud();
    m3dRender();
  }

  function pushUndoSnapshot(beforeSnap) {
    if (!beforeSnap) return;
    st.undo.push({ type: 'snapshot', before: beforeSnap, after: takeSceneSnapshot() });
    if (st.undo.length > 25) st.undo.shift();
    st.redo = [];
  }

  function pushDeltaStroke(strokeMap) {
    if (!strokeMap || !strokeMap.size) return;
    const delta = [];
    strokeMap.forEach((oldPos, idx) => delta.push({ idx, oldPos, newPos: [...st.mesh.verts[idx]] }));
    st.undo.push(delta);
    if (st.undo.length > 25) st.undo.shift();
    st.redo = [];
  }

  window.m3dUndo = function () {
    const d = st.undo.pop();
    if (!d) return;
    if (d.type === 'snapshot') {
      restoreSceneSnapshot(d.before);
      st.redo.push(d);
      return;
    }
    d.forEach(it => { st.mesh.verts[it.idx] = [...it.oldPos]; });
    st.redo.push(d);
    rebuildTopology(); syncObjectsUI(); m3dRender();
  };
  window.m3dRedo = function () {
    const d = st.redo.pop();
    if (!d) return;
    if (d.type === 'snapshot') {
      restoreSceneSnapshot(d.after);
      st.undo.push(d);
      return;
    }
    d.forEach(it => { st.mesh.verts[it.idx] = [...it.newPos]; });
    st.undo.push(d);
    rebuildTopology(); syncObjectsUI(); m3dRender();
  };

  // ---------------- Eventos & Ferramentas ----------------
  function bindCanvasInteractions(targetEl, getCam, isOrbitAllowed) {
    // Multi-touch: pinça aproxima/afasta a câmera, arrastar com 2 dedos
    // orbita, girar gira o yaw. 2º dedo/toque longo desfaz o drag em curso
    // (vértices voltam ao snapshot do início, pintura idem), sem marca parcial.
    if (window.BtTouch) {
      window.BtTouch.attach(targetEl, {
        onCancelStroke: () => {
          const drag = st.drag;
          if (!drag) return;
          if (drag.strokeMap) drag.strokeMap.forEach((oldPos, idx) => { st.mesh.verts[idx] = [...oldPos]; });
          if (drag.paintSnap) restoreSceneSnapshot(drag.paintSnap);
          if (drag.origJoints) drag.origJoints.forEach(oj => { oj.j.x = oj.x; oj.j.y = oj.y; oj.j.z = oj.z; });
          st.drag = null;
          st.cloneJob = null;
          if (window.BtBrush && window.BtBrush.cancelStabilizer) window.BtBrush.cancelStabilizer(st.brushStroke);
          st.brushStroke = null;
          st.penSample = null;
          st.stabPreview = null;
          rebuildTopology();
          m3dRender();
        },
        onAction: (action, pt) => {
          if (action === 'undo') window.m3dUndo();
          else if (action === 'redo') window.m3dRedo();
          else if (action === 'context') showM3dContextMenu(pt.x, pt.y, null);
          else if (action === 'eyedropper' && window.setStatus) {
            setStatus('💧 No 3D não há conta-gotas de superfície — use a paleta de pintura.');
          }
        },
        onPan: (dx, dy) => {
          const cam = getCam();
          cam.yaw -= dx * 0.45;
          cam.pitch = Math.max(-85, Math.min(85, cam.pitch + dy * 0.35));
          m3dRender();
        },
        onTransform: tr => {
          const cam = getCam();
          if (tr.scale && tr.scale !== 1) cam.dist = Math.max(1.5, Math.min(12, (cam.dist || 4.2) / tr.scale));
          cam.yaw -= tr.dx * 0.45 + (tr.rotDeg || 0);
          cam.pitch = Math.max(-85, Math.min(85, cam.pitch + tr.dy * 0.35));
          m3dRender();
        },
      });
      if (targetEl.id === 'm3d-single-wrap' && !targetEl.dataset.btFloatMounted) {
        targetEl.dataset.btFloatMounted = '1';
        window.BtTouch.mountFloating(targetEl, {
          undo: () => window.m3dUndo(),
          redo: () => window.m3dRedo(),
          eraser: () => { st.invertTool = !st.invertTool; syncInvertBtn(); },
          sizeMinus: () => { const i = $('m3d-paint-size'); if (i) { i.value = Math.max(1, Number(i.value) - 1); if ($('m3d-psize-lbl')) $('m3d-psize-lbl').textContent = i.value; } },
          sizePlus: () => { const i = $('m3d-paint-size'); if (i) { i.value = Math.min(30, Number(i.value) + 1); if ($('m3d-psize-lbl')) $('m3d-psize-lbl').textContent = i.value; } },
          mirror: () => { const c = $('m3d-sym'); if (c) { c.checked = !c.checked; c.dispatchEvent(new Event('change')); } },
          fit: () => { const cam = getCam(); cam.yaw = 30; cam.pitch = 20; cam.dist = 4.2; m3dRender(); },
        });
      }
    }
    targetEl.addEventListener('contextmenu', e => e.preventDefault());
    targetEl.addEventListener('wheel', e => {
      e.preventDefault();
      const cam = getCam();
      cam.dist = Math.max(1.5, Math.min(12, (cam.dist || 4.2) * (e.deltaY < 0 ? 0.9 : 1.1)));
      m3dRender();
    }, { passive: false });

    // Estabilizador (Fase 2.1) em px de tela, antes do pick na superfície:
    // vale para Textura UV e Traços 3D (pintar e apagar); pincel de arte
    // segue fora do 3D pelo motivo já declarado (costuras UV).
    const stabScreen = (sx, sy) => {
      if (!window.BtBrush || !window.BtBrush.stabilizePoint || !st.brushStroke) return { x: sx, y: sy };
      const sp = window.BtBrush.stabilizePoint(st.brushStroke, sx, sy, { scale: 1 });
      st.stabPreview = window.BtBrush.stabilizerPreview(st.brushStroke);
      return { x: sp.x, y: sp.y };
    };
    const applyPaintHit = (hit, drag) => {
      if (!hit) return;
      if (drag.pMode === 'uv') {
        paintUVAt(hit, drag.erase);
      } else if (drag.erase) {
        const rad = parseFloat($('m3d-rad')?.value || '0.45') * 0.45;
        st.strokes = st.strokes.filter(tr => !tr.pts.some(p => Math.hypot(p[0] - hit.pt[0], p[1] - hit.pt[1], p[2] - hit.pt[2]) <= rad));
      } else if (drag.trMain) {
        const p3 = vAdd(hit.pt, vScale(hit.normal, 0.015));
        const last = drag.trMain.pts[drag.trMain.pts.length - 1];
        if (!last || Math.hypot(p3[0] - last[0], p3[1] - last[1], p3[2] - last[2]) > 0.018) {
          const pen = penMap3d(drag.trMain.size, drag.trMain.alpha);
          drag.trMain.pts.push(p3);
          drag.trMain.norms.push(hit.normal);
          (drag.trMain.sizes = drag.trMain.sizes || []).push(pen.size);
          (drag.trMain.alphas = drag.trMain.alphas || []).push(pen.opacity);
          if (drag.trSym) {
            drag.trSym.pts.push([-p3[0], p3[1], p3[2]]);
            drag.trSym.norms.push([-hit.normal[0], hit.normal[1], hit.normal[2]]);
            (drag.trSym.sizes = drag.trSym.sizes || []).push(pen.size);
            (drag.trSym.alphas = drag.trSym.alphas || []).push(pen.opacity);
          }
        }
      }
      st.hoverHit = hit;
    };

    targetEl.addEventListener('pointerdown', e => {
      hideM3dContextMenu();
      targetEl.setPointerCapture(e.pointerId);
      const r = targetEl.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      const w = r.width || 300, h = r.height || 200;
      const cam = getCam();
      if (e.button === 2) {
        st.drag = {
          mode: isOrbitAllowed() ? 'orbit' : 'rmb',
          cam, sx: e.clientX, sy: e.clientY, localX: sx, localY: sy, w, h,
          yaw: cam.yaw, pitch: cam.pitch, rightClick: true, moved: false,
        };
        return;
      }
      if (st.tool === 'orbit' && e.button === 0 && isOrbitAllowed()) {
        st.drag = { mode: 'orbit', cam, sx: e.clientX, sy: e.clientY, yaw: cam.yaw, pitch: cam.pitch };
        return;
      }
      if (e.button !== 0) return;
      const onlySelTool = st.tool === 'paint' || st.tool === 'grab' || st.tool === 'inflate' || st.tool === 'smooth' || st.tool === 'flatten';
      if (onlySelTool && (!st.selectedObjIds || !st.selectedObjIds.length)) {
        if (window.setStatus) setStatus('Selecione um objeto primeiro para usar esta ferramenta.');
        return;
      }
      const hit = pickSurface(sx, sy, w, h, cam, onlySelTool);
      if (st.tool === 'select') {
        if (!hit) {
          if (isOrbitAllowed()) st.drag = { mode: 'orbit', cam, sx: e.clientX, sy: e.clientY, yaw: cam.yaw, pitch: cam.pitch };
          return;
        }
        const hitObj = findObjectByFace(hit.faceIdx);
        if (hitObj) {
          const grpIds = hitObj.groupId
            ? st.objects.filter(o => o.groupId === hitObj.groupId).map(o => o.id)
            : [hitObj.id];
          if (e.shiftKey) {
            const cur = new Set(st.selectedObjIds);
            const allIn = grpIds.every(id => cur.has(id));
            grpIds.forEach(id => allIn ? cur.delete(id) : cur.add(id));
            st.selectedObjIds = Array.from(cur);
          } else if (!st.selectedObjIds.includes(hitObj.id)) {
            st.selectedObjIds = grpIds;
          }
          syncObjectsUI();
          const vertIds = getSelectedVertIndices();
          if (vertIds.length) {
            const strokeMap = new Map();
            let cx = 0, cy = 0, cz = 0;
            for (const vi of vertIds) {
              const v = st.mesh.verts[vi];
              strokeMap.set(vi, [...v]);
              cx += v[0]; cy += v[1]; cz += v[2];
            }
            const center = [cx / vertIds.length, cy / vertIds.length, cz / vertIds.length];
            const selSet = new Set(st.selectedObjIds);
            const origJoints = st.joints.filter(j => selSet.has(j.objId)).map(j => ({ j, x: j.x, y: j.y, z: j.z }));
            st.drag = {
              mode: 'moveObj', cam, w, h, sx: e.clientX, sy: e.clientY, depth: hit.dist,
              vertIds, strokeMap, origJoints, rotMode: e.ctrlKey, scaleMode: e.altKey, center,
            };
          }
          m3dRender();
        }
        return;
      }
      if (st.tool === 'joint') {
        const pt = hit ? hit.pt : [0, 0, 0];
        addJointAt(pt[0], pt[1], pt[2]);
        return;
      }
      if (st.tool === 'paint') {
        if (!hit) return;
        st.brushStroke = window.BtBrush ? window.BtBrush.newStroke() : st.brushStroke;
        st.penSample = window.BtBrush ? window.BtBrush.sampleEvent(e, st.brushStroke) : null;
        stabScreen(sx, sy); // 1º ponto nasce no ponto real
        const pMode = $('m3d-paint-mode')?.value || st.paintMode || 'strokes';
        const paintSnap = takeSceneSnapshot();
        const isErase = !!(st.invertTool ^ e.shiftKey);
        if (isErase) {
          if (pMode === 'strokes') {
            const rad = parseFloat($('m3d-rad')?.value || '0.45') * 0.45;
            st.strokes = st.strokes.filter(tr => !tr.pts.some(p => Math.hypot(p[0] - hit.pt[0], p[1] - hit.pt[1], p[2] - hit.pt[2]) <= rad));
          } else {
            paintUVAt(hit, true);
          }
          st.drag = { mode: 'paint', cam, w, h, erase: true, pMode, paintSnap, stabRaw: { x: sx, y: sy } };
          m3dRender();
          return;
        }
        if (pMode === 'uv') {
          if (st.engine !== 'webgl2' && !st.multiView) m3dSetEngine('webgl2', true);
          if (($('m3d-paint-tip')?.value || '') === 'clone' && hit.bary) {
            const p0 = uvPxFromHit(hit);
            if (e.altKey || st.clonePickNext) {
              st.cloneSrc = { x: p0.x, y: p0.y };
              st.cloneOffset = null;
              st.clonePickNext = false;
              if (window.setStatus) setStatus('🎯 Origem do carimbo marcada na textura. Agora pinte onde quer a cópia.');
              return;
            }
            if (!st.cloneSrc) {
              if (window.setStatus) setStatus('🎯 Primeiro marque a origem: Alt+clique no modelo (ou botão "🎯 Origem" e um clique).');
              return;
            }
            if (!st.cloneOffset) st.cloneOffset = { x: st.cloneSrc.x - p0.x, y: st.cloneSrc.y - p0.y };
            const snap = document.createElement('canvas');
            snap.width = p0.tc.width; snap.height = p0.tc.height;
            snap.getContext('2d').drawImage(p0.tc, 0, 0);
            st.cloneJob = { src: snap, ox: st.cloneOffset.x, oy: st.cloneOffset.y };
          }
          paintUVAt(hit, false);
          st.drag = { mode: 'paint', cam, w, h, erase: false, pMode: 'uv', paintSnap, stabRaw: { x: sx, y: sy } };
        } else {
          const col = $('m3d-paint-col')?.value || '#111111';
          const sz = Math.max(1, parseFloat($('m3d-paint-size')?.value || '4'));
          const op = Math.max(0.1, Math.min(1, (parseFloat($('m3d-paint-op')?.value || '100')) / 100));
          const p3 = vAdd(hit.pt, vScale(hit.normal, 0.015));
          const pen0 = penMap3d(sz, op);
          const trMain = { color: col, size: sz, alpha: op, sizes: [pen0.size], alphas: [pen0.opacity], pts: [p3], norms: [hit.normal] };
          st.strokes.push(trMain);
          let trSym = null;
          if ($('m3d-sym')?.checked) {
            trSym = { color: col, size: sz, alpha: op, sizes: [pen0.size], alphas: [pen0.opacity], pts: [[-p3[0], p3[1], p3[2]]], norms: [[-hit.normal[0], hit.normal[1], hit.normal[2]]] };
            st.strokes.push(trSym);
          }
          st.drag = { mode: 'paint', cam, w, h, erase: false, pMode: 'strokes', trMain, trSym, paintSnap, stabRaw: { x: sx, y: sy } };
        }
        m3dRender();
        return;
      }
      if (!hit) {
        if (isOrbitAllowed()) st.drag = { mode: 'orbit', cam, sx: e.clientX, sy: e.clientY, yaw: cam.yaw, pitch: cam.pitch };
        return;
      }
      const strokeMap = new Map();
      if (st.tool === 'grab') {
        const sym = !!$('m3d-sym')?.checked;
        const rad = parseFloat($('m3d-rad')?.value || '0.45');
        const sel = [];
        for (const idx of getSelectedVertIndices()) {
          const v = st.mesh.verts[idx];
          const d = Math.hypot(v[0] - hit.pt[0], v[1] - hit.pt[1], v[2] - hit.pt[2]);
          if (d <= rad) sel.push({ idx, w: 0.5 * (1 + Math.cos(Math.PI * (d / rad))), sx: 1 });
          else if (sym) {
            const ds = Math.hypot(v[0] + hit.pt[0], v[1] - hit.pt[1], v[2] - hit.pt[2]);
            if (ds <= rad) sel.push({ idx, w: 0.5 * (1 + Math.cos(Math.PI * (ds / rad))), sx: -1 });
          }
          if (sel.length && sel[sel.length - 1].idx === idx) strokeMap.set(idx, [...v]);
        }
        st.drag = { mode: 'grab', cam, w, h, sx: e.clientX, sy: e.clientY, depth: hit.dist, sel, strokeMap };
      } else {
        const rad = parseFloat($('m3d-rad')?.value || '0.45'), str = parseFloat($('m3d-str')?.value || '0.35');
        applyBrushAt(hit.pt, hit.normal, st.tool, rad, str, null, !!(st.invertTool ^ e.shiftKey), strokeMap);
        st.drag = { mode: 'sculpt', cam, w, h, strokeMap };
        m3dRender();
      }
    });

    targetEl.addEventListener('pointermove', e => {
      if (window.BtBrush && !st.drag) window.BtBrush.sampleEvent(e, null);
      const r = targetEl.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      const w = r.width || 300, h = r.height || 200;
      const cam = getCam();
      if (!st.drag) {
        const onlySelHover = st.tool === 'paint' || st.tool === 'grab' || st.tool === 'inflate' || st.tool === 'smooth' || st.tool === 'flatten';
        st.hoverHit = st.tool === 'orbit' ? null : pickSurface(sx, sy, w, h, cam, onlySelHover);
        m3dRender();
        return;
      }
      if (st.drag.rightClick && !st.drag.moved && Math.hypot(e.clientX - st.drag.sx, e.clientY - st.drag.sy) > 4) {
        st.drag.moved = true;
      }
      if (st.drag.mode === 'rmb') return;
      if (st.drag.mode === 'orbit') {
        st.drag.cam.yaw = st.drag.yaw - (e.clientX - st.drag.sx) * 0.45;
        st.drag.cam.pitch = Math.max(-85, Math.min(85, st.drag.pitch + (e.clientY - st.drag.sy) * 0.35));
        m3dRender();
      } else if (st.drag.mode === 'moveObj') {
        const dxPx = e.clientX - st.drag.sx, dyPx = e.clientY - st.drag.sy;
        const c = st.drag.center;
        if (st.drag.scaleMode) {
          const sc = Math.max(0.15, 1 + dxPx * 0.008);
          for (const vi of st.drag.vertIds) {
            const orig = st.drag.strokeMap.get(vi);
            st.mesh.verts[vi] = [c[0] + (orig[0] - c[0]) * sc, c[1] + (orig[1] - c[1]) * sc, c[2] + (orig[2] - c[2]) * sc];
          }
          (st.drag.origJoints || []).forEach(oj => {
            oj.j.x = c[0] + (oj.x - c[0]) * sc;
            oj.j.y = c[1] + (oj.y - c[1]) * sc;
            oj.j.z = c[2] + (oj.z - c[2]) * sc;
          });
        } else if (st.drag.rotMode) {
          const ry = dxPx * 0.012, rx = dyPx * 0.012;
          const cy = Math.cos(ry), sy = Math.sin(ry), cx = Math.cos(rx), sx = Math.sin(rx);
          for (const vi of st.drag.vertIds) {
            const orig = st.drag.strokeMap.get(vi);
            const px = orig[0] - c[0], py = orig[1] - c[1], pz = orig[2] - c[2];
            const x1 = px * cy + pz * sy, z1 = -px * sy + pz * cy;
            const y2 = py * cx - z1 * sx, z2 = py * sx + z1 * cx;
            st.mesh.verts[vi] = [c[0] + x1, c[1] + y2, c[2] + z2];
          }
          (st.drag.origJoints || []).forEach(oj => {
            const px = oj.x - c[0], py = oj.y - c[1], pz = oj.z - c[2];
            const x1 = px * cy + pz * sy, z1 = -px * sy + pz * cy;
            const y2 = py * cx - z1 * sx, z2 = py * sx + z1 * cx;
            oj.j.x = c[0] + x1; oj.j.y = c[1] + y2; oj.j.z = c[2] + z2;
          });
        } else {
          const b = camBasis(st.drag.cam);
          const f = ((st.drag.h || 480) * 0.5) / Math.tan((st.cam.fov * 0.5) * DEG);
          const worldPerPx = st.drag.depth / f;
          const dv = vAdd(vScale(b.right, dxPx * worldPerPx), vScale(b.up, -dyPx * worldPerPx));
          for (const vi of st.drag.vertIds) {
            const orig = st.drag.strokeMap.get(vi);
            st.mesh.verts[vi] = [orig[0] + dv[0], orig[1] + dv[1], orig[2] + dv[2]];
          }
          (st.drag.origJoints || []).forEach(oj => {
            oj.j.x = oj.x + dv[0]; oj.j.y = oj.y + dv[1]; oj.j.z = oj.z + dv[2];
          });
        }
        rebuildTopology();
        m3dRender();
      } else if (st.drag.mode === 'grab') {
        const b = camBasis(st.drag.cam);
        const f = ((st.drag.h || 480) * 0.5) / Math.tan((st.cam.fov * 0.5) * DEG);
        const worldPerPx = st.drag.depth / f;
        const dx = (e.clientX - st.drag.sx) * worldPerPx, dy = -(e.clientY - st.drag.sy) * worldPerPx;
        const dv = vAdd(vScale(b.right, dx), vScale(b.up, dy));
        for (const it of st.drag.sel) {
          const orig = st.drag.strokeMap.get(it.idx);
          st.mesh.verts[it.idx] = [orig[0] + dv[0] * it.w * it.sx, orig[1] + dv[1] * it.w, orig[2] + dv[2] * it.w];
        }
        rebuildTopology();
        m3dRender();
      } else if (st.drag.mode === 'paint') {
        st.penSample = window.BtBrush ? window.BtBrush.sampleEvent(e, st.brushStroke) : null;
        st.drag.stabRaw = { x: sx, y: sy };
        const sp = stabScreen(sx, sy);
        const hit = pickSurface(sp.x, sp.y, st.drag.w, st.drag.h, st.drag.cam, true);
        if (hit) applyPaintHit(hit, st.drag);
        m3dRender();
      } else if (st.drag.mode === 'sculpt') {
        const hit = pickSurface(sx, sy, w, h, st.drag.cam, true);
        if (hit) {
          const rad = parseFloat($('m3d-rad')?.value || '0.45'), str = parseFloat($('m3d-str')?.value || '0.35');
          applyBrushAt(hit.pt, hit.normal, st.tool, rad, str, null, !!(st.invertTool ^ e.shiftKey), st.drag.strokeMap);
          st.hoverHit = hit;
          m3dRender();
        }
      }
    });

    const endDrag = (e) => {
      const drag = st.drag;
      // Compensação do estabilizador: alcança o ponto real ao soltar,
      // dentro do mesmo snapshot/undo da pintura.
      if (e && e.type === 'pointerup' && drag && drag.mode === 'paint' && drag.stabRaw &&
          window.BtBrush && window.BtBrush.finishStabilizer && st.brushStroke) {
        window.BtBrush.finishStabilizer(st.brushStroke, drag.stabRaw).forEach(q => {
          applyPaintHit(pickSurface(q.x, q.y, drag.w, drag.h, drag.cam, true), drag);
        });
      } else if (window.BtBrush && window.BtBrush.cancelStabilizer) {
        window.BtBrush.cancelStabilizer(st.brushStroke);
      }
      st.stabPreview = null;
      if (drag && drag.strokeMap) pushDeltaStroke(drag.strokeMap);
      if (drag && drag.paintSnap) pushUndoSnapshot(drag.paintSnap);
      st.drag = null;
      st.cloneJob = null;
      st.brushStroke = null;
      st.penSample = null;
      if (drag && drag.mode === 'moveObj') syncObjectsUI();
      if (e && e.type === 'pointerup' && drag && drag.rightClick && !drag.moved) {
        const jHit = pickJoint(drag.localX, drag.localY, drag.w, drag.h, drag.cam, 14);
        if (jHit && st.tool === 'joint') {
          removeJointById(jHit.id);
        } else {
          showM3dContextMenu(e.clientX, e.clientY, jHit);
        }
      }
    };
    targetEl.addEventListener('pointerup', endDrag);
    targetEl.addEventListener('pointercancel', endDrag);
  }

  function pickJoint(sx, sy, w, h, camObj, maxR = 14) {
    if (!st.joints || !st.joints.length) return null;
    const basis = camBasis(camObj);
    let best = null, bestD = maxR;
    for (const j of st.joints) {
      const pj = projectPt([j.x, j.y, j.z], w, h, basis);
      if (!pj) continue;
      const d = Math.hypot(pj.sx - sx, pj.sy - sy);
      if (d <= bestD) { bestD = d; best = j; }
    }
    return best;
  }

  function removeJointById(id) {
    const target = st.joints.find(x => x.id === id);
    if (!target) return;
    st.joints.forEach(j => { if (j.parentId === id) j.parentId = target.parentId || null; });
    st.joints = st.joints.filter(x => x.id !== id);
    if (st.selectedJointId === id) st.selectedJointId = st.joints.length ? st.joints[st.joints.length - 1].id : null;
    renderJointsList();
    m3dRender();
    const h = $('m3d-hud');
    if (h) h.textContent = `Junta "${target.name}" removida | Juntas: ${st.joints.length}`;
  }

  function syncInvertBtn() {
    const btn = $('m3d-invert-btn');
    if (!btn) return;
    btn.classList.toggle('active', !!st.invertTool);
    btn.style.borderColor = st.invertTool ? '#f43f5e' : '';
    btn.style.color = st.invertTool ? '#fda4af' : '';
    if (st.tool === 'inflate') {
      btn.textContent = st.invertTool ? '⇄ Modo: − Cavar' : '⇄ Modo: + Agregar';
    } else if (st.tool === 'paint') {
      btn.textContent = st.invertTool ? '⇄ Modo: 🩹 Apagar' : '⇄ Modo: 🖌️ Pintar';
    } else {
      btn.textContent = st.invertTool ? '⇄ Modo: − Invertido' : '⇄ Modo: + Normal';
    }
  }

  window.m3dToggleInvert = function () {
    st.invertTool = !st.invertTool;
    syncInvertBtn();
    m3dRender();
  };

  function hideM3dContextMenu() {
    const el = $('m3d-ctx-menu');
    if (el) el.remove();
  }

  function showM3dContextMenu(cx, cy, jHit) {
    hideM3dContextMenu();
    const menu = document.createElement('div');
    menu.id = 'm3d-ctx-menu';
    menu.style.cssText = 'position:fixed;z-index:99999;min-width:220px;background:#161b22;color:#e6edf3;border:1px solid #30363d;border-radius:8px;padding:6px;box-shadow:0 10px 28px rgba(0,0,0,0.55);font-size:12px;display:flex;flex-direction:column;gap:4px;';
    const mkBtn = (label, onClick, accent) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = `text-align:left;background:${accent || '#21262d'};color:#e6edf3;border:1px solid #30363d;border-radius:5px;padding:5px 8px;cursor:pointer;font-size:11.5px;`;
      b.onmouseenter = () => { b.style.borderColor = '#f59e0b'; };
      b.onmouseleave = () => { b.style.borderColor = '#30363d'; };
      b.onclick = () => { hideM3dContextMenu(); onClick(); };
      return b;
    };
    const mkSep = () => {
      const s = document.createElement('div');
      s.style.cssText = 'height:1px;background:#30363d;margin:2px 0;';
      return s;
    };

    if (jHit) {
      menu.appendChild(mkBtn(`✕ Remover junta "${jHit.name}"`, () => removeJointById(jHit.id), '#4c1d24'));
      menu.appendChild(mkBtn(`🦴 Selecionar "${jHit.name}"`, () => {
        st.selectedJointId = jHit.id;
        renderJointsList();
        m3dRender();
      }));
      menu.appendChild(mkSep());
    }

    if (st.tool === 'inflate') {
      menu.appendChild(mkBtn(
        st.invertTool ? '⇄ Inverter Clay: voltando a + Agregar' : '⇄ Inverter Clay: passar a − Remover',
        () => m3dToggleInvert(),
        st.invertTool ? '#3b1d28' : '#1e293b'
      ));
    } else if (st.tool === 'paint') {
      menu.appendChild(mkBtn(
        st.invertTool ? '⇄ Inverter Pintura: voltar a 🖌️ Pintar' : '⇄ Inverter Pintura: passar a 🩹 Apagar',
        () => m3dToggleInvert(),
        st.invertTool ? '#3b1d28' : '#1e293b'
      ));
    } else if (st.tool === 'joint' && !jHit && st.joints.length) {
      const last = st.joints[st.joints.length - 1];
      menu.appendChild(mkBtn(`✕ Remover última junta (${last.name})`, () => removeJointById(last.id), '#4c1d24'));
    } else {
      menu.appendChild(mkBtn(
        st.invertTool ? '⇄ Desativar modo invertido (−)' : '⇄ Ativar modo invertido (−)',
        () => m3dToggleInvert()
      ));
    }

    menu.appendChild(mkSep());
    const lbl = document.createElement('div');
    lbl.textContent = 'Trocar ferramenta:';
    lbl.style.cssText = 'font-size:10.5px;color:#8b949e;padding:0 4px;';
    menu.appendChild(lbl);

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:4px;';
    const tools = [
      ['orbit', '🔄 Orbitar'],
      ['select', '📦 Sel./Mover'],
      ['grab', '✋ Grab'],
      ['inflate', '🫧 Clay'],
      ['smooth', '〰 Smooth'],
      ['flatten', '▬ Flatten'],
      ['paint', '🖌️ Pintar'],
      ['joint', '🦴 Rig'],
    ];
    for (const [tid, tlabel] of tools) {
      const active = st.tool === tid;
      const tb = mkBtn(tlabel, () => m3dSetTool(tid), active ? '#78350f' : '#21262d');
      if (active) tb.style.borderColor = '#f59e0b';
      grid.appendChild(tb);
    }
    menu.appendChild(grid);

    menu.appendChild(mkSep());
    const symChk = $('m3d-sym');
    if (symChk) {
      menu.appendChild(mkBtn(`⧗ Simetria X: ${symChk.checked ? 'Ligada' : 'Desligada'}`, () => {
        symChk.checked = !symChk.checked;
      }));
    }
    if (st.undo && st.undo.length) {
      menu.appendChild(mkBtn('↶ Desfazer (Ctrl+Z)', () => window.m3dUndo && m3dUndo()));
    }

    document.body.appendChild(menu);
    const mw = menu.offsetWidth || 230, mh = menu.offsetHeight || 240;
    const left = Math.min(window.innerWidth - mw - 8, Math.max(8, cx));
    const top = Math.min(window.innerHeight - mh - 8, Math.max(8, cy));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    const onOutside = ev => {
      if (!menu.contains(ev.target)) {
        hideM3dContextMenu();
        document.removeEventListener('pointerdown', onOutside, true);
        document.removeEventListener('keydown', onEsc, true);
      }
    };
    const onEsc = ev => {
      if (ev.key === 'Escape') {
        hideM3dContextMenu();
        document.removeEventListener('pointerdown', onOutside, true);
        document.removeEventListener('keydown', onEsc, true);
      }
    };
    setTimeout(() => {
      document.addEventListener('pointerdown', onOutside, true);
      document.addEventListener('keydown', onEsc, true);
    }, 0);
  }

  function bindEvents() {
    const sw = $('m3d-single-wrap');
    if (sw) bindCanvasInteractions(sw, () => st.cam, () => true);
    window.addEventListener('keydown', e => {
      const editorsView = $('view-editors');
      const pane = $('ed-pane-model3d');
      if (!editorsView || !editorsView.classList.contains('active') || !pane || pane.style.display === 'none' || pane.offsetParent === null) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        window.m3dUndo();
      } else if ((e.ctrlKey && e.key.toLowerCase() === 'y') || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        window.m3dRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedObjIds && st.selectedObjIds.length) {
        e.preventDefault();
        window.m3dDeleteSelectedObj();
      }
    });
  }

  // ---------------- Código JS, Rig & Exportação ----------------
  window.m3dSetTool = function (t) {
    st.tool = t || 'orbit';
    document.querySelectorAll('.m3d-tool').forEach(b => b.classList.toggle('active', b.dataset.m3dtool === st.tool));
    syncInvertBtn();
    m3dRender();
  };

  window.m3dSetEngine = function (eng, silent) {
    st.engine = eng === 'webgl2' ? 'webgl2' : 'canvas2d';
    if ($('m3d-engine')) $('m3d-engine').value = st.engine;
    if (!silent) m3dRender();
  };

  window.m3dSwitchSide = function (tab) {
    if ($('m3d-side-code')) $('m3d-side-code').style.display = tab === 'code' ? 'flex' : 'none';
    if ($('m3d-side-rig')) $('m3d-side-rig').style.display = tab === 'rig' ? 'flex' : 'none';
    if ($('m3d-side-models')) $('m3d-side-models').style.display = tab === 'models' ? 'flex' : 'none';
    $('m3d-tab-code')?.classList.toggle('on', tab === 'code');
    $('m3d-tab-rig')?.classList.toggle('on', tab === 'rig');
    $('m3d-tab-models')?.classList.toggle('on', tab === 'models');
    if (tab === 'models') renderModelsLibrary();
  };

  function renderMiniMeshPreview(canvas, mesh) {
    if (!canvas || !mesh || !mesh.verts || !mesh.faces) return;
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);
    const basis = camBasis({ yaw: 32, pitch: 22, dist: 3.6 });
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const v of mesh.verts) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const sc = 1.65 / (Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1);
    const nv = mesh.verts.map(v => [(v[0] - cx) * sc, (v[1] - cy) * sc, (v[2] - cz) * sc]);
    const proj = nv.map(v => {
      const rel = vSub(v, basis.eye);
      const x = vDot(rel, basis.right), y = vDot(rel, basis.up), z = vDot(rel, basis.fwd);
      if (z <= 0.1) return null;
      const f = h * 0.95;
      return { sx: w * 0.5 + (x / z) * f, sy: h * 0.5 - (y / z) * f, z };
    });
    const light = vNorm([0.5, 0.8, 0.5]);
    const tris = [];
    const step = mesh.faces.length > 600 ? Math.ceil(mesh.faces.length / 600) : 1;
    for (let i = 0; i < mesh.faces.length; i += step) {
      const [ia, ib, ic] = mesh.faces[i];
      const pa = proj[ia], pb = proj[ib], pc = proj[ic];
      if (!pa || !pb || !pc) continue;
      if ((pb.sx - pa.sx) * (pc.sy - pa.sy) - (pb.sy - pa.sy) * (pc.sx - pa.sx) >= 0) continue;
      const n = vNorm(vCross(vSub(nv[ib], nv[ia]), vSub(nv[ic], nv[ia])));
      const sh = 0.25 + 0.75 * Math.max(0, vDot(n, light));
      tris.push({ pa, pb, pc, z: (pa.z + pb.z + pc.z) / 3, sh });
    }
    tris.sort((a, b) => b.z - a.z);
    for (const t of tris) {
      ctx.fillStyle = `rgb(${Math.round(198 * t.sh)},${Math.round(145 * t.sh)},${Math.round(125 * t.sh)})`;
      ctx.beginPath();
      ctx.moveTo(t.pa.sx, t.pa.sy); ctx.lineTo(t.pb.sx, t.pb.sy); ctx.lineTo(t.pc.sx, t.pc.sy);
      ctx.closePath(); ctx.fill();
    }
  }

  function builtFacesToMesh(built) {
    if (!built || !Array.isArray(built.faces) || !built.faces.length) return null;
    const verts = [], faces = [];
    for (const f of built.faces) {
      if (!f.pts || f.pts.length < 3) continue;
      const i0 = verts.length;
      for (const p of f.pts) verts.push([...p]);
      for (let k = 1; k + 1 < f.pts.length; k++) {
        faces.push([i0, i0 + k, i0 + k + 1]);
      }
    }
    if (!verts.length) return null;
    let minY = Infinity, maxY = -Infinity;
    for (const v of verts) { if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1]; }
    const cy = (minY + maxY) * 0.5;
    const centeredVerts = verts.map(v => [v[0], v[1] - cy, v[2]]);
    const welded = weldMesh(centeredVerts, faces);
    if (built.joints && typeof built.joints === 'object') {
      const parentOf = new Map();
      if (Array.isArray(built.bones)) {
        built.bones.forEach(bn => { if (bn.b && bn.a) parentOf.set(bn.b, bn.a); });
      }
      welded.joints = Object.entries(built.joints).map(([jid, pos]) => ({
        id: jid,
        name: jid,
        parentId: parentOf.get(jid) || null,
        x: pos[0],
        y: pos[1] - cy,
        z: pos[2],
        rx: 0, ry: 0, rz: 0,
      }));
    }
    return welded;
  }

  function renderModelsLibrary() {
    const grid = $('m3d-models-grid');
    if (!grid) return;
    grid.innerHTML = '';
    const entries = [
      { id: 'builtin_bust', name: 'Dorso / Busto', badge: 'Modelador 3D', kind: 'bust', buildMesh: () => primBust() },
      { id: 'builtin_hand', name: 'Mão (Escultura)', badge: 'Modelador 3D', kind: 'hand', buildMesh: () => primHand() },
      { id: 'builtin_mannequin', name: 'Boneco (Escultura)', badge: 'Modelador 3D', kind: 'mannequin', buildMesh: () => primMannequin() },
    ];
    if (window.EdGuide3D && window.EdGuide3D.buildObjectFaces) {
      [
        ['g3d_mannequin', 'Boneco Articulado', () => window.EdGuide3D.makeMannequinObj(1)],
        ['g3d_hand', 'Mão Articulada', () => window.EdGuide3D.makeHandObj(1)],
        ['g3d_bust', 'Dorso / Cabeça', () => window.EdGuide3D.makeBustObj(1)],
      ].forEach(([gid, gname, mk]) => {
        entries.push({
          id: gid,
          name: gname,
          badge: 'Guia 3D',
          kind: 'custom',
          buildMesh: () => {
            const o = mk();
            o.x = 0; o.y = 0; o.z = 0;
            return builtFacesToMesh(window.EdGuide3D.buildObjectFaces(o)) || primBust();
          },
        });
      });
    }
    if (window.EdGuide3DModels && window.EdGuide3DModels.list) {
      window.EdGuide3DModels.list().forEach(m => {
        if (String(m.id || '').startsWith('m3d_')) return;
        entries.push({
          id: m.id,
          name: m.name || m.id,
          badge: m.source === 'server' ? 'Pasta' : 'Custom',
          kind: m.type || 'bust',
          buildMesh: () => {
            if (m.meshData) return m.meshData;
            const b = window.EdGuide3DModels.build({ type: m.type || 'bust', modelId: m.id, scale: 1 });
            return builtFacesToMesh(b) || primBust();
          },
        });
      });
    }
    entries.forEach(item => {
      const card = document.createElement('div');
      card.className = 'mini-btn';
      card.style.cssText = 'position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;padding:5px;text-align:center;background:#161b22;border:1px solid #30363d;border-radius:6px;cursor:pointer;';
      if (item.badge === 'Custom' && window.EdGuide3DModels && window.EdGuide3DModels.unregister) {
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '✕';
        del.title = 'Remover modelo customizado';
        del.style.cssText = 'position:absolute;top:3px;right:3px;background:#4c1d24;color:#fca5a5;border:1px solid #7f1d1d;border-radius:4px;padding:0 4px;font-size:9.5px;cursor:pointer;line-height:14px;';
        del.onclick = ev => {
          ev.stopPropagation();
          if (window.EdGuide3DModels.removeCustomModelPrompt) {
            window.EdGuide3DModels.removeCustomModelPrompt({ id: item.id, name: item.name }, () => renderModelsLibrary());
          } else {
            window.EdGuide3DModels.unregister(item.id);
            renderModelsLibrary();
          }
        };
        card.appendChild(del);
      }
      const cv = document.createElement('canvas');
      cv.width = 110; cv.height = 68;
      cv.style.cssText = 'width:100%;height:68px;border-radius:4px;background:#0d1117;display:block;';
      const nm = document.createElement('span');
      nm.textContent = item.name;
      nm.style.cssText = 'font-size:11px;font-weight:600;color:#e6edf3;line-height:1.2;word-break:break-word;';
      const bd = document.createElement('span');
      bd.textContent = item.badge;
      bd.style.cssText = 'font-size:9.5px;color:#38bdf8;background:rgba(56,189,248,0.12);padding:1px 6px;border-radius:99px;';
      card.append(cv, nm, bd);
      card.onclick = () => {
        if (item.id.startsWith('builtin_')) {
          m3dLoadPrimitive(item.kind);
        } else {
          const m = item.buildMesh();
          if (!m) return;
          if ($('m3d-add-mode')?.checked && st.mesh.verts.length > 0) {
            const dx = (st.objects.length % 2 === 1 ? 1 : -1) * Math.min(1.8, Math.ceil(st.objects.length / 2) * 0.85);
            appendObjectToScene(m.verts, m.faces, item.name, [dx, 0, 0]);
            const newObjId = st.selectedObjIds[0];
            if (Array.isArray(m.joints) && m.joints.length) {
              const pfx = 'j' + st.nextObjNum + '_';
              m.joints.forEach(j => st.joints.push({
                ...j,
                id: pfx + j.id,
                parentId: j.parentId ? pfx + j.parentId : null,
                objId: newObjId,
                x: (j.x || 0) + dx,
              }));
              st.selectedJointId = st.joints[st.joints.length - 1].id;
              renderJointsList();
              m3dRender();
            }
          } else {
            setMesh({ verts: m.verts, faces: m.faces }, true, item.name);
            const oid = st.selectedObjIds[0] || null;
            st.joints = Array.isArray(m.joints) ? m.joints.map(j => ({ ...j, objId: oid })) : [];
            st.selectedJointId = st.joints.length ? st.joints[0].id : null;
            renderJointsList();
            m3dRender();
          }
        }
      };
      grid.appendChild(card);
      try { renderMiniMeshPreview(cv, item.buildMesh()); } catch (e) {}
    });
  }

  window.m3dRefreshModelsSidebar = async function () {
    if (window.EdGuide3DModels && window.EdGuide3DModels.loadFromServer) {
      await window.EdGuide3DModels.loadFromServer();
    }
    renderModelsLibrary();
  };

  if (window.EdGuide3DModels && window.EdGuide3DModels.onChange) {
    window.EdGuide3DModels.onChange(() => renderModelsLibrary());
  }

  window.m3dSwitchRibbon = function (tab, btn) {
    document.querySelectorAll('.m3d-rib-pane').forEach(p => { p.style.display = 'none'; });
    document.querySelectorAll('.m3d-rib-tab').forEach(b => b.classList.remove('active'));
    const pane = $('m3d-rib-' + tab);
    if (pane) pane.style.display = 'flex';
    if (btn) btn.classList.add('active');
  };

  window.m3dNewScene = function () {
    st.mesh = { verts: [], faces: [] };
    st.objects = [];
    st.selectedObjIds = [];
    st.joints = [];
    st.selectedJointId = null;
    st.strokes = [];
    st.undo = [];
    st.redo = [];
    if (st.texCanvas) {
      st.texCanvas.getContext('2d').clearRect(0, 0, st.texCanvas.width, st.texCanvas.height);
      st.texDirty = true;
    }
    st.uvs = [];
    rebuildTopology();
    renderJointsList();
    syncObjectsUI();
    syncHud();
    m3dRender();
    if (window.setStatus) setStatus('Palco 3D limpo! Adicione formas em Objetos & Formas para montar seu modelo.');
  };

  window.m3dSelectObjFromList = function (id) {
    const obj = st.objects.find(o => o.id === id);
    if (!obj) { st.selectedObjIds = []; }
    else if (obj.groupId) { st.selectedObjIds = st.objects.filter(o => o.groupId === obj.groupId).map(o => o.id); }
    else { st.selectedObjIds = [obj.id]; }
    syncObjectsUI();
    m3dRender();
  };

  window.m3dGroupSelected = function () {
    if (st.objects.length < 2) return;
    let targets = st.objects.filter(o => st.selectedObjIds.includes(o.id));
    if (targets.length < 2) {
      const ungrouped = st.objects.filter(o => !o.groupId);
      targets = ungrouped.length >= 2 ? ungrouped : st.objects;
    }
    if (targets.length < 2) {
      if (window.setStatus) setStatus('Adicione pelo menos 2 objetos (ou use 📦 + Shift) para agrupar.');
      return;
    }
    const gid = 'Grupo ' + (st.nextGroupNum++);
    targets.forEach(o => { o.groupId = gid; });
    st.selectedObjIds = targets.map(o => o.id);
    syncObjectsUI();
    m3dRender();
    if (window.setStatus) setStatus(`${targets.length} objetos agrupados em "${gid}".`);
  };

  window.m3dUngroupSelected = function () {
    const gids = new Set(st.objects.filter(o => st.selectedObjIds.includes(o.id) && o.groupId).map(o => o.groupId));
    if (!gids.size) return;
    st.objects.forEach(o => { if (gids.has(o.groupId)) o.groupId = null; });
    syncObjectsUI();
    m3dRender();
    if (window.setStatus) setStatus('Objetos desagrupados.');
  };

  window.m3dDeleteSelectedObj = function () {
    if (!st.selectedObjIds.length) return;
    const selSet = new Set(st.selectedObjIds);
    const keep = st.objects.filter(o => !selSet.has(o.id));
    const newVerts = [], newFaces = [], newObjs = [];
    for (const o of keep) {
      const vBase = newVerts.length, fBase = newFaces.length;
      for (let i = o.vertStart; i < o.vertStart + o.vertCount; i++) newVerts.push([...st.mesh.verts[i]]);
      for (let i = o.faceStart; i < o.faceStart + o.faceCount; i++) {
        const f = st.mesh.faces[i];
        newFaces.push([f[0] - o.vertStart + vBase, f[1] - o.vertStart + vBase, f[2] - o.vertStart + vBase]);
      }
      newObjs.push({ ...o, vertStart: vBase, faceStart: fBase });
    }
    st.mesh = { verts: newVerts, faces: newFaces };
    st.objects = newObjs;
    st.joints = st.joints.filter(j => !selSet.has(j.objId));
    if (st.selectedJointId && !st.joints.some(j => j.id === st.selectedJointId)) {
      st.selectedJointId = st.joints.length ? st.joints[0].id : null;
    }
    st.selectedObjIds = newObjs.length ? [newObjs[newObjs.length - 1].id] : [];
    st.undo = []; st.redo = [];
    st.uvs = computeAutoUVs(st.mesh.verts);
    rebuildTopology();
    renderJointsList();
    syncObjectsUI();
    syncHud();
    m3dRender();
  };

  window.m3dApplyObjTransform = function () {
    const selObjs = st.objects.filter(o => st.selectedObjIds.includes(o.id));
    if (!selObjs.length) return;
    const vis = getSelectedVertIndices();
    if (!vis.length) return;
    let cx = 0, cy = 0, cz = 0;
    for (const vi of vis) { const v = st.mesh.verts[vi]; cx += v[0]; cy += v[1]; cz += v[2]; }
    cx /= vis.length; cy /= vis.length; cz /= vis.length;
    const tx = parseFloat($('m3d-bar-px')?.value);
    const ty = parseFloat($('m3d-bar-py')?.value);
    const tz = parseFloat($('m3d-bar-pz')?.value);
    const rx = parseFloat($('m3d-bar-rx')?.value) || 0;
    const ry = parseFloat($('m3d-bar-ry')?.value) || 0;
    const rz = parseFloat($('m3d-bar-rz')?.value) || 0;
    const prim = selObjs[0];
    const drx = (rx - (prim.rx || 0)) * DEG;
    const dry = (ry - (prim.ry || 0)) * DEG;
    const drz = (rz - (prim.rz || 0)) * DEG;
    const dx = isNaN(tx) ? 0 : tx - cx;
    const dy = isNaN(ty) ? 0 : ty - cy;
    const dz = isNaN(tz) ? 0 : tz - cz;
    const strokeMap = new Map();
    const cxA = Math.cos(drx), sxA = Math.sin(drx);
    const cyA = Math.cos(dry), syA = Math.sin(dry);
    const czA = Math.cos(drz), szA = Math.sin(drz);
    for (const vi of vis) {
      const orig = st.mesh.verts[vi];
      strokeMap.set(vi, [...orig]);
      let x = orig[0] - cx, y = orig[1] - cy, z = orig[2] - cz;
      if (drx) { const y1 = y * cxA - z * sxA, z1 = y * sxA + z * cxA; y = y1; z = z1; }
      if (dry) { const x1 = x * cyA + z * syA, z1 = -x * syA + z * cyA; x = x1; z = z1; }
      if (drz) { const x1 = x * czA - y * szA, y1 = x * szA + y * czA; x = x1; y = y1; }
      st.mesh.verts[vi] = [cx + x + dx, cy + y + dy, cz + z + dz];
    }
    selObjs.forEach(o => { o.rx = rx; o.ry = ry; o.rz = rz; });
    const selSet = new Set(st.selectedObjIds);
    st.joints.forEach(j => {
      if (!selSet.has(j.objId)) return;
      let x = j.x - cx, y = j.y - cy, z = j.z - cz;
      if (drx) { const y1 = y * cxA - z * sxA, z1 = y * sxA + z * cxA; y = y1; z = z1; }
      if (dry) { const x1 = x * cyA + z * syA, z1 = -x * syA + z * cyA; x = x1; z = z1; }
      if (drz) { const x1 = x * czA - y * szA, y1 = x * szA + y * czA; x = x1; y = y1; }
      j.x = cx + x + dx; j.y = cy + y + dy; j.z = cz + z + dz;
    });
    pushDeltaStroke(strokeMap);
    rebuildTopology();
    syncObjectsUI();
    m3dRender();
  };

  window.m3dSetObjColor = function (hex) {
    st.objects.forEach(o => { if (st.selectedObjIds.includes(o.id)) o.color = hex; });
    m3dRender();
  };

  window.m3dSetObjSegs = function (val) {
    const segs = Math.max(4, Math.min(32, parseInt(val, 10) || 14));
    const obj = st.objects.find(o => st.selectedObjIds.includes(o.id));
    if (!obj || !['sphere', 'cube', 'cylinder'].includes(obj.kind)) return;
    let cx = 0, cy = 0, cz = 0;
    for (let i = obj.vertStart; i < obj.vertStart + obj.vertCount; i++) {
      const v = st.mesh.verts[i]; cx += v[0]; cy += v[1]; cz += v[2];
    }
    const n = obj.vertCount || 1;
    cx /= n; cy /= n; cz /= n;
    const pm = obj.kind === 'sphere' ? primSphere(0.75, segs)
      : obj.kind === 'cube' ? primCube(1.1, Math.max(2, Math.min(16, segs)))
      : primCylinder(0.55, 1.3, segs);
    const rx = (obj.rx || 0) * DEG, ry = (obj.ry || 0) * DEG, rz = (obj.rz || 0) * DEG;
    const cxA = Math.cos(rx), sxA = Math.sin(rx), cyA = Math.cos(ry), syA = Math.sin(ry), czA = Math.cos(rz), szA = Math.sin(rz);
    const newVerts = pm.verts.map(v => {
      let x = v[0], y = v[1], z = v[2];
      if (rx) { const y1 = y * cxA - z * sxA, z1 = y * sxA + z * cxA; y = y1; z = z1; }
      if (ry) { const x1 = x * cyA + z * syA, z1 = -x * syA + z * cyA; x = x1; z = z1; }
      if (rz) { const x1 = x * czA - y * szA, y1 = x * szA + y * czA; x = x1; y = y1; }
      return [cx + x, cy + y, cz + z];
    });
    const outVerts = [], outFaces = [], outObjs = [];
    for (const o of st.objects) {
      const vBase = outVerts.length, fBase = outFaces.length;
      if (o.id === obj.id) {
        newVerts.forEach(v => outVerts.push(v));
        pm.faces.forEach(f => outFaces.push([f[0] + vBase, f[1] + vBase, f[2] + vBase]));
        outObjs.push({ ...o, vertStart: vBase, vertCount: newVerts.length, faceStart: fBase, faceCount: pm.faces.length, segs });
      } else {
        for (let i = o.vertStart; i < o.vertStart + o.vertCount; i++) outVerts.push([...st.mesh.verts[i]]);
        for (let i = o.faceStart; i < o.faceStart + o.faceCount; i++) {
          const f = st.mesh.faces[i];
          outFaces.push([f[0] - o.vertStart + vBase, f[1] - o.vertStart + vBase, f[2] - o.vertStart + vBase]);
        }
        outObjs.push({ ...o, vertStart: vBase, faceStart: fBase });
      }
    }
    st.mesh = { verts: outVerts, faces: outFaces };
    st.objects = outObjs;
    st.undo = []; st.redo = [];
    st.uvs = computeAutoUVs(st.mesh.verts);
    rebuildTopology();
    syncObjectsUI();
    syncHud();
    m3dRender();
  };

  window.m3dLoadPrimitive = function (kind) {
    const labels = {
      sphere: 'Esfera', cube: 'Cubo', cylinder: 'Cilindro',
      pyramid: 'Pirâmide', trapezoid: 'Trapézio',
      bust: 'Dorso', hand: 'Mão', mannequin: 'Boneco',
    };
    const defSegs = kind === 'sphere' ? 14 : kind === 'cube' ? 5 : kind === 'cylinder' ? 14 : null;
    const addMode = !!$('m3d-add-mode')?.checked && st.mesh.verts.length > 0;
    if (addMode) {
      const creators = {
        sphere: () => primSphere(0.75, 14),
        cube: () => primCube(1.1, 5),
        cylinder: () => primCylinder(0.55, 1.3, 14),
        pyramid: () => primPyramid(0.78, 1.35, 4),
        trapezoid: () => primTrapezoid(0.42, 0.82, 1.15, 4),
        bust: () => primBust(),
        hand: () => primHand(),
        mannequin: () => primMannequin(),
      };
      const pm = (creators[kind] || creators.sphere)();
      const n = st.objects.length;
      const dx = (n % 2 === 1 ? 1 : -1) * Math.min(1.8, Math.ceil(n / 2) * 0.75);
      appendObjectToScene(pm.verts, pm.faces, `${labels[kind] || 'Forma'} ${st.nextObjNum}`, [dx, 0, 0], { kind, segs: defSegs });
      if (window.setStatus) setStatus(`"${labels[kind] || 'Forma'}" adicionada ao palco! Use a barra acima para Posição, Rotação, Cor e Polígonos.`);
      return;
    }
    const snippets = {
      sphere: 'return sphere(0.95, 16);',
      cube: 'return cube(1.4, 6);',
      cylinder: 'return cylinder(0.7, 1.6, 16);',
      pyramid: 'return pyramid(0.85, 1.4, 4);',
      trapezoid: 'return trapezoid(0.45, 0.85, 1.2, 4);',
      bust: 'return bust();',
      hand: 'return hand();',
      mannequin: 'return mannequin();',
    };
    const code = `// Modelo paramétrico em JS (Ctrl+Enter para atualizar)\n${snippets[kind] || snippets.sphere}`;
    if ($('m3d-code')) $('m3d-code').value = code;
    st.code = code;
    if (kind === 'hand') {
      st.joints = [
        { id: 'wrist', name: 'Pulso', parentId: null, x: 0, y: -0.45, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'thumb', name: 'Polegar', parentId: 'wrist', x: -0.52, y: 0.15, z: 0.08, rx: 0, ry: 0, rz: 0 },
        { id: 'idx', name: 'Indicador', parentId: 'wrist', x: -0.32, y: 0.55, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'mid', name: 'Médio', parentId: 'wrist', x: -0.11, y: 0.60, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'rng', name: 'Anelar', parentId: 'wrist', x: 0.11, y: 0.57, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'pnk', name: 'Mínimo', parentId: 'wrist', x: 0.32, y: 0.50, z: 0, rx: 0, ry: 0, rz: 0 },
      ];
      st.selectedJointId = 'wrist';
    } else if (kind === 'mannequin') {
      st.joints = [
        { id: 'pelvis', name: 'Quadril', parentId: null, x: 0, y: -0.25, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'spine', name: 'Coluna', parentId: 'pelvis', x: 0, y: 0.35, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'head', name: 'Cabeça', parentId: 'spine', x: 0, y: 1.0, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'sh_l', name: 'Ombro E', parentId: 'spine', x: -0.52, y: 0.62, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'sh_r', name: 'Ombro D', parentId: 'spine', x: 0.52, y: 0.62, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'leg_l', name: 'Perna E', parentId: 'pelvis', x: -0.22, y: -0.45, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'leg_r', name: 'Perna D', parentId: 'pelvis', x: 0.22, y: -0.45, z: 0, rx: 0, ry: 0, rz: 0 },
      ];
      st.selectedJointId = 'pelvis';
    } else if (kind === 'bust') {
      st.joints = [
        { id: 'chest', name: 'Tórax', parentId: null, x: 0, y: -0.35, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'neck', name: 'Pescoço', parentId: 'chest', x: 0, y: 0.18, z: 0, rx: 0, ry: 0, rz: 0 },
        { id: 'head', name: 'Cabeça', parentId: 'neck', x: 0, y: 0.72, z: 0, rx: 0, ry: 0, rz: 0 },
      ];
      st.selectedJointId = 'chest';
    }
    renderJointsList();
    const errEl = $('m3d-code-err');
    if (errEl) errEl.textContent = '';
    const singleCreators = {
      sphere: () => primSphere(0.95, 16),
      cube: () => primCube(1.4, 6),
      cylinder: () => primCylinder(0.7, 1.6, 16),
      pyramid: () => primPyramid(0.85, 1.4, 4),
      trapezoid: () => primTrapezoid(0.45, 0.85, 1.2, 4),
      bust: () => primBust(),
      hand: () => primHand(),
      mannequin: () => primMannequin(),
    };
    const singleSegs = kind === 'sphere' ? 16 : kind === 'cube' ? 6 : kind === 'cylinder' ? 16 : null;
    const res = (singleCreators[kind] || singleCreators.sphere)();
    setMesh(res, true, labels[kind] || 'Modelo', { kind, segs: singleSegs });
    const oid = st.selectedObjIds[0] || null;
    st.joints.forEach(j => { j.objId = oid; });
    m3dRender();
  };

  window.m3dMeshToCode = function () {
    const V = getDeformedVerts();
    const F = st.mesh.faces || [];
    if (!V.length || !F.length) {
      if (window.setStatus) setStatus('Palco vazio — adicione ou esculpa um modelo antes de gerar código.');
      return;
    }
    const vStr = V.map(v => `[${+v[0].toFixed(4)},${+v[1].toFixed(4)},${+v[2].toFixed(4)}]`).join(',');
    const fStr = F.map(f => `[${f[0]},${f[1]},${f[2]}]`).join(',');
    const code = `// Modelo convertido para JS (${V.length} vértices, ${F.length} faces)\nconst verts = [${vStr}];\nconst faces = [${fStr}];\nreturn { verts, faces };`;
    st.code = code;
    if ($('m3d-code')) $('m3d-code').value = code;
    if (window.setStatus) setStatus(`Modelo convertido em código JS (${V.length} vértices, ${F.length} faces).`);
  };

  window.m3dRunCode = function (label, meta) {
    const code = $('m3d-code')?.value || st.code;
    st.code = code;
    const errEl = $('m3d-code-err');
    if (errEl) errEl.textContent = '';
    try {
      const fn = new Function('sphere', 'cube', 'cylinder', 'pyramid', 'trapezoid', 'bust', 'hand', 'mannequin', 'merge', 'move', 'scale', code);
      const res = fn(primSphere, primCube, primCylinder, primPyramid, primTrapezoid, primBust, primHand, primMannequin, primMerge, primMove, primScale);
      if (!res || !Array.isArray(res.verts) || !Array.isArray(res.faces)) {
        throw new Error('O script deve retornar { verts, faces } (ex: return sphere(1, 16);).');
      }
      setMesh(res, true, typeof label === 'string' ? label : 'Modelo JS', meta || null);
    } catch (e) {
      if (errEl) errEl.textContent = 'Erro: ' + e.message;
    }
  };

  function renderJointsList() {
    const list = $('m3d-joints-list');
    if (!list) return;
    list.innerHTML = '';
    const objMap = new Map(st.objects.map(o => [o.id, o]));

    const renderJointRow = (j, depth) => {
      const row = document.createElement('div');
      row.className = 'm3d-j-item' + (j.id === st.selectedJointId ? ' on' : '');
      row.style.marginLeft = (depth * 10) + 'px';
      const nm = document.createElement('span');
      nm.style.flex = '1';
      nm.textContent = `${j.name} (${j.x.toFixed(2)}, ${j.y.toFixed(2)}, ${j.z.toFixed(2)})`;
      const del = document.createElement('button');
      del.className = 'ed-layer-btn'; del.textContent = '✕';
      del.onclick = e => {
        e.stopPropagation();
        const snap = takeSceneSnapshot();
        st.joints = st.joints.filter(x => x.id !== j.id);
        if (st.selectedJointId === j.id) st.selectedJointId = null;
        pushUndoSnapshot(snap);
        renderJointsList();
        m3dRender();
      };
      row.onclick = () => { st.selectedJointId = j.id; renderJointsList(); m3dRender(); };
      row.append(nm, del);
      list.appendChild(row);
    };

    const renderFolderTree = (objId, parentFolderId, depth) => {
      const childFolders = st.rigFolders.filter(f => (f.objId || null) === (objId || null) && (f.parentFolderId || null) === (parentFolderId || null));
      childFolders.forEach(fld => {
        const isSel = st.selectedRigFolderId === fld.id;
        const fRow = document.createElement('div');
        fRow.className = 'm3d-j-item' + (isSel ? ' on' : '');
        fRow.style.cssText = `margin-left:${depth * 10}px;background:#1b2330;border-color:${isSel ? '#38bdf8' : '#30363d'};font-weight:600;`;
        const tog = document.createElement('span');
        tog.textContent = fld.collapsed ? '▸' : '▾';
        tog.style.cssText = 'cursor:pointer;width:12px;';
        tog.onclick = e => { e.stopPropagation(); fld.collapsed = !fld.collapsed; renderJointsList(); };
        const fnm = document.createElement('span');
        fnm.style.flex = '1';
        fnm.textContent = `📁 ${fld.name}`;
        const addSub = document.createElement('button');
        addSub.className = 'ed-layer-btn'; addSub.textContent = '+📁'; addSub.title = 'Nova subpasta aqui';
        addSub.onclick = e => { e.stopPropagation(); m3dAddRigFolder(fld.objId, fld.id); };
        const delF = document.createElement('button');
        delF.className = 'ed-layer-btn'; delF.textContent = '✕'; delF.title = 'Remover pasta (mantém juntas no pai)';
        delF.onclick = e => {
          e.stopPropagation();
          st.joints.forEach(j => { if (j.folderId === fld.id) j.folderId = fld.parentFolderId || null; });
          st.rigFolders.forEach(rf => { if (rf.parentFolderId === fld.id) rf.parentFolderId = fld.parentFolderId || null; });
          st.rigFolders = st.rigFolders.filter(rf => rf.id !== fld.id);
          if (st.selectedRigFolderId === fld.id) st.selectedRigFolderId = null;
          renderJointsList();
        };
        fRow.onclick = () => { st.selectedRigFolderId = isSel ? null : fld.id; renderJointsList(); };
        fRow.append(tog, fnm, addSub, delF);
        list.appendChild(fRow);
        if (!fld.collapsed) {
          renderFolderTree(objId, fld.id, depth + 1);
          st.joints.filter(j => (j.objId || null) === (objId || null) && j.folderId === fld.id).forEach(j => renderJointRow(j, depth + 1));
        }
      });
    };

    const groupKeys = [];
    st.objects.forEach(o => {
      if (st.joints.some(j => j.objId === o.id) || st.rigFolders.some(f => f.objId === o.id)) groupKeys.push(o.id);
    });
    if (st.joints.some(j => !j.objId || !objMap.has(j.objId)) || st.rigFolders.some(f => !f.objId || !objMap.has(f.objId))) {
      groupKeys.push(null);
    }

    groupKeys.forEach(oid => {
      const obj = oid ? objMap.get(oid) : null;
      const key = oid || '__none__';
      const collapsed = !!st.collapsedObjRigs[key];
      const count = st.joints.filter(j => (j.objId || null) === (oid || null)).length;
      const hdr = document.createElement('div');
      hdr.className = 'm3d-j-item';
      hdr.style.cssText = 'background:#0f172a;border-color:#334155;font-weight:700;color:#38bdf8;';
      const tog = document.createElement('span');
      tog.textContent = collapsed ? '▸' : '▾';
      tog.style.width = '12px';
      const ttl = document.createElement('span');
      ttl.style.flex = '1';
      ttl.textContent = `${obj ? '📦 ' + obj.name : '🦴 Juntas Gerais'} (${count})`;
      const addF = document.createElement('button');
      addF.className = 'ed-layer-btn'; addF.textContent = '+📁'; addF.title = 'Nova pasta de Rig dentro deste objeto';
      addF.onclick = e => { e.stopPropagation(); m3dAddRigFolder(oid, null); };
      hdr.onclick = () => { st.collapsedObjRigs[key] = !collapsed; renderJointsList(); };
      hdr.append(tog, ttl, addF);
      list.appendChild(hdr);
      if (!collapsed) {
        renderFolderTree(oid, null, 1);
        st.joints.filter(j => (j.objId || null) === (oid || null) && !j.folderId).forEach(j => renderJointRow(j, 1));
      }
    });

    const sel = st.joints.find(j => j.id === st.selectedJointId);
    if ($('m3d-joint-pose')) $('m3d-joint-pose').style.display = sel ? 'block' : 'none';
    if (sel) {
      if ($('m3d-j-name')) $('m3d-j-name').textContent = sel.name;
      const syncAxis = (ax, minK, maxK, sliderId, minId, maxId) => {
        const lo = sel[minK] != null ? sel[minK] : -150;
        const hi = sel[maxK] != null ? sel[maxK] : 150;
        sel[ax] = Math.max(lo, Math.min(hi, sel[ax] || 0));
        const sl = $(sliderId);
        if (sl) { sl.min = String(lo); sl.max = String(hi); sl.disabled = lo >= hi; sl.value = String(sel[ax]); }
        if ($(minId)) $(minId).value = String(lo);
        if ($(maxId)) $(maxId).value = String(hi);
      };
      syncAxis('rx', 'minRx', 'maxRx', 'm3d-j-rx', 'm3d-j-min-rx', 'm3d-j-max-rx');
      syncAxis('ry', 'minRy', 'maxRy', 'm3d-j-ry', 'm3d-j-min-ry', 'm3d-j-max-ry');
      syncAxis('rz', 'minRz', 'maxRz', 'm3d-j-rz', 'm3d-j-min-rz', 'm3d-j-max-rz');
      const fSel = $('m3d-j-folder');
      if (fSel) {
        fSel.innerHTML = '';
        const rootOpt = document.createElement('option');
        rootOpt.value = '';
        rootOpt.textContent = '📦 Raiz do Objeto';
        fSel.appendChild(rootOpt);
        const addOpts = (pfId, depth) => {
          st.rigFolders.filter(f => (f.objId || null) === (sel.objId || null) && (f.parentFolderId || null) === (pfId || null)).forEach(f => {
            const opt = document.createElement('option');
            opt.value = f.id;
            opt.textContent = `${'  '.repeat(depth)}📁 ${f.name}`;
            fSel.appendChild(opt);
            addOpts(f.id, depth + 1);
          });
        };
        addOpts(null, 0);
        fSel.value = sel.folderId || '';
      }
    }
  }

  window.m3dAddRigFolder = function (objIdOpt, parentFolderIdOpt) {
    let oid = objIdOpt !== undefined ? objIdOpt : null;
    let pfId = parentFolderIdOpt !== undefined ? parentFolderIdOpt : null;
    if (objIdOpt === undefined && st.selectedRigFolderId) {
      const selF = st.rigFolders.find(f => f.id === st.selectedRigFolderId);
      if (selF) { oid = selF.objId; pfId = selF.id; }
    } else if (oid === null) {
      oid = st.selectedObjIds[0] || (st.objects[0] && st.objects[0].id) || null;
    }
    const name = prompt('Nome da pasta de Rig (ex.: Mão Esquerda, Mão Direita, Rosto):', 'Sub-Rig');
    if (!name || !name.trim()) return;
    const id = 'rf_' + Math.random().toString(36).slice(2, 7);
    st.rigFolders.push({ id, name: name.trim(), objId: oid, parentFolderId: pfId, collapsed: false });
    st.selectedRigFolderId = id;
    renderJointsList();
  };

  window.m3dMoveJointToFolder = function (folderId) {
    const sel = st.joints.find(j => j.id === st.selectedJointId);
    if (!sel) return;
    sel.folderId = folderId || null;
    renderJointsList();
  };

  function addJointAt(x, y, z) {
    const snap = takeSceneSnapshot();
    const id = 'j' + (st.joints.length + 1) + '_' + Math.random().toString(36).slice(2, 5);
    const selF = st.selectedRigFolderId ? st.rigFolders.find(f => f.id === st.selectedRigFolderId) : null;
    const oid = selF ? selF.objId : (st.selectedObjIds[0] || (st.objects[0] && st.objects[0].id) || null);
    st.joints.push({ id, name: 'Junta ' + (st.joints.length + 1), parentId: st.selectedJointId, objId: oid, folderId: selF ? selF.id : null, x, y, z, rx: 0, ry: 0, rz: 0 });
    st.selectedJointId = id;
    pushUndoSnapshot(snap);
    renderJointsList();
    m3dRender();
  }

  window.m3dAddJointAuto = () => addJointAt(0, 0, 0);
  window.m3dClearJoints = () => { st.joints = []; st.selectedJointId = null; renderJointsList(); m3dRender(); };
  window.m3dPoseJoint = function (axis, val) {
    const sel = st.joints.find(j => j.id === st.selectedJointId);
    if (!sel) return;
    const cap = axis === 'rx' ? ['minRx', 'maxRx'] : (axis === 'ry' ? ['minRy', 'maxRy'] : ['minRz', 'maxRz']);
    const lo = sel[cap[0]] != null ? sel[cap[0]] : -150;
    const hi = sel[cap[1]] != null ? sel[cap[1]] : 150;
    sel[axis] = Math.max(lo, Math.min(hi, Number(val) || 0));
    m3dRender();
  };

  window.m3dUpdateJointLimits = function () {
    const sel = st.joints.find(j => j.id === st.selectedJointId);
    if (!sel) return;
    const rd = (id, def) => { const v = parseInt($(id)?.value, 10); return isNaN(v) ? def : v; };
    sel.minRx = rd('m3d-j-min-rx', -150); sel.maxRx = Math.max(sel.minRx, rd('m3d-j-max-rx', 150));
    sel.minRy = rd('m3d-j-min-ry', -150); sel.maxRy = Math.max(sel.minRy, rd('m3d-j-max-ry', 150));
    sel.minRz = rd('m3d-j-min-rz', -150); sel.maxRz = Math.max(sel.minRz, rd('m3d-j-max-rz', 150));
    renderJointsList();
    m3dRender();
  };

  window.m3dSetJointLimitPreset = function (preset) {
    const sel = st.joints.find(j => j.id === st.selectedJointId);
    if (!sel) return;
    if (preset === 'free') {
      sel.minRx = -150; sel.maxRx = 150; sel.minRy = -150; sel.maxRy = 150; sel.minRz = -150; sel.maxRz = 150;
    } else if (preset === 'vertical') {
      sel.minRx = -150; sel.maxRx = 150; sel.minRy = 0; sel.maxRy = 0; sel.minRz = 0; sel.maxRz = 0;
    } else if (preset === 'horizontal') {
      sel.minRx = 0; sel.maxRx = 0; sel.minRy = 0; sel.maxRy = 0; sel.minRz = -150; sel.maxRz = 150;
    } else if (preset === 'lock') {
      sel.minRx = 0; sel.maxRx = 0; sel.minRy = 0; sel.maxRy = 0; sel.minRz = 0; sel.maxRz = 0;
    }
    renderJointsList();
    m3dRender();
  };

  function dlText(name, content, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: mime || 'text/plain' }));
    a.download = name;
    a.click();
  }

  // Roda uma exportação/salvamento mostrando a barra antes (o trabalho é síncrono e pode demorar).
  async function withM3dJob(title, detail, fn) {
    const job = progressJob(title, detail);
    await new Promise(r => setTimeout(r, 0));
    try {
      fn();
      job.done('Arquivo gerado — confira os downloads');
    } catch (e) {
      job.fail((e && e.message) || String(e));
      alert(title + ' falhou: ' + ((e && e.message) || e));
    }
  }

  window.m3dExportObj = function () {
    return withM3dJob('Exportando .OBJ', `${st.mesh.faces.length.toLocaleString('pt-BR')} faces…`, exportObjNow);
  };

  function exportObjNow() {
    const V = getDeformedVerts();
    const lines = ['# BiazziTech Studio 3D'];
    V.forEach(v => lines.push(`v ${v[0].toFixed(4)} ${v[1].toFixed(4)} ${v[2].toFixed(4)}`));
    st.mesh.faces.forEach(f => lines.push(`f ${f[0] + 1} ${f[1] + 1} ${f[2] + 1}`));
    dlText('modelo.obj', lines.join('\n'));
  }

  window.m3dExportStl = function () {
    return withM3dJob('Exportando .STL', `${st.mesh.faces.length.toLocaleString('pt-BR')} faces…`, exportStlNow);
  };

  function exportStlNow() {
    const V = getDeformedVerts();
    const lines = ['solid biazzitech'];
    st.mesh.faces.forEach(([ia, ib, ic]) => {
      const a = V[ia], b = V[ib], c = V[ic];
      const n = vNorm(vCross(vSub(b, a), vSub(c, a)));
      lines.push(`facet normal ${n[0].toFixed(5)} ${n[1].toFixed(5)} ${n[2].toFixed(5)}`, '  outer loop',
        `    vertex ${a[0].toFixed(5)} ${a[1].toFixed(5)} ${a[2].toFixed(5)}`,
        `    vertex ${b[0].toFixed(5)} ${b[1].toFixed(5)} ${b[2].toFixed(5)}`,
        `    vertex ${c[0].toFixed(5)} ${c[1].toFixed(5)} ${c[2].toFixed(5)}`,
        '  endloop', 'endfacet');
    });
    lines.push('endsolid biazzitech');
    dlText('modelo.stl', lines.join('\n'));
  }

  function uvPxFromHit(hit) {
    const tc = ensureTexCanvas();
    const [ia, ib, ic] = st.mesh.faces[hit.faceIdx];
    const ua = st.uvs[ia] || [0, 0], ub = st.uvs[ib] || [0, 0], uc = st.uvs[ic] || [0, 0];
    const [b0, b1, b2] = hit.bary;
    const u = Math.max(0, Math.min(1, ua[0] * b0 + ub[0] * b1 + uc[0] * b2));
    const v = Math.max(0, Math.min(1, ua[1] * b0 + ub[1] * b1 + uc[1] * b2));
    return { tc, u, v, x: u * tc.width, y: v * tc.height };
  }

  function penMap3d(size, opacity) {
    return window.BtBrush && window.BtBrush.mapPressure
      ? window.BtBrush.mapPressure({ size, opacity }, st.penSample)
      : { size, opacity };
  }

  // Pintura na textura UV: o toque vem do motor compartilhado (ui/brush_engine.js).
  function paintUVAt(hit, erase) {
    if (!hit || !hit.bary) return;
    if (!window.BtBrush) { if (window.setStatus) setStatus('⚠ ui/brush_engine.js não carregou — reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    const { tc, u, v, x, y } = uvPxFromHit(hit);
    const ctx = tc.getContext('2d');
    const rPx = Math.max(2, Math.round((parseFloat($('m3d-paint-size')?.value || '4')) * 2.5));
    const op = Math.max(0.1, Math.min(1, (parseFloat($('m3d-paint-op')?.value || '100')) / 100));
    const tip = $('m3d-paint-tip')?.value || 'round';
    const col = $('m3d-paint-col')?.value || '#111111';
    const isClone = tip === 'clone' && !erase;
    if (isClone && !st.cloneJob) return;
    const pen = penMap3d(rPx * 2, op);
    const o = {
      size: pen.size, color: col, opacity: pen.opacity, erase: !!erase, pixel: false,
      shape: tip === 'custom' ? 'tip' : tip === 'clone' ? 'soft' : tip,
      clone: isClone ? st.cloneJob : null,
      stroke: st.brushStroke || null,
    };
    if (!window.BtBrush.gate(st.brushStroke, x, y, o)) return;
    window.BtBrush.stamp(ctx, x, y, o);
    if ($('m3d-sym')?.checked) {
      const symU = (1.5 - u) % 1;
      window.BtBrush.stamp(ctx, (symU < 0 ? symU + 1 : symU) * tc.width, v * tc.height, o);
    }
    st.texDirty = true;
  }

  window.m3dOpenBrushLibrary = function () {
    if (!window.BtBrush) { alert('ui/brush_engine.js não carregou. Reinicie o Studio e recarregue a página (Ctrl+F5).'); return; }
    window.BtBrush.openLibrary({
      onPick: t => {
        // Pincel de arte não entra na pintura 3D: fatiar o recorte ao longo
        // do caminho em espaço UV quebraria nas costuras do mapa — gambiarra.
        // Ele vive nos editores de Imagens e Animação.
        if (window.BtBrush.isArtTip(t)) {
          if (window.setStatus) setStatus(`🎨 "${t.name}" é pincel de arte: ele estica ao longo do caminho nos editores de Imagens e Animação. Na pintura 3D (UV) ele quebraria nas costuras do mapa, então aqui fica desativado — escolha uma ponta comum.`);
          return;
        }
        if ($('m3d-paint-tip')) $('m3d-paint-tip').value = 'custom';
        if (window.setStatus) setStatus(`🖌 Ponta "${t.name}" em uso na pintura 3D (Textura UV).`);
      },
    });
  };
  window.m3dCloneSetSourceMode = function () {
    st.clonePickNext = true;
    if ($('m3d-paint-tip')) $('m3d-paint-tip').value = 'clone';
    if (window.setStatus) setStatus('🎯 Clique no modelo para marcar a ORIGEM do carimbo (no computador também dá Alt+clique).');
  };

  window.m3dPickPaintColor = function (hex) {
    const inp = $('m3d-paint-col');
    if (inp) inp.value = hex;
  };

  window.m3dSetPaintMode = function (mode) {
    st.paintMode = mode === 'uv' ? 'uv' : 'strokes';
    if (st.paintMode === 'uv' && !st.multiView && st.engine !== 'webgl2') {
      m3dSetEngine('webgl2', false);
      if (window.setStatus) setStatus('Textura UV ativada com motor WebGL2.');
    }
  };

  window.m3dClearPaint = function () {
    st.strokes = [];
    if (st.texCanvas) {
      st.texCanvas.getContext('2d').clearRect(0, 0, st.texCanvas.width, st.texCanvas.height);
      st.texDirty = true;
    }
    m3dRender();
    if (window.setStatus) setStatus('Pintura e traços 3D limpos.');
  };

  window.m3dExportTexture = function () {
    const tc = ensureTexCanvas();
    const a = document.createElement('a');
    a.href = tc.toDataURL('image/png');
    a.download = 'textura_3d.png';
    a.click();
  };

  window.m3dSaveProject = function () {
    return withM3dJob('Salvando projeto .bt3d', `${st.mesh.faces.length.toLocaleString('pt-BR')} faces, ${st.objects.length} objeto(s)…`, () => dlText('modelo.bt3d', JSON.stringify({
      mesh: st.mesh,
      objects: st.objects,
      joints: st.joints,
      code: st.code,
      strokes: st.strokes,
      texDataUrl: st.texCanvas ? st.texCanvas.toDataURL('image/png') : ''
    }), 'application/json'));
  };

  window.m3dSaveAsModel = async function () {
    if (!st.mesh || !st.mesh.verts.length || !st.mesh.faces.length) {
      alert('A cena 3D está vazia. Adicione ou importe um objeto antes de salvar como modelo.');
      return;
    }
    const defName = (st.objects[0] && st.objects[0].name) ? st.objects[0].name : 'Meu Modelo';
    const rawName = prompt('Nome do novo Modelo 3D:', defName);
    if (!rawName || !rawName.trim()) return;
    const name = rawName.trim();
    const slug = (name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'modelo_' + Date.now());
    const filename = slug + '.json';
    const defCol = (st.objects[0] && st.objects[0].color) || ($('m3d-obj-col')?.value) || '#cbd5e1';
    const modelJson = {
      id: slug,
      name,
      type: 'bust',
      smooth: true,
      defaultColor: defCol,
      vertices: st.mesh.verts.map(v => [Number(v[0].toFixed(4)), Number(v[1].toFixed(4)), Number(v[2].toFixed(4))]),
      faces: st.mesh.faces.map(f => [f[0], f[1], f[2]]),
      bt3d: {
        objects: st.objects,
        joints: st.joints,
        code: st.code,
        strokes: st.strokes,
      },
    };
    try {
      const r = await fetch('/api/guide3d/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, data: modelJson }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.message || ('HTTP ' + r.status));
      if (window.EdGuide3DModels && window.EdGuide3DModels.loadFromServer) {
        await window.EdGuide3DModels.loadFromServer(true);
      }
      renderModelsLibrary();
      if (window.setStatus) setStatus(`🧩 Modelo "${name}" salvo em ${d.dir || 'models3d'} e atualizado na biblioteca!`);
    } catch (e) {
      alert('Não deu para salvar o modelo: ' + e.message);
    }
  };

  window.m3dLoadProject = function (input) {
    const f = input.files && input.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = async () => {
      const job = progressJob('Abrindo ' + f.name, 'Interpretando projeto…');
      await new Promise(res => setTimeout(res, 0));
      try {
        const d = JSON.parse(r.result);
        job.update(0.5, 'Montando a cena…');
        await new Promise(res => setTimeout(res, 0));
        if (d.code && $('m3d-code')) { $('m3d-code').value = d.code; st.code = d.code; }
        st.joints = Array.isArray(d.joints) ? d.joints : [];
        st.strokes = Array.isArray(d.strokes) ? d.strokes : [];
        if (d.texDataUrl) {
          const im = new Image();
          im.onload = () => {
            const tc = ensureTexCanvas();
            tc.getContext('2d').clearRect(0, 0, tc.width, tc.height);
            tc.getContext('2d').drawImage(im, 0, 0, tc.width, tc.height);
            st.texDirty = true;
            m3dRender();
          };
          im.src = d.texDataUrl;
        }
        if (d.mesh && d.mesh.verts) {
          setMesh(d.mesh, true, f.name.replace(/\.(bt3d|json)$/i, ''));
          if (Array.isArray(d.objects) && d.objects.length) {
            st.objects = d.objects;
            st.selectedObjIds = [d.objects[0].id];
            syncObjectsUI();
            m3dRender();
          }
        }
        renderJointsList();
        job.done(`${(st.mesh.faces || []).length.toLocaleString('pt-BR')} faces carregadas`);
      } catch (e) { job.fail('Arquivo .bt3d inválido.'); alert('Arquivo .bt3d inválido.'); }
    };
    r.readAsText(f);
    input.value = '';
  };

  function normalizeImportedMesh(verts, faces) {
    if (!verts.length || !faces.length) return { verts, faces };
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const v of verts) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
    const sc = 2.2 / span;
    const nv = verts.map(v => [(v[0] - cx) * sc, (v[1] - cy) * sc, (v[2] - cz) * sc]);
    return { verts: nv, faces };
  }

  function parseOBJRaw(txt) {
    const verts = [], faces = [];
    txt.split(/\r?\n/).forEach(line => {
      const s = line.trim();
      if (!s || s.startsWith('#')) return;
      const parts = s.split(/\s+/);
      if (parts[0] === 'v' && parts.length >= 4) {
        verts.push([parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0, parseFloat(parts[3]) || 0]);
      } else if (parts[0] === 'f' && parts.length >= 4) {
        const idx = parts.slice(1).map(tok => {
          const n = parseInt(tok.split('/')[0], 10);
          return n < 0 ? verts.length + n : n - 1;
        }).filter(n => n >= 0 && n < verts.length);
        for (let i = 1; i + 1 < idx.length; i++) faces.push([idx[0], idx[i], idx[i + 1]]);
      }
    });
    return { verts, faces };
  }

  function parseSTLRaw(buf) {
    const u8 = new Uint8Array(buf);
    const head = new TextDecoder().decode(u8.slice(0, Math.min(256, u8.length))).trimStart();
    const isAscii = head.startsWith('solid') && new TextDecoder().decode(u8.slice(0, Math.min(2048, u8.length))).includes('facet');
    const rawVerts = [], rawFaces = [];
    if (isAscii) {
      const txt = new TextDecoder().decode(u8);
      const rx = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
      let m;
      while ((m = rx.exec(txt)) !== null) {
        // mesma conversão Z-up -> Y-up do STL binário (antes o ASCII entrava deitado)
        const x = parseFloat(m[1]) || 0, y = parseFloat(m[2]) || 0, z = parseFloat(m[3]) || 0;
        rawVerts.push([x, z, -y]);
      }
      for (let i = 0; i + 2 < rawVerts.length; i += 3) rawFaces.push([i, i + 1, i + 2]);
    } else if (buf.byteLength >= 84) {
      const dv = new DataView(buf);
      const count = dv.getUint32(80, true);
      const maxTris = Math.min(count, Math.floor((buf.byteLength - 84) / 50));
      for (let t = 0; t < maxTris; t++) {
        const off = 84 + t * 50 + 12;
        const base = rawVerts.length;
        for (let k = 0; k < 3; k++) {
          const vo = off + k * 12;
          // STL costuma usar Z-up; convertemos Z->Y para alinhar no palco
          const x = dv.getFloat32(vo, true), y = dv.getFloat32(vo + 4, true), z = dv.getFloat32(vo + 8, true);
          rawVerts.push([x, z, -y]);
        }
        rawFaces.push([base, base + 1, base + 2]);
      }
    }
    return { verts: rawVerts, faces: rawFaces, ascii: isAscii };
  }

  window.m3dImportMeshFile = function (input) {
    const f = input.files && input.files[0];
    if (!f) return;
    input.value = '';
    importMeshFlow(f).catch(e => alert('Erro ao importar malha: ' + ((e && e.message) || e)));
  };

  // Acima disto a escultura, o Rig e a rotação começam a pesar no navegador.
  const M3D_HEAVY_FACES = 60000;
  const M3D_SUGGEST_FACES = 30000;

  function progressJob(title, detail) {
    if (window.btProgress) return window.btProgress.start(title, detail, { immediate: true });
    return { update() { return this; }, detail() { return this; }, done() {}, fail() {} }; // sem barra: não quebra
  }
  const nextFrame = () => new Promise(r => setTimeout(r, 0));

  async function importMeshFlow(file) {
    const Mesh = window.BtMesh;
    const ext = file.name.split('.').pop().toLowerCase();
    const job = progressJob('Importando ' + file.name, 'Lendo arquivo (' + (Mesh ? Mesh.formatBytes(file.size) : file.size + ' B') + ')…');
    let raw, st0, fmtLabel, parts = null, blendNotes = [];
    try {
      await nextFrame();
      const data = ext === 'obj' ? await file.text() : await file.arrayBuffer();
      job.update(0.25, ext === 'blend' ? 'Lendo o .blend no servidor (pode levar alguns segundos)…' : 'Interpretando geometria…');
      await nextFrame();
      if (ext === 'blend') {
        const b = await readBlendViaServer(file, data);
        raw = b.mesh; parts = b.parts; fmtLabel = b.label; blendNotes = b.notes;
      } else if (ext === 'obj') {
        raw = parseOBJRaw(data);
        fmtLabel = 'OBJ (texto)';
      } else {
        const r = parseSTLRaw(data);
        fmtLabel = r.ascii ? 'STL ASCII' : 'STL binário';
        job.update(0.55, `Unindo vértices repetidos (${r.faces.length.toLocaleString('pt-BR')} triângulos)…`);
        await nextFrame();
        raw = weldMesh(r.verts, r.faces);
      }
      if (!raw.verts.length || !raw.faces.length) throw new Error('Nenhuma geometria válida encontrada no arquivo.');
      job.update(0.85, 'Calculando dados do modelo…');
      await nextFrame();
      st0 = Mesh ? Mesh.stats(raw.verts, raw.faces) : { verts: raw.verts.length, faces: raw.faces.length };
      job.done('Arquivo lido');
    } catch (e) {
      job.fail((e && e.message) || String(e));
      throw e;
    }

    if (!Mesh && window.setStatus) setStatus('⚠ ui/mesh_tools.js não carregou: importando cru, sem tela de opções. Reinicie o Studio.');
    const choice = Mesh ? await askMeshImportOptions(file, fmtLabel, st0) : { mode: 'raw' };
    if (!choice) { if (window.setStatus) setStatus('Importação cancelada.'); return; }

    let mesh = raw;
    if (choice.mode === 'simplify' || choice.smooth > 0) {
      const job2 = progressJob('Preparando ' + file.name, 'Iniciando…');
      try {
        if (choice.mode === 'simplify' && choice.target < mesh.faces.length) {
          mesh = await Mesh.decimate(mesh.verts, mesh.faces, choice.target, {
            onProgress: (p, t) => job2.update(p * (choice.smooth ? 0.6 : 0.95), t),
          });
        }
        if (choice.smooth > 0) {
          const base = choice.mode === 'simplify' ? 0.6 : 0;
          mesh = await Mesh.smooth(mesh.verts, mesh.faces, choice.smooth, {
            onProgress: (p, t) => job2.update(base + p * (0.95 - base), t),
          });
        }
        job2.update(0.97, 'Montando no palco…');
        await nextFrame();
        job2.done(`${mesh.faces.length.toLocaleString('pt-BR')} faces`);
      } catch (e) {
        job2.fail((e && e.message) || String(e));
        throw e;
      }
    }
    const untouched = mesh === raw;
    mesh = normalizeImportedMesh(mesh.verts, mesh.faces);
    if (parts && parts.length && untouched) {
      // .blend sem simplificar: cada objeto do Blender vira um objeto no palco (nome e cor do material)
      const addMode = $('m3d-add-mode')?.checked && st.mesh.verts.length > 0;
      if (!addMode) { st.strokes = []; st.joints = []; }
      parts.forEach((pt, i) => {
        const pv = mesh.verts.slice(pt.vStart, pt.vStart + pt.vCount);
        const pf = mesh.faces.slice(pt.fStart, pt.fStart + pt.fCount).map(f => [f[0] - pt.vStart, f[1] - pt.vStart, f[2] - pt.vStart]);
        const meta = pt.color ? { color: pt.color } : null;
        if (i === 0 && !addMode) setMesh({ verts: pv, faces: pf }, true, pt.name, meta);
        else appendObjectToScene(pv, pf, pt.name, null, meta);
      });
      if (!addMode) renderJointsList();
    } else if ($('m3d-add-mode')?.checked && st.mesh.verts.length > 0) {
      appendObjectToScene(mesh.verts, mesh.faces, file.name);
    } else {
      st.strokes = [];
      st.joints = [];
      setMesh(mesh, true, file.name);
      renderJointsList();
    }
    const how = choice.mode === 'simplify' ? ' (simplificado)' : (choice.mode === 'raw' ? ' (cru)' : '');
    if (window.setStatus) setStatus(`Importado ${file.name}${how}${choice.smooth ? ' + suavizado' : ''}: ${mesh.verts.length.toLocaleString('pt-BR')} vértices, ${mesh.faces.length.toLocaleString('pt-BR')} faces.` + (blendNotes.length ? ' ' + blendNotes.join(' ') : ''));
  }

  // .blend (Blender): o servidor converte (pelo Blender, se instalado, ou pelo leitor em Python)
  // e devolve os objetos; aqui juntamos tudo numa malha, lembrando onde começa cada objeto.
  async function readBlendViaServer(file, buf) {
    const u8 = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    const resp = await fetch('/api/model3d/import-blend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, data: 'data:application/octet-stream;base64,' + btoa(bin), engine: 'auto' }),
    });
    const d = await resp.json().catch(() => ({ ok: false, message: 'resposta inválida do servidor (HTTP ' + resp.status + ')' }));
    if (!d.ok) throw new Error(d.message || 'Falha ao ler .blend');
    const b = d.blend || {};
    const verts = [], faces = [], parts = [];
    const toHex = c => '#' + c.slice(0, 3).map(x => Math.round(Math.max(0, Math.min(1, +x || 0)) * 255).toString(16).padStart(2, '0')).join('');
    for (const o of (b.objects || [])) {
      if (!o.verts || !o.verts.length || !o.faces || !o.faces.length) continue;
      const vStart = verts.length, fStart = faces.length;
      for (const v of o.verts) verts.push([+v[0] || 0, +v[1] || 0, +v[2] || 0]);
      for (const f of o.faces) if (f[0] < o.verts.length && f[1] < o.verts.length && f[2] < o.verts.length) faces.push([f[0] + vStart, f[1] + vStart, f[2] + vStart]);
      parts.push({ name: o.name || 'Objeto', color: Array.isArray(o.color) ? toHex(o.color) : null, vStart, vCount: o.verts.length, fStart, fCount: faces.length - fStart });
    }
    const engine = b.engine === 'blender' ? 'via Blender' : 'leitor Python';
    return {
      mesh: { verts, faces }, parts,
      label: `Blender ${b.version || '?'} · ${engine} · ${parts.length} objeto(s)`,
      notes: b.notes || [],
    };
  }

  // Tela com os dados do modelo e as opções de importação. Resolve com {mode, target, smooth} ou null.
  function askMeshImportOptions(file, fmtLabel, s) {
    return new Promise(resolve => {
      const fmtN = n => Number(n).toLocaleString('pt-BR');
      const heavy = s.faces > M3D_HEAVY_FACES;
      const defTarget = Math.min(s.faces, heavy ? M3D_SUGGEST_FACES : Math.max(4, Math.round(s.faces / 2)));
      const dims = s.size.map(v => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2))).join(' × ');
      const ov = document.createElement('div');
      ov.className = 'bt-modal-overlay';
      ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:2147482000;display:flex;align-items:center;justify-content:center;padding:14px';
      ov.innerHTML = `
<div role="dialog" aria-modal="true" style="background:var(--panel,#161b22);color:var(--text,#e6edf3);border:1px solid var(--border,#30363d);border-radius:12px;max-width:460px;width:100%;max-height:90vh;overflow:auto;padding:16px 18px;font-size:13px;box-shadow:0 12px 40px rgba(0,0,0,.5)">
  <h3 style="margin:0 0 10px;font-size:15px;color:var(--accent,#58a6ff)">📥 Importar modelo 3D</h3>
  <div data-k="name" style="font-weight:600;word-break:break-all;margin-bottom:8px"></div>
  <table style="width:100%;border-collapse:collapse;font-size:12.5px;margin-bottom:10px">
    <tr><td style="color:#8b949e;padding:2px 0">Formato</td><td data-k="fmt" style="text-align:right"></td></tr>
    <tr><td style="color:#8b949e;padding:2px 0">Tamanho do arquivo</td><td data-k="bytes" style="text-align:right"></td></tr>
    <tr><td style="color:#8b949e;padding:2px 0">Polígonos (triângulos)</td><td data-k="faces" style="text-align:right;font-weight:600"></td></tr>
    <tr><td style="color:#8b949e;padding:2px 0">Vértices</td><td data-k="verts" style="text-align:right"></td></tr>
    <tr><td style="color:#8b949e;padding:2px 0">Arestas</td><td data-k="edges" style="text-align:right"></td></tr>
    <tr><td style="color:#8b949e;padding:2px 0">Malha</td><td data-k="closed" style="text-align:right"></td></tr>
    <tr><td style="color:#8b949e;padding:2px 0">Dimensões originais (L × A × P)</td><td data-k="dims" style="text-align:right"></td></tr>
  </table>
  <div data-k="warn" style="display:none;background:rgba(210,153,34,.12);border:1px solid #d29922;color:#e3b341;border-radius:8px;padding:8px 10px;margin-bottom:10px;font-size:12.5px"></div>
  <div style="display:flex;flex-direction:column;gap:8px">
    <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer"><input type="radio" name="m3d-imp-mode" value="simplify"> <span><b>Simplificar</b> para <input data-k="target" type="number" min="4" step="1000" style="width:90px"> faces <span data-k="pct" style="color:#8b949e"></span><br><input data-k="slider" type="range" min="1" max="100" style="width:100%"></span></label>
    <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer"><input type="radio" name="m3d-imp-mode" value="raw"> <span><b>Cru</b> — usar o modelo exatamente como está no arquivo</span></label>
    <label style="display:flex;gap:8px;align-items:center;cursor:pointer;margin-top:2px"><input data-k="smooth" type="checkbox"> <span><b>Suavizar</b> a superfície (tira serrilhado/facetas) — passadas: <input data-k="smoothN" type="number" min="1" max="8" value="2" style="width:44px"></span></label>
  </div>
  <div data-k="est" style="color:#8b949e;font-size:12px;margin-top:8px"></div>
  <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">
    <button class="mini-btn" data-k="cancel">Cancelar</button>
    <button class="mini-btn on" data-k="ok" style="font-weight:600">Importar</button>
  </div>
</div>`;
      const q = k => ov.querySelector(`[data-k="${k}"]`);
      q('name').textContent = file.name;
      q('fmt').textContent = fmtLabel;
      q('bytes').textContent = window.BtMesh.formatBytes(file.size);
      q('faces').textContent = fmtN(s.faces);
      q('verts').textContent = fmtN(s.verts);
      q('edges').textContent = fmtN(s.edges);
      q('closed').textContent = s.closed ? 'Fechada ✔' : `Aberta (${fmtN(s.borderEdges)} arestas de borda)`;
      q('dims').textContent = dims;
      if (heavy) {
        const w = q('warn');
        w.style.display = '';
        w.textContent = `⚠ Este modelo tem ${fmtN(s.faces)} polígonos — acima de ~${fmtN(M3D_HEAVY_FACES)}, esculpir, girar e usar o Rig ficam lentos. Recomendado: simplificar para ~${fmtN(M3D_SUGGEST_FACES)} e suavizar. Se precisar de todos os detalhes, escolha "Cru".`;
      }
      const radios = [...ov.querySelectorAll('input[name="m3d-imp-mode"]')];
      const pick = v => radios.forEach(r => { r.checked = r.value === v; });
      pick(heavy ? 'simplify' : 'raw');
      q('smooth').checked = heavy;
      const target = q('target'), slider = q('slider');
      target.max = String(s.faces);
      const setTarget = n => {
        n = Math.max(4, Math.min(s.faces, Math.round(Number(n) || defTarget)));
        target.value = String(n);
        slider.value = String(Math.max(1, Math.round(n / s.faces * 100)));
        q('pct').textContent = `(${Math.round(n / s.faces * 100)}% do original)`;
        updEst();
      };
      const mode = () => (radios.find(r => r.checked) || {}).value || 'raw';
      const updEst = () => {
        const n = mode() === 'simplify' ? Number(target.value) : s.faces;
        const sm = q('smooth').checked ? ` + suavização (${q('smoothN').value}×)` : '';
        q('est').textContent = `Vai entrar no palco com ~${fmtN(n)} faces${sm}.` + (n > M3D_HEAVY_FACES ? ' ⚠ Ainda pesado para manipular.' : '');
      };
      target.oninput = () => { pick('simplify'); setTarget(target.value); };
      slider.oninput = () => { pick('simplify'); setTarget(s.faces * Number(slider.value) / 100); };
      radios.forEach(r => { r.onchange = updEst; });
      q('smooth').onchange = updEst;
      q('smoothN').oninput = updEst;
      setTarget(defTarget);
      const close = val => { document.removeEventListener('keydown', onKey, true); ov.remove(); resolve(val); };
      const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
      document.addEventListener('keydown', onKey, true);
      q('cancel').onclick = () => close(null);
      ov.addEventListener('mousedown', e => { if (e.target === ov) close(null); });
      q('ok').onclick = () => close({
        mode: mode(),
        target: Math.max(4, Math.min(s.faces, Number(target.value) || defTarget)),
        smooth: q('smooth').checked ? Math.max(1, Math.min(8, parseInt(q('smoothN').value, 10) || 2)) : 0,
      });
      document.body.appendChild(ov);
      setTimeout(() => q('ok').focus(), 0);
    });
  }

  // −Polígonos: reduz ~50% das faces de cada objeto (mantém objetos, nomes e cores; Ctrl+Z desfaz).
  // Avisa (em vez de não fazer nada) quando ui/mesh_tools.js não carregou — típico de painel
  // atualizado com o servidor antigo ainda rodando.
  function meshToolsMissing() {
    const msg = 'As ferramentas de malha (ui/mesh_tools.js) não carregaram. Feche e abra o BiazziTech Studio '
      + '(ou rode o update.ps1) e recarregue a página com Ctrl+F5.';
    if (window.setStatus) setStatus('⚠ ' + msg);
    alert(msg);
  }

  window.m3dReducePolys = async function () {
    const Mesh = window.BtMesh;
    if (!Mesh) { meshToolsMissing(); return; }
    if (!st.mesh.faces.length) {
      if (window.setStatus) setStatus('Não há malha no palco para reduzir.');
      return;
    }
    if (st.mesh.faces.length <= 24) {
      if (window.setStatus) setStatus('O modelo já está no mínimo de polígonos.');
      return;
    }
    const total = st.mesh.faces.length;
    const Mesh2 = Mesh;
    const out = await remeshPerObject('Reduzindo polígonos', async (vs, fs, o, onProgress) => {
      if (fs.length <= 12) return { verts: vs, faces: fs };
      const r = await Mesh2.decimate(vs, fs, Math.ceil(fs.length / 2), { onProgress: (p, t) => onProgress(p, `${o.name || 'Modelo'}: ${t}`) });
      return r.faces.length ? r : { verts: vs, faces: fs }; // não deixa o objeto sumir
    });
    if (out && window.setStatus) setStatus(`Polígonos reduzidos: ${total.toLocaleString('pt-BR')} → ${out.faces.toLocaleString('pt-BR')} faces (Ctrl+Z desfaz).`);
  };

  // Aplica fn(verts, faces, objeto, onProgress) em cada objeto da cena, remonta a malha mantendo
  // nomes/cores/ids e registra UM passo de desfazer/refazer. Devolve {faces} ou null se falhar/ocupado.
  let remeshBusy = false;
  async function remeshPerObject(title, fn) {
    if (remeshBusy) { if (window.setStatus) setStatus('Aguarde: ainda processando a malha…'); return null; }
    remeshBusy = true;
    const before = takeSceneSnapshot();
    const total = st.mesh.faces.length;
    const job = progressJob(title, `${total.toLocaleString('pt-BR')} faces…`);
    try {
      await nextFrame();
      // Objetos precisam cobrir a malha inteira em faixas contíguas; se não cobrirem, processa tudo junto.
      const covF = st.objects.reduce((a, o) => a + (o.faceCount || 0), 0);
      const covV = st.objects.reduce((a, o) => a + (o.vertCount || 0), 0);
      const perObject = st.objects.length > 0 && covF === total && covV === st.mesh.verts.length;
      const objs = perObject ? st.objects : [{ id: null, name: 'Modelo', vertStart: 0, vertCount: st.mesh.verts.length, faceStart: 0, faceCount: total }];
      const outV = [], outF = [], newObjs = [];
      let doneFaces = 0;
      for (const o of objs) {
        const vs = st.mesh.verts.slice(o.vertStart, o.vertStart + o.vertCount);
        const fs = st.mesh.faces.slice(o.faceStart, o.faceStart + o.faceCount).map(f => [f[0] - o.vertStart, f[1] - o.vertStart, f[2] - o.vertStart]);
        const base = doneFaces;
        const r = await fn(vs, fs, o, (p, t) => job.update((base + p * fs.length) / Math.max(1, total), t));
        doneFaces += fs.length;
        job.update(doneFaces / Math.max(1, total), `${o.name || 'Modelo'}: ${r.faces.length.toLocaleString('pt-BR')} faces`);
        const vBase = outV.length, fBase = outF.length;
        r.verts.forEach(v => outV.push(v));
        r.faces.forEach(f => outF.push([f[0] + vBase, f[1] + vBase, f[2] + vBase]));
        if (o.id) newObjs.push({ ...o, vertStart: vBase, vertCount: r.verts.length, faceStart: fBase, faceCount: r.faces.length, segs: null });
      }
      if (perObject) {
        st.mesh = { verts: outV, faces: outF };
        st.objects = newObjs;
        st.uvs = computeAutoUVs(st.mesh.verts);
        rebuildTopology();
        syncObjectsUI();
        syncHud();
        m3dRender();
      } else {
        setMesh({ verts: outV, faces: outF }, false, (st.objects[0] && st.objects[0].name) || 'Modelo');
      }
      pushUndoSnapshot(before);
      job.done(`${total.toLocaleString('pt-BR')} → ${outF.length.toLocaleString('pt-BR')} faces`);
      return { faces: outF.length };
    } catch (e) {
      restoreSceneSnapshot(before);
      job.fail((e && e.message) || String(e));
      return null;
    } finally {
      remeshBusy = false;
    }
  }

  function buildMultiGrid() {
    const grid = $('m3d-multi-grid');
    if (!grid) return;
    grid.innerHTML = '';
    let anyClosed = false;
    st.views.forEach(v => {
      if (v.closed) { anyClosed = true; return; }
      const pane = document.createElement('div');
      pane.className = 'm3d-pane';
      const head = document.createElement('div');
      head.className = 'm3d-pane-head';
      const title = document.createElement('strong');
      title.textContent = v.flipped && v.altLabel ? v.altLabel : v.label;
      title.style.flex = '1';
      if (v.altLabel) {
        const flipBtn = document.createElement('button');
        flipBtn.className = 'mini-btn' + (v.flipped ? ' on' : '');
        flipBtn.style.cssText = 'padding:1px 5px;font-size:10.5px';
        flipBtn.textContent = v.id === 'front' ? (v.flipped ? '⇄ Frente' : '⇄ Costas') : (v.id === 'side' ? (v.flipped ? '⇄ Dir' : '⇄ Esq') : (v.flipped ? '⇄ Sup' : '⇄ Inf'));
        flipBtn.title = 'Alternar lado oposto desta visão';
        flipBtn.onclick = () => {
          v.flipped = !v.flipped;
          if (v.id === 'front') v.yaw = v.flipped ? 180 : 0;
          else if (v.id === 'side') v.yaw = v.flipped ? -90 : 90;
          else if (v.id === 'top') v.pitch = v.flipped ? -89 : 89;
          buildMultiGrid();
          m3dRender();
        };
        head.append(title, flipBtn);
      } else {
        head.appendChild(title);
      }
      const refLbl = document.createElement('label');
      refLbl.className = 'mini-btn';
      refLbl.style.cssText = 'cursor:pointer;padding:1px 5px;font-size:10.5px';
      refLbl.title = 'Carregar imagem 2D de referência não-tangível atrás do modelo';
      refLbl.textContent = '📷 Ref 2D';
      const refInp = document.createElement('input');
      refInp.type = 'file'; refInp.accept = 'image/*'; refInp.style.display = 'none';
      refInp.onchange = () => {
        const f = refInp.files && refInp.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => { v.refUrl = r.result; buildMultiGrid(); m3dRender(); };
        r.readAsDataURL(f);
      };
      refLbl.appendChild(refInp);
      const cls = document.createElement('button');
      cls.className = 'ed-layer-btn'; cls.textContent = '✕'; cls.title = 'Fechar esta visão';
      cls.onclick = () => { v.closed = true; buildMultiGrid(); m3dRender(); };
      head.append(refLbl);
      const zmOut = document.createElement('button');
      zmOut.className = 'ed-layer-btn'; zmOut.textContent = '−'; zmOut.title = 'Afastar zoom';
      zmOut.onclick = () => { v.dist = Math.min(12, +(v.dist * 1.15).toFixed(2)); m3dRender(); };
      const zmIn = document.createElement('button');
      zmIn.className = 'ed-layer-btn'; zmIn.textContent = '+'; zmIn.title = 'Aproximar zoom';
      zmIn.onclick = () => { v.dist = Math.max(1.2, +(v.dist * 0.87).toFixed(2)); m3dRender(); };
      const zmRst = document.createElement('button');
      zmRst.className = 'ed-layer-btn'; zmRst.textContent = '1:1'; zmRst.title = 'Resetar zoom';
      zmRst.onclick = () => { v.dist = v.id === 'iso' ? 4.4 : 4.2; m3dRender(); };
      const popBtn = document.createElement('button');
      popBtn.className = 'ed-layer-btn'; popBtn.textContent = '🗗'; popBtn.title = 'Abrir esta vista em nova janela para edição detalhada';
      popBtn.onclick = () => openViewPopup(v);
      head.append(zmOut, zmIn, zmRst, popBtn);
      if (v.refUrl) {
        const op = document.createElement('input');
        op.type = 'range'; op.min = '0.1'; op.max = '0.9'; op.step = '0.05'; op.value = String(v.refOp || 0.45);
        op.style.width = '42px'; op.title = 'Opacidade da referência 2D';
        op.oninput = () => { v.refOp = parseFloat(op.value); const im = $('m3d-pane-ref-' + v.id); if (im) im.style.opacity = String(v.refOp); };
        const clr = document.createElement('button');
        clr.className = 'ed-layer-btn'; clr.textContent = '🗑'; clr.title = 'Remover referência 2D';
        clr.onclick = () => { v.refUrl = ''; buildMultiGrid(); m3dRender(); };
        head.append(op, clr);
      }
      head.appendChild(cls);

      const body = document.createElement('div');
      body.className = 'm3d-pane-body';
      body.id = 'm3d-pane-body-' + v.id;
      if (v.refUrl) {
        const im = document.createElement('img');
        im.className = 'm3d-ref-img';
        im.id = 'm3d-pane-ref-' + v.id;
        im.src = v.refUrl;
        im.style.opacity = String(v.refOp || 0.45);
        body.appendChild(im);
      }
      const cv = document.createElement('canvas'); cv.id = 'm3d-pane-cv-' + v.id;
      const ov = document.createElement('canvas'); ov.id = 'm3d-pane-ov-' + v.id; ov.style.pointerEvents = 'none';
      body.append(cv, ov);
      bindCanvasInteractions(body, () => v, () => v.id === 'free');
      pane.append(head, body);
      grid.appendChild(pane);
    });
    if ($('m3d-restore-views-btn')) $('m3d-restore-views-btn').style.display = (st.multiView && anyClosed) ? '' : 'none';
  }

  function openViewPopup(v) {
    const existing = st.popups.get(v.id);
    if (existing && existing.win && !existing.win.closed) { existing.win.focus(); return; }
    const win = window.open('', 'm3d_view_' + v.id, 'width=760,height=640,resizable=yes');
    if (!win) { alert('Permita popups para abrir a vista em nova janela.'); return; }
    const lbl = v.flipped && v.altLabel ? v.altLabel : v.label;
    win.document.open();
    win.document.write(`<!DOCTYPE html><html><head><title>Modelador 3D — ${lbl}</title><style>
      html,body{margin:0;height:100%;background:#141820;color:#e6edf3;font-family:system-ui,sans-serif;display:flex;flex-direction:column;overflow:hidden}
      .bar{display:flex;align-items:center;gap:6px;padding:6px 10px;background:#1b212c;border-bottom:1px solid #30363d;font-size:12px}
      button{background:#21262d;color:#e6edf3;border:1px solid #30363d;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:11.5px}
      button:hover{border-color:#f59e0b}
      .stage{position:relative;flex:1;overflow:hidden;cursor:crosshair}
      .stage img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;z-index:1}
      .stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;z-index:2}
      .stage .ov{z-index:4;pointer-events:none}
    </style></head><body>
      <div class="bar"><strong style="flex:1">${lbl} (Edição Sincronizada)</strong>
        <button id="zm-out" title="Afastar">− Zoom</button>
        <button id="zm-in" title="Aproximar">+ Zoom</button>
        <button id="zm-rst" title="Resetar zoom">1:1</button>
      </div>
      <div class="stage" id="pop-stage">
        ${v.refUrl ? `<img src="${v.refUrl}" style="opacity:${v.refOp || 0.45}">` : ''}
        <canvas id="pop-cv"></canvas>
        <canvas id="pop-ov" class="ov"></canvas>
      </div></body></html>`);
    win.document.close();
    const body = win.document.getElementById('pop-stage');
    const cv = win.document.getElementById('pop-cv');
    const ov = win.document.getElementById('pop-ov');
    win.document.getElementById('zm-out').onclick = () => { v.dist = Math.min(12, +(v.dist * 1.15).toFixed(2)); m3dRender(); };
    win.document.getElementById('zm-in').onclick = () => { v.dist = Math.max(1.2, +(v.dist * 0.87).toFixed(2)); m3dRender(); };
    win.document.getElementById('zm-rst').onclick = () => { v.dist = v.id === 'iso' ? 4.4 : 4.2; m3dRender(); };
    bindCanvasInteractions(body, () => v, () => v.id === 'free');
    st.popups.set(v.id, { win, body, cv, ov, view: v });
    win.addEventListener('resize', () => m3dRender());
    win.addEventListener('beforeunload', () => st.popups.delete(v.id));
    setTimeout(() => m3dRender(), 40);
  }

  // ---- Vista única: Livre (padrão) ou um ângulo fixo (frente, costas, lados, topo, baixo, iso) ----
  const SINGLE_VIEW_PRESETS = {
    front: { yaw: 0, pitch: 0 }, back: { yaw: 180, pitch: 0 },
    right: { yaw: 90, pitch: 0 }, left: { yaw: -90, pitch: 0 },
    top: { yaw: 0, pitch: 89 }, bottom: { yaw: 0, pitch: -89 },
    iso: { yaw: 45, pitch: 32 },
  };
  // estado em st (e não em let) porque m3dRender pode rodar antes desta linha durante a carga
  // st.singleView: 'free' | id do ângulo;  st.singleFreeCam: ângulo livre guardado ao ir para uma vista fixa

  window.m3dSetSingleView = function (id) {
    const sel = $('m3d-single-view');
    if (id === 'free' || !SINGLE_VIEW_PRESETS[id]) {
      if (st.singleView && st.singleView !== 'free' && st.singleFreeCam) {
        st.cam.yaw = st.singleFreeCam.yaw;
        st.cam.pitch = st.singleFreeCam.pitch;
      }
      st.singleView = 'free';
      st.singleFreeCam = null;
    } else {
      if (!st.singleView || st.singleView === 'free') st.singleFreeCam = { yaw: st.cam.yaw, pitch: st.cam.pitch };
      const p = SINGLE_VIEW_PRESETS[id];
      st.cam.yaw = p.yaw;
      st.cam.pitch = p.pitch;
      st.singleView = id;
    }
    if (sel && sel.value !== st.singleView) sel.value = st.singleView;
    if (sel) sel.blur(); // devolve o teclado (Ctrl+Z etc.) para o palco
    m3dRender();
  };

  // Orbitou a partir de uma vista fixa? Volta o seletor para "Livre" (o ângulo atual fica).
  function syncSingleViewSelect() {
    if (!st.singleView || st.singleView === 'free') return;
    const p = SINGLE_VIEW_PRESETS[st.singleView];
    if (Math.abs(st.cam.yaw - p.yaw) > 0.01 || Math.abs(st.cam.pitch - p.pitch) > 0.01) {
      st.singleView = 'free';
      st.singleFreeCam = null;
      const sel = $('m3d-single-view');
      if (sel) sel.value = 'free';
    }
  }

  window.m3dToggleMultiView = function () {
    st.multiView = !st.multiView;
    if ($('m3d-single-wrap')) $('m3d-single-wrap').style.display = st.multiView ? 'none' : 'block';
    if ($('m3d-multi-grid')) $('m3d-multi-grid').style.display = st.multiView ? 'grid' : 'none';
    if ($('m3d-views-btn')) $('m3d-views-btn').textContent = st.multiView ? '⬜ 1 Vista (Livre)' : '⊞ 5 Vistas';
    if (st.multiView) buildMultiGrid();
    else if ($('m3d-restore-views-btn')) $('m3d-restore-views-btn').style.display = 'none';
    requestAnimationFrame(() => m3dRender());
  };

  window.m3dRestoreAllViews = function () {
    st.views.forEach(v => { v.closed = false; });
    if (st.multiView) buildMultiGrid();
    requestAnimationFrame(() => m3dRender());
  };

  function registerM3dModelsInGuide() {
    if (!window.EdGuide3DModels || !window.EdGuide3DModels.register) return;
    [
      { id: 'm3d_bust', name: 'Dorso (Modelador 3D)', fn: primBust },
      { id: 'm3d_hand', name: 'Mão (Modelador 3D)', fn: primHand },
      { id: 'm3d_mannequin', name: 'Boneco (Modelador 3D)', fn: primMannequin },
    ].forEach(it => {
      if (window.EdGuide3DModels.get && window.EdGuide3DModels.get(it.id)) return;
      const meshData = it.fn();
      window.EdGuide3DModels.register({
        id: it.id,
        name: it.name,
        type: 'mesh',
        source: 'builtin',
        format: '3d',
        meshData,
        build: () => [],
      });
    });
  }
  registerM3dModelsInGuide();

  window.m3dSendToGuide3D = function () {
    const modelData = { verts: getDeformedVerts().map(v => [...v]), faces: st.mesh.faces.map(f => [...f]), joints: st.joints.map(j => ({ ...j })) };
    window.btCustomMesh3D = modelData;
    if (window.EdGuide3DModels && window.EdGuide3DModels.register) {
      const id = 'custom_sculpt_' + Date.now().toString(36);
      window.EdGuide3DModels.register({
        id,
        name: 'Escultura Custom (' + modelData.verts.length + 'v)',
        type: 'mesh',
        source: 'custom',
        format: '3d',
        meshData: modelData,
        build: () => [],
      });
    }
    if (window.setStatus) setStatus('Modelo 3D registrado para as ferramentas (disponível em 📚 Modelos 3D)! Você também pode salvar em .bt3d / .OBJ / .STL.');
  };

  function syncLightsUI() {
    const sel = $('m3d-light-sel');
    if (sel) {
      sel.innerHTML = '';
      st.lights.forEach(lt => {
        const opt = document.createElement('option');
        opt.value = lt.id;
        opt.textContent = lt.name;
        sel.appendChild(opt);
      });
      if (st.selectedLightId) sel.value = st.selectedLightId;
    }
    const cur = st.lights.find(x => x.id === st.selectedLightId) || st.lights[0];
    if (cur) {
      st.selectedLightId = cur.id;
      if ($('m3d-l-az')) $('m3d-l-az').value = String(cur.az || 0);
      if ($('m3d-l-el')) $('m3d-l-el').value = String(cur.el || 0);
      if ($('m3d-l-int')) $('m3d-l-int').value = String(cur.intensity != null ? cur.intensity : 1);
      if ($('m3d-l-col')) $('m3d-l-col').value = cur.color || '#ffffff';
    }
    if ($('m3d-light-del')) $('m3d-light-del').disabled = st.lights.length <= 1;
  }

  window.m3dSelectLight = function (id) { st.selectedLightId = id; syncLightsUI(); };

  window.m3dAddLight = function () {
    const idx = st.lights.length + 1;
    const id = 'l_' + Date.now().toString(36).slice(-4) + idx;
    st.lights.push({ id, name: 'Luz ' + idx, az: -120, el: 30, intensity: 0.7, color: '#93c5fd' });
    st.selectedLightId = id;
    syncLightsUI();
    m3dRender();
  };

  window.m3dRemoveLight = function () {
    if (st.lights.length <= 1) return;
    st.lights = st.lights.filter(x => x.id !== st.selectedLightId);
    st.selectedLightId = st.lights[0].id;
    syncLightsUI();
    m3dRender();
  };

  window.m3dUpdateLight = function () {
    const cur = st.lights.find(x => x.id === st.selectedLightId);
    if (!cur) return;
    cur.az = parseFloat($('m3d-l-az')?.value || '0') || 0;
    cur.el = parseFloat($('m3d-l-el')?.value || '0') || 0;
    cur.intensity = parseFloat($('m3d-l-int')?.value || '1') || 1;
    cur.color = $('m3d-l-col')?.value || '#ffffff';
    m3dRender();
  };

  window.m3dInitOnce = function () {
    if (st.inited) { m3dRender(); return; }
    st.inited = true;
    st.engine = window.btGetDefault3DEngine ? window.btGetDefault3DEngine() : 'canvas2d';
    if ($('m3d-engine')) $('m3d-engine').value = st.engine;
    if ($('m3d-code')) $('m3d-code').value = st.code;
    bindEvents();
    syncLightsUI();
    window.m3dLoadPrimitive('sphere');
    renderJointsList();
  };
})();

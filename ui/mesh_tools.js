// BiazziTech Studio — ferramentas de malha 3D (sem dependências, sem DOM).
// Usadas pelo Modelador 3D na importação (.STL/.OBJ) e no botão −Polígonos.
//   BtMesh.stats(verts, faces)                 -> números do modelo (faces, vértices, arestas, bordas, caixa)
//   BtMesh.decimate(verts, faces, alvo, opts)  -> reduz faces por agrupamento de vértices (rápido, O(n))
//   BtMesh.smooth(verts, faces, iter, opts)    -> suavização Taubin (não "encolhe" o modelo como a Laplaciana)
// verts: [[x,y,z], ...]   faces: [[a,b,c], ...] (triângulos)
// As funções longas são async e aceitam opts.onProgress(fração 0..1, texto) e cedem a vez ao navegador
// de tempos em tempos, para a barra de progresso andar e a tela não parecer congelada.
(function (root) {
  'use strict';

  const yieldUI = () => new Promise(r => setTimeout(r, 0));
  const SLICE_MS = 40; // tempo máximo de trabalho contínuo antes de ceder a vez

  function makeTicker(onProgress) {
    let last = Date.now();
    return async function tick(frac, text) {
      if (Date.now() - last < SLICE_MS) return;
      last = Date.now();
      if (onProgress) { try { onProgress(Math.max(0, Math.min(1, frac)), text); } catch (e) { /* ignore */ } }
      await yieldUI();
    };
  }

  function stats(verts, faces) {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
    // arestas únicas e arestas de borda (usadas por 1 face só = malha aberta / furos)
    const edgeUse = new Map();
    const n = verts.length + 1;
    for (let i = 0; i < faces.length; i++) {
      const f = faces[i];
      for (let k = 0; k < 3; k++) {
        const a = f[k], b = f[(k + 1) % 3];
        const key = a < b ? a * n + b : b * n + a;
        edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
      }
    }
    let border = 0, nonManifold = 0;
    edgeUse.forEach(c => { if (c === 1) border++; else if (c > 2) nonManifold++; });
    const has = verts.length > 0;
    return {
      verts: verts.length,
      faces: faces.length,
      edges: edgeUse.size,
      borderEdges: border,
      nonManifoldEdges: nonManifold,
      closed: faces.length > 0 && border === 0,
      size: has ? [maxX - minX, maxY - minY, maxZ - minZ] : [0, 0, 0],
      min: has ? [minX, minY, minZ] : [0, 0, 0],
      max: has ? [maxX, maxY, maxZ] : [0, 0, 0],
    };
  }

  // Agrupa vértices numa grade de `res` células no maior eixo; devolve a malha reduzida.
  function clusterOnce(verts, faces, res, bb) {
    const span = Math.max(bb.size[0], bb.size[1], bb.size[2]) || 1;
    const cell = span / res;
    const nx = Math.floor(bb.size[0] / cell) + 1, ny = Math.floor(bb.size[1] / cell) + 1;
    const cellOf = new Map();
    const sum = [];
    const remap = new Int32Array(verts.length);
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      const ix = Math.floor((v[0] - bb.min[0]) / cell), iy = Math.floor((v[1] - bb.min[1]) / cell), iz = Math.floor((v[2] - bb.min[2]) / cell);
      const key = ix + nx * (iy + ny * iz);
      let id = cellOf.get(key);
      if (id === undefined) { id = sum.length; cellOf.set(key, id); sum.push([0, 0, 0, 0]); }
      const s = sum[id];
      s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; s[3]++;
      remap[i] = id;
    }
    const nv = sum.map(s => [s[0] / s[3], s[1] / s[3], s[2] / s[3]]);
    const seen = new Set();
    const nf = [];
    const m = nv.length + 1;
    for (let i = 0; i < faces.length; i++) {
      const a = remap[faces[i][0]], b = remap[faces[i][1]], c = remap[faces[i][2]];
      if (a === b || b === c || a === c) continue;
      // mesma face (mesmos 3 vértices e mesma orientação) só uma vez
      let x = a, y = b, z = c;
      if (y < x && y < z) { x = b; y = c; z = a; } else if (z < x && z < y) { x = c; y = a; z = b; }
      const key = m < 131072 ? (x * m + y) * m + z : x + ',' + y + ',' + z; // número só enquanto cabe em 2^53
      if (seen.has(key)) continue;
      seen.add(key);
      nf.push([a, b, c]);
    }
    // descarta vértices que ficaram sem face
    const used = new Int32Array(nv.length).fill(-1);
    const outV = [];
    for (const f of nf) for (let k = 0; k < 3; k++) if (used[f[k]] < 0) { used[f[k]] = outV.length; outV.push(nv[f[k]]); }
    return { verts: outV, faces: nf.map(f => [used[f[0]], used[f[1]], used[f[2]]]) };
  }

  async function decimate(verts, faces, targetFaces, opts = {}) {
    const tick = makeTicker(opts.onProgress);
    const target = Math.max(4, Math.floor(targetFaces));
    if (faces.length <= target) return { verts: verts.map(v => [...v]), faces: faces.map(f => [...f]) };
    const bb = stats(verts, []);
    // busca binária na resolução da grade até chegar perto do alvo (sem passar dele)
    let lo = 2, hi = Math.max(8, Math.ceil(Math.sqrt(faces.length) * 4));
    let best = null;
    for (let it = 0; it < 14 && lo <= hi; it++) {
      const mid = Math.floor((lo + hi) / 2);
      const r = clusterOnce(verts, faces, mid, bb);
      if (r.faces.length <= target) {
        if (!best || r.faces.length > best.faces.length) best = r;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
      if (best && best.faces.length >= target * 0.92) break;
      await tick((it + 1) / 14, `Simplificando… ${r.faces.length.toLocaleString('pt-BR')} faces`);
    }
    if (!best || !best.faces.length) best = clusterOnce(verts, faces, Math.max(2, lo), bb);
    return best;
  }

  async function smooth(verts, faces, iterations = 2, opts = {}) {
    const tick = makeTicker(opts.onProgress);
    const lambda = opts.lambda ?? 0.5, mu = opts.mu ?? -0.53;
    const n = verts.length;
    const adj = Array.from({ length: n }, () => new Set());
    for (const [a, b, c] of faces) {
      adj[a].add(b); adj[a].add(c); adj[b].add(a); adj[b].add(c); adj[c].add(a); adj[c].add(b);
    }
    const nb = adj.map(s => Array.from(s));
    let cur = verts.map(v => [...v]);
    const total = Math.max(1, iterations) * 2;
    let step = 0;
    for (let it = 0; it < iterations; it++) {
      for (const f of [lambda, mu]) {
        const next = new Array(n);
        for (let i = 0; i < n; i++) {
          const ns = nb[i], v = cur[i];
          if (!ns.length) { next[i] = v; continue; }
          let x = 0, y = 0, z = 0;
          for (let k = 0; k < ns.length; k++) { const w = cur[ns[k]]; x += w[0]; y += w[1]; z += w[2]; }
          const inv = 1 / ns.length;
          next[i] = [v[0] + f * (x * inv - v[0]), v[1] + f * (y * inv - v[1]), v[2] + f * (z * inv - v[2])];
          if ((i & 4095) === 0) await tick((step + i / n) / total, `Suavizando… passada ${it + 1}/${iterations}`);
        }
        cur = next;
        step++;
      }
    }
    return { verts: cur, faces: faces.map(f => [...f]) };
  }

  function formatBytes(b) {
    if (!(b >= 0)) return '—';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(1) + ' MB';
  }

  const api = { stats, decimate, smooth, formatBytes, yieldUI };
  root.BtMesh = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

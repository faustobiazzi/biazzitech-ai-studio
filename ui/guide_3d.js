// Guia 3D para Estudo de Perspectiva, Pose e Luz/Sombra (camada auxiliar não exportável)
(function () {
  const DEG = Math.PI / 180;

  // Tipos de câmera/projeção da Guia 3D (patch v1.10.31). Arquivos antigos
  // não têm estes campos: o padrão é perspectiva + sem foco, exatamente como
  // antes. Os campos novos são opcionais e viajam na cena (JSON) da Guia.
  const CAMERA_PROJECTIONS = ['perspective', 'orthographic', 'fisheye', 'panoramic'];
  const FOCUS_PRESETS = {
    none: { amount: 0, tolerance: Infinity },
    portrait: { amount: 55, tolerance: 0.55 },
    macro: { amount: 85, tolerance: 0.22 },
    landscape: { amount: 25, tolerance: 2.4 },
    tiltshift: { amount: 70, tolerance: Infinity },
  };

  function clampNum(v, lo, hi, def) {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.max(lo, Math.min(hi, n));
  }

  function normalizeCamera(cam) {
    const c = cam || {};
    const dist = clampNum(c.dist, 2.0, 14, 6.2);
    const focusPreset = Object.prototype.hasOwnProperty.call(FOCUS_PRESETS, c.focusPreset)
      ? c.focusPreset : 'none';
    return {
      ...c,
      yaw: clampNum(c.yaw, -180, 180, 0),
      pitch: clampNum(c.pitch, -45, 85, 0),
      dist,
      fov: clampNum(c.fov, 12, 110, 45),
      panX: clampNum(c.panX, -10000, 10000, 0),
      panY: clampNum(c.panY, -10000, 10000, 0),
      projection: CAMERA_PROJECTIONS.includes(c.projection) ? c.projection : 'perspective',
      distortion: clampNum(c.distortion, 0, 100, 65),
      focusPreset,
      focusDist: clampNum(c.focusDist, 1.5, 16, dist),
      focusAmount: clampNum(c.focusAmount, 0, 100, FOCUS_PRESETS[focusPreset].amount),
    };
  }

  // Aplica um preset de foco: define distância/intensidade iniciais coerentes
  // com a distância atual da câmera. Depois o usuário pode ajustar os dois
  // sliders manuais sem perder o perfil (tolerância) do preset.
  function applyFocusPreset(cam, preset) {
    const base = normalizeCamera({ ...(cam || {}), focusPreset: preset });
    const p = base.focusPreset;
    if (p === 'portrait') { base.focusDist = base.dist; base.focusAmount = 55; }
    else if (p === 'macro') { base.focusDist = base.dist; base.focusAmount = 85; }
    else if (p === 'landscape') { base.focusDist = Math.min(16, base.dist * 1.7); base.focusAmount = 25; }
    else if (p === 'tiltshift') { base.focusDist = base.dist; base.focusAmount = 70; }
    else { base.focusAmount = 0; }
    return base;
  }

  // Setter único usado pelos dois editores: aceita string (seletores) e
  // número (sliders), sempre devolvendo a câmera normalizada/clampada.
  function setCameraValue(cam, key, value) {
    const cur = cam || {};
    if (key === 'focusPreset') return applyFocusPreset(cur, String(value || 'none'));
    if (key === 'projection') {
      return normalizeCamera({ ...cur, projection: String(value || 'perspective') });
    }
    return normalizeCamera({ ...cur, [key]: Number(value) });
  }

  // Desfoque (px, antes da escala de tela) pela profundidade real da cena.
  // Tilt-shift é faixa em tela e não usa esta função.
  function focusBlurForDepth(cam, z) {
    const c = normalizeCamera(cam);
    if (c.focusPreset === 'none' || c.focusPreset === 'tiltshift' || c.focusAmount <= 0) return 0;
    const tol = FOCUS_PRESETS[c.focusPreset].tolerance;
    const excess = Math.max(0, Math.abs((Number(z) || 0) - c.focusDist) - tol);
    return Math.min(12, excess * (c.focusAmount / 100) * 6);
  }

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

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '#94a3b8');
    if (!m) return [148, 163, 184];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function makeLightObj(idx, preset) {
    const isWarm = idx === 2;
    return {
      id: 'g3dl_' + Math.random().toString(36).slice(2, 8),
      name: preset === 'moon' ? 'Lua' : (preset === 'torch' ? 'Lanterna' : `Luz ${idx || 1}`),
      az: isWarm ? -55 : 42,
      el: isWarm ? 26 : 52,
      dist: isWarm ? 3.2 : 5.0,
      intensity: isWarm ? 1.25 : 1.15,
      color: isWarm ? '#fde047' : (preset === 'moon' ? '#93c5fd' : '#ffffff'),
      castShadow: true,
    };
  }

  function ensureLights(scene) {
    if (!Array.isArray(scene.lights) || !scene.lights.length) {
      const legacy = scene.light || {};
      scene.lights = [{
        id: 'g3dl_1',
        name: 'Luz 1',
        az: legacy.az != null ? legacy.az : 42,
        el: legacy.el != null ? legacy.el : 52,
        dist: legacy.dist != null ? legacy.dist : 5.0,
        intensity: legacy.intensity != null ? legacy.intensity : 1.15,
        color: '#ffffff',
        castShadow: legacy.castShadow !== false,
      }];
      scene.ambient = legacy.ambient != null ? legacy.ambient : 0.24;
      scene.selectedLightId = 'g3dl_1';
    }
    if (!scene.selectedLightId && scene.lights[0]) scene.selectedLightId = scene.lights[0].id;
    return scene.lights;
  }

  function createDefaultScene() {
    return {
      camera: {
        yaw: 32, pitch: 20, dist: 6.2, fov: 45, panX: 0, panY: 0,
        projection: 'perspective', distortion: 65,
        focusPreset: 'none', focusDist: 6.2, focusAmount: 0,
      },
      ambient: 0.24,
      lights: [makeLightObj(1)],
      selectedLightId: 'g3dl_1',
      objects: [],
      selectedObjId: null,
      selectedJoint: null,
      editFocus: 'object',
    };
  }

  function makeCubeObj(idx) {
    return {
      id: 'g3d_' + Math.random().toString(36).slice(2, 8),
      type: 'cube',
      name: `Cubo ${idx || 1}`,
      x: 0, y: 0, z: 0, rotY: 0,
      w: 1.4, h: 1.4, d: 1.4,
      taperX: 0, taperZ: 0, skewX: 0, skewZ: 0,
      color: '#cbd5e1',
    };
  }

  function makeSphereObj(idx) {
    return {
      id: 'g3d_' + Math.random().toString(36).slice(2, 8),
      type: 'sphere',
      name: `Esfera ${idx || 1}`,
      x: 1.8, y: 0, z: 0, rotY: 0,
      r: 0.75,
      color: '#e2e8f0',
    };
  }

  const POSE_PRESETS = {
    stand: {
      hipY: 1.05,
      spine: [0, 0, 0], head: [0, 0, 0],
      lArm: [0, 0, 14], lFore: [-12, 0, 0],
      rArm: [0, 0, -14], rFore: [-12, 0, 0],
      lThigh: [0, 0, 3], lShin: [4, 0, 0],
      rThigh: [0, 0, -3], rShin: [4, 0, 0],
    },
    walk: {
      hipY: 1.02,
      spine: [6, 8, 0], head: [-4, -6, 0],
      lArm: [28, 0, 10], lFore: [-28, 0, 0],
      rArm: [-26, 0, -10], rFore: [-18, 0, 0],
      lThigh: [-24, 0, 2], lShin: [18, 0, 0],
      rThigh: [26, 0, -2], rShin: [24, 0, 0],
    },
    run: {
      hipY: 0.96,
      spine: [18, 12, 0], head: [-14, -10, 0],
      lArm: [52, 0, 12], lFore: [-78, 0, 0],
      rArm: [-46, 0, -12], rFore: [-68, 0, 0],
      lThigh: [-48, 0, 3], lShin: [64, 0, 0],
      rThigh: [38, 0, -3], rShin: [32, 0, 0],
    },
    sit: {
      hipY: 0.62,
      spine: [8, 0, 0], head: [-4, 0, 0],
      lArm: [-28, 0, 14], lFore: [-45, 0, 0],
      rArm: [-28, 0, -14], rFore: [-45, 0, 0],
      lThigh: [-84, 0, 8], lShin: [86, 0, 0],
      rThigh: [-84, 0, -8], rShin: [86, 0, 0],
    },
    action: {
      hipY: 0.94,
      spine: [14, -28, 0], head: [-8, 24, 0],
      lArm: [-78, 18, 18], lFore: [-18, 0, 0],
      rArm: [34, -12, -26], rFore: [-76, 0, 0],
      lThigh: [-32, 10, 12], lShin: [38, 0, 0],
      rThigh: [28, -10, -12], rShin: [22, 0, 0],
    },
  };

  function clonePose(p) {
    return JSON.parse(JSON.stringify(p));
  }

  const HAND_PRESETS = {
    open: { thumbA: [10, 0, -18], thumbB: [8, 0, -10], indexA: [4, 0, -4], indexB: [6, 0, 0], midA: [2, 0, 0], midB: [5, 0, 0], ringA: [4, 0, 4], ringB: [8, 0, 0], pinkyA: [6, 0, 10], pinkyB: [10, 0, 0] },
    fist: { thumbA: [48, 0, 32], thumbB: [55, 0, 18], indexA: [82, 0, 0], indexB: [88, 0, 0], midA: [84, 0, 0], midB: [88, 0, 0], ringA: [84, 0, 0], ringB: [88, 0, 0], pinkyA: [82, 0, 0], pinkyB: [88, 0, 0] },
    point: { thumbA: [44, 0, 28], thumbB: [48, 0, 14], indexA: [4, 0, 0], indexB: [6, 0, 0], midA: [84, 0, 0], midB: [88, 0, 0], ringA: [84, 0, 0], ringB: [88, 0, 0], pinkyA: [82, 0, 0], pinkyB: [88, 0, 0] },
    peace: { thumbA: [46, 0, 30], thumbB: [50, 0, 16], indexA: [4, 0, -12], indexB: [4, 0, 0], midA: [4, 0, 12], midB: [4, 0, 0], ringA: [84, 0, 0], ringB: [88, 0, 0], pinkyA: [82, 0, 0], pinkyB: [88, 0, 0] },
    grab: { thumbA: [28, 0, 16], thumbB: [36, 0, 12], indexA: [42, 0, 0], indexB: [48, 0, 0], midA: [46, 0, 0], midB: [50, 0, 0], ringA: [48, 0, 0], ringB: [52, 0, 0], pinkyA: [46, 0, 0], pinkyB: [50, 0, 0] },
  };

  function makeHandObj(idx) {
    return {
      id: 'g3d_' + Math.random().toString(36).slice(2, 8),
      type: 'hand',
      name: `Mão ${idx || 1}`,
      side: 'right',
      x: 0, y: 0.25, z: 0, rotY: 0,
      scale: 1.35,
      poseName: 'open',
      pose: clonePose(HAND_PRESETS.open),
      color: '#e2e8f0',
    };
  }

  function makeBustObj(idx) {
    return {
      id: 'g3d_' + Math.random().toString(36).slice(2, 8),
      type: 'bust',
      name: `Dorso ${idx || 1}`,
      x: 0, y: 0, z: 0, rotY: 0,
      scale: 1.25,
      poseName: 'stand',
      pose: { spine: [0, 0, 0], head: [0, 0, 0], lArm: [0, 0, 16], rArm: [0, 0, -16] },
      color: '#cbd5e1',
    };
  }

  function makeMannequinObj(idx) {
    return {
      id: 'g3d_' + Math.random().toString(36).slice(2, 8),
      type: 'mannequin',
      name: `Boneco ${idx || 1}`,
      x: 0, y: 0, z: 0, rotY: 0,
      scale: 1.0,
      poseName: 'stand',
      pose: clonePose(POSE_PRESETS.stand),
      color: '#cbd5e1',
    };
  }

  function getCameraBasis(cam) {
    const c = normalizeCamera(cam);
    const yaw = c.yaw * DEG;
    const pitch = c.pitch * DEG;
    const dist = c.dist;
    // Camera position orbiting around (0, 0.9, 0)
    const target = [0, 0.85, 0];
    const dir = [
      Math.cos(pitch) * Math.sin(yaw),
      Math.sin(pitch),
      Math.cos(pitch) * Math.cos(yaw),
    ];
    const pos = vAdd(target, vScale(dir, dist));
    const fwd = vNorm(vSub(target, pos));
    const worldUp = [0, 1, 0];
    const right = vNorm(vCross(fwd, worldUp));
    const up = vCross(right, fwd);
    return { pos, fwd, right, up, target };
  }

  function projectPt(pt, cam, basis, w, h) {
    const rel = vSub(pt, basis.pos);
    const cz = vDot(rel, basis.fwd);
    if (cz <= 0.15) return null;
    const cx = vDot(rel, basis.right);
    const cy = vDot(rel, basis.up);
    const fov = clampNum(cam && cam.fov, 12, 110, 45);
    const focal = (Math.min(w, h) * 0.52) / Math.tan((fov * 0.5) * DEG);
    const panX = clampNum(cam && cam.panX, -10000, 10000, 0);
    const panY = clampNum(cam && cam.panY, -10000, 10000, 0);
    const proj = (cam && CAMERA_PROJECTIONS.includes(cam.projection)) ? cam.projection : 'perspective';
    let ox, oy, scale = focal / cz;
    if (proj === 'orthographic') {
      // Mesma escala da perspectiva no plano do alvo (cz == dist): trocar de
      // tipo não faz o objeto explodir nem sumir. Dist/FOV seguem mandando
      // no tamanho, só some a convergência das paralelas.
      const dist = clampNum(cam && cam.dist, 2.0, 14, 6.2);
      scale = focal / dist;
      ox = cx * scale;
      oy = cy * scale;
    } else if (proj === 'fisheye' || proj === 'panoramic') {
      const t = clampNum(cam && cam.distortion, 0, 100, 65) / 100;
      const px = (cx / cz) * focal;
      const py = (cy / cz) * focal;
      if (t <= 0) {
        ox = px; oy = py;
      } else if (proj === 'fisheye') {
        // Equidistante (r ∝ θ) misturada com a retilínea pela intensidade:
        // 0% = perspectiva atual, 100% = fisheye forte (~170° no total).
        const r = Math.hypot(cx, cy);
        const theta = Math.atan2(r, cz);
        const halfFov = fov * 0.5;
        const thetaMax = (halfFov + t * Math.max(0, 85 - halfFov)) * DEG;
        const rFish = (Math.min(w, h) * 0.52) * (theta / Math.max(0.05, thetaMax)) * (1 + 0.45 * t);
        const rPersp = Math.hypot(px, py);
        const rOut = (1 - t) * rPersp + t * rFish;
        const k = rPersp > 1e-9 ? rOut / rPersp : 0;
        ox = px * k; oy = py * k;
        scale = focal / cz * Math.max(0.05, k);
      } else {
        // Cilíndrica: X ∝ ângulo horizontal, Y pela altura no cilindro.
        const halfFov = fov * 0.5;
        const alphaMax = (halfFov + t * Math.max(0, 85 - halfFov)) * DEG;
        const focalCyl = (Math.min(w, h) * 0.52) / Math.max(0.05, alphaMax) * (1 + 0.45 * t);
        const cylX = Math.atan2(cx, cz) * focalCyl;
        const cylY = (cy / Math.max(0.15, Math.hypot(cx, cz))) * focalCyl;
        ox = (1 - t) * px + t * cylX;
        oy = (1 - t) * py + t * cylY;
      }
    } else {
      ox = (cx / cz) * focal;
      oy = (cy / cz) * focal;
    }
    return { x: w * 0.5 + panX + ox, y: h * 0.5 + panY - oy, z: cz, scale };
  }

  function cameraNeedsCurve(cam) {
    const c = normalizeCamera(cam);
    return (c.projection === 'fisheye' || c.projection === 'panoramic') && c.distortion > 1;
  }

  // Subdivisão com teto: só em fisheye/panorâmica e só em aresta longa.
  // Devolve polígonos (listas de pontos 3D) a partir de um polígono.
  function subdividePolygon(pts, n) {
    if (!pts || pts.length < 3 || n <= 1) return [pts];
    const lerpPt = (a, b, t) => [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
    const out = [];
    if (pts.length === 4) {
      const [a, b, c, d] = pts;
      const grid = [];
      for (let j = 0; j <= n; j++) {
        const row = [];
        for (let i = 0; i <= n; i++) {
          row.push(lerpPt(lerpPt(a, b, i / n), lerpPt(d, c, i / n), j / n));
        }
        grid.push(row);
      }
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          out.push([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]);
        }
      }
      return out;
    }
    // Triângulo ou polígono maior: leque de triângulos subdivididos.
    for (let k = 1; k + 1 < pts.length; k++) {
      const a = pts[0], b = pts[k], c = pts[k + 1];
      const P = (i, j) => [
        a[0] + (b[0] - a[0]) * (i / n) + (c[0] - a[0]) * (j / n),
        a[1] + (b[1] - a[1]) * (i / n) + (c[1] - a[1]) * (j / n),
        a[2] + (b[2] - a[2]) * (i / n) + (c[2] - a[2]) * (j / n),
      ];
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n - i; j++) {
          out.push([P(i, j), P(i + 1, j), P(i, j + 1)]);
          if (j < n - i - 1) out.push([P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]);
        }
      }
    }
    return out;
  }

  function subdivisionFor(pts, cam, basis, w, h) {
    if (!cameraNeedsCurve(cam)) return 1;
    let maxWorld = 0, maxProj = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      maxWorld = Math.max(maxWorld, vLen(vSub(b, a)));
      const pa = projectPt(a, cam, basis, w, h);
      const pb = projectPt(b, cam, basis, w, h);
      if (pa && pb) maxProj = Math.max(maxProj, Math.hypot(pb.x - pa.x, pb.y - pa.y));
    }
    if (maxWorld < 0.55 && maxProj < 90) return 1;
    const n = Math.max(Math.ceil(maxWorld / 0.35), Math.ceil(maxProj / 70));
    return Math.max(2, Math.min(10, n));
  }

  function getLightPos(light) {
    const az = (light.az != null ? light.az : 42) * DEG;
    const el = (light.el != null ? light.el : 52) * DEG;
    const d = Math.max(1.5, light.dist || 5.0);
    return [
      d * Math.cos(el) * Math.sin(az),
      Math.max(0.4, d * Math.sin(el)) + 0.6,
      d * Math.cos(el) * Math.cos(az),
    ];
  }

  function shadeColor(rgb, normal, center, lightItems, ambientVal) {
    const nNorm = vNorm(normal);
    const amb = Math.max(0.05, Math.min(0.8, ambientVal != null ? ambientVal : 0.24));
    let rAcc = rgb[0] * amb;
    let gAcc = rgb[1] * amb;
    let bAcc = rgb[2] * amb;
    lightItems.forEach(({ light, pos }) => {
      const toL = vSub(pos, center);
      const d = vLen(toL) || 1;
      const lDir = vScale(toL, 1 / d);
      const ndotl = Math.max(0, vDot(nNorm, lDir));
      const refD = Math.max(1.5, light.dist || 5.0);
      const atten = Math.min(1.4, Math.pow(refD / Math.max(1.0, d), 0.75));
      const inten = Math.max(0.1, Math.min(2.5, light.intensity != null ? light.intensity : 1.15));
      const contrib = ndotl * inten * atten * 0.78;
      const lRgb = hexToRgb(light.color || '#ffffff');
      rAcc += rgb[0] * (lRgb[0] / 255) * contrib;
      gAcc += rgb[1] * (lRgb[1] / 255) * contrib;
      bAcc += rgb[2] * (lRgb[2] / 255) * contrib;
    });
    return `rgb(${Math.min(255, Math.round(rAcc))},${Math.min(255, Math.round(gAcc))},${Math.min(255, Math.round(bAcc))})`;
  }

  function shadowPoint(pt, lightPos) {
    if (pt[1] <= 0.001) return [pt[0], 0.002, pt[2]];
    const ly = Math.max(0.3, lightPos[1]);
    const dy = ly - pt[1];
    if (dy <= 0.02) return [pt[0], 0.002, pt[2]];
    const t = ly / dy;
    return [
      lightPos[0] + (pt[0] - lightPos[0]) * t,
      0.002,
      lightPos[2] + (pt[2] - lightPos[2]) * t,
    ];
  }

  function buildCubeFaces(obj) {
    const hw = (obj.w || 1.4) * 0.5;
    const hh = (obj.h || 1.4);
    const hd = (obj.d || 1.4) * 0.5;
    const tx = Math.max(-0.7, Math.min(0.8, obj.taperX || 0));
    const tz = Math.max(-0.7, Math.min(0.8, obj.taperZ || 0));
    const sx = obj.skewX || 0, sz = obj.skewZ || 0;
    const topW = hw * (1 - tx), topD = hd * (1 - tz);
    const raw = [
      [-hw, 0, -hd], [hw, 0, -hd], [hw, 0, hd], [-hw, 0, hd],
      [-topW + sx, hh, -topD + sz], [topW + sx, hh, -topD + sz], [topW + sx, hh, topD + sz], [-topW + sx, hh, topD + sz],
    ];
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const verts = raw.map(p => {
      const rp = applyEuler(p, rot);
      return [rp[0] + (obj.x || 0), rp[1] + (obj.y || 0), rp[2] + (obj.z || 0)];
    });
    // Faces with outward winding
    const idx = [
      [0, 3, 2, 1], // bottom
      [4, 5, 6, 7], // top
      [0, 1, 5, 4], // back
      [2, 3, 7, 6], // front
      [1, 2, 6, 5], // right
      [3, 0, 4, 7], // left
    ];
    const rgb = hexToRgb(obj.color || '#cbd5e1');
    return { verts, faces: idx.map(f => ({ pts: f.map(i => verts[i]), rgb })) };
  }

  function buildSphereFaces(obj) {
    const r = Math.max(0.2, obj.r || 0.75);
    const cx = obj.x || 0, cy = (obj.y || 0) + r, cz = obj.z || 0;
    const rings = 9, segs = 14;
    const grid = [];
    for (let i = 0; i <= rings; i++) {
      const phi = (i / rings) * Math.PI;
      const row = [];
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * Math.PI * 2;
        row.push([
          cx + r * Math.sin(phi) * Math.cos(th),
          cy + r * Math.cos(phi),
          cz + r * Math.sin(phi) * Math.sin(th),
        ]);
      }
      grid.push(row);
    }
    const rgb = hexToRgb(obj.color || '#e2e8f0');
    const faces = [];
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const jn = (j + 1) % segs;
        faces.push({ pts: [grid[i][j], grid[i][jn], grid[i + 1][jn], grid[i + 1][j]], rgb });
      }
    }
    return { verts: grid.flat(), faces };
  }

  function applyEuler(v, eulerDeg) {
    let p = rotX(v, (eulerDeg[0] || 0) * DEG);
    p = rotY(p, (eulerDeg[1] || 0) * DEG);
    return rotZ(p, (eulerDeg[2] || 0) * DEG);
  }
  function unapplyEuler(v, eulerDeg) {
    let p = rotZ(v, -(eulerDeg[2] || 0) * DEG);
    p = rotY(p, -(eulerDeg[1] || 0) * DEG);
    return rotX(p, -(eulerDeg[0] || 0) * DEG);
  }

  function buildArticulatedModel(obj) {
    if (window.EdGuide3DModels) {
      const built = window.EdGuide3DModels.build(obj);
      if (built) return built;
    }
    return obj.type === 'hand' ? buildHandFaces(obj)
      : (obj.type === 'bust' ? buildBustFaces(obj) : buildMannequinFaces(obj));
  }
  function getObjScaleVec(obj, defScale = 1) {
    const s = obj && obj.scale != null ? obj.scale : defScale;
    const sx = obj && obj.scaleX != null ? obj.scaleX : 1;
    const sy = obj && obj.scaleY != null ? obj.scaleY : 1;
    const sz = obj && obj.scaleZ != null ? obj.scaleZ : 1;
    return [s * sx, s * sy, s * sz];
  }
  function vMul(p, sv) { return [p[0] * sv[0], p[1] * sv[1], p[2] * sv[2]]; }

  function computeMannequinJoints(obj) {
    const pose = obj.pose || POSE_PRESETS.stand;
    const sc = obj.scale || 1.0;
    const sv = getObjScaleVec(obj, 1.0);
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0, obj.z || 0];
    const toWorld = p => vAdd(base, applyEuler(vMul(p, sv), rot));

    const hip = [0, pose.hipY != null ? pose.hipY : 1.05, 0];
    const chestDir = applyEuler([0, 0.46, 0], pose.spine || [0, 0, 0]);
    const chest = vAdd(hip, chestDir);
    const neckDir = applyEuler([0, 0.16, 0], pose.spine || [0, 0, 0]);
    const neck = vAdd(chest, neckDir);
    const headDir = applyEuler([0, 0.22, 0], pose.head || [0, 0, 0]);
    const head = vAdd(neck, headDir);

    const shOffL = applyEuler([0.22, -0.04, 0], pose.spine || [0, 0, 0]);
    const shOffR = applyEuler([-0.22, -0.04, 0], pose.spine || [0, 0, 0]);
    const lShoulder = vAdd(chest, shOffL);
    const rShoulder = vAdd(chest, shOffR);

    const lElbow = vAdd(lShoulder, applyEuler([0, -0.32, 0], pose.lArm || [0, 0, 14]));
    const lHand = vAdd(lElbow, applyEuler([0, -0.30, 0], [
      (pose.lArm?.[0] || 0) + (pose.lFore?.[0] || 0),
      (pose.lArm?.[1] || 0) + (pose.lFore?.[1] || 0),
      (pose.lArm?.[2] || 0) + (pose.lFore?.[2] || 0),
    ]));
    const rElbow = vAdd(rShoulder, applyEuler([0, -0.32, 0], pose.rArm || [0, 0, -14]));
    const rHand = vAdd(rElbow, applyEuler([0, -0.30, 0], [
      (pose.rArm?.[0] || 0) + (pose.rFore?.[0] || 0),
      (pose.rArm?.[1] || 0) + (pose.rFore?.[1] || 0),
      (pose.rArm?.[2] || 0) + (pose.rFore?.[2] || 0),
    ]));

    const lHip = vAdd(hip, [0.11, -0.06, 0]);
    const rHip = vAdd(hip, [-0.11, -0.06, 0]);
    const lKnee = vAdd(lHip, applyEuler([0, -0.46, 0], pose.lThigh || [0, 0, 3]));
    const lFoot = vAdd(lKnee, applyEuler([0, -0.46, 0], [
      (pose.lThigh?.[0] || 0) + (pose.lShin?.[0] || 0),
      (pose.lThigh?.[1] || 0) + (pose.lShin?.[1] || 0),
      (pose.lThigh?.[2] || 0) + (pose.lShin?.[2] || 0),
    ]));
    const rKnee = vAdd(rHip, applyEuler([0, -0.46, 0], pose.rThigh || [0, 0, -3]));
    const rFoot = vAdd(rKnee, applyEuler([0, -0.46, 0], [
      (pose.rThigh?.[0] || 0) + (pose.rShin?.[0] || 0),
      (pose.rThigh?.[1] || 0) + (pose.rShin?.[1] || 0),
      (pose.rThigh?.[2] || 0) + (pose.rShin?.[2] || 0),
    ]));

    const rawJoints = { hip, chest, neck, head, lShoulder, lElbow, lHand, rShoulder, rElbow, rHand, lHip, lKnee, lFoot, rHip, rKnee, rFoot };
    const worldJoints = {};
    Object.keys(rawJoints).forEach(k => { worldJoints[k] = toWorld(rawJoints[k]); });
    const bones = [
      { a: 'hip', b: 'chest', r: 0.14 * sc, poseKey: 'spine' },
      { a: 'chest', b: 'neck', r: 0.08 * sc, poseKey: 'spine' },
      { a: 'neck', b: 'head', r: 0.13 * sc, poseKey: 'head' },
      { a: 'lShoulder', b: 'lElbow', r: 0.055 * sc, poseKey: 'lArm' },
      { a: 'lElbow', b: 'lHand', r: 0.045 * sc, poseKey: 'lFore' },
      { a: 'rShoulder', b: 'rElbow', r: 0.055 * sc, poseKey: 'rArm' },
      { a: 'rElbow', b: 'rHand', r: 0.045 * sc, poseKey: 'rFore' },
      { a: 'lHip', b: 'lKnee', r: 0.075 * sc, poseKey: 'lThigh' },
      { a: 'lKnee', b: 'lFoot', r: 0.055 * sc, poseKey: 'lShin' },
      { a: 'rHip', b: 'rKnee', r: 0.075 * sc, poseKey: 'rThigh' },
      { a: 'rKnee', b: 'rFoot', r: 0.055 * sc, poseKey: 'rShin' },
    ];
    return { joints: worldJoints, bones };
  }

  function addLimbPrism(faces, pA, pB, r, rgb) {
    const dir = vSub(pB, pA);
    const len = vLen(dir);
    if (len < 0.001) return;
    const f = vScale(dir, 1 / len);
    const tmp = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = vNorm(vCross(f, tmp));
    const v = vCross(f, u);
    const sides = 6;
    const ringA = [], ringB = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const off = vAdd(vScale(u, Math.cos(a) * r), vScale(v, Math.sin(a) * r));
      ringA.push(vAdd(pA, off));
      ringB.push(vAdd(pB, off));
    }
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      faces.push({ pts: [ringA[i], ringA[n], ringB[n], ringB[i]], rgb });
    }
    faces.push({ pts: ringB, rgb });
  }

  function buildMannequinFaces(obj) {
    const { joints, bones } = computeMannequinJoints(obj);
    const rgb = hexToRgb(obj.color || '#cbd5e1');
    const faces = [];
    bones.forEach(bn => addLimbPrism(faces, joints[bn.a], joints[bn.b], bn.r, rgb));
    // Head volume
    const hd = joints.head;
    const hr = 0.14 * (obj.scale || 1) * (obj.headScale || 1);
    const s = buildSphereFaces({ x: hd[0], y: hd[1] - hr, z: hd[2], r: hr, color: obj.color || '#cbd5e1' });
    faces.push(...s.faces);
    return { joints, bones, faces };
  }

  function buildHandFaces(obj) {
    const pose = obj.pose || HAND_PRESETS.open;
    const sc = obj.scale || 1.35;
    const sv = getObjScaleVec(obj, 1.35);
    const sgn = obj.side === 'left' ? -1 : 1;
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0.25, obj.z || 0];
    const toWorld = p => vAdd(base, applyEuler(vMul(p, sv), rot));

    const wrist = [0, 0.2, 0];
    const palmTop = [0, 0.72, 0];
    const joints = { wrist: toWorld(wrist), palmTop: toWorld(palmTop) };
    const bones = [];
    const faces = [];
    const rgb = hexToRgb(obj.color || '#e2e8f0');

    // Palm box transformed with same X/Y/Z rotation as fingers
    const pw = 0.26, pd = 0.09, py0 = 0.2, py1 = 0.72, topW = pw * 1.08;
    const pv = [
      [-pw, py0, -pd], [pw, py0, -pd], [pw, py0, pd], [-pw, py0, pd],
      [-topW, py1, -pd], [topW, py1, -pd], [topW, py1, pd], [-topW, py1, pd],
    ].map(toWorld);
    [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]].forEach(f => {
      faces.push({ pts: f.map(i => pv[i]), rgb });
    });

    const fingers = [
      { key: 'thumb', base: [-0.24 * sgn, 0.34, 0.04], len1: 0.22, len2: 0.18, r: 0.045, dir: [-0.35 * sgn, 0.85, 0.25] },
      { key: 'index', base: [-0.18 * sgn, 0.72, 0], len1: 0.28, len2: 0.22, r: 0.04, dir: [0, 1, 0] },
      { key: 'mid', base: [-0.05 * sgn, 0.74, 0], len1: 0.32, len2: 0.25, r: 0.042, dir: [0, 1, 0] },
      { key: 'ring', base: [0.08 * sgn, 0.72, 0], len1: 0.29, len2: 0.22, r: 0.04, dir: [0, 1, 0] },
      { key: 'pinky', base: [0.2 * sgn, 0.68, 0], len1: 0.22, len2: 0.17, r: 0.034, dir: [0, 1, 0] },
    ];
    fingers.forEach(fg => {
      const kA = fg.key + 'A', kB = fg.key + 'B';
      const pA = pose[kA] || [0, 0, 0], pB = pose[kB] || [0, 0, 0];
      const angA = [pA[0], pA[1], (pA[2] || 0) * sgn];
      const angB = [pA[0] + pB[0], pA[1] + pB[1], ((pA[2] || 0) + (pB[2] || 0)) * sgn];
      const d1 = applyEuler(vScale(vNorm(fg.dir), fg.len1), angA);
      const j1 = vAdd(fg.base, d1);
      const j2 = vAdd(j1, applyEuler(vScale(vNorm(fg.dir), fg.len2), angB));
      const n0 = fg.key + '_0', n1 = fg.key + '_1', n2 = fg.key + '_2';
      joints[n0] = toWorld(fg.base);
      joints[n1] = toWorld(j1);
      joints[n2] = toWorld(j2);
      bones.push({ a: n0, b: n1, r: fg.r * sc, poseKey: kA });
      bones.push({ a: n1, b: n2, r: fg.r * 0.85 * sc, poseKey: kB });
      addLimbPrism(faces, joints[n0], joints[n1], fg.r * sc, rgb);
      addLimbPrism(faces, joints[n1], joints[n2], fg.r * 0.85 * sc, rgb);
    });
    return { joints, bones, faces, rootKey: 'wrist' };
  }

  function buildBustFaces(obj) {
    const pose = obj.pose || { spine: [0, 0, 0], head: [0, 0, 0] };
    const sc = obj.scale || 1.25;
    const sv = getObjScaleVec(obj, 1.25);
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0, obj.z || 0];
    const toWorld = p => vAdd(base, applyEuler(vMul(p, sv), rot));
    const rgb = hexToRgb(obj.color || '#e2e8f0');
    const faces = [];

    const hip = [0, 0.12, 0];
    const chest = vAdd(hip, applyEuler([0, 0.44, 0], pose.spine || [0, 0, 0]));
    const neckTop = vAdd(chest, applyEuler([0, 0.24, 0], pose.spine || [0, 0, 0]));
    const headBase = vAdd(neckTop, applyEuler([0, 0.04, 0], pose.head || [0, 0, 0]));

    const joints = { hip: toWorld(hip), chest: toWorld(chest), head: toWorld(vAdd(headBase, applyEuler([0, 0.38, 0], pose.head || [0, 0, 0]))) };
    const bones = [{ a: 'hip', b: 'chest', r: 0.18 * sc, poseKey: 'spine' }, { a: 'chest', b: 'head', r: 0.1 * sc, poseKey: 'head' }];

    // 1. Classical sculpted bust torso (rounded bottom -> wide deltoids/chest -> trapezius -> neck)
    const slices = [
      { y: 0.00, rx: 0.15, rz: 0.11, zOff: 0.01 },
      { y: 0.12, rx: 0.30, rz: 0.18, zOff: 0.02 },
      { y: 0.24, rx: 0.44, rz: 0.20, zOff: 0.01 },
      { y: 0.34, rx: 0.46, rz: 0.17, zOff: -0.01 }, // shoulders/deltoid crest
      { y: 0.42, rx: 0.25, rz: 0.14, zOff: -0.01 }, // trapezius/clavicle
      { y: 0.48, rx: 0.135, rz: 0.13, zOff: 0.00 }, // neck base
      { y: 0.66, rx: 0.12, rz: 0.12, zOff: 0.01 },  // neck top
    ];
    const segs = 20;
    const torsoGrid = slices.map(sl => {
      const row = [];
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * Math.PI * 2;
        const c = Math.cos(th), s = Math.sin(th);
        // Subtle sternum/pectoral & clavicle sculpting
        const chestBump = (sl.y >= 0.12 && sl.y <= 0.36 && s > 0) ? 0.028 * Math.pow(s, 2) * (0.4 + 0.6 * Math.abs(c)) : 0;
        const pLocal = [sl.rx * c, sl.y, sl.rz * s + sl.zOff + chestBump];
        row.push(toWorld(vAdd(hip, applyEuler(pLocal, pose.spine || [0, 0, 0]))));
      }
      return row;
    });
    for (let i = 0; i < torsoGrid.length - 1; i++) {
      for (let j = 0; j < segs; j++) {
        const jn = (j + 1) % segs;
        faces.push({ pts: [torsoGrid[i][j], torsoGrid[i + 1][j], torsoGrid[i + 1][jn], torsoGrid[i][jn]], rgb, smooth: true });
      }
    }
    // Cap bottom of bust smoothly
    const botCenter = toWorld(hip);
    for (let j = 0; j < segs; j++) {
      const jn = (j + 1) % segs;
      faces.push({ pts: [botCenter, torsoGrid[0][jn], torsoGrid[0][j]], rgb, smooth: true });
    }

    // 2. Sculpted anatomical head (Asaro-inspired parametric mesh: brow, eye sockets, nose, cheekbones, jaw, lips)
    const hCenter = [0, 0.21, 0.02];
    const rings = 18, hSegs = 24;
    const headGrid = [];
    for (let i = 0; i <= rings; i++) {
      const v = i / rings; // 0 = top of skull, 1 = chin/bottom
      const phi = v * Math.PI;
      const sinP = Math.sin(phi), cosP = Math.cos(phi);
      const row = [];
      for (let j = 0; j < hSegs; j++) {
        const th = (j / hSegs) * Math.PI * 2; // th=0 -> +X, th=PI/2 -> +Z (face front)
        const c = Math.cos(th), s = Math.sin(th);
        // Base cranial/jaw proportions
        let rx = 0.165, ry = 0.23, rz = 0.195;
        // Narrower jaw & chin below v > 0.55
        if (v > 0.52) {
          const jw = (v - 0.52) / 0.48;
          rx *= 1 - 0.42 * jw;
          if (s > 0) rz *= 1 - 0.15 * jw;
        }
        // Flatten temples slightly
        if (v > 0.3 && v < 0.65 && Math.abs(c) > 0.75) rx *= 0.93;

        let px = rx * sinP * c;
        let py = ry * cosP;
        let pz = rz * sinP * s;

        // Facial sculpting on front hemisphere (s > 0)
        if (s > 0.15) {
          const front = Math.max(0, s);
          // Brow ridge (v ~ 0.42)
          const brow = Math.exp(-Math.pow((v - 0.41) / 0.055, 2)) * Math.exp(-Math.pow(c / 0.55, 2));
          pz += 0.022 * brow;
          // Eye sockets (v ~ 0.48, |c| ~ 0.30)
          const eyeL = Math.exp(-Math.pow((v - 0.485) / 0.048, 2)) * Math.exp(-Math.pow((Math.abs(c) - 0.30) / 0.14, 2));
          pz -= 0.026 * eyeL;
          // Subtle eyeball mound inside socket
          const ball = Math.exp(-Math.pow((v - 0.49) / 0.025, 2)) * Math.exp(-Math.pow((Math.abs(c) - 0.30) / 0.075, 2));
          pz += 0.014 * ball;
          // Nose bridge & tip (v ~ 0.44..0.62, c ~ 0)
          const noseRidge = Math.exp(-Math.pow((v - 0.56) / 0.075, 2)) * Math.exp(-Math.pow(c / 0.11, 2));
          const noseTip = Math.exp(-Math.pow((v - 0.61) / 0.035, 2)) * Math.exp(-Math.pow(c / 0.10, 2));
          pz += (0.036 * noseRidge + 0.022 * noseTip) * front;
          // Cheekbones (v ~ 0.56, |c| ~ 0.48)
          const cheek = Math.exp(-Math.pow((v - 0.56) / 0.07, 2)) * Math.exp(-Math.pow((Math.abs(c) - 0.46) / 0.18, 2));
          pz += 0.016 * cheek;
          px += Math.sign(c) * 0.012 * cheek;
          // Mouth / Lips (v ~ 0.71, c ~ 0)
          const lips = Math.exp(-Math.pow((v - 0.71) / 0.032, 2)) * Math.exp(-Math.pow(c / 0.22, 2));
          const mouthLine = Math.exp(-Math.pow((v - 0.715) / 0.010, 2)) * Math.exp(-Math.pow(c / 0.19, 2));
          pz += (0.018 * lips - 0.010 * mouthLine) * front;
          // Chin prominence (v ~ 0.84, c ~ 0)
          const chin = Math.exp(-Math.pow((v - 0.84) / 0.055, 2)) * Math.exp(-Math.pow(c / 0.20, 2));
          pz += 0.022 * chin;
        }
        // Sculpted ears (v ~ 0.54, |c| > 0.88, s ~ -0.1)
        const ear = Math.exp(-Math.pow((v - 0.55) / 0.07, 2)) * Math.exp(-Math.pow((Math.abs(c) - 0.96) / 0.10, 2)) * Math.exp(-Math.pow((s + 0.08) / 0.25, 2));
        px += Math.sign(c) * 0.028 * ear;

        const pHead = vAdd(hCenter, [px, py, pz]);
        row.push(toWorld(vAdd(headBase, applyEuler(pHead, pose.head || [0, 0, 0]))));
      }
      headGrid.push(row);
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < hSegs; j++) {
        const jn = (j + 1) % hSegs;
        faces.push({ pts: [headGrid[i][j], headGrid[i][jn], headGrid[i + 1][jn], headGrid[i + 1][j]], rgb, smooth: true });
      }
    }
    return { joints, bones, faces, rootKey: 'hip' };
  }

  function render(ctx, scene, w, h, opts) {
    if (!ctx || !scene) return;
    const cam = normalizeCamera(scene.camera || createDefaultScene().camera);
    const lights = ensureLights(scene);
    const basis = getCameraBasis(cam);
    const lightItems = lights.map(l => ({ light: l, pos: getLightPos(l) }));
    const drawHandles = !(opts && opts.hideHandles);
    const curve = cameraNeedsCurve(cam);
    // Teto de subdivisão por render (hardware modesto): faces/sombras além
    // do orçamento voltam a ser desenhadas sem subdividir, sem travar.
    let subdivBudget = 6000;

    ctx.save();
    // 1. Floor grid (segmentada em fisheye/panorâmica para a linha curvar)
    const gridSegs = [];
    const gridSteps = curve ? 24 : 1;
    for (let g = -4; g <= 4; g++) {
      [[g, 0, -4, g, 0, 4], [-4, 0, g, 4, 0, g]].forEach(([ax, ay, az, bx, by, bz]) => {
        let prev = null;
        for (let s = 0; s <= gridSteps; s++) {
          const t = s / gridSteps;
          const p = projectPt([ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t], cam, basis, w, h);
          if (p && prev) gridSegs.push({ a: prev, b: p, z: (prev.z + p.z) * 0.5 });
          prev = p;
        }
      });
    }

    const allFaces = [];
    const shadowPolys = [];
    const jointOverlay = [];
    const lightOverlay = [];
    const objBoxes = [];

    (scene.objects || []).forEach(obj => {
      if (!obj) return;
      let built;
      if (obj.type === 'cube') {
        built = buildCubeFaces(obj);
        if (drawHandles && scene.selectedObjId === obj.id) {
          const cp = projectPt([obj.x || 0, (obj.y || 0) + (obj.h || 1.4) * 0.5, obj.z || 0], cam, basis, w, h);
          if (cp) jointOverlay.push({ objId: obj.id, joint: 'root', poseKey: 'root', x: cp.x, y: cp.y, isRoot: true });
        }
      } else if (obj.type === 'sphere') {
        built = buildSphereFaces(obj);
        if (drawHandles && scene.selectedObjId === obj.id) {
          const cp = projectPt([obj.x || 0, (obj.y || 0) + (obj.r || 0.75), obj.z || 0], cam, basis, w, h);
          if (cp) jointOverlay.push({ objId: obj.id, joint: 'root', poseKey: 'root', x: cp.x, y: cp.y, isRoot: true });
        }
      } else if (obj.type === 'mesh' && obj.mesh && Array.isArray(obj.mesh.verts) && Array.isArray(obj.mesh.faces)) {
        built = buildCustomMeshFaces(obj);
        if (drawHandles && scene.selectedObjId === obj.id) {
          const cp = projectPt([obj.x || 0, obj.y || 0, obj.z || 0], cam, basis, w, h);
          if (cp) jointOverlay.push({ objId: obj.id, joint: 'root', poseKey: 'root', x: cp.x, y: cp.y, isRoot: true });
        }
      } else if (obj.type === 'mannequin' || obj.type === 'hand' || obj.type === 'bust') {
        try {
          built = buildArticulatedModel(obj);
        } catch (e) {
         built = obj.type === 'hand' ? buildHandFaces(obj) : (obj.type === 'bust' ? buildBustFaces(obj) : buildMannequinFaces(obj));
        }
        if (drawHandles && scene.selectedObjId === obj.id) {
          built.bones.forEach(bn => {
            const p = projectPt(built.joints[bn.b], cam, basis, w, h);
            if (p) jointOverlay.push({ objId: obj.id, joint: bn.b, poseKey: bn.poseKey, x: p.x, y: p.y, parentJoint: bn.a });
          });
          const rk = built.rootKey || 'hip';
          const hp = built.joints[rk] ? projectPt(built.joints[rk], cam, basis, w, h) : null;
          if (hp) jointOverlay.push({ objId: obj.id, joint: rk, poseKey: 'root', x: hp.x, y: hp.y, isRoot: true });
        }
      }
      if (!built) return;
      let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
      built.faces.forEach(f => {
        const e1 = vSub(f.pts[1], f.pts[0]);
        const e2 = vSub(f.pts[2], f.pts[0]);
        const normal = vCross(e1, e2);
        const center = vScale(f.pts.reduce((acc, p) => vAdd(acc, p), [0, 0, 0]), 1 / f.pts.length);
        // Backface culling against camera
        if (vDot(normal, vSub(basis.pos, center)) <= 0) return;
        const fill = shadeColor(f.rgb, normal, center, lightItems, scene.ambient);
        let n = curve ? subdivisionFor(f.pts, cam, basis, w, h) : 1;
        if (n > 1 && subdivBudget <= 0) n = 1;
        const subPolys = subdividePolygon(f.pts, n);
        if (n > 1) subdivBudget -= subPolys.length;
        subPolys.forEach(pts => {
          const proj = pts.map(p => projectPt(p, cam, basis, w, h));
          if (proj.some(p => !p)) return;
          proj.forEach(p => {
            if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
            if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
          });
          const avgZ = proj.reduce((s, p) => s + p.z, 0) / proj.length;
          allFaces.push({
            proj,
            avgZ,
            objId: obj.id,
            wPts: pts,
            wNorm: vNorm(normal),
            fill,
            selected: scene.selectedObjId === obj.id,
            smooth: !!f.smooth,
          });
        });
        lightItems.forEach(({ light, pos }) => {
          if (!light.castShadow) return;
          const shadowPts = f.pts.map(p => shadowPoint(p, pos));
          let sn = curve ? subdivisionFor(shadowPts, cam, basis, w, h) : 1;
          if (sn > 1 && subdivBudget <= 0) sn = 1;
          const subShadows = subdividePolygon(shadowPts, sn);
          if (sn > 1) subdivBudget -= subShadows.length;
          subShadows.forEach(pts => {
            const sp = pts.map(p => projectPt(p, cam, basis, w, h));
            if (!sp.some(p => !p)) {
              shadowPolys.push({
                sp,
                z: sp.reduce((s, p) => s + p.z, 0) / sp.length,
                alpha: Math.min(0.42, 0.14 + (light.intensity || 1) * 0.12),
              });
            }
          });
        });
      });
      if (maxX >= minX) objBoxes.push({ objId: obj.id, minX, minY, maxX, maxY });
    });

    // 2-3. Itens desenháveis com profundidade (grade, sombras, faces e
    // rascunhos). Sem foco, desenha direto na ordem de sempre; com foco,
    // agrupa em buckets de desfoque. Handles/seleção ficam fora do efeito.
    allFaces.sort((a, b) => b.avgZ - a.avgZ);
    const drawItems = [];
    gridSegs.forEach(seg => {
      drawItems.push({
        z: seg.z,
        draw(c) {
          c.strokeStyle = 'rgba(148, 163, 184, 0.28)';
          c.lineWidth = 1;
          c.beginPath(); c.moveTo(seg.a.x, seg.a.y); c.lineTo(seg.b.x, seg.b.y); c.stroke();
        },
      });
    });
    shadowPolys.forEach(({ sp, alpha, z }) => {
      drawItems.push({
        z,
        draw(c) {
          c.fillStyle = `rgba(15, 23, 42, ${alpha})`;
          c.beginPath();
          sp.forEach((pt, idx) => (idx === 0 ? c.moveTo(pt.x, pt.y) : c.lineTo(pt.x, pt.y)));
          c.closePath();
          c.fill();
        },
      });
    });
    allFaces.forEach(f => {
      drawItems.push({
        z: f.avgZ,
        draw(c) {
          c.beginPath();
          f.proj.forEach((pt, idx) => (idx === 0 ? c.moveTo(pt.x, pt.y) : c.lineTo(pt.x, pt.y)));
          c.closePath();
          c.fillStyle = f.fill;
          c.fill();
          c.strokeStyle = f.smooth ? f.fill : 'rgba(15, 23, 42, 0.25)';
          c.lineWidth = f.smooth ? 0.6 : 0.8;
          c.stroke();
        },
      });
    });
    // Rascunhos na superfície 3D (segmentos longos interpolados na curva)
    (scene.objects || []).forEach(obj => {
      if (!Array.isArray(obj.strokes) || !obj.strokes.length) return;
      const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
      const off = [obj.x || 0, obj.y || 0, obj.z || 0];
      obj.strokes.forEach(tr => {
        if (!tr.pts || tr.pts.length < 2) return;
        const runs = [];
        let run = [];
        let zSum = 0, zCount = 0;
        const flush = () => { if (run.length > 1) runs.push(run); run = []; };
        for (let i = 0; i < tr.pts.length; i++) {
          const wp = vAdd(applyEuler(tr.pts[i], rot), off);
          const wn = tr.norms && tr.norms[i] ? applyEuler(tr.norms[i], rot) : null;
          if (wn && vDot(wn, vNorm(vSub(basis.pos, wp))) <= -0.15) { flush(); continue; }
          const p2 = projectPt(wp, cam, basis, w, h);
          if (!p2) { flush(); continue; }
          if (curve && run.length) {
            const prevLocal = tr.pts[i - 1];
            const steps = Math.min(8, Math.max(1, Math.ceil(
              Math.hypot(tr.pts[i][0] - prevLocal[0], tr.pts[i][1] - prevLocal[1], tr.pts[i][2] - prevLocal[2]) / 0.12)));
            for (let sIdx = 1; sIdx < steps; sIdx++) {
              const t = sIdx / steps;
              const midLocal = [
                prevLocal[0] + (tr.pts[i][0] - prevLocal[0]) * t,
                prevLocal[1] + (tr.pts[i][1] - prevLocal[1]) * t,
                prevLocal[2] + (tr.pts[i][2] - prevLocal[2]) * t,
              ];
              const mp = projectPt(vAdd(applyEuler(midLocal, rot), off), cam, basis, w, h);
              if (mp) run.push(mp);
            }
          }
          run.push(p2);
          zSum += p2.z; zCount++;
        }
        flush();
        if (!runs.length) return;
        drawItems.push({
          z: zCount ? zSum / zCount : cam.dist,
          draw(c) {
            c.save();
            c.lineCap = 'round';
            c.lineJoin = 'round';
            c.strokeStyle = tr.color || '#111111';
            c.lineWidth = tr.size || 2.5;
            runs.forEach(r => {
              c.beginPath();
              r.forEach((pt, idx) => (idx === 0 ? c.moveTo(pt.x, pt.y) : c.lineTo(pt.x, pt.y)));
              c.stroke();
            });
            c.restore();
          },
        });
      });
    });

    const focusActive = cam.focusPreset !== 'none' && cam.focusAmount > 0;
    const makeOffscreen = () => {
      if (typeof document === 'undefined' || !document.createElement) return null;
      try {
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w));
        cv.height = Math.max(1, Math.round(h));
        return cv.getContext ? cv : null;
      } catch (e) { return null; }
    };
    const canFilter = (() => {
      try {
        if (typeof ctx.filter !== 'string') return false;
        ctx.filter = 'blur(1px)';
        const ok = String(ctx.filter).includes('blur');
        ctx.filter = 'none';
        return ok;
      } catch (e) { return false; }
    })();

    if (!focusActive) {
      drawItems.forEach(it => it.draw(ctx));
    } else if (cam.focusPreset === 'tiltshift') {
      const sharp = makeOffscreen();
      if (!sharp || !canFilter) {
        drawItems.forEach(it => it.draw(ctx));
      } else {
        const sctx = sharp.getContext('2d');
        drawItems.forEach(it => it.draw(sctx));
        const blurPx = (2 + (cam.focusAmount / 100) * 8)
          * Math.max(0.6, Math.min(2.5, Math.min(w, h) / 800));
        ctx.save();
        ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
        ctx.drawImage(sharp, 0, 0, w, h);
        ctx.restore();
        const band = makeOffscreen();
        if (band) {
          const bctx = band.getContext('2d');
          bctx.drawImage(sharp, 0, 0, w, h);
          const half = h * Math.max(0.08, 0.42 - (cam.focusAmount / 100) * 0.27);
          const feather = Math.max(8, h * 0.12);
          const grad = bctx.createLinearGradient(0, h * 0.5 - half - feather, 0, h * 0.5 + half + feather);
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(feather / (2 * half + 2 * feather), 'rgba(0,0,0,1)');
          grad.addColorStop(1 - feather / (2 * half + 2 * feather), 'rgba(0,0,0,1)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          bctx.globalCompositeOperation = 'destination-in';
          bctx.fillStyle = grad;
          bctx.fillRect(0, 0, w, h);
          ctx.drawImage(band, 0, 0, w, h);
        }
      }
    } else {
      // Profundidade de campo por buckets: fundo desfocado, plano nítido
      // direto no canvas e frente desfocada por cima. Um único offscreen
      // reutilizado, com teto de resolução para hardware modesto.
      const blurScale = Math.max(0.6, Math.min(2.5, Math.min(w, h) / 800));
      const buckets = new Map();
      drawItems.forEach(it => {
        const blur = focusBlurForDepth(cam, it.z);
        const level = blur < 0.6 ? 0 : (blur < 2.5 ? 1 : (blur < 5.5 ? 2 : 3));
        const region = level === 0 ? 0 : (it.z > cam.focusDist ? -1 : 1);
        const key = region + ':' + level;
        if (!buckets.has(key)) buckets.set(key, { region, level, items: [] });
        buckets.get(key).items.push(it);
      });
      const ordered = [...buckets.values()].sort((a, b) => {
        if (a.region !== b.region) return a.region - b.region;
        return a.region < 0 ? b.level - a.level : a.level - b.level;
      });
      const off = canFilter ? makeOffscreen() : null;
      const offScale = Math.min(1, 1280 / Math.max(1, Math.max(w, h)));
      ordered.forEach(bucket => {
        if (bucket.level === 0 || !off) {
          bucket.items.forEach(it => it.draw(ctx));
          return;
        }
        const octx = off.getContext('2d');
        octx.save();
        octx.clearRect(0, 0, off.width, off.height);
        octx.scale(offScale, offScale);
        bucket.items.forEach(it => it.draw(octx));
        octx.restore();
        const px = [0, 2, 4.5, 8][bucket.level] * blurScale;
        ctx.save();
        ctx.filter = `blur(${px.toFixed(1)}px)`;
        ctx.drawImage(off, 0, 0, w, h);
        ctx.restore();
      });
    }

    // Contorno da seleção sempre nítido, fora do efeito de foco.
    {
      allFaces.forEach(f => {
        if (!f.selected || f.smooth) return;
        ctx.beginPath();
        f.proj.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      });
    }

    // 4. Light direction gizmos & Mannequin joint handles
    if (drawHandles) {
      const orig = projectPt([0, 0.5, 0], cam, basis, w, h);
      lightItems.forEach(({ light, pos }) => {
        const lp = projectPt(pos, cam, basis, w, h);
        if (!lp) return;
        const isSelL = scene.selectedLightId === light.id;
        lightOverlay.push({ lightId: light.id, x: lp.x, y: lp.y });
        if (orig) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = isSelL ? 'rgba(251, 191, 36, 0.85)' : 'rgba(251, 191, 36, 0.35)';
          ctx.beginPath(); ctx.moveTo(lp.x, lp.y); ctx.lineTo(orig.x, orig.y); ctx.stroke();
          ctx.restore();
        }
        ctx.fillStyle = light.color || '#fbbf24';
        ctx.strokeStyle = isSelL ? '#38bdf8' : '#0f172a';
        ctx.lineWidth = isSelL ? 2.5 : 1.5;
        ctx.beginPath(); ctx.arc(lp.x, lp.y, isSelL ? 8 : 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
      jointOverlay.forEach(j => {
        const isSel = scene.selectedJoint && scene.selectedJoint.poseKey === j.poseKey && scene.selectedJoint.objId === j.objId;
        ctx.fillStyle = j.isRoot ? '#f43f5e' : (isSel ? '#fbbf24' : '#38bdf8');
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(j.x, j.y, j.isRoot ? 6 : 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
    }
    ctx.restore();
    scene._lastJoints = jointOverlay;
    scene._lastLights = lightOverlay;
    scene._lastBoxes = objBoxes;
    scene._lastFaces = allFaces;
  }

  function ptInPoly2D(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
  }

  function hitTestSurface(scene, sx, sy) {
    const faces = scene && scene._lastFaces;
    if (!faces || !faces.length) return null;
    for (let i = faces.length - 1; i >= 0; i--) {
      const f = faces[i];
      if (!f.proj || f.proj.length < 3 || !ptInPoly2D(f.proj, sx, sy)) continue;
      const obj = (scene.objects || []).find(o => o.id === f.objId);
      if (!obj) continue;
      const p0 = f.proj[0], p1 = f.proj[1], p2 = f.proj[2];
      const den = (p1.y - p2.y) * (p0.x - p2.x) + (p2.x - p1.x) * (p0.y - p2.y) || 1e-6;
      const b0 = Math.max(0, Math.min(1, ((p1.y - p2.y) * (sx - p2.x) + (p2.x - p1.x) * (sy - p2.y)) / den));
      const b1 = Math.max(0, Math.min(1, ((p2.y - p0.y) * (sx - p2.x) + (p0.x - p2.x) * (sy - p2.y)) / den));
      const b2 = Math.max(0, 1 - b0 - b1);
      const w0 = f.wPts[0], w1 = f.wPts[1], w2 = f.wPts[2];
      const worldPt = [
        w0[0] * b0 + w1[0] * b1 + w2[0] * b2,
        w0[1] * b0 + w1[1] * b1 + w2[1] * b2,
        w0[2] * b0 + w1[2] * b1 + w2[2] * b2,
      ];
      const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
      const off = [obj.x || 0, obj.y || 0, obj.z || 0];
      const localPt = unapplyEuler(vSub(worldPt, off), rot);
      const localNorm = unapplyEuler(f.wNorm, rot);
      return { objId: obj.id, worldPt, localPt: vAdd(localPt, vScale(localNorm, 0.014)), localNorm };
    }
    return null;
  }

  function addStrokePt(scene, hit, color, size, newStroke) {
    if (!scene || !hit) return null;
    const obj = (scene.objects || []).find(o => o.id === hit.objId);
    if (!obj) return null;
    obj.strokes = obj.strokes || [];
    let tr = (!newStroke && obj.strokes.length) ? obj.strokes[obj.strokes.length - 1] : null;
    if (!tr || newStroke) {
      tr = { color: color || '#111111', size: size || 2.5, pts: [], norms: [] };
      obj.strokes.push(tr);
    }
    const last = tr.pts[tr.pts.length - 1];
    if (!last || Math.hypot(hit.localPt[0] - last[0], hit.localPt[1] - last[1], hit.localPt[2] - last[2]) > 0.015) {
      tr.pts.push(hit.localPt);
      tr.norms.push(hit.localNorm);
    }
    return tr;
  }

  function eraseStrokeAt(scene, hit, rad) {
    if (!scene || !hit) return;
    const obj = (scene.objects || []).find(o => o.id === hit.objId);
    if (!obj || !Array.isArray(obj.strokes)) return;
    const r = rad || 0.18;
    obj.strokes = obj.strokes.filter(tr => !tr.pts.some(p => Math.hypot(p[0] - hit.localPt[0], p[1] - hit.localPt[1], p[2] - hit.localPt[2]) <= r));
  }

  function hitTestLight(scene, sx, sy, radius) {
    const r = radius || 13;
    let best = null, bestD = r;
    (scene._lastLights || []).forEach(l => {
      const d = Math.hypot(l.x - sx, l.y - sy);
      if (d <= bestD) { bestD = d; best = l; }
    });
    return best;
  }

  function hitTestObject(scene, sx, sy) {
    const boxes = scene._lastBoxes || [];
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (sx >= b.minX && sx <= b.maxX && sy >= b.minY && sy <= b.maxY) return b.objId;
    }
    return null;
  }

  function hitTestJoint(scene, sx, sy, radius) {
    const r = radius || 13;
    let best = null, bestD = r;
    (scene._lastJoints || []).forEach(j => {
      const d = Math.hypot(j.x - sx, j.y - sy);
      if (d <= bestD) { bestD = d; best = j; }
    });
    return best;
  }

  function interpolateScene(sc1, sc2, t) {
    if (!sc1) return sc2 || null;
    if (!sc2 || t <= 0) return sc1;
    if (t >= 1) return sc2;
    const lerp = (a, b) => a + (b - a) * t;
    const c1 = normalizeCamera(sc1.camera || {});
    const c2 = normalizeCamera(sc2.camera || {});
    const camera = {
      yaw: lerp(c1.yaw, c2.yaw),
      pitch: lerp(c1.pitch, c2.pitch),
      dist: lerp(c1.dist, c2.dist),
      fov: lerp(c1.fov, c2.fov),
      panX: lerp(c1.panX, c2.panX),
      panY: lerp(c1.panY, c2.panY),
      // Tipo de projeção e preset de foco são discretos: trocam no ponto
      // médio entre keyframes. Distorção/distância/intensidade de foco
      // interpolam — mudar focusDist entre keyframes faz rack focus.
      projection: t < 0.5 ? c1.projection : c2.projection,
      distortion: lerp(c1.distortion, c2.distortion),
      focusPreset: t < 0.5 ? c1.focusPreset : c2.focusPreset,
      focusDist: lerp(c1.focusDist, c2.focusDist),
      focusAmount: lerp(c1.focusAmount, c2.focusAmount),
    };
    const l1 = ensureLights(JSON.parse(JSON.stringify(sc1)));
    const l2 = ensureLights(JSON.parse(JSON.stringify(sc2)));
    const lights = l1.map((a, idx) => {
      const b = l2.find(x => x.id === a.id) || l2[idx];
      if (!b) return a;
      return {
        ...a,
        az: lerp(a.az || 0, b.az || 0),
        el: lerp(a.el || 45, b.el || 45),
        dist: lerp(a.dist || 5, b.dist || 5),
        intensity: lerp(a.intensity != null ? a.intensity : 1, b.intensity != null ? b.intensity : 1),
      };
    });
    const objects = (sc1.objects || []).map((o1, idx) => {
      const o2 = (sc2.objects || []).find(x => x.id === o1.id) || (sc2.objects || [])[idx];
      if (!o2 || o2.type !== o1.type) return o1;
      const out = {
        ...o1,
        x: lerp(o1.x || 0, o2.x || 0),
        y: lerp(o1.y || 0, o2.y || 0),
        z: lerp(o1.z || 0, o2.z || 0),
        rotX: lerp(o1.rotX || 0, o2.rotX || 0),
        rotY: lerp(o1.rotY || 0, o2.rotY || 0),
        rotZ: lerp(o1.rotZ || 0, o2.rotZ || 0),
      };
      if (o1.type === 'cube') {
        out.w = lerp(o1.w || 1.4, o2.w || 1.4);
        out.h = lerp(o1.h || 1.4, o2.h || 1.4);
        out.d = lerp(o1.d || 1.4, o2.d || 1.4);
        out.taperX = lerp(o1.taperX || 0, o2.taperX || 0);
        out.taperZ = lerp(o1.taperZ || 0, o2.taperZ || 0);
        out.skewX = lerp(o1.skewX || 0, o2.skewX || 0);
      } else if (o1.type === 'sphere') {
        out.r = lerp(o1.r || 0.75, o2.r || 0.75);
      } else if ((o1.type === 'mannequin' || o1.type === 'hand' || o1.type === 'bust') && o1.pose && o2.pose) {
        out.scale = lerp(o1.scale || 1, o2.scale || 1);
        const pose = {};
        if (o1.pose.hipY != null) pose.hipY = lerp(o1.pose.hipY, o2.pose.hipY != null ? o2.pose.hipY : o1.pose.hipY);
        Object.keys(o1.pose).forEach(k => {
          if (k === 'hipY') return;
          const a = o1.pose[k] || [0, 0, 0], b = o2.pose[k] || a;
          pose[k] = [lerp(a[0] || 0, b[0] || 0), lerp(a[1] || 0, b[1] || 0), lerp(a[2] || 0, b[2] || 0)];
        });
        out.pose = pose;
      }
      return out;
    });
    return {
      ...sc1,
      camera,
      ambient: lerp(sc1.ambient != null ? sc1.ambient : 0.24, sc2.ambient != null ? sc2.ambient : 0.24),
      lights,
      objects,
    };
  }

  function wrapAngle180(deg) {
    let a = ((Number(deg) || 0) + 180) % 360;
    if (a < 0) a += 360;
    return Math.round(a - 180);
  }

  function buildRotHtml(obj, setterName) {
    return ['X', 'Y', 'Z'].map(ax => {
      const k = 'rot' + ax;
      const val = Math.round(obj[k] || 0);
      return `<span style="display:inline-flex;align-items:center;gap:2px">Rot${ax}:` +
        `<button type="button" class="mini-btn" style="padding:1px 5px" onclick="(function(b){const inp=b.nextElementSibling;let v=(((Number(inp.value)||0)-5+180)%360+360)%360-180;inp.value=v;${setterName}('${k}',v);})(this)">−</button>` +
        `<input type="number" data-g3d-prop="${k}" min="-180" max="180" step="5" value="${val}" style="width:46px;text-align:center" oninput="${setterName}('${k}',this.value)">°` +
        `<button type="button" class="mini-btn" style="padding:1px 5px" onclick="(function(b){const inp=b.previousElementSibling;let v=(((Number(inp.value)||0)+5+180)%360+360)%360-180;inp.value=v;${setterName}('${k}',v);})(this)">+</button></span>`;
    }).join('');
  }

  function hideCtxMenu() {
    const m = document.getElementById('g3d-ctx-menu');
    if (m) m.style.display = 'none';
  }

  function showCtxMenu(x, y, items) {
    if (!items || !items.length) return;
    let m = document.getElementById('g3d-ctx-menu');
    if (!m) {
      m = document.createElement('div');
      m.id = 'g3d-ctx-menu';
      m.className = 'vid-ctx-menu';
      document.body.appendChild(m);
      window.addEventListener('click', hideCtxMenu);
    }
    m.innerHTML = '';
    items.forEach(it => {
      if (it.sep) {
        const hr = document.createElement('div');
        hr.style.cssText = 'height:1px;background:var(--border);margin:3px 4px';
        m.appendChild(hr);
        return;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = it.label;
      b.onclick = e => { e.stopPropagation(); hideCtxMenu(); it.action(); };
      m.appendChild(b);
    });
    m.style.left = '0px';
    m.style.top = '0px';
    m.style.visibility = 'hidden';
    m.style.display = 'flex';
    const r = m.getBoundingClientRect();
    const pad = 8, vw = window.innerWidth, vh = window.innerHeight;
    let left = (x + r.width + pad > vw && x - r.width >= pad) ? (x - r.width) : x;
    let top = (y + r.height + pad > vh && y - r.height >= pad) ? (y - r.height) : y;
    left = Math.max(pad, Math.min(vw - r.width - pad, left));
    top = Math.max(pad, Math.min(vh - r.height - pad, top));
    m.style.left = Math.round(left) + 'px';
    m.style.top = Math.round(top) + 'px';
    m.style.visibility = 'visible';
  }

  function buildCtxItems(scene, sx, sy, hooks) {
    const items = [];
    const h = hooks || {};
    if (scene) {
      const lHit = hitTestLight(scene, sx, sy, 14);
      const jHit = !lHit ? hitTestJoint(scene, sx, sy, 14) : null;
      const oHitId = (!lHit && !jHit) ? hitTestObject(scene, sx, sy) : (jHit ? jHit.objId : null);
      const obj = oHitId ? (scene.objects || []).find(o => o.id === oHitId) : null;

      if (lHit) {
        const lt = ensureLights(scene).find(x => x.id === lHit.lightId);
        if (lt) {
          items.push({ label: `💡 Editar "${lt.name}"`, action: () => { scene.selectedLightId = lt.id; scene.editFocus = 'light'; h.openGuide && h.openGuide(); } });
          items.push({ label: lt.castShadow ? '🌑 Desligar Sombra desta luz' : '☀ Ligar Sombra desta luz', action: () => { lt.castShadow = !lt.castShadow; h.render && h.render(); } });
          items.push({ label: '➕ Adicionar nova luz (+Luz)', action: () => { const ls = ensureLights(scene); const nl = makeLightObj(ls.length + 1); ls.push(nl); scene.selectedLightId = nl.id; scene.editFocus = 'light'; h.openGuide && h.openGuide(); } });
        }
      } else if (obj) {
        items.push({ label: `📦 Editar "${obj.name}" (Guia 3D)`, action: () => { scene.selectedObjId = obj.id; scene.editFocus = 'object'; h.openGuide && h.openGuide(); } });
        if (obj.type === 'mannequin') {
          [['stand', '🧍 Pose: Em pé'], ['walk', '🚶 Pose: Andando'], ['run', '🏃 Pose: Correndo'], ['sit', '🪑 Pose: Sentado'], ['action', '🥊 Pose: Ação']].forEach(([pk, lbl]) => {
            items.push({ label: lbl, action: () => { obj.poseName = pk; obj.pose = clonePose(POSE_PRESETS[pk]); scene.selectedObjId = obj.id; h.render && h.render(); } });
          });
        } else if (obj.type === 'hand') {
          items.push({ label: obj.side === 'left' ? '🤚 Trocar para Mão Direita' : '✋ Trocar para Mão Esquerda', action: () => { obj.side = obj.side === 'left' ? 'right' : 'left'; h.render && h.render(); } });
          [['open', '🖐 Mão: Aberta'], ['fist', '✊ Mão: Punho'], ['point', '☝ Mão: Apontar'], ['peace', '✌ Mão: Paz'], ['grab', '🤏 Mão: Segurar']].forEach(([pk, lbl]) => {
            items.push({ label: lbl, action: () => { obj.poseName = pk; obj.pose = clonePose(HAND_PRESETS[pk]); h.render && h.render(); } });
          });
        } else if (obj.type === 'cube') {
          items.push({ label: '📐 Zerar deformações do Cubo', action: () => { obj.taperX = 0; obj.taperZ = 0; obj.skewX = 0; obj.skewZ = 0; h.render && h.render(); } });
        }
        items.push({ label: '🔄 Zerar Rotação (0°, 0°, 0°)', action: () => { obj.rotX = 0; obj.rotY = 0; obj.rotZ = 0; h.render && h.render(); } });
        items.push({ label: `🗑️ Excluir "${obj.name}"`, action: () => { scene.objects = (scene.objects || []).filter(o => o.id !== obj.id); scene.selectedObjId = (scene.objects[0] && scene.objects[0].id) || null; h.render && h.render(); } });
      }
      if (items.length) items.push({ sep: true });
      items.push({ label: '💡 Abrir / Editar Guia 3D', action: () => { h.openGuide && h.openGuide(); } });
      if (h.toggleGuideVisible) items.push({ label: '👁 Mostrar / Ocultar Guia 3D', action: h.toggleGuideVisible });
    }
    if (Array.isArray(h.commonItems) && h.commonItems.length) {
      if (items.length) items.push({ sep: true });
      items.push(...h.commonItems);
    }
    return items;
  }

  function buildCustomMeshFaces(obj) {
    const sv = getObjScaleVec(obj, 1);
    const ox = obj.x || 0, oy = obj.y || 0, oz = obj.z || 0;
    const rgb = hexToRgb(obj.color || '#cbd5e1');
    const euler = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const xform = p => {
      const sp = vMul(p, sv);
      const rp = applyEuler(sp, euler);
      return [rp[0] + ox, rp[1] + oy, rp[2] + oz];
    };
    const tv = obj.mesh.verts.map(xform);
    const faces = [];
    for (const f of obj.mesh.faces) {
      const a = tv[f[0]], b = tv[f[1]], c = tv[f[2]];
      if (a && b && c) faces.push({ pts: [a, b, c], rgb });
    }
    return { faces };
  }

  function normalizeMeshData(verts, faces) {
    if (!verts.length || !faces.length) return null;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const v of verts) {
      if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
      if (v[1] < minY) minY = v[1]; if (v[1] > maxY) maxY = v[1];
      if (v[2] < minZ) minZ = v[2]; if (v[2] > maxZ) maxZ = v[2];
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
    const sc = 1.6 / span;
    const nv = verts.map(v => [(v[0] - cx) * sc, (v[1] - cy) * sc, (v[2] - cz) * sc]);
    return { verts: nv, faces };
  }

  function parseMeshFile(file, cb) {
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    const r = new FileReader();
    r.onload = () => {
      try {
        if (ext === 'bt3d' || ext === 'json') {
          const d = JSON.parse(r.result);
          const m = d && d.mesh && Array.isArray(d.mesh.verts) ? normalizeMeshData(d.mesh.verts, d.mesh.faces || []) : null;
          cb(m ? null : new Error('Arquivo .bt3d sem malha válida.'), m);
          return;
        }
        if (ext === 'obj') {
          const verts = [], faces = [];
          String(r.result).split(/\r?\n/).forEach(line => {
            const s = line.trim();
            if (!s || s.startsWith('#')) return;
            const p = s.split(/\s+/);
            if (p[0] === 'v' && p.length >= 4) {
              verts.push([parseFloat(p[1]) || 0, parseFloat(p[2]) || 0, parseFloat(p[3]) || 0]);
            } else if (p[0] === 'f' && p.length >= 4) {
              const idx = p.slice(1).map(tok => {
                const n = parseInt(tok.split('/')[0], 10);
                return n < 0 ? verts.length + n : n - 1;
              }).filter(n => n >= 0 && n < verts.length);
              for (let i = 1; i + 1 < idx.length; i++) faces.push([idx[0], idx[i], idx[i + 1]]);
            }
          });
          const m = normalizeMeshData(verts, faces);
          cb(m ? null : new Error('Nenhuma geometria encontrada no .OBJ.'), m);
          return;
        }
        // STL (ASCII ou Binário)
        const buf = r.result;
        const txt = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(256, buf.byteLength)));
        const verts = [], faces = [], map = new Map();
        const addV = (x, y, z) => {
          const k = `${x.toFixed(4)}_${y.toFixed(4)}_${z.toFixed(4)}`;
          if (map.has(k)) return map.get(k);
          const idx = verts.length;
          verts.push([x, y, z]);
          map.set(k, idx);
          return idx;
        };
        if (/^\s*solid\b/i.test(txt) && /facet\s+normal/i.test(new TextDecoder().decode(buf))) {
          const full = new TextDecoder().decode(buf);
          const re = /vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/gi;
          let tri = [], mt;
          while ((mt = re.exec(full)) !== null) {
            tri.push(addV(parseFloat(mt[1]) || 0, parseFloat(mt[2]) || 0, parseFloat(mt[3]) || 0));
            if (tri.length === 3) { faces.push(tri); tri = []; }
          }
        } else {
          const dv = new DataView(buf);
          const count = dv.byteLength >= 84 ? dv.getUint32(80, true) : 0;
          const maxTris = Math.min(count, Math.floor((dv.byteLength - 84) / 50));
          for (let i = 0; i < maxTris; i++) {
            const off = 84 + i * 50 + 12;
            const a = addV(dv.getFloat32(off, true), dv.getFloat32(off + 4, true), dv.getFloat32(off + 8, true));
            const b = addV(dv.getFloat32(off + 12, true), dv.getFloat32(off + 16, true), dv.getFloat32(off + 20, true));
            const c = addV(dv.getFloat32(off + 24, true), dv.getFloat32(off + 28, true), dv.getFloat32(off + 32, true));
            faces.push([a, b, c]);
          }
        }
        const m = normalizeMeshData(verts, faces);
        cb(m ? null : new Error('Nenhuma geometria encontrada no .STL.'), m);
      } catch (err) {
        cb(err, null);
      }
    };
    if (ext === 'stl') r.readAsArrayBuffer(file);
    else r.readAsText(file);
  }

  function makeCustomMeshObj(name, meshData) {
    return {
      id: 'm_' + Math.random().toString(36).slice(2, 7),
      type: 'mesh',
      name: name || 'Modelo 3D',
      x: 0, y: 0.7, z: 0,
      rotX: 0, rotY: 0, rotZ: 0,
      scale: 1,
      color: '#cbd5e1',
      mesh: meshData,
    };
  }

  function buildPrismMesh(rTop, rBot, h, segs) {
    const verts = [[0, h * 0.5, 0], [0, -h * 0.5, 0]];
    const faces = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + (segs === 4 ? Math.PI * 0.25 : 0);
      verts.push([Math.cos(a) * rTop, h * 0.5, Math.sin(a) * rTop]);
      verts.push([Math.cos(a) * rBot, -h * 0.5, Math.sin(a) * rBot]);
    }
    for (let i = 0; i < segs; i++) {
      const ni = (i + 1) % segs;
      const t0 = 2 + i * 2, b0 = t0 + 1, t1 = 2 + ni * 2, b1 = t1 + 1;
      faces.push([0, t1, t0], [1, b0, b1], [t0, t1, b1], [t0, b1, b0]);
    }
    return { verts, faces };
  }

  function makeCylinderObj(n) {
    const o = makeCustomMeshObj('Cilindro ' + (n || 1), buildPrismMesh(0.55, 0.55, 1.3, 16));
    o.color = '#cbd5e1';
    return o;
  }

  function makePyramidObj(n) {
    const o = makeCustomMeshObj('Pirâmide ' + (n || 1), buildPrismMesh(0.001, 0.78, 1.35, 4));
    o.color = '#cbd5e1';
    return o;
  }

  function makeTrapezoidObj(n) {
    const o = makeCustomMeshObj('Trapézio ' + (n || 1), buildPrismMesh(0.42, 0.82, 1.15, 4));
    o.color = '#cbd5e1';
    return o;
  }

  function buildScaleHtml(obj, fnName) {
    const sc = obj.scale != null ? obj.scale : (obj.type === 'hand' ? 1.35 : (obj.type === 'bust' ? 1.25 : 1));
    const sx = obj.scaleX != null ? obj.scaleX : 1;
    const sy = obj.scaleY != null ? obj.scaleY : 1;
    const sz = obj.scaleZ != null ? obj.scaleZ : 1;
    const hs = obj.headScale != null ? obj.headScale : 1;
    const defSc = obj.type === 'hand' ? 1.35 : (obj.type === 'bust' ? 1.25 : 1);
    const rows = [
      ['scale', '⤢ Geral', 'Escala proporcional (mantém as proporções)', sc, 0.4, 2.8, defSc],
      ['scaleX', '↔ Largura', 'Distorce na horizontal (eixo X)', sx, 0.4, 2.5, 1],
      ['scaleY', '↕ Altura', 'Distorce na vertical (eixo Y)', sy, 0.4, 2.5, 1],
      ['scaleZ', '⇄ Profund.', 'Distorce em profundidade (eixo Z)', sz, 0.4, 2.5, 1],
    ];
    if (obj.type === 'mannequin') rows.push(['headScale', '● Cabeça', 'Tamanho da cabeça (bom para chibi/estilizado)', hs, 0.5, 2.5, 1]);
    const pct = v => Math.round(Number(v) * 100) + '%';
    const rowHtml = ([k, label, tip, val, mn, mx, def]) =>
      `<div title="${tip}" style="display:grid;grid-template-columns:72px 1fr 42px 22px;align-items:center;gap:6px;margin:3px 0">` +
      `<span style="white-space:nowrap">${label}</span>` +
      `<input type="range" min="${mn}" max="${mx}" step="0.05" value="${val}" style="width:100%;min-width:110px;margin:0" oninput="this.nextElementSibling.textContent=Math.round(this.value*100)+'%';${fnName}('${k}',this.value)">` +
      `<span style="text-align:right;font-variant-numeric:tabular-nums;color:var(--muted)">${pct(val)}</span>` +
      `<button type="button" class="mini-btn" title="Restaurar" style="padding:1px 4px" onclick="const r=this.parentElement.querySelector('input');r.value=${def};r.dispatchEvent(new Event('input'))">↺</button>` +
      `</div>`;
    const open = window.__g3dScaleOpen ? 'open' : '';
    const pos = window.__g3dScalePos || { top: 120, left: 120 };
    const changed = Math.abs(sc - defSc) > 0.001 || sx !== 1 || sy !== 1 || sz !== 1 || hs !== 1;
    return `<details ${open} style="display:inline-block" ontoggle="window.__g3dScaleOpen=this.open;if(this.open&&window.EdGuide3D)window.EdGuide3D.placeScalePanel(this)">` +
      `<summary class="mini-btn" title="Tamanho / proporções do objeto" style="list-style:none;cursor:pointer;padding:2px 8px;${changed ? 'border-color:var(--accent,#f0a020);' : ''}">📐 Tamanho ▾</summary>` +
      `<div style="position:fixed;top:${pos.top}px;left:${pos.left}px;width:260px;max-height:calc(100vh - 12px);overflow:auto;box-sizing:border-box;z-index:9999;background:var(--panel,#1b1f27);border:1px solid var(--border,#333);border-radius:8px;padding:8px 10px;box-shadow:0 6px 20px rgba(0,0,0,.45);font-size:12px">` +
      `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><b>📐 Tamanho e proporções</b>` +
      `<button type="button" class="mini-btn" style="padding:1px 6px" onclick="this.closest('details').open=false">✕</button></div>` +
      rows.map(rowHtml).join('') +
      `</div></details>`;
  }

  // Posiciona o painel 📐 Tamanho sempre dentro da tela (abre para cima se faltar espaço embaixo)
  function placeScalePanel(det) {
    if (!det) return;
    const sum = det.firstElementChild, p = det.lastElementChild;
    if (!sum || !p) return;
    const r = sum.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight, m = 6;
    const w = p.offsetWidth || 260, h = p.offsetHeight || 220;
    let left = Math.max(m, Math.min(vw - w - m, r.left));
    let top = r.bottom + 4;
    if (top + h > vh - m) {
      const above = r.top - h - 4;
      top = above >= m ? above : Math.max(m, vh - h - m);
    }
    window.__g3dScalePos = { top, left };
    p.style.top = top + 'px';
    p.style.left = left + 'px';
  }
  window.addEventListener('resize', () => {
    document.querySelectorAll('details[open] > summary[title^="Tamanho"]').forEach(s => placeScalePanel(s.parentElement));
  });

  function projectMannequin2D(scene, obj, w, h) {
    if (!obj || obj.type !== 'mannequin') return null;
    const cam = normalizeCamera((scene && scene.camera) || { yaw: 0, pitch: 20, dist: 6.2, fov: 45 });
    const basis = getCameraBasis(cam);
    const { joints } = computeMannequinJoints(obj);
    const joints2d = {};
    Object.keys(joints).forEach(k => {
      const p = projectPt(joints[k], cam, basis, w, h);
      if (p) joints2d[k] = { x: p.x, y: p.y, z: p.z };
    });
    return { joints2d };
  }

  function dragJointInScreen(scene, obj, poseKey, origVec, dx, dy) {
    const cam = (scene && scene.camera) || { yaw: 0, pitch: 20, dist: 5 };
    const basis = getCameraBasis(cam);
    const invEuler = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const localR = unapplyEuler(basis.right, invEuler);
    const localU = unapplyEuler(basis.up, invEuler);
    const moveLocal = vAdd(vScale(localR, dx), vScale(localU, -dy));
    const isUp = poseKey === 'spine' || poseKey === 'head';
    let dRx, dRz;
    if (isUp) {
      dRx = moveLocal[2] * 0.8 + (Math.abs(localU[2]) < 0.25 ? dy * 0.45 : 0);
      dRz = -moveLocal[0] * 0.8;
    } else {
      dRx = -moveLocal[2] * 0.8 + (Math.abs(localU[2]) < 0.25 ? dy * 0.45 : 0);
      dRz = moveLocal[0] * 0.8;
    }
    const clamp = v => Math.max(-150, Math.min(150, Math.round(v)));
    return [clamp((origVec[0] || 0) + dRx), origVec[1] || 0, clamp((origVec[2] || 0) + dRz)];
  }

  function buildObjectFaces(obj) {
    if (!obj) return null;
    if (obj.type === 'cube') return buildCubeFaces(obj);
    if (obj.type === 'sphere') return buildSphereFaces(obj);
    if (obj.type === 'mesh' && obj.mesh) return buildCustomMeshFaces(obj);
    return buildArticulatedModel(obj);
  }

  window.EdGuide3D = {
    POSE_PRESETS,
    HAND_PRESETS,
    CAMERA_PROJECTIONS,
    FOCUS_PRESETS,
    normalizeCamera,
    applyFocusPreset,
    setCameraValue,
    focusBlurForDepth,
    projectPt,
    getCameraBasis,
    subdividePolygon,
    createDefaultScene,
    ensureLights,
    makeLightObj,
    makeCubeObj,
    makeSphereObj,
    makeCylinderObj,
    makePyramidObj,
    makeTrapezoidObj,
    makeMannequinObj,
    makeHandObj,
    makeBustObj,
    makeCustomMeshObj,
    buildObjectFaces,
    parseMeshFile,
    clonePose,
    interpolateScene,
    buildRotHtml,
    buildScaleHtml,
    dragJointInScreen,
    placeScalePanel,
    projectMannequin2D,
    showCtxMenu,
    hideCtxMenu,
    buildCtxItems,
    render,
    hitTestJoint,
    hitTestLight,
    hitTestObject,
    hitTestSurface,
    addStrokePt,
    eraseStrokeAt,
  };
})();

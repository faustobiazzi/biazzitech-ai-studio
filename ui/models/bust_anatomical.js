// Modelo de Busto Anatômico Paramétrico — ui/models/bust_anatomical.js
// Serve também como referência de formato para novos modelos .js em ui/models/ ou na pasta externa.
(function () {
  'use strict';
  if (!window.EdGuide3DModels) return;

  const DEFAULTS = {
    torsoWidth: 1.0,
    torsoDepth: 1.0,
    shoulderWidth: 1.0,
    chestVolume: 1.0,
    pectoralVolume: 1.0,
    abdominalDefinition: 0.55,
    obliqueDefinition: 0.45,
    trapeziusVolume: 0.85,
    deltoidVolume: 0.95,
    neckWidth: 1.0,
    headScale: 1.0,
    resolutionU: 44,
    resolutionV: 24,
  };

  function torsoPoint(y, theta, cfg, h) {
    const c = Math.cos(theta), s = Math.sin(theta);
    const absC = Math.abs(c);
    const front = Math.max(0, s);
    const back = Math.max(0, -s);

    const profile = [
      { y: 0.00, rx: 0.145, rz: 0.115 },
      { y: 0.08, rx: 0.245, rz: 0.155 },
      { y: 0.18, rx: 0.335, rz: 0.190 },
      { y: 0.29, rx: 0.405, rz: 0.205 },
      { y: 0.39, rx: 0.435, rz: 0.185 },
      { y: 0.48, rx: 0.365, rz: 0.155 },
      { y: 0.56, rx: 0.245, rz: 0.135 },
      { y: 0.66, rx: 0.145, rz: 0.125 },
      { y: 0.82, rx: 0.125, rz: 0.120 },
    ];

    let k = 0;
    while (k < profile.length - 2 && y > profile[k + 1].y) k++;
    const a = profile[k], b = profile[k + 1];
    const t = h.clamp((y - a.y) / (b.y - a.y), 0, 1);
    let rx = h.lerp(a.rx, b.rx, t) * cfg.torsoWidth;
    const rz = h.lerp(a.rz, b.rz, t) * cfg.torsoDepth;

    rx += 0.045 * h.gauss(y, 0.38, 0.12) * (cfg.shoulderWidth - 1);
    rx += 0.025 * h.gauss(y, 0.15, 0.12) * (cfg.torsoWidth - 1);

    let z = rz * s;

    // Peitorais direito e esquerdo separados + linha esternal + sulco infrapeitoral
    const pec = h.gauss(absC, 0.145 / Math.max(0.001, rx), 0.23) * h.gauss(y, 0.345, 0.105);
    z += front * 0.052 * pec * cfg.pectoralVolume * cfg.chestVolume;
    z += front * 0.008 * h.gauss(c, 0, 0.08) * h.gauss(y, 0.34, 0.13);
    z -= front * 0.010 * h.gauss(y, 0.265, 0.018) * h.gauss(absC, 0.38, 0.38) * cfg.pectoralVolume;

    // Clavículas
    const clavicle = h.gauss(y, 0.455 - 0.035 * absC, 0.022) * h.gauss(absC, 0.48, 0.34);
    z += front * 0.018 * clavicle;

    // Abdômen + oblíquos + serrátil
    const absCols = h.gauss(absC, 0.23, 0.105);
    const absRows = h.gauss(y, 0.205, 0.027) + h.gauss(y, 0.135, 0.027) + h.gauss(y, 0.065, 0.027);
    z += front * 0.014 * absCols * absRows * cfg.abdominalDefinition;
    z -= front * 0.006 * h.gauss(c, 0, 0.055) * h.gauss(y, 0.15, 0.105) * cfg.abdominalDefinition;

    const oblique = h.gauss(absC, 0.79, 0.14) * h.gauss(y, 0.18, 0.105);
    z += front * 0.018 * oblique * cfg.obliqueDefinition;
    const serratus = h.gauss(absC, 0.78, 0.10) * (h.gauss(y, 0.285, 0.025) + h.gauss(y, 0.235, 0.022) + h.gauss(y, 0.185, 0.020));
    z += front * 0.010 * serratus;

    // Trapézio, dorsais e deltoides
    z -= back * 0.035 * h.gauss(y, 0.49, 0.16) * h.gauss(absC, 0.38, 0.40) * cfg.trapeziusVolume;
    z -= back * 0.025 * h.gauss(y, 0.29, 0.15) * h.gauss(absC, 0.62, 0.24);
    rx += 0.045 * h.gauss(absC, 0.94, 0.11) * h.gauss(y, 0.385, 0.105) * cfg.deltoidVolume;

    return [rx * c, y, z];
  }

  function build(obj, h) {
    const src = obj.anatomy || {};
    const cfg = {};
    Object.keys(DEFAULTS).forEach(k => { cfg[k] = src[k] != null ? src[k] : DEFAULTS[k]; });
    const rows = h.clamp(Math.round(cfg.resolutionV), 14, 48);
    const cols = h.clamp(Math.round(cfg.resolutionU), 20, 72);

    const pose = obj.pose || { spine: [0, 0, 0], head: [0, 0, 0] };
    const sc = obj.scale || 1.25;
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0, obj.z || 0];
    const toWorld = p => h.vAdd(base, h.applyEuler(h.vScale(p, sc), rot));
    const rgb = h.hexToRgb(obj.color || '#e2e8f0');

    const hip = [0, 0.12, 0];
    const chest = h.vAdd(hip, h.applyEuler([0, 0.44, 0], pose.spine || [0, 0, 0]));
    const neckTop = h.vAdd(chest, h.applyEuler([0, 0.24, 0], pose.spine || [0, 0, 0]));
    const headBase = h.vAdd(neckTop, h.applyEuler([0, 0.04, 0], pose.head || [0, 0, 0]));

    const joints = {
      hip: toWorld(hip),
      chest: toWorld(chest),
      head: toWorld(h.vAdd(headBase, h.applyEuler([0, 0.38, 0], pose.head || [0, 0, 0]))),
    };
    const bones = [
      { a: 'hip', b: 'chest', r: 0.18 * sc, poseKey: 'spine' },
      { a: 'chest', b: 'head', r: 0.10 * sc, poseKey: 'head' },
    ];

    const faces = [];
    // 1. Torso
    const torsoGrid = [];
    for (let i = 0; i <= rows; i++) {
      const y = (i / rows) * 0.82;
      const row = [];
      for (let j = 0; j < cols; j++) {
        const th = (j / cols) * Math.PI * 2;
        row.push(toWorld(h.applyEuler(torsoPoint(y, th, cfg, h), pose.spine)));
      }
      torsoGrid.push(row);
    }
    h.loftGrid(faces, torsoGrid, rgb, true, true, false, toWorld([0, 0, 0]));

    // 2. Pescoço com esternocleidomastoideos
    const nRows = 8, nCols = 24, neckGrid = [];
    for (let i = 0; i <= nRows; i++) {
      const t = i / nRows, y = 0.69 + t * 0.22;
      const rx = (0.118 - 0.012 * t) * cfg.neckWidth;
      const rz = (0.112 - 0.006 * t) * cfg.neckWidth;
      const row = [];
      for (let j = 0; j < nCols; j++) {
        const a = (j / nCols) * Math.PI * 2;
        const x = rx * Math.cos(a);
        let z = rz * Math.sin(a);
        const front = Math.max(0, Math.sin(a));
        const scm = h.gauss(Math.abs(x), 0.067, 0.022) * h.gauss(y, 0.79, 0.15);
        z += front * 0.010 * scm;
        row.push(toWorld(h.vAdd([0, 0.12, 0], h.applyEuler([x, y, z], pose.spine))));
      }
      neckGrid.push(row);
    }
    h.loftGrid(faces, neckGrid, rgb, true, false, false);

    // 3. Cabeça esculpida
    h.buildSculptedHead(faces, headBase, pose.head || [0, 0, 0], cfg.headScale, toWorld, rgb, { rings: 22, segs: 28 });

    return { joints, bones, faces, rootKey: 'hip' };
  }

  window.EdGuide3DModels.register({
    id: 'bust_anatomical',
    name: 'Busto Anatômico (Padrão)',
    type: 'bust',
    isDefault: true,
    version: '2.0.0',
    description: 'Busto anatômico paramétrico com peitorais, clavículas, abdômen, deltoides e cabeça esculpida.',
    defaultAnatomy: DEFAULTS,
    build,
  });
})();

// Modelo de Mão Articulada — ui/models/hand_anatomical.js
// Compatível com HAND_PRESETS e manipulação de juntas do EdGuide3D (thumbA/B..pinkyA/B).
(function () {
  'use strict';
  if (!window.EdGuide3DModels) return;

  function build(obj, h) {
    const pose = obj.pose || {};
    const sc = obj.scale || 1.35;
    const sgn = obj.side === 'left' ? -1 : 1;
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0.25, obj.z || 0];
    const toWorld = p => h.vAdd(base, h.applyEuler(h.vScale(p, sc), rot));
    const rgb = h.hexToRgb(obj.color || '#e2e8f0');

    const wrist = [0, 0.2, 0];
    const palmTop = [0, 0.72, 0];
    const joints = { wrist: toWorld(wrist), palmTop: toWorld(palmTop) };
    const bones = [];
    const faces = [];

    // Palma anatômica com leve curvatura (trapézio + espessura)
    const pw = 0.26, pd = 0.085, py0 = 0.2, py1 = 0.72, topW = pw * 1.08;
    const pv = [
      [-pw, py0, -pd * 0.85], [pw, py0, -pd * 0.85], [pw, py0, pd * 0.85], [-pw, py0, pd * 0.85],
      [-topW, py1, -pd], [topW, py1, -pd * 0.75], [topW, py1, pd * 0.75], [-topW, py1, pd],
    ].map(toWorld);
    [
      [0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4],
      [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7],
    ].forEach(f => faces.push({ pts: f.map(i => pv[i]), rgb, smooth: true }));

    const fingers = [
      { key: 'thumb', base: [-0.24 * sgn, 0.34, 0.04], len1: 0.22, len2: 0.18, r: 0.045, dir: [-0.35 * sgn, 0.85, 0.25] },
      { key: 'index', base: [-0.18 * sgn, 0.72, 0], len1: 0.28, len2: 0.22, r: 0.040, dir: [0, 1, 0] },
      { key: 'mid',   base: [-0.05 * sgn, 0.74, 0], len1: 0.32, len2: 0.25, r: 0.042, dir: [0, 1, 0] },
      { key: 'ring',  base: [0.08 * sgn, 0.72, 0],  len1: 0.29, len2: 0.22, r: 0.040, dir: [0, 1, 0] },
      { key: 'pinky', base: [0.20 * sgn, 0.68, 0],  len1: 0.22, len2: 0.17, r: 0.034, dir: [0, 1, 0] },
    ];

    fingers.forEach(fg => {
      const kA = fg.key + 'A', kB = fg.key + 'B';
      const pA = pose[kA] || [0, 0, 0], pB = pose[kB] || [0, 0, 0];
      const angA = [pA[0], pA[1], (pA[2] || 0) * sgn];
      const angB = [pA[0] + pB[0], pA[1] + pB[1], ((pA[2] || 0) + (pB[2] || 0)) * sgn];
      const d1 = h.applyEuler(h.vScale(h.vNorm(fg.dir), fg.len1), angA);
      const j1 = h.vAdd(fg.base, d1);
      const j2 = h.vAdd(j1, h.applyEuler(h.vScale(h.vNorm(fg.dir), fg.len2), angB));
      const n0 = fg.key + '_0', n1 = fg.key + '_1', n2 = fg.key + '_2';
      joints[n0] = toWorld(fg.base);
      joints[n1] = toWorld(j1);
      joints[n2] = toWorld(j2);
      bones.push({ a: n0, b: n1, r: fg.r * sc, poseKey: kA });
      bones.push({ a: n1, b: n2, r: fg.r * 0.85 * sc, poseKey: kB });

      const r0 = fg.r * sc, r1 = fg.r * 0.85 * sc, r2 = fg.r * 0.68 * sc;
      h.buildLimbMesh(faces, joints[n0], joints[n1], 10, 3, t => h.lerp(r0, r1, t), rgb, true);
      h.buildLimbMesh(faces, joints[n1], joints[n2], 10, 3, t => h.lerp(r1, r2, t), rgb, true);
    });

    return { joints, bones, faces, rootKey: 'wrist' };
  }

  window.EdGuide3DModels.register({
    id: 'hand_anatomical',
    name: 'Mão Articulada (Padrão)',
    type: 'hand',
    isDefault: true,
    version: '2.0.0',
    description: 'Mão articulada com palma esculpida e falanges cilíndricas.',
    build,
  });
})();

// Modelo Busto Low-Poly (Blocagem Rápida) — ui/models/bust_lowpoly.js
(function () {
  'use strict';
  if (!window.EdGuide3DModels) return;

  function build(obj, h) {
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
      { a: 'chest', b: 'head', r: 0.1 * sc, poseKey: 'head' },
    ];

    const slices = [
      { y: 0.00, rx: 0.15, rz: 0.11, zOff: 0.01 },
      { y: 0.12, rx: 0.30, rz: 0.18, zOff: 0.02 },
      { y: 0.24, rx: 0.44, rz: 0.20, zOff: 0.01 },
      { y: 0.34, rx: 0.46, rz: 0.17, zOff: -0.01 },
      { y: 0.42, rx: 0.25, rz: 0.14, zOff: -0.01 },
      { y: 0.48, rx: 0.135, rz: 0.13, zOff: 0.00 },
      { y: 0.66, rx: 0.12, rz: 0.12, zOff: 0.01 },
    ];
    const segs = 16;
    const torsoGrid = slices.map(sl => {
      const row = [];
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * Math.PI * 2;
        const c = Math.cos(th), s = Math.sin(th);
        const chestBump = (sl.y >= 0.12 && sl.y <= 0.36 && s > 0) ? 0.028 * s * s * (0.4 + 0.6 * Math.abs(c)) : 0;
        row.push(toWorld(h.vAdd(hip, h.applyEuler([sl.rx * c, sl.y, sl.rz * s + sl.zOff + chestBump], pose.spine || [0, 0, 0]))));
      }
      return row;
    });
    const faces = [];
    h.loftGrid(faces, torsoGrid, rgb, true, true, false, toWorld(hip));
    h.buildSculptedHead(faces, headBase, pose.head || [0, 0, 0], 1.0, toWorld, rgb, { rings: 12, segs: 16 });
    return { joints, bones, faces, rootKey: 'hip' };
  }

  window.EdGuide3DModels.register({
    id: 'bust_lowpoly',
    name: 'Busto Low-Poly (Blocagem)',
    type: 'bust',
    isDefault: false,
    version: '1.0.0',
    description: 'Busto clássico leve para estudo rápido de planos e luz.',
    build,
  });
})();

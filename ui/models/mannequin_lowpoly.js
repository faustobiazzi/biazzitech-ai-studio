// Modelo Boneco Low-Poly (Clássico / Blocagem Rápida) — ui/models/mannequin_lowpoly.js
(function () {
  'use strict';
  if (!window.EdGuide3DModels) return;

  function addPrism(faces, pA, pB, r, rgb, h) {
    const dir = h.vSub(pB, pA);
    const len = h.vLen(dir);
    if (len < 0.001) return;
    const f = h.vScale(dir, 1 / len);
    const tmp = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = h.vNorm(h.vCross(f, tmp));
    const v = h.vCross(f, u);
    const sides = 6;
    const ringA = [], ringB = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const off = h.vAdd(h.vScale(u, Math.cos(a) * r), h.vScale(v, Math.sin(a) * r));
      ringA.push(h.vAdd(pA, off));
      ringB.push(h.vAdd(pB, off));
    }
    for (let i = 0; i < sides; i++) {
      const n = (i + 1) % sides;
      faces.push({ pts: [ringA[i], ringA[n], ringB[n], ringB[i]], rgb });
    }
    faces.push({ pts: ringB, rgb });
  }

  function build(obj, h) {
    const pose = obj.pose || {};
    const sc = obj.scale || 1.0;
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0, obj.z || 0];
    const toWorld = p => h.vAdd(base, h.applyEuler(h.vScale(p, sc), rot));
    const rgb = h.hexToRgb(obj.color || '#cbd5e1');

    const spine = pose.spine || [0, 0, 0];
    const headRot = pose.head || [0, 0, 0];
    const hip = [0, pose.hipY != null ? pose.hipY : 1.05, 0];
    const chest = h.vAdd(hip, h.applyEuler([0, 0.46, 0], spine));
    const neck = h.vAdd(chest, h.applyEuler([0, 0.16, 0], spine));
    const head = h.vAdd(neck, h.applyEuler([0, 0.22, 0], headRot));
    const lShoulder = h.vAdd(chest, h.applyEuler([0.22, -0.04, 0], spine));
    const rShoulder = h.vAdd(chest, h.applyEuler([-0.22, -0.04, 0], spine));

    const lArm = pose.lArm || [0, 0, 14], lFore = pose.lFore || [-12, 0, 0];
    const rArm = pose.rArm || [0, 0, -14], rFore = pose.rFore || [-12, 0, 0];
    const lElbow = h.vAdd(lShoulder, h.applyEuler([0, -0.32, 0], lArm));
    const lHand = h.vAdd(lElbow, h.applyEuler([0, -0.30, 0], [lArm[0] + lFore[0], lArm[1] + lFore[1], lArm[2] + lFore[2]]));
    const rElbow = h.vAdd(rShoulder, h.applyEuler([0, -0.32, 0], rArm));
    const rHand = h.vAdd(rElbow, h.applyEuler([0, -0.30, 0], [rArm[0] + rFore[0], rArm[1] + rFore[1], rArm[2] + rFore[2]]));

    const lHip = h.vAdd(hip, [0.11, -0.06, 0]), rHip = h.vAdd(hip, [-0.11, -0.06, 0]);
    const lThigh = pose.lThigh || [0, 0, 3], lShin = pose.lShin || [4, 0, 0];
    const rThigh = pose.rThigh || [0, 0, -3], rShin = pose.rShin || [4, 0, 0];
    const lKnee = h.vAdd(lHip, h.applyEuler([0, -0.46, 0], lThigh));
    const lFoot = h.vAdd(lKnee, h.applyEuler([0, -0.46, 0], [lThigh[0] + lShin[0], lThigh[1] + lShin[1], lThigh[2] + lShin[2]]));
    const rKnee = h.vAdd(rHip, h.applyEuler([0, -0.46, 0], rThigh));
    const rFoot = h.vAdd(rKnee, h.applyEuler([0, -0.46, 0], [rThigh[0] + rShin[0], rThigh[1] + rShin[1], rThigh[2] + rShin[2]]));

    const raw = { hip, chest, neck, head, lShoulder, lElbow, lHand, rShoulder, rElbow, rHand, lHip, lKnee, lFoot, rHip, rKnee, rFoot };
    const joints = {};
    Object.keys(raw).forEach(k => { joints[k] = toWorld(raw[k]); });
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

    const faces = [];
    bones.forEach(bn => addPrism(faces, joints[bn.a], joints[bn.b], bn.r, rgb, h));
    // Cabeça esférica low-poly
    const hr = 0.14 * sc;
    const hd = joints.head;
    const rings = 8, segs = 12, grid = [];
    for (let i = 0; i <= rings; i++) {
      const phi = (i / rings) * Math.PI, row = [];
      for (let j = 0; j < segs; j++) {
        const th = (j / segs) * Math.PI * 2;
        row.push([hd[0] + hr * Math.sin(phi) * Math.cos(th), hd[1] - hr + hr * Math.cos(phi), hd[2] + hr * Math.sin(phi) * Math.sin(th)]);
      }
      grid.push(row);
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const jn = (j + 1) % segs;
        faces.push({ pts: [grid[i][j], grid[i][jn], grid[i + 1][jn], grid[i + 1][j]], rgb });
      }
    }
    return { joints, bones, faces, rootKey: 'hip' };
  }

  window.EdGuide3DModels.register({
    id: 'mannequin_lowpoly',
    name: 'Boneco Low-Poly (Blocagem)',
    type: 'mannequin',
    isDefault: false,
    version: '1.0.0',
    description: 'Manequim geométrico leve (prismas + esfera) para blocagem rápida de perspectiva e pose.',
    build,
  });
})();

// Modelo de Corpo Completo Anatômico — ui/models/mannequin_anatomical.js
// Compatível com todas as juntas e poses do EdGuide3D (POSE_PRESETS).
(function () {
  'use strict';
  if (!window.EdGuide3DModels) return;

  const DEFAULTS = {
    torsoWidth: 1.0,
    shoulderWidth: 1.0,
    hipWidth: 1.0,
    muscleMass: 1.0,
    pectoralVolume: 1.0,
    headScale: 1.0,
  };

  function computeJoints(obj, h) {
    const pose = obj.pose || {};
    const sc = obj.scale || 1.0;
    const rot = [obj.rotX || 0, obj.rotY || 0, obj.rotZ || 0];
    const base = [obj.x || 0, obj.y || 0, obj.z || 0];
    const toWorld = p => h.vAdd(base, h.applyEuler(h.vScale(p, sc), rot));

    const cfg = Object.assign({}, DEFAULTS, obj.anatomy || {});
    const spine = pose.spine || [0, 0, 0];
    const headRot = pose.head || [0, 0, 0];

    const hip = [0, pose.hipY != null ? pose.hipY : 1.05, 0];
    const chest = h.vAdd(hip, h.applyEuler([0, 0.46, 0], spine));
    const neck = h.vAdd(chest, h.applyEuler([0, 0.16, 0], spine));
    const head = h.vAdd(neck, h.applyEuler([0, 0.22, 0], headRot));

    const shX = 0.215 * cfg.shoulderWidth;
    const lShoulder = h.vAdd(chest, h.applyEuler([shX, -0.04, 0], spine));
    const rShoulder = h.vAdd(chest, h.applyEuler([-shX, -0.04, 0], spine));

    const lArm = pose.lArm || [0, 0, 14];
    const lFore = pose.lFore || [-12, 0, 0];
    const rArm = pose.rArm || [0, 0, -14];
    const rFore = pose.rFore || [-12, 0, 0];

    const lElbow = h.vAdd(lShoulder, h.applyEuler([0, -0.32, 0], lArm));
    const lHand = h.vAdd(lElbow, h.applyEuler([0, -0.30, 0], [lArm[0] + lFore[0], lArm[1] + lFore[1], lArm[2] + lFore[2]]));
    const rElbow = h.vAdd(rShoulder, h.applyEuler([0, -0.32, 0], rArm));
    const rHand = h.vAdd(rElbow, h.applyEuler([0, -0.30, 0], [rArm[0] + rFore[0], rArm[1] + rFore[1], rArm[2] + rFore[2]]));

    const hipX = 0.105 * cfg.hipWidth;
    const lHip = h.vAdd(hip, [hipX, -0.06, 0]);
    const rHip = h.vAdd(hip, [-hipX, -0.06, 0]);

    const lThigh = pose.lThigh || [0, 0, 3];
    const lShin = pose.lShin || [4, 0, 0];
    const rThigh = pose.rThigh || [0, 0, -3];
    const rShin = pose.rShin || [4, 0, 0];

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

    return { raw, joints, bones, toWorld, cfg, sc, spine, headRot };
  }

  function buildTorsoAndPelvis(faces, ctx, h, rgb) {
    const { raw, toWorld, cfg, spine } = ctx;
    const m = cfg.muscleMass;
    const rows = 15, cols = 22;
    const grid = [];

    // Perfil de y relativo ao hip: de -0.11 (pelve/base) até +0.58 (ombros/trapézio)
    const profile = [
      { y: -0.11, rx: 0.145 * cfg.hipWidth, rz: 0.105 },
      { y: -0.02, rx: 0.175 * cfg.hipWidth, rz: 0.125 }, // quadril / glúteos
      { y: 0.08,  rx: 0.155 * cfg.torsoWidth, rz: 0.110 }, // cintura
      { y: 0.22,  rx: 0.175 * cfg.torsoWidth, rz: 0.125 }, // costelas médias
      { y: 0.36,  rx: 0.205 * cfg.torsoWidth, rz: 0.135 }, // peitoral
      { y: 0.46,  rx: 0.225 * cfg.shoulderWidth, rz: 0.120 }, // cintura escapular
      { y: 0.54,  rx: 0.120, rz: 0.095 }, // base do pescoço / trapézio
    ];

    for (let i = 0; i <= rows; i++) {
      const y = -0.11 + (i / rows) * 0.65;
      let k = 0;
      while (k < profile.length - 2 && y > profile[k + 1].y) k++;
      const a = profile[k], b = profile[k + 1];
      const t = h.clamp((y - a.y) / (b.y - a.y), 0, 1);
      let rx = h.lerp(a.rx, b.rx, t);
      const rz = h.lerp(a.rz, b.rz, t);

      const row = [];
      for (let j = 0; j < cols; j++) {
        const th = (j / cols) * Math.PI * 2;
        const c = Math.cos(th), s = Math.sin(th);
        const absC = Math.abs(c);
        const front = Math.max(0, s);
        const back = Math.max(0, -s);

        let z = rz * s;
        // Peitorais
        const pec = h.gauss(absC, 0.52, 0.28) * h.gauss(y, 0.37, 0.085);
        z += front * 0.032 * pec * cfg.pectoralVolume * m;
        // Abdômen + oblíquos
        const abs = h.gauss(absC, 0.26, 0.16) * h.gauss(y, 0.15, 0.10);
        z += front * 0.014 * abs * m;
        // Glúteos (parte posterior baixa)
        const glute = h.gauss(absC, 0.48, 0.28) * h.gauss(y, -0.04, 0.07);
        z -= back * 0.034 * glute * m;
        // Dorsais e trapézio
        const lats = h.gauss(absC, 0.62, 0.25) * h.gauss(y, 0.34, 0.11);
        z -= back * 0.020 * lats * m;
        // Arredondamento dos deltoides
        rx += 0.022 * h.gauss(absC, 0.92, 0.14) * h.gauss(y, 0.43, 0.07) * m;

        const pLocal = y < 0.02
          ? [rx * c, y, z] // pelve acompanha pouco a torção da coluna
          : h.applyEuler([rx * c, y, z], spine);
        row.push(toWorld(h.vAdd(raw.hip, pLocal)));
      }
      grid.push(row);
    }
    h.loftGrid(faces, grid, rgb, true, true, true);
  }

  function buildNeckAndHead(faces, ctx, h, rgb) {
    const { raw, toWorld, cfg, spine, headRot } = ctx;
    // Pescoço
    h.buildLimbMesh(faces, toWorld(raw.chest), toWorld(raw.neck), 14, 5, (t, th) => {
      const r = h.lerp(0.072, 0.062, t) * ctx.sc;
      const front = Math.max(0, Math.sin(th));
      const scm = h.gauss(Math.abs(Math.cos(th)), 0.58, 0.20) * front * 0.008 * ctx.sc;
      return [r, r + scm];
    }, rgb, true);

    // Cabeça esculpida alinhada ao osso neck -> head
    const headBase = h.vAdd(raw.neck, [0, -0.01, 0]);
    h.buildSculptedHead(faces, headBase, headRot, 0.72 * cfg.headScale, toWorld, rgb, {
      rings: 18,
      segs: 24,
      center: [0, 0.145 * cfg.headScale, 0.008],
    });
  }

  function buildArm(faces, pSh, pEl, pHa, sc, m, rgb, h) {
    // Braço superior: deltoide no topo + bíceps/tríceps no meio + cotovelo
    h.buildLimbMesh(faces, pSh, pEl, 12, 7, (t, th) => {
      const baseR = h.lerp(0.062, 0.044, t) * sc;
      const delt = h.gauss(t, 0.14, 0.14) * 0.022 * m * sc;
      const bicep = h.gauss(t, 0.52, 0.20) * 0.014 * m * sc * (0.6 + 0.4 * Math.abs(Math.sin(th)));
      const r = baseR + delt + bicep;
      return [r * 0.94, r * 1.05];
    }, rgb, true);

    // Antebraço: braquiorradial largo perto do cotovelo afunilando para o punho
    h.buildLimbMesh(faces, pEl, pHa, 10, 6, (t) => {
      const muscle = h.gauss(t, 0.25, 0.22) * 0.016 * m * sc;
      const r = h.lerp(0.044, 0.028, t) * sc + muscle;
      return [r * 1.06, r * 0.90];
    }, rgb, true);

    // Volume simples de mão na ponta
    const dir = h.vNorm(h.vSub(pHa, pEl));
    const handTip = h.vAdd(pHa, h.vScale(dir, 0.11 * sc));
    h.buildLimbMesh(faces, pHa, handTip, 8, 3, (t) => [
      h.lerp(0.032, 0.018, t) * sc,
      h.lerp(0.016, 0.009, t) * sc,
    ], rgb, true);
  }

  function buildLeg(faces, pHip, pKnee, pFoot, sc, m, rgb, h) {
    // Coxa: quadríceps / vasto lateral / isquiotibiais
    h.buildLimbMesh(faces, pHip, pKnee, 14, 8, (t, th) => {
      const front = Math.max(0, Math.sin(th));
      const baseR = h.lerp(0.095, 0.058, t) * sc;
      const quad = h.gauss(t, 0.42, 0.26) * (0.018 + 0.010 * front) * m * sc;
      const r = baseR + quad;
      return [r * 0.95, r * 1.06];
    }, rgb, true);

    // Panturrilha: gastrocnêmio proeminente atrás e tornozelo fino
    h.buildLimbMesh(faces, pKnee, pFoot, 12, 7, (t, th) => {
      const back = Math.max(0, -Math.sin(th));
      const calf = h.gauss(t, 0.30, 0.18) * (0.016 + 0.016 * back) * m * sc;
      const r = h.lerp(0.056, 0.033, t) * sc + calf;
      return [r * 0.92, r * 1.04];
    }, rgb, true);

    // Pé direcionado para frente (+Z aproximado no plano)
    const footFwd = h.vAdd(pFoot, [0, -0.02 * sc, 0.11 * sc]);
    h.buildLimbMesh(faces, pFoot, footFwd, 8, 3, (t) => [
      h.lerp(0.038, 0.026, t) * sc,
      h.lerp(0.032, 0.016, t) * sc,
    ], rgb, true);
  }

  function build(obj, h) {
    const ctx = computeJoints(obj, h);
    const rgb = h.hexToRgb(obj.color || '#cbd5e1');
    const faces = [];
    const m = ctx.cfg.muscleMass;

    buildTorsoAndPelvis(faces, ctx, h, rgb);
    buildNeckAndHead(faces, ctx, h, rgb);
    buildArm(faces, ctx.joints.lShoulder, ctx.joints.lElbow, ctx.joints.lHand, ctx.sc, m, rgb, h);
    buildArm(faces, ctx.joints.rShoulder, ctx.joints.rElbow, ctx.joints.rHand, ctx.sc, m, rgb, h);
    buildLeg(faces, ctx.joints.lHip, ctx.joints.lKnee, ctx.joints.lFoot, ctx.sc, m, rgb, h);
    buildLeg(faces, ctx.joints.rHip, ctx.joints.rKnee, ctx.joints.rFoot, ctx.sc, m, rgb, h);

    return { joints: ctx.joints, bones: ctx.bones, faces, rootKey: 'hip' };
  }

  window.EdGuide3DModels.register({
    id: 'mannequin_anatomical',
    name: 'Corpo Anatômico (Padrão)',
    type: 'mannequin',
    isDefault: true,
    version: '2.0.0',
    description: 'Corpo humano completo articulado com volumes musculares e cabeça esculpida.',
    defaultAnatomy: DEFAULTS,
    build,
  });
})();

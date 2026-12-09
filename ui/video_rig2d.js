// BiazziTech AI Studio - Motor de Rig 2D (Esqueleto FK/IK, Wireframe de Juntas, Wizard de Partes & Base para RigMesh)
(function () {
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  function normAngle(deg) {
    let a = deg % 360;
    if (a > 180) a -= 360;
    if (a < -180) a += 360;
    return a;
  }

  function lerpAngle(a, b, t) {
    const diff = normAngle(b - a);
    return a + diff * t;
  }

  const RIG_TEMPLATES = {
    humanoid: {
      label: 'Homem-Palito / Humanoide',
      desc: '13 juntas (quadril, tronco, cabeça, braços e pernas com dobra em cotovelo/joelho).',
      bones: [
        { id: 'hip', name: 'Quadril (Raiz)', parent: null, len: 0, angle: 0, isRoot: true },
        { id: 'spine', name: 'Tronco', parent: 'hip', len: 70, angle: -90 },
        { id: 'head', name: 'Cabeça', parent: 'spine', len: 38, angle: 0, isHead: true },
        { id: 'l_arm', name: 'Braço Esq', parent: 'spine', len: 48, angle: 135 },
        { id: 'l_fore', name: 'Antebraço Esq', parent: 'l_arm', len: 44, angle: 25, ikEnd: true },
        { id: 'r_arm', name: 'Braço Dir', parent: 'spine', len: 48, angle: -135 },
        { id: 'r_fore', name: 'Antebraço Dir', parent: 'r_arm', len: 44, angle: -25, ikEnd: true },
        { id: 'l_thigh', name: 'Coxa Esq', parent: 'hip', len: 56, angle: 105 },
        { id: 'l_shin', name: 'Canela Esq', parent: 'l_thigh', len: 54, angle: -10, ikEnd: true },
        { id: 'r_thigh', name: 'Coxa Dir', parent: 'hip', len: 56, angle: 75 },
        { id: 'r_shin', name: 'Canela Dir', parent: 'r_thigh', len: 54, angle: 10, ikEnd: true },
      ],
    },
    quadruped: {
      label: 'Criatura / Quadrúpede',
      desc: 'Corpo horizontal com pescoço, cabeça, cauda e patas articuladas.',
      bones: [
        { id: 'hip', name: 'Centro (Raiz)', parent: null, len: 0, angle: 0, isRoot: true },
        { id: 'torso', name: 'Dorso', parent: 'hip', len: 75, angle: 0 },
        { id: 'neck', name: 'Pescoço', parent: 'torso', len: 36, angle: -45 },
        { id: 'head', name: 'Cabeça', parent: 'neck', len: 32, angle: 35, isHead: true },
        { id: 'tail', name: 'Cauda', parent: 'hip', len: 52, angle: -155 },
        { id: 'fl_up', name: 'Pata Diant. Sup', parent: 'torso', len: 44, angle: 85 },
        { id: 'fl_lo', name: 'Pata Diant. Inf', parent: 'fl_up', len: 42, angle: 10, ikEnd: true },
        { id: 'bl_up', name: 'Pata Tras. Sup', parent: 'hip', len: 44, angle: 95 },
        { id: 'bl_lo', name: 'Pata Tras. Inf', parent: 'bl_up', len: 42, angle: -10, ikEnd: true },
      ],
    },
    chain: {
      label: 'Objeto / Braço Articulado (4 elos)',
      desc: 'Cadeia simples para tentáculos, caudas, guindastes ou braços robóticos.',
      bones: [
        { id: 'root', name: 'Base (Raiz)', parent: null, len: 0, angle: 0, isRoot: true },
        { id: 'seg1', name: 'Elo 1', parent: 'root', len: 58, angle: -90 },
        { id: 'seg2', name: 'Elo 2', parent: 'seg1', len: 54, angle: 25, ikEnd: true },
        { id: 'seg3', name: 'Elo 3', parent: 'seg2', len: 48, angle: 20, ikEnd: true },
        { id: 'tip', name: 'Ponta', parent: 'seg3', len: 36, angle: 15, ikEnd: true },
      ],
    },
    secondary_demo: {
      label: 'Física secundária — orelha e cauda (exemplo)',
      desc: 'Exemplo sem asset externo: orelha e cauda com Física secundária ligada para testar presets, scrub e exportação.',
      bones: [
        { id: 'root', name: 'Centro (Raiz)', parent: null, len: 0, angle: 0, isRoot: true },
        { id: 'body', name: 'Corpo', parent: 'root', len: 72, angle: -90 },
        { id: 'ear', name: 'Orelha', parent: 'body', len: 46, angle: -38, physics: { enabled: true, preset: 'cartoon' } },
        { id: 'tail', name: 'Cauda', parent: 'root', len: 64, angle: 145, physics: { enabled: true, preset: 'discreto' } },
        { id: 'tail_tip', name: 'Ponta da cauda', parent: 'tail', len: 42, angle: 18, ikEnd: true, physics: { enabled: true, preset: 'cartoon' } },
      ],
    },
    articulated_bus: {
      label: '🚌 Ônibus Articulado (c/ Sanfona)',
      desc: 'Dois módulos ligados por sanfona flexível de 3 elos (vista superior).',
      bones: [
        { id: 'root', name: 'Frente (Raiz)', parent: null, len: 0, angle: 0, isRoot: true },
        { id: 'front', name: 'Módulo Dianteiro', parent: 'root', len: 74, angle: 0 },
        { id: 'sanf1', name: 'Sanfona 1', parent: 'front', len: 16, angle: 0, isSpring: true },
        { id: 'sanf2', name: 'Sanfona 2', parent: 'sanf1', len: 16, angle: 0, isSpring: true },
        { id: 'sanf3', name: 'Sanfona 3', parent: 'sanf2', len: 16, angle: 0, isSpring: true },
        { id: 'rear', name: 'Módulo Traseiro', parent: 'sanf3', len: 78, angle: 0, ikEnd: true },
      ],
    },
    hand: {
      label: '🖐 Mão Articulada (5 dedos)',
      desc: 'Pulso, palma e 5 dedos com 2 falanges cada para animação de gestos.',
      bones: [
        { id: 'wrist', name: 'Pulso (Raiz)', parent: null, len: 0, angle: 0, isRoot: true },
        { id: 'palm', name: 'Palma', parent: 'wrist', len: 36, angle: -90 },
        { id: 'thumb1', name: 'Polegar Base', parent: 'wrist', len: 24, angle: -145 },
        { id: 'thumb2', name: 'Polegar Ponta', parent: 'thumb1', len: 20, angle: 20, ikEnd: true },
        { id: 'idx1', name: 'Indicador Base', parent: 'palm', len: 28, angle: -24 },
        { id: 'idx2', name: 'Indicador Ponta', parent: 'idx1', len: 22, angle: 5, ikEnd: true },
        { id: 'mid1', name: 'Médio Base', parent: 'palm', len: 32, angle: -4 },
        { id: 'mid2', name: 'Médio Ponta', parent: 'mid1', len: 24, angle: 2, ikEnd: true },
        { id: 'rng1', name: 'Anelar Base', parent: 'palm', len: 28, angle: 16 },
        { id: 'rng2', name: 'Anelar Ponta', parent: 'rng1', len: 22, angle: -2, ikEnd: true },
        { id: 'pnk1', name: 'Mínimo Base', parent: 'palm', len: 22, angle: 34 },
        { id: 'pnk2', name: 'Mínimo Ponta', parent: 'pnk1', len: 18, angle: -5, ikEnd: true },
      ],
    },
  };

  function loadCustomTemplates() {
    try { return JSON.parse(localStorage.getItem('bt_custom_rigs') || '{}') || {}; }
    catch (e) { return {}; }
  }

  function saveCustomTemplate(key, tpl) {
    const all = loadCustomTemplates();
    all[key] = tpl;
    localStorage.setItem('bt_custom_rigs', JSON.stringify(all));
    fetch('/api/video/rigs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save', key, rig: tpl })
    }).catch(() => {});
  }

  function deleteCustomTemplate(key) {
    const all = loadCustomTemplates();
    delete all[key];
    localStorage.setItem('bt_custom_rigs', JSON.stringify(all));
    fetch('/api/video/rigs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', key })
    }).catch(() => {});
  }

  async function syncCustomTemplatesFromServer() {
    try {
      const d = await fetch('/api/video/rigs').then(r => r.json());
      if (d && d.ok && d.rigs && typeof d.rigs === 'object') {
        const local = loadCustomTemplates();
        const merged = { ...local, ...d.rigs };
        localStorage.setItem('bt_custom_rigs', JSON.stringify(merged));
        if (Object.keys(local).some(k => !d.rigs[k])) {
          fetch('/api/video/rigs', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'import', rigs: merged })
          }).catch(() => {});
        }
      }
    } catch (e) {}
  }

  function getTemplateByKey(key) {
    return RIG_TEMPLATES[key] || loadCustomTemplates()[key] || RIG_TEMPLATES.humanoid;
  }

  function createRigFromTemplate(templateKey, stageW, stageH) {
    const tpl = getTemplateByKey(templateKey);
    const rx = Math.round((stageW || 800) / 2);
    const ry = Math.round((stageH || 600) * 0.52);
    const bones = (tpl.bones || []).map(b => ({
      id: b.id,
      name: b.name,
      parent: b.parent,
      len: b.len,
      angle: b.angle,
      isRoot: !!b.isRoot,
      isHead: !!b.isHead,
      isSpring: !!b.isSpring,
      ikEnd: !!b.ikEnd,
      physics: normalizeSecondaryPhysics(b.physics),
      part: null, // { dataUrl, w, h, scale, offsetX, offsetY }
      meshBind: null, // Reservado para futuro RigMesh (vértices + pesos por osso)
    }));
    const rig = {
      version: 1,
      template: templateKey,
      enabled: true,
      showWireframe: true,
      ikEnabled: true,
      style: {
        drawStick: true,
        stickWidth: 5,
        stickColor: '#111111',
        jointRadius: 5,
        showJointDots: true,
      },
      rootX: rx,
      rootY: ry,
      bones,
    };
    return rig;
  }

  function createDefaultPose(rig) {
    const angles = {};
    (rig.bones || []).forEach(b => { angles[b.id] = b.angle || 0; });
    return {
      rootX: rig.rootX != null ? rig.rootX : 400,
      rootY: rig.rootY != null ? rig.rootY : 310,
      angles,
    };
  }

  function interpolatePose(rig, poseA, poseB, t) {
    const a = poseA || createDefaultPose(rig);
    const b = poseB || a;
    const angles = {};
    (rig.bones || []).forEach(bone => {
      const angA = (a.angles && a.angles[bone.id] != null) ? a.angles[bone.id] : bone.angle;
      const angB = (b.angles && b.angles[bone.id] != null) ? b.angles[bone.id] : angA;
      angles[bone.id] = lerpAngle(angA, angB, t);
    });
    return {
      rootX: a.rootX + (b.rootX - a.rootX) * t,
      rootY: a.rootY + (b.rootY - a.rootY) * t,
      angles,
    };
  }


  // Física secundária/soft-body genérica: mola angular determinística por osso.
  // Serve para qualquer parte mole ou pendente (cabelo, roupa, orelha, cauda,
  // mochila etc.). A simulação é função pura da sequência de poses base, do
  // fps e dos parâmetros: preview, scrub, loop e exportação calculam igual,
  // sem relógio real e sem depender da ordem em que os quadros foram vistos.
  const SECONDARY_PHYSICS_PRESETS = {
    discreto: { label: 'Discreto', stiffness: 72, damping: 78, gravity: 18, amplitude: 8 },
    cartoon: { label: 'Cartoon', stiffness: 42, damping: 38, gravity: 35, amplitude: 22 },
    exagerado: { label: 'Exagerado', stiffness: 24, damping: 18, gravity: 55, amplitude: 42 },
  };

  function _clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function normalizeSecondaryPhysics(input) {
    if (!input || typeof input !== 'object') return null;
    const presetKey = SECONDARY_PHYSICS_PRESETS[input.preset] ? input.preset : 'cartoon';
    const preset = SECONDARY_PHYSICS_PRESETS[presetKey];
    const hasCustom = ['stiffness', 'damping', 'gravity', 'amplitude'].some(k => input[k] != null);
    return {
      enabled: !!input.enabled,
      preset: hasCustom && input.preset === 'personalizado' ? 'personalizado' : presetKey,
      stiffness: _clampNum(input.stiffness, 0, 100, preset.stiffness),
      damping: _clampNum(input.damping, 0, 100, preset.damping),
      gravity: _clampNum(input.gravity, -100, 100, preset.gravity),
      amplitude: _clampNum(input.amplitude, 0, 60, preset.amplitude),
    };
  }

  function secondaryPhysicsPreset(key) {
    const presetKey = SECONDARY_PHYSICS_PRESETS[key] ? key : 'cartoon';
    return { enabled: true, preset: presetKey, ...SECONDARY_PHYSICS_PRESETS[presetKey] };
  }

  function hasSecondaryPhysics(rig) {
    return !!(rig && Array.isArray(rig.bones) && rig.bones.some(b =>
      b && !b.isRoot && (b.len || 0) > 0 && b.physics && b.physics.enabled));
  }

  function normalizeRigPhysics(rig) {
    if (!rig || !Array.isArray(rig.bones)) return rig;
    rig.bones.forEach(b => { if (b) b.physics = normalizeSecondaryPhysics(b.physics); });
    return rig;
  }

  function _clonePose(pose, rig) {
    const base = pose || createDefaultPose(rig);
    return {
      rootX: base.rootX != null ? base.rootX : 400,
      rootY: base.rootY != null ? base.rootY : 310,
      angles: { ...(base.angles || {}) },
    };
  }

  // Simula a sequência inteira a partir do quadro 1 e devolve uma pose nova
  // por quadro (bake determinístico). Não altera rig nem poses de entrada.
  function simulateSecondaryPhysics(rig, poses, fps) {
    const seq = Array.isArray(poses) ? poses : [];
    const out = seq.map(p => _clonePose(p, rig));
    if (!rig || !Array.isArray(rig.bones) || !seq.length || !hasSecondaryPhysics(rig)) return out;
    const safeFps = _clampNum(fps, 1, 60, 12);
    const substeps = 4;
    const dt = 1 / (safeFps * substeps);
    const states = {};
    const prevAnchor = {};
    const prevPrevAnchor = {};
    const prevWorldAngle = {};
    const prevPrevWorldAngle = {};

    seq.forEach((basePose, frameIdx) => {
      const pose = out[frameIdx];
      const world = computeWorldPose(rig, _clonePose(basePose, rig));
      rig.bones.forEach(bone => {
        if (!bone || bone.isRoot || (bone.len || 0) <= 0) return;
        const cfg = normalizeSecondaryPhysics(bone.physics);
        if (!cfg || !cfg.enabled || cfg.amplitude <= 0) return;
        const wb = world[bone.id];
        if (!wb) return;
        if (!states[bone.id]) states[bone.id] = { x: 0, v: 0 };
        const st = states[bone.id];

        // Aceleração da âncora e do ângulo base entre quadros (diferença
        // finita determinística). No primeiro quadro não há histórico.
        let force = 0;
        const anchor = { x: wb.x1, y: wb.y1 };
        if (prevAnchor[bone.id] && prevPrevAnchor[bone.id]) {
          const ax = (anchor.x - 2 * prevAnchor[bone.id].x + prevPrevAnchor[bone.id].x) * safeFps * safeFps;
          const ay = (anchor.y - 2 * prevAnchor[bone.id].y + prevPrevAnchor[bone.id].y) * safeFps * safeFps;
          const rad = wb.worldAngle * DEG2RAD;
          const tangentX = -Math.sin(rad);
          const tangentY = Math.cos(rad);
          const tangential = ax * tangentX + ay * tangentY;
          force += -(tangential / Math.max(24, bone.len || 24)) * RAD2DEG * 1.6;
        }
        if (prevWorldAngle[bone.id] != null && prevPrevWorldAngle[bone.id] != null) {
          const d1 = normAngle(wb.worldAngle - prevWorldAngle[bone.id]);
          const d0 = normAngle(prevWorldAngle[bone.id] - prevPrevWorldAngle[bone.id]);
          force += -((d1 - d0) * safeFps * safeFps) * 0.8;
        }
        // Gravidade: tendência discreta de cair em direção a "para baixo"
        // (90°), limitada pela amplitude. Gravidade negativa inverte.
        const sag = Math.max(-cfg.amplitude, Math.min(cfg.amplitude, normAngle(90 - wb.worldAngle)));
        const gravityTarget = sag * (cfg.gravity / 100) * 0.7;

        const omega = 2 + (cfg.stiffness / 100) * 26; // 2..28 rad/s
        const zeta = 0.05 + (cfg.damping / 100) * 1.35; // subamortecido..sobreamortecido
        const k = omega * omega;
        const c = 2 * zeta * omega;
        const forceScale = 0.35 + cfg.amplitude / 30;
        for (let i = 0; i < substeps; i++) {
          const accel = -k * (st.x - gravityTarget) - c * st.v + force * forceScale;
          st.v += accel * dt;
          st.v = Math.max(-720, Math.min(720, st.v));
          st.x += st.v * dt;
          if (st.x > cfg.amplitude) { st.x = cfg.amplitude; if (st.v > 0) st.v = 0; }
          if (st.x < -cfg.amplitude) { st.x = -cfg.amplitude; if (st.v < 0) st.v = 0; }
          if (!Number.isFinite(st.x) || !Number.isFinite(st.v)) { st.x = 0; st.v = 0; }
        }
        const baseAngle = (pose.angles[bone.id] != null) ? pose.angles[bone.id] : (bone.angle || 0);
        pose.angles[bone.id] = baseAngle + st.x;
        prevPrevAnchor[bone.id] = prevAnchor[bone.id] || null;
        prevAnchor[bone.id] = anchor;
        prevPrevWorldAngle[bone.id] = prevWorldAngle[bone.id] != null ? prevWorldAngle[bone.id] : null;
        prevWorldAngle[bone.id] = wb.worldAngle;
      });
    });
    return out;
  }

  // Bake = mesma função pura, quadro a quadro; exportação e preview iguais.
  function bakeSecondaryPhysics(rig, poses, fps) {
    return simulateSecondaryPhysics(rig, poses, fps);
  }

  // Forward Kinematics: retorna mapa { [boneId]: { x1, y1, x2, y2, worldAngle, bone } }
  function computeWorldPose(rig, pose) {
    const p = pose || createDefaultPose(rig);
    const map = {};
    (rig.bones || []).forEach(bone => {
      const localAng = (p.angles && p.angles[bone.id] != null) ? p.angles[bone.id] : bone.angle;
      if (!bone.parent || !map[bone.parent]) {
        const x1 = p.rootX != null ? p.rootX : 400;
        const y1 = p.rootY != null ? p.rootY : 310;
        const wa = localAng;
        const x2 = x1 + Math.cos(wa * DEG2RAD) * (bone.len || 0);
        const y2 = y1 + Math.sin(wa * DEG2RAD) * (bone.len || 0);
        map[bone.id] = { x1, y1, x2, y2, worldAngle: wa, bone };
      } else {
        const par = map[bone.parent];
        const x1 = par.x2;
        const y1 = par.y2;
        const wa = par.worldAngle + localAng;
        const x2 = x1 + Math.cos(wa * DEG2RAD) * (bone.len || 0);
        const y2 = y1 + Math.sin(wa * DEG2RAD) * (bone.len || 0);
        map[bone.id] = { x1, y1, x2, y2, worldAngle: wa, bone };
      }
    });
    return map;
  }

  // Inverse Kinematics de 2 ossos (ex: ombro+cotovelo para alcançar mão, ou coxa+joelho para pé)
  function solveTwoBoneIK(rig, pose, endBoneId, targetX, targetY) {
    const endBone = rig.bones.find(b => b.id === endBoneId);
    if (!endBone || !endBone.parent) return false;
    const midBone = rig.bones.find(b => b.id === endBone.parent);
    if (!midBone || !midBone.parent) return false;

    const worldBefore = computeWorldPose(rig, pose);
    const grandPar = worldBefore[midBone.parent];
    if (!grandPar) return false;

    const ox = grandPar.x2;
    const oy = grandPar.y2;
    const L1 = Math.max(1, midBone.len || 1);
    const L2 = Math.max(1, endBone.len || 1);

    const dx = targetX - ox;
    const dy = targetY - oy;
    const distRaw = Math.hypot(dx, dy);
    const minD = Math.abs(L1 - L2) + 1;
    const maxD = L1 + L2 - 0.5;
    const d = Math.max(minD, Math.min(maxD, distRaw));

    const baseAng = Math.atan2(dy, dx);
    const cosA1 = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
    const cosA2 = Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2)));

    // Preserva a direção atual da dobra (cotovelo/joelho dobrando para o mesmo lado)
    const curEndAng = (pose.angles[endBone.id] != null) ? pose.angles[endBone.id] : endBone.angle;
    const bendSign = curEndAng >= 0 ? 1 : -1;

    const a1 = Math.acos(cosA1);
    const a2 = Math.acos(cosA2);

    const worldMidAng = (baseAng - bendSign * a1) * RAD2DEG;
    const localMidAng = normAngle(worldMidAng - grandPar.worldAngle);
    const localEndAng = normAngle(bendSign * (180 - a2 * RAD2DEG));

    pose.angles[midBone.id] = localMidAng;
    pose.angles[endBone.id] = localEndAng;
    return true;
  }

  // Distribui suavemente a curvatura em cadeias de "Mola / Sanfona" (ex: sanfona de ônibus articulado)
  function solveSpringChain(rig, pose, targetBoneId, targetX, targetY) {
    const endBone = rig.bones.find(b => b.id === targetBoneId);
    if (!endBone) return false;
    const springs = [];
    let cur = endBone.isSpring ? endBone : rig.bones.find(b => b.id === endBone.parent);
    while (cur && cur.isSpring) {
      springs.unshift(cur);
      cur = rig.bones.find(b => b.id === cur.parent);
    }
    if (!springs.length) return false;

    const anchorId = springs[0].parent;
    const world = computeWorldPose(rig, pose);
    const anchor = anchorId ? world[anchorId] : null;
    const ax = anchor ? anchor.x2 : (pose.rootX || 400);
    const ay = anchor ? anchor.y2 : (pose.rootY || 300);
    const baseAng = anchor ? anchor.worldAngle : 0;

    const desiredWorld = Math.atan2(targetY - ay, targetX - ax) * RAD2DEG;
    const totalBend = normAngle(desiredWorld - baseAng);
    const step = totalBend / springs.length;
    springs.forEach(sb => { pose.angles[sb.id] = step; });
    if (!endBone.isSpring && endBone.id !== springs[springs.length - 1].id) {
      pose.angles[endBone.id] = step * 0.5;
    }
    return true;
  }

  // Cache de imagens das partes para desenho síncrono em 60fps
  const _imgCache = new Map();
  function getPartImg(dataUrl, onLoadCb) {
    if (!dataUrl) return null;
    let entry = _imgCache.get(dataUrl);
    if (!entry) {
      const img = new Image();
      entry = { img, loaded: false };
      img.onload = () => {
        entry.loaded = true;
        if (onLoadCb) onLoadCb();
      };
      img.src = dataUrl;
      _imgCache.set(dataUrl, entry);
    }
    return entry.loaded ? entry.img : null;
  }

  function drawRig(ctx, rig, pose, opts) {
    if (!rig || !rig.enabled) return;
    const options = opts || {};
    const world = computeWorldPose(rig, pose);
    const handleWorld = options.handlePose ? computeWorldPose(rig, options.handlePose) : world;
    const st = rig.style || {};
    const stickColor = st.stickColor || '#111111';
    const stickW = Math.max(1, st.stickWidth || 5);
    const showStick = st.drawStick !== false;
    const showHandles = !!options.showHandles && rig.showWireframe !== false;
    const selectedId = options.selectedBoneId || null;

    ctx.save();
    // 1. Desenha peças (ou homem-palito)
    rig.bones.forEach(bone => {
      const wb = world[bone.id];
      if (!wb) return;
      if (bone.part && bone.part.dataUrl) {
        const img = getPartImg(bone.part.dataUrl, options.onAssetLoad);
        if (img) {
          ctx.save();
          ctx.translate(wb.x1, wb.y1);
          ctx.rotate((wb.worldAngle + (bone.part.rotOffset || 0)) * DEG2RAD);
          const sc = bone.part.scale != null ? bone.part.scale : 1;
          const dw = (bone.part.w || img.width) * sc;
          const dh = (bone.part.h || img.height) * sc;
          const ox = bone.part.offsetX != null ? bone.part.offsetX : 0;
          const oy = bone.part.offsetY != null ? bone.part.offsetY : -dh / 2;
          if (bone.part.flipH) {
            ctx.translate(ox + dw / 2, oy + dh / 2);
            ctx.scale(-1, 1);
            ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          } else {
            ctx.drawImage(img, ox, oy, dw, dh);
          }
          ctx.restore();
          return;
        }
      }
      if (!showStick) return;
      if (bone.len > 0) {
        if (bone.isHead) {
          const r = Math.max(10, bone.len * 0.48);
          const cx = (wb.x1 + wb.x2) / 2;
          const cy = (wb.y1 + wb.y2) / 2;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.lineWidth = Math.max(2, stickW * 0.75);
          ctx.strokeStyle = stickColor;
          ctx.stroke();
        } else if (bone.isSpring) {
          const steps = 6;
          const dx = wb.x2 - wb.x1, dy = wb.y2 - wb.y1;
          const nx = -dy / Math.max(1, bone.len), ny = dx / Math.max(1, bone.len);
          const amp = Math.max(4, stickW * 1.3);
          ctx.beginPath();
          ctx.moveTo(wb.x1, wb.y1);
          for (let s = 1; s < steps; s++) {
            const frac = s / steps;
            const side = (s % 2 === 0 ? 1 : -1) * amp;
            ctx.lineTo(wb.x1 + dx * frac + nx * side, wb.y1 + dy * frac + ny * side);
          }
          ctx.lineTo(wb.x2, wb.y2);
          ctx.lineWidth = Math.max(2, stickW * 0.7);
          ctx.lineJoin = 'round';
          ctx.strokeStyle = stickColor;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(wb.x1, wb.y1);
          ctx.lineTo(wb.x2, wb.y2);
          ctx.lineWidth = stickW;
          ctx.lineCap = 'round';
          ctx.strokeStyle = stickColor;
          ctx.stroke();
        }
      }
    });

    // 2. Wireframe de juntas (somente durante edição, oculto no play/export)
    if (showHandles) {
      rig.bones.forEach(bone => {
        const wb = handleWorld[bone.id];
        if (!wb) return;
        const isSel = selectedId === bone.id;
        if (bone.len > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(wb.x1, wb.y1);
          ctx.lineTo(wb.x2, wb.y2);
          ctx.strokeStyle = isSel ? '#ffd54f' : 'rgba(41, 173, 255, 0.85)';
          ctx.lineWidth = isSel ? 2.5 : 1.5;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.restore();
        }
        // Pino da ponta / junta
        const px = bone.isRoot ? wb.x1 : wb.x2;
        const py = bone.isRoot ? wb.y1 : wb.y2;
        ctx.beginPath();
        ctx.arc(px, py, bone.isRoot ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = bone.isRoot ? '#ff7043' : (isSel ? '#ffd54f' : '#29adff');
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#0d1117';
        ctx.stroke();
      });
    }
    ctx.restore();
  }

  function hitTestJoint(rig, pose, x, y, radius) {
    if (!rig || !rig.enabled) return null;
    const r = radius || 14;
    const world = computeWorldPose(rig, pose);
    let best = null;
    let bestD = r;
    // Testa primeiro pontas (mais específicas) e depois a raiz
    for (let i = rig.bones.length - 1; i >= 0; i--) {
      const bone = rig.bones[i];
      const wb = world[bone.id];
      if (!wb) continue;
      const px = bone.isRoot ? wb.x1 : wb.x2;
      const py = bone.isRoot ? wb.y1 : wb.y2;
      const d = Math.hypot(x - px, y - py);
      if (d <= bestD) {
        bestD = d;
        best = bone.id;
      }
    }
    return best;
  }

  // Detector de Ilhas Conectadas (para identificar e separar partes de um asset/personagem)
  function detectCanvasParts(srcCanvas) {
    const w = srcCanvas.width, h = srcCanvas.height;
    const ctx = srcCanvas.getContext('2d');
    const data = ctx.getImageData(0, 0, w, h).data;
    const visited = new Uint8Array(w * h);

    // Verifica se a imagem tem fundo transparente ou branco sólido
    let hasAlpha = false;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] < 240) { hasAlpha = true; break; }
    }
    const isSolid = (idx) => {
      const i = idx * 4;
      if (hasAlpha) return data[i + 3] > 24;
      return data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245;
    };

    const parts = [];
    const stack = new Int32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const startIdx = y * w + x;
        if (visited[startIdx] || !isSolid(startIdx)) continue;
        let sp = 0;
        stack[sp++] = startIdx;
        visited[startIdx] = 1;
        let minX = x, maxX = x, minY = y, maxY = y, count = 0;
        const pixels = [];
        while (sp > 0) {
          const cur = stack[--sp];
          const cx = cur % w;
          const cy = (cur / w) | 0;
          count++;
          pixels.push(cur);
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
          const nbs = [
            cx > 0 ? cur - 1 : -1,
            cx < w - 1 ? cur + 1 : -1,
            cy > 0 ? cur - w : -1,
            cy < h - 1 ? cur + w : -1,
          ];
          for (let k = 0; k < 4; k++) {
            const ni = nbs[k];
            if (ni >= 0 && !visited[ni] && isSolid(ni)) {
              visited[ni] = 1;
              stack[sp++] = ni;
            }
          }
        }
        if (count < 16) continue; // ignora ruído minúsculo
        const pw = maxX - minX + 1;
        const ph = maxY - minY + 1;
        const pc = document.createElement('canvas');
        pc.width = pw;
        pc.height = ph;
        const pctx = pc.getContext('2d');
        const out = pctx.createImageData(pw, ph);
        for (let p = 0; p < pixels.length; p++) {
          const idx = pixels[p];
          const sx = idx % w;
          const sy = (idx / w) | 0;
          const si = idx * 4;
          const di = ((sy - minY) * pw + (sx - minX)) * 4;
          out.data[di] = data[si];
          out.data[di + 1] = data[si + 1];
          out.data[di + 2] = data[si + 2];
          out.data[di + 3] = data[si + 3];
        }
        pctx.putImageData(out, 0, 0);
        parts.push({ x: minX, y: minY, w: pw, h: ph, pixels: count, dataUrl: pc.toDataURL('image/png') });
      }
    }
    return parts.sort((a, b) => b.pixels - a.pixels).slice(0, 24);
  }

  // Modal Wizard de Rig 2D
  let _wizApi = null;
  let _wizRig = null;
  let _wizDetectedParts = [];

  function ensureWizardModal() {
    let modal = document.getElementById('vid-rig-modal');
    if (modal) return modal;
    modal = document.createElement('aside');
    modal.id = 'vid-rig-modal';
    modal.className = 'vid-rig-drawer';
    modal.style.display = 'none';
    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-head">
          <h3>🦴 Wizard de Rig 2D</h3>
          <button class="mini-btn" onclick="VidRig2D.closeWizard()" title="Fechar painel Rig 2D">✕</button>
        </div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:10px;font-size:12px">
          <details id="rig-wiz-tips" class="vid-rig-tips">
            <summary>💡 Como funciona (separar por partes)</summary>
            <div style="opacity:0.9;margin-top:6px;line-height:1.45">
              • <b>Modo Homem-Palito:</b> já desenha o corpo e dobra todas as juntas automaticamente sem precisar de imagens.<br>
              • <b>Modo Por Partes (PNG):</b> para personagens ilustrados dobrarem sem rasgar, separe cabeça, tronco, braços e pernas (ou use o detector abaixo se estiverem soltos na imagem).<br>
              • <i>Estrutura preparada para futuro <b>RigMesh</b> (deformação contínua de imagem única).</i>
            </div>
          </details>

          <div style="display:flex;flex-direction:column;gap:8px">
            <div>
              <label style="font-weight:700;display:block;margin-bottom:4px">1. Modelo de Esqueleto</label>
              <select id="rig-wiz-tpl" style="width:100%" onchange="VidRig2D._onTplChange(this.value)">
                <option value="humanoid">🧑 Homem-Palito / Humanoide (11 ossos)</option>
                <option value="quadruped">🐾 Criatura / Quadrúpede (9 ossos)</option>
                <option value="chain">🦾 Braço / Cauda / Objeto (4 elos)</option>
              </select>
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
              <label><input type="checkbox" id="rig-wiz-stick" checked> Desenhar Palito</label>
              <label><input type="checkbox" id="rig-wiz-ik" checked> IK (dobrar ao arrastar)</label>
              <label>Cor: <input type="color" id="rig-wiz-color" value="#111111"></label>
            </div>
            <div>
              <label style="font-weight:700;display:block;margin-bottom:3px">🔗 Acoplar raiz a outra camada/osso (Agrupar):</label>
              <select id="rig-wiz-parent-link" style="width:100%">
                <option value="">(Nenhum — independente)</option>
              </select>
            </div>
          </div>

          <details id="rig-wiz-builder" class="vid-rig-tips">
            <summary>✨ Criar / Editar Rig Próprio (IA ou Manual)</summary>
            <div style="display:flex;flex-direction:column;gap:7px;margin-top:7px">
              <div id="rig-wiz-ai-row" style="display:flex;gap:4px">
                <input id="rig-wiz-ai-prompt" placeholder="Ex: ônibus articulado visto de cima com sanfona de 3 elos" style="flex:1;font-size:11px">
                <button class="mini-btn key-save" id="rig-wiz-ai-btn" onclick="VidRig2D._generateWithAi()">✨ Gerar</button>
              </div>
              <div id="rig-wiz-ai-msg" style="font-size:11px;opacity:0.85"></div>
              <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:5px;padding:6px">
                <div style="font-size:10.5px;opacity:0.85;margin-bottom:4px">
                  <strong>📜 Ou monte por Script (sem IA):</strong> 1 osso por linha (<code>nome tamanho [angulo] [mola] [ik]</code>):
                </div>
                <textarea id="rig-wiz-script" rows="4" style="width:100%;font-family:monospace;font-size:10.5px"># Exemplo ônibus articulado:
Frente 74 0
Sanfona1 16 0 mola
Sanfona2 16 0 mola
Sanfona3 16 0 mola
Traseira 78 0 ik</textarea>
                <div style="display:flex;justify-content:flex-end;margin-top:4px">
                  <button class="mini-btn" onclick="VidRig2D._applyManualScript()">▶ Aplicar Script</button>
                </div>
              </div>
              <div id="rig-wiz-builder-list" style="display:flex;flex-direction:column;gap:4px;max-height:150px;overflow:auto"></div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:space-between">
                <button class="mini-btn" onclick="VidRig2D._addCustomBone()">➕ Osso</button>
                <button class="mini-btn" onclick="VidRig2D._saveCustomTemplate()">💾 Salvar no Sistema</button>
                <button class="mini-btn" onclick="VidRig2D._exportCustomRigs()" title="Exportar rigs customizados (.btrig)">⬇ .btrig</button>
                <label class="mini-btn" style="cursor:pointer" title="Importar rigs customizados (.btrig / .json)">📂 .btrig<input type="file" accept=".btrig,.json" style="display:none" onchange="VidRig2D._importCustomRigs(this)"></label>
                <button class="mini-btn" onclick="VidRig2D._deleteCustomTemplate()" title="Excluir modelo customizado selecionado" style="color:#ff8a80">🗑️</button>
              </div>
            </div>
          </details>

          <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px">
              <strong>2. Asset &amp; Partes (Opcional)</strong>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="mini-btn" onclick="VidRig2D._detectFromCurrentLayer()">🔍 Detectar da Camada</button>
                <label class="mini-btn" style="cursor:pointer">📂 Imagem<input type="file" accept="image/*" style="display:none" onchange="VidRig2D._detectFromFile(this)"></label>
              </div>
            </div>
            <div id="rig-wiz-btpic-box" style="display:none;background:rgba(212,155,56,0.09);border:1px solid rgba(212,155,56,0.4);border-radius:6px;padding:8px;margin-bottom:8px;font-size:11.5px;line-height:1.4"></div>
            <div id="rig-wiz-detect-msg" style="font-size:11px;opacity:0.85;margin-bottom:6px"></div>
            <div id="rig-wiz-parts-grid" style="display:flex;gap:6px;flex-wrap:wrap;max-height:135px;overflow:auto"></div>
            <div id="rig-wiz-bones-list" style="display:grid;grid-template-columns:1fr;gap:5px;margin-top:8px"></div>
          </div>
        </div>
        <div class="modal-foot" style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">
          <button class="mini-btn" onclick="VidRig2D._removeRig()" style="color:#ff8a80" title="Remover Rig da camada">🗑️</button>
          <div style="display:flex;gap:6px">
            <button class="mini-btn" onclick="VidRig2D.closeWizard()">Fechar</button>
            <button class="mini-btn key-save" onclick="VidRig2D._applyWizard()">🦴 Aplicar Rig</button>
          </div>
        </div>
      </div>
    `;
    const ws = document.getElementById('vid-workspace');
    (ws || document.body).appendChild(modal);
    return modal;
  }

  let _wizOpenPartEditId = null;

  function livePreviewRig() {
    if (_wizApi && _wizApi.previewRig && _wizRig) _wizApi.previewRig(_wizRig);
  }

  function renderWizardBones() {
    const box = document.getElementById('rig-wiz-bones-list');
    if (!box || !_wizRig) return;
    box.innerHTML = '';
    const btLayers = (_wizBtpicState && _wizBtpicState.allLayers) || [];
    _wizRig.bones.filter(b => !b.isRoot).forEach(b => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:5px;padding:5px 7px;background:rgba(255,255,255,0.04);border-radius:6px;border:1px solid rgba(255,255,255,0.08)';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:wrap';
      const hasPart = !!(b.part && b.part.dataUrl);
      const btOpts = btLayers.length
        ? `<select class="rig-bt-sel" style="max-width:118px;font-size:10.5px" title="Apontar camada do .btpic para este osso"><option value="">-- .btpic --</option>` +
          btLayers.map(l => `<option value="${l.id}" ${b._btpicLayerId === l.id ? 'selected' : ''}>${l.name}</option>`).join('') + `</select>`
        : '';
      row.innerHTML = `
        <span style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:70px" title="${b.name}">${b.name}</span>
        <div style="display:flex;gap:4px;align-items:center">
          ${hasPart ? `<img src="${b.part.dataUrl}" style="width:20px;height:20px;object-fit:contain;background:#222;border-radius:3px">` : ''}
          ${btOpts}
          <label class="mini-btn" style="padding:2px 6px;font-size:10.5px;cursor:pointer" title="Anexar PNG do computador">📂<input type="file" accept="image/*" style="display:none"></label>
          ${hasPart ? `<button type="button" class="mini-btn rig-part-cfg" style="padding:2px 5px;font-size:10.5px" title="Ajustar posição, escala, rotação e ordem desta camada">⚙️</button>` : ''}
          ${hasPart ? `<button type="button" class="mini-btn rig-part-clr" style="padding:2px 5px;font-size:10.5px" title="Remover peça">✕</button>` : ''}
        </div>
      `;
      const btSel = row.querySelector('.rig-bt-sel');
      if (btSel) {
        btSel.onchange = () => {
          if (!btSel.value) {
            b.part = null; b._btpicLayerId = '';
          } else {
            const info = btLayers.find(x => x.id === btSel.value);
            const wb = _wizBtpicState.world && _wizBtpicState.world[b.id];
            if (info && wb) {
              bakeCanvasToBone(b, wb, info.canvas, _wizBtpicState.guideInfo.fitScale, _wizBtpicState.guideInfo.offX, _wizBtpicState.guideInfo.offY);
              b._btpicLayerId = info.id;
              _wizBtpicState.sourceByBone[b.id] = info;
              _wizBtpicState.unmatched = _wizBtpicState.unmatched.filter(u => u.id !== info.id);
              _wizBtpicState.matchedCount = _wizRig.bones.filter(x => !x.isRoot && x.part).length;
            }
          }
          renderWizardBones();
          renderBtpicWizardBox();
          livePreviewRig();
        };
      }
      const inp = row.querySelector('input[type="file"]');
      inp.onchange = (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          const img = new Image();
          img.onload = () => {
            const sc = Math.max(0.15, Math.min(2.5, (b.len || 48) / Math.max(1, img.width)));
            b.part = { dataUrl: r.result, w: img.width, h: img.height, scale: sc, offsetX: 0, offsetY: -(img.height * sc) / 2, rotOffset: 0, flipH: false };
            b._btpicLayerId = '';
            renderWizardBones();
            livePreviewRig();
          };
          img.src = r.result;
        };
        r.readAsDataURL(f);
      };
      const cfgBtn = row.querySelector('.rig-part-cfg');
      if (cfgBtn) cfgBtn.onclick = () => { _wizOpenPartEditId = _wizOpenPartEditId === b.id ? null : b.id; renderWizardBones(); };
      const clr = row.querySelector('.rig-part-clr');
      if (clr) clr.onclick = () => { b.part = null; b._btpicLayerId = ''; if (_wizOpenPartEditId === b.id) _wizOpenPartEditId = null; renderWizardBones(); renderBtpicWizardBox(); livePreviewRig(); };
      wrap.appendChild(row);

      // Física secundária por osso/parte (nome genérico, qualquer parte mole).
      {
        const phys = normalizeSecondaryPhysics(b.physics) || { enabled: false, preset: 'cartoon', ...SECONDARY_PHYSICS_PRESETS.cartoon };
        b.physics = phys;
        const boxPhys = document.createElement('div');
        boxPhys.className = 'rig-secondary-physics';
        boxPhys.style.cssText = 'display:flex;flex-direction:column;gap:5px;padding:6px;background:rgba(0,0,0,0.22);border-radius:5px;font-size:10.5px';
        const presetOpts = Object.entries(SECONDARY_PHYSICS_PRESETS)
          .map(([k, v]) => `<option value="${k}" ${phys.preset === k ? 'selected' : ''}>${v.label}</option>`).join('') +
          `<option value="personalizado" ${phys.preset === 'personalizado' ? 'selected' : ''}>Personalizado</option>`;
        const slider = (key, label, min, max, title) => `
          <label title="${title}" style="display:grid;grid-template-columns:78px 1fr 30px;align-items:center;gap:5px">
            <span>${label}</span>
            <input type="range" min="${min}" max="${max}" step="1" value="${Math.round(phys[key])}" data-phys="${key}" aria-label="${label} da física secundária de ${b.name}" ${phys.enabled ? '' : 'disabled'}>
            <output data-phys-out="${key}">${Math.round(phys[key])}</output>
          </label>`;
        boxPhys.innerHTML = `
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
            <label style="display:flex;align-items:center;gap:4px;font-weight:700" title="Mola determinística para partes moles ou pendentes: cabelo, roupa, orelha, cauda, mochila etc.">
              <input type="checkbox" data-phys-enabled ${phys.enabled ? 'checked' : ''}> Física secundária
            </label>
            <label>Preset
              <select data-phys-preset aria-label="Preset de física secundária de ${b.name}" ${phys.enabled ? '' : 'disabled'}>${presetOpts}</select>
            </label>
          </div>
          ${slider('stiffness', 'Rigidez', 0, 100, 'Maior = volta mais rápido à pose base')}
          ${slider('damping', 'Amortecimento', 0, 100, 'Maior = balança menos tempo')}
          ${slider('gravity', 'Gravidade', -100, 100, 'Tendência de cair para baixo; negativo inverte')}
          ${slider('amplitude', 'Amplitude °', 0, 60, 'Limite máximo do desvio em graus')}
          <div style="opacity:0.82">Determinística por quadro/fps: preview, scrub e exportação iguais. Anime a pose base com keyframes/Tween para ver o balanço.</div>`;
        const enabledEl = boxPhys.querySelector('[data-phys-enabled]');
        enabledEl.onchange = () => {
          b.physics = normalizeSecondaryPhysics({ ...phys, enabled: !!enabledEl.checked });
          renderWizardBones();
          livePreviewRig();
        };
        const presetEl = boxPhys.querySelector('[data-phys-preset]');
        presetEl.onchange = () => {
          if (presetEl.value !== 'personalizado') {
            b.physics = { ...secondaryPhysicsPreset(presetEl.value), enabled: true };
          } else {
            b.physics = normalizeSecondaryPhysics({ ...phys, preset: 'personalizado', enabled: true });
          }
          renderWizardBones();
          livePreviewRig();
        };
        boxPhys.querySelectorAll('input[data-phys]').forEach(el => {
          el.oninput = () => {
            const key = el.dataset.phys;
            b.physics = normalizeSecondaryPhysics({ ...b.physics, [key]: Number(el.value), preset: 'personalizado', enabled: true });
            const out = boxPhys.querySelector(`[data-phys-out="${key}"]`);
            if (out) out.textContent = String(Math.round(Number(el.value) || 0));
            if (presetEl) presetEl.value = 'personalizado';
            livePreviewRig();
          };
        });
        wrap.appendChild(boxPhys);
      }

      if (hasPart && _wizOpenPartEditId === b.id) {
        const p = b.part;
        const ed = document.createElement('div');
        ed.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:5px;padding:6px;background:rgba(0,0,0,0.28);border-radius:5px;font-size:10.5px';
        ed.innerHTML = `
          <label>X: <input type="number" step="2" value="${Math.round(p.offsetX || 0)}" style="width:54px" data-k="offsetX"></label>
          <label>Y: <input type="number" step="2" value="${Math.round(p.offsetY || 0)}" style="width:54px" data-k="offsetY"></label>
          <label>Esc: <input type="number" step="0.05" min="0.1" max="4" value="${Number(p.scale != null ? p.scale : 1).toFixed(2)}" style="width:54px" data-k="scale"></label>
          <label>Rot°: <input type="number" step="5" min="-180" max="180" value="${Math.round(p.rotOffset || 0)}" style="width:54px" data-k="rotOffset"></label>
          <label style="display:flex;align-items:center;gap:4px"><input type="checkbox" ${p.flipH ? 'checked' : ''} data-k="flipH"> Espelhar H</label>
          <div style="display:flex;gap:4px;justify-content:flex-end">
            <button type="button" class="mini-btn" style="padding:1px 6px" title="Desenhar mais atrás" data-ord="-1">↑ Trás</button>
            <button type="button" class="mini-btn" style="padding:1px 6px" title="Desenhar mais à frente" data-ord="1">↓ Frente</button>
          </div>
        `;
        ed.querySelectorAll('input').forEach(el => {
          el.oninput = () => {
            const k = el.dataset.k;
            p[k] = el.type === 'checkbox' ? !!el.checked : (Number(el.value) || 0);
            livePreviewRig();
          };
        });
        ed.querySelectorAll('button[data-ord]').forEach(btn => {
          btn.onclick = () => {
            const idx = _wizRig.bones.indexOf(b);
            const ni = idx + Number(btn.dataset.ord);
            if (idx > 0 && ni > 0 && ni < _wizRig.bones.length) {
              const tmp = _wizRig.bones[ni];
              _wizRig.bones[ni] = b;
              _wizRig.bones[idx] = tmp;
              renderWizardBones();
              livePreviewRig();
            }
          };
        });
        wrap.appendChild(ed);
      }
      box.appendChild(wrap);
    });
  }

  function renderDetectedParts(parts) {
    _wizDetectedParts = parts || [];
    const grid = document.getElementById('rig-wiz-parts-grid');
    const msg = document.getElementById('rig-wiz-detect-msg');
    if (!grid || !msg) return;
    grid.innerHTML = '';
    if (!_wizDetectedParts.length) {
      msg.textContent = 'Nenhuma parte sólida encontrada (camada vazia ou toda transparente).';
      return;
    }
    if (_wizDetectedParts.length === 1) {
      msg.innerHTML = '<span style="color:#ffd54f">⚠️ Detectamos apenas 1 peça inteira. Para dobrar membros sem quebrar, separe as partes no Editor de Imagens (Varinha/Laço) ou use o modo Homem-Palito sobreposto (futuro RigMesh fará malha contínua).</span>';
    } else {
      msg.innerHTML = `<span style="color:#81c784">✅ ${_wizDetectedParts.length} partes detectadas! Escolha a qual osso vincular cada peça:</span>`;
    }
    const boneOpts = _wizRig.bones.filter(b => !b.isRoot).map(b => `<option value="${b.id}">${b.name}</option>`).join('');
    _wizDetectedParts.forEach((p, idx) => {
      const card = document.createElement('div');
      card.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:4px;padding:6px;background:rgba(255,255,255,0.05);border-radius:6px;width:110px';
      card.innerHTML = `
        <img src="${p.dataUrl}" style="width:52px;height:52px;object-fit:contain;background:#1a1d24;border-radius:4px">
        <select style="width:100%;font-size:10.5px"><option value="">-- Vincular --</option>${boneOpts}</select>
      `;
      const sel = card.querySelector('select');
      sel.onchange = () => {
        const bone = _wizRig.bones.find(b => b.id === sel.value);
        if (!bone) return;
        const sc = Math.max(0.15, Math.min(2.5, (bone.len || 48) / Math.max(1, p.w)));
        bone.part = { dataUrl: p.dataUrl, w: p.w, h: p.h, scale: sc, offsetX: 0, offsetY: -(p.h * sc) / 2 };
        renderWizardBones();
      };
      grid.appendChild(card);
    });
  }

  // --- Importação inteligente de .btpic (camadas + Guia 3D) para Rig 2D ---
  let _wizBtpicState = null;

  function normPtStr(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function loadImgAsync(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = src;
    });
  }

  async function extractBtpicLayerInfo(layer, bw, bh) {
    if (!layer || !layer.data_url || layer.isGroup || layer.isGuide3D || layer.visible === false) return null;
    const im = await loadImgAsync(layer.data_url);
    const c = document.createElement('canvas');
    c.width = bw; c.height = bh;
    const ctx = c.getContext('2d');
    ctx.drawImage(im, 0, 0, bw, bh);
    const d = ctx.getImageData(0, 0, bw, bh).data;
    let minX = bw, minY = bh, maxX = -1, maxY = -1, sx = 0, sy = 0, cnt = 0;
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        if (d[(y * bw + x) * 4 + 3] > 20) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          sx += x; sy += y; cnt++;
        }
      }
    }
    if (cnt < 8 || maxX < minX) return null;
    return {
      id: layer.id || Math.random().toString(36).slice(2, 7),
      name: layer.name || 'Camada',
      canvas: c,
      minX, minY, maxX, maxY,
      cx: sx / cnt, cy: sy / cnt,
      count: cnt,
    };
  }

  // Converte a camada do .btpic (em coords do palco) para o espaço local do osso (pivô em wb.x1, wb.y1)
  function bakeCanvasToBone(bone, wb, srcCanvas, fitScale, offX, offY) {
    if (!bone || !wb || !srcCanvas) return;
    const bw = srcCanvas.width, bh = srcCanvas.height;
    const ang = (wb.worldAngle || 0) * DEG2RAD;
    const cos = Math.cos(-ang), sin = Math.sin(-ang);
    const corners = [
      [offX, offY],
      [offX + bw * fitScale, offY],
      [offX, offY + bh * fitScale],
      [offX + bw * fitScale, offY + bh * fitScale],
    ].map(([px, py]) => {
      const dx = px - wb.x1, dy = py - wb.y1;
      return [dx * cos - dy * sin, dx * sin + dy * cos];
    });
    const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
    const minLX = Math.floor(Math.min(...xs)) - 2;
    const maxLX = Math.ceil(Math.max(...xs)) + 2;
    const minLY = Math.floor(Math.min(...ys)) - 2;
    const maxLY = Math.ceil(Math.max(...ys)) + 2;
    const pw = Math.max(2, maxLX - minLX), ph = Math.max(2, maxLY - minLY);
    const out = document.createElement('canvas');
    out.width = pw; out.height = ph;
    const octx = out.getContext('2d');
    octx.translate(-minLX, -minLY);
    octx.rotate(-ang);
    octx.translate(offX - wb.x1, offY - wb.y1);
    octx.scale(fitScale, fitScale);
    octx.drawImage(srcCanvas, 0, 0);
    bone.part = { dataUrl: out.toDataURL('image/png'), w: pw, h: ph, scale: 1, offsetX: minLX, offsetY: minLY };
  }

  function applyGuide3DToRig(rig, btpicData, stageW, stageH) {
    const bw = Math.max(1, Number(btpicData.w) || stageW);
    const bh = Math.max(1, Number(btpicData.h) || stageH);
    const fitScale = Math.min(stageW / bw, stageH / bh, 1);
    const offX = Math.round((stageW - bw * fitScale) / 2);
    const offY = Math.round((stageH - bh * fitScale) / 2);
    const gLayer = (btpicData.layers || []).find(l => l.isGuide3D && l.guide3d && Array.isArray(l.guide3d.objects));
    const man = gLayer && gLayer.guide3d.objects.find(o => o.type === 'mannequin');
    if (!man || !window.EdGuide3D || !window.EdGuide3D.projectMannequin2D) {
      return { fitScale, offX, offY, bw, bh, joints2d: null, hasGuide: false };
    }
    const proj = window.EdGuide3D.projectMannequin2D(gLayer.guide3d, man, bw, bh);
    const j2d = proj && proj.joints2d;
    if (!j2d || !j2d.hip) return { fitScale, offX, offY, bw, bh, joints2d: null, hasGuide: false };

    const toStage = p => ({ x: offX + p.x * fitScale, y: offY + p.y * fitScale, z: p.z });
    const sj = {};
    Object.keys(j2d).forEach(k => { sj[k] = toStage(j2d[k]); });

    rig.rootX = Math.round(sj.hip.x);
    rig.rootY = Math.round(sj.hip.y);
    const setBone = (id, pA, pB, parentWorldAng) => {
      const b = rig.bones.find(x => x.id === id);
      if (!b || !pA || !pB) return parentWorldAng;
      const dx = pB.x - pA.x, dy = pB.y - pA.y;
      const len = Math.max(8, Math.round(Math.hypot(dx, dy)));
      const wa = Math.atan2(dy, dx) * RAD2DEG;
      b.len = len;
      b.angle = normAngle(wa - parentWorldAng);
      return wa;
    };
    const wSpine = setBone('spine', sj.hip, sj.neck || sj.chest, 0);
    setBone('head', sj.neck || sj.chest, sj.head, wSpine);
    const wLArm = setBone('l_arm', sj.lShoulder || sj.chest, sj.lElbow, wSpine);
    setBone('l_fore', sj.lElbow, sj.lHand, wLArm);
    const wRArm = setBone('r_arm', sj.rShoulder || sj.chest, sj.rElbow, wSpine);
    setBone('r_fore', sj.rElbow, sj.rHand, wRArm);
    const wLThigh = setBone('l_thigh', sj.lHip || sj.hip, sj.lKnee, 0);
    setBone('l_shin', sj.lKnee, sj.lFoot, wLThigh);
    const wRThigh = setBone('r_thigh', sj.rHip || sj.hip, sj.rKnee, 0);
    setBone('r_shin', sj.rKnee, sj.rFoot, wRThigh);
    return { fitScale, offX, offY, bw, bh, joints2d: sj, hasGuide: true };
  }

  function guessSideForLimb(normName, kind, cx, cy, world, sj) {
    if (/\b(esq|esquerda|left|l)\b/.test(normName)) return 'l';
    if (/\b(dir|direita|right|r)\b/.test(normName)) return 'r';
    const isArm = kind === 'arm' || kind === 'fore';
    const lKey = isArm ? 'lElbow' : 'lKnee';
    const rKey = isArm ? 'rElbow' : 'rKnee';
    if (sj && sj[lKey] && sj[rKey]) {
      if (/expost|frente|front|perto/.test(normName)) return sj[lKey].z <= sj[rKey].z ? 'l' : 'r';
      if (/recuad|tras|atras|back|fundo/.test(normName)) return sj[lKey].z > sj[rKey].z ? 'l' : 'r';
    }
    const lb = world[isArm ? 'l_arm' : 'l_thigh'];
    const rb = world[isArm ? 'r_arm' : 'r_thigh'];
    if (lb && rb) {
      const dl = Math.hypot(cx - (lb.x1 + lb.x2) / 2, cy - (lb.y1 + lb.y2) / 2);
      const dr = Math.hypot(cx - (rb.x1 + rb.x2) / 2, cy - (rb.y1 + rb.y2) / 2);
      return dl <= dr ? 'l' : 'r';
    }
    return 'l';
  }

  function splitCanvasAtPlane(srcCanvas, px, py, ux, uy) {
    const w = srcCanvas.width, h = srcCanvas.height;
    const sData = srcCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    const c1 = document.createElement('canvas'); c1.width = w; c1.height = h;
    const c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
    const ctx1 = c1.getContext('2d'), ctx2 = c2.getContext('2d');
    const id1 = ctx1.createImageData(w, h), id2 = ctx2.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (sData[i + 3] <= 10) continue;
        const dot = (x - px) * ux + (y - py) * uy;
        const dst = dot <= 0 ? id1.data : id2.data;
        dst[i] = sData[i]; dst[i + 1] = sData[i + 1]; dst[i + 2] = sData[i + 2]; dst[i + 3] = sData[i + 3];
      }
    }
    ctx1.putImageData(id1, 0, 0);
    ctx2.putImageData(id2, 0, 0);
    return [c1, c2];
  }

  function renderBtpicWizardBox() {
    const box = document.getElementById('rig-wiz-btpic-box');
    if (!box) return;
    if (!_wizBtpicState || !_wizRig) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'block';
    const st = _wizBtpicState;
    const unsplit = [
      ['l_arm', 'l_fore', 'Braço Esq / Antebraço Esq'],
      ['r_arm', 'r_fore', 'Braço Dir / Antebraço Dir'],
      ['l_thigh', 'l_shin', 'Coxa Esq / Canela Esq'],
      ['r_thigh', 'r_shin', 'Coxa Dir / Canela Dir'],
    ].filter(([u, lo]) => {
      const bu = _wizRig.bones.find(b => b.id === u);
      const bl = _wizRig.bones.find(b => b.id === lo);
      return bu && bu.part && bl && !bl.part && !bl._ignoredSub;
    });

    let html = `<div><b>🗂 .btpic:</b> ${st.matchedCount} camada(s) vinculada(s)${st.guideInfo.hasGuide ? ' · <b>Guia 3D</b> alinhado' : ''}.</div>`;
    if (unsplit.length) {
      html += `<div style="margin-top:6px;padding:6px;background:rgba(0,0,0,0.22);border-radius:5px">
        <div style="color:#ffd54f;margin-bottom:5px">⚠️ <b>Membros inteiros sem divisão</b> (${unsplit.map(x => x[2]).join(', ')}):<br>Deseja dividir no cotovelo/joelho ou ignorar esses pontos?</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="mini-btn key-save" onclick="VidRig2D._btpicSplitLimbs()">✂️ Dividir componentes</button>
          <button type="button" class="mini-btn" onclick="VidRig2D._btpicIgnoreSubJoints()">⏭️ Ignorar sub-juntas</button>
        </div></div>`;
    }
    if (st.unmatched.length) {
      const boneOpts = _wizRig.bones.filter(b => !b.isRoot).map(b => `<option value="${b.id}">${b.name}</option>`).join('');
      html += `<div style="margin-top:6px"><b>Camadas restantes:</b>`;
      st.unmatched.forEach((u, i) => {
        html += `<div style="display:flex;align-items:center;gap:6px;margin-top:3px"><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${u.name}</span>` +
          `<select style="font-size:10.5px;width:130px" onchange="VidRig2D._btpicAssignLayer(${i},this.value)"><option value="">-- Ignorar --</option>${boneOpts}</select></div>`;
      });
      html += `</div>`;
    }
    box.innerHTML = html;
  }

  window.VidRig2D = {
    RIG_TEMPLATES,
    createRigFromTemplate,
    createDefaultPose,
    interpolatePose,
    computeWorldPose,
    solveTwoBoneIK,
    solveSpringChain,
    SECONDARY_PHYSICS_PRESETS,
    normalizeSecondaryPhysics,
    secondaryPhysicsPreset,
    hasSecondaryPhysics,
    normalizeRigPhysics,
    simulateSecondaryPhysics,
    bakeSecondaryPhysics,
    drawRig,
    hitTestJoint,
    detectCanvasParts,
    normPtStr,
    _refreshTplSelect() {
      const sel = document.getElementById('rig-wiz-tpl');
      if (!sel) return;
      const custom = loadCustomTemplates();
      let html = Object.entries(RIG_TEMPLATES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
      const cKeys = Object.keys(custom);
      if (cKeys.length) {
        html += '<optgroup label="Meus Rigs Salvos">';
        html += cKeys.map(k => `<option value="${k}">⭐ ${custom[k].label || k}</option>`).join('');
        html += '</optgroup>';
      }
      sel.innerHTML = html;
    },
    _renderBuilderList() {
      const box = document.getElementById('rig-wiz-builder-list');
      if (!box || !_wizRig) return;
      box.innerHTML = '';
      const rootRow = document.createElement('div');
      rootRow.style.cssText = 'display:flex;gap:6px;align-items:center;font-size:10.5px;background:rgba(255,255,255,0.03);padding:3px 5px;border-radius:4px';
      rootRow.innerHTML = `<span>Raiz X:</span><input type="number" step="5" value="${Math.round(_wizRig.rootX || 0)}" style="width:52px;font-size:10.5px">` +
        `<span>Y:</span><input type="number" step="5" value="${Math.round(_wizRig.rootY || 0)}" style="width:52px;font-size:10.5px">`;
      const [rxIn, ryIn] = rootRow.querySelectorAll('input');
      rxIn.oninput = () => { _wizRig.rootX = Number(rxIn.value) || 0; livePreviewRig(); };
      ryIn.oninput = () => { _wizRig.rootY = Number(ryIn.value) || 0; livePreviewRig(); };
      box.appendChild(rootRow);
      _wizRig.bones.forEach((b, idx) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:4px;align-items:center;font-size:10.5px;background:rgba(255,255,255,0.04);padding:3px 5px;border-radius:4px';
        const nm = document.createElement('input');
        nm.value = b.name; nm.style.cssText = 'width:82px;font-size:10.5px';
        nm.onchange = () => { b.name = nm.value || b.id; renderWizardBones(); livePreviewRig(); };
        const ln = document.createElement('input');
        ln.type = 'number'; ln.value = b.len; ln.style.cssText = 'width:40px;font-size:10.5px';
        ln.disabled = !!b.isRoot; ln.title = 'Comprimento (px)';
        ln.oninput = () => { b.len = Math.max(0, Number(ln.value) || 0); livePreviewRig(); };
        const ang = document.createElement('input');
        ang.type = 'number'; ang.value = Math.round(b.angle || 0); ang.style.cssText = 'width:40px;font-size:10.5px';
        ang.title = 'Ângulo inicial (°)';
        ang.oninput = () => { b.angle = Number(ang.value) || 0; livePreviewRig(); };
        const spLbl = document.createElement('label');
        spLbl.title = 'Mola / Sanfona (divide a curva entre elos)';
        spLbl.innerHTML = `<input type="checkbox" ${b.isSpring ? 'checked' : ''}>〰️`;
        spLbl.querySelector('input').onchange = e => { b.isSpring = !!e.target.checked; livePreviewRig(); };
        const ikLbl = document.createElement('label');
        ikLbl.title = 'Ponta IK';
        ikLbl.innerHTML = `<input type="checkbox" ${b.ikEnd ? 'checked' : ''}>IK`;
        ikLbl.querySelector('input').onchange = e => { b.ikEnd = !!e.target.checked; livePreviewRig(); };
        row.append(nm, ln, ang, spLbl, ikLbl);
        if (idx > 0) {
          const rm = document.createElement('button');
          rm.className = 'ed-layer-btn'; rm.textContent = '✕';
          rm.onclick = () => { _wizRig.bones.splice(idx, 1); this._renderBuilderList(); renderWizardBones(); livePreviewRig(); };
          row.appendChild(rm);
        }
        box.appendChild(row);
      });
    },
    _addCustomBone() {
      if (!_wizRig) return;
      const last = _wizRig.bones[_wizRig.bones.length - 1];
      const bid = 'b_' + Math.random().toString(36).slice(2, 6);
      _wizRig.bones.push({ id: bid, name: 'Elo ' + _wizRig.bones.length, parent: last ? last.id : null, len: 40, angle: 0, isSpring: false, ikEnd: false, part: null, meshBind: null });
      this._renderBuilderList();
      renderWizardBones();
    },
    _saveCustomTemplate() {
      if (!_wizRig) return;
      const name = prompt('Nome do novo Template de Rig:', 'Meu Rig Customizado');
      if (!name || !name.trim()) return;
      const key = 'custom_' + Date.now().toString(36);
      saveCustomTemplate(key, {
        label: name.trim(),
        desc: 'Rig customizado do usuário',
        bones: _wizRig.bones.map(b => ({ id: b.id, name: b.name, parent: b.parent, len: b.len, angle: b.angle, isRoot: b.isRoot, isHead: b.isHead, isSpring: b.isSpring, ikEnd: b.ikEnd })),
      });
      _wizRig.template = key;
      this._refreshTplSelect();
      document.getElementById('rig-wiz-tpl').value = key;
    },
    _deleteCustomTemplate() {
      const sel = document.getElementById('rig-wiz-tpl');
      const key = sel ? sel.value : '';
      if (!key || RIG_TEMPLATES[key]) { alert('Selecione um Rig salvo em "Meus Rigs Salvos" para excluir.'); return; }
      if (!confirm('Excluir este modelo de Rig do sistema?')) return;
      deleteCustomTemplate(key);
      this._refreshTplSelect();
      this._onTplChange('humanoid');
    },
    _exportCustomRigs() {
      const custom = loadCustomTemplates();
      const sel = document.getElementById('rig-wiz-tpl');
      const curKey = sel ? sel.value : '';
      const toExport = (curKey && custom[curKey]) ? { [curKey]: custom[curKey] } : custom;
      if (!Object.keys(toExport).length) { alert('Nenhum Rig customizado salvo para exportar.'); return; }
      const blob = new Blob([JSON.stringify({ format: 'biazzitech-rigs-v1', rigs: toExport }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (curKey && custom[curKey] ? (custom[curKey].label || curKey).replace(/[^\w.-]+/g, '_') : 'meus_rigs') + '.btrig';
      a.click();
    },
    async _importCustomRigs(input) {
      const f = input.files && input.files[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const incoming = (parsed && parsed.rigs && typeof parsed.rigs === 'object') ? parsed.rigs
          : (parsed && Array.isArray(parsed.bones) ? { ['custom_' + Date.now().toString(36)]: parsed } : null);
        if (!incoming || !Object.keys(incoming).length) throw new Error('Arquivo .btrig inválido.');
        const merged = { ...loadCustomTemplates(), ...incoming };
        localStorage.setItem('bt_custom_rigs', JSON.stringify(merged));
        await fetch('/api/video/rigs', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'import', rigs: incoming })
        }).catch(() => {});
        const firstKey = Object.keys(incoming)[0];
        this._refreshTplSelect();
        if (firstKey && document.getElementById('rig-wiz-tpl')) {
          document.getElementById('rig-wiz-tpl').value = firstKey;
          this._onTplChange(firstKey);
        }
        if (window.setStatus) setStatus(`✓ ${Object.keys(incoming).length} modelo(s) de Rig importado(s) para o sistema!`);
      } catch (e) {
        alert('Erro ao importar .btrig: ' + e.message);
      }
      input.value = '';
    },
    _applyManualScript() {
      const ta = document.getElementById('rig-wiz-script');
      if (!ta || !_wizApi) return;
      const lines = ta.value.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
      if (!lines.length) { alert('Escreva pelo menos 1 linha de osso no script.'); return; }
      const bones = [{ id: 'root', name: 'Raiz', parent: null, len: 0, angle: 0, isRoot: true, isSpring: false, ikEnd: false, part: null, meshBind: null }];
      lines.forEach((ln, idx) => {
        const parts = ln.split(/\s+/);
        const name = parts[0] || `Elo${idx + 1}`;
        const len = Math.max(4, Math.min(260, Number(parts[1]) || 45));
        const ang = Number(parts[2]) || 0;
        const low = ln.toLowerCase();
        const isSpring = /\b(mola|sanfona|spring)\b/.test(low);
        const ikEnd = /\bik\b/.test(low);
        bones.push({
          id: 'b_' + idx + '_' + name.replace(/[^\w]/g, '').toLowerCase(),
          name,
          parent: bones[bones.length - 1].id,
          len,
          angle: ang,
          isRoot: false,
          isHead: false,
          isSpring,
          ikEnd,
          part: null,
          meshBind: null,
        });
      });
      const key = 'custom_' + Date.now().toString(36);
      const tpl = { label: 'Script: ' + (lines[0].split(/\s+/)[0] || 'Custom'), desc: 'Criado por script manual', bones };
      saveCustomTemplate(key, tpl);
      _wizRig = createRigFromTemplate(key, _wizApi.w, _wizApi.h);
      this._refreshTplSelect();
      const sel = document.getElementById('rig-wiz-tpl');
      if (sel) sel.value = key;
      this._renderBuilderList();
      renderWizardBones();
    },
    async _generateWithAi() {
      if (window.btAiDisabled && window.btAiDisabled()) { alert('Recursos de IA desativados nas Configurações. Use o Script manual logo abaixo.'); return; }
      const inp = document.getElementById('rig-wiz-ai-prompt');
      const msg = document.getElementById('rig-wiz-ai-msg');
      const btn = document.getElementById('rig-wiz-ai-btn');
      const promptTxt = (inp && inp.value || '').trim();
      if (!promptTxt) return;
      if (btn) btn.disabled = true;
      if (msg) msg.textContent = 'Gerando esqueleto com IA...';
      try {
        const d = await fetch('/api/video/rig-assist', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: promptTxt })
        }).then(r => r.json());
        if (!d.ok || !d.rig) throw new Error(d.message || 'Erro');
        const key = 'custom_' + Date.now().toString(36);
        saveCustomTemplate(key, d.rig);
        _wizRig = createRigFromTemplate(key, _wizApi ? _wizApi.w : 800, _wizApi ? _wizApi.h : 600);
        this._refreshTplSelect();
        document.getElementById('rig-wiz-tpl').value = key;
        this._renderBuilderList();
        renderWizardBones();
        if (msg) msg.textContent = `✓ "${d.rig.label}" gerado (${d.rig.bones.length} ossos) e salvo!`;
      } catch (e) {
        if (msg) msg.textContent = 'Erro: ' + e.message;
      } finally {
        if (btn) btn.disabled = false;
      }
    },
    async _setupBtpic(btpicData, opts) {
      if (!_wizApi || !btpicData || !Array.isArray(btpicData.layers)) return;
      const keepExisting = !!(opts && opts.editExisting && _wizRig && _wizRig.bones && _wizRig.bones.some(b => b.part));
      if (!keepExisting) {
        const gLayer = btpicData.layers.find(l => l.isGuide3D && l.guide3d && Array.isArray(l.guide3d.objects));
        const hasHand = gLayer && gLayer.guide3d.objects.some(o => o.type === 'hand') && !gLayer.guide3d.objects.some(o => o.type === 'mannequin');
        const tplKey = hasHand ? 'hand' : 'humanoid';
        _wizRig = createRigFromTemplate(tplKey, _wizApi.w, _wizApi.h);
        _wizRig.style.drawStick = false;
        const tplSel = document.getElementById('rig-wiz-tpl');
        if (tplSel) tplSel.value = tplKey;
        const stickEl = document.getElementById('rig-wiz-stick');
        if (stickEl) stickEl.checked = false;
      }
      if (opts && opts.assetId) _wizRig.sourceAssetId = opts.assetId;
      if (opts && opts.btpicName) _wizRig.sourceName = opts.btpicName;
      _wizRig.btpicData = btpicData;

      const tmpRig = keepExisting ? JSON.parse(JSON.stringify(_wizRig)) : _wizRig;
      const guideInfo = keepExisting
        ? { fitScale: Math.min(_wizApi.w / Math.max(1, btpicData.w || _wizApi.w), _wizApi.h / Math.max(1, btpicData.h || _wizApi.h), 1), offX: Math.round((_wizApi.w - (btpicData.w || _wizApi.w) * Math.min(_wizApi.w / Math.max(1, btpicData.w || _wizApi.w), _wizApi.h / Math.max(1, btpicData.h || _wizApi.h), 1)) / 2), offY: Math.round((_wizApi.h - (btpicData.h || _wizApi.h) * Math.min(_wizApi.w / Math.max(1, btpicData.w || _wizApi.w), _wizApi.h / Math.max(1, btpicData.h || _wizApi.h), 1)) / 2), bw: Math.max(1, Number(btpicData.w) || _wizApi.w), bh: Math.max(1, Number(btpicData.h) || _wizApi.h), joints2d: null, hasGuide: false }
        : applyGuide3DToRig(tmpRig, btpicData, _wizApi.w, _wizApi.h);
      const world = computeWorldPose(_wizRig, createDefaultPose(_wizRig));
      const infos = [];
      for (const l of btpicData.layers) {
        const info = await extractBtpicLayerInfo(l, guideInfo.bw, guideInfo.bh);
        if (info) infos.push(info);
      }

      const assigned = new Set();
      const sourceByBone = {};
      const unmatched = [];
      if (!keepExisting) {
        const tryBind = (boneId, info) => {
          if (!boneId || assigned.has(boneId)) return false;
          const b = _wizRig.bones.find(x => x.id === boneId);
          const wb = world[boneId];
          if (!b || !wb) return false;
          bakeCanvasToBone(b, wb, info.canvas, guideInfo.fitScale, guideInfo.offX, guideInfo.offY);
          b._btpicLayerId = info.id;
          assigned.add(boneId);
          sourceByBone[boneId] = info;
          return true;
        };

        infos.forEach(info => {
          const nm = normPtStr(info.name);
          const sx = guideInfo.offX + info.cx * guideInfo.fitScale;
          const sy = guideInfo.offY + info.cy * guideInfo.fitScale;
          let targetId = '';
          if (/cabec|head|cranio|rosto|face/.test(nm)) targetId = 'head';
          else if (/tronco|torso|corpo|body|peito|chest|costela|quadril/.test(nm)) targetId = 'spine';
          else if (/antebrac|forearm|mao|hand|pulso/.test(nm)) targetId = guessSideForLimb(nm, 'fore', sx, sy, world, guideInfo.joints2d) + '_fore';
          else if (/brac|arm|ombro/.test(nm)) targetId = guessSideForLimb(nm, 'arm', sx, sy, world, guideInfo.joints2d) + '_arm';
          else if (/canel|shin|panturrilha|pe\b|foot|bota/.test(nm)) targetId = guessSideForLimb(nm, 'shin', sx, sy, world, guideInfo.joints2d) + '_shin';
          else if (/coxa|thigh|perna|leg/.test(nm)) targetId = guessSideForLimb(nm, 'thigh', sx, sy, world, guideInfo.joints2d) + '_thigh';
          if (!tryBind(targetId, info)) unmatched.push(info);
        });
      } else {
        const usedIds = new Set(_wizRig.bones.map(b => b._btpicLayerId).filter(Boolean));
        infos.forEach(info => {
          const b = _wizRig.bones.find(x => x._btpicLayerId === info.id);
          if (b) sourceByBone[b.id] = info;
          else if (!usedIds.has(info.id)) unmatched.push(info);
        });
      }

      _wizBtpicState = { btpicData, guideInfo, world, allLayers: infos, sourceByBone, unmatched, matchedCount: _wizRig.bones.filter(x => !x.isRoot && x.part).length };
      if (keepExisting) {
        const bld = document.getElementById('rig-wiz-builder');
        if (bld) bld.open = true;
      }
      this._renderBuilderList();
      renderWizardBones();
      renderBtpicWizardBox();
      livePreviewRig();
    },
    _btpicSplitLimbs() {
      if (!_wizBtpicState || !_wizRig) return;
      const st = _wizBtpicState;
      const pairs = [['l_arm', 'l_fore'], ['r_arm', 'r_fore'], ['l_thigh', 'l_shin'], ['r_thigh', 'r_shin']];
      pairs.forEach(([u, lo]) => {
        const bu = _wizRig.bones.find(b => b.id === u);
        const bl = _wizRig.bones.find(b => b.id === lo);
        const info = st.sourceByBone[u];
        const wu = st.world[u], wl = st.world[lo];
        if (!bu || !bl || !info || !wu || !wl || bl.part) return;
        const px = (wu.x2 - st.guideInfo.offX) / st.guideInfo.fitScale;
        const py = (wu.y2 - st.guideInfo.offY) / st.guideInfo.fitScale;
        const dx = wu.x2 - wu.x1, dy = wu.y2 - wu.y1;
        const ln = Math.hypot(dx, dy) || 1;
        const [cTop, cBot] = splitCanvasAtPlane(info.canvas, px, py, dx / ln, dy / ln);
        bakeCanvasToBone(bu, wu, cTop, st.guideInfo.fitScale, st.guideInfo.offX, st.guideInfo.offY);
        bakeCanvasToBone(bl, wl, cBot, st.guideInfo.fitScale, st.guideInfo.offX, st.guideInfo.offY);
        st.matchedCount++;
      });
      renderWizardBones();
      renderBtpicWizardBox();
    },
    _btpicIgnoreSubJoints() {
      if (!_wizBtpicState || !_wizRig) return;
      [['l_arm', 'l_fore'], ['r_arm', 'r_fore'], ['l_thigh', 'l_shin'], ['r_thigh', 'r_shin']].forEach(([u, lo]) => {
        const bu = _wizRig.bones.find(b => b.id === u);
        const bl = _wizRig.bones.find(b => b.id === lo);
        if (bu && bu.part && bl && !bl.part) {
          bl._ignoredSub = true;
          bl.ikEnd = false;
          bu.ikEnd = true;
        }
      });
      renderBtpicWizardBox();
    },
    _btpicAssignLayer(idx, boneId) {
      if (!_wizBtpicState || !_wizRig || !boneId) return;
      const st = _wizBtpicState;
      const info = st.unmatched[idx];
      const b = _wizRig.bones.find(x => x.id === boneId);
      const wb = st.world[boneId];
      if (!info || !b || !wb) return;
      bakeCanvasToBone(b, wb, info.canvas, st.guideInfo.fitScale, st.guideInfo.offX, st.guideInfo.offY);
      st.sourceByBone[boneId] = info;
      st.unmatched.splice(idx, 1);
      st.matchedCount++;
      renderWizardBones();
      renderBtpicWizardBox();
    },
    openWizard(api, opts) {
      _wizApi = api;
      _wizBtpicState = null;
      const modal = ensureWizardModal();
      syncCustomTemplatesFromServer().then(() => {
        this._refreshTplSelect();
        const ts = document.getElementById('rig-wiz-tpl');
        if (ts && _wizRig && getTemplateByKey(_wizRig.template)) ts.value = _wizRig.template || 'humanoid';
      });
      this._refreshTplSelect();
      const layer = api.getActiveLayer();
      const existing = layer && layer.rig ? JSON.parse(JSON.stringify(layer.rig)) : null;
      _wizRig = existing || createRigFromTemplate('humanoid', api.w, api.h);
      const tplSel = document.getElementById('rig-wiz-tpl');
      if (tplSel) tplSel.value = getTemplateByKey(_wizRig.template) ? (_wizRig.template || 'humanoid') : 'humanoid';
      document.getElementById('rig-wiz-stick').checked = _wizRig.style.drawStick !== false;
      document.getElementById('rig-wiz-ik').checked = _wizRig.ikEnabled !== false;
      document.getElementById('rig-wiz-color').value = _wizRig.style.stickColor || '#111111';
      document.getElementById('rig-wiz-parts-grid').innerHTML = '';
      document.getElementById('rig-wiz-detect-msg').textContent = '';

      const pLinkSel = document.getElementById('rig-wiz-parent-link');
      if (pLinkSel && api.getOtherLayerBones) {
        const opts = api.getOtherLayerBones() || [];
        pLinkSel.innerHTML = '<option value="">(Nenhum — independente)</option>' +
          opts.map(o => `<option value="${o.layerId}::${o.boneId}">${o.layerName} → ${o.boneName}</option>`).join('');
        if (layer && layer.parentLink && layer.parentLink.layerId) {
          pLinkSel.value = `${layer.parentLink.layerId}::${layer.parentLink.boneId}`;
        }
      }

      this._renderBuilderList();
      renderWizardBones();
      renderBtpicWizardBox();
      modal.style.display = 'flex';
      const ws = document.getElementById('vid-workspace');
      if (ws) ws.classList.add('with-rig');
      const btSrc = (opts && opts.btpicData) || (_wizRig && _wizRig.btpicData);
      if (btSrc) {
        this._setupBtpic(btSrc, {
          ...(opts || {}),
          editExisting: (opts && opts.editExisting != null) ? opts.editExisting : !!(existing && existing.bones && existing.bones.some(b => b.part)),
        });
      }
    },
    closeWizard() {
      const modal = document.getElementById('vid-rig-modal');
      if (modal) modal.style.display = 'none';
      const ws = document.getElementById('vid-workspace');
      if (ws) ws.classList.remove('with-rig');
    },
    _onTplChange(tpl) {
      if (!_wizApi) return;
      _wizRig = createRigFromTemplate(tpl, _wizApi.w, _wizApi.h);
      if (_wizBtpicState && _wizBtpicState.btpicData) {
        this._setupBtpic(_wizBtpicState.btpicData);
        return;
      }
      this._renderBuilderList();
      renderWizardBones();
      renderBtpicWizardBox();
    },
    _detectFromCurrentLayer() {
      if (!_wizApi) return;
      const kf = _wizApi.getActiveKeyframe();
      if (!kf || !kf.canvas) return;
      const parts = detectCanvasParts(kf.canvas);
      renderDetectedParts(parts);
    },
    _detectFromFile(input) {
      const f = input.files && input.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          c.getContext('2d').drawImage(img, 0, 0);
          renderDetectedParts(detectCanvasParts(c));
        };
        img.src = r.result;
      };
      r.readAsDataURL(f);
      input.value = '';
    },
    _applyWizard() {
      if (!_wizApi || !_wizRig) return;
      _wizRig.enabled = true;
      _wizRig.style.drawStick = document.getElementById('rig-wiz-stick').checked;
      _wizRig.ikEnabled = document.getElementById('rig-wiz-ik').checked;
      _wizRig.style.stickColor = document.getElementById('rig-wiz-color').value || '#111111';
      const pLinkVal = (document.getElementById('rig-wiz-parent-link')?.value || '').trim();
      const parentLink = pLinkVal.includes('::') ? { layerId: pLinkVal.split('::')[0], boneId: pLinkVal.split('::')[1] } : null;
      _wizApi.applyRig(_wizRig, parentLink);
      this.closeWizard();
    },
    _removeRig() {
      if (!_wizApi) return;
      _wizApi.removeRig();
      this.closeWizard();
    },
  };
})();

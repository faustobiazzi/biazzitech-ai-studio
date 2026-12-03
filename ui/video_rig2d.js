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
          ctx.rotate(wb.worldAngle * DEG2RAD);
          const sc = bone.part.scale != null ? bone.part.scale : 1;
          const dw = (bone.part.w || img.width) * sc;
          const dh = (bone.part.h || img.height) * sc;
          const ox = bone.part.offsetX != null ? bone.part.offsetX : 0;
          const oy = bone.part.offsetY != null ? bone.part.offsetY : -dh / 2;
          ctx.drawImage(img, ox, oy, dw, dh);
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
        const wb = world[bone.id];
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

  function renderWizardBones() {
    const box = document.getElementById('rig-wiz-bones-list');
    if (!box || !_wizRig) return;
    box.innerHTML = '';
    _wizRig.bones.filter(b => !b.isRoot).forEach(b => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 7px;background:rgba(255,255,255,0.04);border-radius:6px;border:1px solid rgba(255,255,255,0.08)';
      const hasPart = !!(b.part && b.part.dataUrl);
      row.innerHTML = `
        <span style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${b.name}">${b.name}</span>
        <div style="display:flex;gap:4px;align-items:center">
          ${hasPart ? `<img src="${b.part.dataUrl}" style="width:20px;height:20px;object-fit:contain;background:#222;border-radius:3px">` : ''}
          <label class="mini-btn" style="padding:2px 6px;font-size:10.5px;cursor:pointer" title="Anexar PNG para esta parte">📂<input type="file" accept="image/*" style="display:none"></label>
          ${hasPart ? `<button class="mini-btn" style="padding:2px 5px;font-size:10.5px" title="Remover peça">✕</button>` : ''}
        </div>
      `;
      const inp = row.querySelector('input[type="file"]');
      inp.onchange = (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          const img = new Image();
          img.onload = () => {
            const sc = Math.max(0.15, Math.min(2.5, (b.len || 48) / Math.max(1, img.width)));
            b.part = { dataUrl: r.result, w: img.width, h: img.height, scale: sc, offsetX: 0, offsetY: -(img.height * sc) / 2 };
            renderWizardBones();
          };
          img.src = r.result;
        };
        r.readAsDataURL(f);
      };
      const clr = row.querySelector('button');
      if (clr) clr.onclick = () => { b.part = null; renderWizardBones(); };
      box.appendChild(row);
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

  window.VidRig2D = {
    RIG_TEMPLATES,
    createRigFromTemplate,
    createDefaultPose,
    interpolatePose,
    computeWorldPose,
    solveTwoBoneIK,
    solveSpringChain,
    drawRig,
    hitTestJoint,
    detectCanvasParts,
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
      _wizRig.bones.forEach((b, idx) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:4px;align-items:center;font-size:10.5px;background:rgba(255,255,255,0.04);padding:3px 5px;border-radius:4px';
        const nm = document.createElement('input');
        nm.value = b.name; nm.style.cssText = 'width:82px;font-size:10.5px';
        nm.onchange = () => { b.name = nm.value || b.id; renderWizardBones(); };
        const ln = document.createElement('input');
        ln.type = 'number'; ln.value = b.len; ln.style.cssText = 'width:40px;font-size:10.5px';
        ln.disabled = !!b.isRoot; ln.title = 'Comprimento (px)';
        ln.onchange = () => { b.len = Math.max(0, Number(ln.value) || 0); };
        const ang = document.createElement('input');
        ang.type = 'number'; ang.value = Math.round(b.angle || 0); ang.style.cssText = 'width:40px;font-size:10.5px';
        ang.title = 'Ângulo inicial (°)';
        ang.onchange = () => { b.angle = Number(ang.value) || 0; };
        const spLbl = document.createElement('label');
        spLbl.title = 'Mola / Sanfona (divide a curva entre elos)';
        spLbl.innerHTML = `<input type="checkbox" ${b.isSpring ? 'checked' : ''}>〰️`;
        spLbl.querySelector('input').onchange = e => { b.isSpring = !!e.target.checked; };
        const ikLbl = document.createElement('label');
        ikLbl.title = 'Ponta IK';
        ikLbl.innerHTML = `<input type="checkbox" ${b.ikEnd ? 'checked' : ''}>IK`;
        ikLbl.querySelector('input').onchange = e => { b.ikEnd = !!e.target.checked; };
        row.append(nm, ln, ang, spLbl, ikLbl);
        if (idx > 0) {
          const rm = document.createElement('button');
          rm.className = 'ed-layer-btn'; rm.textContent = '✕';
          rm.onclick = () => { _wizRig.bones.splice(idx, 1); this._renderBuilderList(); renderWizardBones(); };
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
    openWizard(api) {
      _wizApi = api;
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
      modal.style.display = 'flex';
      const ws = document.getElementById('vid-workspace');
      if (ws) ws.classList.add('with-rig');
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
      this._renderBuilderList();
      renderWizardBones();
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

// BiazziTech AI Studio - Mockup de máscara VTuber (patch v1.10.32).
//
// Reaproveita a estrutura existente em vez de criar um sistema paralelo:
// - o modelo pré-definido é um rig compatível com ui/video_rig2d.js
//   (bones/parent/len/angle/part, pose, computeWorldPose e interpolatePose);
// - cada parte usa o mesmo formato bone.part {dataUrl,w,h,scale,offsetX,offsetY}
//   das peças do Rig 2D e das camadas importadas;
// - o render é canvas 2D transparente, como o palco/exportações do Vídeo.
// O que é novo aqui é só o modelo facial pré-definido, a deformação das
// partes e o adaptador face mesh -> parâmetros normalizados.
(function () {
  'use strict';

  var STAGE = 640;
  var STORAGE_KEY = 'bt_vtuber_mask_v1';
  var CHANNEL = 'bt-vtuber-mask';
  var MEDIAPIPE_VERSION = '1.2.3';
  var MEDIAPIPE_BUNDLE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' +
    MEDIAPIPE_VERSION + '/vision_bundle.mjs';
  var MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' +
    MEDIAPIPE_VERSION + '/wasm';
  var MEDIAPIPE_MODEL = 'https://storage.googleapis.com/mediapipe-models/' +
    'face_landmarker/face_landmarker/float16/1/face_landmarker.task';

  var PARAM_DEFS = {
    headX: { min: -1, max: 1, def: 0, label: 'Cabeça X' },
    headY: { min: -1, max: 1, def: 0, label: 'Cabeça Y' },
    roll: { min: -1, max: 1, def: 0, label: 'Inclinação' },
    yaw: { min: -1, max: 1, def: 0, label: 'Virar rosto' },
    pitch: { min: -1, max: 1, def: 0, label: 'Olhar cima/baixo' },
    blinkL: { min: 0, max: 1, def: 0, label: 'Piscar esquerdo' },
    blinkR: { min: 0, max: 1, def: 0, label: 'Piscar direito' },
    gazeX: { min: -1, max: 1, def: 0, label: 'Olhar X' },
    gazeY: { min: -1, max: 1, def: 0, label: 'Olhar Y' },
    brow: { min: -1, max: 1, def: 0, label: 'Sobrancelhas' },
    mouthOpen: { min: 0, max: 1, def: 0, label: 'Boca abrir' },
    smile: { min: 0, max: 1, def: 0, label: 'Sorriso' }
  };

  // Ordem = ordem de desenho (camadas). anchor/box são normalizados no palco
  // 640x640; boneAngle é relativo ao osso pai, no formato do Rig 2D.
  var PART_DEFS = [
    { id: 'hairBack', label: 'Cabelo de trás', parent: 'head', len: 12, boneAngle: 0,
      box: [430, 510], offset: [0, -18], crop: [0.08, 0.02, 0.84, 0.94] },
    { id: 'face', label: 'Rosto / base', parent: 'head', len: 1, boneAngle: 90,
      box: [305, 365], offset: [0, 0], crop: [0.18, 0.08, 0.64, 0.78] },
    { id: 'eyeL', label: 'Olho esquerdo', parent: 'head', len: 60, boneAngle: -90,
      box: [92, 58], offset: [0, -30], crop: [0.27, 0.34, 0.18, 0.14] },
    { id: 'eyeR', label: 'Olho direito', parent: 'head', len: 60, boneAngle: 90,
      box: [92, 58], offset: [0, -30], crop: [0.55, 0.34, 0.18, 0.14] },
    { id: 'browL', label: 'Sobrancelha esquerda', parent: 'head', len: 62, boneAngle: -90,
      box: [98, 34], offset: [0, -82], crop: [0.26, 0.27, 0.20, 0.09] },
    { id: 'browR', label: 'Sobrancelha direita', parent: 'head', len: 62, boneAngle: 90,
      box: [98, 34], offset: [0, -82], crop: [0.54, 0.27, 0.20, 0.09] },
    { id: 'mouth', label: 'Boca', parent: 'head', len: 58, boneAngle: 180,
      box: [118, 72], offset: [0, 0], crop: [0.39, 0.58, 0.22, 0.16] },
    { id: 'hairFront', label: 'Cabelo da frente', parent: 'head', len: 10, boneAngle: 0,
      box: [440, 270], offset: [0, -145], crop: [0.07, 0.00, 0.86, 0.43] },
    { id: 'accessory', label: 'Acessório', parent: 'head', len: 158, boneAngle: 38,
      box: [126, 126], offset: [0, 0], crop: [0.66, 0.02, 0.28, 0.28] }
  ];

  function clamp(v, lo, hi) {
    v = Number(v);
    if (!isFinite(v)) return lo;
    return Math.max(lo, Math.min(hi, v));
  }
  function clampParam(key, v) {
    var d = PARAM_DEFS[key];
    return d ? clamp(v, d.min, d.max) : 0;
  }
  function defaultParams() {
    var out = {};
    Object.keys(PARAM_DEFS).forEach(function (k) { out[k] = PARAM_DEFS[k].def; });
    return out;
  }
  function normalizeParams(input) {
    var out = defaultParams();
    if (input && typeof input === 'object') {
      Object.keys(PARAM_DEFS).forEach(function (k) {
        if (input[k] != null) out[k] = clampParam(k, input[k]);
      });
    }
    return out;
  }

  function createMaskRig() {
    var bones = [
      { id: 'root', name: 'Pescoço (raiz)', parent: null, len: 0, angle: 0,
        isRoot: true, part: null, meshBind: null },
      { id: 'head', name: 'Cabeça', parent: 'root', len: 212, angle: -90,
        isHead: true, part: null, meshBind: null }
    ];
    PART_DEFS.forEach(function (p) {
      bones.push({
        id: p.id, name: p.label, parent: p.parent, len: p.len,
        angle: p.boneAngle, part: null, meshBind: null
      });
    });
    return {
      version: 1,
      template: 'vtuber-mask-v1',
      enabled: true,
      showWireframe: false,
      ikEnabled: false,
      style: { drawStick: false, stickWidth: 3, stickColor: '#111111',
               jointRadius: 4, showJointDots: false },
      rootX: STAGE / 2,
      rootY: 522,
      bones: bones
    };
  }

  function rigPose(rig, params) {
    var p = normalizeParams(params);
    var pose = (window.VidRig2D && window.VidRig2D.createDefaultPose)
      ? window.VidRig2D.createDefaultPose(rig)
      : { rootX: rig.rootX, rootY: rig.rootY, angles: {} };
    pose.rootX = STAGE / 2 + p.headX * 58;
    pose.rootY = 522 + p.headY * 38;
    pose.angles.head = -90 + p.roll * 18;
    pose.angles.browL += p.brow * -4;
    pose.angles.browR += p.brow * 4;
    pose.angles.mouth += p.smile * 2;
    return pose;
  }

  function worldAnchors(rig, params) {
    var pose = rigPose(rig, params);
    if (window.VidRig2D && window.VidRig2D.computeWorldPose) {
      return { pose: pose, world: window.VidRig2D.computeWorldPose(rig, pose) };
    }
    return { pose: pose, world: {} };
  }

  var imageCache = new Map();
  function partImage(dataUrl, onLoad) {
    if (!dataUrl) return null;
    var entry = imageCache.get(dataUrl);
    if (!entry) {
      var img = new Image();
      entry = { img: img, loaded: false };
      img.onload = function () { entry.loaded = true; if (onLoad) onLoad(); };
      img.src = dataUrl;
      imageCache.set(dataUrl, entry);
    }
    return entry.loaded ? entry.img : null;
  }

  function ellipse(ctx, x, y, rx, ry, fill, stroke, lineWidth) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth || 3;
      ctx.stroke();
    }
  }

  // Exemplo lagartixa/gecko (v1.10.35): arte desenhada por código,
  // inspirada na referência do Fausto (olhos grandes, sorrisão, crista
  // laranja), sem usar a foto como textura/asset e sem tronco/patas.
  // Mesmas âncoras/partes .btmask v1: hairBack vira pescoço/ombros,
  // hairFront vira a crista, brow vira crista/cílios discretos sobre
  // os olhos e accessory vira um leque de crista lateral.
  function geckoSpeckles(ctx, points, color, r) {
    ctx.fillStyle = color;
    points.forEach(function (pt) {
      ctx.beginPath(); ctx.arc(pt[0], pt[1], r, 0, Math.PI * 2); ctx.fill();
    });
  }
  function drawExamplePart(ctx, id, x, y, p) {
    ctx.save();
    ctx.translate(x, y);
    if (id === 'hairBack') {
      // Pescoço e ombros atrás da cabeça (sem tronco nem patas).
      ctx.fillStyle = '#b45f22'; ctx.strokeStyle = '#6b3410'; ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-118, 42);
      ctx.bezierCurveTo(-190, 92, -212, 178, -178, 248);
      ctx.bezierCurveTo(-120, 218, -70, 252, 0, 238);
      ctx.bezierCurveTo(70, 252, 120, 218, 178, 248);
      ctx.bezierCurveTo(212, 178, 190, 92, 118, 42);
      ctx.bezierCurveTo(60, 82, -60, 82, -118, 42);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#d98a3d';
      ctx.beginPath();
      ctx.moveTo(-72, 78); ctx.quadraticCurveTo(0, 112, 72, 78);
      ctx.quadraticCurveTo(58, 190, 0, 226);
      ctx.quadraticCurveTo(-58, 190, -72, 78);
      ctx.closePath(); ctx.fill();
      geckoSpeckles(ctx, [[-150,130],[-128,178],[-96,214],[150,130],[128,178],[96,214],[-42,150],[42,150],[0,196]],
        'rgba(107,52,16,.45)', 5);
    } else if (id === 'face') {
      // Cabeça larga e arredondada, focinho claro e bochechas.
      ctx.fillStyle = '#e0a458'; ctx.strokeStyle = '#7c4214'; ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-168, -92);
      ctx.bezierCurveTo(-150, -158, -70, -176, 0, -172);
      ctx.bezierCurveTo(70, -176, 150, -158, 168, -92);
      ctx.bezierCurveTo(196, 6, 168, 108, 92, 152);
      ctx.bezierCurveTo(42, 180, -42, 180, -92, 152);
      ctx.bezierCurveTo(-168, 108, -196, 6, -168, -92);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ellipse(ctx, 0, 92, 104, 66, '#f3d3a1');
      ellipse(ctx, -132, 58, 42, 58, 'rgba(217,119,6,.35)');
      ellipse(ctx, 132, 58, 42, 58, 'rgba(217,119,6,.35)');
      geckoSpeckles(ctx, [[-92,-126],[-38,-142],[24,-138],[82,-120],[-138,-36],[138,-36],[-118,112],[118,112],[-58,-96],[58,-96]],
        'rgba(146,64,14,.40)', 6);
      geckoSpeckles(ctx, [[-66,-112],[0,-122],[66,-112],[-148,34],[148,34]],
        'rgba(255,237,213,.55)', 5);
      // Narinas do focinho.
      ellipse(ctx, -27, 62, 9, 6, '#8a4b16');
      ellipse(ctx, 27, 62, 9, 6, '#8a4b16');
    } else if (id === 'eyeL' || id === 'eyeR') {
      var blink = id === 'eyeL' ? p.blinkL : p.blinkR;
      var open = Math.max(0.04, 1 - blink * 0.96);
      var outward = id === 'eyeL' ? -34 : 34;
      ctx.translate(outward, 0);
      ellipse(ctx, 0, 0, 59, 74 * open, '#fff7e6', '#6b3410', 6);
      if (open > 0.10) {
        ctx.save();
        ctx.beginPath(); ctx.ellipse(0, 0, 56, 71 * open, 0, 0, Math.PI * 2); ctx.clip();
        ellipse(ctx, p.gazeX * 17, p.gazeY * 13, 43, 58 * open, '#b45309');
        ellipse(ctx, p.gazeX * 17, p.gazeY * 13, 30, 46 * open, '#92400e');
        ellipse(ctx, p.gazeX * 17, p.gazeY * 13, 9, 42 * open, '#1c0f05');
        ellipse(ctx, p.gazeX * 17 - 15, p.gazeY * 13 - 24, 10, 14, 'rgba(255,255,255,.92)');
        ellipse(ctx, p.gazeX * 17 + 18, p.gazeY * 13 + 22, 6, 8, 'rgba(255,255,255,.55)');
        ctx.restore();
      }
      // Pálpebra descendo no piscar.
      ctx.strokeStyle = '#7c4214'; ctx.lineWidth = 8; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-57, -8);
      ctx.quadraticCurveTo(0, -82 * open - 4, 57, -8); ctx.stroke();
      if (blink > 0.55) {
        ctx.strokeStyle = '#92400e'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(-48, 8);
        ctx.quadraticCurveTo(0, 26, 48, 8); ctx.stroke();
      }
    } else if (id === 'browL' || id === 'browR') {
      // Sobrancelha vira crista/cílios discretos sobre o olho.
      var bside = id === 'browL' ? -1 : 1;
      ctx.translate(bside * 34, 18 - p.brow * 5);
      ctx.fillStyle = '#ea7c28'; ctx.strokeStyle = '#7c4214'; ctx.lineWidth = 4;
      for (var bi = -2; bi <= 2; bi++) {
        var bx = bi * 24;
        var bh = 26 - Math.abs(bi) * 5 + p.brow * 4;
        ctx.beginPath();
        ctx.moveTo(bx - 13, 8);
        ctx.quadraticCurveTo(bx + bside * 4, -bh, bx + 15, 6);
        ctx.quadraticCurveTo(bx, 14, bx - 13, 8);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    } else if (id === 'mouth') {
      // Sorrisão largo de gecko, de bochecha a bochecha.
      var w = 104 + p.smile * 34;
      var h = 7 + p.mouthOpen * 42;
      ctx.fillStyle = '#6d1f2c'; ctx.strokeStyle = '#5b2a12'; ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-w, -16 - p.smile * 10);
      ctx.quadraticCurveTo(0, h * 1.65 + 18, w, -16 - p.smile * 10);
      ctx.quadraticCurveTo(0, h * 0.22 + 4, -w, -16 - p.smile * 10);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#7c4214'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(-w - 8, -24 - p.smile * 10);
      ctx.quadraticCurveTo(-w + 8, -4, -w + 22, 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w + 8, -24 - p.smile * 10);
      ctx.quadraticCurveTo(w - 8, -4, w - 22, 2); ctx.stroke();
      if (p.mouthOpen > 0.16) {
        ellipse(ctx, 0, h * 0.52 + 4, w * 0.40, h * 0.24, '#e8798a');
      }
    } else if (id === 'hairFront') {
      // Crista laranja: tufos nos cantos e espinhos curtos no topo,
      // sem cobrir os olhos grandes.
      ctx.fillStyle = '#ea7c28'; ctx.strokeStyle = '#7c4214'; ctx.lineWidth = 5;
      [-1, 1].forEach(function (side) {
        for (var ci = 0; ci < 4; ci++) {
          var cx = side * (128 + ci * 24);
          var cy = 18 - ci * 13;
          ctx.beginPath();
          ctx.moveTo(cx - side * 8, cy + 34);
          ctx.quadraticCurveTo(cx + side * 26, cy - 18, cx + side * 36, cy - 30);
          ctx.quadraticCurveTo(cx + side * 18, cy + 8, cx + side * 12, cy + 38);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
      });
      for (var ti = -3; ti <= 3; ti++) {
        var tx = ti * 38;
        ctx.beginPath();
        ctx.moveTo(tx - 17, 8);
        ctx.quadraticCurveTo(tx, -34 - (3 - Math.abs(ti)) * 5, tx + 17, 8);
        ctx.quadraticCurveTo(tx, 18, tx - 17, 8);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    } else if (id === 'accessory') {
      // Leque de crista lateral (no lugar da estrela do exemplo antigo).
      ctx.fillStyle = '#f59e0b'; ctx.strokeStyle = '#7c4214'; ctx.lineWidth = 4;
      for (var ai = 0; ai < 4; ai++) {
        var aa = -0.9 + ai * 0.42;
        ctx.save(); ctx.rotate(aa);
        ctx.beginPath();
        ctx.moveTo(0, 18);
        ctx.quadraticCurveTo(12, -16, 30, -32);
        ctx.quadraticCurveTo(28, -4, 14, 22);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
      }
      ellipse(ctx, 2, 16, 15, 12, '#d97706', '#7c4214', 4);
    }
    ctx.restore();
  }

  function drawImportedPart(ctx, def, bone, x, y, p, onLoad) {
    var part = bone && bone.part;
    if (!part || !part.dataUrl) return false;
    var img = partImage(part.dataUrl, onLoad);
    if (!img) return true;
    var bw = def.box[0], bh = def.box[1];
    var sx = 0, sy = 0, sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
    if (Array.isArray(part.sourceRect) && part.sourceRect.length === 4) {
      sx = part.sourceRect[0] * sw; sy = part.sourceRect[1] * sh;
      sw *= part.sourceRect[2]; sh *= part.sourceRect[3];
    }
    var scaleY = 1;
    if (def.id === 'eyeL') scaleY = Math.max(0.06, 1 - p.blinkL * 0.94);
    if (def.id === 'eyeR') scaleY = Math.max(0.06, 1 - p.blinkR * 0.94);
    if (def.id === 'mouth') scaleY = 0.38 + p.mouthOpen * 0.85;
    var extraX = def.id === 'mouth' ? 1 + p.smile * 0.22 : 1;
    var gazeX = (def.id === 'eyeL' || def.id === 'eyeR') ? p.gazeX * 7 : 0;
    var gazeY = (def.id === 'eyeL' || def.id === 'eyeR') ? p.gazeY * 4 : 0;
    var partScale = clamp(part.scale == null ? 1 : part.scale, 0.05, 4);
    ctx.save();
    ctx.translate(x + gazeX + clamp(part.offsetX, -640, 640),
                  y + gazeY + clamp(part.offsetY, -640, 640));
    ctx.rotate(clamp(part.rotOffset, -180, 180) * Math.PI / 180);
    ctx.scale(extraX * partScale * (part.flipH ? -1 : 1), scaleY * partScale);
    ctx.drawImage(img, sx, sy, sw, sh, -bw / 2, -bh / 2, bw, bh);
    ctx.restore();
    return true;
  }

  function renderMask(ctx, rig, params, width, height, opts) {
    if (!ctx || !rig) return;
    var p = normalizeParams(params);
    var w = width || STAGE, h = height || STAGE;
    ctx.clearRect(0, 0, w, h);
    var scale = Math.min(w, h) / STAGE * 0.94; // margem p/ roll/headY não cortarem no OBS
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale, scale);
    ctx.translate(-STAGE / 2, -STAGE / 2);
    // Yaw/pitch são aproximações 2D no mockup: compressão + cisalhamento
    // em volta do centro da cabeça, sem fingir um modelo 3D completo.
    ctx.translate(STAGE / 2, 310);
    ctx.transform(1 - Math.abs(p.yaw) * 0.10, p.pitch * 0.025,
                  -p.yaw * 0.07, 1 - Math.abs(p.pitch) * 0.045, 0, 0);
    ctx.translate(-STAGE / 2, -310);
    var anchors = worldAnchors(rig, p);
    var byId = {};
    (rig.bones || []).forEach(function (b) { byId[b.id] = b; });
    PART_DEFS.forEach(function (def) {
      var wb = anchors.world[def.id];
      if (!wb) return;
      var x = wb.x2 + def.offset[0];
      var y = wb.y2 + def.offset[1];
      if (def.id === 'eyeL' || def.id === 'eyeR') x += p.yaw * 13;
      if (def.id === 'mouth') x += p.yaw * 18;
      if (def.id === 'hairFront' || def.id === 'accessory') x += p.yaw * 7;
      y += p.pitch * (def.id === 'mouth' ? 13 : 8);
      if (!drawImportedPart(ctx, def, byId[def.id], x, y, p, opts && opts.onAssetLoad)) {
        drawExamplePart(ctx, def.id, x, y, p);
      }
      if (opts && opts.showGuides) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56,189,248,.85)';
        ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
        ctx.strokeRect(x - def.box[0] / 2, y - def.box[1] / 2, def.box[0], def.box[1]);
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(wb.x2, wb.y2, 4, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    });
    ctx.restore();
  }

  function blendshapeMap(result) {
    var out = {};
    var shapes = result && result.faceBlendshapes && result.faceBlendshapes[0];
    var cats = shapes && (shapes.categories || shapes);
    if (Array.isArray(cats)) {
      cats.forEach(function (c) {
        if (c && c.categoryName) out[c.categoryName] = clamp(c.score, 0, 1);
      });
    }
    return out;
  }

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  // Adaptador isolado: landmarks/blendshapes do MediaPipe (ou falsos, nos
  // testes) -> parâmetros normalizados da máscara. Nenhum frame sai daqui.
  function paramsFromFaceMesh(result, opts) {
    var landmarks = result && result.faceLandmarks && result.faceLandmarks[0];
    if (!Array.isArray(landmarks) || landmarks.length < 468) return null;
    var bs = blendshapeMap(result);
    var nose = landmarks[1], forehead = landmarks[10], chin = landmarks[152];
    var eyeL = landmarks[33], eyeR = landmarks[263];
    var mouthL = landmarks[61], mouthR = landmarks[291];
    if (!nose || !eyeL || !eyeR || !mouthL || !mouthR) return null;
    var eyeMid = { x: (eyeL.x + eyeR.x) / 2, y: (eyeL.y + eyeR.y) / 2 };
    var eyeDist = Math.max(0.03, dist(eyeL, eyeR));
    var faceH = forehead && chin ? Math.max(0.05, dist(forehead, chin)) : eyeDist * 1.6;
    var mirror = !opts || opts.mirror !== false;
    var sign = mirror ? -1 : 1;
    function irisOffset(centerIdx, outerIdx, innerIdx, upperIdx, lowerIdx) {
      var iris = landmarks[centerIdx], outer = landmarks[outerIdx], inner = landmarks[innerIdx];
      var upper = landmarks[upperIdx], lower = landmarks[lowerIdx];
      if (!iris || !outer || !inner || !upper || !lower) return { x: 0, y: 0 };
      var cx = (outer.x + inner.x) / 2, cy = (upper.y + lower.y) / 2;
      return {
        x: clamp((iris.x - cx) / Math.max(0.01, Math.abs(inner.x - outer.x) / 2), -1, 1),
        y: clamp((iris.y - cy) / Math.max(0.008, Math.abs(lower.y - upper.y) / 2), -1, 1)
      };
    }
    var gazeA = irisOffset(468, 33, 133, 159, 145);
    var gazeB = irisOffset(473, 263, 362, 386, 374);
    var gazeX = (gazeA.x + gazeB.x) / 2;
    if (bs.eyeLookInLeft != null || bs.eyeLookOutRight != null) {
      gazeX = ((bs.eyeLookInLeft || 0) + (bs.eyeLookOutRight || 0) -
               (bs.eyeLookOutLeft || 0) - (bs.eyeLookInRight || 0)) / 2;
    }
    var gazeY = (gazeA.y + gazeB.y) / 2;
    if (bs.eyeLookUpLeft != null || bs.eyeLookDownLeft != null) {
      gazeY = (((bs.eyeLookDownLeft || 0) + (bs.eyeLookDownRight || 0)) -
               ((bs.eyeLookUpLeft || 0) + (bs.eyeLookUpRight || 0))) / 2;
    }
    var mouthW = Math.max(0.01, dist(mouthL, mouthR));
    var smile = bs.mouthSmileLeft != null
      ? ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) / 2
      : clamp((mouthW / eyeDist - 0.72) * 1.8, 0, 1);
    return normalizeParams({
      headX: sign * (nose.x - 0.5) * 2.4,
      headY: (nose.y - 0.48) * 2.2,
      roll: sign * Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x) / 0.42,
      yaw: sign * (nose.x - eyeMid.x) / eyeDist * 1.55,
      pitch: ((nose.y - eyeMid.y) / faceH - 0.34) * 2.4,
      // Preview espelhado: o olho direito do usuario aparece a esquerda.
      blinkL: mirror ? (bs.eyeBlinkRight || 0) : (bs.eyeBlinkLeft || 0),
      blinkR: mirror ? (bs.eyeBlinkLeft || 0) : (bs.eyeBlinkRight || 0),
      gazeX: sign * gazeX,
      gazeY: gazeY,
      brow: clamp((bs.browInnerUp || 0) -
        (((bs.browDownLeft || 0) + (bs.browDownRight || 0)) / 2), -1, 1),
      mouthOpen: bs.jawOpen != null ? bs.jawOpen :
        clamp(dist(landmarks[13], landmarks[14]) / mouthW * 1.7, 0, 1),
      smile: smile
    });
  }

  function applyCalibration(raw, neutral, sensitivity) {
    var r = normalizeParams(raw), n = normalizeParams(neutral);
    var sens = clamp(sensitivity == null ? 1 : sensitivity, 0.25, 2.5);
    var out = {};
    Object.keys(PARAM_DEFS).forEach(function (k) {
      var v = (r[k] - n[k]) * sens;
      if (PARAM_DEFS[k].min === 0) v = Math.max(0, v);
      out[k] = clampParam(k, v);
    });
    return out;
  }

  function smoothParams(prev, target, smoothing) {
    var a = normalizeParams(prev), b = normalizeParams(target);
    var keep = clamp(smoothing == null ? 0.55 : smoothing, 0, 0.95);
    var out = {};
    Object.keys(PARAM_DEFS).forEach(function (k) {
      out[k] = clampParam(k, a[k] * keep + b[k] * (1 - keep));
    });
    return out;
  }

  function sanitizeConfig(input) {
    var cfg = {
      format: 'biazzitech-mask', version: 1, template: 'vtuber-mask-v1',
      sensitivity: 1, smoothing: 0.55, mirror: true, showGuides: false,
      neutral: defaultParams(), parts: {}
    };
    if (!input || typeof input !== 'object') return cfg;
    cfg.sensitivity = clamp(input.sensitivity == null ? 1 : input.sensitivity, 0.25, 2.5);
    cfg.smoothing = clamp(input.smoothing == null ? 0.55 : input.smoothing, 0, 0.95);
    cfg.mirror = input.mirror !== false;
    cfg.showGuides = !!input.showGuides;
    cfg.neutral = normalizeParams(input.neutral);
    var valid = {};
    PART_DEFS.forEach(function (p) { valid[p.id] = true; });
    if (input.parts && typeof input.parts === 'object') {
      Object.keys(input.parts).forEach(function (id) {
        var part = input.parts[id];
        if (!valid[id] || !part || typeof part.dataUrl !== 'string') return;
        if (!/^data:image\/(png|jpeg|webp);base64,/.test(part.dataUrl)) return;
        if (part.dataUrl.length > 6 * 1024 * 1024) return;
        var clean = {
          dataUrl: part.dataUrl,
          w: clamp(part.w, 1, 4096), h: clamp(part.h, 1, 4096),
          scale: clamp(part.scale == null ? 1 : part.scale, 0.05, 4),
          offsetX: clamp(part.offsetX, -640, 640),
          offsetY: clamp(part.offsetY, -640, 640),
          rotOffset: clamp(part.rotOffset, -180, 180),
          flipH: !!part.flipH
        };
        if (Array.isArray(part.sourceRect) && part.sourceRect.length === 4) {
          var rect = part.sourceRect.map(function (v) { return clamp(v, 0, 1); });
          rect[2] = Math.min(rect[2], 1 - rect[0]);
          rect[3] = Math.min(rect[3], 1 - rect[1]);
          if (rect[2] > 0 && rect[3] > 0) clean.sourceRect = rect;
        }
        cfg.parts[id] = clean;
      });
    }
    return cfg;
  }

  function applyConfigToRig(rig, cfg) {
    var clean = sanitizeConfig(cfg);
    (rig.bones || []).forEach(function (bone) {
      bone.part = clean.parts[bone.id] ? Object.assign({}, clean.parts[bone.id]) : null;
    });
    return clean;
  }

  function configFromRig(rig, cfg) {
    var clean = sanitizeConfig(cfg);
    clean.parts = {};
    (rig.bones || []).forEach(function (bone) {
      if (bone.part && bone.part.dataUrl) clean.parts[bone.id] = Object.assign({}, bone.part);
    });
    return sanitizeConfig(clean);
  }

  var state = {
    rig: createMaskRig(),
    config: sanitizeConfig(null),
    target: defaultParams(),
    current: defaultParams(),
    rawTracking: null,
    trackingFreshUntil: 0,
    modalOpen: false,
    raf: 0,
    lastSync: 0,
    lastConfigSync: '',
    lastParamsSync: '',
    saveTimer: 0,
    lastFrame: 0,
    channel: null
  };
  try {
    var saved = localStorage.getItem(STORAGE_KEY);
    if (saved) state.config = applyConfigToRig(state.rig, JSON.parse(saved));
  } catch (e) { /* localStorage indisponível: mockup segue em memória */ }

  function $(id) { return document.getElementById(id); }
  function setStatus(msg) {
    var el = $('vtuber-status');
    if (el) el.textContent = msg;
  }

  function syncSliders() {
    document.querySelectorAll('[data-vtuber-param]').forEach(function (input) {
      var key = input.getAttribute('data-vtuber-param');
      input.value = String(Math.round(state.target[key] * 100));
      var out = document.querySelector('[data-vtuber-param-out="' + key + '"]');
      if (out) out.textContent = state.target[key].toFixed(2);
    });
  }

  function drawModal() {
    var canvas = $('vtuber-canvas');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    renderMask(ctx, state.rig, state.current, canvas.width, canvas.height, {
      showGuides: state.config.showGuides,
      onAssetLoad: function () { drawModal(); }
    });
  }

  function postState(includeConfig) {
    var now = Date.now();
    var paramsJson = JSON.stringify(state.target);
    if (!includeConfig && now - state.lastSync < 125) return;
    if (!includeConfig && paramsJson === state.lastParamsSync &&
        now - state.lastSync < 1000) return;
    state.lastSync = now;
    state.lastParamsSync = paramsJson;
    var payload = { source: 'simulated', params: state.target };
    var cfgJson = JSON.stringify(state.config);
    if (includeConfig || cfgJson !== state.lastConfigSync) {
      payload.config = state.config;
      state.lastConfigSync = cfgJson;
    }
    try {
      if (!state.channel && window.BroadcastChannel) state.channel = new BroadcastChannel(CHANNEL);
      if (state.channel) state.channel.postMessage(payload);
    } catch (e) {}
    if (window.fetch && /^https?:$/.test(location.protocol)) {
      fetch('/api/vtuber/state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(function () {});
    }
  }

  function saveLocal() {
    state.config = configFromRig(state.rig, state.config);
    try {
      var json = JSON.stringify(state.config);
      if (json.length < 2500000) localStorage.setItem(STORAGE_KEY, json);
    } catch (e) {}
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () { postState(true); }, 250);
  }

  function pollTracking() {
    if (!state.modalOpen || !window.fetch || !/^https?:$/.test(location.protocol)) return;
    fetch('/api/vtuber/state?paramsOnly=1', { cache: 'no-store' }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (data) {
      var badge = $('vtuber-track-badge');
      if (!data || data.source !== 'tracking' || !data.params ||
          Date.now() - (data.updatedAt || 0) > 1500) {
        if (badge && Date.now() > state.trackingFreshUntil) {
          badge.textContent = '○ Modo simulado';
        }
        return;
      }
      state.rawTracking = normalizeParams(data.params);
      state.target = applyCalibration(state.rawTracking, state.config.neutral,
                                      state.config.sensitivity);
      state.trackingFreshUntil = Date.now() + 1500;
      syncSliders();
      if (badge) badge.textContent = '● Rastreamento ativo (parâmetros locais)';
    }).catch(function () {});
  }

  function loop(now) {
    if (!state.modalOpen) return;
    if (!now || now - state.lastFrame >= 33) {
      state.lastFrame = now || 0;
      state.current = smoothParams(state.current, state.target, state.config.smoothing);
      drawModal();
      if (Date.now() > state.trackingFreshUntil) postState(false);
    }
    state.raf = requestAnimationFrame(loop);
  }

  function open() {
    var overlay = $('vtuber-overlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    state.modalOpen = true;
    syncControls();
    syncSliders();
    drawModal();
    postState(true);
    cancelAnimationFrame(state.raf);
    state.raf = requestAnimationFrame(loop);
    state.pollTimer = setInterval(pollTracking, 125);
    var first = $('vtuber-close');
    if (first) first.focus();
  }

  function close() {
    var overlay = $('vtuber-overlay');
    if (overlay) overlay.style.display = 'none';
    state.modalOpen = false;
    cancelAnimationFrame(state.raf);
    if (state.pollTimer) clearInterval(state.pollTimer);
  }

  function syncControls() {
    var sens = $('vtuber-sensitivity'), smooth = $('vtuber-smoothing');
    var mirror = $('vtuber-mirror'), guides = $('vtuber-guides');
    if (sens) sens.value = String(Math.round(state.config.sensitivity * 100));
    if (smooth) smooth.value = String(Math.round(state.config.smoothing * 100));
    if (mirror) mirror.checked = state.config.mirror;
    if (guides) guides.checked = state.config.showGuides;
  }

  function setParam(key, value) {
    if (!PARAM_DEFS[key]) return;
    state.target[key] = clampParam(key, value);
    state.trackingFreshUntil = 0;
    syncSliders();
    postState(false);
  }

  function readImageFile(file, cb) {
    if (!file || !/^image\//.test(file.type || '')) {
      setStatus('Escolha uma imagem PNG/JPG/WebP para a parte.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setStatus('Imagem grande demais para o mockup (máx. 8 MB por parte).');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () { cb(reader.result, img.naturalWidth, img.naturalHeight); };
      img.onerror = function () { setStatus('Não consegui ler essa imagem.'); };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function importPart(file) {
    var sel = $('vtuber-part-select');
    var id = sel && sel.value;
    readImageFile(file, function (dataUrl, w, h) {
      var bone = state.rig.bones.find(function (b) { return b.id === id; });
      if (!bone) return;
      bone.part = { dataUrl: dataUrl, w: w, h: h, scale: 1, offsetX: 0, offsetY: 0 };
      saveLocal(); drawModal();
      setStatus('Parte "' + bone.name + '" aplicada sobre a máscara pré-definida.');
    });
  }

  function importSingle(file) {
    readImageFile(file, function (dataUrl, w, h) {
      PART_DEFS.forEach(function (def) {
        var bone = state.rig.bones.find(function (b) { return b.id === def.id; });
        if (bone) {
          bone.part = { dataUrl: dataUrl, w: w, h: h, scale: 1,
                        offsetX: 0, offsetY: 0, sourceRect: def.crop.slice() };
        }
      });
      saveLocal(); drawModal();
      setStatus('Imagem única recortada pelas regiões pré-definidas da máscara.');
    });
  }

  function downloadConfig() {
    state.config = configFromRig(state.rig, state.config);
    var blob = new Blob([JSON.stringify(state.config, null, 2)],
                        { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'máscara-vtuber.btmask';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function importConfig(file) {
    if (!file) return;
    file.text().then(function (txt) {
      var parsed = JSON.parse(txt);
      if (!parsed || parsed.format !== 'biazzitech-mask' || parsed.version !== 1) {
        throw new Error('formato');
      }
      state.config = applyConfigToRig(state.rig, parsed);
      syncControls(); saveLocal(); drawModal();
      setStatus('Máscara .btmask carregada.');
    }).catch(function () { setStatus('Arquivo .btmask inválido ou incompatível.'); });
  }

  function bindModal() {
    if (!$('vtuber-overlay') || $('vtuber-overlay').dataset.bound) return;
    $('vtuber-overlay').dataset.bound = '1';
    document.querySelectorAll('[data-vtuber-param]').forEach(function (input) {
      input.addEventListener('input', function () {
        setParam(input.getAttribute('data-vtuber-param'), Number(input.value) / 100);
      });
    });
    $('vtuber-close').addEventListener('click', close);
    $('vtuber-overlay').addEventListener('click', function (ev) {
      if (ev.target === $('vtuber-overlay')) close();
    });
    $('vtuber-reset').addEventListener('click', function () {
      state.target = defaultParams(); state.current = defaultParams();
      syncSliders(); postState(false); setStatus('Parâmetros simulados zerados.');
    });
    $('vtuber-calibrate').addEventListener('click', function () {
      state.config.neutral = state.rawTracking ? Object.assign({}, state.rawTracking)
                                               : Object.assign({}, state.target);
      saveLocal();
      setStatus('Neutro calibrado a partir da pose atual.');
    });
    $('vtuber-sensitivity').addEventListener('input', function (ev) {
      state.config.sensitivity = clamp(Number(ev.target.value) / 100, 0.25, 2.5);
      saveLocal();
    });
    $('vtuber-smoothing').addEventListener('input', function (ev) {
      state.config.smoothing = clamp(Number(ev.target.value) / 100, 0, 0.95);
      saveLocal();
    });
    $('vtuber-mirror').addEventListener('change', function (ev) {
      state.config.mirror = !!ev.target.checked; saveLocal();
    });
    $('vtuber-guides').addEventListener('change', function (ev) {
      state.config.showGuides = !!ev.target.checked; saveLocal(); drawModal();
    });
    [['vtuber-part-pick', 'vtuber-part-file'],
     ['vtuber-single-pick', 'vtuber-single-file'],
     ['vtuber-import-pick', 'vtuber-import-file']].forEach(function (pair) {
      var btn = $(pair[0]);
      if (btn) btn.addEventListener('click', function () { $(pair[1]).click(); });
    });
    $('vtuber-part-file').addEventListener('change', function (ev) {
      importPart(ev.target.files[0]); ev.target.value = '';
    });
    $('vtuber-single-file').addEventListener('change', function (ev) {
      importSingle(ev.target.files[0]); ev.target.value = '';
    });
    $('vtuber-example').addEventListener('click', function () {
      state.rig.bones.forEach(function (b) { b.part = null; });
      saveLocal(); drawModal(); setStatus('Lagartixa de exemplo restaurada.');
    });
    $('vtuber-export').addEventListener('click', downloadConfig);
    $('vtuber-import-file').addEventListener('change', function (ev) {
      importConfig(ev.target.files[0]); ev.target.value = '';
    });
    $('vtuber-track-open').addEventListener('click', function () {
      var win = window.open('/vtuber-track.html', 'bt-vtuber-track',
                            'width=520,height=760');
      setStatus(win
        ? 'Janela de rastreamento aberta. O download do módulo e a webcam só começam após o clique nela.'
        : 'O navegador bloqueou a janela de rastreamento; permita pop-ups para este site local.');
    });
    $('vtuber-obs-open').addEventListener('click', function () {
      postState(true);
      window.open('/vtuber-obs.html', 'bt-vtuber-obs', 'width=720,height=720');
      setStatus('Página transparente aberta. No OBS, use Browser Source com o endereço /vtuber-obs.html deste Studio.');
    });
  }

  function initObs() {
    var canvas = $('vtuber-obs-canvas');
    if (!canvas) return;
    var rig = createMaskRig();
    var cfg = sanitizeConfig(null);
    var configRev = -1;
    var target = defaultParams(), current = defaultParams();
    function resize() {
      canvas.width = Math.max(320, window.innerWidth);
      canvas.height = Math.max(320, window.innerHeight);
    }
    window.addEventListener('resize', resize);
    resize();
    function apply(data) {
      if (!data) return;
      if (data.configRev != null) configRev = data.configRev;
      if (data.config) cfg = applyConfigToRig(rig, data.config);
      if (data.params) {
        target = data.source === 'tracking'
          ? applyCalibration(data.params, cfg.neutral, cfg.sensitivity)
          : normalizeParams(data.params);
      }
    }
    try {
      var ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = function (ev) { apply(ev.data); };
    } catch (e) {}
    function poll() {
      fetch('/api/vtuber/state?configRev=' + encodeURIComponent(configRev),
            { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(apply).catch(function () {});
    }
    poll();
    setInterval(poll, 125);
    var lastFrame = 0;
    (function frame(now) {
      if (!now || now - lastFrame >= 33) {
        lastFrame = now || 0;
        current = smoothParams(current, target, cfg.smoothing);
        renderMask(canvas.getContext('2d'), rig, current, canvas.width, canvas.height, {
          onAssetLoad: function () {}
        });
      }
      requestAnimationFrame(frame);
    })(0);
  }

  function initTrack() {
    var startBtn = $('vtuber-track-start');
    if (!startBtn) return;
    var stopBtn = $('vtuber-track-stop');
    var video = $('vtuber-track-video');
    var status = $('vtuber-track-status');
    var stream = null, landmarker = null, running = false, lastDetect = 0, lastPost = 0;
    var mirror = true;
    function say(msg) { if (status) status.textContent = msg; }
    function setMirror(value) {
      mirror = value !== false;
      if (video) video.style.transform = mirror ? 'scaleX(-1)' : 'none';
    }
    try {
      var cfgChannel = new BroadcastChannel(CHANNEL);
      cfgChannel.onmessage = function (ev) {
        if (ev.data && ev.data.config) setMirror(ev.data.config.mirror);
      };
    } catch (e) {}
    function post(params) {
      var now = Date.now();
      if (now - lastPost < 80) return;
      lastPost = now;
      var payload = { source: 'tracking', params: params };
      try {
        var ch = new BroadcastChannel(CHANNEL);
        ch.postMessage(payload); ch.close();
      } catch (e) {}
      fetch('/api/vtuber/state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(function () {});
    }
    function stop() {
      running = false;
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
      if (video) video.srcObject = null;
      if (landmarker && landmarker.close) {
        try { landmarker.close(); } catch (e) {}
      }
      landmarker = null;
      startBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;
      say('Webcam desligada. Nenhum frame foi enviado ou gravado.');
    }
    async function start() {
      startBtn.disabled = true;
      say('Baixando o módulo opcional MediaPipe Face Landmarker e pedindo a webcam...');
      try {
        try {
          var stateRes = await fetch('/api/vtuber/state', { cache: 'no-store' });
          var stateData = stateRes.ok ? await stateRes.json() : null;
          if (stateData && stateData.config) setMirror(stateData.config.mirror);
        } catch (e) {}
        var vision = await import(MEDIAPIPE_BUNDLE);
        var resolver = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
        var options = {
          baseOptions: { modelAssetPath: MEDIAPIPE_MODEL, delegate: 'GPU' },
          runningMode: 'VIDEO', numFaces: 1,
          outputFaceBlendshapes: true,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5
        };
        try {
          landmarker = await vision.FaceLandmarker.createFromOptions(resolver, options);
        } catch (gpuErr) {
          options.baseOptions.delegate = 'CPU';
          landmarker = await vision.FaceLandmarker.createFromOptions(resolver, options);
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { width: { ideal: 320, max: 640 }, height: { ideal: 240, max: 480 },
                   frameRate: { ideal: 15, max: 15 }, facingMode: 'user' }
        });
        video.srcObject = stream;
        await video.play();
        running = true;
        if (stopBtn) stopBtn.disabled = false;
        say('● Webcam ligada: rastreando localmente. Só parâmetros numéricos saem desta página.');
        (function frame(now) {
          if (!running) return;
          if (video.readyState >= 2 && now - lastDetect >= 66) {
            lastDetect = now;
            try {
              var result = landmarker.detectForVideo(video, now);
              var params = paramsFromFaceMesh(result, { mirror: mirror });
              if (params) post(params);
            } catch (e) { /* frame perdido não derruba o mockup */ }
          }
          requestAnimationFrame(frame);
        })(performance.now());
      } catch (err) {
        stop();
        say('Não foi possível iniciar o rastreamento (' +
            (err && err.name ? err.name : 'erro') +
            '). Confira permissão da webcam, internet para o módulo opcional e tente de novo; o modo simulado continua funcionando.');
      }
    }
    startBtn.addEventListener('click', start);
    if (stopBtn) stopBtn.addEventListener('click', stop);
    window.addEventListener('beforeunload', stop);
    window.addEventListener('pagehide', stop);
  }

  window.BtVtuberMask = {
    PARAM_DEFS: PARAM_DEFS,
    PART_DEFS: PART_DEFS,
    MEDIAPIPE: { version: MEDIAPIPE_VERSION, bundle: MEDIAPIPE_BUNDLE,
                 wasm: MEDIAPIPE_WASM, model: MEDIAPIPE_MODEL },
    createMaskRig: createMaskRig,
    rigPose: rigPose,
    renderMask: renderMask,
    paramsFromFaceMesh: paramsFromFaceMesh,
    applyCalibration: applyCalibration,
    smoothParams: smoothParams,
    normalizeParams: normalizeParams,
    sanitizeConfig: sanitizeConfig,
    applyConfigToRig: applyConfigToRig,
    configFromRig: configFromRig,
    open: open,
    close: close,
    setParam: setParam,
    _state: state
  };

  if (document.body && document.body.dataset.vtuberObs) initObs();
  else if (document.body && document.body.dataset.vtuberTrack) initTrack();
  else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindModal);
  } else {
    bindModal();
  }
})();

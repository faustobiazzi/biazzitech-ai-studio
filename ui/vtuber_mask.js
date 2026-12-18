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
  var LIBRARY_KEY = 'bt_vtuber_library_v1';
  var PROTECTED_MODELS = ['lizandra', 'lagartixa'];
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
  var EXAMPLE_DEFS = {
    lizandra: { label: 'Lizandra' },
    lagartixa: { label: 'Coiso' },
    custom: { label: 'Modelo próprio' }
  };
  var VIEW_DEFS = [
    { id: 'front', label: 'Frontal (busto, obrigatória)' },
    { id: 'left', label: 'Virada para a esquerda' },
    { id: 'right', label: 'Virada para a direita' },
    { id: 'up', label: 'Olhando para cima' },
    { id: 'down', label: 'Olhando para baixo' }
  ];
  var EXPRESSION_DEFS = [
    { id: 'neutral', label: 'Neutra' }, { id: 'happy', label: 'Alegre' },
    { id: 'angry', label: 'Brava' }, { id: 'sad', label: 'Triste / preocupada' },
    { id: 'surprised', label: 'Surpresa' }, { id: 'bored', label: 'Entediada' },
    { id: 'embarrassed', label: 'Envergonhada' }, { id: 'pout', label: 'Beicinho' },
    { id: 'wink', label: 'Piscadinha / língua' },
    { id: 'mouthClosed', label: 'Boca fechada' },
    { id: 'mouthOpen', label: 'Boca aberta' }
  ];
  var ITEM_BEHAVIORS = ['head', 'body', 'physics', 'idle', 'twitch', 'gaze', 'mouth'];
  // Cada expressão controla o rosto inteiro, não só a boca: olho esquerdo,
  // olho direito, sobrancelhas e boca mudam juntos com o peso da expressão.
  // crop = região dentro de uma célula de folha de expressões/frontal.
  var EXPRESSION_COMPONENTS = [
    { id: 'eyeL', label: 'Olho esquerdo', part: 'eyeL', crop: [0.27, 0.34, 0.18, 0.14] },
    { id: 'eyeR', label: 'Olho direito', part: 'eyeR', crop: [0.55, 0.34, 0.18, 0.14] },
    { id: 'brows', label: 'Sobrancelhas', part: 'browL', crop: [0.26, 0.26, 0.48, 0.10] },
    { id: 'mouth', label: 'Boca', part: 'mouth', crop: [0.39, 0.58, 0.22, 0.16] }
  ];

  // Ordem = ordem de desenho. As partes novas (tail/crest/torso) são
  // opcionais no .btmask v1: arquivo antigo sem elas abre como antes e,
  // sem campo example, continua na lagartixa legada.
  var PART_DEFS = [
    {
      id: 'backAccessory', label: 'Asas / acessório de costas', parent: 'root',
      len: 150, boneAngle: -90, box: [520, 420], offset: [0, -40],
      crop: [0.05, 0.25, 0.90, 0.60],
      physics: 'cartoon', physicsGain: 0.7, physicsPhase: 2.8
    },
    {
      id: 'tail', label: 'Cauda', parent: 'root', len: 190, boneAngle: 18,
      box: [210, 380], offset: [18, -112], crop: [0.70, 0.40, 0.30, 0.60],
      physics: 'cartoon', physicsGain: 1.0, physicsPhase: 1.7
    },
    {
      id: 'crest', label: 'Crista', parent: 'head', len: 18, boneAngle: -90,
      box: [470, 360], offset: [0, -58], crop: [0.03, 0.00, 0.94, 0.50],
      physics: 'discreto', physicsGain: 0.45, physicsPhase: 0.4
    },
    {
      id: 'hairBack', label: 'Cabelo de trás', parent: 'head', len: 12, boneAngle: 0,
      box: [430, 510], offset: [0, -18], crop: [0.08, 0.02, 0.84, 0.94],
      physics: 'discreto', physicsGain: 0.65, physicsPhase: 0.9
    },
    {
      id: 'earL', label: 'Orelha esquerda', parent: 'head', len: 150, boneAngle: -145,
      box: [120, 150], offset: [0, -28], crop: [0.12, 0.02, 0.24, 0.30]
    },
    {
      id: 'earR', label: 'Orelha direita', parent: 'head', len: 150, boneAngle: -35,
      box: [120, 150], offset: [0, -28], crop: [0.64, 0.02, 0.24, 0.30]
    },
    {
      id: 'torso', label: 'Pescoço / ombros / busto', parent: 'root', len: 38, boneAngle: 90,
      box: [450, 280], offset: [0, -62], crop: [0.15, 0.60, 0.70, 0.40],
      physics: 'discreto', physicsGain: 0, physicsPhase: 2.4
    },
    {
      id: 'bust', label: 'Busto (física secundária)', parent: 'root', len: 92, boneAngle: 90,
      box: [340, 230], offset: [0, 18], crop: [0.22, 0.62, 0.56, 0.34],
      physics: 'discreto', physicsGain: 1.0, physicsPhase: 2.4
    },
    {
      id: 'face', label: 'Rosto / base', parent: 'head', len: 1, boneAngle: 90,
      box: [305, 365], offset: [0, 0], crop: [0.18, 0.08, 0.64, 0.78]
    },
    {
      id: 'eyeL', label: 'Olho esquerdo', parent: 'head', len: 60, boneAngle: -90,
      box: [92, 58], offset: [0, -30], crop: [0.27, 0.34, 0.18, 0.14]
    },
    {
      id: 'eyeR', label: 'Olho direito', parent: 'head', len: 60, boneAngle: 90,
      box: [92, 58], offset: [0, -30], crop: [0.55, 0.34, 0.18, 0.14]
    },
    {
      id: 'browL', label: 'Sobrancelha esquerda', parent: 'head', len: 62, boneAngle: -90,
      box: [98, 34], offset: [0, -82], crop: [0.26, 0.27, 0.20, 0.09]
    },
    {
      id: 'browR', label: 'Sobrancelha direita', parent: 'head', len: 62, boneAngle: 90,
      box: [98, 34], offset: [0, -82], crop: [0.54, 0.27, 0.20, 0.09]
    },
    {
      id: 'mouth', label: 'Boca', parent: 'head', len: 58, boneAngle: 180,
      box: [118, 72], offset: [0, 0], crop: [0.39, 0.58, 0.22, 0.16]
    },
    {
      id: 'hairFront', label: 'Cabelo da frente', parent: 'head', len: 10, boneAngle: 0,
      box: [440, 270], offset: [0, -145], crop: [0.07, 0.00, 0.86, 0.43],
      physics: 'discreto', physicsGain: 0.55, physicsPhase: 1.25
    },
    {
      id: 'accessory', label: 'Acessório', parent: 'head', len: 158, boneAngle: 38,
      box: [126, 126], offset: [0, 0], crop: [0.66, 0.02, 0.28, 0.28],
      physics: 'cartoon', physicsGain: 0.5, physicsPhase: 2.0
    },
    {
      id: 'handL', label: 'Mão / antebraço esquerdo', parent: 'root',
      len: 205, boneAngle: -166, box: [170, 240], offset: [0, -30],
      crop: [0.00, 0.55, 0.30, 0.45],
      physics: 'discreto', physicsGain: 0.5, physicsPhase: 0.9
    },
    {
      id: 'handR', label: 'Mão / antebraço direito', parent: 'root',
      len: 205, boneAngle: -14, box: [170, 240], offset: [0, -30],
      crop: [0.70, 0.55, 0.30, 0.45],
      physics: 'discreto', physicsGain: 0.5, physicsPhase: 2.1
    }
  ];
  // Slots com física secundária selecionável no criador (preset +
  // intensidade persistidos em model.physics do .btmask v2).
  var PHYSICS_SLOTS = {
    tail: {
      preset: 'tailPreset', intensity: 'tailIntensity',
      def: 'cartoon', phase: 1.7
    },
    accessory: {
      preset: 'accessoryPreset', intensity: 'accessoryIntensity',
      def: 'cartoon', phase: 2.0
    },
    backAccessory: {
      preset: 'backAccessoryPreset',
      intensity: 'backAccessoryIntensity',
      def: 'cartoon', phase: 2.8
    },
    handL: {
      preset: 'handLPreset', intensity: 'handLIntensity',
      def: 'discreto', phase: 0.9
    },
    handR: {
      preset: 'handRPreset', intensity: 'handRIntensity',
      def: 'discreto', phase: 2.1
    }
  };
  var PHYSICS_PRESETS = ['off', 'discreto', 'cartoon', 'exagerado'];
  // Opções de ordem de camadas combináveis (preview/OBS/keyframes/
  // spritesheet usam o mesmo renderMask): franja sempre à frente dos
  // elementos do rosto/cabeça e cauda à frente do corpo. Arquivo antigo
  // sem layerOptions abre com franja à frente (correção da quebra) e
  // cauda atrás, como antes.
  function clampRotation(value) {
    var n = Number(value);
    return isFinite(n) ? clamp(n, -360, 360) : 0;
  }
  function sanitizeLayerOptions(input) {
    var o = (input && typeof input === 'object') ? input : {};
    return {
      fringeFront: o.fringeFront !== false,
      tailFront: !!o.tailFront,
      characterRotation: clampRotation(o.characterRotation)
    };
  }
  function layerOrder(options) {
    var o = sanitizeLayerOptions(options);
    var ids = PART_DEFS.map(function (d) { return d.id; });
    if (o.tailFront) {
      ids.splice(ids.indexOf('tail'), 1);
      ids.splice(ids.indexOf('handR') + 1, 0, 'tail');
    }
    if (o.fringeFront) {
      ids.splice(ids.indexOf('hairFront'), 1);
      ids.push('hairFront');
    }
    return ids;
  }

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
      {
        id: 'root', name: 'Pescoço (raiz)', parent: null, len: 0, angle: 0,
        isRoot: true, part: null, meshBind: null
      },
      {
        id: 'head', name: 'Cabeça', parent: 'root', len: 212, angle: -90,
        isHead: true, part: null, meshBind: null
      }
    ];
    PART_DEFS.forEach(function (p) {
      var physics = null;
      if (p.physics) {
        physics = (window.VidRig2D && window.VidRig2D.secondaryPhysicsPreset)
          ? window.VidRig2D.secondaryPhysicsPreset(p.physics)
          : { enabled: true, preset: p.physics };
      }
      bones.push({
        id: p.id, name: p.label, parent: p.parent, len: p.len,
        angle: p.boneAngle, part: null, meshBind: null, physics: physics
      });
    });
    return {
      version: 1,
      template: 'vtuber-mask-v1',
      example: 'lizandra',
      enabled: true,
      showWireframe: false,
      ikEnabled: false,
      style: {
        drawStick: false, stickWidth: 3, stickColor: '#111111',
        jointRadius: 4, showJointDots: false
      },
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

  function normalizeExample(value, legacy) {
    if (value && EXAMPLE_DEFS[value]) return value;
    return legacy ? 'lagartixa' : 'lizandra';
  }

  // Adaptador VTuber da física secundária genérica do Rig 2D. A live não
  // tem uma sequência de poses/keyframes como o editor de vídeo, então o
  // desvio angular é função pura dos parâmetros normalizados + tempo de
  // simulação (segundos), usando os mesmos presets/clamps do Rig 2D.
  // Mesmo params+tempo => mesmo balanço no modal, no OBS e nos testes.
  function secondaryPhysicsOffsets(params, timeSeconds) {
    var p = normalizeParams(params);
    var t = Number(timeSeconds);
    if (!isFinite(t)) t = 0;
    var drive = p.headX * 0.62 + p.roll * 0.55 + p.yaw * 0.34;
    var lift = p.headY * 0.45 + p.pitch * 0.30;
    var out = {};
    PART_DEFS.forEach(function (def) {
      // Torso (pescoço/ombros) é estático: bounce localizado é do bust.
      if (!def.physics || def.id === 'torso') { out[def.id] = 0; return; }
      var preset = (window.VidRig2D && window.VidRig2D.secondaryPhysicsPreset)
        ? window.VidRig2D.secondaryPhysicsPreset(def.physics)
        : { stiffness: 72, damping: 78, gravity: 18, amplitude: 8 };
      var amp = clamp(preset.amplitude, 0, 60);
      var gain = def.physicsGain == null ? 0.5 : def.physicsGain;
      var phase = def.physicsPhase || 0;
      var freq = 1.6 + clamp(preset.stiffness, 0, 100) / 28;
      var sway = Math.sin(t * freq + phase) *
        (0.28 + Math.min(1, Math.abs(drive) + Math.abs(lift) * 0.5) * amp * 0.16);
      var lag = -drive * gain * amp * 0.58 - lift * gain * amp * 0.16;
      var sag = clamp(preset.gravity, -100, 100) / 100 * amp * 0.05;
      out[def.id] = clamp(lag + sway + sag, -amp, amp);
    });
    return out;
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
  function drawGeckoPart(ctx, id, x, y, p) {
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
      geckoSpeckles(ctx, [[-150, 130], [-128, 178], [-96, 214], [150, 130], [128, 178], [96, 214], [-42, 150], [42, 150], [0, 196]],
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
      geckoSpeckles(ctx, [[-92, -126], [-38, -142], [24, -138], [82, -120], [-138, -36], [138, -36], [-118, 112], [118, 112], [-58, -96], [58, -96]],
        'rgba(146,64,14,.40)', 6);
      geckoSpeckles(ctx, [[-66, -112], [0, -122], [66, -112], [-148, 34], [148, 34]],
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

  // Lizandra (personagem de exemplo do Studio): exemplo desenhado por código a
  // partir das folhas de exemplo. As folhas têm fundo branco e partes não
  // separadas, então não são embutidas como asset/textura; o código mantém
  // transparência, leveza e partes animáveis (cabelo, crista, cauda etc.).
  function lizScales(ctx, cx, cy, rx, ry, color) {
    ctx.save();
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    for (var row = -3; row <= 3; row++) {
      for (var col = -4; col <= 4; col++) {
        var sx = cx + col * 22 + (row % 2 ? 11 : 0);
        var sy = cy + row * 16;
        ctx.beginPath(); ctx.arc(sx, sy, 13, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      }
    }
    ctx.restore();
  }
  function lizStrand(ctx, x1, y1, x2, y2, w, fill) {
    ctx.fillStyle = fill; ctx.strokeStyle = '#8b8378'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1 - w, y1);
    ctx.quadraticCurveTo(x1 - w * 0.4, (y1 + y2) / 2, x2, y2);
    ctx.quadraticCurveTo(x1 + w * 0.7, (y1 + y2) / 2, x1 + w, y1);
    ctx.quadraticCurveTo(x1, y1 - w * 0.7, x1 - w, y1);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  function drawLizandraPart(ctx, id, x, y, p) {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (id === 'tail') {
      var tg = ctx.createLinearGradient(-90, 40, 80, -220);
      tg.addColorStop(0, '#f3d7b8'); tg.addColorStop(0.55, '#e59a52');
      tg.addColorStop(1, '#9a4a16');
      ctx.fillStyle = tg; ctx.strokeStyle = '#5f2c0d'; ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-96, 42);
      ctx.bezierCurveTo(-10, 58, 62, 18, 76, -72);
      ctx.bezierCurveTo(84, -140, 66, -196, 38, -232);
      ctx.bezierCurveTo(28, -176, 18, -112, -8, -48);
      ctx.bezierCurveTo(-34, 12, -66, 34, -96, 42);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#c65f1d';
      [[58, -34], [70, -88], [66, -142], [50, -190]].forEach(function (pt) {
        ctx.beginPath(); ctx.moveTo(pt[0] - 8, pt[1] + 18);
        ctx.lineTo(pt[0] + 22, pt[1] - 8); ctx.lineTo(pt[0] - 2, pt[1] - 24);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      });
      lizScales(ctx, 8, -70, 52, 118, 'rgba(95,44,13,.35)');
    } else if (id === 'crest') {
      for (var ci = 0; ci < 17; ci++) {
        var a = Math.PI * (1.04 - ci * 0.068);
        var bx = Math.cos(a) * 188, by = -28 + Math.sin(a) * -178;
        var tx = Math.cos(a) * 264, ty = -28 + Math.sin(a) * -224;
        var px = Math.cos(a + 0.10) * 176, py = -28 + Math.sin(a + 0.10) * -166;
        ctx.fillStyle = ci % 2 ? '#2b211d' : '#e8751e';
        ctx.strokeStyle = '#4a2410'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.lineTo(px, py);
        ctx.quadraticCurveTo((bx + px) / 2, (by + py) / 2 + 18, bx, by);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255,166,66,.75)';
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty);
        ctx.lineTo((bx + tx) / 2 + 8, (by + ty) / 2); ctx.closePath(); ctx.fill();
      }
    } else if (id === 'hairBack') {
      ctx.fillStyle = '#f5f1e9'; ctx.strokeStyle = '#8b8378'; ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-118, -178);
      ctx.bezierCurveTo(-190, -150, -210, -42, -194, 92);
      ctx.lineTo(-168, 238); ctx.lineTo(-132, 176); ctx.lineTo(-104, 268);
      ctx.lineTo(-62, 190); ctx.lineTo(-24, 258); ctx.lineTo(16, 188);
      ctx.lineTo(58, 262); ctx.lineTo(98, 184); ctx.lineTo(138, 248);
      ctx.lineTo(168, 168); ctx.lineTo(204, 224);
      ctx.bezierCurveTo(212, 70, 198, -132, 118, -178);
      ctx.bezierCurveTo(42, -214, -48, -214, -118, -178);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(139,131,120,.55)'; ctx.lineWidth = 4;
      [-150, -104, -58, 58, 104, 150].forEach(function (sx) {
        ctx.beginPath(); ctx.moveTo(sx, -150);
        ctx.bezierCurveTo(sx - 18, -20, sx + 12, 110, sx - 8, 205); ctx.stroke();
      });
      ctx.fillStyle = 'rgba(232,117,30,.82)';
      [[-168, 238], [-104, 268], [-24, 258], [58, 262], [138, 248], [204, 224]].forEach(function (pt) {
        ctx.beginPath(); ctx.moveTo(pt[0] - 20, pt[1] - 58);
        ctx.lineTo(pt[0], pt[1]); ctx.lineTo(pt[0] + 22, pt[1] - 62);
        ctx.quadraticCurveTo(pt[0], pt[1] - 34, pt[0] - 20, pt[1] - 58);
        ctx.closePath(); ctx.fill();
      });
    } else if (id === 'torso') {
      // Pescoço, ombros com escamas e roupa preta/laranja (busto).
      ctx.fillStyle = '#f0bd98'; ctx.strokeStyle = '#8a5a3b'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(-42, -158); ctx.lineTo(42, -158);
      ctx.lineTo(52, -62); ctx.quadraticCurveTo(0, -38, -52, -62);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      [-1, 1].forEach(function (side) {
        ctx.fillStyle = '#f0bd98';
        ctx.beginPath();
        ctx.moveTo(side * 58, -86);
        ctx.bezierCurveTo(side * 150, -104, side * 205, -58, side * 214, 34);
        ctx.lineTo(side * 196, 96); ctx.lineTo(side * 126, 72);
        ctx.bezierCurveTo(side * 96, 18, side * 76, -34, side * 58, -86);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        lizScales(ctx, side * 154, -34, 58, 62, 'rgba(198,95,29,.55)');
        // Jaqueta caída nos braços, preta com faixa branca/laranja.
        ctx.fillStyle = '#211d1c';
        ctx.beginPath(); ctx.moveTo(side * 168, -18); ctx.lineTo(side * 210, 8);
        ctx.lineTo(side * 198, 104); ctx.lineTo(side * 146, 88);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#f5f1e9';
        ctx.beginPath(); ctx.moveTo(side * 174, 8); ctx.lineTo(side * 200, 22);
        ctx.lineTo(side * 194, 58); ctx.lineTo(side * 164, 42);
        ctx.closePath(); ctx.fill();
      });
      ctx.fillStyle = '#171414'; ctx.strokeStyle = '#000'; ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-150, -72);
      ctx.bezierCurveTo(-92, -96, -48, -72, 0, -58);
      ctx.bezierCurveTo(48, -72, 92, -96, 150, -72);
      ctx.bezierCurveTo(176, 6, 164, 62, 138, 102);
      ctx.lineTo(-138, 102);
      ctx.bezierCurveTo(-164, 62, -176, 6, -150, -72);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#e8751e'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(-138, 88); ctx.lineTo(138, 88); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -58); ctx.lineTo(0, 88); ctx.stroke();
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 5;
      [-92, 92].forEach(function (sx) {
        ctx.beginPath(); ctx.moveTo(sx, -88); ctx.lineTo(sx * 0.82, -28); ctx.stroke();
        ctx.strokeRect(sx - 13, -96, 26, 18);
      });
      ellipse(ctx, 0, -70, 13, 13, null, '#f59e0b', 5);
      ellipse(ctx, 0, -34, 11, 11, null, '#f59e0b', 5);
    } else if (id === 'face') {
      ctx.fillStyle = '#f6c9a8'; ctx.strokeStyle = '#8a5a3b'; ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-104, -132);
      ctx.bezierCurveTo(-62, -164, 62, -164, 104, -132);
      ctx.bezierCurveTo(132, -62, 122, 42, 72, 108);
      ctx.bezierCurveTo(38, 150, -38, 150, -72, 108);
      ctx.bezierCurveTo(-122, 42, -132, -62, -104, -132);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      lizScales(ctx, 34, -112, 62, 48, 'rgba(198,95,29,.58)');
      ellipse(ctx, -82, 58, 30, 17, 'rgba(244,114,182,.28)');
      ellipse(ctx, 82, 58, 30, 17, 'rgba(244,114,182,.28)');
      ctx.strokeStyle = 'rgba(138,90,59,.75)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(2, 28); ctx.quadraticCurveTo(8, 42, 1, 48); ctx.stroke();
    } else if (id === 'eyeL' || id === 'eyeR') {
      var blink = id === 'eyeL' ? p.blinkL : p.blinkR;
      var open = Math.max(0.05, 1 - blink * 0.95);
      var sideE = id === 'eyeL' ? -1 : 1;
      ctx.save(); ctx.scale(1, open);
      ctx.fillStyle = '#fffaf0'; ctx.strokeStyle = '#3f2415'; ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-42, 2); ctx.quadraticCurveTo(-18, -30, 24, -27);
      ctx.quadraticCurveTo(44, -16, 42, 4); ctx.quadraticCurveTo(18, 28, -18, 25);
      ctx.quadraticCurveTo(-38, 20, -42, 2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.save(); ctx.clip();
      ellipse(ctx, p.gazeX * 10, p.gazeY * 7, 24, 27, '#f59e0b');
      ellipse(ctx, p.gazeX * 10, p.gazeY * 7, 17, 23, '#d97706');
      ellipse(ctx, p.gazeX * 10, p.gazeY * 7, 4.5, 20, '#160b04');
      ellipse(ctx, p.gazeX * 10 - 8, p.gazeY * 7 - 10, 6, 8, 'rgba(255,255,255,.95)');
      ctx.restore();
      ctx.strokeStyle = '#160b04'; ctx.lineWidth = 8;
      ctx.beginPath(); ctx.moveTo(-44, 0);
      ctx.quadraticCurveTo(-12, -34, 34, -24);
      ctx.lineTo(52, -34); ctx.stroke();
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(sideE * 34, 16);
      ctx.quadraticCurveTo(sideE * 12, 28, -sideE * 24, 24); ctx.stroke();
      ctx.restore();
      if (blink > 0.55) {
        ctx.strokeStyle = '#3f2415'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(-40, 4); ctx.quadraticCurveTo(0, 16, 40, 4); ctx.stroke();
      }
    } else if (id === 'browL' || id === 'browR') {
      var sideB = id === 'browL' ? -1 : 1;
      ctx.translate(0, -p.brow * 7);
      ctx.rotate(sideB * p.brow * -0.10);
      ctx.strokeStyle = '#6b5a4e'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(-42, 6);
      ctx.quadraticCurveTo(-6, -12, 42, -2); ctx.stroke();
      ctx.strokeStyle = 'rgba(245,241,233,.8)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-38, 2); ctx.quadraticCurveTo(-4, -13, 38, -4); ctx.stroke();
    } else if (id === 'mouth') {
      var mw = 27 + p.smile * 24;
      var mh = 3 + p.mouthOpen * 30;
      ctx.fillStyle = '#7f1d2d'; ctx.strokeStyle = '#7c3f2a'; ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-mw, -4 - p.smile * 5);
      ctx.quadraticCurveTo(0, mh + 10, mw, -4 - p.smile * 5);
      ctx.quadraticCurveTo(0, mh * 0.25, -mw, -4 - p.smile * 5);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      if (p.mouthOpen > 0.18) {
        ellipse(ctx, 0, mh * 0.55 + 2, mw * 0.42, mh * 0.28, '#f08aa0');
        ctx.fillStyle = '#fff7ed';
        ctx.beginPath(); ctx.moveTo(mw * 0.42, 0); ctx.lineTo(mw * 0.58, 0);
        ctx.lineTo(mw * 0.50, 13); ctx.closePath(); ctx.fill();
      }
    } else if (id === 'hairFront') {
      ctx.fillStyle = '#f7f3ec'; ctx.strokeStyle = '#8b8378'; ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-168, 58);
      ctx.bezierCurveTo(-178, -72, -96, -142, 0, -146);
      ctx.bezierCurveTo(104, -142, 178, -66, 166, 62);
      ctx.lineTo(126, 10); ctx.lineTo(112, 92); ctx.lineTo(74, 18);
      ctx.lineTo(42, 76); ctx.lineTo(8, -6); ctx.lineTo(-28, 72);
      ctx.lineTo(-58, 8); ctx.lineTo(-94, 88); ctx.lineTo(-112, 2);
      ctx.lineTo(-140, 76);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      lizStrand(ctx, -140, 34, -154, 292, 27, '#f7f3ec');
      lizStrand(ctx, 140, 34, 154, 292, 27, '#f7f3ec');
      lizStrand(ctx, -104, 54, -116, 238, 20, '#efe9df');
      lizStrand(ctx, 104, 54, 116, 238, 20, '#efe9df');
      ctx.fillStyle = 'rgba(232,117,30,.88)';
      [[-158, 292], [158, 292], [-118, 238], [118, 238]].forEach(function (pt) {
        ctx.beginPath(); ctx.moveTo(pt[0] - 24, pt[1] - 72);
        ctx.lineTo(pt[0], pt[1]); ctx.lineTo(pt[0] + 24, pt[1] - 72);
        ctx.quadraticCurveTo(pt[0], pt[1] - 42, pt[0] - 24, pt[1] - 72);
        ctx.closePath(); ctx.fill();
      });
      ctx.strokeStyle = 'rgba(139,131,120,.55)'; ctx.lineWidth = 4;
      [-88, -42, 42, 88].forEach(function (sx) {
        ctx.beginPath(); ctx.moveTo(sx, -112);
        ctx.quadraticCurveTo(sx * 1.15, -38, sx * 0.9, 42); ctx.stroke();
      });
    } else if (id === 'accessory') {
      ctx.fillStyle = '#211d1c'; ctx.strokeStyle = '#000'; ctx.lineWidth = 4;
      ctx.save(); ctx.rotate(-0.35); ctx.fillRect(-34, -10, 68, 20); ctx.strokeRect(-34, -10, 68, 20);
      ctx.fillStyle = '#e8751e'; ctx.fillRect(-8, -10, 16, 20); ctx.restore();
      ellipse(ctx, 28, 28, 15, 15, null, '#f59e0b', 5);
    }
    ctx.restore();
  }
  // Lizandra PNG-based: recortes fiéis das folhas de exemplo (ui/lizandra_png.js).
  // rect das partes está nas coordenadas da folha do busto; o modelo é
  // mapeado para o palco e os grupos cabeça/raiz se movem com os parâmetros.
  var LIZ_MODEL = { scale: 0.605, ox: 105, oy: -8 };
  var LIZ_HEAD_PARTS = {
    crest: 1, hairBack: 1, face: 1, eyeL: 1, eyeR: 1,
    browL: 1, browR: 1, mouth: 1, hairFront: 1
  };
  function lizRect(def) {
    var r = def.rect, m = LIZ_MODEL;
    return [m.ox + r[0] * m.scale, m.oy + r[1] * m.scale,
    r[2] * m.scale, r[3] * m.scale];
  }

  function lizSmooth(a, b, x) {
    var t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }
  // Expressões recortadas da folha do Fausto, ligadas aos parâmetros:
  // alegre, brava, triste, surpresa, entediada, envergonhada, beicinho
  // e piscadinha/língua entram por peso suave sobre o rosto base neutro.
  function lizandraExpressionWeights(params) {
    var p = normalizeParams(params);
    var blinkAvg = (p.blinkL + p.blinkR) / 2;
    var blinkMax = Math.max(p.blinkL, p.blinkR);
    var blinkMin = Math.min(p.blinkL, p.blinkR);
    var w = {
      exprHappy: lizSmooth(0.45, 0.8, p.smile) * lizSmooth(0.15, 0.45, p.mouthOpen),
      exprAngry: lizSmooth(0.35, 0.7, -p.brow) * lizSmooth(0.1, 0.4, p.mouthOpen),
      exprSad: lizSmooth(0.35, 0.7, p.brow) * (1 - lizSmooth(0.25, 0.55, p.smile)) *
        (1 - lizSmooth(0.45, 0.75, p.mouthOpen)),
      exprSurprised: lizSmooth(0.6, 0.9, p.mouthOpen) * lizSmooth(0.1, 0.45, p.brow),
      exprBored: lizSmooth(0.3, 0.55, blinkAvg) * (1 - lizSmooth(0.65, 0.9, blinkAvg)) *
        (1 - lizSmooth(0.3, 0.6, p.smile)),
      exprEmbarrassed: lizSmooth(0.25, 0.6, p.brow) * lizSmooth(0.15, 0.4, blinkAvg) *
        lizSmooth(0.1, 0.35, p.smile),
      exprPout: lizSmooth(0.0, 0.2, p.brow) * (1 - lizSmooth(0.45, 0.75, p.brow)) *
        (1 - lizSmooth(0.15, 0.4, p.smile)) * (1 - lizSmooth(0.2, 0.45, p.mouthOpen)) *
        lizSmooth(0.08, 0.3, Math.abs(p.gazeX) + Math.abs(p.gazeY)),
      exprWink: lizSmooth(0.55, 0.85, blinkMax) * (1 - lizSmooth(0.35, 0.6, blinkMin)) *
        lizSmooth(0.3, 0.65, p.smile)
    };
    w.exprHappy *= (1 - w.exprWink);
    w.exprSad *= (1 - w.exprEmbarrassed);
    w.exprBored *= (1 - w.exprEmbarrassed);
    w.exprEmbarrassed *= (1 - w.exprWink);
    var sum = 0;
    Object.keys(w).forEach(function (k) { sum += w[k]; });
    if (sum > 1) Object.keys(w).forEach(function (k) { w[k] /= sum; });
    return w;
  }
  var featherCache = new Map();
  // Patch de expressão com borda superior suavizada (feather): sem o
  // corte reto sobre a franja/testa. Cache por asset; sem canvas
  // offscreen (testes), devolve null e o desenho segue como antes.
  function featherTopImage(asset, onLoad) {
    if (!asset || !asset.src) return null;
    if (featherCache.has(asset.src)) return featherCache.get(asset.src);
    var img = partImage(asset.src, onLoad);
    if (!img || typeof document === 'undefined' || !document.createElement) {
      return null;
    }
    try {
      var c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      var g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      var grad = g.createLinearGradient(0, 0, 0, c.height);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.14, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,1)');
      g.fillStyle = grad;
      g.fillRect(0, 0, c.width, c.height);
      featherCache.set(asset.src, c);
      return c;
    } catch (e) { return null; }
  }
  function drawLizandraPngPart(ctx, id, p, physicsDeg, onLoad, fringeFront) {
    var assets = window.BtLizandraPng;
    if (!assets || !assets[id]) return false;
    var head = !!LIZ_HEAD_PARTS[id];
    ctx.save();
    if (head) {
      ctx.translate(320 + p.headX * 34, 285 + p.headY * 22);
      ctx.rotate(p.roll * 7 * Math.PI / 180);
      ctx.translate(-320, -285);
    } else {
      ctx.translate(320 + p.headX * 10, 520 + p.headY * 7);
      ctx.rotate(p.roll * 2 * Math.PI / 180);
      ctx.translate(-320, -520);
    }
    function drawSprite(asset, rect, alpha, scaleY, extraX, dx, dy, rotDeg, preImg) {
      var img = preImg || partImage(asset.src, onLoad);
      if (!img) return;
      ctx.save();
      ctx.globalAlpha = clamp(alpha == null ? 1 : alpha, 0, 1);
      var cx = rect[0] + rect[2] / 2 + (dx || 0);
      var cy = rect[1] + rect[3] / 2 + (dy || 0);
      ctx.translate(cx, cy);
      if (rotDeg) ctx.rotate(rotDeg * Math.PI / 180);
      ctx.scale(extraX || 1, scaleY == null ? 1 : scaleY);
      ctx.drawImage(img, -rect[2] / 2, -rect[3] / 2, rect[2], rect[3]);
      ctx.restore();
    }
    var phys = (physicsDeg || 0) * (id === 'hairFront' || id === 'crest' ? 0.25 : 0.6);
    if (id === 'torso') phys = 0;
    var exprW = lizandraExpressionWeights(p);
    // Expressão dominante troca de uma vez (sem crossfade/ghosting):
    // patch em alpha cheio e olhos/sobrancelhas/boca base escondidos.
    var exprName = null, exprMax = 0;
    Object.keys(exprW).forEach(function (k) {
      if (exprW[k] > exprMax) { exprMax = exprW[k]; exprName = k; }
    });
    var exprOn = exprMax > 0.35 ? exprName : null;
    var baseAlpha = exprOn ? 0 : 1;
    if (id === 'tail') {
      drawSprite(assets.tail, [442, 258, 82, 362], 1, 1, 1, 0, 0, 9 + phys);
    } else if (id === 'eyeL' || id === 'eyeR') {
      var blink = id === 'eyeL' ? p.blinkL : p.blinkR;
      var rect = lizRect(assets[id]);
      var closed = assets[id === 'eyeL' ? 'eyeClosedL' : 'eyeClosedR'];
      // Piscar troca olho aberto<->fechado sem esmaecer nem achatar.
      if (closed && blink > 0.5) {
        drawSprite(closed, [rect[0] + 4, rect[1] + rect[3] * 0.30,
        rect[2] - 8, rect[3] * 0.42], baseAlpha, 1, 1, 0, 0, 0);
      } else {
        drawSprite(assets[id], rect, baseAlpha, 1, 1,
          p.gazeX * 6, p.gazeY * 4, phys);
      }
    } else if (id === 'browL' || id === 'browR') {
      drawSprite(assets[id], lizRect(assets[id]), baseAlpha, 1, 1, 0,
        -p.brow * 6, (id === 'browL' ? 1 : -1) * p.brow * 4);
    } else if (id === 'mouth') {
      var mrect = lizRect(assets.mouth);
      if (exprOn && assets[exprOn]) {
        drawSprite(assets[exprOn], lizRect({ rect: [151, 179, 386, 310] }),
          1, 1, 1, 0, 0, 0,
          fringeFront ? featherTopImage(assets[exprOn], onLoad) : null);
      } else if (assets.mouthOpen && p.mouthOpen > 0.35) {
        drawSprite(assets.mouthOpen,
          [mrect[0] - 6, mrect[1] - 4, mrect[2] + 12, mrect[3] + 16],
          1, 1, 1, 0, 2, 0);
      } else {
        drawSprite(assets.mouth, mrect, 1, 1, 1, 0, 0, 0);
      }
    } else if (id === 'bust') {
      // Bounce localizado: só a camada do busto translada (sem girar
      // pescoço/ombros, que ficam no torso estático reconstruído).
      drawSprite(assets.bust, lizRect(assets.bust), 1, 1, 1, 0,
        clamp(-phys * 1.6, -9, 9), phys * 0.15);
    } else {
      drawSprite(assets[id], lizRect(assets[id]), 1, 1, 1, 0, 0, phys);
    }
    ctx.restore();
    return true;
  }

  function drawExamplePart(ctx, id, x, y, p, example) {
    if (normalizeExample(example) === 'lagartixa') drawGeckoPart(ctx, id, x, y, p);
    else drawLizandraPart(ctx, id, x, y, p);
  }

  function drawImportedPart(ctx, def, bone, x, y, p, onLoad) {
    var part = bone && bone.part;
    if (!part || !part.dataUrl || part.visible === false) return false;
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
    ctx.rotate(clampRotation(part.rotOffset) * Math.PI / 180);
    ctx.scale(extraX * partScale * (part.flipH ? -1 : 1), scaleY * partScale);
    ctx.drawImage(img, sx, sy, sw, sh, -bw * clamp(part.anchorX == null ? 0.5 : part.anchorX, 0, 1), -bh * clamp(part.anchorY == null ? 0.5 : part.anchorY, 0, 1), bw, bh);
    ctx.restore();
    return true;
  }


  function drawImagePartBox(ctx, part, cx, cy, bw, bh, alpha, rotDeg, scaleY, onLoad) {
    if (!part || part.visible === false) return false;
    var img = partImage(part.dataUrl, onLoad);
    if (!img) return true;
    var sx = 0, sy = 0, sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
    if (Array.isArray(part.sourceRect) && part.sourceRect.length === 4) {
      sx = part.sourceRect[0] * sw; sy = part.sourceRect[1] * sh;
      sw *= part.sourceRect[2]; sh *= part.sourceRect[3];
    }
    ctx.save();
    ctx.globalAlpha = clamp(alpha == null ? 1 : alpha, 0, 1);
    ctx.translate(cx + clamp(part.offsetX == null ? 0 : part.offsetX, -640, 640), cy + clamp(part.offsetY == null ? 0 : part.offsetY, -640, 640));
    ctx.rotate(((rotDeg || 0) + clampRotation(part.rotOffset)) * Math.PI / 180);
    var sc = clamp(part.scale == null ? 1 : part.scale, 0.05, 4);
    ctx.scale(sc * (part.flipH ? -1 : 1), sc * (scaleY == null ? 1 : scaleY));
    ctx.drawImage(img, sx, sy, sw, sh,
      -bw * clamp(part.anchorX == null ? 0.5 : part.anchorX, 0, 1),
      -bh * clamp(part.anchorY == null ? 0.5 : part.anchorY, 0, 1), bw, bh);
    ctx.restore();
    return true;
  }
  function customPhysicsDeg(presetName, intensity, params, time, phase) {
    if (!presetName || presetName === 'off') return 0;
    var preset = (window.VidRig2D && window.VidRig2D.secondaryPhysicsPreset)
      ? window.VidRig2D.secondaryPhysicsPreset(presetName)
      : { stiffness: 42, gravity: 35, amplitude: 22 };
    var p = normalizeParams(params), t = Number(time) || 0;
    var amp = clamp(preset.amplitude, 0, 60) * clamp(intensity == null ? 1 : intensity, 0, 2.5);
    var drive = p.headX * 0.6 + p.roll * 0.55 + p.yaw * 0.35;
    var freq = 1.6 + clamp(preset.stiffness, 0, 100) / 28;
    return clamp(-drive * amp * 0.55 + Math.sin(t * freq + (phase || 0)) * amp * 0.18,
      -amp, amp);
  }
  function renderCustomMask(ctx, rig, p, model, opts, physics) {
    var layerOpts = sanitizeLayerOptions(
      (opts && opts.config && opts.config.layerOptions) || rig.layerOptions);
    var orderIds = layerOrder(layerOpts);
    var time = opts && opts.time;
    var byId = {};
    (rig.bones || []).forEach(function (b) { byId[b.id] = b; });
    if (!model.views.front) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56,189,248,.9)'; ctx.setLineDash([8, 6]); ctx.lineWidth = 3;
      ctx.strokeRect(150, 70, 340, 500);
      ctx.setLineDash([]); ctx.fillStyle = '#38bdf8';
      ctx.font = '700 24px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('Modelo próprio', 320, 285);
      ctx.font = '18px sans-serif';
      ctx.fillText('Envie a imagem frontal de busto', 320, 320);
      ctx.restore();
    } else if (model.baseVisible) {
      var weights = pseudo3dWeights(p, model.views);
      VIEW_DEFS.forEach(function (view) {
        var imgPart = model.views[view.id];
        var alpha = weights[view.id] * model.baseOpacity;
        if (!imgPart || alpha <= 0.01) return;
        var aspect = clamp((imgPart.w || 1) / Math.max(1, imgPart.h || 1), 0.25, 2.5);
        var bh = 590, bw = Math.min(560, bh * aspect);
        if (bw >= 560) bh = bw / aspect;
        ctx.save();
        ctx.translate(320 + p.headX * 20 + p.yaw * 16, 330 + p.headY * 14 + p.pitch * 10);
        ctx.rotate(p.roll * 4 * Math.PI / 180);
        ctx.transform(1 - Math.abs(p.yaw) * 0.08, p.pitch * 0.018,
          -p.yaw * 0.055, 1 - Math.abs(p.pitch) * 0.035, 0, 0);
        ctx.translate(-320, -330);
        drawImagePartBox(ctx, imgPart, 320, 330, bw, bh, alpha, 0, 1, opts && opts.onAssetLoad);
        ctx.restore();
      });
    }
    // Âncoras neutras + movimento em grupo (cabeça/corpo), como na
    // Lizandra padrão: as camadas andam juntas e não se descolam.
    var anchors = worldAnchors(rig, {});
    function groupShift(parent) {
      return parent === 'head'
        ? { x: p.headX * 34 + p.yaw * 14, y: p.headY * 22 + p.pitch * 10, rot: p.roll * 7 }
        : { x: p.headX * 10 + p.yaw * 5, y: p.headY * 7 + p.pitch * 3, rot: p.roll * 2 };
    }
    var defs = PART_DEFS.slice().sort(function (a, b) {
      var za = (model.partSettings[a.id] && model.partSettings[a.id].z) ||
        (byId[a.id] && byId[a.id].part && byId[a.id].part.z) || 0;
      var zb = (model.partSettings[b.id] && model.partSettings[b.id].z) ||
        (byId[b.id] && byId[b.id].part && byId[b.id].part.z) || 0;
      return (za - zb) || (orderIds.indexOf(a.id) - orderIds.indexOf(b.id));
    });
    var ew = expressionWeights(p);
    // Expressão dominante troca de uma vez (sem crossfade/ghosting):
    // componente em alpha cheio, parte base escondida.
    var exprOn = null, exprMax = 0;
    var forcedMood = opts && opts.activeMoodId;
    if (forcedMood && forcedMood !== 'neutral' && model.expressions[forcedMood]) {
      exprOn = forcedMood;
      exprMax = 1;
    } else {
      Object.keys(model.expressions || {}).forEach(function (eid) {
        if (eid === 'mouthOpen' || eid === 'mouthClosed' || eid === 'neutral') return;
        var wVal = ew[eid] || 0;
        if (model.expressions[eid] && wVal > exprMax) {
          exprMax = wVal; exprOn = eid;
        }
      });
    }
    if (exprMax <= 0.35) {
      exprOn = null;
      // Boca aberta/fechada é fallback de componente, não expressão cheia.
      if (model.expressions.mouthOpen && p.mouthOpen > 0.35) exprOn = 'mouthOpen';
      else if (model.expressions.mouthClosed && p.mouthOpen <= 0.1) exprOn = 'mouthClosed';
    }
    var compAlpha = { eyeL: 0, eyeR: 0, browL: 0, browR: 0, mouth: 0 };
    if (exprOn && model.expressions[exprOn].components) {
      var comps = model.expressions[exprOn].components;
      if (comps.eyeL) compAlpha.eyeL = 1;
      if (comps.eyeR) compAlpha.eyeR = 1;
      if (comps.brows) { compAlpha.browL = 1; compAlpha.browR = 1; }
      if (comps.mouth) compAlpha.mouth = 1;
    }
    function drawDef(def) {
      var bone = byId[def.id], wb = anchors.world[def.id];
      if (!bone || !bone.part || !wb) return;
      if (def.id === 'tail' && !model.tailEnabled) return;
      var setting = model.partSettings[def.id] || {};
      if (setting.visible === false) return;
      var part = Object.assign({}, bone.part, setting);
      var shift = groupShift(def.parent);
      var x = wb.x2 + def.offset[0] + shift.x;
      var y = wb.y2 + def.offset[1] + shift.y;
      // Física atenuada por parte (como na padrão); torso estático.
      var physFactor = def.id === 'torso' ? 0
        : (def.id === 'hairFront' || def.id === 'crest' ? 0.25 : 0.6);
      var rot = (physics[def.id] || 0) * physFactor + shift.rot;
      var physSlot = PHYSICS_SLOTS[def.id];
      if (physSlot) {
        // Preset/intensidade escolhidos no criador (off desliga).
        rot = shift.rot + customPhysicsDeg(model.physics[physSlot.preset],
          model.physics[physSlot.intensity], p, time, physSlot.phase) * 0.6;
      }
      if (def.id === 'earL' || def.id === 'earR') {
        var side = def.id === 'earL' ? -1 : 1;
        if (model.ears.position === 'side') { x += side * 28; y += 72; }
        if (model.ears.position === 'low') { x += side * 8; y += 150; }
        rot += earTwitch(time, side, model.ears.idle, model.ears.intensity);
      }
      if (def.id === 'bust') {
        // Bounce localizado: translada a camada do busto, sem girar
        // pescoço/ombros (torso estático).
        var bounce = customPhysicsDeg(model.physics.bustPreset,
          model.physics.bustIntensity, p, time, 2.4);
        y += clamp(-bounce * 0.9, -12, 12);
        rot = shift.rot + bounce * 0.12;
      }
      var scaleY = 1;
      if (def.id === 'mouth') scaleY = 0.38 + p.mouthOpen * 0.85;
      var gazeX = (def.id === 'eyeL' || def.id === 'eyeR') ? p.gazeX * 7 : 0;
      var gazeY = (def.id === 'eyeL' || def.id === 'eyeR') ? p.gazeY * 4 : 0;
      // Piscar: troca para eyeClosed se houver; sem squash/esmaecer.
      var blink = def.id === 'eyeL' ? p.blinkL : p.blinkR;
      var closedPart = (def.id === 'eyeL' || def.id === 'eyeR') &&
        model.eyeClosed && model.eyeClosed[def.id];
      if ((def.id === 'eyeL' || def.id === 'eyeR') && blink > 0.5 &&
        !compAlpha[def.id] && closedPart) {
        drawImagePartBox(ctx, Object.assign({}, closedPart, setting),
          x, y, def.box[0], def.box[1], 1, rot, 1,
          opts && opts.onAssetLoad);
        return;
      }
      // Sem imagem de olho fechado, o aberto fica como está: nada de
      // achatar/esmaecer (adicione eyeClosed no criador para piscar).
      drawImagePartBox(ctx, part, x + gazeX, y + gazeY, def.box[0], def.box[1],
        1 - (compAlpha[def.id] || 0), rot, scaleY,
        opts && opts.onAssetLoad);
      if (opts && opts.showGuides) {
        ctx.save(); ctx.strokeStyle = 'rgba(56,189,248,.85)';
        ctx.setLineDash([5, 4]); ctx.strokeRect(x - def.box[0] / 2, y - def.box[1] / 2,
          def.box[0], def.box[1]); ctx.restore();
      }
    }
    var frontIds = ['handL', 'handR'];
    if (layerOpts.tailFront) frontIds.push('tail');
    defs.filter(function (d) {
      return frontIds.indexOf(d.id) < 0 &&
        !(layerOpts.fringeFront && d.id === 'hairFront');
    }).forEach(drawDef);
    EXPRESSION_DEFS.forEach(function (expr) {
      var e = model.expressions[expr.id];
      if (!e || expr.id !== exprOn) return;
      var alpha = 1;
      // Legado (expressão antiga só com imagem do rosto/boca): desenha como
      // antes, em overlay grande, para arquivo antigo abrir igual.
      if (e.legacy) {
        drawImagePartBox(ctx, e.legacy, 320 + p.headX * 34 + p.yaw * 18,
          285 + p.headY * 22 + p.pitch * 12,
          360, 300, alpha, p.roll * 7, 1, opts && opts.onAssetLoad);
      }
      if (!e.components) return;
      // Componentes ancorados nas mesmas âncoras das partes base; piscar e
      // olhar continuam por cima dos olhos da expressão.
      var slots = [
        ['eyeL', 'eyeL', 1, p.gazeX * 7, p.gazeY * 4],
        ['eyeR', 'eyeR', 1, p.gazeX * 7, p.gazeY * 4],
        ['brows', null, 1, 0, -p.brow * 4],
        ['mouth', 'mouth', 1, 0, 0]
      ];
      slots.forEach(function (slot) {
        var img = e.components[slot[0]];
        if (!img) return;
        var def = PART_DEFS.find(function (d) { return d.id === (slot[1] || 'browL'); });
        var wb = anchors.world[def.id];
        if (!wb) return;
        var bw = slot[0] === 'brows' ? 230 : def.box[0];
        var bh = slot[0] === 'brows' ? 44 : def.box[1];
        var shift = groupShift('head');
        var cx = slot[0] === 'brows' ? 320 + shift.x
          : wb.x2 + def.offset[0] + shift.x;
        var cy = wb.y2 + def.offset[1] + shift.y;
        drawImagePartBox(ctx, img, cx + slot[3], cy + slot[4], bw, bh,
          alpha, shift.rot, slot[2], opts && opts.onAssetLoad);
      });
    });
    model.items.slice().sort(function (a, b) { return (a.z || 0) - (b.z || 0); })
      .forEach(function (item) {
        var x = item.x, y = item.y, rot = 0;
        if (item.behavior === 'head') {
          x += p.headX * 34 + p.yaw * 16; y += p.headY * 22 + p.pitch * 10;
          rot += p.roll * 7;
        } else if (item.behavior === 'body') {
          x += p.headX * 10; y += p.headY * 7; rot += p.roll * 2;
        } else if (item.behavior === 'physics') {
          rot += customPhysicsDeg('cartoon', item.intensity, p, time, item.x * 0.01) * 0.6;
          x += p.headX * 18; y += p.headY * 10;
        } else if (item.behavior === 'idle') {
          rot += Math.sin((Number(time) || 0) * 1.7 + item.x * 0.01) * 5 * item.intensity;
          y += Math.sin((Number(time) || 0) * 2.1 + item.y * 0.01) * 4 * item.intensity;
        } else if (item.behavior === 'twitch') {
          rot += earTwitch(time, item.x < 320 ? -1 : 1, 'cat', item.intensity);
        } else if (item.behavior === 'gaze') {
          x += p.gazeX * 18 * item.intensity; y += p.gazeY * 12 * item.intensity;
        } else if (item.behavior === 'mouth') {
          y += p.mouthOpen * 16 * item.intensity; rot += p.smile * 5;
        }
        var aspect = clamp((item.w || 1) / Math.max(1, item.h || 1), 0.1, 5);
        drawImagePartBox(ctx, item, x, y, 150 * Math.min(1, aspect),
          150 / Math.max(1, aspect), 1, rot, 1, opts && opts.onAssetLoad);
      });
    // Mãos/antebraços (e cauda, se à frente) sobre o corpo; franja por
    // último quando fringeFront, à frente de rosto/cabeça/expressão/itens.
    defs.filter(function (d) { return frontIds.indexOf(d.id) >= 0; })
      .forEach(drawDef);
    if (layerOpts.fringeFront) {
      defs.filter(function (d) { return d.id === 'hairFront'; }).forEach(drawDef);
    }
  }

  function renderMask(ctx, rig, params, width, height, opts) {
    if (!ctx || !rig) return;
    var p = normalizeParams(params);
    var w = width || STAGE, h = height || STAGE;
    ctx.clearRect(0, 0, w, h);
    var scale = Math.min(w, h) / STAGE * 0.94; // margem p/ roll/headY não cortarem no OBS
    var charRot = sanitizeLayerOptions(
      (opts && opts.config && opts.config.layerOptions) ||
      rig.layerOptions).characterRotation;
    if (charRot) {
      // Encaixa o quadro girado sem distorcer nem cortar os cantos.
      var rad = Math.abs(charRot) * Math.PI / 180;
      scale *= 1 / (Math.abs(Math.cos(rad)) + Math.abs(Math.sin(rad)));
    }
    ctx.save();
    ctx.translate(w / 2, h / 2);
    if (charRot) ctx.rotate(charRot * Math.PI / 180);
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
    var example = normalizeExample((opts && opts.example) || rig.example);
    var physics = (opts && opts.physics === false)
      ? {} : secondaryPhysicsOffsets(p, opts && opts.time);
    var cfgModel = (opts && opts.config && opts.config.model) || rig.model;
    if (example === 'custom' && cfgModel) {
      renderCustomMask(ctx, rig, p, sanitizeCustomModel(cfgModel), opts, physics);
      ctx.restore();
      return;
    }
    var layerOpts = sanitizeLayerOptions(
      (opts && opts.config && opts.config.layerOptions) || rig.layerOptions);
    layerOrder(layerOpts).forEach(function (defId) {
      var def = PART_DEFS.find(function (d) { return d.id === defId; });
      var wb = anchors.world[def.id];
      if (!wb) return;
      // Slots novos sem imagem importada não desenham nada no exemplo.
      if ((def.id === 'backAccessory' || def.id === 'handL' ||
        def.id === 'handR') && !(byId[def.id] && byId[def.id].part)) return;
      var x = wb.x2 + def.offset[0];
      var y = wb.y2 + def.offset[1];
      if (def.id === 'eyeL' || def.id === 'eyeR') x += p.yaw * 13;
      if (def.id === 'mouth') x += p.yaw * 18;
      if (def.id === 'hairFront' || def.id === 'accessory' || def.id === 'crest') x += p.yaw * 7;
      y += p.pitch * (def.id === 'mouth' ? 13 : 8);
      ctx.save();
      var pngPart = example === 'lizandra' && window.BtLizandraPng &&
        !(byId[def.id] && byId[def.id].part);
      if (physics[def.id] && !pngPart) {
        ctx.translate(wb.x2, wb.y2);
        ctx.rotate(physics[def.id] * Math.PI / 180);
        ctx.translate(-wb.x2, -wb.y2);
      }
      if (!drawImportedPart(ctx, def, byId[def.id], x, y, p, opts && opts.onAssetLoad)) {
        if (example !== 'lizandra' ||
          !drawLizandraPngPart(ctx, def.id, p, physics[def.id], opts && opts.onAssetLoad,
            layerOpts.fringeFront)) {
          drawExamplePart(ctx, def.id, x, y, p, example);
        }
      }
      ctx.restore();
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


  function sanitizeImagePart(part) {
    if (!part || typeof part !== 'object' || typeof part.dataUrl !== 'string') return null;
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(part.dataUrl)) return null;
    if (part.dataUrl.length > 6 * 1024 * 1024) return null;
    var clean = {
      dataUrl: part.dataUrl,
      w: clamp(part.w, 1, 4096), h: clamp(part.h, 1, 4096),
      scale: clamp(part.scale == null ? 1 : part.scale, 0.05, 4),
      offsetX: clamp(part.offsetX == null ? 0 : part.offsetX, -640, 640),
      offsetY: clamp(part.offsetY == null ? 0 : part.offsetY, -640, 640),
      rotOffset: clampRotation(part.rotOffset),
      flipH: !!part.flipH, visible: part.visible !== false,
      z: clamp(part.z == null ? 0 : part.z, -50, 100),
      anchorX: clamp(part.anchorX == null ? 0.5 : part.anchorX, 0, 1),
      anchorY: clamp(part.anchorY == null ? 0.5 : part.anchorY, 0, 1)
    };
    if (Array.isArray(part.sourceRect) && part.sourceRect.length === 4) {
      var rect = part.sourceRect.map(function (v) { return clamp(v, 0, 1); });
      rect[2] = Math.min(rect[2], 1 - rect[0]);
      rect[3] = Math.min(rect[3], 1 - rect[1]);
      if (rect[2] > 0 && rect[3] > 0) clean.sourceRect = rect;
    }
    return clean;
  }
  function sanitizeExpression(input) {
    if (!input || typeof input !== 'object') return null;
    var out = { components: {} };
    if (typeof input.label === 'string' && input.label.trim()) out.label = input.label.trim().slice(0, 60);
    var legacy = sanitizeImagePart(input.legacy || input);
    // Formato antigo: a própria imagem (rosto/boca) vira legado preservado.
    if (legacy && !input.components) out.legacy = legacy;
    else if (input.legacy && legacy) out.legacy = legacy;
    if (input.components && typeof input.components === 'object') {
      EXPRESSION_COMPONENTS.forEach(function (comp) {
        var img = sanitizeImagePart(input.components[comp.id]);
        if (img) out.components[comp.id] = img;
      });
    }
    if (!out.legacy && !Object.keys(out.components).length) return null;
    return out;
  }
  function createCustomModel(name) {
    return {
      kind: 'custom',
      id: 'vtuber-' + Date.now().toString(36) + '-' +
        Math.floor(Math.random() * 1e6).toString(36),
      name: String(name || 'Minha VTuber').slice(0, 80),
      views: { front: null, left: null, right: null, up: null, down: null },
      baseVisible: true, baseOpacity: 1,
      expressions: {}, partSettings: {}, eyeClosed: { eyeL: null, eyeR: null },
      ears: { position: 'top', idle: 'off', intensity: 0.6 },
      tailEnabled: true, aiStyle: '',
      physics: {
        bustPreset: 'discreto', bustIntensity: 1,
        tailPreset: 'cartoon', tailIntensity: 1,
        accessoryPreset: 'cartoon', accessoryIntensity: 1,
        backAccessoryPreset: 'cartoon', backAccessoryIntensity: 1,
        handLPreset: 'discreto', handLIntensity: 1,
        handRPreset: 'discreto', handRIntensity: 1
      },
      items: []
    };
  }
  function sanitizeCustomModel(input) {
    if (!input || typeof input !== 'object') return null;
    var model = createCustomModel(input.name);
    if (input.id) {
      model.id = String(input.id).replace(/[^\w-]/g, '').slice(0, 64) || model.id;
    }
    if (input.views && typeof input.views === 'object') {
      VIEW_DEFS.forEach(function (v) {
        model.views[v.id] = sanitizeImagePart(input.views[v.id]);
      });
    }
    if (input.eyeClosed && typeof input.eyeClosed === 'object') {
      model.eyeClosed.eyeL = sanitizeImagePart(input.eyeClosed.eyeL);
      model.eyeClosed.eyeR = sanitizeImagePart(input.eyeClosed.eyeR);
    }
    model.baseVisible = input.baseVisible !== false;
    model.baseOpacity = clamp(input.baseOpacity == null ? 1 : input.baseOpacity, 0, 1);
    if (input.expressions && typeof input.expressions === 'object') {
      Object.keys(input.expressions).forEach(function (eid) {
        if (!eid) return;
        var expr = sanitizeExpression(input.expressions[eid]);
        if (expr) model.expressions[eid] = expr;
      });
    }
    if (input.partSettings && typeof input.partSettings === 'object') {
      PART_DEFS.forEach(function (def) {
        var st = input.partSettings[def.id];
        if (!st || typeof st !== 'object') return;
        model.partSettings[def.id] = {
          visible: st.visible !== false, z: clamp(st.z, -50, 100),
          offsetX: clamp(st.offsetX, -640, 640), offsetY: clamp(st.offsetY, -640, 640),
          scale: clamp(st.scale == null ? 1 : st.scale, 0.05, 4),
          rotOffset: clampRotation(st.rotOffset),
          anchorX: clamp(st.anchorX == null ? 0.5 : st.anchorX, 0, 1),
          anchorY: clamp(st.anchorY == null ? 0.5 : st.anchorY, 0, 1)
        };
      });
    }
    var ears = input.ears || {};
    model.ears.position = ['top', 'side', 'low'].indexOf(ears.position) >= 0 ? ears.position : 'top';
    model.ears.idle = ['off', 'dog', 'cat', 'horse'].indexOf(ears.idle) >= 0 ? ears.idle : 'off';
    model.ears.intensity = clamp(ears.intensity == null ? 0.6 : ears.intensity, 0, 2);
    model.tailEnabled = input.tailEnabled !== false;
    model.aiStyle = String(input.aiStyle || '').slice(0, 240);
    var phys = input.physics || {};
    model.physics.bustPreset = ['off', 'discreto', 'cartoon', 'exagerado'].indexOf(phys.bustPreset) >= 0
      ? phys.bustPreset : 'discreto';
    model.physics.bustIntensity = clamp(phys.bustIntensity == null ? 1 : phys.bustIntensity, 0, 2.5);
    Object.keys(PHYSICS_SLOTS).forEach(function (slotId) {
      var slot = PHYSICS_SLOTS[slotId];
      model.physics[slot.preset] =
        PHYSICS_PRESETS.indexOf(phys[slot.preset]) >= 0
          ? phys[slot.preset] : slot.def;
      model.physics[slot.intensity] =
        clamp(phys[slot.intensity] == null ? 1 : phys[slot.intensity], 0, 2.5);
    });
    if (Array.isArray(input.items)) {
      input.items.slice(0, 24).forEach(function (item, idx) {
        if (!item || typeof item !== 'object') return;
        var img = sanitizeImagePart(item);
        if (!img) return;
        img.id = String(item.id || ('item-' + (idx + 1))).replace(/[^\w-]/g, '').slice(0, 48) || ('item-' + (idx + 1));
        img.name = String(item.name || 'Item ' + (idx + 1)).slice(0, 80);
        img.x = clamp(item.x == null ? 320 : item.x, -200, 840);
        img.y = clamp(item.y == null ? 300 : item.y, -200, 840);
        img.behavior = ITEM_BEHAVIORS.indexOf(item.behavior) >= 0 ? item.behavior : 'head';
        img.kind = ['earring', 'necklace', 'custom'].indexOf(item.kind) >= 0 ? item.kind : 'custom';
        img.intensity = clamp(item.intensity == null ? 1 : item.intensity, 0, 2.5);
        model.items.push(img);
      });
    }
    return model;
  }
  function pseudo3dWeights(params, views) {
    var p = normalizeParams(params), v = views || {};
    var side = Math.min(0.88, Math.abs(p.yaw) * 0.95);
    var vert = Math.min(0.88, Math.abs(p.pitch) * 0.95);
    var w = { front: 1, left: 0, right: 0, up: 0, down: 0 };
    if (p.yaw < 0 && v.left) w.left = side;
    if (p.yaw > 0 && v.right) w.right = side;
    if (p.pitch < 0 && v.up) w.up = vert;
    if (p.pitch > 0 && v.down) w.down = vert;
    w.front = Math.max(0.08, 1 - Math.max(w.left, w.right, w.up, w.down));
    return w;
  }
  function expressionWeights(params) {
    var p = normalizeParams(params);
    var blinkAvg = (p.blinkL + p.blinkR) / 2;
    var blinkMax = Math.max(p.blinkL, p.blinkR), blinkMin = Math.min(p.blinkL, p.blinkR);
    var w = {
      neutral: 0,
      happy: lizSmooth(0.45, 0.8, p.smile) * lizSmooth(0.15, 0.45, p.mouthOpen),
      angry: lizSmooth(0.35, 0.7, -p.brow) * lizSmooth(0.1, 0.4, p.mouthOpen),
      sad: lizSmooth(0.35, 0.7, p.brow) * (1 - lizSmooth(0.25, 0.55, p.smile)) *
        (1 - lizSmooth(0.45, 0.75, p.mouthOpen)),
      surprised: lizSmooth(0.6, 0.9, p.mouthOpen) * lizSmooth(0.1, 0.45, p.brow),
      bored: lizSmooth(0.3, 0.55, blinkAvg) * (1 - lizSmooth(0.65, 0.9, blinkAvg)) *
        (1 - lizSmooth(0.3, 0.6, p.smile)),
      embarrassed: lizSmooth(0.25, 0.6, p.brow) * lizSmooth(0.15, 0.4, blinkAvg) *
        lizSmooth(0.1, 0.35, p.smile),
      pout: lizSmooth(0.0, 0.2, p.brow) * (1 - lizSmooth(0.45, 0.75, p.brow)) *
        (1 - lizSmooth(0.15, 0.4, p.smile)) * (1 - lizSmooth(0.2, 0.45, p.mouthOpen)) *
        lizSmooth(0.08, 0.3, Math.abs(p.gazeX) + Math.abs(p.gazeY)),
      wink: lizSmooth(0.55, 0.85, blinkMax) * (1 - lizSmooth(0.35, 0.6, blinkMin)) *
        lizSmooth(0.3, 0.65, p.smile),
      mouthClosed: 1 - lizSmooth(0.08, 0.3, p.mouthOpen),
      mouthOpen: lizSmooth(0.25, 0.7, p.mouthOpen)
    };
    w.happy *= (1 - w.wink);
    w.sad *= (1 - w.embarrassed);
    w.bored *= (1 - w.embarrassed);
    w.embarrassed *= (1 - w.wink);
    var sum = Object.keys(w).reduce(function (a, k) { return a + w[k]; }, 0);
    if (sum > 1) Object.keys(w).forEach(function (k) { w[k] /= sum; });
    return w;
  }
  function earTwitch(timeSeconds, side, mode, intensity) {
    if (!mode || mode === 'off') return 0;
    var t = Number(timeSeconds); if (!isFinite(t)) t = 0;
    var period = mode === 'cat' ? 3.7 : (mode === 'horse' ? 5.3 : 4.6);
    var cycle = Math.floor((t + (side < 0 ? 0 : period * 0.43)) / period);
    var hash = Math.abs(Math.sin(cycle * 127.1 + side * 31.7) * 43758.5453) % 1;
    if (hash < 0.42) return 0;
    var phase = ((t + (side < 0 ? 0 : period * 0.43)) % period) / 0.42;
    if (phase > 1) return 0;
    return Math.sin(phase * Math.PI * 3) * (1 - phase) *
      14 * clamp(intensity == null ? 0.6 : intensity, 0, 2) * side;
  }

  function sanitizeConfig(input) {
    var cfg = {
      format: 'biazzitech-mask', version: 1, template: 'vtuber-mask-v1',
      example: 'lizandra',
      sensitivity: 1, smoothing: 0.55, mirror: true, showGuides: false,
      neutral: defaultParams(), parts: {}, model: null,
      layerOptions: sanitizeLayerOptions(null)
    };
    if (!input || typeof input !== 'object') return cfg;
    cfg.example = normalizeExample(input.example, true);
    cfg.model = sanitizeCustomModel(input.model);
    if (cfg.model || input.version === 2) {
      cfg.version = 2; cfg.template = 'vtuber-mask-v2';
    }
    cfg.sensitivity = clamp(input.sensitivity == null ? 1 : input.sensitivity, 0.25, 2.5);
    cfg.smoothing = clamp(input.smoothing == null ? 0.55 : input.smoothing, 0, 0.95);
    cfg.mirror = input.mirror !== false;
    cfg.showGuides = !!input.showGuides;
    cfg.neutral = normalizeParams(input.neutral);
    cfg.layerOptions = sanitizeLayerOptions(input.layerOptions);
    var valid = {};
    PART_DEFS.forEach(function (p) { valid[p.id] = true; });
    if (input.parts && typeof input.parts === 'object') {
      Object.keys(input.parts).forEach(function (id) {
        if (!valid[id]) return;
        var clean = sanitizeImagePart(input.parts[id]);
        if (clean) cfg.parts[id] = clean;
      });
    }
    return cfg;
  }

  function applyConfigToRig(rig, cfg) {
    var clean = sanitizeConfig(cfg);
    rig.example = clean.example;
    rig.layerOptions = clean.layerOptions;
    rig.model = clean.model;
    (rig.bones || []).forEach(function (bone) {
      bone.part = clean.parts[bone.id] ? Object.assign({}, clean.parts[bone.id]) : null;
    });
    return clean;
  }

  function configFromRig(rig, cfg) {
    var clean = sanitizeConfig(cfg);
    clean.example = normalizeExample(rig.example || clean.example);
    if (rig.model) clean.model = sanitizeCustomModel(rig.model);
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
    channel: null,
    wizard: { open: false, guided: true, step: 0, maxStep: 0, itemId: null },
    cameraPipOn: false,
    cameraPipHidden: false,
    aiDraft: null
  };
  try {
    var saved = localStorage.getItem(STORAGE_KEY);
    if (saved) state.config = applyConfigToRig(state.rig, JSON.parse(saved));
  } catch (e) { /* localStorage indisponível: mockup segue em memória */ }

  function $(id) { return document.getElementById(id); }
  function setStatus(msg) {
    var el = $('vtuber-status');
    if (el) el.textContent = msg;
    var wiz = $('vtuber-wizard-status');
    if (wiz) wiz.textContent = msg;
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
    ['vtuber-canvas', 'vtuber-wizard-canvas'].forEach(function (id) {
      var canvas = $(id);
      if (!canvas || (id === 'vtuber-wizard-canvas' && !state.wizard.open)) return;
      renderMask(canvas.getContext('2d'), state.rig, state.current,
        canvas.width, canvas.height, {
        showGuides: state.config.showGuides,
        example: state.config.example, config: state.config,
        activeMoodId: state.activeMoodId || null,
        time: (window.performance && performance.now ? performance.now() : Date.now()) / 1000,
        onAssetLoad: function () { drawModal(); }
      });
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
    } catch (e) { }
    if (window.fetch && /^https?:$/.test(location.protocol)) {
      fetch('/api/vtuber/state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(function () { });
    }
  }

  // Biblioteca local de VTubers do usuário. Lizandra/Lagartixa são padrão
  // protegidas: nunca entram na biblioteca nem podem ser excluídas.
  function isProtectedModel(id) { return PROTECTED_MODELS.indexOf(id) >= 0; }
  function loadLibrary() {
    try {
      var raw = localStorage.getItem(LIBRARY_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter(function (e) {
        return e && e.id && !isProtectedModel(e.id) && e.config;
      }) : [];
    } catch (e) { return []; }
  }
  function storeLibrary(list) {
    try {
      var json = JSON.stringify(list);
      if (json.length < 2500000) { localStorage.setItem(LIBRARY_KEY, json); return true; }
    } catch (e) { }
    return false;
  }
  function upsertLibrary(cfg) {
    if (!cfg || cfg.example !== 'custom' || !cfg.model) return;
    if (!cfg.model.views.front && !Object.keys(cfg.parts || {}).length) return;
    var list = loadLibrary().filter(function (e) { return e.id !== cfg.model.id; });
    list.push({
      id: cfg.model.id, name: cfg.model.name,
      updatedAt: Date.now(), config: cfg
    });
    storeLibrary(list);
  }
  function deleteLibraryEntry(list, id) {
    if (isProtectedModel(id)) return list.slice();
    return list.filter(function (e) { return e.id !== id; });
  }
  function refreshLibrary() {
    var box = $('vtuber-library-list');
    if (!box) return;
    box.innerHTML = '';
    PROTECTED_MODELS.forEach(function (id) {
      var row = document.createElement('div'); row.className = 'vtuber-library-row';
      var label = document.createElement('span');
      label.textContent = EXAMPLE_DEFS[id].label + ' (padrão)';
      var use = document.createElement('button');
      use.type = 'button'; use.className = 'mini-btn'; use.textContent = 'Usar';
      use.addEventListener('click', function () {
        state.config.example = id;
        state.rig.example = id;
        state.rig.bones.forEach(function (b) { b.part = null; });
        syncControls(); saveLocal(); refreshWizard(); drawModal(); postState(true);
        setStatus(EXAMPLE_DEFS[id].label + ' selecionada.');
      });
      var del = document.createElement('button');
      del.type = 'button'; del.className = 'mini-btn'; del.textContent = 'Excluir';
      del.disabled = true;
      del.title = 'VTuber padrão do Studio: não pode ser excluída.';
      del.setAttribute('aria-label', 'Excluir ' + EXAMPLE_DEFS[id].label +
        ' (padrão, protegido)');
      row.appendChild(label); row.appendChild(use); row.appendChild(del); box.appendChild(row);
    });
    var list = loadLibrary();
    if (!list.length) {
      var empty = document.createElement('p'); empty.className = 'ref-name';
      empty.textContent = 'Nenhuma VTuber sua salva ainda. Use Novo ou Wizard para criar.';
      box.appendChild(empty);
    }
    list.forEach(function (entry) {
      var row = document.createElement('div'); row.className = 'vtuber-library-row';
      var label = document.createElement('span');
      label.textContent = entry.name || 'Minha VTuber';
      var use = document.createElement('button');
      use.type = 'button'; use.className = 'mini-btn'; use.textContent = 'Usar';
      use.addEventListener('click', function () {
        state.config = applyConfigToRig(state.rig, entry.config);
        syncControls(); saveLocal(); refreshWizard(); drawModal();
        setStatus('VTuber "' + label.textContent + '" carregada da biblioteca.');
      });
      var del = document.createElement('button');
      del.type = 'button'; del.className = 'mini-btn'; del.textContent = 'Excluir';
      del.setAttribute('aria-label', 'Excluir VTuber ' + label.textContent);
      del.addEventListener('click', function () { deleteModel(entry.id, label.textContent); });
      row.appendChild(label); row.appendChild(use); row.appendChild(del);
      box.appendChild(row);
    });
  }
  function deleteModel(id, name) {
    if (isProtectedModel(id)) {
      setStatus('Lizandra e Coiso são padrão do Studio e não podem ser excluídas.');
      return;
    }
    if (!window.confirm('Excluir a VTuber "' + name + '" da biblioteca local?\n' +
      'Isso remove o modelo salvo neste navegador. Um arquivo .btmask ' +
      'exportado por você não é apagado.')) return;
    storeLibrary(deleteLibraryEntry(loadLibrary(), id));
    var wasActive = state.config.example === 'custom' && state.config.model &&
      state.config.model.id === id;
    if (wasActive) {
      state.config.example = 'lizandra';
      state.config.model = null;
      state.rig.example = 'lizandra';
      state.rig.model = null;
      state.rig.bones.forEach(function (b) { b.part = null; });
      state.wizard.open = false;
    }
    syncControls(); saveLocal(); refreshLibrary(); refreshWizard(); drawModal();
    setStatus('VTuber "' + name + '" excluída da biblioteca local.' +
      (wasActive ? ' Voltou para a Lizandra.' : ''));
  }

  function saveLocal() {
    state.config = configFromRig(state.rig, state.config);
    try {
      var json = JSON.stringify(state.config);
      if (json.length < 2500000) localStorage.setItem(STORAGE_KEY, json);
      upsertLibrary(state.config);
    } catch (e) { }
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
    }).catch(function () { });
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

  var MOOD_PRESETS = {
    neutral: { smile: 0, brow: 0, mouthOpen: 0, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0 },
    happy: { smile: 0.9, brow: 0.2, mouthOpen: 0.65, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0 },
    angry: { smile: -0.2, brow: -0.85, mouthOpen: 0.55, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0 },
    sad: { smile: -0.1, brow: 0.85, mouthOpen: 0.1, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0 },
    surprised: { smile: 0, brow: 0.65, mouthOpen: 0.95, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0 },
    bored: { smile: 0, brow: 0, mouthOpen: 0, blinkL: 0.58, blinkR: 0.58, gazeX: 0, gazeY: 0 },
    embarrassed: { smile: 0.5, brow: 0.75, mouthOpen: 0, blinkL: 0.5, blinkR: 0.5, gazeX: 0, gazeY: 0 },
    pout: { smile: 0, brow: 0.3, mouthOpen: 0, blinkL: 0, blinkR: 0, gazeX: 0.45, gazeY: 0 },
    wink: { smile: 0.75, brow: 0.1, mouthOpen: 0.1, blinkL: 0.95, blinkR: 0, gazeX: 0, gazeY: 0 },
    mouthClosed: { smile: 0, brow: 0, mouthOpen: 0, blinkL: 0, blinkR: 0 },
    mouthOpen: { smile: 0, brow: 0, mouthOpen: 0.85, blinkL: 0, blinkR: 0 }
  };

  function preloadMoodAssets() {
    var onLd = function () { if (state.modalOpen) drawModal(); };
    var liz = (typeof window !== 'undefined' && window.LIZANDRA_ASSETS) || null;
    if (liz) {
      Object.keys(liz).forEach(function (k) {
        if (/^expr/i.test(k) && liz[k]) {
          var im = getAsset(liz[k], onLd);
          if (im) featherTopImage(im, onLd);
        }
      });
    }
    var exprs = state.config && state.config.model && state.config.model.expressions;
    if (exprs && typeof exprs === 'object') {
      Object.keys(exprs).forEach(function (ek) {
        var comps = exprs[ek] && exprs[ek].components;
        if (!comps) return;
        Object.keys(comps).forEach(function (ck) {
          if (comps[ck] && comps[ck].dataUrl) getAsset(comps[ck].dataUrl, onLd);
        });
      });
    }
  }

  var BUILTIN_MOOD_LABELS = {
    neutral: '😐 Neutra', happy: '😄 Alegre', angry: '😠 Brava',
    sad: '😢 Triste / preocupada', surprised: '😲 Surpresa', bored: '😑 Entediada',
    embarrassed: '😳 Envergonhada', pout: '😤 Beicinho',
    wink: '😜 Piscadinha / língua', mouthClosed: '😶 Boca fechada', mouthOpen: '😮 Boca aberta'
  };

  function refreshMoodSelect() {
    var sel = $('vtuber-mood-select');
    if (!sel) return;
    var curVal = state.activeMoodId || sel.value || 'neutral';
    var known = new Set(EXPRESSION_DEFS.map(function (e) { return e.id; }));
    var html = EXPRESSION_DEFS.map(function (e) {
      return '<option value="' + e.id + '">' + (BUILTIN_MOOD_LABELS[e.id] || e.label) + '</option>';
    }).join('');
    var customExprs = (state.config && state.config.model && state.config.model.expressions) || {};
    var extraKeys = Object.keys(customExprs).filter(function (k) { return k && !known.has(k); });
    if (extraKeys.length) {
      html += '<optgroup label="Humores do modelo">';
      html += extraKeys.map(function (k) {
        var lbl = (customExprs[k] && customExprs[k].label) || k;
        return '<option value="' + k.replace(/"/g, '&quot;') + '">🎭 ' + lbl.replace(/</g, '&lt;') + '</option>';
      }).join('');
      html += '</optgroup>';
    }
    sel.innerHTML = html;
    if (Array.from(sel.options).some(function (o) { return o.value === curVal; })) {
      sel.value = curVal;
    } else {
      sel.value = 'neutral';
      state.activeMoodId = null;
    }
    preloadMoodAssets();
  }

  function applyMoodPreset(moodId) {
    var preset = MOOD_PRESETS[moodId] || MOOD_PRESETS.neutral;
    state.activeMoodId = (moodId && moodId !== 'neutral') ? moodId : null;
    Object.keys(preset).forEach(function (k) {
      state.target[k] = preset[k];
      state.current[k] = preset[k];
    });
    state.target = normalizeParams(state.target);
    state.current = normalizeParams(state.current);
    syncSliders();
    drawModal();
    postState(false);
    var customExpr = state.config && state.config.model && state.config.model.expressions && state.config.model.expressions[moodId];
    var def = EXPRESSION_DEFS.find(function (e) { return e.id === moodId; });
    var lbl = (customExpr && customExpr.label) || (def && def.label) || moodId;
    setStatus('Humor selecionado: ' + lbl + '.');
  }


  // Câmera na prévia principal: o PiP embute a página de rastreamento em
  // modo compacto (mesmo motor MediaPipe e mesma CSP isolada da página
  // separada, sem afrouxar a CSP global do Studio). Os parâmetros chegam
  // pelo estado local que pollTracking() já consome; a página separada
  // continua existindo para gravação vídeo/mic e OBS.
  // Trava anti liga/desliga rápido: reabrir o iframe enquanto a abertura
  // anterior ainda inicializa criava duas instâncias do MediaPipe/câmera.
  var cameraPipBusyUntil = 0, cameraPipRetry = 0;
  function otherCameraActive(kind) {
    try {
      var raw = localStorage.getItem('biazzitech.camera.active');
      if (!raw) return false;
      var d = JSON.parse(raw);
      return !!(d && d.kind && d.kind !== kind &&
        Date.now() - (d.ts || 0) < 6000);
    } catch (e) { return false; }
  }
  function setCameraPip(on) {
    var pip = $('vtuber-camera-pip');
    var frame = $('vtuber-camera-frame');
    var toggle = $('vtuber-camera-toggle');
    if (on && otherCameraActive('vtuber')) {
      if (toggle) toggle.checked = false;
      state.cameraPipOn = false;
      setStatus('⚠ Já há uma câmera ativa (captura de vídeo). ' +
        'Pare a captura antes de ligar o rastreamento — duas câmeras ' +
        'ao mesmo tempo pesam e podem travar máquinas modestas.');
      return;
    }
    var nowMs = Date.now();
    if (nowMs < cameraPipBusyUntil) {
      clearTimeout(cameraPipRetry);
      cameraPipRetry = setTimeout(function () { setCameraPip(on); },
        cameraPipBusyUntil - nowMs + 50);
      return;
    }
    cameraPipBusyUntil = nowMs + 900;
    state.cameraPipOn = !!on;
    if (toggle) toggle.checked = !!on;
    if (!pip || !frame) return;
    if (on) {
      state.cameraPipHidden = false;
      pip.classList.remove('is-hidden');
      pip.hidden = false;
      if (!frame.getAttribute('src')) {
        frame.setAttribute('src', '/vtuber-track.html?embed=1');
      }
      setStatus('Ligando a câmera no PiP: baixando o módulo opcional ' +
        'MediaPipe e pedindo a webcam...');
    } else {
      try {
        if (frame.contentWindow) {
          frame.contentWindow.postMessage(
            { type: 'bt-vtuber-camera-stop' }, location.origin);
        }
      } catch (e) { }
      frame.removeAttribute('src');
      pip.hidden = true;
      pip.classList.remove('is-hidden');
      state.cameraPipHidden = false;
      var badge = $('vtuber-track-badge');
      if (badge) badge.textContent = '○ Modo simulado';
    }
    var hideBtn = $('vtuber-camera-pip-hide');
    if (hideBtn) {
      hideBtn.setAttribute('aria-pressed', 'false');
      hideBtn.setAttribute('aria-label',
        'Ocultar câmera sem desligar o rastreamento');
      hideBtn.textContent = '👁';
    }
  }

  function open() {
    var overlay = $('vtuber-overlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    state.modalOpen = true;
    setCameraPip(false);
    refreshMoodSelect();
    syncControls();
    syncSliders();
    refreshLibrary();
    refreshWizard();
    refreshKeyframeList();
    drawModal();
    postState(true);
    cancelAnimationFrame(state.raf);
    state.raf = requestAnimationFrame(loop);
    state.pollTimer = setInterval(pollTracking, 125);
    var first = $('vtuber-close');
    if (first) first.focus();
  }

  function close() {
    setCameraPip(false);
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
    var exampleSel = $('vtuber-example-select');
    if (exampleSel) exampleSel.value = normalizeExample(state.config.example);
    refreshMoodSelect();
    var layerOpts = sanitizeLayerOptions(state.config.layerOptions);
    ['vtuber-character-rotation', 'vtuber-creator-character-rotation']
      .forEach(function (id) {
        var el = $(id); if (el) el.value = String(layerOpts.characterRotation);
      });
    var fringe = $('vtuber-fringe-front');
    if (fringe) fringe.checked = layerOpts.fringeFront;
    var tailFront = $('vtuber-tail-front');
    if (tailFront) tailFront.checked = layerOpts.tailFront;
  }
  function setLayerOption(key, value) {
    state.config.layerOptions = sanitizeLayerOptions(state.config.layerOptions);
    state.config.layerOptions[key] = key === 'characterRotation'
      ? clampRotation(value) : !!value;
    state.rig.layerOptions = state.config.layerOptions;
    saveLocal(); syncControls(); refreshWizard(); drawModal();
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
      saveLocal(); refreshWizard(); drawModal();
      setStatus('Parte "' + bone.name + '" aplicada.');
    });
  }

  function importSingle(file) {
    readImageFile(file, function (dataUrl, w, h) {
      PART_DEFS.forEach(function (def) {
        var bone = state.rig.bones.find(function (b) { return b.id === def.id; });
        if (bone) {
          bone.part = {
            dataUrl: dataUrl, w: w, h: h, scale: 1,
            offsetX: 0, offsetY: 0, sourceRect: def.crop.slice()
          };
        }
      });
      if (state.config.example === 'custom') ensureCustomModel(false).views.front = { dataUrl: dataUrl, w: w, h: h, scale: 1, offsetX: 0, offsetY: 0 };
      saveLocal(); refreshWizard(); drawModal();
      setStatus('Imagem única recortada pelas regiões pré-definidas da máscara.');
    });
  }

  function downloadConfig() {
    // Exporta o estado atual (draft do criador ou modelo do modal),
    // sempre pelo mesmo formato .btmask versionado.
    state.config = configFromRig(state.rig, state.config);
    var blob = new Blob([JSON.stringify(state.config, null, 2)],
      { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'máscara-vtuber.btmask';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    setStatus('Arquivo .btmask exportado com o estado atual' +
      (state.wizard.open ? '; o criador continua aberto.' : '.'));
  }

  // Parse/validação únicos do .btmask (modal e criador): v2 modelo
  // próprio e v1 legado; qualquer outra coisa é inválido (null).
  function parseBtmaskConfig(text) {
    var parsed;
    try { parsed = JSON.parse(text); } catch (e) { return null; }
    if (!parsed || parsed.format !== 'biazzitech-mask' ||
      (parsed.version !== 1 && parsed.version !== 2)) return null;
    return sanitizeConfig(parsed);
  }
  function configHasDraftContent(cfg) {
    var clean = sanitizeConfig(cfg);
    if (Object.keys(clean.parts || {}).length) return true;
    var model = clean.model;
    if (!model) return false;
    if (Object.keys(model.views || {}).some(function (id) {
      return !!model.views[id];
    })) return true;
    if (Object.keys(model.expressions || {}).length) return true;
    if (model.eyeClosed && (model.eyeClosed.eyeL || model.eyeClosed.eyeR)) return true;
    if ((model.items || []).length) return true;
    if (Object.keys(model.partSettings || {}).length) return true;
    if (String(model.aiStyle || '').trim()) return true;
    return String(model.name || '').trim() !== '' &&
      String(model.name || '').trim() !== 'Minha VTuber';
  }
  // Só há risco real de perder trabalho se o draft tem conteúdo e não
  // está idêntico a um modelo já salvo na biblioteca local (o autosave
  // grava lá quando cabe; draft grande/sem frontal pode não estar).
  function importWouldReplaceDraft(current, library) {
    var clean = sanitizeConfig(current);
    if (!configHasDraftContent(clean)) return false;
    if (clean.example === 'custom' && clean.model) {
      var saved = (library || []).filter(function (e) {
        return e && e.id === clean.model.id && e.config;
      })[0];
      if (saved && JSON.stringify(sanitizeConfig(saved.config)) ===
        JSON.stringify(clean)) return false;
    }
    return true;
  }

  function importConfig(file, opts) {
    if (!file) return;
    var fromCreator = !!(opts && opts.fromCreator);
    file.text().then(function (txt) {
      var parsed = parseBtmaskConfig(txt);
      if (!parsed) {
        setStatus('Arquivo .btmask inválido ou incompatível: nada foi ' +
          'alterado' + (fromCreator ? ' no rascunho.' : '.'));
        return;
      }
      if (fromCreator) {
        var current = configFromRig(state.rig, state.config);
        if (importWouldReplaceDraft(current, loadLibrary()) &&
          !window.confirm('Importar este .btmask substitui o rascunho ' +
            'atual do criador, que ainda não está salvo na biblioteca ' +
            'local. Continuar?')) {
          setStatus('Importação cancelada; rascunho atual mantido.');
          return;
        }
      }
      state.config = applyConfigToRig(state.rig, parsed);
      if (state.config.example === 'custom' && state.config.model) {
        state.wizard.itemId = state.config.model.items.length
          ? state.config.model.items[0].id : null;
        if (state.config.model.views.front) state.wizard.maxStep = 5;
      }
      syncControls(); saveLocal(); refreshWizard(); drawModal();
      refreshLibrary();
      // Importar nunca fecha o criador: draft/preview/biblioteca já
      // refletem o arquivo e a edição continua na mesma janela.
      setStatus('Máscara .btmask carregada' +
        (state.config.example === 'custom'
          ? ' e salva na biblioteca local' : '') +
        (fromCreator ? '; o criador continua aberto.' : '.'));
    }).catch(function () {
      setStatus('Arquivo .btmask inválido ou incompatível: nada foi ' +
        'alterado' + (fromCreator ? ' no rascunho.' : '.'));
    });
  }


  function ensureCustomModel(blank) {
    if (blank || !state.config.model) {
      state.config.model = createCustomModel();
      state.rig.bones.forEach(function (b) { b.part = null; });
    }
    state.config.example = 'custom';
    state.rig.example = 'custom';
    state.rig.model = state.config.model;
    return state.config.model;
  }
  function wizardStepName(step) {
    return ['Imagens', 'Rosto', 'Expressões', 'Corpo e acessórios', 'Física', 'Testar/Salvar'][step];
  }
  function vtuberLayerIdentity(config) {
    var cfg = sanitizeConfig(config || {});
    if (cfg.example === 'custom' && cfg.model) {
      var name = String(cfg.model.name || 'Modelo próprio').slice(0, 80);
      return {
        key: 'custom:' + (cfg.model.id || name), name: name,
        layerName: '🎭 VTuber — ' + name
      };
    }
    var label = EXAMPLE_DEFS[cfg.example].label;
    return {
      key: cfg.example, name: label,
      layerName: '🎭 VTuber — ' + label
    };
  }
  function sanitizeVtuberKeyframe(input) {
    if (!input || typeof input !== 'object') return null;
    var out = {
      params: normalizeParams(input.params || {}),
      // Keyframe gerado só de boca não duplica a config (que pode ter
      // imagens do modelo próprio): a pose base vem do keyframe manual.
      config: input.lipSync && !input.config ? null
        : (input.config ? sanitizeConfig(input.config) : sanitizeConfig(null)),
      holdFrames: Math.round(clamp(input.holdFrames == null ? 12 : input.holdFrames, 1, 3600)),
      transitionFrames: Math.round(clamp(input.transitionFrames == null ? 6 : input.transitionFrames, 0, 3600))
    };
    if (input.lipSync) out.lipSync = true;
    if (input.lipSyncMouth != null && isFinite(Number(input.lipSyncMouth))) {
      out.lipSyncMouth = clamp(Number(input.lipSyncMouth), 0, 1);
    }
    return out;
  }
  // Envelope de boca por amplitude (lip-sync nível 1, sem TTS/fonemas):
  // channels = [Float32Array|Array, ...], sampleRate, fps do projeto.
  // RMS por quadro, normalizado pelo pico robusto (percentil 95 dos RMS)
  // com teto, limiar de silêncio e suavização ataque/soltura.
  function mouthEnvelopeFromSamples(channels, sampleRate, fps, opts) {
    opts = opts || {};
    var chans = (channels || []).filter(function (c) { return c && c.length; });
    var sr = Number(sampleRate) || 0;
    var rate = clamp(Number(fps) || 12, 1, 60);
    if (!chans.length || sr <= 0) return [];
    var total = Math.max.apply(null, chans.map(function (c) { return c.length; }));
    var frames = Math.max(1, Math.ceil(total / sr * rate));
    var rms = [];
    for (var f = 0; f < frames; f++) {
      var i0 = Math.floor(f * sr / rate);
      var i1 = Math.min(total, Math.max(i0 + 1, Math.floor((f + 1) * sr / rate)));
      var sum = 0, n = 0;
      // Amostragem com passo: envelope não precisa de cada amostra.
      var step = Math.max(1, Math.floor((i1 - i0) / 256));
      for (var c = 0; c < chans.length; c++) {
        for (var i = i0; i < i1 && i < chans[c].length; i += step) {
          var v = Number(chans[c][i]) || 0;
          sum += v * v; n++;
        }
      }
      rms.push(n ? Math.sqrt(sum / n) : 0);
    }
    var sorted = rms.slice().sort(function (a, b) { return a - b; });
    var ref = sorted[Math.min(sorted.length - 1,
      Math.floor(sorted.length * 0.95))] || 0;
    if (ref <= 0) return rms.map(function () { return 0; });
    var sensitivity = clamp(opts.sensitivity == null ? 1 : Number(opts.sensitivity), 0.1, 4);
    var smoothing = clamp(opts.smoothing == null ? 0.45 : Number(opts.smoothing), 0, 0.95);
    var silence = clamp(opts.silence == null ? 0.045 : Number(opts.silence), 0, 0.5);
    var attack = 1 - smoothing * 0.75;
    var release = 1 - smoothing * 0.92;
    var cur = 0, out = [];
    rms.forEach(function (r) {
      var rel = r / ref;
      var target = rel <= silence ? 0
        : clamp(Math.sqrt((rel - silence) / (1 - silence)) * sensitivity, 0, 1);
      cur += (target - cur) * (target > cur ? attack : release);
      if (target === 0 && cur < 0.02) cur = 0;
      out.push(Math.round(clamp(cur, 0, 1) * 1000) / 1000);
    });
    return out;
  }
  // Aplica valores de boca como keyframes marcados, sem tocar nos
  // manuais: refazer remove só os gerados (lipSync/lipSyncMouth).
  // Decima por variação para não gerar um keyframe por quadro.
  function applyLipSyncToEntries(entries, startFrame, values, opts) {
    opts = opts || {};
    var tolerance = opts.tolerance == null ? 0.04 : Number(opts.tolerance);
    var start = Math.max(1, Math.round(startFrame || 1));
    var manual = [];
    (entries || []).forEach(function (e) {
      if (!e || !e.vtuber || e.vtuber.lipSync) return;
      var vt = sanitizeVtuberKeyframe(e.vtuber);
      delete vt.lipSyncMouth;
      manual.push({ frame: Math.max(1, Math.round(e.frame || 1)), vtuber: vt, kf: e.kf });
    });
    manual.sort(function (a, b) { return a.frame - b.frame; });
    var byFrame = {};
    manual.forEach(function (e) { byFrame[e.frame] = e; });
    var vals = values || [];
    var keep = [];
    vals.forEach(function (v, i) {
      var value = clamp(Number(v) || 0, 0, 1);
      if (!keep.length || i === vals.length - 1 ||
          Math.abs(value - keep[keep.length - 1].value) >= tolerance ||
          (value === 0) !== (keep[keep.length - 1].value === 0)) {
        keep.push({ frame: start + i, value: value });
      }
    });
    var generated = [];
    keep.forEach(function (p) {
      if (byFrame[p.frame]) {
        byFrame[p.frame].vtuber.lipSyncMouth = p.value;
      } else {
        generated.push({ frame: p.frame, vtuber: sanitizeVtuberKeyframe({
          params: { mouthOpen: p.value }, config: null,
          holdFrames: 1, transitionFrames: 0,
          lipSync: true, lipSyncMouth: p.value }) });
      }
    });
    return manual.concat(generated).sort(function (a, b) { return a.frame - b.frame; });
  }
  function interpolateVtuberParams(a, b, t) {
    var pa = normalizeParams(a), pb = normalizeParams(b), out = {};
    t = clamp(t, 0, 1);
    Object.keys(PARAM_DEFS).forEach(function (k) {
      out[k] = clampParam(k, pa[k] + (pb[k] - pa[k]) * t);
    });
    return out;
  }
  // entries: [{frame, vtuber}] ordenados. Hold = pose exata por
  // holdFrames; depois interpola por transitionFrames até o próximo.
  // Keyframes gerados de lip-sync (vtuber.lipSync) não são pose: só
  // sobrescrevem mouthOpen, interpolado entre os pontos gerados.
  function vtuberPoseAtFrame(entries, frame) {
    var list = (entries || []).filter(function (e) { return e && e.vtuber; })
      .slice().sort(function (a, b) { return a.frame - b.frame; });
    if (!list.length) return null;
    frame = Math.max(1, Math.round(frame || 1));
    var manual = list.filter(function (e) { return !e.vtuber.lipSync; });
    var baseList = manual.length ? manual : list;
    var cur = baseList[0], next = null;
    for (var i = 0; i < baseList.length; i++) {
      if (baseList[i].frame <= frame) cur = baseList[i];
      else { next = baseList[i]; break; }
    }
    var pose;
    if (frame < cur.frame) {
      pose = { params: normalizeParams(cur.vtuber.params),
        config: cur.vtuber.config, t: 0, phase: 'hold' };
    } else {
      var hold = Math.max(1, cur.vtuber.holdFrames || 12);
      var trans = Math.max(0, cur.vtuber.transitionFrames == null ? 6 : cur.vtuber.transitionFrames);
      if (!next || frame < cur.frame + hold || trans === 0) {
        pose = { params: normalizeParams(cur.vtuber.params),
          config: cur.vtuber.config, t: 0, phase: 'hold' };
      } else {
        var elapsed = frame - (cur.frame + hold) + 1;
        var tt = clamp(elapsed / (trans + 1), 0, 1);
        pose = { params: interpolateVtuberParams(cur.vtuber.params, next.vtuber.params, tt),
          config: tt < 0.5 ? cur.vtuber.config : next.vtuber.config,
          t: tt, phase: 'transition' };
      }
    }
    var points = list.filter(function (e) { return e.vtuber.lipSyncMouth != null; });
    if (points.length && frame >= points[0].frame &&
        frame <= points[points.length - 1].frame) {
      var a = points[0], b = null;
      for (var j = 0; j < points.length; j++) {
        if (points[j].frame <= frame) a = points[j];
        else { b = points[j]; break; }
      }
      var mouth = a.vtuber.lipSyncMouth;
      if (b && b.frame > a.frame) {
        mouth += (b.vtuber.lipSyncMouth - mouth) *
          ((frame - a.frame) / (b.frame - a.frame));
      }
      pose.params.mouthOpen = clamp(mouth, 0, 1);
      pose.lipSync = true;
    }
    return pose;
  }
  function layoutVtuberKeyframes(entries, firstFrame) {
    var frame = Math.max(1, Math.round(firstFrame || 1));
    return (entries || []).map(function (entry) {
      var vt = sanitizeVtuberKeyframe(entry.vtuber || entry);
      if (vt.lipSync) {
        // Gerado de boca: frame absoluto, não entra na fila hold/transição.
        return { frame: Math.max(1, Math.round(entry.frame || frame)), vtuber: vt };
      }
      var out = { frame: frame, vtuber: vt };
      frame += vt.holdFrames + vt.transitionFrames;
      return out;
    });
  }

  function creatorGuidance(step) {
    return [
      'Envie a imagem frontal de busto. Ela é a base do pseudo-3D e a única imagem obrigatória; vistas de ângulo são opcionais.',
      'Separe olhos, sobrancelhas, boca, cabelo e rosto para cada parte poder piscar, olhar e se mover sem arrastar o desenho inteiro.',
      'Monte expressões completas com olho esquerdo, olho direito, sobrancelhas e boca. Só a boca mudando costuma parecer travada.',
      'Adicione só o que a personagem tiver: cauda (atrás ou à frente), orelhas, busto, mãos/antebraços, asas/acessório de costas, brincos, colares e itens customizados. Franja sempre à frente evita a quebra sobre o rosto.',
      'Ajuste a física secundária selecionável de busto, cauda, acessório, asas/costas e mãos, e confira o balanço sem exagerar a ponto de deformar a arte.',
      'Confira o resumo, teste a simulação e salve. Se faltar algo essencial, o Wizard aponta antes de concluir.'
    ][clamp(step, 0, 5)];
  }
  function creatorChecklist(model) {
    model = model || {};
    var views = model.views || {};
    var angleViews = ['left', 'right', 'up', 'down'].filter(function (id) {
      return !!views[id];
    }).length;
    return [
      {
        id: 'front', label: 'Imagem frontal de busto (obrigatória)',
        done: !!views.front, required: true
      },
      {
        id: 'views', label: 'Vistas de ângulo para pseudo-3D (' + angleViews + '/4, opcional)',
        done: angleViews > 0, required: false
      },
      {
        id: 'expressions', label: 'Expressões próprias (opcional)',
        done: !!Object.keys(model.expressions || {}).length, required: false
      },
      {
        id: 'items', label: 'Cauda/acessórios/itens customizados (opcional)',
        done: !!(model.items || []).length, required: false
      },
      {
        id: 'name', label: 'Nome do modelo',
        done: !!String(model.name || '').trim(), required: false
      }
    ];
  }
  function creatorStepBlocker(step, model) {
    if (step === 0 && !(model && model.views && model.views.front)) {
      return 'Envie primeiro a imagem frontal de busto (obrigatória).';
    }
    return '';
  }
  function canOpenCreatorStep(guided, step, maxStep) {
    if (!guided) return true;
    return step <= clamp(maxStep || 0, 0, 5);
  }
  function validateCreatorModel(model) {
    var checklist = creatorChecklist(model);
    var errors = checklist.filter(function (item) {
      return item.required && !item.done;
    }).map(function (item) { return 'Falta: ' + item.label + '.'; });
    return { ok: !errors.length, errors: errors, checklist: checklist };
  }
  function creatorModeState(guided, step, maxStep, model) {
    step = clamp(step || 0, 0, 5);
    maxStep = clamp(maxStep || 0, 0, 5);
    if (guided && creatorStepBlocker(0, model)) {
      return { guided: true, step: 0, maxStep: 0, model: model };
    }
    return {
      guided: !!guided, step: step,
      maxStep: guided ? Math.max(maxStep, step) : 5, model: model
    };
  }
  function refreshWizard() {
    var panel = $('vtuber-wizard');
    if (!panel) return;
    panel.hidden = false;
    var overlay = $('vtuber-wizard-overlay');
    if (overlay) overlay.style.display = state.wizard.open ? 'flex' : 'none';
    refreshAiButtons();
    var model = state.config.model || createCustomModel();
    var guided = state.wizard.guided;
    var heading = $('vtuber-wizard-heading');
    if (heading) heading.textContent = guided
      ? '🧭 Wizard VTuber — passo a passo guiado'
      : '➕ Novo VTuber — editor livre';
    var title = $('vtuber-wizard-title');
    if (title) title.textContent = guided
      ? 'Wizard: uma etapa por vez, com checklist'
      : 'Editor livre: todas as seções, em qualquer ordem';
    var guide = $('vtuber-wizard-guide');
    if (guide) guide.textContent = guided
      ? 'Etapa ' + (state.wizard.step + 1) + ' de 6 — ' +
      wizardStepName(state.wizard.step) + '. ' +
      creatorGuidance(state.wizard.step)
      : 'Modo livre: navegue pelas seções em qualquer ordem, sem checklist ' +
      'obrigatório. A frontal só é exigida ao salvar/concluir.';
    var checklistEl = $('vtuber-creator-checklist');
    if (checklistEl) {
      checklistEl.hidden = !guided;
      checklistEl.innerHTML = '';
      if (guided) creatorChecklist(model).forEach(function (item) {
        var li = document.createElement('li');
        li.textContent = (item.done ? '✓ ' : '○ ') + item.label;
        li.dataset.done = item.done ? '1' : '0';
        checklistEl.appendChild(li);
      });
    }
    var modeToggle = $('vtuber-creator-mode-toggle');
    if (modeToggle) modeToggle.textContent = guided
      ? 'Alternar para editor livre' : 'Alternar para Wizard guiado';
    document.querySelectorAll('[data-vtuber-step]').forEach(function (btn) {
      var step = Number(btn.getAttribute('data-vtuber-step'));
      var active = step === state.wizard.step;
      btn.setAttribute('aria-current', active ? 'step' : 'false');
      btn.disabled = !canOpenCreatorStep(guided, step, state.wizard.maxStep);
      btn.title = btn.disabled
        ? 'Etapa bloqueada: conclua as anteriores no Wizard.'
        : (guided ? 'Etapa desbloqueada do Wizard.'
          : 'Ir para esta seção do editor livre.');
    });
    document.querySelectorAll('[data-vtuber-panel]').forEach(function (sec) {
      sec.hidden = guided &&
        Number(sec.getAttribute('data-vtuber-panel')) !== state.wizard.step;
    });
    var name = $('vtuber-model-name'); if (name && name.value !== model.name) name.value = model.name;
    var aiStyleEl = $('vtuber-ai-style');
    if (aiStyleEl && aiStyleEl.value !== (model.aiStyle || '')) aiStyleEl.value = model.aiStyle || '';
    var bv = $('vtuber-base-visible'); if (bv) bv.checked = model.baseVisible;
    var bo = $('vtuber-base-opacity'); if (bo) bo.value = String(Math.round(model.baseOpacity * 100));
    var views = $('vtuber-view-list');
    if (views) {
      views.innerHTML = '';
      VIEW_DEFS.forEach(function (view) {
        var card = document.createElement('div'); card.className = 'vtuber-view-card';
        var title = document.createElement('strong'); title.textContent = view.label; card.appendChild(title);
        var img = document.createElement('img');
        img.alt = ''; if (!model.views[view.id]) img.style.visibility = 'hidden';
        if (model.views[view.id]) img.src = model.views[view.id].dataUrl;
        card.appendChild(img);
        var input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp';
        input.setAttribute('aria-label', 'Enviar ' + view.label);
        input.addEventListener('change', function () {
          readImageFile(input.files[0], function (dataUrl, w, h) {
            ensureCustomModel(false).views[view.id] =
              { dataUrl: dataUrl, w: w, h: h, scale: 1, offsetX: 0, offsetY: 0 };
            saveLocal(); refreshWizard(); drawModal();
            setStatus(view.label + ' aplicada ao pseudo-3D.');
          });
          input.value = '';
        });
        card.appendChild(input);
        var remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'mini-btn'; remove.textContent = 'Remover';
        remove.disabled = !model.views[view.id];
        remove.addEventListener('click', function () {
          ensureCustomModel(false).views[view.id] = null;
          saveLocal(); refreshWizard(); drawModal();
        });
        card.appendChild(remove);
        var aiBtn = document.createElement('button');
        aiBtn.type = 'button'; aiBtn.className = 'mini-btn vtuber-ai-btn';
        aiBtn.textContent = '✨ Gerar via IA';
        aiBtn.setAttribute('data-ai-target', 'view:' + view.id);
        aiBtn.setAttribute('data-ai-label', view.label);
        card.appendChild(aiBtn);
        views.appendChild(card);
      });
    }
    var exprSel = $('vtuber-expression-select');
    if (exprSel && !exprSel.options.length) {
      EXPRESSION_DEFS.forEach(function (e) {
        var opt = document.createElement('option'); opt.value = e.id; opt.textContent = e.label;
        exprSel.appendChild(opt);
      });
    }
    var exprStatus = $('vtuber-expression-status');
    if (exprStatus) {
      var have = EXPRESSION_DEFS.filter(function (e) { return model.expressions[e.id]; })
        .map(function (e) {
          var ex = model.expressions[e.id];
          var comps = ex.components ? Object.keys(ex.components).length : 0;
          return e.label + (comps ? ' (' + comps + '/4 componentes)' : ' (legado)');
        });
      exprStatus.textContent = have.length ? 'Expressões prontas: ' + have.join(', ') + '.'
        : 'Nenhuma expressão própria ainda.';
    }
    refreshExpressionList(model);
    refreshExpressionComponents(model);
    refreshBodySections(model);
    bindAiButtons(document);
    var earPos = $('vtuber-ear-position'); if (earPos) earPos.value = model.ears.position;
    var earIdle = $('vtuber-ear-idle'); if (earIdle) earIdle.value = model.ears.idle;
    var earInt = $('vtuber-ear-intensity');
    if (earInt) earInt.value = String(Math.round(model.ears.intensity * 100));
    var tail = $('vtuber-tail-enabled'); if (tail) tail.checked = model.tailEnabled;
    var bustPreset = $('vtuber-bust-preset'); if (bustPreset) bustPreset.value = model.physics.bustPreset;
    var bustInt = $('vtuber-bust-intensity');
    if (bustInt) bustInt.value = String(Math.round(model.physics.bustIntensity * 100));
    Object.keys(PHYSICS_SLOTS).forEach(function (slotId) {
      var slot = PHYSICS_SLOTS[slotId];
      var presetEl = $('vtuber-physics-' + slotId + '-preset');
      if (presetEl) presetEl.value = model.physics[slot.preset];
      var intEl = $('vtuber-physics-' + slotId + '-intensity');
      if (intEl) intEl.value = String(Math.round(model.physics[slot.intensity] * 100));
    });
    var layerOpts = sanitizeLayerOptions(state.config.layerOptions);
    [['vtuber-fringe-front', layerOpts.fringeFront],
    ['vtuber-tail-front', layerOpts.tailFront],
    ['vtuber-creator-fringe-front', layerOpts.fringeFront],
    ['vtuber-creator-tail-front', layerOpts.tailFront]].forEach(function (row) {
      var el = $(row[0]); if (el) el.checked = row[1];
    });
    refreshPartEditor(); refreshItemEditor();
    var summary = $('vtuber-wizard-summary');
    if (summary) {
      var partCount = state.rig.bones.filter(function (b) { return b.part; }).length;
      var validation = validateCreatorModel(model);
      summary.textContent = (guided ? 'Resumo final antes de salvar: ' : 'Resumo: ') +
        (model.views.front ? 'frontal presente' : 'frontal ausente') + ', ' +
        partCount + ' parte(s), ' +
        Object.keys(model.expressions).length + ' expressão(ões), ' +
        model.items.length + ' item(ns) customizado(s). ' +
        (validation.ok ? 'Pronto para salvar/testar.'
          : validation.errors.join(' '));
    }
    var back = $('vtuber-wizard-back'), next = $('vtuber-wizard-next');
    var save = $('vtuber-creator-save');
    if (back) { back.hidden = !guided; back.disabled = state.wizard.step === 0; }
    if (next) {
      next.hidden = !guided;
      next.textContent = state.wizard.step === 5 ? 'Concluir' : 'Avançar →';
      next.disabled = !!creatorStepBlocker(state.wizard.step, model);
      next.title = next.disabled ? creatorStepBlocker(state.wizard.step, model) : '';
    }
    if (save) save.hidden = guided;
  }
  function refreshExpressionList(model) {
    var box = $('vtuber-expression-list');
    if (!box) return;
    box.innerHTML = '';
    var sel = $('vtuber-expression-select');
    EXPRESSION_DEFS.forEach(function (e) {
      var expr = model.expressions[e.id];
      var comps = expr && expr.components ? Object.keys(expr.components).length : 0;
      var row = document.createElement('div');
      row.className = 'vtuber-expr-row';
      var pick = document.createElement('button');
      pick.type = 'button'; pick.className = 'mini-btn';
      pick.setAttribute('data-expr-pick', e.id);
      pick.textContent = (expr ? '✓ ' : '○ ') + e.label +
        (expr ? ' (' + comps + '/4)' : ' — preencher');
      if (sel && sel.value === e.id) pick.setAttribute('aria-current', 'true');
      pick.addEventListener('click', function () {
        if (sel) sel.value = e.id;
        refreshWizard();
      });
      row.appendChild(pick);
      if (expr) {
        var clear = document.createElement('button');
        clear.type = 'button'; clear.className = 'mini-btn';
        clear.setAttribute('data-expr-remove', e.id);
        clear.textContent = 'Remover';
        clear.addEventListener('click', function () {
          delete ensureCustomModel(false).expressions[e.id];
          saveLocal(); refreshWizard(); drawModal();
        });
        row.appendChild(clear);
      }
      box.appendChild(row);
    });
  }
  function refreshExpressionComponents(model) {
    var sel = $('vtuber-expression-select');
    var expr = sel && model.expressions[sel.value];
    EXPRESSION_COMPONENTS.forEach(function (comp) {
      var st = document.querySelector('[data-expr-comp-status="' + comp.id + '"]');
      if (!st) return;
      var has = expr && expr.components && expr.components[comp.id];
      st.textContent = has ? '✓ ' + comp.label + ' definido'
        : 'Sem imagem ainda — envie, recorte ou gere via IA.';
    });
  }
  function partHasImage(id) {
    var bone = state.rig.bones.find(function (b) { return b.id === id; });
    return !!(bone && bone.part);
  }
  function refreshBodySections(model) {
    function set(id, text) { var el = $(id); if (el) el.textContent = text; }
    set('vtuber-tail-status', !model.tailEnabled
      ? 'Cauda desativada. Ative para ela aparecer no preview e no OBS.'
      : partHasImage('tail') ? '✓ Cauda com imagem, visível no preview/OBS.'
        : 'Cauda ativada, mas sem imagem ainda: adicione uma imagem ou recorte da frontal.');
    set('vtuber-ears-status', (partHasImage('earL') || partHasImage('earR'))
      ? '✓ Orelha(s) com imagem. Posição e idle animal abaixo.'
      : 'Sem imagem de orelha ainda: adicione esquerda/direita ou recorte da frontal.');
    set('vtuber-hands-status', (partHasImage('handL') || partHasImage('handR'))
      ? '✓ Mão(s)/antebraço(s) com imagem, à frente do corpo.'
      : 'Sem imagem de mãos ainda: adicione esquerda/direita se a personagem tiver.');
    set('vtuber-back-status', partHasImage('backAccessory')
      ? '✓ Asas/acessório de costas com imagem, atrás do corpo.'
      : 'Sem asas/acessório de costas ainda: adicione se a personagem tiver.');
    set('vtuber-bust-status', partHasImage('bust')
      ? '✓ Busto com imagem; física secundária na etapa 5.'
      : 'Sem imagem de busto ainda: adicione uma imagem ou recorte da frontal.');
    var earrings = model.items.filter(function (i) { return i.kind === 'earring'; }).length;
    var necklaces = model.items.filter(function (i) { return i.kind === 'necklace'; }).length;
    set('vtuber-earrings-status', earrings
      ? '✓ ' + earrings + ' brinco(s) no modelo.'
      : 'Nenhum brinco ainda.');
    set('vtuber-necklaces-status', necklaces
      ? '✓ ' + necklaces + ' colar(es) no modelo.'
      : 'Nenhum colar ainda.');
    var list = $('vtuber-item-list');
    if (list) {
      list.innerHTML = '';
      if (!model.items.length) {
        var empty = document.createElement('p'); empty.className = 'ref-name';
        empty.textContent = 'Nenhum item customizado ainda. Adicione brinco, colar ou item livre por imagem/IA.';
        list.appendChild(empty);
      }
      model.items.forEach(function (item) {
        var row = document.createElement('div'); row.className = 'vtuber-library-row';
        var label = document.createElement('span');
        label.textContent = item.name + ' · ' + item.behavior;
        var edit = document.createElement('button');
        edit.type = 'button'; edit.className = 'mini-btn'; edit.textContent = 'Editar';
        edit.addEventListener('click', function () {
          state.wizard.itemId = item.id; refreshItemEditor();
        });
        row.appendChild(label); row.appendChild(edit); list.appendChild(row);
      });
    }
  }
  function openWizard(guided) {
    state.wizard.open = true;
    if (guided != null) {
      var mode = creatorModeState(guided, state.wizard.step,
        state.wizard.maxStep, state.config.model);
      state.wizard.guided = mode.guided;
      state.wizard.step = mode.step;
      state.wizard.maxStep = mode.maxStep;
    }
    refreshWizard(); drawModal();
    var close = $('vtuber-wizard-close');
    if (close) close.focus();
  }
  function closeWizard() {
    // Fechar/cancelar mantém o rascunho: tudo já está no autosave local.
    state.wizard.open = false;
    refreshWizard(); drawModal();
    var back = $('vtuber-wizard-open');
    if (back) back.focus();
  }
  function selectedPartBone() {
    var sel = (state.wizard.open && $('vtuber-wizard-part-select')) ||
      $('vtuber-part-select');
    return state.rig.bones.find(function (b) { return b.id === (sel && sel.value); });
  }
  function refreshPartEditor() {
    var bone = selectedPartBone(); if (!bone) return;
    var model = state.config.model || createCustomModel();
    var st = Object.assign({}, model.partSettings[bone.id] || {}, bone.part || {});
    var map = {
      'vtuber-part-x': st.offsetX || 0, 'vtuber-part-y': st.offsetY || 0,
      'vtuber-part-scale': Math.round((st.scale || 1) * 100),
      'vtuber-part-rot': st.rotOffset || 0, 'vtuber-part-z': st.z || 0,
      'vtuber-part-anchor-x': Math.round((st.anchorX == null ? 0.5 : st.anchorX) * 100),
      'vtuber-part-anchor-y': Math.round((st.anchorY == null ? 0.5 : st.anchorY) * 100)
    };
    Object.keys(map).forEach(function (id) { var el = $(id); if (el) el.value = String(map[id]); });
    var vis = $('vtuber-part-visible'); if (vis) vis.checked = st.visible !== false;
  }
  function updatePartSetting(key, value) {
    var bone = selectedPartBone(); if (!bone) return;
    var model = ensureCustomModel(false);
    model.partSettings[bone.id] = model.partSettings[bone.id] || {};
    model.partSettings[bone.id][key] = value;
    if (bone.part) bone.part[key] = value;
    saveLocal(); drawModal();
  }
  function selectedItem() {
    var model = state.config.model;
    if (!model) return null;
    return model.items.find(function (i) { return i.id === state.wizard.itemId; }) ||
      model.items[0] || null;
  }
  function refreshItemEditor() {
    var model = state.config.model || createCustomModel();
    var sel = $('vtuber-item-select');
    if (sel) {
      var current = state.wizard.itemId;
      sel.innerHTML = '';
      model.items.forEach(function (item) {
        var opt = document.createElement('option');
        opt.value = item.id; opt.textContent = item.name; sel.appendChild(opt);
      });
      if (model.items.some(function (i) { return i.id === current; })) sel.value = current;
      else if (model.items[0]) { sel.value = model.items[0].id; state.wizard.itemId = model.items[0].id; }
    }
    var item = selectedItem();
    var fields = {
      'vtuber-item-name': item ? item.name : '',
      'vtuber-item-behavior': item ? item.behavior : 'head',
      'vtuber-item-x': item ? item.x : 320, 'vtuber-item-y': item ? item.y : 300,
      'vtuber-item-scale': Math.round((item ? item.scale : 1) * 100),
      'vtuber-item-rot': item ? item.rotOffset : 0,
      'vtuber-item-z': item ? item.z : 20,
      'vtuber-item-intensity': Math.round((item ? item.intensity : 1) * 100)
    };
    Object.keys(fields).forEach(function (id) { var el = $(id); if (el) el.value = String(fields[id]); });
    var vis = $('vtuber-item-visible'); if (vis) vis.checked = !item || item.visible !== false;
  }
  function updateItem(key, value) {
    var item = selectedItem(); if (!item) return;
    item[key] = value; saveLocal(); drawModal();
  }
  function startCustom(guided) {
    ensureCustomModel(true);
    state.wizard.open = true; state.wizard.guided = guided; state.wizard.step = 0;
    state.wizard.maxStep = guided ? 0 : 5;
    state.wizard.itemId = null;
    syncControls(); saveLocal(); openWizard(guided);
    setStatus(guided
      ? 'Wizard guiado: etapa 1, envie a imagem frontal de busto.'
      : 'Editor livre: todas as seções abertas, em qualquer ordem.');
  }
  function setWizardStep(step) {
    ensureCustomModel(false);
    step = clamp(step, 0, 5);
    if (!canOpenCreatorStep(state.wizard.guided, step, state.wizard.maxStep)) {
      setStatus('Etapa bloqueada no Wizard: conclua as anteriores primeiro.');
      refreshWizard();
      return false;
    }
    state.wizard.step = step;
    refreshWizard();
    if (!state.wizard.guided) {
      var sec = document.querySelector('[data-vtuber-panel="' + step + '"]');
      if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: 'start' });
    }
    return true;
  }
  function advanceWizard() {
    var model = ensureCustomModel(false);
    var blocker = creatorStepBlocker(state.wizard.step, model);
    if (blocker) { setStatus(blocker); refreshWizard(); return false; }
    if (state.wizard.step >= 5) return finishCreator();
    state.wizard.maxStep = Math.max(state.wizard.maxStep,
      state.wizard.step + 1);
    state.wizard.step += 1;
    refreshWizard();
    return true;
  }
  function switchCreatorMode(guided) {
    var model = ensureCustomModel(false);
    var mode = creatorModeState(guided, state.wizard.step,
      state.wizard.maxStep, model);
    state.wizard.guided = mode.guided;
    state.wizard.step = mode.step;
    state.wizard.maxStep = mode.maxStep;
    saveLocal(); refreshWizard(); drawModal();
    setStatus(guided
      ? 'Wizard guiado: mesmo rascunho, agora passo a passo com checklist.'
      : 'Editor livre: mesmo rascunho, todas as seções abertas.');
  }
  function finishCreator() {
    var model = ensureCustomModel(false);
    var validation = validateCreatorModel(model);
    if (!validation.ok) {
      setStatus(validation.errors.join(' '));
      if (state.wizard.guided) {
        state.wizard.step = 0; state.wizard.maxStep = 0;
      }
      refreshWizard();
      return false;
    }
    saveLocal(); refreshLibrary(); closeWizard();
    setStatus('Modelo próprio salvo na biblioteca local e pronto para testar.');
    return true;
  }

  // ---- Gerar via IA (item/parte do Wizard) ----
  // Prompt direcionado ao tipo de item; resultado é rascunho para
  // aceitar/regenerar/descartar, nunca sobrescreve sem confirmação.
  // IA desabilitada no Studio (bt_ai_disabled): botão não aparece e o
  // servidor bloqueia /api/image com ai_disabled.
  function aiButtonsVisible(aiDisabled) { return !aiDisabled; }
  function aiDisabledNow() {
    return !!(window.btAiDisabled && window.btAiDisabled());
  }
  function refreshAiButtons() {
    var visible = aiButtonsVisible(aiDisabledNow());
    document.querySelectorAll('.vtuber-ai-btn').forEach(function (btn) {
      btn.hidden = !visible;
      btn.style.display = visible ? '' : 'none';
    });
  }
  window.btVtuberRefreshAiButtons = refreshAiButtons;
  function aiAssetPrompt(kind, opts) {
    opts = opts || {};
    var subject = {
      'view:front': 'front-facing bust portrait of the character, head and shoulders, looking at camera',
      'view:left': 'bust portrait of the same character with head turned to her left, three-quarter view',
      'view:right': 'bust portrait of the same character with head turned to her right, three-quarter view',
      'view:up': 'bust portrait of the same character looking up, chin raised',
      'view:down': 'bust portrait of the same character looking down, chin lowered',
      'part:eyeL': 'a single left anime eye, isolated, front view',
      'part:eyeR': 'a single right anime eye, isolated, front view',
      'part:browL': 'a single left eyebrow, isolated',
      'part:browR': 'a single right eyebrow, isolated',
      'part:mouth': 'a single anime mouth, isolated, front view',
      'part:earL': 'a single left ear accessory/part for a VTuber model, isolated',
      'part:earR': 'a single right ear accessory/part for a VTuber model, isolated',
      'part:tail': 'a single character tail, isolated, side curve, full tail visible',
      'part:bust': 'character torso/bust clothing piece without head, front view, isolated',
      'part:hairFront': 'front hair fringe piece for a VTuber model, isolated, no face',
      'part:hairBack': 'back hair piece for a VTuber model, isolated, no face',
      'part:face': 'blank anime face base without eyes, eyebrows or mouth, front view, isolated',
      'part:torso': 'neck, shoulders and upper torso clothing piece without head, front view, isolated',
      'part:crest': 'head crest/spikes accessory piece, isolated',
      'part:accessory': 'a single hair accessory, isolated',
      'part:backAccessory': 'a pair of wings or back accessory (tentacles, spider legs) behind the character, isolated, spread wide, no body',
      'part:handL': 'a single left hand and forearm, isolated, front view',
      'part:handR': 'a single right hand and forearm, isolated, front view',
      'item:earring': 'a single earring, isolated product shot',
      'item:necklace': 'a single necklace, isolated product shot, front view',
      'item:custom': 'a single accessory item for a VTuber model, isolated'
    }[kind];
    if (!subject && kind.indexOf('expr:') === 0) {
      var comp = kind.slice(5);
      var exprLabel = opts.expressionLabel || 'neutral';
      subject = {
        eyeL: 'a single left anime eye with a ' + exprLabel + ' expression, isolated, front view',
        eyeR: 'a single right anime eye with a ' + exprLabel + ' expression, isolated, front view',
        brows: 'a pair of eyebrows with a ' + exprLabel + ' expression, isolated, front view',
        mouth: 'a single anime mouth with a ' + exprLabel + ' expression, isolated, front view'
      }[comp] || 'facial feature, isolated';
    }
    if (!subject) subject = 'a single VTuber model part, isolated';
    var style = opts.style ? ' Character/style reference: ' + opts.style + '.' : '';
    var model = opts.modelName ? ' For the VTuber character "' + opts.modelName + '".' : '';
    return subject + '.' + model + style +
      ' Consistent anime VTuber art style, clean lineart, centered, fully inside frame,' +
      ' isolated asset on a transparent background (alpha channel), no background scenery,' +
      ' no text, no watermark, no logo, no extra characters, no frame border.';
  }
  function aiTargetOccupied(target) {
    var model = state.config.model;
    if (!model) return false;
    if (target.type === 'view') return !!model.views[target.id];
    if (target.type === 'part') return partHasImage(target.id);
    if (target.type === 'expr') {
      var e = model.expressions[target.expression];
      return !!(e && e.components && e.components[target.id]);
    }
    return false;
  }
  function applyAiDraft(draft) {
    var model = ensureCustomModel(false);
    var img = {
      dataUrl: draft.dataUrl, w: draft.w, h: draft.h,
      scale: 1, offsetX: 0, offsetY: 0
    };
    var t = draft.target;
    if (t.type === 'view') model.views[t.id] = img;
    else if (t.type === 'part') {
      var bone = state.rig.bones.find(function (b) { return b.id === t.id; });
      if (bone) bone.part = img;
      if (t.id === 'tail') model.tailEnabled = true;
    } else if (t.type === 'expr') {
      model.expressions[t.expression] =
        model.expressions[t.expression] || { components: {} };
      model.expressions[t.expression].components =
        model.expressions[t.expression].components || {};
      model.expressions[t.expression].components[t.id] = img;
    } else if (t.type === 'item') {
      if (model.items.length >= 24) { setStatus('Limite de 24 itens customizados.'); return false; }
      var presets = {
        earring: { name: 'Brinco', x: 168, y: 308, behavior: 'physics' },
        necklace: { name: 'Colar', x: 320, y: 468, behavior: 'body' },
        custom: { name: 'Item customizado', x: 320, y: 300, behavior: 'head' }
      };
      var preset = presets[t.id] || presets.custom;
      var item = Object.assign({}, img, {
        id: 'item-' + Date.now().toString(36), kind: t.id,
        name: preset.name + ' ' + (model.items.length + 1),
        x: preset.x, y: preset.y, rotOffset: 0, z: 20, visible: true,
        behavior: preset.behavior, intensity: 1, anchorX: 0.5, anchorY: 0.5
      });
      model.items.push(item);
      state.wizard.itemId = item.id;
    }
    saveLocal(); refreshWizard(); drawModal();
    return true;
  }
  function showAiDraft() {
    var box = $('vtuber-ai-draft');
    if (!box) return;
    var draft = state.aiDraft;
    box.hidden = !draft;
    if (!draft) return;
    var img = $('vtuber-ai-draft-img');
    if (img) img.src = draft.dataUrl;
    var label = $('vtuber-ai-draft-label');
    if (label) label.textContent = 'Rascunho gerado via IA para ' + draft.label +
      '. Aceitar aplica ao modelo; descartar não muda nada.';
  }
  function generateAiAsset(target, label) {
    if (aiDisabledNow()) {
      setStatus('Recursos de IA desativados nas Configurações do Studio.');
      refreshAiButtons();
      return;
    }
    var model = ensureCustomModel(false);
    var exprDef = target.type === 'expr'
      ? EXPRESSION_DEFS.find(function (e) { return e.id === target.expression; }) : null;
    var kind = target.type + ':' + target.id;
    var prompt = aiAssetPrompt(kind, {
      modelName: model.name, style: model.aiStyle,
      expressionLabel: exprDef ? exprDef.label : ''
    });
    var providerSel = $('img-provider');
    var provider = (providerSel && providerSel.value) || 'pollinations';
    setStatus('Gerando via IA (' + provider + '): ' + label + '…');
    var payload = {
      prompt: prompt, provider: provider, transparent: true,
      ai_disabled: aiDisabledNow(), aspect: '1:1'
    };
    if (provider !== 'pollinations' && model.views.front) {
      payload.reference_data = model.views.front.dataUrl;
    }
    fetch('/api/image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().then(function (data) { return { ok: r.ok, data: data }; });
    }).then(function (res) {
      var dataUrl = res.data && (res.data.data_url ||
        (res.data.images && res.data.images[0] && res.data.images[0].data_url));
      if (!res.ok || !dataUrl) {
        var msg = (res.data && (res.data.message || res.data.error)) ||
          'nenhum provedor de imagem respondeu';
        setStatus('Não consegui gerar via IA: ' + msg +
          '. Confira o provedor configurado ou envie uma imagem manualmente.');
        return;
      }
      var img = new Image();
      img.onload = function () {
        state.aiDraft = {
          dataUrl: dataUrl, w: img.naturalWidth,
          h: img.naturalHeight, target: target, label: label
        };
        showAiDraft();
        setStatus('Rascunho pronto: aceite, regenere ou descarte. Nada foi sobrescrito.');
      };
      img.src = dataUrl;
    }).catch(function () {
      setStatus('Não consegui gerar via IA: provedor indisponível. ' +
        'Confira a configuração ou envie uma imagem manualmente.');
    });
  }
  function bindAiButtons(root) {
    (root || document).querySelectorAll('.vtuber-ai-btn[data-ai-target]')
      .forEach(function (btn) {
        if (btn.dataset.aiBound) return;
        btn.dataset.aiBound = '1';
        btn.addEventListener('click', function () {
          var parts = btn.getAttribute('data-ai-target').split(':');
          var target = { type: parts[0], id: parts[1] };
          if (target.type === 'expr') {
            target.expression = $('vtuber-expression-select').value;
          }
          if (target.type === 'part' && target.id === 'selected') {
            var bone = selectedPartBone();
            if (!bone) return;
            target.id = bone.id;
          }
          generateAiAsset(target, btn.getAttribute('data-ai-label') || target.id);
        });
      });
    refreshAiButtons();
  }

  function bindWizard() {
    var panel = $('vtuber-wizard');
    if (!panel || panel.dataset.bound) return;
    panel.dataset.bound = '1';
    $('vtuber-new').addEventListener('click', function () { startCustom(false); });
    $('vtuber-wizard-open').addEventListener('click', function () {
      if (state.config.example === 'custom' && state.config.model) openWizard(true);
      else startCustom(true);
    });
    var wizClose = $('vtuber-wizard-close');
    if (wizClose) wizClose.addEventListener('click', closeWizard);
    var wizOverlay = $('vtuber-wizard-overlay');
    if (wizOverlay) wizOverlay.addEventListener('click', function (ev) {
      if (ev.target === wizOverlay) closeWizard();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && state.wizard.open) closeWizard();
    });
    var wizPartSel = $('vtuber-wizard-part-select');
    if (wizPartSel) wizPartSel.addEventListener('change', function () {
      var main = $('vtuber-part-select');
      if (main) main.value = wizPartSel.value;
      refreshPartEditor();
    });
    document.querySelectorAll('[data-vtuber-step]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setWizardStep(Number(btn.getAttribute('data-vtuber-step')));
      });
    });
    $('vtuber-wizard-back').addEventListener('click', function () {
      setWizardStep(state.wizard.step - 1);
    });
    $('vtuber-wizard-next').addEventListener('click', advanceWizard);
    $('vtuber-wizard-finish').addEventListener('click', finishCreator);
    var creatorSave = $('vtuber-creator-save');
    if (creatorSave) creatorSave.addEventListener('click', finishCreator);
    var modeToggle = $('vtuber-creator-mode-toggle');
    if (modeToggle) modeToggle.addEventListener('click', function () {
      switchCreatorMode(!state.wizard.guided);
    });
    $('vtuber-wizard-export').addEventListener('click', downloadConfig);
    var creatorExport = $('vtuber-creator-export');
    if (creatorExport) creatorExport.addEventListener('click', downloadConfig);
    var creatorImportFile = $('vtuber-creator-import-file');
    ['vtuber-creator-import-pick', 'vtuber-wizard-import-pick'].forEach(function (id) {
      var pick = $(id);
      if (pick && creatorImportFile) {
        pick.addEventListener('click', function () { creatorImportFile.click(); });
      }
    });
    if (creatorImportFile) {
      creatorImportFile.addEventListener('change', function (ev) {
        importConfig(ev.target.files[0], { fromCreator: true });
        ev.target.value = '';
      });
    }
    bindAiButtons(document);
    var aiAccept = $('vtuber-ai-accept');
    if (aiAccept) aiAccept.addEventListener('click', function () {
      var draft = state.aiDraft;
      if (!draft) return;
      if (aiTargetOccupied(draft.target) &&
        !window.confirm('Já existe imagem em "' + draft.label +
          '". Substituir pela gerada via IA?')) return;
      if (applyAiDraft(draft)) {
        state.aiDraft = null; showAiDraft();
        setStatus('Asset de IA aplicado: ' + draft.label + '.');
      }
    });
    var aiRegen = $('vtuber-ai-regenerate');
    if (aiRegen) aiRegen.addEventListener('click', function () {
      if (state.aiDraft) generateAiAsset(state.aiDraft.target, state.aiDraft.label);
    });
    var aiDiscard = $('vtuber-ai-discard');
    if (aiDiscard) aiDiscard.addEventListener('click', function () {
      state.aiDraft = null; showAiDraft();
      setStatus('Rascunho de IA descartado; modelo sem alteração.');
    });
    var aiStyle = $('vtuber-ai-style');
    if (aiStyle) aiStyle.addEventListener('input', function (ev) {
      ensureCustomModel(false).aiStyle = ev.target.value.slice(0, 240);
      saveLocal();
    });
    $('vtuber-model-name').addEventListener('input', function (ev) {
      ensureCustomModel(false).name = ev.target.value.slice(0, 80); saveLocal();
    });
    $('vtuber-base-visible').addEventListener('change', function (ev) {
      ensureCustomModel(false).baseVisible = !!ev.target.checked; saveLocal(); drawModal();
    });
    $('vtuber-base-opacity').addEventListener('input', function (ev) {
      ensureCustomModel(false).baseOpacity = clamp(Number(ev.target.value) / 100, 0, 1);
      saveLocal(); drawModal();
    });
    $('vtuber-part-select').addEventListener('change', refreshPartEditor);
    $('vtuber-part-from-front').addEventListener('click', function () {
      var model = ensureCustomModel(false), bone = selectedPartBone();
      var def = PART_DEFS.find(function (d) { return d.id === bone.id; });
      if (!model.views.front) { setStatus('Envie a frontal antes de recortar.'); return; }
      bone.part = Object.assign({}, model.views.front, { sourceRect: def.crop.slice() });
      saveLocal(); refreshWizard(); drawModal();
      setStatus('Parte "' + bone.name + '" recortada da imagem frontal.');
    });
    $('vtuber-part-clear').addEventListener('click', function () {
      var bone = selectedPartBone(); if (bone) bone.part = null;
      saveLocal(); refreshWizard(); drawModal();
    });
    [['vtuber-part-x', 'offsetX', 1], ['vtuber-part-y', 'offsetY', 1],
    ['vtuber-part-scale', 'scale', 0.01], ['vtuber-part-rot', 'rotOffset', 1],
    ['vtuber-part-z', 'z', 1], ['vtuber-part-anchor-x', 'anchorX', 0.01],
    ['vtuber-part-anchor-y', 'anchorY', 0.01]].forEach(function (row) {
      $(row[0]).addEventListener('input', function (ev) {
        updatePartSetting(row[1], Number(ev.target.value) * row[2]);
      });
    });
    $('vtuber-part-visible').addEventListener('change', function (ev) {
      updatePartSetting('visible', !!ev.target.checked);
    });
    $('vtuber-expression-select').addEventListener('change', function () {
      refreshWizard();
    });
    document.querySelectorAll('[data-expr-comp-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = document.querySelector(
          '[data-expr-comp-file="' + btn.getAttribute('data-expr-comp-pick') + '"]');
        if (input) input.click();
      });
    });
    document.querySelectorAll('[data-expr-comp-file]').forEach(function (input) {
      input.addEventListener('change', function (ev) {
        var compId = input.getAttribute('data-expr-comp-file');
        var exprId = $('vtuber-expression-select').value;
        readImageFile(ev.target.files[0], function (dataUrl, w, h) {
          var model = ensureCustomModel(false);
          model.expressions[exprId] = model.expressions[exprId] || { components: {} };
          model.expressions[exprId].components = model.expressions[exprId].components || {};
          model.expressions[exprId].components[compId] =
            { dataUrl: dataUrl, w: w, h: h, scale: 1, offsetX: 0, offsetY: 0 };
          saveLocal(); refreshWizard(); drawModal();
        });
        ev.target.value = '';
      });
    });
    document.querySelectorAll('[data-expr-comp-front]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var compId = btn.getAttribute('data-expr-comp-front');
        var comp = EXPRESSION_COMPONENTS.find(function (c) { return c.id === compId; });
        var model = ensureCustomModel(false);
        var exprId = $('vtuber-expression-select').value;
        if (!model.views.front) { setStatus('Envie a frontal antes de recortar.'); return; }
        model.expressions[exprId] = model.expressions[exprId] || { components: {} };
        model.expressions[exprId].components = model.expressions[exprId].components || {};
        model.expressions[exprId].components[compId] =
          Object.assign({}, model.views.front, { sourceRect: comp.crop.slice() });
        saveLocal(); refreshWizard(); drawModal();
        setStatus(comp.label + ' da expressão recortado da frontal.');
      });
    });
    document.querySelectorAll('[data-expr-comp-clear]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var compId = btn.getAttribute('data-expr-comp-clear');
        var model = ensureCustomModel(false);
        var expr = model.expressions[$('vtuber-expression-select').value];
        if (expr && expr.components) delete expr.components[compId];
        saveLocal(); refreshWizard(); drawModal();
      });
    });
    $('vtuber-expression-clear').addEventListener('click', function () {
      delete ensureCustomModel(false).expressions[$('vtuber-expression-select').value];
      saveLocal(); refreshWizard(); drawModal();
    });
    document.querySelectorAll('[data-eye-closed-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = document.querySelector(
          '[data-eye-closed-file="' + btn.getAttribute('data-eye-closed-pick') + '"]');
        if (input) input.click();
      });
    });
    document.querySelectorAll('[data-eye-closed-file]').forEach(function (input) {
      input.addEventListener('change', function (ev) {
        var eyeId = input.getAttribute('data-eye-closed-file');
        readImageFile(ev.target.files[0], function (dataUrl, w, h) {
          var model = ensureCustomModel(false);
          model.eyeClosed = model.eyeClosed || { eyeL: null, eyeR: null };
          model.eyeClosed[eyeId] =
            { dataUrl: dataUrl, w: w, h: h, scale: 1, offsetX: 0, offsetY: 0 };
          saveLocal(); refreshWizard(); drawModal();
          setStatus('Olho fechado aplicado: piscar troca sem achatar.');
        });
        ev.target.value = '';
      });
    });
    $('vtuber-expression-sheet').addEventListener('change', function (ev) {
      readImageFile(ev.target.files[0], function (dataUrl, w, h) {
        var model = ensureCustomModel(false);
        // Folha 3x3: cada célula vira expressão completa, recortando
        // olhos/sobrancelhas/boca de dentro da célula.
        EXPRESSION_DEFS.slice(0, 9).forEach(function (expr, idx) {
          var cell = [(idx % 3) / 3, Math.floor(idx / 3) / 3, 1 / 3, 1 / 3];
          var components = {};
          EXPRESSION_COMPONENTS.forEach(function (comp) {
            components[comp.id] = {
              dataUrl: dataUrl, w: w, h: h, scale: 1,
              offsetX: 0, offsetY: 0,
              sourceRect: [cell[0] + comp.crop[0] * cell[2],
              cell[1] + comp.crop[1] * cell[3],
              comp.crop[2] * cell[2], comp.crop[3] * cell[3]]
            };
          });
          model.expressions[expr.id] = { components: components };
        });
        saveLocal(); refreshWizard(); drawModal();
        setStatus('Folha 3×3 mapeada: olhos, sobrancelhas e boca de cada expressão.');
      });
      ev.target.value = '';
    });
    $('vtuber-ear-position').addEventListener('change', function (ev) {
      ensureCustomModel(false).ears.position = ev.target.value; saveLocal(); drawModal();
    });
    $('vtuber-ear-idle').addEventListener('change', function (ev) {
      ensureCustomModel(false).ears.idle = ev.target.value; saveLocal(); drawModal();
    });
    $('vtuber-ear-intensity').addEventListener('input', function (ev) {
      ensureCustomModel(false).ears.intensity = clamp(Number(ev.target.value) / 100, 0, 2);
      saveLocal();
    });
    $('vtuber-tail-enabled').addEventListener('change', function (ev) {
      ensureCustomModel(false).tailEnabled = !!ev.target.checked; saveLocal(); drawModal();
    });
    $('vtuber-bust-preset').addEventListener('change', function (ev) {
      ensureCustomModel(false).physics.bustPreset = ev.target.value; saveLocal(); drawModal();
    });
    $('vtuber-bust-intensity').addEventListener('input', function (ev) {
      ensureCustomModel(false).physics.bustIntensity =
        clamp(Number(ev.target.value) / 100, 0, 2.5); saveLocal();
    });
    Object.keys(PHYSICS_SLOTS).forEach(function (slotId) {
      var slot = PHYSICS_SLOTS[slotId];
      var presetEl = $('vtuber-physics-' + slotId + '-preset');
      if (presetEl) presetEl.addEventListener('change', function (ev) {
        ensureCustomModel(false).physics[slot.preset] = ev.target.value;
        saveLocal(); drawModal();
      });
      var intEl = $('vtuber-physics-' + slotId + '-intensity');
      if (intEl) intEl.addEventListener('input', function (ev) {
        ensureCustomModel(false).physics[slot.intensity] =
          clamp(Number(ev.target.value) / 100, 0, 2.5); saveLocal();
      });
    });
    ['vtuber-character-rotation', 'vtuber-creator-character-rotation']
      .forEach(function (id) {
        var el = $(id);
        if (el) el.addEventListener('input', function (ev) {
          setLayerOption('characterRotation', clampRotation(ev.target.value));
        });
      });
    [['vtuber-creator-fringe-front', 'fringeFront'],
    ['vtuber-creator-tail-front', 'tailFront']].forEach(function (row) {
      var el = $(row[0]);
      if (el) el.addEventListener('change', function (ev) {
        setLayerOption(row[1], ev.target.checked);
      });
    });
    document.querySelectorAll('[data-vtuber-add-part]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var partId = btn.getAttribute('data-vtuber-add-part');
        var input = $('vtuber-body-part-file');
        if (!input) return;
        input.dataset.partId = partId;
        input.click();
      });
    });
    var bodyPartFile = $('vtuber-body-part-file');
    if (bodyPartFile) bodyPartFile.addEventListener('change', function (ev) {
      var partId = bodyPartFile.dataset.partId;
      readImageFile(ev.target.files[0], function (dataUrl, w, h) {
        ensureCustomModel(false);
        var bone = state.rig.bones.find(function (b) { return b.id === partId; });
        if (!bone) return;
        bone.part = { dataUrl: dataUrl, w: w, h: h, scale: 1, offsetX: 0, offsetY: 0 };
        if (partId === 'tail') state.config.model.tailEnabled = true;
        saveLocal(); refreshWizard(); drawModal();
        setStatus(bone.name + ' adicionado e visível no preview.');
      });
      ev.target.value = '';
    });
    document.querySelectorAll('[data-vtuber-add-item-kind]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = $('vtuber-item-file');
        if (input) { input.dataset.kind = btn.getAttribute('data-vtuber-add-item-kind'); input.click(); }
      });
    });
    $('vtuber-item-pick').addEventListener('click', function () {
      var input = $('vtuber-item-file');
      if (input) { input.dataset.kind = 'custom'; input.click(); }
    });
    $('vtuber-item-file').addEventListener('change', function (ev) {
      readImageFile(ev.target.files[0], function (dataUrl, w, h) {
        var model = ensureCustomModel(false);
        if (model.items.length >= 24) { setStatus('Limite de 24 itens customizados.'); return; }
        var kind = ev.target.dataset.kind || 'custom';
        var presets = {
          earring: { name: 'Brinco', x: 168, y: 308, behavior: 'physics' },
          necklace: { name: 'Colar', x: 320, y: 468, behavior: 'body' },
          custom: { name: 'Item customizado', x: 320, y: 300, behavior: 'head' }
        };
        var preset = presets[kind] || presets.custom;
        var item = {
          id: 'item-' + Date.now().toString(36),
          name: preset.name + ' ' + (model.items.length + 1), kind: kind,
          dataUrl: dataUrl, w: w, h: h, x: preset.x, y: preset.y,
          scale: 1, offsetX: 0, offsetY: 0, rotOffset: 0, z: 20, visible: true,
          behavior: preset.behavior, intensity: 1, anchorX: 0.5, anchorY: 0.5
        };
        model.items.push(item); state.wizard.itemId = item.id;
        saveLocal(); refreshWizard(); drawModal();
      });
      ev.target.value = '';
    });
    $('vtuber-item-select').addEventListener('change', function (ev) {
      state.wizard.itemId = ev.target.value; refreshItemEditor();
    });
    $('vtuber-item-duplicate').addEventListener('click', function () {
      var item = selectedItem(), model = ensureCustomModel(false);
      if (!item || model.items.length >= 24) return;
      var copy = JSON.parse(JSON.stringify(item));
      copy.id = 'item-' + Date.now().toString(36); copy.name += ' cópia';
      copy.x += 24; copy.y += 24; model.items.push(copy);
      state.wizard.itemId = copy.id; saveLocal(); refreshWizard(); drawModal();
    });
    $('vtuber-item-remove').addEventListener('click', function () {
      var item = selectedItem(), model = ensureCustomModel(false);
      if (!item) return;
      model.items = model.items.filter(function (i) { return i.id !== item.id; });
      state.wizard.itemId = model.items[0] ? model.items[0].id : null;
      saveLocal(); refreshWizard(); drawModal();
    });
    $('vtuber-item-name').addEventListener('input', function (ev) {
      updateItem('name', ev.target.value.slice(0, 80)); refreshItemEditor();
    });
    $('vtuber-item-behavior').addEventListener('change', function (ev) {
      updateItem('behavior', ev.target.value);
    });
    $('vtuber-item-visible').addEventListener('change', function (ev) {
      updateItem('visible', !!ev.target.checked);
    });
    [['vtuber-item-x', 'x', 1], ['vtuber-item-y', 'y', 1],
    ['vtuber-item-scale', 'scale', 0.01], ['vtuber-item-rot', 'rotOffset', 1],
    ['vtuber-item-z', 'z', 1], ['vtuber-item-intensity', 'intensity', 0.01]]
      .forEach(function (row) {
        $(row[0]).addEventListener('input', function (ev) {
          updateItem(row[1], Number(ev.target.value) * row[2]);
        });
      });
  }

  function refreshKeyframeList() {
    var info = $('vtuber-keyframe-info'), list = $('vtuber-keyframe-list');
    var api = window.vidVtuberTimeline;
    if (!info || !list) return;
    if (!api) {
      info.textContent = 'Editor de vídeo ainda não carregado.';
      list.innerHTML = '';
      return;
    }
    var data = api.list(configFromRig(state.rig, state.config));
    info.textContent = 'Projeto de vídeo: ' + data.fps + ' fps, ' +
      data.totalFrames + ' frames, playhead no frame ' + data.curFrame +
      ', camada alvo “' + data.targetLayerName + '”' +
      (data.layerName ? ' (já existe).' : ' (será criada ao adicionar).');
    list.innerHTML = '';
    if (!data.keyframes.length) {
      var empty = document.createElement('p');
      empty.className = 'ref-name';
      empty.textContent = 'Nenhum keyframe VTuber ainda. Ajuste a pose e clique em Adicionar para keyframe.';
      list.appendChild(empty);
      return;
    }
    data.keyframes.forEach(function (kf, index) {
      var row = document.createElement('div');
      row.className = 'vtuber-keyframe-row';
      var label = document.createElement('span');
      label.textContent = '#' + (index + 1) + ' · frame ' + kf.frame +
        ' · hold ' + kf.holdFrames + 'f → interpola ' + kf.transitionFrames + 'f';
      row.appendChild(label);
      [['holdFrames', 'Hold', kf.holdFrames], ['transitionFrames', 'Transição', kf.transitionFrames]]
        .forEach(function (field) {
          var lab = document.createElement('label');
          lab.textContent = field[1] + ' ';
          var input = document.createElement('input');
          input.type = 'number'; input.min = field[0] === 'holdFrames' ? '1' : '0';
          input.max = '3600'; input.value = String(field[2]);
          input.setAttribute('aria-label', field[1] + ' do keyframe ' + (index + 1) + ' em frames');
          input.addEventListener('change', function () {
            var patch = {}; patch[field[0]] = Number(input.value);
            api.update(index, patch, configFromRig(state.rig, state.config)); refreshKeyframeList();
          });
          lab.appendChild(input); row.appendChild(lab);
        });
      [['↑', -1, 'Mover keyframe para cima'], ['↓', 1, 'Mover keyframe para baixo']]
        .forEach(function (move) {
          var btn = document.createElement('button');
          btn.type = 'button'; btn.className = 'mini-btn'; btn.textContent = move[0];
          btn.title = move[2];
          btn.disabled = index + move[1] < 0 || index + move[1] >= data.keyframes.length;
          btn.addEventListener('click', function () {
            api.move(index, move[1], configFromRig(state.rig, state.config)); refreshKeyframeList();
          });
          row.appendChild(btn);
        });
      var remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'mini-btn'; remove.textContent = 'Remover';
      remove.addEventListener('click', function () {
        api.remove(index, configFromRig(state.rig, state.config)); refreshKeyframeList();
        setStatus('Keyframe VTuber removido da timeline.');
      });
      row.appendChild(remove);
      list.appendChild(row);
    });
  }
  function addCurrentKeyframe() {
    var api = window.vidVtuberTimeline;
    if (!api) { setStatus('Editor de vídeo ainda não carregado.'); return; }
    var hold = Number(($('vtuber-keyframe-hold') || {}).value || 12);
    var trans = Number(($('vtuber-keyframe-transition') || {}).value || 6);
    var result = api.add({
      params: normalizeParams(state.current),
      config: configFromRig(state.rig, state.config),
      holdFrames: hold, transitionFrames: trans
    });
    refreshKeyframeList();
    setStatus('Keyframe VTuber adicionado na camada “' + result.layerName +
      '”, frame ' + result.frame +
      ' (hold ' + result.holdFrames + 'f, interpolação ' +
      result.transitionFrames + 'f). A janela continua aberta.');
  }

  function bindModal() {
    if (!$('vtuber-overlay') || $('vtuber-overlay').dataset.bound) return;
    $('vtuber-overlay').dataset.bound = '1';
    document.querySelectorAll('[data-vtuber-param]').forEach(function (input) {
      input.addEventListener('input', function () {
        var pk = input.getAttribute('data-vtuber-param');
        if (pk === 'smile' || pk === 'brow' || pk === 'mouthOpen' || pk === 'blinkL' || pk === 'blinkR') {
          state.activeMoodId = null;
        }
        setParam(pk, Number(input.value) / 100);
      });
    });
    bindWizard();
    $('vtuber-close').addEventListener('click', close);
    $('vtuber-overlay').addEventListener('click', function (ev) {
      if (ev.target === $('vtuber-overlay')) close();
    });
    var moodSel = $('vtuber-mood-select');
    if (moodSel) {
      moodSel.addEventListener('change', function () {
        applyMoodPreset(moodSel.value || 'neutral');
      });
    }
    $('vtuber-reset').addEventListener('click', function () {
      state.activeMoodId = null;
      state.target = defaultParams(); state.current = defaultParams();
      if ($('vtuber-mood-select')) $('vtuber-mood-select').value = 'neutral';
      syncSliders(); drawModal(); postState(false); setStatus('Parâmetros simulados zerados.');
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
    [['vtuber-fringe-front', 'fringeFront'],
    ['vtuber-tail-front', 'tailFront']].forEach(function (row) {
      var el = $(row[0]);
      if (el) el.addEventListener('change', function (ev) {
        setLayerOption(row[1], ev.target.checked);
      });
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
    var exampleSel = $('vtuber-example-select');
    if (exampleSel) exampleSel.addEventListener('change', function (ev) {
      state.config.example = normalizeExample(ev.target.value);
      state.rig.example = state.config.example;
      if (state.config.example === 'custom') {
        ensureCustomModel(false);
      } else {
        state.rig.bones.forEach(function (b) { b.part = null; });
      }
      refreshMoodSelect();
      saveLocal(); drawModal(); postState(true);
      setStatus(EXAMPLE_DEFS[state.config.example].label + ' selecionado.');
    });
    $('vtuber-example').addEventListener('click', function () {
      state.rig.bones.forEach(function (b) { b.part = null; });
      saveLocal(); drawModal();
      setStatus(EXAMPLE_DEFS[normalizeExample(state.config.example)].label +
        ' restaurado.'); refreshWizard();
    });
    $('vtuber-export').addEventListener('click', downloadConfig);
    $('vtuber-import-file').addEventListener('change', function (ev) {
      importConfig(ev.target.files[0]); ev.target.value = '';
    });
    var kfAdd = $('vtuber-keyframe-add');
    if (kfAdd) kfAdd.addEventListener('click', addCurrentKeyframe);
    refreshKeyframeList();

    var cameraToggle = $('vtuber-camera-toggle');
    if (cameraToggle) {
      cameraToggle.addEventListener('change', function (ev) {
        setCameraPip(!!ev.target.checked);
        if (!ev.target.checked) {
          setStatus('Câmera desligada. Modo simulado continua funcionando.');
        }
      });
    }
    var cameraHide = $('vtuber-camera-pip-hide');
    if (cameraHide) {
      cameraHide.addEventListener('click', function () {
        state.cameraPipHidden = !state.cameraPipHidden;
        var pip = $('vtuber-camera-pip');
        if (pip) pip.classList.toggle('is-hidden', state.cameraPipHidden);
        cameraHide.setAttribute('aria-pressed',
          state.cameraPipHidden ? 'true' : 'false');
        cameraHide.setAttribute('aria-label', state.cameraPipHidden
          ? 'Mostrar câmera (rastreamento continua ligado)'
          : 'Ocultar câmera sem desligar o rastreamento');
        cameraHide.textContent = state.cameraPipHidden ? '🙈' : '👁';
      });
    }
    window.addEventListener('message', function (ev) {
      if (ev.origin !== location.origin || !ev.data ||
          ev.data.type !== 'bt-vtuber-camera-status') return;
      if (ev.data.status === 'error') {
        setCameraPip(false);
        setStatus(ev.data.message ||
          'Não foi possível ligar a câmera. Confira a permissão da webcam.');
      } else if (ev.data.status === 'active' && state.cameraPipOn) {
        var badge = $('vtuber-track-badge');
        if (badge) badge.textContent = '● Rastreamento ativo (câmera no PiP)';
        setStatus('● Câmera ligada no PiP: rastreando localmente, ' +
          'só parâmetros numéricos chegam à prévia.');
      } else if (ev.data.status === 'starting' && state.cameraPipOn) {
        setStatus(ev.data.message || 'Ligando a câmera...');
      }
    });
    $('vtuber-track-open').addEventListener('click', function () {
      var win = window.open('/vtuber-track.html', 'bt-vtuber-track',
        'width=520,height=760');
      setStatus(win
        ? 'Página de gravação aberta. Para só rastrear, use o checkbox 📷 Câmera / rastrear aqui na prévia.'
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
    } catch (e) { }
    function poll() {
      fetch('/api/vtuber/state?configRev=' + encodeURIComponent(configRev),
        { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(apply).catch(function () { });
    }
    poll();
    setInterval(poll, 125);
    var lastFrame = 0;
    (function frame(now) {
      if (!now || now - lastFrame >= 33) {
        lastFrame = now || 0;
        current = smoothParams(current, target, cfg.smoothing);
        renderMask(canvas.getContext('2d'), rig, current, canvas.width, canvas.height, {
          example: cfg.example, config: cfg,
          time: (window.performance && performance.now ? performance.now() : Date.now()) / 1000,
          onAssetLoad: function () { }
        });
      }
      requestAnimationFrame(frame);
    })(0);
  }

  function initTrack() {
    var embed = !!(document.body && document.body.dataset.vtuberEmbed);
    var startBtn = $('vtuber-track-start');
    if (!startBtn && !embed) return;
    var stopBtn = $('vtuber-track-stop');
    var recStartBtn = $('vtuber-track-rec-start');
    var recStopBtn = $('vtuber-track-rec-stop');
    var recMicChk = $('vtuber-track-rec-mic');
    var recTimerEl = $('vtuber-track-rec-timer');
    var recDl = $('vtuber-track-rec-dl');
    var backBtn = $('vtuber-track-back');
    var video = $('vtuber-track-video');
    var trackCanvas = $('vtuber-track-canvas');
    var showCam = $('vtuber-track-show-cam');
    var status = $('vtuber-track-status');
    var stream = null, landmarker = null, running = false, lastDetect = 0, lastPost = 0;
    // Uma abertura por vez: 'starting' + geração invalidam aberturas
    // canceladas no meio (desmarcar/fechar durante download/permissão
    // não pode deixar câmera/MediaPipe zumbis ligando depois).
    var starting = false, startGen = 0, detectErrors = 0;
    var camToken = 'vtuber-' + Math.random().toString(36).slice(2);
    var camHeartbeatId = 0, postChannel = null;
    var mediaRecorder = null, recChunks = [], recStream = null, recMicStream = null, recRaf = 0, recTimerId = 0, recStartedAt = 0, recHasAudio = false, recBlobUrl = '';
    var recStarting = false, recLastDraw = 0;
    var mirror = true;
    var trackCfg = sanitizeConfig(state.config);
    var trackRig = createMaskRig();
    applyConfigToRig(trackRig, trackCfg);
    var trackParams = defaultParams();
    function drawTrackPreview(nowMs) {
      if (!trackCanvas) return;
      renderMask(trackCanvas.getContext('2d'), trackRig, trackParams, trackCanvas.width, trackCanvas.height, {
        example: trackCfg.example, config: trackCfg,
        time: (nowMs || Date.now()) / 1000,
        onAssetLoad: function () { drawTrackPreview(); }
      });
    }
    if (showCam && video) {
      showCam.addEventListener('change', function () {
        video.style.display = showCam.checked ? '' : 'none';
      });
    }
    function notifyParent(kind, msg) {
      if (!embed || !window.parent || window.parent === window) return;
      try {
        window.parent.postMessage({ type: 'bt-vtuber-camera-status',
          status: kind, message: msg }, location.origin);
      } catch (e) { }
    }
    function say(msg) { if (status) status.textContent = msg; }
    function setMirror(value) {
      mirror = value !== false;
      if (video) video.style.transform = mirror ? 'scaleX(-1)' : 'none';
    }
    try {
      var cfgChannel = new BroadcastChannel(CHANNEL);
      cfgChannel.onmessage = function (ev) {
        if (!ev.data) return;
        if (ev.data.config) {
          trackCfg = sanitizeConfig(ev.data.config);
          applyConfigToRig(trackRig, trackCfg);
          setMirror(trackCfg.mirror);
          drawTrackPreview();
        }
        if (ev.data.params && !running) {
          Object.keys(trackParams).forEach(function (k) {
            if (ev.data.params[k] != null) trackParams[k] = ev.data.params[k];
          });
          drawTrackPreview();
        }
      };
    } catch (e) { }
    fetch('/api/vtuber/state', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (d && d.config) {
        trackCfg = sanitizeConfig(d.config);
        applyConfigToRig(trackRig, trackCfg);
        setMirror(trackCfg.mirror);
      }
      drawTrackPreview();
    }).catch(function () { drawTrackPreview(); });
    function post(params) {
      var alpha = clamp(1 - (trackCfg.smoothing != null ? trackCfg.smoothing : 0.55), 0.1, 1);
      Object.keys(trackParams).forEach(function (k) {
        if (params[k] != null) trackParams[k] = trackParams[k] + (params[k] - trackParams[k]) * alpha;
      });
      drawTrackPreview();
      var now = Date.now();
      if (now - lastPost < 80) return;
      lastPost = now;
      var payload = { source: 'tracking', params: params };
      try {
        if (!postChannel) postChannel = new BroadcastChannel(CHANNEL);
        postChannel.postMessage(payload);
      } catch (e) { }
      fetch('/api/vtuber/state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(function () { });
    }
    function withTimeout(promise, ms, label, onLate) {
      return new Promise(function (resolve, reject) {
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          var err = new Error(label + ' demorou demais (timeout)');
          err.name = 'TimeoutError';
          reject(err);
        }, ms);
        Promise.resolve(promise).then(function (v) {
          if (done) { if (onLate) { try { onLate(v); } catch (e) { } } return; }
          done = true; clearTimeout(timer); resolve(v);
        }, function (e) {
          if (done) return;
          done = true; clearTimeout(timer); reject(e);
        });
      });
    }
    function stopStreamTracks(s) {
      if (s) s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
    }
    function markCameraActive() {
      function beat() {
        try {
          localStorage.setItem('biazzitech.camera.active', JSON.stringify(
            { kind: 'vtuber', token: camToken, ts: Date.now() }));
        } catch (e) { }
      }
      beat();
      if (camHeartbeatId) clearInterval(camHeartbeatId);
      camHeartbeatId = setInterval(beat, 2000);
    }
    function clearCameraActive() {
      if (camHeartbeatId) { clearInterval(camHeartbeatId); camHeartbeatId = 0; }
      try {
        var d = JSON.parse(localStorage.getItem('biazzitech.camera.active') || 'null');
        if (d && d.token === camToken) {
          localStorage.removeItem('biazzitech.camera.active');
        }
      } catch (e) { }
    }
    function stop() {
      var wasRunning = running || starting;
      startGen++;  // invalida abertura em andamento
      starting = false;
      running = false;
      clearCameraActive();
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
      if (video) video.srcObject = null;
      if (landmarker && landmarker.close) {
        try { landmarker.close(); } catch (e) { }
      }
      landmarker = null;
      if (startBtn) startBtn.disabled = false;
      if (stopBtn) stopBtn.disabled = true;
      say('Webcam desligada. Nenhum frame foi enviado ou gravado.');
      if (wasRunning) notifyParent('stopped', 'Webcam desligada.');
    }
    async function start() {
      if (running || starting) return;  // trava: uma abertura por vez
      if (otherCameraActive('vtuber')) {
        var busyMsg = '⚠ Já há uma câmera ativa (captura de vídeo). ' +
          'Pare a captura antes de ligar o rastreamento.';
        say(busyMsg); notifyParent('error', busyMsg);
        return;
      }
      var gen = ++startGen;
      starting = true;
      detectErrors = 0;
      if (startBtn) startBtn.disabled = true;
      if (stopBtn) stopBtn.disabled = false;  // permite cancelar abrindo
      say('Baixando o módulo opcional MediaPipe Face Landmarker e pedindo a webcam...');
      notifyParent('starting',
        'Ligando a câmera no PiP: baixando o módulo opcional MediaPipe e pedindo a webcam...');
      var localLandmarker = null, localStream = null;
      function cancelled() { return gen !== startGen; }
      function cleanupLocal() {
        stopStreamTracks(localStream); localStream = null;
        if (localLandmarker && localLandmarker.close) {
          try { localLandmarker.close(); } catch (e) { }
        }
        localLandmarker = null;
      }
      try {
        try {
          var stateRes = await withTimeout(
            fetch('/api/vtuber/state', { cache: 'no-store' }), 5000, 'Estado VTuber');
          var stateData = stateRes.ok ? await stateRes.json() : null;
          if (stateData && stateData.config) setMirror(stateData.config.mirror);
        } catch (e) { }
        if (cancelled()) { cleanupLocal(); return; }
        var vision = await withTimeout(import(MEDIAPIPE_BUNDLE), 30000,
          'Download do módulo MediaPipe');
        if (cancelled()) { cleanupLocal(); return; }
        var resolver = await withTimeout(
          vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM), 30000,
          'Inicialização do MediaPipe');
        if (cancelled()) { cleanupLocal(); return; }
        // Delegate CPU primeiro: GPU em iGPU antiga pode derrubar o
        // navegador/máquina inteira (crash não capturável). GPU só como
        // fallback se o CPU nem criar. Inferência leve: 320x240, ~10 fps.
        var options = {
          baseOptions: { modelAssetPath: MEDIAPIPE_MODEL, delegate: 'CPU' },
          runningMode: 'VIDEO', numFaces: 1,
          outputFaceBlendshapes: true,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5
        };
        try {
          localLandmarker = await withTimeout(
            vision.FaceLandmarker.createFromOptions(resolver, options),
            30000, 'Criação do rastreador (CPU)');
        } catch (cpuErr) {
          if (cancelled()) { cleanupLocal(); return; }
          options.baseOptions.delegate = 'GPU';
          localLandmarker = await withTimeout(
            vision.FaceLandmarker.createFromOptions(resolver, options),
            30000, 'Criação do rastreador (GPU)',
            function (late) { if (late && late.close) late.close(); });
        }
        if (cancelled()) { cleanupLocal(); return; }
        localStream = await withTimeout(navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            width: { ideal: 320, max: 640 }, height: { ideal: 240, max: 480 },
            frameRate: { ideal: 15, max: 15 }, facingMode: 'user'
          }
        }), 60000, 'Permissão da webcam', stopStreamTracks);
        if (cancelled()) { cleanupLocal(); return; }
        landmarker = localLandmarker; localLandmarker = null;
        stream = localStream; localStream = null;
        video.srcObject = stream;
        await withTimeout(video.play(), 10000, 'Prévia da webcam');
        if (cancelled()) { stop(); return; }
        starting = false;
        running = true;
        markCameraActive();
        if (stopBtn) stopBtn.disabled = false;
        say('● Webcam ligada: rastreando localmente. Só parâmetros numéricos saem desta página.');
        notifyParent('active', 'Webcam ligada e rastreando.');
        (function frame(now) {
          if (!running) return;
          // Throttle de inferência (~10 fps) e pausa com aba oculta:
          // hardware modesto não aguenta detectForVideo a cada rAF.
          if (!document.hidden && video.readyState >= 2 &&
              now - lastDetect >= 100) {
            lastDetect = now;
            try {
              var result = landmarker.detectForVideo(video, now);
              detectErrors = 0;
              var params = paramsFromFaceMesh(result, { mirror: mirror });
              if (params) post(params);
            } catch (e) {
              detectErrors++;
              if (detectErrors >= 30) {
                stop();
                var failMsg = 'Rastreamento interrompido: a inferência ' +
                  'falhou repetidamente nesta máquina. Webcam desligada; ' +
                  'o modo simulado continua funcionando.';
                say(failMsg); notifyParent('error', failMsg);
                return;
              }
            }
          }
          requestAnimationFrame(frame);
        })(performance.now());
      } catch (err) {
        cleanupLocal();
        if (cancelled()) return;
        stop();
        var errMsg = 'Não foi possível iniciar o rastreamento (' +
          (err && err.name ? err.name : 'erro') +
          '). Confira permissão da webcam, internet para o módulo opcional e tente de novo; o modo simulado continua funcionando.';
        say(errMsg);
        notifyParent('error', errMsg);
      } finally {
        if (gen === startGen) starting = false;
      }
    }
    function pickRecMime(hasAudio) {
      if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
      // VP8 antes do VP9: encode mais leve em CPU antiga/modesta.
      var candidates = hasAudio
        ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
        : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];
      for (var i = 0; i < candidates.length; i++) {
        if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      }
      return '';
    }
    function updateRecTimer() {
      if (!recTimerEl) return;
      var sec = Math.max(0, Math.floor((Date.now() - recStartedAt) / 1000));
      var mm = String(Math.floor(sec / 60)).padStart(2, '0');
      var ss = String(sec % 60).padStart(2, '0');
      recTimerEl.textContent = mm + ':' + ss;
    }
    async function startRecording() {
      if (!trackCanvas || !trackCanvas.captureStream || typeof MediaRecorder === 'undefined') {
        say('Gravação direta do canvas não é suportada neste navegador.');
        return;
      }
      if (recStarting) return;  // trava contra clique duplo
      if (mediaRecorder && mediaRecorder.state === 'recording') return;
      recStarting = true;
      if (recStartBtn) recStartBtn.disabled = true;
      try {
        recChunks = [];
        recHasAudio = false;
        if (recBlobUrl) { try { URL.revokeObjectURL(recBlobUrl); } catch (e) { } recBlobUrl = ''; }
        if (recDl) recDl.style.display = 'none';
        var canvasStream = trackCanvas.captureStream(24);
        var tracks = canvasStream.getVideoTracks().slice();
        if (recMicChk && recMicChk.checked && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          try {
            recMicStream = await withTimeout(navigator.mediaDevices.getUserMedia({ audio: true, video: false }), 20000, 'Permissão do microfone', stopStreamTracks);
            recMicStream.getAudioTracks().forEach(function (t) { tracks.push(t); recHasAudio = true; });
          } catch (micErr) {
            recMicStream = null;
          }
        }
        recStream = new MediaStream(tracks);
        var mime = pickRecMime(recHasAudio);
        mediaRecorder = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
        mediaRecorder.ondataavailable = function (ev) {
          if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
        };
        mediaRecorder.onstop = async function () {
          if (recRaf) { cancelAnimationFrame(recRaf); recRaf = 0; }
          if (recTimerId) { clearInterval(recTimerId); recTimerId = 0; }
          if (recTimerEl) recTimerEl.style.display = 'none';
          if (recStream) { recStream.getTracks().forEach(function (t) { t.stop(); }); recStream = null; }
          if (recMicStream) { recMicStream.getTracks().forEach(function (t) { t.stop(); }); recMicStream = null; }
          if (recStartBtn) recStartBtn.disabled = false;
          if (recStopBtn) recStopBtn.disabled = true;
          var blob = new Blob(recChunks, { type: mime || 'video/webm' });
          if (!blob.size) { say('Gravação vazia — tente gravar por pelo menos 1 segundo.'); return; }
          var fileName = 'vtuber_' + Date.now() + '.webm';
          if (recDl) {
            recBlobUrl = URL.createObjectURL(blob);
            recDl.href = recBlobUrl;
            recDl.download = fileName;
            recDl.style.display = 'inline-block';
          }
          say('Enviando gravação para o Editor de Vídeo...');
          try {
            var res = await fetch('/api/video/import-video', {
              method: 'POST',
              headers: {
                'X-File-Name': encodeURIComponent(fileName),
                'X-Separate-Audio': recHasAudio ? '1' : '0'
              },
              body: blob
            });
            var d = await res.json();
            if (!d || !d.ok || !d.video_url) throw new Error((d && d.message) || 'Falha ao importar vídeo');
            var meta = {
              asset_id: d.asset_id,
              name: d.name || fileName,
              video_url: d.video_url,
              audio_url: d.audio_url || '',
              durationSec: Math.max(0.5, (Date.now() - recStartedAt) / 1000),
              createdAt: Date.now()
            };
            try { localStorage.setItem('biazzitech.vtuber.pendingVideo', JSON.stringify(meta)); } catch (e) { }
            try {
              var ch = new BroadcastChannel(CHANNEL);
              ch.postMessage({ type: 'vtuber-video-ready', video: meta });
              ch.close();
            } catch (e) { }
            fetch('/api/vtuber/state', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pendingVideo: meta })
            }).catch(function () { });
            say('✅ Gravação salva (' + fileName + ') e enviada para o Editor de Vídeo! Clique em "← Voltar ao Editor de Vídeo".');
          } catch (err) {
            say('Gravação salva localmente (baixe o .webm acima), mas falhou ao enviar ao Editor: ' + (err && err.message ? err.message : err));
          }
        };
        mediaRecorder.start(500);
        recStarting = false;
        recStartedAt = Date.now();
        if (recTimerEl) { recTimerEl.style.display = 'inline'; updateRecTimer(); }
        recTimerId = setInterval(updateRecTimer, 500);
        if (recStartBtn) recStartBtn.disabled = true;
        if (recStopBtn) recStopBtn.disabled = false;
        say('🔴 Gravando VTuber' + (recHasAudio ? ' + microfone' : '') + '... clique em "Parar e enviar p/ Editor" ao terminar.');
        (function recLoop(now) {
          if (!mediaRecorder || mediaRecorder.state !== 'recording') return;
          if (now - recLastDraw >= 42) {  // ~24 fps, igual ao captureStream
            recLastDraw = now;
            drawTrackPreview(now);
          }
          recRaf = requestAnimationFrame(recLoop);
        })(performance.now());
      } catch (err) {
        recStarting = false;
        if (recStartBtn) recStartBtn.disabled = false;
        if (recStream) { stopStreamTracks(recStream); recStream = null; }
        if (recTimerId) { clearInterval(recTimerId); recTimerId = 0; }
        if (recTimerEl) recTimerEl.style.display = 'none';
        if (recMicStream) { recMicStream.getTracks().forEach(function (t) { t.stop(); }); recMicStream = null; }
        say('Não foi possível iniciar a gravação: ' + (err && err.message ? err.message : err));
      }
    }
    function stopRecording() {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        try { mediaRecorder.stop(); } catch (e) { }
      }
    }
    if (startBtn) startBtn.addEventListener('click', start);
    if (stopBtn) stopBtn.addEventListener('click', stop);
    if (recStartBtn) recStartBtn.addEventListener('click', startRecording);
    if (recStopBtn) recStopBtn.addEventListener('click', stopRecording);
    if (backBtn) backBtn.addEventListener('click', function () {
      if (window.opener && !window.opener.closed) {
        try { window.opener.focus(); window.close(); return; } catch (e) { }
      }
      if (window.history.length > 1) { window.history.back(); return; }
      window.location.href = '/';
    });
    window.addEventListener('message', function (ev) {
      if (ev.origin !== location.origin || !ev.data) return;
      if (ev.data.type === 'bt-vtuber-camera-stop') stop();
    });
    window.addEventListener('beforeunload', stop);
    window.addEventListener('pagehide', stop);
    if (embed) start();
  }

  // Geometria neutra para o Editor de Imagens abrir o .btmask em
  // camadas: âncoras do rig sem parâmetros e retângulos da Lizandra
  // já mapeados para o palco 640x640 (mesma conta do render).
  function neutralAnchors() {
    var rig = createMaskRig();
    var world = worldAnchors(rig, {}).world || {};
    var out = {};
    Object.keys(world).forEach(function (id) {
      out[id] = { x: world[id].x2, y: world[id].y2 };
    });
    return out;
  }
  function lizandraStageRect(id) {
    var assets = window.BtLizandraPng || {};
    if (id === 'tail') return { rect: [442, 258, 82, 362], rot: 9 };
    if (id === 'eyeClosedL' || id === 'eyeClosedR') {
      var eye = lizRect(assets[id === 'eyeClosedL' ? 'eyeL' : 'eyeR']);
      return {
        rect: [eye[0] + 4, eye[1] + eye[3] * 0.30,
        eye[2] - 8, eye[3] * 0.42], rot: 0
      };
    }
    if (id === 'mouthOpen') {
      var m = lizRect(assets.mouth);
      return { rect: [m[0] - 6, m[1] - 4 + 2, m[2] + 12, m[3] + 16], rot: 0 };
    }
    if (/^expr[A-Z]/.test(id)) {
      return { rect: lizRect({ rect: [151, 179, 386, 310] }), rot: 0 };
    }
    if (!assets[id]) return null;
    return { rect: lizRect(assets[id]), rot: 0 };
  }

  window.BtVtuberMask = {
    STAGE: STAGE,
    PARAM_DEFS: PARAM_DEFS,
    PART_DEFS: PART_DEFS,
    EXAMPLE_DEFS: EXAMPLE_DEFS, VIEW_DEFS: VIEW_DEFS,
    EXPRESSION_DEFS: EXPRESSION_DEFS, ITEM_BEHAVIORS: ITEM_BEHAVIORS,
    MEDIAPIPE: {
      version: MEDIAPIPE_VERSION, bundle: MEDIAPIPE_BUNDLE,
      wasm: MEDIAPIPE_WASM, model: MEDIAPIPE_MODEL
    },
    createMaskRig: createMaskRig,
    rigPose: rigPose,
    renderMask: renderMask,
    paramsFromFaceMesh: paramsFromFaceMesh,
    applyCalibration: applyCalibration,
    smoothParams: smoothParams,
    normalizeParams: normalizeParams,
    normalizeExample: normalizeExample,
    secondaryPhysicsOffsets: secondaryPhysicsOffsets,
    lizandraExpressionWeights: lizandraExpressionWeights,
    createCustomModel: createCustomModel, sanitizeCustomModel: sanitizeCustomModel,
    EXPRESSION_COMPONENTS: EXPRESSION_COMPONENTS,
    sanitizeExpression: sanitizeExpression,
    isProtectedModel: isProtectedModel, deleteLibraryEntry: deleteLibraryEntry,
    aiAssetPrompt: aiAssetPrompt, aiButtonsVisible: aiButtonsVisible,
    vtuberLayerIdentity: vtuberLayerIdentity,
    sanitizeVtuberKeyframe: sanitizeVtuberKeyframe,
    interpolateVtuberParams: interpolateVtuberParams,
    vtuberPoseAtFrame: vtuberPoseAtFrame,
    layoutVtuberKeyframes: layoutVtuberKeyframes,
    mouthEnvelopeFromSamples: mouthEnvelopeFromSamples,
    applyLipSyncToEntries: applyLipSyncToEntries,
    refreshKeyframeList: refreshKeyframeList,
    creatorGuidance: creatorGuidance, creatorChecklist: creatorChecklist,
    creatorStepBlocker: creatorStepBlocker,
    canOpenCreatorStep: canOpenCreatorStep,
    validateCreatorModel: validateCreatorModel,
    creatorModeState: creatorModeState,
    pseudo3dWeights: pseudo3dWeights, expressionWeights: expressionWeights,
    earTwitch: earTwitch,
    parseBtmaskConfig: parseBtmaskConfig,
    configHasDraftContent: configHasDraftContent,
    importWouldReplaceDraft: importWouldReplaceDraft,
    sanitizeConfig: sanitizeConfig, sanitizeImagePart: sanitizeImagePart,
    neutralAnchors: neutralAnchors, lizandraStageRect: lizandraStageRect,
    sanitizeLayerOptions: sanitizeLayerOptions, layerOrder: layerOrder,
    clampRotation: clampRotation,
    PHYSICS_SLOTS: PHYSICS_SLOTS,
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

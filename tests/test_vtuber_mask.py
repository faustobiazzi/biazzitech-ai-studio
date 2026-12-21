"""Testes do mockup de máscara VTuber (patch v1.10.32).

Cobertura sem webcam/internet:
- modelo pré-definido como rig compatível com o Rig 2D existente
  (bones/parent/len/angle/part, pose e computeWorldPose reaproveitados);
- adaptador face mesh -> parâmetros com landmarks/blendshapes falsos;
- clamps, calibração de neutro, sensibilidade e suavização;
- importação de parte/imagem única via .btmask v1 sanitizado;
- render transparente em canvas (clearRect, sem fundo pintado);
- rotas localhost OBS/rastreamento/estado, CSP global intacta e exceção
  mínima só na página de rastreamento;
- UI acessível/mobile e docs do lote.
"""
import json
import re
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from _env import ROOT, clear_data, write_env

import studio_server

HARNESS = r"""
global.window = global;
global.addEventListener = () => {};
global.localStorage = { getItem: () => null, setItem: () => {} };
global.document = {
  body: { dataset: {} },
  readyState: 'complete',
  getElementById: () => null,
  querySelectorAll: () => [],
  querySelector: () => null,
  addEventListener: () => {},
};
global.Image = class {
  constructor() { this.naturalWidth = 200; this.naturalHeight = 200; }
  set src(v) { this._src = v; if (this.onload) this.onload(); }
  get src() { return this._src; }
};
require(process.argv[2]); // ui/video_rig2d.js
require(process.argv[3]); // ui/lizandra_png.js
require(process.argv[4]); // ui/vtuber_mask.js
const M = window.BtVtuberMask;
const rig = M.createMaskRig();
const neutralPose = M.rigPose(rig, {});
const movedPose = M.rigPose(rig, { headX: 1, headY: -1, roll: 1, brow: 1 });
const neutralWorld = window.VidRig2D.computeWorldPose(rig, neutralPose);
const interp = window.VidRig2D.interpolatePose(rig, neutralPose, movedPose, 0.5);

function fakeResult() {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const set = (i, x, y) => { lm[i] = { x, y, z: 0 }; };
  set(1, 0.56, 0.50);      // nariz deslocado
  set(10, 0.50, 0.18);     // testa
  set(152, 0.50, 0.82);    // queixo
  set(33, 0.36, 0.42);     // olho A externo
  set(133, 0.46, 0.42);
  set(159, 0.41, 0.39); set(145, 0.41, 0.45);
  set(263, 0.64, 0.44);    // olho B externo (roll)
  set(362, 0.54, 0.44);
  set(386, 0.59, 0.41); set(374, 0.59, 0.47);
  set(468, 0.43, 0.42);    // íris A
  set(473, 0.61, 0.44);    // íris B
  set(61, 0.42, 0.68); set(291, 0.58, 0.68);
  set(13, 0.50, 0.66); set(14, 0.50, 0.72);
  const cats = [
    ['eyeBlinkLeft', 0.8], ['eyeBlinkRight', 0.2],
    ['jawOpen', 0.65], ['mouthSmileLeft', 0.7], ['mouthSmileRight', 0.5],
    ['browInnerUp', 0.6], ['browDownLeft', 0.1], ['browDownRight', 0.1],
    ['eyeLookInLeft', 0.4], ['eyeLookOutRight', 0.4],
    ['eyeLookOutLeft', 0], ['eyeLookInRight', 0],
    ['eyeLookUpLeft', 0.1], ['eyeLookUpRight', 0.1],
    ['eyeLookDownLeft', 0.3], ['eyeLookDownRight', 0.3],
  ].map(([categoryName, score]) => ({ categoryName, score }));
  return { faceLandmarks: [lm], faceBlendshapes: [{ categories: cats }] };
}

const calls = { clearRect: [], drawImage: 0, fill: 0, stroke: 0 };
function mockCtx() {
  return {
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
    transform() {}, beginPath() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, closePath() {}, arc() {},
    ellipse() {}, clip() {}, rect() {}, setLineDash() {}, strokeRect() {}, fillRect() {},
    createLinearGradient() { return { addColorStop() {} }; },
    clearRect(...a) { calls.clearRect.push(a); },
    drawImage() { calls.drawImage++; },
    fill() { calls.fill++; }, stroke() { calls.stroke++; },
  };
}
M.renderMask(mockCtx(), rig, { mouthOpen: 0.7, blinkL: 0.5 }, 640, 640, {});

const importedRig = M.createMaskRig();
const cfgIn = {
  format: 'biazzitech-mask', version: 1, sensitivity: 99, smoothing: -1,
  mirror: false, neutral: { headX: 5, blinkL: -2 },
  parts: {
    face: { dataUrl: 'data:image/png;base64,AAAA', w: 99999, h: 10,
            scale: 99, offsetX: 9999, rotOffset: 999, flipH: true,
            sourceRect: [0.8, 0.8, 0.9, 0.9] },
    mouth: { dataUrl: 'data:text/html;base64,AAAA' },
    desconhecida: { dataUrl: 'data:image/png;base64,AAAA' },
  },
};
cfgIn.example = 'lizandra';
cfgIn.parts.tail = { dataUrl: 'data:image/png;base64,BBBB', w: 100, h: 200 };
cfgIn.parts.crest = { dataUrl: 'data:image/png;base64,CCCC', w: 100, h: 100 };
cfgIn.parts.torso = { dataUrl: 'data:image/png;base64,DDDD', w: 100, h: 100 };
const cfg = M.applyConfigToRig(importedRig, cfgIn);
const legacyCfg = M.sanitizeConfig({ format: 'biazzitech-mask', version: 1, parts: {} });
const freshCfg = M.sanitizeConfig(null);
const physicsA = M.secondaryPhysicsOffsets({ headX: .8, roll: .6, yaw: .4 }, 1.35);
const physicsB = M.secondaryPhysicsOffsets({ headX: .8, roll: .6, yaw: .4 }, 1.35);
const physicsNeutral = M.secondaryPhysicsOffsets({}, 0);
const roundTrip = M.configFromRig(importedRig, cfg);
const customModel = M.createCustomModel('Teste');
customModel.views.front = { dataUrl: 'data:image/png;base64,AAAA', w: 400, h: 600 };
customModel.views.left = { dataUrl: 'data:image/png;base64,BBBB', w: 400, h: 600 };
customModel.views.down = { dataUrl: 'data:image/png;base64,CCCC', w: 400, h: 600 };
customModel.expressions.happy = { dataUrl: 'data:image/png;base64,DDDD', w: 200, h: 200 };
customModel.expressions.angry = { components: {
  eyeL: { dataUrl: 'data:image/png;base64,AAAA', w: 90, h: 60 },
  eyeR: { dataUrl: 'data:image/png;base64,BBBB', w: 90, h: 60 },
  brows: { dataUrl: 'data:image/png;base64,CCCC', w: 220, h: 40 },
  mouth: { dataUrl: 'data:image/png;base64,DDDD', w: 110, h: 60 },
  lixo: { dataUrl: 'data:image/png;base64,EEEE' } } };
customModel.eyeClosed = { eyeL: { dataUrl: 'data:image/png;base64,HHHH', w: 90, h: 40 },
  eyeR: { dataUrl: 'data:text/html;base64,AAAA' } };
customModel.ears = { position: 'low', idle: 'cat', intensity: 9 };
customModel.physics = { bustPreset: 'exagerado', bustIntensity: 9,
  tailPreset: 'off', tailIntensity: 9, accessoryPreset: 'exagerado',
  accessoryIntensity: 0.5, backAccessoryPreset: 'lixo',
  handLPreset: 'cartoon', handRPreset: 'off' };
customModel.items = [{ id: 'brinco', name: 'Brinco', dataUrl: 'data:image/png;base64,EEEE',
  w: 80, h: 80, x: 9999, y: -999, behavior: 'physics', intensity: 9 },
  { id: 'mau', dataUrl: 'data:text/html;base64,AAAA' }];
const customCfg = M.sanitizeConfig({ format: 'biazzitech-mask', version: 2,
  example: 'custom', model: customModel,
  layerOptions: { fringeFront: false, tailFront: true, characterRotation: 270 },
  parts: { earL: { dataUrl: 'data:image/png;base64,FFFF', visible: false, z: 7 },
           bust: { dataUrl: 'data:image/png;base64,GGGG' },
           backAccessory: { dataUrl: 'data:image/png;base64,HHHH' },
           handL: { dataUrl: 'data:image/png;base64,IIII' },
           handR: { dataUrl: 'data:image/png;base64,JJJJ' },
           tail: { dataUrl: 'data:image/png;base64,KKKK' },
           accessory: { dataUrl: 'data:image/png;base64,LLLL' },
           hairFront: { dataUrl: 'data:image/png;base64,MMMM' } } });
const customRig = M.createMaskRig();
M.applyConfigToRig(customRig, customCfg);
const beforeCustom = calls.drawImage;
M.renderMask(mockCtx(), customRig, { yaw: -0.8, pitch: 0.7, smile: 1, mouthOpen: 0.6 },
             640, 640, { config: customCfg, time: 4.2 });
const customDraws = calls.drawImage - beforeCustom;
const beforeImported = calls.drawImage;
M.renderMask(mockCtx(), importedRig, {}, 320, 320, {});

console.log(JSON.stringify({
  partIds: M.PART_DEFS.map(p => p.id),
  boneIds: rig.bones.map(b => b.id),
  bones: rig.bones,
  template: rig.template,
  neutralPose, movedPose, interp,
  anchors: Object.fromEntries(Object.entries(neutralWorld)
    .map(([k, v]) => [k, { x1: v.x1, y1: v.y1, x2: v.x2, y2: v.y2 }])),
  clamped: M.normalizeParams({ headX: 99, blinkL: -3, mouthOpen: 4, lixo: 1 }),
  trackedMirror: M.paramsFromFaceMesh(fakeResult(), { mirror: true }),
  trackedPlain: M.paramsFromFaceMesh(fakeResult(), { mirror: false }),
  trackedEmpty: M.paramsFromFaceMesh({}, {}),
  calibrated: M.applyCalibration(
    { headX: 0.6, blinkL: 0.2, mouthOpen: 0.8 },
    { headX: 0.1, blinkL: 0.5, mouthOpen: 0.3 }, 2),
  smoothed: M.smoothParams({ headX: 0 }, { headX: 1 }, 0.5),
  cfg, roundTrip, legacyCfg, freshCfg, physicsA, physicsB, physicsNeutral,
  customCfg, customDraws,
  pseudoLeft: M.pseudo3dWeights({ yaw: -1 }, customCfg.model.views),
  pseudoFrontOnly: M.pseudo3dWeights({ yaw: -1, pitch: 1 }, { front: {} }),
  exprWeights: M.expressionWeights({ smile: 1, mouthOpen: 0.6 }),
  earA: M.earTwitch(4.2, -1, 'cat', 1), earB: M.earTwitch(4.2, -1, 'cat', 1),
  earOff: M.earTwitch(4.2, -1, 'off', 1),
  exprHappy: M.lizandraExpressionWeights({ smile: 1, mouthOpen: .6 }),
  exprAngry: M.lizandraExpressionWeights({ brow: -1, mouthOpen: .5 }),
  exprNeutral: M.lizandraExpressionWeights({}),
  pngParts: Object.keys(window.BtLizandraPng),
  pngBytes: window.BtLizandraPng._totalBytes,
  example: rig.example, importedExample: importedRig.example,
  render: { clearRect: calls.clearRect, drawImage: calls.drawImage,
            importedDraws: calls.drawImage - beforeImported,
            fill: calls.fill, stroke: calls.stroke },
  mediapipe: M.MEDIAPIPE,
  exprComponents: M.EXPRESSION_COMPONENTS.map(c => c.id),
  aiPrompts: {
    eyeL: M.aiAssetPrompt('expr:eyeL', { expressionLabel: 'Brava', style: 'cabelo laranja' }),
    mouth: M.aiAssetPrompt('expr:mouth', { expressionLabel: 'Alegre' }),
    tail: M.aiAssetPrompt('part:tail', {}),
    backAccessory: M.aiAssetPrompt('part:backAccessory', {}),
    handL: M.aiAssetPrompt('part:handL', {}),
    handR: M.aiAssetPrompt('part:handR', {}),
    earring: M.aiAssetPrompt('item:earring', {}),
    front: M.aiAssetPrompt('view:front', { modelName: 'Minha' }),
  },
  aiVisibleOff: M.aiButtonsVisible(true),
  aiVisibleOn: M.aiButtonsVisible(false),
  protectedLiz: M.isProtectedModel('lizandra'),
  protectedLag: M.isProtectedModel('lagartixa'),
  libraryAfterDelete: M.deleteLibraryEntry(
    [{ id: 'lizandra' }, { id: 'minha-1' }, { id: 'minha-2' }], 'minha-1')
    .map(e => e.id),
  libraryProtectedDelete: M.deleteLibraryEntry(
    [{ id: 'lizandra' }, { id: 'minha-1' }], 'lizandra').map(e => e.id),
  vtuberKeyframes: (() => {
    const cfg = { format: 'biazzitech-mask', version: 1, example: 'lizandra', parts: {} };
    const entries = M.layoutVtuberKeyframes([
      { vtuber: { params: { headX: -1, mouthOpen: 0 }, config: cfg,
                  holdFrames: 12, transitionFrames: 6 } },
      { vtuber: { params: { headX: 1, mouthOpen: 1 }, config: cfg,
                  holdFrames: 24, transitionFrames: 0 } },
    ], 1);
    return {
      starts: entries.map(e => e.frame),
      holdStart: M.vtuberPoseAtFrame(entries, 1),
      holdEnd: M.vtuberPoseAtFrame(entries, 12),
      transition: M.vtuberPoseAtFrame(entries, 16),
      nextExact: M.vtuberPoseAtFrame(entries, 19),
      after: M.vtuberPoseAtFrame(entries, 80),
      identities: [M.vtuberLayerIdentity({example:'lizandra'}),
        M.vtuberLayerIdentity({example:'lagartixa'}),
        M.vtuberLayerIdentity({example:'custom',model:{id:'abc',name:'Minha'}})],
      sanitized: M.sanitizeVtuberKeyframe({ params: { headX: 99 },
        holdFrames: 0, transitionFrames: 99999, config: cfg }),
    };
  })(),
  btmaskCreator: (() => {
    const round = (cfg) => {
      const parsed = M.parseBtmaskConfig(JSON.stringify(cfg));
      const rig2 = M.createMaskRig();
      const applied = parsed && M.applyConfigToRig(rig2, parsed);
      const exported = applied && M.configFromRig(rig2, applied);
      return { parsed, applied, exported,
               reparsed: exported && M.parseBtmaskConfig(JSON.stringify(exported)) };
    };
    const custom = round(customCfg);
    const legacy = round({ format: 'biazzitech-mask', version: 1,
      parts: { face: { dataUrl: 'data:image/png;base64,AAAA' } } });
    const lizandra = round({ format: 'biazzitech-mask', version: 1,
      example: 'lizandra', parts: {} });
    const emptyDraft = M.sanitizeConfig({ format: 'biazzitech-mask',
      version: 2, example: 'custom', model: M.createCustomModel() });
    const exprOnly = M.sanitizeConfig({ format: 'biazzitech-mask',
      version: 2, example: 'custom',
      model: Object.assign(M.createCustomModel('Só expressão'),
        { expressions: { happy: { components: {
          mouth: { dataUrl: 'data:image/png;base64,AAAA' } } } } }) });
    const changed = JSON.parse(JSON.stringify(customCfg));
    changed.model.name = 'Mudou depois de salvar';
    return {
      custom, legacy, lizandra,
      invalidText: M.parseBtmaskConfig('não é json'),
      invalidFormat: M.parseBtmaskConfig(JSON.stringify(
        { format: 'outro', version: 2 })),
      invalidVersion: M.parseBtmaskConfig(JSON.stringify(
        { format: 'biazzitech-mask', version: 99 })),
      emptyHasContent: M.configHasDraftContent(emptyDraft),
      emptyWouldReplace: M.importWouldReplaceDraft(emptyDraft, []),
      unsavedWouldReplace: M.importWouldReplaceDraft(customCfg, []),
      savedWouldReplace: M.importWouldReplaceDraft(customCfg,
        [{ id: customCfg.model.id, config: customCfg }]),
      changedWouldReplace: M.importWouldReplaceDraft(changed,
        [{ id: customCfg.model.id, config: customCfg }]),
      exprOnlyWouldReplace: M.importWouldReplaceDraft(exprOnly, []),
    };
  })(),
  layerOrders: {
    padrao: M.layerOrder(null),
    semFranja: M.layerOrder({ fringeFront: false }),
    caudaFrente: M.layerOrder({ tailFront: true }),
    combo: M.layerOrder({ fringeFront: true, tailFront: true }),
    sanitizeLixo: M.sanitizeLayerOptions('lixo'),
    sanitizeOff: M.sanitizeLayerOptions({ fringeFront: false, tailFront: 1 }),
  },
  creatorModes: (() => {
    const empty = M.createCustomModel('Rascunho');
    const ready = M.createCustomModel('Pronta');
    ready.views.front = { dataUrl: 'data:image/png;base64,AAAA' };
    ready.expressions.happy = { components: {} };
    const freeToGuided = M.creatorModeState(true, 4, 5, ready);
    const guidedNoFront = M.creatorModeState(true, 4, 5, empty);
    return {
      freeFutureNoFront: M.canOpenCreatorStep(false, 5, 0),
      guidedFutureLocked: M.canOpenCreatorStep(true, 5, 0),
      guidedUnlocked: M.canOpenCreatorStep(true, 2, 2),
      blockerNoFront: M.creatorStepBlocker(0, empty),
      blockerReady: M.creatorStepBlocker(0, ready),
      blockerLater: M.creatorStepBlocker(3, empty),
      checklistEmpty: M.creatorChecklist(empty),
      checklistReady: M.creatorChecklist(ready),
      validateEmpty: M.validateCreatorModel(empty),
      validateReady: M.validateCreatorModel(ready),
      switchPreservesModel: freeToGuided.model === ready,
      switchGuidedStep: freeToGuided.step,
      switchGuidedMax: freeToGuided.maxStep,
      guidedNoFrontStep: guidedNoFront.step,
      guidance: [0,1,2,3,4,5].map(i => M.creatorGuidance(i)),
    };
  })(),
}));
"""


def _load(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def _run_node():
    node = shutil.which("node")
    if not node:
        raise unittest.SkipTest("node não disponível")
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".js", delete=False) as tf:
        tf.write(HARNESS)
        tmp = tf.name
    try:
        res = subprocess.run(
            [node, tmp, os.path.join(ROOT, "ui", "video_rig2d.js"),
             os.path.join(ROOT, "ui", "lizandra_png.js"),
             os.path.join(ROOT, "ui", "vtuber_mask.js")],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
        )
    finally:
        os.unlink(tmp)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


class TestVtuberMaskNode(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = _run_node()

    def test_predefined_mask_reuses_rig2d_bones_and_parts(self):
        self.assertEqual(self.r["template"], "vtuber-mask-v1")
        self.assertEqual(
            self.r["partIds"],
            ["backAccessory", "tail", "crest", "hairBack", "earL", "earR",
             "torso", "bust", "face", "eyeL", "eyeR", "browL", "browR",
             "mouth", "hairFront", "accessory", "handL", "handR"],
        )
        self.assertEqual(self.r["boneIds"][:2], ["root", "head"])
        self.assertEqual(self.r["example"], "lizandra")
        for bone in self.r["bones"][2:]:
            self.assertEqual(bone["parent"],
                             "root" if bone["id"] in ("backAccessory", "tail",
                             "torso", "bust", "handL", "handR") else "head")
            self.assertIn("len", bone)
            self.assertIn("angle", bone)
            self.assertIn("part", bone)
            self.assertIn("meshBind", bone)

    def test_anchors_and_pose_interpolation(self):
        anchors = self.r["anchors"]
        self.assertAlmostEqual(anchors["head"]["x2"], 320)
        self.assertLess(anchors["eyeL"]["x2"], anchors["face"]["x2"])
        self.assertGreater(anchors["eyeR"]["x2"], anchors["face"]["x2"])
        self.assertGreater(anchors["mouth"]["y2"], anchors["eyeL"]["y2"])
        self.assertGreater(self.r["movedPose"]["rootX"],
                           self.r["neutralPose"]["rootX"])
        self.assertLess(self.r["movedPose"]["rootY"],
                        self.r["neutralPose"]["rootY"])
        self.assertGreater(self.r["interp"]["rootX"],
                           self.r["neutralPose"]["rootX"])
        self.assertLess(self.r["interp"]["rootX"],
                        self.r["movedPose"]["rootX"])

    def test_params_clamped(self):
        self.assertEqual(self.r["clamped"]["headX"], 1)
        self.assertEqual(self.r["clamped"]["blinkL"], 0)
        self.assertEqual(self.r["clamped"]["mouthOpen"], 1)
        self.assertNotIn("lixo", self.r["clamped"])

    def test_fake_landmarks_and_blendshapes_map_to_params(self):
        tracked = self.r["trackedMirror"]
        self.assertIsNotNone(tracked)
        # Espelhado: blink esquerdo da máscara vem do olho direito do usuário.
        self.assertAlmostEqual(tracked["blinkL"], 0.2)
        self.assertAlmostEqual(tracked["blinkR"], 0.8)
        self.assertAlmostEqual(tracked["mouthOpen"], 0.65)
        self.assertAlmostEqual(tracked["smile"], 0.6)
        self.assertGreater(tracked["brow"], 0)
        self.assertNotEqual(tracked["headX"], 0)
        self.assertNotEqual(tracked["yaw"], 0)
        plain = self.r["trackedPlain"]
        self.assertAlmostEqual(plain["blinkL"], 0.8)
        self.assertAlmostEqual(plain["headX"], -tracked["headX"])
        self.assertIsNone(self.r["trackedEmpty"])

    def test_calibration_sensitivity_and_smoothing(self):
        calibrated = self.r["calibrated"]
        self.assertAlmostEqual(calibrated["headX"], 1)  # (0.6-0.1)*2, clamp
        self.assertEqual(calibrated["blinkL"], 0)       # abaixo do neutro
        self.assertAlmostEqual(calibrated["mouthOpen"], 1)
        self.assertAlmostEqual(self.r["smoothed"]["headX"], 0.5)

    def test_btmask_sanitizes_and_roundtrips_imported_part(self):
        cfg = self.r["cfg"]
        self.assertEqual(cfg["format"], "biazzitech-mask")
        self.assertEqual(cfg["version"], 1)
        self.assertEqual(cfg["sensitivity"], 2.5)
        self.assertEqual(cfg["smoothing"], 0)
        self.assertFalse(cfg["mirror"])
        self.assertEqual(cfg["example"], "lizandra")
        self.assertEqual(self.r["importedExample"], "lizandra")
        self.assertEqual(self.r["legacyCfg"]["example"], "lagartixa")
        self.assertEqual(self.r["freshCfg"]["example"], "lizandra")
        self.assertEqual(sorted(cfg["parts"]), ["crest", "face", "tail", "torso"])
        face = cfg["parts"]["face"]
        self.assertEqual(face["w"], 4096)
        self.assertEqual(face["scale"], 4)
        self.assertEqual(face["offsetX"], 640)
        self.assertEqual(face["rotOffset"], 360)
        self.assertTrue(face["flipH"])
        self.assertAlmostEqual(face["sourceRect"][2], 0.2)
        self.assertEqual(self.r["roundTrip"]["parts"]["face"]["dataUrl"],
                         "data:image/png;base64,AAAA")
        self.assertGreaterEqual(self.r["render"]["importedDraws"], 1)
        self.assertEqual(self.r["physicsA"]["torso"], 0)

    def test_custom_model_wizard_pseudo3d_expressions_ears_items(self):
        cfg = self.r["customCfg"]
        self.assertEqual(cfg["version"], 2)
        self.assertEqual(cfg["template"], "vtuber-mask-v2")
        self.assertEqual(cfg["example"], "custom")
        self.assertEqual(cfg["model"]["views"]["front"]["dataUrl"],
                         "data:image/png;base64,AAAA")
        self.assertIn("happy", cfg["model"]["expressions"])
        # legado só-imagem preservado; expressão completa com 4 componentes
        self.assertIn("legacy", cfg["model"]["expressions"]["happy"])
        angry = cfg["model"]["expressions"]["angry"]["components"]
        self.assertEqual(sorted(angry), ["brows", "eyeL", "eyeR", "mouth"])
        self.assertEqual(cfg["model"]["eyeClosed"]["eyeL"]["dataUrl"],
                         "data:image/png;base64,HHHH")
        self.assertIsNone(cfg["model"]["eyeClosed"]["eyeR"])
        self.assertEqual(cfg["model"]["ears"]["position"], "low")
        self.assertEqual(cfg["model"]["ears"]["intensity"], 2)
        self.assertEqual(cfg["model"]["physics"]["bustPreset"], "exagerado")
        self.assertEqual(len(cfg["model"]["items"]), 1)
        self.assertEqual(cfg["model"]["items"][0]["behavior"], "physics")
        self.assertEqual(cfg["model"]["items"][0]["x"], 840)
        self.assertFalse(cfg["parts"]["earL"]["visible"])
        self.assertIn("bust", cfg["parts"])
        self.assertGreater(self.r["pseudoLeft"]["left"], 0.5)
        self.assertEqual(self.r["pseudoFrontOnly"]["left"], 0)
        self.assertGreater(self.r["exprWeights"]["happy"], 0.5)
        self.assertEqual(self.r["earA"], self.r["earB"])
        self.assertEqual(self.r["earOff"], 0)
        self.assertGreaterEqual(self.r["customDraws"], 3)

    def test_full_expression_ai_prompt_and_library_protection(self):
        self.assertEqual(self.r["exprComponents"],
                         ["eyeL", "eyeR", "brows", "mouth"])
        self.assertIn("left anime eye", self.r["aiPrompts"]["eyeL"])
        self.assertIn("Brava", self.r["aiPrompts"]["eyeL"])
        self.assertIn("mouth", self.r["aiPrompts"]["mouth"])
        self.assertIn("tail", self.r["aiPrompts"]["tail"])
        self.assertIn("earring", self.r["aiPrompts"]["earring"])
        self.assertIn("front-facing bust", self.r["aiPrompts"]["front"])
        for prompt in self.r["aiPrompts"].values():
            self.assertIn("transparent background", prompt)
            self.assertIn("no watermark", prompt)
            self.assertIn("no text", prompt)
        self.assertFalse(self.r["aiVisibleOff"])
        self.assertTrue(self.r["aiVisibleOn"])
        self.assertTrue(self.r["protectedLiz"])
        self.assertTrue(self.r["protectedLag"])
        self.assertEqual(self.r["libraryAfterDelete"],
                         ["lizandra", "minha-2"])
        self.assertEqual(self.r["libraryProtectedDelete"],
                         ["lizandra", "minha-1"])

    def test_creator_btmask_roundtrip_and_draft_guard(self):
        b = self.r["btmaskCreator"]
        # Modelo próprio v2: importar -> exportar -> reimportar igual.
        self.assertEqual(b["custom"]["parsed"]["example"], "custom")
        self.assertEqual(b["custom"]["exported"]["model"]["name"], "Teste")
        self.assertEqual(
            b["custom"]["reparsed"]["model"]["views"]["front"]["dataUrl"],
            "data:image/png;base64,AAAA")
        self.assertIn("angry",
                      b["custom"]["reparsed"]["model"]["expressions"])
        self.assertEqual(sorted(b["custom"]["reparsed"]["parts"]),
                         ["accessory", "backAccessory", "bust", "earL",
                          "hairFront", "handL", "handR", "tail"])
        # v1 legado sem example continua na lagartixa, com a parte.
        self.assertEqual(b["legacy"]["parsed"]["example"], "lagartixa")
        self.assertEqual(b["legacy"]["reparsed"]["version"], 1)
        self.assertIn("face", b["legacy"]["reparsed"]["parts"])
        # Lizandra padrão importa/exporta como exemplo, sem virar custom.
        self.assertEqual(b["lizandra"]["parsed"]["example"], "lizandra")
        self.assertEqual(b["lizandra"]["reparsed"]["example"], "lizandra")
        self.assertIsNone(b["lizandra"]["reparsed"]["model"])
        # Inválido é rejeitado no parse único (nada é aplicado).
        self.assertIsNone(b["invalidText"])
        self.assertIsNone(b["invalidFormat"])
        self.assertIsNone(b["invalidVersion"])
        # Confirmação só com risco real: draft com conteúdo fora da
        # biblioteca; vazio ou idêntico ao salvo não pergunta.
        self.assertFalse(b["emptyHasContent"])
        self.assertFalse(b["emptyWouldReplace"])
        self.assertTrue(b["unsavedWouldReplace"])
        self.assertFalse(b["savedWouldReplace"])
        self.assertTrue(b["changedWouldReplace"])
        self.assertTrue(b["exprOnlyWouldReplace"])

    def test_creator_free_vs_guided_modes(self):
        modes = self.r["creatorModes"]
        # Novo livre: qualquer seção, mesmo sem frontal.
        self.assertTrue(modes["freeFutureNoFront"])
        # Wizard: futuro bloqueado até desbloquear; desbloqueado abre.
        self.assertFalse(modes["guidedFutureLocked"])
        self.assertTrue(modes["guidedUnlocked"])
        self.assertIn("frontal", modes["blockerNoFront"])
        self.assertEqual(modes["blockerReady"], "")
        self.assertEqual(modes["blockerLater"], "")
        self.assertFalse(modes["checklistEmpty"][0]["done"])
        self.assertTrue(modes["checklistEmpty"][0]["required"])
        self.assertTrue(modes["checklistReady"][0]["done"])
        self.assertFalse(modes["validateEmpty"]["ok"])
        self.assertTrue(modes["validateReady"]["ok"])
        self.assertTrue(modes["switchPreservesModel"])
        self.assertEqual(modes["switchGuidedStep"], 4)
        self.assertEqual(modes["guidedNoFrontStep"], 0)
        self.assertTrue(all(modes["guidance"]))
        html = _load("studio_ui.html")
        js = _load("ui/vtuber_mask.js")
        for text in ("Novo (editor livre)", "Wizard (guiado)",
                     "todas as seções abertas", "passo a passo guiado",
                     "vtuber-creator-checklist", "vtuber-creator-mode-toggle",
                     "vtuber-creator-save"):
            self.assertIn(text, html)
        self.assertNotIn("mesmas telas", html)
        self.assertIn("sec.hidden = guided", js)
        self.assertIn("btn.disabled = !canOpenCreatorStep", js)
        self.assertIn("next.disabled = !!creatorStepBlocker", js)
        self.assertIn("Alternar para editor livre", js)
        self.assertIn("Alternar para Wizard guiado", js)

    def test_vtuber_timeline_keyframes_hold_and_interpolation(self):
        kf = self.r["vtuberKeyframes"]
        self.assertEqual(kf["starts"], [1, 19])
        self.assertEqual(kf["holdStart"]["phase"], "hold")
        self.assertEqual(kf["holdEnd"]["params"]["headX"], -1)
        self.assertEqual(kf["transition"]["phase"], "transition")
        self.assertGreater(kf["transition"]["params"]["headX"], -1)
        self.assertLess(kf["transition"]["params"]["headX"], 1)
        self.assertGreater(kf["transition"]["params"]["mouthOpen"], 0)
        self.assertLess(kf["transition"]["params"]["mouthOpen"], 1)
        self.assertEqual(kf["nextExact"]["params"]["headX"], 1)
        self.assertEqual(kf["after"]["params"]["mouthOpen"], 1)
        self.assertEqual(kf["sanitized"]["params"]["headX"], 1)
        self.assertEqual(kf["sanitized"]["holdFrames"], 1)
        self.assertEqual(kf["sanitized"]["transitionFrames"], 3600)
        self.assertEqual([i["key"] for i in kf["identities"]],
                         ["lizandra", "lagartixa", "custom:abc"])
        self.assertEqual(kf["identities"][2]["layerName"],
                         "🎭 VTuber — Minha")
        html = _load("studio_ui.html")
        left = html.index('class="vtuber-left-column"')
        preview = html.index('id="vtuber-canvas"', left)
        tutorial = html.index("Tutorial: monte sua própria", left)
        live = html.index("<legend>Live</legend>", left)
        add = html.index('id="vtuber-keyframe-add"', left)
        controls = html.index('class="vtuber-controls"', add)
        simulacao = html.index("Simulação (sem webcam)", controls)
        desenho = html.index("Desenho sobre a máscara", controls)
        biblioteca = html.index("Biblioteca de VTubers", controls)
        self.assertLess(preview, tutorial)
        self.assertLess(tutorial, live)
        self.assertLess(live, add)
        self.assertLess(add, controls)
        self.assertLess(simulacao, desenho)
        self.assertLess(desenho, biblioteca)
        for text in ("Adicionar para keyframe", "Manter pose por (frames)",
                     "Interpolar até o próximo em (frames)",
                     "vtuber-keyframe-list", "sem fechar esta janela"):
            self.assertIn(text, html)
        self.assertNotIn("Gravar p/ timeline (futuro)", html)
        vjs = _load("ui/video_studio.js")
        for text in ("vidVtuberTimeline", "isVtuber", "vtuberPoseAtFrame",
                     "drawVtuberLayer", "vtuberKey", "findVtuberLayer",
                     "vtuber: kf.vtuber || null",
                     "sanitizeVtuberKeyframe(kfData.vtuber)"):
            self.assertIn(text, vjs)
        js = _load("ui/vtuber_mask.js")
        self.assertIn("addCurrentKeyframe", js)
        self.assertIn("A janela continua aberta", js)

    def test_layer_order_fringe_tail_and_physics_slots(self):
        orders = self.r["layerOrders"]
        # Padrão (arquivo antigo sem layerOptions): franja por último,
        # asas atrás de tudo, mãos à frente do corpo, cauda atrás.
        self.assertEqual(orders["padrao"][0], "backAccessory")
        self.assertEqual(orders["padrao"][-1], "hairFront")
        self.assertLess(orders["padrao"].index("tail"),
                        orders["padrao"].index("torso"))
        self.assertGreater(orders["padrao"].index("handL"),
                           orders["padrao"].index("bust"))
        self.assertGreater(orders["padrao"].index("handR"),
                           orders["padrao"].index("accessory"))
        # Sem franja à frente: ordem clássica (antes do acessório/mãos).
        self.assertLess(orders["semFranja"].index("hairFront"),
                        orders["semFranja"].index("accessory"))
        # Cauda à frente: depois das mãos, franja ainda por último.
        self.assertGreater(orders["caudaFrente"].index("tail"),
                           orders["caudaFrente"].index("handR"))
        self.assertEqual(orders["combo"][-2:], ["tail", "hairFront"])
        self.assertEqual(orders["sanitizeLixo"],
                         {"fringeFront": True, "tailFront": False, "characterRotation": 0})
        self.assertEqual(orders["sanitizeOff"],
                         {"fringeFront": False, "tailFront": True, "characterRotation": 0})
        # Round-trip .btmask preserva opções, slots novos e física.
        cfg = self.r["customCfg"]
        self.assertEqual(cfg["layerOptions"],
                         {"fringeFront": False, "tailFront": True,
                          "characterRotation": 270})
        for part in ("backAccessory", "handL", "handR", "tail",
                     "accessory", "hairFront"):
            self.assertIn(part, cfg["parts"])
        phys = cfg["model"]["physics"]
        self.assertEqual(phys["tailPreset"], "off")
        self.assertEqual(phys["tailIntensity"], 2.5)
        self.assertEqual(phys["accessoryPreset"], "exagerado")
        self.assertEqual(phys["backAccessoryPreset"], "cartoon")
        self.assertEqual(phys["handLPreset"], "cartoon")
        self.assertEqual(phys["handRPreset"], "off")
        exported = self.r["btmaskCreator"]["custom"]["exported"]
        self.assertEqual(exported["layerOptions"], cfg["layerOptions"])
        self.assertEqual(exported["model"]["physics"]["tailPreset"], "off")
        # Prompts de IA dos slots novos são direcionados.
        prompts = self.r["aiPrompts"]
        self.assertIn("wings or back accessory", prompts["backAccessory"])
        self.assertIn("left hand and forearm", prompts["handL"])
        self.assertIn("right hand and forearm", prompts["handR"])
        # UI: controles novos + disclaimer de áudio/voz.
        html = _load("studio_ui.html")
        for el in ("vtuber-fringe-front", "vtuber-tail-front",
                   "vtuber-creator-fringe-front", "vtuber-creator-tail-front",
                   "vtuber-hands-status", "vtuber-back-status",
                   "vtuber-physics-tail-preset",
                   "vtuber-physics-accessory-preset",
                   "vtuber-physics-backAccessory-preset",
                   "vtuber-physics-handL-preset",
                   "vtuber-physics-handR-preset"):
            self.assertIn(f'id="{el}"', html, el)
        for target in ("part:backAccessory", "part:handL", "part:handR"):
            self.assertIn(f'data-ai-target="{target}"', html)
        self.assertIn('id="vtuber-expression-list"', html)
        self.assertIn("Pré-lista de expressões pronta", html)
        for el in ("vtuber-character-rotation",
                   "vtuber-creator-character-rotation"):
            self.assertIn(f'id="{el}"', html, el)
        self.assertIn('id="vtuber-part-rot" type="range" min="-360" max="360"', html)
        self.assertIn('id="vtuber-item-rot" type="range" min="-360" max="360"', html)
        self.assertIn("não gera áudio nem voz", html)
        self.assertIn("sem TTS", html)
        manual = _load("docs/MANUAL_3D_E_EDICAO.md")
        self.assertIn("Franja sempre à frente", manual)
        self.assertIn("animação em geral", manual)
        self.assertIn("não há TTS", manual)

    def test_render_is_transparent_canvas(self):
        self.assertIn([0, 0, 640, 640], self.r["render"]["clearRect"])
        # Lizandra PNG-based: partes desenhadas via drawImage (data URL local)
        self.assertGreater(self.r["render"]["drawImage"], 5)

    def test_lizandra_expression_weights(self):
        self.assertGreater(self.r["exprHappy"]["exprHappy"], 0.9)
        self.assertGreater(self.r["exprAngry"]["exprAngry"], 0.9)
        self.assertTrue(all(v == 0 for v in self.r["exprNeutral"].values()))
        self.assertGreater(self.r["pngBytes"], 100_000)

    def test_lizandra_physics_deterministic_and_bounded(self):
        self.assertEqual(self.r["physicsA"], self.r["physicsB"])
        for part in ("tail", "crest", "hairBack", "torso", "hairFront", "accessory"):
            self.assertIn(part, self.r["physicsA"])
            self.assertLessEqual(abs(self.r["physicsA"][part]), 22)
        self.assertGreater(abs(self.r["physicsA"]["tail"]),
                           abs(self.r["physicsNeutral"]["tail"]))

    def test_mediapipe_is_pinned_optional_external(self):
        mp = self.r["mediapipe"]
        self.assertIn("@mediapipe/tasks-vision@", mp["bundle"])
        self.assertTrue(mp["bundle"].startswith("https://cdn.jsdelivr.net/"))
        self.assertTrue(mp["model"].startswith("https://storage.googleapis.com/"))


class TestVtuberMaskServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0),
                                        studio_server.StudioHandler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_port}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        clear_data()
        write_env()
        with studio_server._VTUBER_LOCK:
            studio_server._VTUBER_STATE.clear()
            studio_server._VTUBER_STATE.update(
                {"source": "simulated", "params": {}, "config": None,
                 "configRev": 0, "updatedAt": 0})

    def call(self, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            self.base + path, data=data,
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def test_obs_page_transparent_with_global_csp(self):
        status, headers, body = self.call("/vtuber-obs.html")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("Content-Security-Policy"),
                         studio_server.StudioHandler.CSP)
        self.assertNotIn("cdn.jsdelivr.net",
                         headers.get("Content-Security-Policy", ""))
        text = body.decode("utf-8")
        self.assertIn("background:transparent", text)
        self.assertIn('id="vtuber-obs-canvas"', text)
        self.assertIn('/ui/vtuber_mask.js', text)

    def test_tracking_page_warns_and_has_isolated_csp(self):
        status, headers, body = self.call("/vtuber-track.html")
        self.assertEqual(status, 200)
        csp = headers.get("Content-Security-Policy", "")
        self.assertEqual(csp, studio_server.StudioHandler.VTUBER_TRACK_CSP)
        self.assertIn("https://cdn.jsdelivr.net", csp)
        self.assertIn("https://storage.googleapis.com", csp)
        self.assertNotIn("unsafe-eval'", csp.replace("wasm-unsafe-eval", ""))
        text = body.decode("utf-8")
        self.assertIn("Módulo opcional externo", text)
        self.assertIn("nenhum frame é enviado ou gravado", text)
        self.assertIn('id="vtuber-track-start"', text)
        self.assertIn('id="vtuber-track-stop"', text)

    def test_tracking_embed_pip_compact_with_isolated_csp(self):
        status, headers, body = self.call("/vtuber-track.html?embed=1")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("Content-Security-Policy"),
                         studio_server.StudioHandler.VTUBER_TRACK_CSP)
        text = body.decode("utf-8")
        self.assertIn('data-vtuber-embed="1"', text)
        self.assertIn('id="vtuber-track-video"', text)
        self.assertNotIn('id="vtuber-track-canvas"', text)
        self.assertNotIn('id="vtuber-track-rec-start"', text)
        # Página completa continua com gravação/OBS.
        status, headers, body = self.call("/vtuber-track.html")
        self.assertEqual(status, 200)
        text = body.decode("utf-8")
        self.assertIn('id="vtuber-track-rec-start"', text)
        self.assertIn('id="vtuber-track-rec-mic"', text)
        self.assertIn("Gravar / página avançada", _load("studio_ui.html"))

    def test_state_clamps_params_and_sanitizes_config(self):
        cfg = {
            "format": "biazzitech-mask", "version": 1, "sensitivity": 99,
            "example": "lizandra",
            "parts": {
                "face": {"dataUrl": "data:image/png;base64,AAAA", "w": 99999},
                "tail": {"dataUrl": "data:image/png;base64,BBBB"},
                "mouth": {"dataUrl": "data:text/html;base64,AAAA"},
                "lixo": {"dataUrl": "data:image/png;base64,AAAA"},
            },
        }
        status, _, body = self.call("/api/vtuber/state", {
            "source": "tracking",
            "params": {"headX": 99, "blinkL": -2, "frame": "nao-vai"},
            "config": cfg,
        })
        self.assertEqual(status, 200, body)
        status, _, body = self.call("/api/vtuber/state")
        data = json.loads(body)
        self.assertEqual(data["source"], "tracking")
        self.assertEqual(data["params"]["headX"], 1)
        self.assertEqual(data["params"]["blinkL"], 0)
        self.assertNotIn("frame", data["params"])
        self.assertEqual(data["config"]["example"], "lizandra")
        self.assertEqual(sorted(data["config"]["parts"]), ["face", "tail"])
        self.assertEqual(data["config"]["sensitivity"], 2.5)
        self.assertEqual(data["configRev"], 1)
        # Polling do OBS com a revisão conhecida não reenvia imagens.
        _, _, body = self.call("/api/vtuber/state?configRev=1")
        self.assertIsNone(json.loads(body)["config"])
        _, _, body = self.call("/api/vtuber/state?paramsOnly=1")
        self.assertIsNone(json.loads(body)["config"])

    def test_server_sanitizes_btmask_v2_custom_model(self):
        cfg = studio_server._vtuber_sanitize_config({
            "format": "biazzitech-mask", "version": 2, "example": "custom",
            "model": {"name": "Minha", "views": {
                "front": {"dataUrl": "data:image/png;base64,AAAA", "w": 10, "h": 10},
                "left": {"dataUrl": "data:text/html;base64,AAAA"}},
                "expressions": {"happy": {"dataUrl": "data:image/webp;base64,BBBB"},
                                "angry": {"components": {
                                    "eyeL": {"dataUrl": "data:image/png;base64,AAAA"},
                                    "eyeR": {"dataUrl": "data:image/png;base64,BBBB"},
                                    "brows": {"dataUrl": "data:image/png;base64,CCCC"},
                                    "mouth": {"dataUrl": "data:image/png;base64,DDDD"},
                                    "lixo": {"dataUrl": "data:image/png;base64,EEEE"}}}},
                "eyeClosed": {"eyeL": {"dataUrl": "data:image/png;base64,HHHH"},
                              "eyeR": {"dataUrl": "data:text/html;base64,AAAA"}},
                "ears": {"position": "low", "idle": "dog", "intensity": 99},
                "physics": {"bustPreset": "exagerado", "bustIntensity": 99,
                            "tailPreset": "off", "tailIntensity": 99,
                            "accessoryPreset": "lixo",
                            "backAccessoryPreset": "cartoon",
                            "handLPreset": "discreto",
                            "handRPreset": "exagerado"},
                "items": [{"name": "Colar", "dataUrl": "data:image/png;base64,CCCC",
                           "behavior": "mouth", "x": 9999}]},
            "layerOptions": {"fringeFront": False, "tailFront": True,
                             "characterRotation": 999},
            "parts": {"earR": {"dataUrl": "data:image/png;base64,DDDD"},
                      "bust": {"dataUrl": "data:image/png;base64,EEEE"},
                      "backAccessory": {"dataUrl": "data:image/png;base64,FFFF"},
                      "handL": {"dataUrl": "data:image/png;base64,GGGG"},
                      "handR": {"dataUrl": "data:image/png;base64,HHHH"}},
        })
        self.assertEqual(cfg["version"], 2)
        self.assertEqual(cfg["example"], "custom")
        self.assertIsNotNone(cfg["model"]["views"]["front"])
        self.assertIsNone(cfg["model"]["views"]["left"])
        self.assertIn("happy", cfg["model"]["expressions"])
        self.assertIn("legacy", cfg["model"]["expressions"]["happy"])
        self.assertEqual(
            sorted(cfg["model"]["expressions"]["angry"]["components"]),
            ["brows", "eyeL", "eyeR", "mouth"])
        self.assertEqual(cfg["model"]["items"][0]["behavior"], "mouth")
        self.assertEqual(sorted(cfg["parts"]),
                         ["backAccessory", "bust", "earR", "handL", "handR"])
        self.assertEqual(cfg["layerOptions"],
                         {"fringeFront": False, "tailFront": True,
                          "characterRotation": 360})
        phys = cfg["model"]["physics"]
        self.assertEqual(phys["tailPreset"], "off")
        self.assertEqual(phys["tailIntensity"], 2.5)
        self.assertEqual(phys["accessoryPreset"], "cartoon")  # lixo -> padrão
        self.assertEqual(phys["backAccessoryPreset"], "cartoon")
        self.assertEqual(phys["handLPreset"], "discreto")
        self.assertEqual(phys["handRPreset"], "exagerado")
        self.assertIsNotNone(cfg["model"]["eyeClosed"]["eyeL"])
        self.assertIsNone(cfg["model"]["eyeClosed"]["eyeR"])

    def test_ai_generation_blocked_when_ai_disabled(self):
        status, _, body = self.call("/api/image", {
            "prompt": "left anime eye", "provider": "pollinations",
            "ai_disabled": True})
        self.assertEqual(status, 403, body)
        self.assertIn("IA desativados", body.decode("utf-8"))

    def test_non_local_client_is_refused(self):
        handler = studio_server.StudioHandler.__new__(
            studio_server.StudioHandler)
        handler.client_address = ("192.168.0.50", 12345)
        sent = {}
        handler._send_json = lambda code, payload: sent.update(
            {"code": code, "payload": payload})
        handler._send_vtuber_page(b"<html></html>")
        self.assertEqual(sent["code"], 403)
        self.assertFalse(handler._is_local())


class TestVtuberMaskStatic(unittest.TestCase):
    def test_ui_entry_modal_sliders_and_imports(self):
        html = _load("studio_ui.html")
        self.assertIn('id="vid-vtuber-btn"', html)
        self.assertIn("Máscara VTuber (mockup)", html)
        self.assertIn('id="vtuber-overlay"', html)
        self.assertIn('role="dialog"', html)
        for param in ("headX", "headY", "roll", "yaw", "pitch", "blinkL",
                      "blinkR", "gazeX", "gazeY", "brow", "mouthOpen", "smile"):
            self.assertIn(f'data-vtuber-param="{param}"', html)
        for cid in ("vtuber-canvas", "vtuber-reset", "vtuber-calibrate",
                    "vtuber-sensitivity", "vtuber-smoothing", "vtuber-mirror",
                    "vtuber-guides", "vtuber-part-select", "vtuber-part-pick",
                    "vtuber-single-pick", "vtuber-export", "vtuber-import-pick",
                    "vtuber-track-open", "vtuber-obs-open", "vtuber-status",
                    "vtuber-example-select", "vtuber-new", "vtuber-wizard-open",
                    "vtuber-wizard", "vtuber-view-list",
                    "vtuber-expression-select", "vtuber-expression-sheet",
                    "vtuber-ear-position", "vtuber-ear-idle",
                    "vtuber-tail-enabled", "vtuber-item-select",
                    "vtuber-item-behavior", "vtuber-bust-preset",
                    "vtuber-wizard-summary"):
            self.assertIn(f'id="{cid}"', html)
        self.assertIn("Adicionar para keyframe", html)
        # Janela separada do Novo/Wizard, biblioteca e expressões completas
        for cid in ("vtuber-wizard-overlay", "vtuber-wizard-canvas",
                    "vtuber-wizard-close", "vtuber-library-list",
                    "vtuber-wizard-part-select", "vtuber-ai-draft",
                    "vtuber-ai-accept", "vtuber-ai-regenerate",
                    "vtuber-ai-discard", "vtuber-ai-style",
                    "vtuber-creator-import-pick",
                    "vtuber-creator-import-file", "vtuber-creator-export",
                    "vtuber-wizard-import-pick", "vtuber-wizard-export",
                    "vtuber-tail-status", "vtuber-ears-status",
                    "vtuber-bust-status", "vtuber-earrings-status",
                    "vtuber-necklaces-status", "vtuber-item-list"):
            self.assertIn(f'id="{cid}"', html)
        for label in ("Olho esquerdo", "Olho direito", "Sobrancelhas",
                      "Cauda", "Orelhas", "Busto", "Brincos", "Colares",
                      "Itens customizados", "Gerar via IA",
                      "não podem ser excluídas"):
            self.assertIn(label, html)
        for comp in ("eyeL", "eyeR", "brows", "mouth"):
            self.assertIn(f'data-expr-comp-pick="{comp}"', html)
            self.assertIn(f'data-ai-target="expr:{comp}"', html)
        self.assertNotIn("Expressão / boca", html)
        js = _load("ui/vtuber_mask.js")
        self.assertIn("bt_ai_disabled", _load("ui/studio.js"))
        self.assertIn("aiButtonsVisible", js)
        self.assertIn("btn.hidden = !visible", js)
        self.assertIn("ai_disabled: aiDisabledNow()", js)
        self.assertIn("Nada foi sobrescrito", js)
        # Importar/exportar .btmask dentro do criador, sem fechar a janela
        self.assertIn("importConfig(ev.target.files[0], { fromCreator: true })", js)
        self.assertIn("o criador continua aberto", js)
        self.assertIn("ainda não está salvo na biblioteca", js)
        self.assertIn("Importação cancelada; rascunho atual mantido.", js)
        self.assertIn("Arquivo .btmask inválido ou incompatível", js)
        self.assertIn('accept=".btmask,.json,application/json"', html)
        # Camadas refinadas: bust separado, olho fechado, sem ghosting
        self.assertIn('data-eye-closed-pick="eyeL"', html)
        self.assertIn('data-eye-closed-file="eyeR"', html)
        self.assertIn("torso estático", js)
        self.assertIn("Bounce localizado", js)
        self.assertIn("sem crossfade/ghosting", js)
        self.assertIn("eyeClosed", js)
        self.assertIn("deleteLibraryEntry", js)
        self.assertIn("Voltou para a Lizandra", js)
        # Lazy load: rig antes da máscara no pacote VTuber sob demanda.
        lazy = _load("ui/lazy_editors.js")
        self.assertLess(lazy.index('/ui/video_rig2d.js'),
                        lazy.index('/ui/vtuber_mask.js'))
        self.assertNotIn('<script src="/ui/vtuber_mask.js"></script>', html)
        self.assertIn("vtuber_mask.js", studio_server.UI_FILES)

    def test_example_is_png_lizandra_with_gecko_selectable(self):
        js = _load("ui/vtuber_mask.js")
        html = _load("studio_ui.html")
        self.assertIn("Lizandra PNG-based", js)
        self.assertIn("lizandraExpressionWeights", js)
        # Lazy load: a arte da Lizandra só baixa com o pacote VTuber.
        self.assertIn("lizandra_png.js", _load("ui/lazy_editors.js"))
        self.assertNotIn('<script src="/ui/lizandra_png.js"></script>', html)
        self.assertIn("lizandra_png.js", studio_server.UI_FILES)
        self.assertIn('id="vtuber-tutorial"', html)
        self.assertIn("Tutorial: monte sua própria personagem VTuber", html)
        self.assertIn("Lizandra é apenas o exemplo", html)
        self.assertIn("folha de personagem anime", html)
        self.assertEqual(_load("VERSION").strip(), "1.13.14")
        for path in ("CHANGELOG.md", "docs/release_notes/v1.11.0.md",
                     "studio_ui.html"):
            src = _load(path)
            self.assertIn("v1.11.1", src, path)
            self.assertIn("v1.11.2", src, path)
            self.assertIn("v1.11.5", src, path)
            self.assertIn("v1.11.6", src, path)
            self.assertIn("v1.11.7", src, path)
        manual = _load("docs/MANUAL_3D_E_EDICAO.md")
        self.assertIn("Tutorial — monte sua própria personagem VTuber", manual)
        self.assertIn("Exemplo lagartixa/gecko (v1.10.35)", js)
        self.assertIn("sem usar a foto como textura/asset", js)
        self.assertIn("secondaryPhysicsOffsets", js)
        self.assertIn('value="lizandra">Lizandra', html)
        self.assertIn('value="lagartixa">Coiso', html)
        self.assertIn("personagem de exemplo do Studio", html)
        self.assertNotIn("#5b3a8e", js)
        self.assertNotIn("#6d45a8", js)
        for part in ("backAccessory", "tail", "crest", "hairBack", "earL",
                     "earR", "torso", "bust", "face", "eyeL", "eyeR",
                     "browL", "browR", "mouth", "hairFront", "accessory",
                     "handL", "handR"):
            self.assertIn(f"id: '{part}'", js)


    def test_lizandra_png_assets_and_expressions(self):
        import base64 as b64
        assets = _load("ui/lizandra_png.js")
        self.assertIn("personagem de exemplo do Studio", assets)
        entries = re.findall(r"P\.(\w+)=\{rect:\[([\d, ]+)\],w:(\d+),h:(\d+),"
                             r"src:'data:image/png;base64,([A-Za-z0-9+/=]+)'\}", assets)
        names = {e[0] for e in entries}
        for part in ("tail", "crest", "hairBack", "torso", "bust", "face", "eyeL",
                     "eyeR", "browL", "browR", "mouth", "hairFront",
                     "accessory", "mouthOpen", "eyeClosedL", "eyeClosedR",
                     "exprHappy", "exprAngry", "exprSad", "exprSurprised",
                     "exprBored", "exprEmbarrassed", "exprPout", "exprWink"):
            self.assertIn(part, names)
        total = 0
        for name, rect, w, h, data in entries:
            raw = b64.b64decode(data)
            total += len(raw)
            self.assertTrue(raw.startswith(b"\x89PNG"), name)
            self.assertIn(b"tRNS", raw, name)  # alpha (paleta transparente)
            self.assertGreater(int(w), 10, name)
            self.assertGreater(int(h), 10, name)
        self.assertLess(total, 600_000)
        self.assertIn("_totalBytes=" + str(total), assets)

    def test_webcam_only_after_click_limited_and_stopped(self):
        js = _load("ui/vtuber_mask.js")
        self.assertNotIn("cv2", js)
        self.assertIn("import(MEDIAPIPE_BUNDLE)", js)
        self.assertLess(js.index("async function start()"),
                        js.index("import(MEDIAPIPE_BUNDLE)"))
        self.assertLess(js.index("import(MEDIAPIPE_BUNDLE)"),
                        js.index("navigator.mediaDevices.getUserMedia"))
        self.assertIn("width: { ideal: 320, max: 640 }", js)
        self.assertIn("frameRate: { ideal: 15, max: 15 }", js)
        self.assertIn("audio: false", js)
        self.assertIn("getTracks().forEach", js)
        self.assertIn("t.stop()", js)
        self.assertIn("pagehide", js)
        self.assertIn("outputFaceBlendshapes: true", js)
        self.assertIn("runningMode: 'VIDEO'", js)

    def test_css_mobile_and_transparent_preview(self):
        css = _load("ui/studio.css")
        self.assertIn(".vtuber-modal", css)
        self.assertIn("@media (max-width: 860px)", css)
        self.assertIn("@media (max-width: 560px)", css)
        self.assertIn("#vtuber-canvas", css)

    def test_docs_of_the_patch(self):
        for path in ("CHANGELOG.md", "docs/release_notes/v1.11.0.md",
                     "studio_ui.html", "docs/MANUAL_3D_E_EDICAO.md"):
            src = _load(path)
            self.assertIn("v1.10.32", src, path)
            self.assertIn("VTuber", src, path)
            self.assertIn("mockup", src.lower(), path)
        manual = _load("docs/MANUAL_3D_E_EDICAO.md")
        for kw in ("Rig 2D", ".btmask", "MediaPipe", "Apache-2.0",
                   "OBS", "Browser Source", "64-mascara-vtuber-mockup.png"):
            self.assertIn(kw, manual)

class TestVtuberCameraPip1122(unittest.TestCase):
    def test_checkbox_pip_wiring_and_default_off(self):
        html = _load("studio_ui.html")
        js = _load("ui/vtuber_mask.js")
        css = _load("ui/studio.css")
        self.assertIn('id="vtuber-camera-toggle" type="checkbox"', html)
        self.assertIn("📷 Câmera / rastrear", html)
        self.assertIn('id="vtuber-camera-pip"', html)
        self.assertIn('allow="camera"', html)
        self.assertNotIn('allow="camera; microphone"', html)
        self.assertIn("/vtuber-track.html?embed=1", js)
        self.assertIn("setCameraPip(false)", js)  # abrir/fechar desliga
        self.assertIn("bt-vtuber-camera-stop", js)
        self.assertIn("bt-vtuber-camera-status", js)
        self.assertIn("ev.origin !== location.origin", js)
        self.assertIn("cameraPipHidden", js)
        self.assertIn(".vtuber-camera-pip", css)
        self.assertIn(".vtuber-camera-pip.is-hidden", css)
        # Checkbox nasce desmarcado (sem checked no HTML).
        m = re.search(r'id="vtuber-camera-toggle"[^>]*>', html)
        self.assertIsNotNone(m)
        self.assertNotIn("checked", m.group(0))

    def test_no_duplicated_mood_or_recording_blocks(self):
        js = _load("ui/vtuber_mask.js")
        for name in ("function applyMoodPreset", "function preloadMoodAssets",
                     "var MOOD_PRESETS", "function startRecording",
                     "function pickRecMime", "function updateRecTimer"):
            self.assertEqual(js.count(name), 1, name)
        self.assertNotIn("refreshMoodSelect();\n    refreshMoodSelect();", js)

    def test_android_mic_permission_only_what_was_requested(self):
        manifest_path = os.path.join(ROOT, "android/app/src/main/AndroidManifest.xml")
        if not os.path.exists(manifest_path):
            self.skipTest("android/ excluido na copia publica (.publicignore)")
        manifest = _load("android/app/src/main/AndroidManifest.xml")
        kt = _load("android/app/src/main/java/br/com/biazzitech/studio/MainActivity.kt")
        self.assertIn("android.permission.RECORD_AUDIO", manifest)
        self.assertIn("RESOURCE_AUDIO_CAPTURE", kt)
        self.assertIn("RESOURCE_VIDEO_CAPTURE", kt)
        self.assertIn("pendingPermissionResources", kt)
        self.assertIn("req.grant(wanted)", kt)
        self.assertNotIn("grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))", kt)

    def test_update_bat_warns_and_aborts_without_confirmation(self):
        bat = _load("bat/Update_aplicativo.bat")
        self.assertIn("Salve seu trabalho", bat)
        self.assertIn("set /p", bat)
        self.assertLess(bat.index("set /p"), bat.index("taskkill /F"))
        self.assertIn("Atualizacao cancelada", bat)
        self.assertIn("exit /b 1", bat)

    def test_video_pip_labelled_per_track(self):
        html = _load("studio_ui.html")
        self.assertIn("PiP da faixa:", html)
        self.assertIn("valem para todos os clipes desta faixa", html)
        self.assertIn("vid-clip-pip-lbl", _load("ui/video_studio.js"))

    def test_docs_1121_and_1122(self):
        changelog = _load("CHANGELOG.md")
        self.assertIn("## v1.12.2", changelog)
        self.assertIn("## v1.12.1", changelog)
        self.assertIn("v1.13.14 (Atual)", _load("studio_ui.html"))
        self.assertIn("Câmera / rastrear", _load("docs/MANUAL_3D_E_EDICAO.md"))
        self.assertIn("v1.12.2", _load("docs/release_notes/v1.12.2.md"))


if __name__ == "__main__":
    unittest.main()

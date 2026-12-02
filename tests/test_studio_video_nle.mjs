// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurtistic-nle-test-'));
fs.writeFileSync(path.join(tmpDir, 'package.json'), '{"type":"commonjs"}', 'utf8');
fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(tmpDir, 'node_modules'));

function loadTranspiledStudioLib(files) {
  for (const rel of files) {
    const srcPath = path.join(process.cwd(), 'packages/studio-core/src/lib', rel);
    const code = fs.readFileSync(srcPath, 'utf8');
    const out = ts.transpileModule(code, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
        skipLibCheck: true,
      },
      fileName: srcPath,
    }).outputText;
    const outPath = path.join(tmpDir, rel.replace(/\.ts$/, '.js'));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, out, 'utf8');
  }
}

loadTranspiledStudioLib(['video-cache.ts', 'video-editor-engine.ts', 'video-nle-engine.ts']);

const {
  evaluateKeyframesAtTime,
  evaluateAnimationTransform,
  computeAutoDuckingGain,
  interpolateCapCutWords,
  buildFreezeFrameOverlay,
  resolveActiveTransitionAtTime,
  validateV2OverlayAllowed,
  applyChromaKeyToImageData,
  computeBlurFillLayout,
  normalizeNleTimelinePayload,
  buildFfmpegNleExportInput,
  buildFfmpegFilterGraph,
} = require(path.join(tmpDir, 'video-nle-engine.js'));
const {
  parseVideoTimelinePayload,
  assertNoBlobUrlsForFfmpeg,
} = require(path.join(tmpDir, 'video-editor-engine.js'));

console.log('================================================================');
console.log('TESTES WAVE 1 (1E): MOTOR NLE + CHROMA + DUCKING + PONTE FFMPEG');
console.log('================================================================\n');

// 1. Retrocompatibilidade payload v1
const v1Raw = {
  version: 1,
  fps: 30,
  aspectRatio: '9:16',
  width: 720,
  height: 1280,
  clips: [
    {
      id: 'c1',
      label: 'Clipe 1',
      sourceKind: 'edge_drive',
      relativePath: '03-Comunicacao/Videos/c1.mp4',
      streamUrl: 'https://edge.example.com/c1.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1024,
      durationSec: 6,
      trimInSec: 0,
      trimOutSec: 5,
      volume: 1,
      speed: 1,
      filters: { preset: 'none', brightness: 100, contrast: 100, saturation: 100 },
    },
    {
      id: 'c2',
      label: 'Clipe 2',
      sourceKind: 'edge_drive',
      relativePath: '03-Comunicacao/Videos/c2.mp4',
      streamUrl: 'https://edge.example.com/c2.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1024,
      durationSec: 5,
      trimInSec: 0,
      trimOutSec: 5,
      volume: 1,
      speed: 1,
      filters: { preset: 'vivid', brightness: 105, contrast: 105, saturation: 110 },
    },
  ],
  audioTracks: [
    {
      id: 'a1-voice',
      label: 'Locução',
      role: 'voice',
      source: 'local',
      relativePath: '03-Comunicacao/Videos/locucoes/v1.webm',
      streamUrl: 'https://edge.example.com/v1.webm',
      durationSec: 4,
      startSec: 1,
      trimInSec: 0,
      trimOutSec: 4,
      volume: 1,
      fadeInSec: 0,
      fadeOutSec: 0,
    },
    {
      id: 'a2-music',
      label: 'Trilha',
      role: 'music',
      source: 'music_bank',
      streamUrl: 'https://edge.example.com/music.mp3',
      durationSec: 10,
      startSec: 0,
      trimInSec: 0,
      trimOutSec: 10,
      volume: 0.8,
      fadeInSec: 0,
      fadeOutSec: 0,
    },
  ],
  subtitles: [{ id: 's1', startSec: 0, endSec: 2, text: 'Olá física quântica' }],
  updatedAt: '2026-11-29T00:00:00.000Z',
};

const parsedV1 = parseVideoTimelinePayload(v1Raw);
assert.equal(parsedV1.clips.length, 2);
const normalized = normalizeNleTimelinePayload(v1Raw);
assert.equal(normalized.clips.length, 2);
assert.equal(normalized.audioTracks[0].role, 'voice');

// 2. Keyframes + Easing
const baseTf = { x: 0.5, y: 0.5, scale: 1, opacity: 1, rotation: 0 };
const kfs = [
  { id: 'k1', timeSec: 0, x: 0.2, opacity: 0, easing: 'ease-in-out' },
  { id: 'k2', timeSec: 2, x: 0.8, opacity: 1, easing: 'ease-in-out' },
];
const tfMid = evaluateKeyframesAtTime(baseTf, kfs, 1);
assert.ok(Math.abs(tfMid.x - 0.5) < 0.01);
assert.ok(Math.abs(tfMid.opacity - 0.5) < 0.01);

const animTf = evaluateAnimationTransform(baseTf, 'fade', 'none', 0.15, 3);
assert.ok(animTf.opacity < 1 && animTf.opacity > 0);

// 3. Transições
const trans = [{ id: 'tr1', betweenClipIds: ['c1', 'c2'], kind: 'crossfade', durationSec: 1 }];
const activeTrans = resolveActiveTransitionAtTime(trans, normalized.clips, 4.8);
assert.ok(activeTrans !== null);
assert.equal(activeTrans.transition.kind, 'crossfade');

// 4. Chroma Key CPU 2D (verde -> transparente; vermelho -> opaco)
const pixelBuf = new Uint8ClampedArray([
  0, 255, 0, 255,   // verde puro
  220, 20, 20, 255, // vermelho
]);
applyChromaKeyToImageData(pixelBuf, {
  enabled: true,
  keyColorHex: '#00ff00',
  threshold: 0.45,
  smoothness: 0.15,
  spillSuppression: 0.5,
});
assert.equal(pixelBuf[3], 0, 'Pixel verde deve virar transparente no chroma key');
assert.equal(pixelBuf[7], 255, 'Pixel vermelho deve permanecer opaco');

// 5. Blur 16:9 <-> 9:16
const blurLayout = computeBlurFillLayout(1920, 1080, 720, 1280);
assert.equal(blurLayout.needsBlurFill, true);
assert.equal(blurLayout.foreground.width, 720);
assert.ok(blurLayout.foreground.height < 1280);
assert.ok(blurLayout.background.width >= 720 && blurLayout.background.height >= 1280);

// 6. Auto-ducking A1 -> A2 (-10 dB, rampa 150ms)
const gainOutsideVoice = computeAutoDuckingGain(0.2, normalized.audioTracks, normalized.autoDucking);
const gainDuringVoice = computeAutoDuckingGain(2.5, normalized.audioTracks, normalized.autoDucking);
assert.ok(Math.abs(gainOutsideVoice - 1) < 0.01);
assert.ok(gainDuringVoice < 0.35 && gainDuringVoice > 0.25, `Ganho esperado ~0.316 (-10dB), obtido ${gainDuringVoice}`);

// 7. Legendas CapCut & Freeze Frame & Limite V2
const words = interpolateCapCutWords({ id: 's1', startSec: 0, endSec: 2, text: 'Olá física' });
assert.equal(words.length, 2);
assert.ok(words[0].endSec <= words[1].startSec + 0.001);
const freeze = buildFreezeFrameOverlay('c1', 2.0, 1.5);
assert.equal(freeze.holdSec, 1.5);
assert.equal(validateV2OverlayAllowed('video', { isSimple: true, isDesktopApp: false, isMobileViewport: true }).allowed, false);
assert.equal(validateV2OverlayAllowed('video', { isSimple: false, isDesktopApp: true, isMobileViewport: false }).allowed, true);

// 8. Filtergraph FFmpeg completo (xfade + chromakey + boxblur + overlay + ducking)
const nlePayload = {
  ...normalized,
  bgBlurFill: true,
  transitions: trans,
  clips: normalized.clips.map((c, idx) =>
    idx === 0
      ? { ...c, chromaKey: { enabled: true, keyColorHex: '#00ff00', threshold: 0.4, smoothness: 0.1, spillSuppression: 0.4 } }
      : c
  ),
  overlayClips: [
    {
      id: 'ov1',
      track: 'V2',
      kind: 'image',
      label: 'Slide 1',
      sourceKind: 'studio_slide',
      localFilePath: '/tmp/aurtistic-stage-123/slide1.png',
      startSec: 1,
      durationSec: 2,
      x: 0.5,
      y: 0.3,
      scale: 0.5,
      rotation: 0,
      opacity: 0.9,
      chromaKey: { enabled: true, keyColorHex: '#00ff00', threshold: 0.4, smoothness: 0.1, spillSuppression: 0.4 },
    },
  ],
  textOverlays: [
    {
      id: 'tx1',
      track: 'T1',
      kind: 'lower_third',
      text: 'Prof. Física',
      startSec: 0.5,
      durationSec: 3,
      x: 0.5,
      y: 0.85,
      scale: 1,
      rotation: 0,
      opacity: 1,
    },
  ],
};

const ffmpegInput = buildFfmpegNleExportInput(nlePayload);
const graph = buildFfmpegFilterGraph(ffmpegInput);
assert.ok(graph.filterComplex.includes('xfade='), 'Filtergraph deve conter xfade');
assert.ok(graph.filterComplex.includes('chromakey='), 'Filtergraph deve conter chromakey');
assert.ok(graph.filterComplex.includes('boxblur='), 'Filtergraph deve conter boxblur para bgBlurFill');
assert.ok(graph.filterComplex.includes('overlay='), 'Filtergraph deve conter overlay');

// 9. Rejeição estrita de blob: URL
assert.throws(
  () =>
    assertNoBlobUrlsForFfmpeg({
      clips: [{ label: 'c1', streamUrl: 'blob:http://localhost:3000/abc' }],
    }),
  /blob:/i
);
assert.throws(
  () =>
    assertNoBlobUrlsForFfmpeg({
      clips: [{ label: 'c1', streamUrl: 'https://edge.example.com/c1.mp4' }],
      overlays: [{ id: 'ov1', localFilePath: 'blob:http://localhost:3000/ov' }],
    }),
  /blob:/i
);

// 10. Verificação estrutural do IPC (AuthorizedPathsRegistry + blob:) e Fallback WebM Linux sem AAC
const ipcSrc = fs.readFileSync(path.join(process.cwd(), 'desktop/src/main/ipc.ts'), 'utf8');
assert.ok(ipcSrc.includes('aurtistic:stageTempMedia'));
assert.ok(ipcSrc.includes('validateFfmpegExportIpcPayload'));
assert.ok(ipcSrc.includes("checkSourceList(input.overlays, 'overlays')"));
assert.ok(ipcSrc.includes("checkSourceList(input.audioTracks, 'audioTracks')"));

const editorEngineSrc = fs.readFileSync(
  path.join(process.cwd(), 'packages/studio-core/src/lib/video-editor-engine.ts'),
  'utf8'
);
assert.ok(editorEngineSrc.includes('exportVideoWithMediaRecorderWebM'));
assert.ok(editorEngineSrc.includes('aacAudioSupported'));

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('✅ Todos os testes de 1E (Motor NLE + Chroma + Ducking + Ponte FFmpeg) passaram!');

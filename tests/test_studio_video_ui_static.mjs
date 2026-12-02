// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'packages/studio-core/src/components');
const names = ['StudioVideoTimelineNle', 'StudioVideoInteractiveStage', 'StudioVideoVoiceAndAssets'];
const src = Object.fromEntries(names.map((n) => [n, fs.readFileSync(path.join(dir, `${n}.tsx`), 'utf8')]));

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

for (const n of names) {
  const s = src[n];
  check(`${n}: AGPLv3 na linha 1`, () => assert.match(s.split('\n')[0], /AGPLv3/));
  check(`${n}: zero imports @/`, () => assert.doesNotMatch(s, /from\s+['"]@\//));
  check(`${n}: zero alert/confirm/prompt`, () => assert.doesNotMatch(s, /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/));
  check(`${n}: zero TODO/FIXME`, () => assert.doesNotMatch(s, /TODO|FIXME/));
  check(`${n}: zero hex literal`, () => assert.doesNotMatch(s, /#[0-9a-fA-F]{3,8}\b/));
  check(`${n}: não importa engines/host`, () =>
    assert.doesNotMatch(s, /from\s+['"][^'"]*(video-nle-engine|video-editor-engine|host-adapter)['"]/)
  );
}

check('data-studio-precision em Timeline e Stage', () => {
  assert.match(src.StudioVideoTimelineNle, /data-studio-precision="true"/);
  assert.match(src.StudioVideoInteractiveStage, /data-studio-precision="true"/);
});

check('VoiceAndAssets: stop de tracks, fila binária e quota', () => {
  const s = src.StudioVideoVoiceAndAssets;
  assert.match(s, /getTracks\(\)\.forEach\(\(track\) => track\.stop\(\)\)/);
  assert.match(s, /import \{[^}]*enqueueStudioVoiceBinaryJob[^}]*\} from '..\/lib\/studio-local-recovery'/);
  assert.match(s, /isStudioRecoveryQuotaError/);
  assert.match(s, /URL\.revokeObjectURL/);
  assert.match(s, /cancelAnimationFrame/);
  assert.match(s, /\.close\(\)/);
  assert.match(s, /finally \{/);
  assert.doesNotMatch(s, /base64|btoa\(/i);
});

// ---------- Comportamento real das funções puras ----------
const outDir = path.join(root, 'tests', '.tmp-video-ui');
fs.mkdirSync(outDir, { recursive: true });
async function load(name, patch = (s) => s) {
  const out = ts.transpileModule(patch(src[name]), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const file = path.join(outDir, `${name}.mjs`);
  fs.writeFileSync(file, out);
  return import(pathToFileURL(file).href);
}

try {
  const tl = await load('StudioVideoTimelineNle');
  const clip = (id, extra = {}) => ({
    id, label: id, sourceKind: 'local_file', mimeType: 'video/mp4', sizeBytes: 1, durationSec: 20,
    trimInSec: 0, trimOutSec: 10, volume: 1, speed: 1, filters: {}, ...extra,
  });
  const payload = {
    version: 2, fps: 30, aspectRatio: '16:9', width: 1920, height: 1080,
    clips: [clip('a'), clip('b', { trimInSec: 2, trimOutSec: 6 })],
    audioTracks: [], subtitles: [], updatedAt: 'x',
    transitions: [{ id: 't', betweenClipIds: ['a', 'b'], kind: 'crossfade', durationSec: 0.5 }],
  };

  check('computeClipSpans sequencial', () => {
    const sp = tl.computeClipSpans(payload.clips);
    assert.equal(sp[0].endSec, 10);
    assert.equal(sp[1].startSec, 10);
    assert.equal(sp[1].endSec, 14);
  });

  check('splitClipAtTime divide e reaponta transição', () => {
    const r = tl.splitClipAtTime(payload, 'a', 4);
    assert.equal(r.clips.length, 3);
    assert.equal(r.clips[0].trimOutSec, 4);
    assert.equal(r.clips[1].trimInSec, 4);
    assert.deepEqual(r.transitions[0].betweenClipIds, ['a-b', 'b']);
    assert.equal(tl.splitClipAtTime(payload, 'a', 0.01), payload);
    assert.equal(tl.splitClipAtTime(payload, 'zz', 4), payload);
  });

  check('splitClipAtTime respeita speed', () => {
    const p = { ...payload, clips: [clip('s', { speed: 2 })] };
    const r = tl.splitClipAtTime(p, 's', 2); // 2s timeline = 4s fonte
    assert.equal(r.clips[0].trimOutSec, 4);
  });

  check('trimClip limita bordas', () => {
    assert.equal(tl.trimClip(payload, 'a', 'end', -3).clips[0].trimOutSec, 7);
    assert.equal(tl.trimClip(payload, 'a', 'start', 2).clips[0].trimInSec, 2);
    assert.equal(tl.trimClip(payload, 'a', 'start', -5), payload);
    assert.equal(tl.trimClip(payload, 'a', 'end', 99).clips[0].trimOutSec, 20);
    assert.ok(tl.trimClip(payload, 'a', 'end', -99).clips[0].trimOutSec >= 0.1);
  });

  check('computeSnap magnético', () => {
    assert.deepEqual(tl.computeSnap(4.95, [0, 5, 9], 0.1), { timeSec: 5, snapped: true, point: 5 });
    assert.equal(tl.computeSnap(7, [0, 5, 9], 0.1).snapped, false);
    assert.equal(tl.computeSnap(6.9, [5, 7], 0.5).timeSec, 7);
  });

  check('marcadores e estados de faixa', () => {
    const m = tl.addMarkerAtTime(payload, 3);
    assert.equal(m.markers.length, 1);
    assert.equal(tl.addMarkerAtTime(m, 3), m);
    assert.equal(tl.setTrackState(payload, 'V2', 'locked', true).trackStates.V2.locked, true);
    assert.ok(tl.collectSnapPoints(m, 1.5).includes(3));
  });

  check('trimTimelineItem em overlay V2', () => {
    const p = { ...payload, overlayClips: [{ id: 'o', startSec: 2, durationSec: 4 }] };
    const r = tl.trimTimelineItem(p, 'V2', 'o', 'start', 1);
    assert.equal(r.overlayClips[0].startSec, 3);
    assert.equal(r.overlayClips[0].durationSec, 3);
  });

  const va = await load('StudioVideoVoiceAndAssets', (s) =>
    s.replace(
      /import \{ enqueueStudioVoiceBinaryJob[^;]*;/,
      'const enqueueStudioVoiceBinaryJob = async () => ({}); const isStudioRecoveryQuotaError = () => false;'
    )
  );
  check('isEdgeUnavailableError', () => {
    assert.equal(va.isEdgeUnavailableError({ status: 503 }), true);
    assert.equal(va.isEdgeUnavailableError(new Error('x'), false), true);
    assert.equal(va.isEdgeUnavailableError(new TypeError('Failed to fetch')), true);
    assert.equal(va.isEdgeUnavailableError(new Error('validation failed')), false);
  });
  check('teleprompter', () => {
    assert.deepEqual(va.markdownToTeleprompterWords('# Oi **mundo**\n- [link](http://x) fim'), ['Oi', 'mundo', 'link', 'fim']);
    assert.equal(va.teleprompterWordIndex(30, 120, 100), 60);
    assert.equal(va.teleprompterWordIndex(999, 120, 10), 9);
  });
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}

console.log(`\n${passed} verificações passaram.`);

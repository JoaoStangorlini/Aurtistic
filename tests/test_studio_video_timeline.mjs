// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadTsModules(tsFiles) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-m8b-ts-'));
  fs.symlinkSync(path.join(ROOT_DIR, 'node_modules'), path.join(outDir, 'node_modules'));
  const compilerOptions = {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    skipLibCheck: true,
  };
  for (const rel of tsFiles) {
    const srcPath = path.join(ROOT_DIR, rel);
    const rawCode = fs.readFileSync(srcPath, 'utf8');
    const rewritten = rawCode.replace(/(['"])@\/([^'"]+)\1/g, (_, q, sub) => {
      const targetAbs = path.join(outDir, 'src', sub).replace(/\\/g, '/');
      return `${q}${targetAbs}${q}`;
    });
    const out = ts.transpileModule(rewritten, { compilerOptions, fileName: srcPath });
    const targetPath = path.join(outDir, rel.replace(/\.tsx?$/, '.js'));
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, out.outputText, 'utf8');
  }
  return {
    requireRel: (rel) => require(path.join(outDir, rel.replace(/\.tsx?$/, '.js'))),
    cleanup: () => fs.rmSync(outDir, { recursive: true, force: true }),
  };
}

console.log('================================================================');
console.log('TESTES M8B: TRANSCRIÇÃO PT-BR, DIFF CIENTÍFICO & REVISÃO FASE 4');
console.log('================================================================\n');

const loader = loadTsModules([
  'src/types/studio-projects.ts',
  'src/lib/studio/methodology-schema.ts',
  'src/lib/studio/video-transcription-worker.ts',
  'src/lib/studio/ptbr-scientific-diff.ts',
  'src/lib/studio/phase-transitions.ts',
  'src/lib/studio/video-cache.ts',
  'src/lib/native-bridge.ts',
  'src/lib/studio/video-editor-engine.ts',
]);

try {
  const workerMod = loader.requireRel('src/lib/studio/video-transcription-worker.ts');
  const diffMod = loader.requireRel('src/lib/studio/ptbr-scientific-diff.ts');
  const phaseMod = loader.requireRel('src/lib/studio/phase-transitions.ts');

  // 1. Transcrição: timestamps + .srt / .vtt / manual + consentimento whisper-tiny (~55 MB)
  assert.equal(workerMod.WHISPER_TINY_ESTIMATED_MB, 55);
  assert.equal(workerMod.parseSubtitleTimestamp('00:01:24,500'), 84.5);
  assert.equal(workerMod.parseSubtitleTimestamp('01:24.250'), 84.25);
  assert.equal(workerMod.formatSubtitleTimestamp(84.5, 'srt'), '00:01:24,500');
  assert.equal(workerMod.formatSubtitleTimestamp(84.5, 'vtt'), '00:01:24.500');
  assert.equal(workerMod.formatCompactTimestamp(84.5), '01:24');

  const srtSample = `1
00:00:01,000 --> 00:00:04,500
Hoje vamos ver a fisica quantica e o foton.

2
00:00:05,000 --> 00:00:09,000
A foto sintese e a termo dinamica explicam a energia.
`;
  const parsedSrt = workerMod.parseSrtOrVtt(srtSample);
  assert.equal(parsedSrt.length, 2);
  assert.equal(parsedSrt[0].startSec, 1);
  assert.equal(parsedSrt[1].endSec, 9);

  const vttRoundtrip = workerMod.serializeCuesToVtt(parsedSrt);
  assert.ok(vttRoundtrip.startsWith('WEBVTT'));
  const parsedVtt = workerMod.parseSrtOrVtt(vttRoundtrip);
  assert.equal(parsedVtt.length, 2);
  assert.equal(parsedVtt[0].text, parsedSrt[0].text);

  const inlineTimed = workerMod.parseSrtOrVtt('[00:10] Primeiro conceito\n[00:18] Segundo conceito');
  assert.equal(inlineTimed.length, 2);
  assert.equal(inlineTimed[0].startSec, 10);
  assert.equal(inlineTimed[0].endSec, 18);

  const consentGate = await workerMod.runWhisperTinyTranscription(new Blob(['fake']), {
    consentConfirmed: false,
  });
  assert.equal(consentGate.ok, false);
  assert.equal(consentGate.errorCode, 'CONSENT_REQUIRED');
  console.log('✔ Parser/serializador .srt/.vtt/manual e trava transparente de ~55 MB validados.');

  // 2. Comparador fuzzy PT-BR científico ancorado no roteiro.md e glossário
  const roteiroMd = `
# Roteiro — Espectroscopia e Luz
**Física quântica** estuda como cada **fóton** interage na **difração** da luz.
Também comparamos **termodinâmica** e **fotossíntese**.
`;
  const glossary = [
    { term: 'difração', definition: 'Desvio da onda ao contornar obstáculos.' },
    { term: 'espectroscopia', definition: 'Análise da interação entre radiação e matéria.' },
  ];

  const cuesWithErrors = [
    {
      id: 'cue-1',
      startSec: 1,
      endSec: 5,
      text: 'Na fisica quantica cada foton sofre difrassao.',
    },
    {
      id: 'cue-2',
      startSec: 5,
      endSec: 10,
      text: 'Veja a foto sintese e a termo dinamica na espectroscopia.',
    },
  ];

  const report = diffMod.compareTranscriptWithScript(cuesWithErrors, roteiroMd, glossary);
  assert.ok(report.suggestions.length >= 5, `Esperava >= 5 sugestões, obteve ${report.suggestions.length}`);

  const pairs = report.suggestions.map((s) => `${s.foundText}=>${s.suggestedText}`);
  const hasFisicaQuantica =
    pairs.includes('fisica quantica=>física quântica') ||
    (pairs.includes('fisica=>física') && pairs.includes('quantica=>quântica'));
  assert.ok(hasFisicaQuantica, `Faltou física quântica em: ${pairs.join(', ')}`);
  assert.equal(pairs.some((p) => p.startsWith('Na ') || p.startsWith('na ')), false, `Preposição engolida indevidamente: ${pairs.join(', ')}`);
  assert.ok(pairs.some((p) => p === 'foton=>fóton'), `Faltou fóton em: ${pairs.join(', ')}`);
  assert.ok(pairs.some((p) => p === 'difrassao=>difração'), `Faltou difração em: ${pairs.join(', ')}`);
  assert.ok(pairs.some((p) => p === 'foto sintese=>fotossíntese'), `Faltou fotossíntese em: ${pairs.join(', ')}`);
  assert.ok(pairs.some((p) => p === 'termo dinamica=>termodinâmica'), `Faltou termodinâmica em: ${pairs.join(', ')}`);

  // Correção inline em 1 clique
  const oneSug = report.suggestions.find((s) => s.foundText === 'difrassao');
  assert.ok(oneSug);
  const afterOne = diffMod.applySingleScientificCorrection(cuesWithErrors, oneSug);
  assert.ok(afterOne[0].text.includes('difração.'));

  // Correção em lote mantendo offsets
  const afterAll = diffMod.applyAllScientificCorrections(cuesWithErrors, report.suggestions);
  assert.ok(afterAll[0].text.includes('física quântica'));
  assert.ok(afterAll[0].text.includes('fóton'));
  assert.ok(afterAll[0].text.includes('difração'));
  assert.ok(afterAll[1].text.includes('fotossíntese'));
  assert.ok(afterAll[1].text.includes('termodinâmica'));
  console.log('✔ Comparador fuzzy PT-BR científico e correção em 1 clique validados.');

  // 3. Transição sequencial estrita e restrições por papel
  const fullCaps = {
    canApproveIdea: true,
    canApproveScript: true,
    canApproveCreation: true,
    canApproveFinal: true,
    canArchiveProject: true,
  };
  const editorCaps = {
    canApproveIdea: false,
    canApproveScript: false,
    canApproveCreation: false,
    canApproveFinal: false,
    canArchiveProject: false,
  };

  // Bloqueia saltos fora da sequência
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'sugestao',
      targetPhase: 'criacao',
      capabilities: fullCaps,
    }).ok,
    false
  );
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'sugestao',
      targetPhase: 'aprovado',
      capabilities: fullCaps,
    }).ok,
    false
  );
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'criacao',
      targetPhase: 'aprovado',
      capabilities: fullCaps,
    }).ok,
    false
  );
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'elaboracao',
      targetPhase: 'revisao',
      skipPhases: [],
      capabilities: fullCaps,
    }).ok,
    false
  );
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'elaboracao',
      targetPhase: 'revisao',
      skipPhases: ['criacao'],
      capabilities: fullCaps,
    }).ok,
    true
  );

  // Restrições por papel em elaboracao -> criacao, revisao -> aprovado e devolução
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'elaboracao',
      targetPhase: 'criacao',
      capabilities: editorCaps,
    }).ok,
    false
  );
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'revisao',
      targetPhase: 'aprovado',
      capabilities: editorCaps,
    }).ok,
    false
  );
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'revisao',
      targetPhase: 'criacao',
      notes: 'Ajustar legenda',
      capabilities: editorCaps,
    }).ok,
    false
  );
  // Parecer obrigatório na devolução
  assert.equal(
    phaseMod.validateStudioPhaseTransition({
      currentPhase: 'revisao',
      targetPhase: 'elaboracao',
      notes: 'ok',
      capabilities: fullCaps,
    }).ok,
    false
  );
  const validReturn = phaseMod.validateStudioPhaseTransition({
    currentPhase: 'revisao',
    targetPhase: 'elaboracao',
    notes: 'Corrigir explicação do efeito fotoelétrico.',
    capabilities: fullCaps,
  });
  assert.equal(validReturn.ok, true);
  assert.equal(validReturn.resetScriptApproval, true);
  assert.equal(validReturn.approvalDecision, 'changes_requested');
  console.log('✔ Transições sequenciais estritas, alçadas e parecer obrigatório validados.');

  // 4. Checklist pedagógico automático (Fase 4)
  const checklist = phaseMod.buildStudioReviewChecklist({
    project: {
      project_type: 'video',
      script_approved_at: '2026-11-27T12:00:00Z',
      methodology_json: {
        schemaVersion: 2,
        targetAudience: 'Ensino Médio',
        languageRegister: 'jovem',
        summary: 'Vídeo curto sobre difração.',
        objectives: [
          {
            id: 'obj-1',
            title: 'Explicar difração',
            dimensions: {
              como: 'Experimento com laser',
              formato: 'Vídeo curto vertical',
              recursos: 'Laser e fenda simples',
            },
            glossaryTerms: glossary,
          },
        ],
        references: [],
        customDimensions: [],
      },
      objectives_markdown: '',
      methodology_markdown: '',
      target_audience: 'Ensino Médio',
      summary: 'Vídeo curto sobre difração.',
      video_timeline_payload: { subtitles: parsedSrt },
    },
    documents: [
      { id: 'd1', project_id: 'p1', file_path: 'proposta.md', doc_kind: 'proposta', created_at: '', updated_at: '' },
      { id: 'd2', project_id: 'p1', file_path: 'roteiro.md', doc_kind: 'roteiro', created_at: '', updated_at: '' },
    ],
    branches: [],
    commits: [],
    comments: [
      {
        id: 'c1',
        project_id: 'p1',
        anchor_type: 'video_timestamp',
        video_timestamp_sec: 12.5,
        body_markdown: 'Revisar dicção em 00:12',
        status: 'open',
        created_at: '',
        updated_at: '',
      },
    ],
  });
  assert.equal(checklist.openVideoTimestampCommentsCount, 1);
  assert.ok(checklist.items.some((i) => i.id === 'video_subtitles_glossary' && i.passed));
  assert.ok(checklist.items.some((i) => i.id === 'review_comments' && !i.passed));
  console.log('✔ Checklist pedagógico automático e contagem de timestamps em vídeo validados.');

  // 5. Verificação estática dos arquivos modificados/criados no M8B
  const reviewSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioReviewApprovalView.tsx'),
    'utf8'
  );
  const panelSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioVideoTranscriptionPanel.tsx'),
    'utf8'
  );
  const docsActionsSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/app/(dashboard)/organizacoes/studio-docs-actions.ts'),
    'utf8'
  );
  const projActionsSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/app/(dashboard)/organizacoes/studio-projects-actions.ts'),
    'utf8'
  );

  for (const [name, code] of [
    ['StudioReviewApprovalView.tsx', reviewSrc],
    ['StudioVideoTranscriptionPanel.tsx', panelSrc],
  ]) {
    assert.equal(/\b(alert|prompt|confirm)\s*\(/.test(code), false, `${name} não pode usar alert/prompt/confirm.`);
  }
  assert.ok(docsActionsSrc.includes('video_timestamp_sec: normalizedVideoTs'));
  assert.ok(projActionsSrc.includes('validateStudioPhaseTransition'));
  assert.ok(reviewSrc.includes('Override Auditado P7-A'));
  console.log('✔ Contratos de UI, timestamp, P7-A e ausência de alert/prompt/confirm validados.');

  // 6. Testes M9: Cache LRU 150 MB, proxies 480p/720p, higiene VideoFrame/ImageBitmap/ObjectURL,
  //    rebaixamento por dropped frames, AudioEncoder.isConfigSupported fallback e ErrorBoundary
  const videoCacheMod = loader.requireRel('src/lib/studio/video-cache.ts');
  const videoEngineMod = loader.requireRel('src/lib/studio/video-editor-engine.ts');

  assert.equal(videoCacheMod.VIDEO_CACHE_MAX_BYTES, 150 * 1024 * 1024);

  const d480 = videoCacheMod.computeProxyDimensions(1920, 1080, '480p');
  assert.equal(d480.shouldDownscale, true);
  assert.equal(d480.height, 480);
  assert.equal(d480.width % 2, 0);

  const d720Portrait = videoCacheMod.computeProxyDimensions(1080, 1920, '720p');
  assert.equal(d720Portrait.shouldDownscale, true);
  assert.equal(d720Portrait.width, 720);
  assert.equal(d720Portrait.height, 1280);

  const dSmall = videoCacheMod.computeProxyDimensions(640, 360, '480p');
  assert.equal(dSmall.shouldDownscale, false);

  const MB = 1024 * 1024;
  const lruPlan = videoCacheMod.computeLruEvictions(
    [
      { cacheKey: 'a::480p', sizeBytes: 60 * MB, lastAccessedAt: 100 },
      { cacheKey: 'b::720p', sizeBytes: 50 * MB, lastAccessedAt: 300 },
      { cacheKey: 'c::480p', sizeBytes: 30 * MB, lastAccessedAt: 200 },
    ],
    35 * MB,
    'd::480p'
  );
  assert.equal(lruPlan.accepted, true);
  assert.deepEqual(lruPlan.keysToEvict, ['a::480p']);
  assert.ok(lruPlan.projectedTotalBytes <= videoCacheMod.VIDEO_CACHE_MAX_BYTES);

  const tooBigPlan = videoCacheMod.computeLruEvictions([], 160 * MB, 'huge::720p');
  assert.equal(tooBigPlan.accepted, false);
  assert.equal(tooBigPlan.reason, 'EXCEEDS_MAX_CACHE_BYTES');

  // Higiene estrita VideoFrame / ImageBitmap / Worker / ObjectURL
  let closedFrames = 0;
  let closedBitmaps = 0;
  let terminatedWorkers = 0;
  const tracker = new videoCacheMod.VideoResourceTracker();
  tracker.trackVideoFrame({ close: () => { closedFrames++; } });
  tracker.trackImageBitmap({ close: () => { closedBitmaps++; } });
  tracker.trackWorker({ terminate: () => { terminatedWorkers++; } });
  assert.deepEqual(tracker.getCounts(), {
    objectUrls: 0,
    videoFrames: 1,
    imageBitmaps: 1,
    workers: 1,
  });
  const disposed = tracker.disposeAll();
  assert.equal(disposed.closedFrames, 1);
  assert.equal(disposed.closedBitmaps, 1);
  assert.equal(disposed.terminatedWorkers, 1);
  assert.equal(closedFrames, 1);
  assert.equal(closedBitmaps, 1);
  assert.equal(terminatedWorkers, 1);
  assert.deepEqual(tracker.getCounts(), {
    objectUrls: 0,
    videoFrames: 0,
    imageBitmaps: 0,
    workers: 0,
  });

  // Rebaixamento dinâmico por dropped frames
  const qCtrl = new videoCacheMod.PreviewQualityController({ cooldownMs: 1000 });
  const evalOk = qCtrl.samplePlaybackQuality({ totalFrames: 30, droppedFrames: 1, nowMs: 2000 });
  assert.equal(evalOk.downgraded, false);
  const evalDrop1 = qCtrl.samplePlaybackQuality({ totalFrames: 60, droppedFrames: 9, nowMs: 3000 });
  assert.equal(evalDrop1.downgraded, true);
  assert.equal(evalDrop1.fromTier, 'original');
  assert.equal(evalDrop1.toTier, '720p');
  const evalCooldown = qCtrl.samplePlaybackQuality({ totalFrames: 90, droppedFrames: 20, nowMs: 3500 });
  assert.equal(evalCooldown.downgraded, false);
  const evalDrop2 = qCtrl.samplePlaybackQuality({ totalFrames: 120, droppedFrames: 25, nowMs: 5000 });
  assert.equal(evalDrop2.downgraded, true);
  assert.equal(evalDrop2.toTier, '480p');

  // AudioEncoder.isConfigSupported('mp4a.40.2') com fallback limpo para Linux
  const prevVideoEncoder = globalThis.VideoEncoder;
  const prevVideoFrame = globalThis.VideoFrame;
  const prevAudioEncoder = globalThis.AudioEncoder;
  const prevAudioData = globalThis.AudioData;
  try {
    globalThis.VideoEncoder = {
      isConfigSupported: async () => ({ supported: true }),
    };
    globalThis.VideoFrame = function FakeVideoFrame() {};
    globalThis.AudioEncoder = {
      isConfigSupported: async (cfg) => {
        assert.equal(cfg.codec, 'mp4a.40.2');
        throw new Error('AAC encoder unavailable on Linux');
      },
    };
    globalThis.AudioData = function FakeAudioData() {};
    const linuxNoAacReport = await videoEngineMod.detectVideoExportCapabilities();
    assert.equal(linuxNoAacReport.h264Supported, true);
    assert.equal(linuxNoAacReport.aacAudioSupported, false);
    assert.equal(linuxNoAacReport.audioCodecString, null);
    assert.equal(linuxNoAacReport.recommendedMode, 'webcodecs_mp4');

    globalThis.AudioEncoder = {
      isConfigSupported: async () => ({ supported: true }),
    };
    const withAacReport = await videoEngineMod.detectVideoExportCapabilities();
    assert.equal(withAacReport.aacAudioSupported, true);
    assert.equal(withAacReport.audioCodecString, 'mp4a.40.2');
  } finally {
    globalThis.VideoEncoder = prevVideoEncoder;
    globalThis.VideoFrame = prevVideoFrame;
    globalThis.AudioEncoder = prevAudioEncoder;
    globalThis.AudioData = prevAudioData;
  }

  // Contratos estáticos de StudioEngineErrorBoundary, StudioVideoWorkbench e StudioProjectShellView
  const boundarySrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioEngineErrorBoundary.tsx'),
    'utf8'
  );
  const workbenchSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioVideoWorkbench.tsx'),
    'utf8'
  );
  const shellSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioProjectShellView.tsx'),
    'utf8'
  );
  assert.equal(/\b(alert|prompt|confirm)\s*\(/.test(boundarySrc), false);
  assert.ok(boundarySrc.includes('loadStudioRecoverySnapshot'));
  assert.ok(boundarySrc.includes("video: 'video_timeline'"));
  assert.ok(workbenchSrc.includes('StudioEngineErrorBoundary'));
  assert.ok(workbenchSrc.includes('PreviewQualityController'));
  assert.ok(workbenchSrc.includes('VideoResourceTracker'));
  assert.ok(shellSrc.includes('StudioEngineErrorBoundary'));

  // M10: Isolamento next/dynamic (ssr: false) + ErrorBoundary nos 4 motores pesados
  const orgStudioSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/OrganizationPostStudio.tsx'),
    'utf8'
  );
  const workspaceSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioWorkspaceView.tsx'),
    'utf8'
  );
  const scriptSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioScriptWorkbench.tsx'),
    'utf8'
  );
  const latexWrapSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioLatexDocumentEditor.tsx'),
    'utf8'
  );
  assert.ok(orgStudioSrc.includes('StudioEngineErrorBoundary'));
  assert.ok(workspaceSrc.includes('StudioEngineErrorBoundary'));
  assert.ok(workspaceSrc.includes('ssr: false'));
  assert.ok(scriptSrc.includes('StudioEngineErrorBoundary'));
  assert.ok(latexWrapSrc.includes('ssr: false'));
  assert.ok(shellSrc.includes("engineKind=\"hub\"") && shellSrc.includes("engineKind=\"video\""));
  assert.ok(shellSrc.includes('ssr: false'));
  console.log('✔ Módulo M9 (LRU 150 MB, proxies 480p/720p, higiene recursos, dropped frames, AAC fallback & ErrorBoundary) e isolamento M10 validados.');
} finally {
  loader.cleanup();
}

console.log('\n✅ Todos os testes dos Módulos M8B & M9 passaram!');

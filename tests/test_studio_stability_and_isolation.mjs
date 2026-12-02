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

function loadTsModule(tsFiles) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-ts-test-stability-'));
  const compilerOptions = {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    skipLibCheck: true,
  };
  for (const rel of tsFiles) {
    const srcPath = path.join(ROOT_DIR, rel);
    const code = fs.readFileSync(srcPath, 'utf8');
    const out = ts.transpileModule(code, { compilerOptions, fileName: srcPath });
    const targetPath = path.join(outDir, rel.replace(/\.tsx?$/, '.js'));
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, out.outputText, 'utf8');
  }
  return {
    requireFromOutDir(relJs) {
      return require(path.join(outDir, relJs));
    },
    cleanup() {
      fs.rmSync(outDir, { recursive: true, force: true });
    },
  };
}

console.log('=== Testes: Estabilidade, Isolamento, Tela Preta e Títulos do Studio ===\n');

const tsLoader = loadTsModule([
  'packages/studio-core/src/lib/studio-session-keys.ts',
  'packages/studio-core/src/lib/studio-idb.ts',
]);

try {
  const keys = tsLoader.requireFromOutDir('packages/studio-core/src/lib/studio-session-keys.js');
  const idb = tsLoader.requireFromOutDir('packages/studio-core/src/lib/studio-idb.js');

  console.log('1. Isolamento por chave composta {scopeId}:{editorType}:{projectId}...');
  const keyA = keys.buildCompositeStudioKey({
    scopeId: 'org:labdiv',
    editorType: 'imagem',
    projectId: 'proj-A',
  });
  const keyB = keys.buildCompositeStudioKey({
    scopeId: 'org:labdiv',
    editorType: 'imagem',
    projectId: 'proj-B',
  });
  const keyC = keys.buildCompositeStudioKey({
    scopeId: 'org:labdiv',
    editorType: 'grafica',
    projectId: 'proj-A',
  });
  const keyPersonal = keys.buildCompositeStudioKey({
    scopeId: 'personal:user-1',
    editorType: 'imagem',
    projectId: 'proj-A',
  });
  assert.equal(keyA, 'org_labdiv:imagem:proj-A');
  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, keyC);
  assert.notEqual(keyA, keyPersonal);

  const idbKeyA = idb.buildStorageKey('org:labdiv', 'proj-A', 'u1', 'imagem');
  const idbKeyB = idb.buildStorageKey('org:labdiv', 'proj-B', 'u1', 'imagem');
  assert.notEqual(idbKeyA, idbKeyB);
  assert.match(idbKeyA, /u:u1::org:labdiv:imagem:proj-A/);
  console.log('   ✓ Chaves compostas isolam escopo, editorType e projectId');

  console.log('2. Normalização de telas na hidratação (anti-tela preta)...');
  const norm = keys.normalizeHydratedSlides(
    [{ id: 'slide-real', title: 'Capa', aspectRatio: '1:1', backgroundColor: '#111', globalFilters: {}, layers: [{ id: 'l1', type: 'text', text: 'Oi' }], showBrandBadge: false }],
    () => ({ id: 'fallback', title: 'Fallback', aspectRatio: '1:1', backgroundColor: '#000', globalFilters: {}, layers: [], showBrandBadge: false }),
    'slide-inexistente'
  );
  assert.equal(norm.slides.length, 1);
  assert.equal(norm.activeSlideId, 'slide-real');
  console.log('   ✓ normalizeHydratedSlides faz fallback seguro para slides[0].id');

  console.log('3. Empty-State Guard...');
  assert.equal(keys.hasMeaningfulDraftContent({ slides: [] }), false);
  assert.equal(keys.hasMeaningfulDraftContent({ slides: [{ id: 's1', layers: [] }] }), false);
  assert.equal(
    keys.hasMeaningfulDraftContent({ slides: [{ id: 's1', layers: [{ id: 'l1', type: 'text' }] }] }),
    true
  );
  console.log('   ✓ hasMeaningfulDraftContent bloqueia overwrite vazio');

  console.log('4. Títulos padrão e auto-título inteligente com limpeza de tags...');
  const defaultTitle = keys.buildDefaultDraftTitle('grafica', new Date(2026, 11, 2, 15, 57));
  assert.equal(defaultTitle, 'Rascunho · Gráfico (02/12 15:57)');

  const smart = keys.extractSmartTitleFromSlides([
    {
      id: 's1',
      layers: [
        { id: 't1', type: 'text', visible: true, fontSize: 18, text: 'Subtítulo menor' },
        { id: 't2', type: 'text', visible: true, fontSize: 42, text: '[r:color=#FFCC00]SHOW DE FÍSICA[/r] 2026' },
      ],
    },
  ]);
  assert.equal(smart, 'SHOW DE FÍSICA 2026');
  console.log('   ✓ Títulos padrão e auto-título funcionam com limpeza de tags [r:]');

  console.log('5. Verificando guards estruturais nos módulos de runtime...');
  const autoSaveSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/hooks/useStudioAutoSave.ts'),
    'utf8'
  );
  assert.match(autoSaveSrc, /isHydrating/);
  assert.match(autoSaveSrc, /wasNonEmptyRef/);
  assert.match(autoSaveSrc, /flushFrozenWithKeepalive/);
  assert.match(autoSaveSrc, /activeSessionKeyRef/);

  const adapterSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/lib/studio/aurtistic-studio-adapter.ts'),
    'utf8'
  );
  assert.doesNotMatch(adapterSrc, /theme\.isStudioActive/);
  assert.doesNotMatch(adapterSrc, /\[theme,\s*tokens/);

  const draftsApiSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/app/api/studio/drafts/route.ts'),
    'utf8'
  );
  assert.match(draftsApiSrc, /skippedEmptyOverwrite/);
  assert.match(draftsApiSrc, /rascunho-\$\{editorType\}-\$\{draftId\}\.studio\.json/);

  const versionsApiSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/app/api/studio/versions/route.ts'),
    'utf8'
  );
  assert.match(versionsApiSrc, /eq\('project_id', projectId\)/);
  assert.match(versionsApiSrc, /eq\('editor_type', editorType\)/);
  console.log('   ✓ Todos os guards estruturais verificados');

  console.log('\n✅ TODOS OS TESTES DE ESTABILIDADE E ISOLAMENTO DO STUDIO PASSARAM!');
} finally {
  tsLoader.cleanup();
}

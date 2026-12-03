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
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-m7a-ts-'));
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
    // Reescreve alias `@/...` para caminho absoluto dentro do outDir temporário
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

async function runTests() {
  console.log('=== M7A: Testes de Formatos 1440px, Poster A3/A4, Panfleto/Trifold & PDF Híbrido IDV ===');

  const loaded = loadTsModules([
    'src/components/organizacoes/studio/types.ts',
    'src/lib/org-brand-tokens.ts',
    'src/lib/studio/canvas-formats.ts',
    'src/lib/studio/md-latex-tokenizer.ts',
    'src/lib/studio/latex-canvas-renderer.ts',
    'src/lib/canvas-tokenized-text.ts',
    'src/lib/studio/lut-processor.ts',
    'src/lib/studio/drawing-renderer.ts',
    'src/lib/studio/canvas-renderer.ts',
    'src/lib/studio/studio-exporter.ts',
  ]);

  try {
    const {
      STUDIO_EDITOR_MAX_SIDE_PX,
      resolveCanvasDimensions,
      getSlidePageLimit,
    } = loaded.requireRel('src/lib/studio/canvas-formats.ts');

    const {
      matchIdvPdfFamily,
      registerOrgIdvFontsInPdf,
      shouldRasterizeTextLayerNeonGlow,
    } = loaded.requireRel('src/lib/studio/studio-exporter.ts');

    const { ORG_BRAND_PRESETS } = loaded.requireRel('src/lib/org-brand-tokens.ts');

    // 1. Teto seguro de 1440px no maior lado durante edição em todos os formatos
    const formatChecks = [
      ['1:1', { orientation: 'portrait' }],
      ['4:5', { orientation: 'portrait' }],
      ['9:16', { orientation: 'portrait' }],
      ['16:9', { orientation: 'landscape' }],
      ['a4', { orientation: 'portrait' }],
      ['a4', { orientation: 'landscape' }],
      ['a3', { orientation: 'portrait' }],
      ['a3', { orientation: 'landscape' }],
      ['panfleto', { orientation: 'landscape', trifoldEnabled: true }],
      ['custom', { customWidth: 300, customHeight: 400, customUnit: 'mm', orientation: 'portrait' }],
      ['custom', { customWidth: 21, customHeight: 29.7, customUnit: 'cm', orientation: 'landscape' }],
      ['custom', { customWidth: 2400, customHeight: 1200, customUnit: 'px', orientation: 'landscape' }],
    ];

    for (const [aspect, meta] of formatChecks) {
      const dims = resolveCanvasDimensions(aspect, meta);
      assert.ok(
        dims.editWidth <= STUDIO_EDITOR_MAX_SIDE_PX && dims.editHeight <= STUDIO_EDITOR_MAX_SIDE_PX,
        `Formato ${aspect} excedeu teto de ${STUDIO_EDITOR_MAX_SIDE_PX}px: ${dims.editWidth}x${dims.editHeight}`
      );
      assert.ok(dims.exportWidth >= 320 && dims.exportHeight >= 320);
      assert.ok(dims.pageMmWidth > 10 && dims.pageMmHeight > 10);
    }

    const a3Portrait = resolveCanvasDimensions('a3', { orientation: 'portrait' }, 'poster');
    assert.equal(a3Portrait.pageMmWidth, 297);
    assert.equal(a3Portrait.pageMmHeight, 420);
    assert.equal(a3Portrait.editHeight, 1440);
    assert.equal(a3Portrait.isSinglePageOnly, true);
    assert.equal(a3Portrait.bleedMm, 3);

    const trifold = resolveCanvasDimensions('panfleto', { trifoldEnabled: true });
    assert.equal(trifold.trifoldEnabled, true);
    assert.equal(trifold.orientation, 'landscape');
    assert.equal(trifold.pageMmWidth, 297);
    assert.equal(trifold.pageMmHeight, 210);
    assert.equal(trifold.maxSlides, 2);

    // 2. Bloqueio de Slide 2 em página única
    assert.equal(getSlidePageLimit('1:1', 'insta_imagem'), 1);
    assert.equal(getSlidePageLimit('4:5', 'poster'), 1);
    assert.equal(getSlidePageLimit('a3', 'post'), 1);
    assert.equal(getSlidePageLimit('panfleto', 'panfleto'), 2);
    assert.equal(getSlidePageLimit('4:5', 'insta_carrossel'), null);
    console.log('✔ Teto 1440px, Poster A3/A4, Panfleto Frente/Verso + Trifold, Custom e Página Única validados.');

    // 3. Regra seletiva de glow (V3-Q13) + Fontes IDV no VFS do jsPDF
    const showTokens = ORG_BRAND_PRESETS['show-da-fisica']; // glowIntensity = 1.2
    const labdivTokens = ORG_BRAND_PRESETS['labdiv']; // glowIntensity = 0.75

    const neonTitleLayer = {
      id: 'l-title',
      type: 'text',
      name: 'Título',
      visible: true,
      locked: false,
      opacity: 1,
      x: 0.1,
      y: 0.1,
      width: 0.8,
      height: 0.2,
      rotation: 0,
      text: '[r:SHOW] [b:DE] [g:FÍSICA]',
      textKind: 'title',
      fontFamily: showTokens.fontDisplay,
      fontSize: 64,
      color: '',
      align: 'center',
      bold: true,
      italic: false,
      lineHeight: 1.2,
    };

    assert.equal(shouldRasterizeTextLayerNeonGlow(neonTitleLayer, showTokens), true);
    assert.equal(shouldRasterizeTextLayerNeonGlow(neonTitleLayer, labdivTokens), false);

    const plainBodyLayer = {
      ...neonTitleLayer,
      id: 'l-body',
      text: 'Texto normal sem brilho neon',
      textKind: 'body',
      color: '#ffffff',
    };
    assert.equal(shouldRasterizeTextLayerNeonGlow(plainBodyLayer, showTokens), false);

    assert.equal(matchIdvPdfFamily(showTokens.fontDisplay).registeredPdfFamily, 'IDVOrbitron');
    assert.equal(matchIdvPdfFamily(labdivTokens.fontDisplay).registeredPdfFamily, 'IDVSpaceGrotesk');
    assert.equal(matchIdvPdfFamily(ORG_BRAND_PRESETS['hs'].fontDisplay).registeredPdfFamily, 'IDVJetBrainsMono');

    const fakeTtf = new ArrayBuffer(256);
    new DataView(fakeTtf).setUint32(0, 0x00010000, false);
    const vfsFiles = [];
    const addedFonts = [];
    const regSet = await registerOrgIdvFontsInPdf(
      {
        addFileToVFS: (fileName) => vfsFiles.push(fileName),
        addFont: (_vfs, fontName, style) => addedFonts.push(`${fontName}:${style}`),
      },
      showTokens,
      { fetcher: async () => fakeTtf }
    );
    assert.ok(vfsFiles.includes('Orbitron-Bold.ttf'));
    assert.ok(addedFonts.includes('IDVOrbitron:bold'));
    assert.ok(regSet.has('IDVInter:normal'));
    console.log('✔ PDF Híbrido V3-Q13 (Fontes IDV no VFS, vetor [r:]/[b:] e raster só em glowIntensity > 0.9) validado.');

    // 4. Contratos estáticos em StudioCanvasStage, StudioWorkspaceView, StudioCarouselStrip e canvas-renderer
    const stageSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioCanvasStage.tsx'),
      'utf8'
    );
    assert.equal(stageSrc.includes('ov.width / 1080'), false, 'StudioCanvasStage não pode hardcodar / 1080');
    assert.equal(stageSrc.includes('const canonicalW = 1080'), false, 'StudioCanvasStage não pode hardcodar canonicalW = 1080');
    assert.ok(stageSrc.includes('Dobra 1 (33%)') && stageSrc.includes('Sangria '), 'Guias visuais de dobra e sangria devem existir no palco');

    const rendererSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/lib/studio/canvas-renderer.ts'),
      'utf8'
    );
    assert.equal(rendererSrc.includes('Dobra 1'), false, 'Guias nunca podem vazar para canvas-renderer.ts (export)');
    assert.equal(rendererSrc.includes('Sangria'), false, 'Sangria nunca pode vazar para canvas-renderer.ts (export)');

    const workspaceSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioWorkspaceView.tsx'),
      'utf8'
    );
    const stageComponentSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioCanvasStage.tsx'),
      'utf8'
    );
    assert.ok(workspaceSrc.includes('Trifold') && stageComponentSrc.includes('pageLimitReached'));
    assert.equal(/\b(alert|prompt|confirm)\s*\(/.test(workspaceSrc), false);

    const stripSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioCarouselStrip.tsx'),
      'utf8'
    );
    assert.ok(stripSrc.includes('pageLimitReached'));
    console.log('✔ Contratos estáticos de UI, ausência de 1080 hardcoded e ocultação de guias no export validados.');
    console.log('\n✅ Todos os testes do Módulo M7A passaram!');
  } finally {
    loaded.cleanup();
  }
}

runTests();

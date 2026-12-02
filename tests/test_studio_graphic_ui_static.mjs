// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const FILES = [
  'packages/studio-core/src/components/StudioGraphicEditor.tsx',
  'packages/studio-core/src/components/StudioGraphicArtboard.tsx',
  'packages/studio-core/src/components/StudioGraphicPanels.tsx',
];

for (const rel of FILES) {
  const full = path.join(ROOT, rel);
  assert.ok(fs.existsSync(full), `Arquivo ausente: ${rel}`);
  const src = fs.readFileSync(full, 'utf8');

  assert.ok(
    src.startsWith('// Este programa é um software livre (Licença AGPLv3)'),
    `Cabeçalho AGPLv3 ausente em ${rel}`
  );
  assert.equal(/(?:from\s+['"]@\/|import\(\s*['"]@\/)/.test(src), false, `Import @/ proibido em ${rel}`);
  assert.equal(/\b(?:alert|confirm|prompt)\s*\(/.test(src), false, `Diálogo nativo proibido em ${rel}`);
  assert.equal(/\b(?:TODO|FIXME)\b/.test(src), false, `TODO/FIXME proibido em ${rel}`);
  assert.equal(/\b(?:Original|Dividir|Pincel)\b/.test(src), false, `Ferramenta fotográfica proibida no Gráfico: ${rel}`);
}

const artboardSrc = fs.readFileSync(
  path.join(ROOT, 'packages/studio-core/src/components/StudioGraphicArtboard.tsx'),
  'utf8'
);
assert.ok(artboardSrc.includes('data-studio-precision="true"'), 'data-studio-precision="true" ausente em StudioGraphicArtboard');
assert.ok(artboardSrc.includes('shiftKey'), 'Modificador Shift ausente em StudioGraphicArtboard');
assert.ok(artboardSrc.includes('altKey'), 'Modificador Alt ausente em StudioGraphicArtboard');
assert.ok(/Space|Espaço|\bspace\b/i.test(artboardSrc), 'Modificador Espaço (pan) ausente em StudioGraphicArtboard');

const editorSrc = fs.readFileSync(
  path.join(ROOT, 'packages/studio-core/src/components/StudioGraphicEditor.tsx'),
  'utf8'
);
assert.ok(editorSrc.includes('runPreflight'), 'Preflight 1-clique ausente em StudioGraphicEditor');
assert.ok(editorSrc.includes('upscaleLowDpiImages'), 'Controle de elevação de DPI ausente em StudioGraphicEditor');

console.log('✅ test_studio_graphic_ui_static.mjs OK (todos os invariantes 1D validados)');

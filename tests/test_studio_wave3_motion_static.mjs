// Este programa é um software livre (Licença AGPLv3)
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = process.cwd();
const HUB_ROOT = path.resolve(ROOT, '../HUB LabDiv');

const MOTION_FILES = [
  'packages/studio-core/src/components/motion/ReactiveCard.tsx',
  'packages/studio-core/src/components/motion/SegmentedPillSwitch.tsx',
  'packages/studio-core/src/components/motion/SplashExpand.tsx',
  'packages/studio-core/src/components/motion/index.ts',
];

for (const rel of MOTION_FILES) {
  const full = path.join(ROOT, rel);
  assert.ok(fs.existsSync(full), `Arquivo ausente: ${rel}`);
  const src = fs.readFileSync(full, 'utf8');
  assert.ok(src.split('\n')[0].includes('AGPLv3'), `${rel}: AGPLv3 ausente na linha 1`);
  assert.equal(/from\s+['"]@\//.test(src), false, `${rel}: import proibido @/ encontrado`);
  assert.equal(/\b(alert|confirm|prompt)\s*\(/.test(src), false, `${rel}: diálogo nativo encontrado`);
  assert.equal(/\b(TODO|FIXME)\b/.test(src), false, `${rel}: TODO/FIXME encontrado`);
  assert.equal(/#[0-9a-fA-F]{6}\b/.test(src), false, `${rel}: hex hardcoded encontrado`);
  if (rel.endsWith('.tsx')) {
    assert.equal(/<motion\.|\bfrom\s+['"]framer-motion['"][^;]*\bmotion\b/.test(src), false, `${rel}: proibido usar motion.* completo; usar m.*`);
  }
}

const gbe = fs.readFileSync(path.join(ROOT, 'src/components/motion/GlobalButtonEffects.tsx'), 'utf8');
for (const attr of [
  'data-studio-precision',
  'data-no-magnetic',
  'data-dnd-zone',
  'data-vault-select',
  'data-photo-inspect',
  'data-context-menu',
]) {
  assert.ok(gbe.includes(attr), `GlobalButtonEffects deve ignorar ${attr}`);
}

const layoutSrc = fs.readFileSync(path.join(ROOT, 'src/app/layout.tsx'), 'utf8');
assert.ok(layoutSrc.includes('LazyMotion') && layoutSrc.includes('domAnimation'), 'Aurtistic layout deve usar LazyMotion + domAnimation');

for (const cssPath of [
  path.join(ROOT, 'src/app/globals.css'),
  path.join(HUB_ROOT, 'src/app/globals.css'),
]) {
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.ok(css.includes('[data-studio-precision="true"]'), `${cssPath}: falta regra data-studio-precision`);
  assert.ok(css.includes('prefers-reduced-motion: reduce'), `${cssPath}: falta prefers-reduced-motion`);
}

console.log('✅ test_studio_wave3_motion_static.mjs OK (todos os invariantes Wave 3 validados)');

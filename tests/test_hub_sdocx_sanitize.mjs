// Este programa é um software livre (Licença AGPLv3)
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = process.cwd();
const HUB_ROOT = path.resolve(ROOT, '../HUB LabDiv');

const schemaPath = path.join(HUB_ROOT, 'src/lib/sdocx-sanitize-schema.ts');
assert.ok(fs.existsSync(schemaPath), 'sdocx-sanitize-schema.ts ausente no HUB LabDiv');
const schemaSrc = fs.readFileSync(schemaPath, 'utf8');

for (const tag of ['math', 'semantics', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'annotation', 'mark']) {
  assert.ok(schemaSrc.includes(`'${tag}'`), `SDOCX_SANITIZE_SCHEMA deve preservar tag <${tag}>`);
}
for (const attr of ['className', 'style', 'aria-hidden', 'colSpan', 'rowSpan']) {
  assert.ok(schemaSrc.includes(`'${attr}'`), `SDOCX_SANITIZE_SCHEMA deve preservar atributo ${attr}`);
}

const rendererPath = path.join(HUB_ROOT, 'src/components/reading/SdocxArticleRenderer.tsx');
const rendererSrc = fs.readFileSync(rendererPath, 'utf8');
assert.ok(rendererSrc.includes('rehypeSanitize'), 'SdocxArticleRenderer deve usar rehypeSanitize');
assert.ok(rendererSrc.includes('SDOCX_SANITIZE_SCHEMA'), 'SdocxArticleRenderer deve usar SDOCX_SANITIZE_SCHEMA');

const textBlockPath = path.join(HUB_ROOT, 'src/app/enviar/components/blocks/TextBlock.tsx');
const textBlockSrc = fs.readFileSync(textBlockPath, 'utf8');
assert.ok(textBlockSrc.includes('rehypeSanitize'), 'TextBlock deve usar rehypeSanitize');
assert.ok(textBlockSrc.includes('SDOCX_SANITIZE_SCHEMA'), 'TextBlock deve usar SDOCX_SANITIZE_SCHEMA');

console.log('✅ test_hub_sdocx_sanitize.mjs OK (KaTeX, MathML, tabelas e sanitização validados)');

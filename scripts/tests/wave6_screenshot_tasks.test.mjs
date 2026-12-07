// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(root, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(
    (id) => {
      if (mocks[id]) return mocks[id];
      throw new Error(`Unexpected require: ${id}`);
    },
    mod,
    mod.exports
  );
  return mod.exports;
}

const parser = loadTsModule('src/lib/screenshot-task-parser.ts');
const imageClient = loadTsModule('src/lib/screenshot-image-client.ts', {
  './screenshot-task-parser': parser,
});

const sampleDimensions = [
  { id: 'dim-trabalho', label: 'Trabalho', isOrganization: false },
  { id: 'org-labdiv', label: 'LabDiv', organizationId: '11111111-1111-4111-8111-111111111111', isOrganization: true },
  { id: 'dim-pessoal', label: 'Pessoal', isOrganization: false },
];

// 1. Normalização do payload Gemini (JSON com code fence, prioridades, dimensões e deduplicação de tempId)
{
  const rawGemini = '```json\n' + JSON.stringify({
    tasks: [
      {
        tempId: 't1',
        title: '  Enviar orçamento do vídeo institucional  ',
        description: '  Maria pediu o PDF atualizado até sexta-feira. ',
        suggestedDimensionId: 'labdiv',
        suggestedPriority: 'high',
        sourceQuote: 'Manda o orçamento até sexta por favor',
      },
      {
        tempId: 't1',
        title: 'Comprar cabo HDMI',
        description: '',
        suggestedDimensionId: 'inexistente',
        suggestedPriority: 'baixa',
        sourceQuote: 'Precisa de cabo HDMI novo',
      },
      {
        tempId: 'empty',
        title: '   ',
        description: 'Ignorar item sem título',
        suggestedDimensionId: 'dim-pessoal',
        suggestedPriority: 'Média',
        sourceQuote: '',
      },
    ],
  }) + '\n```';

  const parsed = parser.parseGeminiScreenshotResponse(rawGemini, sampleDimensions);
  assert.equal(parsed.length, 2, 'Deve ignorar itens sem título');
  assert.equal(parsed[0].tempId, 't1');
  assert.equal(parsed[0].title, 'Enviar orçamento do vídeo institucional');
  assert.equal(parsed[0].suggestedDimensionId, 'org-labdiv', 'Deve resolver dimensão por label case-insensitive');
  assert.equal(parsed[0].suggestedPriority, 'Alta', 'Deve normalizar prioridade high -> Alta');

  assert.notEqual(parsed[1].tempId, 't1', 'Deve deduplicar tempId repetido');
  assert.equal(parsed[1].suggestedDimensionId, null, 'Dimensão desconhecida deve virar null');
  assert.equal(parsed[1].suggestedPriority, 'Baixa');
}

// 2. Normalização de prioridade padrão e string vazia
{
  assert.equal(parser.normalizeScreenshotPriority('urgente'), 'Alta');
  assert.equal(parser.normalizeScreenshotPriority('normal'), 'Média');
  assert.equal(parser.normalizeScreenshotPriority(undefined), 'Média');
  assert.deepEqual(parser.parseGeminiScreenshotResponse('', sampleDimensions), []);
}

// 3. Limites de batch de imagens (respeitando teto seguro abaixo de 4.5 MB da Vercel)
{
  const emptyCheck = parser.validateScreenshotUploadBatch([]);
  assert.equal(emptyCheck.ok, false);

  const tooMany = Array.from({ length: parser.MAX_SCREENSHOT_FILES + 1 }, () => ({
    mimeType: 'image/webp',
    byteLength: 100_000,
  }));
  assert.equal(parser.validateScreenshotUploadBatch(tooMany).ok, false);

  const invalidMime = parser.validateScreenshotUploadBatch([
    { mimeType: 'application/pdf', byteLength: 50_000 },
  ]);
  assert.equal(invalidMime.ok, false);

  const overSingleLimit = parser.validateScreenshotUploadBatch([
    { mimeType: 'image/jpeg', byteLength: parser.MAX_SINGLE_IMAGE_BYTES + 1 },
  ]);
  assert.equal(overSingleLimit.ok, false);

  const overTotalLimit = parser.validateScreenshotUploadBatch([
    { mimeType: 'image/webp', byteLength: 1_200_000 },
    { mimeType: 'image/webp', byteLength: 1_200_000 },
    { mimeType: 'image/webp', byteLength: 1_200_000 },
  ]);
  assert.equal(overTotalLimit.ok, false);

  const validBatch = parser.validateScreenshotUploadBatch([
    { mimeType: 'image/webp', byteLength: 800_000 },
    { mimeType: 'image/jpeg', byteLength: 900_000 },
  ]);
  assert.equal(validBatch.ok, true);
  assert.equal(validBatch.totalBytes, 1_700_000);
}

// 4. Redimensionamento proporcional e estimativa base64
{
  const scaled = imageClient.computeTargetDimensions(2720, 1360, 1360);
  assert.deepEqual(scaled, { width: 1360, height: 680 });

  const portrait = imageClient.computeTargetDimensions(1080, 2400, 1360);
  assert.deepEqual(portrait, { width: 612, height: 1360 });

  const alreadySmall = imageClient.computeTargetDimensions(800, 600, 1360);
  assert.deepEqual(alreadySmall, { width: 800, height: 600 });

  assert.equal(imageClient.estimateBase64Bytes('SGVsbG8='), 5);
}

console.log('✅ wave6_screenshot_tasks.test.mjs: todos os testes passaram');

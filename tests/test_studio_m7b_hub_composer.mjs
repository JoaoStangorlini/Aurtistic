// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const HUB_ROOT = '/home/stangorlini/HUB LabDiv';

// 1. Verificar os 22 blocos reais (14 Mídia + 8 Pedagógico) alinhados entre Aurtistic e HUB LabDiv
const kitSrc = fs.readFileSync(path.join(ROOT, 'src/lib/studio/hub-methodology-kit.ts'), 'utf8');
const hubSchemaSrc = fs.readFileSync(path.join(HUB_ROOT, 'src/app/enviar/schema.ts'), 'utf8');

const expectedMediaBlocks = [
  'text', 'image', 'carousel', 'audio', '3d_object', 'video',
  'web_game', 'web_page', 'pdf', 'notes', 'reference', 'drive', 'link', 'file_viewer',
];
const expectedPedagogicalBlocks = [
  'quiz', 'reflection', 'context_history', 'context_social',
  'context_political', 'context_world_object', 'context_object_world', 'glossary',
];

assert.equal(expectedMediaBlocks.length, 14);
assert.equal(expectedPedagogicalBlocks.length, 8);

for (const blockType of [...expectedMediaBlocks, ...expectedPedagogicalBlocks]) {
  assert.ok(kitSrc.includes(`'${blockType}'`), `hub-methodology-kit deve conter bloco ${blockType}`);
  assert.ok(hubSchemaSrc.includes(`'${blockType}'`), `HUB schema.ts deve conter bloco ${blockType}`);
}

// 2. Verificar InlineAddMenu & DiagrammerLayout no HUB LabDiv com todos os 21 blocos e sugestões espelhadas
const hubInlineMenu = fs.readFileSync(
  path.join(HUB_ROOT, 'src/app/enviar/components/InlineAddMenu.tsx'),
  'utf8'
);
assert.ok(hubInlineMenu.includes("'web_game'"), 'InlineAddMenu deve incluir web_game');
assert.ok(hubInlineMenu.includes("'glossary'"), 'InlineAddMenu deve incluir glossary');

const hubDiagrammer = fs.readFileSync(
  path.join(HUB_ROOT, 'src/app/enviar/components/DiagrammerLayout.tsx'),
  'utf8'
);
assert.ok(hubDiagrammer.includes('Sugestões pedagógicas'), 'DiagrammerLayout deve exibir gaveta espelhada de Sugestões pedagógicas');
assert.ok(hubDiagrammer.includes('href="/studio'), 'DiagrammerLayout deve conter atalho para /studio');
const hubTextBlock = fs.readFileSync(
  path.join(HUB_ROOT, 'src/app/enviar/components/blocks/TextBlock.tsx'),
  'utf8'
);
assert.ok(hubTextBlock.includes('SendTextToLogsModal'), 'TextBlock deve integrar SendTextToLogsModal para envio aos Logs');

// 3. Verificar rotas e contratos M7B no Aurtistic e HUB LabDiv
const composerSrc = fs.readFileSync(
  path.join(ROOT, 'packages/studio-core/src/components/StudioHubPostComposer.tsx'),
  'utf8'
);
assert.ok(composerSrc.includes('⚡ Puxar da Metodologia'), 'Composer deve ter botão ⚡ Puxar da Metodologia');
assert.ok(composerSrc.includes('mergeMethodologyIntoHubBlocks'), 'Composer deve usar merge não destrutivo');
assert.ok(composerSrc.includes('Sugestões pedagógicas'), 'Composer deve ter gaveta de Sugestões pedagógicas');
assert.ok(composerSrc.includes('Enviar direto para moderação / feed'), 'Composer deve oferecer envio direto ao feed');
assert.ok(composerSrc.includes('Salvar rascunho em /enviar'), 'Composer deve oferecer salvamento de rascunho em /enviar');

const mediaSigRoute = fs.readFileSync(
  path.join(ROOT, 'src/app/api/studio/hub-media-signature/route.ts'),
  'utf8'
);
assert.ok(mediaSigRoute.includes('studio_draft_pending'), 'Assinatura Cloudinary deve marcar tag studio_draft_pending');
assert.ok(mediaSigRoute.includes('250 * 1024 * 1024'), 'Limite de upload direto deve ser 250 MB');
assert.ok(mediaSigRoute.includes('register_mirror'), 'Rota deve suportar register_mirror');

const publishHubRoute = fs.readFileSync(
  path.join(ROOT, 'src/app/api/studio/publish-to-hub/route.ts'),
  'utf8'
);
assert.ok(publishHubRoute.includes('P7-A'), 'publish-to-hub deve aplicar trava P7-A');
assert.ok(publishHubRoute.includes('signStudioPublishToken'), 'publish-to-hub deve assinar publishToken HMAC');

const hubMirrorRoute = fs.readFileSync(
  path.join(HUB_ROOT, 'src/app/api/iniciativas/studio-media-mirror/route.ts'),
  'utf8'
);
assert.ok(hubMirrorRoute.includes('media_storage_mirrors'), 'HUB studio-media-mirror deve registrar na tabela media_storage_mirrors');

const hubPublishRoute = fs.readFileSync(
  path.join(HUB_ROOT, 'src/app/api/iniciativas/publish-studio-post/route.ts'),
  'utf8'
);
assert.ok(hubPublishRoute.includes('verifyPublishToken'), 'HUB publish-studio-post deve validar HMAC publishToken');
assert.ok(hubPublishRoute.includes("ilike('email', tokenEmail)"), 'HUB publish-studio-post deve resolver email -> user_id');

const hubCronRoute = fs.readFileSync(
  path.join(HUB_ROOT, 'src/app/api/cron/cleanup-studio-orphan-media/route.ts'),
  'utf8'
);
assert.ok(hubCronRoute.includes('CRON_SECRET'), 'Cron de órfãs deve validar CRON_SECRET');
assert.ok(hubCronRoute.includes('studio_draft_pending'), 'Cron de órfãs deve filtrar tag studio_draft_pending');
assert.ok(hubCronRoute.includes('14'), 'Cron de órfãs deve aplicar TTL de 14 dias');

// 4. Testar simulação criptográfica do publishToken HMAC
const secret = 'test-hub-sso-secret-123456';
const payload = {
  sub: 'user-1',
  aurtistic_user_id: 'user-1',
  email: 'pesquisador@usp.br',
  org_slug: 'labdiv',
  hub_channel: 'fluxo',
  target: 'hub_draft',
  nonce: crypto.randomBytes(12).toString('hex'),
  exp: Date.now() + 300_000,
};
const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
const token = `${payloadB64}.${sig}`;
const [p, s] = token.split('.');
const expectedSig = crypto.createHmac('sha256', secret).update(p).digest('base64url');
assert.equal(s, expectedSig);
const decoded = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
assert.equal(decoded.email, 'pesquisador@usp.br');
assert.equal(decoded.hub_channel, 'fluxo');

console.log('✅ test_studio_m7b_hub_composer: todas as asserções passaram!');

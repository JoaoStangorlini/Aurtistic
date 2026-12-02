// Este programa é um software livre (Licença AGPLv3)
// Teste de Regressão M0 — Acesso ao Cofre do Studio (403 -> 200), cleanOrgSlug, readOnly e UI sem hex/alert
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadTsModule(tsFiles) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-m0-ts-'));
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
    outDir,
    requireRel: (rel) => require(path.join(outDir, rel.replace(/\.tsx?$/, '.js'))),
    cleanup: () => fs.rmSync(outDir, { recursive: true, force: true }),
  };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return true;
    } catch {
      // Servidor ainda subindo
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Servidor Edge de teste não respondeu em ${baseUrl}/api/health dentro de ${timeoutMs}ms.`);
}

// 1x1 PNG mínimo válido para testes de listagem/stream
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

async function run() {
  console.log('=== M0: Testes de Regressão de Acesso ao Cofre do Studio ===');

  // ── Parte 1: Contratos estáticos (studio-actions.ts, server.js, StudioVaultBrowserModal.tsx) ──
  const studioActionsSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/app/(dashboard)/organizacoes/studio-actions.ts'),
    'utf8'
  );
  const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'servidor/server.js'), 'utf8');
  const modalSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioVaultBrowserModal.tsx'),
    'utf8'
  );

  // 1.1 listVaultFolderAction passos 3 (org->org) e 4 (listagem padrão) devem usar purpose: 'vault' + readOnly: true
  const listFnStart = studioActionsSrc.indexOf('export async function listVaultFolderAction');
  const listFnEnd = studioActionsSrc.indexOf('export async function rehydrateStudioDraftAction');
  assert.ok(listFnStart > 0 && listFnEnd > listFnStart, 'listVaultFolderAction deve existir em studio-actions.ts');
  const listFnBody = studioActionsSrc.slice(listFnStart, listFnEnd);

  const passo4Idx = listFnBody.indexOf('// 4. Listagem padrão');
  assert.ok(passo4Idx > 0, 'Passo 4 de listVaultFolderAction deve existir');
  const passo4TicketBlock = listFnBody.slice(passo4Idx, passo4Idx + 450);
  assert.match(passo4TicketBlock, /purpose:\s*'vault'/, 'Passo 4 deve assinar ticket com purpose: "vault"');
  assert.match(passo4TicketBlock, /readOnly:\s*true/, 'Passo 4 deve assinar ticket com readOnly: true');
  assert.doesNotMatch(passo4TicketBlock, /purpose:\s*'share'/, 'Passo 4 NÃO pode usar purpose: "share" sem prefixo');

  const passo3Idx = listFnBody.indexOf('if (isOrgTarget)');
  assert.ok(passo3Idx > 0, 'Passo 3 (org->org) de listVaultFolderAction deve existir');
  const passo3TicketBlock = listFnBody.slice(passo3Idx, listFnBody.indexOf('if (res.ok)', passo3Idx));
  assert.match(passo3TicketBlock, /purpose:\s*'vault'/, 'Passo 3 (org->org) deve assinar ticket com purpose: "vault"');
  assert.match(passo3TicketBlock, /readOnly:\s*true/, 'Passo 3 (org->org) deve assinar ticket com readOnly: true');

  // 1.2 server.js deve atribuir cleanOrgSlug normalizado em req.tenant.orgSlug
  assert.match(
    serverSrc,
    /orgSlug:\s*scopeType\s*===\s*'org'\s*\?\s*cleanOrgSlug\s*:\s*null/,
    'servidor/server.js deve atribuir cleanOrgSlug em req.tenant.orgSlug'
  );
  assert.doesNotMatch(
    serverSrc,
    /orgSlug:\s*scopeType\s*===\s*'org'\s*\?\s*String\(payload\.orgSlug\)/,
    'servidor/server.js não pode gravar String(payload.orgSlug) bruto em req.tenant.orgSlug'
  );

  // 1.3 StudioVaultBrowserModal.tsx: zero cores hex hardcoded, zero alert/confirm/prompt, estados 403/503/vazio
  const hexMatches = modalSrc.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  assert.equal(hexMatches.length, 0, `StudioVaultBrowserModal.tsx não deve conter hex hardcoded, encontrado: ${hexMatches.join(', ')}`);
  assert.doesNotMatch(modalSrc, /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/, 'StudioVaultBrowserModal.tsx não pode usar alert/confirm/prompt');
  assert.match(modalSrc, /errorCode === 'forbidden'/, 'Modal deve diferenciar estado 403 (forbidden)');
  assert.match(modalSrc, /errorCode === 'offline'/, 'Modal deve diferenciar estado 503/offline');
  assert.match(modalSrc, /data-vault-empty-state="folder-empty"/, 'Modal deve diferenciar pasta vazia');

  console.log('✓ Contratos estáticos M0 validados (studio-actions.ts, server.js, StudioVaultBrowserModal.tsx)');

  // ── Parte 2: Integração real HTTP contra servidor/server.js isolado ──
  const testSecret = 'm0-regression-hmac-secret-test-key-2026';
  const prevSecret = process.env.EDGE_HMAC_SECRET;
  process.env.EDGE_HMAC_SECRET = testSecret;

  const tsBundle = loadTsModule(['src/lib/edge-urls.ts', 'src/lib/edge-ticket.ts']);
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-m0-vault-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const testUserId = '11111111-2222-4333-8444-555555555555';

  // Popula arquivos de teste para Org (labdiv), Org alias (show-da-fisica) e Usuário Pessoal
  fs.mkdirSync(path.join(tmpStorage, 'orgs', 'labdiv', 'Fotos'), { recursive: true });
  fs.writeFileSync(path.join(tmpStorage, 'orgs', 'labdiv', 'Fotos', 'experimento.png'), TINY_PNG);

  fs.mkdirSync(path.join(tmpStorage, 'orgs', 'show-da-fisica', 'Palco'), { recursive: true });
  fs.writeFileSync(path.join(tmpStorage, 'orgs', 'show-da-fisica', 'Palco', 'show.png'), TINY_PNG);

  fs.mkdirSync(path.join(tmpStorage, 'users', testUserId, 'Pessoal'), { recursive: true });
  fs.writeFileSync(path.join(tmpStorage, 'users', testUserId, 'Pessoal', 'minha-foto.png'), TINY_PNG);

  let serverLogs = '';
  const child = spawn(process.execPath, [path.join(ROOT_DIR, 'servidor/server.js')], {
    cwd: path.join(ROOT_DIR, 'servidor'),
    env: {
      ...process.env,
      PORT: String(port),
      STORAGE_DIR: tmpStorage,
      EDGE_HMAC_SECRET: testSecret,
      VAULT_ENCRYPTION_ENABLED: 'false',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { serverLogs += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverLogs += chunk.toString(); });

  try {
    await waitForHealth(baseUrl, 12000);
    const { signEdgeTenantTicket } = tsBundle.requireRel('src/lib/edge-ticket.ts');

    // 2.1 Guarda de segurança: purpose: 'share' sem allowedPaths/allowedPrefix DEVE continuar retornando 403
    {
      const badShareTicket = signEdgeTenantTicket({
        userId: testUserId,
        scopeType: 'org',
        orgSlug: 'labdiv',
        role: 'member',
        purpose: 'share',
        readOnly: true,
        allowDownload: false,
        ttlMs: 5 * 60 * 1000,
      });
      const res = await fetch(`${baseUrl}/api/tenant/list?${new URLSearchParams({ folder: '', ticket: badShareTicket.ticket })}`);
      assert.equal(res.status, 403, 'Ticket purpose="share" sem allowedPaths/allowedPrefix deve continuar retornando 403');
    }

    // 2.2 Cofre da Organização (purpose: 'vault', readOnly: true) -> 200 e lista pastas/imagens
    {
      const orgTicket = signEdgeTenantTicket({
        userId: testUserId,
        scopeType: 'org',
        orgSlug: 'labdiv',
        organizationId: '1ab41410-0000-4000-8000-000000000001',
        role: 'member',
        purpose: 'vault',
        readOnly: true,
        allowDownload: false,
        ttlMs: 5 * 60 * 1000,
      });
      const rootRes = await fetch(`${baseUrl}/api/tenant/list?${new URLSearchParams({ folder: '', ticket: orgTicket.ticket })}`);
      assert.equal(rootRes.status, 200, 'Cofre Org com purpose="vault" + readOnly=true deve retornar 200');
      const rootJson = await rootRes.json();
      assert.ok(rootJson.folders.some((f) => f.name === 'Fotos'), 'Raiz da org labdiv deve listar pasta Fotos');

      const subRes = await fetch(`${baseUrl}/api/tenant/list?${new URLSearchParams({ folder: 'Fotos', ticket: orgTicket.ticket })}`);
      assert.equal(subRes.status, 200, 'Subpasta Fotos da org labdiv deve retornar 200');
      const subJson = await subRes.json();
      assert.ok(subJson.files.some((f) => f.name === 'experimento.png'), 'Subpasta Fotos deve listar experimento.png');
    }

    // 2.3 Cofre Pessoal (purpose: 'vault', readOnly: true) -> 200 e lista pastas/imagens
    {
      const userTicket = signEdgeTenantTicket({
        userId: testUserId,
        scopeType: 'user',
        role: 'member',
        purpose: 'vault',
        readOnly: true,
        allowDownload: false,
        ttlMs: 5 * 60 * 1000,
      });
      const rootRes = await fetch(`${baseUrl}/api/tenant/list?${new URLSearchParams({ folder: '', ticket: userTicket.ticket })}`);
      assert.equal(rootRes.status, 200, 'Cofre Pessoal com purpose="vault" + readOnly=true deve retornar 200');
      const rootJson = await rootRes.json();
      assert.ok(rootJson.folders.some((f) => f.name === 'Pessoal'), 'Raiz do cofre pessoal deve listar pasta Pessoal');

      const subRes = await fetch(`${baseUrl}/api/tenant/list?${new URLSearchParams({ folder: 'Pessoal', ticket: userTicket.ticket })}`);
      assert.equal(subRes.status, 200);
      const subJson = await subRes.json();
      assert.ok(subJson.files.some((f) => f.name === 'minha-foto.png'), 'Subpasta Pessoal deve listar minha-foto.png');
    }

    // 2.4 cleanOrgSlug: alias 'showdefisica' -> 'show-da-fisica' e fallback por organizationId sem orgSlug
    {
      const aliasTicket = signEdgeTenantTicket({
        userId: testUserId,
        scopeType: 'org',
        orgSlug: 'showdefisica',
        role: 'member',
        purpose: 'vault',
        readOnly: true,
        allowDownload: false,
        ttlMs: 5 * 60 * 1000,
      });
      const aliasList = await fetch(`${baseUrl}/api/tenant/list?${new URLSearchParams({ folder: 'Palco', ticket: aliasTicket.ticket })}`);
      assert.equal(aliasList.status, 200, 'Alias orgSlug="showdefisica" deve resolver para show-da-fisica');
      const aliasJson = await aliasList.json();
      assert.ok(aliasJson.files.some((f) => f.name === 'show.png'), 'Alias showdefisica deve enxergar Palco/show.png');

      const aliasStream = await fetch(`${baseUrl}/api/tenant/stream?${new URLSearchParams({ path: 'Palco/show.png', ticket: aliasTicket.ticket })}`);
      assert.equal(aliasStream.status, 200, 'Stream usando alias orgSlug normalizado deve retornar 200');

      const idOnlyTicket = signEdgeTenantTicket({
        userId: testUserId,
        scopeType: 'org',
        organizationId: '1ab41410-0000-4000-8000-000000000001',
        role: 'member',
        purpose: 'vault',
        readOnly: true,
        allowDownload: false,
        ttlMs: 5 * 60 * 1000,
      });
      const idOnlyList = await fetch(`${baseUrl}/api/tenant/list?${new URLSearchParams({ folder: 'Fotos', ticket: idOnlyTicket.ticket })}`);
      assert.equal(idOnlyList.status, 200, 'Ticket org sem orgSlug (apenas organizationId) deve resolver cleanOrgSlug="labdiv"');
      const idOnlyJson = await idOnlyList.json();
      assert.ok(idOnlyJson.files.some((f) => f.name === 'experimento.png'));
    }

    // 2.5 Bloqueio rigoroso de escrita para ticket purpose: 'vault', readOnly: true (mesmo com quotaLimitBytes > 0)
    {
      const roTicket = signEdgeTenantTicket({
        userId: testUserId,
        scopeType: 'org',
        orgSlug: 'labdiv',
        organizationId: '1ab41410-0000-4000-8000-000000000001',
        role: 'admin',
        purpose: 'vault',
        quotaLimitBytes: 100 * 1024 * 1024,
        readOnly: true,
        allowDownload: false,
        ttlMs: 5 * 60 * 1000,
      });
      const headers = {
        'content-type': 'application/json',
        'x-tenant-ticket': roTicket.ticket,
      };
      const writeChecks = [
        ['POST', '/api/tenant/folder', { parentFolder: '', name: 'hack' }],
        ['POST', '/api/tenant/mkdir', { parentFolder: '', name: 'hack2' }],
        ['POST', '/api/tenant/note', { path: 'nota.md', content: 'bloqueado' }],
        ['POST', '/api/tenant/rename', { fromPath: 'Fotos/experimento.png', toPath: 'Fotos/x.png' }],
        ['DELETE', '/api/tenant/entry?path=Fotos/experimento.png', null],
        ['POST', '/api/tenant/shortcut', { parentFolder: '', name: 'sc', targetRelPath: 'Fotos' }],
        ['DELETE', '/api/tenant/shortcut?path=sc', null],
        ['POST', '/api/tenant/upload/chunked/init', { folder: '', filename: 'a.bin', totalBytes: 10 }],
        ['DELETE', '/api/tenant/upload/chunked/up_fake_123456', null],
      ];
      for (const [method, urlPath, body] of writeChecks) {
        const res = await fetch(`${baseUrl}${urlPath}`, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
        });
        assert.equal(
          res.status,
          403,
          `Endpoint de escrita ${method} ${urlPath} DEVE bloquear ticket readOnly=true com 403 (recebeu ${res.status})`
        );
      }
      assert.ok(
        fs.existsSync(path.join(tmpStorage, 'orgs', 'labdiv', 'Fotos', 'experimento.png')),
        'Arquivo original deve permanecer intacto após tentativas readOnly'
      );
      assert.ok(
        !fs.existsSync(path.join(tmpStorage, 'orgs', 'labdiv', 'hack')),
        'Nenhuma pasta deve ser criada por ticket readOnly'
      );
    }

    // 2.6 Ticket por arquivo (purpose: 'share' com allowedPaths explícito) funciona para o alvo e bloqueia fora do alvo
    {
      const fileTicket = signEdgeTenantTicket({
        userId: testUserId,
        scopeType: 'org',
        orgSlug: 'labdiv',
        role: 'member',
        purpose: 'share',
        allowedPaths: ['Fotos/experimento.png'],
        readOnly: true,
        allowDownload: false,
        ttlMs: 5 * 60 * 1000,
      });
      const okStream = await fetch(`${baseUrl}/api/tenant/stream?${new URLSearchParams({ path: 'Fotos/experimento.png', ticket: fileTicket.ticket })}`);
      assert.equal(okStream.status, 200, 'Stream do arquivo autorizado em allowedPaths deve retornar 200');

      const deniedStream = await fetch(`${baseUrl}/api/tenant/stream?${new URLSearchParams({ path: 'Fotos/outro.png', ticket: fileTicket.ticket })}`);
      assert.equal(deniedStream.status, 403, 'Stream fora de allowedPaths deve retornar 403');
    }

    console.log('✓ Integração HTTP real contra servidor/server.js validada (6 cenários passando)');
    console.log('=== TODOS OS TESTES M0 PASSARAM ===');
  } catch (err) {
    console.error('Logs do servidor de teste:\n', serverLogs);
    throw err;
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 150));
    tsBundle.cleanup();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
    if (prevSecret === undefined) {
      delete process.env.EDGE_HMAC_SECRET;
    } else {
      process.env.EDGE_HMAC_SECRET = prevSecret;
    }
  }
}

run().catch((err) => {
  console.error('❌ Falha no teste M0:', err);
  process.exit(1);
});

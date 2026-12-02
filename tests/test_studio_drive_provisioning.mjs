// Este programa é um software livre (Licença AGPLv3)
// Teste M6 — Drive Pré-Montado, server.js mkdir anti-traversal/symlink/readOnly, P7-A + Atalhos Virtuais, Cooldown Edge (V3-Q1)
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

function loadTsModules(tsFiles) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-m6-ts-'));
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
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return true;
    } catch {
      // Servidor ainda iniciando
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Servidor Edge de teste não respondeu em ${baseUrl}/health.`);
}

async function run() {
  console.log('=== M6: Testes de Provisionamento do Drive, Hardening server.js, P7-A e Resiliência Edge ===');

  // ── 1. Contratos estáticos obrigatórios ──────────────────────────────────────
  const drawerSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioProjectDriveDrawer.tsx'),
    'utf8'
  );
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(drawerSrc), false, 'StudioProjectDriveDrawer não pode conter hex hardcoded.');
  assert.equal(/\b(alert|prompt|confirm)\s*\(/.test(drawerSrc), false, 'StudioProjectDriveDrawer não pode usar alert/prompt/confirm.');
  const adapterSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/lib/studio/aurtistic-studio-adapter.ts'),
    'utf8'
  );
  assert.ok(drawerSrc.includes('enqueueStudioEdgeSyncJob'), 'Drawer deve integrar studio_edge_sync_queue.');
  assert.ok(drawerSrc.includes('adapter.system.reportEdgeHealth'), 'Drawer deve acionar adapter.system.reportEdgeHealth.');
  assert.ok(adapterSrc.includes('/api/system/edge-health-alert'), 'Adapter deve acionar /api/system/edge-health-alert.');
  assert.ok(drawerSrc.includes('useStudioMode'), 'Drawer deve adaptar linguagem para Modo Simples.');
  assert.ok(drawerSrc.includes("scope === 'personal'"), 'Drawer da Org deve bloquear scope=personal (D10).');

  const vaultSaveSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/app/api/studio/vault-save/route.ts'),
    'utf8'
  );
  const idxShortcut = vaultSaveSrc.indexOf('resolveVirtualShortcutPath');
  const idxP7A = vaultSaveSrc.indexOf('requiresP7AApproval');
  assert.ok(idxShortcut > 0 && idxP7A > idxShortcut, 'vault-save deve resolver atalhos virtuais ANTES da trava P7-A.');
  assert.ok(vaultSaveSrc.includes('studio_publish_audit_log'), 'vault-save deve auditar overrides P7-A em studio_publish_audit_log.');

  const healthAlertSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'src/app/api/system/edge-health-alert/route.ts'),
    'utf8'
  );
  assert.ok(healthAlertSrc.includes('/health'), 'edge-health-alert deve verificar <EDGE_URL>/health server-side.');
  assert.ok(healthAlertSrc.includes('edge_health_alert_state'), 'edge-health-alert deve persistir cooldown em edge_health_alert_state.');
  assert.ok(healthAlertSrc.includes('nodemailer'), 'edge-health-alert deve enviar e-mail via nodemailer.');
  assert.ok(healthAlertSrc.includes('PROBE_DEBOUNCE_MS'), 'edge-health-alert deve aplicar debounce anti-tempestade.');
  console.log('✔ Contratos estáticos de UI, vault-save P7-A e edge-health-alert validados.');

  // ── 2. Árvore Drive Pré-Montada, Zero UUID, Atalhos Virtuais, P7-A e Cooldown ─
  const loaded = loadTsModules([
    'src/lib/edge-urls.ts',
    'src/lib/edge-ticket.ts',
    'src/lib/studio/org-drive-paths.ts',
    'src/lib/studio/org-drive-tree.ts',
    'src/lib/studio/edge-health-alert.ts',
  ]);

  let serverProc = null;
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-m6-edge-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-m6-outside-'));

  try {
    const { signEdgeTenantTicket } = loaded.requireRel('src/lib/edge-ticket.ts');
    const {
      ORG_DRIVE_PATHS,
      ORG_DRIVE_CANONICAL_FOLDERS,
      isP7AProtectedDrivePath,
      resolveVirtualShortcutPath,
    } = loaded.requireRel('src/lib/studio/org-drive-paths.ts');
    const {
      assembleOrgDriveEntries,
      buildOrgDriveBreadcrumbs,
    } = loaded.requireRel('src/lib/studio/org-drive-tree.ts');
    const { evaluateEdgeHealthTransition } = loaded.requireRel('src/lib/studio/edge-health-alert.ts');

    // 2.1 Trava P7-A em todas as pastas oficiais vs pastas livres
    const mustBlock = [
      ORG_DRIVE_PATHS.COMM_SCRIPTS_PROPOSALS,
      ORG_DRIVE_PATHS.COMM_INSTAGRAM,
      ORG_DRIVE_PATHS.COMM_POSTERS_FLYERS,
      ORG_DRIVE_PATHS.COMM_VIDEOS,
      ORG_DRIVE_PATHS.STUDIO_READY,
    ];
    for (const p of mustBlock) {
      assert.equal(isP7AProtectedDrivePath(p), true, `"${p}" deve exigir aprovação P7-A.`);
    }
    const mustAllow = [
      ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS,
      ORG_DRIVE_PATHS.COMM_VIDEOS_RAW,
      ORG_DRIVE_PATHS.STUDIO_TEMPLATES,
      ORG_DRIVE_PATHS.TEAM_ROOT,
      ORG_DRIVE_PATHS.ADMIN_MATERIAL_REQUESTS,
    ];
    for (const p of mustAllow) {
      assert.equal(isP7AProtectedDrivePath(p), false, `"${p}" deve permanecer livre de P7-A.`);
    }

    // 2.2 Equipes/<subteam_id> sem UUID na UI + Atalho Virtual pré-P7-A + Cache offline
    const subteamUuid = '11111111-2222-4333-8444-555555555555';
    const subteams = [{ id: subteamUuid, name: 'Audiovisual LabDiv', color: '#000000' }];
    const indexRows = [
      {
        relative_path: `Equipes/${subteamUuid}`,
        filename: subteamUuid,
        is_directory: true,
        display_name_snapshot: 'Audiovisual LabDiv',
      },
      {
        relative_path: `Equipes/${subteamUuid}/Entrega Oficial IG`,
        filename: 'Entrega Oficial IG',
        is_directory: true,
        display_name_snapshot: 'Entrega Oficial IG',
        is_virtual_shortcut: true,
        shortcut_target_path: ORG_DRIVE_PATHS.COMM_INSTAGRAM,
      },
      {
        relative_path: `${ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS}/demo-proj/wip.md`,
        filename: 'wip.md',
        is_directory: false,
        mime_type: 'text/markdown',
        size_bytes: 512,
        display_name_snapshot: 'wip.md',
      },
    ];

    const equipsListing = assembleOrgDriveEntries({
      organizationId: 'org-1',
      currentVirtualFolder: ORG_DRIVE_PATHS.SUBTEAMS_ROOT,
      resolvedPhysicalFolder: ORG_DRIVE_PATHS.SUBTEAMS_ROOT,
      subteams,
      indexRows,
      edgeOnline: false,
    });
    assert.equal(equipsListing.folders.length, 1);
    assert.equal(equipsListing.folders[0].displayName, 'Audiovisual LabDiv');
    assert.equal(equipsListing.folders[0].displayName.includes(subteamUuid), false, 'UI nunca pode exibir UUID cru.');

    const crumbs = buildOrgDriveBreadcrumbs(`Equipes/${subteamUuid}`, subteams, indexRows);
    assert.equal(crumbs[crumbs.length - 1].label, 'Audiovisual LabDiv');
    assert.equal(crumbs.some((c) => c.label.includes(subteamUuid)), false, 'Breadcrumbs nunca podem exibir UUID.');

    const subteamInside = assembleOrgDriveEntries({
      organizationId: 'org-1',
      currentVirtualFolder: `Equipes/${subteamUuid}`,
      resolvedPhysicalFolder: `Equipes/${subteamUuid}`,
      subteams,
      indexRows,
      edgeOnline: false,
    });
    const shortcutFolder = subteamInside.folders.find((f) => f.isVirtualShortcut);
    assert.ok(shortcutFolder, 'Atalho virtual deve aparecer dentro da subequipe.');
    assert.equal(shortcutFolder.resolvedPath, ORG_DRIVE_PATHS.COMM_INSTAGRAM);
    assert.equal(shortcutFolder.requiresP7AApproval, true, 'Atalho apontando para Instagram deve herdar P7-A.');

    const resolvedChain = resolveVirtualShortcutPath(
      `Equipes/${subteamUuid}/Entrega Oficial IG/post.json`,
      indexRows.map((r) => ({ ...r, organization_id: 'org-1' })),
      { currentOrgId: 'org-1' }
    );
    assert.equal(resolvedChain.ok, true);
    assert.equal(resolvedChain.requiresP7AApproval, true);
    assert.equal(resolvedChain.resolvedPath, `${ORG_DRIVE_PATHS.COMM_INSTAGRAM}/post.json`);

    // 2.3 Cooldown persistente (20 min) e retorno online (V3-Q1)
    const t0 = Date.UTC(2026, 10, 27, 12, 0, 0);
    const d1 = evaluateEdgeHealthTransition({ previous: null, isEdgeOnline: false, nowMs: t0 });
    assert.equal(d1.shouldSendOfflineEmail, true);
    assert.equal(d1.cooldownActive, false);

    const d2 = evaluateEdgeHealthTransition({
      previous: {
        status: 'offline',
        consecutive_failures: 1,
        cooldown_minutes: 20,
        last_alert_sent_at: new Date(t0).toISOString(),
      },
      isEdgeOnline: false,
      nowMs: t0 + 5 * 60 * 1000,
    });
    assert.equal(d2.shouldSendOfflineEmail, false, 'Não pode disparar spam dentro dos 20 min de cooldown.');
    assert.equal(d2.cooldownActive, true);

    const d3 = evaluateEdgeHealthTransition({
      previous: {
        status: 'offline',
        consecutive_failures: 2,
        cooldown_minutes: 20,
        last_alert_sent_at: new Date(t0).toISOString(),
      },
      isEdgeOnline: false,
      nowMs: t0 + 21 * 60 * 1000,
    });
    assert.equal(d3.shouldSendOfflineEmail, true, 'Após 20 min pode reenviar alerta.');

    const d4 = evaluateEdgeHealthTransition({
      previous: {
        status: 'offline',
        consecutive_failures: 3,
        cooldown_minutes: 20,
        last_alert_sent_at: new Date(t0).toISOString(),
        last_recovery_sent_at: null,
      },
      isEdgeOnline: true,
      nowMs: t0 + 25 * 60 * 1000,
    });
    assert.equal(d4.nextStatus, 'online');
    assert.equal(d4.shouldSendRecoveryEmail, true, 'Retorno online após alerta deve notificar admin.');
    assert.equal(d4.nextConsecutiveFailures, 0);
    console.log('✔ Árvore 3 Pilares, nomes legíveis zero-UUID, atalhos pré-P7-A e cooldown 20min validados.');

    // ── 3. Teste real em servidor/server.js (`POST /api/tenant/mkdir`) ───────────
    const port = await getFreePort();
    const edgeSecret = 'm6-test-hmac-secret-0123456789abcdef';
    process.env.EDGE_TICKET_SECRET = edgeSecret;

    const testOrgSlug = 'labdiv';
    const testUserId = '99999999-1111-4222-8333-444444444444';
    fs.mkdirSync(path.join(tmpStorage, 'orgs', testOrgSlug), { recursive: true });
    fs.mkdirSync(path.join(tmpStorage, 'users', testUserId), { recursive: true });

    const baseUrl = `http://127.0.0.1:${port}`;
    serverProc = spawn('node', [path.join(ROOT_DIR, 'servidor/server.js')], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        PORT: String(port),
        STORAGE_DIR: tmpStorage,
        EDGE_TICKET_SECRET: edgeSecret,
        HMAC_SECRET: edgeSecret,
        SESSION_SECRET: 'm6-session-secret',
        PORTFOLIO_SYNC_ON_BOOT: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await waitForHealth(baseUrl);

    const writeTicket = signEdgeTenantTicket({
      userId: testUserId,
      scopeType: 'org',
      orgSlug: testOrgSlug,
      organizationId: 'org-1',
      role: 'admin',
      purpose: 'vault',
      readOnly: false,
      quotaLimitBytes: 1024 * 1024 * 100,
    }).ticket;

    const readOnlyTicket = signEdgeTenantTicket({
      userId: testUserId,
      scopeType: 'org',
      orgSlug: testOrgSlug,
      organizationId: 'org-1',
      role: 'member',
      purpose: 'vault',
      readOnly: true,
      quotaLimitBytes: 1024 * 1024 * 100,
    }).ticket;

    // 3.1 Provisiona todos os 3 Pilares + Equipes/<subteam_id> com idempotência
    for (const relFolder of [...ORG_DRIVE_CANONICAL_FOLDERS, `Equipes/${subteamUuid}`]) {
      const r1 = await fetch(`${baseUrl}/api/tenant/mkdir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-tenant-ticket': writeTicket },
        body: JSON.stringify({ path: relFolder }),
      });
      assert.equal(r1.status, 200, `mkdir "${relFolder}" deve retornar 200.`);
      const d1Json = await r1.json();
      assert.equal(d1Json.ok, true);
      assert.equal(fs.existsSync(path.join(tmpStorage, 'orgs', testOrgSlug, relFolder)), true);

      // Idempotência na segunda chamada
      const r2 = await fetch(`${baseUrl}/api/tenant/mkdir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-tenant-ticket': writeTicket },
        body: JSON.stringify({ path: relFolder }),
      });
      assert.equal(r2.status, 200, `mkdir idempotente "${relFolder}" deve retornar 200.`);
      const d2Json = await r2.json();
      assert.equal(d2Json.created, false);
    }

    // 3.2 Bloqueio estrito contra path traversal (`..`)
    for (const maliciousBody of [
      { path: '../escape' },
      { path: '3 - Comunicação/../../etc' },
      { parentFolder: '', name: '..' },
      { parentFolder: 'studio', name: '../evil' },
      { path: 'studio/.trash/hack' },
    ]) {
      const rBad = await fetch(`${baseUrl}/api/tenant/mkdir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-tenant-ticket': writeTicket },
        body: JSON.stringify(maliciousBody),
      });
      assert.equal(rBad.status, 400, `Traversal ${JSON.stringify(maliciousBody)} deve ser bloqueado com 400.`);
    }

    // 3.3 Bloqueio contra symlink fora da jaula do tenant
    const jailEscapeSymlink = path.join(tmpStorage, 'orgs', testOrgSlug, 'escape_link');
    fs.symlinkSync(outsideDir, jailEscapeSymlink);
    const rSym = await fetch(`${baseUrl}/api/tenant/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-ticket': writeTicket },
      body: JSON.stringify({ path: 'escape_link/pwned' }),
    });
    assert.equal(rSym.status, 403, 'Symlink fora da jaula do tenant deve retornar 403.');
    assert.equal(fs.existsSync(path.join(outsideDir, 'pwned')), false, 'Pasta nunca pode ser criada fora do jail.');

    // 3.4 Bloqueio para tickets readOnly: true
    const rReadOnly = await fetch(`${baseUrl}/api/tenant/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-ticket': readOnlyTicket },
      body: JSON.stringify({ path: 'studio/tentativa-ro' }),
    });
    assert.equal(rReadOnly.status, 403, 'Ticket readOnly: true deve ser bloqueado com 403 em POST /api/tenant/mkdir.');
    assert.equal(fs.existsSync(path.join(tmpStorage, 'orgs', testOrgSlug, 'studio/tentativa-ro')), false);

    console.log('✔ POST /api/tenant/mkdir idempotente, anti-traversal, anti-symlink escape e readOnly=403 validados.');
    console.log('\n✅ Todos os testes do Módulo M6 passaram!');
  } finally {
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
    loaded.cleanup();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('❌ Falha no teste M6:', err);
  process.exit(1);
});

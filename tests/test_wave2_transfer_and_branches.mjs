// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createTsTestLoader, ROOT_DIR } from './_studio_ts_harness.mjs';

console.log('=== Wave 2 Behavioral Tests: Transfer, copy-to-org (Q4), Branches & Org Trash RBAC ===');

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
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Servidor não respondeu /api/health em ${timeoutMs}ms`);
}

/**
 * Cria um mock stateful de Supabase em memória que registra todas as tabelas tocadas.
 */
function createInMemorySupabase({ userId, orgId, orgSlug, isAdmin = false, failInsertOnBranch = false }) {
  const tablesTouched = [];
  const db = {
    organizations: [{ id: orgId, slug: orgSlug, name: 'LabDiv' }],
    organization_members: [{ id: 'mem-1', organization_id: orgId, user_id: userId, role: isAdmin ? 'admin' : 'member' }],
    organization_subteams: [],
    studio_draft_versions: [
      {
        id: 'row-draft-1',
        draft_id: 'draft-src-1',
        user_id: userId,
        org_id: orgId,
        scope_key: `org:${orgId}`,
        slot_index: 1,
        title: 'Rascunho Origem',
        aspect_ratio: '1:1',
        draft_payload: {
          id: 'draft-src-1',
          draftId: 'draft-src-1',
          aspectRatio: '1:1',
          slides: [
            {
              id: 's-incoming',
              aspectRatio: '1:1',
              layers: [
                {
                  id: 'img-1',
                  type: 'image',
                  vaultRelativePath: 'Pessoal/foto.png',
                  vaultRef: { source: 'personal', relativePath: 'Pessoal/foto.png' },
                  masks: [
                    {
                      id: 'mask-1',
                      kind: 'brush',
                      operation: 'add',
                      visible: true,
                      vaultRelativePath: 'Pessoal/mascara.png',
                      vaultRef: { source: 'personal', scopeType: 'user', relativePath: 'Pessoal/mascara.png' },
                    },
                  ],
                },
              ],
            },
          ],
        },
        deleted_at: null,
        deleted_by: null,
        updated_at: '2026-12-03T10:00:00.000Z',
      },
    ],
    studio_projects: [
      {
        id: 'proj-A',
        organization_id: orgId,
        title: 'Projeto A',
        project_type: 'imagem',
        canvas_aspect_ratio: '1:1',
        canvas_payload: { slides: [{ id: 's-proj-a', aspectRatio: '1:1', layers: [] }] },
      },
      {
        id: 'proj-B',
        organization_id: orgId,
        title: 'Projeto B',
        project_type: 'imagem',
        canvas_aspect_ratio: '1:1',
        canvas_payload: { slides: [{ id: 's-proj-b', aspectRatio: '1:1', layers: [] }] },
      },
    ],
    studio_project_canvas_branches: [
      {
        id: 'branch-a-main',
        project_id: 'proj-A',
        branch_name: 'main',
        is_main: true,
        owner_user_id: userId,
        canvas_aspect_ratio: '1:1',
        canvas_payload: { slides: [{ id: 's-a-1', aspectRatio: '1:1', layers: [] }] },
        revision: 1,
      },
      {
        id: 'branch-b-personal',
        project_id: 'proj-B',
        branch_name: `user-${userId.slice(0, 8)}`,
        is_main: false,
        owner_user_id: userId,
        canvas_aspect_ratio: '1:1',
        canvas_payload: { slides: [{ id: 's-b-existing', aspectRatio: '1:1', layers: [] }] },
        revision: 2,
      },
    ],
  };

  function makeBuilder(table) {
    tablesTouched.push(table);
    let rows = db[table] ? [...db[table]] : [];
    const filters = [];
    let pendingOp = 'select';
    let payloadData = null;

    const applyFilters = (list) =>
      list.filter((row) =>
        filters.every((f) => {
          if (f.type === 'eq') return row[f.col] === f.val;
          if (f.type === 'ilike') return String(row[f.col] || '').toLowerCase() === String(f.val).toLowerCase();
          if (f.type === 'is') return f.val === null ? row[f.col] === null || row[f.col] === undefined : row[f.col] === f.val;
          if (f.type === 'or') {
            const parts = String(f.expr).split(',');
            return parts.some((p) => {
              const [col, op, val] = p.split('.');
              if (op === 'eq') return String(row[col]) === String(val);
              return false;
            });
          }
          return true;
        })
      );

    const exec = () => {
      if (pendingOp === 'select') {
        return { data: applyFilters(rows), error: null };
      }
      if (pendingOp === 'insert') {
        if (table === 'studio_project_canvas_branches' && failInsertOnBranch) {
          return { data: null, error: { message: 'Simulated destination failure' } };
        }
        const arr = Array.isArray(payloadData) ? payloadData : [payloadData];
        const inserted = arr.map((item, idx) => ({
          id: item.id || `${table}-${db[table].length + idx + 1}`,
          ...item,
        }));
        db[table].push(...inserted);
        return { data: inserted, error: null };
      }
      if (pendingOp === 'update') {
        if (table === 'studio_project_canvas_branches' && failInsertOnBranch) {
          return { data: null, error: { message: 'Simulated branch update failure' } };
        }
        const matched = applyFilters(db[table]);
        for (const r of matched) Object.assign(r, payloadData);
        return { data: matched, error: null };
      }
      if (pendingOp === 'delete') {
        const matched = new Set(applyFilters(db[table]));
        db[table] = db[table].filter((r) => !matched.has(r));
        return { data: [], error: null };
      }
      return { data: [], error: null };
    };

    const builder = {
      select() { return builder; },
      eq(col, val) { filters.push({ type: 'eq', col, val }); return builder; },
      ilike(col, val) { filters.push({ type: 'ilike', col, val }); return builder; },
      is(col, val) { filters.push({ type: 'is', col, val }); return builder; },
      or(expr) { filters.push({ type: 'or', expr }); return builder; },
      in() { return builder; },
      order() { return builder; },
      limit() { return builder; },
      insert(data) { pendingOp = 'insert'; payloadData = data; return builder; },
      update(data) { pendingOp = 'update'; payloadData = data; return builder; },
      delete() { pendingOp = 'delete'; return builder; },
      async maybeSingle() {
        const res = exec();
        if (res.error) return { data: null, error: res.error };
        return { data: res.data[0] || null, error: null };
      },
      async single() {
        const res = exec();
        if (res.error) return { data: null, error: res.error };
        return { data: res.data[0] || null, error: res.data[0] ? null : { message: 'Not found' } };
      },
      then(onFulfilled, onRejected) {
        return Promise.resolve(exec()).then(onFulfilled, onRejected);
      },
    };
    return builder;
  }

  return {
    db,
    tablesTouched,
    client: {
      auth: {
        async getUser() {
          return { data: { user: { id: userId, email: 'member@usp.br' } }, error: null };
        },
      },
      async rpc(fnName, args) {
        if (fnName === 'is_org_admin') {
          const mem = db.organization_members.find(
            (m) => m.organization_id === args?.p_org_id && m.user_id === userId
          );
          return { data: mem?.role === 'admin', error: null };
        }
        return { data: false, error: null };
      },
      from: (table) => makeBuilder(table),
    },
  };
}

// =========================================================================
// Parte 1: HTTP real contra servidor/server.js -> POST /api/vault/copy-to-org
// =========================================================================
const testSecret = 'wave2-test-hmac-secret-32-bytes-ok!';
process.env.EDGE_HMAC_SECRET = testSecret;
const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-wave2-vault-'));
const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const testUserId = '11111111-2222-4333-8444-555555555555';
const otherUserId = '99999999-2222-4333-8444-555555555555';

fs.mkdirSync(path.join(tmpStorage, 'users', testUserId, 'Pessoal', 'subpasta'), { recursive: true });
fs.writeFileSync(path.join(tmpStorage, 'users', testUserId, 'Pessoal', 'foto.png'), Buffer.from('PNG_FOTO'));
fs.writeFileSync(path.join(tmpStorage, 'users', testUserId, 'Pessoal', 'mascara.png'), Buffer.from('PNG_MASK'));
fs.mkdirSync(path.join(tmpStorage, 'orgs', 'labdiv'), { recursive: true });

const edgeLoader = createTsTestLoader(['src/lib/edge-urls.ts', 'src/lib/edge-ticket.ts']);
const { signEdgeTenantTicket } = edgeLoader.requireModule('src/lib/edge-ticket.ts');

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

try {
  await waitForHealth(baseUrl, 12000);
  process.env.EDGE_HMAC_SECRET = testSecret;

  const userTicketBroad = signEdgeTenantTicket({
    userId: testUserId,
    scopeType: 'user',
    role: 'member',
    purpose: 'vault',
    allowedPrefix: '',
    readOnly: false,
    allowDownload: true,
    ttlMs: 5 * 60 * 1000,
  });
  const userTicket = signEdgeTenantTicket({
    userId: testUserId,
    scopeType: 'user',
    role: 'member',
    purpose: 'vault',
    readOnly: false,
    allowDownload: true,
    ttlMs: 5 * 60 * 1000,
  });
  const orgTicket = signEdgeTenantTicket({
    userId: testUserId,
    scopeType: 'org',
    orgSlug: 'labdiv',
    organizationId: 'org-1',
    role: 'member',
    purpose: 'vault_write',
    allowedPrefix: '',
    readOnly: false,
    allowDownload: true,
    ttlMs: 5 * 60 * 1000,
  });
  const otherUserOrgTicket = signEdgeTenantTicket({
    userId: otherUserId,
    scopeType: 'org',
    orgSlug: 'labdiv',
    organizationId: 'org-1',
    role: 'member',
    purpose: 'vault_write',
    allowedPrefix: '',
    readOnly: false,
    allowDownload: true,
    ttlMs: 5 * 60 * 1000,
  });

  // 1a. Rejeição de path traversal (../)
  {
    const res = await fetch(`${baseUrl}/api/vault/copy-to-org`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-ticket': userTicketBroad.ticket,
        'x-org-ticket': orgTicket.ticket,
      },
      body: JSON.stringify({
        sourceRelPath: '../../etc/passwd',
        projectId: 'proj-B',
        orgSlug: 'labdiv',
      }),
    });
    assert.ok(
      res.status === 400 || res.status === 403,
      `Path traversal ../ deve ser rejeitado com 400 ou 403 (recebido ${res.status})`
    );
  }

  // 1b. Rejeição de diretório
  {
    const res = await fetch(`${baseUrl}/api/vault/copy-to-org`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-ticket': userTicket.ticket,
        'x-org-ticket': orgTicket.ticket,
      },
      body: JSON.stringify({
        sourceRelPath: 'Pessoal/subpasta',
        projectId: 'proj-B',
        orgSlug: 'labdiv',
      }),
    });
    assert.equal(res.status, 400, 'Diretório deve ser rejeitado com 400');
  }

  // 1c. Validação de posse + org (ticket de org de outro usuário -> 403)
  {
    const res = await fetch(`${baseUrl}/api/vault/copy-to-org`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-ticket': userTicket.ticket,
        'x-org-ticket': otherUserOrgTicket.ticket,
      },
      body: JSON.stringify({
        sourceRelPath: 'Pessoal/foto.png',
        projectId: 'proj-B',
        orgSlug: 'labdiv',
      }),
    });
    assert.equal(res.status, 403, 'Org ticket de outro usuário deve retornar 403');
  }

  // 1d. Cópia real de arquivo individual para .studio-assets/<projectId>/
  {
    const res = await fetch(`${baseUrl}/api/vault/copy-to-org`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-ticket': userTicket.ticket,
        'x-org-ticket': orgTicket.ticket,
      },
      body: JSON.stringify({
        sourceRelPath: 'Pessoal/foto.png',
        projectId: 'proj-B',
        orgSlug: 'labdiv',
      }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.orgRelPath, '.studio-assets/proj-B/foto.png');
    assert.ok(
      fs.existsSync(path.join(tmpStorage, 'orgs', 'labdiv', '.studio-assets', 'proj-B', 'foto.png')),
      'Arquivo deve existir fisicamente em .studio-assets/<projectId>/'
    );
  }

  // 1e. Confirmar ausência de fallback para personal no GET /api/vault/stream
  {
    const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'servidor/server.js'), 'utf8');
    const streamStart = serverSrc.indexOf("app.get('/api/vault/stream'");
    const streamEnd = serverSrc.indexOf('app.', streamStart + 20);
    const streamBlock = serverSrc.slice(streamStart, streamEnd);
    assert.ok(!streamBlock.includes('users/'), 'GET /api/vault/stream não pode fazer fallback para personal/users');
  }
  console.log('✓ POST /api/vault/copy-to-org: path traversal, diretório, posse+org, cópia real e zero fallback personal');

  // =========================================================================
  // Parte 2: transferStudioAssetAction real (studio_draft_versions, move/copy, masks[])
  // =========================================================================
  {
    let currentSupabase = createInMemorySupabase({
      userId: testUserId,
      orgId: 'org-1',
      orgSlug: 'labdiv',
      failInsertOnBranch: true,
    });

    const transferLoader = createTsTestLoader(
      ['src/app/(dashboard)/organizacoes/studio-transfer-actions.ts'],
      {
        'next/cache': { revalidatePath: () => {} },
        '@/lib/supabase/server': { createClient: async () => currentSupabase.client },
        '@/lib/edge-ticket': {
          getEdgeStorageServerUrl: () => baseUrl,
          issueUserStorageSession: async () => ({ vaultTicket: userTicket }),
          issueOrganizationVaultSession: async () => ({ canWriteOrgVault: true, vaultTicket: orgTicket }),
        },
      }
    );

    const { transferStudioAssetAction } = transferLoader.requireModule(
      'src/app/(dashboard)/organizacoes/studio-transfer-actions.ts'
    );

    // 2a. Falha simulada no destino durante move -> preserva rascunho de origem intacto
    const failRes = await transferStudioAssetAction({
      mode: 'move',
      source: { type: 'draft', draftId: 'draft-src-1', orgSlug: 'labdiv' },
      destination: {
        type: 'project',
        organizationId: 'org-1',
        orgSlug: 'labdiv',
        targetProjectId: 'proj-B',
        branchMode: 'personal',
      },
    });
    assert.equal(failRes.ok, false);
    assert.equal(
      currentSupabase.db.studio_draft_versions[0].deleted_at,
      null,
      'Em falha no destino durante move, rascunho de origem deve permanecer intacto'
    );
    assert.ok(
      !currentSupabase.tablesTouched.includes('studio_drafts'),
      'transferStudioAssetAction não pode tocar na tabela studio_drafts'
    );

    // 2b. Sucesso: append em branch existente preserva slides anteriores + copia imagem e layer.masks[] via copy-to-org
    currentSupabase = createInMemorySupabase({
      userId: testUserId,
      orgId: 'org-1',
      orgSlug: 'labdiv',
      failInsertOnBranch: false,
    });
    const okMove = await transferStudioAssetAction({
      mode: 'move',
      source: { type: 'draft', draftId: 'draft-src-1', orgSlug: 'labdiv' },
      destination: {
        type: 'project',
        organizationId: 'org-1',
        orgSlug: 'labdiv',
        targetProjectId: 'proj-B',
        branchMode: 'personal',
      },
    });
    assert.equal(okMove.ok, true);
    const branchB = currentSupabase.db.studio_project_canvas_branches.find((b) => b.id === 'branch-b-personal');
    assert.equal(branchB.canvas_payload.slides.length, 2, 'Append em branch existente deve preservar slide anterior');
    assert.equal(branchB.canvas_payload.slides[0].id, 's-b-existing');
    const copiedImg = branchB.canvas_payload.slides[1].layers[0];
    assert.equal(copiedImg.vaultRelativePath, '.studio-assets/proj-B/foto.png');
    assert.equal(copiedImg.masks[0].vaultRelativePath, '.studio-assets/proj-B/mascara.png');
    assert.ok(
      currentSupabase.db.studio_draft_versions[0].deleted_at !== null,
      'Após sucesso do move, rascunho de origem é marcado com deleted_at'
    );

    // 2c. Projeto A -> Projeto B preserva A intacto
    const projCopy = await transferStudioAssetAction({
      mode: 'copy',
      source: { type: 'project', projectId: 'proj-A', branchId: 'branch-a-main' },
      destination: {
        type: 'project',
        organizationId: 'org-1',
        orgSlug: 'labdiv',
        targetProjectId: 'proj-B',
        branchMode: 'personal',
      },
    });
    assert.equal(projCopy.ok, true);
    const branchA = currentSupabase.db.studio_project_canvas_branches.find((b) => b.id === 'branch-a-main');
    assert.equal(branchA.canvas_payload.slides.length, 1, 'Projeto A deve permanecer preservado');
    assert.ok(!currentSupabase.tablesTouched.includes('studio_drafts'));

    transferLoader.cleanup();
    console.log('✓ transferStudioAssetAction: zero studio_drafts, move seguro, Projeto A->B e cópia de masks[]');
  }

  // =========================================================================
  // Parte 2b: Outro membro da organização em sessão limpa carrega masks[] de .studio-assets/ (200 OK)
  // =========================================================================
  {
    // Copia máscara para .studio-assets/proj-B/mascara.png no drive da org para testar stream real
    const orgMaskDest = path.join(tmpStorage, 'orgs', 'labdiv', '.studio-assets', 'proj-B', 'mascara.png');
    fs.mkdirSync(path.dirname(orgMaskDest), { recursive: true });
    fs.writeFileSync(orgMaskDest, Buffer.from('PNG_MASK_ORG'));

    const member2Supabase = createInMemorySupabase({
      userId: otherUserId,
      orgId: 'org-1',
      orgSlug: 'labdiv',
      isAdmin: false,
    });
    const rehydrateLoader = createTsTestLoader(
      ['src/app/(dashboard)/organizacoes/studio-actions.ts'],
      {
        'next/cache': { revalidatePath: () => {} },
        '@/utils/supabase/server': { createClient: async () => member2Supabase.client },
        '@/lib/supabase/server': { createClient: async () => member2Supabase.client },
        '@/lib/edge-ticket': edgeLoader.requireModule('src/lib/edge-ticket.ts'),
        '@/lib/studio/org-drive-paths': { ORG_DRIVE_PATHS: {} },
        '@/lib/studio/vault-folder-service': {
          normalizeVaultSlug: (s) => String(s || '').trim().toLowerCase(),
          splitVaultSegments: (p) => String(p || '').split('/').filter(Boolean),
          buildVaultBreadcrumbs: () => [],
          listVaultFolderForUser: async () => ({ ok: true, folders: [], files: [], breadcrumbs: [] }),
        },
      }
    );
    const { rehydrateStudioDraftAction } = rehydrateLoader.requireModule(
      'src/app/(dashboard)/organizacoes/studio-actions.ts'
    );
    const rehydrated = await rehydrateStudioDraftAction(
      {
        id: 'proj-B-session',
        slotIndex: 1,
        title: '',
        aspectRatio: '1:1',
        updatedAt: '',
        slides: [
          {
            id: 's1',
            aspectRatio: '1:1',
            layers: [
              {
                id: 'img-1',
                type: 'image',
                src: '',
                vaultRelativePath: '.studio-assets/proj-B/foto.png',
                masks: [
                  {
                    id: 'mask-1',
                    kind: 'brush',
                    operation: 'add',
                    visible: true,
                    vaultRelativePath: '.studio-assets/proj-B/mascara.png',
                    vaultRef: { scopeType: 'user', relativePath: '.studio-assets/proj-B/mascara.png' }, // legado user
                  },
                ],
              },
            ],
          },
        ],
      },
      'labdiv',
      'org-1'
    );
    assert.equal(rehydrated.ok, true);
    const maskResolvedUrl = rehydrated.draft.slides[0].layers[0].masks[0].resolvedUrl;
    assert.ok(maskResolvedUrl && maskResolvedUrl.includes('/api/tenant/stream'), 'Máscara deve receber streamUrl assinada');
    const parsedStreamUrl = new URL(maskResolvedUrl, baseUrl);
    const streamRes = await fetch(`${baseUrl}${parsedStreamUrl.pathname}${parsedStreamUrl.search}`);
    assert.equal(streamRes.status, 200, 'Outro membro da organização deve carregar máscara de .studio-assets com 200 OK');
    rehydrateLoader.cleanup();
    console.log('✓ Outro membro da org em sessão limpa carrega masks[] de .studio-assets/ com 200 OK');
  }

  // =========================================================================
  // Parte 3: Lixeira da Organização & RBAC (PATCH trash + DELETE 403/200 + Migration 29)
  // =========================================================================
  {
    let sbState = createInMemorySupabase({
      userId: testUserId,
      orgId: 'org-1',
      orgSlug: 'labdiv',
      isAdmin: false,
    });

    class MockNextResponse {
      constructor(body, init = {}) {
        this._body = body;
        this.status = init.status || 200;
      }
      async json() { return this._body; }
      static json(body, init) { return new MockNextResponse(body, init); }
    }

    const routeLoader = createTsTestLoader(
      [
        'src/app/api/studio/drafts/route.ts',
        'packages/studio-core/src/lib/studio-idb.ts',
        'packages/studio-core/src/lib/studio-session-keys.ts',
        'packages/studio-core/src/lib/canvas-formats.ts',
        'packages/studio-core/src/lib/org-brand-tokens.ts',
      ],
      {
        'next/server': { NextRequest: class {}, NextResponse: MockNextResponse },
        '@/utils/supabase/server': { createClient: async () => sbState.client },
        '@/lib/studio/studio-idb': null, // usa transpiled ou override abaixo
        '@/lib/edge-ticket': {
          PRIMARY_ADMIN_UUID: '00000000-0000-0000-0000-000000000000',
          issueUserStorageSession: async () => ({}),
          issueOrganizationVaultSession: async () => ({}),
          getEdgeStorageServerUrl: () => baseUrl,
        },
        '@/lib/studio/org-drive-paths': { ORG_DRIVE_PATHS: {} },
        '@/app/(dashboard)/organizacoes/studio-actions': {
          rehydrateStudioDraftAction: async (d) => ({ ok: true, draft: d }),
        },
      }
    );
    // Corrige mock de '@/lib/studio/studio-idb' usando o módulo real transpilado
    routeLoader.cleanup();

    const routeLoader2 = createTsTestLoader(
      ['src/app/api/studio/drafts/route.ts'],
      {
        'next/server': { NextRequest: class {}, NextResponse: MockNextResponse },
        '@/utils/supabase/server': { createClient: async () => sbState.client },
        '@/lib/studio/studio-idb': { sanitizeDraftForStorage: (d) => d },
        '@/lib/edge-ticket': {
          PRIMARY_ADMIN_UUID: '00000000-0000-0000-0000-000000000000',
          issueUserStorageSession: async () => ({}),
          issueOrganizationVaultSession: async () => ({}),
          getEdgeStorageServerUrl: () => baseUrl,
        },
        '@/lib/studio/org-drive-paths': { ORG_DRIVE_PATHS: {} },
        '@/app/(dashboard)/organizacoes/studio-actions': {
          rehydrateStudioDraftAction: async (d) => ({ ok: true, draft: d }),
        },
      }
    );

    const { PATCH, DELETE } = routeLoader2.requireModule('src/app/api/studio/drafts/route.ts');

    // 3a. Membro comum move rascunho para a lixeira (PATCH move_to_trash)
    const patchRes = await PATCH({
      async json() {
        return { action: 'move_to_trash', draftId: 'draft-src-1', scope: 'org', orgSlug: 'labdiv' };
      },
    });
    assert.equal(patchRes.status, 200);
    assert.ok(sbState.db.studio_draft_versions[0].deleted_at, 'deleted_at deve ser preenchido');
    assert.equal(sbState.db.studio_draft_versions[0].deleted_by, testUserId, 'deleted_by deve ser o usuário');

    // 3b. Membro comum tenta hard-delete (DELETE) -> 403
    const delMemberRes = await DELETE({
      nextUrl: new URL(`${baseUrl}/api/studio/drafts?draftId=draft-src-1&scope=org&orgSlug=labdiv`),
    });
    assert.equal(delMemberRes.status, 403, 'Hard-delete por não-admin deve retornar 403');
    assert.equal(sbState.db.studio_draft_versions.length, 1, 'Rascunho não pode ser apagado por não-admin');

    // 3c. Admin da organização consegue excluir definitivamente (DELETE) -> 200
    sbState.db.organization_members[0].role = 'admin';
    const delAdminRes = await DELETE({
      nextUrl: new URL(`${baseUrl}/api/studio/drafts?draftId=draft-src-1&scope=org&orgSlug=labdiv`),
    });
    assert.equal(delAdminRes.status, 200, 'Admin da org deve conseguir excluir definitivamente');
    assert.equal(sbState.db.studio_draft_versions.length, 0);

    // 3d. Regra RLS na Migration 29
    const mig29 = fs.readFileSync(
      path.join(ROOT_DIR, 'supabase/migrations/newsqls/29_studio_unlimited_drafts_and_org_trash.sql'),
      'utf8'
    );
    assert.match(mig29, /CREATE POLICY "Studio drafts delete policy"/);
    assert.match(mig29, /public\.is_org_admin\(org_id\)/);

    routeLoader2.cleanup();
    console.log('✓ Lixeira da Org & RBAC: soft-delete por membro, 403 em hard-delete por não-admin, 200 para admin + RLS Migration 29');
  }

  console.log('\n✅ WAVE 2 BEHAVIORAL TESTS PASSED (0 failures)');
} finally {
  edgeLoader.cleanup();
  child.kill('SIGTERM');
  fs.rmSync(tmpStorage, { recursive: true, force: true });
}

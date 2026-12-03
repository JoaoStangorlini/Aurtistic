// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import { createTsTestLoader } from './_studio_ts_harness.mjs';

console.log('=== Wave 4 RBAC & Scope Isolation Tests: Tags & Global Search ===');

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const ORG_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SUBTEAM_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SUBTEAM_2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const PROJ_ORG1_OPEN = '00000001-0000-4000-8000-000000000001';
const PROJ_ORG1_ADMIN = '00000002-0000-4000-8000-000000000002';
const PROJ_ORG1_SUBTEAM2 = '00000003-0000-4000-8000-000000000003';
const PROJ_ORG2_OPEN = '00000004-0000-4000-8000-000000000004';
const PROJ_USERB_PERSONAL = '00000005-0000-4000-8000-000000000005';

// Mock query builder que simula dados no banco (incluindo registros de outros usuários/orgs para testar filtro no servidor)
function makeFakeSupabase(currentUserId) {
  const dataset = {
    user_profiles: [{ id: currentUserId, storage_role: 'user' }],
    organization_members: [
      { id: 'mem-1', organization_id: ORG_1, user_id: USER_A, role: 'membro', subteam_id: SUBTEAM_1, is_placeholder: false },
      { id: 'mem-2', organization_id: ORG_2, user_id: USER_B, role: 'admin', subteam_id: null, is_placeholder: false },
    ],
    organizations: [
      { id: ORG_1, name: 'LabDiv', slug: 'labdiv', archived_at: null },
      { id: ORG_2, name: 'Org Secreta', slug: 'secreta', archived_at: null },
    ],
    organization_subteams: [
      { id: SUBTEAM_1, organization_id: ORG_1, lead_member_id: null },
      { id: SUBTEAM_2, organization_id: ORG_1, lead_member_id: null },
    ],
    workspace_tags: [
      { id: 'tag-a', name: 'Física', slug: 'fisica', color: '#FFCC00', organization_id: null, owner_user_id: USER_A },
      { id: 'tag-b', name: 'SegredoB', slug: 'fisica', color: '#F87171', organization_id: null, owner_user_id: USER_B },
      { id: 'tag-org2', name: 'Org2Tag', slug: 'fisica', color: '#38BDF8', organization_id: ORG_2, owner_user_id: USER_B },
      { id: 'tag-org1', name: 'Física Org', slug: 'fisica', color: '#34D399', organization_id: ORG_1, owner_user_id: USER_A },
    ],
    workspace_tag_links: [
      {
        entity_type: 'project',
        entity_id: PROJ_ORG1_OPEN,
        entity_label: 'Post Aberto',
        entity_path: null,
        organization_id: ORG_1,
        owner_user_id: USER_A,
        tag_id: 'tag-org1',
        tag: { id: 'tag-org1', name: 'Física Org', slug: 'fisica', color: '#34D399' },
      },
      {
        entity_type: 'project',
        entity_id: PROJ_ORG1_ADMIN,
        entity_label: 'Projeto Admin Only',
        entity_path: null,
        organization_id: ORG_1,
        owner_user_id: USER_B,
        tag_id: 'tag-org1',
        tag: { id: 'tag-org1', name: 'Física Org', slug: 'fisica', color: '#34D399' },
      },
      {
        entity_type: 'project',
        entity_id: PROJ_ORG1_SUBTEAM2,
        entity_label: 'Projeto Subequipe 2',
        entity_path: null,
        organization_id: ORG_1,
        owner_user_id: USER_B,
        tag_id: 'tag-org1',
        tag: { id: 'tag-org1', name: 'Física Org', slug: 'fisica', color: '#34D399' },
      },
      {
        entity_type: 'vault_entry',
        entity_id: 'personal:Aulas/roteiro.md',
        entity_label: 'roteiro.md',
        entity_path: 'Aulas/roteiro.md',
        organization_id: null,
        owner_user_id: USER_A,
        tag_id: 'tag-a',
        tag: { id: 'tag-a', name: 'Física', slug: 'fisica', color: '#FFCC00' },
      },
      {
        entity_type: 'vault_entry',
        entity_id: `org:${ORG_2}:confidencial.pdf`,
        entity_label: 'confidencial.pdf',
        entity_path: 'confidencial.pdf',
        organization_id: ORG_2,
        owner_user_id: USER_B,
        tag_id: 'tag-org2',
        tag: { id: 'tag-org2', name: 'Org2Tag', slug: 'fisica', color: '#38BDF8' },
      },
    ],
    tasks: [
      { id: 'task-a', nome: 'Preparar Física', status: 'pendente', descricao: '', user_id: USER_A, organization_id: null },
      { id: 'task-b', nome: 'Tarefa Privada B', status: 'pendente', descricao: '', user_id: USER_B, organization_id: null },
      { id: 'task-org2', nome: 'Tarefa Org2 Física', status: 'pendente', descricao: '', user_id: USER_B, organization_id: ORG_2 },
    ],
    studio_projects: [
      { id: PROJ_ORG1_OPEN, title: 'Post Aberto Física', phase: 'elaboracao', organization_id: ORG_1, created_by: USER_B, visibility: 'org', subteam_id: null },
      { id: PROJ_ORG1_ADMIN, title: 'Projeto Admin Física', phase: 'elaboracao', organization_id: ORG_1, created_by: USER_B, visibility: 'admin_only', subteam_id: null },
      { id: PROJ_ORG1_SUBTEAM2, title: 'Projeto Subequipe2 Física', phase: 'elaboracao', organization_id: ORG_1, created_by: USER_B, visibility: 'subteam', subteam_id: SUBTEAM_2 },
      { id: PROJ_ORG2_OPEN, title: 'Projeto Org2 Física', phase: 'elaboracao', organization_id: ORG_2, created_by: USER_B, visibility: 'org', subteam_id: null },
      { id: PROJ_USERB_PERSONAL, title: 'Projeto Pessoal B Física', phase: 'elaboracao', organization_id: null, created_by: USER_B, visibility: 'org', subteam_id: null },
    ],
    studio_project_folders: [
      { id: 'fld-a', name: 'Pasta Física A', dimensao: 'HUB', organization_id: null, owner_user_id: USER_A },
      { id: 'fld-b', name: 'Pasta Física B', dimensao: 'HUB', organization_id: null, owner_user_id: USER_B },
    ],
    user_files_index: [
      { id: 'ufi-a', user_id: USER_A, organization_id: null, relative_path: 'Aulas/roteiro.md', filename: 'roteiro.md', title: 'Roteiro Física', is_directory: false },
      { id: 'ufi-org2', user_id: USER_B, organization_id: ORG_2, relative_path: 'confidencial.pdf', filename: 'confidencial.pdf', title: 'Confidencial Física', is_directory: false },
    ],
  };

  function makeQuery(table) {
    let rows = [...(dataset[table] || [])];
    const builder = {
      select() { return builder; },
      eq(col, val) {
        rows = rows.filter((r) => r[col] === val);
        return builder;
      },
      neq(col, val) {
        rows = rows.filter((r) => r[col] !== val);
        return builder;
      },
      is(col, val) {
        rows = rows.filter((r) => (val === null ? r[col] == null : r[col] === val));
        return builder;
      },
      in(col, vals) {
        const set = new Set(vals);
        rows = rows.filter((r) => set.has(r[col]));
        return builder;
      },
      ilike(col, pattern) {
        const needle = String(pattern).replace(/%/g, '').toLowerCase();
        rows = rows.filter((r) => String(r[col] || '').toLowerCase().includes(needle));
        return builder;
      },
      or() {
        // Simula o pior caso: retorna todos para provar que o filtro server-side de RBAC bloqueia vazamento
        return builder;
      },
      order() { return builder; },
      limit(n) {
        rows = rows.slice(0, n);
        return builder;
      },
      maybeSingle() {
        return Promise.resolve({ data: rows[0] || null, error: null });
      },
      then(resolve) {
        return Promise.resolve({ data: rows, error: null }).then(resolve);
      },
    };
    return builder;
  }

  return {
    auth: {
      getUser: async () => ({ data: { user: { id: currentUserId } } }),
    },
    from: (table) => makeQuery(table),
    rpc: async (fnName, params) => {
      if (fnName === 'can_view_project') {
        const pid = params?.p_project_id;
        return { data: pid === PROJ_ORG1_OPEN, error: null };
      }
      return { data: null, error: null };
    },
  };
}

const libLoader = createTsTestLoader(['src/lib/workspace-tags.ts']);
const tagsLib = libLoader.requireModule('src/lib/workspace-tags.ts');

const loader = createTsTestLoader(
  [
    'src/app/(dashboard)/tags-actions.ts',
    'src/app/(dashboard)/search-actions.ts',
  ],
  {
    '@/utils/supabase/server': {
      createClient: async () => makeFakeSupabase(USER_A),
    },
    '@/lib/workspace-tags': tagsLib,
  }
);

try {
  const tagsActions = loader.requireModule('src/app/(dashboard)/tags-actions.ts');
  const searchActions = loader.requireModule('src/app/(dashboard)/search-actions.ts');

  // 1. Testes unitários puros de RBAC e escopo
  const authOrgs = new Set([ORG_1]);
  assert.equal(tagsLib.isScopeAuthorized(USER_A, authOrgs, null, USER_A), true);
  assert.equal(tagsLib.isScopeAuthorized(USER_A, authOrgs, null, USER_B), false, 'Não pode acessar registro pessoal de outro usuário');
  assert.equal(tagsLib.isScopeAuthorized(USER_A, authOrgs, ORG_1, USER_B), true);
  assert.equal(tagsLib.isScopeAuthorized(USER_A, authOrgs, ORG_2, USER_B), false, 'Não pode acessar org da qual não é membro');

  const memberships = new Map([
    [ORG_1, { role: 'membro', subteam_id: SUBTEAM_1, leadSubteamIds: new Set() }],
  ]);

  assert.equal(
    tagsLib.canUserViewProjectCandidate(
      USER_A,
      false,
      { id: PROJ_ORG1_OPEN, organization_id: ORG_1, created_by: USER_B, visibility: 'org', subteam_id: null },
      memberships
    ),
    true
  );
  assert.equal(
    tagsLib.canUserViewProjectCandidate(
      USER_A,
      false,
      { id: PROJ_ORG1_ADMIN, organization_id: ORG_1, created_by: USER_B, visibility: 'admin_only', subteam_id: null },
      memberships
    ),
    false,
    'Membro comum não pode ver projeto admin_only'
  );
  assert.equal(
    tagsLib.canUserViewProjectCandidate(
      USER_A,
      false,
      { id: PROJ_ORG1_SUBTEAM2, organization_id: ORG_1, created_by: USER_B, visibility: 'subteam', subteam_id: SUBTEAM_2 },
      memberships
    ),
    false,
    'Membro da subequipe 1 não pode ver projeto da subequipe 2'
  );
  assert.equal(
    tagsLib.canUserViewProjectCandidate(
      USER_A,
      false,
      { id: PROJ_USERB_PERSONAL, organization_id: null, created_by: USER_B, visibility: 'org', subteam_id: null },
      memberships
    ),
    false,
    'Projeto pessoal de USER_B é invisível para USER_A'
  );

  // 2. Teste de parsing #tag e chave canônica do Cofre
  assert.deepEqual(tagsLib.parseGlobalSearchQuery('#Física roteiro'), {
    tagFilters: ['fisica'],
    textQuery: 'roteiro',
  });
  assert.equal(tagsLib.buildVaultEntityId(null, '/Aulas/nota.md'), 'personal:Aulas/nota.md');
  assert.equal(tagsLib.buildVaultEntityId(ORG_1, 'Assets/logo.png'), `org:${ORG_1}:Assets/logo.png`);

  // 3. Teste server-side de tags-actions bloqueando org não autorizada
  const deniedList = await tagsActions.listScopeTagsAction(ORG_2);
  assert.equal(deniedList.ok, false, 'listScopeTagsAction deve negar org sem vínculo');

  const deniedAttach = await tagsActions.attachTagToEntityAction({
    entityType: 'task',
    entityId: 'task-org2',
    organizationId: ORG_2,
    name: 'Teste',
  });
  assert.equal(deniedAttach.ok, false, 'attachTagToEntityAction deve negar org sem vínculo');

  // 4. Teste server-side de globalSearchAction por texto e por #tag (zero vazamento)
  const searchByTag = await searchActions.globalSearchAction('#fisica');
  assert.equal(searchByTag.ok, true);

  // Projetos: apenas PROJ_ORG1_OPEN (nunca admin_only, nem subteam_2, nem ORG_2, nem pessoal de USER_B)
  assert.deepEqual(
    searchByTag.results.project.map((p) => p.id),
    [PROJ_ORG1_OPEN],
    'Busca por #tag não deve vazar projetos admin_only, de outra subteam ou de outra org'
  );
  assert.ok(searchByTag.results.project[0].href.startsWith('/designer?'));

  // Cofre: apenas personal:Aulas/roteiro.md (nunca org:ORG_2:confidencial.pdf) e URL /studio
  assert.deepEqual(
    searchByTag.results.vault_entry.map((v) => v.id),
    ['personal:Aulas/roteiro.md']
  );
  assert.ok(searchByTag.results.vault_entry[0].href.startsWith('/studio'));
  assert.equal(searchByTag.results.vault_entry[0].href.includes('/servidor'), false);

  // Suggested tags: nunca deve incluir tags de USER_B ou ORG_2
  const leakedTag = searchByTag.suggestedTags.find(
    (t) => t.owner_user_id === USER_B || t.organization_id === ORG_2
  );
  assert.equal(leakedTag, undefined, 'Suggested tags não podem vazar tags de outro usuário/org');

  // Busca por texto livre
  const searchByText = await searchActions.globalSearchAction('Física');
  assert.equal(searchByText.ok, true);
  assert.deepEqual(
    searchByText.results.task.map((t) => t.id),
    ['task-a'],
    'Busca textual de tarefas não deve vazar task-b nem task-org2'
  );
  assert.deepEqual(
    searchByText.results.folder.map((f) => f.id),
    ['fld-a'],
    'Busca textual de pastas não deve vazar fld-b'
  );

  console.log('✅ All Wave 4 RBAC & Scope Isolation tests passed!');
} finally {
  loader.cleanup();
  libLoader.cleanup();
}

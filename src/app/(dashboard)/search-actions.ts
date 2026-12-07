// Este programa é um software livre (Licença AGPLv3)
'use server';

import { createClient } from '@/utils/supabase/server';
import {
  buildVaultBrowseHref,
  canUserViewProjectCandidate,
  isScopeAuthorized,
  parseGlobalSearchQuery,
  parseVaultEntityId,
  type GlobalSearchResponse,
  type GlobalSearchResultItem,
  type WorkspaceTag,
} from '@/lib/workspace-tags';
import { decryptTaskList } from '@/lib/task-crypto';

type CompactTag = { id: string; name: string; slug: string; color: string };

export async function globalSearchAction(rawQuery: string): Promise<GlobalSearchResponse> {
  const query = rawQuery.trim();
  const { tagFilters, textQuery } = parseGlobalSearchQuery(query);

  const emptyResult: GlobalSearchResponse = {
    ok: true,
    query,
    tagFilters,
    textQuery,
    results: { task: [], project: [], folder: [], vault_entry: [], notebook_entry: [] },
    suggestedTags: [],
  };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ...emptyResult, ok: false, error: 'Sessão expirada.' };
  }

  // 1. Descobre estritamente no servidor os escopos autorizados do usuário
  const [{ data: profileRow }, { data: memberRows }] = await Promise.all([
    supabase.from('user_profiles').select('storage_role').eq('id', user.id).maybeSingle(),
    supabase
      .from('organization_members')
      .select('id, organization_id, role, subteam_id')
      .eq('user_id', user.id)
      .eq('is_placeholder', false),
  ]);

  const isGlobalAdmin = profileRow?.storage_role === 'admin';
  const authorizedOrgIds = new Set<string>();
  const membershipsByOrg = new Map<
    string,
    { role: string; subteam_id: string | null; leadSubteamIds: Set<string> }
  >();
  const memberIdToOrg = new Map<string, string>();

  for (const m of memberRows || []) {
    if (!m.organization_id) continue;
    const orgId = String(m.organization_id);
    authorizedOrgIds.add(orgId);
    membershipsByOrg.set(orgId, {
      role: String(m.role || 'membro'),
      subteam_id: m.subteam_id ? String(m.subteam_id) : null,
      leadSubteamIds: new Set<string>(),
    });
    if (m.id) memberIdToOrg.set(String(m.id), orgId);
  }

  const orgIdList = Array.from(authorizedOrgIds);
  const orgMetaById = new Map<string, { name: string; slug: string }>();

  if (orgIdList.length > 0) {
    const [{ data: orgsData }, { data: subteamsData }] = await Promise.all([
      supabase.from('organizations').select('id, name, slug').in('id', orgIdList).is('archived_at', null),
      supabase
        .from('organization_subteams')
        .select('id, organization_id, lead_member_id')
        .in('organization_id', orgIdList),
    ]);

    for (const o of orgsData || []) {
      orgMetaById.set(String(o.id), {
        name: String(o.name || 'Organização'),
        slug: String(o.slug || o.id),
      });
    }

    for (const s of subteamsData || []) {
      const orgId = String(s.organization_id);
      const ctx = membershipsByOrg.get(orgId);
      if (ctx && s.lead_member_id && memberIdToOrg.get(String(s.lead_member_id)) === orgId) {
        // Verifica se o lead_member_id pertence ao próprio usuário logado
        const myMember = (memberRows || []).find(
          (mr) => String(mr.organization_id) === orgId && String(mr.id) === String(s.lead_member_id)
        );
        if (myMember) {
          ctx.leadSubteamIds.add(String(s.id));
        }
      }
    }
  }

  // 2. Carrega tags autorizadas (Pessoal + Orgs em que o usuário é membro ativo)
  const scopeTagFilter =
    orgIdList.length > 0
      ? `and(organization_id.is.null,owner_user_id.eq.${user.id}),organization_id.in.(${orgIdList.join(',')})`
      : `and(organization_id.is.null,owner_user_id.eq.${user.id})`;

  const { data: rawTags } = await supabase
    .from('workspace_tags')
    .select('id, name, slug, color, organization_id, owner_user_id')
    .or(scopeTagFilter)
    .order('name', { ascending: true })
    .limit(60);

  const authorizedTags: WorkspaceTag[] = [];
  for (const t of rawTags || []) {
    if (!isScopeAuthorized(user.id, authorizedOrgIds, t.organization_id, t.owner_user_id)) continue;
    authorizedTags.push(t as WorkspaceTag);
  }

  emptyResult.suggestedTags = authorizedTags.slice(0, 12).map((t) => ({
    ...t,
    scopeLabel: t.organization_id ? orgMetaById.get(t.organization_id)?.name || 'Organização' : 'Pessoal',
  }));

  if (!query) {
    return emptyResult;
  }

  // 3. Se houver filtro #tag, resolve os IDs de tags correspondentes dentro do escopo autorizado
  let matchedTagIds: string[] = [];
  if (tagFilters.length > 0) {
    matchedTagIds = authorizedTags
      .filter((t) => tagFilters.some((tf) => t.slug === tf || t.slug.includes(tf)))
      .map((t) => t.id);

    if (matchedTagIds.length === 0) {
      return emptyResult;
    }
  }

  // 4. Busca links de tags relevantes (para enriquecer resultados ou filtrar por #tag)
  let linksQuery = supabase
    .from('workspace_tag_links')
    .select(
      'entity_type, entity_id, entity_label, entity_path, organization_id, owner_user_id, tag:workspace_tags(id, name, slug, color)'
    )
    .or(scopeTagFilter)
    .limit(200);

  if (matchedTagIds.length > 0) {
    linksQuery = linksQuery.in('tag_id', matchedTagIds);
  }

  const { data: rawLinks } = await linksQuery;
  const entityTagsMap = new Map<string, CompactTag[]>();
  const taggedIdsByType: Record<
    'task' | 'project' | 'folder' | 'vault_entry' | 'notebook_entry',
    Set<string>
  > = {
    task: new Set(),
    project: new Set(),
    folder: new Set(),
    vault_entry: new Set(),
    notebook_entry: new Set(),
  };
  const vaultLinksForSearch: Array<{
    entity_id: string;
    entity_label: string | null;
    entity_path: string | null;
    organization_id: string | null;
    owner_user_id: string;
  }> = [];

  for (const row of rawLinks || []) {
    if (!isScopeAuthorized(user.id, authorizedOrgIds, row.organization_id, row.owner_user_id)) continue;
    const et = row.entity_type as 'task' | 'project' | 'folder' | 'vault_entry' | 'notebook_entry';
    const eid = String(row.entity_id);
    taggedIdsByType[et]?.add(eid);

    const t = Array.isArray(row.tag) ? row.tag[0] : row.tag;
    if (t) {
      const key = `${et}:${eid}`;
      const list = entityTagsMap.get(key) || [];
      if (!list.some((item) => item.id === t.id)) {
        list.push({ id: String(t.id), name: String(t.name), slug: String(t.slug), color: String(t.color) });
      }
      entityTagsMap.set(key, list);
    }

    if (et === 'vault_entry') {
      vaultLinksForSearch.push({
        entity_id: eid,
        entity_label: row.entity_label ? String(row.entity_label) : null,
        entity_path: row.entity_path ? String(row.entity_path) : null,
        organization_id: row.organization_id ? String(row.organization_id) : null,
        owner_user_id: String(row.owner_user_id),
      });
    }
  }

  const textLower = textQuery.toLowerCase();
  const hasTagFilter = tagFilters.length > 0;
  const likePattern = textQuery ? `%${textQuery.replace(/[%_]/g, '\\$&')}%` : null;

  // 5. Consultas paralelas por categoria (respeitando escopo)
  const taskScopeFilter =
    orgIdList.length > 0
      ? `and(organization_id.is.null,user_id.eq.${user.id}),organization_id.in.(${orgIdList.join(',')})`
      : `and(organization_id.is.null,user_id.eq.${user.id})`;

  const projectScopeFilter =
    orgIdList.length > 0
      ? `and(organization_id.is.null,created_by.eq.${user.id}),organization_id.in.(${orgIdList.join(',')})`
      : `and(organization_id.is.null,created_by.eq.${user.id})`;

  const folderScopeFilter = scopeTagFilter;

  const vaultIndexScopeFilter =
    orgIdList.length > 0
      ? `and(organization_id.is.null,user_id.eq.${user.id}),organization_id.in.(${orgIdList.join(',')})`
      : `and(organization_id.is.null,user_id.eq.${user.id})`;

  // Tasks (decifra em memória pois nome/descricao usam enc:v1:)
  const taskPromise = (() => {
    if (hasTagFilter && taggedIdsByType.task.size === 0) return Promise.resolve({ data: [] });
    let q = supabase
      .from('tasks')
      .select('id, nome, status, descricao, user_id, organization_id')
      .or(taskScopeFilter)
      .limit(likePattern ? 150 : 40);
    if (hasTagFilter) {
      q = q.in('id', Array.from(taggedIdsByType.task));
    }
    return q;
  })();

  // Projects (filtrados depois também com canUserViewProjectCandidate + can_view_project)
  const projectPromise = (() => {
    if (hasTagFilter && taggedIdsByType.project.size === 0) return Promise.resolve({ data: [] });
    let q = supabase
      .from('studio_projects')
      .select('id, title, phase, organization_id, created_by, visibility, subteam_id')
      .or(projectScopeFilter)
      .neq('phase', 'arquivado')
      .limit(40);
    if (hasTagFilter) {
      q = q.in('id', Array.from(taggedIdsByType.project));
    } else if (likePattern) {
      q = q.ilike('title', likePattern);
    }
    return q;
  })();

  // Folders
  const folderPromise = (() => {
    if (hasTagFilter && taggedIdsByType.folder.size === 0) return Promise.resolve({ data: [] });
    let q = supabase
      .from('studio_project_folders')
      .select('id, name, dimensao, organization_id, owner_user_id')
      .or(folderScopeFilter)
      .limit(40);
    if (hasTagFilter) {
      q = q.in('id', Array.from(taggedIdsByType.folder));
    } else if (likePattern) {
      q = q.ilike('name', likePattern);
    }
    return q;
  })();

  // Vault (user_files_index)
  const vaultIndexPromise = (() => {
    if (hasTagFilter && taggedIdsByType.vault_entry.size === 0) return Promise.resolve({ data: [] });
    let q = supabase
      .from('user_files_index')
      .select('id, user_id, organization_id, relative_path, filename, title, is_directory')
      .or(vaultIndexScopeFilter)
      .limit(40);
    if (likePattern && !hasTagFilter) {
      q = q.or(`filename.ilike.${likePattern},relative_path.ilike.${likePattern}`);
    }
    return q;
  })();

  // Notebook Entries
  const notebookEntryScopeFilter =
    orgIdList.length > 0
      ? `and(organization_id.is.null,author_user_id.eq.${user.id}),organization_id.in.(${orgIdList.join(',')})`
      : `and(organization_id.is.null,author_user_id.eq.${user.id})`;

  const notebookEntryPromise = (() => {
    if (hasTagFilter && taggedIdsByType.notebook_entry.size === 0) return Promise.resolve({ data: [] });
    let q = supabase
      .from('notebook_entries')
      .select(
        'id, notebook_id, organization_id, author_user_id, title, content, entry_date, notebook:notebooks(id, title, organization_id, owner_user_id, deleted_at)'
      )
      .or(notebookEntryScopeFilter)
      .is('deleted_at', null)
      .order('entry_date', { ascending: false })
      .limit(40);
    if (hasTagFilter) {
      q = q.in('id', Array.from(taggedIdsByType.notebook_entry));
    } else if (likePattern) {
      q = q.or(`title.ilike.${likePattern},content.ilike.${likePattern}`);
    }
    return q;
  })();

  const [taskRes, projectRes, folderRes, vaultIndexRes, notebookEntryRes] = await Promise.all([
    taskPromise,
    projectPromise,
    folderPromise,
    vaultIndexPromise,
    notebookEntryPromise,
  ]);

  // 6. Monta resultados filtrados e enriquecidos
  const taskResults: GlobalSearchResultItem[] = [];
  for (const t of decryptTaskList(taskRes.data || [])) {
    if (!isScopeAuthorized(user.id, authorizedOrgIds, t.organization_id, t.user_id)) continue;
    if (
      textLower &&
      !String(t.nome || '').toLowerCase().includes(textLower) &&
      !String(t.descricao || '').toLowerCase().includes(textLower)
    ) {
      continue;
    }
    const orgId = t.organization_id ? String(t.organization_id) : null;
    const orgMeta = orgId ? orgMetaById.get(orgId) : null;
    taskResults.push({
      id: String(t.id),
      category: 'task',
      categoryLabel: 'Tarefa',
      title: String(t.nome || 'Tarefa'),
      subtitle: String(t.status || 'Pendente'),
      href: orgId ? `/labdiv?org=${encodeURIComponent(orgMeta?.slug || orgId)}` : '/',
      scopeType: orgId ? 'org' : 'personal',
      scopeLabel: orgMeta?.name || 'Pessoal',
      organizationId: orgId,
      tags: entityTagsMap.get(`task:${t.id}`) || [],
    });
  }

  const projectResults: GlobalSearchResultItem[] = [];
  for (const p of projectRes.data || []) {
    if (
      !canUserViewProjectCandidate(
        user.id,
        isGlobalAdmin,
        {
          id: String(p.id),
          organization_id: p.organization_id ? String(p.organization_id) : null,
          created_by: p.created_by ? String(p.created_by) : null,
          visibility: p.visibility ? String(p.visibility) : 'org',
          subteam_id: p.subteam_id ? String(p.subteam_id) : null,
        },
        membershipsByOrg
      )
    ) {
      continue;
    }
    if (textLower && !String(p.title || '').toLowerCase().includes(textLower)) continue;

    // Verificação autoritativa no banco via can_view_project para projetos de org
    if (p.organization_id) {
      const { data: canView } = await supabase.rpc('can_view_project', { p_project_id: p.id });
      if (!canView) continue;
    }

    const orgId = p.organization_id ? String(p.organization_id) : null;
    const orgMeta = orgId ? orgMetaById.get(orgId) : null;
    projectResults.push({
      id: String(p.id),
      category: 'project',
      categoryLabel: 'Projeto',
      title: String(p.title || 'Projeto'),
      subtitle: `Fase: ${String(p.phase || 'sugestao')}`,
      href: orgId
        ? `/designer?org=${encodeURIComponent(orgMeta?.slug || orgId)}&projectId=${encodeURIComponent(String(p.id))}`
        : `/designer?scope=personal&projectId=${encodeURIComponent(String(p.id))}`,
      scopeType: orgId ? 'org' : 'personal',
      scopeLabel: orgMeta?.name || 'Pessoal',
      organizationId: orgId,
      tags: entityTagsMap.get(`project:${p.id}`) || [],
    });
  }

  const folderResults: GlobalSearchResultItem[] = [];
  for (const f of folderRes.data || []) {
    if (!isScopeAuthorized(user.id, authorizedOrgIds, f.organization_id, f.owner_user_id)) continue;
    if (textLower && !String(f.name || '').toLowerCase().includes(textLower)) continue;
    const orgId = f.organization_id ? String(f.organization_id) : null;
    const orgMeta = orgId ? orgMetaById.get(orgId) : null;
    folderResults.push({
      id: String(f.id),
      category: 'folder',
      categoryLabel: 'Pasta',
      title: String(f.name || 'Pasta'),
      subtitle: f.dimensao ? `Dimensão: ${f.dimensao}` : 'Pasta de projetos',
      href: orgId
        ? `/designer?org=${encodeURIComponent(orgMeta?.slug || orgId)}`
        : '/studio',
      scopeType: orgId ? 'org' : 'personal',
      scopeLabel: orgMeta?.name || 'Pessoal',
      organizationId: orgId,
      tags: entityTagsMap.get(`folder:${f.id}`) || [],
    });
  }

  const vaultResultsMap = new Map<string, GlobalSearchResultItem>();

  // Primeiro: entradas do Cofre marcadas com tags (funciona mesmo sem linha em user_files_index)
  for (const vl of vaultLinksForSearch) {
    if (!isScopeAuthorized(user.id, authorizedOrgIds, vl.organization_id, vl.owner_user_id)) continue;
    const parsed = parseVaultEntityId(vl.entity_id);
    const relPath = vl.entity_path || parsed?.relativePath || '';
    const label = vl.entity_label || relPath.split('/').pop() || 'Arquivo do Cofre';
    if (textLower && !label.toLowerCase().includes(textLower) && !relPath.toLowerCase().includes(textLower)) {
      continue;
    }
    const orgId = vl.organization_id;
    const orgMeta = orgId ? orgMetaById.get(orgId) : null;
    vaultResultsMap.set(vl.entity_id, {
      id: vl.entity_id,
      category: 'vault_entry',
      categoryLabel: 'Cofre',
      title: label,
      subtitle: relPath || 'Raiz do Cofre',
      href: buildVaultBrowseHref(orgId, relPath, false),
      scopeType: orgId ? 'org' : 'personal',
      scopeLabel: orgMeta?.name || 'Pessoal',
      organizationId: orgId,
      tags: entityTagsMap.get(`vault_entry:${vl.entity_id}`) || [],
    });
  }

  // Segundo: entradas de user_files_index
  for (const ufi of vaultIndexRes.data || []) {
    if (!isScopeAuthorized(user.id, authorizedOrgIds, ufi.organization_id, ufi.user_id)) continue;
    const orgId = ufi.organization_id ? String(ufi.organization_id) : null;
    const relPath = String(ufi.relative_path || '');
    const canonicalId = orgId ? `org:${orgId}:${relPath}` : `personal:${relPath}`;
    if (hasTagFilter && !taggedIdsByType.vault_entry.has(canonicalId)) continue;
    const label = String(ufi.title || ufi.filename || relPath.split('/').pop() || 'Cofre');
    if (textLower && !label.toLowerCase().includes(textLower) && !relPath.toLowerCase().includes(textLower)) {
      continue;
    }
    if (!vaultResultsMap.has(canonicalId)) {
      const orgMeta = orgId ? orgMetaById.get(orgId) : null;
      vaultResultsMap.set(canonicalId, {
        id: canonicalId,
        category: 'vault_entry',
        categoryLabel: 'Cofre',
        title: label,
        subtitle: relPath || 'Raiz do Cofre',
        href: buildVaultBrowseHref(orgId, relPath, Boolean(ufi.is_directory)),
        scopeType: orgId ? 'org' : 'personal',
        scopeLabel: orgMeta?.name || 'Pessoal',
        organizationId: orgId,
        tags: entityTagsMap.get(`vault_entry:${canonicalId}`) || [],
      });
    }
  }

  const notebookEntryResults: GlobalSearchResultItem[] = [];
  for (const ne of notebookEntryRes.data || []) {
    const nbRaw = Array.isArray(ne.notebook) ? ne.notebook[0] : ne.notebook;
    if (!nbRaw || nbRaw.deleted_at) continue;
    const ownerOrAuthor = nbRaw.owner_user_id || ne.author_user_id;
    if (!isScopeAuthorized(user.id, authorizedOrgIds, ne.organization_id, ownerOrAuthor)) {
      continue;
    }
    if (
      textLower &&
      !String(ne.title || '').toLowerCase().includes(textLower) &&
      !String(ne.content || '').toLowerCase().includes(textLower)
    ) {
      continue;
    }
    const orgId = ne.organization_id ? String(ne.organization_id) : null;
    const orgMeta = orgId ? orgMetaById.get(orgId) : null;
    const notebookTitle = nbRaw.title ? String(nbRaw.title) : 'Caderno';
    const dateLabel = ne.entry_date ? String(ne.entry_date) : '';
    notebookEntryResults.push({
      id: String(ne.id),
      category: 'notebook_entry',
      categoryLabel: 'Caderno',
      title: String(ne.title || 'Registro'),
      subtitle: dateLabel ? `${notebookTitle} • ${dateLabel}` : notebookTitle,
      href: orgId
        ? `/labdiv?org=${encodeURIComponent(orgMeta?.slug || orgId)}&view=cadernos&notebookId=${encodeURIComponent(String(ne.notebook_id))}&entryId=${encodeURIComponent(String(ne.id))}`
        : `/diarios?notebookId=${encodeURIComponent(String(ne.notebook_id))}&entryId=${encodeURIComponent(String(ne.id))}`,
      scopeType: orgId ? 'org' : 'personal',
      scopeLabel: orgMeta?.name || 'Pessoal',
      organizationId: orgId,
      tags: entityTagsMap.get(`notebook_entry:${ne.id}`) || [],
    });
  }

  return {
    ok: true,
    query,
    tagFilters,
    textQuery,
    results: {
      task: taskResults.slice(0, 10),
      project: projectResults.slice(0, 10),
      folder: folderResults.slice(0, 10),
      vault_entry: Array.from(vaultResultsMap.values()).slice(0, 10),
      notebook_entry: notebookEntryResults.slice(0, 10),
    },
    suggestedTags: emptyResult.suggestedTags,
  };
}

// Este programa é um software livre (Licença AGPLv3)
'use server';

import { createClient } from '@/utils/supabase/server';
import {
  isScopeAuthorized,
  normalizeTagColor,
  normalizeTagName,
  normalizeTagSlug,
  type TagEntityType,
  type WorkspaceTag,
} from '@/lib/workspace-tags';

async function getAuthorizedOrgSet(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string
): Promise<Set<string>> {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .eq('is_placeholder', false);

  const set = new Set<string>();
  for (const row of data || []) {
    if (row.organization_id) set.add(String(row.organization_id));
  }
  return set;
}

export async function listScopeTagsAction(
  organizationId: string | null
): Promise<{ ok: boolean; tags: WorkspaceTag[]; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, tags: [], error: 'Sessão expirada.' };

  if (organizationId) {
    const orgSet = await getAuthorizedOrgSet(supabase, user.id);
    if (!orgSet.has(organizationId)) {
      return { ok: false, tags: [], error: 'Sem acesso ao escopo da organização.' };
    }
    const { data, error } = await supabase
      .from('workspace_tags')
      .select('id, name, slug, color, organization_id, owner_user_id, created_at')
      .eq('organization_id', organizationId)
      .order('name', { ascending: true });

    if (error) return { ok: false, tags: [], error: error.message };
    return { ok: true, tags: (data || []) as WorkspaceTag[] };
  }

  const { data, error } = await supabase
    .from('workspace_tags')
    .select('id, name, slug, color, organization_id, owner_user_id, created_at')
    .is('organization_id', null)
    .eq('owner_user_id', user.id)
    .order('name', { ascending: true });

  if (error) return { ok: false, tags: [], error: error.message };
  return { ok: true, tags: (data || []) as WorkspaceTag[] };
}

export async function getEntityTagsAction(input: {
  entityType: TagEntityType;
  entityId: string;
  organizationId: string | null;
}): Promise<{ ok: boolean; tags: WorkspaceTag[]; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, tags: [], error: 'Sessão expirada.' };

  if (input.organizationId) {
    const orgSet = await getAuthorizedOrgSet(supabase, user.id);
    if (!orgSet.has(input.organizationId)) {
      return { ok: false, tags: [], error: 'Sem acesso à organização.' };
    }
  }

  let query = supabase
    .from('workspace_tag_links')
    .select('tag:workspace_tags(id, name, slug, color, organization_id, owner_user_id)')
    .eq('entity_type', input.entityType)
    .eq('entity_id', input.entityId);

  if (input.organizationId) {
    query = query.eq('organization_id', input.organizationId);
  } else {
    query = query.is('organization_id', null).eq('owner_user_id', user.id);
  }

  const { data, error } = await query;
  if (error) return { ok: false, tags: [], error: error.message };

  const tags: WorkspaceTag[] = [];
  for (const row of data || []) {
    const t = Array.isArray(row.tag) ? row.tag[0] : row.tag;
    if (t) tags.push(t as WorkspaceTag);
  }
  return { ok: true, tags };
}

export async function listEntityTagsBatchAction(input: {
  entityType: TagEntityType;
  entityIds: string[];
  organizationId: string | null;
}): Promise<{ ok: boolean; tagsByEntity: Record<string, WorkspaceTag[]>; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, tagsByEntity: {}, error: 'Sessão expirada.' };

  const cleanIds = Array.from(new Set(input.entityIds.filter(Boolean))).slice(0, 200);
  if (cleanIds.length === 0) return { ok: true, tagsByEntity: {} };

  if (input.organizationId) {
    const orgSet = await getAuthorizedOrgSet(supabase, user.id);
    if (!orgSet.has(input.organizationId)) {
      return { ok: false, tagsByEntity: {}, error: 'Sem acesso à organização.' };
    }
  }

  let query = supabase
    .from('workspace_tag_links')
    .select('entity_id, tag:workspace_tags(id, name, slug, color, organization_id, owner_user_id)')
    .eq('entity_type', input.entityType)
    .in('entity_id', cleanIds);

  if (input.organizationId) {
    query = query.eq('organization_id', input.organizationId);
  } else {
    query = query.is('organization_id', null).eq('owner_user_id', user.id);
  }

  const { data, error } = await query;
  if (error) return { ok: false, tagsByEntity: {}, error: error.message };

  const tagsByEntity: Record<string, WorkspaceTag[]> = {};
  for (const row of data || []) {
    const t = Array.isArray(row.tag) ? row.tag[0] : row.tag;
    if (!t) continue;
    const eid = String(row.entity_id);
    if (!tagsByEntity[eid]) tagsByEntity[eid] = [];
    tagsByEntity[eid].push(t as WorkspaceTag);
  }
  return { ok: true, tagsByEntity };
}

export async function attachTagToEntityAction(input: {
  entityType: TagEntityType;
  entityId: string;
  entityLabel?: string | null;
  entityPath?: string | null;
  organizationId: string | null;
  tagId?: string;
  name?: string;
  color?: string;
}): Promise<{ ok: boolean; tag?: WorkspaceTag; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const orgId = input.organizationId || null;
  const orgSet = await getAuthorizedOrgSet(supabase, user.id);
  if (!isScopeAuthorized(user.id, orgSet, orgId, user.id)) {
    return { ok: false, error: 'Sem permissão neste escopo.' };
  }

  if (input.entityType === 'project') {
    const { data: canView } = await supabase.rpc('can_view_project', {
      p_project_id: input.entityId,
    });
    if (!canView) {
      return { ok: false, error: 'Sem permissão para marcar este projeto.' };
    }
  }

  if (input.entityType === 'notebook_entry') {
    const { data: entryRow } = await supabase
      .from('notebook_entries')
      .select('id, organization_id')
      .eq('id', input.entityId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!entryRow || (entryRow.organization_id || null) !== orgId) {
      return { ok: false, error: 'Sem permissão para marcar este registro de caderno.' };
    }
  }

  let resolvedTag: WorkspaceTag | null = null;

  if (input.tagId) {
    const { data: existingTag } = await supabase
      .from('workspace_tags')
      .select('id, name, slug, color, organization_id, owner_user_id')
      .eq('id', input.tagId)
      .maybeSingle();

    if (
      !existingTag ||
      existingTag.organization_id !== orgId ||
      !isScopeAuthorized(user.id, orgSet, existingTag.organization_id, existingTag.owner_user_id)
    ) {
      return { ok: false, error: 'Tag não encontrada neste escopo.' };
    }
    resolvedTag = existingTag as WorkspaceTag;
  } else {
    const cleanName = normalizeTagName(input.name || '');
    const slug = normalizeTagSlug(cleanName);
    if (!cleanName || !slug) {
      return { ok: false, error: 'Nome da tag inválido.' };
    }

    let findQuery = supabase
      .from('workspace_tags')
      .select('id, name, slug, color, organization_id, owner_user_id')
      .eq('slug', slug);

    if (orgId) {
      findQuery = findQuery.eq('organization_id', orgId);
    } else {
      findQuery = findQuery.is('organization_id', null).eq('owner_user_id', user.id);
    }

    const { data: found } = await findQuery.maybeSingle();
    if (found) {
      resolvedTag = found as WorkspaceTag;
    } else {
      const { data: created, error: createErr } = await supabase
        .from('workspace_tags')
        .insert({
          name: cleanName,
          slug,
          color: normalizeTagColor(input.color),
          organization_id: orgId,
          owner_user_id: user.id,
        })
        .select('id, name, slug, color, organization_id, owner_user_id')
        .single();

      if (createErr || !created) {
        return { ok: false, error: createErr?.message || 'Erro ao criar tag.' };
      }
      resolvedTag = created as WorkspaceTag;
    }
  }

  const { error: linkErr } = await supabase.from('workspace_tag_links').upsert(
    {
      tag_id: resolvedTag.id,
      entity_type: input.entityType,
      entity_id: input.entityId,
      entity_label: input.entityLabel ? input.entityLabel.slice(0, 200) : null,
      entity_path: input.entityPath ? input.entityPath.slice(0, 500) : null,
      organization_id: orgId,
      owner_user_id: user.id,
    },
    { onConflict: 'tag_id,entity_type,entity_id' }
  );

  if (linkErr) {
    return { ok: false, error: linkErr.message };
  }

  return { ok: true, tag: resolvedTag };
}

export async function detachTagFromEntityAction(input: {
  entityType: TagEntityType;
  entityId: string;
  tagId: string;
  organizationId: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  if (input.organizationId) {
    const orgSet = await getAuthorizedOrgSet(supabase, user.id);
    if (!orgSet.has(input.organizationId)) {
      return { ok: false, error: 'Sem permissão neste escopo.' };
    }
  }

  let query = supabase
    .from('workspace_tag_links')
    .delete()
    .eq('tag_id', input.tagId)
    .eq('entity_type', input.entityType)
    .eq('entity_id', input.entityId);

  if (input.organizationId) {
    query = query.eq('organization_id', input.organizationId);
  } else {
    query = query.is('organization_id', null).eq('owner_user_id', user.id);
  }

  const { error } = await query;
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// Este programa é um software livre (Licença AGPLv3)
'use server';

import { createClient } from '@/utils/supabase/server';
import {
  ORG_DEFAULT_NOTEBOOKS,
  PERSONAL_DEFAULT_NOTEBOOKS,
  normalizeNotebookSlug,
  type NotebookAttachment,
  type NotebookDeleteOthersRule,
  type NotebookEditOthersRule,
  type NotebookEntryRecord,
  type NotebookRecord,
  type NotebookRoleRule,
  type OrgNotebookPolicy,
} from '@/lib/notebooks/notebook-types';

const NOTEBOOK_SELECT =
  'id, organization_id, owner_user_id, title, slug, description, icon, color, is_default, created_at, updated_at, deleted_at';

const ENTRY_SELECT =
  'id, notebook_id, organization_id, author_user_id, title, content, entry_date, dimension_ids, linked_task_ids, linked_project_ids, attachments, is_pinned, created_at, updated_at, deleted_at';

const POLICY_SELECT =
  'id, organization_id, notebook_id, create_notebook_role, create_entry_role, edit_own_entry, edit_others_role, delete_others_role, updated_by, created_at, updated_at';

async function isOrgMember(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  organizationId: string,
  userId: string
): Promise<{ isMember: boolean; isAdmin: boolean }> {
  const [{ data: member }, { data: org }] = await Promise.all([
    supabase
      .from('organization_members')
      .select('org_role, is_placeholder')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .eq('is_placeholder', false)
      .maybeSingle(),
    supabase
      .from('organizations')
      .select('owner_user_id')
      .eq('id', organizationId)
      .maybeSingle(),
  ]);

  const isOwner = Boolean(org?.owner_user_id && org.owner_user_id === userId);
  const isMember = Boolean(member) || isOwner;
  const isAdmin = isOwner || member?.org_role === 'admin';
  return { isMember, isAdmin };
}

export async function listNotebooksAction(
  organizationId: string | null
): Promise<{ ok: boolean; notebooks: NotebookRecord[]; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, notebooks: [], error: 'Sessão expirada.' };

  let isAdminInOrg = false;
  if (organizationId) {
    const access = await isOrgMember(supabase, organizationId, user.id);
    if (!access.isMember) {
      return { ok: false, notebooks: [], error: 'Sem acesso à organização.' };
    }
    isAdminInOrg = access.isAdmin;
  }

  const fetchNotebooks = async () => {
    let q = supabase
      .from('notebooks')
      .select(NOTEBOOK_SELECT)
      .is('deleted_at', null)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true });

    if (organizationId) {
      q = q.eq('organization_id', organizationId);
    } else {
      q = q.is('organization_id', null).eq('owner_user_id', user.id);
    }
    return q;
  };

  const { data: initialData, error: initialErr } = await fetchNotebooks();
  if (initialErr) {
    return { ok: false, notebooks: [], error: initialErr.message };
  }

  if ((initialData || []).length === 0) {
    const shouldSeed = !organizationId || isAdminInOrg;
    if (shouldSeed) {
      const seeds = organizationId ? ORG_DEFAULT_NOTEBOOKS : PERSONAL_DEFAULT_NOTEBOOKS;
      const rows = seeds.map((s) => ({
        organization_id: organizationId || null,
        owner_user_id: user.id,
        title: s.title,
        slug: s.slug,
        description: s.description,
        icon: s.icon,
        color: s.color,
        is_default: true,
      }));

      const { error: seedErr } = await supabase.from('notebooks').insert(rows);
      // Ignora 23505 (concorrência de seed idempotente)
      if (seedErr && seedErr.code !== '23505') {
        return { ok: false, notebooks: [], error: seedErr.message };
      }

      const { data: seededData, error: seededErr } = await fetchNotebooks();
      if (seededErr) {
        return { ok: false, notebooks: [], error: seededErr.message };
      }
      return { ok: true, notebooks: (seededData || []) as NotebookRecord[] };
    }
  }

  return { ok: true, notebooks: (initialData || []) as NotebookRecord[] };
}

export async function createNotebookAction(input: {
  organizationId: string | null;
  title: string;
  description?: string | null;
  icon?: string;
  color?: string;
}): Promise<{ ok: boolean; notebook?: NotebookRecord; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const cleanTitle = input.title.trim().slice(0, 120);
  if (!cleanTitle) return { ok: false, error: 'Título do caderno é obrigatório.' };

  const baseSlug = normalizeNotebookSlug(cleanTitle) || `caderno-${Date.now()}`;
  const orgId = input.organizationId || null;

  if (orgId) {
    const access = await isOrgMember(supabase, orgId, user.id);
    if (!access.isMember) {
      return { ok: false, error: 'Sem acesso à organização.' };
    }
  }

  const attemptInsert = async (slugToUse: string) =>
    supabase
      .from('notebooks')
      .insert({
        organization_id: orgId,
        owner_user_id: user.id,
        title: cleanTitle,
        slug: slugToUse,
        description: input.description ? input.description.trim() : null,
        icon: (input.icon || 'menu_book').trim() || 'menu_book',
        color: (input.color || '#FFCC00').trim() || '#FFCC00',
        is_default: false,
      })
      .select(NOTEBOOK_SELECT)
      .single();

  let { data, error } = await attemptInsert(baseSlug);
  if (error?.code === '23505') {
    const uniqueSlug = `${baseSlug.slice(0, 105)}-${Date.now().toString(36)}`;
    const retry = await attemptInsert(uniqueSlug);
    data = retry.data;
    error = retry.error;
  }

  if (error || !data) {
    return { ok: false, error: error?.message || 'Não foi possível criar o caderno.' };
  }

  return { ok: true, notebook: data as NotebookRecord };
}

export async function updateNotebookAction(input: {
  id: string;
  title?: string;
  description?: string | null;
  icon?: string;
  color?: string;
}): Promise<{ ok: boolean; notebook?: NotebookRecord; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) {
    const cleanTitle = input.title.trim().slice(0, 120);
    if (!cleanTitle) return { ok: false, error: 'Título não pode ficar vazio.' };
    patch.title = cleanTitle;
  }
  if (input.description !== undefined) {
    patch.description = input.description ? input.description.trim() : null;
  }
  if (input.icon !== undefined) {
    patch.icon = input.icon.trim() || 'menu_book';
  }
  if (input.color !== undefined) {
    patch.color = input.color.trim() || '#FFCC00';
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'Nenhuma alteração informada.' };
  }

  const { data, error } = await supabase
    .from('notebooks')
    .update(patch)
    .eq('id', input.id)
    .is('deleted_at', null)
    .select(NOTEBOOK_SELECT)
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message || 'Não foi possível atualizar o caderno.' };
  }

  return { ok: true, notebook: data as NotebookRecord };
}

export async function deleteNotebookAction(input: {
  id: string;
}): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const { error } = await supabase
    .from('notebooks')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', input.id)
    .is('deleted_at', null);

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function listNotebookEntriesAction(input: {
  notebookId: string;
  search?: string;
  dimensionId?: string;
  limit?: number;
}): Promise<{ ok: boolean; entries: NotebookEntryRecord[]; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, entries: [], error: 'Sessão expirada.' };

  let q = supabase
    .from('notebook_entries')
    .select(ENTRY_SELECT)
    .eq('notebook_id', input.notebookId)
    .is('deleted_at', null)
    .order('is_pinned', { ascending: false })
    .order('entry_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(input.limit || 100, 1), 300));

  const trimmedSearch = input.search?.trim();
  if (trimmedSearch) {
    const pattern = `%${trimmedSearch.replace(/[%_]/g, '\\$&')}%`;
    q = q.or(`title.ilike.${pattern},content.ilike.${pattern}`);
  }

  if (input.dimensionId) {
    q = q.contains('dimension_ids', [input.dimensionId]);
  }

  const { data, error } = await q;
  if (error) {
    return { ok: false, entries: [], error: error.message };
  }

  const rows = (data || []) as NotebookEntryRecord[];
  const orgId = rows.find((r) => r.organization_id)?.organization_id || null;
  const authorIds = Array.from(new Set(rows.map((r) => r.author_user_id).filter(Boolean)));

  if (orgId && authorIds.length > 0) {
    const { data: members } = await supabase
      .from('organization_members')
      .select('user_id, full_name, avatar_url')
      .eq('organization_id', orgId)
      .in('user_id', authorIds);

    const byUser = new Map<string, { full_name: string | null; avatar_url: string | null }>();
    for (const m of members || []) {
      if (m.user_id) {
        byUser.set(String(m.user_id), {
          full_name: m.full_name ? String(m.full_name) : null,
          avatar_url: m.avatar_url ? String(m.avatar_url) : null,
        });
      }
    }

    for (const row of rows) {
      const info = byUser.get(row.author_user_id);
      if (info) {
        row.author_name = info.full_name;
        row.author_avatar_url = info.avatar_url;
      }
    }
  }

  return { ok: true, entries: rows };
}

export async function createNotebookEntryAction(input: {
  notebookId: string;
  title: string;
  content: string;
  entryDate?: string;
  dimensionIds?: string[];
  linkedTaskIds?: string[];
  linkedProjectIds?: string[];
  attachments?: NotebookAttachment[];
  isPinned?: boolean;
}): Promise<{ ok: boolean; entry?: NotebookEntryRecord; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const cleanTitle = input.title.trim().slice(0, 200);
  if (!cleanTitle) return { ok: false, error: 'Título do registro é obrigatório.' };

  const { data, error } = await supabase
    .from('notebook_entries')
    .insert({
      notebook_id: input.notebookId,
      author_user_id: user.id,
      title: cleanTitle,
      content: input.content ?? '',
      entry_date: input.entryDate || new Date().toISOString().slice(0, 10),
      dimension_ids: input.dimensionIds || [],
      linked_task_ids: input.linkedTaskIds || [],
      linked_project_ids: input.linkedProjectIds || [],
      attachments: input.attachments || [],
      is_pinned: Boolean(input.isPinned),
    })
    .select(ENTRY_SELECT)
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message || 'Sem permissão ou erro ao criar registro.' };
  }

  return { ok: true, entry: data as NotebookEntryRecord };
}

export async function updateNotebookEntryAction(input: {
  id: string;
  title?: string;
  content?: string;
  entryDate?: string;
  dimensionIds?: string[];
  linkedTaskIds?: string[];
  linkedProjectIds?: string[];
  attachments?: NotebookAttachment[];
  isPinned?: boolean;
}): Promise<{ ok: boolean; entry?: NotebookEntryRecord; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const patch: Record<string, unknown> = {};
  if (input.title !== undefined) {
    const cleanTitle = input.title.trim().slice(0, 200);
    if (!cleanTitle) return { ok: false, error: 'Título do registro não pode ficar vazio.' };
    patch.title = cleanTitle;
  }
  if (input.content !== undefined) patch.content = input.content;
  if (input.entryDate !== undefined) patch.entry_date = input.entryDate;
  if (input.dimensionIds !== undefined) patch.dimension_ids = input.dimensionIds;
  if (input.linkedTaskIds !== undefined) patch.linked_task_ids = input.linkedTaskIds;
  if (input.linkedProjectIds !== undefined) patch.linked_project_ids = input.linkedProjectIds;
  if (input.attachments !== undefined) patch.attachments = input.attachments;
  if (input.isPinned !== undefined) patch.is_pinned = input.isPinned;

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: 'Nenhuma alteração informada.' };
  }

  const { data, error } = await supabase
    .from('notebook_entries')
    .update(patch)
    .eq('id', input.id)
    .is('deleted_at', null)
    .select(ENTRY_SELECT)
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message || 'Sem permissão ou erro ao atualizar registro.' };
  }

  return { ok: true, entry: data as NotebookEntryRecord };
}

export async function deleteNotebookEntryAction(input: {
  id: string;
}): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const { error } = await supabase
    .from('notebook_entries')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', input.id)
    .is('deleted_at', null);

  if (error) {
    return { ok: false, error: error.message };
  }

  return { ok: true };
}

export async function getOrgNotebookPoliciesAction(
  organizationId: string
): Promise<{ ok: boolean; policies: OrgNotebookPolicy[]; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, policies: [], error: 'Sessão expirada.' };

  const access = await isOrgMember(supabase, organizationId, user.id);
  if (!access.isMember) {
    return { ok: false, policies: [], error: 'Sem acesso à organização.' };
  }

  const { data, error } = await supabase
    .from('organization_notebook_policies')
    .select(POLICY_SELECT)
    .eq('organization_id', organizationId)
    .order('notebook_id', { ascending: true, nullsFirst: true });

  if (error) {
    return { ok: false, policies: [], error: error.message };
  }

  return { ok: true, policies: (data || []) as OrgNotebookPolicy[] };
}

export async function upsertOrgNotebookPolicyAction(input: {
  organizationId: string;
  notebookId?: string | null;
  create_notebook_role: NotebookRoleRule;
  create_entry_role: NotebookRoleRule;
  edit_own_entry: boolean;
  edit_others_role: NotebookEditOthersRule;
  delete_others_role: NotebookDeleteOthersRule;
}): Promise<{ ok: boolean; policy?: OrgNotebookPolicy; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'Sessão expirada.' };

  const access = await isOrgMember(supabase, input.organizationId, user.id);
  if (!access.isAdmin) {
    return { ok: false, error: 'Apenas administradores podem alterar políticas de cadernos.' };
  }

  const notebookId = input.notebookId || null;

  let existingQuery = supabase
    .from('organization_notebook_policies')
    .select('id')
    .eq('organization_id', input.organizationId);

  if (notebookId) {
    existingQuery = existingQuery.eq('notebook_id', notebookId);
  } else {
    existingQuery = existingQuery.is('notebook_id', null);
  }

  const { data: existing } = await existingQuery.maybeSingle();

  const payload = {
    organization_id: input.organizationId,
    notebook_id: notebookId,
    create_notebook_role: input.create_notebook_role,
    create_entry_role: input.create_entry_role,
    edit_own_entry: input.edit_own_entry,
    edit_others_role: input.edit_others_role,
    delete_others_role: input.delete_others_role,
    updated_by: user.id,
  };

  if (existing?.id) {
    const { data, error } = await supabase
      .from('organization_notebook_policies')
      .update(payload)
      .eq('id', existing.id)
      .select(POLICY_SELECT)
      .single();

    if (error || !data) {
      return { ok: false, error: error?.message || 'Erro ao atualizar política.' };
    }
    return { ok: true, policy: data as OrgNotebookPolicy };
  }

  const { data, error } = await supabase
    .from('organization_notebook_policies')
    .insert(payload)
    .select(POLICY_SELECT)
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message || 'Erro ao salvar política.' };
  }
  return { ok: true, policy: data as OrgNotebookPolicy };
}

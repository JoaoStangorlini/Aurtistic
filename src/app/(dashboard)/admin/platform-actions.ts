// Este programa é um software livre (Licença AGPLv3)
'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/utils/supabase/server';

export interface PlatformStats {
  organizationsCount: number;
  activeOrganizationsCount: number;
  archivedOrganizationsCount: number;
  membersCount: number;
  studioProjectsCount: number;
  platformAdminsCount: number;
}

export interface PlatformOrganizationRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  avatar_url: string | null;
  primary_color: string | null;
  created_at: string;
  archived_at: string | null;
  membersCount: number;
}

export interface PlatformOrgMemberRow {
  id: string;
  organization_id: string;
  user_id: string | null;
  full_name: string;
  email: string | null;
  avatar_url: string | null;
  org_role: 'admin' | 'member' | 'guest';
  created_at: string;
}

export interface PlatformUserSearchResult {
  id: string;
  email: string;
  full_name: string;
  avatar_url: string | null;
}

type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

async function requirePlatformAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false as const, error: 'Sessão expirada. Faça login novamente.' };
  }

  const { data: isGlobalAdmin, error } = await supabase.rpc('is_platform_global_admin');
  if (error || !isGlobalAdmin) {
    return { ok: false as const, error: 'Acesso restrito a administradores globais da plataforma.' };
  }

  return { ok: true as const, supabase, user };
}

export async function getPlatformStatsAction(): Promise<ActionResult<PlatformStats>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { supabase } = auth;

  const [orgsRes, activeOrgsRes, archivedOrgsRes, membersRes, studioRes, adminsRes] =
    await Promise.all([
      supabase.from('organizations').select('id', { count: 'exact', head: true }),
      supabase
        .from('organizations')
        .select('id', { count: 'exact', head: true })
        .is('archived_at', null),
      supabase
        .from('organizations')
        .select('id', { count: 'exact', head: true })
        .not('archived_at', 'is', null),
      supabase
        .from('organization_members')
        .select('id', { count: 'exact', head: true })
        .eq('is_placeholder', false),
      supabase.from('studio_projects').select('id', { count: 'exact', head: true }),
      supabase.from('app_platform_admins').select('user_id', { count: 'exact', head: true }),
    ]);

  return {
    ok: true,
    data: {
      organizationsCount: orgsRes.count ?? 0,
      activeOrganizationsCount: activeOrgsRes.count ?? 0,
      archivedOrganizationsCount: archivedOrgsRes.count ?? 0,
      membersCount: membersRes.count ?? 0,
      studioProjectsCount: studioRes.count ?? 0,
      platformAdminsCount: adminsRes.count ?? 0,
    },
  };
}

export async function listAllOrganizationsForPlatformAdminAction(): Promise<
  ActionResult<PlatformOrganizationRow[]>
> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { supabase } = auth;
  const { data: orgs, error } = await supabase
    .from('organizations')
    .select('id, slug, name, description, avatar_url, primary_color, created_at, archived_at')
    .order('created_at', { ascending: false });

  if (error) {
    return { ok: false, error: `Erro ao listar organizações: ${error.message}` };
  }

  const { data: memberRows } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('is_placeholder', false);

  const countMap = new Map<string, number>();
  for (const row of memberRows ?? []) {
    const orgId = row.organization_id as string;
    countMap.set(orgId, (countMap.get(orgId) ?? 0) + 1);
  }

  const rows: PlatformOrganizationRow[] = (orgs ?? []).map((org) => ({
    id: org.id as string,
    slug: org.slug as string,
    name: org.name as string,
    description: (org.description as string | null) ?? null,
    avatar_url: (org.avatar_url as string | null) ?? null,
    primary_color: (org.primary_color as string | null) ?? null,
    created_at: org.created_at as string,
    archived_at: (org.archived_at as string | null) ?? null,
    membersCount: countMap.get(org.id as string) ?? 0,
  }));

  return { ok: true, data: rows };
}

export async function archiveOrganizationAction(input: {
  orgId: string;
  archive: boolean;
}): Promise<ActionResult<{ orgId: string; archived_at: string | null }>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const archivedAt = input.archive ? new Date().toISOString() : null;
  const { error } = await auth.supabase
    .from('organizations')
    .update({ archived_at: archivedAt })
    .eq('id', input.orgId);

  if (error) {
    return { ok: false, error: `Erro ao atualizar status da organização: ${error.message}` };
  }

  revalidatePath('/admin');
  return { ok: true, data: { orgId: input.orgId, archived_at: archivedAt } };
}

export async function deleteOrganizationAction(
  orgId: string
): Promise<ActionResult<{ orgId: string }>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase.from('organizations').delete().eq('id', orgId);

  if (error) {
    return { ok: false, error: `Erro ao excluir organização: ${error.message}` };
  }

  revalidatePath('/admin');
  return { ok: true, data: { orgId } };
}

export async function listOrgMembersForPlatformAdminAction(
  orgId: string
): Promise<ActionResult<PlatformOrgMemberRow[]>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { data, error } = await auth.supabase
    .from('organization_members')
    .select('id, organization_id, user_id, full_name, email, avatar_url, org_role, created_at')
    .eq('organization_id', orgId)
    .eq('is_placeholder', false)
    .order('created_at', { ascending: true });

  if (error) {
    return { ok: false, error: `Erro ao listar membros: ${error.message}` };
  }

  return { ok: true, data: (data ?? []) as PlatformOrgMemberRow[] };
}

export async function addOrgMemberByPlatformAdminAction(input: {
  orgId: string;
  userId: string;
  fullName: string;
  email: string;
  avatarUrl?: string | null;
  orgRole: 'admin' | 'member' | 'guest';
}): Promise<ActionResult<PlatformOrgMemberRow>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { data: existing } = await auth.supabase
    .from('organization_members')
    .select('id')
    .eq('organization_id', input.orgId)
    .eq('user_id', input.userId)
    .maybeSingle();

  if (existing) {
    return { ok: false, error: 'Este usuário já é membro desta organização.' };
  }

  const { data, error } = await auth.supabase
    .from('organization_members')
    .insert({
      organization_id: input.orgId,
      user_id: input.userId,
      full_name: input.fullName,
      email: input.email,
      avatar_url: input.avatarUrl ?? null,
      org_role: input.orgRole,
    })
    .select('id, organization_id, user_id, full_name, email, avatar_url, org_role, created_at')
    .single();

  if (error || !data) {
    return { ok: false, error: `Erro ao adicionar membro: ${error?.message ?? 'desconhecido'}` };
  }

  revalidatePath('/admin');
  return { ok: true, data: data as PlatformOrgMemberRow };
}

async function ensureNotSoleOwner(
  supabase: Awaited<ReturnType<typeof createClient>>,
  memberId: string
): Promise<string | null> {
  const { data: target, error: targetErr } = await supabase
    .from('organization_members')
    .select('organization_id, org_role')
    .eq('id', memberId)
    .maybeSingle();

  if (targetErr || !target) {
    return 'Membro não encontrado.';
  }

  if (target.org_role !== 'owner') {
    return null;
  }

  const { count, error: countErr } = await supabase
    .from('organization_members')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', target.organization_id)
    .eq('org_role', 'owner')
    .eq('is_placeholder', false);

  if (countErr) {
    return `Erro ao verificar ownership da organização: ${countErr.message}`;
  }

  if ((count ?? 0) <= 1) {
    return 'Operação bloqueada: não é possível remover ou rebaixar o único owner da organização sem transferir ownership antes.';
  }

  return null;
}

export async function updateOrgMemberRoleByPlatformAdminAction(input: {
  memberId: string;
  orgRole: 'admin' | 'member' | 'guest';
}): Promise<ActionResult<{ memberId: string; orgRole: 'admin' | 'member' | 'guest' }>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const ownerGuardError = await ensureNotSoleOwner(auth.supabase, input.memberId);
  if (ownerGuardError) {
    return { ok: false, error: ownerGuardError };
  }

  const { error } = await auth.supabase
    .from('organization_members')
    .update({ org_role: input.orgRole })
    .eq('id', input.memberId);

  if (error) {
    return { ok: false, error: `Erro ao atualizar papel do membro: ${error.message}` };
  }

  revalidatePath('/admin');
  return { ok: true, data: { memberId: input.memberId, orgRole: input.orgRole } };
}

export async function removeOrgMemberByPlatformAdminAction(
  memberId: string
): Promise<ActionResult<{ memberId: string }>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const ownerGuardError = await ensureNotSoleOwner(auth.supabase, memberId);
  if (ownerGuardError) {
    return { ok: false, error: ownerGuardError };
  }

  const { error } = await auth.supabase
    .from('organization_members')
    .delete()
    .eq('id', memberId);

  if (error) {
    return { ok: false, error: `Erro ao remover membro: ${error.message}` };
  }

  revalidatePath('/admin');
  return { ok: true, data: { memberId } };
}

export async function searchUsersForPlatformAdminAction(
  query: string
): Promise<ActionResult<PlatformUserSearchResult[]>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { data, error } = await auth.supabase.rpc('search_users_for_platform_admin', {
    p_query: query,
    p_limit: 20,
  });

  if (error) {
    return { ok: false, error: `Erro ao buscar usuários: ${error.message}` };
  }

  return { ok: true, data: (data ?? []) as PlatformUserSearchResult[] };
}

export async function addPlatformAdminAction(input: {
  userId: string;
  notes?: string;
}): Promise<ActionResult<{ userId: string }>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase.from('app_platform_admins').insert({
    user_id: input.userId,
    granted_by: auth.user.id,
    notes: input.notes?.trim() || 'Concedido via Painel Plataforma Admin',
  });

  if (error) {
    return { ok: false, error: `Erro ao adicionar administrador global: ${error.message}` };
  }

  revalidatePath('/admin');
  return { ok: true, data: { userId: input.userId } };
}

export async function removePlatformAdminAction(
  userId: string
): Promise<ActionResult<{ userId: string }>> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) return auth;

  const { count, error: countError } = await auth.supabase
    .from('app_platform_admins')
    .select('user_id', { count: 'exact', head: true });

  if (countError) {
    return { ok: false, error: `Erro ao verificar administradores: ${countError.message}` };
  }

  if ((count ?? 0) <= 1) {
    return {
      ok: false,
      error: 'Operação bloqueada: não é possível remover o último administrador global da plataforma.',
    };
  }

  const { error } = await auth.supabase
    .from('app_platform_admins')
    .delete()
    .eq('user_id', userId);

  if (error) {
    return { ok: false, error: `Erro ao remover administrador global: ${error.message}` };
  }

  revalidatePath('/admin');
  return { ok: true, data: { userId } };
}

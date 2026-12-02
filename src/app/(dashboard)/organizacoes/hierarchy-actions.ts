// Este programa é um software livre (Licença AGPLv3)
'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/utils/supabase/server';
import { isUuid } from '@/lib/validators';
import type {
  OrganizationMember,
  OrganizationOwnershipAudit,
  OrganizationRole,
  OrganizationSubteam,
} from '@/types/organizations';

export interface SubteamTransferDeleteResult {
  deleted_subteam_id: string;
  deleted_subteam_name: string;
  target_subteam_id: string | null;
  target_subteam_name: string | null;
  target_folder_path: string;
  shortcut_path: string;
  display_name_snapshot: string;
  preserved_files_count: number;
  transferred_projects_count: number;
  transferred_tasks_count: number;
  transferred_members_count: number;
  transferred_requests_count: number;
  transferred_goals_count: number;
}

export interface OrganizationHierarchySnapshot {
  ok: boolean;
  error?: string;
  ownerUserId?: string | null;
  ownershipTransferredAt?: string | null;
  requireIdeaApproval?: boolean;
  canManageHierarchy: boolean;
  isCurrentUserOwner: boolean;
  roles: OrganizationRole[];
  subteams: OrganizationSubteam[];
  members: OrganizationMember[];
  ownershipAudit: OrganizationOwnershipAudit[];
}

async function checkIsPlatformGlobalAdmin(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('is_platform_global_admin');
    if (error) return false;
    return Boolean(data);
  } catch {
    return false;
  }
}

async function resolveHierarchyCallerContext(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string
) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, error: 'Sessão expirada.' };

  const { data: org } = await supabase
    .from('organizations')
    .select('id, owner_user_id, ownership_transferred_at, require_idea_approval')
    .eq('id', organizationId)
    .maybeSingle();

  if (!org) return { ok: false as const, error: 'Organização não encontrada.' };

  const isGlobalAdmin = await checkIsPlatformGlobalAdmin(supabase);

  const { data: member } = await supabase
    .from('organization_members')
    .select('id, org_role, role_id')
    .eq('organization_id', organizationId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (!member && !isGlobalAdmin) {
    return { ok: false as const, error: 'Você não é membro desta organização.' };
  }

  let canManage = isGlobalAdmin || org.owner_user_id === user.id || member?.org_role === 'admin';
  if (!canManage && member?.role_id) {
    const { data: roleRow } = await supabase
      .from('organization_roles')
      .select('can_manage_hierarchy, hierarchy_level')
      .eq('id', member.role_id)
      .maybeSingle();
    if (roleRow && (roleRow.can_manage_hierarchy || roleRow.hierarchy_level >= 100)) {
      canManage = true;
    }
  }

  return {
    ok: true as const,
    user,
    org,
    member,
    isGlobalAdmin,
    isOwner: org.owner_user_id === user.id,
    canManage,
  };
}

export async function getOrganizationHierarchyAction(
  organizationId: string
): Promise<OrganizationHierarchySnapshot> {
  try {
    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, organizationId);
    if (!ctx.ok) {
      return {
        ok: false,
        error: ctx.error,
        canManageHierarchy: false,
        isCurrentUserOwner: false,
        roles: [],
        subteams: [],
        members: [],
        ownershipAudit: [],
      };
    }

    const [rolesRes, subteamsRes, membersRes, auditRes] = await Promise.all([
      supabase
        .from('organization_roles')
        .select('*')
        .eq('organization_id', organizationId)
        .order('hierarchy_level', { ascending: false }),
      supabase
        .from('organization_subteams')
        .select('*')
        .eq('organization_id', organizationId)
        .order('name', { ascending: true }),
      supabase
        .from('organization_members')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('is_placeholder', false)
        .order('created_at', { ascending: true }),
      supabase
        .from('organization_ownership_audit')
        .select('*')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false })
        .limit(15),
    ]);

    const roles = (rolesRes.data || []) as OrganizationRole[];
    const roleMap = new Map(roles.map((r) => [r.id, r]));
    const subteams = (subteamsRes.data || []) as OrganizationSubteam[];
    const subMap = new Map(subteams.map((s) => [s.id, s]));

    const members = ((membersRes.data || []) as OrganizationMember[]).map((m) => ({
      ...m,
      role: m.role_id ? roleMap.get(m.role_id) || null : null,
      subteam: m.subteam_id ? subMap.get(m.subteam_id) || null : null,
    }));

    return {
      ok: true,
      ownerUserId: ctx.org.owner_user_id,
      ownershipTransferredAt: ctx.org.ownership_transferred_at,
      requireIdeaApproval: Boolean(ctx.org.require_idea_approval),
      canManageHierarchy: ctx.canManage,
      isCurrentUserOwner: ctx.isOwner,
      roles,
      subteams,
      members,
      ownershipAudit: (auditRes.data || []) as OrganizationOwnershipAudit[],
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao carregar hierarquia.',
      canManageHierarchy: false,
      isCurrentUserOwner: false,
      roles: [],
      subteams: [],
      members: [],
      ownershipAudit: [],
    };
  }
}

export async function upsertOrganizationRoleAction(input: {
  organizationId: string;
  roleId?: string | null;
  slug?: string;
  name: string;
  description?: string | null;
  color?: string;
  hierarchyLevel: number;
  canManageHierarchy: boolean;
  canViewAllDrafts: boolean;
  canApproveIdeas: boolean;
  canApproveScripts: boolean;
  canApprovePosts: boolean;
  canMergeBranches: boolean;
  canDeleteAnyBranch: boolean;
  canDirectEditMain: boolean;
}): Promise<{ ok: boolean; error?: string; role?: OrganizationRole }> {
  try {
    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, input.organizationId);
    if (!ctx.ok) return { ok: false, error: ctx.error };
    if (!ctx.canManage) {
      return { ok: false, error: 'Sem permissão para gerenciar cargos da organização.' };
    }

    const cleanName = input.name.trim();
    if (!cleanName) return { ok: false, error: 'Nome do cargo é obrigatório.' };

    const level = Math.min(100, Math.max(1, Math.round(input.hierarchyLevel)));
    const payload = {
      organization_id: input.organizationId,
      name: cleanName,
      description: input.description?.trim() || null,
      color: input.color || '#9D4EDD',
      hierarchy_level: level,
      can_manage_hierarchy: input.canManageHierarchy,
      can_view_all_drafts: input.canViewAllDrafts,
      can_approve_ideas: input.canApproveIdeas,
      can_approve_scripts: input.canApproveScripts,
      can_approve_posts: input.canApprovePosts,
      can_merge_branches: input.canMergeBranches,
      can_delete_any_branch: input.canDeleteAnyBranch,
      can_direct_edit_main: input.canDirectEditMain,
      updated_at: new Date().toISOString(),
    };

    if (input.roleId) {
      const { data, error } = await supabase
        .from('organization_roles')
        .update(payload)
        .eq('id', input.roleId)
        .eq('organization_id', input.organizationId)
        .select('*')
        .single();
      if (error) return { ok: false, error: error.message };
      revalidatePath('/labdiv');
      revalidatePath('/admin');
      return { ok: true, role: data as OrganizationRole };
    }

    const rawSlug = (input.slug || cleanName)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

    const { data, error } = await supabase
      .from('organization_roles')
      .insert({
        ...payload,
        slug: rawSlug || `role_${Date.now()}`,
      })
      .select('*')
      .single();

    if (error) return { ok: false, error: error.message };
    revalidatePath('/labdiv');
    revalidatePath('/admin');
    return { ok: true, role: data as OrganizationRole };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar cargo.' };
  }
}

export async function deleteOrganizationRoleAction(
  organizationId: string,
  roleId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, organizationId);
    if (!ctx.ok) return { ok: false, error: ctx.error };
    if (!ctx.canManage) return { ok: false, error: 'Sem permissão para excluir cargos.' };

    const { data: role } = await supabase
      .from('organization_roles')
      .select('id, slug, hierarchy_level')
      .eq('id', roleId)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (!role) return { ok: false, error: 'Cargo não encontrado.' };
    if (role.slug === 'director' || role.slug === 'member') {
      return { ok: false, error: 'Cargos estruturais padrão (director/member) não podem ser excluídos.' };
    }

    const { error } = await supabase
      .from('organization_roles')
      .delete()
      .eq('id', roleId)
      .eq('organization_id', organizationId);

    if (error) return { ok: false, error: error.message };
    revalidatePath('/labdiv');
    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao excluir cargo.' };
  }
}

export async function assignMemberHierarchyAction(input: {
  organizationId: string;
  memberId: string;
  roleId?: string | null;
  subteamId?: string | null;
  customTitle?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, input.organizationId);
    if (!ctx.ok) return { ok: false, error: ctx.error };
    if (!ctx.canManage) {
      return { ok: false, error: 'Sem permissão para atribuir cargos e subequipes.' };
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (input.roleId !== undefined) patch.role_id = input.roleId || null;
    if (input.subteamId !== undefined) patch.subteam_id = input.subteamId || null;
    if (input.customTitle !== undefined) patch.custom_title = input.customTitle?.trim() || null;

    const { error } = await supabase
      .from('organization_members')
      .update(patch)
      .eq('id', input.memberId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, error: error.message };

    // Se o membro mudou de subequipe (ou foi movido para Geral), limpar lead_member_id de subequipes anteriores
    if (input.subteamId !== undefined) {
      let leadCleanup = supabase
        .from('organization_subteams')
        .update({ lead_member_id: null })
        .eq('organization_id', input.organizationId)
        .eq('lead_member_id', input.memberId);
      if (input.subteamId) {
        leadCleanup = leadCleanup.neq('id', input.subteamId);
      }
      await leadCleanup;
    }

    revalidatePath('/labdiv');
    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar membro.' };
  }
}

export async function removeOrganizationMemberAction(input: {
  organizationId: string;
  memberId: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, input.organizationId);
    if (!ctx.ok) return { ok: false, error: ctx.error };
    if (!ctx.canManage) {
      return { ok: false, error: 'Sem permissão para remover membros da organização.' };
    }

    const { data: target } = await supabase
      .from('organization_members')
      .select('id, user_id')
      .eq('id', input.memberId)
      .eq('organization_id', input.organizationId)
      .maybeSingle();

    if (!target) return { ok: false, error: 'Membro não encontrado.' };
    if (target.user_id && ctx.org.owner_user_id && target.user_id === ctx.org.owner_user_id) {
      return { ok: false, error: 'Não é possível remover o responsável máximo (Owner) da organização.' };
    }

    await supabase
      .from('organization_subteams')
      .update({ lead_member_id: null })
      .eq('organization_id', input.organizationId)
      .eq('lead_member_id', input.memberId);

    const { error } = await supabase
      .from('organization_members')
      .delete()
      .eq('id', input.memberId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, error: error.message };
    revalidatePath('/labdiv');
    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao remover membro.' };
  }
}

export async function setSubteamLeadAction(input: {
  organizationId: string;
  subteamId: string;
  leadMemberId: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, input.organizationId);
    if (!ctx.ok) return { ok: false, error: ctx.error };
    if (!ctx.canManage) {
      return { ok: false, error: 'Sem permissão para definir líder de subequipe.' };
    }

    const { error } = await supabase
      .from('organization_subteams')
      .update({ lead_member_id: input.leadMemberId || null })
      .eq('id', input.subteamId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, error: error.message };
    revalidatePath('/labdiv');
    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar subequipe.' };
  }
}

export async function updateOrgIdeaGatePolicyAction(input: {
  organizationId: string;
  requireIdeaApproval: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, input.organizationId);
    if (!ctx.ok) return { ok: false, error: ctx.error };
    if (!ctx.canManage) return { ok: false, error: 'Sem permissão para alterar política da organização.' };

    const { error } = await supabase
      .from('organizations')
      .update({
        require_idea_approval: input.requireIdeaApproval,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.organizationId);

    if (error) return { ok: false, error: error.message };
    revalidatePath('/labdiv');
    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar política.' };
  }
}

export async function transferOrganizationOwnershipAction(input: {
  organizationId: string;
  newOwnerMemberId: string;
  reason?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { error } = await supabase.rpc('transfer_organization_ownership', {
      p_org_id: input.organizationId,
      p_new_owner_member_id: input.newOwnerMemberId,
      p_reason: input.reason?.trim() || null,
    });

    if (error) return { ok: false, error: error.message };
    revalidatePath('/labdiv');
    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao transferir titularidade.',
    };
  }
}

export async function transferSubteamAssetsAndDeleteAction(input: {
  organizationId: string;
  sourceSubteamId: string;
  targetSubteamId?: string | null;
  targetFolderPath?: string | null;
}): Promise<{ ok: boolean; error?: string; result?: SubteamTransferDeleteResult }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.sourceSubteamId)) {
      return { ok: false, error: 'Identificadores da organização ou subequipe inválidos.' };
    }

    const cleanTargetSubteamId = input.targetSubteamId?.trim() || null;
    const rawTargetFolder = (input.targetFolderPath || '')
      .trim()
      .replace(/^\/+|\/+$/g, '');
    const cleanTargetFolderPath = rawTargetFolder || null;

    if (!cleanTargetSubteamId && !cleanTargetFolderPath) {
      return {
        ok: false,
        error:
          'Selecione obrigatoriamente uma subequipe ativa ou uma pasta da organização para transferir os arquivos e tarefas.',
      };
    }

    if (cleanTargetSubteamId) {
      if (!isUuid(cleanTargetSubteamId)) {
        return { ok: false, error: 'Subequipe de destino inválida.' };
      }
      if (cleanTargetSubteamId === input.sourceSubteamId) {
        return {
          ok: false,
          error: 'A subequipe de destino deve ser diferente da subequipe a ser excluída.',
        };
      }
    }

    if (cleanTargetFolderPath) {
      if (cleanTargetFolderPath.includes('..') || cleanTargetFolderPath.includes('\0')) {
        return { ok: false, error: 'Caminho de pasta de destino inválido.' };
      }
      const sourcePrefix = `Equipes/${input.sourceSubteamId}`;
      if (
        cleanTargetFolderPath.toLowerCase() === sourcePrefix.toLowerCase() ||
        cleanTargetFolderPath.toLowerCase().startsWith(`${sourcePrefix.toLowerCase()}/`)
      ) {
        return {
          ok: false,
          error: 'Escolha uma pasta de destino fora da subequipe que será excluída.',
        };
      }
    }

    const supabase = await createClient();
    const ctx = await resolveHierarchyCallerContext(supabase, input.organizationId);
    if (!ctx.ok) return { ok: false, error: ctx.error };
    if (!ctx.canManage) {
      return {
        ok: false,
        error: 'Apenas administradores da organização podem transferir e excluir subequipes.',
      };
    }

    const { data, error } = await supabase.rpc('transfer_subteam_assets_and_delete', {
      p_organization_id: input.organizationId,
      p_source_subteam_id: input.sourceSubteamId,
      p_target_subteam_id: cleanTargetSubteamId,
      p_target_folder_path: cleanTargetFolderPath,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    revalidatePath('/organizacoes');

    return {
      ok: true,
      result: data as SubteamTransferDeleteResult,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Erro inesperado ao transferir arquivos e excluir subequipe.',
    };
  }
}

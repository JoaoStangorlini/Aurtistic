// Este programa é um software livre (Licença AGPLv3)
'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/utils/supabase/server';
import { isUuid } from '@/lib/validators';
import {
  ALL_BUILTIN_METHODOLOGY_DIMENSIONS,
  slugifyMethodologyDimensionKey,
  validateMethodologyDimensionKey,
} from '@/lib/studio/methodology-schema';
import type { Organization } from '@/types/organizations';
import type { StudioMethodologyDimensionRow } from '@/types/studio-projects';
import {
  transferSubteamAssetsAndDeleteAction,
  type SubteamTransferDeleteResult,
} from '@/app/(dashboard)/organizacoes/hierarchy-actions';

export type { SubteamTransferDeleteResult };
export { transferSubteamAssetsAndDeleteAction };

export interface AdminPanelAccessSummary {
  hasAccess: boolean;
  isGlobalAdmin: boolean;
  adminOrgCount: number;
}

export interface AdminMethodologyDimensionItem extends StudioMethodologyDimensionRow {
  organization_name?: string | null;
  created_by_name?: string | null;
  org_reviewed_by_name?: string | null;
  global_reviewed_by_name?: string | null;
}

export interface PlatformAdminEntry {
  role: 'global_admin' | 'super_admin';
  display_name: string;
  email: string | null;
  notes: string | null;
  created_at: string;
}

export interface AdminPanelBootstrapData {
  ok: boolean;
  status?: number;
  error?: string;
  isGlobalAdmin: boolean;
  organizations: Organization[];
  activeOrganizationId: string | null;
  orgDimensions: AdminMethodologyDimensionItem[];
  globalDimensions: AdminMethodologyDimensionItem[];
  globalCurationQueue: AdminMethodologyDimensionItem[];
  platformAdmins: PlatformAdminEntry[];
}

async function isPlatformGlobalAdminServer(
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

async function resolveManageableOrgIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
): Promise<Set<string>> {
  const manageable = new Set<string>();

  const [ownedRes, memberRes] = await Promise.all([
    supabase
      .from('organizations')
      .select('id')
      .eq('owner_user_id', userId)
      .is('archived_at', null),
    supabase
      .from('organization_members')
      .select('organization_id, org_role, role_id')
      .eq('user_id', userId),
  ]);

  if (Array.isArray(ownedRes.data)) {
    for (const row of ownedRes.data) {
      if (row?.id) manageable.add(String(row.id));
    }
  }

  const memberRows = Array.isArray(memberRes.data) ? memberRes.data : [];
  const candidateRoleIds: string[] = [];

  for (const m of memberRows) {
    if (!m?.organization_id) continue;
    if (m.org_role === 'admin') {
      manageable.add(String(m.organization_id));
    } else if (m.role_id) {
      candidateRoleIds.push(String(m.role_id));
    }
  }

  if (candidateRoleIds.length > 0) {
    const { data: rolesData } = await supabase
      .from('organization_roles')
      .select('id, organization_id, can_manage_hierarchy, hierarchy_level')
      .in('id', candidateRoleIds);

    if (Array.isArray(rolesData)) {
      for (const r of rolesData) {
        if (
          r?.organization_id &&
          (Boolean(r.can_manage_hierarchy) || Number(r.hierarchy_level || 0) >= 100)
        ) {
          manageable.add(String(r.organization_id));
        }
      }
    }
  }

  return manageable;
}

async function assertCanManageOrg(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  organizationId: string
): Promise<{ allowed: boolean; isGlobalAdmin: boolean }> {
  const isGlobalAdmin = await isPlatformGlobalAdminServer(supabase);
  if (isGlobalAdmin) return { allowed: true, isGlobalAdmin: true };
  const manageable = await resolveManageableOrgIds(supabase, userId);
  return { allowed: manageable.has(organizationId), isGlobalAdmin: false };
}

async function resolveReadableNames(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userIds: Array<string | null | undefined>,
  organizationId?: string | null
): Promise<Map<string, { name: string; email: string | null }>> {
  const uniqueIds = Array.from(
    new Set(userIds.filter((id): id is string => Boolean(id && isUuid(id))))
  );
  const nameMap = new Map<string, { name: string; email: string | null }>();
  if (uniqueIds.length === 0) return nameMap;

  try {
    const { data: profiles } = await supabase
      .from('user_profiles')
      .select('id, display_name, email')
      .in('id', uniqueIds);

    if (Array.isArray(profiles)) {
      for (const p of profiles) {
        if (!p?.id) continue;
        const cleanName =
          (typeof p.display_name === 'string' && p.display_name.trim()) ||
          (typeof p.email === 'string' && p.email.split('@')[0]) ||
          'Membro da equipe';
        nameMap.set(String(p.id), {
          name: cleanName,
          email: typeof p.email === 'string' ? p.email : null,
        });
      }
    }
  } catch {
    // fallback silencioso
  }

  const missingIds = uniqueIds.filter((id) => !nameMap.has(id));
  if (missingIds.length > 0) {
    try {
      let query = supabase
        .from('organization_members')
        .select('user_id, full_name, email')
        .in('user_id', missingIds);
      if (organizationId && isUuid(organizationId)) {
        query = query.eq('organization_id', organizationId);
      }
      const { data: memberRows } = await query;
      if (Array.isArray(memberRows)) {
        for (const m of memberRows) {
          if (!m?.user_id || nameMap.has(String(m.user_id))) continue;
          const cleanName =
            (typeof m.full_name === 'string' && m.full_name.trim()) ||
            (typeof m.email === 'string' && m.email.split('@')[0]) ||
            'Membro da equipe';
          nameMap.set(String(m.user_id), {
            name: cleanName,
            email: typeof m.email === 'string' ? m.email : null,
          });
        }
      }
    } catch {
      // fallback silencioso
    }
  }

  return nameMap;
}

function enrichDimensionRows(
  rows: StudioMethodologyDimensionRow[],
  nameMap: Map<string, { name: string; email: string | null }>,
  orgNameMap: Map<string, string>
): AdminMethodologyDimensionItem[] {
  return rows.map((row) => ({
    ...row,
    organization_name: row.organization_id ? orgNameMap.get(row.organization_id) || 'Organização' : null,
    created_by_name: row.created_by ? nameMap.get(row.created_by)?.name || 'Membro da equipe' : null,
    org_reviewed_by_name: row.org_reviewed_by
      ? nameMap.get(row.org_reviewed_by)?.name || 'Administração da organização'
      : null,
    global_reviewed_by_name: row.global_reviewed_by
      ? nameMap.get(row.global_reviewed_by)?.name || 'Curadoria global'
      : null,
  }));
}

export async function getAdminPanelAccessAction(): Promise<AdminPanelAccessSummary> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { hasAccess: false, isGlobalAdmin: false, adminOrgCount: 0 };
    }

    const [isGlobalAdmin, manageableOrgs] = await Promise.all([
      isPlatformGlobalAdminServer(supabase),
      resolveManageableOrgIds(supabase, user.id),
    ]);

    return {
      hasAccess: isGlobalAdmin || manageableOrgs.size > 0,
      isGlobalAdmin,
      adminOrgCount: manageableOrgs.size,
    };
  } catch {
    return { hasAccess: false, isGlobalAdmin: false, adminOrgCount: 0 };
  }
}

export async function getAdminPanelBootstrapAction(
  selectedOrgId?: string
): Promise<AdminPanelBootstrapData> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return {
        ok: false,
        status: 401,
        error: 'Autenticação necessária.',
        isGlobalAdmin: false,
        organizations: [],
        activeOrganizationId: null,
        orgDimensions: [],
        globalDimensions: [],
        globalCurationQueue: [],
        platformAdmins: [],
      };
    }

    const [isGlobalAdmin, manageableOrgs] = await Promise.all([
      isPlatformGlobalAdminServer(supabase),
      resolveManageableOrgIds(supabase, user.id),
    ]);

    if (!isGlobalAdmin && manageableOrgs.size === 0) {
      return {
        ok: false,
        status: 403,
        error: 'Acesso restrito a administradores de organização ou administradores globais da plataforma.',
        isGlobalAdmin: false,
        organizations: [],
        activeOrganizationId: null,
        orgDimensions: [],
        globalDimensions: [],
        globalCurationQueue: [],
        platformAdmins: [],
      };
    }

    let orgs: Organization[] = [];
    if (isGlobalAdmin) {
      const { data: allOrgs } = await supabase
        .from('organizations')
        .select('*')
        .order('name', { ascending: true });
      orgs = (allOrgs || []) as Organization[];
    } else {
      const orgIds = Array.from(manageableOrgs);
      if (orgIds.length > 0) {
        const { data: myOrgs } = await supabase
          .from('organizations')
          .select('*')
          .in('id', orgIds)
          .order('name', { ascending: true });
        orgs = (myOrgs || []) as Organization[];
      }
    }

    const activeOrg =
      (selectedOrgId &&
        orgs.find((o) => o.id === selectedOrgId || o.slug === selectedOrgId)) ||
      orgs[0] ||
      null;
    const activeOrganizationId = activeOrg?.id || null;

    const orgNameMap = new Map<string, string>(orgs.map((o) => [o.id, o.name]));

    let rawOrgDims: StudioMethodologyDimensionRow[] = [];
    if (activeOrganizationId) {
      const { data: dimRows } = await supabase
        .from('studio_methodology_dimensions')
        .select('*')
        .eq('organization_id', activeOrganizationId)
        .order('created_at', { ascending: false });
      rawOrgDims = (dimRows || []) as StudioMethodologyDimensionRow[];
    }

    let rawGlobalDims: StudioMethodologyDimensionRow[] = [];
    let rawGlobalQueue: StudioMethodologyDimensionRow[] = [];
    let rawAdminRows: Array<{
      user_id: string;
      role: 'global_admin' | 'super_admin';
      notes: string | null;
      created_at: string;
    }> = [];

    if (isGlobalAdmin) {
      const [globalDimsRes, queueRes, adminsRes] = await Promise.all([
        supabase
          .from('studio_methodology_dimensions')
          .select('*')
          .is('organization_id', null)
          .order('display_order', { ascending: true })
          .order('created_at', { ascending: false }),
        supabase
          .from('studio_methodology_dimensions')
          .select('*')
          .not('organization_id', 'is', null)
          .order('updated_at', { ascending: false }),
        supabase
          .from('app_platform_admins')
          .select('user_id, role, notes, created_at')
          .order('created_at', { ascending: true }),
      ]);

      rawGlobalDims = (globalDimsRes.data || []) as StudioMethodologyDimensionRow[];
      rawGlobalQueue = (queueRes.data || []) as StudioMethodologyDimensionRow[];
      rawAdminRows = (adminsRes.data || []) as typeof rawAdminRows;
    }

    const userIdsToResolve: Array<string | null | undefined> = [];
    for (const row of [...rawOrgDims, ...rawGlobalDims, ...rawGlobalQueue]) {
      userIdsToResolve.push(row.created_by, row.org_reviewed_by, row.global_reviewed_by);
    }
    for (const adm of rawAdminRows) {
      userIdsToResolve.push(adm.user_id);
    }

    const nameMap = await resolveReadableNames(supabase, userIdsToResolve, activeOrganizationId);

    const platformAdmins: PlatformAdminEntry[] = rawAdminRows.map((adm) => {
      const resolved = nameMap.get(adm.user_id);
      return {
        role: adm.role,
        display_name: resolved?.name || 'Administrador Global',
        email: resolved?.email || null,
        notes: adm.notes || null,
        created_at: adm.created_at,
      };
    });

    return {
      ok: true,
      isGlobalAdmin,
      organizations: orgs,
      activeOrganizationId,
      orgDimensions: enrichDimensionRows(rawOrgDims, nameMap, orgNameMap),
      globalDimensions: enrichDimensionRows(rawGlobalDims, nameMap, orgNameMap),
      globalCurationQueue: enrichDimensionRows(rawGlobalQueue, nameMap, orgNameMap),
      platformAdmins,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao carregar Painel Administrativo.',
      isGlobalAdmin: false,
      organizations: [],
      activeOrganizationId: null,
      orgDimensions: [],
      globalDimensions: [],
      globalCurationQueue: [],
      platformAdmins: [],
    };
  }
}

export async function getAdminOrgDimensionsAction(
  organizationId: string
): Promise<{ ok: boolean; error?: string; dimensions: AdminMethodologyDimensionItem[] }> {
  try {
    if (!isUuid(organizationId)) {
      return { ok: false, error: 'Organização inválida.', dimensions: [] };
    }
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.', dimensions: [] };

    const access = await assertCanManageOrg(supabase, user.id, organizationId);
    if (!access.allowed) {
      return { ok: false, error: 'Sem permissão nesta organização.', dimensions: [] };
    }

    const [orgRes, dimsRes] = await Promise.all([
      supabase.from('organizations').select('id, name').eq('id', organizationId).maybeSingle(),
      supabase
        .from('studio_methodology_dimensions')
        .select('*')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false }),
    ]);

    if (dimsRes.error) {
      return { ok: false, error: dimsRes.error.message, dimensions: [] };
    }

    const rows = (dimsRes.data || []) as StudioMethodologyDimensionRow[];
    const ids = rows.flatMap((r) => [r.created_by, r.org_reviewed_by, r.global_reviewed_by]);
    const nameMap = await resolveReadableNames(supabase, ids, organizationId);
    const orgNameMap = new Map<string, string>();
    if (orgRes.data?.id) orgNameMap.set(String(orgRes.data.id), String(orgRes.data.name || 'Organização'));

    return {
      ok: true,
      dimensions: enrichDimensionRows(rows, nameMap, orgNameMap),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao buscar dimensões da organização.',
      dimensions: [],
    };
  }
}

export async function createOrgMethodologyDimensionAction(input: {
  organizationId: string;
  label: string;
  dimensionKey?: string;
  description?: string;
  promptQuestion?: string;
  placeholder?: string;
  approveImmediately?: boolean;
}): Promise<{ ok: boolean; error?: string; dimension?: AdminMethodologyDimensionItem }> {
  try {
    if (!isUuid(input.organizationId)) {
      return { ok: false, error: 'Organização inválida.' };
    }
    const cleanLabel = input.label.trim();
    if (!cleanLabel) {
      return { ok: false, error: 'Informe o nome da dimensão.' };
    }

    const derivedKey =
      input.dimensionKey && validateMethodologyDimensionKey(input.dimensionKey)
        ? input.dimensionKey.trim().toLowerCase()
        : slugifyMethodologyDimensionKey(cleanLabel);

    if (!validateMethodologyDimensionKey(derivedKey)) {
      return { ok: false, error: 'Chave da dimensão inválida.' };
    }

    if (ALL_BUILTIN_METHODOLOGY_DIMENSIONS.some((d) => d.dimensionKey === derivedKey)) {
      return { ok: false, error: 'Este identificador já pertence a uma dimensão padrão.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const access = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!access.allowed) {
      return { ok: false, error: 'Sem permissão para criar dimensões nesta organização.' };
    }

    const orgStatus = input.approveImmediately === false ? 'pending' : 'approved';

    const { data, error } = await supabase
      .from('studio_methodology_dimensions')
      .insert({
        organization_id: input.organizationId,
        dimension_key: derivedKey,
        label: cleanLabel,
        description: input.description?.trim() || '',
        prompt_question: input.promptQuestion?.trim() || '',
        placeholder: input.placeholder?.trim() || '',
        tier: 'custom',
        display_order: 100,
        is_active: true,
        org_approval_status: orgStatus,
        global_approval_status: 'none',
        created_by: user.id,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return { ok: false, error: 'Já existe uma dimensão com essa chave nesta organização.' };
      }
      return { ok: false, error: error.message };
    }

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    return {
      ok: true,
      dimension: data as AdminMethodologyDimensionItem,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao criar dimensão organizacional.',
    };
  }
}

export async function reviewOrgMethodologyDimensionAction(input: {
  organizationId: string;
  dimensionId: string;
  decision: 'approved' | 'rejected';
  notes?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.dimensionId)) {
      return { ok: false, error: 'Identificadores inválidos.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const access = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!access.allowed) {
      return { ok: false, error: 'Apenas administradores da organização podem revisar dimensões.' };
    }

    // Atualiza exclusivamente org_approval_status e org_review_notes (nunca afeta global_approval_status)
    const updatePayload: Record<string, unknown> = {
      org_approval_status: input.decision,
      org_review_notes: input.notes?.trim() || null,
    };
    if (input.decision === 'approved') {
      updatePayload.is_active = true;
    }

    const { error } = await supabase
      .from('studio_methodology_dimensions')
      .update(updatePayload)
      .eq('id', input.dimensionId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, error: error.message };

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao revisar dimensão na organização.',
    };
  }
}

export async function requestGlobalPromotionAction(input: {
  organizationId: string;
  dimensionId: string;
  cancel?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.dimensionId)) {
      return { ok: false, error: 'Identificadores inválidos.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const access = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!access.allowed) {
      return { ok: false, error: 'Sem permissão para solicitar promoção global.' };
    }

    const { data: dim } = await supabase
      .from('studio_methodology_dimensions')
      .select('id, organization_id, org_approval_status, global_approval_status')
      .eq('id', input.dimensionId)
      .eq('organization_id', input.organizationId)
      .maybeSingle();

    if (!dim) {
      return { ok: false, error: 'Dimensão organizacional não encontrada.' };
    }

    if (!input.cancel && dim.org_approval_status !== 'approved') {
      return {
        ok: false,
        error: 'Aprove a dimensão na organização antes de solicitar promoção para padrão global.',
      };
    }

    const nextStatus = input.cancel ? 'none' : 'requested';
    const { error } = await supabase
      .from('studio_methodology_dimensions')
      .update({ global_approval_status: nextStatus })
      .eq('id', input.dimensionId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, error: error.message };

    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao atualizar solicitação global.',
    };
  }
}

export async function toggleOrgMethodologyDimensionActiveAction(input: {
  organizationId: string;
  dimensionId: string;
  isActive: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.dimensionId)) {
      return { ok: false, error: 'Identificadores inválidos.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const access = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!access.allowed) {
      return { ok: false, error: 'Sem permissão para alterar dimensão desta organização.' };
    }

    const { error } = await supabase
      .from('studio_methodology_dimensions')
      .update({ is_active: input.isActive })
      .eq('id', input.dimensionId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, error: error.message };

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao alternar status da dimensão.',
    };
  }
}

export async function promoteDimensionToGlobalAction(input: {
  sourceDimensionId: string;
  notes?: string;
  tier?: 'essential' | 'recommended' | 'custom';
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    if (!isUuid(input.sourceDimensionId)) {
      return { ok: false, status: 400, error: 'Dimensão inválida.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const isGlobalAdmin = await isPlatformGlobalAdminServer(supabase);
    if (!isGlobalAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'Apenas administradores globais da plataforma podem promover dimensões ao padrão global.',
      };
    }

    const { data: source, error: srcErr } = await supabase
      .from('studio_methodology_dimensions')
      .select('*')
      .eq('id', input.sourceDimensionId)
      .maybeSingle();

    if (srcErr || !source) {
      return { ok: false, status: 404, error: srcErr?.message || 'Dimensão não encontrada.' };
    }

    const cleanNotes = input.notes?.trim() || null;

    if (source.organization_id === null) {
      const { error: updErr } = await supabase
        .from('studio_methodology_dimensions')
        .update({
          global_approval_status: 'approved',
          global_review_notes: cleanNotes,
          is_active: true,
          ...(input.tier ? { tier: input.tier } : {}),
        })
        .eq('id', source.id);

      if (updErr) return { ok: false, status: 400, error: updErr.message };

      revalidatePath('/admin');
      revalidatePath('/labdiv');
      return { ok: true };
    }

    // 1. Atualiza global_approval_status na linha da organização sem alterar org_approval_status
    const { error: markOrgErr } = await supabase
      .from('studio_methodology_dimensions')
      .update({
        global_approval_status: 'approved',
        global_review_notes: cleanNotes,
      })
      .eq('id', source.id);

    if (markOrgErr) return { ok: false, status: 400, error: markOrgErr.message };

    // 2. Cria ou atualiza o registro canônico global (organization_id IS NULL)
    const { data: existingGlobal } = await supabase
      .from('studio_methodology_dimensions')
      .select('id')
      .is('organization_id', null)
      .ilike('dimension_key', String(source.dimension_key))
      .maybeSingle();

    const targetTier =
      input.tier || (source.tier === 'essential' || source.tier === 'recommended' ? source.tier : 'custom');

    if (existingGlobal?.id) {
      const { error: updGlobalErr } = await supabase
        .from('studio_methodology_dimensions')
        .update({
          label: source.label,
          description: source.description,
          prompt_question: source.prompt_question,
          placeholder: source.placeholder,
          tier: targetTier,
          is_active: true,
          org_approval_status: 'not_applicable',
          global_approval_status: 'approved',
          global_review_notes: cleanNotes,
        })
        .eq('id', existingGlobal.id);

      if (updGlobalErr) return { ok: false, status: 400, error: updGlobalErr.message };
    } else {
      const { error: insGlobalErr } = await supabase
        .from('studio_methodology_dimensions')
        .insert({
          organization_id: null,
          dimension_key: String(source.dimension_key).toLowerCase(),
          label: source.label,
          description: source.description || '',
          prompt_question: source.prompt_question || '',
          placeholder: source.placeholder || '',
          tier: targetTier,
          display_order: Number(source.display_order || 95),
          is_active: true,
          org_approval_status: 'not_applicable',
          global_approval_status: 'approved',
          global_review_notes: cleanNotes,
          created_by: source.created_by || user.id,
        });

      if (insGlobalErr) return { ok: false, status: 400, error: insGlobalErr.message };
    }

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao promover dimensão para padrão global.',
    };
  }
}

export async function reviewGlobalDimensionDecisionAction(input: {
  dimensionId: string;
  decision: 'approved' | 'rejected';
  notes?: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    if (input.decision === 'approved') {
      return promoteDimensionToGlobalAction({
        sourceDimensionId: input.dimensionId,
        notes: input.notes,
      });
    }

    if (!isUuid(input.dimensionId)) {
      return { ok: false, status: 400, error: 'Dimensão inválida.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const isGlobalAdmin = await isPlatformGlobalAdminServer(supabase);
    if (!isGlobalAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'Apenas administradores globais da plataforma podem revisar curadoria global.',
      };
    }

    const { data: dim } = await supabase
      .from('studio_methodology_dimensions')
      .select('id, organization_id')
      .eq('id', input.dimensionId)
      .maybeSingle();

    if (!dim) {
      return { ok: false, status: 404, error: 'Dimensão não encontrada.' };
    }

    // Se pertencer a uma organização, rejeita apenas global_approval_status preservando org_approval_status
    const payload: Record<string, unknown> = {
      global_approval_status: 'rejected',
      global_review_notes: input.notes?.trim() || null,
    };
    if (dim.organization_id === null) {
      payload.is_active = false;
    }

    const { error } = await supabase
      .from('studio_methodology_dimensions')
      .update(payload)
      .eq('id', input.dimensionId);

    if (error) return { ok: false, status: 400, error: error.message };

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao rejeitar dimensão globalmente.',
    };
  }
}

export async function createGlobalMethodologyDimensionAction(input: {
  label: string;
  dimensionKey?: string;
  description?: string;
  promptQuestion?: string;
  placeholder?: string;
  tier?: 'essential' | 'recommended' | 'custom';
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const isGlobalAdmin = await isPlatformGlobalAdminServer(supabase);
    if (!isGlobalAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'Apenas administradores globais podem criar dimensões no catálogo global.',
      };
    }

    const cleanLabel = input.label.trim();
    if (!cleanLabel) return { ok: false, status: 400, error: 'Informe o nome da dimensão global.' };

    const derivedKey =
      input.dimensionKey && validateMethodologyDimensionKey(input.dimensionKey)
        ? input.dimensionKey.trim().toLowerCase()
        : slugifyMethodologyDimensionKey(cleanLabel);

    if (!validateMethodologyDimensionKey(derivedKey)) {
      return { ok: false, status: 400, error: 'Identificador da dimensão inválido.' };
    }

    if (ALL_BUILTIN_METHODOLOGY_DIMENSIONS.some((d) => d.dimensionKey === derivedKey)) {
      return { ok: false, status: 400, error: 'Chave já reservada no esquema base do Studio.' };
    }

    const { error } = await supabase.from('studio_methodology_dimensions').insert({
      organization_id: null,
      dimension_key: derivedKey,
      label: cleanLabel,
      description: input.description?.trim() || '',
      prompt_question: input.promptQuestion?.trim() || '',
      placeholder: input.placeholder?.trim() || '',
      tier: input.tier || 'recommended',
      display_order: 95,
      is_active: true,
      org_approval_status: 'not_applicable',
      global_approval_status: 'approved',
      created_by: user.id,
    });

    if (error) {
      if (error.code === '23505') {
        return { ok: false, status: 409, error: 'Já existe uma dimensão global com esta chave.' };
      }
      return { ok: false, status: 400, error: error.message };
    }

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao criar dimensão global.',
    };
  }
}

export async function toggleGlobalMethodologyDimensionActiveAction(input: {
  dimensionId: string;
  isActive: boolean;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    if (!isUuid(input.dimensionId)) {
      return { ok: false, status: 400, error: 'Dimensão inválida.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const isGlobalAdmin = await isPlatformGlobalAdminServer(supabase);
    if (!isGlobalAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'Apenas administradores globais podem alterar o catálogo global.',
      };
    }

    const { error } = await supabase
      .from('studio_methodology_dimensions')
      .update({ is_active: input.isActive })
      .eq('id', input.dimensionId)
      .is('organization_id', null);

    if (error) return { ok: false, status: 400, error: error.message };

    revalidatePath('/admin');
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao atualizar dimensão global.',
    };
  }
}

// ============================================================================
// Wave C — Visualizador de Projetos para Admin da Org
// ============================================================================

export type AdminStudioProjectPhase =
  | 'sugestao'
  | 'elaboracao'
  | 'criacao'
  | 'revisao'
  | 'aprovado'
  | 'arquivado';

const VALID_STUDIO_PHASES: ReadonlySet<AdminStudioProjectPhase> = new Set([
  'sugestao',
  'elaboracao',
  'criacao',
  'revisao',
  'aprovado',
  'arquivado',
]);

export interface AdminOrgMemberOption {
  id: string;
  user_id: string | null;
  full_name: string;
  email: string | null;
  org_role: string | null;
}

export interface AdminStudioProjectComment {
  id: string;
  project_id: string;
  author_user_id: string | null;
  author_name: string;
  content: string;
  created_at: string;
}

export interface AdminStudioProjectItem {
  id: string;
  organization_id: string;
  title: string;
  summary: string | null;
  project_type: string;
  phase: AdminStudioProjectPhase;
  owner_member_id: string | null;
  owner_name: string | null;
  created_at: string;
  updated_at: string;
  comments: AdminStudioProjectComment[];
}

export async function listOrgProjectsForAdmin(organizationId: string): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  projects?: AdminStudioProjectItem[];
  members?: AdminOrgMemberOption[];
}> {
  try {
    if (!isUuid(organizationId)) {
      return { ok: false, status: 400, error: 'Organização inválida.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const auth = await assertCanManageOrg(supabase, user.id, organizationId);
    if (!auth.allowed) {
      return { ok: false, status: 403, error: 'Sem permissão para gerenciar esta organização.' };
    }

    const [projectsRes, membersRes] = await Promise.all([
      supabase
        .from('studio_projects')
        .select('id, organization_id, title, summary, project_type, phase, owner_member_id, created_at, updated_at')
        .eq('organization_id', organizationId)
        .order('updated_at', { ascending: false }),
      supabase
        .from('organization_members')
        .select('id, user_id, org_role, display_name, email')
        .eq('organization_id', organizationId)
        .eq('is_placeholder', false)
        .order('created_at', { ascending: true }),
    ]);

    if (projectsRes.error) {
      return { ok: false, status: 400, error: projectsRes.error.message };
    }

    const rawProjects = Array.isArray(projectsRes.data) ? projectsRes.data : [];
    const rawMembers = Array.isArray(membersRes.data) ? membersRes.data : [];

    const projectIds = rawProjects.map((p) => String(p.id));
    let rawComments: Array<{
      id: string;
      project_id: string;
      author_user_id: string | null;
      content: string;
      created_at: string;
    }> = [];

    if (projectIds.length > 0) {
      const commentsRes = await supabase
        .from('studio_project_comments')
        .select('id, project_id, author_user_id, content, created_at')
        .in('project_id', projectIds)
        .order('created_at', { ascending: false });

      if (!commentsRes.error && Array.isArray(commentsRes.data)) {
        rawComments = commentsRes.data as typeof rawComments;
      }
    }

    const userIdsToResolve = [
      ...rawMembers.map((m) => (m.user_id ? String(m.user_id) : null)),
      ...rawComments.map((c) => (c.author_user_id ? String(c.author_user_id) : null)),
    ];
    const nameMap = await resolveReadableNames(supabase, userIdsToResolve, organizationId);

    const members: AdminOrgMemberOption[] = rawMembers.map((m) => {
      const uid = m.user_id ? String(m.user_id) : null;
      const resolved = uid ? nameMap.get(uid) : undefined;
      return {
        id: String(m.id),
        user_id: uid,
        full_name:
          (typeof m.display_name === 'string' && m.display_name.trim()) ||
          resolved?.name ||
          (typeof m.email === 'string' && m.email.trim()) ||
          'Membro',
        email: (typeof m.email === 'string' && m.email.trim()) || resolved?.email || null,
        org_role: m.org_role ? String(m.org_role) : null,
      };
    });

    const memberById = new Map(members.map((m) => [m.id, m]));
    const commentsByProject = new Map<string, AdminStudioProjectComment[]>();
    for (const c of rawComments) {
      const pid = String(c.project_id);
      const list = commentsByProject.get(pid) ?? [];
      const uid = c.author_user_id ? String(c.author_user_id) : null;
      list.push({
        id: String(c.id),
        project_id: pid,
        author_user_id: uid,
        author_name: (uid ? nameMap.get(uid)?.name : null) || 'Administrador',
        content: String(c.content ?? ''),
        created_at: String(c.created_at),
      });
      commentsByProject.set(pid, list);
    }

    const projects: AdminStudioProjectItem[] = rawProjects.map((p) => {
      const ownerId = p.owner_member_id ? String(p.owner_member_id) : null;
      return {
        id: String(p.id),
        organization_id: String(p.organization_id),
        title: String(p.title ?? 'Sem título'),
        summary: p.summary ? String(p.summary) : null,
        project_type: String(p.project_type ?? 'post'),
        phase: (VALID_STUDIO_PHASES.has(p.phase as AdminStudioProjectPhase)
          ? p.phase
          : 'sugestao') as AdminStudioProjectPhase,
        owner_member_id: ownerId,
        owner_name: ownerId ? (memberById.get(ownerId)?.full_name ?? 'Membro') : null,
        created_at: String(p.created_at),
        updated_at: String(p.updated_at),
        comments: commentsByProject.get(String(p.id)) ?? [],
      };
    });

    return { ok: true, projects, members };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao listar projetos da organização.',
    };
  }
}

export async function adminSetProjectPhase(input: {
  organizationId: string;
  projectId: string;
  phase: AdminStudioProjectPhase;
  isOverride?: boolean;
  reason?: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.projectId)) {
      return { ok: false, status: 400, error: 'Identificadores inválidos.' };
    }
    if (!VALID_STUDIO_PHASES.has(input.phase)) {
      return { ok: false, status: 400, error: 'Fase de projeto inválida.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const auth = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!auth.allowed) {
      return { ok: false, status: 403, error: 'Sem permissão para alterar este projeto.' };
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('studio_projects')
      .select('id, phase')
      .eq('id', input.projectId)
      .eq('organization_id', input.organizationId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return { ok: false, status: 404, error: 'Projeto não encontrado na organização.' };
    }

    const updatePayload: Record<string, unknown> = {
      phase: input.phase,
      updated_at: new Date().toISOString(),
    };
    if (input.phase === 'arquivado' && existing.phase !== 'arquivado') {
      updatePayload.archived_from_phase = existing.phase;
    }
    if (input.phase === 'aprovado') {
      updatePayload.final_approved_at = new Date().toISOString();
      updatePayload.final_approved_by = user.id;
    }

    const { error: updateErr } = await supabase
      .from('studio_projects')
      .update(updatePayload)
      .eq('id', input.projectId)
      .eq('organization_id', input.organizationId);

    if (updateErr) {
      return { ok: false, status: 400, error: updateErr.message };
    }

    if (input.isOverride) {
      const cleanReason = (input.reason ?? '').trim();
      const auditContent = cleanReason
        ? `[admin_override] Fase alterada de "${existing.phase}" para "${input.phase}". Motivo: ${cleanReason}`
        : `[admin_override] Fase alterada de "${existing.phase}" para "${input.phase}".`;

      await supabase.from('studio_project_comments').insert({
        project_id: input.projectId,
        author_user_id: user.id,
        content: auditContent,
      });
    }

    revalidatePath('/admin');
    revalidatePath('/organizacoes');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao alterar fase do projeto.',
    };
  }
}

export async function adminSetProjectOwner(input: {
  organizationId: string;
  projectId: string;
  ownerMemberId: string | null;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.projectId)) {
      return { ok: false, status: 400, error: 'Identificadores inválidos.' };
    }
    if (input.ownerMemberId !== null && !isUuid(input.ownerMemberId)) {
      return { ok: false, status: 400, error: 'Responsável inválido.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const auth = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!auth.allowed) {
      return { ok: false, status: 403, error: 'Sem permissão para alterar este projeto.' };
    }

    if (input.ownerMemberId) {
      const { data: member } = await supabase
        .from('organization_members')
        .select('id')
        .eq('id', input.ownerMemberId)
        .eq('organization_id', input.organizationId)
        .maybeSingle();

      if (!member) {
        return { ok: false, status: 400, error: 'Membro não pertence a esta organização.' };
      }
    }

    const { error } = await supabase
      .from('studio_projects')
      .update({
        owner_member_id: input.ownerMemberId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.projectId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, status: 400, error: error.message };

    revalidatePath('/admin');
    revalidatePath('/organizacoes');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao atualizar responsável do projeto.',
    };
  }
}

export async function adminDeleteProject(input: {
  organizationId: string;
  projectId: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.projectId)) {
      return { ok: false, status: 400, error: 'Identificadores inválidos.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const auth = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!auth.allowed) {
      return { ok: false, status: 403, error: 'Sem permissão para excluir este projeto.' };
    }

    const { error } = await supabase
      .from('studio_projects')
      .delete()
      .eq('id', input.projectId)
      .eq('organization_id', input.organizationId);

    if (error) return { ok: false, status: 400, error: error.message };

    revalidatePath('/admin');
    revalidatePath('/organizacoes');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao excluir projeto.',
    };
  }
}

export async function adminCommentOnProject(input: {
  organizationId: string;
  projectId: string;
  content: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    if (!isUuid(input.organizationId) || !isUuid(input.projectId)) {
      return { ok: false, status: 400, error: 'Identificadores inválidos.' };
    }
    const cleanContent = input.content.trim();
    if (!cleanContent) {
      return { ok: false, status: 400, error: 'O comentário não pode estar vazio.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const auth = await assertCanManageOrg(supabase, user.id, input.organizationId);
    if (!auth.allowed) {
      return { ok: false, status: 403, error: 'Sem permissão para comentar neste projeto.' };
    }

    const { data: project } = await supabase
      .from('studio_projects')
      .select('id')
      .eq('id', input.projectId)
      .eq('organization_id', input.organizationId)
      .maybeSingle();

    if (!project) {
      return { ok: false, status: 404, error: 'Projeto não encontrado na organização.' };
    }

    const { error } = await supabase.from('studio_project_comments').insert({
      project_id: input.projectId,
      author_user_id: user.id,
      content: cleanContent,
    });

    if (error) return { ok: false, status: 400, error: error.message };

    revalidatePath('/admin');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao publicar comentário.',
    };
  }
}

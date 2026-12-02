// Este programa é um software livre (Licença AGPLv3)
import type { SupabaseClient } from '@supabase/supabase-js';
import { isUuid } from '@/lib/validators';
import { PRIMARY_ADMIN_UUID, signEdgeTenantTicket } from '@/lib/edge-ticket';

export function isExcludedHubOrgSlugOrName(slug?: string | null, name?: string | null): boolean {
  const s = String(slug || '').trim().toLowerCase();
  const n = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return (
    s === 'profis' ||
    s === 'pro-fis' ||
    s === 'pro_fis' ||
    s.includes('profis') ||
    n.includes('profis') ||
    n.includes('pro-fisica')
  );
}

export interface ResolvedHubAurtisticUser {
  userId: string;
  email: string;
  fullName: string;
  emailConfirmed: boolean;
}

/**
 * Resolve o usuário real do Aurtistic a partir de um vínculo oficial do HUB
 * (`hub_user_id` em `user_private_secrets`, `user_profiles.features_config.hub_connection` ou metadados),
 * antes de recorrer à busca por e-mail (evitando colisão com contas secundárias não vinculadas).
 */
export async function resolveLinkedAurtisticUser(
  admin: SupabaseClient,
  opts: {
    aurtisticUserId?: string | null;
    hubUserId?: string | null;
    email?: string | null;
  }
): Promise<ResolvedHubAurtisticUser | null> {
  const hydrateById = async (uid: string): Promise<ResolvedHubAurtisticUser | null> => {
    if (!uid || !isUuid(uid)) return null;
    const { data } = await admin.auth.admin.getUserById(uid).catch(() => ({ data: { user: null } }));
    if (!data?.user) return null;
    return {
      userId: data.user.id,
      email: (data.user.email || opts.email || '').toLowerCase().trim(),
      fullName: String(data.user.user_metadata?.full_name || data.user.email || ''),
      emailConfirmed: Boolean(data.user.email_confirmed_at),
    };
  };

  if (opts.aurtisticUserId && isUuid(opts.aurtisticUserId)) {
    const byExplicit = await hydrateById(opts.aurtisticUserId.trim());
    if (byExplicit) return byExplicit;
  }

  const cleanHubId = String(opts.hubUserId || '').trim();
  if (cleanHubId) {
    // 1. Vínculo criptografado oficial em user_private_secrets
    try {
      const { data: secRow } = await admin
        .from('user_private_secrets')
        .select('user_id')
        .eq('hub_user_id', cleanHubId)
        .maybeSingle();
      if (secRow?.user_id) {
        const hit = await hydrateById(String(secRow.user_id));
        if (hit) return hit;
      }
    } catch {
      // Fallback caso tabela ainda não exista
    }

    // 2. Vínculo em user_profiles.features_config->hub_connection
    try {
      const { data: profRows } = await admin
        .from('user_profiles')
        .select('id')
        .filter('features_config->hub_connection->>hub_user_id', 'eq', cleanHubId)
        .limit(1);
      if (profRows && profRows[0]?.id) {
        const hit = await hydrateById(String(profRows[0].id));
        if (hit) return hit;
      }
    } catch {
      // Ignora erro de filtro JSON em esquemas antigos
    }
  }

  const targetEmail = String(opts.email || '').trim().toLowerCase();
  if (targetEmail) {
    try {
      const { data: secByEmail } = await admin
        .from('user_private_secrets')
        .select('user_id')
        .ilike('linked_email', targetEmail)
        .maybeSingle();
      if (secByEmail?.user_id) {
        const hit = await hydrateById(String(secByEmail.user_id));
        if (hit) return hit;
      }
    } catch {
      // Fallback para auth.users
    }
  }

  // 3. Fallback direto em auth.users (priorizando user_metadata.hub_user_id sobre match só de email)
  try {
    const { data: listData } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const users = listData?.users || [];
    if (cleanHubId) {
      const byMeta = users.find((u) => String(u.user_metadata?.hub_user_id || '').trim() === cleanHubId);
      if (byMeta) {
        return {
          userId: byMeta.id,
          email: (byMeta.email || targetEmail).toLowerCase().trim(),
          fullName: String(byMeta.user_metadata?.full_name || byMeta.email || ''),
          emailConfirmed: Boolean(byMeta.email_confirmed_at),
        };
      }
    }
    if (targetEmail) {
      const byEmail = users.find((u) => u.email?.toLowerCase().trim() === targetEmail);
      if (byEmail) {
        return {
          userId: byEmail.id,
          email: (byEmail.email || targetEmail).toLowerCase().trim(),
          fullName: String(byEmail.user_metadata?.full_name || byEmail.email || ''),
          emailConfirmed: Boolean(byEmail.email_confirmed_at),
        };
      }
    }
  } catch {
    // Sem usuários disponíveis
  }

  return null;
}

export interface VaultShortcutRow {
  id: string;
  userId: string;
  organizationId: string | null;
  relativePath: string;
  name: string;
  shortcutTarget: string;
  ownerUserId: string;
  targetOrgId: string | null;
  targetOrgSlug: string | null;
}

export async function listScopeVaultShortcuts(
  admin: SupabaseClient,
  opts: { scope: 'personal' | 'org'; organizationId?: string | null; orgSlug?: string | null; userId: string }
): Promise<VaultShortcutRow[]> {
  let query = admin
    .from('user_files_index')
    .select('id, user_id, organization_id, relative_path, filename, exif_data')
    .eq('mime_type', 'inode/directory+shortcut');

  if (opts.scope === 'org' && opts.organizationId) {
    query = query.eq('organization_id', opts.organizationId);
  } else {
    query = query.eq('user_id', opts.userId).is('organization_id', null);
  }

  const { data } = await query;
  const rows: VaultShortcutRow[] = [];
  for (const row of data || []) {
    const exif = (row.exif_data && typeof row.exif_data === 'object' ? row.exif_data : {}) as Record<string, unknown>;
    const cleanRel = String(row.relative_path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const scName = String(row.filename || cleanRel.split('/').pop() || '').trim();
    const scTarget = String(exif.shortcutTarget || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleanRel || !scTarget) continue;

    // Isolamento estrito: atalho do Show de Física nunca aparece em outra org
    if (opts.scope === 'org' && opts.orgSlug !== 'show-da-fisica') {
      const normName = scName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const normTarget = scTarget.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (
        normName.includes('show de fisica') ||
        normTarget.includes('show de fisica') ||
        normTarget.includes('show-da-fisica')
      ) {
        continue;
      }
    }

    rows.push({
      id: String(row.id),
      userId: String(row.user_id),
      organizationId: row.organization_id ? String(row.organization_id) : null,
      relativePath: cleanRel,
      name: scName || cleanRel,
      shortcutTarget: scTarget,
      ownerUserId: String(exif.ownerUserId || row.user_id || opts.userId),
      targetOrgId: exif.targetOrgId ? String(exif.targetOrgId) : null,
      targetOrgSlug: exif.targetOrgSlug ? String(exif.targetOrgSlug) : null,
    });
  }
  return rows;
}

export interface EdgeListPayload {
  isLocked?: boolean;
  total_used_bytes?: number;
  breadcrumbs?: Array<{ name: string; path: string }>;
  folders?: Array<{ name: string; relativePath: string; hasPin?: boolean; isLocked?: boolean; childCount?: number }>;
  files?: Array<{ name: string; relativePath: string; mimeType?: string; sizeBytes?: number; modifiedAt?: string; hasPin?: boolean }>;
  error?: string;
}

export async function fetchEdgeFolderWithShortcutFallback(opts: {
  serverUrl: string;
  cleanRelPath: string;
  shortcuts: VaultShortcutRow[];
  defaultUserId: string;
  defaultScope: 'personal' | 'org';
  defaultRole: 'admin' | 'member';
  defaultOrgId?: string;
  defaultOrgSlug?: string;
  allowedOrgSlugs: string[];
  quotaLimitBytes: number;
  usedBytes: number;
  unlockedPins: string[];
}): Promise<{
  ok: boolean;
  status: number;
  data?: EdgeListPayload;
  logicalToPhysicalPrefix?: { logical: string; physical: string };
  targetTicket: string;
  targetScopeType: 'user' | 'org';
  targetUserId: string;
  targetOrgSlug?: string;
  targetRole: 'admin' | 'member';
}> {
  const cleanRelLower = opts.cleanRelPath.toLowerCase();
  const matchedShortcut = opts.cleanRelPath
    ? opts.shortcuts.find((sc) => {
        const scLower = sc.relativePath.toLowerCase();
        return cleanRelLower === scLower || cleanRelLower.startsWith(`${scLower}/`);
      })
    : undefined;

  const targetUserId = matchedShortcut ? matchedShortcut.ownerUserId : opts.defaultUserId;
  const targetScopeType: 'user' | 'org' = matchedShortcut
    ? matchedShortcut.targetOrgSlug
      ? 'org'
      : 'user'
    : opts.defaultScope === 'org'
      ? 'org'
      : 'user';
  const targetOrgId = matchedShortcut ? matchedShortcut.targetOrgId || undefined : opts.defaultOrgId;
  const targetOrgSlug = matchedShortcut ? matchedShortcut.targetOrgSlug || undefined : opts.defaultOrgSlug;
  const targetRole: 'admin' | 'member' =
    targetUserId === PRIMARY_ADMIN_UUID || opts.defaultRole === 'admin' ? 'admin' : 'member';

  const remainder = matchedShortcut
    ? opts.cleanRelPath.slice(matchedShortcut.relativePath.length).replace(/^\/+/, '')
    : '';
  const candidateRelPaths = matchedShortcut
    ? (() => {
        const direct = [matchedShortcut.shortcutTarget, remainder].filter(Boolean).join('/');
        const list = [direct];
        if (
          targetScopeType === 'user' &&
          !direct.toLowerCase().startsWith('portfolio/') &&
          !direct.toLowerCase().startsWith('portifolio/')
        ) {
          list.push(`Portfolio/${direct}`);
        }
        return list;
      })()
    : [opts.cleanRelPath];

  const makeTargetTicket = (pins: string[]) =>
    signEdgeTenantTicket({
      userId: targetUserId,
      role: targetRole,
      purpose: 'vault',
      scopeType: targetScopeType,
      organizationId: targetOrgId,
      orgSlug: targetOrgSlug,
      allowedOrgSlugs: opts.allowedOrgSlugs,
      quotaLimitBytes: opts.quotaLimitBytes,
      usedBytes: opts.usedBytes,
      readOnly: true,
      unlockedPins: pins,
      ttlMs: 5 * 60 * 1000,
    }).ticket;

  const targetTicket = makeTargetTicket(opts.unlockedPins);

  let lastStatus = 500;
  let lastErr: EdgeListPayload | undefined;

  for (const candidateRel of candidateRelPaths) {
    const res = await fetch(
      `${opts.serverUrl}/api/tenant/list?folder=${encodeURIComponent(candidateRel)}`,
      {
        method: 'GET',
        headers: { 'x-tenant-ticket': targetTicket },
        signal: AbortSignal.timeout(10000),
      }
    );
    const json = (await res.json().catch(() => ({}))) as EdgeListPayload;
    lastStatus = res.status;
    lastErr = json;
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        data: json,
        logicalToPhysicalPrefix: matchedShortcut
          ? { logical: opts.cleanRelPath, physical: candidateRel }
          : undefined,
        targetTicket,
        targetScopeType,
        targetUserId,
        targetOrgSlug,
        targetRole,
      };
    }
    if (res.status !== 404) {
      break;
    }
  }

  return {
    ok: false,
    status: lastStatus,
    data: lastErr,
    targetTicket,
    targetScopeType,
    targetUserId,
    targetOrgSlug,
    targetRole,
  };
}

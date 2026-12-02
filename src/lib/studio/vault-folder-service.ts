// Este programa é um software livre (Licença AGPLv3)
import type { SupabaseClient } from '@supabase/supabase-js';
import { signEdgeTenantTicket } from '@/lib/edge-ticket';
import { buildTenantStreamUrl, buildTenantThumbUrl, resolveClientEdgeServerUrl } from '@/lib/edge-urls';

export interface VaultFolderEntry {
  name: string;
  path: string;
  isLocked?: boolean;
  color?: string | null;
  icon?: string | null;
  isShortcut?: boolean;
  shortcutOwner?: string;
  shortcutType?: string;
  shortcutTarget?: string;
}

export interface VaultFileEntry {
  name: string;
  path: string;
  kind: string;
  mimeType?: string;
  sizeBytes?: number;
  thumbUrl: string | null;
  streamUrl: string;
}

export type VaultListErrorCode = 'unauthorized' | 'forbidden' | 'offline' | 'not_found' | 'unknown';

export interface ListVaultFolderResult {
  ok: boolean;
  folders: VaultFolderEntry[];
  files: VaultFileEntry[];
  breadcrumbs: { name: string; path: string }[];
  error?: string;
  errorCode?: VaultListErrorCode;
  httpStatus?: number;
}

export function classifyVaultHttpError(status: number): {
  error: string;
  errorCode: VaultListErrorCode;
  httpStatus: number;
} {
  if (status === 401) {
    return {
      error: 'Sessão expirada ou não autenticada. Entre novamente para acessar o cofre.',
      errorCode: 'unauthorized',
      httpStatus: 401,
    };
  }
  if (status === 403) {
    return {
      error: 'Sem permissão para acessar esta pasta do cofre.',
      errorCode: 'forbidden',
      httpStatus: 403,
    };
  }
  if (status === 404) {
    return {
      error: 'Esta pasta não foi encontrada no cofre.',
      errorCode: 'not_found',
      httpStatus: 404,
    };
  }
  if (status === 502 || status === 503 || status === 504 || status >= 500) {
    return {
      error: `O servidor de arquivos está temporariamente indisponível (${status}). Tente novamente em instantes.`,
      errorCode: 'offline',
      httpStatus: status,
    };
  }
  return {
    error: `Não foi possível listar a pasta (código ${status}).`,
    errorCode: 'unknown',
    httpStatus: status,
  };
}

export function classifyVaultException(err: unknown): {
  error: string;
  errorCode: VaultListErrorCode;
  httpStatus: number;
} {
  const msg = err instanceof Error ? err.message : String(err || '');
  const isNetworkOrTimeout =
    (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) ||
    /fetch failed|econnrefused|enotfound|etimedout|econnreset|network|socket|timeout|aborted/i.test(msg);
  if (isNetworkOrTimeout) {
    return {
      error: 'Não foi possível conectar ao servidor de arquivos. Ele pode estar offline ou reiniciando.',
      errorCode: 'offline',
      httpStatus: 503,
    };
  }
  return {
    error: msg || 'Erro inesperado ao listar pasta.',
    errorCode: 'unknown',
    httpStatus: 500,
  };
}

export function normalizeVaultSlug(rawSlug?: string): string | undefined {
  if (!rawSlug) return undefined;
  const s = rawSlug.trim().toLowerCase().replace(/_/g, '-');
  if (s === 'showdefisica' || s === 'show-de-fisica' || s.includes('show')) return 'show-da-fisica';
  if (s === 'hackerspace' || s === 'hs') return 'hs';
  return s;
}

export function stripVaultAccents(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function splitVaultSegments(rel: string): string[] {
  return String(rel || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function escapeVaultLikePattern(val: string): string {
  return String(val || '').replace(/[\\%_]/g, (m) => `\\${m}`);
}

export function buildVaultBreadcrumbs(rootLabel: string, cleanFolder: string): { name: string; path: string }[] {
  const segs = splitVaultSegments(cleanFolder);
  return [
    { name: rootLabel, path: '' },
    ...segs.map((seg, i, arr) => ({
      name: seg,
      path: arr.slice(0, i + 1).join('/'),
    })),
  ];
}

export interface ResolvedStudioShortcutMeta {
  scRel: string;
  name: string;
  ownerUserId: string;
  targetRelPath: string;
  targetOrgSlug?: string;
  targetOrgId?: string;
  shortcutOwner: string;
  shortcutType: string;
}

export function matchShortcutBySegments(
  cleanPath: string,
  shortcuts: ResolvedStudioShortcutMeta[]
): { shortcut: ResolvedStudioShortcutMeta; subRel: string } | null {
  const pathSegs = splitVaultSegments(cleanPath);
  if (pathSegs.length === 0 || shortcuts.length === 0) return null;
  const normPathSegs = pathSegs.map(stripVaultAccents);

  const sorted = [...shortcuts].sort(
    (a, b) => splitVaultSegments(b.scRel).length - splitVaultSegments(a.scRel).length
  );

  for (const sc of sorted) {
    const scSegs = splitVaultSegments(sc.scRel).map(stripVaultAccents);
    if (scSegs.length === 0 || pathSegs.length < scSegs.length) continue;
    let matched = true;
    for (let i = 0; i < scSegs.length; i++) {
      if (normPathSegs[i] !== scSegs[i]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return {
        shortcut: sc,
        subRel: pathSegs.slice(scSegs.length).join('/'),
      };
    }
  }
  return null;
}

export async function loadOrgShortcutsForStudio(
  supabase: SupabaseClient,
  orgId?: string
): Promise<ResolvedStudioShortcutMeta[]> {
  if (!orgId) return [];
  const list: ResolvedStudioShortcutMeta[] = [];
  try {
    const { data: shortcutRows } = await supabase
      .from('user_files_index')
      .select('user_id, relative_path, filename, exif_data')
      .eq('organization_id', orgId)
      .or('mime_type.eq."inode/directory+shortcut",exif_data->>isShortcut.eq.true')
      .limit(60);

    for (const sc of shortcutRows || []) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const exif = ((sc as any).exif_data || {}) as Record<string, unknown>;
      const targetRel = splitVaultSegments(String(exif.shortcutTarget || '')).join('/');
      const ownerUserId = String(exif.ownerUserId || exif.targetUserId || sc.user_id || '');
      const targetOrgSlug = normalizeVaultSlug(
        typeof exif.targetOrgSlug === 'string' ? exif.targetOrgSlug : undefined
      );
      const targetOrgId = typeof exif.targetOrgId === 'string' && exif.targetOrgId ? exif.targetOrgId : undefined;
      const scName = String(sc.filename || splitVaultSegments(String(sc.relative_path || '')).pop() || 'Atalho');
      const scRel = splitVaultSegments(String(sc.relative_path || scName)).join('/');

      if (scRel && ((targetOrgSlug || targetOrgId) || (ownerUserId && targetRel))) {
        // Isolamento estrito: atalhos do Show de Física não vazam para o cofre do Hackerspace
        const isHsOrg = orgId === '1ab41410-0000-4000-8000-000000000003';
        const normTarget = stripVaultAccents(targetRel);
        const normScName = stripVaultAccents(scName);
        if (isHsOrg && (normTarget.includes('show de fisica') || normScName.includes('show de fisica'))) {
          continue;
        }
        list.push({
          scRel,
          name: scName,
          ownerUserId,
          targetRelPath: targetRel,
          targetOrgSlug,
          targetOrgId,
          shortcutOwner: String(exif.shortcutOwner || 'Membro'),
          shortcutType: String(exif.shortcutType || (targetOrgSlug || targetOrgId ? 'org_folder' : 'personal_folder')),
        });
      }
    }
  } catch {}
  return list;
}

export async function resolveOwnerStorageRole(
  supabase: SupabaseClient,
  ownerUserId: string,
  cache?: Map<string, 'admin' | 'member'>
): Promise<'admin' | 'member'> {
  if (!ownerUserId) return 'member';
  const cached = cache?.get(ownerUserId);
  if (cached) return cached;
  try {
    const { data } = await supabase
      .from('user_storage_profiles')
      .select('storage_role')
      .eq('user_id', ownerUserId)
      .maybeSingle();
    const role: 'admin' | 'member' = data?.storage_role === 'admin' ? 'admin' : 'member';
    cache?.set(ownerUserId, role);
    return role;
  } catch {
    return 'member';
  }
}

export async function listVaultFolderForUser(
  supabase: SupabaseClient,
  userId: string,
  input: {
    folder: string;
    scopeType: 'org' | 'user';
    orgSlug?: string;
    organizationId?: string;
  }
): Promise<ListVaultFolderResult> {
  const rootLabel = input.scopeType === 'org' ? 'Cofre da Organização' : 'Cofre Pessoal';
  const cleanFolder = splitVaultSegments(String(input.folder || '')).join('/');
  const fallbackBreadcrumbs = buildVaultBreadcrumbs(rootLabel, cleanFolder);

  if (!userId) {
    return {
      ok: false,
      folders: [],
      files: [],
      breadcrumbs: fallbackBreadcrumbs,
      error: 'Não autenticado.',
      errorCode: 'unauthorized',
      httpStatus: 401,
    };
  }

  try {
    const edgeBase = resolveClientEdgeServerUrl();
    let resolvedOrgSlug = input.scopeType === 'org' ? normalizeVaultSlug(input.orgSlug) : undefined;
    let resolvedOrgId = input.scopeType === 'org' ? input.organizationId : undefined;

    // 1. Validação Anti-IDOR + Resolução de organizationId / orgSlug
    if (input.scopeType === 'org') {
      if (!resolvedOrgId && resolvedOrgSlug) {
        const { data: orgRow } = await supabase
          .from('organizations')
          .select('id, slug')
          .eq('slug', resolvedOrgSlug)
          .maybeSingle();
        if (orgRow?.id) {
          resolvedOrgId = orgRow.id;
          resolvedOrgSlug = normalizeVaultSlug(orgRow.slug) || resolvedOrgSlug;
        }
      } else if (resolvedOrgId && !resolvedOrgSlug) {
        const { data: orgRow } = await supabase
          .from('organizations')
          .select('id, slug')
          .eq('id', resolvedOrgId)
          .maybeSingle();
        if (orgRow?.slug) {
          resolvedOrgSlug = normalizeVaultSlug(orgRow.slug);
        }
      }
      if (!resolvedOrgId) {
        return {
          ok: false,
          folders: [],
          files: [],
          breadcrumbs: fallbackBreadcrumbs,
          error: 'Organização não encontrada ou acesso negado.',
          errorCode: 'forbidden',
          httpStatus: 403,
        };
      }
      const { data: memberRow } = await supabase
        .from('organization_members')
        .select('id')
        .eq('organization_id', resolvedOrgId)
        .eq('user_id', userId)
        .maybeSingle();
      if (!memberRow) {
        return {
          ok: false,
          folders: [],
          files: [],
          breadcrumbs: fallbackBreadcrumbs,
          error: 'Acesso negado ao cofre desta organização.',
          errorCode: 'forbidden',
          httpStatus: 403,
        };
      }
    }

    // 2. Busca atalhos da organização no Supabase (híbrido: disco + Supabase)
    const supabaseShortcuts =
      input.scopeType === 'org' && resolvedOrgId
        ? await loadOrgShortcutsForStudio(supabase, resolvedOrgId)
        : [];

    // 3. Verifica se estamos navegando dentro de um atalho (org -> pessoal ou org -> org)
    const shortcutMatch =
      input.scopeType === 'org' && cleanFolder
        ? matchShortcutBySegments(cleanFolder, supabaseShortcuts)
        : null;

    if (shortcutMatch) {
      const { shortcut: activeShortcut, subRel } = shortcutMatch;
      const isOrgTarget = Boolean(activeShortcut.targetOrgSlug || activeShortcut.targetOrgId);

      if (isOrgTarget) {
        let targetOrgId = activeShortcut.targetOrgId;
        let targetOrgSlug = activeShortcut.targetOrgSlug;
        if (!targetOrgId && targetOrgSlug) {
          const { data: tOrg } = await supabase
            .from('organizations')
            .select('id, slug')
            .eq('slug', targetOrgSlug)
            .maybeSingle();
          targetOrgId = tOrg?.id;
          targetOrgSlug = normalizeVaultSlug(tOrg?.slug) || targetOrgSlug;
        }
        if (!targetOrgId) {
          return {
            ok: false,
            folders: [],
            files: [],
            breadcrumbs: fallbackBreadcrumbs,
            error: 'Organização de destino do atalho não encontrada.',
            errorCode: 'not_found',
            httpStatus: 404,
          };
        }
        const { data: tMember } = await supabase
          .from('organization_members')
          .select('id')
          .eq('organization_id', targetOrgId)
          .eq('user_id', userId)
          .maybeSingle();
        if (!tMember) {
          return {
            ok: false,
            folders: [],
            files: [],
            breadcrumbs: fallbackBreadcrumbs,
            error: 'Sem permissão para acessar a organização de destino deste atalho.',
            errorCode: 'forbidden',
            httpStatus: 403,
          };
        }

        const rootPrefix = activeShortcut.targetRelPath;
        const targetPhysicalFolder = [rootPrefix, subRel].filter(Boolean).join('/');
        const signed = signEdgeTenantTicket({
          userId,
          scopeType: 'org',
          orgSlug: targetOrgSlug,
          organizationId: targetOrgId,
          role: 'member',
          purpose: 'vault',
          ...(rootPrefix ? { allowedPrefix: rootPrefix, allowedPathPrefix: rootPrefix } : {}),
          readOnly: true,
          allowDownload: false,
          ttlMs: 10 * 60 * 1000,
        });

        const params = new URLSearchParams({ folder: targetPhysicalFolder, ticket: signed.ticket });
        const res = await fetch(`${edgeBase}/api/tenant/list?${params.toString()}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(12000),
        });

        if (res.ok) {
          const json = (await res.json()) as {
            folders?: (VaultFolderEntry & { relativePath?: string })[];
            files?: { name: string; path?: string; relativePath?: string; kind?: string; mimeType?: string; sizeBytes?: number }[];
          };
          const folders: VaultFolderEntry[] = (json.folders || []).map((f) => ({
            ...f,
            path: [activeShortcut.scRel, subRel, f.name].filter(Boolean).join('/'),
          }));
          const files: VaultFileEntry[] = (json.files || []).map((f) => {
            const physicalFilePath = f.path || f.relativePath || [targetPhysicalFolder, f.name].filter(Boolean).join('/');
            const virtualFilePath = [activeShortcut.scRel, subRel, f.name].filter(Boolean).join('/');
            const isImg = f.kind === 'image' || /\.(jpe?g|png|webp|avif|gif|bmp|tiff?)$/i.test(f.name);
            const fileSigned = signEdgeTenantTicket({
              userId,
              scopeType: 'org',
              orgSlug: targetOrgSlug,
              organizationId: targetOrgId,
              role: 'member',
              purpose: 'share',
              ...(rootPrefix ? { allowedPrefix: rootPrefix, allowedPathPrefix: rootPrefix } : {}),
              allowedPaths: [physicalFilePath],
              readOnly: true,
              allowDownload: false,
              ttlMs: 2 * 60 * 60 * 1000,
            });
            return {
              name: f.name,
              path: virtualFilePath,
              kind: isImg ? 'image' : (f.kind || 'file'),
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              thumbUrl: isImg ? buildTenantThumbUrl(physicalFilePath, fileSigned.ticket) : null,
              streamUrl: buildTenantStreamUrl(physicalFilePath, fileSigned.ticket, { download: false }),
            };
          });
          return { ok: true, folders, files, breadcrumbs: fallbackBreadcrumbs };
        }
        return {
          ok: false,
          folders: [],
          files: [],
          breadcrumbs: fallbackBreadcrumbs,
          ...classifyVaultHttpError(res.status),
        };
      }

      // Atalho Org -> Pasta Pessoal do Membro (suporta ponte Portfolio/ e fallback seguro)
      const ownerRole = await resolveOwnerStorageRole(supabase, activeShortcut.ownerUserId);
      const baseCandidate = activeShortcut.targetRelPath;
      const rootPrefixCandidates = [baseCandidate];
      if (!/^porti?folio(\/|$)/i.test(baseCandidate)) {
        rootPrefixCandidates.push(`Portfolio/${baseCandidate}`);
      }

      interface EdgeListResponse {
        folders?: (VaultFolderEntry & { relativePath?: string })[];
        files?: { name: string; path?: string; relativePath?: string; kind?: string; mimeType?: string; sizeBytes?: number }[];
      }
      let resolvedRootPrefix = baseCandidate;
      let resolvedPhysicalFolder = [baseCandidate, subRel].filter(Boolean).join('/');
      let edgeJson: EdgeListResponse | null = null;
      let lastStatus = 404;

      for (const rootCandidate of rootPrefixCandidates) {
        const physicalCandidate = [rootCandidate, subRel].filter(Boolean).join('/');
        const signed = signEdgeTenantTicket({
          userId: activeShortcut.ownerUserId,
          scopeType: 'user',
          role: ownerRole,
          purpose: 'share',
          allowedPrefix: rootCandidate,
          allowedPathPrefix: rootCandidate,
          readOnly: true,
          allowDownload: false,
          ttlMs: 10 * 60 * 1000,
        });
        const params = new URLSearchParams({ folder: physicalCandidate, ticket: signed.ticket });
        const res = await fetch(`${edgeBase}/api/tenant/list?${params.toString()}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(12000),
        });
        lastStatus = res.status;
        if (res.ok) {
          edgeJson = (await res.json()) as EdgeListResponse;
          resolvedRootPrefix = rootCandidate;
          resolvedPhysicalFolder = physicalCandidate;
          break;
        }
        if (res.status !== 404) {
          return {
            ok: false,
            folders: [],
            files: [],
            breadcrumbs: fallbackBreadcrumbs,
            ...classifyVaultHttpError(res.status),
          };
        }
      }

      if (edgeJson) {
        const folders: VaultFolderEntry[] = (edgeJson.folders || []).map((f) => ({
          ...f,
          path: [activeShortcut.scRel, subRel, f.name].filter(Boolean).join('/'),
        }));

        const files: VaultFileEntry[] = (edgeJson.files || []).map((f) => {
          const physicalFilePath = f.path || f.relativePath || [resolvedPhysicalFolder, f.name].filter(Boolean).join('/');
          const virtualFilePath = [activeShortcut.scRel, subRel, f.name].filter(Boolean).join('/');
          const isImg = f.kind === 'image' || /\.(jpe?g|png|webp|avif|gif|bmp|tiff?)$/i.test(f.name);
          const fileSigned = signEdgeTenantTicket({
            userId: activeShortcut.ownerUserId,
            scopeType: 'user',
            role: ownerRole,
            purpose: 'share',
            allowedPrefix: resolvedRootPrefix,
            allowedPathPrefix: resolvedRootPrefix,
            allowedPaths: [physicalFilePath],
            readOnly: true,
            allowDownload: false,
            ttlMs: 2 * 60 * 60 * 1000,
          });
          return {
            name: f.name,
            path: virtualFilePath,
            kind: isImg ? 'image' : (f.kind || 'file'),
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            thumbUrl: isImg ? buildTenantThumbUrl(physicalFilePath, fileSigned.ticket) : null,
            streamUrl: buildTenantStreamUrl(physicalFilePath, fileSigned.ticket, { download: false }),
          };
        });

        return { ok: true, folders, files, breadcrumbs: fallbackBreadcrumbs };
      }

      // Rede de segurança (404 no Edge): consulta estritamente dentro do prefixo alvo em user_files_index
      if (lastStatus === 404) {
        const prefixFilters = rootPrefixCandidates.map(
          (p) => `relative_path.ilike.${escapeVaultLikePattern(p)}/%`
        );
        const { data: idxRows } = await supabase
          .from('user_files_index')
          .select('relative_path, filename, mime_type, size_bytes, is_directory')
          .eq('user_id', activeShortcut.ownerUserId)
          .is('organization_id', null)
          .or(prefixFilters.join(','))
          .limit(400);

        if (idxRows && idxRows.length > 0) {
          const subSegs = splitVaultSegments(subRel).map(stripVaultAccents);
          const rootNormVariants = rootPrefixCandidates.map((p) => splitVaultSegments(p).map(stripVaultAccents));
          const folderSet = new Map<string, VaultFolderEntry>();
          const fileList: VaultFileEntry[] = [];

          for (const row of idxRows) {
            const rawRel = splitVaultSegments(String(row.relative_path || '')).join('/');
            const relSegs = splitVaultSegments(rawRel);
            const normSegs = relSegs.map(stripVaultAccents);

            const matchedRootIdx = rootNormVariants.findIndex(
              (rSegs) =>
                normSegs.length > rSegs.length &&
                rSegs.every((s, idx) => normSegs[idx] === s)
            );
            if (matchedRootIdx < 0) continue;

            const matchedRootPrefix = rootPrefixCandidates[matchedRootIdx];
            const matchedRootSegLen = rootNormVariants[matchedRootIdx].length;
            const afterRootSegs = relSegs.slice(matchedRootSegLen);
            const afterRootNorm = normSegs.slice(matchedRootSegLen);

            if (
              afterRootNorm.length <= subSegs.length ||
              !subSegs.every((s, idx) => afterRootNorm[idx] === s)
            ) {
              continue;
            }

            const remainderSegs = afterRootSegs.slice(subSegs.length);
            if (remainderSegs.length === 0) continue;

            if (remainderSegs.length > 1 || row.is_directory) {
              const childFolderName = remainderSegs[0];
              const folderKey = stripVaultAccents(childFolderName);
              if (!folderSet.has(folderKey)) {
                folderSet.set(folderKey, {
                  name: childFolderName,
                  path: [activeShortcut.scRel, subRel, childFolderName].filter(Boolean).join('/'),
                });
              }
              continue;
            }

            const fname = row.filename || remainderSegs[0];
            const isImg =
              String(row.mime_type || '').startsWith('image/') ||
              /\.(jpe?g|png|webp|avif|gif|bmp|tiff?)$/i.test(fname);
            const virtualFilePath = [activeShortcut.scRel, subRel, fname].filter(Boolean).join('/');
            const dedupKey = stripVaultAccents(virtualFilePath);
            if (fileList.some((existing) => stripVaultAccents(existing.path) === dedupKey)) {
              continue;
            }
            const fileSigned = signEdgeTenantTicket({
              userId: activeShortcut.ownerUserId,
              scopeType: 'user',
              role: ownerRole,
              purpose: 'share',
              allowedPrefix: matchedRootPrefix,
              allowedPathPrefix: matchedRootPrefix,
              allowedPaths: [rawRel],
              readOnly: true,
              allowDownload: false,
              ttlMs: 2 * 60 * 60 * 1000,
            });
            fileList.push({
              name: fname,
              path: virtualFilePath,
              kind: isImg ? 'image' : 'file',
              mimeType: row.mime_type || undefined,
              sizeBytes: row.size_bytes || undefined,
              thumbUrl: isImg ? buildTenantThumbUrl(rawRel, fileSigned.ticket) : null,
              streamUrl: buildTenantStreamUrl(rawRel, fileSigned.ticket, { download: false }),
            });
          }

          if (folderSet.size > 0 || fileList.length > 0) {
            return {
              ok: true,
              folders: Array.from(folderSet.values()),
              files: fileList,
              breadcrumbs: fallbackBreadcrumbs,
            };
          }
        }
      }

      return {
        ok: false,
        folders: [],
        files: [],
        breadcrumbs: fallbackBreadcrumbs,
        ...classifyVaultHttpError(lastStatus),
      };
    }

    // 4. Listagem padrão (Org raiz/subpasta ou Cofre Pessoal)
    const userRole = input.scopeType === 'user'
      ? await resolveOwnerStorageRole(supabase, userId)
      : 'member';

    const signed = signEdgeTenantTicket({
      userId,
      scopeType: input.scopeType,
      orgSlug: input.scopeType === 'org' ? resolvedOrgSlug : undefined,
      organizationId: input.scopeType === 'org' ? resolvedOrgId : undefined,
      role: userRole,
      purpose: 'vault',
      readOnly: true,
      allowDownload: false,
      ttlMs: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({ folder: cleanFolder, ticket: signed.ticket });
    const res = await fetch(`${edgeBase}/api/tenant/list?${params.toString()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      return {
        ok: false,
        folders: [],
        files: [],
        breadcrumbs: fallbackBreadcrumbs,
        ...classifyVaultHttpError(res.status),
      };
    }

    const json = (await res.json()) as {
      folders?: (VaultFolderEntry & { relativePath?: string })[];
      files?: { name: string; path?: string; relativePath?: string; kind?: string; mimeType?: string; sizeBytes?: number }[];
      breadcrumbs?: { name: string; path: string }[];
    };

    const folders: VaultFolderEntry[] = (json.folders || []).map((f) => ({
      ...f,
      path: f.path || f.relativePath || f.name,
    }));

    // Mescla atalhos do Supabase na pasta atual sem duplicar
    if (input.scopeType === 'org' && supabaseShortcuts.length > 0) {
      const existingNames = new Set(folders.map((f) => stripVaultAccents(f.name)));
      for (const sc of supabaseShortcuts) {
        const scSegs = splitVaultSegments(sc.scRel);
        const scParent = scSegs.slice(0, -1).join('/');
        if (stripVaultAccents(scParent) === stripVaultAccents(cleanFolder) && !existingNames.has(stripVaultAccents(sc.name))) {
          folders.push({
            name: sc.name,
            path: sc.scRel,
            isShortcut: true,
            shortcutOwner: sc.shortcutOwner,
            shortcutType: sc.shortcutType,
            shortcutTarget: sc.targetRelPath,
          });
          existingNames.add(stripVaultAccents(sc.name));
        }
      }
    }

    const files: VaultFileEntry[] = (json.files || []).map((f) => {
      const filePath = f.path || f.relativePath || f.name;
      const isImg = f.kind === 'image' || /\.(jpe?g|png|webp|avif|gif|bmp|tiff?)$/i.test(f.name);
      const thumbSigned = signEdgeTenantTicket({
        userId,
        scopeType: input.scopeType,
        orgSlug: input.scopeType === 'org' ? resolvedOrgSlug : undefined,
        organizationId: input.scopeType === 'org' ? resolvedOrgId : undefined,
        role: userRole,
        purpose: 'share',
        allowedPaths: [filePath],
        readOnly: true,
        allowDownload: false,
        ttlMs: 2 * 60 * 60 * 1000,
      });
      return {
        name: f.name,
        path: filePath,
        kind: isImg ? 'image' : (f.kind || 'file'),
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        thumbUrl: isImg ? buildTenantThumbUrl(filePath, thumbSigned.ticket) : null,
        streamUrl: buildTenantStreamUrl(filePath, thumbSigned.ticket, { download: false }),
      };
    });

    const rawBreadcrumbs = json.breadcrumbs && json.breadcrumbs.length > 0
      ? json.breadcrumbs.map((b, idx) => (idx === 0 ? { ...b, name: rootLabel } : b))
      : fallbackBreadcrumbs;

    return {
      ok: true,
      folders,
      files,
      breadcrumbs: rawBreadcrumbs,
    };
  } catch (err) {
    return {
      ok: false,
      folders: [],
      files: [],
      breadcrumbs: fallbackBreadcrumbs,
      ...classifyVaultException(err),
    };
  }
}

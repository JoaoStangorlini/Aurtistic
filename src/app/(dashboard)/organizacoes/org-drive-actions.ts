// Este programa é um software livre (Licença AGPLv3)
'use server';

import { createClient } from '@/utils/supabase/server';
import {
  getEdgeStorageServerUrl,
  issueOrganizationVaultSession,
  signEdgeTenantTicket,
} from '@/lib/edge-ticket';
import { buildTenantStreamUrl, buildTenantThumbUrl } from '@/lib/edge-urls';
import {
  ORG_DRIVE_CANONICAL_FOLDERS,
  buildStudioProjectDrivePath,
  buildSubteamDrivePath,
  isSafeOrgDrivePath,
  normalizeOrgDrivePath,
  resolveVirtualShortcutPath,
  type VirtualShortcutRecord,
} from '@/lib/studio/org-drive-paths';
import {
  assembleOrgDriveEntries,
  buildOrgDriveBreadcrumbs,
  type OrgDriveBreadcrumb,
  type OrgDriveEdgeEntry,
  type OrgDriveFileItem,
  type OrgDriveFolderItem,
  type OrgDriveIndexRow,
  type OrgDriveSubteamRef,
} from '@/lib/studio/org-drive-tree';

export interface ProvisionOrgDriveResult {
  ok: boolean;
  dbProvisioned?: boolean;
  edgeSynced?: boolean;
  edgeOffline?: boolean;
  provisionedFolders?: string[];
  subteamsCount?: number;
  projectFolderPath?: string | null;
  error?: string;
}

export interface ListOrgDriveTreeResult {
  ok: boolean;
  orgSlug?: string;
  currentPath: string;
  resolvedPhysicalPath: string;
  wasVirtualShortcut: boolean;
  requiresP7AApproval: boolean;
  edgeOnline: boolean;
  edgeOffline: boolean;
  httpStatus?: number;
  folders: OrgDriveFolderItem[];
  files: OrgDriveFileItem[];
  breadcrumbs: OrgDriveBreadcrumb[];
  error?: string;
}

export interface CreateOrgDriveFolderResult {
  ok: boolean;
  path?: string;
  resolvedPath?: string;
  edgeOffline?: boolean;
  httpStatus?: number;
  error?: string;
}

async function resolveOrgContext(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string
): Promise<{
  ok: boolean;
  userId?: string;
  orgSlug?: string;
  orgName?: string;
  canWriteOrgVault?: boolean;
  ticket?: string;
  error?: string;
}> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: 'Autenticação necessária para acessar o Drive da organização.' };
  }

  const { data: org } = await supabase
    .from('organizations')
    .select('id, slug, name')
    .eq('id', organizationId)
    .maybeSingle();

  if (!org) {
    return { ok: false, error: 'Organização não encontrada.' };
  }

  const orgSession = await issueOrganizationVaultSession(supabase, user.id, organizationId);
  return {
    ok: true,
    userId: user.id,
    orgSlug: org.slug,
    orgName: org.name,
    canWriteOrgVault: orgSession.canWriteOrgVault,
    ticket: orgSession.vaultTicket.ticket,
  };
}

/**
 * Provisiona no Postgres (`provision_org_drive_folders`) e no Edge (`POST /api/tenant/mkdir`)
 * os 3 Pilares + `Equipes/<subteam_id>/` + pasta WIP opcional do projeto.
 */
export async function provisionOrgDriveAction(input: {
  organizationId: string;
  projectId?: string | null;
  projectTitle?: string | null;
}): Promise<ProvisionOrgDriveResult> {
  try {
    const supabase = await createClient();
    const ctx = await resolveOrgContext(supabase, input.organizationId);
    if (!ctx.ok || !ctx.userId || !ctx.orgSlug) {
      return { ok: false, error: ctx.error || 'Acesso negado.' };
    }
    if (!ctx.canWriteOrgVault) {
      return { ok: false, error: 'Sem permissão de escrita no cofre da organização.' };
    }

    const { error: rpcError } = await supabase.rpc('provision_org_drive_folders', {
      p_organization_id: input.organizationId,
      p_actor_user_id: ctx.userId,
    });

    if (rpcError) {
      return { ok: false, error: rpcError.message };
    }

    const { data: subteams } = await supabase
      .from('organization_subteams')
      .select('id, name')
      .eq('organization_id', input.organizationId);

    const foldersToCreate: string[] = [...ORG_DRIVE_CANONICAL_FOLDERS];
    for (const s of subteams || []) {
      foldersToCreate.push(buildSubteamDrivePath(s.id));
    }

    let projectFolderPath: string | null = null;
    if (input.projectId && input.projectTitle) {
      projectFolderPath = buildStudioProjectDrivePath(input.projectTitle, input.projectId);
      foldersToCreate.push(projectFolderPath, `${projectFolderPath}/wip`, `${projectFolderPath}/exports`);

      await supabase.from('user_files_index').upsert(
        {
          user_id: ctx.userId,
          organization_id: input.organizationId,
          relative_path: projectFolderPath,
          filename: projectFolderPath.split('/').pop() || 'projeto',
          display_name_snapshot: input.projectTitle.trim().slice(0, 120),
          mime_type: 'inode/directory',
          size_bytes: 0,
          is_directory: true,
        },
        { onConflict: 'vault_scope_key,relative_path' }
      );
    }

    const edgeBase = getEdgeStorageServerUrl();
    if (!edgeBase || !ctx.ticket) {
      return {
        ok: true,
        dbProvisioned: true,
        edgeSynced: false,
        edgeOffline: true,
        provisionedFolders: foldersToCreate,
        subteamsCount: (subteams || []).length,
        projectFolderPath,
      };
    }

    let edgeOffline = false;
    for (const folderPath of foldersToCreate) {
      try {
        const res = await fetch(`${edgeBase}/api/tenant/mkdir`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-tenant-ticket': ctx.ticket,
          },
          body: JSON.stringify({ path: folderPath }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok && res.status >= 502) {
          edgeOffline = true;
          break;
        }
      } catch {
        edgeOffline = true;
        break;
      }
    }

    return {
      ok: true,
      dbProvisioned: true,
      edgeSynced: !edgeOffline,
      edgeOffline,
      provisionedFolders: foldersToCreate,
      subteamsCount: (subteams || []).length,
      projectFolderPath,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao provisionar Drive da organização.',
    };
  }
}

/**
 * Lista pasta do Drive da Organização (3 Pilares + `Equipes/<subteam_id>/` com `display_name_snapshot` + Atalhos Virtuais),
 * com fallback offline automático para o cache em `user_files_index` quando o Edge retorna 503/timeout.
 */
export async function listOrgDriveTreeAction(input: {
  organizationId: string;
  folderPath?: string;
}): Promise<ListOrgDriveTreeResult> {
  const rawFolder = normalizeOrgDrivePath(input.folderPath || '');
  const emptyFail = (error: string): ListOrgDriveTreeResult => ({
    ok: false,
    currentPath: rawFolder,
    resolvedPhysicalPath: rawFolder,
    wasVirtualShortcut: false,
    requiresP7AApproval: false,
    edgeOnline: false,
    edgeOffline: true,
    folders: [],
    files: [],
    breadcrumbs: [{ label: 'Drive da Organização', path: '' }],
    error,
  });

  try {
    if (rawFolder && !isSafeOrgDrivePath(rawFolder)) {
      return emptyFail('Caminho de pasta inválido ou bloqueado por segurança.');
    }

    const supabase = await createClient();
    const ctx = await resolveOrgContext(supabase, input.organizationId);
    if (!ctx.ok || !ctx.userId || !ctx.orgSlug) {
      return emptyFail(ctx.error || 'Acesso negado.');
    }

    const [{ data: subteamRows }, { data: indexRowsRaw }] = await Promise.all([
      supabase
        .from('organization_subteams')
        .select('id, name, color')
        .eq('organization_id', input.organizationId)
        .order('created_at', { ascending: true }),
      supabase
        .from('user_files_index')
        .select(
          'relative_path, filename, mime_type, size_bytes, is_directory, display_name_snapshot, is_virtual_shortcut, shortcut_target_path, shortcut_target_org_id, organization_id, updated_at'
        )
        .eq('organization_id', input.organizationId),
    ]);

    const subteams = (subteamRows || []) as OrgDriveSubteamRef[];
    const indexRows = (indexRowsRaw || []) as OrgDriveIndexRow[];
    const shortcuts: VirtualShortcutRecord[] = indexRows
      .filter((r) => r.is_virtual_shortcut)
      .map((r) => ({
        relative_path: r.relative_path,
        organization_id: r.organization_id ?? input.organizationId,
        is_virtual_shortcut: true,
        shortcut_target_path: r.shortcut_target_path,
        shortcut_target_org_id: r.shortcut_target_org_id,
        display_name_snapshot: r.display_name_snapshot,
      }));

    let resolvedPhysicalPath = rawFolder;
    let wasVirtualShortcut = false;
    let requiresP7AApproval = false;

    if (rawFolder) {
      const resolved = resolveVirtualShortcutPath(rawFolder, shortcuts, {
        currentOrgId: input.organizationId,
        maxDepth: 1,
      });
      if (!resolved.ok) {
        return emptyFail(resolved.error);
      }
      resolvedPhysicalPath = resolved.resolvedPath;
      wasVirtualShortcut = resolved.wasShortcut;
      requiresP7AApproval = resolved.requiresP7AApproval;
    }

    const breadcrumbs = buildOrgDriveBreadcrumbs(
      rawFolder,
      subteams,
      indexRows,
      ctx.orgName || 'Drive da Organização'
    );

    const edgeBase = getEdgeStorageServerUrl();
    let edgeOnline = false;
    let httpStatus = 503;
    let edgeFolders: OrgDriveEdgeEntry[] = [];
    let edgeFiles: OrgDriveEdgeEntry[] = [];

    if (edgeBase) {
      try {
        const readSigned = signEdgeTenantTicket({
          userId: ctx.userId,
          scopeType: 'org',
          orgSlug: ctx.orgSlug,
          organizationId: input.organizationId,
          role: 'member',
          purpose: 'vault',
          readOnly: true,
          allowDownload: false,
          ttlMs: 10 * 60 * 1000,
        });
        const params = new URLSearchParams({
          folder: resolvedPhysicalPath,
          ticket: readSigned.ticket,
        });
        const res = await fetch(`${edgeBase}/api/tenant/list?${params.toString()}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(6000),
        });
        httpStatus = res.status;
        if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as {
            folders?: OrgDriveEdgeEntry[];
            files?: OrgDriveEdgeEntry[];
          };
          edgeFolders = json.folders || [];
          edgeFiles = json.files || [];
          edgeOnline = true;
        }
      } catch {
        httpStatus = 503;
        edgeOnline = false;
      }
    }

    const assembled = assembleOrgDriveEntries({
      organizationId: input.organizationId,
      currentVirtualFolder: rawFolder,
      resolvedPhysicalFolder: resolvedPhysicalPath,
      subteams,
      indexRows,
      edgeFolders,
      edgeFiles,
      edgeOnline,
    });

    // Anexa URLs assinadas quando Edge está online (TTL 4h para playback estável de vídeo/áudio)
    if (edgeOnline && edgeBase) {
      for (const file of assembled.files) {
        const fileSigned = signEdgeTenantTicket({
          userId: ctx.userId,
          scopeType: 'org',
          orgSlug: ctx.orgSlug,
          organizationId: input.organizationId,
          role: 'member',
          purpose: 'share',
          allowedPaths: [file.resolvedPath],
          readOnly: true,
          allowDownload: true,
          ttlMs: 4 * 60 * 60 * 1000,
        });
        if (file.kind === 'image') {
          file.thumbUrl = buildTenantThumbUrl(file.resolvedPath, fileSigned.ticket, { serverUrl: edgeBase });
        }
        file.streamUrl = buildTenantStreamUrl(file.resolvedPath, fileSigned.ticket, {
          serverUrl: edgeBase,
          download: false,
        });
      }
    }

    return {
      ok: true,
      orgSlug: ctx.orgSlug,
      currentPath: rawFolder,
      resolvedPhysicalPath,
      wasVirtualShortcut,
      requiresP7AApproval,
      edgeOnline,
      edgeOffline: !edgeOnline,
      httpStatus,
      folders: assembled.folders,
      files: assembled.files,
      breadcrumbs,
    };
  } catch (err: unknown) {
    return emptyFail(err instanceof Error ? err.message : 'Erro ao listar Drive da organização.');
  }
}

/**
 * Cria subpasta no Drive da Organização via `POST /api/tenant/mkdir` (idempotente),
 * resolvendo atalhos virtuais antes da escrita e sinalizando `edgeOffline: true` em caso de 503.
 */
export async function createOrgDriveFolderAction(input: {
  organizationId: string;
  parentPath?: string;
  folderName: string;
}): Promise<CreateOrgDriveFolderResult> {
  try {
    const cleanName = String(input.folderName || '')
      .replace(/[\x00-\x1f<>:"/\\|?*]+/g, ' ')
      .trim();
    if (!cleanName || cleanName === '.' || cleanName === '..' || cleanName === '.trash') {
      return { ok: false, error: 'Nome de pasta inválido.' };
    }

    const parentClean = normalizeOrgDrivePath(input.parentPath || '');
    const virtualNewPath = parentClean ? `${parentClean}/${cleanName}` : cleanName;
    if (!isSafeOrgDrivePath(virtualNewPath)) {
      return { ok: false, error: 'Caminho de pasta inválido ou bloqueado.' };
    }

    const supabase = await createClient();
    const ctx = await resolveOrgContext(supabase, input.organizationId);
    if (!ctx.ok || !ctx.userId || !ctx.ticket) {
      return { ok: false, error: ctx.error || 'Acesso negado.' };
    }
    if (!ctx.canWriteOrgVault) {
      return { ok: false, error: 'Sem permissão de escrita no cofre da organização.' };
    }

    const { data: shortcutRows } = await supabase
      .from('user_files_index')
      .select(
        'relative_path, organization_id, is_virtual_shortcut, shortcut_target_path, shortcut_target_org_id, display_name_snapshot'
      )
      .eq('organization_id', input.organizationId)
      .eq('is_virtual_shortcut', true);

    const resolved = resolveVirtualShortcutPath(
      virtualNewPath,
      (shortcutRows || []) as VirtualShortcutRecord[],
      { currentOrgId: input.organizationId, maxDepth: 1 }
    );
    if (!resolved.ok) {
      return { ok: false, error: resolved.error };
    }

    const edgeBase = getEdgeStorageServerUrl();
    if (!edgeBase) {
      return {
        ok: false,
        path: virtualNewPath,
        resolvedPath: resolved.resolvedPath,
        edgeOffline: true,
        httpStatus: 503,
        error: 'Servidor Edge não configurado (503).',
      };
    }

    let res: Response;
    try {
      res = await fetch(`${edgeBase}/api/tenant/mkdir`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tenant-ticket': ctx.ticket,
        },
        body: JSON.stringify({ path: resolved.resolvedPath }),
        signal: AbortSignal.timeout(6000),
      });
    } catch {
      return {
        ok: false,
        path: virtualNewPath,
        resolvedPath: resolved.resolvedPath,
        edgeOffline: true,
        httpStatus: 503,
        error: 'Servidor Edge offline (503). Pasta enfileirada para sincronização.',
      };
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const isOffline = res.status >= 502;
      return {
        ok: false,
        path: virtualNewPath,
        resolvedPath: resolved.resolvedPath,
        edgeOffline: isOffline,
        httpStatus: res.status,
        error: errData.error || `Falha ao criar pasta (${res.status}).`,
      };
    }

    await supabase.from('user_files_index').upsert(
      {
        user_id: ctx.userId,
        organization_id: input.organizationId,
        relative_path: resolved.resolvedPath,
        filename: cleanName,
        display_name_snapshot: cleanName,
        mime_type: 'inode/directory',
        size_bytes: 0,
        is_directory: true,
      },
      { onConflict: 'vault_scope_key,relative_path' }
    );

    return {
      ok: true,
      path: virtualNewPath,
      resolvedPath: resolved.resolvedPath,
      edgeOffline: false,
      httpStatus: 200,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao criar pasta no Drive.',
    };
  }
}

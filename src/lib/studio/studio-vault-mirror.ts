// Este programa é um software livre (Licença AGPLv3)
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_APPROVED_QUOTA_BYTES,
  getEdgeStorageServerUrl,
  issueOrganizationVaultSession,
  issueUserStorageSession,
  signEdgeTenantTicket,
  VAULT_TICKET_TTL_MS,
} from '@/lib/edge-ticket';

export type VaultSyncStatus = 'synced' | 'pending' | 'error';

const STUDIO_VAULT_ROOT = 'Studio';
const EDGE_TIMEOUT_MS = 4500;

/**
 * Sanitiza um único segmento de caminho para o Cofre:
 * - Substitui `/` e `\` por `__` (ex.: `user/stangor...` -> `user__stangor...`) para evitar subpastas acidentais.
 * - Bloqueia `..`, `.`, `.trash` e caracteres inválidos em FAT32/POSIX.
 * - Opcionalmente anexa sufixo curto determinístico de ID para evitar colisão de nomes duplicados.
 */
export function sanitizeVaultSegment(
  raw: string,
  fallback = 'item',
  suffixId?: string | null
): string {
  const normalized = String(raw || '')
    .normalize('NFKC')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[/\\]+/g, '__')
    .replace(/\.\.+/g, '_')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+|[.\s-]+$/g, '');

  const safeBase =
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.toLowerCase() === '.trash'
      ? fallback
      : normalized.slice(0, 80);

  if (suffixId && String(suffixId).trim()) {
    const shortId = String(suffixId)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 6)
      .toLowerCase();
    if (shortId) {
      return `${safeBase}-${shortId}`;
    }
  }

  return safeBase;
}

export interface StudioFolderNodeRef {
  id: string;
  name: string;
  parent_folder_id?: string | null;
}

/**
 * Constrói a cadeia ordenada de pastas (da raiz até a folha) evitando ciclos.
 */
export function resolveFolderChain(
  folderId: string | null | undefined,
  foldersById: Map<string, StudioFolderNodeRef>
): StudioFolderNodeRef[] {
  const chain: StudioFolderNodeRef[] = [];
  const visited = new Set<string>();
  let currId = folderId || null;

  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const node = foldersById.get(currId);
    if (!node) break;
    chain.unshift(node);
    currId = node.parent_folder_id || null;
  }

  return chain;
}

export function buildStudioFolderVaultPath(folderChain: StudioFolderNodeRef[]): string {
  if (!folderChain.length) return STUDIO_VAULT_ROOT;
  const segments = folderChain.map((f) => sanitizeVaultSegment(f.name, 'pasta', f.id));
  return `${STUDIO_VAULT_ROOT}/${segments.join('/')}`;
}

export function buildStudioProjectVaultPath(
  project: { id: string; title: string },
  folderChain: StudioFolderNodeRef[]
): string {
  const folderPath = buildStudioFolderVaultPath(folderChain);
  const projectSeg = sanitizeVaultSegment(project.title, 'projeto', project.id);
  return `${folderPath}/${projectSeg}`;
}

export function buildStudioBranchVaultPath(
  projectVaultPath: string,
  branchName: string
): string {
  const cleanBranch = sanitizeVaultSegment(branchName, 'branch');
  return `${projectVaultPath}/branches/${cleanBranch}`;
}

async function mintStudioMirrorTicket(
  supabase: SupabaseClient,
  userId: string,
  organizationId: string | null
): Promise<{ edgeBase: string; ticket: string } | null> {
  const edgeBase = getEdgeStorageServerUrl();
  if (!edgeBase) return null;

  if (organizationId) {
    const orgSession = await issueOrganizationVaultSession(supabase, userId, organizationId);
    if (orgSession.canWriteOrgVault && orgSession.vaultTicket?.ticket) {
      return { edgeBase, ticket: orgSession.vaultTicket.ticket };
    }
    const scopedTicket = signEdgeTenantTicket({
      userId,
      role: 'member',
      purpose: 'vault',
      quotaLimitBytes: Math.max(orgSession.effectiveQuotaBytes || 0, DEFAULT_APPROVED_QUOTA_BYTES),
      usedBytes: orgSession.usedBytes || 0,
      scopeType: 'org',
      organizationId: orgSession.organizationId,
      orgSlug: orgSession.orgSlug,
      allowedOrgSlugs: [orgSession.orgSlug],
      allowedPrefix: STUDIO_VAULT_ROOT,
      readOnly: false,
      ttlMs: VAULT_TICKET_TTL_MS,
    });
    return { edgeBase, ticket: scopedTicket.ticket };
  }

  const userSession = await issueUserStorageSession(supabase, userId);
  if (userSession.isApprovedForStorage && userSession.effectiveQuotaBytes > 0) {
    return { edgeBase, ticket: userSession.vaultTicket.ticket };
  }

  const personalStudioTicket = signEdgeTenantTicket({
    userId,
    role: 'member',
    purpose: 'vault',
    quotaLimitBytes: Math.max(userSession.effectiveQuotaBytes || 0, DEFAULT_APPROVED_QUOTA_BYTES),
    usedBytes: userSession.profile?.used_bytes || 0,
    scopeType: 'user',
    allowedPrefix: STUDIO_VAULT_ROOT,
    readOnly: false,
    ttlMs: VAULT_TICKET_TTL_MS,
  });
  return { edgeBase, ticket: personalStudioTicket.ticket };
}

async function callEdgeTenantEndpoint(
  edgeBase: string,
  ticket: string,
  endpoint: '/api/tenant/mkdir' | '/api/tenant/move' | '/api/tenant/rename',
  body: Record<string, unknown>
): Promise<{ ok: boolean; edgeOffline: boolean; error?: string }> {
  try {
    const res = await fetch(`${edgeBase}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-ticket': ticket,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(EDGE_TIMEOUT_MS),
    });

    if (res.status >= 502) {
      return { ok: false, edgeOffline: true, error: `Edge offline (${res.status})` };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, edgeOffline: false, error: data?.error || `HTTP ${res.status}` };
    }
    return { ok: true, edgeOffline: false };
  } catch (err) {
    return {
      ok: false,
      edgeOffline: true,
      error: err instanceof Error ? err.message : 'Edge indisponível',
    };
  }
}

async function callEdgeMoveToTrash(
  edgeBase: string,
  ticket: string,
  relPath: string
): Promise<{ ok: boolean; edgeOffline: boolean; error?: string }> {
  try {
    const params = new URLSearchParams({ path: relPath });
    const res = await fetch(`${edgeBase}/api/tenant/entry?${params.toString()}`, {
      method: 'DELETE',
      headers: { 'x-tenant-ticket': ticket },
      signal: AbortSignal.timeout(EDGE_TIMEOUT_MS),
    });
    if (res.status >= 502) {
      return { ok: false, edgeOffline: true, error: `Edge offline (${res.status})` };
    }
    if (res.status === 404) {
      return { ok: true, edgeOffline: false };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, edgeOffline: false, error: data?.error || `HTTP ${res.status}` };
    }
    return { ok: true, edgeOffline: false };
  } catch (err) {
    return {
      ok: false,
      edgeOffline: true,
      error: err instanceof Error ? err.message : 'Edge indisponível',
    };
  }
}

async function loadScopedFoldersMap(
  supabase: SupabaseClient,
  organizationId: string | null,
  ownerUserId: string
): Promise<Map<string, StudioFolderNodeRef>> {
  let query = supabase
    .from('studio_project_folders')
    .select('id, name, parent_folder_id');

  if (organizationId) {
    query = query.eq('organization_id', organizationId);
  } else {
    query = query.is('organization_id', null).eq('owner_user_id', ownerUserId);
  }

  const { data } = await query;
  const map = new Map<string, StudioFolderNodeRef>();
  for (const row of data || []) {
    map.set(row.id, row as StudioFolderNodeRef);
  }
  return map;
}

export interface MirrorSyncResult {
  vaultRelativePath: string | null;
  vaultSyncStatus: VaultSyncStatus;
  edgeOffline: boolean;
}

/**
 * Espelha ou reconcilia a pasta de um projeto no Cofre (`Studio/<Pasta(s)>/<Projeto>`).
 * Quando o Edge está offline (503), preserva o último `vault_relative_path` sincronizado e marca `pending`.
 */
export async function syncStudioProjectVaultMirror(
  supabase: SupabaseClient,
  userId: string,
  projectId: string
): Promise<MirrorSyncResult> {
  const { data: project } = await supabase
    .from('studio_projects')
    .select('id, title, organization_id, created_by, folder_id, vault_relative_path')
    .eq('id', projectId)
    .maybeSingle();

  if (!project) {
    return { vaultRelativePath: null, vaultSyncStatus: 'error', edgeOffline: false };
  }

  const foldersMap = await loadScopedFoldersMap(
    supabase,
    project.organization_id || null,
    project.created_by || userId
  );
  const chain = resolveFolderChain(project.folder_id, foldersMap);
  const targetPath = buildStudioProjectVaultPath(project, chain);
  const lastSyncedPath = project.vault_relative_path || null;

  const authEdge = await mintStudioMirrorTicket(supabase, userId, project.organization_id || null);
  if (!authEdge) {
    await supabase
      .from('studio_projects')
      .update({ vault_sync_status: 'pending' })
      .eq('id', projectId);
    return { vaultRelativePath: lastSyncedPath, vaultSyncStatus: 'pending', edgeOffline: true };
  }

  let res: { ok: boolean; edgeOffline: boolean; error?: string };
  if (lastSyncedPath && lastSyncedPath !== targetPath) {
    res = await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/move', {
      oldPath: lastSyncedPath,
      newPath: targetPath,
    });
    if (!res.ok && !res.edgeOffline) {
      res = await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/mkdir', {
        path: `${targetPath}/branches`,
      });
    }
  } else {
    res = await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/mkdir', {
      path: `${targetPath}/branches`,
    });
  }

  if (res.ok) {
    await supabase
      .from('studio_projects')
      .update({
        vault_relative_path: targetPath,
        vault_sync_status: 'synced',
      })
      .eq('id', projectId);
    return { vaultRelativePath: targetPath, vaultSyncStatus: 'synced', edgeOffline: false };
  }

  const nextStatus: VaultSyncStatus = res.edgeOffline ? 'pending' : 'error';
  await supabase
    .from('studio_projects')
    .update({ vault_sync_status: nextStatus })
    .eq('id', projectId);

  return {
    vaultRelativePath: lastSyncedPath,
    vaultSyncStatus: nextStatus,
    edgeOffline: res.edgeOffline,
  };
}

/**
 * Espelha ou reconcilia uma `studio_project_folders` no Cofre (`Studio/<Pasta(s)>`).
 */
export async function syncStudioFolderVaultMirror(
  supabase: SupabaseClient,
  userId: string,
  folderId: string
): Promise<MirrorSyncResult> {
  const { data: folder } = await supabase
    .from('studio_project_folders')
    .select('id, name, organization_id, owner_user_id, parent_folder_id, vault_relative_path')
    .eq('id', folderId)
    .maybeSingle();

  if (!folder) {
    return { vaultRelativePath: null, vaultSyncStatus: 'error', edgeOffline: false };
  }

  const foldersMap = await loadScopedFoldersMap(
    supabase,
    folder.organization_id || null,
    folder.owner_user_id || userId
  );
  const chain = resolveFolderChain(folder.id, foldersMap);
  const targetPath = buildStudioFolderVaultPath(chain);
  const lastSyncedPath = folder.vault_relative_path || null;

  const authEdge = await mintStudioMirrorTicket(supabase, userId, folder.organization_id || null);
  if (!authEdge) {
    await supabase
      .from('studio_project_folders')
      .update({ vault_sync_status: 'pending' })
      .eq('id', folderId);
    return { vaultRelativePath: lastSyncedPath, vaultSyncStatus: 'pending', edgeOffline: true };
  }

  let res: { ok: boolean; edgeOffline: boolean; error?: string };
  if (lastSyncedPath && lastSyncedPath !== targetPath) {
    res = await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/move', {
      oldPath: lastSyncedPath,
      newPath: targetPath,
    });
    if (!res.ok && !res.edgeOffline) {
      res = await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/mkdir', {
        path: targetPath,
      });
    }
  } else {
    res = await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/mkdir', {
      path: targetPath,
    });
  }

  if (res.ok) {
    await supabase
      .from('studio_project_folders')
      .update({
        vault_relative_path: targetPath,
        vault_sync_status: 'synced',
      })
      .eq('id', folderId);
    return { vaultRelativePath: targetPath, vaultSyncStatus: 'synced', edgeOffline: false };
  }

  const nextStatus: VaultSyncStatus = res.edgeOffline ? 'pending' : 'error';
  await supabase
    .from('studio_project_folders')
    .update({ vault_sync_status: nextStatus })
    .eq('id', folderId);

  return {
    vaultRelativePath: lastSyncedPath,
    vaultSyncStatus: nextStatus,
    edgeOffline: res.edgeOffline,
  };
}

/**
 * Espelha criação, merge ou exclusão não-destrutiva (`.trash/`) de branch (canvas ou documento)
 * dentro de `Studio/<Pasta(s)>/<Projeto>/branches/<branch>/`.
 */
export async function syncStudioBranchVaultMirror(
  supabase: SupabaseClient,
  userId: string,
  projectId: string,
  branchName: string,
  action: 'upsert' | 'merge' | 'trash'
): Promise<MirrorSyncResult> {
  const { data: project } = await supabase
    .from('studio_projects')
    .select('id, title, organization_id, created_by, folder_id, vault_relative_path')
    .eq('id', projectId)
    .maybeSingle();

  if (!project) {
    return { vaultRelativePath: null, vaultSyncStatus: 'error', edgeOffline: false };
  }

  let projectVaultPath = project.vault_relative_path || null;
  if (!projectVaultPath) {
    const projectSync = await syncStudioProjectVaultMirror(supabase, userId, projectId);
    projectVaultPath = projectSync.vaultRelativePath;
    if (!projectVaultPath) {
      return projectSync;
    }
  }

  const authEdge = await mintStudioMirrorTicket(supabase, userId, project.organization_id || null);
  if (!authEdge) {
    await supabase
      .from('studio_projects')
      .update({ vault_sync_status: 'pending' })
      .eq('id', projectId);
    return { vaultRelativePath: projectVaultPath, vaultSyncStatus: 'pending', edgeOffline: true };
  }

  const branchPath = buildStudioBranchVaultPath(projectVaultPath, branchName);
  if (action === 'trash') {
    const trashRes = await callEdgeMoveToTrash(authEdge.edgeBase, authEdge.ticket, branchPath);
    return {
      vaultRelativePath: branchPath,
      vaultSyncStatus: trashRes.ok ? 'synced' : trashRes.edgeOffline ? 'pending' : 'error',
      edgeOffline: trashRes.edgeOffline,
    };
  }

  const targetBranchDir =
    action === 'merge' ? buildStudioBranchVaultPath(projectVaultPath, 'main') : branchPath;
  const res = await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/mkdir', {
    path: targetBranchDir,
  });

  if (action === 'merge') {
    await callEdgeTenantEndpoint(authEdge.edgeBase, authEdge.ticket, '/api/tenant/mkdir', {
      path: branchPath,
    });
  }

  return {
    vaultRelativePath: targetBranchDir,
    vaultSyncStatus: res.ok ? 'synced' : res.edgeOffline ? 'pending' : 'error',
    edgeOffline: res.edgeOffline,
  };
}

/**
 * Move uma pasta ou projeto do Studio para `.trash/` no Cofre (nunca apaga permanentemente).
 */
export async function trashStudioVaultPath(
  supabase: SupabaseClient,
  userId: string,
  organizationId: string | null,
  vaultRelativePath: string | null | undefined
): Promise<{ ok: boolean; edgeOffline: boolean }> {
  if (!vaultRelativePath) return { ok: true, edgeOffline: false };
  const authEdge = await mintStudioMirrorTicket(supabase, userId, organizationId);
  if (!authEdge) return { ok: false, edgeOffline: true };
  const res = await callEdgeMoveToTrash(authEdge.edgeBase, authEdge.ticket, vaultRelativePath);
  return { ok: res.ok, edgeOffline: res.edgeOffline };
}

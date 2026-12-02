// Este programa é um software livre (Licença AGPLv3)
// Helpers puros para árvore do Drive Pré-Montado da Organização (3 Pilares + Equipes/<id> + Atalhos Virtuais V3-Q7).

import {
  ORG_DRIVE_CANONICAL_FOLDERS,
  ORG_DRIVE_PATHS,
  isP7AProtectedDrivePath,
  normalizeOrgDrivePath,
  resolveVirtualShortcutPath,
  type VirtualShortcutRecord,
} from './org-drive-paths';

export interface OrgDriveSubteamRef {
  id: string;
  name: string;
  color?: string | null;
}

export interface OrgDriveIndexRow {
  relative_path: string;
  filename: string;
  mime_type?: string | null;
  size_bytes?: number | null;
  is_directory: boolean;
  display_name_snapshot?: string | null;
  is_virtual_shortcut?: boolean | null;
  shortcut_target_path?: string | null;
  shortcut_target_org_id?: string | null;
  organization_id?: string | null;
  updated_at?: string | null;
}

export interface OrgDriveEdgeEntry {
  name: string;
  path?: string;
  relativePath?: string;
  kind?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface OrgDriveBreadcrumb {
  label: string;
  path: string;
}

export interface OrgDriveFolderItem {
  name: string;
  displayName: string;
  path: string;
  resolvedPath: string;
  isVirtualShortcut: boolean;
  shortcutTargetDisplayName?: string | null;
  shortcutError?: string | null;
  requiresP7AApproval: boolean;
  isSubteamFolder: boolean;
  subteamColor?: string | null;
  fromCache: boolean;
}

export interface OrgDriveFileItem {
  name: string;
  displayName: string;
  path: string;
  resolvedPath: string;
  kind: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
  requiresP7AApproval: boolean;
  thumbUrl?: string | null;
  streamUrl?: string | null;
  fromCache: boolean;
  updatedAt?: string | null;
}

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeCompare(value: string): string {
  return normalizeOrgDrivePath(value).normalize('NFC').toLocaleLowerCase('pt-BR');
}

function getParentPath(relPath: string): string {
  const norm = normalizeOrgDrivePath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

function getLeafName(relPath: string): string {
  const norm = normalizeOrgDrivePath(relPath);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

/**
 * Resolve o rótulo humano para um caminho físico/virtual sem expor UUID na UI.
 */
export function resolveHumanDisplayName(
  relativePath: string,
  subteamsById: Map<string, OrgDriveSubteamRef>,
  snapshotByNormPath: Map<string, string>,
  fallbackName?: string
): string {
  const clean = normalizeOrgDrivePath(relativePath);
  const norm = normalizeCompare(clean);

  const snapshot = snapshotByNormPath.get(norm);
  if (snapshot && !UUID_LIKE_RE.test(snapshot.trim())) {
    return snapshot.trim();
  }

  const segments = clean.split('/');
  if (
    segments.length === 2 &&
    normalizeCompare(segments[0]) === normalizeCompare(ORG_DRIVE_PATHS.SUBTEAMS_ROOT)
  ) {
    const subteam = subteamsById.get(segments[1]);
    if (subteam?.name) return subteam.name;
    if (UUID_LIKE_RE.test(segments[1])) return 'Subequipe';
  }

  const leaf = fallbackName || getLeafName(clean);
  if (UUID_LIKE_RE.test(leaf.trim())) {
    const subteam = subteamsById.get(leaf.trim());
    return subteam?.name || 'Subequipe';
  }
  return leaf;
}

/**
 * Monta breadcrumbs legíveis para a UI (substituindo `<subteam_id>` por `display_name_snapshot` / nome da subequipe).
 */
export function buildOrgDriveBreadcrumbs(
  currentFolderPath: string,
  subteams: readonly OrgDriveSubteamRef[],
  indexRows: readonly OrgDriveIndexRow[],
  rootLabel = 'Drive da Organização'
): OrgDriveBreadcrumb[] {
  const clean = normalizeOrgDrivePath(currentFolderPath);
  const breadcrumbs: OrgDriveBreadcrumb[] = [{ label: rootLabel, path: '' }];
  if (!clean) return breadcrumbs;

  const subteamsById = new Map(subteams.map((s) => [s.id, s]));
  const snapshotByNormPath = new Map<string, string>();
  for (const row of indexRows) {
    if (row.display_name_snapshot?.trim()) {
      snapshotByNormPath.set(normalizeCompare(row.relative_path), row.display_name_snapshot.trim());
    }
  }

  const parts = clean.split('/');
  for (let i = 0; i < parts.length; i++) {
    const partialPath = parts.slice(0, i + 1).join('/');
    breadcrumbs.push({
      label: resolveHumanDisplayName(partialPath, subteamsById, snapshotByNormPath, parts[i]),
      path: partialPath,
    });
  }
  return breadcrumbs;
}

/**
 * Monta pastas e arquivos de uma pasta do Drive Pré-Montado combinando:
 * - Estrutura canônica (3 Pilares + Equipes + studio)
 * - Subequipes (`Equipes/<subteam_id>/` sempre exibidas com `display_name_snapshot`)
 * - Atalhos virtuais (`V3-Q7`) resolvidos via `resolveVirtualShortcutPath()`
 * - Listagem viva do Edge ou fallback cacheado via `user_files_index` (quando Edge está 503/offline).
 */
export function assembleOrgDriveEntries(params: {
  organizationId: string;
  currentVirtualFolder: string;
  resolvedPhysicalFolder: string;
  subteams: readonly OrgDriveSubteamRef[];
  indexRows: readonly OrgDriveIndexRow[];
  edgeFolders?: readonly OrgDriveEdgeEntry[];
  edgeFiles?: readonly OrgDriveEdgeEntry[];
  edgeOnline: boolean;
}): {
  folders: OrgDriveFolderItem[];
  files: OrgDriveFileItem[];
} {
  const {
    organizationId,
    currentVirtualFolder,
    resolvedPhysicalFolder,
    subteams,
    indexRows,
    edgeFolders = [],
    edgeFiles = [],
    edgeOnline,
  } = params;

  const cleanVirtual = normalizeOrgDrivePath(currentVirtualFolder);
  const cleanPhysical = normalizeOrgDrivePath(resolvedPhysicalFolder);
  const subteamsById = new Map(subteams.map((s) => [s.id, s]));
  const snapshotByNormPath = new Map<string, string>();

  const shortcuts: VirtualShortcutRecord[] = [];
  for (const row of indexRows) {
    if (row.display_name_snapshot?.trim()) {
      snapshotByNormPath.set(normalizeCompare(row.relative_path), row.display_name_snapshot.trim());
    }
    if (row.is_virtual_shortcut) {
      shortcuts.push({
        relative_path: row.relative_path,
        organization_id: row.organization_id ?? organizationId,
        is_virtual_shortcut: true,
        shortcut_target_path: row.shortcut_target_path,
        shortcut_target_org_id: row.shortcut_target_org_id,
        display_name_snapshot: row.display_name_snapshot,
      });
    }
  }

  const folderMap = new Map<string, OrgDriveFolderItem>();
  const registerFolder = (
    virtualPath: string,
    opts?: {
      displayName?: string;
      isVirtualShortcut?: boolean;
      fromCache?: boolean;
      subteamColor?: string | null;
      isSubteamFolder?: boolean;
    }
  ) => {
    const cleanPath = normalizeOrgDrivePath(virtualPath);
    if (!cleanPath) return;
    const key = normalizeCompare(cleanPath);
    if (folderMap.has(key)) return;

    const resolved = resolveVirtualShortcutPath(cleanPath, shortcuts, {
      currentOrgId: organizationId,
      maxDepth: 1,
    });

    const isShortcut = Boolean(opts?.isVirtualShortcut || (resolved.ok && resolved.wasShortcut));
    const resolvedPath = resolved.ok ? resolved.resolvedPath : cleanPath;
    const displayName =
      opts?.displayName?.trim() && !UUID_LIKE_RE.test(opts.displayName.trim())
        ? opts.displayName.trim()
        : resolveHumanDisplayName(cleanPath, subteamsById, snapshotByNormPath);

    const shortcutTargetDisplayName =
      isShortcut && resolved.ok
        ? resolveHumanDisplayName(resolved.resolvedPath, subteamsById, snapshotByNormPath)
        : null;

    folderMap.set(key, {
      name: getLeafName(cleanPath),
      displayName,
      path: cleanPath,
      resolvedPath,
      isVirtualShortcut: isShortcut,
      shortcutTargetDisplayName,
      shortcutError: resolved.ok ? null : resolved.error,
      requiresP7AApproval: resolved.ok
        ? resolved.requiresP7AApproval
        : isP7AProtectedDrivePath(cleanPath),
      isSubteamFolder: Boolean(opts?.isSubteamFolder),
      subteamColor: opts?.subteamColor ?? null,
      fromCache: Boolean(opts?.fromCache),
    });
  };

  // 1. Filhos canônicos pré-montados dos 3 Pilares e `studio`
  for (const canonical of ORG_DRIVE_CANONICAL_FOLDERS) {
    if (normalizeCompare(getParentPath(canonical)) === normalizeCompare(cleanPhysical)) {
      const childLeaf = getLeafName(canonical);
      const virtualChildPath = cleanVirtual ? `${cleanVirtual}/${childLeaf}` : childLeaf;
      registerFolder(virtualChildPath, {
        displayName: childLeaf,
        fromCache: !edgeOnline,
      });
    }
  }

  // 2. Filhos de subequipes dentro de `Equipes/` (exibe `subteam.name` / `display_name_snapshot`, zero UUID)
  if (normalizeCompare(cleanPhysical) === normalizeCompare(ORG_DRIVE_PATHS.SUBTEAMS_ROOT)) {
    for (const subteam of subteams) {
      const physicalSubPath = `${ORG_DRIVE_PATHS.SUBTEAMS_ROOT}/${subteam.id}`;
      const virtualSubPath = cleanVirtual ? `${cleanVirtual}/${subteam.id}` : physicalSubPath;
      registerFolder(virtualSubPath, {
        displayName:
          snapshotByNormPath.get(normalizeCompare(physicalSubPath)) || subteam.name || 'Subequipe',
        isSubteamFolder: true,
        subteamColor: subteam.color ?? null,
        fromCache: !edgeOnline,
      });
    }
  }

  // 3. Pastas e atalhos virtuais indexados no Supabase (`user_files_index`)
  for (const row of indexRows) {
    if (!row.is_directory && !row.is_virtual_shortcut) continue;
    const rowPath = normalizeOrgDrivePath(row.relative_path);
    if (normalizeCompare(getParentPath(rowPath)) !== normalizeCompare(cleanPhysical)) continue;

    const childLeaf = getLeafName(rowPath);
    const virtualChildPath = cleanVirtual ? `${cleanVirtual}/${childLeaf}` : rowPath;
    registerFolder(virtualChildPath, {
      displayName: row.display_name_snapshot || undefined,
      isVirtualShortcut: Boolean(row.is_virtual_shortcut),
      fromCache: !edgeOnline,
    });
  }

  // 4. Pastas vivas vindas do Edge (`GET /api/tenant/list`) quando online
  if (edgeOnline) {
    for (const ef of edgeFolders) {
      const leaf = normalizeOrgDrivePath(ef.name);
      if (!leaf) continue;
      const virtualChildPath = cleanVirtual ? `${cleanVirtual}/${leaf}` : leaf;
      const physicalChildPath = cleanPhysical ? `${cleanPhysical}/${leaf}` : leaf;
      const isSubteamFolder =
        normalizeCompare(cleanPhysical) === normalizeCompare(ORG_DRIVE_PATHS.SUBTEAMS_ROOT);
      registerFolder(virtualChildPath, {
        displayName: resolveHumanDisplayName(physicalChildPath, subteamsById, snapshotByNormPath, leaf),
        isSubteamFolder,
        subteamColor: isSubteamFolder ? subteamsById.get(leaf)?.color ?? null : null,
        fromCache: false,
      });
    }
  }

  // 5. Arquivos (Edge ao vivo se online; senão cache de `user_files_index`)
  const fileMap = new Map<string, OrgDriveFileItem>();

  if (edgeOnline) {
    for (const ef of edgeFiles) {
      const cleanName = String(ef.name || '').trim();
      if (!cleanName) continue;
      const physicalFilePath = normalizeOrgDrivePath(
        ef.path || ef.relativePath || (cleanPhysical ? `${cleanPhysical}/${cleanName}` : cleanName)
      );
      const virtualFilePath = cleanVirtual ? `${cleanVirtual}/${cleanName}` : cleanName;
      fileMap.set(normalizeCompare(virtualFilePath), {
        name: cleanName,
        displayName:
          snapshotByNormPath.get(normalizeCompare(physicalFilePath)) || cleanName,
        path: virtualFilePath,
        resolvedPath: physicalFilePath,
        kind: ef.kind || 'file',
        mimeType: ef.mimeType ?? null,
        sizeBytes: ef.sizeBytes ?? null,
        requiresP7AApproval: isP7AProtectedDrivePath(physicalFilePath),
        fromCache: false,
      });
    }
  }

  for (const row of indexRows) {
    if (row.is_directory || row.is_virtual_shortcut) continue;
    const rowPath = normalizeOrgDrivePath(row.relative_path);
    if (normalizeCompare(getParentPath(rowPath)) !== normalizeCompare(cleanPhysical)) continue;
    const virtualFilePath = cleanVirtual
      ? `${cleanVirtual}/${getLeafName(rowPath)}`
      : rowPath;
    const key = normalizeCompare(virtualFilePath);
    if (fileMap.has(key)) {
      const existing = fileMap.get(key)!;
      if (row.display_name_snapshot?.trim()) {
        existing.displayName = row.display_name_snapshot.trim();
      }
      if (row.updated_at) existing.updatedAt = row.updated_at;
      continue;
    }
    if (!edgeOnline) {
      fileMap.set(key, {
        name: row.filename || getLeafName(rowPath),
        displayName: row.display_name_snapshot?.trim() || row.filename || getLeafName(rowPath),
        path: virtualFilePath,
        resolvedPath: rowPath,
        kind: row.mime_type?.startsWith('image/')
          ? 'image'
          : row.mime_type?.startsWith('video/')
          ? 'video'
          : 'file',
        mimeType: row.mime_type ?? null,
        sizeBytes: row.size_bytes ?? null,
        requiresP7AApproval: isP7AProtectedDrivePath(rowPath),
        fromCache: true,
        updatedAt: row.updated_at ?? null,
      });
    }
  }

  const folders = Array.from(folderMap.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName, 'pt-BR')
  );
  const files = Array.from(fileMap.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName, 'pt-BR')
  );

  return { folders, files };
}

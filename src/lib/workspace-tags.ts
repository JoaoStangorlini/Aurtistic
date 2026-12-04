// Este programa é um software livre (Licença AGPLv3)

export type TagEntityType = 'task' | 'project' | 'folder' | 'vault_entry' | 'notebook_entry';

export interface WorkspaceTag {
  id: string;
  name: string;
  slug: string;
  color: string;
  organization_id: string | null;
  owner_user_id: string;
  created_at?: string;
}

export interface WorkspaceTagLink {
  id: string;
  tag_id: string;
  entity_type: TagEntityType;
  entity_id: string;
  entity_label: string | null;
  entity_path: string | null;
  organization_id: string | null;
  owner_user_id: string;
  tag?: WorkspaceTag | null;
}

export type GlobalSearchCategory = 'task' | 'project' | 'folder' | 'vault_entry' | 'notebook_entry';

export interface GlobalSearchResultItem {
  id: string;
  category: GlobalSearchCategory;
  categoryLabel: 'Tarefa' | 'Projeto' | 'Pasta' | 'Cofre' | 'Caderno';
  title: string;
  subtitle: string;
  href: string;
  scopeType: 'personal' | 'org';
  scopeLabel: string;
  organizationId: string | null;
  tags: Array<{ id: string; name: string; slug: string; color: string }>;
}

export interface GlobalSearchResponse {
  ok: boolean;
  error?: string;
  query: string;
  tagFilters: string[];
  textQuery: string;
  results: {
    task: GlobalSearchResultItem[];
    project: GlobalSearchResultItem[];
    folder: GlobalSearchResultItem[];
    vault_entry: GlobalSearchResultItem[];
    notebook_entry: GlobalSearchResultItem[];
  };
  suggestedTags: Array<WorkspaceTag & { scopeLabel: string }>;
}

export const WORKSPACE_TAG_PALETTE = [
  '#FFCC00',
  '#38BDF8',
  '#34D399',
  '#A78BFA',
  '#F472B6',
  '#FB923C',
  '#F87171',
  '#94A3B8',
] as const;

export function normalizeTagSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 64);
}

export function normalizeTagColor(raw?: string | null): string {
  const val = (raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(val)) return val.toUpperCase();
  return '#FFCC00';
}

export function buildVaultEntityId(
  organizationId: string | null | undefined,
  relativePath: string
): string {
  const cleanPath = relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (organizationId) {
    return `org:${organizationId}:${cleanPath}`;
  }
  return `personal:${cleanPath}`;
}

export function parseVaultEntityId(
  entityId: string
): { scope: 'personal' | 'org'; organizationId: string | null; relativePath: string } | null {
  if (entityId.startsWith('personal:')) {
    return {
      scope: 'personal',
      organizationId: null,
      relativePath: entityId.slice('personal:'.length),
    };
  }
  if (entityId.startsWith('org:')) {
    const rest = entityId.slice('org:'.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) return null;
    const orgId = rest.slice(0, sep);
    const rel = rest.slice(sep + 1);
    return {
      scope: 'org',
      organizationId: orgId,
      relativePath: rel,
    };
  }
  return null;
}

export function parseGlobalSearchQuery(rawQuery: string): {
  tagFilters: string[];
  textQuery: string;
} {
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
  const tagFilters: string[] = [];
  const textParts: string[] = [];

  for (const token of tokens) {
    if (token.startsWith('#') && token.length > 1) {
      const slug = normalizeTagSlug(token);
      if (slug && !tagFilters.includes(slug)) {
        tagFilters.push(slug);
      }
    } else {
      textParts.push(token);
    }
  }

  return {
    tagFilters,
    textQuery: textParts.join(' ').trim(),
  };
}

export function isScopeAuthorized(
  userId: string,
  authorizedOrgIds: ReadonlySet<string>,
  recordOrgId: string | null | undefined,
  recordOwnerId: string | null | undefined
): boolean {
  if (recordOrgId) {
    return authorizedOrgIds.has(recordOrgId);
  }
  return Boolean(recordOwnerId && recordOwnerId === userId);
}

export interface ProjectVisibilityCandidate {
  id: string;
  organization_id: string | null;
  created_by: string | null;
  visibility?: 'org' | 'subteam' | 'admin_only' | string | null;
  subteam_id?: string | null;
}

export interface OrgMembershipContext {
  role: string;
  subteam_id: string | null;
  leadSubteamIds: ReadonlySet<string>;
}

export function canUserViewProjectCandidate(
  userId: string,
  isGlobalAdmin: boolean,
  project: ProjectVisibilityCandidate,
  membershipsByOrg: ReadonlyMap<string, OrgMembershipContext>
): boolean {
  if (isGlobalAdmin) return true;
  if (!project.organization_id) {
    return project.created_by === userId;
  }
  const membership = membershipsByOrg.get(project.organization_id);
  if (!membership) return false;

  const vis = project.visibility || 'org';
  if (vis === 'org') return true;
  if (membership.role === 'admin') return true;
  if (vis === 'admin_only') return false;
  if (vis === 'subteam') {
    if (project.created_by === userId) return true;
    if (!project.subteam_id) return false;
    return (
      membership.subteam_id === project.subteam_id ||
      membership.leadSubteamIds.has(project.subteam_id)
    );
  }
  return false;
}

export function buildVaultBrowseHref(
  organizationId: string | null,
  relativePath: string | null | undefined,
  isDirectory?: boolean
): string {
  const clean = (relativePath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  let folderPath = clean;
  if (clean && isDirectory === false) {
    const idx = clean.lastIndexOf('/');
    folderPath = idx >= 0 ? clean.slice(0, idx) : '';
  }
  const params = new URLSearchParams();
  if (organizationId) params.set('org', organizationId);
  if (folderPath) params.set('folder', folderPath);
  const qs = params.toString();
  return qs ? `/studio?${qs}` : '/studio';
}

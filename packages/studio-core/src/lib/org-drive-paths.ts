// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/org-drive-paths.ts
// Fonte única canônica de caminhos do Drive da Organização (alinhada 100% à Migration 21).

import type { StudioProjectType, StudioPublishAuditTarget } from '../types/studio-projects';

/**
 * Pastas canônicas do Drive da Organização.
 * Espelho exato de `public.provision_org_drive_folders()` na Migration 21.
 */
export const ORG_DRIVE_PATHS = {
  TEAM_ROOT: '1 - Equipe',
  ADMIN_ROOT: '2 - Administração',
  ADMIN_MATERIAL_REQUESTS: '2 - Administração/Reposição de Materiais',
  COMM_ROOT: '3 - Comunicação',
  COMM_SCRIPTS_PROPOSALS: '3 - Comunicação/Roteiros & Propostas',
  COMM_INSTAGRAM: '3 - Comunicação/Instagram',
  COMM_POSTERS_FLYERS: '3 - Comunicação/Posters & Panfletos',
  COMM_VIDEOS: '3 - Comunicação/Vídeos',
  COMM_VIDEOS_RAW: '3 - Comunicação/Vídeos/brutos',
  COMM_STUDIO_PROJECTS: '3 - Comunicação/Projetos Studio',
  COMM_MUSIC_AUDIO_BANK: '3 - Comunicação/Banco de Músicas & Áudio',
  SUBTEAMS_ROOT: 'Equipes',
  STUDIO_ROOT: 'studio',
  STUDIO_READY: 'studio/prontos',
  STUDIO_TEMPLATES: 'studio/modelos',
  STUDIO_DRAFTS: 'studio/rascunhos',
} as const;

export type OrgDrivePathKey = keyof typeof ORG_DRIVE_PATHS;
export type OrgDriveCanonicalPath = (typeof ORG_DRIVE_PATHS)[OrgDrivePathKey];

/**
 * Lista ordenada idêntica ao array `v_canonical_folders` de `provision_org_drive_folders()` (Migration 21).
 */
export const ORG_DRIVE_CANONICAL_FOLDERS: readonly OrgDriveCanonicalPath[] = [
  ORG_DRIVE_PATHS.TEAM_ROOT,
  ORG_DRIVE_PATHS.ADMIN_ROOT,
  ORG_DRIVE_PATHS.ADMIN_MATERIAL_REQUESTS,
  ORG_DRIVE_PATHS.COMM_ROOT,
  ORG_DRIVE_PATHS.COMM_SCRIPTS_PROPOSALS,
  ORG_DRIVE_PATHS.COMM_INSTAGRAM,
  ORG_DRIVE_PATHS.COMM_POSTERS_FLYERS,
  ORG_DRIVE_PATHS.COMM_VIDEOS,
  ORG_DRIVE_PATHS.COMM_VIDEOS_RAW,
  ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS,
  ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK,
  ORG_DRIVE_PATHS.SUBTEAMS_ROOT,
  ORG_DRIVE_PATHS.STUDIO_ROOT,
  ORG_DRIVE_PATHS.STUDIO_READY,
  ORG_DRIVE_PATHS.STUDIO_TEMPLATES,
] as const;

/**
 * Pastas oficiais protegidas pela trava P7-A (exigem `phase = 'aprovado'` ou override auditado).
 * Conforme seção 0.3 do Plano V4:
 * - `3 - Comunicação/Roteiros & Propostas`
 * - `3 - Comunicação/Instagram`
 * - `3 - Comunicação/Posters & Panfletos`
 * - `3 - Comunicação/Vídeos` (exceto subárvore `/brutos`, que é livre)
 * - `studio/prontos`
 */
export const ORG_DRIVE_P7A_PROTECTED_FOLDERS: readonly string[] = [
  ORG_DRIVE_PATHS.COMM_SCRIPTS_PROPOSALS,
  ORG_DRIVE_PATHS.COMM_INSTAGRAM,
  ORG_DRIVE_PATHS.COMM_POSTERS_FLYERS,
  ORG_DRIVE_PATHS.COMM_VIDEOS,
  ORG_DRIVE_PATHS.STUDIO_READY,
] as const;

/**
 * Subpastas explicitamente livres mesmo dentro de uma árvore protegida por P7-A.
 */
export const ORG_DRIVE_P7A_EXEMPT_SUBPATHS: readonly string[] = [
  ORG_DRIVE_PATHS.COMM_VIDEOS_RAW,
] as const;

/**
 * Pastas de trabalho livres (rascunhos, WIP, materiais brutos, subequipes e modelos).
 */
export const ORG_DRIVE_FREE_WORK_FOLDERS: readonly string[] = [
  ORG_DRIVE_PATHS.TEAM_ROOT,
  ORG_DRIVE_PATHS.ADMIN_ROOT,
  ORG_DRIVE_PATHS.ADMIN_MATERIAL_REQUESTS,
  ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS,
  ORG_DRIVE_PATHS.COMM_VIDEOS_RAW,
  ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK,
  ORG_DRIVE_PATHS.SUBTEAMS_ROOT,
  ORG_DRIVE_PATHS.STUDIO_TEMPLATES,
] as const;

/**
 * Espelho dos campos de atalho virtual em `public.user_files_index` (Migration 21).
 */
export interface VirtualShortcutRecord {
  relative_path: string;
  organization_id?: string | null;
  is_virtual_shortcut: boolean;
  shortcut_target_path?: string | null;
  shortcut_target_org_id?: string | null;
  display_name_snapshot?: string | null;
}

export type VirtualShortcutErrorCode =
  | 'INVALID_PATH'
  | 'INVALID_SHORTCUT_TARGET'
  | 'SHORTCUT_LOOP_DETECTED'
  | 'SHORTCUT_CHAIN_EXCEEDED';

export interface ResolvedVirtualShortcutSuccess {
  ok: true;
  wasShortcut: boolean;
  inputPath: string;
  resolvedPath: string;
  resolvedOrgId: string | null;
  matchedShortcutPath: string | null;
  displayNameSnapshot: string | null;
  requiresP7AApproval: boolean;
  auditTarget: StudioPublishAuditTarget;
  depth: 0 | 1;
}

export interface ResolvedVirtualShortcutFailure {
  ok: false;
  errorCode: VirtualShortcutErrorCode;
  error: string;
  inputPath: string;
}

export type ResolvedVirtualShortcutResult =
  | ResolvedVirtualShortcutSuccess
  | ResolvedVirtualShortcutFailure;

const SAFE_ID_SEGMENT_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * Normaliza um caminho relativo do Drive removendo barras invertidas, duplicadas e bordas.
 */
export function normalizeOrgDrivePath(rawPath: string): string {
  return String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .trim()
    .replace(/^\/+|\/+$/g, '');
}

/**
 * Valida se o caminho relativo é seguro contra path traversal (`..`), bytes NUL ou segmentos inválidos.
 */
export function isSafeOrgDrivePath(rawPath: string): boolean {
  const raw = String(rawPath || '');
  if (!raw.trim()) return false;
  if (raw.includes('\0') || raw.includes('\r') || raw.includes('\n')) return false;
  if (raw.trim().startsWith('/')) return false;

  const normalized = normalizeOrgDrivePath(raw);
  if (!normalized) return false;

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('..')) {
      return false;
    }
  }
  return true;
}

function normalizeForCompare(path: string): string {
  return normalizeOrgDrivePath(path).normalize('NFC').toLocaleLowerCase('pt-BR');
}

function isSameOrDescendantPath(candidatePath: string, basePath: string): boolean {
  const normCandidate = normalizeForCompare(candidatePath);
  const normBase = normalizeForCompare(basePath);
  if (!normCandidate || !normBase) return false;
  return normCandidate === normBase || normCandidate.startsWith(`${normBase}/`);
}

/**
 * Sanitiza um slug de pasta para uso em `3 - Comunicação/Projetos Studio/<slug>-<shortId>`.
 */
export function sanitizeStudioFolderSlug(title: string, fallback = 'projeto'): string {
  const ascii = String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii || fallback;
}

/**
 * Caminho físico imutável de uma subequipe: `Equipes/<subteam_id>` (zero renomeação física).
 */
export function buildSubteamDrivePath(subteamId: string, subPath?: string): string {
  const cleanId = String(subteamId || '').trim();
  if (!SAFE_ID_SEGMENT_REGEX.test(cleanId)) {
    throw new Error(`subteamId inválido para pasta do Drive: "${subteamId}"`);
  }
  const base = `${ORG_DRIVE_PATHS.SUBTEAMS_ROOT}/${cleanId}`;
  if (!subPath || !subPath.trim()) return base;

  if (!isSafeOrgDrivePath(subPath)) {
    throw new Error(`Subcaminho inválido para pasta de subequipe: "${subPath}"`);
  }
  return `${base}/${normalizeOrgDrivePath(subPath)}`;
}

/**
 * Caminho físico de trabalho de um projeto Studio:
 * `3 - Comunicação/Projetos Studio/<slug>-<shortId>[/<subFolder>]`
 */
export function buildStudioProjectDrivePath(
  titleOrSlug: string,
  projectId: string,
  subFolder?: 'wip' | 'exports' | string
): string {
  const cleanId = String(projectId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase();
  if (!cleanId) {
    throw new Error('projectId inválido para construir caminho de projeto no Drive.');
  }
  const slug = sanitizeStudioFolderSlug(titleOrSlug);
  const base = `${ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS}/${slug}-${cleanId}`;
  if (!subFolder || !subFolder.trim()) return base;

  if (!isSafeOrgDrivePath(subFolder)) {
    throw new Error(`Subpasta inválida para projeto Studio: "${subFolder}"`);
  }
  return `${base}/${normalizeOrgDrivePath(subFolder)}`;
}

/**
 * Retorna a pasta oficial padrão de entrega para cada `project_type` da Migration 21.
 */
export function getDefaultDeliveryFolderForProjectType(projectType: StudioProjectType): string {
  switch (projectType) {
    case 'insta_imagem':
    case 'insta_carrossel':
    case 'post':
      return ORG_DRIVE_PATHS.COMM_INSTAGRAM;
    case 'poster':
    case 'panfleto':
      return ORG_DRIVE_PATHS.COMM_POSTERS_FLYERS;
    case 'video':
      return ORG_DRIVE_PATHS.COMM_VIDEOS;
    case 'roteiro':
    case 'proposta':
    case 'texto':
    case 'latex':
      return ORG_DRIVE_PATHS.COMM_SCRIPTS_PROPOSALS;
    case 'campanha':
    case 'post_hub':
    default:
      return ORG_DRIVE_PATHS.STUDIO_READY;
  }
}

/**
 * Verifica se um caminho físico já resolvido exige aprovação final (`phase = 'aprovado'`) sob a trava P7-A.
 */
export function isP7AProtectedDrivePath(relativePath: string): boolean {
  const normalized = normalizeOrgDrivePath(relativePath);
  if (!normalized) return false;

  // Subárvores explicitamente isentas (ex.: 3 - Comunicação/Vídeos/brutos)
  for (const exempt of ORG_DRIVE_P7A_EXEMPT_SUBPATHS) {
    if (isSameOrDescendantPath(normalized, exempt)) {
      return false;
    }
  }

  for (const protectedFolder of ORG_DRIVE_P7A_PROTECTED_FOLDERS) {
    if (isSameOrDescendantPath(normalized, protectedFolder)) {
      return true;
    }
  }

  return false;
}

/**
 * Classifica o alvo de auditoria (`studio_publish_audit_log.target`) conforme o destino físico real.
 */
export function inferPublishAuditTargetForPath(resolvedPath: string): StudioPublishAuditTarget {
  if (isSameOrDescendantPath(resolvedPath, ORG_DRIVE_PATHS.STUDIO_TEMPLATES)) {
    return 'org_vault_modelos';
  }
  if (isSameOrDescendantPath(resolvedPath, ORG_DRIVE_PATHS.STUDIO_READY)) {
    return 'org_vault_prontos';
  }
  return 'org_drive_entrega';
}

function sameOrgScope(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

function findBestMatchingShortcut(
  cleanPath: string,
  shortcuts: readonly VirtualShortcutRecord[],
  orgId: string | null
): { shortcut: VirtualShortcutRecord; suffix: string } | null {
  const normInput = normalizeForCompare(cleanPath);
  let bestMatch: { shortcut: VirtualShortcutRecord; suffix: string; matchLen: number } | null = null;

  for (const item of shortcuts) {
    if (!item || item.is_virtual_shortcut !== true) continue;
    if (!sameOrgScope(item.organization_id, orgId)) continue;

    const rawShortcutPath = normalizeOrgDrivePath(item.relative_path);
    if (!rawShortcutPath) continue;

    const normShortcut = normalizeForCompare(rawShortcutPath);
    if (normInput === normShortcut) {
      if (!bestMatch || normShortcut.length > bestMatch.matchLen) {
        bestMatch = { shortcut: item, suffix: '', matchLen: normShortcut.length };
      }
    } else if (normInput.startsWith(`${normShortcut}/`)) {
      if (!bestMatch || normShortcut.length > bestMatch.matchLen) {
        // Preserva capitalização original do sufixo
        const originalSegments = cleanPath.split('/');
        const shortcutSegmentCount = rawShortcutPath.split('/').length;
        const suffix = originalSegments.slice(shortcutSegmentCount).join('/');
        bestMatch = { shortcut: item, suffix, matchLen: normShortcut.length };
      }
    }
  }

  return bestMatch ? { shortcut: bestMatch.shortcut, suffix: bestMatch.suffix } : null;
}

/**
 * Resolve um caminho de escrita/leitura contra atalhos virtuais (`user_files_index`) ANTES da trava P7-A.
 *
 * Garantias alinhadas à Migration 21 (`chk_user_files_virtual_shortcut_no_self_loop` e `prevent_virtual_shortcut_loops`):
 * 1. Rejeita caminhos inseguros (`..`, barra inicial, NUL).
 * 2. Profundidade máxima estritamente 1 (qualquer atalho apontando para outro atalho ou filho de atalho falha com `SHORTCUT_CHAIN_EXCEEDED`).
 * 3. Detecta auto-loop e loop pai↔filho (`SHORTCUT_LOOP_DETECTED`).
 * 4. Avalia `requiresP7AApproval` sobre o caminho FÍSICO resolvido (impede bypass de P7-A escrevendo em atalho de subequipe que aponta para `3 - Comunicação/Instagram`, por exemplo).
 */
export function resolveVirtualShortcutPath(
  inputPath: string,
  shortcuts: readonly VirtualShortcutRecord[],
  options: { currentOrgId?: string | null; maxDepth?: number } = {}
): ResolvedVirtualShortcutResult {
  const currentOrgId = options.currentOrgId ?? null;
  const maxDepth = Math.min(Math.max(options.maxDepth ?? 1, 0), 1);

  if (!isSafeOrgDrivePath(inputPath)) {
    return {
      ok: false,
      errorCode: 'INVALID_PATH',
      error: 'Caminho inválido ou inseguro para o Drive da organização.',
      inputPath: String(inputPath || ''),
    };
  }

  const cleanInput = normalizeOrgDrivePath(inputPath);
  const match = findBestMatchingShortcut(cleanInput, shortcuts, currentOrgId);

  if (!match) {
    return {
      ok: true,
      wasShortcut: false,
      inputPath: cleanInput,
      resolvedPath: cleanInput,
      resolvedOrgId: currentOrgId,
      matchedShortcutPath: null,
      displayNameSnapshot: null,
      requiresP7AApproval: isP7AProtectedDrivePath(cleanInput),
      auditTarget: inferPublishAuditTargetForPath(cleanInput),
      depth: 0,
    };
  }

  if (maxDepth < 1) {
    return {
      ok: false,
      errorCode: 'SHORTCUT_CHAIN_EXCEEDED',
      error: 'Resolução de atalho virtual excedeu a profundidade máxima permitida.',
      inputPath: cleanInput,
    };
  }

  const { shortcut, suffix } = match;
  const rawTarget = String(shortcut.shortcut_target_path || '');
  if (!isSafeOrgDrivePath(rawTarget)) {
    return {
      ok: false,
      errorCode: 'INVALID_SHORTCUT_TARGET',
      error: 'Destino do atalho virtual está ausente ou contém caminho inseguro.',
      inputPath: cleanInput,
    };
  }

  const cleanShortcutRel = normalizeOrgDrivePath(shortcut.relative_path);
  const cleanTarget = normalizeOrgDrivePath(rawTarget);
  const resolvedOrgId = shortcut.shortcut_target_org_id ?? shortcut.organization_id ?? currentOrgId;

  // 1. Proteção contra auto-loop e loop pai↔filho no mesmo escopo org
  if (
    sameOrgScope(resolvedOrgId, shortcut.organization_id ?? currentOrgId) &&
    (isSameOrDescendantPath(cleanTarget, cleanShortcutRel) ||
      isSameOrDescendantPath(cleanShortcutRel, cleanTarget))
  ) {
    return {
      ok: false,
      errorCode: 'SHORTCUT_LOOP_DETECTED',
      error: 'Loop detectado no atalho virtual (destino coincide ou contém a própria origem).',
      inputPath: cleanInput,
    };
  }

  const resolvedPath = suffix ? `${cleanTarget}/${suffix}` : cleanTarget;

  // 2. Proteção anti-cadeia (profundidade máx. 1): destino resolvido não pode cair em outro atalho virtual
  const chainedMatch = findBestMatchingShortcut(resolvedPath, shortcuts, resolvedOrgId);
  if (chainedMatch) {
    return {
      ok: false,
      errorCode: 'SHORTCUT_CHAIN_EXCEEDED',
      error:
        'Atalho virtual aponta para outro atalho virtual (profundidade máxima 1 excedida — proteção anti-loop).',
      inputPath: cleanInput,
    };
  }

  return {
    ok: true,
    wasShortcut: true,
    inputPath: cleanInput,
    resolvedPath,
    resolvedOrgId,
    matchedShortcutPath: cleanShortcutRel,
    displayNameSnapshot: shortcut.display_name_snapshot ?? null,
    requiresP7AApproval: isP7AProtectedDrivePath(resolvedPath),
    auditTarget: inferPublishAuditTargetForPath(resolvedPath),
    depth: 1,
  };
}

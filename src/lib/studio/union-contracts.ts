// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/union-contracts.ts
// Contratos compartilhados da União Aurtistic × HUB LabDiv (Wave 0 — M0).

import type { StudioProjectPhase, StudioProjectSummary } from '@/types/studio-projects';
import type { StudioDraft } from '@/components/organizacoes/studio/types';

export const HUB_PARTNERSHIP_PERSONAL_QUOTA_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB
export const HUB_ORG_DEFAULT_QUOTA_BYTES = 25 * 1024 * 1024 * 1024; // 25 GB
export const HUB_VAULT_CLOUDINARY_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MB
export const HUB_VAULT_MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB
export const HUB_FILE_VIEWER_MAX_INLINE_BYTES = 2 * 1024 * 1024; // 2 MB

export type HubThemeInitiative = 'hub' | 'labdiv' | 'show-da-fisica' | 'hs';
export type AurtisticMappedPalette = 'blue-red' | 'labdiv' | 'show-da-fisica' | 'hs';
export type ThemeOrigin = 'hub_inherited' | 'aurtistic_custom';

export interface HubThemeSyncPayload {
  initiativeTheme: HubThemeInitiative;
  colorMode: 'light' | 'dark';
  institution?: string;
}

export function mapHubInitiativeToAurtisticPalette(
  initiative: HubThemeInitiative | string | null | undefined
): AurtisticMappedPalette {
  const normalized = String(initiative || '').trim().toLowerCase();
  if (normalized === 'labdiv') return 'labdiv';
  if (normalized === 'show-da-fisica' || normalized === 'show_da_fisica') return 'show-da-fisica';
  if (normalized === 'hs' || normalized === 'hackerspace') return 'hs';
  return 'blue-red';
}

export type HubVaultScopeKind = 'personal' | 'org';

export interface HubVaultScopeOption {
  scope: HubVaultScopeKind;
  orgSlug?: string;
  label: string;
  hasAccess: boolean;
  quotaBytes: number;
  usedBytes: number;
}

export interface HubVaultFolderEntry {
  name: string;
  relPath: string;
  hasPin: boolean;
  isLocked: boolean;
  itemCount?: number;
}

export interface HubVaultFileEntry {
  name: string;
  relPath: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt?: string;
  thumbUrl?: string | null;
  hasPin: boolean;
  isPublishedCc?: boolean;
}

export interface HubVaultBrowseRequest {
  scope: HubVaultScopeKind;
  orgSlug?: string;
  relPath?: string;
  pin?: string;
  pinUnlockToken?: string;
  filterMimeGroup?: 'all' | 'image' | 'video' | 'audio' | 'pdf' | '3d' | 'document';
}

export interface HubVaultBrowseResponse {
  ok: boolean;
  needsPartnershipClaim?: boolean;
  offerQuotaGb?: number;
  pinRequired?: boolean;
  pinUnlockToken?: string;
  scopes: HubVaultScopeOption[];
  breadcrumbs: Array<{ label: string; relPath: string }>;
  folders: HubVaultFolderEntry[];
  files: HubVaultFileEntry[];
  error?: string;
}

export type HubVaultDetectedBlockType =
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | '3d_object'
  | 'drive'
  | 'text'
  | 'file_viewer';

export interface HubVaultAttachRequest {
  scope: HubVaultScopeKind;
  orgSlug?: string;
  relPath: string;
  pinUnlockToken?: string;
}

export interface HubVaultAttachResponse {
  ok: boolean;
  storageKind: 'cloudinary' | 'edge_permanent';
  status: 'draft_staged' | 'published_cc';
  url: string;
  previewUrl: string;
  posterUrl?: string | null;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  detectedBlockType: HubVaultDetectedBlockType;
  ccAssetId?: string;
  error?: string;
}

export interface HubCcPromoteRequest {
  assetIds: string[];
  hubPostId?: string | null;
}

export interface HubCcPromoteResultItem {
  ccAssetId: string;
  storageKind: 'cloudinary' | 'edge_permanent';
  status: 'published_cc';
  publicUrl: string;
  previewUrl?: string;
  posterUrl?: string | null;
}

export interface HubCcPromoteResponse {
  ok: boolean;
  promoted: HubCcPromoteResultItem[];
  urlMap: Record<string, string>;
  errors?: Array<{ ccAssetId: string; error: string }>;
}

export interface Partnership10GbStatus {
  eligible: boolean;
  claimed: boolean;
  quotaBytes: number;
  approvalStatus: 'pending' | 'approved' | 'suspended';
}

export const STUDIO_PROXY_ALLOWED_ACTIONS = [
  'projects.list',
  'projects.get',
  'projects.create',
  'projects.delete',
  'projects.updateMeta',
  'projects.transitionPhase',
  'projects.saveCanvas',
  'projects.saveHubPost',
  'projects.saveVideoTimeline',
  'projects.issueMediaSession',
  'docs.create',
  'docs.delete',
  'docs.createBranch',
  'docs.commit',
  'docs.merge',
  'docs.comment',
  'docs.resolveComment',
  'docs.syncProposal',
  'drafts.list',
  'drafts.save',
  'drafts.delete',
  'drafts.rehydrate',
  'vault.listFolder',
  'vault.getGalleryMedia',
  'hub.publishToHub',
  'hub.getMediaSignature',
] as const;

export type StudioProxyAllowedAction = (typeof STUDIO_PROXY_ALLOWED_ACTIONS)[number];

const ALLOWED_ACTIONS_SET: ReadonlySet<string> = new Set(STUDIO_PROXY_ALLOWED_ACTIONS);

export function isAllowedStudioProxyAction(action: string): action is StudioProxyAllowedAction {
  return ALLOWED_ACTIONS_SET.has(action);
}

export interface StudioHostAdapter {
  hostKind: 'aurtistic' | 'hub';
  hubBaseUrl: string;
  projects: {
    list: (orgId: string) => Promise<StudioProjectSummary[]>;
    getDetail: (projectId: string) => Promise<unknown>;
    create: (input: Record<string, unknown>) => Promise<{ ok: boolean; project?: unknown; error?: string }>;
    updateMeta: (projectId: string, patch: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
    saveCanvas: (projectId: string, payload: unknown) => Promise<{ ok: boolean; error?: string }>;
    saveHubPost: (projectId: string, payload: unknown) => Promise<{ ok: boolean; error?: string }>;
    saveVideoTimeline: (projectId: string, payload: unknown) => Promise<{ ok: boolean; error?: string }>;
    issueMediaSession: (projectId: string) => Promise<unknown>;
    transitionPhase: (
      projectId: string,
      nextPhase: StudioProjectPhase
    ) => Promise<{ ok: boolean; error?: string }>;
  };
  docs: {
    create: (input: Record<string, unknown>) => Promise<unknown>;
    remove: (docId: string) => Promise<unknown>;
    createBranch: (input: Record<string, unknown>) => Promise<unknown>;
    commit: (input: Record<string, unknown>) => Promise<unknown>;
    merge: (input: Record<string, unknown>) => Promise<unknown>;
    comment: (input: Record<string, unknown>) => Promise<unknown>;
    resolveComment: (commentId: string) => Promise<unknown>;
    syncProposal: (input: Record<string, unknown>) => Promise<unknown>;
  };
  drafts: {
    list: (scope: 'personal' | 'org', orgId?: string | null) => Promise<StudioDraft[]>;
    save: (draft: StudioDraft) => Promise<{ ok: boolean; draft: StudioDraft; error?: string }>;
    remove: (draftId: string) => Promise<{ ok: boolean; error?: string }>;
    rehydrate: (draft: StudioDraft) => Promise<{ ok: boolean; draft: StudioDraft }>;
  };
  vault: {
    listFolder: (input: {
      scope: 'personal' | 'org';
      orgSlug?: string;
      relPath?: string;
    }) => Promise<unknown>;
    getGalleryMedia: (input: Record<string, unknown>) => Promise<unknown>;
    saveExport: (input: FormData) => Promise<{ ok: boolean; url?: string; error?: string }>;
  };
  hubBridge: {
    publishToHub: (
      payload: Record<string, unknown>
    ) => Promise<{ ok: boolean; openEnviarUrl?: string; postId?: string; error?: string }>;
    getMediaSignature: (payload: Record<string, unknown>) => Promise<unknown>;
    resolveEnviarHref: (relativeEnviarPath: string) => string;
  };
  platform: {
    saveOrShareBlob: (
      blob: Blob,
      fileName: string,
      mimeType: string
    ) => Promise<{ ok: boolean; shared?: boolean; error?: string }>;
  };
}

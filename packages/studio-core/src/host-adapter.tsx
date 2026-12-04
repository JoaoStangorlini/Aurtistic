// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { createContext, useContext, useMemo } from 'react';
import {
  THEME_PALETTES,
  type PaletteDefinition,
  type ResolvedThemeMode,
  type ThemeMode,
  type ThemePaletteId,
} from './lib/theme-config';
import { resolveOrgBrandTokens, type OrgBrandTokens } from './lib/org-brand-tokens';
import type { StudioHostAdapter } from './lib/union-contracts';
import type { FfmpegNleExportInput } from './types/studio-suite-contracts';
import type {
  OrganizationMember,
  OrganizationSubteam,
} from './types/organizations';
import type {
  StudioApprovalCapabilities,
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioDocumentKind,
  StudioHubChannel,
  StudioMethodologyDimensionRow,
  ProjectVisibility,
  StudioProject,
  StudioProjectApproval,
  StudioProjectComment,
  StudioProjectDocument,
  StudioProjectFolder,
  StudioProjectPhase,
  StudioProjectShare,
  StudioProjectSummary,
  StudioProjectSummaryConfig,
  StudioProjectType,
  StudioPublicSharePayload,
  StudioPublishAuditEntry,
  CreateStudioProjectShareInput,
} from './types/studio-projects';
import type {
  OrgDriveBreadcrumb,
  OrgDriveFileItem,
  OrgDriveFolderItem,
} from './lib/org-drive-tree';
import type { AspectRatioKey, StudioDraft, StudioSlide, StudioTemplate } from './components/types';
import type { StudioMethodologyDocument } from './lib/methodology-schema';
import type { ProposalSyncEvaluation } from './lib/proposta-sync';
import type { SummaryCardColors } from './lib/summary-card-exporter';

export interface SyncProposalDocumentResult {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  modeUsed?: 'preview' | 'noop' | 'direct_created' | 'direct_updated' | 'sync_branch';
  evaluation?: ProposalSyncEvaluation;
  generatedContent?: string;
  existingMainContent?: string | null;
  existingMainVersion?: number;
  proposalDocumentId?: string | null;
  mainBranchId?: string | null;
  branch?: StudioDocumentBranch;
}

export interface StudioMaterialRequestSummary {
  id: string;
  title: string;
  description?: string | null;
  urgency: string;
  status: string;
  subteam_id?: string | null;
  linked_task_id?: string | null;
  delivery_file_path?: string | null;
  delivery_notes?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface StudioProjectParentSummary {
  id: string;
  title: string;
  project_type: StudioProjectType;
  phase: StudioProjectPhase;
  methodology_version?: number;
}

export interface StudioProjectDerivedSummary {
  id: string;
  title: string;
  project_type: StudioProjectType;
  phase: StudioProjectPhase;
  derived_from_methodology_version?: number | null;
  updated_at: string;
}

export interface StudioProjectDetailPayload {
  ok: boolean;
  error?: string;
  project?: StudioProject;
  organizationName?: string | null;
  organizationSlug?: string | null;
  parentProject?: StudioProjectParentSummary | null;
  derivedProjects?: StudioProjectDerivedSummary[];
  documents?: StudioProjectDocument[];
  branches?: StudioDocumentBranch[];
  commits?: StudioDocumentCommit[];
  comments?: StudioProjectComment[];
  approvals?: StudioProjectApproval[];
  members?: OrganizationMember[];
  subteams?: OrganizationSubteam[];
  methodologyDimensions?: StudioMethodologyDimensionRow[];
  materialRequests?: StudioMaterialRequestSummary[];
  publishAudits?: StudioPublishAuditEntry[];
  requireIdeaApproval?: boolean;
  myCapabilities?: StudioApprovalCapabilities;
}

export interface StudioGalleryMediaItem {
  id: string;
  fileName: string;
  relativePath: string;
  thumbUrl: string;
  streamUrl: string;
  source: 'org_acervo' | 'org_vault' | 'personal' | 'portfolio' | 'org';
  category?: string;
  label?: string;
}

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

export interface StudioVideoMediaSessionResult {
  ok: boolean;
  serverUrl?: string;
  writeTicket?: string;
  writeExpiresAt?: number;
  canWriteOrgVault?: boolean;
  refreshedStreams?: Record<string, { streamUrl: string; expiresAt: number }>;
  error?: string;
}

export interface SupervisedDraftItem extends StudioDraft {
  authorUserId: string;
  authorName: string;
  authorAvatarUrl?: string | null;
  feedbacks?: Array<{
    id: string;
    author_name?: string;
    body_markdown: string;
    created_at: string;
  }>;
}

export interface StudioCoreHostAdapter {
  hostKind: StudioHostAdapter['hostKind'];
  hubBaseUrl: string;
  theme: {
    mode: ThemeMode;
    resolvedMode: ResolvedThemeMode;
    paletteDef: PaletteDefinition;
    isStudioActive: boolean;
    setIsStudioActive: (active: boolean) => void;
    activeOrgPalette?: ThemePaletteId | null;
    setActiveOrgPalette?: (palette: ThemePaletteId | null) => void;
    overrideOrgTheme?: boolean;
  };
  brand: {
    tokens: OrgBrandTokens;
    orgSlug?: string | null;
    brandConfig?: Record<string, unknown> | null;
    resolvedBrandColors?: SummaryCardColors;
  };
  auth: {
    currentUserId?: string | null;
    supabaseClient?: unknown;
    getCurrentUserId?: () => Promise<string | null>;
    getPersonalProfile?: () => Promise<{
      displayName?: string;
      username?: string;
      avatarUrl?: string;
    } | null>;
    getUserFeatureConfig?: () => Promise<Record<string, unknown> | null>;
    mergeUserFeatureConfig?: (patch: Record<string, unknown>) => Promise<void>;
  };
  projects: {
    list: (orgId: string | null) => Promise<{
      ok: boolean;
      error?: string;
      projects: StudioProjectSummary[];
      subteams?: OrganizationSubteam[];
      members?: OrganizationMember[];
      capabilities?: StudioApprovalCapabilities | null;
    }>;
    listOrgProjects?: (orgId: string) => Promise<Array<{ id: string; title: string }>>;
    listFolders?: (orgId: string | null) => Promise<{
      ok: boolean;
      folders: StudioProjectFolder[];
      error?: string;
    }>;
    createFolder?: (input: {
      organizationId: string | null;
      name: string;
      parentFolderId?: string | null;
      dimensao?: string | null;
    }) => Promise<{ ok: boolean; folder?: StudioProjectFolder; error?: string }>;
    updateFolder?: (input: {
      folderId: string;
      name?: string;
      parentFolderId?: string | null;
      dimensao?: string | null;
    }) => Promise<{ ok: boolean; folder?: StudioProjectFolder; error?: string }>;
    deleteFolder?: (folderId: string) => Promise<{ ok: boolean; error?: string }>;
    moveToFolder?: (input: {
      projectId: string;
      folderId: string | null;
    }) => Promise<{ ok: boolean; project?: StudioProject; error?: string }>;
    reconcilePendingVault?: (organizationId: string | null) => Promise<{
      ok: boolean;
      reconciledFolders: number;
      reconciledProjects: number;
    }>;
    getDetail: (projectId: string) => Promise<StudioProjectDetailPayload>;
    create: (input: {
      organizationId: string | null;
      folderId?: string | null;
      dimensao?: string | null;
      title: string;
      summary?: string;
      projectType?: StudioProjectType;
      initialPhase?: Extract<StudioProjectPhase, 'sugestao' | 'elaboracao' | 'criacao'>;
      subteamId?: string | null;
      visibility?: ProjectVisibility;
      scriptApproverMemberId?: string | null;
      visualApproverMemberId?: string | null;
      objectivesMarkdown?: string;
      methodologyMarkdown?: string;
      methodologyJson?: StudioMethodologyDocument | Record<string, unknown>;
      targetAudience?: string;
      skipPhases?: string[];
      initialScript?: string;
      aspectRatio?: AspectRatioKey;
      slides?: StudioSlide[];
      sourceRequestId?: string | null;
      linkedTaskId?: string | null;
      linkedGoalId?: string | null;
      parentProjectId?: string | null;
      derivedFromMethodologyVersion?: number | null;
    }) => Promise<{ ok: boolean; error?: string; project?: StudioProject }>;
    createFromDraft: (input: {
      organizationId: string;
      orgSlug: string;
      draft: StudioDraft;
      title: string;
      projectType: StudioProjectType;
      initialPhase?: StudioProjectPhase;
      subteamId?: string | null;
      scriptApproverMemberId?: string | null;
      visualApproverMemberId?: string | null;
      objectivesMarkdown?: string;
      methodologyMarkdown?: string;
      initialScript?: string;
      releaseDraftSlot?: boolean;
    }) => Promise<{ ok: boolean; error?: string; project?: StudioProject }>;
    updateMeta: (input: {
      projectId: string;
      title?: string;
      dimensao?: string | null;
      folderId?: string | null;
      summary?: string | null;
      objectivesMarkdown?: string;
      methodologyMarkdown?: string;
      methodologyJson?: StudioMethodologyDocument | Record<string, unknown>;
      expectedMethodologyVersion?: number;
      forceOverwrite?: boolean;
      hubChannel?: StudioHubChannel | null;
      targetAudience?: string | null;
      subteamId?: string | null;
      visibility?: ProjectVisibility;
      scriptApproverMemberId?: string | null;
      visualApproverMemberId?: string | null;
      skipPhases?: string[];
      linkedTaskId?: string | null;
      linkedGoalId?: string | null;
      summaryConfig?: StudioProjectSummaryConfig | null;
    }) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      project?: StudioProject;
      methodologyVersion?: number;
      serverProject?: StudioProject;
    }>;
    transitionPhase: (input: {
      projectId: string;
      targetPhase: StudioProjectPhase;
      notes?: string;
    }) => Promise<{ ok: boolean; error?: string; project?: StudioProject }>;
    delete?: (projectId: string) => Promise<{ ok: boolean; error?: string }>;
    listUserOrganizations?: () => Promise<Array<{ id: string; slug: string; name: string }>>;
    transferAsset?: (input: {
      mode: 'move' | 'copy';
      source:
        | {
            type: 'draft';
            draftId?: string;
            slotIndex?: number;
            orgSlug?: string | null;
            draftSnapshot?: StudioDraft;
          }
        | {
            type: 'project';
            projectId: string;
            branchId?: string;
          };
      destination:
        | {
            type: 'draft';
            orgSlug?: string | null;
            slotIndex?: number;
            title?: string;
          }
        | {
            type: 'project';
            organizationId: string;
            orgSlug: string;
            targetProjectId?: string;
            newProjectTitle?: string;
            projectType?: StudioProjectType;
            subteamId?: string | null;
            branchMode: 'personal' | 'main' | 'new';
            newBranchName?: string;
            overwriteBranch?: boolean;
          };
    }) => Promise<{
      ok: boolean;
      error?: string;
      targetProjectId?: string;
      targetBranchId?: string;
      targetBranchName?: string;
      targetDraftId?: string;
      project?: StudioProject;
      mediaClonedCount?: number;
      mediaWarnings?: string[];
    }>;
    saveCanvas: (input: {
      projectId: string;
      expectedCanvasVersion: number;
      aspectRatio: AspectRatioKey;
      slides: StudioSlide[];
      forceOverwrite?: boolean;
    }) => Promise<{ ok: boolean; status?: number; error?: string; canvasVersion?: number }>;
    listCanvasBranches?: (projectId: string) => Promise<{
      ok: boolean;
      branches: Array<{
        id: string;
        project_id: string;
        branch_name: string;
        is_main: boolean;
        owner_user_id: string | null;
        canvas_aspect_ratio: AspectRatioKey;
        canvas_payload: { slides?: StudioSlide[]; updatedAt?: string };
        revision: number;
        last_saved_by: string | null;
        updated_at: string;
      }>;
      error?: string;
    }>;
    createPersonalCanvasBranch?: (projectId: string) => Promise<{
      ok: boolean;
      branch?: {
        id: string;
        project_id: string;
        branch_name: string;
        is_main: boolean;
        owner_user_id: string | null;
        canvas_aspect_ratio: AspectRatioKey;
        canvas_payload: { slides?: StudioSlide[]; updatedAt?: string };
        revision: number;
        last_saved_by: string | null;
        updated_at: string;
      };
      error?: string;
    }>;
    saveCanvasBranch?: (input: {
      projectId: string;
      branchId: string;
      expectedRevision: number;
      aspectRatio: AspectRatioKey;
      slides: StudioSlide[];
      forceOverwrite?: boolean;
    }) => Promise<{
      ok: boolean;
      status?: number;
      revision?: number;
      updatedAt?: string;
      lastSavedBy?: string | null;
      error?: string;
    }>;
    mergeCanvasBranchToMain?: (input: {
      projectId: string;
      branchId: string;
    }) => Promise<{ ok: boolean; revision?: number; error?: string }>;
    saveHubPost: (input: {
      projectId: string;
      hubChannel: StudioHubChannel;
      hubPostMetadata: Record<string, unknown>;
    }) => Promise<{ ok: boolean; status?: number; error?: string; project?: StudioProject }>;
    saveVideoTimeline: (input: {
      projectId: string;
      expectedVideoVersion: number;
      timelinePayload: Record<string, unknown>;
      forceOverwrite?: boolean;
    }) => Promise<{ ok: boolean; status?: number; error?: string; videoTimelineVersion?: number }>;
    issueMediaSession: (input: {
      organizationId: string;
      clipPaths?: string[];
    }) => Promise<StudioVideoMediaSessionResult>;
  };
  tags?: {
    listScope: (organizationId: string | null) => Promise<{
      ok: boolean;
      tags: Array<{ id: string; name: string; slug: string; color: string; organization_id: string | null; owner_user_id: string }>;
      error?: string;
    }>;
    listEntityBatch: (input: {
      entityType: 'task' | 'project' | 'folder' | 'vault_entry';
      entityIds: string[];
      organizationId: string | null;
    }) => Promise<{
      ok: boolean;
      tagsByEntity: Record<string, Array<{ id: string; name: string; slug: string; color: string; organization_id: string | null; owner_user_id: string }>>;
      error?: string;
    }>;
    attach: (input: {
      entityType: 'task' | 'project' | 'folder' | 'vault_entry';
      entityId: string;
      entityLabel?: string | null;
      entityPath?: string | null;
      organizationId: string | null;
      tagId?: string;
      name?: string;
      color?: string;
    }) => Promise<{
      ok: boolean;
      tag?: { id: string; name: string; slug: string; color: string; organization_id: string | null; owner_user_id: string };
      error?: string;
    }>;
    detach: (input: {
      entityType: 'task' | 'project' | 'folder' | 'vault_entry';
      entityId: string;
      tagId: string;
      organizationId: string | null;
    }) => Promise<{ ok: boolean; error?: string }>;
  };
  docs: {
    create: (input: {
      projectId: string;
      filePath: string;
      docKind?: StudioDocumentKind;
      initialContent?: string;
    }) => Promise<{ ok: boolean; status?: number; error?: string; document?: StudioProjectDocument }>;
    remove: (documentId: string) => Promise<{ ok: boolean; status?: number; error?: string }>;
    createBranch: (input: {
      documentId: string;
      branchName: string;
      baseBranchId?: string;
    }) => Promise<{ ok: boolean; status?: number; error?: string; branch?: StudioDocumentBranch }>;
    commit: (input: {
      branchId: string;
      expectedVersion: number;
      newContent: string;
      commitMessage: string;
    }) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      pendingPostApproval?: boolean;
      commit?: StudioDocumentCommit;
      branch?: StudioDocumentBranch;
      approvalStatus?: string;
      currentVersion?: number;
      serverContent?: string;
    }>;
    merge: (input: {
      sourceBranchId: string;
      resolvedContent?: string;
      commitMessage?: string;
      forceStale?: boolean;
    }) => Promise<{ ok: boolean; status?: number; error?: string; commit?: StudioDocumentCommit }>;
    getOrCreatePersonalBranch?: (input: {
      documentId: string;
    }) => Promise<{ ok: boolean; status?: number; error?: string; branchId?: string; branchName?: string; created?: boolean }>;
    getBranchDiff?: (input: {
      branchId: string;
    }) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      outdated?: boolean;
      branchBaseCommitId?: string | null;
      mainHeadCommitId?: string | null;
      hunks?: Array<{ value: string; added?: boolean; removed?: boolean }>;
    }>;
    revertMainToCommit?: (input: {
      documentId: string;
      commitId: string;
      reason?: string;
    }) => Promise<{ ok: boolean; status?: number; error?: string }>;
    assignBranchResponsible?: (input: {
      branchId: string;
      assignedToMemberId: string | null;
    }) => Promise<{ ok: boolean; status?: number; error?: string }>;
    deleteBranch: (branchId: string) => Promise<{ ok: boolean; status?: number; error?: string }>;
    reviewPostApprovalCommit: (input: {
      commitId: string;
      decision: 'approved' | 'rejected';
      resolvedContent?: string;
      notes?: string;
    }) => Promise<{ ok: boolean; status?: number; error?: string }>;
    comment: (input: {
      projectId: string;
      documentId?: string | null;
      branchId?: string | null;
      parentCommentId?: string | null;
      anchorType: StudioProjectComment['anchor_type'];
      lineStart?: number | null;
      lineEnd?: number | null;
      quotedText?: string | null;
      suggestedReplacement?: string | null;
      canvasSlideId?: string | null;
      canvasX?: number | null;
      canvasY?: number | null;
      videoTimestampSec?: number | null;
      bodyMarkdown: string;
    }) => Promise<{ ok: boolean; status?: number; error?: string; comment?: StudioProjectComment }>;
    resolveComment: (
      commentId: string,
      resolved?: boolean
    ) => Promise<{ ok: boolean; error?: string }>;
    applyInlineSuggestion: (commentId: string) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      newContent?: string;
    }>;
    ensureSimpleModeBranch: (input: {
      documentId: string;
    }) => Promise<{
      ok: boolean;
      error?: string;
      branch?: StudioDocumentBranch;
      created?: boolean;
    }>;
    syncProposal: (input: {
      projectId: string;
      mode: 'preview' | 'create_branch' | 'apply_direct';
      expectedMainVersion?: number;
      resolvedContent?: string;
      commitMessage?: string;
      confirmedWithDiff?: boolean;
    }) => Promise<SyncProposalDocumentResult>;
  };
  shares?: {
    createShare: (
      input: CreateStudioProjectShareInput
    ) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      share?: StudioProjectShare;
      shareUrl?: string;
    }>;
    listShares: (projectId: string) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      shares: StudioProjectShare[];
    }>;
    revokeShare: (shareId: string) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
    }>;
    getPublicShare: (token: string) => Promise<StudioPublicSharePayload>;
    addSharedComment: (input: {
      token: string;
      part?: import('./types/studio-projects').StudioSharePart;
      anchorType: StudioProjectComment['anchor_type'];
      documentId?: string | null;
      branchId?: string | null;
      lineStart?: number | null;
      lineEnd?: number | null;
      quotedText?: string | null;
      canvasSlideId?: string | null;
      canvasX?: number | null;
      canvasY?: number | null;
      videoTimestampSec?: number | null;
      authorName?: string | null;
      bodyMarkdown: string;
    }) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      comment?: StudioProjectComment;
    }>;
    commitSharedBranch: (input: {
      token: string;
      documentId: string;
      branchId?: string | null;
      expectedVersion?: number;
      newContent: string;
      commitMessage: string;
      authorName?: string | null;
    }) => Promise<{
      ok: boolean;
      status?: number;
      error?: string;
      commit?: StudioDocumentCommit;
      branch?: StudioDocumentBranch;
    }>;
  };
  drafts: {
    list: (params: {
      scope: 'personal' | 'org';
      orgSlug?: string | null;
    }) => Promise<{ drafts: StudioDraft[]; ok?: boolean }>;
    save: (input: {
      slotIndex: number;
      orgSlug: string;
      scope?: 'personal' | 'org';
      scopeKey?: string;
      draft: StudioDraft;
    }) => Promise<{ ok: boolean; draft?: StudioDraft; error?: string }>;
    remove: (input: {
      slotIndex?: number;
      draftId?: string;
      orgSlug?: string | null;
      scope?: 'personal' | 'org';
    }) => Promise<{ ok: boolean; error?: string; status?: number }>;
    listTrash?: (params: {
      orgSlug?: string | null;
      scope?: 'personal' | 'org';
    }) => Promise<{ drafts: StudioDraft[]; isOrgAdmin?: boolean; ok?: boolean }>;
    moveToTrash?: (input: {
      draftId?: string;
      slotIndex?: number;
      orgSlug?: string | null;
      scope?: 'personal' | 'org';
    }) => Promise<{ ok: boolean; error?: string }>;
    restore?: (input: {
      draftId: string;
      orgSlug?: string | null;
      scope?: 'personal' | 'org';
    }) => Promise<{ ok: boolean; error?: string }>;
    rehydrate: (
      draft: StudioDraft,
      orgSlug: string,
      organizationId?: string
    ) => Promise<{ ok: boolean; draft?: StudioDraft }>;
    listSupervised: (orgSlug: string) => Promise<{
      ok: boolean;
      drafts: SupervisedDraftItem[];
      error?: string;
    }>;
    sendFeedback: (input: {
      draftId: string;
      orgSlug: string;
      message: string;
    }) => Promise<{ ok: boolean; feedback?: Record<string, unknown>; error?: string }>;
    markRead: (draftId: string) => Promise<{ ok: boolean }>;
    rename?: (input: {
      draftId?: string;
      slotIndex?: number;
      title: string;
      scope?: 'personal' | 'org';
      orgSlug?: string | null;
    }) => Promise<{ ok: boolean; title?: string; error?: string }>;
  };
  versions?: {
    list: (input: {
      scope: 'personal' | 'org';
      orgSlug?: string | null;
      projectId: string;
      editorType: 'imagem' | 'grafica' | 'video';
      limit?: number;
      offset?: number;
    }) => Promise<{
      ok: boolean;
      versions: import('./components/types').StudioVersionSummary[];
      error?: string;
    }>;
    get: (input: {
      scope: 'personal' | 'org';
      orgSlug?: string | null;
      projectId: string;
      editorType: 'imagem' | 'grafica' | 'video';
      versionId: string;
    }) => Promise<{
      ok: boolean;
      version?: import('./components/types').StudioVersionSummary & { draft: StudioDraft };
      error?: string;
    }>;
    save: (input: {
      scope: 'personal' | 'org';
      orgSlug?: string | null;
      projectId: string;
      editorType: 'imagem' | 'grafica' | 'video';
      label?: string;
      source?: 'manual' | 'autosave' | 'restore';
      draft: StudioDraft;
    }) => Promise<{
      ok: boolean;
      version?: import('./components/types').StudioVersionSummary;
      error?: string;
    }>;
  };
  vault: {
    listFolder: (input: {
      folder?: string;
      scopeType?: 'org' | 'user';
      orgSlug?: string;
      organizationId?: string;
    }) => Promise<ListVaultFolderResult>;
    getGalleryMedia: (input?: {
      orgSlug?: string;
      organizationId?: string;
      includePersonal?: boolean;
    }) => Promise<{ ok: boolean; items: StudioGalleryMediaItem[]; error?: string }>;
    saveExport: (input: FormData) => Promise<{ ok: boolean; url?: string; error?: string }>;
    saveVaultFile: (input: Record<string, unknown>) => Promise<{
      ok: boolean;
      path?: string;
      resolvedPath?: string;
      edgeOffline?: boolean;
      status?: number;
      error?: string;
    }>;
    provisionDrive: (input: {
      organizationId: string;
      projectId?: string | null;
      projectTitle?: string | null;
    }) => Promise<ProvisionOrgDriveResult>;
    listDriveTree: (input: {
      organizationId: string;
      folderPath?: string;
    }) => Promise<ListOrgDriveTreeResult>;
    createDriveFolder: (input: {
      organizationId: string;
      parentPath?: string;
      folderName: string;
    }) => Promise<CreateOrgDriveFolderResult>;
  };
  templates: {
    listOrg: (orgSlug: string) => Promise<StudioTemplate[]>;
  };
  methodology: {
    suggestDimension: (input: {
      organizationId: string;
      dimensionKey: string;
      label: string;
      description?: string;
      promptQuestion?: string;
      placeholder?: string;
    }) => Promise<{ ok: boolean; error?: string; dimension?: StudioMethodologyDimensionRow }>;
    createMaterialRequest: (input: {
      organizationId: string;
      projectId: string;
      targetSubteamId?: string | null;
      title: string;
      description?: string | null;
      urgency?: 'low' | 'normal' | 'high' | 'urgent';
      dueDate?: string | null;
    }) => Promise<{ ok: boolean; error?: string; requestId?: string; taskId?: string | null; request?: StudioMaterialRequestSummary }>;
  };
  hubBridge: {
    publishToHub: (
      payload: Record<string, unknown>
    ) => Promise<{
      ok: boolean;
      openEnviarUrl?: string;
      postId?: string;
      message?: string;
      error?: string;
    }>;
    authorizePublish: (
      payload: Record<string, unknown>
    ) => Promise<{ ok: boolean; publishToken?: string; error?: string }>;
    getMediaSignature: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
    resolveEnviarHref: (relativeEnviarPath: string) => string;
  };
  system: {
    reportEdgeHealth: (payload: Record<string, unknown>) => Promise<void>;
  };
  platform: {
    saveOrShareBlob: (
      blob: Blob,
      fileName: string,
      mimeType: string
    ) => Promise<{ ok: boolean; shared?: boolean; sharedOnAndroid?: boolean; error?: string }>;
    isDesktopApp: () => boolean;
    isAndroidNative: () => boolean;
    selectDesktopVideoFiles: () => Promise<string[]>;
    exportDesktopVideoFfmpeg: (input: FfmpegNleExportInput) => Promise<{
      ok: boolean;
      canceled?: boolean;
      filePath?: string;
      durationMs?: number;
      error?: string;
    }>;
    stageDesktopTempMediaFile: (input: {
      filename: string;
      bytes: Uint8Array;
      mimeType: string;
    }) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
    exportDesktopPdfA4: (filename?: string) => Promise<{
      supported?: boolean;
      ok: boolean;
      canceled?: boolean;
      filePath?: string;
      error?: string;
    }>;
    uploadTenantFileChunked: (input: Record<string, unknown>) => Promise<{
      item?: { relativePath: string; name?: string };
    }>;
    uploadTenantFileSmart: (input: Record<string, unknown>) => Promise<unknown>;
  };
}

async function safeJsonPost<T>(url: string, body: unknown, fallback: T): Promise<T> {
  if (typeof fetch === 'undefined') return fallback;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => fallback);
    return data as T;
  } catch {
    return fallback;
  }
}

export function createFallbackStudioHostAdapter(
  overrides?: Partial<StudioCoreHostAdapter>
): StudioCoreHostAdapter {
  const defaultHubBase = 'https://www.hublabdiv.com.br';
  const defaultPalette = THEME_PALETTES['purple-gold'];
  const defaultTokens = resolveOrgBrandTokens('labdiv');

  const fallback: StudioCoreHostAdapter = {
    hostKind: 'aurtistic',
    hubBaseUrl: defaultHubBase,
    theme: {
      mode: 'dark',
      resolvedMode: 'dark',
      paletteDef: defaultPalette,
      isStudioActive: false,
      setIsStudioActive: () => {},
      activeOrgPalette: null,
      setActiveOrgPalette: () => {},
      overrideOrgTheme: false,
    },
    brand: {
      tokens: defaultTokens,
      orgSlug: 'labdiv',
      brandConfig: null,
      resolvedBrandColors: {
        backgroundHex: '#0f0b1a',
        surfaceHex: '#19132b',
        primaryHex: '#8b5cf6',
        secondaryHex: '#eab308',
        textHex: '#f8fafc',
        mutedHex: '#94a3b8',
      },
    },
    auth: {
      currentUserId: null,
      supabaseClient: null,
      getCurrentUserId: async () => null,
      getPersonalProfile: async () => null,
      getUserFeatureConfig: async () => null,
      mergeUserFeatureConfig: async () => {},
    },
    projects: {
      list: async () => ({ ok: true, projects: [], subteams: [], members: [], capabilities: null }),
      listOrgProjects: async () => [],
      listFolders: async () => ({ ok: true, folders: [] }),
      createFolder: async () => ({ ok: false, error: 'Adapter de pastas não configurado.' }),
      updateFolder: async () => ({ ok: false, error: 'Adapter de pastas não configurado.' }),
      deleteFolder: async () => ({ ok: false, error: 'Adapter de pastas não configurado.' }),
      moveToFolder: async () => ({ ok: false, error: 'Adapter de pastas não configurado.' }),
      reconcilePendingVault: async () => ({ ok: true, reconciledFolders: 0, reconciledProjects: 0 }),
      getDetail: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      create: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      createFromDraft: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      updateMeta: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      transitionPhase: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      saveCanvas: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      saveHubPost: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      saveVideoTimeline: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      issueMediaSession: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
      delete: async () => ({ ok: false, error: 'Adapter de projetos não configurado.' }),
    },
    docs: {
      create: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      remove: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      createBranch: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      commit: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      merge: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      deleteBranch: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      reviewPostApprovalCommit: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      comment: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      resolveComment: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      applyInlineSuggestion: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      ensureSimpleModeBranch: async () => ({ ok: false, error: 'Adapter de documentos não configurado.' }),
      syncProposal: async () => ({ ok: false, status: 409, error: 'Adapter de documentos não configurado.' }),
    },
    shares: {
      createShare: async () => ({ ok: false, error: 'Adapter de compartilhamento não configurado.' }),
      listShares: async () => ({ ok: true, shares: [] }),
      revokeShare: async () => ({ ok: false, error: 'Adapter de compartilhamento não configurado.' }),
      getPublicShare: async () => ({ ok: false, error: 'Adapter de compartilhamento não configurado.' }),
      addSharedComment: async () => ({ ok: false, error: 'Adapter de compartilhamento não configurado.' }),
      commitSharedBranch: async () => ({ ok: false, error: 'Adapter de compartilhamento não configurado.' }),
    },
    drafts: {
      list: async ({ scope, orgSlug }) => {
        if (typeof fetch === 'undefined') return { drafts: [] };
        try {
          const url =
            scope === 'personal'
              ? '/api/studio/drafts?scope=personal'
              : `/api/studio/drafts?orgSlug=${encodeURIComponent(orgSlug || 'labdiv')}`;
          const res = await fetch(url);
          if (!res.ok) return { drafts: [] };
          const data = await res.json().catch(() => ({ drafts: [] }));
          return { drafts: Array.isArray(data.drafts) ? data.drafts : [] };
        } catch {
          return { drafts: [] };
        }
      },
      save: async (input) => safeJsonPost('/api/studio/drafts', input, { ok: false, error: 'Falha ao salvar rascunho.' }),
      remove: async ({ slotIndex, draftId, orgSlug, scope }) => {
        if (typeof fetch === 'undefined') return { ok: false };
        try {
          const qs = new URLSearchParams();
          if (draftId) qs.set('draftId', draftId);
          if (slotIndex !== undefined) qs.set('slotIndex', String(slotIndex));
          if (scope === 'personal') qs.set('scope', 'personal');
          else qs.set('orgSlug', orgSlug || 'labdiv');
          const res = await fetch(`/api/studio/drafts?${qs.toString()}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          return { ok: res.ok, error: data.error, status: res.status };
        } catch {
          return { ok: false };
        }
      },
      rehydrate: async (draft) => ({ ok: true, draft }),
      listSupervised: async (orgSlug) => {
        if (typeof fetch === 'undefined') return { ok: false, drafts: [] };
        try {
          const res = await fetch(
            `/api/studio/drafts?scope=org&orgSlug=${encodeURIComponent(orgSlug)}&mode=supervisor`
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return { ok: false, drafts: [], error: data.error || 'Acesso restrito ao responsável.' };
          }
          return { ok: true, drafts: Array.isArray(data.drafts) ? data.drafts : [] };
        } catch {
          return { ok: false, drafts: [], error: 'Erro de rede.' };
        }
      },
      sendFeedback: async ({ draftId, orgSlug, message }) => {
        if (typeof fetch === 'undefined') return { ok: false };
        try {
          const res = await fetch('/api/studio/drafts', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'send_feedback', draftId, orgSlug, message }),
          });
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, feedback: data.feedback } : { ok: false, error: data.error };
        } catch {
          return { ok: false, error: 'Erro de rede.' };
        }
      },
      markRead: async (draftId) => {
        if (typeof fetch === 'undefined') return { ok: false };
        try {
          const res = await fetch('/api/studio/drafts', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'mark_read', draftId }),
          });
          return { ok: res.ok };
        } catch {
          return { ok: false };
        }
      },
      rename: async (input) => {
        if (typeof fetch === 'undefined') return { ok: false };
        try {
          const res = await fetch('/api/studio/drafts', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'rename', ...input }),
          });
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, title: data.title } : { ok: false, error: data.error };
        } catch {
          return { ok: false, error: 'Erro de rede.' };
        }
      },
    },
    versions: {
      list: async ({ scope, orgSlug, projectId, editorType, limit = 20, offset = 0 }) => {
        if (typeof fetch === 'undefined') return { ok: false, versions: [] };
        try {
          const qs = new URLSearchParams({
            scope,
            projectId,
            editorType,
            limit: String(limit),
            offset: String(offset),
          });
          if (scope !== 'personal' && orgSlug) qs.set('orgSlug', orgSlug);
          const res = await fetch(`/api/studio/versions?${qs.toString()}`);
          const data = await res.json().catch(() => ({}));
          return res.ok
            ? { ok: true, versions: Array.isArray(data.versions) ? data.versions : [] }
            : { ok: false, versions: [], error: data.error };
        } catch {
          return { ok: false, versions: [], error: 'Erro de rede.' };
        }
      },
      get: async ({ scope, orgSlug, projectId, editorType, versionId }) => {
        if (typeof fetch === 'undefined') return { ok: false };
        try {
          const qs = new URLSearchParams({
            scope,
            projectId,
            editorType,
            versionId,
          });
          if (scope !== 'personal' && orgSlug) qs.set('orgSlug', orgSlug);
          const res = await fetch(`/api/studio/versions?${qs.toString()}`);
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, version: data.version } : { ok: false, error: data.error };
        } catch {
          return { ok: false, error: 'Erro de rede.' };
        }
      },
      save: async (input) => {
        if (typeof fetch === 'undefined') return { ok: false };
        try {
          const res = await fetch('/api/studio/versions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          });
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, version: data.version } : { ok: false, error: data.error };
        } catch {
          return { ok: false, error: 'Erro de rede.' };
        }
      },
    },
    vault: {
      listFolder: async () => ({
        ok: false,
        folders: [],
        files: [],
        breadcrumbs: [],
        error: 'Adapter de cofre não configurado.',
        errorCode: 'unknown',
      }),
      getGalleryMedia: async () => ({ ok: false, items: [] }),
      saveExport: async () => ({ ok: false, error: 'Adapter de cofre não configurado.' }),
      saveVaultFile: async (input) => {
        if (typeof fetch === 'undefined') return { ok: false, status: 503, edgeOffline: true };
        try {
          const res = await fetch('/api/studio/vault-save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return {
              ok: false,
              status: res.status,
              edgeOffline: Boolean(data.edgeOffline || res.status === 503),
              error: data.error || `Falha ao salvar no cofre (${res.status}).`,
            };
          }
          return { ok: true, path: data.path, resolvedPath: data.resolvedPath };
        } catch (err: unknown) {
          return {
            ok: false,
            status: 503,
            edgeOffline: true,
            error: err instanceof Error ? err.message : 'Erro de rede.',
          };
        }
      },
      provisionDrive: async () => ({ ok: false, error: 'Adapter de Drive não configurado.' }),
      listDriveTree: async (input) => ({
        ok: false,
        currentPath: input.folderPath || '',
        resolvedPhysicalPath: input.folderPath || '',
        wasVirtualShortcut: false,
        requiresP7AApproval: false,
        edgeOnline: false,
        edgeOffline: true,
        folders: [],
        files: [],
        breadcrumbs: [{ label: 'Drive da Organização', path: '' }],
        error: 'Adapter de Drive não configurado.',
      }),
      createDriveFolder: async () => ({ ok: false, error: 'Adapter de Drive não configurado.' }),
    },
    templates: {
      listOrg: async (orgSlug) => {
        if (typeof fetch === 'undefined') return [];
        try {
          const res = await fetch(`/api/studio/org-templates?orgSlug=${encodeURIComponent(orgSlug)}`);
          if (!res.ok) return [];
          const data = await res.json().catch(() => ({}));
          return Array.isArray(data.templates) ? data.templates : [];
        } catch {
          return [];
        }
      },
    },
    methodology: {
      suggestDimension: async () => ({ ok: false, error: 'Adapter de metodologia não configurado.' }),
      createMaterialRequest: async () => ({ ok: false, error: 'Adapter de pedidos não configurado.' }),
    },
    hubBridge: {
      publishToHub: async (payload) =>
        safeJsonPost('/api/studio/publish-to-hub', payload, {
          ok: false,
          error: 'Erro de rede ao publicar no HUB.',
        }),
      authorizePublish: async (payload) =>
        safeJsonPost('/api/studio/publish-authorize', payload, {
          ok: false,
          error: 'Erro de rede ao autorizar publicação.',
        }),
      getMediaSignature: async (payload) =>
        safeJsonPost('/api/studio/hub-media-signature', payload, {
          ok: false,
          error: 'Erro ao assinar mídia.',
        }),
      resolveEnviarHref: (relativePath) => {
        const clean = String(relativePath || '');
        if (clean.startsWith('http://') || clean.startsWith('https://')) return clean;
        const base = (overrides?.hubBaseUrl || defaultHubBase).replace(/\/+$/, '');
        return `${base}${clean.startsWith('/') ? clean : `/${clean}`}`;
      },
    },
    system: {
      reportEdgeHealth: async (payload) => {
        if (typeof fetch === 'undefined') return;
        await fetch('/api/system/edge-health-alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).catch(() => {});
      },
    },
    platform: {
      saveOrShareBlob: async (blob, fileName) => {
        if (typeof document === 'undefined' || typeof URL === 'undefined') {
          return { ok: false, error: 'Ambiente sem DOM.' };
        }
        const cleanName = fileName.replace(/[^a-zA-Z0-9._-]/g, '-');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = cleanName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return { ok: true, shared: false, sharedOnAndroid: false };
      },
      isDesktopApp: () => false,
      isAndroidNative: () => false,
      selectDesktopVideoFiles: async () => [],
      exportDesktopVideoFfmpeg: async () => ({ ok: false, error: 'FFmpeg desktop indisponível.' }),
      stageDesktopTempMediaFile: async () => ({
        ok: false,
        error: 'Staging temporário desktop indisponível.',
      }),
      exportDesktopPdfA4: async () => ({ ok: false, error: 'Exportação PDF desktop indisponível.' }),
      uploadTenantFileChunked: async () => {
        throw new Error('Upload chunked Edge não configurado neste host.');
      },
      uploadTenantFileSmart: async () => {
        throw new Error('Upload Edge não configurado neste host.');
      },
    },
  };

  if (!overrides) return fallback;

  return {
    ...fallback,
    ...overrides,
    theme: { ...fallback.theme, ...overrides.theme },
    brand: { ...fallback.brand, ...overrides.brand },
    auth: { ...fallback.auth, ...overrides.auth },
    projects: { ...fallback.projects, ...overrides.projects },
    docs: { ...fallback.docs, ...overrides.docs },
    shares: { ...fallback.shares!, ...overrides.shares },
    drafts: { ...fallback.drafts, ...overrides.drafts },
    vault: { ...fallback.vault, ...overrides.vault },
    templates: { ...fallback.templates, ...overrides.templates },
    methodology: { ...fallback.methodology, ...overrides.methodology },
    hubBridge: { ...fallback.hubBridge, ...overrides.hubBridge },
    system: { ...fallback.system, ...overrides.system },
    platform: { ...fallback.platform, ...overrides.platform },
  };
}

const DEFAULT_FALLBACK_ADAPTER = createFallbackStudioHostAdapter();

const StudioHostAdapterContext = createContext<StudioCoreHostAdapter | null>(null);

export function StudioHostAdapterProvider({
  adapter,
  children,
}: {
  adapter: StudioCoreHostAdapter;
  children?: React.ReactNode;
}) {
  const value = useMemo(() => adapter, [adapter]);
  return (
    <StudioHostAdapterContext.Provider value={value}>
      {children}
    </StudioHostAdapterContext.Provider>
  );
}

export function useOptionalStudioHostAdapter(): StudioCoreHostAdapter | null {
  return useContext(StudioHostAdapterContext);
}

export function useStudioHostAdapter(): StudioCoreHostAdapter {
  return useContext(StudioHostAdapterContext) ?? DEFAULT_FALLBACK_ADAPTER;
}

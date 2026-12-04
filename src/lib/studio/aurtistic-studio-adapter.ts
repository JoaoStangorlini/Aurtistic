// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useMemo } from 'react';
import {
  listUserOrganizationsAction,
  transferStudioAssetAction,
} from '@/app/(dashboard)/organizacoes/studio-transfer-actions';
import {
  StudioHostAdapterProvider,
  type StudioCoreHostAdapter,
  type StudioDocumentBranch,
  type StudioDocumentCommit,
  type StudioDraft,
  type StudioProjectComment,
  type StudioProjectDetailPayload,
  type StudioProjectPhase,
  type StudioProjectShare,
  type StudioProjectSummary,
  type StudioPublicSharePayload,
  type StudioSharePart,
  type StudioTemplate,
} from '@aurtistic/studio-core';
import { useTheme } from '@/components/theme/ThemeProvider';
import { useOrganizationBrand } from '@/components/organizacoes/OrganizationBrandProvider';
import { createClient } from '@/utils/supabase/client';
import {
  exportDesktopPdfA4,
  exportDesktopVideoFfmpeg,
  getDesktopBridge,
  isAndroidNative,
  isDesktopApp,
  stageDesktopTempMedia,
  type DesktopFfmpegVideoExportInput,
} from '@/lib/native-bridge';
import { uploadTenantFileChunked, uploadTenantFileSmart } from '@/lib/edge-client';
import {
  listScopeTagsAction,
  listEntityTagsBatchAction,
  attachTagToEntityAction,
  detachTagFromEntityAction,
} from '@/app/(dashboard)/tags-actions';
import {
  createStudioMaterialRequestAction,
  createStudioProjectAction,
  createStudioProjectFromDraftAction,
  getStudioProjectDetailAction,
  issueVideoProjectMediaSessionAction,
  listOrgStudioProjectsAction,
  listStudioProjectsByScopeAction,
  listStudioFoldersAction,
  createStudioFolderAction,
  updateStudioFolderAction,
  deleteStudioFolderAction,
  moveStudioProjectToFolderAction,
  reconcilePendingStudioVaultAction,
  saveProjectCanvasAction,
  listCanvasBranchesAction,
  createPersonalCanvasBranchAction,
  saveCanvasBranchAction,
  mergeCanvasBranchToMainAction,
  saveProjectHubPostAction,
  saveProjectVideoTimelineAction,
  suggestOrgMethodologyDimensionAction,
  transitionStudioProjectPhaseAction,
  updateStudioProjectMetaAction,
} from '@/app/(dashboard)/organizacoes/studio-projects-actions';
import {
  applyInlineSuggestionAction,
  commitToBranchAction,
  createDocumentBranchAction,
  createProjectCommentAction,
  createProjectDocumentAction,
  deleteDocumentBranchAction,
  ensureSimpleModeBranchAction,
  mergeBranchIntoMainAction,
  getOrCreatePersonalBranchAction,
  getBranchDiffAction,
  revertMainToCommitAction,
  assignBranchResponsibleAction,
  resolveProjectCommentAction,
  reviewPostApprovalCommitAction,
  syncProposalDocumentAction,
} from '@/app/(dashboard)/organizacoes/studio-docs-actions';
import {
  getStudioGalleryMediaAction,
  listVaultFolderAction,
  rehydrateStudioDraftAction,
} from '@/app/(dashboard)/organizacoes/studio-actions';
import {
  createOrgDriveFolderAction,
  listOrgDriveTreeAction,
  provisionOrgDriveAction,
} from '@/app/(dashboard)/organizacoes/org-drive-actions';
import {
  createStudioProjectShareAction,
  listStudioProjectSharesAction,
  revokeStudioProjectShareAction,
  getPublicProjectShareAction,
  addSharedProjectCommentAction,
  commitSharedProjectBranchAction,
} from '@/app/(dashboard)/organizacoes/studio-shares-actions';

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function saveOrShareBlobPlatform(
  blob: Blob,
  fileName: string
): Promise<{ ok: boolean; shared?: boolean; sharedOnAndroid?: boolean; error?: string }> {
  const cleanName = fileName.replace(/[^a-zA-Z0-9._-]/g, '-');

  if (isAndroidNative()) {
    try {
      const [{ Filesystem, Directory }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ]);

      const SLICE_BYTES = 384 * 1024;
      let writtenUri = '';
      if (blob.size === 0) {
        const res = await Filesystem.writeFile({
          path: cleanName,
          data: '',
          directory: Directory.Cache,
        });
        writtenUri = res.uri;
      } else {
        for (let offset = 0; offset < blob.size; offset += SLICE_BYTES) {
          const sliceBuf = await blob
            .slice(offset, Math.min(blob.size, offset + SLICE_BYTES))
            .arrayBuffer();
          const b64Chunk = uint8ArrayToBase64(new Uint8Array(sliceBuf));
          if (offset === 0) {
            const res = await Filesystem.writeFile({
              path: cleanName,
              data: b64Chunk,
              directory: Directory.Cache,
            });
            writtenUri = res.uri;
          } else {
            await Filesystem.appendFile({
              path: cleanName,
              data: b64Chunk,
              directory: Directory.Cache,
            });
          }
        }
      }

      await Share.share({
        title: cleanName,
        url: writtenUri,
        dialogTitle: 'Exportar ou compartilhar mídia do Studio',
      });
      return { ok: true, shared: true, sharedOnAndroid: true };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao compartilhar arquivo no Android.',
      };
    }
  }

  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return { ok: false, error: 'Ambiente sem DOM para download.' };
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = cleanName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { ok: true, shared: false, sharedOnAndroid: false };
}

export function useAurtisticStudioAdapter(options?: {
  orgSlug?: string | null;
  userId?: string | null;
  brandConfig?: Record<string, unknown> | null;
}): StudioCoreHostAdapter {
  const theme = useTheme();
  const { tokens } = useOrganizationBrand();
  const orgSlugOption = options?.orgSlug;
  const userIdOption = options?.userId;
  const brandConfigOption = options?.brandConfig;
  const {
    mode: themeMode,
    resolvedMode: themeResolvedMode,
    paletteDef: themePaletteDef,
    setIsStudioActive: setIsStudioActiveStable,
    activeOrgPalette: themeActiveOrgPalette,
    setActiveOrgPalette: setActiveOrgPaletteStable,
    overrideOrgTheme: themeOverrideOrgTheme,
  } = theme;

  return useMemo<StudioCoreHostAdapter>(() => {
    const hubBaseUrl = (
      process.env.NEXT_PUBLIC_HUB_URL || 'https://www.hublabdiv.com.br'
    ).replace(/\/+$/, '');

    return {
      hostKind: 'aurtistic',
      hubBaseUrl,
      theme: {
        mode: themeMode,
        resolvedMode: themeResolvedMode,
        paletteDef: themePaletteDef,
        // `isStudioActive` é omitido das deps do useMemo para que `setIsStudioActive(true)`
        // não recrie o `adapter` e cause loop de re-fetch em StudioContext.
        isStudioActive: false,
        setIsStudioActive: setIsStudioActiveStable,
        activeOrgPalette: themeActiveOrgPalette,
        setActiveOrgPalette: setActiveOrgPaletteStable,
        overrideOrgTheme: themeOverrideOrgTheme,
      },
      brand: {
        tokens: tokens as unknown as StudioCoreHostAdapter['brand']['tokens'],
        orgSlug: orgSlugOption ?? tokens.themeId,
        brandConfig: brandConfigOption ?? null,
        resolvedBrandColors: /^#[0-9a-fA-F]{3,8}$/.test(tokens.primaryColor)
          ? {
              backgroundHex: tokens.bgApp,
              surfaceHex: tokens.bgSurface,
              primaryHex: tokens.primaryColor,
              secondaryHex: tokens.secondaryColor,
              textHex: tokens.textPrimary,
              mutedHex: tokens.textMuted,
            }
          : undefined,
      },
      auth: {
        currentUserId: userIdOption ?? null,
        getCurrentUserId: async () => {
          const supabase = createClient();
          const {
            data: { user },
          } = await supabase.auth.getUser();
          return user?.id || null;
        },
        getPersonalProfile: async () => {
          const supabase = createClient();
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (!user) return null;
          const { data } = await supabase
            .from('user_profiles')
            .select('display_name, username, avatar_url')
            .eq('id', user.id)
            .maybeSingle();
          if (!data) return null;
          return {
            displayName: data.display_name || undefined,
            username: data.username || undefined,
            avatarUrl: data.avatar_url || undefined,
          };
        },
        getUserFeatureConfig: async () => {
          const supabase = createClient();
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (!user) return null;
          const { data } = await supabase
            .from('user_profiles')
            .select('features_config')
            .eq('id', user.id)
            .maybeSingle();
          return (data?.features_config as Record<string, unknown> | null) ?? null;
        },
        mergeUserFeatureConfig: async (patch) => {
          const supabase = createClient();
          await supabase.rpc('merge_user_features_config', { p_patch: patch });
        },
      },
      projects: {
        list: async (orgId) => {
          const res = await listStudioProjectsByScopeAction(orgId);
          return {
            ok: res.ok,
            error: res.error,
            projects: (res.projects || []) as unknown as StudioProjectSummary[],
            subteams: (res.subteams || []) as unknown as StudioCoreHostAdapter['projects']['list'] extends (
              id: string | null
            ) => Promise<infer R>
              ? R extends { subteams?: infer S }
                ? S
                : never
              : never,
            members: (res.members || []) as unknown as NonNullable<
              Awaited<ReturnType<StudioCoreHostAdapter['projects']['list']>>['members']
            >,
            capabilities: (res.capabilities ?? null) as NonNullable<
              Awaited<ReturnType<StudioCoreHostAdapter['projects']['list']>>['capabilities']
            >,
          };
        },
        listOrgProjects: async (orgId) => {
          const res = await listOrgStudioProjectsAction(orgId);
          return (res.projects || []).map((p: { id: string; title?: string }) => ({
            id: String(p.id),
            title: String(p.title || 'Projeto'),
          }));
        },
        listFolders: async (orgId) => listStudioFoldersAction(orgId),
        createFolder: async (input) => createStudioFolderAction(input),
        updateFolder: async (input) => updateStudioFolderAction(input),
        deleteFolder: async (folderId) => deleteStudioFolderAction(folderId),
        moveToFolder: async (input) => moveStudioProjectToFolderAction(input),
        reconcilePendingVault: async (orgId) => reconcilePendingStudioVaultAction(orgId),
        getDetail: async (projectId) => {
          const res = await getStudioProjectDetailAction(projectId);
          return res as unknown as StudioProjectDetailPayload;
        },
        create: async (input) => {
          const res = await createStudioProjectAction(
            input as unknown as Parameters<typeof createStudioProjectAction>[0]
          );
          return res as unknown as ReturnType<StudioCoreHostAdapter['projects']['create']>;
        },
        listUserOrganizations: async () => listUserOrganizationsAction(),
        transferAsset: async (input) => transferStudioAssetAction(input),
        listCanvasBranches: async (projectId) => listCanvasBranchesAction(projectId),
        createPersonalCanvasBranch: async (projectId) => createPersonalCanvasBranchAction(projectId),
        saveCanvasBranch: async (input) => saveCanvasBranchAction(input),
        mergeCanvasBranchToMain: async (input) => mergeCanvasBranchToMainAction(input),
        createFromDraft: async (input) => {
          const res = await createStudioProjectFromDraftAction(
            input as unknown as Parameters<typeof createStudioProjectFromDraftAction>[0]
          );
          return res as unknown as ReturnType<
            StudioCoreHostAdapter['projects']['createFromDraft']
          >;
        },
        updateMeta: async (input) => {
          const res = await updateStudioProjectMetaAction(
            input as unknown as Parameters<typeof updateStudioProjectMetaAction>[0]
          );
          return res as unknown as ReturnType<StudioCoreHostAdapter['projects']['updateMeta']>;
        },
        transitionPhase: async (input) => {
          const res = await transitionStudioProjectPhaseAction({
            projectId: input.projectId,
            targetPhase: input.targetPhase as StudioProjectPhase,
            notes: input.notes,
          });
          return res as unknown as ReturnType<
            StudioCoreHostAdapter['projects']['transitionPhase']
          >;
        },
        saveCanvas: async (input) => {
          const res = await saveProjectCanvasAction(
            input as unknown as Parameters<typeof saveProjectCanvasAction>[0]
          );
          return res;
        },
        saveHubPost: async (input) => {
          const res = await saveProjectHubPostAction(
            input as unknown as Parameters<typeof saveProjectHubPostAction>[0]
          );
          return res as unknown as ReturnType<StudioCoreHostAdapter['projects']['saveHubPost']>;
        },
        saveVideoTimeline: async (input) => {
          const res = await saveProjectVideoTimelineAction(input);
          return res;
        },
        issueMediaSession: async (input) => {
          return await issueVideoProjectMediaSessionAction(input);
        },
        delete: async (projectId) => {
          const { deleteStudioProjectAction } = await import(
            '@/app/(dashboard)/organizacoes/studio-projects-actions'
          );
          return await deleteStudioProjectAction(projectId);
        },
      },
      docs: {
        create: async (input) => {
          const res = await createProjectDocumentAction(input);
          return res as unknown as ReturnType<StudioCoreHostAdapter['docs']['create']>;
        },
        remove: async (documentId) => {
          return await deleteProjectDocumentActionSafe(documentId);
        },
        createBranch: async (input) => {
          const res = await createDocumentBranchAction(input);
          return res as unknown as ReturnType<StudioCoreHostAdapter['docs']['createBranch']>;
        },
        commit: async (input) => {
          const res = await commitToBranchAction(input);
          return res as unknown as ReturnType<StudioCoreHostAdapter['docs']['commit']>;
        },
        merge: async (input) => {
          const res = await mergeBranchIntoMainAction(input);
          return res as unknown as ReturnType<StudioCoreHostAdapter['docs']['merge']>;
        },
        getOrCreatePersonalBranch: async (input) => {
          return await getOrCreatePersonalBranchAction(input);
        },
        getBranchDiff: async (input) => {
          return await getBranchDiffAction(input);
        },
        revertMainToCommit: async (input) => {
          return await revertMainToCommitAction(input);
        },
        assignBranchResponsible: async (input) => {
          return await assignBranchResponsibleAction(input);
        },
        deleteBranch: async (branchId) => {
          return await deleteDocumentBranchAction(branchId);
        },
        reviewPostApprovalCommit: async (input) => {
          return await reviewPostApprovalCommitAction(input);
        },
        comment: async (input) => {
          const res = await createProjectCommentAction(input);
          return res as unknown as ReturnType<StudioCoreHostAdapter['docs']['comment']>;
        },
        resolveComment: async (commentId, resolved) => {
          return await resolveProjectCommentAction(commentId, resolved);
        },
        applyInlineSuggestion: async (commentId) => {
          return await applyInlineSuggestionAction(commentId);
        },
        ensureSimpleModeBranch: async (input) => {
          const res = await ensureSimpleModeBranchAction(input);
          return res as unknown as ReturnType<
            StudioCoreHostAdapter['docs']['ensureSimpleModeBranch']
          >;
        },
        syncProposal: async (input) => {
          const res = await syncProposalDocumentAction(input);
          return res as unknown as ReturnType<StudioCoreHostAdapter['docs']['syncProposal']>;
        },
      },
      drafts: {
        list: async ({ scope, orgSlug }) => {
          const url =
            scope === 'personal'
              ? '/api/studio/drafts?scope=personal'
              : `/api/studio/drafts?org=${encodeURIComponent(orgSlug || 'labdiv')}`;
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const data = await res.json().catch(() => ({ drafts: [] }));
          return {
            ok: true,
            drafts: Array.isArray(data.drafts) ? (data.drafts as StudioDraft[]) : [],
          };
        },
        save: async (input) => {
          const res = await fetch('/api/studio/drafts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          });
          const data = await res.json().catch(() => ({}));
          return {
            ok: res.ok,
            draft: data.draft || input.draft,
            error: data.error,
          };
        },
        remove: async ({ slotIndex, orgSlug, scope }) => {
          const url =
            scope === 'personal'
              ? `/api/studio/drafts?slotIndex=${slotIndex}&scope=personal`
              : `/api/studio/drafts?slotIndex=${slotIndex}&orgSlug=${encodeURIComponent(orgSlug || 'labdiv')}`;
          const res = await fetch(url, { method: 'DELETE' });
          return { ok: res.ok };
        },
        rehydrate: async (draft, orgSlug, organizationId) => {
          const res = await rehydrateStudioDraftAction(
            draft as unknown as Parameters<typeof rehydrateStudioDraftAction>[0],
            orgSlug,
            organizationId
          );
          return res as unknown as { ok: boolean; draft?: StudioDraft };
        },
        listSupervised: async (orgSlug) => {
          const res = await fetch(
            `/api/studio/drafts?scope=org&orgSlug=${encodeURIComponent(orgSlug)}&mode=supervisor`
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return {
              ok: false,
              drafts: [],
              error: data.error || 'Acesso restrito ao responsável.',
            };
          }
          return {
            ok: true,
            drafts: Array.isArray(data.drafts) ? data.drafts : [],
          };
        },
        sendFeedback: async ({ draftId, orgSlug, message }) => {
          const res = await fetch('/api/studio/drafts', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'send_feedback', draftId, orgSlug, message }),
          });
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, feedback: data.feedback } : { ok: false, error: data.error };
        },
        markRead: async (draftId) => {
          const res = await fetch('/api/studio/drafts', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'mark_read', draftId }),
          });
          return { ok: res.ok };
        },
        rename: async (input) => {
          const res = await fetch('/api/studio/drafts', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'rename', ...input }),
          });
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, title: data.title } : { ok: false, error: data.error };
        },
      },
      versions: {
        list: async ({ scope, orgSlug, projectId, editorType, limit = 20, offset = 0 }) => {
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
        },
        get: async ({ scope, orgSlug, projectId, editorType, versionId }) => {
          const qs = new URLSearchParams({ scope, projectId, editorType, versionId });
          if (scope !== 'personal' && orgSlug) qs.set('orgSlug', orgSlug);
          const res = await fetch(`/api/studio/versions?${qs.toString()}`);
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, version: data.version } : { ok: false, error: data.error };
        },
        save: async (input) => {
          const res = await fetch('/api/studio/versions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          });
          const data = await res.json().catch(() => ({}));
          return res.ok ? { ok: true, version: data.version } : { ok: false, error: data.error };
        },
      },
      vault: {
        listFolder: async (input) => {
          return await listVaultFolderAction({
            folder: input.folder ?? '',
            scopeType: input.scopeType ?? 'org',
            orgSlug: input.orgSlug,
            organizationId: input.organizationId,
          });
        },
        getGalleryMedia: async (input) => {
          return await getStudioGalleryMediaAction(input);
        },
        saveExport: async (formData) => {
          const res = await fetch('/api/studio/vault-save', {
            method: 'POST',
            body: formData,
          });
          const data = await res.json().catch(() => ({}));
          return res.ok
            ? { ok: true, url: data.resolvedPath || data.path }
            : { ok: false, error: data.error || `HTTP ${res.status}` };
        },
        saveVaultFile: async (input) => {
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
              error: err instanceof Error ? err.message : 'Falha de rede ao salvar no cofre.',
            };
          }
        },
        provisionDrive: async (input) => {
          return await provisionOrgDriveAction(input);
        },
        listDriveTree: async (input) => {
          return await listOrgDriveTreeAction(input);
        },
        createDriveFolder: async (input) => {
          return await createOrgDriveFolderAction(input);
        },
      },
      templates: {
        listOrg: async (orgSlug) => {
          const res = await fetch(
            `/api/studio/org-templates?orgSlug=${encodeURIComponent(orgSlug)}`
          );
          if (!res.ok) return [];
          const data = await res.json().catch(() => ({}));
          return Array.isArray(data.templates) ? (data.templates as StudioTemplate[]) : [];
        },
      },
      methodology: {
        suggestDimension: async (input) => {
          const res = await suggestOrgMethodologyDimensionAction(input);
          return res as unknown as ReturnType<
            StudioCoreHostAdapter['methodology']['suggestDimension']
          >;
        },
        createMaterialRequest: async (input) => {
          const res = await createStudioMaterialRequestAction(input);
          return res as unknown as ReturnType<
            StudioCoreHostAdapter['methodology']['createMaterialRequest']
          >;
        },
      },
      hubBridge: {
        publishToHub: async (payload) => {
          const res = await fetch('/api/studio/publish-to-hub', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            return { ok: false, error: data.error || `Erro HTTP ${res.status}` };
          }
          return {
            ok: true,
            openEnviarUrl: data.openEnviarUrl,
            postId: data.postId,
            message: data.message,
          };
        },
        authorizePublish: async (payload) => {
          const res = await fetch('/api/studio/publish-authorize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            return { ok: false, error: data.error || 'Autorização P7-A negada.' };
          }
          return { ok: true, publishToken: data.publishToken };
        },
        getMediaSignature: async (payload) => {
          const res = await fetch('/api/studio/hub-media-signature', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          return (await res.json().catch(() => ({}))) as Record<string, unknown>;
        },
        resolveEnviarHref: (relativeEnviarPath) => {
          const raw = String(relativeEnviarPath || '');
          if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
          return `${hubBaseUrl}${raw.startsWith('/') ? raw : `/${raw}`}`;
        },
      },
      system: {
        reportEdgeHealth: async (payload) => {
          await fetch('/api/system/edge-health-alert', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }).catch(() => {});
        },
      },
      tags: {
        listScope: async (orgId) => listScopeTagsAction(orgId),
        listEntityBatch: async (input) => listEntityTagsBatchAction(input),
        attach: async (input) => attachTagToEntityAction(input),
        detach: async (input) => detachTagFromEntityAction(input),
      },
      shares: {
        createShare: async (input) => {
          const res = await createStudioProjectShareAction({
            projectId: input.projectId,
            permissionLevel: input.permissionLevel,
            allowedParts: input.allowedParts,
            expiresAt: input.expiresAt,
            label: input.label,
          });
          const token = res.share?.token;
          const shareUrl = token
            ? typeof window !== 'undefined'
              ? `${window.location.origin}/studio/share/${token}`
              : `/studio/share/${token}`
            : undefined;
          return {
            ok: res.ok,
            status: res.status,
            error: res.error,
            share: res.share as StudioProjectShare | undefined,
            shareUrl,
          };
        },
        listShares: async (projectId) => {
          const res = await listStudioProjectSharesAction(projectId);
          return {
            ok: res.ok,
            status: res.status,
            error: res.error,
            shares: (res.shares || []) as StudioProjectShare[],
          };
        },
        revokeShare: async (shareId) => {
          const res = await revokeStudioProjectShareAction(shareId);
          return { ok: res.ok, status: res.status, error: res.error };
        },
        getPublicShare: async (token) => {
          const res = await getPublicProjectShareAction(token);
          return res as unknown as StudioPublicSharePayload;
        },
        addSharedComment: async (input) => {
          const inferredPart: StudioSharePart =
            input.part ??
            (input.anchorType === 'project'
              ? 'summary'
              : input.anchorType === 'canvas_pin'
                ? 'canvas'
                : input.anchorType === 'video_timestamp'
                  ? 'video'
                  : 'script');
          const anchorMeta: Record<string, unknown> = {};
          if (input.lineStart != null) anchorMeta.line_start = input.lineStart;
          if (input.lineEnd != null) anchorMeta.line_end = input.lineEnd;
          if (input.quotedText != null) anchorMeta.quoted_text = input.quotedText;
          if (input.canvasSlideId != null) anchorMeta.canvas_slide_id = input.canvasSlideId;
          if (input.canvasX != null) anchorMeta.canvas_x = input.canvasX;
          if (input.canvasY != null) anchorMeta.canvas_y = input.canvasY;
          if (input.videoTimestampSec != null) {
            anchorMeta.video_timestamp_sec = input.videoTimestampSec;
          }
          const res = await addSharedProjectCommentAction({
            token: input.token,
            part: inferredPart,
            body: input.bodyMarkdown,
            anchorType:
              input.anchorType === 'commit_review' ? 'project' : input.anchorType,
            anchorMeta,
            documentId: input.documentId,
          });
          return {
            ok: res.ok,
            status: res.status,
            error: res.error,
            comment: res.comment as unknown as StudioProjectComment | undefined,
          };
        },
        commitSharedBranch: async (input) => {
          const res = await commitSharedProjectBranchAction({
            token: input.token,
            documentId: input.documentId,
            content: input.newContent,
            commitMessage: input.commitMessage,
          });
          return {
            ok: res.ok,
            status: res.status,
            error: res.error,
            commit: res.commit as unknown as StudioDocumentCommit | undefined,
            branch: res.branch as unknown as StudioDocumentBranch | undefined,
          };
        },
      },
      platform: {
        saveOrShareBlob: saveOrShareBlobPlatform,
        isDesktopApp,
        isAndroidNative,
        selectDesktopVideoFiles: async () => {
          const desktop = getDesktopBridge();
          if (isDesktopApp() && desktop?.selectVideoMediaFiles) {
            return await desktop.selectVideoMediaFiles().catch(() => []);
          }
          return [];
        },
        exportDesktopVideoFfmpeg: async (input) => {
          return await exportDesktopVideoFfmpeg(
            input as unknown as DesktopFfmpegVideoExportInput
          );
        },
        stageDesktopTempMediaFile: async (input) => {
          const res = await stageDesktopTempMedia(input);
          return { ok: res.ok, filePath: res.filePath, error: res.error };
        },
        exportDesktopPdfA4: async (filename) => {
          return await exportDesktopPdfA4(filename || 'documento-latex.pdf');
        },
        uploadTenantFileChunked: async (input) => {
          return await uploadTenantFileChunked(
            input as unknown as Parameters<typeof uploadTenantFileChunked>[0]
          );
        },
        uploadTenantFileSmart: async (input) => {
          return await uploadTenantFileSmart(
            input as unknown as Parameters<typeof uploadTenantFileSmart>[0]
          );
        },
      },
    };
  }, [
    orgSlugOption,
    userIdOption,
    brandConfigOption,
    tokens,
    themeMode,
    themeResolvedMode,
    themePaletteDef,
    setIsStudioActiveStable,
    themeActiveOrgPalette,
    setActiveOrgPaletteStable,
    themeOverrideOrgTheme,
  ]);
}

async function deleteProjectDocumentActionSafe(documentId: string) {
  const { deleteProjectDocumentAction } = await import(
    '@/app/(dashboard)/organizacoes/studio-docs-actions'
  );
  return await deleteProjectDocumentAction(documentId);
}

export function AurtisticStudioAdapterProvider({
  orgSlug,
  userId,
  brandConfig,
  children,
}: {
  orgSlug?: string | null;
  userId?: string | null;
  brandConfig?: Record<string, unknown> | null;
  children: React.ReactNode;
}) {
  const adapter = useAurtisticStudioAdapter({ orgSlug, userId, brandConfig });
  return React.createElement(StudioHostAdapterProvider, { adapter }, children);
}

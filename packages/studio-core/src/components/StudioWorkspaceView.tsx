// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import dynamic from 'next/dynamic';
import { useStudio } from './StudioContext';
import { useStudioMode } from './StudioModeContext';
import { StudioEngineErrorBoundary } from './StudioEngineErrorBoundary';
import { ASPECT_DIMENSIONS, type AspectRatioKey, type StudioActiveTab, type StudioCustomUnit } from './types';
import { StudioImagePanel } from './StudioImagePanel';
import { StudioEditionPanel } from './StudioEditionPanel';
import { StudioTextPanel } from './StudioTextPanel';
import { DesignerHorizontalSubmenu, type DesignerSubmenuItem } from './DesignerHorizontalSubmenu';
import { StudioLayersPanel } from './StudioLayersPanel';
import { StudioElementsGallery } from './StudioElementsGallery';
import { StudioPaletteCenter } from './StudioPaletteCenter';
import { StudioTopActionBar } from './StudioTopActionBar';
import { StudioTransferModal } from './StudioTransferModal';
import { StudioCarouselStrip } from './StudioCarouselStrip';
import { StudioMaskPanel } from './StudioMaskPanel';
import { StudioBrushPanel } from './StudioBrushPanel';
import { StudioHelpTooltip } from './StudioHelpTooltip';
import StudioShortcutsModal from './StudioShortcutsModal';
import { StudioCanvasPinOverlay } from './StudioCanvasPinOverlay';
import { useUnifiedStudioSave } from '../hooks/useUnifiedStudioSave';
import { useStudioWorkspaceLayout } from '../hooks/useStudioWorkspaceLayout';
import { formatSavedTime } from './studio-helpers';

type ClsxValue = string | number | boolean | null | undefined | Record<string, unknown> | ClsxValue[];
const clsx = (...args: ClsxValue[]): string =>
  args
    .flatMap((a) => {
      if (!a || typeof a === 'boolean') return [];
      if (Array.isArray(a)) return [clsx(...a)];
      if (typeof a === 'object') return Object.keys(a).filter((k) => Boolean(a[k]));
      return [String(a)];
    })
    .filter(Boolean)
    .join(' ');

const StudioCanvasStage = dynamic(
  () => import('./StudioCanvasStage').then((m) => m.StudioCanvasStage),
  {
    ssr: false,
    loading: () => (
      <div className={clsx('min-h-[260px]', 'flex', 'items-center', 'justify-center', 'text-xs', 'font-mono', 'text-fg-muted', 'animate-pulse')}>
        Carregando motor Canvas 2D...
      </div>
    ),
  }
);

const StudioMaskBrushModal = dynamic(
  () => import('./StudioMaskBrushModal').then((m) => m.StudioMaskBrushModal),
  { ssr: false }
);

const StudioDraftVersionsDrawer = dynamic(
  () => import('./StudioDraftVersionsDrawer').then((m) => m.StudioDraftVersionsDrawer),
  { ssr: false }
);

const StudioInstagramPreviewModal = dynamic(
  () => import('./StudioInstagramPreviewModal').then((m) => m.StudioInstagramPreviewModal),
  { ssr: false }
);

const StudioVideoWorkbench = dynamic(
  () => import('./StudioVideoWorkbench').then((m) => m.StudioVideoWorkbench),
  {
    ssr: false,
    loading: () => (
      <div className={clsx('min-h-[300px]', 'flex', 'items-center', 'justify-center', 'text-xs', 'font-mono', 'text-fg-muted', 'animate-pulse')}>
        Carregando Editor de Vídeos 60 FPS...
      </div>
    ),
  }
);

const StudioGraphicEditor = dynamic(
  () => import('./StudioGraphicEditor').then((m) => m.StudioGraphicEditor),
  {
    ssr: false,
    loading: () => (
      <div className={clsx('min-h-[300px]', 'flex', 'items-center', 'justify-center', 'text-xs', 'font-mono', 'text-fg-muted', 'animate-pulse')}>
        Carregando Editor Gráfico Vetorial...
      </div>
    ),
  }
);
import { isLayerEffectivelyLocked, isLayerEffectivelyVisible } from '../lib/folder-utils';
import { useStudioKeyboard } from '../hooks/useStudioKeyboard';
import { saveDraftToIdb } from '../lib/studio-idb';
import {
  useStudioHostAdapter,
  type StudioProjectDetailPayload,
} from '../host-adapter';
import type { StudioProjectType } from '../types/studio-projects';
import type { StudioVectorScene } from '../types/studio-suite-contracts';

function buildInitialVectorScene(
  width: number,
  height: number,
  widthMm: number,
  heightMm: number,
  backgroundColor: string
): StudioVectorScene {
  return {
    schemaVersion: 1,
    unit: 'mm',
    width,
    height,
    widthMm,
    heightMm,
    bleedMm: 3,
    cropMarks: true,
    background: { kind: 'solid', color: backgroundColor || 'rgb(255,255,255)' },
    nodes: [],
    groups: [],
    guides: [],
  };
}

type DockToolId = StudioActiveTab;
type StudioEditorMode = 'imagem' | 'grafica' | 'video';

const IMAGE_ASPECTS: AspectRatioKey[] = ['1:1', '4:5', '9:16', '16:9'];
const GRAPHIC_ASPECTS: AspectRatioKey[] = ['a4', 'a3', 'panfleto', 'custom'];

const STUDIO_EDITOR_MODES: Array<{
  id: StudioEditorMode;
  label: string;
  shortLabel: string;
  icon: string;
}> = [
    { id: 'imagem', label: 'Editor de Imagens', shortLabel: 'Imagens', icon: 'image' },
    { id: 'grafica', label: 'Editor Gráfico', shortLabel: 'Gráfico', icon: 'print' },
    { id: 'video', label: 'Editor de Vídeos', shortLabel: 'Vídeos', icon: 'movie' },
  ];

function resolveEditorModeFromContext(
  aspect: AspectRatioKey,
  projectType?: StudioProjectType | null
): StudioEditorMode {
  if (projectType === 'video') return 'video';
  if (GRAPHIC_ASPECTS.includes(aspect) || projectType === 'poster') return 'grafica';
  return 'imagem';
}

const DOCK_TOOLS: { id: DockToolId; label: string; icon: string; helpKey: string }[] = [
  { id: 'images', label: 'Imagens', icon: 'add_photo_alternate', helpKey: 'dock.images' },
  { id: 'edition', label: 'Ajustar', icon: 'tune', helpKey: 'dock.adjust' },
  { id: 'masks', label: 'Máscara', icon: 'contrast', helpKey: 'dock.mask' },
  { id: 'brush', label: 'Pincel', icon: 'brush', helpKey: 'dock.draw' },
  { id: 'texts', label: 'Texto', icon: 'title', helpKey: 'dock.text' },
  { id: 'elements', label: 'Elementos', icon: 'category', helpKey: 'dock.elements' },
  { id: 'palette', label: 'Paleta', icon: 'palette', helpKey: 'dock.palette' },
  { id: 'layers', label: 'Camadas', icon: 'layers', helpKey: 'dock.layers' },
];

export function StudioWorkspaceView() {
  const adapter = useStudioHostAdapter();
  const { isSimple } = useStudioMode();
  const {
    stage,
    setStage,
    activeTab,
    setActiveTab,
    aspectRatio,
    formatMeta,
    setFormatMeta,
    resolvedFormat,
    adaptFormatTo,
    saveCurrentToDraftSlot,
    activeDraftSlot,
    activeDraftId,
    setActiveEditorType,
    draftTitle,
    setDraftTitle,
    isCustomTitle,
    draftStatus,
    isHydrating,
    hydrationError,
    activeSessionKey,
    retryHydration,
    renameDraft,
    drafts,
    selectedLayer,
    selectedLayerIds,
    removeLayer,
    removeLayersBatch,
    duplicateLayer,
    duplicateLayersBatch,
    copySelectedLayers,
    cutSelectedLayers,
    pasteClipboardLayers,
    pasteExternalImageFile,
    updateLayer,
    updateLayersBatch,
    updateSlide,
    reorderLayers,
    moveLayerStep,
    bringLayerForward,
    sendLayerBackward,
    toggleLayerLock,
    enterCropMode,
    applyCrop,
    cancelCrop,
    setViewportZoom,
    resetViewport,
    setSelectedLayerId,
    setSelectedLayerIds,
    activeSlide,
    slides,
    addSlide,
    organizationId,
    orgSlug,
    scope,
    userId,
    undo,
    redo,
    editingTextLayerId,
    groupSelectedLayers,
    ungroupSelectedLayers,
    activeSliderId,
    helpMode,
    lastSavedAt,
    setMaskModalLayerId,
    isBrushMode,
    setIsBrushMode,
    brushSize,
    setBrushSize,
    brushOpacity,
    setBrushOpacity,
    brushDrawerCollapsed,
    setBrushDrawerCollapsed,
    commitHistorySnapshot,
    isHandTool,
    setIsHandTool,
    snapEnabled,
    setSnapEnabled,
    compareMode,
    setCompareMode,
    activeOverlay,
    setActiveOverlay,
    canUndo,
    canRedo,
    isEyedropperActive,
    startEyedropper,
    cancelEyedropper,
    shortcutsOpen,
    setShortcutsOpen,
    instagramPreviewOpen,
    setInstagramPreviewOpen,
    clearHistoryAndAssets,
    activeProjectId,
    setActiveProjectId,
    activeProjectType,
    addLayer,
    loadProjectCanvas,
  } = useStudio();

  const [openTool, setOpenTool] = useState<DockToolId | null>(null);
  const [submenuTool, setSubmenuTool] = useState<DockToolId | null>(null);
  const [submenuFocusedParam, setSubmenuFocusedParam] = useState<string | null>(null);
  const submenuDragStartSlidesRef = useRef<typeof slides | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const [activeHelpDockId, setActiveHelpDockId] = useState<DockToolId | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const prevHandBeforeSpaceRef = useRef<boolean>(false);

  const [projectDetail, setProjectDetail] = useState<StudioProjectDetailPayload | null>(null);
  const [savingProject, setSavingProject] = useState(false);
  const [projectSaveNotice, setProjectSaveNotice] = useState<string | null>(null);
  const [conflict409, setConflict409] = useState(false);
  const [activeCanvasBranchId, setActiveCanvasBranchId] = useState<string | null>(null);
  const [activeCanvasBranchName, setActiveCanvasBranchName] = useState<string>('main');
  const [activeCanvasRevision, setActiveCanvasRevision] = useState<number>(1);
  const [isMainReadOnly, setIsMainReadOnly] = useState<boolean>(false);
  const [creatingCanvasBranch, setCreatingCanvasBranch] = useState<boolean>(false);
  const [mergingCanvasBranch, setMergingCanvasBranch] = useState<boolean>(false);
  const [scriptDrawerOpen, setScriptDrawerOpen] = useState(false);
  const [selectedScriptBranchId, setSelectedScriptBranchId] = useState<string>('');
  const [pinModeActive, setPinModeActive] = useState(false);
  const [canvasResetKey, setCanvasResetKey] = useState(0);
  const [videoResetKey, setVideoResetKey] = useState(0);
  const [studioEditorMode, setStudioEditorMode] = useState<StudioEditorMode>(() =>
    resolveEditorModeFromContext(aspectRatio, activeProjectType)
  );
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleInputValue, setTitleInputValue] = useState('');
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const [quickVideoTitle, setQuickVideoTitle] = useState('');
  const [creatingVideoProject, setCreatingVideoProject] = useState(false);
  const [videoProjectError, setVideoProjectError] = useState<string | null>(null);
  const [personalVideoProject, setPersonalVideoProject] = useState<
    NonNullable<StudioProjectDetailPayload['project']> | null
  >(null);

  const buildPersonalVideoProject = (title: string): NonNullable<StudioProjectDetailPayload['project']> => {
    const nowIso = new Date().toISOString();
    return {
      id: `personal-video-${userId || 'local'}`,
      organization_id: '',
      title,
      project_type: 'video',
      phase: 'criacao',
      created_by: userId || 'local',
      skip_phases: [],
      objectives_markdown: '',
      methodology_markdown: '',
      tags: [],
      canvas_aspect_ratio: '16:9',
      canvas_payload: { slides: [] },
      canvas_version: 1,
      methodology_version: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
  };

  useEffect(() => {
    if (
      stage === 'editor' &&
      !activeProjectId &&
      (scope === 'personal' || !organizationId) &&
      activeProjectType === 'video' &&
      !personalVideoProject
    ) {
      let pendingTitle = 'Rascunho de Vídeo Pessoal';
      if (typeof window !== 'undefined') {
        try {
          const stored = window.sessionStorage.getItem('aurtistic_personal_video_title');
          if (stored && stored.trim()) {
            pendingTitle = stored.trim();
            window.sessionStorage.removeItem('aurtistic_personal_video_title');
          }
        } catch {
          // ignore
        }
      }
      setPersonalVideoProject(buildPersonalVideoProject(pendingTitle));
    }
  }, [stage, activeProjectId, scope, organizationId, activeProjectType, personalVideoProject, userId]);

  useEffect(() => {
    if (stage !== 'editor') return;
    if (activeProjectType === 'video') {
      setStudioEditorMode('video');
      return;
    }
    if (activeSlide?.mode === 'graphic') {
      setStudioEditorMode('grafica');
      return;
    }
    if (activeSlide?.mode === 'image') {
      setStudioEditorMode('imagem');
      return;
    }
    setStudioEditorMode(resolveEditorModeFromContext(aspectRatio, activeProjectType));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, activeProjectId, activeProjectType, activeSlide?.id, activeSlide?.mode]);

  const handleSwitchEditorMode = (nextMode: StudioEditorMode) => {
    setStudioEditorMode(nextMode);
    setActiveEditorType(nextMode);
    if (nextMode === 'imagem') {
      if (activeSlide) {
        updateSlide(activeSlide.id, { mode: 'image' });
      }
      if (!IMAGE_ASPECTS.includes(aspectRatio)) {
        adaptFormatTo('1:1');
      }
    } else if (nextMode === 'grafica') {
      if (activeSlide) {
        updateSlide(activeSlide.id, {
          mode: 'graphic',
          vectorScene:
            activeSlide.vectorScene ??
            buildInitialVectorScene(
              resolvedFormat.editWidth,
              resolvedFormat.editHeight,
              resolvedFormat.pageMmWidth,
              resolvedFormat.pageMmHeight,
              activeSlide.backgroundColor
            ),
        });
      }
      if (!GRAPHIC_ASPECTS.includes(aspectRatio)) {
        adaptFormatTo('a4');
      }
    } else {
      setOpenTool(null);
      setIsBrushMode(false);
      setPinModeActive(false);
    }
  };

  useEffect(() => {
    if (!activeProjectId || stage !== 'editor') {
      setProjectDetail(null);
      return;
    }
    let cancelled = false;
    adapter.projects.getDetail(activeProjectId).then((res) => {
      if (cancelled || !res.ok) return;
      setProjectDetail(res);
      const roteiroDoc = res.documents?.find((d) => d.doc_kind === 'roteiro') || res.documents?.[0];
      if (roteiroDoc) {
        const mainBr = res.branches?.find(
          (b) => b.document_id === roteiroDoc.id && b.is_main && b.status !== 'deleted'
        );
        if (mainBr) setSelectedScriptBranchId((prev) => prev || mainBr.id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, stage]);

  // Carrega branch de canvas do projeto: pessoal se existir, senão 'main' em somente-leitura
  useEffect(() => {
    if (!activeProjectId || stage !== 'editor' || !adapter.projects.listCanvasBranches) {
      setActiveCanvasBranchId(null);
      setIsMainReadOnly(false);
      return;
    }
    let cancelled = false;
    void adapter.projects.listCanvasBranches(activeProjectId).then((res) => {
      if (cancelled || !res.ok || res.branches.length === 0) return;
      const personal = res.branches.find((b) => !b.is_main && b.owner_user_id === userId);
      const mainBr = res.branches.find((b) => b.is_main) || res.branches[0];
      const chosen = personal || mainBr;
      if (!chosen) return;
      setActiveCanvasBranchId(chosen.id);
      setActiveCanvasBranchName(chosen.branch_name);
      setActiveCanvasRevision(chosen.revision || 1);
      setIsMainReadOnly(!personal && chosen.is_main);
      if (Array.isArray(chosen.canvas_payload?.slides) && chosen.canvas_payload.slides.length > 0) {
        loadProjectCanvas(
          chosen.canvas_payload.slides,
          chosen.canvas_aspect_ratio || aspectRatio,
          projectDetail?.project?.project_type
        );
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, stage, userId]);

  const handleCreatePersonalCanvasBranch = async () => {
    if (!activeProjectId || !adapter.projects.createPersonalCanvasBranch) return;
    setCreatingCanvasBranch(true);
    const res = await adapter.projects.createPersonalCanvasBranch(activeProjectId);
    setCreatingCanvasBranch(false);
    if (res.ok && res.branch) {
      setActiveCanvasBranchId(res.branch.id);
      setActiveCanvasBranchName(res.branch.branch_name);
      setActiveCanvasRevision(res.branch.revision || 1);
      setIsMainReadOnly(false);
      setProjectSaveNotice(`Branch ${res.branch.branch_name} criada.`);
      setTimeout(() => setProjectSaveNotice(null), 3500);
    } else {
      setProjectSaveNotice(res.error || 'Erro ao criar branch pessoal.');
      setTimeout(() => setProjectSaveNotice(null), 4000);
    }
  };

  const handleMergeCanvasBranchToMain = async () => {
    if (!activeProjectId || !activeCanvasBranchId || !adapter.projects.mergeCanvasBranchToMain) return;
    setMergingCanvasBranch(true);
    const saved = await unifiedProjectSave.flushNow();
    if (!saved && unifiedProjectSave.hasPendingSave) {
      setMergingCanvasBranch(false);
      return;
    }
    const res = await adapter.projects.mergeCanvasBranchToMain({
      projectId: activeProjectId,
      branchId: activeCanvasBranchId,
    });
    setMergingCanvasBranch(false);
    if (res.ok) {
      setProjectSaveNotice('Alterações mescladas na main com sucesso.');
      setTimeout(() => setProjectSaveNotice(null), 3500);
    } else {
      setProjectSaveNotice(res.error || 'Erro ao mesclar na main.');
      setTimeout(() => setProjectSaveNotice(null), 4000);
    }
  };

  const unifiedProjectSave = useUnifiedStudioSave({
    enabled: Boolean(
      stage === 'editor' &&
      studioEditorMode !== 'video' &&
      (!activeProjectId ||
        (projectDetail?.project &&
          projectDetail.project.phase !== 'aprovado' &&
          projectDetail.project.phase !== 'arquivado'))
    ),
    mode: activeProjectId ? 'project' : scope === 'personal' ? 'personal' : 'draft',
    projectId: activeProjectId,
    branchId: activeCanvasBranchId,
    scopeKey: scope === 'personal'
      ? (userId ? `personal:${userId}` : 'personal')
      : (organizationId ? `org:${organizationId}` : (orgSlug ? `org:${orgSlug}` : 'org:default')),
    draftId: activeProjectId ? null : `slot-${activeDraftSlot}`,
    currentUserId: userId || null,
    aspectRatio,
    slides,
    initialRevision: activeProjectId
      ? (activeCanvasBranchId ? activeCanvasRevision : (projectDetail?.project?.canvas_version ?? 1))
      : 1,
    isReadOnly: activeProjectId ? isMainReadOnly : false,
    debounceMs: 2000,
    onSave: async (payload) => {
      if (payload.mode !== 'project') {
        const draftObj = {
          ...(currentDraft || {
            id: payload.draftId || `slot-${activeDraftSlot}`,
            title: 'Sem título',
            createdAt: new Date().toISOString(),
            editorType: studioEditorMode,
          }),
          slotIndex: activeDraftSlot,
          aspectRatio: payload.aspectRatio,
          slides: payload.slides,
          updatedAt: new Date().toISOString(),
        };
        try {
          await saveDraftToIdb(draftObj as any);
        } catch {
          // IDB offline fallback failure should not block server sync
        }
        const res = await fetch('/api/studio/drafts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            slotIndex: activeDraftSlot,
            orgSlug: scope === 'personal' ? 'personal' : orgSlug,
            scope,
            scopeKey: payload.scopeKey,
            editorMode: studioEditorMode,
            expectedRevision: payload.expectedRevision,
            force: Boolean(payload.forceOverwrite),
            draft: draftObj,
          }),
        });
        let data: any = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (res.status === 409) {
          if (data?.skippedEmptyOverwrite) {
            return { ok: true, skippedEmptyOverwrite: true };
          }
          return {
            ok: false,
            status: 409,
            conflict: true,
            error: data?.error || 'Conflito de revisão no rascunho.',
          };
        }
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error: data?.error || `HTTP ${res.status}`,
          };
        }
        return {
          ok: true,
          revision: data?.revision,
          updatedAt: data?.updatedAt,
          lastSavedBy: data?.lastSavedBy ?? userId ?? null,
        };
      }
      if (!payload.projectId) return { ok: false, error: 'Projeto inválido.' };
      if (payload.branchId && adapter.projects.saveCanvasBranch) {
        return adapter.projects.saveCanvasBranch({
          projectId: payload.projectId,
          branchId: payload.branchId,
          expectedRevision: payload.expectedRevision,
          aspectRatio: payload.aspectRatio,
          slides: payload.slides,
          forceOverwrite: payload.forceOverwrite,
        });
      }
      const res = await adapter.projects.saveCanvas({
        projectId: payload.projectId,
        expectedCanvasVersion: payload.expectedRevision,
        aspectRatio: payload.aspectRatio,
        slides: payload.slides,
        forceOverwrite: payload.forceOverwrite,
      });
      return {
        ok: res.ok,
        status: res.status,
        revision: res.canvasVersion,
        error: res.error,
      };
    },
    onCheckRemote: async () => {
      if (!activeProjectId) return null;
      if (activeCanvasBranchId && adapter.projects.listCanvasBranches) {
        const res = await adapter.projects.listCanvasBranches(activeProjectId);
        const br = res.branches.find((b) => b.id === activeCanvasBranchId);
        if (!br) return null;
        return {
          revision: br.revision,
          updatedAt: br.updated_at,
          lastSavedBy: br.last_saved_by,
          aspectRatio: br.canvas_aspect_ratio,
          slides: br.canvas_payload?.slides,
        };
      }
      const detail = await adapter.projects.getDetail(activeProjectId);
      if (!detail.ok || !detail.project) return null;
      return {
        revision: detail.project.canvas_version ?? 1,
        updatedAt: detail.project.updated_at ?? null,
        lastSavedBy: null,
        aspectRatio: detail.project.canvas_aspect_ratio,
        slides: detail.project.canvas_payload?.slides,
      };
    },
    onRemoteHydrate: (remote) => {
      if (Array.isArray(remote.slides)) {
        loadProjectCanvas(remote.slides, remote.aspectRatio || aspectRatio, projectDetail?.project?.project_type);
      }
    },
    onSaved: (res) => {
      if (typeof res.revision === 'number') {
        setActiveCanvasRevision(res.revision);
        setProjectDetail((prev) =>
          prev?.project ? { ...prev, project: { ...prev.project, canvas_version: res.revision! } } : prev
        );
      }
    },
  });

  const handleSaveProjectCanvas = async (forceOverwrite = false): Promise<boolean> => {
    if (!activeProjectId) return false;
    setSavingProject(true);
    setProjectSaveNotice(null);
    const ok = await unifiedProjectSave.flushNow({ forceOverwrite });
    setSavingProject(false);
    if (ok) {
      setConflict409(false);
      setProjectSaveNotice(`Projeto salvo (v${unifiedProjectSave.expectedRevision})`);
      setTimeout(() => setProjectSaveNotice(null), 3500);
    } else if (unifiedProjectSave.conflict409) {
      setConflict409(true);
    }
    return ok;
  };

  const markReturnToProjectCreation = () => {
    if (typeof window !== 'undefined' && activeProjectId) {
      try {
        sessionStorage.setItem(`studio_return_tab_${activeProjectId}`, 'criacao');
      } catch {
        // ignore
      }
    }
  };

  const handleFinishProjectToStage3 = async () => {
    const saved = await handleSaveProjectCanvas(false);
    if (saved) {
      markReturnToProjectCreation();
      setStage('project');
    }
  };

  const handleFinishVideoToStage3 = () => {
    markReturnToProjectCreation();
    setStage('project');
  };

  const handleCreateVideoProjectFromWorkspace = async () => {
    const cleanTitle = quickVideoTitle.trim() || 'Novo Vídeo do Studio';
    if (!organizationId || scope === 'personal') {
      setVideoProjectError(null);
      setQuickVideoTitle('');
      setPersonalVideoProject(buildPersonalVideoProject(cleanTitle));
      setStudioEditorMode('video');
      return;
    }
    setCreatingVideoProject(true);
    setVideoProjectError(null);
    const res = await adapter.projects.create({
      organizationId,
      title: cleanTitle,
      projectType: 'video',
      initialPhase: 'criacao',
    });
    setCreatingVideoProject(false);
    if (res.ok && res.project) {
      setQuickVideoTitle('');
      setActiveProjectId(res.project.id);
      setStudioEditorMode('video');
    } else {
      setVideoProjectError(res.error || 'Erro ao criar projeto de vídeo.');
    }
  };

  // Auto-save do canvas do projeto gerenciado pelo useUnifiedStudioSave acima

  const handleReloadProjectCanvas = async () => {
    if (!activeProjectId) return;
    const res = await adapter.projects.getDetail(activeProjectId);
    if (res.ok && res.project) {
      setProjectDetail(res);
      setConflict409(false);
      loadProjectCanvas(res.project.canvas_payload?.slides || [], res.project.canvas_aspect_ratio, res.project.project_type);
      setProjectSaveNotice('Versão atual recarregada.');
      setTimeout(() => setProjectSaveNotice(null), 3000);
    }
  };

  const handleInsertScriptBlock = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    addLayer({
      id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'text',
      name: 'Roteiro',
      text: clean,
      fontFamily: 'Inter, sans-serif',
      fontSize: 34,
      color: 'rgb(255,255,255)',
      align: 'center',
      bold: false,
      italic: false,
      lineHeight: 1.25,
      letterSpacing: 0,
      x: 50,
      y: 50,
      width: 76,
      height: 24,
      rotation: 0,
      opacity: 100,
      visible: true,
      locked: false,
    });
    setProjectSaveNotice('Trecho do roteiro inserido no slide!');
    setTimeout(() => setProjectSaveNotice(null), 2500);
  };

  const scriptBranches = useMemo(() => {
    if (!projectDetail?.branches) return [];
    return projectDetail.branches.filter((b) => b.status !== 'deleted');
  }, [projectDetail]);

  const activeScriptBranch = useMemo(
    () => scriptBranches.find((b) => b.id === selectedScriptBranchId) || scriptBranches[0] || null,
    [scriptBranches, selectedScriptBranchId]
  );

  const slidePins = useMemo(() => {
    if (!projectDetail?.comments || !activeSlide) return [];
    return projectDetail.comments.filter(
      (c) => c.anchor_type === 'canvas_pin' && c.canvas_slide_id === activeSlide.id
    );
  }, [projectDetail, activeSlide]);

  const handleSelectDockTool = (toolId: DockToolId) => {
    if (helpMode) {
      setActiveHelpDockId((prev) => (prev === toolId ? null : toolId));
      return;
    }
    const isMdPlus = typeof window !== 'undefined' && window.innerWidth >= 768;
    if (isMdPlus && workspaceLayout.preset === 'dual-studio') {
      setSubmenuTool(null);
      setSubmenuFocusedParam(null);
      if (toolId === 'images' || toolId === 'elements' || toolId === 'layers') {
        if (!workspaceLayout.leftPanelOpen) workspaceLayout.toggleLeftPanel(true);
        setActiveTab(toolId);
        setOpenTool(null);
        setIsBrushMode(false);
        return;
      }
      if (toolId === 'edition' || toolId === 'masks' || toolId === 'brush' || toolId === 'texts' || toolId === 'palette') {
        if (!workspaceLayout.rightPanelOpen) workspaceLayout.toggleRightPanel(true);
        setActiveTab(toolId);
        setOpenTool(null);
        setIsBrushMode(toolId === 'brush');
        if (toolId === 'brush') setBrushDrawerCollapsed(false);
        return;
      }
    }
    if (openTool === toolId) {
      if (toolId === 'brush' && brushDrawerCollapsed) {
        setBrushDrawerCollapsed(false);
        return;
      }
      setOpenTool(null);
      if (toolId === 'brush') setIsBrushMode(false);
      return;
    }
    // Abre o submenu em feed horizontal rolável para todas as ferramentas do dock
    setOpenTool(null);
    setSubmenuFocusedParam(null);
    setSubmenuTool((prev) => {
      const next = prev === toolId ? null : toolId;
      setIsBrushMode(next === 'brush');
      return next;
    });
    setActiveTab(toolId);
  };

  // Auto-Save contínuo unificado (2s debounce + 20s throttle + keepalive + IndexedDB offline)
  const effectiveAutoSaveSlot = activeDraftSlot || 1;
  const effectiveDraftId = activeDraftId || `draft-slot-${effectiveAutoSaveSlot}`;
  const currentDraft = useMemo(() => {
    if (stage !== 'editor' || activeProjectId) return null;
    const existing = drafts.find(
      (d) => (d.draftId && d.draftId === effectiveDraftId) || d.slotIndex === effectiveAutoSaveSlot
    );
    return {
      id: existing?.id || effectiveDraftId,
      draftId: effectiveDraftId,
      slotIndex: effectiveAutoSaveSlot,
      editorType: studioEditorMode,
      title: draftTitle || existing?.title || `Rascunho ${effectiveAutoSaveSlot}`,
      isCustomTitle,
      draftStatus,
      aspectRatio,
      updatedAt: existing?.updatedAt || '',
      slides,
      scope,
    };
  }, [
    stage,
    activeProjectId,
    drafts,
    effectiveAutoSaveSlot,
    effectiveDraftId,
    studioEditorMode,
    draftTitle,
    isCustomTitle,
    draftStatus,
    aspectRatio,
    slides,
    scope,
  ]);

  const scopeKeyForSave = scope === 'personal'
    ? (userId ? `personal:${userId}` : 'personal')
    : (organizationId ? `org:${organizationId}` : (orgSlug ? `org:${orgSlug}` : 'org:default'));

  const workspaceLayout = useStudioWorkspaceLayout(userId);
  const [workspacePrefsOpen, setWorkspacePrefsOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileGuidesExpanded, setMobileGuidesExpanded] = useState(false);
  const [mobileTransferOpen, setMobileTransferOpen] = useState(false);
  const mobileMoreRef = useRef<HTMLDivElement | null>(null);
  const workspacePrefsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mobileMoreOpen && !workspacePrefsOpen) return;
    const onOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (mobileMoreOpen && mobileMoreRef.current && !mobileMoreRef.current.contains(target)) {
        setMobileMoreOpen(false);
      }
      if (workspacePrefsOpen && workspacePrefsRef.current && !workspacePrefsRef.current.contains(target)) {
        setWorkspacePrefsOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMoreOpen(false);
        setWorkspacePrefsOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [mobileMoreOpen, workspacePrefsOpen]);
  const autoSaveStatus = unifiedProjectSave.status;
  const autoSaveLastAt = unifiedProjectSave.lastSavedAt;
  const flushAutoSaveNow = async (opts?: { force?: boolean; title?: string }) =>
    unifiedProjectSave.flushNow({ forceOverwrite: opts?.force });
  const retryAutoSaveSync = () => {
    void unifiedProjectSave.flushNow({ forceOverwrite: false });
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const qMode = url.searchParams.get('studioMode') as StudioEditorMode | null;
      if (qMode === 'imagem' || qMode === 'grafica' || qMode === 'video') {
        setStudioEditorMode(qMode);
        setActiveEditorType(qMode);
      }
    } catch {
      // Ignora
    }
  }, [setActiveEditorType]);

  const activeCropLayer = activeSlide.layers.find(
    (l) => l.type === 'image' && Boolean(l.cropRect?.active)
  );

  // Atalhos de teclado padrão Adobe (Ctrl/Cmd+Z, Del, Ctrl/Cmd+D/J, Ctrl/Cmd+C/X/V, Setas, Ctrl/Cmd+S, Espaço, V/H/C/T/B/I/?, Zoom, Camadas)
  useStudioKeyboard({
    selectedLayer,
    selectedLayerIds,
    isSelectedLocked: selectedLayer ? isLayerEffectivelyLocked(selectedLayer, activeSlide.folders) : false,
    isEditingText: editingTextLayerId !== null || studioEditorMode === 'video',
    isCropping: Boolean(activeCropLayer),
    nudgeStepPx: {
      x: 1 / Math.max(1, resolvedFormat.editWidth),
      y: 1 / Math.max(1, resolvedFormat.editHeight),
    },
    onUndo: undo,
    onRedo: redo,
    onDeleteLayer: (id) => removeLayer(id),
    onDeleteLayersBatch: (ids) => removeLayersBatch(ids),
    onDuplicateLayer: (id) => duplicateLayer(id),
    onDuplicateLayersBatch: (ids) => duplicateLayersBatch(ids),
    onMoveLayer: (id, dx, dy) => {
      const target = activeSlide.layers.find((l) => l.id === id) || selectedLayer;
      if (target) {
        updateLayer(id, {
          x: Math.max(-0.2, Math.min(1.2, target.x + dx)),
          y: Math.max(-0.2, Math.min(1.2, target.y + dy)),
        });
      }
    },
    onMoveLayersBatch: (ids, dx, dy) => {
      const patches = ids
        .map((id) => activeSlide.layers.find((l) => l.id === id))
        .filter((l): l is NonNullable<typeof l> => Boolean(l))
        .map((l) => ({
          id: l.id,
          patch: {
            x: Math.max(-0.2, Math.min(1.2, l.x + dx)),
            y: Math.max(-0.2, Math.min(1.2, l.y + dy)),
          },
        }));
      if (patches.length > 0) updateLayersBatch(patches);
    },
    onReorderLayer: (up) => {
      if (!selectedLayer) return;
      moveLayerStep(selectedLayer.id, up ? 'up' : 'down');
    },
    onReorderLayerExtreme: (toFront) => {
      if (!selectedLayer) return;
      if (toFront) bringLayerForward(selectedLayer.id);
      else sendLayerBackward(selectedLayer.id);
    },
    onToggleLock: () => {
      if (!selectedLayer) return;
      toggleLayerLock(selectedLayer.id);
    },
    onSaveDraft: () => {
      saveCurrentToDraftSlot(activeDraftSlot || 1);
      void flushAutoSaveNow({ force: true });
    },
    onClearSelection: () => setSelectedLayerId(null),
    onConfirmActiveOp: () => {
      if (activeCropLayer) {
        applyCrop(activeCropLayer.id);
        return true;
      }
      return false;
    },
    onEscapeGlobal: () => {
      if (activeCropLayer) {
        cancelCrop(activeCropLayer.id);
        return;
      }
      if (isEyedropperActive) cancelEyedropper();
      if (isBrushMode) setIsBrushMode(false);
    },
    onGroupSelected: groupSelectedLayers,
    onUngroupSelected: ungroupSelectedLayers,
    onCopyLayers: copySelectedLayers,
    onCutLayers: cutSelectedLayers,
    onPasteLayers: pasteClipboardLayers,
    onPasteExternalImage: (file) => {
      void pasteExternalImageFile(file);
    },
    onSelectAll: () => {
      const selectableIds = activeSlide.layers
        .filter((l) => isLayerEffectivelyVisible(l, activeSlide.folders) && !isLayerEffectivelyLocked(l, activeSlide.folders))
        .map((l) => l.id);
      setSelectedLayerIds(selectableIds);
    },
    onSelectToolV: () => {
      setIsBrushMode(false);
      setIsHandTool(false);
      if (isEyedropperActive) cancelEyedropper();
      if (openTool === 'brush') setOpenTool(null);
    },
    onSelectToolHand: () => {
      setIsBrushMode(false);
      if (isEyedropperActive) cancelEyedropper();
      setIsHandTool(!isHandTool);
    },
    onSelectToolCrop: () => {
      if (selectedLayer && selectedLayer.type === 'image' && !isLayerEffectivelyLocked(selectedLayer, activeSlide.folders)) {
        setIsBrushMode(false);
        setIsHandTool(false);
        if (isEyedropperActive) cancelEyedropper();
        enterCropMode(selectedLayer.id);
        setOpenTool('edition');
        setActiveTab('edition');
      }
    },
    onToggleBrush: () => {
      if (isEyedropperActive) cancelEyedropper();
      const next = !isBrushMode;
      setIsBrushMode(next);
      if (next) {
        setIsHandTool(false);
        setOpenTool('brush');
        setActiveTab('brush');
        setBrushDrawerCollapsed(false);
      } else if (openTool === 'brush') {
        setOpenTool(null);
      }
    },
    onSelectToolText: () => {
      setIsBrushMode(false);
      setIsHandTool(false);
      if (isEyedropperActive) cancelEyedropper();
      setOpenTool('texts');
      setActiveTab('texts');
    },
    onToggleEyedropper: () => {
      if (isEyedropperActive) cancelEyedropper();
      else startEyedropper();
    },
    onToggleShortcuts: () => setShortcutsOpen(!shortcutsOpen),
    onTempHandStart: () => {
      prevHandBeforeSpaceRef.current = isHandTool;
      setIsHandTool(true);
    },
    onTempHandEnd: () => {
      setIsHandTool(prevHandBeforeSpaceRef.current);
    },
    onZoomIn: () => setViewportZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2)))),
    onZoomOut: () => setViewportZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2)))),
    onZoomFit: () => resetViewport(),
    onZoom100: () => resetViewport(),
  });

  const activeToolMeta = DOCK_TOOLS.find((t) => t.id === openTool);
  const isScrubbing = Boolean(activeSliderId);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLElement | null>(null);
  const drawerScrollRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef<number>(0);

  // Fecha o submenu/gaveta flutuante ao clicar fora dele e fora do dock
  useEffect(() => {
    if ((!openTool && !submenuTool) || isScrubbing) return;
    if (openTool === 'brush' && brushDrawerCollapsed) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (drawerRef.current?.contains(target)) return;
      if (submenuRef.current?.contains(target)) return;
      if (dockRef.current?.contains(target)) return;
      if (target.closest('[role="dialog"]')) return;
      if (submenuTool) {
        setSubmenuTool(null);
        setSubmenuFocusedParam(null);
      }
      if (openTool === 'brush') {
        setBrushDrawerCollapsed(true);
      } else if (openTool) {
        setOpenTool(null);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    return () => window.removeEventListener('pointerdown', handleOutside);
  }, [openTool, submenuTool, isScrubbing, brushDrawerCollapsed, setBrushDrawerCollapsed]);

  useLayoutEffect(() => {
    const el = drawerScrollRef.current;
    if (!el) return;
    if (isScrubbing) {
      savedScrollTopRef.current = el.scrollTop;
    } else if (savedScrollTopRef.current > 0) {
      el.scrollTop = savedScrollTopRef.current;
    }
  }, [isScrubbing]);

  return (
    <div className={clsx('flex-1', 'min-h-0', 'flex', 'flex-col', 'gap-1.5', 'overflow-hidden', 'relative')}>
      {/* 1A. Topo Mobile / < lg compacto em EXATAMENTE 1 linha (~52px) */}
      <div className={clsx('shrink-0', 'flex', 'lg:hidden', 'h-[52px]', 'items-center', 'justify-between', 'gap-1.5', 'bg-surface/95', 'backdrop-blur-md', 'border', 'border-border-subtle', 'rounded-2xl', 'px-2', 'shadow-sm', 'relative', 'z-40')}>
        <button
          type="button"
          onClick={() => {
            if (activeProjectId) {
              markReturnToProjectCreation();
              setStage('project');
            } else {
              clearHistoryAndAssets();
              setStage('launcher');
            }
          }}
          className={clsx('inline-flex', 'items-center', 'justify-center', 'w-9', 'h-9', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'text-fg-muted', 'hover:text-fg', 'cursor-pointer', 'shrink-0')}
          title={activeProjectId ? 'Voltar ao Projeto' : 'Voltar à Tela Inicial'}
          aria-label="Voltar"
        >
          <span className={clsx('material-symbols-outlined', 'text-[18px]')}>arrow_back</span>
        </button>

        <select
          aria-label="Modo do Designer"
          value={studioEditorMode}
          onChange={(e) => handleSwitchEditorMode(e.target.value as StudioEditorMode)}
          className={clsx('h-9', 'min-w-0', 'flex-1', 'max-w-[106px]', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'px-2', 'text-xs', 'font-bold', 'text-fg', 'cursor-pointer')}
        >
          {STUDIO_EDITOR_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.shortLabel}
            </option>
          ))}
        </select>

        <div className={clsx('flex', 'items-center', 'gap-1.5', 'shrink-0')}>
          <button
            type="button"
            disabled={isHydrating}
            onClick={() => {
              void flushAutoSaveNow({ force: true });
            }}
            className={`relative w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer transition-colors disabled:opacity-60 ${
              isHydrating
                ? 'border-border-subtle bg-app text-fg-muted'
                : autoSaveStatus === 'local_offline'
                  ? 'border-red-500/50 bg-red-500/15 text-red-700 dark:text-red-300'
                  : autoSaveStatus === 'saved' || lastSavedAt
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300'
            }`}
            title={
              isHydrating
                ? 'Carregando...'
                : autoSaveStatus === 'saving'
                  ? 'Salvando...'
                  : autoSaveStatus === 'local_offline'
                    ? 'Salvo localmente (offline)'
                    : 'Salvar no Cofre'
            }
            aria-label="Status de salvamento"
          >
            <span
              className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                isHydrating
                  ? 'bg-fg-muted animate-pulse'
                  : autoSaveStatus === 'saving'
                    ? 'bg-amber-400 animate-pulse'
                    : autoSaveStatus === 'local_offline'
                      ? 'bg-red-500'
                      : autoSaveStatus === 'saved' || lastSavedAt
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
              }`}
            />
            <span className={clsx('material-symbols-outlined', 'text-[17px]')}>
              {isHydrating
                ? 'hourglass_top'
                : autoSaveStatus === 'local_offline'
                  ? 'cloud_off'
                  : autoSaveStatus === 'saving'
                    ? 'cloud_sync'
                    : 'save'}
            </span>
          </button>

          {studioEditorMode !== 'video' && (
            <button
              type="button"
              onClick={() => setStage('publish')}
              title="Compartilhar / Exportar"
              className={clsx('h-9', 'px-2', 'rounded-xl', 'bg-[#FFCC00]', 'text-black', 'text-xs', 'font-black', 'flex', 'items-center', 'gap-1', 'whitespace-nowrap', 'cursor-pointer')}
            >
              <span className={clsx('material-symbols-outlined', 'text-[15px]')}>share</span>
              {!activeProjectId && <span>Compartilhar</span>}
            </button>
          )}
          {activeProjectId && (
            <button
              type="button"
              disabled={studioEditorMode !== 'video' && savingProject}
              onClick={() => {
                if (studioEditorMode === 'video') {
                  handleFinishVideoToStage3();
                } else {
                  void handleFinishProjectToStage3();
                }
              }}
              className={clsx('h-9', 'px-2.5', 'rounded-xl', 'bg-accent-primary', 'text-on-accent-primary', 'text-xs', 'font-black', 'flex', 'items-center', 'gap-1', 'whitespace-nowrap', 'cursor-pointer', 'disabled:opacity-50')}
            >
              <span>{studioEditorMode !== 'video' && savingProject ? '...' : 'Finalizar'}</span>
            </button>
          )}

          <div ref={mobileMoreRef} className="relative">
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            className={clsx('inline-flex', 'items-center', 'justify-center', 'w-9', 'h-9', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'text-fg', 'hover:bg-elevated', 'cursor-pointer')}
            title="Mais opções"
            aria-label="Mais opções"
          >
            <span className={clsx('material-symbols-outlined', 'text-[18px]')}>more_vert</span>
          </button>

        {/* Menu ⋮ Mobile agrupando ações secundárias (dentro de mobileMoreRef para pointerdown não fechar antes do onClick) */}
        {mobileMoreOpen && (
          <div className={clsx('absolute', 'top-full', 'right-0', 'mt-2', 'w-72', 'max-w-[calc(100vw-1rem)]', 'max-h-[75vh]', 'overflow-y-auto', 'rounded-2xl', 'bg-surface', 'border', 'border-border-subtle', 'shadow-2xl', 'p-3', 'space-y-3', 'text-xs', 'text-fg', 'z-50')}>
            {/* Renomear título */}
            {!activeProjectId && (
              <div className="space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">Título</span>
                <input
                  type="text"
                  defaultValue={draftTitle}
                  onBlur={(e) => {
                    const clean = e.target.value.trim();
                    if (clean && clean !== draftTitle) {
                      setDraftTitle(clean, true);
                      void renameDraft(
                        { draftId: activeDraftId || undefined, slotIndex: activeDraftSlot || undefined },
                        clean
                      );
                      void flushAutoSaveNow({ force: true, title: clean });
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-app border border-border-subtle text-xs font-bold text-fg"
                />
              </div>
            )}

            {/* Proporção e Orientação */}
            {studioEditorMode !== 'video' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">Proporção & Orientação</span>
                  <button
                    type="button"
                    onClick={() =>
                      setFormatMeta({
                        orientation: resolvedFormat.orientation === 'portrait' ? 'landscape' : 'portrait',
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-elevated border border-border-subtle text-[11px] font-bold text-fg cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px]">
                      {resolvedFormat.orientation === 'landscape' ? 'stay_current_landscape' : 'stay_current_portrait'}
                    </span>
                    <span>{resolvedFormat.orientation === 'landscape' ? 'Paisagem' : 'Retrato'}</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(studioEditorMode === 'grafica' ? GRAPHIC_ASPECTS : IMAGE_ASPECTS).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => adaptFormatTo(key)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        aspectRatio === key ? 'bg-[#FFCC00] text-black' : 'bg-app border border-border-subtle text-fg-muted'
                      }`}
                    >
                      {key === 'a4' ? 'A4' : key === 'a3' ? 'A3' : key === 'panfleto' ? 'Panfleto' : key === 'custom' ? 'Custom' : key}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Controles rápidos do palco com indicador ativo */}
            <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => { setIsHandTool(!isHandTool); setMobileMoreOpen(false); }}
                className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                  isHandTool ? 'border-[#FFCC00] bg-[#FFCC00]/15 text-fg' : 'border-border-subtle bg-app text-fg-muted'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[15px]">pan_tool</span>
                  <span>{isHandTool ? 'Mão ativa' : 'Mão'}</span>
                </span>
                {isHandTool && <span className="w-2 h-2 rounded-full bg-[#FFCC00]" />}
              </button>
              <button
                type="button"
                onClick={() => { setSnapEnabled(!snapEnabled); }}
                className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                  snapEnabled ? 'border-cyan-400 bg-cyan-500/15 text-fg' : 'border-border-subtle bg-app text-fg-muted'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[15px]">grid_on</span>
                  <span>Snap {snapEnabled ? 'ON' : 'OFF'}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => { setCompareMode(compareMode === 'split' ? 'off' : 'split'); setMobileMoreOpen(false); }}
                className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                  compareMode !== 'off' ? 'border-amber-400 bg-amber-500/15 text-fg' : 'border-border-subtle bg-app text-fg-muted'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[15px]">compare</span>
                  <span>Original/Dividir</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMobileGuidesExpanded((v) => !v)}
                className={`flex items-center justify-between gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                  activeOverlay !== 'none' ? 'border-indigo-400 bg-indigo-500/15 text-fg' : 'border-border-subtle bg-app text-fg-muted'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[15px]">architecture</span>
                  <span>Guias</span>
                </span>
                <span className="material-symbols-outlined text-[14px]">
                  {mobileGuidesExpanded ? 'expand_less' : 'expand_more'}
                </span>
              </button>
            </div>

            {mobileGuidesExpanded && (
              <div className="grid grid-cols-2 gap-1 p-2 rounded-xl bg-app border border-border-subtle">
                {([
                  { id: 'none', label: 'Sem Guia' },
                  { id: 'thirds', label: 'Terços' },
                  { id: 'diagonals', label: 'Diagonais' },
                  { id: 'safe_area', label: 'Safe Area' },
                  { id: 'golden_spiral', label: 'Fibonacci' },
                  { id: 'golden_grid', label: 'Grade Áurea' },
                ] as const).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setActiveOverlay(g.id);
                      setMobileGuidesExpanded(false);
                      setMobileMoreOpen(false);
                    }}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-bold text-left cursor-pointer ${
                      activeOverlay === g.id ? 'bg-[#FFCC00] text-black' : 'text-fg-muted hover:bg-elevated'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            )}

            {activeProjectId && (
              <div className="space-y-1.5 pt-2 border-t border-border-subtle">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => { setScriptDrawerOpen((v) => !v); setMobileMoreOpen(false); }}
                    className={`flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                      scriptDrawerOpen ? 'border-[#FFCC00] bg-[#FFCC00]/15 text-fg' : 'border-border-subtle bg-app text-fg-muted'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[15px]">article</span>
                    <span>Roteiro</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPinModeActive((v) => !v); setMobileMoreOpen(false); }}
                    className={`flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                      pinModeActive ? 'border-amber-400 bg-amber-500/15 text-fg' : 'border-border-subtle bg-app text-fg-muted'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[15px]">push_pin</span>
                    <span>Pins</span>
                  </button>
                </div>
                {activeCanvasBranchId && activeCanvasBranchName !== 'main' && !isMainReadOnly && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-app border border-border-subtle text-[11px]">
                    <span className="truncate text-fg-muted">
                      Branch: <strong className="text-fg">{activeCanvasBranchName}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={mergingCanvasBranch}
                      onClick={() => { void handleMergeCanvasBranchToMain(); setMobileMoreOpen(false); }}
                      className="px-2 py-0.5 rounded-lg bg-elevated border border-border-subtle font-bold text-fg shrink-0 cursor-pointer"
                    >
                      {mergingCanvasBranch ? '...' : 'Mesclar na main'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Ações secundárias */}
            <div className="space-y-1 pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => { setMobileMoreOpen(false); setIsDrawerOpen(true); }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-elevated text-left font-bold cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-amber-500">history</span>
                <span>Histórico / Versões</span>
              </button>
              <button
                type="button"
                onClick={() => { setMobileMoreOpen(false); setInstagramPreviewOpen(true); }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-elevated text-left font-bold cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-pink-500">grid_view</span>
                <span>Simulador IG</span>
              </button>
              <button
                type="button"
                onClick={() => { setMobileMoreOpen(false); setMobileTransferOpen(true); }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-elevated text-left font-bold cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-indigo-400">drive_file_move</span>
                <span>Mover / Copiar / Duplicar</span>
              </button>
              <button
                type="button"
                onClick={() => { setMobileMoreOpen(false); setWorkspacePrefsOpen(true); }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-elevated text-left font-bold cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px] text-fg-muted">tune</span>
                <span>Preferências do Workspace</span>
              </button>
            </div>
          </div>
        )}
          </div>
        </div>
      </div>

      {/* 1B. Topbar Desktop (>= lg) */}
      <div className={clsx('shrink-0', 'hidden', 'lg:flex', 'flex-col', 'gap-1.5', 'bg-surface/95', 'backdrop-blur-md', 'border', 'border-border-subtle', 'rounded-2xl', 'px-3', 'py-2', 'shadow-sm')}>
        {/* Linha 1: Navegação + 3 Modos do Studio + Ação Final */}
        <div className={clsx('flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-1.5')}>
          <div className={clsx('flex', 'items-center', 'gap-1.5', 'shrink-0')}>
            <button
              type="button"
              onClick={() => {
                clearHistoryAndAssets();
                setStage('launcher');
              }}
              className={clsx('inline-flex', 'items-center', 'gap-1', 'px-2', 'sm:px-2.5', 'py-1.5', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'text-xs', 'font-bold', 'text-fg-muted', 'hover:text-fg', 'transition-all', 'cursor-pointer', 'shrink-0')}
              title="Voltar à Tela Inicial"
            >
              <span className={clsx('material-symbols-outlined', 'text-[16px]')}>arrow_back</span>
              <span className={clsx('hidden', 'sm:inline')}>Início</span>
            </button>

            {activeProjectId && (
              <button
                type="button"
                onClick={() => {
                  markReturnToProjectCreation();
                  setStage('project');
                }}
                className={clsx('inline-flex', 'items-center', 'gap-1', 'px-2', 'sm:px-2.5', 'py-1.5', 'rounded-xl', 'border', 'border-amber-500/40', 'bg-amber-500/10', 'text-xs', 'font-bold', 'text-amber-300', 'hover:bg-amber-500/20', 'transition-all', 'cursor-pointer', 'shrink-0')}
                title="Voltar ao Painel do Projeto"
              >
                <span className={clsx('material-symbols-outlined', 'text-[15px]')}>folder_open</span>
                <span className={clsx('hidden', 'sm:inline')}>Projeto</span>
              </button>
            )}

            {/* Título editável inline + badge de status */}
            {!activeProjectId && (
              <div className={clsx('flex', 'items-center', 'gap-1.5', 'min-w-0', 'max-w-[190px]', 'sm:max-w-[260px]')}>
                {isEditingTitle ? (
                  <input
                    ref={titleInputRef}
                    type="text"
                    value={titleInputValue}
                    onChange={(e) => setTitleInputValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const clean = titleInputValue.trim();
                        if (clean) {
                          setDraftTitle(clean, true);
                          void renameDraft(
                            { draftId: activeDraftId || undefined, slotIndex: activeDraftSlot || undefined },
                            clean
                          );
                          void flushAutoSaveNow({ force: true, title: clean });
                        }
                        setIsEditingTitle(false);
                      } else if (e.key === 'Escape') {
                        setIsEditingTitle(false);
                      }
                    }}
                    onBlur={() => {
                      const clean = titleInputValue.trim();
                      if (clean && clean !== draftTitle) {
                        setDraftTitle(clean, true);
                        void renameDraft(
                          { draftId: activeDraftId || undefined, slotIndex: activeDraftSlot || undefined },
                          clean
                        );
                        void flushAutoSaveNow({ force: true, title: clean });
                      }
                      setIsEditingTitle(false);
                    }}
                    maxLength={120}
                    autoFocus
                    aria-label="Título do rascunho"
                    className={clsx('w-full', 'px-2', 'py-1', 'rounded-lg', 'bg-app', 'border', 'border-accent-primary', 'text-xs', 'font-bold', 'text-fg', 'focus:outline-hidden')}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTitleInputValue(draftTitle);
                      setIsEditingTitle(true);
                      setTimeout(() => titleInputRef.current?.select(), 0);
                    }}
                    title="Clique para renomear este rascunho"
                    className={clsx('group', 'flex', 'items-center', 'gap-1', 'px-2', 'py-1', 'rounded-lg', 'hover:bg-app/80', 'border', 'border-transparent', 'hover:border-border-subtle', 'text-left', 'min-w-0', 'cursor-pointer', 'transition-colors')}
                  >
                    <span className={clsx('text-xs', 'font-bold', 'text-fg', 'truncate')}>{draftTitle}</span>
                    <span className={clsx('material-symbols-outlined', 'text-[13px]', 'text-fg-muted', 'opacity-60', 'group-hover:opacity-100', 'shrink-0')}>
                      edit
                    </span>
                  </button>
                )}
                <span
                  className={`hidden md:inline-flex px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider shrink-0 ${draftStatus === 'published'
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    }`}
                >
                  {draftStatus === 'published' ? 'Publicado' : 'Rascunho'}
                </span>
              </div>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Modos do Designer"
            className={clsx('flex', 'flex-wrap', 'items-center', 'gap-0.5', 'bg-app', 'p-0.5', 'rounded-xl', 'border', 'border-border-subtle', 'max-w-full')}
          >
            {STUDIO_EDITOR_MODES.map((m) => {
              const isModeActive = studioEditorMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={isModeActive}
                  onClick={() => handleSwitchEditorMode(m.id)}
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${isModeActive
                    ? 'bg-[#FFCC00] text-black shadow-xs'
                    : 'text-fg-muted hover:text-fg'
                    }`}
                >
                  <span className={clsx('material-symbols-outlined', 'text-[15px]', 'leading-none')}>{m.icon}</span>
                  <span className="sm:hidden">{m.shortLabel}</span>
                  <span className={clsx('hidden', 'sm:inline')}>{m.label}</span>
                </button>
              );
            })}
          </div>

          <div className={clsx('flex', 'items-center', 'gap-1.5', 'shrink-0', 'ml-auto', 'sm:ml-0')}>
            {studioEditorMode !== 'video' && (
              <button
                type="button"
                onClick={() => setStage('publish')}
                className={clsx('px-2.5', 'sm:px-3.5', 'py-1.5', 'rounded-xl', 'bg-[#FFCC00]', 'text-black', 'text-xs', 'font-black', 'hover:bg-[#FFD633]', 'transition-all', 'shadow-md', 'flex', 'items-center', 'gap-1.5', 'cursor-pointer')}
              >
                <span className={clsx('material-symbols-outlined', 'text-[15px]')}>share</span>
                <span>Compartilhar</span>
              </button>
            )}
            {activeProjectId && (
              <button
                type="button"
                disabled={studioEditorMode !== 'video' && savingProject}
                onClick={() => {
                  if (studioEditorMode === 'video') {
                    handleFinishVideoToStage3();
                  } else {
                    void handleFinishProjectToStage3();
                  }
                }}
                className={clsx('px-2.5', 'sm:px-3.5', 'py-1.5', 'rounded-xl', 'bg-accent-primary', 'text-on-accent-primary', 'hover:bg-accent-primary-hover', 'text-xs', 'font-black', 'transition-all', 'shadow-md', 'flex', 'items-center', 'gap-1', 'cursor-pointer', 'disabled:opacity-50')}
              >
                <span>
                  {studioEditorMode !== 'video' && savingProject
                    ? 'Salvando...'
                    : 'Finalizar no projeto'}
                </span>
                <span className={clsx('material-symbols-outlined', 'text-[15px]')}>check</span>
              </button>
            )}
          </div>
        </div>

        {/* Linha 2: Formatos do modo ativo (Imagem ou Gráfico) + Ferramentas rápidas */}
        {studioEditorMode !== 'video' && (
          <div className={clsx('flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-1.5', 'pt-1.5', 'border-t', 'border-border-subtle/70')}>
            <div className={clsx('flex', 'flex-wrap', 'items-center', 'gap-1.5', 'min-w-0')}>
              <div className={clsx('flex', 'flex-wrap', 'items-center', 'gap-0.5', 'bg-app', 'p-0.5', 'rounded-xl', 'border', 'border-border-subtle')}>
                {(studioEditorMode === 'grafica' ? GRAPHIC_ASPECTS : IMAGE_ASPECTS).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => adaptFormatTo(key)}
                    title={ASPECT_DIMENSIONS[key].label}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${aspectRatio === key
                      ? 'bg-[#FFCC00] text-black shadow-xs'
                      : 'text-fg-muted hover:text-fg'
                      }`}
                  >
                    {key === 'a4'
                      ? 'A4'
                      : key === 'a3'
                        ? 'A3'
                        : key === 'panfleto'
                          ? 'Panfleto'
                          : key === 'custom'
                            ? 'Custom'
                            : key}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  setFormatMeta({
                    orientation: resolvedFormat.orientation === 'portrait' ? 'landscape' : 'portrait',
                  })
                }
                title={`Alternar Retrato / Paisagem (${resolvedFormat.editWidth}×${resolvedFormat.editHeight}px)`}
                className={clsx('inline-flex', 'items-center', 'gap-1', 'px-2', 'py-1.5', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'text-[11px]', 'font-bold', 'text-fg-secondary', 'hover:text-fg', 'cursor-pointer', 'shrink-0')}
              >
                <span className={clsx('material-symbols-outlined', 'text-[15px]')}>
                  {resolvedFormat.orientation === 'landscape'
                    ? 'stay_current_landscape'
                    : 'stay_current_portrait'}
                </span>
                <span className={clsx('hidden', 'md:inline')}>
                  {resolvedFormat.orientation === 'landscape' ? 'Paisagem' : 'Retrato'}
                </span>
              </button>

              {studioEditorMode === 'grafica' && aspectRatio === 'panfleto' && (
                <button
                  type="button"
                  onClick={() => {
                    const nextTrifold = !resolvedFormat.trifoldEnabled;
                    setFormatMeta({
                      trifoldEnabled: nextTrifold,
                      orientation: nextTrifold ? 'landscape' : 'portrait',
                    });
                  }}
                  title="Alternar dobras Trifold (3 painéis)"
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer shrink-0 ${resolvedFormat.trifoldEnabled
                    ? 'border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                    : 'border-border-subtle bg-app text-fg-secondary hover:text-fg'
                    }`}
                >
                  <span className={clsx('material-symbols-outlined', 'text-[15px]')}>view_column</span>
                  <span className={clsx('hidden', 'sm:inline')}>Trifold</span>
                </button>
              )}

            </div>

            <div className={clsx('flex', 'flex-wrap', 'items-center', 'gap-1.5')}>
              {activeProjectId && (
                <>
                  <button
                    type="button"
                    onClick={() => setScriptDrawerOpen((v) => !v)}
                    className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 cursor-pointer ${scriptDrawerOpen
                      ? 'border-[#FFCC00] bg-[#FFCC00]/20 text-amber-300'
                      : 'border-border-subtle bg-app text-fg-muted hover:text-fg'
                      }`}
                    title="Abrir Roteiro do Projeto lado a lado"
                  >
                    <span className={clsx('material-symbols-outlined', 'text-[16px]')}>article</span>
                    <span className={clsx('hidden', 'md:inline')}>Roteiro</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPinModeActive((v) => !v)}
                    className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 cursor-pointer ${pinModeActive
                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                      : 'border-border-subtle bg-app text-fg-muted hover:text-fg'
                      }`}
                    title="Modo Pins de Comentário no Canvas"
                  >
                    <span className={clsx('material-symbols-outlined', 'text-[16px]')}>push_pin</span>
                    <span className={clsx('hidden', 'md:inline')}>Pins</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingProject}
                    onClick={() => handleSaveProjectCanvas(false)}
                    className={clsx('px-2', 'sm:px-2.5', 'py-1.5', 'rounded-xl', 'border', 'border-emerald-500/50', 'bg-emerald-500/15', 'text-xs', 'font-bold', 'text-emerald-300', 'hover:bg-emerald-500/25', 'disabled:opacity-50', 'flex', 'items-center', 'gap-1', 'cursor-pointer')}
                    title="Salvar Canvas no Projeto da Organização"
                  >
                    <span className={clsx('material-symbols-outlined', 'text-[15px]')}>cloud_done</span>
                    <span className={clsx('hidden', 'sm:inline')}>
                      {savingProject ? 'Salvando...' : 'Salvar Projeto'}
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setIsDrawerOpen(true)}
                className={clsx('p-1.5', 'sm:px-2.5', 'sm:py-1.5', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'text-xs', 'font-bold', 'text-fg-muted', 'hover:text-fg', 'flex', 'items-center', 'gap-1', 'cursor-pointer')}
                title="Abrir Histórico de Versões e Rascunhos"
              >
                <span className={clsx('material-symbols-outlined', 'text-[16px]')}>history</span>
                <span className={clsx('hidden', 'md:inline')}>Versões</span>
              </button>

              <div className={clsx('flex', 'items-center', 'gap-1')}>
                <button
                  type="button"
                  disabled={isHydrating}
                  onClick={() => {
                    void flushAutoSaveNow({ force: true });
                  }}
                  className={`relative px-2 sm:px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 ${isHydrating
                    ? 'border-border-subtle bg-app text-fg-muted'
                    : autoSaveStatus === 'local_offline'
                      ? 'border-red-500/50 bg-red-500/15 text-red-700 dark:text-red-300 hover:bg-red-500/25'
                      : autoSaveStatus === 'saved' || lastSavedAt
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                        : 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25'
                    }`}
                  title={
                    isHydrating
                      ? 'Carregando arte do Cofre...'
                      : autoSaveStatus === 'local_offline'
                        ? 'Salvo localmente (sem conexão). Clique para salvar manualmente ou tentar novamente.'
                        : (() => {
                            const formatted = formatSavedTime(autoSaveLastAt || lastSavedAt);
                            if (formatted) return `Salvo no cofre às ${formatted}`;
                            return autoSaveStatus === 'saved' || lastSavedAt
                              ? 'Salvo no cofre'
                              : 'Salvar no Cofre e criar ponto em Versões';
                          })()
                  }
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${isHydrating
                      ? 'bg-fg-muted animate-pulse'
                      : autoSaveStatus === 'saving'
                        ? 'bg-amber-400 animate-pulse'
                        : autoSaveStatus === 'local_offline'
                          ? 'bg-red-500'
                          : autoSaveStatus === 'saved' || lastSavedAt
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                      }`}
                  />
                  <span className={clsx('material-symbols-outlined', 'text-[15px]')}>
                    {isHydrating
                      ? 'hourglass_top'
                      : autoSaveStatus === 'local_offline'
                        ? 'cloud_off'
                        : autoSaveStatus === 'saving'
                          ? 'cloud_sync'
                          : 'save'}
                  </span>
                  <span className={clsx('hidden', 'sm:inline', 'whitespace-nowrap')}>
                    {isHydrating
                      ? 'Carregando...'
                      : autoSaveStatus === 'saving'
                        ? 'Salvando no cofre...'
                        : autoSaveStatus === 'local_offline'
                          ? 'Salvo localmente · reconectando...'
                          : (() => {
                              const formatted = formatSavedTime(autoSaveLastAt || lastSavedAt);
                              if (formatted) return `Salvo no cofre · ${formatted}`;
                              return autoSaveStatus === 'saved' || autoSaveLastAt || lastSavedAt
                                ? 'Salvo no cofre'
                                : 'Salvar';
                            })()}
                  </span>
                </button>
                {autoSaveStatus === 'local_offline' && (
                  <button
                    type="button"
                    onClick={() => void retryAutoSaveSync()}
                    className={clsx('px-2', 'py-1.5', 'rounded-xl', 'border', 'border-red-500/40', 'bg-red-500/10', 'text-[11px]', 'font-bold', 'text-red-700', 'dark:text-red-300', 'hover:bg-red-500/20', 'cursor-pointer')}
                    title="Tentar sincronizar com o Cofre agora"
                  >
                    Tentar novamente
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 2. Dimensões Customizadas (mm/cm/px) quando modo gráfico && formato === 'custom' */}
      {studioEditorMode === 'grafica' && aspectRatio === 'custom' && (
        <div className={clsx('shrink-0', 'flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-2', 'px-3', 'py-1.5', 'rounded-xl', 'bg-surface', 'border', 'border-border-subtle', 'text-xs')}>
          <div className={clsx('flex', 'flex-wrap', 'items-center', 'gap-2')}>
            <span className={clsx('font-bold', 'text-fg-secondary')}>Tamanho personalizado:</span>
            <input
              type="number"
              min={10}
              max={7200}
              aria-label="Largura customizada"
              value={formatMeta.customWidth ?? 1200}
              onChange={(e) =>
                setFormatMeta({ customWidth: Math.max(10, Number(e.target.value) || 1200) })
              }
              className={clsx('w-20', 'px-2', 'py-1', 'rounded-lg', 'bg-app', 'border', 'border-border-subtle', 'text-fg', 'font-mono', 'text-xs')}
            />
            <span className="text-fg-muted">×</span>
            <input
              type="number"
              min={10}
              max={7200}
              aria-label="Altura customizada"
              value={formatMeta.customHeight ?? 1500}
              onChange={(e) =>
                setFormatMeta({ customHeight: Math.max(10, Number(e.target.value) || 1500) })
              }
              className={clsx('w-20', 'px-2', 'py-1', 'rounded-lg', 'bg-app', 'border', 'border-border-subtle', 'text-fg', 'font-mono', 'text-xs')}
            />
            <select
              aria-label="Unidade customizada"
              value={formatMeta.customUnit || 'px'}
              onChange={(e) => setFormatMeta({ customUnit: e.target.value as StudioCustomUnit })}
              className={clsx('px-2', 'py-1', 'rounded-lg', 'bg-app', 'border', 'border-border-subtle', 'text-fg', 'font-bold', 'text-xs', 'cursor-pointer')}
            >
              <option value="px">px</option>
              <option value="mm">mm</option>
              <option value="cm">cm</option>
            </select>
          </div>
          <span className={clsx('font-mono', 'text-[11px]', 'text-fg-muted')}>
            Palco: {resolvedFormat.editWidth}×{resolvedFormat.editHeight}px • PDF: {resolvedFormat.pageMmWidth}×{resolvedFormat.pageMmHeight}mm
          </span>
        </div>
      )}

      {studioEditorMode === 'video' ? (
        <div className={clsx('flex-1', 'min-h-0', 'flex', 'flex-col', 'gap-2', 'overflow-hidden')}>
          {activeProjectId && projectDetail?.project ? (
            <div className={clsx('flex-1', 'min-h-0', 'overflow-y-auto', 'rounded-2xl', 'border', 'border-border-subtle', 'bg-surface/95', 'p-2', 'sm:p-3')}>
              <StudioEngineErrorBoundary
                engineKind="video"
                projectId={activeProjectId}
                isSimple={isSimple}
                onResetEngine={() => setVideoResetKey((k) => k + 1)}
              >
                <StudioVideoWorkbench
                  key={`${projectDetail.project.id}-${videoResetKey}`}
                  project={projectDetail.project}
                  currentUserId={userId}
                  roteiroMarkdown={activeScriptBranch?.current_content || ''}
                  onProjectPatched={(patched) =>
                    setProjectDetail((prev) => (prev ? { ...prev, project: patched } : prev))
                  }
                  onRefresh={async () => {
                    const refreshed = await adapter.projects.getDetail(activeProjectId);
                    if (refreshed.ok) setProjectDetail(refreshed);
                  }}
                  onFinishInProject={handleFinishVideoToStage3}
                />
              </StudioEngineErrorBoundary>
            </div>
          ) : activeProjectId ? (
            <div className={clsx('flex-1', 'min-h-0', 'flex', 'items-center', 'justify-center', 'rounded-2xl', 'border', 'border-border-subtle', 'bg-surface/95', 'p-6', 'text-xs', 'text-fg-muted', 'font-mono', 'animate-pulse')}>
              Carregando projeto para o Editor de Vídeos...
            </div>
          ) : personalVideoProject ? (
            <div className={clsx('flex-1', 'min-h-0', 'overflow-y-auto', 'rounded-2xl', 'border', 'border-border-subtle', 'bg-surface/95', 'p-2', 'sm:p-3')}>
              <StudioEngineErrorBoundary
                engineKind="video"
                projectId={personalVideoProject.id}
                isSimple={isSimple}
                onResetEngine={() => setVideoResetKey((k) => k + 1)}
              >
                <StudioVideoWorkbench
                  key={`${personalVideoProject.id}-${videoResetKey}`}
                  project={personalVideoProject}
                  currentUserId={userId}
                  onProjectPatched={(patched) => setPersonalVideoProject(patched)}
                />
              </StudioEngineErrorBoundary>
            </div>
          ) : (
            <div className={clsx('flex-1', 'min-h-0', 'overflow-y-auto', 'flex', 'items-center', 'justify-center', 'p-4')}>
              <div className={clsx('w-full', 'max-w-md', 'rounded-2xl', 'border', 'border-border-subtle', 'bg-surface/95', 'p-5', 'space-y-3', 'shadow-lg')}>
                <div className={clsx('flex', 'items-center', 'gap-2.5')}>
                  <span className={clsx('material-symbols-outlined', 'text-[24px]', 'text-[var(--accent-primary-text)]')}>
                    movie
                  </span>
                  <div>
                    <h2 className={clsx('text-sm', 'font-black', 'text-fg')}>Editor de Vídeos (Timeline 60 FPS)</h2>
                    <p className={clsx('text-[11px]', 'text-fg-muted')}>
                      {scope !== 'personal' && organizationId
                        ? 'Crie ou abra um projeto da equipe para montar clipes, áudio, trilhas e legendas.'
                        : 'Crie um vídeo pessoal na timeline 60 FPS com salvamento local automático.'}
                    </p>
                  </div>
                </div>

                <div className={clsx('space-y-2.5', 'pt-1')}>
                  <label className={clsx('block', 'space-y-1')}>
                    <span className={clsx('text-[10px]', 'font-bold', 'uppercase', 'text-fg-muted')}>
                      {scope !== 'personal' && organizationId
                        ? 'Nome do projeto de vídeo'
                        : 'Nome do vídeo pessoal'}
                    </span>
                    <input
                      type="text"
                      value={quickVideoTitle}
                      onChange={(e) => setQuickVideoTitle(e.target.value)}
                      placeholder="Ex.: Experimento em 60 segundos"
                      className={clsx('w-full', 'px-3', 'py-2', 'rounded-xl', 'bg-app', 'border', 'border-border-subtle', 'text-xs', 'text-fg', 'focus:outline-none', 'focus:border-accent-primary')}
                    />
                  </label>
                  {videoProjectError && (
                    <p className={clsx('text-[11px]', 'text-red-400', 'font-bold')}>{videoProjectError}</p>
                  )}
                  <div className={clsx('flex', 'flex-wrap', 'items-center', 'gap-2')}>
                    <button
                      type="button"
                      disabled={creatingVideoProject}
                      onClick={() => void handleCreateVideoProjectFromWorkspace()}
                      className={clsx('px-3.5', 'py-2', 'rounded-xl', 'bg-accent-primary', 'text-on-accent-primary', 'text-xs', 'font-black', 'hover:bg-accent-primary-hover', 'transition-colors', 'cursor-pointer', 'disabled:opacity-50')}
                    >
                      {creatingVideoProject
                        ? 'Criando...'
                        : scope !== 'personal' && organizationId
                          ? 'Criar projeto de vídeo e editar'
                          : 'Abrir Editor de Vídeos →'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchEditorMode('imagem')}
                      className={clsx('px-3', 'py-2', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'text-xs', 'font-bold', 'text-fg-muted', 'hover:text-fg', 'cursor-pointer')}
                    >
                      Voltar para Imagens
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : studioEditorMode === 'grafica' ? (
        <div className={clsx('flex-1', 'min-h-0', 'flex', 'flex-col', 'gap-2', 'overflow-hidden')}>
          <div className="shrink-0">
            <StudioCarouselStrip />
          </div>
          <div className={clsx('flex-1', 'min-h-0', 'overflow-hidden', 'rounded-2xl', 'border', 'border-border-subtle', 'bg-surface/95')}>
            <StudioEngineErrorBoundary
              key={`graphic-${canvasResetKey}`}
              engineKind="canvas"
              projectId={activeProjectId || undefined}
              isSimple={isSimple}
              onResetEngine={() => setCanvasResetKey((k) => k + 1)}
            >
              <StudioGraphicEditor
                scene={
                  activeSlide.vectorScene ??
                  buildInitialVectorScene(
                    resolvedFormat.editWidth,
                    resolvedFormat.editHeight,
                    resolvedFormat.pageMmWidth,
                    resolvedFormat.pageMmHeight,
                    activeSlide.backgroundColor
                  )
                }
                onChange={(nextScene) => {
                  updateSlide(activeSlide.id, {
                    mode: 'graphic',
                    vectorScene: nextScene,
                  });
                }}
                readOnly={
                  projectDetail?.project?.phase === 'aprovado' ||
                  projectDetail?.project?.phase === 'arquivado'
                }
                projectId={activeProjectId || undefined}
              />
            </StudioEngineErrorBoundary>
          </div>
        </div>
      ) : (
        <>
          {activeProjectId && isMainReadOnly && (
            <div className={clsx('shrink-0', 'px-3', 'py-1.5', 'rounded-xl', 'bg-surface', 'border', 'border-border-subtle', 'text-fg', 'text-xs', 'flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-2')}>
              <span>
                Visualizando branch <strong>main</strong> em somente-leitura.
              </span>
              <button
                type="button"
                disabled={creatingCanvasBranch}
                onClick={() => void handleCreatePersonalCanvasBranch()}
                className={clsx('px-2.5', 'py-1', 'rounded-lg', 'bg-primary', 'text-on-primary', 'text-[11px]', 'font-bold', 'hover:opacity-90', 'disabled:opacity-50', 'cursor-pointer')}
              >
                {creatingCanvasBranch ? 'Criando...' : 'Criar minha branch'}
              </button>
            </div>
          )}

          {activeProjectId && !isMainReadOnly && activeCanvasBranchId && activeCanvasBranchName !== 'main' && (
            <div className={clsx('shrink-0', 'hidden', 'lg:flex', 'items-center', 'justify-end', 'gap-2', 'px-1')}>
              <span className={clsx('inline-flex', 'items-center', 'gap-2', 'px-2.5', 'py-1', 'rounded-full', 'bg-surface', 'border', 'border-border-subtle', 'text-[11px]', 'text-fg-muted')}>
                <span>
                  Branch: <strong className="text-fg">{activeCanvasBranchName}</strong>
                </span>
                <button
                  type="button"
                  disabled={mergingCanvasBranch}
                  onClick={() => void handleMergeCanvasBranchToMain()}
                  className={clsx('px-2', 'py-0.5', 'rounded-full', 'bg-elevated', 'border', 'border-border-subtle', 'text-fg', 'font-semibold', 'hover:bg-surface-hover', 'disabled:opacity-50', 'cursor-pointer')}
                >
                  {mergingCanvasBranch ? 'Mesclando...' : 'Mesclar na main'}
                </button>
              </span>
            </div>
          )}

          {unifiedProjectSave.remoteAhead && (
            <div className={clsx('shrink-0', 'px-3', 'py-2', 'rounded-xl', 'bg-surface', 'border', 'border-border-subtle', 'text-fg', 'text-xs', 'flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-2')}>
              <span className="font-semibold">Versão mais nova na nuvem</span>
              <div className={clsx('flex', 'items-center', 'gap-1.5')}>
                <button
                  type="button"
                  onClick={() => void unifiedProjectSave.acceptRemoteVersion()}
                  className={clsx('px-2.5', 'py-1', 'rounded-lg', 'bg-elevated', 'border', 'border-border-subtle', 'text-fg', 'text-[11px]', 'font-bold', 'hover:bg-app', 'cursor-pointer')}
                >
                  Atualizar
                </button>
                <button
                  type="button"
                  onClick={unifiedProjectSave.keepLocalVersion}
                  className={clsx('px-2.5', 'py-1', 'rounded-lg', 'bg-surface', 'border', 'border-border-subtle', 'text-[11px]', 'font-bold', 'hover:bg-surface-hover', 'cursor-pointer')}
                >
                  Manter local
                </button>
              </div>
            </div>
          )}

          {projectSaveNotice && (
            <div className={clsx('shrink-0', 'px-3', 'py-1.5', 'rounded-xl', 'bg-emerald-500/15', 'border', 'border-emerald-500/30', 'text-emerald-300', 'text-xs', 'font-bold', 'text-center')}>
              {projectSaveNotice}
            </div>
          )}

          {conflict409 && (
            <div className={clsx('shrink-0', 'px-3', 'py-2', 'rounded-xl', 'bg-amber-500/15', 'border', 'border-amber-500/40', 'text-amber-200', 'text-xs', 'flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-2')}>
              <span className="font-bold">
                Conflito (409): Outro membro salvou o canvas deste projeto antes de você.
              </span>
              <div className={clsx('flex', 'items-center', 'gap-1.5')}>
                <button
                  type="button"
                  onClick={handleReloadProjectCanvas}
                  className={clsx('px-2.5', 'py-1', 'rounded-lg', 'bg-surface', 'border', 'border-border-subtle', 'text-[11px]', 'font-bold', 'hover:bg-surface-hover', 'cursor-pointer')}
                >
                  Recarregar versão atual
                </button>
                <button
                  type="button"
                  onClick={() => {
                    saveCurrentToDraftSlot(activeDraftSlot || 1);
                    setConflict409(false);
                    setProjectSaveNotice('Cópia salva no seu rascunho privado.');
                  }}
                  className={clsx('px-2.5', 'py-1', 'rounded-lg', 'bg-surface', 'border', 'border-border-subtle', 'text-[11px]', 'font-bold', 'hover:bg-surface-hover', 'cursor-pointer')}
                >
                  Salvar em Rascunho
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveProjectCanvas(true)}
                  className={clsx('px-2.5', 'py-1', 'rounded-lg', 'bg-amber-500', 'text-black', 'text-[11px]', 'font-black', 'hover:bg-amber-400', 'cursor-pointer')}
                >
                  Sobrescrever Projeto
                </button>
              </div>
            </div>
          )}

          {/* 3. Palco Central + Barra Superior + Dock Reposicionável */}
          <div className={clsx('relative', 'flex-1', 'min-h-0', 'flex', 'flex-col', 'items-center', 'justify-center', 'gap-1.5', 'overflow-hidden')}>
            <div className={clsx('shrink-0', 'hidden', 'lg:flex', 'w-full', 'justify-center')}>
              <StudioTopActionBar onOpenWorkspacePrefs={() => setWorkspacePrefsOpen(true)} />
            </div>
            <div
              data-workspace-anchor={workspaceLayout.toolbarAnchor}
              className={clsx(
                'relative',
                'flex-1',
                'min-h-0',
                'w-full',
                'flex',
                'gap-1.5',
                workspaceLayout.toolbarAnchor === 'left' || workspaceLayout.toolbarAnchor === 'right'
                  ? 'flex-row items-stretch'
                  : 'flex-col items-stretch'
              )}
            >
            <div
              className={clsx(
                'relative',
                'flex-1',
                'min-h-0',
                'min-w-0',
                'flex',
                'items-center',
                'justify-center',
                workspaceLayout.toolbarAnchor === 'left' || workspaceLayout.toolbarAnchor === 'top'
                  ? 'order-2'
                  : 'order-1'
              )}
            >
              <StudioEngineErrorBoundary
                key={canvasResetKey}
                engineKind="canvas"
                projectId={activeProjectId || undefined}
                isSimple={isSimple}
                onRecoverSnapshot={(snap) => {
                  const payload = snap?.payload as { slides?: unknown[] } | undefined;
                  if (payload && Array.isArray(payload.slides) && payload.slides.length > 0) {
                    loadProjectCanvas(
                      payload.slides as typeof slides,
                      aspectRatio,
                      projectDetail?.project?.project_type ?? null
                    );
                    setProjectSaveNotice('Canvas recuperado do rascunho local cifrado.');
                  }
                  setCanvasResetKey((k) => k + 1);
                }}
                onResetEngine={() => setCanvasResetKey((k) => k + 1)}
              >
                {/* Pílula flutuante Undo/Redo (somente Desfazer e Refazer) */}
                <div className="absolute top-3 left-3 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-surface/85 border border-border-subtle backdrop-blur-md shadow-md">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={undo}
                    title="Desfazer"
                    className="p-1 rounded-full text-fg hover:bg-elevated disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">undo</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={redo}
                    title="Refazer"
                    className="p-1 rounded-full text-fg hover:bg-elevated disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">redo</span>
                  </button>
                </div>
                {workspacePrefsOpen && (
                  <div
                    ref={workspacePrefsRef}
                    className="absolute top-3 right-3 z-40 w-64 rounded-2xl bg-surface border border-border-subtle shadow-2xl p-3 space-y-2 text-xs text-fg"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold">Preferências do Workspace</span>
                      <button
                        type="button"
                        onClick={() => setWorkspacePrefsOpen(false)}
                        className="p-1 rounded-lg text-fg-muted hover:bg-elevated cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">close</span>
                      </button>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-fg-muted">Preset</span>
                      <div className="grid grid-cols-3 gap-1">
                        {(['dual-studio', 'focus', 'classic'] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => workspaceLayout.setPreset(p)}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              workspaceLayout.preset === p
                                ? 'border-indigo-500 bg-indigo-500/15 text-fg'
                                : 'border-border-subtle bg-elevated text-fg-muted'
                            }`}
                          >
                            {p === 'dual-studio' ? 'Dual' : p === 'focus' ? 'Foco' : 'Clássico'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-fg-muted">Âncora da barra</span>
                      <select
                        value={workspaceLayout.toolbarAnchor}
                        onChange={(e) => workspaceLayout.setToolbarAnchor(e.target.value as any)}
                        className="w-full rounded-lg border border-border-subtle bg-app px-2 py-1 text-xs text-fg"
                      >
                        <option value="left">Esquerda</option>
                        <option value="bottom">Inferior</option>
                        <option value="right">Direita</option>
                        <option value="top">Superior</option>
                        <option value="floating">Flutuante</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px] text-fg-muted">Painéis laterais</span>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (workspaceLayout.preset === 'focus') {
                              workspaceLayout.setPreset('dual-studio');
                            } else {
                              workspaceLayout.toggleLeftPanel();
                            }
                          }}
                          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            workspaceLayout.leftPanelOpen && workspaceLayout.preset !== 'focus'
                              ? 'border-indigo-500 bg-indigo-500/15 text-fg'
                              : 'border-border-subtle bg-elevated text-fg-muted'
                          }`}
                        >
                          Esq: {workspaceLayout.leftPanelOpen && workspaceLayout.preset !== 'focus' ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (workspaceLayout.preset === 'focus') {
                              workspaceLayout.setPreset('dual-studio');
                            } else {
                              workspaceLayout.toggleRightPanel();
                            }
                          }}
                          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            workspaceLayout.rightPanelOpen && workspaceLayout.preset !== 'focus'
                              ? 'border-indigo-500 bg-indigo-500/15 text-fg'
                              : 'border-border-subtle bg-elevated text-fg-muted'
                          }`}
                        >
                          Dir: {workspaceLayout.rightPanelOpen && workspaceLayout.preset !== 'focus' ? 'ON' : 'OFF'}
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => workspaceLayout.resetToDefault()}
                      className="w-full py-1.5 rounded-lg border border-border-subtle bg-elevated text-[11px] font-semibold text-fg hover:bg-app cursor-pointer"
                    >
                      Restaurar padrão
                    </button>
                  </div>
                )}
                <div
                  data-layout-preset={workspaceLayout.preset}
                  data-toolbar-anchor={workspaceLayout.toolbarAnchor}
                  className="w-full h-full flex items-stretch justify-center gap-2 min-h-0"
                >
                  {/* Painel Esquerdo Real (Dual-Studio em Desktop e Tablet/Mobile Paisagem md+) */}
                  {workspaceLayout.leftPanelOpen && workspaceLayout.preset !== 'focus' && (
                    <aside
                      aria-label="Painel Esquerdo do Designer"
                      className="hidden md:flex flex-col w-64 shrink-0 rounded-2xl bg-surface border border-border-subtle shadow-sm overflow-hidden min-h-0"
                    >
                      <div className="flex items-center justify-between gap-1 px-2 py-2 border-b border-border-subtle shrink-0">
                        <div className="flex items-center gap-1">
                          {([
                            { id: 'images', label: 'Imagens', icon: 'add_photo_alternate' },
                            { id: 'elements', label: 'Elementos', icon: 'category' },
                            { id: 'layers', label: 'Camadas', icon: 'layers' },
                          ] as const).map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setActiveTab(t.id)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                                activeTab === t.id || (activeTab !== 'images' && activeTab !== 'elements' && activeTab !== 'layers' && t.id === 'layers')
                                  ? 'bg-[#FFCC00] text-black'
                                  : 'text-fg-muted hover:text-fg hover:bg-elevated'
                              }`}
                            >
                              <span className="material-symbols-outlined text-[14px]">{t.icon}</span>
                              <span>{t.label}</span>
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => workspaceLayout.toggleLeftPanel(false)}
                          title="Recolher painel esquerdo"
                          className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-elevated cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">chevron_left</span>
                        </button>
                      </div>
                      <div className="flex-1 min-h-0 overflow-y-auto p-2 scrollbar-thin">
                        {activeTab === 'images' ? (
                          <StudioImagePanel />
                        ) : activeTab === 'elements' ? (
                          <StudioElementsGallery />
                        ) : (
                          <StudioLayersPanel />
                        )}
                      </div>
                    </aside>
                  )}

                  {!workspaceLayout.leftPanelOpen && workspaceLayout.preset !== 'focus' && (
                    <button
                      type="button"
                      onClick={() => workspaceLayout.toggleLeftPanel(true)}
                      title="Expandir painel esquerdo"
                      className="hidden md:flex items-center justify-center w-7 shrink-0 rounded-xl bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-elevated cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                    </button>
                  )}

                  <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center">
                    <StudioCanvasStage stageBounds={workspaceLayout.stageBounds} />
                  </div>

                  {!workspaceLayout.rightPanelOpen && workspaceLayout.preset !== 'focus' && (
                    <button
                      type="button"
                      onClick={() => workspaceLayout.toggleRightPanel(true)}
                      title="Expandir inspetor direito"
                      className="hidden md:flex items-center justify-center w-7 shrink-0 rounded-xl bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-elevated cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">chevron_left</span>
                    </button>
                  )}

                  {/* Painel Direito Real / Inspetor (Dual-Studio e Classic em md+) */}
                  {workspaceLayout.rightPanelOpen && workspaceLayout.preset !== 'focus' && (
                    <aside
                      aria-label="Inspetor de Propriedades"
                      className="hidden md:flex flex-col w-72 shrink-0 rounded-2xl bg-surface border border-border-subtle shadow-sm overflow-hidden min-h-0"
                    >
                      <div className="flex items-center justify-between gap-1 px-2 py-2 border-b border-border-subtle shrink-0">
                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                          {([
                            { id: 'edition', label: 'Ajustar', icon: 'tune' },
                            { id: 'texts', label: 'Texto', icon: 'title' },
                            { id: 'masks', label: 'Máscara', icon: 'contrast' },
                            { id: 'brush', label: 'Pincel', icon: 'brush' },
                            { id: 'palette', label: 'Paleta', icon: 'palette' },
                          ] as const).map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                setActiveTab(t.id);
                                setIsBrushMode(t.id === 'brush');
                              }}
                              title={t.label}
                              className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer ${
                                activeTab === t.id || (!['edition', 'texts', 'masks', 'brush', 'palette'].includes(activeTab) && t.id === 'edition')
                                  ? 'bg-[#FFCC00] text-black'
                                  : 'text-fg-muted hover:text-fg hover:bg-elevated'
                              }`}
                            >
                              <span className="material-symbols-outlined text-[14px]">{t.icon}</span>
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => workspaceLayout.toggleRightPanel(false)}
                          title="Recolher inspetor direito"
                          className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-elevated cursor-pointer shrink-0"
                        >
                          <span className="material-symbols-outlined text-[15px]">chevron_right</span>
                        </button>
                      </div>
                      <div className="flex-1 min-h-0 overflow-y-auto p-2 scrollbar-thin">
                        {activeTab === 'texts' ? (
                          <StudioTextPanel />
                        ) : activeTab === 'masks' ? (
                          <StudioMaskPanel />
                        ) : activeTab === 'brush' ? (
                          <StudioBrushPanel
                            onExitBrushMode={() => {
                              setIsBrushMode(false);
                              setActiveTab('edition');
                            }}
                          />
                        ) : activeTab === 'palette' ? (
                          <StudioPaletteCenter />
                        ) : (
                          <StudioEditionPanel />
                        )}
                      </div>
                    </aside>
                  )}
                </div>
                {isHydrating && (
                  <div
                    role="status"
                    aria-live="polite"
                    className={clsx('absolute', 'inset-0', 'z-30', 'flex', 'flex-col', 'items-center', 'justify-center', 'gap-3', 'bg-surface/85', 'backdrop-blur-sm', 'rounded-2xl')}
                  >
                    <div className={clsx('w-10', 'h-10', 'rounded-full', 'border-2', 'border-[#FFCC00]', 'border-t-transparent', 'animate-spin')} />
                    <div className={clsx('text-center', 'space-y-0.5')}>
                      <p className={clsx('text-xs', 'font-bold', 'text-fg')}>Carregando projeto do Cofre...</p>
                      <p className={clsx('text-[11px]', 'text-fg-muted')}>Hidratando telas, camadas e mídias</p>
                    </div>
                  </div>
                )}
                {!isHydrating && hydrationError && (
                  <div className={clsx('absolute', 'inset-0', 'z-30', 'flex', 'flex-col', 'items-center', 'justify-center', 'gap-3', 'bg-surface/95', 'backdrop-blur-md', 'rounded-2xl', 'p-6', 'text-center')}>
                    <span className={clsx('material-symbols-outlined', 'text-[32px]', 'text-red-400')}>error</span>
                    <p className={clsx('text-sm', 'font-bold', 'text-fg')}>{hydrationError}</p>
                    <div className={clsx('flex', 'flex-wrap', 'items-center', 'justify-center', 'gap-2')}>
                      <button
                        type="button"
                        onClick={retryHydration}
                        className={clsx('px-3', 'py-1.5', 'rounded-xl', 'bg-[#FFCC00]', 'text-black', 'text-xs', 'font-bold', 'cursor-pointer')}
                      >
                        Tentar novamente
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsDrawerOpen(true)}
                        className={clsx('px-3', 'py-1.5', 'rounded-xl', 'border', 'border-border-subtle', 'bg-app', 'text-xs', 'font-bold', 'text-fg', 'cursor-pointer')}
                      >
                        Recuperar última versão válida
                      </button>
                    </div>
                  </div>
                )}
              </StudioEngineErrorBoundary>
              {activeProjectId && (
                <StudioCanvasPinOverlay
                  pins={slidePins}
                  pinModeActive={pinModeActive}
                  onAddPin={async (x, y, text) => {
                    if (!activeSlide) return;
                    const res = await adapter.docs.comment({
                      projectId: activeProjectId,
                      anchorType: 'canvas_pin',
                      canvasSlideId: activeSlide.id,
                      canvasX: x,
                      canvasY: y,
                      bodyMarkdown: text,
                    });
                    if (res.ok) {
                      const detail = await adapter.projects.getDetail(activeProjectId);
                      if (detail.ok) setProjectDetail(detail);
                    }
                  }}
                  onResolvePin={async (commentId, resolved) => {
                    const res = await adapter.docs.resolveComment(commentId, resolved);
                    if (res.ok) {
                      const detail = await adapter.projects.getDetail(activeProjectId);
                      if (detail.ok) setProjectDetail(detail);
                    }
                  }}
                />
              )}

              {scriptDrawerOpen && activeProjectId && (
                <aside className={clsx('absolute', 'top-2', 'right-2', 'bottom-2', 'z-30', 'w-72', 'sm:w-80', 'rounded-2xl', 'bg-surface/95', 'border', 'border-border-subtle', 'shadow-2xl', 'backdrop-blur-xl', 'flex', 'flex-col', 'overflow-hidden')}>
                  <div className={clsx('flex', 'items-center', 'justify-between', 'px-3', 'py-2.5', 'border-b', 'border-border-subtle')}>
                    <div className={clsx('flex', 'items-center', 'gap-1.5')}>
                      <span className={clsx('material-symbols-outlined', 'text-[16px]', 'text-[#FFCC00]')}>article</span>
                      <span className={clsx('text-xs', 'font-black', 'uppercase', 'tracking-wider', 'text-fg')}>Roteiro Lado a Lado</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setScriptDrawerOpen(false)}
                      className={clsx('p-1', 'rounded-lg', 'text-fg-muted', 'hover:text-fg', 'cursor-pointer')}
                    >
                      <span className={clsx('material-symbols-outlined', 'text-[16px]')}>close</span>
                    </button>
                  </div>
                  <div className={clsx('p-2.5', 'border-b', 'border-border-subtle')}>
                    <select
                      value={activeScriptBranch?.id || ''}
                      onChange={(e) => setSelectedScriptBranchId(e.target.value)}
                      className={clsx('w-full', 'px-2.5', 'py-1.5', 'rounded-lg', 'bg-app', 'border', 'border-border-subtle', 'text-xs', 'text-fg', 'focus:outline-none')}
                    >
                      {scriptBranches.map((b) => {
                        const doc = projectDetail?.documents?.find((d) => d.id === b.document_id);
                        return (
                          <option key={b.id} value={b.id}>
                            {doc?.file_path || 'doc'} • {b.branch_name}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className={clsx('flex-1', 'overflow-y-auto', 'p-3', 'space-y-2.5', 'text-xs')}>
                    {(activeScriptBranch?.current_content || '')
                      .split(/\n{2,}/)
                      .map((block) => block.trim())
                      .filter(Boolean)
                      .map((block, idx) => (
                        <div key={idx} className={clsx('p-2.5', 'rounded-xl', 'bg-app/70', 'border', 'border-border-subtle', 'space-y-2')}>
                          <p className={clsx('text-fg-secondary', 'whitespace-pre-wrap', 'leading-relaxed')}>{block}</p>
                          <button
                            type="button"
                            onClick={() => handleInsertScriptBlock(block)}
                            className={clsx('w-full', 'py-1', 'rounded-lg', 'bg-[#FFCC00]/15', 'hover:bg-[#FFCC00]/25', 'border', 'border-[#FFCC00]/40', 'text-[11px]', 'font-bold', 'text-amber-300', 'flex', 'items-center', 'justify-center', 'gap-1', 'cursor-pointer')}
                          >
                            <span className={clsx('material-symbols-outlined', 'text-[14px]')}>add_box</span>
                            <span>Inserir no Slide</span>
                          </button>
                        </div>
                      ))}
                    {!activeScriptBranch?.current_content?.trim() && (
                      <p className={clsx('text-fg-muted', 'text-center', 'py-6')}>Nenhum texto nesta branch ainda.</p>
                    )}
                  </div>
                </aside>
              )}
            </div>

            {/* Chip compacto quando a gaveta de Pincel auto-recolhe durante a pintura */}
            {openTool === 'brush' && brushDrawerCollapsed && (
              <div className={clsx('absolute', 'bottom-3', 'right-3', 'z-30', 'flex', 'items-center', 'gap-1.5')}>
                <button
                  type="button"
                  onClick={() => setBrushDrawerCollapsed(false)}
                  className={clsx('px-3', 'py-1.5', 'rounded-full', 'bg-black/90', 'text-[#FFCC00]', 'border', 'border-[#FFCC00]/50', 'shadow-xl', 'text-xs', 'font-bold', 'flex', 'items-center', 'gap-1.5', 'cursor-pointer')}
                >
                  <span className={clsx('material-symbols-outlined', 'text-[15px]')}>brush</span>
                  <span>Pincel Ativo • Ajustes</span>
                </button>
              </div>
            )}

            {submenuTool && !openTool && (() => {
              const SUBMENU_ITEMS: Record<DockToolId, DesignerSubmenuItem[]> = {
                images: [
                  { id: 'upload', label: 'Upload', icon: 'upload' },
                  { id: 'vault', label: 'Cofre', icon: 'folder_special' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'tune' },
                ],
                edition: [
                  { id: 'brightness', label: 'Brilho', icon: 'brightness_6' },
                  { id: 'contrast', label: 'Contraste', icon: 'contrast' },
                  { id: 'saturation', label: 'Saturação', icon: 'palette' },
                  { id: 'exposure', label: 'Exposição', icon: 'exposure' },
                  { id: 'sharpness', label: 'Nitidez', icon: 'deblur' },
                  { id: 'vignette', label: 'Vinheta', icon: 'vignette' },
                  { id: 'temperature', label: 'Temp.', icon: 'thermostat' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'tune' },
                ],
                masks: [
                  { id: 'maskShape', label: 'Forma', icon: 'crop_free' },
                  { id: 'maskBrush', label: 'Pincel Máscara', icon: 'brush' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'tune' },
                ],
                brush: [
                  { id: 'brushSize', label: 'Tamanho', icon: 'brush' },
                  { id: 'brushOpacity', label: 'Opacidade', icon: 'opacity' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'tune' },
                ],
                texts: [
                  { id: 'addTitle', label: '+ Título', icon: 'title' },
                  { id: 'fontSize', label: 'Tamanho', icon: 'format_size' },
                  { id: 'opacity', label: 'Opacidade', icon: 'opacity' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'tune' },
                ],
                elements: [
                  { id: 'shapes', label: 'Formas', icon: 'category' },
                  { id: 'arrows', label: 'Setas', icon: 'arrow_forward' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'tune' },
                ],
                palette: [
                  { id: 'idv', label: 'IDV Org', icon: 'palette' },
                  { id: 'bg', label: 'Fundo', icon: 'format_color_fill' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'tune' },
                ],
                layers: [
                  { id: 'bringForward', label: 'Subir', icon: 'flip_to_front' },
                  { id: 'sendBackward', label: 'Descer', icon: 'flip_to_back' },
                  { id: 'openPanel', label: 'Painel completo', icon: 'layers' },
                ],
              };
              const toolLabel = DOCK_TOOLS.find((t) => t.id === submenuTool)?.label || 'Ferramenta';
              const items = SUBMENU_ITEMS[submenuTool] || [];
              const anchorPosClass =
                workspaceLayout.toolbarAnchor === 'left'
                  ? 'left-2 bottom-2 w-[calc(100%-1rem)] max-w-md'
                  : workspaceLayout.toolbarAnchor === 'right'
                    ? 'right-2 bottom-2 w-[calc(100%-1rem)] max-w-md'
                    : workspaceLayout.toolbarAnchor === 'top'
                      ? 'top-2 inset-x-0 mx-auto w-[calc(100%-1rem)] max-w-2xl'
                      : 'bottom-2 inset-x-0 mx-auto w-[calc(100%-1rem)] max-w-2xl';

              const sliderControl = (() => {
                if (!submenuFocusedParam) return undefined;
                if (submenuTool === 'brush' && (submenuFocusedParam === 'brushSize' || submenuFocusedParam === 'brushOpacity')) {
                  const isSize = submenuFocusedParam === 'brushSize';
                  const val = isSize ? brushSize : Math.round(brushOpacity);
                  return (
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={isSize ? 2 : 5}
                        max={isSize ? 120 : 100}
                        value={val}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (isSize) setBrushSize(n);
                          else setBrushOpacity(n);
                        }}
                        className="w-full accent-[#FFCC00]"
                      />
                      <span className="text-xs font-mono font-bold text-fg w-10 text-right">{val}</span>
                    </div>
                  );
                }
                if (submenuTool === 'texts' && (submenuFocusedParam === 'fontSize' || submenuFocusedParam === 'opacity')) {
                  if (!selectedLayer || selectedLayer.type !== 'text') {
                    return <p className="text-xs text-fg-muted">Selecione uma camada de texto no palco.</p>;
                  }
                  const isSize = submenuFocusedParam === 'fontSize';
                  const val = isSize ? selectedLayer.fontSize : Math.round((selectedLayer.opacity ?? 1) * 100);
                  return (
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={isSize ? 12 : 0}
                        max={isSize ? 160 : 100}
                        value={val}
                        onPointerDown={() => {
                          submenuDragStartSlidesRef.current = slides;
                        }}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          updateLayer(selectedLayer.id, isSize ? { fontSize: n } : { opacity: n / 100 });
                        }}
                        onPointerUp={() => {
                          if (submenuDragStartSlidesRef.current) {
                            commitHistorySnapshot(submenuDragStartSlidesRef.current, 'Ajuste de texto');
                            submenuDragStartSlidesRef.current = null;
                          }
                        }}
                        className="w-full accent-[#FFCC00]"
                      />
                      <span className="text-xs font-mono font-bold text-fg w-10 text-right">{val}</span>
                    </div>
                  );
                }
                if (submenuTool === 'edition') {
                  const filters = activeSlide.globalFilters || {};
                  const key = submenuFocusedParam as keyof NonNullable<typeof activeSlide.globalFilters>;
                  const val = typeof filters[key] === 'number' ? (filters[key] as number) : 0;
                  return (
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={key === 'brightness' || key === 'contrast' || key === 'saturation' ? 0 : -100}
                        max={key === 'brightness' || key === 'contrast' || key === 'saturation' ? 200 : 100}
                        value={val}
                        onPointerDown={() => {
                          submenuDragStartSlidesRef.current = slides;
                        }}
                        onChange={(e) => {
                          updateSlide(activeSlide.id, {
                            globalFilters: { ...filters, [key]: Number(e.target.value) },
                          });
                        }}
                        onPointerUp={() => {
                          if (submenuDragStartSlidesRef.current) {
                            commitHistorySnapshot(submenuDragStartSlidesRef.current, 'Ajuste de imagem');
                            submenuDragStartSlidesRef.current = null;
                          }
                        }}
                        className="w-full accent-[#FFCC00]"
                      />
                      <span className="text-xs font-mono font-bold text-fg w-10 text-right">{val}</span>
                    </div>
                  );
                }
                return undefined;
              })();

              return (
                <div className={clsx('absolute z-30', anchorPosClass)}>
                  <DesignerHorizontalSubmenu
                    containerRef={submenuRef}
                    title={toolLabel}
                    items={items}
                    activeItemId={submenuFocusedParam}
                    toolbarAnchor={workspaceLayout.toolbarAnchor}
                    sliderControl={sliderControl}
                    sliderLabel={items.find((it) => it.id === submenuFocusedParam)?.label}
                    onClearSlider={() => setSubmenuFocusedParam(null)}
                    onClose={() => {
                      setSubmenuTool(null);
                      setSubmenuFocusedParam(null);
                    }}
                    onSelectItem={(id) => {
                      const hasInlineSlider =
                        (submenuTool === 'edition' && id !== 'openPanel') ||
                        (submenuTool === 'brush' && (id === 'brushSize' || id === 'brushOpacity')) ||
                        (submenuTool === 'texts' && (id === 'fontSize' || id === 'opacity'));
                      if (hasInlineSlider) {
                        setSubmenuFocusedParam((prev) => (prev === id ? null : id));
                        return;
                      }
                      if (submenuTool === 'texts' && id === 'addTitle') {
                        addLayer({
                          id: `text-${Date.now()}`,
                          name: 'Novo Título',
                          type: 'text',
                          text: 'Novo Título',
                          fontFamily: 'Inter',
                          fontSize: 42,
                          color: '#FFFFFF',
                          align: 'center',
                          bold: true,
                          italic: false,
                          lineHeight: 1.2,
                          letterSpacing: 0,
                          x: 50,
                          y: 50,
                          width: 70,
                          height: 20,
                          rotation: 0,
                          opacity: 100,
                          visible: true,
                          locked: false,
                        });
                        return;
                      }
                      setSubmenuTool(null);
                      setSubmenuFocusedParam(null);
                      setOpenTool(submenuTool);
                    }}
                  />
                </div>
              );
            })()}

            {/* 4. Gaveta Flutuante que expande PARA CIMA sobre a base do palco (estilo Xiaomi/Lightroom) */}
            {openTool && !(openTool === 'brush' && brushDrawerCollapsed) && (
              <div
                ref={drawerRef}
                className={`${editingTextLayerId ? 'max-sm:hidden' : ''} absolute bottom-2 inset-x-0 mx-auto w-[calc(100%-1rem)] max-w-2xl z-30 rounded-2xl ${openTool === 'edition' || openTool === 'masks' || openTool === 'palette'
                  ? 'p-2.5 sm:p-3 h-auto max-h-[38%]'
                  : 'p-3 sm:p-4 max-h-[52%]'
                  } flex flex-col ${isScrubbing
                    ? 'overflow-visible bg-transparent border-transparent shadow-none pointer-events-none'
                    : 'overflow-hidden bg-surface/95 border border-border-subtle shadow-2xl backdrop-blur-xl transition-colors duration-150'
                  }`}
              >
                <div
                  className={`flex items-center justify-between border-b border-border-subtle pb-2 mb-2.5 shrink-0 transition-opacity duration-100 ${isScrubbing ? 'opacity-0 pointer-events-none' : 'opacity-100'
                    }`}
                >
                  <div className={clsx('flex', 'items-center', 'gap-2')}>
                    <span className={clsx('material-symbols-outlined', 'text-[18px]', 'text-[#FFCC00]')}>
                      {activeToolMeta?.icon || 'tune'}
                    </span>
                    <span className={clsx('text-xs', 'font-black', 'uppercase', 'tracking-wider', 'text-fg')}>
                      {activeToolMeta?.label || 'Ajustes'}
                    </span>
                    {activeToolMeta?.helpKey && <StudioHelpTooltip helpKey={activeToolMeta.helpKey} />}
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpenTool(null)}
                    className={clsx('p-1', 'rounded-lg', 'text-fg-muted', 'hover:text-fg', 'hover:bg-app', 'transition-colors', 'cursor-pointer')}
                    title="Recolher ajustes"
                  >
                    <span className={clsx('material-symbols-outlined', 'text-[18px]')}>keyboard_arrow_down</span>
                  </button>
                </div>

                <div
                  ref={drawerScrollRef}
                  data-scrubbing={isScrubbing ? 'true' : 'false'}
                  className={`flex-1 min-h-0 pr-1 scrollbar-thin ${isScrubbing ? 'overflow-visible' : 'overflow-y-auto'
                    }`}
                >
                  {openTool === 'images' && <StudioImagePanel />}
                  {openTool === 'edition' && <StudioEditionPanel />}
                  {openTool === 'masks' && <StudioMaskPanel />}
                  {openTool === 'brush' && (
                    <StudioBrushPanel
                      onExitBrushMode={() => {
                        setIsBrushMode(false);
                        setOpenTool(null);
                      }}
                    />
                  )}
                  {openTool === 'texts' && <StudioTextPanel />}
                  {openTool === 'layers' && <StudioLayersPanel />}
                  {openTool === 'elements' && <StudioElementsGallery />}
                  {openTool === 'palette' && <StudioPaletteCenter />}
                </div>
              </div>
            )}
          </div>

          {/* 5. Barra de Ferramentas Reposicionável (.studio-dock-dark — 8 Ícones Dedicados) */}
          <nav
            ref={dockRef}
            aria-label="Ferramentas do Designer"
            data-toolbar-anchor={workspaceLayout.toolbarAnchor}
            className={clsx(
              'relative',
              'shrink-0',
              'studio-dock-dark',
              'bg-black',
              'text-white',
              'border',
              'border-white/10',
              'rounded-2xl',
              'p-1.5',
              'shadow-xl',
              'overflow-hidden',
              workspaceLayout.toolbarAnchor === 'left' && 'order-1 w-[62px] sm:w-[72px] h-full flex flex-col',
              workspaceLayout.toolbarAnchor === 'right' && 'order-2 w-[62px] sm:w-[72px] h-full flex flex-col',
              workspaceLayout.toolbarAnchor === 'top' && 'order-1 w-full',
              workspaceLayout.toolbarAnchor === 'bottom' && 'order-2 w-full',
              workspaceLayout.toolbarAnchor === 'floating' && 'absolute bottom-3 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100%-1.5rem)] w-auto'
            )}
          >
            <div
              className={clsx(
                'flex',
                'gap-1',
                'no-scrollbar',
                '[scrollbar-width:none]',
                '[&::-webkit-scrollbar]:hidden',
                workspaceLayout.toolbarAnchor === 'left' || workspaceLayout.toolbarAnchor === 'right'
                  ? 'flex-col items-center justify-start overflow-y-auto h-full py-1'
                  : 'flex-row items-center justify-start overflow-x-auto snap-x snap-mandatory px-1'
              )}
              style={
                workspaceLayout.toolbarAnchor === 'left' || workspaceLayout.toolbarAnchor === 'right'
                  ? undefined
                  : { width: 'fit-content', maxWidth: '100%', marginInline: 'auto' }
              }
            >
              {DOCK_TOOLS.map((tool) => {
                const isActive = openTool === tool.id || submenuTool === tool.id;
                return (
                  <div key={tool.id} className={clsx('relative', 'snap-start', 'shrink-0')}>
                    <button
                      type="button"
                      onClick={() => handleSelectDockTool(tool.id)}
                      className={`flex flex-col items-center justify-center gap-1 ${
                        workspaceLayout.toolbarAnchor === 'left' || workspaceLayout.toolbarAnchor === 'right'
                          ? 'w-[50px] sm:w-[58px] px-1 py-2'
                          : 'min-w-[52px] sm:min-w-[66px] px-1.5 sm:px-3 py-1.5'
                      } rounded-xl transition-all cursor-pointer ${isActive
                        ? 'bg-[#FFCC00] text-black shadow-sm'
                        : 'text-white/70 hover:text-white hover:bg-white/10'
                        }`}
                    >
                      <span className={clsx('material-symbols-outlined', 'text-[19px]', 'leading-none')}>{tool.icon}</span>
                      <span className={clsx('text-[10px]', 'font-bold', 'tracking-tight', 'leading-none', 'whitespace-nowrap')}>{tool.label}</span>
                    </button>
                    <div
                      className={`hidden sm:block absolute -top-1 -right-0.5 z-20 transition-opacity ${helpMode ? 'opacity-100 scale-105' : 'opacity-75 hover:opacity-100'
                        }`}
                    >
                      <StudioHelpTooltip
                        helpKey={tool.helpKey}
                        controlledOpen={helpMode ? activeHelpDockId === tool.id : undefined}
                        onControlledOpenChange={
                          helpMode ? (isOpen) => setActiveHelpDockId(isOpen ? tool.id : null) : undefined
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </nav>
          </div>
        </>
      )}

      <StudioMaskBrushModal />
      <StudioDraftVersionsDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        projectId={activeProjectId || effectiveDraftId}
        editorType={studioEditorMode}
      />
      <StudioShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <StudioInstagramPreviewModal open={instagramPreviewOpen} onClose={() => setInstagramPreviewOpen(false)} />
      <StudioTransferModal
        open={mobileTransferOpen}
        organizations={[]}
        source={
          activeProjectId
            ? {
                type: 'project',
                id: activeProjectId,
                title: draftTitle || 'Projeto atual',
                orgSlug: orgSlug ?? null,
              }
            : {
                type: 'draft',
                id: activeDraftId || String(activeDraftSlot || 1),
                title: draftTitle || 'Rascunho atual',
                slotIndex: activeDraftSlot ?? undefined,
                orgSlug: orgSlug ?? null,
                draftSnapshot: {
                  id: activeDraftId || String(activeDraftSlot || 1),
                  slotIndex: activeDraftSlot || 1,
                  title: draftTitle || 'Rascunho atual',
                  aspectRatio,
                  slides,
                  updatedAt: new Date().toISOString(),
                },
              }
        }
        defaultOrgId={organizationId ?? undefined}
        onClose={() => setMobileTransferOpen(false)}
      />
    </div>
  );
}

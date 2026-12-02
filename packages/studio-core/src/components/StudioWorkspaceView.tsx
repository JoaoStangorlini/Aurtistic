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
import { StudioLayersPanel } from './StudioLayersPanel';
import { StudioElementsGallery } from './StudioElementsGallery';
import { StudioPaletteCenter } from './StudioPaletteCenter';
import { StudioTopActionBar } from './StudioTopActionBar';
import { StudioCarouselStrip } from './StudioCarouselStrip';
import { StudioMaskPanel } from './StudioMaskPanel';
import { StudioBrushPanel } from './StudioBrushPanel';
import { StudioHelpTooltip } from './StudioHelpTooltip';
import StudioShortcutsModal from './StudioShortcutsModal';
import { StudioCanvasPinOverlay } from './StudioCanvasPinOverlay';

const StudioCanvasStage = dynamic(
  () => import('./StudioCanvasStage').then((m) => m.StudioCanvasStage),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[260px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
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
      <div className="min-h-[300px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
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
      <div className="min-h-[300px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
        Carregando Editor Gráfico Vetorial...
      </div>
    ),
  }
);
import { isLayerEffectivelyLocked, isLayerEffectivelyVisible } from '../lib/folder-utils';
import { useStudioKeyboard } from '../hooks/useStudioKeyboard';
import { useStudioAutoSave } from '../hooks/useStudioAutoSave';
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
    brushDrawerCollapsed,
    setBrushDrawerCollapsed,
    isHandTool,
    setIsHandTool,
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
  const [activeHelpDockId, setActiveHelpDockId] = useState<DockToolId | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const prevHandBeforeSpaceRef = useRef<boolean>(false);

  const [projectDetail, setProjectDetail] = useState<StudioProjectDetailPayload | null>(null);
  const [savingProject, setSavingProject] = useState(false);
  const [projectSaveNotice, setProjectSaveNotice] = useState<string | null>(null);
  const [conflict409, setConflict409] = useState(false);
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

  const projectAutoSaveMountedRef = useRef(false);

  const handleSaveProjectCanvas = async (forceOverwrite = false): Promise<boolean> => {
    if (!activeProjectId) return false;
    setSavingProject(true);
    setProjectSaveNotice(null);
    const res = await adapter.projects.saveCanvas({
      projectId: activeProjectId,
      expectedCanvasVersion: projectDetail?.project?.canvas_version ?? 1,
      aspectRatio,
      slides,
      forceOverwrite,
    });
    setSavingProject(false);
    if (res.ok) {
      setConflict409(false);
      setProjectDetail((prev) =>
        prev?.project ? { ...prev, project: { ...prev.project, canvas_version: res.canvasVersion ?? prev.project.canvas_version } } : prev
      );
      setProjectSaveNotice(`Projeto salvo (v${res.canvasVersion ?? 1})`);
      setTimeout(() => setProjectSaveNotice(null), 3500);
      return true;
    } else if (res.status === 409) {
      setConflict409(true);
    } else {
      setProjectSaveNotice(res.error || 'Erro ao salvar no projeto.');
      setTimeout(() => setProjectSaveNotice(null), 5000);
    }
    return false;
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

  // Auto-save do canvas do projeto para toda a organização (debounce 2.5s)
  useEffect(() => {
    if (!activeProjectId || stage !== 'editor' || studioEditorMode === 'video' || conflict409 || !projectDetail?.project) return;
    if (projectDetail.project.phase === 'aprovado' || projectDetail.project.phase === 'arquivado') return;
    if (!projectAutoSaveMountedRef.current) {
      projectAutoSaveMountedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      void handleSaveProjectCanvas(false);
    }, 2500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides, aspectRatio, activeProjectId, stage, studioEditorMode, conflict409]);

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
    if (openTool === toolId) {
      if (toolId === 'brush' && brushDrawerCollapsed) {
        setBrushDrawerCollapsed(false);
        return;
      }
      setOpenTool(null);
      if (toolId === 'brush') setIsBrushMode(false);
      return;
    }
    setOpenTool(toolId);
    setActiveTab(toolId);
    setIsBrushMode(toolId === 'brush');
    if (toolId === 'brush') setBrushDrawerCollapsed(false);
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

  const {
    status: autoSaveStatus,
    lastSavedAt: autoSaveLastAt,
    flushNow: flushAutoSaveNow,
    retrySync: retryAutoSaveSync,
  } = useStudioAutoSave({
    stage,
    activeDraftSlot,
    draft: currentDraft,
    sessionKey: activeSessionKey,
    isHydrating,
    orgSlug,
    scope,
    scopeKey: scopeKeyForSave,
    userId,
    editorMode: studioEditorMode,
  });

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

  // Fecha o submenu flutuante ao clicar fora dele e fora do dock inferior
  useEffect(() => {
    if (!openTool || isScrubbing) return;
    if (openTool === 'brush' && brushDrawerCollapsed) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (drawerRef.current?.contains(target)) return;
      if (dockRef.current?.contains(target)) return;
      if (target.closest('[role="dialog"]')) return;
      if (openTool === 'brush') {
        setBrushDrawerCollapsed(true);
      } else {
        setOpenTool(null);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    return () => window.removeEventListener('pointerdown', handleOutside);
  }, [openTool, isScrubbing, brushDrawerCollapsed, setBrushDrawerCollapsed]);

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
    <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden relative">
      {/* 1. Topbar responsiva em 2 linhas flex-wrap (sem sobreposição) + 3 Modos do Studio */}
      <div className="shrink-0 flex flex-col gap-1.5 bg-surface/95 backdrop-blur-md border border-border-subtle rounded-2xl px-2 py-1.5 sm:px-3 sm:py-2 shadow-sm">
        {/* Linha 1: Navegação + 3 Modos do Studio + Ação Final */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                clearHistoryAndAssets();
                setStage('launcher');
              }}
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border border-border-subtle bg-app text-xs font-bold text-fg-muted hover:text-fg transition-all cursor-pointer shrink-0"
              title="Voltar à Tela Inicial"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span className="hidden sm:inline">Início</span>
            </button>

            {activeProjectId && (
              <button
                type="button"
                onClick={() => {
                  markReturnToProjectCreation();
                  setStage('project');
                }}
                className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs font-bold text-amber-300 hover:bg-amber-500/20 transition-all cursor-pointer shrink-0"
                title="Voltar ao Painel do Projeto"
              >
                <span className="material-symbols-outlined text-[15px]">folder_open</span>
                <span className="hidden sm:inline">Projeto</span>
              </button>
            )}

            {/* Título editável inline + badge de status */}
            {!activeProjectId && (
              <div className="flex items-center gap-1.5 min-w-0 max-w-[190px] sm:max-w-[260px]">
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
                    className="w-full px-2 py-1 rounded-lg bg-app border border-accent-primary text-xs font-bold text-fg focus:outline-hidden"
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
                    className="group flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-app/80 border border-transparent hover:border-border-subtle text-left min-w-0 cursor-pointer transition-colors"
                  >
                    <span className="text-xs font-bold text-fg truncate">{draftTitle}</span>
                    <span className="material-symbols-outlined text-[13px] text-fg-muted opacity-60 group-hover:opacity-100 shrink-0">
                      edit
                    </span>
                  </button>
                )}
                <span
                  className={`hidden md:inline-flex px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider shrink-0 ${
                    draftStatus === 'published'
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
            aria-label="Modos do Studio"
            className="flex flex-wrap items-center gap-0.5 bg-app p-0.5 rounded-xl border border-border-subtle max-w-full"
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
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    isModeActive
                      ? 'bg-[#FFCC00] text-black shadow-xs'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px] leading-none">{m.icon}</span>
                  <span className="sm:hidden">{m.shortLabel}</span>
                  <span className="hidden sm:inline">{m.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 ml-auto sm:ml-0">
            {activeProjectId ? (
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
                className="px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover text-xs font-black transition-all shadow-md flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <span>
                  {studioEditorMode !== 'video' && savingProject
                    ? 'Salvando...'
                    : 'Finalizar no projeto'}
                </span>
                <span className="material-symbols-outlined text-[15px]">check</span>
              </button>
            ) : (
              studioEditorMode !== 'video' && (
                <button
                  type="button"
                  onClick={() => setStage('publish')}
                  className="px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-[#FFCC00] text-black text-xs font-black hover:bg-[#FFD633] transition-all shadow-md flex items-center gap-1 cursor-pointer"
                >
                  <span>Publicar</span>
                  <span className="material-symbols-outlined text-[15px]">arrow_forward</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* Linha 2: Formatos do modo ativo (Imagem ou Gráfico) + Ferramentas rápidas */}
        {studioEditorMode !== 'video' && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-border-subtle/70">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-0.5 bg-app p-0.5 rounded-xl border border-border-subtle">
                {(studioEditorMode === 'grafica' ? GRAPHIC_ASPECTS : IMAGE_ASPECTS).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => adaptFormatTo(key)}
                    title={ASPECT_DIMENSIONS[key].label}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                      aspectRatio === key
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
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border border-border-subtle bg-app text-[11px] font-bold text-fg-secondary hover:text-fg cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[15px]">
                  {resolvedFormat.orientation === 'landscape'
                    ? 'stay_current_landscape'
                    : 'stay_current_portrait'}
                </span>
                <span className="hidden md:inline">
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
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer shrink-0 ${
                    resolvedFormat.trifoldEnabled
                      ? 'border-cyan-400 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                      : 'border-border-subtle bg-app text-fg-secondary hover:text-fg'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">view_column</span>
                  <span className="hidden sm:inline">Trifold</span>
                </button>
              )}

              {(() => {
                const pageLimitReached =
                  resolvedFormat.maxSlides !== null && slides.length >= resolvedFormat.maxSlides;
                return (
                  <button
                    type="button"
                    disabled={pageLimitReached}
                    onClick={() => addSlide()}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border border-border-subtle bg-app text-[11px] font-bold text-fg-secondary hover:text-fg hover:border-accent-primary transition-all cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                    title={
                      pageLimitReached
                        ? resolvedFormat.isSinglePageOnly
                          ? 'Página única: Slide 2 desabilitado neste formato'
                          : 'Panfleto Frente/Verso limitado a 2 telas'
                        : aspectRatio === 'panfleto'
                          ? 'Adicionar Verso (Página 2)'
                          : 'Adicionar Novo Slide ao Carrossel'
                    }
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      {pageLimitReached ? 'lock' : 'add'}
                    </span>
                    <span className="hidden sm:inline">
                      {aspectRatio === 'panfleto' && slides.length === 1 ? 'Verso' : 'Tela'}
                    </span>
                  </button>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeProjectId && (
                <>
                  <button
                    type="button"
                    onClick={() => setScriptDrawerOpen((v) => !v)}
                    className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                      scriptDrawerOpen
                        ? 'border-[#FFCC00] bg-[#FFCC00]/20 text-amber-300'
                        : 'border-border-subtle bg-app text-fg-muted hover:text-fg'
                    }`}
                    title="Abrir Roteiro do Projeto lado a lado"
                  >
                    <span className="material-symbols-outlined text-[16px]">article</span>
                    <span className="hidden md:inline">Roteiro</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPinModeActive((v) => !v)}
                    className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                      pinModeActive
                        ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                        : 'border-border-subtle bg-app text-fg-muted hover:text-fg'
                    }`}
                    title="Modo Pins de Comentário no Canvas"
                  >
                    <span className="material-symbols-outlined text-[16px]">push_pin</span>
                    <span className="hidden md:inline">Pins</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingProject}
                    onClick={() => handleSaveProjectCanvas(false)}
                    className="px-2 sm:px-2.5 py-1.5 rounded-xl border border-emerald-500/50 bg-emerald-500/15 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                    title="Salvar Canvas no Projeto da Organização"
                  >
                    <span className="material-symbols-outlined text-[15px]">cloud_done</span>
                    <span className="hidden sm:inline">
                      {savingProject ? 'Salvando...' : 'Salvar Projeto'}
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setIsDrawerOpen(true)}
                className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border border-border-subtle bg-app text-xs font-bold text-fg-muted hover:text-fg flex items-center gap-1 cursor-pointer"
                title="Abrir Histórico de Versões e Rascunhos"
              >
                <span className="material-symbols-outlined text-[16px]">history</span>
                <span className="hidden md:inline">Versões</span>
              </button>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isHydrating}
                  onClick={() => {
                    void flushAutoSaveNow({ force: true });
                  }}
                  className={`relative px-2 sm:px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 ${
                    isHydrating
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
                        : autoSaveLastAt || lastSavedAt
                          ? `Salvo no cofre às ${new Date(autoSaveLastAt || lastSavedAt || '').toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                          : 'Salvar no Cofre e criar ponto em Versões'
                  }
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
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
                  <span className="material-symbols-outlined text-[15px]">
                    {isHydrating
                      ? 'hourglass_top'
                      : autoSaveStatus === 'local_offline'
                        ? 'cloud_off'
                        : autoSaveStatus === 'saving'
                          ? 'cloud_sync'
                          : 'save'}
                  </span>
                  <span className="hidden sm:inline whitespace-nowrap">
                    {isHydrating
                      ? 'Carregando...'
                      : autoSaveStatus === 'saving'
                        ? 'Salvando no cofre...'
                        : autoSaveStatus === 'local_offline'
                          ? 'Salvo localmente · reconectando...'
                          : autoSaveStatus === 'saved' || autoSaveLastAt || lastSavedAt
                            ? `Salvo no cofre · ${new Date(autoSaveLastAt || lastSavedAt || '').toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                            : 'Salvar'}
                  </span>
                </button>
                {autoSaveStatus === 'local_offline' && (
                  <button
                    type="button"
                    onClick={() => void retryAutoSaveSync()}
                    className="px-2 py-1.5 rounded-xl border border-red-500/40 bg-red-500/10 text-[11px] font-bold text-red-700 dark:text-red-300 hover:bg-red-500/20 cursor-pointer"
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
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-surface border border-border-subtle text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-fg-secondary">Tamanho personalizado:</span>
            <input
              type="number"
              min={10}
              max={7200}
              aria-label="Largura customizada"
              value={formatMeta.customWidth ?? 1200}
              onChange={(e) =>
                setFormatMeta({ customWidth: Math.max(10, Number(e.target.value) || 1200) })
              }
              className="w-20 px-2 py-1 rounded-lg bg-app border border-border-subtle text-fg font-mono text-xs"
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
              className="w-20 px-2 py-1 rounded-lg bg-app border border-border-subtle text-fg font-mono text-xs"
            />
            <select
              aria-label="Unidade customizada"
              value={formatMeta.customUnit || 'px'}
              onChange={(e) => setFormatMeta({ customUnit: e.target.value as StudioCustomUnit })}
              className="px-2 py-1 rounded-lg bg-app border border-border-subtle text-fg font-bold text-xs cursor-pointer"
            >
              <option value="px">px</option>
              <option value="mm">mm</option>
              <option value="cm">cm</option>
            </select>
          </div>
          <span className="font-mono text-[11px] text-fg-muted">
            Palco: {resolvedFormat.editWidth}×{resolvedFormat.editHeight}px • PDF: {resolvedFormat.pageMmWidth}×{resolvedFormat.pageMmHeight}mm
          </span>
        </div>
      )}

      {studioEditorMode === 'video' ? (
        <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
          {activeProjectId && projectDetail?.project ? (
            <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-border-subtle bg-surface/95 p-2 sm:p-3">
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
            <div className="flex-1 min-h-0 flex items-center justify-center rounded-2xl border border-border-subtle bg-surface/95 p-6 text-xs text-fg-muted font-mono animate-pulse">
              Carregando projeto para o Editor de Vídeos...
            </div>
          ) : personalVideoProject ? (
            <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-border-subtle bg-surface/95 p-2 sm:p-3">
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
            <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center p-4">
              <div className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface/95 p-5 space-y-3 shadow-lg">
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[24px] text-[var(--accent-primary-text)]">
                    movie
                  </span>
                  <div>
                    <h2 className="text-sm font-black text-fg">Editor de Vídeos (Timeline 60 FPS)</h2>
                    <p className="text-[11px] text-fg-muted">
                      {scope !== 'personal' && organizationId
                        ? 'Crie ou abra um projeto da equipe para montar clipes, áudio, trilhas e legendas.'
                        : 'Crie um vídeo pessoal na timeline 60 FPS com salvamento local automático.'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  <label className="block space-y-1">
                    <span className="text-[10px] font-bold uppercase text-fg-muted">
                      {scope !== 'personal' && organizationId
                        ? 'Nome do projeto de vídeo'
                        : 'Nome do vídeo pessoal'}
                    </span>
                    <input
                      type="text"
                      value={quickVideoTitle}
                      onChange={(e) => setQuickVideoTitle(e.target.value)}
                      placeholder="Ex.: Experimento em 60 segundos"
                      className="w-full px-3 py-2 rounded-xl bg-app border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary"
                    />
                  </label>
                  {videoProjectError && (
                    <p className="text-[11px] text-red-400 font-bold">{videoProjectError}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={creatingVideoProject}
                      onClick={() => void handleCreateVideoProjectFromWorkspace()}
                      className="px-3.5 py-2 rounded-xl bg-accent-primary text-on-accent-primary text-xs font-black hover:bg-accent-primary-hover transition-colors cursor-pointer disabled:opacity-50"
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
                      className="px-3 py-2 rounded-xl border border-border-subtle bg-app text-xs font-bold text-fg-muted hover:text-fg cursor-pointer"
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
        <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
          <div className="shrink-0">
            <StudioCarouselStrip />
          </div>
          <div className="flex-1 min-h-0 overflow-hidden rounded-2xl border border-border-subtle bg-surface/95">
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
          {/* 3. Navegação de Telas (oculta automaticamente quando houver 1 slide em página única) */}
          <div className="shrink-0">
            <StudioCarouselStrip />
          </div>

      {projectSaveNotice && (
        <div className="shrink-0 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold text-center">
          {projectSaveNotice}
        </div>
      )}

      {conflict409 && (
        <div className="shrink-0 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold">
            Conflito (409): Outro membro salvou o canvas deste projeto antes de você.
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleReloadProjectCanvas}
              className="px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-[11px] font-bold hover:bg-surface-hover cursor-pointer"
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
              className="px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-[11px] font-bold hover:bg-surface-hover cursor-pointer"
            >
              Salvar em Rascunho
            </button>
            <button
              type="button"
              onClick={() => handleSaveProjectCanvas(true)}
              className="px-2.5 py-1 rounded-lg bg-amber-500 text-black text-[11px] font-black hover:bg-amber-400 cursor-pointer"
            >
              Sobrescrever Projeto
            </button>
          </div>
        </div>
      )}

      {/* 3. Palco Central + Barra Superior + Gaveta Flutuante para Cima */}
      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center gap-1.5 overflow-hidden">
        <div className="shrink-0 w-full flex justify-center">
          <StudioTopActionBar />
        </div>
        <div className="relative flex-1 min-h-0 w-full flex items-center justify-center">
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
            <StudioCanvasStage />
            {isHydrating && (
              <div
                role="status"
                aria-live="polite"
                className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-surface/85 backdrop-blur-sm rounded-2xl"
              >
                <div className="w-10 h-10 rounded-full border-2 border-[#FFCC00] border-t-transparent animate-spin" />
                <div className="text-center space-y-0.5">
                  <p className="text-xs font-bold text-fg">Carregando projeto do Cofre...</p>
                  <p className="text-[11px] text-fg-muted">Hidratando telas, camadas e mídias</p>
                </div>
              </div>
            )}
            {!isHydrating && hydrationError && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-surface/95 backdrop-blur-md rounded-2xl p-6 text-center">
                <span className="material-symbols-outlined text-[32px] text-red-400">error</span>
                <p className="text-sm font-bold text-fg">{hydrationError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={retryHydration}
                    className="px-3 py-1.5 rounded-xl bg-[#FFCC00] text-black text-xs font-bold cursor-pointer"
                  >
                    Tentar novamente
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsDrawerOpen(true)}
                    className="px-3 py-1.5 rounded-xl border border-border-subtle bg-app text-xs font-bold text-fg cursor-pointer"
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
            <aside className="absolute top-2 right-2 bottom-2 z-30 w-72 sm:w-80 rounded-2xl bg-surface/95 border border-border-subtle shadow-2xl backdrop-blur-xl flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-border-subtle">
                <div className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-[#FFCC00]">article</span>
                  <span className="text-xs font-black uppercase tracking-wider text-fg">Roteiro Lado a Lado</span>
                </div>
                <button
                  type="button"
                  onClick={() => setScriptDrawerOpen(false)}
                  className="p-1 rounded-lg text-fg-muted hover:text-fg cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              </div>
              <div className="p-2.5 border-b border-border-subtle">
                <select
                  value={activeScriptBranch?.id || ''}
                  onChange={(e) => setSelectedScriptBranchId(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-xs text-fg focus:outline-none"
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
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
                {(activeScriptBranch?.current_content || '')
                  .split(/\n{2,}/)
                  .map((block) => block.trim())
                  .filter(Boolean)
                  .map((block, idx) => (
                    <div key={idx} className="p-2.5 rounded-xl bg-app/70 border border-border-subtle space-y-2">
                      <p className="text-fg-secondary whitespace-pre-wrap leading-relaxed">{block}</p>
                      <button
                        type="button"
                        onClick={() => handleInsertScriptBlock(block)}
                        className="w-full py-1 rounded-lg bg-[#FFCC00]/15 hover:bg-[#FFCC00]/25 border border-[#FFCC00]/40 text-[11px] font-bold text-amber-300 flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">add_box</span>
                        <span>Inserir no Slide</span>
                      </button>
                    </div>
                  ))}
                {!activeScriptBranch?.current_content?.trim() && (
                  <p className="text-fg-muted text-center py-6">Nenhum texto nesta branch ainda.</p>
                )}
              </div>
            </aside>
          )}
        </div>

        {/* Chip compacto quando a gaveta de Pincel auto-recolhe durante a pintura */}
        {openTool === 'brush' && brushDrawerCollapsed && (
          <div className="absolute bottom-3 right-3 z-30 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setBrushDrawerCollapsed(false)}
              className="px-3 py-1.5 rounded-full bg-black/90 text-[#FFCC00] border border-[#FFCC00]/50 shadow-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">brush</span>
              <span>Pincel Ativo • Ajustes</span>
            </button>
          </div>
        )}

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
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-[#FFCC00]">
                  {activeToolMeta?.icon || 'tune'}
                </span>
                <span className="text-xs font-black uppercase tracking-wider text-fg">
                  {activeToolMeta?.label || 'Ajustes'}
                </span>
                {activeToolMeta?.helpKey && <StudioHelpTooltip helpKey={activeToolMeta.helpKey} />}
              </div>
              <button
                type="button"
                onClick={() => setOpenTool(null)}
                className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-app transition-colors cursor-pointer"
                title="Recolher ajustes"
              >
                <span className="material-symbols-outlined text-[18px]">keyboard_arrow_down</span>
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

      {/* 5. Faixa Preta Inferior Fixa (.studio-dock-dark — 8 Ícones Dedicados) */}
      <nav
        ref={dockRef}
        aria-label="Ferramentas do Studio"
        className="relative shrink-0 w-full studio-dock-dark bg-black text-white border border-white/10 rounded-2xl p-1.5 shadow-xl overflow-hidden"
      >
        <div className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black to-transparent z-10 sm:hidden" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-3 bg-gradient-to-l from-black to-transparent z-10 sm:hidden" />
        <div
          className="flex items-center justify-start gap-1 overflow-x-auto snap-x snap-mandatory no-scrollbar px-1"
          style={{ width: 'fit-content', maxWidth: '100%', marginInline: 'auto' }}
        >
          {DOCK_TOOLS.map((tool) => {
            const isActive = openTool === tool.id;
            return (
              <div key={tool.id} className="relative snap-start shrink-0">
                <button
                  type="button"
                  onClick={() => handleSelectDockTool(tool.id)}
                  className={`flex flex-col items-center justify-center gap-1 min-w-[56px] sm:min-w-[66px] px-2 sm:px-3 py-1.5 rounded-xl transition-all cursor-pointer ${isActive
                    ? 'bg-[#FFCC00] text-black shadow-sm'
                    : 'text-white/70 hover:text-white hover:bg-white/10'
                    }`}
                >
                  <span className="material-symbols-outlined text-[19px] leading-none">{tool.icon}</span>
                  <span className="text-[10px] font-bold tracking-tight leading-none whitespace-nowrap">{tool.label}</span>
                </button>
                <div
                  className={`absolute -top-1 -right-0.5 z-20 transition-opacity ${helpMode ? 'opacity-100 scale-105' : 'opacity-75 hover:opacity-100'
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
    </div>
  );
}

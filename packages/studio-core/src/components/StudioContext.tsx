// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { AspectRatioKey, StudioCanvasFormatMeta, StudioStage, StudioActiveTab, StudioSlide, StudioLayer, StudioImageLayer, StudioShapeLayer, StudioLayerFolder, StudioLayerFilterConfig, StudioDraft, StudioEditorType, StudioTemplate, StudioTextLayer, StudioGuideOverlayMode, StudioBrushKind, StudioBrushStroke, StudioDrawingLayer } from './types';
import { renderSlideToCanvas } from '../lib/canvas-renderer';
import {
  buildCompositeStudioKey,
  buildDefaultDraftTitle,
  extractSmartTitleFromSlides,
  generateStudioDraftId,
  normalizeHydratedSlides,
  resolveStudioEditorType,
} from '../lib/studio-session-keys';
import type { StudioProjectType } from '../types/studio-projects';
import {
  getDefaultOrientationForAspect,
  resolveCanvasDimensions,
  type ResolvedCanvasDimensions,
} from '../lib/canvas-formats';
import { useOrganizationBrand } from './OrganizationBrandProvider';
import { useStudioHostAdapter } from '../host-adapter';
import { saveDraftToIdb, getAllDraftsFromIdb, deleteDraftFromIdb, rehydrateDraft } from '../lib/studio-idb';
import {
  drainStudioEdgeSyncQueue,
} from '../lib/studio-local-recovery';
import { createDefaultSlide, createBlankSlide, adaptSlideLayersForAspect } from './studio-helpers';
import { clearStudioRenderCache } from '../lib/lut-processor';
import { enforceContiguousFolders, reorderContiguousFolderBlock, reorderSingleLayerStep } from '../lib/folder-utils';
import { computeFullImageBoxFromCrop, computeCroppedBoxFromFullBox } from '../lib/stage-geometry';

const MAX_HISTORY_SNAPSHOTS = 40;
const ASSET_TOKEN_PREFIX = '__asset_';
const ASSET_TOKEN_SUFFIX = '__';

export type StudioCompareMode = 'off' | 'hold' | 'split';

export interface StudioHistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  slides: StudioSlide[];
}

function hashDataUrl(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(36)}_${value.length.toString(36)}`;
}

export interface ResumableSessionInfo {
  stage: StudioStage;
  projectId?: string | null;
  draftId?: string | null;
  draftSlot?: number | null;
  editorType?: StudioEditorType;
  title: string;
}

interface StudioContextValue {
  organizationId?: string | null;
  orgSlug?: string | null;
  scope?: 'personal' | 'org';
  userId?: string;
  stage: StudioStage;
  setStage: (s: StudioStage) => void;
  activeTab: StudioActiveTab;
  setActiveTab: (t: StudioActiveTab) => void;
  aspectRatio: AspectRatioKey;
  setAspectRatio: (a: AspectRatioKey) => void;
  formatMeta: StudioCanvasFormatMeta;
  setFormatMeta: (patch: Partial<StudioCanvasFormatMeta>) => void;
  resolvedFormat: ResolvedCanvasDimensions;
  activeProjectType: StudioProjectType | null;
  adaptFormatTo: (newAspect: AspectRatioKey, metaOverride?: Partial<StudioCanvasFormatMeta>) => void;
  slides: StudioSlide[];
  activeSlideId: string;
  activeSlide: StudioSlide;
  setActiveSlideId: (id: string) => void;
  selectedLayerId: string | null;
  selectedLayerIds: string[];
  selectedLayer: StudioLayer | null;
  setSelectedLayerId: (id: string | null) => void;
  setSelectedLayerIds: (ids: string[]) => void;
  toggleLayerSelection: (id: string) => void;
  updateSlide: (slideId: string, patch: Partial<StudioSlide>) => void;
  addSlide: (initialLayers?: StudioLayer[]) => void;
  duplicateSlide: (slideId: string) => void;
  removeSlide: (slideId: string) => void;
  reorderSlides: (fromIndex: number, toIndex: number) => void;
  editingTextLayerId: string | null;
  setEditingTextLayerId: (id: string | null) => void;
  textEditorRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  insertTextSnippet: (prefix: string, suffix?: string, placeholder?: string, linePrefix?: string) => void;
  isBrushMode: boolean;
  setIsBrushMode: (v: boolean) => void;
  activeBrush: StudioBrushKind;
  setActiveBrush: (b: StudioBrushKind) => void;
  brushColor: string;
  setBrushColor: (c: string) => void;
  brushSize: number;
  setBrushSize: (s: number) => void;
  brushOpacity: number;
  setBrushOpacity: (o: number) => void;
  brushDrawerCollapsed: boolean;
  setBrushDrawerCollapsed: (v: boolean) => void;
  appendBrushStroke: (stroke: StudioBrushStroke, targetLayerId?: string) => void;
  undoLastBrushStroke: () => void;
  clearDrawingLayer: (layerId: string) => void;
  createNewDrawingLayer: () => void;
  addLayer: (layer: StudioLayer) => void;
  updateLayer: (layerId: string, patch: Partial<StudioLayer>) => void;
  updateLayersBatch: (patches: { id: string; patch: Partial<StudioLayer> }[]) => void;
  removeLayer: (layerId: string) => void;
  removeLayersBatch: (ids: string[]) => void;
  duplicateLayersBatch: (ids: string[], options?: { offsetX?: number; offsetY?: number; skipHistory?: boolean }) => string[];
  reorderLayers: (fromIdx: number, toIdx: number) => void;
  duplicateLayerWithMaskOnTop: (layerId: string) => void;
  duplicateLayer: (layerId: string) => void;
  copySelectedLayers: () => boolean;
  cutSelectedLayers: () => boolean;
  pasteClipboardLayers: () => string[];
  pasteExternalImageFile: (file: File) => Promise<string | null>;
  enterCropMode: (layerId?: string) => boolean;
  applyCrop: (layerId?: string) => boolean;
  cancelCrop: (layerId?: string) => void;
  resetCrop: (layerId?: string) => void;
  bringLayerForward: (layerId: string) => void;
  sendLayerBackward: (layerId: string) => void;
  centerLayerOnStage: (layerId: string) => void;
  moveLayerToSlide: (
    layerId: string,
    targetSlideId: string | 'new'
  ) => { targetSlideId: string; targetTitle: string; targetIndex: number; layerName: string } | null;
  toggleLayerLock: (layerId: string) => void;
  resetLayerTransform: (layerId: string) => void;
  createFolder: (name?: string, color?: string) => string;
  updateFolder: (folderId: string, patch: Partial<StudioLayerFolder>) => void;
  deleteFolder: (folderId: string, deleteLayers?: boolean) => void;
  duplicateFolder: (folderId: string) => void;
  moveLayerToFolder: (layerId: string, folderId: string | null) => void;
  moveLayerStep: (layerId: string, direction: 'up' | 'down') => void;
  reorderFolderBlock: (folderId: string, direction: 'up' | 'down') => void;
  groupSelectedLayers: () => void;
  ungroupSelectedLayers: () => void;
  fitImageIntoShape: (shapeId: string, imageLayerId: string) => void;
  fitTextIntoShape: (shapeId: string, textLayerId?: string) => string | null;
  unfitFromShape: (shapeId: string, kind: 'image' | 'text' | 'all') => void;
  mergeSelectedLayers: () => void;
  drafts: StudioDraft[];
  activeDraftSlot: number | null;
  setActiveDraftSlot: (slot: number | null) => void;
  activeDraftId: string | null;
  activeEditorType: StudioEditorType;
  setActiveEditorType: (t: StudioEditorType) => void;
  draftTitle: string;
  setDraftTitle: (title: string, markCustom?: boolean) => void;
  isCustomTitle: boolean;
  draftStatus: 'draft' | 'published';
  isHydrating: boolean;
  hydratedKey: string | null;
  hydrationError: string | null;
  activeSessionKey: string;
  retryHydration: () => void;
  renameDraft: (target: { draftId?: string; slotIndex?: number }, nextTitle: string) => Promise<boolean>;
  ensureActiveDraftSlot: () => number;
  loadDraft: (draft: StudioDraft) => void;
  loadTemplate: (template: StudioTemplate) => void;
  saveCurrentToDraftSlot: (slot: number, title?: string) => void;
  deleteDraftSlot: (slot: number, target?: { draftId?: string; dbId?: string; storageKey?: string }) => void;
  duplicateDraft: (draft: StudioDraft) => Promise<void>;
  moveDraftToTrash: (draft: StudioDraft) => Promise<boolean>;
  restoreDraftFromTrash: (draft: StudioDraft) => Promise<boolean>;
  resetToBlank: (aspect: AspectRatioKey, projectTypeOverride?: StudioProjectType | null) => void;
  maskModalLayerId: string | null;
  setMaskModalLayerId: (id: string | null) => void;
  maskModalMaskId: string | null;
  setMaskModalMaskId: (id: string | null) => void;
  activeOverlay: StudioGuideOverlayMode;
  setActiveOverlay: (ov: StudioGuideOverlayMode) => void;
  goldenSpiralQuadrant: 0 | 1 | 2 | 3;
  setGoldenSpiralQuadrant: React.Dispatch<React.SetStateAction<0 | 1 | 2 | 3>>;
  showCompositionTips: boolean;
  setShowCompositionTips: (show: boolean) => void;
  snapEnabled: boolean;
  setSnapEnabled: (enabled: boolean) => void;
  isHandTool: boolean;
  setIsHandTool: (enabled: boolean) => void;
  viewportZoom: number;
  setViewportZoom: React.Dispatch<React.SetStateAction<number>>;
  viewportPan: { x: number; y: number };
  setViewportPan: React.Dispatch<React.SetStateAction<{ x: number; y: number }>>;
  resetViewport: () => void;
  canUndo: boolean;
  canRedo: boolean;
  historyPast: StudioHistoryEntry[];
  historyFuture: StudioHistoryEntry[];
  undo: () => void;
  redo: () => void;
  jumpToHistory: (target: 'past' | 'future', index: number) => void;
  commitHistorySnapshot: (previousSlides: StudioSlide[], label?: string) => void;
  beginGestureSnapshot: () => void;
  commitGestureSnapshot: (label?: string) => void;
  compareMode: StudioCompareMode;
  setCompareMode: (mode: StudioCompareMode) => void;
  compareSplitX: number;
  setCompareSplitX: (x: number) => void;
  isEyedropperActive: boolean;
  startEyedropper: (onPick?: (hex: string) => void) => void;
  cancelEyedropper: () => void;
  applyPickedEyedropperColor: (hex: string) => void;
  applyFiltersToAllSlides: (filters: StudioLayerFilterConfig, target?: 'layer' | 'global') => void;
  clearHistoryAndAssets: () => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  instagramPreviewOpen: boolean;
  setInstagramPreviewOpen: (open: boolean) => void;
  fillEventPlaceholders: (replacements: Record<string, string>) => void;
  activeSliderId: string | null;
  setActiveSliderId: (id: string | null) => void;
  helpMode: boolean;
  setHelpMode: (enabled: boolean) => void;
  lastSavedAt: string | null;
  edgeSyncStatus: 'online' | 'retrying' | 'offline';
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  resumableSession: ResumableSessionInfo | null;
  resumeLastSession: () => void;
  dismissResumableSession: () => void;
  openProject: (projectId: string) => void;
  closeProject: () => void;
  loadProjectCanvas: (slides: StudioSlide[], aspect: AspectRatioKey, projectType?: StudioProjectType | null) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({
  children,
  organizationId,
  orgSlug,
  scope = 'org',
  userId,
}: {
  children: React.ReactNode;
  organizationId?: string | null;
  orgSlug?: string | null;
  scope?: 'personal' | 'org';
  userId?: string;
}) {
  const adapter = useStudioHostAdapter();
  const { tokens } = useOrganizationBrand();
  const [stage, setStage] = useState<StudioStage>('launcher');
  const [activeTab, setActiveTab] = useState<StudioActiveTab>('images');
  const [aspectRatio, setAspectRatio] = useState<AspectRatioKey>('1:1');
  const [formatMeta, setFormatMetaState] = useState<StudioCanvasFormatMeta>({ orientation: 'portrait' });
  const [activeProjectType, setActiveProjectType] = useState<StudioProjectType | null>(null);
  const resolvedFormat = useMemo(
    () => resolveCanvasDimensions(aspectRatio, formatMeta, activeProjectType),
    [aspectRatio, formatMeta, activeProjectType]
  );
  const [slides, setSlides] = useState<StudioSlide[]>([createDefaultSlide('slide-1', '1:1', tokens)]);
  const [activeSlideId, setActiveSlideId] = useState<string>('slide-1');
  const [selectedLayerIds, setSelectedLayerIds] = useState<string[]>([]);
  const selectedLayerId = selectedLayerIds.length > 0 ? selectedLayerIds[selectedLayerIds.length - 1] : null;
  const setSelectedLayerId = useCallback((id: string | null) => {
    setSelectedLayerIds(id ? [id] : []);
  }, []);
  const toggleLayerSelection = useCallback((id: string) => {
    setSelectedLayerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);
  const [maskModalLayerId, setMaskModalLayerId] = useState<string | null>(null);
  const [maskModalMaskId, setMaskModalMaskId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<StudioDraft[]>([]);
  const [resumableSession, setResumableSession] = useState<ResumableSessionInfo | null>(null);
  const [activeDraftSlot, setActiveDraftSlot] = useState<number | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [activeEditorType, setActiveEditorType] = useState<StudioEditorType>('imagem');
  const [draftTitle, setDraftTitleState] = useState<string>(() => buildDefaultDraftTitle('imagem'));
  const [isCustomTitle, setIsCustomTitle] = useState<boolean>(false);
  const [draftStatus, setDraftStatus] = useState<'draft' | 'published'>('draft');
  const [isHydrating, setIsHydrating] = useState<boolean>(false);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const lastLoadedDraftRef = useRef<StudioDraft | null>(null);
  const loadAbortRef = useRef<AbortController | null>(null);
  const [activeOverlay, setActiveOverlay] = useState<StudioGuideOverlayMode>('none');
  const [goldenSpiralQuadrant, setGoldenSpiralQuadrant] = useState<0 | 1 | 2 | 3>(0);
  const [showCompositionTips, setShowCompositionTips] = useState<boolean>(false);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [isHandTool, setIsHandTool] = useState<boolean>(false);
  const [viewportZoom, setViewportZoom] = useState<number>(1);
  const [viewportPan, setViewportPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [activeSliderId, setActiveSliderId] = useState<string | null>(null);
  const [editingTextLayerId, setEditingTextLayerId] = useState<string | null>(null);
  const [edgeSyncStatus, setEdgeSyncStatus] = useState<'online' | 'retrying' | 'offline'>('online');
  const textEditorRef = useRef<HTMLTextAreaElement | null>(null);
  const [helpMode, setHelpMode] = useState<boolean>(false);
  const [isBrushMode, setIsBrushMode] = useState<boolean>(false);
  const [activeBrush, setActiveBrush] = useState<StudioBrushKind>('pen');
  const [brushColor, setBrushColor] = useState<string>('#FFCC00');
  const [brushSize, setBrushSize] = useState<number>(12);
  const [brushOpacity, setBrushOpacity] = useState<number>(100);
  const [brushDrawerCollapsed, setBrushDrawerCollapsed] = useState<boolean>(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const openProject = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
    setStage('project');
  }, []);

  const closeProject = useCallback(() => {
    setActiveProjectId(null);
    setStage('launcher');
  }, []);
  const [compareMode, setCompareMode] = useState<StudioCompareMode>('off');
  const [compareSplitX, setCompareSplitX] = useState<number>(0.5);
  const [isEyedropperActive, setIsEyedropperActive] = useState<boolean>(false);
  const eyedropperCallbackRef = useRef<((hex: string) => void) | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [instagramPreviewOpen, setInstagramPreviewOpen] = useState<boolean>(false);
  const [historyPast, setHistoryPast] = useState<StudioHistoryEntry[]>([]);
  const [historyFuture, setHistoryFuture] = useState<StudioHistoryEntry[]>([]);
  const assetRegistryRef = useRef<Map<string, string>>(new Map());
  const clipboardRef = useRef<{ sourceSlideId: string; layers: StudioLayer[] } | null>(null);
  const pasteCountRef = useRef<number>(0);
  const slidesRef = useRef<StudioSlide[]>(slides);
  const loadSeqRef = useRef(0);
  useEffect(() => {
    slidesRef.current = slides;
  }, [slides]);

  // Micro-blindagem 5C #4: ao ativar Mãozinha, desliga o Pincel automaticamente
  useEffect(() => {
    if (isHandTool) {
      setIsBrushMode(false);
    }
  }, [isHandTool]);

  const internAsset = useCallback((value: string | undefined): string | undefined => {
    if (!value || !value.startsWith('data:') || value.length < 128) return value;
    const token = `${ASSET_TOKEN_PREFIX}${hashDataUrl(value)}${ASSET_TOKEN_SUFFIX}`;
    if (!assetRegistryRef.current.has(token)) {
      assetRegistryRef.current.set(token, value);
    }
    return token;
  }, []);

  const resolveAsset = useCallback((value: string | undefined): string | undefined => {
    if (!value || !value.startsWith(ASSET_TOKEN_PREFIX)) return value;
    return assetRegistryRef.current.get(value) ?? value;
  }, []);

  const dehydrateSlideAssets = useCallback((sourceSlides: StudioSlide[]): StudioSlide[] => {
    const cloned = structuredClone(sourceSlides);
    return cloned.map((slide) => ({
      ...slide,
      layers: slide.layers.map((layer): StudioLayer => {
        if (layer.type === 'image') {
          return {
            ...layer,
            src: internAsset(layer.src) ?? layer.src,
            maskDataUrl: internAsset(layer.maskDataUrl),
          };
        }
        if (layer.type === 'logo') {
          return {
            ...layer,
            src: layer.src ? (internAsset(layer.src) ?? layer.src) : undefined,
            maskDataUrl: internAsset(layer.maskDataUrl),
          };
        }
        return layer;
      }),
    }));
  }, [internAsset]);

  const rehydrateSlideAssets = useCallback((storedSlides: StudioSlide[]): StudioSlide[] => {
    const cloned = structuredClone(storedSlides);
    return cloned.map((slide) => ({
      ...slide,
      layers: slide.layers.map((layer): StudioLayer => {
        if (layer.type === 'image') {
          return {
            ...layer,
            src: resolveAsset(layer.src) ?? layer.src,
            maskDataUrl: resolveAsset(layer.maskDataUrl),
          };
        }
        if (layer.type === 'logo') {
          return {
            ...layer,
            src: layer.src ? (resolveAsset(layer.src) ?? layer.src) : undefined,
            maskDataUrl: resolveAsset(layer.maskDataUrl),
          };
        }
        return layer;
      }),
    }));
  }, [resolveAsset]);

  // Descarte explícito de buffers Offscreen ao desmontar o Studio
  useEffect(() => {
    return () => {
      clearStudioRenderCache();
      assetRegistryRef.current.clear();
    };
  }, []);

  const resetViewport = useCallback(() => {
    setViewportZoom(1);
    setViewportPan({ x: 0, y: 0 });
  }, []);

  /**
   * Guardrail 4: Grava snapshot profundo (structuredClone + deduplicação de data: URLs)
   * no histórico apenas no commit (pointerup / ação discreta), nunca durante pointermove contínuo.
   */
  const gestureSnapshotRef = useRef<StudioSlide[] | null>(null);

  const makeHistoryEntry = useCallback((sourceSlides: StudioSlide[], label = 'Edição'): StudioHistoryEntry => ({
    id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    label,
    timestamp: Date.now(),
    slides: dehydrateSlideAssets(sourceSlides),
  }), [dehydrateSlideAssets]);

  const commitHistorySnapshot = useCallback((previousSlides: StudioSlide[], label = 'Edição') => {
    const entry = makeHistoryEntry(previousSlides, label);
    setHistoryPast((prev) => [...prev.slice(-(MAX_HISTORY_SNAPSHOTS - 1)), entry]);
    setHistoryFuture([]);
  }, [makeHistoryEntry]);

  const beginGestureSnapshot = useCallback(() => {
    gestureSnapshotRef.current = dehydrateSlideAssets(slidesRef.current);
  }, [dehydrateSlideAssets]);

  const commitGestureSnapshot = useCallback((label = 'Ajuste') => {
    if (!gestureSnapshotRef.current) return;
    const snap = gestureSnapshotRef.current;
    gestureSnapshotRef.current = null;
    const entry: StudioHistoryEntry = {
      id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label,
      timestamp: Date.now(),
      slides: snap,
    };
    setHistoryPast((prev) => [...prev.slice(-(MAX_HISTORY_SNAPSHOTS - 1)), entry]);
    setHistoryFuture([]);
  }, []);

  useEffect(() => {
    if (!activeSliderId) return;
    const handleWindowBlur = () => {
      setActiveSliderId(null);
      gestureSnapshotRef.current = null;
    };
    window.addEventListener('blur', handleWindowBlur);
    return () => window.removeEventListener('blur', handleWindowBlur);
  }, [activeSliderId]);

  const undo = useCallback(() => {
    if (historyPast.length === 0) return;
    const previousEntry = historyPast[historyPast.length - 1];
    const currentEntry = makeHistoryEntry(slidesRef.current, previousEntry.label);
    setHistoryPast((prev) => prev.slice(0, -1));
    setHistoryFuture((f) => [currentEntry, ...f.slice(0, MAX_HISTORY_SNAPSHOTS - 1)]);
    setSlides(rehydrateSlideAssets(previousEntry.slides));
  }, [historyPast, makeHistoryEntry, rehydrateSlideAssets]);

  const redo = useCallback(() => {
    if (historyFuture.length === 0) return;
    const [nextEntry, ...rest] = historyFuture;
    const currentEntry = makeHistoryEntry(slidesRef.current, nextEntry.label);
    setHistoryFuture(rest);
    setHistoryPast((p) => [...p.slice(-(MAX_HISTORY_SNAPSHOTS - 1)), currentEntry]);
    setSlides(rehydrateSlideAssets(nextEntry.slides));
  }, [historyFuture, makeHistoryEntry, rehydrateSlideAssets]);

  const jumpToHistory = useCallback((target: 'past' | 'future', index: number) => {
    if (target === 'past') {
      if (index < 0 || index >= historyPast.length) return;
      const targetEntry = historyPast[index];
      const trailingPast = historyPast.slice(index + 1);
      const currentEntry = makeHistoryEntry(slidesRef.current, targetEntry.label);
      setHistoryFuture((prevFuture) => [[...trailingPast].reverse(), currentEntry, ...prevFuture].flat().slice(0, MAX_HISTORY_SNAPSHOTS));
      setHistoryPast((prevPast) => prevPast.slice(0, index));
      setSlides(rehydrateSlideAssets(targetEntry.slides));
      return;
    }
    if (index < 0 || index >= historyFuture.length) return;
    const targetEntry = historyFuture[index];
    const precedingFuture = historyFuture.slice(0, index);
    const currentEntry = makeHistoryEntry(slidesRef.current, targetEntry.label);
    setHistoryPast((prevPast) => [...prevPast, currentEntry, ...precedingFuture].slice(-MAX_HISTORY_SNAPSHOTS));
    setHistoryFuture((prevFuture) => prevFuture.slice(index + 1));
    setSlides(rehydrateSlideAssets(targetEntry.slides));
  }, [historyPast, historyFuture, makeHistoryEntry, rehydrateSlideAssets]);

  const startEyedropper = useCallback((onPick?: (hex: string) => void) => {
    eyedropperCallbackRef.current = onPick ?? null;
    setIsBrushMode(false);
    setEditingTextLayerId(null);
    setIsEyedropperActive(true);
  }, []);

  const cancelEyedropper = useCallback(() => {
    eyedropperCallbackRef.current = null;
    setIsEyedropperActive(false);
  }, []);

  const applyPickedEyedropperColor = useCallback((hex: string) => {
    const normalized = hex.toUpperCase();
    const customCallback = eyedropperCallbackRef.current;
    eyedropperCallbackRef.current = null;
    setIsEyedropperActive(false);
    if (customCallback) {
      customCallback(normalized);
      return;
    }
    const slide = slidesRef.current.find((s) => s.id === activeSlideId) || slidesRef.current[0];
    const currentLayer = slide?.layers.find((l) => l.id === selectedLayerId) || null;
    if (currentLayer && (currentLayer.type === 'text' || currentLayer.type === 'shape')) {
      commitHistorySnapshot(slidesRef.current, 'Conta-gotas');
      setSlides((prev) => prev.map((s) => (
        s.id === slide.id
          ? {
            ...s,
            layers: s.layers.map((l) => {
              if (l.id !== currentLayer.id) return l;
              if (l.type === 'text') return { ...l, color: normalized };
              if (l.type === 'shape') return { ...l, fillColor: normalized };
              return l;
            }),
          }
          : s
      )));
      return;
    }
    setBrushColor(normalized);
  }, [activeSlideId, selectedLayerId, commitHistorySnapshot]);

  const applyFiltersToAllSlides = useCallback((filters: StudioLayerFilterConfig, target: 'layer' | 'global' = 'layer') => {
    commitHistorySnapshot(slidesRef.current, 'Ajustes em todos os slides');
    const clonedFilters = structuredClone(filters);
    setSlides((prev) => prev.map((s) => ({
      ...s,
      globalFilters: target === 'global' ? structuredClone(clonedFilters) : s.globalFilters,
      layers: target === 'layer'
        ? s.layers.map((l) => (l.type === 'image' ? { ...l, filters: structuredClone(clonedFilters) } : l))
        : s.layers,
    })));
  }, [commitHistorySnapshot]);

  const scopeKey = scope === 'personal'
    ? (userId ? `personal:${userId}` : 'personal')
    : (organizationId ? `org:${organizationId}` : (orgSlug ? `org:${orgSlug}` : 'org:default'));
  const activeSessionKey = useMemo(
    () =>
      buildCompositeStudioKey({
        scopeId: scopeKey,
        editorType: activeEditorType,
        projectId: activeProjectId || activeDraftId || `slot-${activeDraftSlot || 1}`,
      }),
    [scopeKey, activeEditorType, activeProjectId, activeDraftId, activeDraftSlot]
  );
  const sessionStorageKey = `studio_session_v1:${userId || 'anon'}:${scopeKey}`;
  const sessionRestoredRef = useRef(false);

  const setDraftTitle = useCallback((nextTitle: string, markCustom = true) => {
    setDraftTitleState(nextTitle);
    if (markCustom) {
      setIsCustomTitle(true);
    }
  }, []);

  // Auto-título inteligente enquanto usuário não renomeou manualmente
  useEffect(() => {
    if (stage !== 'editor' || isHydrating || isCustomTitle || activeProjectId) return;
    const suggested = extractSmartTitleFromSlides(slides);
    if (suggested && suggested !== draftTitle) {
      setDraftTitleState(suggested);
    }
  }, [stage, isHydrating, isCustomTitle, activeProjectId, slides, draftTitle]);

  // Sincroniza título do projeto/rascunho com document.title
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (stage === 'editor' && draftTitle.trim()) {
      document.title = `${draftTitle.trim()} · Designer`;
    }
  }, [stage, draftTitle]);

  const mergeDraftLists = useCallback((localList: StudioDraft[], remoteList: StudioDraft[]): StudioDraft[] => {
    const byKey = new Map<string, StudioDraft>();
    const getDraftMergeKey = (d: StudioDraft) =>
      d.draftId || d.id || `slot:${d.slotIndex}`;

    for (const d of remoteList) {
      byKey.set(getDraftMergeKey(d), rehydrateDraft(d));
    }
    for (const d of localList) {
      const key = getDraftMergeKey(d);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, rehydrateDraft(d));
        continue;
      }
      const localMs = Date.parse(d.updatedAt || '0') || 0;
      const remoteMs = Date.parse(existing.updatedAt || '0') || 0;
      if (localMs > remoteMs) {
        byKey.set(key, rehydrateDraft(d));
      }
    }
    return Array.from(byKey.values()).sort(
      (a, b) => (Date.parse(b.updatedAt || '0') || 0) - (Date.parse(a.updatedAt || '0') || 0)
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    const slug = orgSlug || tokens.themeId;

    const restoreSessionIfNeeded = (mergedDrafts: StudioDraft[], isFinalAttempt: boolean) => {
      if (sessionRestoredRef.current || typeof window === 'undefined') return;

      try {
        const url = new URL(window.location.href);
        const qStage = url.searchParams.get('studioStage') as StudioStage | null;
        const qSlot = Number(url.searchParams.get('draftSlot'));
        const qDraftId = url.searchParams.get('draftId');
        const qProject = url.searchParams.get('studioProject');
        const qMode = url.searchParams.get('studioMode') as StudioEditorType | null;

        let targetStage: StudioStage | null = qStage;
        let targetSlot: number | null =
          Number.isInteger(qSlot) && qSlot >= 1 ? qSlot : null;
        let targetDraftId: string | null = qDraftId;
        let targetProject: string | null = qProject;

        if (!targetStage) {
          const raw = window.localStorage.getItem(sessionStorageKey);
          if (raw) {
            const parsed = JSON.parse(raw) as {
              stage?: StudioStage;
              draftSlot?: number | null;
              draftId?: string | null;
              projectId?: string | null;
              editorType?: StudioEditorType;
              updatedAt?: number;
            };
            if (parsed.stage && parsed.stage !== 'launcher') {
              const matchedDraft =
                (parsed.draftId
                  ? mergedDrafts.find((d) => d.draftId === parsed.draftId || d.id === parsed.draftId)
                  : undefined) ||
                (parsed.draftSlot
                  ? mergedDrafts.find((d) => d.slotIndex === parsed.draftSlot)
                  : undefined);
              if (parsed.projectId || matchedDraft) {
                setResumableSession({
                  stage: parsed.stage,
                  projectId: parsed.projectId || null,
                  draftId: parsed.draftId || matchedDraft?.draftId || matchedDraft?.id || null,
                  draftSlot: parsed.draftSlot ?? matchedDraft?.slotIndex ?? null,
                  editorType: parsed.editorType,
                  title: matchedDraft?.title || (parsed.projectId ? 'Último projeto aberto' : 'Último rascunho'),
                });
              }
            }
          }
          if (isFinalAttempt) {
            sessionRestoredRef.current = true;
          }
          return;
        }
        if (qMode === 'imagem' || qMode === 'grafica' || qMode === 'video') {
          setActiveEditorType(qMode);
        }

        if (targetStage === 'project' && targetProject) {
          sessionRestoredRef.current = true;
          setActiveProjectId(targetProject);
          setStage('project');
        } else if (targetStage === 'editor') {
          if (targetProject) {
            sessionRestoredRef.current = true;
            setActiveProjectId(targetProject);
            setStage('editor');
          } else if (targetDraftId || targetSlot) {
            const match =
              (targetDraftId ? mergedDrafts.find((d) => d.draftId === targetDraftId || d.id === targetDraftId) : undefined) ||
              (targetSlot ? mergedDrafts.find((d) => d.slotIndex === targetSlot) : undefined) ||
              mergedDrafts[0];
            if (match) {
              sessionRestoredRef.current = true;
              const local = rehydrateDraft(match);
              const edType = resolveStudioEditorType({
                editorMode: local.editorType,
                aspectRatio: local.aspectRatio,
                slides: local.slides,
              });
              const norm = normalizeHydratedSlides(
                local.slides,
                () => createDefaultSlide(`slide-${crypto.randomUUID()}`, local.aspectRatio, tokens)
              );
              setActiveProjectType(null);
              setActiveEditorType(edType);
              setActiveDraftId(local.draftId || local.id || `draft-slot-${local.slotIndex}`);
              setDraftTitleState(local.title || buildDefaultDraftTitle(edType));
              setIsCustomTitle(Boolean(local.isCustomTitle));
              setDraftStatus(local.draftStatus === 'published' ? 'published' : 'draft');
              setSlides(norm.slides);
              setAspectRatio(local.aspectRatio);
              setFormatMetaState(
                norm.slides[0]?.formatMeta || {
                  orientation: getDefaultOrientationForAspect(local.aspectRatio, false),
                }
              );
              setActiveDraftSlot(local.slotIndex);
              setActiveSlideId(norm.activeSlideId);
              setSelectedLayerId(null);
              const sk = buildCompositeStudioKey({
                scopeId: scopeKey,
                editorType: edType,
                projectId: local.draftId || local.id || `slot-${local.slotIndex}`,
              });
              setHydratedKey(sk);
              setIsHydrating(false);
              setStage('editor');
            } else if (isFinalAttempt) {
              sessionRestoredRef.current = true;
            }
          } else if (isFinalAttempt) {
            sessionRestoredRef.current = true;
          }
        } else if (isFinalAttempt) {
          sessionRestoredRef.current = true;
        }
      } catch {
        if (isFinalAttempt) sessionRestoredRef.current = true;
      }
    };

    (async () => {
      const local = (await getAllDraftsFromIdb(scopeKey, userId).catch(() => [])) || [];
      if (!cancelled && local.length) {
        setDrafts(local.map(rehydrateDraft));
        restoreSessionIfNeeded(local, false);
      }
      setEdgeSyncStatus('retrying');
      try {
        const data = await adapter.drafts.list({ scope, orgSlug: slug });
        if (cancelled) return;
        setEdgeSyncStatus('online');
        const remote = Array.isArray(data?.drafts) ? data.drafts : [];
        const merged = mergeDraftLists(local, remote);
        if (merged.length) {
          setDrafts(merged);
        }
        restoreSessionIfNeeded(merged, true);
      } catch {
        if (!cancelled) {
          setEdgeSyncStatus('offline');
          restoreSessionIfNeeded(local, true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [orgSlug, tokens.themeId, scope, scopeKey, userId, sessionStorageKey, adapter, mergeDraftLists, setSelectedLayerId]);

  // Sincroniza rota (replaceState apenas quando query mudar) e ponteiro de sessão ativa
  useEffect(() => {
    if (!sessionRestoredRef.current || typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const beforeSearch = url.search;
      if (stage === 'launcher') {
        window.localStorage.removeItem(sessionStorageKey);
        url.searchParams.delete('studioStage');
        url.searchParams.delete('draftSlot');
        url.searchParams.delete('draftId');
        url.searchParams.delete('studioProject');
        url.searchParams.delete('studioMode');
        if (url.search !== beforeSearch) {
          window.history.replaceState(window.history.state, '', url.toString());
        }
        return;
      }

      window.localStorage.setItem(
        sessionStorageKey,
        JSON.stringify({
          stage,
          draftSlot: activeDraftSlot,
          draftId: activeDraftId,
          projectId: activeProjectId,
          editorType: activeEditorType,
          updatedAt: Date.now(),
        })
      );

      url.searchParams.set('studioStage', stage);
      url.searchParams.set('studioMode', activeEditorType);
      if (activeProjectId) {
        url.searchParams.set('studioProject', activeProjectId);
        url.searchParams.delete('draftSlot');
        url.searchParams.delete('draftId');
      } else {
        url.searchParams.delete('studioProject');
        if (activeDraftId) url.searchParams.set('draftId', activeDraftId);
        if (activeDraftSlot) url.searchParams.set('draftSlot', String(activeDraftSlot));
      }
      if (url.search !== beforeSearch) {
        window.history.replaceState(window.history.state, '', url.toString());
      }
    } catch {
      // Ignora ambientes sem history/storage
    }
  }, [stage, activeDraftSlot, activeDraftId, activeProjectId, activeEditorType, sessionStorageKey]);

  const ensureActiveDraftSlot = useCallback((): number => {
    if (activeDraftSlot) return activeDraftSlot;
    const maxSlot = drafts.reduce((max, d) => Math.max(max, Number(d.slotIndex) || 0), 0);
    const chosen = maxSlot + 1;
    setActiveDraftSlot(chosen);
    return chosen;
  }, [activeDraftSlot, drafts]);

  // Aloca automaticamente um slot de rascunho na primeira edição de um trabalho novo
  useEffect(() => {
    if (stage === 'editor' && !activeProjectId && activeDraftSlot === null && historyPast.length > 0) {
      ensureActiveDraftSlot();
    }
  }, [stage, activeProjectId, activeDraftSlot, historyPast.length, ensureActiveDraftSlot]);

  // Dreno automático global da fila offline IndexedDB quando o navegador volta online
  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;
    let draining = false;
    const drainGlobalQueue = async (forceAll = false) => {
      if (draining || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
      draining = true;
      try {
        const res = await drainStudioEdgeSyncQueue<{
          kind?: 'mkdir' | 'vault_save';
          organizationId?: string;
          orgSlug?: string;
          parentPath?: string;
          folderName?: string;
          targetFolder?: string;
          fileName?: string;
          projectId?: string;
          rawContent?: string;
        }>({
          userId,
          forceAll,
          executeJob: async (job) => {
            if (job.payload?.kind === 'mkdir' && job.payload.organizationId && job.payload.folderName) {
              const r = await adapter.vault.createDriveFolder({
                organizationId: job.payload.organizationId,
                parentPath: job.payload.parentPath,
                folderName: job.payload.folderName,
              });
              if (r.ok) return { ok: true };
              return { ok: false, retryable: Boolean(r.edgeOffline), error: r.error };
            }
            if (job.payload?.kind === 'vault_save' && job.payload.targetFolder && job.payload.fileName) {
              try {
                const r = await adapter.vault.saveVaultFile({
                  targetFolder: job.payload.targetFolder,
                  fileName: job.payload.fileName,
                  orgSlug: job.payload.orgSlug || orgSlug || '',
                  scope: 'org',
                  projectId: job.payload.projectId,
                  queuedJobId: job.jobId,
                  payload: { rawContent: job.payload.rawContent || '', mimeType: 'text/markdown' },
                });
                if (r.ok) return { ok: true };
                return { ok: false, retryable: Boolean(r.edgeOffline || (r.status && r.status >= 502)), error: r.error || `HTTP ${r.status || 500}` };
              } catch (err) {
                return {
                  ok: false,
                  retryable: true,
                  error: err instanceof Error ? err.message : 'Rede indisponível',
                };
              }
            }
            return { ok: true };
          },
        });
        if (res.hitRetryableError) setEdgeSyncStatus('offline');
        else if (res.syncedCount > 0) setEdgeSyncStatus('online');
      } finally {
        draining = false;
      }
    };

    void drainGlobalQueue(false);
    const onOnline = () => {
      setEdgeSyncStatus('retrying');
      void drainGlobalQueue(true);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [userId, orgSlug]);

  const activeSlide = slides.find((s) => s.id === activeSlideId) || slides[0];
  const selectedLayer = activeSlide?.layers.find((l) => l.id === selectedLayerId) || null;

  const updateSlide = useCallback((id: string, patch: Partial<StudioSlide>) => {
    setSlides((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  const setFormatMeta = useCallback((patch: Partial<StudioCanvasFormatMeta>) => {
    setFormatMetaState((prev) => {
      const next = { ...prev, ...patch };
      setSlides((currSlides) =>
        currSlides.map((s) => ({
          ...s,
          formatMeta: { ...(s.formatMeta || {}), ...next },
        }))
      );
      return next;
    });
  }, []);

  const adaptFormatTo = useCallback((newAspect: AspectRatioKey, metaOverride?: Partial<StudioCanvasFormatMeta>) => {
    setAspectRatio(newAspect);
    setFormatMetaState((prev) => {
      const nextTrifold =
        metaOverride?.trifoldEnabled !== undefined
          ? metaOverride.trifoldEnabled
          : newAspect === 'panfleto'
            ? prev.trifoldEnabled ?? false
            : false;
      const nextOrientation =
        metaOverride?.orientation || getDefaultOrientationForAspect(newAspect, nextTrifold);
      const nextMeta: StudioCanvasFormatMeta = {
        ...prev,
        ...metaOverride,
        orientation: nextOrientation,
        trifoldEnabled: nextTrifold,
      };
      setSlides((curr) =>
        curr.map((s) => ({
          ...s,
          aspectRatio: newAspect,
          formatMeta: nextMeta,
          layers: adaptSlideLayersForAspect(s.layers, newAspect),
        }))
      );
      return nextMeta;
    });
  }, []);

  const addSlide = useCallback((initialLayers?: StudioLayer[]) => {
    const currentSlides = slidesRef.current;
    if (resolvedFormat.maxSlides !== null && currentSlides.length >= resolvedFormat.maxSlides) {
      return;
    }
    commitHistorySnapshot(currentSlides, 'Adicionar Tela');
    const slideTitle =
      aspectRatio === 'panfleto'
        ? currentSlides.length === 0
          ? 'Frente'
          : 'Verso'
        : `Tela ${currentSlides.length + 1}`;
    const newSlide = {
      ...createDefaultSlide(`slide-${crypto.randomUUID()}`, aspectRatio, tokens),
      formatMeta,
      title: slideTitle,
    };
    if (initialLayers && initialLayers.length > 0) {
      newSlide.layers = initialLayers;
    }
    setSlides((prev) => [...prev, newSlide]);
    setActiveSlideId(newSlide.id);
  }, [aspectRatio, formatMeta, resolvedFormat.maxSlides, tokens, commitHistorySnapshot]);

  const duplicateSlide = useCallback((slideId: string) => {
    const currentSlides = slidesRef.current;
    if (resolvedFormat.maxSlides !== null && currentSlides.length >= resolvedFormat.maxSlides) {
      return;
    }
    const src = currentSlides.find((s) => s.id === slideId);
    if (!src) return;
    commitHistorySnapshot(slidesRef.current);
    const folderIdMap = new Map<string, string>();
    const newFolders = (src.folders || []).map((f) => {
      const nextId = `folder-${crypto.randomUUID()}`;
      folderIdMap.set(f.id, nextId);
      return { ...f, id: nextId };
    });
    const newLayers = src.layers.map((l) => ({
      ...structuredClone(l),
      id: `${l.type}-${crypto.randomUUID()}`,
      folderId: l.folderId ? (folderIdMap.get(l.folderId) ?? null) : null,
    })) as StudioLayer[];
    const cloned: StudioSlide = {
      ...src,
      id: `slide-${crypto.randomUUID()}`,
      title: `${src.title} (Cópia)`,
      folders: newFolders,
      layers: newLayers,
    };
    setSlides((prev) => {
      const idx = prev.findIndex((s) => s.id === slideId);
      if (idx < 0) return [...prev, cloned];
      return [...prev.slice(0, idx + 1), cloned, ...prev.slice(idx + 1)];
    });
    setActiveSlideId(cloned.id);
  }, [commitHistorySnapshot]);

  const removeSlide = useCallback((id: string) => {
    commitHistorySnapshot(slidesRef.current, 'Excluir Tela');
    setSlides((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((s) => s.id !== id);
      setActiveSlideId(filtered[0].id);
      return filtered;
    });
  }, [commitHistorySnapshot]);

  const reorderSlides = useCallback((fromIndex: number, toIndex: number) => {
    setSlides((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length || fromIndex === toIndex) return prev;
      commitHistorySnapshot(prev, 'Reordenar Telas');
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, [commitHistorySnapshot]);

  const addLayer = useCallback((layer: StudioLayer) => {
    commitHistorySnapshot(slidesRef.current);
    const targetSlideId = activeSlide.id;
    setSlides((prev) =>
      prev.map((s) => (s.id === targetSlideId ? { ...s, layers: [...s.layers, layer] } : s))
    );
    setSelectedLayerId(layer.id);
  }, [activeSlide.id, commitHistorySnapshot]);

  const syncAttachedTextPatch = (layers: StudioLayer[], shape: StudioShapeLayer, patch: Partial<StudioLayer>) => {
    if (!shape.attachedTextId) return null;
    if (
      patch.x === undefined &&
      patch.y === undefined &&
      patch.width === undefined &&
      patch.height === undefined &&
      patch.rotation === undefined
    ) {
      return null;
    }
    const textLayer = layers.find((l) => l.id === shape.attachedTextId && l.type === 'text') as StudioTextLayer | undefined;
    if (!textLayer) return null;
    const nx = typeof patch.x === 'number' ? patch.x : shape.x;
    const ny = typeof patch.y === 'number' ? patch.y : shape.y;
    const nw = typeof patch.width === 'number' ? patch.width : shape.width;
    const nh = typeof patch.height === 'number' ? patch.height : shape.height;
    const padX = Math.max(0.015, Math.min(0.05, nw * 0.08));
    const padY = Math.max(0.015, Math.min(0.05, nh * 0.1));
    return {
      id: textLayer.id,
      patch: {
        x: nx + padX,
        y: ny + padY,
        width: Math.max(0.04, nw - padX * 2),
        height: Math.max(0.04, nh - padY * 2),
        ...(typeof patch.rotation === 'number' ? { rotation: patch.rotation } : {}),
      } as Partial<StudioLayer>,
    };
  };

  const updateLayer = useCallback((id: string, patch: Partial<StudioLayer>) => {
    const targetSlideId = activeSlide.id;
    setSlides((prev) =>
      prev.map((s) => {
        if (s.id !== targetSlideId) return s;
        const target = s.layers.find((l) => l.id === id);
        const linkedText =
          target && target.type === 'shape'
            ? syncAttachedTextPatch(s.layers, target as StudioShapeLayer, patch)
            : null;
        return {
          ...s,
          layers: s.layers.map((l) => {
            if (l.id === id) return { ...l, ...patch } as StudioLayer;
            if (linkedText && l.id === linkedText.id) return { ...l, ...linkedText.patch } as StudioLayer;
            return l;
          }),
        };
      })
    );
  }, [activeSlide.id]);

  const updateLayersBatch = useCallback((patches: { id: string; patch: Partial<StudioLayer> }[]) => {
    if (patches.length === 0) return;
    const map = new Map(patches.map((p) => [p.id, p.patch]));
    const targetSlideId = activeSlide.id;
    setSlides((prev) =>
      prev.map((s) => {
        if (s.id !== targetSlideId) return s;
        for (const { id, patch } of patches) {
          const target = s.layers.find((l) => l.id === id);
          if (target && target.type === 'shape') {
            const linkedText = syncAttachedTextPatch(s.layers, target as StudioShapeLayer, patch);
            if (linkedText && !map.has(linkedText.id)) {
              map.set(linkedText.id, linkedText.patch);
            }
          }
        }
        return {
          ...s,
          layers: s.layers.map((l) => {
            const p = map.get(l.id);
            return p ? ({ ...l, ...p } as StudioLayer) : l;
          }),
        };
      })
    );
  }, [activeSlide.id]);

  const removeLayer = useCallback((id: string) => {
    commitHistorySnapshot(slidesRef.current);
    const targetSlideId = activeSlide.id;
    setSlides((prev) =>
      prev.map((s) =>
        s.id === targetSlideId ? { ...s, layers: s.layers.filter((l) => l.id !== id) } : s
      )
    );
    setSelectedLayerIds((prev) => prev.filter((x) => x !== id));
  }, [activeSlide.id, commitHistorySnapshot]);

  const removeLayersBatch = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    commitHistorySnapshot(slidesRef.current);
    const targetSlideId = activeSlide.id;
    setSlides((prev) =>
      prev.map((s) =>
        s.id === targetSlideId ? { ...s, layers: s.layers.filter((l) => !idSet.has(l.id)) } : s
      )
    );
    setSelectedLayerIds((prev) => prev.filter((x) => !idSet.has(x)));
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const duplicateLayersBatch = useCallback(
    (ids: string[], options?: { offsetX?: number; offsetY?: number; skipHistory?: boolean }) => {
      const targets = activeSlide.layers.filter((l) => ids.includes(l.id));
      if (targets.length === 0) return [];
      if (!options?.skipHistory) commitHistorySnapshot(slidesRef.current);
      const dx = options?.offsetX ?? 0.03;
      const dy = options?.offsetY ?? 0.03;
      const now = Date.now();
      const copies = targets.map((t, idx) => ({
        ...structuredClone(t),
        id: `${t.id}-copy-${now}-${idx}`,
        name: `${t.name} (Cópia)`,
        x: Math.min(0.95, t.x + dx),
        y: Math.min(0.95, t.y + dy),
      })) as StudioLayer[];
      updateSlide(activeSlide.id, { layers: [...activeSlide.layers, ...copies] });
      const newIds = copies.map((c) => c.id);
      setSelectedLayerIds(newIds);
      return newIds;
    },
    [activeSlide, updateSlide, commitHistorySnapshot]
  );

  const copySelectedLayers = useCallback((): boolean => {
    const ids = selectedLayerIds.length > 0 ? selectedLayerIds : selectedLayerId ? [selectedLayerId] : [];
    const targets = activeSlide.layers.filter((l) => ids.includes(l.id));
    if (targets.length === 0) return false;
    clipboardRef.current = {
      sourceSlideId: activeSlide.id,
      layers: structuredClone(targets),
    };
    pasteCountRef.current = 0;
    return true;
  }, [activeSlide, selectedLayerId, selectedLayerIds]);

  const cutSelectedLayers = useCallback((): boolean => {
    const ids = selectedLayerIds.length > 0 ? selectedLayerIds : selectedLayerId ? [selectedLayerId] : [];
    const targets = activeSlide.layers.filter((l) => ids.includes(l.id) && !l.locked);
    if (targets.length === 0) return false;
    clipboardRef.current = {
      sourceSlideId: activeSlide.id,
      layers: structuredClone(targets),
    };
    pasteCountRef.current = 0;
    const idSet = new Set(targets.map((t) => t.id));
    commitHistorySnapshot(slidesRef.current, 'Recortar camada(s)');
    updateSlide(activeSlide.id, { layers: activeSlide.layers.filter((l) => !idSet.has(l.id)) });
    setSelectedLayerIds((prev) => prev.filter((x) => !idSet.has(x)));
    return true;
  }, [activeSlide, selectedLayerId, selectedLayerIds, commitHistorySnapshot, updateSlide]);

  const pasteClipboardLayers = useCallback((): string[] => {
    const clip = clipboardRef.current;
    if (!clip || clip.layers.length === 0) return [];
    const isSameSlide = clip.sourceSlideId === activeSlide.id;
    pasteCountRef.current += 1;
    const dims = resolveCanvasDimensions(activeSlide.aspectRatio, activeSlide.formatMeta);
    const stepX = 16 / Math.max(1, dims.editWidth);
    const stepY = 16 / Math.max(1, dims.editHeight);
    const offsetX = isSameSlide ? stepX * pasteCountRef.current : 0;
    const offsetY = isSameSlide ? stepY * pasteCountRef.current : 0;
    commitHistorySnapshot(slidesRef.current, 'Colar camada(s)');
    const validFolderIds = new Set((activeSlide.folders || []).map((f) => f.id));
    const now = Date.now();
    const pasted = clip.layers.map((orig, idx) => {
      const cloned = structuredClone(orig) as StudioLayer;
      const maxX = Math.max(0, 1 - Math.min(0.95, cloned.width));
      const maxY = Math.max(0, 1 - Math.min(0.95, cloned.height));
      return {
        ...cloned,
        id: `${cloned.type}-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        name: cloned.name.endsWith('(Cópia)') ? cloned.name : `${cloned.name} (Cópia)`,
        x: Math.max(0, Math.min(maxX, cloned.x + offsetX)),
        y: Math.max(0, Math.min(maxY, cloned.y + offsetY)),
        folderId: cloned.folderId && validFolderIds.has(cloned.folderId) ? cloned.folderId : null,
      } as StudioLayer;
    });
    const merged = enforceContiguousFolders([...activeSlide.layers, ...pasted], activeSlide.folders || []);
    updateSlide(activeSlide.id, { layers: merged });
    const newIds = pasted.map((p) => p.id);
    setSelectedLayerIds(newIds);
    return newIds;
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const pasteExternalImageFile = useCallback(async (file: File): Promise<string | null> => {
    if (!file || !file.type.startsWith('image/')) return null;
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    if (!dataUrl) return null;

    const imgDims = await new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 800 });
      img.onerror = () => resolve({ w: 800, h: 800 });
      img.src = dataUrl;
    });

    const stageDims = resolveCanvasDimensions(activeSlide.aspectRatio, activeSlide.formatMeta);
    const slideAspect = stageDims.editWidth / Math.max(1, stageDims.editHeight);
    const natAspect = imgDims.w / Math.max(1, imgDims.h);
    let width = 0.7;
    let height = width * (slideAspect / natAspect);
    if (height > 0.78) {
      height = 0.78;
      width = height * (natAspect / slideAspect);
    }
    const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newLayer: StudioImageLayer = {
      id,
      type: 'image',
      name: file.name ? file.name.replace(/\.[^.]+$/, '') : 'Imagem Colada',
      src: dataUrl,
      resolvedUrl: dataUrl,
      naturalWidth: imgDims.w,
      naturalHeight: imgDims.h,
      visible: true,
      locked: false,
      opacity: 1,
      x: Math.max(0.02, (1 - width) / 2),
      y: Math.max(0.02, (1 - height) / 2),
      width: Math.max(0.08, Math.min(0.95, width)),
      height: Math.max(0.08, Math.min(0.95, height)),
      rotation: 0,
      zoom: 1,
      cropX: 0,
      cropY: 0,
      cropWidth: 1,
      cropHeight: 1,
      aspectFit: 'cover',
      filters: { brightness: 100, contrast: 100, saturation: 100, blur: 0, grayscale: 0, sepia: 0, overlayDark: 0, temperature: 0, vignette: 0 },
    };
    commitHistorySnapshot(slidesRef.current, 'Colar imagem externa');
    updateSlide(activeSlide.id, { layers: [...activeSlide.layers, newLayer] });
    setSelectedLayerIds([id]);
    return id;
  }, [activeSlide, commitHistorySnapshot, updateSlide]);

  const cropBackupRef = useRef<{
    slideId: string;
    layerId: string;
    slidesSnapshot: StudioSlide[];
    prevProps: Pick<StudioImageLayer, 'x' | 'y' | 'width' | 'height' | 'cropX' | 'cropY' | 'cropWidth' | 'cropHeight' | 'aspectFit' | 'cropRect'>;
  } | null>(null);

  const enterCropMode = useCallback((layerId?: string): boolean => {
    const targetId = layerId || selectedLayerId;
    if (!targetId) return false;
    const target = activeSlide.layers.find((l) => l.id === targetId && l.type === 'image') as StudioImageLayer | undefined;
    if (!target || target.locked) return false;
    if (target.cropRect?.active) return true;

    cropBackupRef.current = {
      slideId: activeSlide.id,
      layerId: target.id,
      slidesSnapshot: slidesRef.current,
      prevProps: {
        x: target.x,
        y: target.y,
        width: target.width,
        height: target.height,
        cropX: target.cropX ?? 0,
        cropY: target.cropY ?? 0,
        cropWidth: target.cropWidth ?? 1,
        cropHeight: target.cropHeight ?? 1,
        aspectFit: target.aspectFit,
        cropRect: target.cropRect ? { ...target.cropRect } : undefined,
      },
    };
    updateLayer(target.id, {
      cropRect: {
        active: true,
        aspect: target.cropRect?.aspect || 'free',
        x: target.cropX ?? 0,
        y: target.cropY ?? 0,
        width: target.cropWidth ?? 1,
        height: target.cropHeight ?? 1,
      },
    });
    return true;
  }, [activeSlide, selectedLayerId, updateLayer]);

  const applyCrop = useCallback((layerId?: string): boolean => {
    const targetId = layerId || cropBackupRef.current?.layerId || selectedLayerId;
    if (!targetId) return false;
    const target = activeSlide.layers.find((l) => l.id === targetId && l.type === 'image') as StudioImageLayer | undefined;
    if (!target || !target.cropRect?.active) return false;

    const backup = cropBackupRef.current && cropBackupRef.current.layerId === target.id ? cropBackupRef.current : null;
    const baseForFull = backup ? { ...target, ...backup.prevProps } : target;
    const fullBox = computeFullImageBoxFromCrop(baseForFull);
    const nextBox = computeCroppedBoxFromFullBox(fullBox, target.rotation || 0, target.cropRect);
    const isFull =
      target.cropRect.x <= 0.001 &&
      target.cropRect.y <= 0.001 &&
      target.cropRect.width >= 0.999 &&
      target.cropRect.height >= 0.999;

    if (backup) {
      commitHistorySnapshot(backup.slidesSnapshot, 'Recortar imagem');
    } else {
      commitHistorySnapshot(slidesRef.current, 'Recortar imagem');
    }

    updateLayer(target.id, {
      ...nextBox,
      cropX: target.cropRect.x,
      cropY: target.cropRect.y,
      cropWidth: target.cropRect.width,
      cropHeight: target.cropRect.height,
      aspectFit: isFull ? (backup?.prevProps.aspectFit || 'cover') : 'custom',
      cropRect: { ...target.cropRect, active: false },
    });
    cropBackupRef.current = null;
    return true;
  }, [activeSlide, selectedLayerId, commitHistorySnapshot, updateLayer]);

  const cancelCrop = useCallback((layerId?: string) => {
    const backup = cropBackupRef.current;
    const targetId = layerId || backup?.layerId || selectedLayerId;
    if (!targetId) return;
    if (backup && backup.layerId === targetId) {
      updateLayer(targetId, backup.prevProps);
      cropBackupRef.current = null;
      return;
    }
    const target = activeSlide.layers.find((l) => l.id === targetId && l.type === 'image') as StudioImageLayer | undefined;
    if (target?.cropRect?.active) {
      updateLayer(targetId, { cropRect: { ...target.cropRect, active: false } });
    }
  }, [activeSlide, selectedLayerId, updateLayer]);

  const resetCrop = useCallback((layerId?: string) => {
    const targetId = layerId || selectedLayerId;
    if (!targetId) return;
    const target = activeSlide.layers.find((l) => l.id === targetId && l.type === 'image') as StudioImageLayer | undefined;
    if (!target) return;
    const backup = cropBackupRef.current && cropBackupRef.current.layerId === target.id ? cropBackupRef.current : null;
    const baseForFull = backup ? { ...target, ...backup.prevProps } : target;
    const fullBox = computeFullImageBoxFromCrop(baseForFull);
    commitHistorySnapshot(backup ? backup.slidesSnapshot : slidesRef.current, 'Resetar recorte');
    updateLayer(target.id, {
      ...fullBox,
      cropX: 0,
      cropY: 0,
      cropWidth: 1,
      cropHeight: 1,
      aspectFit: 'cover',
      cropRect: { active: false, aspect: 'free', x: 0, y: 0, width: 1, height: 1 },
    });
    cropBackupRef.current = null;
  }, [activeSlide, selectedLayerId, commitHistorySnapshot, updateLayer]);

  const reorderLayers = useCallback((from: number, to: number) => {
    commitHistorySnapshot(slidesRef.current);
    const next = [...activeSlide.layers];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const contiguous = enforceContiguousFolders(next, activeSlide.folders || []);
    updateSlide(activeSlide.id, { layers: contiguous });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const createFolder = useCallback((name?: string, color = '#FFCC00') => {
    commitHistorySnapshot(slidesRef.current);
    const existing = activeSlide.folders || [];
    const newFolder: StudioLayerFolder = {
      id: `folder-${Date.now()}`,
      name: name || `Pasta ${existing.length + 1}`,
      color,
      collapsed: false,
      visible: true,
      locked: false,
    };
    updateSlide(activeSlide.id, { folders: [...existing, newFolder] });
    return newFolder.id;
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const updateFolder = useCallback((folderId: string, patch: Partial<StudioLayerFolder>) => {
    const existing = activeSlide.folders || [];
    updateSlide(activeSlide.id, {
      folders: existing.map((f) => (f.id === folderId ? { ...f, ...patch } : f)),
    });
    if (patch.visible === false || patch.locked === true) {
      const memberIds = new Set(
        activeSlide.layers.filter((l) => l.folderId === folderId).map((l) => l.id)
      );
      if (memberIds.size > 0) {
        setSelectedLayerIds((prev) => prev.filter((id) => !memberIds.has(id)));
      }
    }
  }, [activeSlide, updateSlide]);

  const insertTextSnippet = useCallback(
    (prefix: string, suffix = '', placeholder = '', linePrefix?: string) => {
      const targetId = editingTextLayerId || selectedLayerId;
      const targetLayer = activeSlide.layers.find((l) => l.id === targetId && l.type === 'text') as StudioTextLayer | undefined;
      if (!targetLayer) return;

      const el = textEditorRef.current;
      const currentText = targetLayer.text || '';
      const start = el ? el.selectionStart ?? currentText.length : currentText.length;
      const end = el ? el.selectionEnd ?? currentText.length : currentText.length;

      let nextText = currentText;
      let nextStart = start;
      let nextEnd = end;

      if (linePrefix) {
        const lineStart = currentText.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
        nextText = currentText.slice(0, lineStart) + linePrefix + currentText.slice(lineStart);
        nextStart = start + linePrefix.length;
        nextEnd = end + linePrefix.length;
      } else {
        const selected = currentText.slice(start, end);
        const middle = selected || placeholder;
        nextText = currentText.slice(0, start) + prefix + middle + suffix + currentText.slice(end);
        if (selected) {
          nextStart = start + prefix.length;
          nextEnd = nextStart + selected.length;
        } else {
          nextStart = start + prefix.length;
          nextEnd = nextStart + middle.length;
        }
      }

      updateLayer(targetLayer.id, { text: nextText });
      if (el) {
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(nextStart, nextEnd);
        });
      }
    },
    [activeSlide.layers, editingTextLayerId, selectedLayerId, updateLayer]
  );

  const createNewDrawingLayer = useCallback(() => {
    commitHistorySnapshot(slidesRef.current);
    const count = activeSlide.layers.filter((l) => l.type === 'drawing').length + 1;
    const newLayer: StudioDrawingLayer = {
      id: `drawing-${Date.now()}`,
      type: 'drawing',
      name: `Desenho ${count}`,
      strokes: [],
      visible: true,
      locked: false,
      opacity: 1,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      rotation: 0,
    };
    updateSlide(activeSlide.id, { layers: [...activeSlide.layers, newLayer] });
    setSelectedLayerId(newLayer.id);
  }, [activeSlide, updateSlide, commitHistorySnapshot, setSelectedLayerId]);

  const appendBrushStroke = useCallback(
    (stroke: StudioBrushStroke, targetLayerId?: string) => {
      commitHistorySnapshot(slidesRef.current);
      const existing =
        (targetLayerId
          ? activeSlide.layers.find((l) => l.id === targetLayerId && l.type === 'drawing' && !l.locked)
          : null) ||
        activeSlide.layers.find((l) => l.id === selectedLayerId && l.type === 'drawing' && !l.locked) ||
        [...activeSlide.layers].reverse().find((l) => l.type === 'drawing' && l.visible && !l.locked);

      if (existing && existing.type === 'drawing') {
        updateLayer(existing.id, { strokes: [...existing.strokes, stroke] } as Partial<StudioDrawingLayer>);
        setSelectedLayerId(existing.id);
      } else {
        const count = activeSlide.layers.filter((l) => l.type === 'drawing').length + 1;
        const newLayer: StudioDrawingLayer = {
          id: `drawing-${Date.now()}`,
          type: 'drawing',
          name: `Desenho ${count}`,
          strokes: [stroke],
          visible: true,
          locked: false,
          opacity: 1,
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          rotation: 0,
        };
        updateSlide(activeSlide.id, { layers: [...activeSlide.layers, newLayer] });
        setSelectedLayerId(newLayer.id);
      }
    },
    [activeSlide, selectedLayerId, updateLayer, updateSlide, commitHistorySnapshot, setSelectedLayerId]
  );

  const undoLastBrushStroke = useCallback(() => {
    const target =
      (selectedLayer?.type === 'drawing' ? selectedLayer : null) ||
      ([...activeSlide.layers].reverse().find((l) => l.type === 'drawing') as StudioDrawingLayer | undefined);
    if (!target || target.strokes.length === 0) return;
    commitHistorySnapshot(slidesRef.current);
    updateLayer(target.id, { strokes: target.strokes.slice(0, -1) } as Partial<StudioDrawingLayer>);
  }, [activeSlide.layers, selectedLayer, updateLayer, commitHistorySnapshot]);

  const clearDrawingLayer = useCallback(
    (layerId: string) => {
      commitHistorySnapshot(slidesRef.current);
      updateLayer(layerId, { strokes: [] } as Partial<StudioDrawingLayer>);
    },
    [updateLayer, commitHistorySnapshot]
  );

  const deleteFolder = useCallback((folderId: string, deleteLayers = false) => {
    commitHistorySnapshot(slidesRef.current);
    const nextFolders = (activeSlide.folders || []).filter((f) => f.id !== folderId);
    const nextLayers = deleteLayers
      ? activeSlide.layers.filter((l) => l.folderId !== folderId)
      : activeSlide.layers.map((l) => (l.folderId === folderId ? { ...l, folderId: null } : l));
    updateSlide(activeSlide.id, { folders: nextFolders, layers: nextLayers });
    if (deleteLayers) {
      const removedIds = new Set(activeSlide.layers.filter((l) => l.folderId === folderId).map((l) => l.id));
      setSelectedLayerIds((prev) => prev.filter((id) => !removedIds.has(id)));
    }
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const duplicateFolder = useCallback((folderId: string) => {
    const existing = activeSlide.folders || [];
    const srcFolder = existing.find((f) => f.id === folderId);
    if (!srcFolder) return;
    commitHistorySnapshot(slidesRef.current);
    const now = Date.now();
    const newFolder: StudioLayerFolder = {
      ...srcFolder,
      id: `folder-${now}`,
      name: `${srcFolder.name} (Cópia)`,
    };
    const members = activeSlide.layers.filter((l) => l.folderId === folderId);
    const copiedMembers = members.map((m, idx) => ({
      ...m,
      id: `${m.id}-fcopy-${now}-${idx}`,
      folderId: newFolder.id,
      x: Math.min(0.95, m.x + 0.03),
      y: Math.min(0.95, m.y + 0.03),
    })) as StudioLayer[];
    const nextFolders = [...existing, newFolder];
    const nextLayers = enforceContiguousFolders([...activeSlide.layers, ...copiedMembers], nextFolders);
    updateSlide(activeSlide.id, { folders: nextFolders, layers: nextLayers });
    if (copiedMembers.length > 0) setSelectedLayerIds(copiedMembers.map((c) => c.id));
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const moveLayerToFolder = useCallback((layerId: string, folderId: string | null) => {
    commitHistorySnapshot(slidesRef.current);
    const next = activeSlide.layers.map((l) => (l.id === layerId ? ({ ...l, folderId } as StudioLayer) : l));
    const contiguous = enforceContiguousFolders(next, activeSlide.folders || []);
    updateSlide(activeSlide.id, { layers: contiguous });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const moveLayerStep = useCallback((layerId: string, direction: 'up' | 'down') => {
    commitHistorySnapshot(slidesRef.current);
    const next = reorderSingleLayerStep(activeSlide.layers, activeSlide.folders || [], layerId, direction);
    updateSlide(activeSlide.id, { layers: next });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const reorderFolderBlock = useCallback((folderId: string, direction: 'up' | 'down') => {
    commitHistorySnapshot(slidesRef.current);
    const next = reorderContiguousFolderBlock(activeSlide.layers, activeSlide.folders || [], folderId, direction);
    updateSlide(activeSlide.id, { layers: next });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const groupSelectedLayers = useCallback(() => {
    if (selectedLayerIds.length < 2) return;
    commitHistorySnapshot(slidesRef.current);
    const existing = activeSlide.folders || [];
    const selectedSet = new Set(selectedLayerIds);
    const groupFolder: StudioLayerFolder = {
      id: `group-${Date.now()}`,
      name: `Grupo ${existing.filter((f) => f.isGroup).length + 1}`,
      color: '#00D4FF',
      collapsed: false,
      visible: true,
      locked: false,
      isGroup: true,
    };
    const nextFolders = [...existing, groupFolder];
    const tagged = activeSlide.layers.map((l) => (selectedSet.has(l.id) ? ({ ...l, folderId: groupFolder.id } as StudioLayer) : l));
    const contiguous = enforceContiguousFolders(tagged, nextFolders);
    updateSlide(activeSlide.id, { folders: nextFolders, layers: contiguous });
  }, [activeSlide, selectedLayerIds, updateSlide, commitHistorySnapshot]);

  const ungroupSelectedLayers = useCallback(() => {
    if (selectedLayerIds.length === 0) return;
    const selectedSet = new Set(selectedLayerIds);
    const folderIdsToRemove = new Set(
      activeSlide.layers.filter((l) => selectedSet.has(l.id) && l.folderId).map((l) => l.folderId!)
    );
    if (folderIdsToRemove.size === 0) return;
    commitHistorySnapshot(slidesRef.current);
    const nextFolders = (activeSlide.folders || []).filter((f) => !folderIdsToRemove.has(f.id));
    const nextLayers = activeSlide.layers.map((l) =>
      l.folderId && folderIdsToRemove.has(l.folderId) ? ({ ...l, folderId: null } as StudioLayer) : l
    );
    updateSlide(activeSlide.id, { folders: nextFolders, layers: nextLayers });
  }, [activeSlide, selectedLayerIds, updateSlide, commitHistorySnapshot]);

  const fitImageIntoShape = useCallback((shapeId: string, imageLayerId: string) => {
    const shape = activeSlide.layers.find((l) => l.id === shapeId && l.type === 'shape') as StudioShapeLayer | undefined;
    const img = activeSlide.layers.find((l) => l.id === imageLayerId && l.type === 'image') as StudioImageLayer | undefined;
    if (!shape || !img) return;
    commitHistorySnapshot(slidesRef.current);
    const nextLayers = activeSlide.layers
      .filter((l) => l.id !== img.id)
      .map((l) =>
        l.id === shape.id
          ? ({
              ...l,
              frameClip: {
                src: img.src,
                resolvedUrl: img.resolvedUrl || img.fallbackUrl || img.src,
                zoom: 1,
                panX: 0,
                panY: 0,
              },
            } as StudioShapeLayer)
          : l
      );
    updateSlide(activeSlide.id, { layers: nextLayers });
    setSelectedLayerId(shape.id);
  }, [activeSlide, updateSlide, commitHistorySnapshot, setSelectedLayerId]);

  const fitTextIntoShape = useCallback((shapeId: string, textLayerId?: string): string | null => {
    const shape = activeSlide.layers.find((l) => l.id === shapeId && l.type === 'shape') as StudioShapeLayer | undefined;
    if (!shape) return null;
    commitHistorySnapshot(slidesRef.current);
    const padX = Math.max(0.015, Math.min(0.05, shape.width * 0.08));
    const padY = Math.max(0.015, Math.min(0.05, shape.height * 0.1));
    const innerX = shape.x + padX;
    const innerY = shape.y + padY;
    const innerW = Math.max(0.04, shape.width - padX * 2);
    const innerH = Math.max(0.04, shape.height - padY * 2);

    const fillHex = (shape.fillColor || '').replace('#', '');
    let isLightCard = shape.shapeType === 'whiteboard-card' || (shape.shapeType === 'board' && shape.boardVariant !== 'blackboard');
    if (!isLightCard && /^[0-9a-f]{6}$/i.test(fillHex)) {
      const r = parseInt(fillHex.slice(0, 2), 16);
      const g = parseInt(fillHex.slice(2, 4), 16);
      const b = parseInt(fillHex.slice(4, 6), 16);
      isLightCard = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
    }

    const existingText = textLayerId
      ? (activeSlide.layers.find((l) => l.id === textLayerId && l.type === 'text') as StudioTextLayer | undefined)
      : undefined;

    if (existingText) {
      const updatedText: StudioTextLayer = {
        ...existingText,
        x: innerX,
        y: innerY,
        width: innerW,
        height: innerH,
        rotation: shape.rotation || 0,
        containerShapeId: shape.id,
        color:
          isLightCard && (!existingText.color || existingText.color.toUpperCase() === '#FFFFFF')
            ? '#0F172A'
            : existingText.color,
      };
      const withoutText = activeSlide.layers.filter((l) => l.id !== existingText.id);
      const nextLayers: StudioLayer[] = [];
      for (const l of withoutText) {
        if (l.id === shape.id) {
          nextLayers.push({ ...shape, attachedTextId: updatedText.id } as StudioShapeLayer);
          nextLayers.push(updatedText);
        } else {
          nextLayers.push(l);
        }
      }
      updateSlide(activeSlide.id, { layers: nextLayers });
      setSelectedLayerId(updatedText.id);
      return updatedText.id;
    }

    const newTextId = `text-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newText: StudioTextLayer = {
      id: newTextId,
      type: 'text',
      name: `Texto • ${shape.name}`,
      text: 'Explicação rápida...',
      fontFamily: tokens?.fontBody || "'Inter', sans-serif",
      fontSize: 32,
      color: isLightCard ? '#0F172A' : '#FFFFFF',
      align: 'left',
      bold: false,
      italic: false,
      lineHeight: 1.28,
      letterSpacing: 0,
      textKind: 'body',
      visible: true,
      locked: false,
      opacity: 1,
      x: innerX,
      y: innerY,
      width: innerW,
      height: innerH,
      rotation: shape.rotation || 0,
      containerShapeId: shape.id,
    };
    const nextLayers: StudioLayer[] = [];
    for (const l of activeSlide.layers) {
      if (l.id === shape.id) {
        nextLayers.push({ ...shape, attachedTextId: newTextId } as StudioShapeLayer);
        nextLayers.push(newText);
      } else {
        nextLayers.push(l);
      }
    }
    updateSlide(activeSlide.id, { layers: nextLayers });
    setSelectedLayerId(newTextId);
    return newTextId;
  }, [activeSlide, tokens, updateSlide, commitHistorySnapshot, setSelectedLayerId]);

  const unfitFromShape = useCallback((shapeId: string, kind: 'image' | 'text' | 'all') => {
    const shape = activeSlide.layers.find((l) => l.id === shapeId && l.type === 'shape') as StudioShapeLayer | undefined;
    if (!shape) return;
    commitHistorySnapshot(slidesRef.current);
    let nextLayers = [...activeSlide.layers];
    const shapePatch: Partial<StudioShapeLayer> = {};

    if ((kind === 'image' || kind === 'all') && shape.frameClip?.src) {
      const extractedImg: StudioImageLayer = {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'image',
        name: `Foto • ${shape.name}`,
        src: shape.frameClip.src,
        resolvedUrl: shape.frameClip.resolvedUrl || shape.frameClip.src,
        zoom: 1,
        cropX: 0,
        cropY: 0,
        cropWidth: 1,
        cropHeight: 1,
        aspectFit: 'cover',
        visible: true,
        locked: false,
        opacity: shape.opacity ?? 1,
        x: Math.min(0.85, shape.x + 0.03),
        y: Math.min(0.85, shape.y + 0.03),
        width: shape.width,
        height: shape.height,
        rotation: shape.rotation || 0,
      };
      shapePatch.frameClip = undefined;
      const idx = nextLayers.findIndex((l) => l.id === shape.id);
      nextLayers.splice(idx + 1, 0, extractedImg);
    }

    if ((kind === 'text' || kind === 'all') && shape.attachedTextId) {
      const targetTextId = shape.attachedTextId;
      shapePatch.attachedTextId = undefined;
      nextLayers = nextLayers.map((l) =>
        l.id === targetTextId && l.type === 'text'
          ? ({ ...l, containerShapeId: undefined } as StudioTextLayer)
          : l
      );
    }

    nextLayers = nextLayers.map((l) =>
      l.id === shape.id ? ({ ...l, ...shapePatch } as StudioShapeLayer) : l
    );
    updateSlide(activeSlide.id, { layers: nextLayers });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const mergeSelectedLayers = useCallback(() => {
    if (selectedLayerIds.length < 2 || typeof document === 'undefined') return;
    const selectedSet = new Set(selectedLayerIds);
    const targetLayers = activeSlide.layers.filter((l) => selectedSet.has(l.id) && l.visible);
    if (targetLayers.length < 2) return;

    const dims = resolveCanvasDimensions(aspectRatio, formatMeta);
    const canvasW = dims.editWidth;
    const canvasH = dims.editHeight;
    const offscreen = document.createElement('canvas');
    offscreen.width = canvasW;
    offscreen.height = canvasH;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return;

    const syntheticSlide: StudioSlide = {
      ...activeSlide,
      backgroundColor: 'transparent',
      backgroundGradient: undefined,
      backgroundImageUrl: undefined,
      layers: targetLayers,
    };
    renderSlideToCanvas(ctx, syntheticSlide, canvasW, canvasH, tokens, {
      bypassPhotoFilters: true,
      skipBrandBadge: true,
    });

    const minX = Math.max(0, Math.min(...targetLayers.map((l) => l.x)));
    const minY = Math.max(0, Math.min(...targetLayers.map((l) => l.y)));
    const maxX = Math.min(1, Math.max(...targetLayers.map((l) => l.x + l.width)));
    const maxY = Math.min(1, Math.max(...targetLayers.map((l) => l.y + l.height)));

    const padPx = 12;
    const sx = Math.max(0, Math.floor(minX * canvasW) - padPx);
    const sy = Math.max(0, Math.floor(minY * canvasH) - padPx);
    const ex = Math.min(canvasW, Math.ceil(maxX * canvasW) + padPx);
    const ey = Math.min(canvasH, Math.ceil(maxY * canvasH) + padPx);
    const sw = Math.max(16, ex - sx);
    const sh = Math.max(16, ey - sy);

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const cropCtx = cropCanvas.getContext('2d');
    if (!cropCtx) return;
    cropCtx.drawImage(offscreen, sx, sy, sw, sh, 0, 0, sw, sh);
    const dataUrl = cropCanvas.toDataURL('image/png');

    commitHistorySnapshot(slidesRef.current);
    const mergedId = `merged-${Date.now()}`;
    const mergedLayer: StudioImageLayer = {
      id: mergedId,
      type: 'image',
      name: `Mesclado (${targetLayers.length})`,
      src: dataUrl,
      resolvedUrl: dataUrl,
      zoom: 1,
      cropX: 0,
      cropY: 0,
      cropWidth: 1,
      cropHeight: 1,
      aspectFit: 'contain',
      visible: true,
      locked: false,
      opacity: 1,
      x: sx / canvasW,
      y: sy / canvasH,
      width: sw / canvasW,
      height: sh / canvasH,
      rotation: 0,
    };

    const insertIdx = activeSlide.layers.reduce((acc, l, idx) => (selectedSet.has(l.id) ? idx : acc), 0);
    const nextLayers: StudioLayer[] = [];
    activeSlide.layers.forEach((l, idx) => {
      if (!selectedSet.has(l.id)) nextLayers.push(l);
      if (idx === insertIdx) nextLayers.push(mergedLayer);
    });
    updateSlide(activeSlide.id, { layers: nextLayers });
    setSelectedLayerId(mergedId);
  }, [activeSlide, selectedLayerIds, aspectRatio, formatMeta, tokens, updateSlide, commitHistorySnapshot, setSelectedLayerId]);

  const duplicateLayerWithMaskOnTop = useCallback((id: string) => {
    const target = activeSlide.layers.find((l) => l.id === id);
    if (!target) return;
    commitHistorySnapshot(slidesRef.current);
    const copy: StudioLayer = { ...target, id: `${target.id}-mask-top-${Date.now()}`, name: `${target.name} (Máscara Topo)`, filters: { ...(target.filters || { brightness: 100, contrast: 100, saturation: 100, blur: 0, grayscale: 0, sepia: 0, overlayDark: 0, temperature: 0, vignette: 0 }), targetMaskAreaOnly: true, isCutoutMask: true } };
    updateSlide(activeSlide.id, { layers: [...activeSlide.layers, copy] });
    setSelectedLayerId(copy.id);
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const duplicateLayer = useCallback((layerId: string) => {
    const target = activeSlide.layers.find((l) => l.id === layerId);
    if (!target) return;
    commitHistorySnapshot(slidesRef.current);
    const copy: StudioLayer = {
      ...structuredClone(target),
      id: `${target.type}-${Date.now()}`,
      name: `${target.name} (Cópia)`,
      x: Math.min(0.85, target.x + 0.04),
      y: Math.min(0.85, target.y + 0.04),
    };
    updateSlide(activeSlide.id, { layers: [...activeSlide.layers, copy] });
    setSelectedLayerId(copy.id);
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const bringLayerForward = useCallback((layerId: string) => {
    const idx = activeSlide.layers.findIndex((l) => l.id === layerId);
    if (idx === -1 || idx === activeSlide.layers.length - 1) return;
    commitHistorySnapshot(slidesRef.current);
    const next = [...activeSlide.layers];
    const [moved] = next.splice(idx, 1);
    next.push(moved);
    updateSlide(activeSlide.id, { layers: next });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const sendLayerBackward = useCallback((layerId: string) => {
    const idx = activeSlide.layers.findIndex((l) => l.id === layerId);
    if (idx <= 0) return;
    commitHistorySnapshot(slidesRef.current);
    const next = [...activeSlide.layers];
    const [moved] = next.splice(idx, 1);
    next.unshift(moved);
    updateSlide(activeSlide.id, { layers: next });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const centerLayerOnStage = useCallback((layerId: string) => {
    const target = activeSlide.layers.find((l) => l.id === layerId);
    if (!target) return;
    commitHistorySnapshot(slidesRef.current);
    updateSlide(activeSlide.id, {
      layers: activeSlide.layers.map((l) =>
        l.id === layerId
          ? { ...l, x: Math.max(0, (1 - l.width) / 2), y: Math.max(0, (1 - l.height) / 2) }
          : l
      ),
    });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const moveLayerToSlide = useCallback((layerId: string, targetSlideId: string | 'new') => {
    const currentSlides = slidesRef.current;
    const sourceSlide = currentSlides.find((s) => s.id === activeSlide.id);
    if (!sourceSlide) return null;
    const layer = sourceSlide.layers.find((l) => l.id === layerId);
    if (!layer || targetSlideId === sourceSlide.id) return null;

    const cloned = structuredClone(layer);
    const isOutOfBounds =
      cloned.x + cloned.width <= 0 ||
      cloned.x >= 1 ||
      cloned.y + cloned.height <= 0 ||
      cloned.y >= 1;
    const movedLayer: StudioLayer = {
      ...cloned,
      folderId: null,
      ...(isOutOfBounds
        ? {
            x: Math.max(0, (1 - cloned.width) / 2),
            y: Math.max(0, (1 - cloned.height) / 2),
          }
        : {}),
    };

    if (targetSlideId === 'new') {
      if (resolvedFormat.maxSlides !== null && currentSlides.length >= resolvedFormat.maxSlides) {
        return null;
      }
      const targetIndex = currentSlides.length;
      const slideTitle =
        aspectRatio === 'panfleto'
          ? targetIndex === 0
            ? 'Frente'
            : targetIndex === 1
              ? 'Verso'
              : `Tela ${targetIndex + 1}`
          : `Tela ${targetIndex + 1}`;
      const newSlide: StudioSlide = {
        ...createDefaultSlide(`slide-${crypto.randomUUID()}`, aspectRatio, tokens),
        formatMeta,
        title: slideTitle,
      };
      newSlide.layers = [...newSlide.layers, movedLayer];

      commitHistorySnapshot(currentSlides, `Mover "${layer.name}" para ${slideTitle}`);
      setSlides((prev) => [
        ...prev.map((s) =>
          s.id === sourceSlide.id ? { ...s, layers: s.layers.filter((l) => l.id !== layerId) } : s
        ),
        newSlide,
      ]);
      setSelectedLayerIds((prev) => prev.filter((id) => id !== layerId));
      if (editingTextLayerId === layerId) setEditingTextLayerId(null);
      return { targetSlideId: newSlide.id, targetTitle: slideTitle, targetIndex, layerName: layer.name };
    }

    const targetIndex = currentSlides.findIndex((s) => s.id === targetSlideId);
    if (targetIndex < 0) return null;
    const targetSlide = currentSlides[targetIndex];
    const targetTitle =
      aspectRatio === 'panfleto'
        ? targetIndex === 0
          ? 'Frente'
          : targetIndex === 1
            ? 'Verso'
            : `Tela ${targetIndex + 1}`
        : `Tela ${targetIndex + 1}`;

    commitHistorySnapshot(currentSlides, `Mover "${layer.name}" para ${targetTitle}`);
    setSlides((prev) =>
      prev.map((s) => {
        if (s.id === sourceSlide.id) {
          return { ...s, layers: s.layers.filter((l) => l.id !== layerId) };
        }
        if (s.id === targetSlide.id) {
          return { ...s, layers: [...s.layers, movedLayer] };
        }
        return s;
      })
    );
    setSelectedLayerIds((prev) => prev.filter((id) => id !== layerId));
    if (editingTextLayerId === layerId) setEditingTextLayerId(null);
    return { targetSlideId: targetSlide.id, targetTitle, targetIndex, layerName: layer.name };
  }, [
    activeSlide.id,
    aspectRatio,
    commitHistorySnapshot,
    editingTextLayerId,
    formatMeta,
    resolvedFormat.maxSlides,
    tokens,
  ]);

  const toggleLayerLock = useCallback((layerId: string) => {
    const target = activeSlide.layers.find((l) => l.id === layerId);
    if (!target) return;
    commitHistorySnapshot(slidesRef.current);
    updateSlide(activeSlide.id, {
      layers: activeSlide.layers.map((l) =>
        l.id === layerId ? { ...l, locked: !l.locked } : l
      ),
    });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const resetLayerTransform = useCallback((layerId: string) => {
    commitHistorySnapshot(slidesRef.current);
    updateSlide(activeSlide.id, {
      layers: activeSlide.layers.map((l) => {
        if (l.id !== layerId) return l;
        if (l.type === 'image') {
          return {
            ...l,
            rotation: 0,
            x: 0.25,
            y: 0.25,
            width: 0.5,
            height: 0.5,
            cropX: 0,
            cropY: 0,
            cropWidth: 1,
            cropHeight: 1,
            aspectFit: 'cover',
            cropRect: undefined,
          };
        }
        return { ...l, rotation: 0, x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
      }),
    });
  }, [activeSlide, updateSlide, commitHistorySnapshot]);

  const fillEventPlaceholders = useCallback((replacements: Record<string, string>) => {
    setSlides((prev) => prev.map((slide) => ({ ...slide, layers: slide.layers.map((layer) => { if (layer.type !== 'text') return layer; let txt = (layer as StudioTextLayer).text; for (const [k, v] of Object.entries(replacements)) { if (v) txt = txt.split(`{${k}}`).join(v); } return { ...layer, text: txt } as StudioTextLayer; }) })));
  }, []);

  const clearHistoryAndAssets = useCallback(() => {
    setHistoryPast([]);
    setHistoryFuture([]);
    gestureSnapshotRef.current = null;
    assetRegistryRef.current.clear();
  }, []);

  const loadDraft = useCallback((draft: StudioDraft) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    lastLoadedDraftRef.current = draft;

    clearStudioRenderCache();
    clearHistoryAndAssets();
    setViewportZoom(1);
    setViewportPan({ x: 0, y: 0 });
    setSelectedLayerId(null);

    const slug = orgSlug || tokens.themeId;
    const local = rehydrateDraft(draft);
    const edType = resolveStudioEditorType({
      editorMode: local.editorType,
      aspectRatio: local.aspectRatio,
      slides: local.slides,
    });
    const nextDraftId = local.draftId || local.id || `draft-slot-${local.slotIndex}`;
    const sk = buildCompositeStudioKey({
      scopeId: scopeKey,
      editorType: edType,
      projectId: nextDraftId,
    });

    const norm = normalizeHydratedSlides(
      local.slides,
      () => createDefaultSlide(`slide-${crypto.randomUUID()}`, local.aspectRatio, tokens)
    );

    setIsHydrating(true);
    setHydrationError(null);
    setActiveProjectId(null);
    setActiveProjectType(null);
    setActiveEditorType(edType);
    setActiveDraftId(nextDraftId);
    setDraftTitleState(local.title || buildDefaultDraftTitle(edType));
    setIsCustomTitle(Boolean(local.isCustomTitle));
    setDraftStatus(local.draftStatus === 'published' ? 'published' : 'draft');
    setSlides(norm.slides);
    setAspectRatio(local.aspectRatio);
    setFormatMetaState(
      norm.slides[0]?.formatMeta || {
        orientation: getDefaultOrientationForAspect(local.aspectRatio, false),
      }
    );
    setActiveDraftSlot(local.slotIndex);
    setActiveSlideId(norm.activeSlideId);
    setStage('editor');

    const loadSeq = ++loadSeqRef.current;
    adapter.drafts.rehydrate(draft, slug, organizationId || undefined).then((res) => {
      if (controller.signal.aborted || loadSeq !== loadSeqRef.current) return;
      if (res?.ok && res.draft) {
        const reNorm = normalizeHydratedSlides(
          res.draft.slides,
          () => createDefaultSlide(`slide-${crypto.randomUUID()}`, local.aspectRatio, tokens),
          norm.activeSlideId
        );
        setSlides(reNorm.slides);
        setActiveSlideId(reNorm.activeSlideId);
      }
      setHydratedKey(sk);
      setIsHydrating(false);
    }).catch(() => {
      if (controller.signal.aborted || loadSeq !== loadSeqRef.current) return;
      if (norm.slides.length > 0) {
        setHydratedKey(sk);
      } else {
        setHydrationError('Não foi possível carregar este rascunho.');
      }
      setIsHydrating(false);
    });
  }, [orgSlug, organizationId, tokens, scopeKey, clearHistoryAndAssets, adapter, setSelectedLayerId]);

  const retryHydration = useCallback(() => {
    if (lastLoadedDraftRef.current) {
      loadDraft(lastLoadedDraftRef.current);
    }
  }, [loadDraft]);

  const loadTemplate = useCallback((tpl: StudioTemplate) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;

    clearStudioRenderCache();
    clearHistoryAndAssets();
    setViewportZoom(1);
    setViewportPan({ x: 0, y: 0 });
    setSelectedLayerId(null);

    const edType = resolveStudioEditorType({
      aspectRatio: tpl.aspectRatio,
      slides: tpl.slides,
    });
    const nextDraftId = generateStudioDraftId();
    const sk = buildCompositeStudioKey({
      scopeId: scopeKey,
      editorType: edType,
      projectId: nextDraftId,
    });
    const norm = normalizeHydratedSlides(
      tpl.slides,
      () => createDefaultSlide(`slide-${crypto.randomUUID()}`, tpl.aspectRatio, tokens)
    );

    setIsHydrating(true);
    setHydrationError(null);
    setActiveProjectId(null);
    setActiveProjectType(null);
    setActiveEditorType(edType);
    setActiveDraftId(nextDraftId);
    setDraftTitleState(tpl.title || buildDefaultDraftTitle(edType));
    setIsCustomTitle(Boolean(tpl.title));
    setDraftStatus('draft');
    setSlides(norm.slides);
    setAspectRatio(tpl.aspectRatio);
    setFormatMetaState(
      norm.slides[0]?.formatMeta || {
        orientation: getDefaultOrientationForAspect(tpl.aspectRatio, false),
      }
    );
    setActiveDraftSlot(null);
    setActiveSlideId(norm.activeSlideId);
    setStage('editor');

    const slug = orgSlug || tokens.themeId;
    const loadSeqTpl = ++loadSeqRef.current;
    adapter.drafts.rehydrate(
      { id: nextDraftId, draftId: nextDraftId, slotIndex: 1, title: tpl.title, aspectRatio: tpl.aspectRatio, updatedAt: '', slides: norm.slides },
      slug,
      organizationId || undefined
    ).then((r) => {
      if (controller.signal.aborted || loadSeqTpl !== loadSeqRef.current) return;
      if (r?.ok && r.draft) {
        const reNorm = normalizeHydratedSlides(
          r.draft.slides,
          () => createDefaultSlide(`slide-${crypto.randomUUID()}`, tpl.aspectRatio, tokens),
          norm.activeSlideId
        );
        setSlides(reNorm.slides);
        setActiveSlideId(reNorm.activeSlideId);
      }
      setHydratedKey(sk);
      setIsHydrating(false);
    }).catch(() => {
      if (controller.signal.aborted || loadSeqTpl !== loadSeqRef.current) return;
      setHydratedKey(sk);
      setIsHydrating(false);
    });
  }, [orgSlug, organizationId, tokens, scopeKey, clearHistoryAndAssets, adapter, setSelectedLayerId]);

  const saveCurrentToDraftSlot = useCallback((slot: number, title?: string) => {
    const existing =
      (activeDraftId ? drafts.find((d) => d.draftId === activeDraftId || d.id === activeDraftId) : undefined) ||
      drafts.find((d) => d.slotIndex === slot);
    const nextDraftId = activeDraftId || existing?.draftId || existing?.id || generateStudioDraftId();
    const effectiveTitle = (title || draftTitle || existing?.title || buildDefaultDraftTitle(activeEditorType)).trim();
    const newDraft: StudioDraft = {
      id: nextDraftId,
      draftId: nextDraftId,
      slotIndex: slot,
      editorType: activeEditorType,
      title: effectiveTitle,
      isCustomTitle: Boolean(title) || isCustomTitle,
      draftStatus,
      aspectRatio,
      updatedAt: new Date().toISOString(),
      slides,
      scope,
      scopeKey,
      storageKey: `${scopeKey}:${activeEditorType}:${nextDraftId}`,
    };
    void saveDraftToIdb(newDraft, scopeKey, userId);
    const slug = orgSlug || tokens.themeId;
    adapter.drafts
      .save({
        slotIndex: slot,
        orgSlug: scope === 'personal' ? 'personal' : slug,
        scope,
        scopeKey,
        draft: newDraft,
      })
      .then((r) => setEdgeSyncStatus(r.ok ? 'online' : 'offline'))
      .catch(() => setEdgeSyncStatus('offline'));
    setDrafts((prev) => {
      const filtered = prev.filter((d) =>
        nextDraftId ? d.draftId !== nextDraftId && d.id !== nextDraftId : d.slotIndex !== slot
      );
      return [newDraft, ...filtered].sort(
        (a, b) => (Date.parse(b.updatedAt || '0') || 0) - (Date.parse(a.updatedAt || '0') || 0)
      );
    });
    setActiveDraftId(nextDraftId);
    setActiveDraftSlot(slot);
    if (title) {
      setDraftTitleState(effectiveTitle);
      setIsCustomTitle(true);
    }
    setLastSavedAt(new Date().toISOString());
  }, [aspectRatio, slides, orgSlug, tokens.themeId, scope, scopeKey, userId, drafts, adapter, activeDraftId, draftTitle, activeEditorType, isCustomTitle, draftStatus]);

  const renameDraft = useCallback(async (
    target: { draftId?: string; slotIndex?: number },
    nextTitle: string
  ): Promise<boolean> => {
    const clean = nextTitle.trim().slice(0, 120);
    if (!clean) return false;
    const slug = orgSlug || tokens.themeId;
    setDrafts((prev) =>
      prev.map((d) => {
        const match =
          (target.draftId && (d.dbId === target.draftId || d.draftId === target.draftId || d.id === target.draftId)) ||
          (target.slotIndex && d.slotIndex === target.slotIndex);
        if (!match) return d;
        const updated: StudioDraft = { ...d, title: clean, isCustomTitle: true, updatedAt: new Date().toISOString() };
        void saveDraftToIdb(updated, scopeKey, userId);
        return updated;
      })
    );
    if (
      (target.draftId && (activeDraftId === target.draftId)) ||
      (target.slotIndex && activeDraftSlot === target.slotIndex)
    ) {
      setDraftTitleState(clean);
      setIsCustomTitle(true);
    }
    if (adapter.drafts.rename) {
      const res = await adapter.drafts.rename({
        draftId: target.draftId,
        slotIndex: target.slotIndex,
        title: clean,
        scope,
        orgSlug: scope === 'personal' ? 'personal' : slug,
      }).catch(() => ({ ok: false }));
      return Boolean(res.ok);
    }
    return true;
  }, [orgSlug, tokens.themeId, scope, scopeKey, userId, activeDraftId, activeDraftSlot, adapter]);

  const deleteDraftSlot = useCallback((
    slot: number,
    target?: { draftId?: string; dbId?: string; storageKey?: string }
  ) => {
    const targetDraftId = target?.draftId;
    void deleteDraftFromIdb(targetDraftId || slot, scopeKey, userId, undefined, target?.storageKey);
    const slug = orgSlug || tokens.themeId;
    adapter.drafts
      .remove({
        slotIndex: slot,
        draftId: target?.dbId || targetDraftId,
        orgSlug: scope === 'personal' ? 'personal' : slug,
        scope,
      })
      .catch(() => {});
    setDrafts((prev) =>
      prev.filter((d) => {
        if (target?.dbId && d.dbId === target.dbId) return false;
        if (targetDraftId && (d.draftId === targetDraftId || d.id === targetDraftId)) return false;
        if (!targetDraftId && !target?.dbId && d.slotIndex === slot) return false;
        return true;
      })
    );
    if ((targetDraftId && activeDraftId === targetDraftId) || (!targetDraftId && activeDraftSlot === slot)) {
      setActiveDraftSlot(null);
      setActiveDraftId(null);
    }
  }, [activeDraftId, activeDraftSlot, orgSlug, tokens.themeId, scope, scopeKey, userId, adapter]);

  const duplicateDraft = useCallback(async (source: StudioDraft): Promise<void> => {
    const nextDraftId = generateStudioDraftId();
    const maxSlot = drafts.reduce((max, d) => Math.max(max, Number(d.slotIndex) || 0), 0);
    const nextSlot = maxSlot + 1;
    const editorType = source.editorType || activeEditorType;
    const nowIso = new Date().toISOString();
    const copyDraft: StudioDraft = {
      ...source,
      id: nextDraftId,
      draftId: nextDraftId,
      dbId: undefined,
      slotIndex: nextSlot,
      title: `${source.title || 'Rascunho'} (Cópia)`.slice(0, 120),
      isCustomTitle: true,
      updatedAt: nowIso,
      deletedAt: null,
      deletedBy: null,
      storageKey: `${scopeKey}:${editorType}:${nextDraftId}`,
    };
    void saveDraftToIdb(copyDraft, scopeKey, userId);
    setDrafts((prev) => [copyDraft, ...prev]);
    const slug = orgSlug || tokens.themeId;
    await adapter.drafts
      .save({
        slotIndex: nextSlot,
        orgSlug: scope === 'personal' ? 'personal' : slug,
        scope,
        scopeKey,
        draft: copyDraft,
      })
      .catch(() => {});
  }, [drafts, activeEditorType, scopeKey, userId, orgSlug, tokens.themeId, scope, adapter]);

  const moveDraftToTrash = useCallback(async (target: StudioDraft): Promise<boolean> => {
    const targetDraftId = target.dbId || target.draftId || target.id;
    void deleteDraftFromIdb(target.draftId || target.id || target.slotIndex, scopeKey, userId, undefined, target.storageKey);
    const slug = orgSlug || tokens.themeId;
    let ok = true;
    if (adapter.drafts.moveToTrash) {
      const res = await adapter.drafts
        .moveToTrash({
          draftId: targetDraftId,
          slotIndex: target.slotIndex,
          orgSlug: scope === 'personal' ? 'personal' : slug,
          scope,
        })
        .catch(() => ({ ok: false }));
      ok = Boolean(res.ok);
    }
    if (ok) {
      setDrafts((prev) =>
        prev.filter((d) => {
          if (target.dbId && d.dbId === target.dbId) return false;
          if (target.draftId && (d.draftId === target.draftId || d.id === target.draftId)) return false;
          return d.id !== target.id;
        })
      );
      if (activeDraftId && (activeDraftId === target.draftId || activeDraftId === target.id)) {
        setActiveDraftId(null);
        setActiveDraftSlot(null);
      }
    }
    return ok;
  }, [scopeKey, userId, orgSlug, tokens.themeId, scope, adapter, activeDraftId]);

  const restoreDraftFromTrash = useCallback(async (target: StudioDraft): Promise<boolean> => {
    const targetDraftId = target.dbId || target.draftId || target.id;
    const slug = orgSlug || tokens.themeId;
    if (!adapter.drafts.restore || !targetDraftId) return false;
    const res = await adapter.drafts
      .restore({
        draftId: targetDraftId,
        orgSlug: scope === 'personal' ? 'personal' : slug,
        scope,
      })
      .catch(() => ({ ok: false }));
    if (res.ok) {
      const restored: StudioDraft = {
        ...target,
        deletedAt: null,
        deletedBy: null,
        updatedAt: new Date().toISOString(),
      };
      void saveDraftToIdb(restored, scopeKey, userId);
      setDrafts((prev) => [restored, ...prev.filter((d) => d.id !== restored.id && d.draftId !== restored.draftId)]);
    }
    return Boolean(res.ok);
  }, [orgSlug, tokens.themeId, scope, scopeKey, userId, adapter]);

  // Auto-save gerenciado por useStudioAutoSave (em StudioWorkspaceView) — bloco removido para evitar duplicação

  const resetToBlank = useCallback((aspect: AspectRatioKey, projectTypeOverride?: StudioProjectType | null) => {
    loadAbortRef.current?.abort();
    clearStudioRenderCache();
    clearHistoryAndAssets();
    setViewportZoom(1);
    setViewportPan({ x: 0, y: 0 });
    const nextMeta: StudioCanvasFormatMeta = {
      orientation: getDefaultOrientationForAspect(aspect, false),
    };
    const isGraphicAspect = ['a4', 'a3', 'panfleto', 'custom'].includes(aspect);
    const nextProjectType = projectTypeOverride ?? (isGraphicAspect ? 'poster' : null);
    const edType = resolveStudioEditorType({
      aspectRatio: aspect,
      projectType: nextProjectType,
    });
    const nextDraftId = generateStudioDraftId();
    const sk = buildCompositeStudioKey({
      scopeId: scopeKey,
      editorType: edType,
      projectId: nextDraftId,
    });

    setIsHydrating(false);
    setHydrationError(null);
    setHydratedKey(sk);
    setActiveProjectId(null);
    setActiveProjectType(nextProjectType);
    setActiveEditorType(edType);
    setActiveDraftId(nextDraftId);
    setDraftTitleState(buildDefaultDraftTitle(edType));
    setIsCustomTitle(false);
    setDraftStatus('draft');
    setAspectRatio(aspect);
    setFormatMetaState(nextMeta);
    const blank = {
      ...createBlankSlide(`slide-${crypto.randomUUID()}`, aspect, tokens.bgApp || '#07090e'),
      formatMeta: nextMeta,
    };
    setSlides([blank]);
    setActiveSlideId(blank.id);
    setSelectedLayerId(null);
    setActiveDraftSlot(null);
    setStage('editor');
  }, [tokens, scopeKey, clearHistoryAndAssets, setSelectedLayerId]);

  const loadProjectCanvas = useCallback(
    (projectSlides: StudioSlide[], aspect: AspectRatioKey, projectType?: StudioProjectType | null) => {
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;
      clearStudioRenderCache();
      clearHistoryAndAssets();
      setViewportZoom(1);
      setViewportPan({ x: 0, y: 0 });
      const firstMeta = projectSlides[0]?.formatMeta;
      const edType = resolveStudioEditorType({
        aspectRatio: aspect,
        projectType,
        slides: projectSlides,
      });
      const norm = normalizeHydratedSlides(
        projectSlides,
        () => createDefaultSlide(`slide-${crypto.randomUUID()}`, aspect, tokens)
      );
      setIsHydrating(false);
      setHydrationError(null);
      setActiveProjectType(projectType ?? null);
      setActiveEditorType(edType);
      setAspectRatio(aspect);
      setFormatMetaState(
        firstMeta || { orientation: getDefaultOrientationForAspect(aspect, false) }
      );
      setSlides(norm.slides);
      setActiveSlideId(norm.activeSlideId);
      setSelectedLayerId(null);
      setActiveDraftSlot(null);
      setStage('editor');

      const hasVaultAssets = norm.slides.some((s) =>
        s.layers.some(
          (l) =>
            l.type === 'image' &&
            (Boolean((l as StudioImageLayer).vaultRelativePath && !(l as StudioImageLayer).vaultRelativePath?.startsWith('http')) ||
              (Array.isArray((l as StudioImageLayer).masks) &&
                (l as StudioImageLayer).masks!.some((m) => Boolean(m.vaultRelativePath && !m.vaultRelativePath.startsWith('http')))))
        )
      );
      if (hasVaultAssets) {
        const slug = orgSlug || tokens.themeId;
        const loadSeqProj = ++loadSeqRef.current;
        adapter.drafts
          .rehydrate(
            {
              id: `proj-${loadSeqProj}`,
              slotIndex: 1,
              title: '',
              aspectRatio: aspect,
              updatedAt: '',
              slides: norm.slides,
            },
            slug,
            organizationId || undefined
          )
          .then((res) => {
            if (controller.signal.aborted || loadSeqProj !== loadSeqRef.current) return;
            if (res?.ok && res.draft) {
              const reNorm = normalizeHydratedSlides(
                res.draft.slides,
                () => createDefaultSlide(`slide-${crypto.randomUUID()}`, aspect, tokens),
                norm.activeSlideId
              );
              setSlides(reNorm.slides);
              setActiveSlideId(reNorm.activeSlideId);
            }
          })
          .catch(() => {
            // Mantém os slides já carregados caso falhe a reidratação de ticket
          });
      }
    },
    [tokens, orgSlug, organizationId, adapter, clearHistoryAndAssets, setSelectedLayerId]
  );

  return (
    <StudioContext.Provider
      value={{
        organizationId, orgSlug, scope, userId, stage, setStage, activeTab, setActiveTab,
        aspectRatio, setAspectRatio, formatMeta, setFormatMeta, resolvedFormat, activeProjectType, adaptFormatTo,
        slides, activeSlideId, activeSlide, setActiveSlideId,
        selectedLayerId, selectedLayerIds, selectedLayer, setSelectedLayerId, setSelectedLayerIds, toggleLayerSelection,
        updateSlide, addSlide, duplicateSlide, removeSlide, reorderSlides,
        editingTextLayerId, setEditingTextLayerId, textEditorRef, insertTextSnippet,
        isBrushMode, setIsBrushMode, activeBrush, setActiveBrush, brushColor, setBrushColor,
        brushSize, setBrushSize, brushOpacity, setBrushOpacity, brushDrawerCollapsed, setBrushDrawerCollapsed,
        appendBrushStroke, undoLastBrushStroke, clearDrawingLayer, createNewDrawingLayer,
        addLayer, updateLayer, updateLayersBatch, removeLayer, removeLayersBatch, duplicateLayersBatch, reorderLayers, duplicateLayerWithMaskOnTop,
        duplicateLayer, copySelectedLayers, cutSelectedLayers, pasteClipboardLayers, pasteExternalImageFile, enterCropMode, applyCrop, cancelCrop, resetCrop, bringLayerForward, sendLayerBackward, centerLayerOnStage, moveLayerToSlide, toggleLayerLock, resetLayerTransform,
        createFolder, updateFolder, deleteFolder, duplicateFolder, moveLayerToFolder, moveLayerStep, reorderFolderBlock, groupSelectedLayers, ungroupSelectedLayers,
        fitImageIntoShape, fitTextIntoShape, unfitFromShape, mergeSelectedLayers,
        drafts, activeDraftSlot, setActiveDraftSlot, activeDraftId, activeEditorType, setActiveEditorType,
        draftTitle, setDraftTitle, isCustomTitle, draftStatus, isHydrating, hydratedKey, hydrationError,
        activeSessionKey, retryHydration, renameDraft,
        ensureActiveDraftSlot, loadDraft, loadTemplate, saveCurrentToDraftSlot, deleteDraftSlot, duplicateDraft, moveDraftToTrash, restoreDraftFromTrash, resetToBlank,
        maskModalLayerId, setMaskModalLayerId, maskModalMaskId, setMaskModalMaskId, activeOverlay, setActiveOverlay,
        goldenSpiralQuadrant, setGoldenSpiralQuadrant, showCompositionTips, setShowCompositionTips,
        snapEnabled, setSnapEnabled, isHandTool, setIsHandTool, viewportZoom, setViewportZoom,
        viewportPan, setViewportPan, resetViewport,
        canUndo: historyPast.length > 0, canRedo: historyFuture.length > 0, historyPast, historyFuture, undo, redo, jumpToHistory, commitHistorySnapshot,
        beginGestureSnapshot, commitGestureSnapshot,
        compareMode, setCompareMode, compareSplitX, setCompareSplitX,
        isEyedropperActive, startEyedropper, cancelEyedropper, applyPickedEyedropperColor,
        applyFiltersToAllSlides, clearHistoryAndAssets, shortcutsOpen, setShortcutsOpen, instagramPreviewOpen, setInstagramPreviewOpen,
        fillEventPlaceholders,
        activeSliderId, setActiveSliderId, helpMode, setHelpMode, lastSavedAt, edgeSyncStatus,
        activeProjectId, setActiveProjectId, openProject, closeProject, loadProjectCanvas,
        resumableSession,
        resumeLastSession: () => {
          if (!resumableSession) return;
          const s = resumableSession;
          setResumableSession(null);
          if (s.projectId) {
            setActiveProjectId(s.projectId);
            setStage(s.stage === 'editor' ? 'editor' : 'project');
            return;
          }
          const match =
            (s.draftId ? drafts.find((d) => d.draftId === s.draftId || d.id === s.draftId) : undefined) ||
            (s.draftSlot ? drafts.find((d) => d.slotIndex === s.draftSlot) : undefined) ||
            drafts[0];
          if (match) {
            loadDraft(match);
          }
        },
        dismissResumableSession: () => {
          setResumableSession(null);
          try {
            window.localStorage.removeItem(sessionStorageKey);
          } catch {}
        },
      }}
    >
      {children}
    </StudioContext.Provider>
  );
}

export function useStudio() {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio deve ser usado dentro de um StudioProvider');
  return ctx;
}

export function useOptionalStudio() {
  return useContext(StudioContext);
}
